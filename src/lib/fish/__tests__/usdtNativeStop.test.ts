import { describe, expect, it } from 'vitest';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION, nativeStopVersionOf, roundStopToTick, tightestNativeStop, wantsTemplateLineNativeStop, wantsTightestNativeStop } from '../usdtNativeStop';
import { defaultBoxStop } from '../qualityBoxStop';
import { mirrorHardStopStage } from '../qualityMirrorHardStopStages';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE, templatePhaseStopLine } from '../qualityStaticDrawdownSell';
import { qualityPlanVersions } from '../qualityPlanVersions';
import { assessUsdtLiveCompatibility } from '../usdtLiveCompatibility';

describe('native-stop-tightest-v2', () => {
  it('rounds lines down and percent floors up on the tick grid', () => {
    expect(roundStopToTick(3.95049, 0.001, 'down')).toBe(3.95);
    expect(roundStopToTick(3.92039, 0.001, 'up')).toBe(3.921);
    expect(roundStopToTick(0.30000000000000004, 0.1, 'down')).toBe(0.3);
  });

  it('picks the highest reference and skips any at or above the bid', () => {
    const candidates = [
      { source: 'entry-static', price: 3.9203, round: 'up' },
      { source: 'box-line', price: 3.95, round: 'down' },
      { source: 'free-static', price: 3.7, round: 'up' },
      { source: 'addition-floor', price: undefined, round: 'up' },
    ] as const;
    expect(tightestNativeStop(candidates, 0.001)).toEqual({ trigger: 3.95, source: 'box-line' });
    expect(tightestNativeStop(candidates, 0.001, 3.95)).toEqual({ trigger: 3.921, source: 'entry-static' });
    expect(tightestNativeStop(candidates, 0.001, 3.6)).toBeUndefined();
    expect(tightestNativeStop([{ source: 'box-line', price: NaN, round: 'down' }], 0.001)).toBeUndefined();
  });

  it('is opt-in per plan and needs both router branches', () => {
    const plan = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    expect(wantsTightestNativeStop(plan)).toBe(false);
    const on = { ...plan, nativeStopVersion: NATIVE_STOP_TIGHTEST_VERSION };
    expect(wantsTightestNativeStop(on)).toBe(true);
    expect(wantsTightestNativeStop({ ...plan, router: { structure: on, attack: plan } } as never)).toBe(false);
    expect(wantsTightestNativeStop({ ...plan, router: { structure: on, attack: on } } as never)).toBe(true);
  });

  it('freezes the stop rule in the plan version list only when chosen', () => {
    const plan = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    expect(qualityPlanVersions(plan).some(e => e.key === 'native-stop')).toBe(false);
    const entry = qualityPlanVersions({ ...plan, nativeStopVersion: NATIVE_STOP_TIGHTEST_VERSION }).find(e => e.key === 'native-stop');
    expect(entry?.version).toBe(NATIVE_STOP_TIGHTEST_VERSION);
    expect(() => qualityPlanVersions({ ...plan, nativeStopVersion: 'native-stop-tightest-v9' as never })).toThrow('交易所止损口径');
  });

  it('warns on the page that the executor must be updated before v2 takes effect', () => {
    const plan = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    const warns = (p: typeof plan) => assessUsdtLiveCompatibility(p).warnings.filter(w => w.includes(NATIVE_STOP_TIGHTEST_VERSION));
    expect(warns(plan)).toHaveLength(0);
    expect(warns({ ...plan, nativeStopVersion: NATIVE_STOP_TIGHTEST_VERSION })).toHaveLength(1);
  });
});

describe('native-stop-template-lines-v3', () => {
  const base = () => makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
  const box = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, label: id, kind: 'box-stop', direction: '<=', threshold: 0, enabled: true, boxStop: defaultBoxStop([]), ...extra }) as never;
  const checkpoint = (states: Record<string, number>, additions = 0) => ({
    key: 'k', sampleId: 's', groupId: 'g', evaluatedAt: 10, status: 'open', endTime: 10,
    additionFills: Array.from({ length: additions }, (_, i) => ({ at: i + 1, price: 1, quantity: 1, notional: 1 })),
    boxStopStates: Object.fromEntries(Object.entries(states).map(([id, line]) => [id, { count: 0, line, confirmedAt: 5 }])),
  }) as never;

  it('is a separate opt-in version; v2 plans are untouched', () => {
    const plan = base();
    expect(nativeStopVersionOf({ ...plan, nativeStopVersion: NATIVE_STOP_TEMPLATE_LINES_VERSION })).toBe(NATIVE_STOP_TEMPLATE_LINES_VERSION);
    expect(wantsTemplateLineNativeStop({ ...plan, nativeStopVersion: NATIVE_STOP_TIGHTEST_VERSION })).toBe(false);
    expect(wantsTightestNativeStop({ ...plan, nativeStopVersion: NATIVE_STOP_TEMPLATE_LINES_VERSION })).toBe(false);
    const entry = qualityPlanVersions({ ...plan, nativeStopVersion: NATIVE_STOP_TEMPLATE_LINES_VERSION }).find(e => e.key === 'native-stop');
    expect(entry?.version).toBe(NATIVE_STOP_TEMPLATE_LINES_VERSION);
    const warns = assessUsdtLiveCompatibility({ ...plan, nativeStopVersion: NATIVE_STOP_TEMPLATE_LINES_VERSION }).warnings;
    expect(warns.some(w => w.includes(NATIVE_STOP_TEMPLATE_LINES_VERSION))).toBe(true);
  });

  it('reads only the template sell lines that apply to the current mirror stage', () => {
    const plan = { ...base(), holdingVetoes: [
      box('always'),
      box('before', { mirrorStage: mirrorHardStopStage('before') }),
      box('after', { mirrorStage: mirrorHardStopStage('after') }),
    ] };
    const states = checkpoint({ always: 3.8, before: 3.95, after: 3.9 });
    expect(templatePhaseStopLine(plan, states, false)).toBe(3.95);
    expect(templatePhaseStopLine(plan, states, true)).toBe(3.9);
    expect(templatePhaseStopLine({ ...plan, holdingVetoes: [box('always')] }, states, true)).toBe(3.8);
  });

  it('follows the holding-veto stage reached after additions', () => {
    const plan = { ...base(), holdingVetoes: [box('first')], vetoStages: [{ afterAdditions: 1, conditions: [box('staged')] }], vetoStageMode: 'replace' as const };
    expect(templatePhaseStopLine(plan, checkpoint({ first: 3.8, staged: 4.1 }, 0), false)).toBe(3.8);
    expect(templatePhaseStopLine(plan, checkpoint({ first: 3.8, staged: 4.1 }, 1), false)).toBe(4.1);
  });
});
