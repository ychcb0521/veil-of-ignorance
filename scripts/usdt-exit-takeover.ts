/**
 * executor-exit-takeover-v1（2026-12-07 用户要求，默认开启）：网页断开 2 分钟后，执行端接管普通跟单仓位的退出判定。
 *
 * 按标的各自情况处理，不一概而论：
 * - 币安上已同时挂好止盈和止损委托的仓位，完全交给交易所，执行端不管；
 * - 其余仓位每根 1 分钟 K 线收盘后，用冻结模板从网页最后的检查点续算（与网页同一套持仓监测代码，只读已收盘行情）。
 *   策略一旦触发任何卖出（退出、镜像止盈、减仓），执行端全仓平；策略没触发就继续持有。
 * - 不买：加仓和新开仓都等网页回来。
 *
 * 网页一联系执行端就交还：正在算的一轮作废，之后不再新增判定。已排入的全平照常执行。
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { readPageInstantMonitor } from '../src/hooks/useFish';
import { instantMonitorExitDue, instantMonitorSale } from '../src/lib/fish/instantMonitorExecution';
import type { QualityResult } from '../src/lib/fish/quality';
import type { UsdtFollowAction } from '../src/lib/fish/usdtFollow';
import type { InstantMonitorSettings } from '../src/lib/fish/instantMonitorSettings';
import type { InstantPositionSettings } from '../src/lib/fish/instantPositionSettings';
import type { QualitySample } from '../src/lib/fish/quality';

export const EXIT_TAKEOVER_VERSION = 'executor-exit-takeover-v1';
export const TAKEOVER_SILENCE_MS = 2 * 60_000;
const MINUTE = 60_000, CLOSE_GRACE = 1000, RETRY_MS = 15_000;

export interface TakeoverCandidate {
  id: string; symbol: string; key: string; unsettled: boolean; exchangeProtected: boolean; actionIds: string[];
  watch: { sample: QualitySample; monitor: InstantMonitorSettings; buyAt: number; base: QualityResult; position?: InstantPositionSettings };
}
export interface TakeoverFollower {
  takeoverCandidates(): TakeoverCandidate[];
  queueTakeover(id: string, key: string, action: UsdtFollowAction, note: string, at?: number): boolean;
  tick(): Promise<unknown>;
  readonly processing: boolean;
}
export interface TakeoverDecision { id: string; symbol: string; at: number; signalAt: number; note: string }
export interface TakeoverFailure { id: string; symbol: string; text: string; since: number }

/** The sell the strategy reached between the page checkpoint and this replay, if any. Every sell becomes a full close. */
export function takeoverTrigger(base: QualityResult, result: QualityResult): { at: number; note: string } | undefined {
  if (instantMonitorExitDue(result))
    return { at: instantMonitorSale(result).at, note: '策略触发退出' + (result.exitSnapshot?.cause?.label || result.reason ? ' · ' + (result.exitSnapshot?.cause?.label || result.reason) : '') };
  if (!base.mirrorFill && result.mirrorFill) return { at: result.mirrorFill.at, note: '策略触发镜像止盈' };
  const before = base.additionReductions?.length ?? 0;
  const reduction = (result.additionReductions ?? []).slice(before).find(fill => fill.fraction > 0);
  if (reduction) return { at: reduction.at, note: '策略触发减仓' };
  return undefined;
}

export function createExitTakeover(options: {
  follower: TakeoverFollower; enabled: () => boolean; pageAt: () => number; authorized: () => boolean;
  evaluate: typeof readPageInstantMonitor; clock?: () => number;
}) {
  const { follower, evaluate } = options, clock = options.clock ?? Date.now;
  const advanced = new Map<string, { pageEnd: number; base: QualityResult }>();
  const done = new Map<string, number>(), retryAt = new Map<string, number>();
  const failures = new Map<string, TakeoverFailure>();
  const decisions: TakeoverDecision[] = [];
  let running: AbortController | undefined, since: number | undefined, watching = 0, protectedCount = 0;

  const active = () => options.enabled() && options.authorized() && clock() - options.pageAt() >= TAKEOVER_SILENCE_MS;
  const fail = (candidate: TakeoverCandidate, text: string) => {
    failures.set(candidate.id, { id: candidate.id, symbol: candidate.symbol, text, since: failures.get(candidate.id)?.since ?? clock() });
    retryAt.set(candidate.id, clock() + RETRY_MS);
  };

  async function step(candidate: TakeoverCandidate, through: number, signal: AbortSignal) {
    const page = candidate.watch.base, saved = advanced.get(candidate.id);
    const base = saved && saved.pageEnd === page.endTime ? saved.base : page;
    if (through <= base.endTime!) { done.set(candidate.id, through); return; }
    let result: QualityResult;
    try {
      const now = clock();
      result = await evaluate({ ...candidate.watch.sample, exitAudit: true, mirrorLiveAt: now }, candidate.watch.monitor,
        candidate.watch.buyAt, through, signal, base, now, candidate.watch.position);
      signal.throwIfAborted();
      if (result.status !== 'open' && result.status !== 'closed') throw Error(result.reason || '等待行情');
      if (result.sampleId !== base.sampleId || result.groupId !== base.groupId || result.entryTime !== base.entryTime || result.entryPrice !== base.entryPrice)
        throw Error('策略检查点与仓位待核对');
    } catch (error) {
      if (signal.aborted) return;
      fail(candidate, error instanceof Error ? error.message : '等待行情');
      return;
    }
    const trigger = takeoverTrigger(base, result);
    if (!trigger) {
      if (result.endTime !== through) { fail(candidate, '等待完整行情'); return; }
      advanced.set(candidate.id, { pageEnd: page.endTime!, base: result });
      done.set(candidate.id, through);
      failures.delete(candidate.id);
      return;
    }
    if (candidate.actionIds.includes('close')) { fail(candidate, '原平仓指令待核对'); return; }
    while (follower.processing && !signal.aborted) await delay(25);
    if (signal.aborted) return;
    const note = '执行端接管：' + trigger.note + '，全仓平';
    if (!follower.queueTakeover(candidate.id, candidate.key, { id: 'close', at: trigger.at, action: 'close' }, note, clock())) {
      retryAt.set(candidate.id, clock() + 1000);
      return;
    }
    decisions.push({ id: candidate.id, symbol: candidate.symbol, at: clock(), signalAt: trigger.at, note });
    decisions.splice(0, Math.max(0, decisions.length - 10));
    failures.delete(candidate.id);
    done.set(candidate.id, through);
    void follower.tick();
  }

  async function poll() {
    if (!active()) {
      running?.abort();
      since = undefined;
      advanced.clear(); done.clear(); retryAt.clear(); failures.clear();
      return;
    }
    since ??= clock();
    if (running) return;
    const all = follower.takeoverCandidates();
    const candidates = all.filter(candidate => !candidate.exchangeProtected && !candidate.unsettled);
    watching = candidates.length;
    protectedCount = all.filter(candidate => candidate.exchangeProtected).length;
    const ids = new Set(candidates.map(candidate => candidate.id));
    for (const map of [advanced, done, retryAt, failures]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
    const through = Math.floor((clock() - CLOSE_GRACE) / MINUTE) * MINUTE;
    const due = candidates.filter(candidate => (done.get(candidate.id) ?? 0) < through && (retryAt.get(candidate.id) ?? 0) <= clock());
    if (!due.length) return;
    const task = new AbortController();
    running = task;
    try {
      for (const candidate of due) {
        if (!active() || task.signal.aborted) break;
        await step(candidate, through, task.signal);
      }
    } finally { if (running === task) running = undefined; }
  }

  return {
    poll,
    get active() { return since !== undefined; },
    interrupt: () => running?.abort(),
    failures: () => [...failures.values()],
    describe: () => ({ version: EXIT_TAKEOVER_VERSION, enabled: options.enabled(), active: since !== undefined,
      ...(since !== undefined ? { since, watching, exchangeProtected: protectedCount } : {}),
      decisions: [...decisions], failures: [...failures.values()].map(({ symbol, text, since }) => ({ symbol, text, since })) }),
  };
}
