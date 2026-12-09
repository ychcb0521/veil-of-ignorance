// 【用户要求】2026-12-06 live-entry-v2：首仓有效期从入选确认起算，旧方案不变。
import { describe, expect, it } from 'vitest';
import { lateEntryPriceValid, liveEntryConfirmationValid, liveEntryWindowStart, LIVE_ENTRY_V2, validUsdtLiveEntry } from '../usdtLiveEntry';
import { wantsLiveEntryV2 } from '../usdtLiveEntryV2';
import type { QualityGroup } from '../quality';
import { freezeQualityPlan, qualityPlanVersions } from '../qualityPlanVersions';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '../qualityStaticDrawdownSell';

describe('live-entry-v2 rules', () => {
  it('v1 keeps the 120-second capture window; v2 allows up to 30 minutes until confirmation', () => {
    expect(liveEntryConfirmationValid(1000, 121_000, false)).toBe(true);
    expect(liveEntryConfirmationValid(1000, 121_001, false)).toBe(false);
    expect(liveEntryConfirmationValid(1000, 121_001, true)).toBe(true);
    expect(liveEntryConfirmationValid(1000, 1000 + 30 * 60_000, true)).toBe(true);
    expect(liveEntryConfirmationValid(1000, 1001 + 30 * 60_000, true)).toBe(false);
    expect(liveEntryConfirmationValid(2000, 1000, true)).toBe(false);
  });

  it('the opening window starts at confirmation only for v2 entries', () => {
    expect(liveEntryWindowStart({ capturedAt: 10, confirmedAt: 500 })).toBe(10);
    expect(liveEntryWindowStart({ capturedAt: 10, confirmedAt: 500, entryVersion: LIVE_ENTRY_V2 })).toBe(500);
  });

  it('late price check: at most 1% above the simulated entry', () => {
    expect(lateEntryPriceValid(4.04, 4)).toBe(true);
    expect(lateEntryPriceValid(4.0401, 4)).toBe(false);
    expect(lateEntryPriceValid(4, undefined)).toBe(false);
    expect(lateEntryPriceValid(NaN, 4)).toBe(false);
  });

  it('a v2 entry must carry its confirmation; a v1 entry over 120 s stays invalid', () => {
    const base = { admittedAt: 400_000, notional: 100, leverage: 5 };
    const entry = { version: 1 as const, capturedAt: 100_000, confirmedAt: 400_000, templateId: 't', notional: 100, leverage: 5 };
    expect(validUsdtLiveEntry({ ...base, liveEntry: entry })).toBe(false);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryVersion: LIVE_ENTRY_V2 } })).toBe(true);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, confirmedAt: undefined, entryVersion: LIVE_ENTRY_V2 } })).toBe(false);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryVersion: 'other' as typeof LIVE_ENTRY_V2 } })).toBe(false);
  });

  it('router plans opt in only when both branches do', () => {
    const on = { liveEntryVersion: LIVE_ENTRY_V2 } as QualityGroup, off = {} as QualityGroup;
    expect(wantsLiveEntryV2(on)).toBe(true);
    expect(wantsLiveEntryV2(off)).toBe(false);
    expect(wantsLiveEntryV2({ router: { structure: on, attack: off } } as QualityGroup)).toBe(false);
    expect(wantsLiveEntryV2({ router: { structure: on, attack: on } } as QualityGroup)).toBe(true);
  });

  it('freezes as its own version entry without touching plans that do not opt in', () => {
    const base = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    const before = qualityPlanVersions(base);
    expect(before.some(entry => entry.key === 'live-entry')).toBe(false);
    const after = qualityPlanVersions({ ...base, liveEntryVersion: LIVE_ENTRY_V2 });
    expect(after.find(entry => entry.key === 'live-entry')).toMatchObject({ version: LIVE_ENTRY_V2, part: '币安实盘' });
    expect(after.filter(entry => entry.key !== 'live-entry')).toEqual(before);
    expect(freezeQualityPlan({ ...base, liveEntryVersion: LIVE_ENTRY_V2 }).frozenVersions?.some(entry => entry.key === 'live-entry')).toBe(true);
  });
});

// 【用户要求】2026-12-07 放宽首仓有效期：v3/v4 新增，v1/v2 原样。
describe('live-entry-v3 / v4 rules', () => {
  it('validates the window field only together with its legacy fallback', async () => {
    const { LIVE_ENTRY_V3, LIVE_ENTRY_V4 } = await import('../usdtLiveEntry');
    const base = { admittedAt: 400_000, notional: 100, leverage: 5 };
    const entry = { version: 1 as const, capturedAt: 150_000, confirmedAt: 400_000, templateId: 't', notional: 100, leverage: 5 };
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: LIVE_ENTRY_V3 } })).toBe(true);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, capturedAt: 99_999, entryWindow: LIVE_ENTRY_V3 } })).toBe(false);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: LIVE_ENTRY_V3, entryVersion: LIVE_ENTRY_V2 } })).toBe(false);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: LIVE_ENTRY_V4 } })).toBe(false);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: LIVE_ENTRY_V4, entryVersion: LIVE_ENTRY_V2 } })).toBe(true);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: 'live-entry-v9' as typeof LIVE_ENTRY_V3 } })).toBe(false);
  });

  it('deadlines and late price limits per version', async () => {
    const { liveEntryDeadline, liveEntryPriceAllows, LIVE_ENTRY_V3, LIVE_ENTRY_V4 } = await import('../usdtLiveEntry');
    expect(liveEntryDeadline({ capturedAt: 0, confirmedAt: 50_000 })).toBe(120_000);
    expect(liveEntryDeadline({ capturedAt: 0, confirmedAt: 50_000, entryVersion: LIVE_ENTRY_V2 })).toBe(170_000);
    expect(liveEntryDeadline({ capturedAt: 0, confirmedAt: 50_000, entryWindow: LIVE_ENTRY_V3 })).toBe(300_000);
    expect(liveEntryDeadline({ capturedAt: 0, confirmedAt: 50_000, entryVersion: LIVE_ENTRY_V2, entryWindow: LIVE_ENTRY_V4 })).toBe(350_000);
    expect(liveEntryDeadline({ capturedAt: 0, confirmedAt: 29 * 60_000, entryVersion: LIVE_ENTRY_V2, entryWindow: LIVE_ENTRY_V4 })).toBe(30 * 60_000);
    const v4 = { capturedAt: 0, entryVersion: LIVE_ENTRY_V2, entryWindow: LIVE_ENTRY_V4 };
    expect(liveEntryPriceAllows(v4, 300_000, 9, 4)).toBe(true);
    expect(liveEntryPriceAllows(v4, 300_001, 4.12, 4)).toBe(true);
    expect(liveEntryPriceAllows(v4, 300_001, 4.1201, 4)).toBe(false);
    expect(liveEntryPriceAllows(v4, 300_001, 1, 4)).toBe(true);
    expect(liveEntryPriceAllows({ capturedAt: 0, entryVersion: LIVE_ENTRY_V2 }, 120_001, 4.1, 4)).toBe(false);
    expect(liveEntryPriceAllows({ capturedAt: 0, entryWindow: LIVE_ENTRY_V3 }, 999_999, 9, 4)).toBe(true);
  });

  it('freezes v3/v4 as their own version entries and routers need matching branches', async () => {
    const { LIVE_ENTRY_V3, LIVE_ENTRY_V4, liveEntryVersionOf } = await import('../usdtLiveEntryV2');
    const base = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    const before = qualityPlanVersions(base);
    for (const version of [LIVE_ENTRY_V3, LIVE_ENTRY_V4]) {
      const after = qualityPlanVersions({ ...base, liveEntryVersion: version });
      expect(after.find(entry => entry.key === 'live-entry')).toMatchObject({ version, part: '币安实盘' });
      expect(after.filter(entry => entry.key !== 'live-entry')).toEqual(before);
    }
    expect(() => qualityPlanVersions({ ...base, liveEntryVersion: 'live-entry-v9' as typeof LIVE_ENTRY_V3 })).toThrow('无法识别');
    const v3 = { liveEntryVersion: LIVE_ENTRY_V3 } as QualityGroup, v4 = { liveEntryVersion: LIVE_ENTRY_V4 } as QualityGroup;
    expect(liveEntryVersionOf({ router: { structure: v3, attack: v3 } } as QualityGroup)).toBe(LIVE_ENTRY_V3);
    expect(liveEntryVersionOf({ router: { structure: v3, attack: v4 } } as QualityGroup)).toBeUndefined();
  });

  it('supports live-entry-v5 (300s from capture with +2.5% price cap) without changing v1/v2/v3/v4', async () => {
    const { liveEntryDeadline, liveEntryPriceAllows, LIVE_ENTRY_V5 } = await import('../usdtLiveEntry');
    const { liveEntryVersionOf } = await import('../usdtLiveEntryV2');
    const base = { admittedAt: 400_000, notional: 100, leverage: 5 };
    const entry = { version: 2 as const, capturedAt: 100_000, confirmedAt: 400_000, templateId: 't', notional: 100, leverage: 5 };

    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: LIVE_ENTRY_V5 } })).toBe(true);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, capturedAt: 99_999, entryWindow: LIVE_ENTRY_V5 } })).toBe(false);
    expect(validUsdtLiveEntry({ ...base, liveEntry: { ...entry, entryWindow: LIVE_ENTRY_V5, entryVersion: LIVE_ENTRY_V2 } })).toBe(false);

    expect(liveEntryDeadline({ capturedAt: 0, confirmedAt: 50_000, entryWindow: LIVE_ENTRY_V5 })).toBe(300_000);
    const v5 = { capturedAt: 0, entryWindow: LIVE_ENTRY_V5 };
    // 全程（含第 0ms、60s、300s）均检查卖一价 <= 模拟盘入场价 * 1.025
    expect(liveEntryPriceAllows(v5, 0, 4.10, 4)).toBe(true);
    expect(liveEntryPriceAllows(v5, 0, 4.1001, 4)).toBe(false);
    expect(liveEntryPriceAllows(v5, 60_000, 4.10, 4)).toBe(true);
    expect(liveEntryPriceAllows(v5, 60_000, 4.11, 4)).toBe(false);
    expect(liveEntryPriceAllows(v5, 300_000, 3.8, 4)).toBe(true);

    const planBase = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    const after = qualityPlanVersions({ ...planBase, liveEntryVersion: LIVE_ENTRY_V5 });
    expect(after.find(e => e.key === 'live-entry')).toMatchObject({ version: LIVE_ENTRY_V5, part: '币安实盘' });
    expect(freezeQualityPlan({ ...planBase, liveEntryVersion: LIVE_ENTRY_V5 }).frozenVersions?.some(e => e.key === 'live-entry' && e.version === LIVE_ENTRY_V5)).toBe(true);
    expect(liveEntryVersionOf({ liveEntryVersion: LIVE_ENTRY_V5 } as QualityGroup)).toBe(LIVE_ENTRY_V5);
  });
});
