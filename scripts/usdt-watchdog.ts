/**
 * executor-watchdog-v1（2026-12-07 用户选择方案 B）：本机执行端每分钟自查，并把结果作为心跳写进自家 Supabase。
 * 云端（pg_cron）超过 3 分钟收不到心跳、或心跳里有异常，就经 Resend 直接发邮件，不依赖网页或这台电脑。
 *
 * 自查项（文字保持稳定、不含时长，云端据此判断异常是否变化，避免每分钟重发）：
 * - 持仓的交易所止损超过 2 分钟未确认；
 * - 持仓处于「等人工」（blocked）超过 5 分钟；
 * - 网页超过 3 分钟没有联系，而手上有持仓（收盘确认类退出、加仓暂停）；
 * - 币安拒绝签名请求（API Key 失效、IP 白名单不符、权限不足）；
 * - 执行端接管退出判定（executor-exit-takeover-v1）后，某笔持仓超过 5 分钟算不出结果。
 * - 账户熔断（account-circuit-breaker-v1）已触发，或超过 5 分钟读不到账户。
 *
 * 只上报，不下单、不撤单、不改任何交易状态。令牌只存在执行端本机库，云端只存它的 SHA-256。
 */
import { createHash } from 'node:crypto';
export const EXECUTOR_WATCHDOG_VERSION = 'executor-watchdog-v1';
export const WATCHDOG_BEAT_MS = 60_000;
const stopGraceMs = 2 * 60_000;
const blockedGraceMs = 5 * 60_000;
const pageGraceMs = 3 * 60_000;
const authGraceMs = 5 * 60_000;

export interface WatchdogConfig { url: string; key: string; owner: string; token: string }
export interface WatchdogRow { id: string; symbol: string; held: boolean; blocked: boolean; issue?: string; stopUnconfirmed: boolean }
export interface WatchdogIncident { kind: 'stop' | 'blocked' | 'page' | 'auth' | 'takeover' | 'breaker'; text: string; since: number }
export interface WatchdogInput { now: number; rows: WatchdogRow[]; lastPageAt: number; startedAt: number; authFailure?: { at: number; text: string };
  /** executor-exit-takeover-v1: whether the executor has taken over exits, and positions it could not evaluate. */
  takeover?: { active: boolean; failures: { id: string; symbol: string; text: string; since: number }[] };
  /** account-circuit-breaker-v1: a trip is reported at once, a failing account read after 5 minutes. */
  breaker?: { text: string; since: number; failed: boolean } }

export function validWatchdogConfig(value: unknown, owner: string): WatchdogConfig {
  const v = value as Partial<WatchdogConfig> | null;
  if (!v || typeof v !== 'object') throw Error('看门狗配置无效');
  if (typeof v.url !== 'string' || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(v.url)) throw Error('看门狗云端地址无效');
  if (typeof v.key !== 'string' || !/^[A-Za-z0-9._-]{20,1000}$/.test(v.key)) throw Error('看门狗公开密钥无效');
  if (v.owner !== owner) throw Error('看门狗账号与执行端不一致');
  if (typeof v.token !== 'string' || !/^[0-9a-f]{64}$/.test(v.token)) throw Error('看门狗令牌无效');
  return { url: v.url, key: v.key, owner: v.owner, token: v.token };
}

/** Incidents for one beat. `since` remembers when each condition was first seen, so short blips are not reported. */
export function watchdogIncidents(input: WatchdogInput, since: Map<string, number>): WatchdogIncident[] {
  const { now } = input;
  const seen = new Set<string>();
  const incidents: WatchdogIncident[] = [];
  const track = (key: string, grace: number, kind: WatchdogIncident['kind'], text: string, from = now) => {
    seen.add(key);
    const first = since.get(key) ?? from;
    since.set(key, first);
    if (now - first >= grace) incidents.push({ kind, text, since: first });
  };
  for (const row of input.rows) {
    if (row.held && row.stopUnconfirmed) track('stop:' + row.id, stopGraceMs, 'stop', row.symbol + ' 持仓的交易所止损未确认');
    if (row.blocked) track('blocked:' + row.id, blockedGraceMs, 'blocked', row.symbol + ' 等待人工处理'
      + (row.issue ? '：' + row.issue.replace(/\d{2}:\d{2}:\d{2}/g, '').replace(/第 \d+ 次/g, '').slice(0, 120) : ''));
  }
  const held = input.rows.filter(row => row.held).length;
  const pageSince = Math.max(input.lastPageAt, input.startedAt);
  if (held && now - pageSince >= pageGraceMs)
    incidents.push({ kind: 'page', text: input.takeover?.active
      ? `网页超过 3 分钟没有联系执行端，执行端已接管 ${held} 笔持仓的退出判定（币安已挂好止盈止损的交给交易所；加仓和新开仓暂停）`
      : `网页超过 3 分钟没有联系执行端，${held} 笔持仓只剩交易所止损保护（收盘确认类退出和加仓暂停）`, since: pageSince });
  for (const failure of input.takeover?.active ? input.takeover.failures : [])
    track('takeover:' + failure.id, blockedGraceMs, 'takeover', failure.symbol + ' 执行端接管判定失败：' + failure.text.replace(/\d{2}:\d{2}:\d{2}/g, '').slice(0, 120), failure.since);
  if (input.breaker?.failed) track('breaker', blockedGraceMs, 'breaker', input.breaker.text, input.breaker.since);
  else if (input.breaker) incidents.push({ kind: 'breaker', text: input.breaker.text, since: input.breaker.since });
  if (input.authFailure && now - input.authFailure.at <= authGraceMs) {
    seen.add('auth');
    incidents.push({ kind: 'auth', text: '币安拒绝签名请求：' + input.authFailure.text, since: input.authFailure.at });
  }
  for (const key of [...since.keys()]) if (!seen.has(key)) since.delete(key);
  return incidents;
}

export function createExecutorWatchdog(options: {
  read: () => WatchdogConfig | undefined; write: (config: WatchdogConfig | undefined) => void;
  input: () => Omit<WatchdogInput, 'now'>; build: string; clock?: () => number; fetcher?: typeof fetch;
}) {
  const clock = options.clock ?? Date.now, fetcher = options.fetcher ?? fetch;
  const since = new Map<string, number>();
  let lastBeatAt: number | undefined, lastError: string | undefined;
  let generation=0, flight:Promise<void>|undefined;
  async function send(config:WatchdogConfig,epoch:number) {
    try {
      const now = clock();
      const input=options.input();
      const incidents = watchdogIncidents({ ...input, now }, since);
      const held = input.rows.filter(row => row.held).length;
      const response = await fetcher(config.url + '/rest/v1/rpc/executor_watchdog_beat', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { apikey: config.key, Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_owner: config.owner, p_token: config.token,
          p_beat: { version: EXECUTOR_WATCHDOG_VERSION, build: options.build, at: now, held, incidents } }),
      });
      const accepted = response.ok ? await response.json().catch(() => false) : false;
      if(epoch!==generation)return;
      if (accepted === true) { lastBeatAt = now; lastError = undefined; }
      else lastError = response.ok ? '云端未接受心跳（令牌已更换或看门狗已关闭）' : '云端心跳请求失败（HTTP ' + response.status + '）';
    } catch (error) {
      if(epoch!==generation)return;
      lastError = '云端心跳发送失败：' + (error instanceof Error ? error.message : '网络错误');
    }
  }
  function beat(){
    const config=options.read();if(!config)return Promise.resolve();
    if(flight)return flight;
    const pending=send(config,generation).finally(()=>{if(flight===pending)flight=undefined;});
    flight=pending;return pending;
  }
  return {
    beat,
    configure(config: WatchdogConfig | undefined) {
      options.write(config);generation++;flight=undefined;lastBeatAt=undefined;lastError=undefined;
      if(config)return beat();
    },
    pairingHash:()=>{const config=options.read();return config?createHash('sha256').update(config.token).digest('hex'):undefined;},
    describe: () => {
      const config=options.read();
      return {version:EXECUTOR_WATCHDOG_VERSION,configured:!!config,verifyBeat:true,
        lastBeatAt,lastError};
    },
  };
}
