/**
 * new-fish-mail-v1：新鱼进入列表即发邮件，每个信号只发一次。
 * 【用户要求】2026-12-12「已入选是只要进入"新鱼"，都要发邮件。」「进入新鱼之后，立马发邮件。一个信号只发一次。」
 * - 收件人：「已入选发到邮箱」的全部收件人（FishNotifyConfig.emails）。
 * - 一个信号 = signalDedupKey（交易所:合约@信号时间，间断重捕时另记批次）；同一信号满仓后重抓、刷新、重复进入新鱼都不再发。
 * - 跨设备、跨标签只发一次：先向云端 fish_catch_mail_claim_v1 抢占，抢到的页面才发；发出后 fish_catch_mail_sent_v1 记账。
 * - 照旧的闸：开关关闭、收件人为空不发；超过 30 分钟不发；额度冷却期间等待，过 30 分钟丢弃。
 */
import { supabase } from '@/integrations/supabase/client';
import { signalDedupKey, type TradeSignal } from '@/lib/signalLibrary';
import { formatUTC8 } from '@/lib/timeFormat';
import { EXCHANGE_NAMES } from './exchanges';
import { fishEmailQuotaRetryAt, fishMailStale, fishNotifyMissing, type FishNotifyConfig } from './notify';
import { fishCaughtBy } from './records';

export const NEW_FISH_MAIL_VERSION = 'new-fish-mail-v1';
export const newFishCatchKey = (source: TradeSignal) => signalDedupKey(source);
/** 进入新鱼的时间：实时捕捞取检测时间；没有时退回信号时间（历史回扫的旧信号因此按 30 分钟规则不发）。 */
export const newFishEventAt = (source: TradeSignal, at?: number) => at ?? source.instantCapture?.at ?? source.timeMs;

export function composeNewFishEmail(source: TradeSignal, caughtAt: number) {
  const algorithms = source.fish ? fishCaughtBy(source) : [];
  const market = [source.market === 'us_stock' ? '美股' : '', source.exchange && source.exchange !== 'binance' ? EXCHANGE_NAMES[source.exchange] ?? source.exchange : ''].filter(Boolean).join(' · ');
  const rows: [string, string][] = [
    ['标的名称', source.symbol],
    ...(market ? [['市场', market] as [string, string]] : []),
    ['算法数量', String(algorithms.length)],
    ['算法类型', algorithms.join(' · ') || '—'],
    ['信号时间', formatUTC8(source.timeMs)],
    ['进入新鱼时间', formatUTC8(caughtAt)],
  ];
  const esc = (value: string) => value.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const subject = `${source.symbol} · 新鱼已进入列表`;
  const message = ['新鱼已进入列表。', ...rows.map(([label, value]) => `${label}\u3000${value}`), '每个信号只发一次；时间为 UTC+8。'].join('\n');
  const message_html = '<div style="font:14px sans-serif;color:#111827"><p>新鱼已进入列表。</p><table style="border-collapse:collapse">'
    + rows.map(([label, value]) => `<tr><th style="padding:6px 12px;text-align:left">${esc(label)}</th><td style="padding:6px 12px">${esc(value)}</td></tr>`).join('')
    + '</table><p>每个信号只发一次；时间为 UTC+8。</p></div>';
  return { subject, message, message_html, count: 1 };
}

export async function claimNewFishMail(catchKey: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('fish_catch_mail_claim_v1' as never, { p_catch_key: catchKey } as never);
  if (error) throw Error(/fish_catch_mail_claim_v1|schema cache/i.test(error.message) ? '新鱼邮件防重的数据库部分还没安装' : error.message);
  return data === true;
}
export async function markNewFishMailSent(catchKey: string): Promise<void> {
  const { error } = await supabase.rpc('fish_catch_mail_sent_v1' as never, { p_catch_key: catchKey } as never);
  if (error) throw Error(error.message);
}

export type NewFishMailResult = 'sent' | 'off' | 'missing' | 'stale' | 'duplicate' | 'claimed-elsewhere' | 'cancelled';
export interface NewFishMailerDeps {
  config: () => FishNotifyConfig;
  claim: (catchKey: string) => Promise<boolean>;
  markSent: (catchKey: string) => Promise<void>;
  /** 发给 config.emails；每发出一个收件人调用 onRecipient；全部成功返回 true。 */
  send: (content: ReturnType<typeof composeNewFishEmail>, config: FishNotifyConfig, onRecipient: (recipient: string) => void) => Promise<boolean>;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  quotaPrefix?: string;
}

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

/** 每个页面一个；同一页面内同一信号并发调用只跑一次。 */
export function createNewFishMailer(deps: NewFishMailerDeps) {
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? defaultSleep;
  const done = new Map<string, NewFishMailResult>(), running = new Map<string, Promise<NewFishMailResult>>();
  const run = async (key: string, source: TradeSignal, eventAt: number, signal: AbortSignal): Promise<NewFishMailResult> => {
    let held = false, failures = 0;
    const sentTo = new Set<string>();
    for (;;) {
      if (signal.aborted) return 'cancelled';
      if (fishMailStale(eventAt, now())) return 'stale';
      const config = deps.config();
      if (!config.enabled) return 'off';
      if (fishNotifyMissing(config)) return 'missing';
      let wait = 0;
      if (fishEmailQuotaRetryAt(config, deps.quotaPrefix)) wait = 60_000;
      else {
        try {
          if (!held) {
            if (!await deps.claim(key)) return 'claimed-elsewhere';
            held = true;
          }
          const emails = config.emails.filter(email => !sentTo.has(email));
          if (emails.length && !await deps.send(composeNewFishEmail(source, eventAt), { ...config, emails }, recipient => { sentTo.add(recipient); }))
            throw Error('发送未全部成功');
          await deps.markSent(key).catch(() => undefined);
          return 'sent';
        } catch {
          wait = Math.min(60_000, 5_000 * 2 ** Math.min(failures++, 4));
        }
      }
      try { await sleep(wait, signal); } catch { return 'cancelled'; }
    }
  };
  return (source: TradeSignal, at: number | undefined, signal: AbortSignal): Promise<NewFishMailResult> => {
    const key = newFishCatchKey(source);
    const finished = done.get(key);
    if (finished) return Promise.resolve(finished === 'stale' ? 'stale' : 'duplicate');
    const active = running.get(key);
    if (active) return active.then(() => 'duplicate' as const);
    const task = run(key, source, newFishEventAt(source, at), signal).then(result => {
      running.delete(key);
      if (result === 'sent' || result === 'claimed-elsewhere' || result === 'stale') done.set(key, result);
      return result;
    });
    running.set(key, task);
    return task;
  };
}
