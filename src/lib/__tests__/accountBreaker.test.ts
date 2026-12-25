// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { accountBreakerReason, createAccountBreaker, readDailyLoss, utc8DayStart, validAccountBreakerConfig,
  type AccountBreakerConfig, type AccountBreakerState } from '../../../scripts/usdt-account-breaker';
import { watchdogIncidents } from '../../../scripts/usdt-watchdog';
import { accountBreakerSettings } from '../fish/executorBreaker';

const DAY0 = Date.UTC(2026, 11, 6, 16); // 2026-12-07 00:00 UTC+8
const row = (time: number, incomeType: string, income: string, asset = 'USDT') => ({ time, incomeType, income, asset });

function harness(income: () => unknown[], equity: () => string, config: AccountBreakerConfig) {
  let now = DAY0 + 3_600_000, paused = false, pauses = 0, resumes = 0;
  const saved: { config?: AccountBreakerConfig; state?: AccountBreakerState } = { config };
  const breaker = createAccountBreaker({
    read: async (_m, path) => path === '/fapi/v1/income' ? income() : { totalMarginBalance: equity() },
    load: () => saved,
    saveConfig: next => { saved.config = next; },
    saveState: next => { saved.state = next; },
    follower: { get paused() { return paused; }, pauseNewOrders: () => { paused = true; pauses++; }, resumeNewOrders: () => { paused = false; resumes++; } },
    clock: () => now,
  });
  return { breaker, saved, advance: (ms: number) => { now += ms; }, get paused() { return paused; }, set paused(v: boolean) { paused = v; },
    get pauses() { return pauses; }, get resumes() { return resumes; } };
}

describe('account-circuit-breaker-v1', () => {
  it('starts the day at 00:00 UTC+8', () => {
    expect(utc8DayStart(DAY0)).toBe(DAY0);
    expect(utc8DayStart(DAY0 + 86_399_999)).toBe(DAY0);
    expect(utc8DayStart(DAY0 - 1)).toBe(DAY0 - 86_400_000);
  });

  it('sums realized PnL, commission and funding in stablecoins only, ignoring transfers and BNB fees', async () => {
    const rows = [row(1, 'REALIZED_PNL', '-30'), row(2, 'COMMISSION', '-1.5'), row(3, 'FUNDING_FEE', '0.5'),
      row(4, 'TRANSFER', '-500'), row(5, 'COMMISSION', '-0.2', 'BNB'), row(6, 'REALIZED_PNL', '-2', 'USDC')];
    expect(await readDailyLoss(async () => rows, 0, 10)).toBeCloseTo(33);
  });

  it('pages full income pages without double counting the boundary millisecond', async () => {
    const all = Array.from({ length: 1500 }, (_, i) => row(Math.floor(i / 2), 'REALIZED_PNL', '-1'));
    const read = async (_m: 'GET', _p: string, params?: Record<string, string>) => {
      const from = Number(params!.startTime);
      return all.filter(r => r.time >= from).slice(0, 1000);
    };
    expect(await readDailyLoss(read, 0, 10_000)).toBe(1500);
  });

  it('validates settings on both sides', () => {
    expect(() => validAccountBreakerConfig({ enabled: true })).toThrow('至少');
    expect(validAccountBreakerConfig({ enabled: true, maxLossUsdt: 50 })).toEqual({ enabled: true, maxLossUsdt: 50 });
    expect(() => validAccountBreakerConfig({ enabled: true, maxDrawdownPct: 120 })).toThrow();
    expect(accountBreakerSettings(true, '', '5')).toEqual({ enabled: true, maxDrawdownPct: 5 });
    expect(accountBreakerSettings(false, '', '')).toEqual({ enabled: false });
    expect(() => accountBreakerSettings(true, 'abc', '')).toThrow();
  });

  it('names the first threshold reached', () => {
    const state = { day: DAY0, equityBase: 1000, lossOffset: 0 };
    expect(accountBreakerReason({ enabled: true, maxLossUsdt: 50 }, state, { at: 0, loss: 49.9, equity: 950 })).toBeUndefined();
    expect(accountBreakerReason({ enabled: true, maxLossUsdt: 50 }, state, { at: 0, loss: 50, equity: 950 })).toContain('50 USDT');
    expect(accountBreakerReason({ enabled: true, maxDrawdownPct: 10 }, state, { at: 0, loss: 0, equity: 900 })).toContain('10%');
  });

  it('pauses new orders on a trip, survives the next day, and only a manual reset re-arms from the current loss', async () => {
    let income: unknown[] = [row(DAY0 + 1, 'REALIZED_PNL', '-20')];
    const h = harness(() => income, () => '1000', { enabled: true, maxLossUsdt: 50 });
    await h.breaker.poll();
    expect(h.paused).toBe(false);
    expect(h.saved.state).toMatchObject({ day: DAY0, equityBase: 1000, lossOffset: 0 });
    expect(h.breaker.describe()).toMatchObject({ lossUsdt: 20, equity: 1000 });

    h.advance(30_000); income = [...income, row(DAY0 + 2, 'REALIZED_PNL', '-40')];
    expect(h.breaker.poll()).toBeUndefined(); // once a minute
    h.advance(30_000); await h.breaker.poll();
    expect(h.paused).toBe(true);
    expect(h.saved.state!.tripped).toMatchObject({ pausedByBreaker: true });
    expect(h.breaker.tripped).toBe(true);
    expect(h.breaker.incident()).toMatchObject({ failed: false, text: expect.stringContaining('当日亏损达到上限 50 USDT') });

    h.advance(86_400_000); income = []; await h.breaker.poll();
    expect(h.breaker.tripped).toBe(true);
    expect(h.saved.state!.day).toBe(DAY0 + 86_400_000);

    income = [row(DAY0 + 86_400_001, 'REALIZED_PNL', '-45')];
    await h.breaker.reset();
    expect(h.paused).toBe(false);
    expect(h.resumes).toBe(1);
    expect(h.saved.state).toMatchObject({ lossOffset: 45, equityBase: 1000 });
    expect(h.saved.state!.tripped).toBeUndefined();

    h.advance(60_000); income = [...income, row(DAY0 + 86_400_002, 'REALIZED_PNL', '-10')];
    await h.breaker.poll();
    expect(h.paused).toBe(false); // only 10 more since the reset
    h.advance(60_000); income = [...income, row(DAY0 + 86_400_003, 'REALIZED_PNL', '-40')];
    await h.breaker.poll();
    expect(h.breaker.tripped).toBe(true);
    expect(h.paused).toBe(true);
  });

  it('keeps a manual pause when released, and turning off drops the trip', async () => {
    const h = harness(() => [], () => '850', { enabled: true, maxDrawdownPct: 10 });
    h.saved.state = { day: DAY0, equityBase: 1000, lossOffset: 0 };
    h.paused = true;
    await h.breaker.poll();
    expect(h.saved.state!.tripped).toMatchObject({ pausedByBreaker: false });
    expect(h.pauses).toBe(0);
    await h.breaker.reset();
    expect(h.paused).toBe(true);
    expect(h.resumes).toBe(0);

    h.advance(60_000); await h.breaker.poll(); // 850 is the new base, no trip
    expect(h.saved.state!.tripped).toBeUndefined();
    h.saved.state = { ...h.saved.state!, tripped: { at: 1, reason: 'x', pausedByBreaker: true } };
    h.breaker.configure({ enabled: false });
    expect(h.saved.state!.tripped).toBeUndefined();
    expect(h.breaker.tripped).toBe(false);
  });

  it('reports a failing account read to the watchdog after 5 minutes and a trip at once', async () => {
    const h = harness(() => { throw Error('网络超时'); }, () => '1', { enabled: true, maxLossUsdt: 5 });
    await h.breaker.poll();
    const failed = h.breaker.incident()!;
    expect(failed).toMatchObject({ failed: true, text: expect.stringContaining('网络超时') });
    const since = new Map<string, number>();
    const base = { rows: [], lastPageAt: failed.since, startedAt: 0 };
    expect(watchdogIncidents({ ...base, now: failed.since, breaker: failed }, since)).toEqual([]);
    expect(watchdogIncidents({ ...base, now: failed.since + 300_000, breaker: failed }, since)).toEqual([
      { kind: 'breaker', text: failed.text, since: failed.since }]);
    expect(watchdogIncidents({ ...base, now: 10, breaker: { text: '账户熔断已触发', since: 10, failed: false } }, new Map()))
      .toEqual([{ kind: 'breaker', text: '账户熔断已触发', since: 10 }]);
  });
});
