import { describe, expect, it } from 'vitest';
import { DBL5_GUARD_VERSION, DBL5_RETEST_GUARD_VERSION } from '@/lib/dbl5m';
import { DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION, IMPULSE_1115_CONFIGURABLE_K_VERSION } from '@/lib/dbl5GuardPlus';
import { selectStructureGuardVersion } from '@/lib/fish/boxAlgorithmVersions';
import {
  BOX_STOP_KIND,
  defaultBoxStop,
  freezeBoxStop,
  selectBoxStopChannels,
  selectBoxStopGuardRegime,
  selectBoxStopReference,
  type BoxStopRule,
} from '@/lib/fish/qualityBoxStop';
import { makeDbl5Sell } from '@/lib/fish/qualityDbl5Sell';
import { mirrorHardStopStage } from '@/lib/fish/qualityMirrorHardStopStages';
import { MIRROR_LOSS_REVIEW_KIND, MIRROR_PNL_THRESHOLD_VERSION, MIRROR_REVIEW_SCHEDULE_VERSION } from '@/lib/fish/qualityMirrorLossReview';
import { freezeQualityPlan, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { POST_MIRROR_PROTECTION_VERSION } from '@/lib/fish/qualityPostMirrorProtection';
import { analyzePlanStopOverview } from '@/lib/fish/qualityStopOverview';
import { exactTemplateValue } from '@/lib/fish/qualityTemplateNames';
import { defaultQualityAddition } from '@/lib/fish/qualityAddition';
import { defaultStructureAddition } from '@/lib/fish/qualityAdditionStructure';
import { INDICATOR_ENTRY_VETO_VERSION } from '@/lib/fish/qualityAdditionVeto';
import { LIMITED_STATIC_DRAWDOWN_VETO_VERSION, PAYOFF_STOP_KIND } from '@/lib/fish/qualityVeto';
import { validateQualityVetoStages } from '@/lib/fish/qualityVetoStages';
import type { QualityGroup } from '@/lib/fish/quality';
import type { QualityHoldingVeto } from '@/lib/fish/qualityVeto';

function makeDualBoxStop(opts: {
  regularAtr: number;
  impulseAtr: number;
  guardVersion?: typeof DBL5_GUARD_VERSION | typeof DBL5_RETEST_GUARD_VERSION;
  impulseBufferAtr?: number;
}): BoxStopRule {
  const base = defaultBoxStop();
  const regular = freezeBoxStop({
    ...base,
    structure: selectStructureGuardVersion(
      { ...base.structure, kSource: 'guard', buffer: opts.regularAtr, bufferUnit: 'atr' },
      opts.guardVersion ?? DBL5_GUARD_VERSION,
    ),
  });
  const impulseBase = selectBoxStopReference(base, 'impulse1115');
  const impulse = freezeBoxStop({
    ...impulseBase,
    reference: {
      kind: 'impulse1115',
      version: DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION,
      impulseBufferAtr: opts.impulseBufferAtr ?? 0.5,
    },
    structure: { ...impulseBase.structure, buffer: opts.impulseAtr, bufferUnit: 'atr' },
  });
  return selectBoxStopChannels({
    regular: { enabled: true, rule: regular },
    impulse: { enabled: true, rule: impulse },
  });
}

function makeImpulseOnlyBoxStop(impulseBufferAtr: number, bufferAtr: number): BoxStopRule {
  const base = selectBoxStopReference(defaultBoxStop(), 'impulse1115');
  return freezeBoxStop({
    ...base,
    reference: {
      kind: 'impulse1115',
      version: DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION,
      impulseBufferAtr,
    },
    structure: { ...base.structure, buffer: bufferAtr, bufferUnit: 'atr' },
  });
}

function makeTemplateLike20261208A(): QualityGroup {
  const main = makeDbl5Sell('sell-dbl5-guard+impulse1115', 0.75, [], undefined, 1.2);
  const fullHardStop: QualityHoldingVeto = {
    id: 'veto-full-dual',
    label: '全程双路止损',
    kind: BOX_STOP_KIND,
    direction: '<=',
    threshold: 0,
    enabled: true,
    boxStop: makeDualBoxStop({ regularAtr: 0.75, impulseAtr: 0.75, guardVersion: DBL5_GUARD_VERSION }),
  };
  const preMirrorImpulseZero: QualityHoldingVeto = {
    id: 'veto-pre-mirror-impulse',
    label: '镜像前急拉零容忍',
    kind: BOX_STOP_KIND,
    direction: '<=',
    threshold: 0,
    enabled: true,
    mirrorStage: mirrorHardStopStage('before'),
    boxStop: makeImpulseOnlyBoxStop(0, 0),
  };
  const stage4: QualityHoldingVeto = {
    id: 'veto-stage-4',
    label: '第4次加仓分段',
    kind: BOX_STOP_KIND,
    direction: '<=',
    threshold: 0,
    enabled: true,
    activation: POST_MIRROR_PROTECTION_VERSION,
    boxStop: makeDualBoxStop({ regularAtr: 0.6, impulseAtr: 0.6, guardVersion: DBL5_GUARD_VERSION }),
  };
  const stage5: QualityHoldingVeto = {
    id: 'veto-stage-5',
    label: '第5次加仓分段',
    kind: BOX_STOP_KIND,
    direction: '<=',
    threshold: 0,
    enabled: true,
    activation: POST_MIRROR_PROTECTION_VERSION,
    boxStop: makeDualBoxStop({ regularAtr: 0.6, impulseAtr: 0.7, guardVersion: DBL5_RETEST_GUARD_VERSION }),
  };

  return freezeQualityPlan({
    id: 'plan-20261208-a',
    label: '监测_20261208_A',
    metric: main.rule.metric,
    snapshot: main.snapshot,
    rule: main.rule,
    holdingVetoes: [fullHardStop, preMirrorImpulseZero],
    addition: { ...defaultQualityAddition(), enabled: true, maxRounds: 5, repeat: true },
    vetoStageMode: 'overlay',
    vetoPeakBasis: 'stage',
    vetoStages: [
      { afterAdditions: 4, conditions: [stage4] },
      { afterAdditions: 5, conditions: [stage5] },
    ],
  });
}

describe('analyzePlanStopOverview', () => {
  it('detects shadowed main sell impulse line, stage loosening, overlay coexistence, and guard version coexistence without mutating frozen template', () => {
    const plan = makeTemplateLike20261208A();
    const beforeSnapshot = JSON.stringify(plan);
    const beforeExact = exactTemplateValue(plan);
    expect(planVersionChanges(plan)).toEqual([]);

    const summary = analyzePlanStopOverview(plan);
    expect(summary.hasAnyBoxStop).toBe(true);
    expect(summary.vetoStageMode).toBe('overlay');

    // 1. 镜像前：急拉 0 + 0 最紧，盖住 0.75 和 1.2
    const beforeMirror = summary.stages.find(s => s.key === 'before-mirror')!;
    expect(beforeMirror.impulse.some(e => e.origin === 'hard-stop-before' && e.impulseBufferAtr === 0 && e.buffer === 0 && e.isTightestInGroup)).toBe(true);
    expect(beforeMirror.impulse.find(e => e.origin === 'main-sell')?.shadowedBy?.originLabel).toContain('镜像前');

    // 2. 镜像后 0 加仓：主卖出线急拉 1.2 ATR 被全程硬止损急拉 0.75 ATR 覆盖
    const after0 = summary.stages.find(s => s.key === 'after-mirror-0')!;
    const mainSellImpulse = after0.impulse.find(e => e.origin === 'main-sell');
    expect(mainSellImpulse?.shadowedBy).toBeDefined();
    expect(mainSellImpulse?.shadowedBy?.originLabel).toContain('硬性终止 · 全程');
    expect(summary.warnings.some(w => w.kind === 'shadowed' && w.stageKey === 'after-mirror-0' && w.message.includes('不会先触发'))).toBe(true);

    // 3. 第 5 次加仓：常规通道 v1 与 20261112 回踩版并存，不判定互相覆盖
    const after5 = summary.stages.find(s => s.key === 'after-mirror-add-5')!;
    expect(after5.hasVersionCoexistence).toBe(true);
    const retestEntry = after5.regular.find(e => e.guardVersionTag === '20261112 回踩版');
    expect(retestEntry).toBeDefined();
    expect(retestEntry?.shadowedBy).toBeUndefined();
    expect(retestEntry?.coexistsWithInitial).toBe(true);
    expect(after5.regular.some(e => e.guardVersionTag === 'v1')).toBe(true);

    // 4. overlay + post-mirror 并存说明
    expect(summary.warnings.some(w => w.kind === 'overlay-coexist' && w.message.includes(POST_MIRROR_PROTECTION_VERSION))).toBe(true);

    // 5. 第 4 次 0.6 ATR -> 第 5 次 0.7 ATR 反向放宽提醒
    expect(summary.warnings.some(w => w.kind === 'loosening' && w.stageKey === 'after-mirror-add-5' && w.channel === 'impulse' && w.message.includes('0.6') && w.message.includes('0.7'))).toBe(true);

    // 6. 旧模板对象、版本校验与指纹完全不变
    expect(JSON.stringify(plan)).toBe(beforeSnapshot);
    expect(exactTemplateValue(plan)).toBe(beforeExact);
    expect(planVersionChanges(plan)).toEqual([]);
  });

  it('covers issues 2-7: mirror-loss-review v6, entry/exit overlap, payoff placeholder, peakBasis & overlay redundancy, rounds[] diff, and trend guardRegime conflict', () => {
    const mainTrend = makeDbl5Sell('sell-dbl5-guard-trend+impulse1115', 0.75, [], undefined, 1.2);
    const adxSnapshot = {
      featureId: 'adx12',
      featureShort: 'ADX(12)',
      featureName: 'ADX(12)',
      definitionKey: 'adx12',
      statistic: 'ADX',
      interval: '5m',
      scale: 1,
      unit: '',
      threshold: 25,
      direction: '<' as const,
      cutoffMs: 0,
      average: 0,
      cbi2: 0,
      startAverage: 0,
      previousAverage: 0,
    };

    const round1:import('../qualityAddition').QualityAdditionRoundRule = {
      source: 'structure' as const,
      stricterPct: 10,
      structure: selectStructureGuardVersion({ ...defaultStructureAddition('dbl5'), kSource: 'guard', buffer: 0.5 }, DBL5_GUARD_VERSION),
      impulse1115Position: { version: IMPULSE_1115_CONFIGURABLE_K_VERSION, bufferAtr: 0.6 },
    };
    const round2:import('../qualityAddition').QualityAdditionRoundRule = {
      source: 'structure' as const,
      stricterPct: 10,
      structure: selectStructureGuardVersion({ ...defaultStructureAddition('dbl5'), kSource: 'guard', buffer: 0.5 }, DBL5_RETEST_GUARD_VERSION),
      impulse1115Position: { version: IMPULSE_1115_CONFIGURABLE_K_VERSION, bufferAtr: 0.8 },
      minGainPct: 3,
      entryVetoes: [{ kind: 'upper-wick' as const, enabled: true, lookbackBars: 6, atr: 1.5 }],
    };

    const drop1m: QualityHoldingVeto = { id: 'd1', label: '1分钟内跌幅', kind: 'drop-1m', direction: '>=', threshold: 5, enabled: true };
    const summary = analyzePlanStopOverview({
      rule: mainTrend.rule,
      mirrorTakeProfit: { enabled: true, gainPct: 2.5, sellPct: 50 },
      ...{firstEntryVetoes: [
        {
          kind: 'indicator',
          enabled: true,
          indicator: { version: INDICATOR_ENTRY_VETO_VERSION, label: 'ADX(12)', metric: 'ADX', direction: '<=', threshold: 25, snapshot: adxSnapshot },
        },
      ]},
      holdingVetoes: [
        {
          id: 'full-both',
          label: '全程未限上涨态',
          kind: BOX_STOP_KIND,
          direction: '<=',
          threshold: 0,
          enabled: true,
          boxStop: makeDualBoxStop({ regularAtr: 0.75, impulseAtr: 0.75, guardVersion: DBL5_GUARD_VERSION }),
        },
        {
          id: 'mr-1',
          label: '未镜像定时检查1',
          kind: MIRROR_LOSS_REVIEW_KIND,
          direction: '>=',
          threshold: 2,
          enabled: true,
          mirrorDeadlineVersion: MIRROR_PNL_THRESHOLD_VERSION,
          mirrorLossThreshold: { version: MIRROR_PNL_THRESHOLD_VERSION, unit: 'percent', value: 2.5 },
          mirrorReviewSchedule: { version: MIRROR_REVIEW_SCHEDULE_VERSION, intervalHours: 1, endHours: 12 },
        },
        {
          id: 'mr-2',
          label: '未镜像定时检查2',
          kind: MIRROR_LOSS_REVIEW_KIND,
          direction: '>=',
          threshold: 4,
          enabled: true,
          mirrorDeadlineVersion: MIRROR_PNL_THRESHOLD_VERSION,
          mirrorLossThreshold: { version: MIRROR_PNL_THRESHOLD_VERSION, unit: 'percent', value: 1 },
          mirrorReviewSchedule: { version: MIRROR_REVIEW_SCHEDULE_VERSION, intervalHours: 1, endHours: 12 },
        },
        {
          id: 'ind-adx',
          label: 'ADX(12)',
          kind: 'indicator',
          metric: 'ADX',
          direction: '<=',
          threshold: 25,
          enabled: true,
          mirrorStage: mirrorHardStopStage('before'),
          snapshot: adxSnapshot,
        },
        {
          id: 'l0-static',
          label: '限制静态最大回撤',
          kind: 'static-drawdown',
          direction: '>=',
          threshold: 9,
          enabled: true,
          limitedStaticVersion: LIMITED_STATIC_DRAWDOWN_VETO_VERSION,
        },
        {
          id: 'payoff-1000',
          label: '盈亏比止盈',
          kind: PAYOFF_STOP_KIND,
          direction: '>=',
          threshold: 1000,
          enabled: true,
        },
        drop1m,
      ],
      vetoStageMode: 'overlay',
      vetoPeakBasis: 'stage',
      vetoStages: [{ afterAdditions: 1, conditions: [drop1m] }],
      addition: { ...defaultQualityAddition(), enabled: true, maxRounds: 2, repeat: true, rounds: [round1, round2] },
    });

    // 问题 2：正收益进度考核 + 门槛>=镜像线 + 时间点重叠
    expect(summary.warnings.some(w => w.kind === 'mirror-pnl-progress' && w.message.includes('+2.5%'))).toBe(true);
    expect(summary.warnings.some(w => w.kind === 'mirror-review-overlap' && w.message.includes('镜像止盈线'))).toBe(true);
    expect(summary.warnings.some(w => w.kind === 'mirror-review-overlap' && w.message.includes('时间点重叠'))).toBe(true);
    // Archived first-entry rules cannot conflict with active exit thresholds.
    expect(summary.warnings.some(w => w.message.includes('开仓与持仓阈值重合'))).toBe(false);
    // 问题 4：1000R × 9% = +9000%
    expect(summary.warnings.some(w => w.kind === 'payoff-placeholder' && w.message.includes('+9000%') && w.message.includes('不封顶'))).toBe(true);
    // 问题 5：vetoPeakBasis = stage 高亮警告 + overlay 冗余重复提示
    expect(summary.warnings.some(w => w.kind === 'peak-basis' && w.severity === 'high' && w.message.includes('重置动态回撤最高价基准'))).toBe(true);
    expect(summary.warnings.some(w => w.kind === 'redundant-stage-rules' && w.message.includes('1 条'))).toBe(true);
    // 问题 6：rounds[] 核对表
    expect(summary.additionRounds).toHaveLength(2);
    expect(summary.additionRounds[0].guardVersionTag).toBe('v1');
    expect(summary.additionRounds[1].guardVersionTag).toBe('20261112 回踩版');
    expect(summary.additionRounds[1].diffFromRound1.length).toBeGreaterThan(0);
    // 问题 7：主卖出线 trend 与硬性终止 both 冲突
    expect(summary.warnings.some(w => w.kind === 'guard-regime-conflict' && w.message.includes('架空'))).toBe(true);

    // 验证新副本配置 vetoPeakBasis = 'holding' + guardRegime = 'trend' 后冲突消除且校验通过
    const trendRegular = selectBoxStopGuardRegime(
      freezeBoxStop({
        ...defaultBoxStop(),
        structure: selectStructureGuardVersion({ ...defaultBoxStop().structure, kSource: 'guard', buffer: 0.75, bufferUnit: 'atr' }, DBL5_GUARD_VERSION),
      }),
      'trend',
    );
    const trendDual = selectBoxStopChannels({
      regular: { enabled: true, rule: trendRegular },
      impulse: { enabled: true, rule: makeImpulseOnlyBoxStop(0.5, 1.2) },
    });
    const fixedStage = {
      vetoStageMode: 'overlay' as const,
      vetoPeakBasis: 'holding' as const,
      vetoStages: [{ afterAdditions: 1, conditions: [{ id: 's1', label: 's1', kind: BOX_STOP_KIND, direction: '<=' as const, threshold: 0, enabled: true, boxStop: trendDual }] }],
      addition: { ...defaultQualityAddition(), enabled: true, maxRounds: 2, repeat: true, rounds: [round1, round2] },
    };
    expect(() => validateQualityVetoStages(fixedStage)).not.toThrow();
    const fixedSummary = analyzePlanStopOverview({
      rule: mainTrend.rule,
      holdingVetoes: [{ id: 'full-trend', label: '全程仅上涨态', kind: BOX_STOP_KIND, direction: '<=', threshold: 0, enabled: true, boxStop: trendDual }],
      ...fixedStage,
    });
    expect(fixedSummary.warnings.some(w => w.kind === 'guard-regime-conflict')).toBe(false);
    expect(fixedSummary.warnings.some(w => w.kind === 'peak-basis' && w.severity === 'info' && w.message.includes('全持仓最高点'))).toBe(true);
  });
});
