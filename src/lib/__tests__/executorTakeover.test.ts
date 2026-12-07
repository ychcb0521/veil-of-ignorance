// @vitest-environment node
// 【用户要求】2026-12-07 executor-exit-takeover-v1：网页断开 2 分钟后执行端接管退出判定；币安已挂好止盈止损的交给交易所；
// 其余仓位策略触发任何卖出就全仓平，没触发就继续持有；不买。
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { serveUsdtFollower } from '../../../scripts/usdt-follow-server';
import { createUsdtExchange } from '../../../scripts/usdt-exchange';
import { openUsdtFollowStore } from '../../../scripts/usdt-follow-store';
import { watchdogIncidents } from '../../../scripts/usdt-watchdog';
import { createExitTakeover, takeoverTrigger, TAKEOVER_SILENCE_MS, type TakeoverCandidate } from '../../../scripts/usdt-exit-takeover';
import type { QualityResult } from '../fish/quality';

const minute = 60_000, t0 = Date.UTC(2026, 11, 7, 8);
const base = (end: number, patch: Partial<QualityResult> = {}): QualityResult =>
  ({ key: 'k', sampleId: 's', groupId: 'g', evaluatedAt: end, status: 'open', entryTime: t0, entryPrice: 4, endTime: end, endPrice: 4, ...patch });
const candidate = (patch: Partial<TakeoverCandidate> = {}): TakeoverCandidate => ({ id: 'c1', symbol: 'AKEUSDT', key: 'key-1', unsettled: false,
  exchangeProtected: false, actionIds: ['open'], watch: { sample: { id: 's', source: { symbol: 'AKEUSDT' } } as never, monitor: {} as never, buyAt: t0, base: base(t0 + minute) }, ...patch });

function setup(options: { candidates?: TakeoverCandidate[]; results?: QualityResult[]; enabled?: boolean; pageAt?: number } = {}) {
  let now = t0 + 10 * minute + 5_000;
  const queued: unknown[][] = [];
  const follower = { processing: false, tick: vi.fn(async () => undefined),
    takeoverCandidates: vi.fn(() => options.candidates ?? [candidate()]),
    queueTakeover: vi.fn((...args: unknown[]) => { queued.push(args); return true; }) };
  const results = [...(options.results ?? [])];
  const evaluate = vi.fn(async (...args: unknown[]) => results.shift() ?? base(args[3] as number));
  let pageAt = options.pageAt ?? now - TAKEOVER_SILENCE_MS;
  const takeover = createExitTakeover({ follower, enabled: () => options.enabled ?? true, pageAt: () => pageAt, authorized: () => true,
    evaluate: evaluate as never, clock: () => now });
  return { takeover, follower, evaluate, queued, advance: (ms: number) => { now += ms; }, contact: () => { pageAt = now; }, now: () => now };
}

describe('takeoverTrigger', () => {
  it('turns any strategy sell into a full-close trigger and ignores a quiet minute', () => {
    expect(takeoverTrigger(base(t0), base(t0 + minute))).toBeUndefined();
    expect(takeoverTrigger(base(t0), base(t0 + minute, { status: 'closed', endTime: t0 + minute, reason: '静态回撤' }))).toMatchObject({ at: t0 + minute, note: expect.stringContaining('策略触发退出') });
    expect(takeoverTrigger(base(t0), base(t0 + minute, { mirrorFill: { at: t0 + 30_000, fraction: 0.5 } as never }))).toMatchObject({ at: t0 + 30_000, note: '策略触发镜像止盈' });
    expect(takeoverTrigger(base(t0, { mirrorFill: { at: 1, fraction: 0.5 } as never }), base(t0 + minute, { mirrorFill: { at: 1, fraction: 0.5 } as never }))).toBeUndefined();
    expect(takeoverTrigger(base(t0), base(t0 + minute, { additionReductions: [{ at: t0 + 40_000, fraction: 0.3 }] as never }))).toMatchObject({ note: '策略触发减仓' });
  });
});

describe('createExitTakeover', () => {
  it('stays idle while the page is in contact or the switch is off', async () => {
    const recent = setup({ pageAt: t0 + 9 * minute });
    await recent.takeover.poll();
    expect(recent.evaluate).not.toHaveBeenCalled();
    expect(recent.takeover.describe()).toMatchObject({ enabled: true, active: false });
    const off = setup({ enabled: false });
    await off.takeover.poll();
    expect(off.evaluate).not.toHaveBeenCalled();
    expect(off.takeover.describe().enabled).toBe(false);
  });

  it('replays the frozen template once per closed minute from the page checkpoint, then from its own', async () => {
    const run = setup();
    await run.takeover.poll();
    const through = t0 + 10 * minute;
    expect(run.evaluate).toHaveBeenCalledTimes(1);
    expect(run.evaluate.mock.calls[0][0]).toMatchObject({ exitAudit: true });
    expect(run.evaluate.mock.calls[0][3]).toBe(through);
    expect(run.evaluate.mock.calls[0][5]).toMatchObject({ endTime: t0 + minute });
    await run.takeover.poll();
    expect(run.evaluate).toHaveBeenCalledTimes(1);
    run.advance(minute);
    await run.takeover.poll();
    expect(run.evaluate).toHaveBeenCalledTimes(2);
    expect(run.evaluate.mock.calls[1][5]).toMatchObject({ endTime: through });
    expect(run.queued).toEqual([]);
    expect(run.takeover.describe()).toMatchObject({ active: true, watching: 1, exchangeProtected: 0 });
  });

  it('closes the whole position when the strategy triggers any sell', async () => {
    const run = setup({ results: [base(t0 + 10 * minute, { mirrorFill: { at: t0 + 9 * minute, fraction: 0.5 } as never })] });
    await run.takeover.poll();
    expect(run.queued).toEqual([['c1', 'key-1', { id: 'close', at: t0 + 9 * minute, action: 'close' }, '执行端接管：策略触发镜像止盈，全仓平', run.now()]]);
    expect(run.follower.tick).toHaveBeenCalled();
    expect(run.takeover.describe().decisions).toHaveLength(1);
  });

  it('leaves exchange-protected and unsettled positions alone', async () => {
    const run = setup({ candidates: [candidate({ exchangeProtected: true }), candidate({ id: 'c2', unsettled: true })] });
    await run.takeover.poll();
    expect(run.evaluate).not.toHaveBeenCalled();
    expect(run.takeover.describe()).toMatchObject({ active: true, watching: 0, exchangeProtected: 1 });
  });

  it('records failures for the watchdog and hands back when the page returns', async () => {
    const run = setup({ results: [base(t0, { status: 'error', reason: '行情读取失败' })] });
    await run.takeover.poll();
    expect(run.takeover.failures()).toMatchObject([{ id: 'c1', symbol: 'AKEUSDT', text: '行情读取失败' }]);
    run.contact();
    await run.takeover.poll();
    expect(run.takeover.describe()).toMatchObject({ active: false, failures: [] });
  });
});

describe('executor-exit-takeover-v1 server and watchdog', () => {
  it('is on by default, toggles only on the execution path, and reports in the snapshot', async () => {
    const owner = 'fixture', token = 'c'.repeat(64), allowedOrigin = 'http://127.0.0.1:49184';
    const store = openUsdtFollowStore(':memory:', 'synthetic-account', owner);
    const signed = vi.fn(async () => { throw Error('must not trade'); });
    const server = serveUsdtFollower({ owner, token, exchange: createUsdtExchange(signed), store, mode: 'one-way', startedAt: Date.now(), allowedOrigin, port: 0 });
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const send = (path: string, body: object) => fetch(base + path, { method: 'POST',
      headers: { Origin: allowedOrigin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ owner, ...body }) });
    try {
      const status = await (await send('/api/usdt-follow/safe', { command: 'status' })).json();
      expect(status.exitTakeover).toMatchObject({ version: 'executor-exit-takeover-v1', enabled: true, active: false });
      expect((await send('/api/usdt-follow/safe', { command: 'exit-takeover-config', enabled: 'no' })).status).toBe(400);
      const off = await (await send('/api/usdt-follow/safe', { command: 'exit-takeover-config', enabled: false })).json();
      expect(off.exitTakeover.enabled).toBe(false);
      expect(store.local('exit-takeover')).toEqual({ enabled: false });
      await send('/api/usdt-follow', { command: 'exit-takeover-config', enabled: true });
      expect(store.local('exit-takeover')).toEqual({ enabled: false });
      expect(signed).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      store.close();
    }
  });

  it('the watchdog says the executor has taken over, and reports positions it cannot evaluate after 5 minutes', async () => {
    const row = { id: 'c1', symbol: 'AKEUSDT', held: true, blocked: false, stopUnconfirmed: false };
    const since = new Map<string, number>();
    const input = (now: number) => ({ now, rows: [row], lastPageAt: 0, startedAt: 0,
      takeover: { active: true, failures: [{ id: 'c1', symbol: 'AKEUSDT', text: '行情读取失败', since: 200_000 }] } });
    expect(watchdogIncidents(input(400_000), since).map(i => i.text)).toEqual([expect.stringContaining('执行端已接管 1 笔持仓的退出判定')]);
    expect(watchdogIncidents(input(500_000), since).map(i => i.kind).sort()).toEqual(['page', 'takeover']);
  });
});
