/**
 * 新鱼邮件提醒：每轮捕捞结束，把这一轮「第一次捕到」的鱼发到用户填的邮箱（可填多个）。
 * 【用户要求】2026-10-21「我希望捕捉到的新鱼能够及时发送到我的邮箱，并且邮箱地址数量可以添加」；发信方式用户选定 EmailJS + 自己的邮箱。
 *
 * 网站在浏览器里运行，自己发不了信：借 EmailJS（emailjs.com）——用户在那里连上自己的 Gmail / QQ / 163 等邮箱，
 * 建一个模板，把 Service ID、Template ID、Public Key 三个编号填进来；这里调用它的公开接口，用用户的邮箱发给所填的全部地址。
 * Public Key 本来就是给网页公开用的，可以随账号同步；设置跟账号走（换电脑也在）。
 */
import type { TradeSignal } from '@/lib/signalLibrary';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { readPersistedStateRaw, removePersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { queueSimStatePush } from '@/lib/simStateSync';
import { formatUTC8 } from '@/lib/timeFormat';
import { EXCHANGE_NAMES } from './exchanges';
import { fishCaughtBy, fishVisibleCatchKey, fishMetricLabel, fishSourceLabel } from './records';
import { shortFishHash, type FishSnapshot } from './algorithm';
import { qualityMembers } from './quality';
import { focusDetector, FOCUS_DETECTORS } from './qualityFocusSignals';
import type { PreEntryRecord, PreEntryRound } from './preEntryMonitor';
import { qualitySignalTime } from './qualityAdmissionTime';
import { SCREENED_CDA_GUARD_LABEL, screenedSellReason, type ScreenedCdaTrigger } from './screenedCda';
import { withFishRequestDeadline } from './shared';

/**
 * 【用户要求】2026-10-27「推送的邮件内容只包括 avg_CBI2_2、avg_CBA_2 共振的信号，也就是两者捕捉到的信号的交集」。
 * 共振 = 这条鱼命中的算法里同时有 CBI-2·avg₂ 和 CBA·avg₂（与鱼质量「重点信号」同一口径，见 focusDetector：
 * 按算法选的序列认，统计量写「结果」的按公式最后一行认）。只看真正命中的那几条（并集看 hitAlgorithms）。
 */
export const FISH_EMAIL_RESONANCE_LABEL = 'CBI-2·avg₂ 与 CBA·avg₂ 共振';
export function fishEmailResonates(s: TradeSignal): boolean {
  const hit = new Set(qualityMembers(s).map(focusDetector).filter(Boolean));
  return FOCUS_DETECTORS.every(name => hit.has(name));
}

export interface FishEmailAlgorithm { key: string; label: string }
/**
 * 【用户要求】2026-12-06 EmailJS 免费额度用完后改由本站服务器（Resend，用自己的域名）发信。
 * server-v1 = 经 /api/send-mail 发出；缺省 = 原 EmailJS 方式（原样保留）。
 * 发信方式单独存在 fish_mail_transport_v1，旧版页面重存邮件设置时不会把它抹掉。
 */
export const FISH_MAIL_SERVER = 'server-v1' as const;
export const FISH_MAIL_SERVER_ENDPOINT = '/api/send-mail';
export interface FishNotifyConfig { transport?: typeof FISH_MAIL_SERVER; enabled: boolean; emails: string[]; serviceId: string; templateId: string; publicKey: string;
  /** undefined 保留旧账号的两项共振规则；显式 [] 表示用户清空，绝不回退到默认。 */
  sourceAlgorithms?: FishEmailAlgorithm[]; sourceCombination?: 'and' | 'or';
}
/** 与捕捞记录中的指标及实际序列匹配；阈值、方向仍由捕捞负责，不按显示文字猜命中。 */
export function fishEmailAlgorithm(snapshot: Partial<FishSnapshot>): FishEmailAlgorithm | undefined {
  const legacy = focusDetector(snapshot as FishSnapshot);
  const featureId = snapshot.featureId ?? snapshot.algorithmKey?.split('|')[0]
    ?? (legacy === 'avg_CBI2_2' ? 'cbi2' : legacy === 'avg_CBA_2' ? 'cba' : undefined);
  const metric = fishMetricLabel(snapshot);
  if (!featureId || metric === '结果（指标未记录）') return undefined;
  return { key: JSON.stringify([featureId, metric]), label: fishSourceLabel(snapshot) };
}
export const DEFAULT_FISH_EMAIL_ALGORITHMS: readonly FishEmailAlgorithm[] = [
  { key: JSON.stringify(['cbi2', 'avg_CBI2_2']), label: 'CBI-2·avg₂' },
  { key: JSON.stringify(['cba', 'avg_CBA_2']), label: 'CBA·avg₂' },
];
export const fishEmailSources = (config: FishNotifyConfig): readonly FishEmailAlgorithm[] => config.sourceAlgorithms ?? DEFAULT_FISH_EMAIL_ALGORITHMS;
export function fishEmailMatches(signal: TradeSignal, config: FishNotifyConfig): boolean {
  if (config.sourceAlgorithms === undefined) return fishEmailResonates(signal);
  const selected = config.sourceAlgorithms;
  if (!selected.length) return false;
  const hit = new Set(qualityMembers(signal).map(fishEmailAlgorithm).filter(Boolean).map(a => a!.key));
  return config.sourceCombination === 'or' ? selected.some(a => hit.has(a.key)) : selected.every(a => hit.has(a.key));
}
export function fishEmailSourceLabel(config: FishNotifyConfig): string {
  if (config.sourceAlgorithms === undefined) return FISH_EMAIL_RESONANCE_LABEL;
  return config.sourceAlgorithms.length ? config.sourceAlgorithms.map(a => a.label).join(config.sourceCombination === 'or' ? ' ∪ ' : ' ∩ ') : '未选择来源算法';
}
export const DEFAULT_FISH_NOTIFY: FishNotifyConfig = { enabled: false, emails: [], serviceId: '', templateId: '', publicKey: '' };
export const FISH_NOTIFY_MAX_EMAILS = 20;
const LOGICAL_KEY = 'fish_notify_v1';
const storageKey = () => `${getUserPrefix()}${LOGICAL_KEY}`;
export const EMAILJS_ENDPOINT = 'https://api.emailjs.com/api/v1.0/email/send';

/** 宽松但够用的邮箱格式检查：有 @、@ 前后不空、域名里有点、没有空白。 */
export const isEmail = (v: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v.trim());
export function normalizeFishNotify(raw: unknown): FishNotifyConfig {
  const x = (raw && typeof raw === 'object' ? raw : {}) as Partial<FishNotifyConfig>;
  const emails = Array.isArray(x.emails) ? [...new Set(x.emails.filter((e): e is string => typeof e === 'string' && isEmail(e)).map(e => e.trim().toLowerCase()))].slice(0, FISH_NOTIFY_MAX_EMAILS) : [];
  const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
  const sourceAlgorithms = Array.isArray(x.sourceAlgorithms) ? [...new Map(x.sourceAlgorithms
    .filter(a => a && typeof a.key === 'string' && a.key.length > 0 && a.key.length <= 2048 && typeof a.label === 'string' && a.label.trim())
    .map(a => [a.key, { key: a.key, label: a.label.trim().slice(0, 160) }])).values()].slice(0, 100) : undefined;
  return { ...(x.transport === FISH_MAIL_SERVER ? { transport: FISH_MAIL_SERVER } : {}), enabled: x.enabled === true, emails, serviceId: text(x.serviceId), templateId: text(x.templateId), publicKey: text(x.publicKey),
    ...(sourceAlgorithms !== undefined ? { sourceAlgorithms, sourceCombination: x.sourceCombination === 'or' ? 'or' as const : 'and' as const } : {}) };

}
const TRANSPORT_KEY = 'fish_mail_transport_v1';
export const fishMailTransportStorageKey = () => `${getUserPrefix()}${TRANSPORT_KEY}`;
export function readFishMailTransport(): typeof FISH_MAIL_SERVER | undefined {
  try { return JSON.parse(readPersistedStateRaw(fishMailTransportStorageKey()) ?? 'null') === FISH_MAIL_SERVER ? FISH_MAIL_SERVER : undefined; } catch { return undefined; }
}
export function readFishNotify(): FishNotifyConfig {
  let config: FishNotifyConfig;
  try { config = normalizeFishNotify(JSON.parse(readPersistedStateRaw(storageKey()) ?? 'null')); } catch { config = DEFAULT_FISH_NOTIFY; }
  const { transport: _ignored, ...rest } = config;
  const transport = readFishMailTransport();
  return transport ? { transport, ...rest } : rest;
}
/** Saving with an own `transport` property also records the mail transport; without it the transport is left alone. */
export function saveFishNotify(config: FishNotifyConfig): void {
  const { transport, ...value } = normalizeFishNotify(config);
  writePersistedStateRaw(storageKey(), JSON.stringify(value));
  const uid = getUserId();
  if (uid) queueSimStatePush(uid, LOGICAL_KEY, value);
  if (Object.prototype.hasOwnProperty.call(config, 'transport')) {
    const next = transport ?? null;
    writePersistedStateRaw(fishMailTransportStorageKey(), JSON.stringify(next));
    if (uid) queueSimStatePush(uid, TRANSPORT_KEY, next);
  }
}
/**
 * 三个编号填错位置的常见情况（2026-10-21 用户截图：Service ID 填了邮箱、Template ID 填了 {{to_email}}）：直接指出该填什么。
 */
export function fishNotifyFieldProblem(c: Pick<FishNotifyConfig, 'serviceId' | 'templateId' | 'publicKey'>): string {
  if (c.serviceId.includes('@')) return 'Service ID 填的是邮箱：这里要填 EmailJS「Email Services」里那一串编号（形如 service_abc123）';
  if (/[{}]/.test(c.templateId)) return 'Template ID 填成了模板内容：{{to_email}} 是填在 EmailJS 网站的模板里的；这里要填模板编号（形如 template_abc123）';
  if (/[{}@\s]/.test(c.publicKey)) return 'Public Key 不对：到 EmailJS「Account」页复制 Public Key（一串字母数字）';
  return '';
}
/** 还缺什么才能发（空 = 可以发）。 */
export function fishNotifyMissing(c: FishNotifyConfig): string {
  if (!c.emails.length) return '先添加至少一个收件邮箱';
  if (c.transport === FISH_MAIL_SERVER) return '';
  // 填错位置的先指出来（哪怕另外几个还空着），再提示没填的
  return fishNotifyFieldProblem(c) || (!c.serviceId || !c.templateId || !c.publicKey ? '先填好 EmailJS 的 Service ID、Template ID 和 Public Key' : '');
}

/**
 * 邮件内容：主题、纯文本、HTML 表格。
 * 【用户要求】2026-10-21「我希望邮件的内容是这个新鱼的截图」：HTML 版照「新鱼」列表的样子画——
 * 对外只显示中性的信号信息，列为 标的 / 信号时间 / 算法类型 / 市场，信号时间最近的在上；传了 newKeys 时本轮新增的那几条标「新」。
 * 模板正文写 {{{message_html}}}（三层大括号）显示表格；写 {{message}} 是纯文字版。
 */
/** 邮件表格最多列这么多行（其余写「还有 N 条」），保证不超过 EmailJS 免费版的大小上限。 */
export const FISH_EMAIL_MAX_ROWS = 60;
export function composeFishEmail(fish: readonly TradeSignal[], now = Date.now(), newKeys?: ReadonlySet<string>, sourceLabel = FISH_EMAIL_RESONANCE_LABEL) {
  const rows = [...fish].sort((a, b) => b.timeMs - a.timeMs).map(s => ({
    symbol: s.symbol,
    market: [s.market === 'us_stock' ? '美股' : '', s.exchange && s.exchange !== 'binance' ? EXCHANGE_NAMES[s.exchange] ?? s.exchange : ''].filter(Boolean).join(' · '),
    time: formatUTC8(s.timeMs).slice(0, 19),
    algorithms: fishCaughtBy(s).join(' · '),
    isNew: !!newKeys?.has(fishVisibleCatchKey(s)),
  }));
  const added = newKeys ? rows.filter(r => r.isNew).length : rows.length;
  const tail = newKeys && added < rows.length ? `（新增 ${added}）` : '';
  const subject = `信号通知 ${rows.length} 条${tail} · ${formatUTC8(now).slice(0, 16)}`;
  const message = [`${sourceLabel}的信号 ${rows.length} 条${tail}（信号时间为 UTC+8，最近的在上）：`, '', ...rows.map(r => `${r.isNew && newKeys ? '【新】' : ''}${r.symbol}　${r.time}　${r.algorithms}${r.market ? `　${r.market}` : ''}`)].join('\n').trim();
  const esc = (v: string) => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  // EmailJS 免费版模板变量合计约 50KB：样式尽量放在 table 上继承，每行只留必需的内联样式；最多列 60 行
  const shown = rows.slice(0, FISH_EMAIL_MAX_ROWS), more = rows.length - shown.length;
  const sans = "-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif", mono = 'ui-monospace,Menlo,Consolas,monospace';
  const cell = 'padding:8px 12px;border-top:1px solid #f0f1f3';
  const message_html = `<div style="font:14px ${sans};color:#111827;max-width:720px">`
    + `<div style="margin:0 0 10px;font-size:15px;font-weight:600">${esc(sourceLabel)} <span style="padding:1px 7px;border-radius:5px;background:#fdf1d6;color:#b7791f;font:12px ${mono}">${rows.length}</span>`
    + `${tail ? ` <span style="font-size:12px;font-weight:400;color:#6b7280">本轮新增 ${added}</span>` : ''}</div>`
    + `<table cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;border:1px solid #e5e7eb;border-radius:10px;width:100%;font:13px ${mono};color:#374151">`
    + `<tr style="background:#f8fafc;font:12px ${sans};color:#6b7280;text-align:left">${['标的', '信号时间 ↓', '算法类型', '市场'].map(h => `<th style="padding:9px 12px;font-weight:500">${h}</th>`).join('')}</tr>`
    + shown.map(r => {
      const mark = r.isNew && newKeys;
      const [date, clock] = r.time.split(' ');
      return `<tr${mark ? ' style="background:#fffbeb"' : ''}><td style="${cell};color:#111827;white-space:nowrap">${esc(r.symbol)}${mark ? ` <span style="padding:0 4px;border-radius:4px;background:#fdf1d6;color:#b7791f;font:10px ${sans}">新</span>` : ''}</td>`
        + `<td style="${cell};color:#4b5563"><span style="white-space:nowrap">${date}</span> ${clock}</td>`
        + `<td style="${cell}">${r.algorithms.split(' · ').map(esc).join(' ·&nbsp;')}</td><td style="${cell};color:#6b7280;font-family:${sans}">${esc(r.market)}</td></tr>`;
    }).join('')
    + `</table>`
    + `<p style="margin:10px 0 0;font-size:12px;color:#9ca3af">${more ? `还有 ${more} 条 · ` : ''}信号时间为 UTC+8</p></div>`;
  return { subject, message, message_html, count: rows.length };
}

export function composeScreenedFishEmail(record: Pick<PreEntryRecord, 'sample' | 'matchedAt' | 'planId'>, round?: Pick<PreEntryRound, 'plans'>, cda?: ScreenedCdaTrigger) {
  const source = record.sample.source;
  const algorithms = source.fish ? fishCaughtBy(source) : [];
  const template = round?.plans?.find(plan => plan.id === record.planId)?.label ?? '—';
  const rows = [
    ['标的名称', source.symbol],
    ['算法数量', String(algorithms.length)],
    ['算法类型', algorithms.join(' · ') || '—'],
    ['信号时间', formatUTC8(qualitySignalTime(source))],
    ['筛选模板', template],
    ['首次满足时间', formatUTC8(record.matchedAt!)],
  ];
  const esc = (value: string) => value.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const evidence = cda?.evidence;
  const alert = evidence && cda ? `卖出！${screenedSellReason(cda)}` : cda ? `卖出！（${cda.value}）` : undefined;
  if (cda && evidence) {
    rows.push(
      ['卖出原因', screenedSellReason(cda)],
      ['卖出时间', formatUTC8(cda.at)],
      ['模拟成交价', String(cda.closePrice)],
    );
    if (evidence.stop) rows.push(['静态回撤止损价', String(evidence.stop.level)],
      ['成交方式', evidence.stop.atOpen ? '开盘跳空越线，按开盘价卖出余仓' : '分钟内触及止损价，按该价卖出余仓']);
    if (cda.mirror) rows.push(['镜像平衡减仓', `${formatUTC8(cda.mirror.at)} · 成交价 ${cda.mirror.price} · 已减 ${+(cda.mirror.fraction * 100).toPrecision(8)}%`],
      ['本次平仓比例', `${+((1 - cda.mirror.fraction) * 100).toPrecision(8)}%（按原始持仓计算）`]);
    if (evidence.priceAt !== undefined) rows.push(['成交价对应的行情收盘时间', formatUTC8(evidence.priceAt)]);
    if (cda.value !== undefined) rows.push(['卖出时 CDA 原始值', String(cda.value)]);
    if (evidence.guardVersion) rows.push(['防守线', `${SCREENED_CDA_GUARD_LABEL} · 5 分钟收盘红叉确认`]);
  } else if (cda) rows.push(['CDA 低于 −10 的时间', formatUTC8(cda.at)]);
  const rule = evidence?.reason === 'template' ? '' : evidence?.reason === 'manual' ? '本次由你手动平仓，成交价取最近一根已收盘的 1 分钟 K 线收盘价。' : evidence?.reason === 'static-stop' ? '静态回撤以首次开仓价为基准，使用 1 分钟行情判定。' : evidence ? 'CDA 或防守线断裂在 5 分钟收盘确认后卖出余仓。' : '';
  const subject = `${cda ? '⚠️ ' : ''}${source.symbol} · ${evidence?.reason === 'template' ? evidence.detail === '手动卖出' ? '手动卖出提醒' : '持仓监测卖出提醒' : evidence?.reason === 'static-stop' ? '静态回撤止损提醒' : evidence?.reason === 'manual' ? '手动卖出提醒' : evidence?.reason === 'guard' ? 'DBL-5 卖出提醒' : evidence?.reason === 'both' ? 'CDA / DBL-5 卖出提醒' : cda ? 'CDA 卖出提醒' : '动态筛选已入选'}`;
  const message = ['新鱼已通过动态筛选。', ...rows.map(([label, value]) => `${label}　${value}`), ...(alert ? [alert] : []), ...(rule ? [rule] : []), '时间为 UTC+8。'].join('\n');
  const message_html = '<div style="font:14px sans-serif;color:#111827"><p>新鱼已通过动态筛选。</p><table style="border-collapse:collapse">'
    + rows.map(([label,value]) => `<tr><th style="padding:6px 12px;text-align:left">${esc(label)}</th><td style="padding:6px 12px">${esc(value)}</td></tr>`).join('')
    + '</table>' + (alert ? '<p><strong>' + esc(alert) + '</strong></p>' : '') + (rule ? '<p>' + esc(rule) + '</p>' : '') + '<p>时间为 UTC+8。</p></div>';
  return { subject, message, message_html, count: 1 };
}

/**
 * EmailJS 自带「Contact Us」模板的变量（{{name}} {{title}} {{time}} {{email}}）也一并填上：
 * 使用中性的名称和主题，正文 {{message}} 就是信号列表。
 * 【用户要求】2026-10-21「还是找不到编辑的」「还有别的办法拿 Template ID 吗」
 */
const contactUsParams = (recipient: string, subject: string, name = '信号通知') => ({ name, title: subject, time: formatUTC8(Date.now()).slice(0, 16), email: recipient });
/** EmailJS permits one request per second. Serialize sends, including manual tests and automatic sends. */
/**
 * 【用户要求】2026-12-07：邮件只发「刚发生的事」。发信中断（如未配置、额度用完、网络断开）期间积压的
 * 入选、CDA、即时交易提醒，恢复后不补发：事件发生超过 30 分钟仍未发出的，标记为已处理并丢弃。
 */
export const FISH_MAIL_FRESH_MS = 30 * 60_000;
export function fishMailStale(eventAt: number | undefined, now = Date.now()): boolean {
  return typeof eventAt === 'number' && Number.isFinite(eventAt) && eventAt > 0 && now - eventAt > FISH_MAIL_FRESH_MS;
}
export const FISH_EMAIL_SEND_INTERVAL_MS = 1100;
const QUOTA_RECHECK_MS = 60 * 60_000;
export class FishEmailQuotaError extends Error {
  constructor(readonly retryAt: number, server = false) {
    super(server ? '本站发信额度暂时用完（Resend 限额）' : 'EmailJS 月度发送额度已用完');
  }
}
const quotaKey = (config: FishNotifyConfig, prefix: string) =>
  'veil:fish-email-quota.v1:' + prefix + (config.transport === FISH_MAIL_SERVER ? 'server' : shortFishHash(config.publicKey.trim()));
export function fishEmailQuotaRetryAt(config: FishNotifyConfig, prefix = getUserPrefix()) {
  const until = Number(readPersistedStateRaw(quotaKey(config, prefix)));
  return Number.isFinite(until) && until > Date.now() ? until : 0;
}
let deliveryQueue: Promise<void> = Promise.resolve();
let nextDeliveryAt = 0;
async function privateDelivery(task: () => Promise<void>): Promise<void> {
  const run = deliveryQueue.then(async () => {
    const delay = nextDeliveryAt - Date.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    await task();
  });
  deliveryQueue = run.catch(() => {});
  return run;
}
async function fishMailAccessToken(): Promise<string> {
  const { supabase } = await import('@/integrations/supabase/client');
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) throw new Error('登录已失效，请重新登录后再发信');
  return token;
}
function serverMailDetail(detail: string): string {
  try { const message = JSON.parse(detail)?.error; if (typeof message === 'string' && message) return '：' + message; } catch { /* plain text */ }
  return detail ? '：' + detail : '';
}
/** Each request contains one recipient; the private template parameter also blocks legacy group-send pages. */
export async function sendFishEmail(config: FishNotifyConfig, content: { subject: string; message: string; message_html: string; count: number; name?: string }, request: typeof fetch = fetch,
  delivery?: { onRecipient: (recipient: string) => void | Promise<void>; signal: AbortSignal }, retryQuota = false): Promise<void> {
  // Normalize again at the network boundary: a manually altered saved string cannot inject a recipient list.
  const normalized = normalizeFishNotify(config), missing = fishNotifyMissing(normalized);
  if (missing) throw new Error(missing);
  const prefix = getUserPrefix(), key = quotaKey(normalized, prefix);
  const failures: string[] = [];
  for (const [index, recipient] of normalized.emails.entries()) {
    try {
      await privateDelivery(async () => {
        if (delivery?.signal.aborted) throw new DOMException('已取消', 'AbortError');
        const quota = fishEmailQuotaRetryAt(normalized, prefix);
        if (quota && !retryQuota) throw new FishEmailQuotaError(quota, normalized.transport === FISH_MAIL_SERVER);
        nextDeliveryAt = Date.now() + FISH_EMAIL_SEND_INTERVAL_MS;
        const { ok, status, detail } = await withFishRequestDeadline(async signal => {
          if (normalized.transport === FISH_MAIL_SERVER) {
            const response = await request(FISH_MAIL_SERVER_ENDPOINT, {
              method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await fishMailAccessToken() },
              signal,
              body: JSON.stringify({ to: recipient, subject: content.subject, text: content.message, html: content.message_html }),
            });
            return { ok: response.ok, status: response.status, detail: response.ok ? '' : (await response.text().catch(() => '')).slice(0, 300) };
          }
          const response = await request(EMAILJS_ENDPOINT, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            signal,
            body: JSON.stringify({ service_id: normalized.serviceId, template_id: normalized.templateId, user_id: normalized.publicKey,
              template_params: { ...content, count: String(content.count), ...contactUsParams(recipient, content.subject, content.name), to_email: recipient, private_to_email: recipient } }),
          });
          return { ok: response.ok, status: response.status, detail: response.ok ? '' : (await response.text().catch(() => '')).slice(0, 200) };
        }, delivery?.signal ?? new AbortController().signal, 20_000);
        if (!ok) {
          if (normalized.transport === FISH_MAIL_SERVER ? status === 429 : status === 426 && /monthly\s+(?:request\s+)?quota/i.test(detail)) {
            const retryAt = Date.now() + QUOTA_RECHECK_MS;
            writePersistedStateRaw(key, String(retryAt));
            throw new FishEmailQuotaError(retryAt, normalized.transport === FISH_MAIL_SERVER);
          }
          if (normalized.transport === FISH_MAIL_SERVER) throw new Error(`本站发信失败（${status}）${serverMailDetail(detail)}`);
          throw new Error(`EmailJS 拒绝发送（${status}）${detail ? `：${detail}` : ''}`);
        }
        if (readPersistedStateRaw(key) !== null) removePersistedStateRaw(key);
        await delivery?.onRecipient(recipient);
      });
    } catch (error) {
      if (error instanceof FishEmailQuotaError || delivery?.signal.aborted) throw error;
      failures.push(`第 ${index + 1} 个邮箱：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length) throw new Error(`发送失败 ${failures.length} / ${normalized.emails.length}：${failures.join('；')}`);
}

/**
 * 上一封邮件里的新鱼列表（鱼的键）。
 * 【用户要求】2026-10-21「新鱼只要有更新，都发一次邮件，无论是手动还是自动模式，都要发」：
 * 每轮结束拿当前新鱼列表和它比，不一样就发整张表（比上一封多出来的标「新」），一样就不发。跟账号同步。
 */
const LAST_KEY = 'fish_notified_last_v1';
const lastStorageKey = () => `${getUserPrefix()}${LAST_KEY}`;
export function readLastFishTable(): string[] {
  try { const x = JSON.parse(readPersistedStateRaw(lastStorageKey()) ?? '[]'); return Array.isArray(x) ? x.filter((k): k is string => typeof k === 'string') : []; } catch { return []; }
}
export function saveLastFishTable(keys: readonly string[]): void {
  const value = [...new Set(keys)];
  writePersistedStateRaw(lastStorageKey(), JSON.stringify(value));
  const uid = getUserId();
  if (uid) queueSimStatePush(uid, LAST_KEY, value);
}
/** 这张新鱼表和上一封比：changed = 有变化（要发），added = 上一封里没有的。 */
export function fishTableChange(table: readonly TradeSignal[]): { changed: boolean; added: Set<string>; keys: string[] } {
  // 按整行显示的内容比（同一信号换了算法键不算变化）
  const keys = [...new Set(table.map(fishVisibleCatchKey))], last = new Set(readLastFishTable());
  const added = new Set(keys.filter(k => !last.has(k)));
  return { changed: keys.length > 0 && (added.size > 0 || keys.length !== last.size), added, keys };
}
