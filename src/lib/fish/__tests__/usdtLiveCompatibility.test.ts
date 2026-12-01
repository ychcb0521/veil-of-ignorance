import { describe, expect, it } from 'vitest';
import { BUILTIN_FEATURES } from '@/lib/deepDig/features';
import type { QualityResult } from '../quality';
import { defaultQualityAddition } from '../qualityAddition';
import { defaultBoxStop } from '../qualityBoxStop';
import { buildFusionTemplatePlan, buildFusionV4TemplatePlan } from '../qualityBuiltinTemplates';
import { qualityFilterChoices } from '../qualityFilters';
import { HOLDING_LEDGER_ADDITION_VERSION } from '../qualityHoldingLedger';
import { DBL5_MIRROR_MODE } from '../qualityMirror';
import { freezeQualityPlan, planVersionChanges } from '../qualityPlanVersions';
import { makeQualitySellPlan } from '../qualitySellPlans';
import {
  independentEntryStop,
  persistentStaticStopPct,
  STATIC_DRAWDOWN_SELL_CHOICE,
  TIMED_STATIC_DRAWDOWN_VERSION,
} from '../qualityStaticDrawdownSell';
import {
  assessUsdtLiveCompatibility,
  nativeMirrorTakeProfitRule,
  resolveLiveAdditionRound,
} from '../usdtLiveCompatibility';

describe('usdtLiveCompatibility & extended stop/addition/mirror resolution', () => {
  it('supports fixed box-stop and staged checkpoints while rejecting follow stops', () => {
    const at = Date.UTC(2026, 10, 30, 8, 0);
    const fixedBox = { ...defaultBoxStop([]), update: 'fixed' as const };
    const followBox = { ...defaultBoxStop([]), update: 'follow' as const };
    const base = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    const fixedPlan = freezeQualityPlan({
      ...base,
      holdingVetoes: [{ id: 'floor', label: '固定触价止损', kind: 'box-stop', direction: '<=', threshold: 0, enabled: true, boxStop: fixedBox }],
    });
    const followPlan = freezeQualityPlan({
      ...base,
      holdingVetoes: [{ id: 'floor', label: '跟随止损', kind: 'box-stop', direction: '<=', threshold: 0, enabled: true, boxStop: followBox }],
    });
    const checkpoint: QualityResult = {
      key: 'fixture', sampleId: 's', groupId: fixedPlan.id, evaluatedAt: at, status: 'open', endTime: at,
      boxStopStates: { floor: { count: 0, line: 3.75, confirmedAt: at } },
    };
    expect(independentEntryStop(fixedPlan, checkpoint)).toBe(3.75);
    expect(independentEntryStop(followPlan, checkpoint)).toBeUndefined();

    // Overlay stage modifying a different veto kind keeps the box-stop intact.
    const overlaySafe = {
      ...fixedPlan,
      vetoStageMode: 'overlay' as const,
      vetoStages: [{ afterAdditions: 1, conditions: [{ id: 's1', label: '动态回撤', kind: 'dynamic-drawdown' as const, direction: '>=' as const, threshold: 5, enabled: true }] }],
    };
    expect(independentEntryStop(overlaySafe, checkpoint)).toBe(3.75);

    // After addition 1, a replace stage removes the opening box-stop.
    const replacePlan = { ...overlaySafe, vetoStageMode: 'replace' as const };
    expect(independentEntryStop(replacePlan, { ...checkpoint, activeVetoStage: { afterAdditions: 1, conditions: replacePlan.vetoStages[0].conditions, at, mode: 'replace', peakBasis: 'stage' } })).toBeUndefined();
  });

  it('computes conservative persistentStaticStopPct for timed, combo, vetoStages, and router plans', () => {
    const base = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []);
    const timed = {
      ...base,
      rule: { ...base.rule!, version: TIMED_STATIC_DRAWDOWN_VERSION, threshold: 2, bandThresholds: [2, 3, 4, 5, 6] },
    };
    expect(persistentStaticStopPct(timed)).toBe(6);

    const comboStatic = {
      ...base,
      combo: {
        beforeLabel: '前段',
        switchPct: 5,
        after: { label: '后段', metric: base.metric, snapshot: base.snapshot, rule: { ...base.rule!, threshold: 4.5 } },
      },
    };
    expect(persistentStaticStopPct(comboStatic)).toBe(4.5);

    // Stage 1 tightens static-drawdown from 5% to 3% -> 5% stays guaranteed across all stages.
    const staged = {
      ...base,
      rule: undefined,
      holdingVetoes: [{ id: 'sd0', label: '静态回撤', kind: 'static-drawdown' as const, direction: '>=' as const, threshold: 5, enabled: true }],
      vetoStageMode: 'replace' as const,
      vetoStages: [{ afterAdditions: 1, conditions: [{ id: 'sd1', label: '静态回撤', kind: 'static-drawdown' as const, direction: '>=' as const, threshold: 3, enabled: true }] }],
    };
    expect(persistentStaticStopPct(staged)).toBe(5);

    // If any replace stage drops static-drawdown, it is no longer persistent.
    const dropped = {
      ...staged,
      vetoStages: [{ afterAdditions: 1, conditions: [{ id: 'dd1', label: '动态回撤', kind: 'dynamic-drawdown' as const, direction: '>=' as const, threshold: 5, enabled: true }] }],
    };
    expect(persistentStaticStopPct(dropped)).toBeUndefined();
  });

  it('resolves router stop, native mirror, and addition rounds without altering frozen template versions', () => {
    const v4 = freezeQualityPlan(buildFusionV4TemplatePlan(BUILTIN_FEATURES, 'fusion-v4', '融合 v4'));
    expect(planVersionChanges(v4)).toEqual([]);

    expect(persistentStaticStopPct(v4)).toBe(5);
    expect(nativeMirrorTakeProfitRule(v4)).toMatchObject({ enabled: true, gainPct: 5, sellPct: 0.01 });
    expect(assessUsdtLiveCompatibility(v4)).toMatchObject({
      canAutoOpen: true,
      entryStopKind: 'static',
      additionSupported: true,
      mirrorMode: 'exchange-native',
    });

    // Round 0 & 1 allow structure only (attackFromRound = 3); round 2 (3rd addition) allows attack lane too.
    expect(resolveLiveAdditionRound(v4, 0, undefined, 'structure')?.round.quantityMode).toBe('calculator');
    expect(resolveLiveAdditionRound(v4, 1, undefined, 'attack')).toBeUndefined();
    expect(resolveLiveAdditionRound(v4, 2, undefined, 'attack')?.round.quantityMode).toBe('calculator');

    // Split router (v1, afterAdditions = 2): prefix rounds resolve without decision; round 2 requires verified decision.
    const v1 = freezeQualityPlan(buildFusionTemplatePlan(BUILTIN_FEATURES, 'fusion-v1', '融合 v1'));
    expect(planVersionChanges(v1)).toEqual([]);
    expect(resolveLiveAdditionRound(v1, 0)).toBeDefined();
    expect(resolveLiveAdditionRound(v1, 2)).toBeUndefined();
    expect(resolveLiveAdditionRound(v1, 2, { branch: 'attack', at: 1000, reading: 0.7, threshold: v1.router!.threshold })).toBeUndefined();
    expect(resolveLiveAdditionRound(v1, 2, { branch: 'attack', at: 1000, reading: 0.95, threshold: v1.router!.threshold })).toBeDefined();
    expect(resolveLiveAdditionRound(v1, 2, { branch: 'structure', at: 1000, reading: 0.7, threshold: v1.router!.threshold })).toBeDefined();
    expect(planVersionChanges(v4)).toEqual([]);
    expect(planVersionChanges(v1)).toEqual([]);
  });

  it('flags non-auto-openable templates and web-triggered DBL-5 mirror upfront', () => {
    const indicatorKey = qualityFilterChoices(BUILTIN_FEATURES)[0]!.key;
    const cdaOnly = makeQualitySellPlan(indicatorKey, '<', -10, BUILTIN_FEATURES);
    const compat = assessUsdtLiveCompatibility(cdaOnly);
    expect(compat.canAutoOpen).toBe(false);
    expect(compat.entryStopKind).toBe('none');
    expect(compat.liveOpenBlockReason).toContain('跳过自动开仓');

    const dblMirror = {
      ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, BUILTIN_FEATURES),
      mirrorTakeProfit: { enabled: true, mode: DBL5_MIRROR_MODE, gainPct: 5, sellPct: 50 },
      addition: { ...defaultQualityAddition(), enabled: true, quantityMode: 'calculator' as const, positionVersion: HOLDING_LEDGER_ADDITION_VERSION },
    };
    const mirrorCompat = assessUsdtLiveCompatibility(dblMirror);
    expect(mirrorCompat.canAutoOpen).toBe(true);
    expect(mirrorCompat.mirrorMode).toBe('web-triggered');
    expect(mirrorCompat.warnings.some(w => w.includes('DBL-5 反推镜像'))).toBe(true);
    expect(nativeMirrorTakeProfitRule(dblMirror)).toBeUndefined();
  });
});
