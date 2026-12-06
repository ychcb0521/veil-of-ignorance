import { describe, expect, it } from 'vitest';
import { LIVE_ADDITION_V2, lateAdditionPriceValid, wantsLiveAdditionV2 } from '../usdtLiveAddition';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '../qualityStaticDrawdownSell';
import { qualityPlanVersions } from '../qualityPlanVersions';
import { assessUsdtLiveCompatibility } from '../usdtLiveCompatibility';

describe('live-addition-v2', () => {
  const base = () => makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);

  it('is opt-in per plan and needs both router branches', () => {
    const plan = base(), on = { ...plan, liveAdditionVersion: LIVE_ADDITION_V2 };
    expect(wantsLiveAdditionV2(undefined)).toBe(false);
    expect(wantsLiveAdditionV2(plan)).toBe(false);
    expect(wantsLiveAdditionV2(on)).toBe(true);
    expect(wantsLiveAdditionV2({ ...plan, router: { structure: on, attack: plan } } as never)).toBe(false);
    expect(wantsLiveAdditionV2({ ...plan, router: { structure: on, attack: on } } as never)).toBe(true);
  });

  it('accepts a late ask only within 1% above the signal price', () => {
    expect(lateAdditionPriceValid(4.04, 4)).toBe(true);
    expect(lateAdditionPriceValid(3.5, 4)).toBe(true);
    expect(lateAdditionPriceValid(4.0401, 4)).toBe(false);
    expect(lateAdditionPriceValid(4, undefined)).toBe(false);
    expect(lateAdditionPriceValid(NaN, 4)).toBe(false);
  });

  it('freezes the rule in the plan version list only when chosen', () => {
    const plan = base();
    expect(qualityPlanVersions(plan).some(e => e.key === 'live-addition')).toBe(false);
    expect(qualityPlanVersions({ ...plan, liveAdditionVersion: LIVE_ADDITION_V2 }).find(e => e.key === 'live-addition')?.version).toBe(LIVE_ADDITION_V2);
    expect(() => qualityPlanVersions({ ...plan, liveAdditionVersion: 'live-addition-v9' as never })).toThrow('实盘加仓执行口径');
  });

  it('warns on the page that the executor must be updated first', () => {
    const plan = base();
    const warns = (p: typeof plan) => assessUsdtLiveCompatibility(p).warnings.filter(w => w.includes(LIVE_ADDITION_V2));
    expect(warns(plan)).toHaveLength(0);
    expect(warns({ ...plan, liveAdditionVersion: LIVE_ADDITION_V2 })).toHaveLength(1);
  });
});
