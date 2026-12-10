import { DBL5_GUARD_DEFAULTS, DBL5_PROFILES, DBL5_RETEST_GUARD_VERSION, dbl5GuardVersion } from '@/lib/dbl5m';
import { DBL5_GUARD_PLUS_PARAMS, IMPULSE_1115_CONFIGURABLE_K_VERSION } from '@/lib/dbl5GuardPlus';
import type { QualityGroup } from './quality';
import { structureDbl5Timeframe, structureVersions } from './boxAlgorithmVersions';
import {
  BOX_STOP_GUARD_REGIMES,
  BOX_STOP_KIND,
  boxStopRuleEntries,
  isBoxBreak,
  isBoxSecondBreak,
  isBoxSecondBreakExitOnly,
  type BoxStopChannel,
  type BoxStopRule,
} from './qualityBoxStop';
import { BOX_STOP_REFERENCE_LABELS } from './qualityBoxReference';
import { isDbl5Sell, type Dbl5SellRule } from './qualityDbl5Sell';
import {
  MIRROR_LOSS_REVIEW_KIND,
  MIRROR_PNL_THRESHOLD_VERSION,
  mirrorLossReviewPoints,
  signedMirrorPnl,
} from './qualityMirrorLossReview';
import { POST_MIRROR_PROTECTION_VERSION } from './qualityPostMirrorProtection';
import { isStaticDrawdownSell } from './qualityStaticDrawdownSell';
import {
  holdingVetoIdentity,
  holdingVetoName,
  isLimitedStaticDrawdownVeto,
  PAYOFF_STOP_KIND,
  type QualityHoldingVeto,
} from './qualityVeto';
import { orderedVetoStages, type QualityVetoStage } from './qualityVetoStages';
import type { QualityAdditionEntryVeto } from './qualityAdditionVeto';
import type { QualityAdditionRoundRule } from './qualityAddition';

export type StopOverviewChannel = BoxStopChannel;
export type StopRuleOrigin = 'main-sell' | 'hard-stop-before' | 'hard-stop-after' | 'hard-stop-full' | 'veto-stage';

export interface StopOverviewEntry {
  id: string;
  channel: StopOverviewChannel;
  origin: StopRuleOrigin;
  originLabel: string;
  fromStage?: number;
  timeframe: string;
  algorithm: 'dbl5' | 'sbs5m';
  basisLabel: string;
  guardVersionTag: 'v1' | '20261112 回踩版' | null;
  guardRegime: 'both' | 'trend' | 'range' | null;
  isEvent: boolean;
  impulseBufferAtr?: number;
  buffer?: number;
  bufferUnit?: 'atr' | 'percent';
  update: BoxStopRule['update'];
  confirmation: BoxStopRule['confirmation'];
  closes: number;
  postMirrorOnly: boolean;
  coexistsWithInitial: boolean;
  comparableGroupKey: string | null;
  shortSpec: string;
  isTightestInGroup: boolean;
  shadowedBy?: {
    id: string;
    originLabel: string;
    shortSpec: string;
  };
}

export interface StopOverviewStage {
  key: string;
  label: string;
  phase: 'before-mirror' | 'after-mirror';
  additionCount: number;
  regular: StopOverviewEntry[];
  impulse: StopOverviewEntry[];
  hasVersionCoexistence: boolean;
}

export type StopOverviewWarningKind =
  | 'shadowed'
  | 'loosening'
  | 'overlay-coexist'
  | 'mirror-pnl-progress'
  | 'mirror-review-overlap'
  | 'entry-exit-overlap'
  | 'payoff-placeholder'
  | 'peak-basis'
  | 'redundant-stage-rules'
  | 'guard-regime-conflict';

export interface StopOverviewWarning {
  kind: StopOverviewWarningKind;
  severity: 'high' | 'medium' | 'info';
  stageKey?: string;
  channel?: StopOverviewChannel;
  message: string;
}

export interface AdditionRoundComparison {
  round: number;
  positionSummary: string;
  guardVersionTag: 'v1' | '20261112 回踩版' | null;
  impulseSummary: string;
  vetoesSummary: string;
  prerequisitesSummary: string;
  diffFromRound1: string[];
}

export interface StopOverviewSummary {
  stages: StopOverviewStage[];
  warnings: StopOverviewWarning[];
  vetoStageMode: 'overlay' | 'replace';
  vetoPeakBasis: 'holding' | 'stage';
  hasVetoStages: boolean;
  hasAnyBoxStop: boolean;
  additionRounds: AdditionRoundComparison[];
  hasAnyContent: boolean;
}

export type StopOverviewPlanInput = Pick<
  QualityGroup,
  'rule' | 'holdingVetoes' | 'vetoStages' | 'vetoStageMode' | 'vetoPeakBasis' | 'addition' | 'mirrorTakeProfit' | 'firstEntryVetoes'
>;

const originalSlot = (v: QualityHoldingVeto) =>
  v.kind === 'box-stop'
    ? `${v.kind}:${v.boxStop?.structure.algorithm}${v.boxStop && isBoxSecondBreakExitOnly(v.boxStop) ? ':support-second-exit' : v.boxStop && isBoxSecondBreak(v.boxStop) ? ':support-second-break' : v.boxStop && isBoxBreak(v.boxStop) ? ':support-break' : ''}`
    : v.kind === 'indicator'
      ? `${v.kind}:${v.snapshot?.featureId}:${v.metric}`
      : v.kind;

const vetoSlot = (v: QualityHoldingVeto) =>
  originalSlot(v) + (v.activation ? ':' + v.activation : '') + (v.mirrorStage ? ':' + v.mirrorStage.version + ':' + v.mirrorStage.stage : '');

interface TrackedVeto {
  veto: QualityHoldingVeto;
  origin: StopRuleOrigin;
  originLabel: string;
  fromStage?: number;
  coexistsWithInitial: boolean;
}

function guardVersionTagOf(rule: BoxStopRule): StopOverviewEntry['guardVersionTag'] {
  if (rule.structure.algorithm !== 'dbl5') return null;
  if (rule.reference) {
    return rule.reference.kind === 'impulse0' ? null : 'v1';
  }
  if (rule.structure.kSource !== 'guard') return null;
  const timeframe = structureDbl5Timeframe(rule.structure);
  const raw = timeframe === '5m'
    ? (structureVersions(rule.structure).guard ?? dbl5GuardVersion(rule.structure.definition.DBL5_config))
    : dbl5GuardVersion(rule.structure.definition.DBL5_config);
  return raw === DBL5_RETEST_GUARD_VERSION ? '20261112 回踩版' : 'v1';
}

function confirmationLabel(rule: BoxStopRule, timeframe: string): string {
  if (isBoxSecondBreakExitOnly(rule)) return '首次观察 · 二次红叉退出';
  if (isBoxSecondBreak(rule)) return '首次停加仓 · 二次红叉退出';
  if (isBoxBreak(rule)) return '防守线红叉退出';
  if (rule.confirmation === 'touch') return '触价';
  if (rule.confirmation === 'close-1m') return `1m 收盘×${rule.closes}`;
  const periodLabel = DBL5_PROFILES[timeframe as keyof typeof DBL5_PROFILES]?.periodLabel ?? timeframe;
  return `${periodLabel}收盘×${rule.closes}`;
}

function updateLabel(update: BoxStopRule['update']): string {
  return update === 'raise-only' ? '只升不降' : update === 'fixed' ? '首次固定' : '跟随';
}

function formatNumber(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return String(n);
}

function comparableGroupKeyOf(rule: BoxStopRule, channel: StopOverviewChannel, timeframe: string, guardVersionTag: StopOverviewEntry['guardVersionTag']): string | null {
  if (isBoxBreak(rule)) return null;
  if (!Number.isFinite(rule.structure.buffer)) return null;
  if (channel === 'impulse') {
    const refKind = rule.reference?.kind;
    if (!refKind) return null;
    if (refKind !== 'impulse0' && !Number.isFinite(rule.reference?.impulseBufferAtr ?? DBL5_GUARD_PLUS_PARAMS.bufferAtr)) return null;
    return ['impulse', refKind, timeframe, rule.update, rule.confirmation, rule.closes, rule.structure.bufferUnit].join('|');
  }
  const cfg = rule.structure.definition.DBL5_config;
  const guardCfg = rule.structure.algorithm === 'dbl5' && rule.structure.kSource === 'guard'
    ? [
        cfg?.n ?? 3,
        cfg?.window_minutes ?? 360,
        cfg?.guard_trend_atr ?? DBL5_GUARD_DEFAULTS.guard_trend_atr,
        cfg?.guard_range_atr ?? DBL5_GUARD_DEFAULTS.guard_range_atr,
        cfg?.guard_range_closes ?? DBL5_GUARD_DEFAULTS.guard_range_closes,
      ].join(',')
    : '';
  return [
    'regular',
    rule.structure.algorithm,
    timeframe,
    rule.structure.kSource ?? 'current',
    rule.structure.kBasis,
    guardVersionTag ?? 'none',
    guardCfg,
    rule.update,
    rule.confirmation,
    rule.closes,
    rule.structure.bufferUnit,
  ].join('|');
}

function buildEntries(
  boxStop: BoxStopRule,
  baseId: string,
  origin: StopRuleOrigin,
  originLabel: string,
  postMirrorOnly: boolean,
  coexistsWithInitial: boolean,
  fromStage?: number,
): StopOverviewEntry[] {
  return boxStopRuleEntries(boxStop)
    .filter(c => c.enabled)
    .map((c, idx) => {
      const r = c.rule;
      const channel: StopOverviewChannel = c.channel ?? (r.reference ? 'impulse' : 'regular');
      const timeframe = structureDbl5Timeframe(r.structure);
      const guardVersionTag = guardVersionTagOf(r);
      const eventMode = isBoxBreak(r);
      const guardRegime: StopOverviewEntry['guardRegime'] =
        !eventMode && !r.reference && r.structure.algorithm === 'dbl5' && r.structure.kSource === 'guard'
          ? (r.guardRegime ?? 'both')
          : null;
      const basisLabel = r.reference
        ? BOX_STOP_REFERENCE_LABELS[r.reference.kind]
        : r.structure.kSource === 'guard'
          ? `防守线${guardRegime && guardRegime !== 'both' ? `（${BOX_STOP_GUARD_REGIMES[guardRegime]}）` : ''}`
          : r.structure.kBasis === 'invalidation'
            ? '失效线'
            : '箱底';
      const impulseBufferAtr = r.reference && r.reference.kind !== 'impulse0'
        ? (r.reference.impulseBufferAtr ?? DBL5_GUARD_PLUS_PARAMS.bufferAtr)
        : undefined;
      const buffer = eventMode ? undefined : r.structure.buffer;
      const bufferUnit = eventMode ? undefined : r.structure.bufferUnit;
      const unitText = bufferUnit === 'atr' ? ' ATR' : bufferUnit === 'percent' ? '%' : '';
      const shortSpec = eventMode
        ? `${timeframe} ${confirmationLabel(r, timeframe)}`
        : r.reference && r.reference.kind !== 'impulse0'
          ? `原生 ${formatNumber(impulseBufferAtr)} + 额外 ${formatNumber(buffer)}${unitText} · ${updateLabel(r.update)} · ${confirmationLabel(r, timeframe)}`
          : `${basisLabel} − ${formatNumber(buffer)}${unitText} · ${updateLabel(r.update)} · ${confirmationLabel(r, timeframe)}`;

      return {
        id: `${baseId}:${channel}:${idx}`,
        channel,
        origin,
        originLabel,
        fromStage,
        timeframe,
        algorithm: r.structure.algorithm,
        basisLabel,
        guardVersionTag,
        guardRegime,
        isEvent: eventMode,
        impulseBufferAtr,
        buffer,
        bufferUnit,
        update: r.update,
        confirmation: r.confirmation,
        closes: r.closes,
        postMirrorOnly,
        coexistsWithInitial,
        comparableGroupKey: comparableGroupKeyOf(r, channel, timeframe, guardVersionTag),
        shortSpec,
        isTightestInGroup: false,
      };
    });
}

function regimeCovers(wider: StopOverviewEntry['guardRegime'], narrower: StopOverviewEntry['guardRegime']): boolean {
  if (wider === narrower) return true;
  if (wider === 'both' && (narrower === 'trend' || narrower === 'range')) return true;
  return false;
}

function strictlyShadows(blocker: StopOverviewEntry, target: StopOverviewEntry): boolean {
  if (blocker.id === target.id) return false;
  if (!blocker.comparableGroupKey || blocker.comparableGroupKey !== target.comparableGroupKey) return false;
  if (blocker.buffer == null || target.buffer == null) return false;
  if (!regimeCovers(blocker.guardRegime, target.guardRegime)) return false;

  if (blocker.channel === 'impulse' && blocker.impulseBufferAtr != null && target.impulseBufferAtr != null) {
    const preLe = blocker.impulseBufferAtr <= target.impulseBufferAtr + 1e-12;
    const bufLe = blocker.buffer <= target.buffer + 1e-12;
    const strict = blocker.impulseBufferAtr < target.impulseBufferAtr - 1e-12 || blocker.buffer < target.buffer - 1e-12;
    return preLe && bufLe && strict;
  }

  return blocker.buffer < target.buffer - 1e-12;
}

function annotateChannelEntries(entries: StopOverviewEntry[], stageLabel: string, stageKey: string, warnings: StopOverviewWarning[]) {
  for (const entry of entries) {
    const blockers = entries.filter(other => strictlyShadows(other, entry));
    if (blockers.length) {
      blockers.sort((a, b) => (a.buffer ?? Infinity) - (b.buffer ?? Infinity) || (a.impulseBufferAtr ?? Infinity) - (b.impulseBufferAtr ?? Infinity));
      const top = blockers[0];
      entry.shadowedBy = { id: top.id, originLabel: top.originLabel, shortSpec: top.shortSpec };
      warnings.push({
        kind: 'shadowed',
        severity: 'high',
        stageKey,
        channel: entry.channel,
        message: `【${stageLabel} · ${entry.channel === 'impulse' ? '急拉通道' : '常规通道'}】「${entry.originLabel}（${entry.shortSpec}）」在此阶段不会先触发，已被「${top.originLabel}（${top.shortSpec}）」覆盖。`,
      });
    }
  }

  const groups = new Map<string, StopOverviewEntry[]>();
  for (const entry of entries) {
    if (!entry.comparableGroupKey) continue;
    const key = `${entry.comparableGroupKey}|${entry.guardRegime ?? ''}`;
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    const unshadowed = list.filter(e => !e.shadowedBy);
    if (!unshadowed.length) continue;
    let minScore = Infinity;
    for (const e of unshadowed) {
      const score = (e.impulseBufferAtr ?? 0) + (e.buffer ?? Infinity);
      if (score < minScore) minScore = score;
    }
    for (const e of unshadowed) {
      const score = (e.impulseBufferAtr ?? 0) + (e.buffer ?? Infinity);
      if (Math.abs(score - minScore) <= 1e-12) e.isTightestInGroup = true;
    }
  }
}

function initialTrackedVetoes(holdingVetoes: readonly QualityHoldingVeto[] | undefined): TrackedVeto[] {
  return (holdingVetoes ?? [])
    .filter(v => v.enabled && v.kind === BOX_STOP_KIND && !!v.boxStop)
    .map((veto, idx) => {
      const origin: StopRuleOrigin = veto.mirrorStage?.stage === 'before'
        ? 'hard-stop-before'
        : veto.mirrorStage?.stage === 'after' || veto.activation
          ? 'hard-stop-after'
          : 'hard-stop-full';
      const originLabel = origin === 'hard-stop-before'
        ? `硬性终止 · 镜像前 #${idx + 1}`
        : origin === 'hard-stop-after'
          ? `硬性终止 · 镜像后 #${idx + 1}`
          : `硬性终止 · 全程 #${idx + 1}`;
      return { veto, origin, originLabel, coexistsWithInitial: false };
    });
}

function stagedTrackedVetoes(
  initial: readonly TrackedVeto[],
  stages: readonly QualityVetoStage[],
  mode: 'overlay' | 'replace',
  additionCount: number,
): TrackedVeto[] {
  const initialUnmarkedBoxSlots = new Set(
    initial
      .filter(t => t.origin === 'hard-stop-full' && !t.veto.activation && !t.veto.mirrorStage)
      .map(t => originalSlot(t.veto)),
  );

  let current: TrackedVeto[] = [...initial];
  for (const stage of stages) {
    if (stage.afterAdditions > additionCount) break;
    const stageTracked: TrackedVeto[] = stage.conditions
      .filter(v => v.enabled && v.kind === BOX_STOP_KIND && !!v.boxStop)
      .map((veto, idx) => {
        const coexistsWithInitial =
          mode === 'overlay' &&
          veto.activation === POST_MIRROR_PROTECTION_VERSION &&
          initialUnmarkedBoxSlots.has(originalSlot(veto));
        return {
          veto,
          origin: 'veto-stage' as const,
          originLabel: `第 ${stage.afterAdditions} 次加仓分段${stage.conditions.length > 1 ? ` #${idx + 1}` : ''}`,
          fromStage: stage.afterAdditions,
          coexistsWithInitial,
        };
      });

    if (mode === 'replace') {
      current = stageTracked;
    } else {
      const changedSlots = new Set(stage.conditions.map(vetoSlot));
      current = [...current.filter(t => !changedSlots.has(vetoSlot(t.veto))), ...stageTracked];
    }
  }
  return current;
}

function mainSellEntries(rule: Dbl5SellRule | undefined): StopOverviewEntry[] {
  if (!rule) return [];
  return buildEntries(rule.boxSell, 'main-sell', 'main-sell', '主卖出线', false, false);
}

function detectStageLoosening(stages: readonly StopOverviewStage[], warnings: StopOverviewWarning[]) {
  const additionStages = stages.filter(s => s.phase === 'after-mirror' && s.additionCount >= 1);
  for (let i = 1; i < additionStages.length; i++) {
    const prev = additionStages[i - 1];
    const curr = additionStages[i];
    for (const channel of ['regular', 'impulse'] as const) {
      const prevStageOwn = prev[channel].filter(e => e.origin === 'veto-stage' && e.buffer != null);
      const currStageOwn = curr[channel].filter(e => e.origin === 'veto-stage' && e.fromStage === curr.additionCount && e.buffer != null);
      if (!prevStageOwn.length || !currStageOwn.length) continue;

      for (const curEntry of currStageOwn) {
        const prevMatches = prevStageOwn.filter(p => p.comparableGroupKey && p.comparableGroupKey === curEntry.comparableGroupKey);
        if (!prevMatches.length) continue;
        const prevTightest = prevMatches.reduce((best, item) =>
          ((item.impulseBufferAtr ?? 0) + (item.buffer ?? Infinity)) < ((best.impulseBufferAtr ?? 0) + (best.buffer ?? Infinity)) ? item : best,
        );
        const prevTotal = (prevTightest.impulseBufferAtr ?? 0) + (prevTightest.buffer ?? 0);
        const curTotal = (curEntry.impulseBufferAtr ?? 0) + (curEntry.buffer ?? 0);
        if (curTotal > prevTotal + 1e-12) {
          const unit = curEntry.bufferUnit === 'atr' ? ' ATR' : '%';
          const detail = curEntry.channel === 'impulse' && curEntry.impulseBufferAtr != null && prevTightest.impulseBufferAtr != null && curEntry.impulseBufferAtr !== prevTightest.impulseBufferAtr
            ? `由第 ${prev.additionCount} 次的（原生 ${prevTightest.impulseBufferAtr} + 额外 ${prevTightest.buffer}${unit}）放宽至（原生 ${curEntry.impulseBufferAtr} + 额外 ${curEntry.buffer}${unit}）`
            : `由第 ${prev.additionCount} 次的 ${prevTightest.buffer}${unit} 放宽至 ${curEntry.buffer}${unit}`;
          warnings.push({
            kind: 'loosening',
            severity: 'medium',
            stageKey: curr.key,
            channel,
            message: `【加仓分段放宽提醒】第 ${curr.additionCount} 次加仓「${channel === 'impulse' ? '急拉通道' : '常规通道'}」止损${detail}，请确认是否为有意设置。`,
          });
        }
      }
    }
  }
}

/** [问题 2] 未镜像盈亏定时终止（mirror-loss-review v6）语义清晰化与重叠/达镜像线提醒 */
function analyzeMirrorLossReviews(plan: StopOverviewPlanInput, warnings: StopOverviewWarning[]) {
  const reviews = (plan.holdingVetoes ?? []).filter(v => v.enabled && v.kind === MIRROR_LOSS_REVIEW_KIND);
  if (!reviews.length) return;
  const mirrorGain = plan.mirrorTakeProfit?.enabled && Number.isFinite(plan.mirrorTakeProfit.gainPct)
    ? plan.mirrorTakeProfit.gainPct
    : undefined;

  const pointsByRule: { label: string; points: Set<number> }[] = [];
  reviews.forEach((v, idx) => {
    const label = `未镜像定时检查 #${idx + 1}（${v.threshold}h 起）`;
    const loss = v.mirrorLossThreshold;
    const isV6 = v.mirrorDeadlineVersion === MIRROR_PNL_THRESHOLD_VERSION || loss?.version === MIRROR_PNL_THRESHOLD_VERSION;
    if (isV6 && loss && Number.isFinite(loss.value) && loss.value > 0) {
      const unit = loss.unit === 'percent' ? '%' : ' USDT';
      warnings.push({
        kind: 'mirror-pnl-progress',
        severity: 'info',
        message: `【正收益进度考核】${label}：未镜像且浮盈低于 ${signedMirrorPnl(loss.value)}${unit} 即市价清仓（并非亏损到 ${loss.value}${unit} 才平）。`,
      });
      if (loss.unit === 'percent' && mirrorGain != null && loss.value >= mirrorGain - 1e-12) {
        warnings.push({
          kind: 'mirror-review-overlap',
          severity: 'high',
          message: `【定时考核门槛 ≥ 镜像线】${label} 的正收益门槛（+${loss.value}%）已达到或超过镜像止盈线（+${mirrorGain}%），该时点未镜像实质等同于强制清仓，后续检查时段不会再走到。`,
        });
      }
    }
    try {
      const pts = mirrorLossReviewPoints(0, v.threshold, v.mirrorReviewSchedule?.intervalHours);
      pointsByRule.push({ label, points: new Set(pts) });
    } catch {
      // 编辑草稿输入未完成时跳过时间点计算
    }
  });

  for (let i = 0; i < pointsByRule.length; i++) {
    for (let j = i + 1; j < pointsByRule.length; j++) {
      const overlap = [...pointsByRule[i].points].filter(p => pointsByRule[j].points.has(p));
      if (overlap.length) {
        const hours = overlap.slice(0, 4).map(ms => `${Number((ms / 3_600_000).toFixed(2))}h`).join('、');
        warnings.push({
          kind: 'mirror-review-overlap',
          severity: 'medium',
          message: `【定时检查时间点重叠】${pointsByRule[i].label} 与 ${pointsByRule[j].label} 在 ${hours}${overlap.length > 4 ? ` 等 ${overlap.length} 个时点` : ''} 重叠，同分钟按更严条件先触发。`,
        });
      }
    }
  }
}

/** [问题 3] 开仓拦截与持仓清仓「同指标同阈值」边界抖动提醒 */
function analyzeEntryExitOverlap(plan: StopOverviewPlanInput, warnings: StopOverviewWarning[]) {
  const entryIndicators = (plan.firstEntryVetoes ?? []).filter(v => v.enabled && v.kind === 'indicator' && !!v.indicator);
  const holdingIndicators = (plan.holdingVetoes ?? []).filter(
    v => v.enabled && v.kind === 'indicator' && !v.activation && v.mirrorStage?.stage !== 'after' && !!v.snapshot,
  );
  if (!entryIndicators.length || !holdingIndicators.length) return;

  const dirSign = (d: string) => (d.startsWith('<') ? '<' : '>');
  for (const entry of entryIndicators) {
    const ind = entry.indicator!;
    for (const hold of holdingIndicators) {
      const snap = hold.snapshot!;
      if (
        ind.snapshot.featureId === snap.featureId &&
        ind.metric === hold.metric &&
        dirSign(ind.direction) === dirSign(hold.direction) &&
        Math.abs(ind.threshold - hold.threshold) <= 1e-12
      ) {
        const scope = hold.mirrorStage?.stage === 'before' ? '镜像前硬性终止' : '全程硬性终止';
        warnings.push({
          kind: 'entry-exit-overlap',
          severity: 'medium',
          message: `【开仓与持仓阈值重合】开仓拦截「${ind.label} ${ind.direction} ${ind.threshold}」与${scope}「${hold.label} ${hold.direction} ${hold.threshold}」阈值完全重合，无滞后缓冲带，边界微幅回落可能触发开仓后立即平仓。`,
        });
      }
    }
  }
}

/** [问题 4] 盈亏比止盈极大值（>= 100R）占位说明 */
function analyzePayoffPlaceholders(plan: StopOverviewPlanInput, warnings: StopOverviewWarning[]) {
  const payoffs = (plan.holdingVetoes ?? []).filter(v => v.enabled && v.kind === PAYOFF_STOP_KIND && Number.isFinite(v.threshold) && v.threshold >= 100);
  if (!payoffs.length) return;

  const limitedStaticPcts = (plan.holdingVetoes ?? [])
    .filter(v => v.enabled && isLimitedStaticDrawdownVeto(v) && !v.activation && v.mirrorStage?.stage !== 'after' && Number.isFinite(v.threshold) && v.threshold > 0)
    .map(v => v.threshold);
  const sellStaticPct = isStaticDrawdownSell(plan.rule) && Number.isFinite(plan.rule.threshold) && plan.rule.threshold > 0
    ? plan.rule.threshold
    : undefined;
  const l0Pct = limitedStaticPcts.length ? Math.min(...limitedStaticPcts) : sellStaticPct;

  for (const p of payoffs) {
    const pctText = l0Pct != null
      ? `（按首仓 L₀ ${l0Pct}% 换算约 +${Number((p.threshold * l0Pct).toFixed(2))}%）`
      : '';
    warnings.push({
      kind: 'payoff-placeholder',
      severity: 'info',
      message: `【盈亏比止盈占位说明】当前盈亏比止盈设为 ${p.threshold}R${pctText}，等效不封顶止盈（并非手误多打 0）。`,
    });
  }
}

/** [问题 5] vetoPeakBasis 强提示 & overlay 模式下跨阶段重复写入汇总 */
function analyzeVetoStageMeta(
  plan: StopOverviewPlanInput,
  stages: readonly QualityVetoStage[],
  mode: 'overlay' | 'replace',
  peakBasis: 'holding' | 'stage',
  warnings: StopOverviewWarning[],
) {
  if (!stages.length) return;

  if (peakBasis === 'stage') {
    warnings.push({
      kind: 'peak-basis',
      severity: 'high',
      message: '【回撤峰值基准警告】⚠️ 当前 vetoPeakBasis = stage：每次加仓切换阶段会重置动态回撤最高价基准，历史已回撤幅度将清零重算。',
    });
  } else {
    warnings.push({
      kind: 'peak-basis',
      severity: 'info',
      message: '【回撤峰值基准】当前 vetoPeakBasis = holding：按全持仓最高点累计计算动态回撤。',
    });
  }

  if (mode !== 'overlay') return;
  const priorSignatures = new Set<string>();
  const sig = (v: QualityHoldingVeto) => {
    try {
      return JSON.stringify(holdingVetoIdentity([{ ...v, enabled: true }])[0]);
    } catch {
      return `${v.kind}:${v.direction}:${v.threshold}:${v.activation ?? ''}:${v.mirrorStage?.stage ?? ''}`;
    }
  };
  for (const v of plan.holdingVetoes ?? []) {
    if (v.enabled && v.mirrorStage?.stage !== 'before') priorSignatures.add(sig(v));
  }
  let redundantCount = 0;
  const redundantNames = new Set<string>();
  for (const stage of stages) {
    for (const v of stage.conditions) {
      if (!v.enabled) continue;
      const key = sig(v);
      if (priorSignatures.has(key)) {
        redundantCount++;
        redundantNames.add(holdingVetoName(v));
      } else {
        priorSignatures.add(key);
      }
    }
  }
  if (redundantCount > 0) {
    const names = [...redundantNames].slice(0, 4).join('、');
    warnings.push({
      kind: 'redundant-stage-rules',
      severity: 'info',
      message: `【overlay 冗余重复提示】加仓分段中共发现 ${redundantCount} 条与初始/上一阶段完全相同的条件（如 ${names}）；overlay 模式下未变化的条件会自动继承，新副本可仅填写有变化的条件。`,
    });
  }
}

/** [问题 6] 加仓多轮 rounds[] 参数差异核对表 */
function formatEntryVeto(v: QualityAdditionEntryVeto): string {
  switch (v.kind) {
    case 'indicator': return v.indicator ? `${v.indicator.label} ${v.indicator.direction} ${v.indicator.threshold}` : '指标否决';
    case 'upper-wick': return `长上影(${v.lookbackBars ?? '-'}根/${v.atr ?? '-'}ATR)`;
    case 'lower-wick': return `长下影(${v.lookbackBars ?? '-'}根/${v.atr ?? '-'}ATR)`;
    case 'lower-spike': return `向下插针(${v.lookbackBars ?? '-'}根/${v.atr ?? '-'}ATR)`;
    case 'volatility': return `高震荡(${v.ratio ?? '-'}x)`;
    case 'pullback': return `冲高回落(${v.pct ?? '-'}%)`;
    case 'pullback-atr': return `冲高回落(${v.atr ?? '-'}ATR)`;
    case 'fast-drop': return `急跌(${v.windows?.map(w => `${w.minutes}m≥${w.pct}%`).join('/') ?? ''})`;
    case 'double-drop': return '双跌否决';
    case 'stall-turn': return '5m 停滞拐头';
    case 'pullback-new-high': return '5m 回踩新高';
    case 'guard-distance': return `距防守线(${v.guardDistance?.guardVersion === DBL5_RETEST_GUARD_VERSION ? '20261112' : 'v1'})`;
    case 'box-break': return '防守线断线否决';
    default: return v.kind;
  }
}

function summarizeAdditionRound(rule: QualityAdditionRoundRule, round: number): AdditionRoundComparison {
  const structure = rule.structure;
  let guardVersionTag: 'v1' | '20261112 回踩版' | null = null;
  let positionSummary = rule.source === 'structure' ? '箱体位置' : '指标位置';
  if (rule.source === 'structure' && structure) {
    const tf = structureDbl5Timeframe(structure);
    if (structure.algorithm === 'dbl5' && structure.kSource === 'guard') {
      const raw = tf === '5m'
        ? (structureVersions(structure).guard ?? dbl5GuardVersion(structure.definition.DBL5_config))
        : dbl5GuardVersion(structure.definition.DBL5_config);
      guardVersionTag = raw === DBL5_RETEST_GUARD_VERSION ? '20261112 回踩版' : 'v1';
      positionSummary = `${tf} 防守线${structure.guardTrendOnly ? '（只用实线）' : ''} − ${structure.buffer}${structure.bufferUnit === 'atr' ? ' ATR' : '%'}`;
    } else {
      positionSummary = `${tf} ${structure.algorithm === 'dbl5' ? (structure.kSource === 'current' ? '新C' : '旧C') : 'SBS'} − ${structure.buffer}${structure.bufferUnit === 'atr' ? ' ATR' : '%'}`;
    }
  }

  const impulseParts: string[] = [];
  if (rule.impulsePosition) impulseParts.push(`急拉-0: ${rule.impulsePosition.bufferAtr} ATR`);
  if (rule.impulse1115Position) {
    impulseParts.push(
      rule.impulse1115Position.version === IMPULSE_1115_CONFIGURABLE_K_VERSION
        ? `急拉-1115: ${rule.impulse1115Position.bufferAtr} ATR`
        : '急拉-1115: 原版(0.5 ATR)',
    );
  }
  if (rule.classifiedImpulsePositions?.length) {
    for (const p of rule.classifiedImpulsePositions) {
      impulseParts.push(`${p.mainClass === 1 ? '一类' : '二类'}急拉: ${p.bufferAtr} ATR`);
    }
  }
  if (structure?.guardPlusVersion) {
    impulseParts.push(`组合版急拉: ${structure.guardPlusImpulseBufferAtr ?? DBL5_GUARD_PLUS_PARAMS.bufferAtr} ATR`);
  }
  const impulseSummary = impulseParts.length ? impulseParts.join('；') : '未启用';

  const enabledVetoes = (rule.entryVetoes ?? []).filter(v => v.enabled).map(formatEntryVeto);
  const vetoesSummary = enabledVetoes.length ? enabledVetoes.join('；') : '无';

  const preParts: string[] = [];
  if (rule.minGainPct != null) preParts.push(`涨幅 ≥ ${rule.minGainPct}%`);
  if (rule.prerequisites?.length) {
    preParts.push(...rule.prerequisites.map(p => `${p.label} ${p.direction} ${p.threshold}`));
  } else if (rule.conditions?.length) {
    preParts.push(...rule.conditions.map(c => `${c.label} ${c.direction} ${c.threshold}`));
  }
  if (rule.indicatorIncrease?.metrics?.length) {
    preParts.push(...rule.indicatorIncrease.metrics.map(inc => `${inc.label} 抬升`));
  }
  const prerequisitesSummary = preParts.length ? preParts.join('；') : '无';

  return {
    round,
    positionSummary,
    guardVersionTag,
    impulseSummary,
    vetoesSummary,
    prerequisitesSummary,
    diffFromRound1: [],
  };
}

function analyzeAdditionRounds(plan: StopOverviewPlanInput): AdditionRoundComparison[] {
  const add = plan.addition;
  if (!add?.enabled || !add.rounds || add.rounds.length <= 1) return [];
  const limit = add.maxRounds != null ? Math.min(add.maxRounds, add.rounds.length) : add.rounds.length;
  const rows = add.rounds.slice(0, limit).map((r, i) => summarizeAdditionRound(r, i + 1));
  if (rows.length <= 1) return [];
  const base = rows[0];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.guardVersionTag !== base.guardVersionTag) r.diffFromRound1.push(`防守线版本变为 ${r.guardVersionTag ?? '无'}`);
    if (r.positionSummary !== base.positionSummary) r.diffFromRound1.push('位置/冗余不同');
    if (r.impulseSummary !== base.impulseSummary) r.diffFromRound1.push('急拉冗余不同');
    if (r.vetoesSummary !== base.vetoesSummary) r.diffFromRound1.push('加仓否决不同');
    if (r.prerequisitesSummary !== base.prerequisitesSummary) r.diffFromRound1.push('前置条件不同');
  }
  return rows;
}

/** [问题 7] 主卖出线限定仅上涨态实线（trend）而硬性终止/分段允许震荡虚线触发的口径冲突预警 */
function analyzeGuardRegimeConflicts(stages: readonly StopOverviewStage[], warnings: StopOverviewWarning[]) {
  const reported = new Set<string>();
  for (const stage of stages) {
    const mainTrend = stage.regular.find(e => e.origin === 'main-sell' && e.guardRegime === 'trend');
    if (!mainTrend) continue;
    const conflicting = stage.regular.filter(
      e => e.origin !== 'main-sell' && !e.isEvent && (e.guardRegime === 'both' || e.guardRegime === 'range'),
    );
    for (const c of conflicting) {
      const dedupeKey = `${c.originLabel}|${c.guardRegime}`;
      if (reported.has(dedupeKey)) continue;
      reported.add(dedupeKey);
      warnings.push({
        kind: 'guard-regime-conflict',
        severity: 'high',
        stageKey: stage.key,
        channel: 'regular',
        message: `【线型口径冲突】主卖出线已限定“仅上涨态实线（trend）”，但「${c.originLabel}」的常规防守线未限上涨态（允许震荡虚线触发），会架空主卖出线的“仅上涨态”限制。`,
      });
    }
  }
}

export function analyzePlanStopOverview(plan: StopOverviewPlanInput): StopOverviewSummary {
  const mode: 'overlay' | 'replace' = plan.vetoStageMode ?? 'overlay';
  const peakBasis: 'holding' | 'stage' = plan.vetoPeakBasis ?? 'stage';
  const mainRule = isDbl5Sell(plan.rule) ? plan.rule : undefined;
  const initial = initialTrackedVetoes(plan.holdingVetoes);
  const stages = orderedVetoStages({ vetoStages: plan.vetoStages });
  const configuredMaxRounds = plan.addition?.enabled
    ? (plan.addition.maxRounds ?? (plan.addition.repeat === false ? 1 : 3))
    : 0;
  const maxStage = stages.length ? Math.max(...stages.map(s => s.afterAdditions), configuredMaxRounds) : 0;

  const warnings: StopOverviewWarning[] = [];
  const resultStages: StopOverviewStage[] = [];

  const buildStage = (
    key: string,
    label: string,
    phase: 'before-mirror' | 'after-mirror',
    additionCount: number,
    tracked: readonly TrackedVeto[],
  ) => {
    const entries: StopOverviewEntry[] = [...mainSellEntries(mainRule)];
    for (const item of tracked) {
      if (phase === 'before-mirror') {
        if (item.veto.activation || item.veto.mirrorStage?.stage === 'after') continue;
      } else {
        if (item.veto.mirrorStage?.stage === 'before') continue;
      }
      entries.push(
        ...buildEntries(
          item.veto.boxStop!,
          `${key}:${item.veto.id}:${item.origin}`,
          item.origin,
          item.originLabel,
          !!item.veto.activation || item.veto.mirrorStage?.stage === 'after',
          item.coexistsWithInitial,
          item.fromStage,
        ),
      );
    }

    const regular = entries.filter(e => e.channel === 'regular');
    const impulse = entries.filter(e => e.channel === 'impulse');
    annotateChannelEntries(regular, label, key, warnings);
    annotateChannelEntries(impulse, label, key, warnings);

    const regularVersions = new Set(regular.map(e => e.guardVersionTag).filter(Boolean));
    const hasVersionCoexistence = regularVersions.size > 1;

    resultStages.push({ key, label, phase, additionCount, regular, impulse, hasVersionCoexistence });
  };

  buildStage('before-mirror', '镜像前', 'before-mirror', 0, initial);
  buildStage('after-mirror-0', '镜像后 · 0 加仓', 'after-mirror', 0, initial);

  for (let k = 1; k <= maxStage; k++) {
    const activeTracked = stagedTrackedVetoes(initial, stages, mode, k);
    buildStage(`after-mirror-add-${k}`, `镜像后 · 第 ${k} 次加仓`, 'after-mirror', k, activeTracked);
  }

  const coexistingStages = resultStages
    .filter(s => [...s.regular, ...s.impulse].some(e => e.coexistsWithInitial))
    .map(s => s.additionCount);
  if (coexistingStages.length) {
    warnings.push({
      kind: 'overlay-coexist',
      severity: 'info',
      message: `【overlay 并存说明】第 ${coexistingStages.join('、')} 次加仓分段规则带有「镜像减仓后启用」标记（${POST_MIRROR_PROTECTION_VERSION}），在同类替换（overlay）模式下不会覆盖初始无标记的全程硬止损，两者将同时生效（任一先触发即退出）。`,
    });
  }

  detectStageLoosening(resultStages, warnings);
  analyzeGuardRegimeConflicts(resultStages, warnings);
  analyzeMirrorLossReviews(plan, warnings);
  analyzeEntryExitOverlap(plan, warnings);
  analyzePayoffPlaceholders(plan, warnings);
  analyzeVetoStageMeta(plan, stages, mode, peakBasis, warnings);

  const additionRounds = analyzeAdditionRounds(plan);
  const hasAnyBoxStop = resultStages.some(s => s.regular.length > 0 || s.impulse.length > 0);
  const hasAnyContent = hasAnyBoxStop || warnings.length > 0 || additionRounds.length > 0;

  return {
    stages: resultStages,
    warnings,
    vetoStageMode: mode,
    vetoPeakBasis: peakBasis,
    hasVetoStages: stages.length > 0,
    hasAnyBoxStop,
    additionRounds,
    hasAnyContent,
  };
}
