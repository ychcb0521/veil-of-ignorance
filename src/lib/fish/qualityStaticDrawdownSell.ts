import { boxStopRuleEntries, isBoxBreak } from './qualityBoxStop';
import { qualityAdditionFills } from './qualityAddition';
import { ADDITION_FIRST, initialWithdrawalRules, orderedVetoStages, stagedHoldingVetoes } from './qualityVetoStages';
import { dbl5SellAsBox } from './qualityDbl5Sell';
import { definitionKey, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import type { FishSnapshot } from './algorithm';
import type { QualityExitRule, QualityGroup, QualityResult } from './quality';
import {initialDbl5RiskVetoes,isDbl5Sell, isDbl5SellLine, validateDbl5Sell} from './qualityDbl5Sell';
import { isSelectedL0, L0_DBL5, L0_DRAWDOWN, validatePayoffStops, FREE_STATIC_DRAWDOWN_LABEL, LIMITED_PAYOFF_RISK_VERSION, DBL5_PAYOFF_RISK_VERSION, PAYOFF_STOP_KIND, isLimitedStaticDrawdownVeto, payoffStopL0Pct } from './qualityVeto';

export const STATIC_DRAWDOWN_SELL_VERSION = 'sell-static-drawdown-v1' as const;
export const ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL = '静态最大回撤止损';
export const STATIC_DRAWDOWN_SELL_LABEL = '限制静态最大回撤';
export const PRE_MIRROR_STATIC_SELL_VERSION = 'sell-static-drawdown-pre-mirror-v3' as const;
export const DEFAULT_STATIC_DRAWDOWN_SELL_PCT = 3;
export const STATIC_DRAWDOWN_SELL_METRIC = 'staticDrawdown';
export const STATIC_DRAWDOWN_SELL_CHOICE = STATIC_DRAWDOWN_SELL_VERSION + ':' + STATIC_DRAWDOWN_SELL_METRIC;
export const TIMED_STATIC_DRAWDOWN_VERSION = 'sell-static-drawdown-timed-v2' as const;
export const DRAWDOWN_BAND_STARTS = [0, 5, 15, 30, 60] as const;
export const DRAWDOWN_BAND_LABELS = ['0–5', '5–15', '15–30', '30–60', '60 及以后'] as const;
export function staticDrawdownThresholdAt(rule: StaticDrawdownSellRule, elapsedMinutes: number) {
  if (!rule.bandThresholds) return rule.threshold;
  const nextBand = DRAWDOWN_BAND_STARTS.findIndex(start => elapsedMinutes < start);
  const index = nextBand < 0 ? DRAWDOWN_BAND_STARTS.length - 1 : Math.max(0, nextBand - 1);
  return rule.bandThresholds[index];
}
export type StaticDrawdownSellRule = {
  metric: typeof STATIC_DRAWDOWN_SELL_METRIC;
  direction: '>=';
  threshold: number;
  version: typeof STATIC_DRAWDOWN_SELL_VERSION | typeof TIMED_STATIC_DRAWDOWN_VERSION;
  bandThresholds?: number[];
  mirrorScopeVersion?: typeof PRE_MIRROR_STATIC_SELL_VERSION;
};
export const isStaticDrawdownSell = (rule?: QualityExitRule): rule is StaticDrawdownSellRule =>
  rule?.version === STATIC_DRAWDOWN_SELL_VERSION || rule?.version === TIMED_STATIC_DRAWDOWN_VERSION;
export const isStaticDrawdownSellSnapshot = (snapshot: FishSnapshot) => snapshot.featureId === STATIC_DRAWDOWN_SELL_VERSION;

const priceSource: DeepDigFeatureDef = {
  id: STATIC_DRAWDOWN_SELL_VERSION, name: ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL, short: ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL,
  interval: '1m', formula: 'C', definition: '', scale: 1, unit: '%', positive: '1', control: '0',
};
export function staticDrawdownSellSnapshot(threshold: number): FishSnapshot {
  // Keep the minute price source in the snapshot. The position engine supplies the entry-relative reading.
  return { featureId: priceSource.id, featureName: priceSource.name, featureShort: priceSource.short,
    definitionKey: definitionKey(priceSource), interval: '1m', statistic: STATIC_DRAWDOWN_SELL_METRIC,
    threshold, average: 0, cbi2: 0, startAverage: 0, previousAverage: 0, cutoffMs: 0, scale: 1, unit: '%' };
}

import { checkDownCross, sellThresholdText } from './qualityDownCross';
export function validateQualityExitRule(snapshot: FishSnapshot, rule?: QualityExitRule) {
  if(rule)checkDownCross(rule);
  if (isDbl5SellLine(snapshot.featureId) || isDbl5Sell(rule)) { validateDbl5Sell(snapshot, rule); return; }
  if (isStaticDrawdownSellSnapshot(snapshot) || isStaticDrawdownSell(rule)) {
    if (!isStaticDrawdownSell(rule) || !isStaticDrawdownSellSnapshot(snapshot)
      || rule.metric !== STATIC_DRAWDOWN_SELL_METRIC || rule.direction !== '>=' || snapshot.interval !== '1m'
      || !Number.isFinite(rule.threshold) || rule.threshold <= 0 || rule.threshold >= 100) {
      throw Error(`${STATIC_DRAWDOWN_SELL_LABEL}须填写大于 0、低于 100% 的阈值`);
    }
    if (rule.mirrorScopeVersion != null && rule.mirrorScopeVersion !== PRE_MIRROR_STATIC_SELL_VERSION) {
      throw Error('未知的镜像前限制回撤版本');
    }
    if (rule.version === TIMED_STATIC_DRAWDOWN_VERSION
      ? !Array.isArray(rule.bandThresholds) || rule.bandThresholds.length !== 5 ||
        Array.from(rule.bandThresholds).some(value => !Number.isFinite(value) || value <= 0 || value >= 100) ||
        rule.threshold !== rule.bandThresholds[0]
      : rule.bandThresholds !== undefined) {
      throw Error('分时回撤需要五个大于 0、低于 100% 的门槛');
    }
  } else if (rule && ((rule.version != null && !rule.downCross) || !Number.isFinite(rule.threshold) || !['<', '>'].includes(rule.direction))) {
    throw Error('卖出门槛必须是有限数字');
  }
}

export const qualityExitThresholdText = (rule: QualityExitRule) =>
  isDbl5Sell(rule) ? rule.boxSell.channels ? `防守线 ${rule.threshold} ATR 或急拉线 ${rule.boxSell.channels.impulse.rule.structure.buffer} ATR` : `冗余 ${rule.threshold} ATR` : isStaticDrawdownSell(rule) ? rule.bandThresholds ? rule.bandThresholds.map((value, i) => `${DRAWDOWN_BAND_LABELS[i]} 分钟 ≥ ${value}%`).join(' / ') : `≥ ${rule.threshold}%` : sellThresholdText(rule);

export const qualityExitAlgorithmLabel = (rule: QualityExitRule | undefined, label: string) =>
  isStaticDrawdownSell(rule) && label === ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL ? STATIC_DRAWDOWN_SELL_LABEL : label;

export function qualityStaticDrawdownReason(result?: Pick<QualityResult, 'exitSnapshot' | 'reason'>) {
  const cause = result?.exitSnapshot?.cause;
  if (cause?.kind === 'sell-static-drawdown') return result?.reason?.replace(ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL, STATIC_DRAWDOWN_SELL_LABEL);
  if (cause?.kind === 'static-drawdown' && cause.label) return isLimitedStaticDrawdownVeto(cause)?result?.reason:result?.reason?.replace(cause.label, FREE_STATIC_DRAWDOWN_LABEL);
  return result?.reason?.replace(/^奥卡姆剃刀 B · 5 小时高点回撤/, '卖出 · 5 小时高点回撤');
}

/** Reporting only: keep the risk unit fixed across all five holding-time bands. */
export function timedDrawdownPayoffPct(plan: Pick<QualityGroup, 'rule' | 'combo' | 'router'>) {
  const initial = plan.router?.structure ?? plan;
  const rule = initial.rule?.version === TIMED_STATIC_DRAWDOWN_VERSION ? initial.rule
    : initial.combo?.after.rule.version === TIMED_STATIC_DRAWDOWN_VERSION ? initial.combo.after.rule : undefined;
  const bands = rule?.bandThresholds;
  return bands?.length === DRAWDOWN_BAND_STARTS.length && bands.every(value => Number.isFinite(value) && value > 0 && value < 100)
    ? Math.max(...bands) : undefined;
}

function limitedDrawdownPct(rule?: QualityExitRule) {
  return isStaticDrawdownSell(rule) && Number.isFinite(rule.threshold) && rule.threshold > 0 && rule.threshold < 100
    ? rule.threshold : undefined;
}

type LimitedDrawdownPlan = Pick<QualityGroup, 'rule' | 'combo' | 'router' | 'holdingVetoes' | 'vetoStages' | 'vetoStageMode'>;

/** Whether the plan has at least one opening touch non-lowering box stop rule across all branches. */
export function hasIndependentEntryStopRule(plan: QualityGroup): boolean {
  if (plan.router) {
    return hasIndependentEntryStopRule(plan.router.structure) && hasIndependentEntryStopRule(plan.router.attack);
  }
  const active = stagedHoldingVetoes(plan, 0);
  const rules = (plan.holdingVetoes ?? []).filter(v => active?.includes(v) && v.enabled &&
    v.kind === 'box-stop' && !v.activation && !v.mirrorStage);
  if (!plan.combo && !plan.sellStages?.some(s => s.afterAdditions <= 0) && isDbl5Sell(plan.rule))
    rules.push(dbl5SellAsBox(plan.rule, 'ordinary-box-sell-before'));
  for (const veto of rules) {
    if (!veto.boxStop) continue;
    for (const { enabled, rule } of boxStopRuleEntries(veto.boxStop)) {
      if (enabled && rule.confirmation === 'touch' && (rule.update === 'raise-only' || rule.update === 'fixed') && !isBoxBreak(rule))
        return true;
    }
  }
  return false;
}

/** Read the same confirmed, buffered line and channel identity used by the holding monitor. */
export function independentEntryStop(plan: QualityGroup, checkpoint: QualityResult): number | undefined {
  const {boxStopStates: states, endTime: asOf} = checkpoint;
  if (!states || !Number.isFinite(asOf)) return;
  if (plan.router) {
    const structure = independentEntryStop(plan.router.structure, checkpoint);
    const attack = independentEntryStop(plan.router.attack, checkpoint);
    return structure !== undefined && attack !== undefined ? Math.min(structure, attack) : undefined;
  }
  const count = (checkpoint.followBasis?.carriedAdditions ?? 0) + qualityAdditionFills(checkpoint).length
    + (plan.vetoStageMode==='addition-first-v2'?0:(checkpoint.marginRejectedAdditions?.length ?? 0) + (checkpoint.atrRejectedAdditions?.length ?? 0));
  // Only opening rules still represented by this checkpoint may supply the first stop.
  const active = stagedHoldingVetoes(plan, Math.max(count, checkpoint.activeVetoStage?.afterAdditions ?? 0));
  const rules = (plan.holdingVetoes ?? []).filter(v => active?.includes(v) && v.enabled &&
    v.kind === 'box-stop' && !v.activation && !v.mirrorStage);
  if (!plan.combo && !checkpoint.activeSellStage && !plan.sellStages?.some(s => s.afterAdditions <= count) && isDbl5Sell(plan.rule))
    rules.push(dbl5SellAsBox(plan.rule, 'ordinary-box-sell-before'));
  const prices: number[] = [];
  for (const veto of rules) {
    if (!veto.boxStop) continue;
    for (const {channel, enabled, rule} of boxStopRuleEntries(veto.boxStop)) {
      if (!enabled || rule.confirmation !== 'touch' || (rule.update !== 'raise-only' && rule.update !== 'fixed') || isBoxBreak(rule)) continue;
      const state = states[channel ? veto.id + ':' + channel : veto.id];
      if (state?.confirmedAt && state.confirmedAt <= asOf && Number.isFinite(state.line) && state.line! > 0)
        prices.push(state.line!);
    }
  }
  return prices.length ? Math.max(...prices) : undefined;
}

/**
 * 【用户要求】2026-12-07 native-stop-template-lines-v3：交易所止损只取模板卖出线。
 * 「保本线不作为止损依据，保本线＋冗余才组成了止损线」——这里读的是模板里各条触碰型、只升不降箱体卖出线
 * 当下已确认的执行线（已扣各自设定的冗余），按阶段筛选：未标阶段的全程有效；标「镜像前」的只在镜像成交前、
 * 标「镜像后」或镜像后保护的只在镜像成交后参与。加仓后跟随当前一票条件阶段（vetoStages），不读加仓保本底线。
 */
export function templatePhaseStopLine(plan: QualityGroup, checkpoint: QualityResult, mirrored: boolean): number | undefined {
  const {boxStopStates: states, endTime: asOf} = checkpoint;
  if (!states || !Number.isFinite(asOf)) return;
  if (plan.router) {
    const structure = templatePhaseStopLine(plan.router.structure, checkpoint, mirrored);
    const attack = templatePhaseStopLine(plan.router.attack, checkpoint, mirrored);
    return structure !== undefined && attack !== undefined ? Math.min(structure, attack) : undefined;
  }
  const count = (checkpoint.followBasis?.carriedAdditions ?? 0) + qualityAdditionFills(checkpoint).length
    + (plan.vetoStageMode==='addition-first-v2'?0:(checkpoint.marginRejectedAdditions?.length ?? 0) + (checkpoint.atrRejectedAdditions?.length ?? 0));
  const active = stagedHoldingVetoes(plan, Math.max(count, checkpoint.activeVetoStage?.afterAdditions ?? 0)) ?? [];
  const rules = active.filter(v => v.enabled && v.kind === 'box-stop' &&
    (v.mirrorStage ? (v.mirrorStage.stage === 'after') === mirrored : v.activation ? mirrored : true));
  if (!plan.combo && !checkpoint.activeSellStage && !plan.sellStages?.some(s => s.afterAdditions <= count) && isDbl5Sell(plan.rule))
    rules.push(dbl5SellAsBox(plan.rule, 'ordinary-box-sell-before'));
  const prices: number[] = [];
  for (const veto of rules) {
    if (!veto.boxStop) continue;
    for (const {channel, enabled, rule} of boxStopRuleEntries(veto.boxStop)) {
      if (!enabled || rule.confirmation !== 'touch' || (rule.update !== 'raise-only' && rule.update !== 'fixed') || isBoxBreak(rule)) continue;
      const state = states[channel ? veto.id + ':' + channel : veto.id];
      if (state?.confirmedAt && state.confirmedAt <= asOf && Number.isFinite(state.line) && state.line! > 0)
        prices.push(state.line!);
    }
  }
  return prices.length ? Math.max(...prices) : undefined;
}

function staticDrawdownRuleMaxPct(rule?: QualityExitRule): number | undefined {
  if (!isStaticDrawdownSell(rule) || rule.mirrorScopeVersion) return;
  if (rule.bandThresholds?.length) {
    const valid = rule.bandThresholds.every(pct => Number.isFinite(pct) && pct > 0 && pct < 100);
    return valid ? Math.max(...rule.bandThresholds) : undefined;
  }
  return Number.isFinite(rule.threshold) && rule.threshold > 0 && rule.threshold < 100 ? rule.threshold : undefined;
}

function stageStaticDrawdownPct(vetoes?: readonly import('./qualityVeto').QualityHoldingVeto[]): number | undefined {
  const active = (vetoes ?? [])
    .filter(v => v.enabled && v.kind === 'static-drawdown' && !v.activation && !v.mirrorStage && v.direction === '>=' &&
      Number.isFinite(v.threshold) && v.threshold > 0 && v.threshold < 100)
    .map(v => v.threshold);
  return active.length ? Math.min(...active) : undefined;
}

/** Only thresholds that stay in force for the entire holding can back a standing full-position order. */
export function persistentStaticStopPct(plan: QualityGroup): number | undefined {
  if (plan.router) {
    const structure = persistentStaticStopPct(plan.router.structure);
    const attack = persistentStaticStopPct(plan.router.attack);
    return structure !== undefined && attack !== undefined ? Math.max(structure, attack) : undefined;
  }
  const thresholds: number[] = [];
  if (!plan.sellStages?.length) {
    if (!plan.combo) {
      const pct = staticDrawdownRuleMaxPct(plan.rule);
      if (pct !== undefined) thresholds.push(pct);
    } else {
      const beforePct = staticDrawdownRuleMaxPct(plan.rule);
      const afterPct = staticDrawdownRuleMaxPct(plan.combo.after.rule);
      if (beforePct !== undefined && afterPct !== undefined) thresholds.push(Math.max(beforePct, afterPct));
    }
  }
  if (!plan.vetoStages?.length && plan.vetoStageMode !== ADDITION_FIRST) {
    const pct = stageStaticDrawdownPct(plan.holdingVetoes);
    if (pct !== undefined) thresholds.push(pct);
  } else {
    const counts = [0, ...orderedVetoStages(plan).map(stage => stage.afterAdditions)];
    const perStage = counts.flatMap(count => {
      const rows = stagedHoldingVetoes(plan, count);
      if (count !== 0 || plan.vetoStageMode !== ADDITION_FIRST) return [stageStaticDrawdownPct(rows)];
      // 常驻保护必须同时容纳未加仓时镜像前后两段各自实际生效的阈值。
      return ['before','after'].map(phase => stageStaticDrawdownPct(rows
        ?.filter(v => !v.mirrorStage || v.mirrorStage.stage === phase)
        .map(v => ({...v, mirrorStage: undefined}))));
    });
    if (perStage.every((pct): pct is number => pct !== undefined)) thresholds.push(Math.max(...perStage));
  }
  const fixed = thresholds.filter(pct => Number.isFinite(pct) && pct > 0 && pct < 100);
  return fixed.length ? Math.min(...fixed) : undefined;
}

export function initialLimitedDrawdownPct(plan: LimitedDrawdownPlan){
  const initial=plan.router?.structure??plan,ordinary=limitedDrawdownPct(initial.rule);
  const rows=initial.vetoStageMode===ADDITION_FIRST?initialWithdrawalRules(initial.holdingVetoes??[]):initial.holdingVetoes??[];
  const hard=rows.filter(v=>v.enabled&&isLimitedStaticDrawdownVeto(v)&&v.mirrorStage?.stage!=='after'&&Number.isFinite(v.threshold)&&v.threshold>0&&v.threshold<100).map(v=>v.threshold);
  return hard.length?Math.min(...hard,...(ordinary!=null?[ordinary]:[])):ordinary;
}
export function initialPayoffRiskThreshold(plan:LimitedDrawdownPlan){
  const initial=plan.router?.structure??plan,limited=initialLimitedDrawdownPct(initial);
  if(limited!=null)return limited;
  const marked=[...(initial.holdingVetoes??[]),...(initial.vetoStages??[]).flatMap(s=>s.conditions)].some(v=>v.enabled&&isLimitedStaticDrawdownVeto(v));
  // Unmarked saved plans retain their original per-phase fallback, even if they carry an old payoff tag.
  return marked?payoffStopL0Pct(initial.holdingVetoes):undefined;
}

export function validatePlanPayoffRisk(plan: QualityGroup) {
  const initial = plan.router?.structure ?? plan;
  const version = initial.payoffRiskVersion;
  const pct = initialLimitedDrawdownPct(initial);
  if (version === L0_DRAWDOWN && pct == null) throw Error('L0 选择「限制静态最大回撤」需要在首仓阶段配置限制静态最大回撤');
  if (version === L0_DBL5 && !initialDbl5RiskVetoes(initial).length) throw Error('L0 选择「DBL-5 线」需要在首仓阶段配置 DBL-5 卖出线或启用相应的触价箱体止损线');
  validatePayoffStops(plan.holdingVetoes, plan.payoffRiskVersion ? pct : undefined, version===DBL5_PAYOFF_RISK_VERSION || version===L0_DBL5);
}

export function withLimitedPayoffRisk(plan: QualityGroup): QualityGroup {
  if (isSelectedL0(plan.payoffRiskVersion)) return plan;
  const hasPayoff = (plan.holdingVetoes ?? []).some(v => v.enabled && v.kind === PAYOFF_STOP_KIND)
    || plan.vetoStages?.some(stage => stage.conditions.some(v => v.enabled && v.kind === PAYOFF_STOP_KIND));
  const marked=[...(plan.holdingVetoes??[]),...(plan.vetoStages??[]).flatMap(s=>s.conditions)].some(v=>v.enabled&&isLimitedStaticDrawdownVeto(v));
  const initialRisk=initialLimitedDrawdownPct(plan)??(marked?payoffStopL0Pct(plan.holdingVetoes):undefined);
  const version = hasPayoff && initialDbl5RiskVetoes(plan).length ? DBL5_PAYOFF_RISK_VERSION : plan.addition?.enabled && initialRisk != null && hasPayoff ? LIMITED_PAYOFF_RISK_VERSION : undefined;
  if (version === plan.payoffRiskVersion) return plan;
  const { payoffRiskVersion: _, ...base } = plan;
  return version ? { ...base, payoffRiskVersion: version } : base;
}

export function qualityLimitedDrawdownText(plan: LimitedDrawdownPlan, entryPrice?: number) {
  const initial = plan.router?.structure ?? plan;
  const before = initialLimitedDrawdownPct(initial);
  const format = (pct?: number) => pct == null ? '—' : entryPrice != null && entryPrice > 0 && Number.isFinite(entryPrice)
    ? `${pct}% @ ${+(entryPrice * (1 - pct / 100)).toPrecision(10)}` : `${pct}%`;
  if (!initial.combo) return format(before);
  const after = limitedDrawdownPct(initial.combo.after.rule);
  if (before == null && after == null) return '—';
  return `前段 ${format(before)} / 后段 ${format(after)}`;
}
