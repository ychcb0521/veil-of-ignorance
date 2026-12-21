import {compassIdentity,holdingThresholdText,validateHoldingCompass,type HoldingCompass} from './holdingCompass';
import { requiredCount } from './triggerCount';
import {validateMirrorHardStopStage,mirrorHardStopStageLabel,type MirrorHardStopStage} from './qualityMirrorHardStopStages';
import {MIRROR_DEADLINE_KIND,MIRROR_DEADLINE_VERSION,MIRROR_DEADLINE_LABEL} from './qualityMirrorDeadline';
import {MIRROR_LOSS_REVIEW_KIND,validateMirrorLossThreshold,mirrorLossReviewSummary,type MirrorLossReviewVersion,type MirrorLossThreshold,type MirrorReviewSchedule,type MirrorLossReviewCheck} from './qualityMirrorLossReview';
/** Frozen holding-period exit conditions. Any enabled condition can close the paper trade. */
import type { FishSnapshot } from './algorithm';
import {POST_MIRROR_PROTECTION_VERSION,POST_MIRROR_PROTECTION_LABEL,canGateAfterMirror} from './qualityPostMirrorProtection';
import type { ResearchBar } from '@/lib/deepRsa/window';
import { BOX_STOP_KIND, validateBoxStop, boxStopIdentity, boxStopLabel, type BoxStopGuardRegime, type BoxStopRule } from './qualityBoxStop';
export type QualityOperator = '<' | '>' | '<=' | '>=';
export interface QualityHoldingVeto { compass?:HoldingCompass; triggerCount?: import('./triggerCount').Counted['triggerCount'];
  id: string; label: string; kind: 'static-drawdown' | 'dynamic-drawdown' | 'drop-1m' | 'drop-5m' | 'indicator' | 'addition-geometric-profit' | 'payoff-ratio' | 'box-stop' | 'mirror-deadline' | 'mirror-loss-review';
  direction: QualityOperator; threshold: number; enabled: boolean;
  metric?: string; snapshot?: FishSnapshot;
  geometricMultiple?:number;
  boxStop?:BoxStopRule;
  activation?:typeof POST_MIRROR_PROTECTION_VERSION;
  mirrorStage?:MirrorHardStopStage;
  limitedStaticVersion?:typeof LIMITED_STATIC_DRAWDOWN_VETO_VERSION;
  mirrorDeadlineVersion?:typeof MIRROR_DEADLINE_VERSION|MirrorLossReviewVersion;
  mirrorLossThreshold?:MirrorLossThreshold;
  mirrorReviewSchedule?:MirrorReviewSchedule;
}
export const FREE_STATIC_DRAWDOWN_LABEL = '自由静态最大回撤';
export const LIMITED_STATIC_DRAWDOWN_LABEL = '限制静态最大回撤';
export const LIMITED_STATIC_DRAWDOWN_CHOICE = 'limited-static-drawdown';
export const LIMITED_STATIC_DRAWDOWN_VETO_VERSION = 'holding-limited-static-drawdown-v1';
export const isLimitedStaticDrawdownVeto=(v:{kind:string;limitedStaticVersion?:string})=>v.kind==='static-drawdown'&&v.limitedStaticVersion===LIMITED_STATIC_DRAWDOWN_VETO_VERSION;
export const holdingPriceLabels = { 'static-drawdown': '持仓过程静态最大回撤', 'dynamic-drawdown': '持仓过程动态最大回撤', 'drop-1m': '1分钟内跌幅', 'drop-5m': '5分钟内跌幅' } as const;
export const isHoldingPriceChoice = (choice: string): choice is keyof typeof holdingPriceLabels => Object.prototype.hasOwnProperty.call(holdingPriceLabels, choice);
export const minuteDropWindow = (kind: QualityHoldingVeto['kind']) => kind === 'drop-1m' ? 1 : kind === 'drop-5m' ? 5 : 0;
export const ADDITION_PROFIT_KIND='addition-geometric-profit' as const;
export const ADDITION_PROFIT_LABEL='加仓后几何仓位与均衡价止盈';
/** 【用户要求】2026-11-03 盈亏比止盈：整笔盈亏（已落袋＋按当时价格的未实现）÷ 初始最大预期亏损 L₀ ≥ N（R）时立刻卖出全部持仓。L₀＝初始仓位 × 硬性终止静态回撤%。 */
export const PAYOFF_STOP_KIND='payoff-ratio' as const;
export const PAYOFF_STOP_LABEL='盈亏比止盈';
export const L0_DRAWDOWN = 'selected-l0-limited-drawdown-v1' as const;
export const L0_DBL5 = 'selected-l0-dbl5-execution-line-v1' as const;
export const isSelectedL0 = (version: unknown): version is typeof L0_DRAWDOWN | typeof L0_DBL5 =>
  version === L0_DRAWDOWN || version === L0_DBL5;
export const DBL5_PAYOFF_RISK_VERSION = 'payoff-stop-dbl5-initial-risk-v3' as const;
export const LIMITED_PAYOFF_RISK_VERSION = 'payoff-stop-limited-initial-risk-v2' as const;
export const holdingVetoName = (v: { kind: string; label: string;activation?:string;mirrorStage?:MirrorHardStopStage;limitedStaticVersion?:string }) => (v.kind === 'static-drawdown' ? isLimitedStaticDrawdownVeto(v)?LIMITED_STATIC_DRAWDOWN_LABEL:FREE_STATIC_DRAWDOWN_LABEL : v.label)+(v.activation?'（'+POST_MIRROR_PROTECTION_LABEL+'）':'')+(v.mirrorStage?'（'+mirrorHardStopStageLabel(v.mirrorStage)+'）':'');
export const holdingVetoLabel=(v:Pick<QualityHoldingVeto,'compass'|'label'|'direction'|'threshold'|'geometricMultiple'|'activation'|'mirrorStage'|'limitedStaticVersion'|'mirrorLossThreshold'|'mirrorReviewSchedule'>&{kind:string})=>v.kind===MIRROR_LOSS_REVIEW_KIND?mirrorLossReviewSummary(v.threshold,v.mirrorLossThreshold,v.mirrorReviewSchedule):v.kind===MIRROR_DEADLINE_KIND?`持仓 ${v.threshold} 小时${MIRROR_DEADLINE_LABEL}即清仓`:v.kind===BOX_STOP_KIND&&'boxStop' in v?boxStopLabel((v as QualityHoldingVeto).boxStop!)+(v.activation?POST_MIRROR_PROTECTION_LABEL:'')+(v.mirrorStage?mirrorHardStopStageLabel(v.mirrorStage):''):v.kind===PAYOFF_STOP_KIND?`盈亏比 ≥ ${v.threshold}R${v.mirrorStage?mirrorHardStopStageLabel(v.mirrorStage):''}`:v.kind===ADDITION_PROFIT_KIND?`几何仓位 ≥ ${v.geometricMultiple??100}× 且 价格高出均衡价 ≥ ${v.threshold}%`:`${holdingVetoName(v)} ${holdingThresholdText(v)}${v.kind==='indicator'?'':'%'}`;
export type QualityExitCause = Omit<Pick<QualityHoldingVeto,'compass'|'id'|'label'|'kind'|'direction'|'threshold'|'geometricMultiple'|'activation'|'mirrorStage'|'limitedStaticVersion'|'mirrorDeadlineVersion'>, 'kind'> & {mirrorLossReview?:MirrorLossReviewCheck;boxStopChannel?:'regular'|'impulse';boxStopChannelsVersion?:string;mirrorStageBoundary?:number;activationAt?:number;kind:QualityHoldingVeto['kind'] | 'mirror-take-profit' | 'addition-support' | 'sell-static-drawdown';/** 防守线 K：连续几根 5 分钟收盘低于 K 才确认。 */confirmCloses?:number;guardTimeframe?:'1h';boxStopEvidence?:{version:string;line:number;confirmedAt:number;confirmation:string;guardRegime?:BoxStopGuardRegime};boxBreakEvidence?:{version:string;event:`darvas_${import('@/lib/dbl5m').Dbl5Timeframe}_guard_broken`;confirmedAt:number;sourceBarOpenTime:number;breakCount?:number;firstBreakAt?:number};/** 【用户要求】2026-11-02 K 连续下移达到次数全仓卖出：次数与最后一次下移前后的 K。 */supportDrops?:{count:number;previousK:number;newK:number;support:number};additionBasis?:{geometricMultiple:number;equilibriumPrice:number;targetPrice:number};/** 几何仓位保住有效涨幅：当时的几何仓位、门槛、百分比与上移后的止损线。 */geometricLock?:{multiple:number;threshold:number;pct:number;line:number;k:number};/** 盈亏比止盈：L₀、目标价与成交时的整笔盈亏。 */payoffBasis?:{l0:number;l0Pct:number;targetPrice:number;pnl:number}};
export const activeHoldingVetoes = (conditions: readonly QualityHoldingVeto[] = []) => conditions.filter(v => v.enabled);
export const qualityConditionMet = (value: number, direction: QualityOperator, threshold: number) => direction === '<' ? value < threshold : direction === '>' ? value > threshold : direction === '<=' ? value <= threshold : value >= threshold;
export function validateHoldingVeto(v: QualityHoldingVeto) {
  validateHoldingCompass(v);
  if (requiredCount(v)>1 && v.kind!=='indicator') throw Error('仅指标条件支持触发次数');
  validateMirrorHardStopStage(v);
  if(v.kind===MIRROR_LOSS_REVIEW_KIND){
    validateMirrorLossThreshold(v);
    if(v.direction!=='>='||!Number.isFinite(v.threshold)||v.threshold<1/60||v.threshold>12||v.activation||v.mirrorStage?.stage==='after')throw Error('定时亏损终止须使用保留版本、放在镜像前，首次检查时间须为 1 分钟至 12 小时');
    return;
  }
  if(v.mirrorLossThreshold!==undefined)throw Error('可编辑亏损门槛只适用于未镜像定时检查');
  if(v.mirrorReviewSchedule!==undefined)throw Error('可编辑判断间隔只适用于未镜像定时检查');
  if(v.kind===MIRROR_DEADLINE_KIND){
    if(v.mirrorDeadlineVersion!==MIRROR_DEADLINE_VERSION||v.direction!=='>='||!Number.isFinite(v.threshold)||v.threshold<1/60||v.threshold>24*366||v.activation||v.mirrorStage?.stage==='after')throw Error('镜像限时终止须使用保留版本、放在镜像前，并填写 1 分钟至 8784 小时的时长');
    return;
  }
  if(v.mirrorDeadlineVersion!==undefined)throw Error('镜像限时终止的条件类型与版本不符');
  if(v.limitedStaticVersion!==undefined&&(!isLimitedStaticDrawdownVeto(v)||!Number.isFinite(v.threshold)||v.threshold<=0||v.threshold>=100))throw Error('限制静态最大回撤须使用保留的执行版本，并填写大于 0、低于 100% 的阈值');
  if(v.activation!==undefined&&(v.activation!==POST_MIRROR_PROTECTION_VERSION||!canGateAfterMirror(v)))throw Error('镜像减仓后启动仅适用于独立 DBL-5 防守线或 CDA 硬性终止，请保留原条件并新建副本');
  if(v.kind===BOX_STOP_KIND){validateBoxStop(v.boxStop);return;}
  if (![...Object.keys(holdingPriceLabels),'indicator',ADDITION_PROFIT_KIND,PAYOFF_STOP_KIND].includes(v.kind))throw new Error('未知的持仓否决指标');
  if (v.kind===PAYOFF_STOP_KIND){if(!(v.threshold>0)||!Number.isFinite(v.threshold)||v.direction!=='>=')throw new Error('盈亏比止盈须填写大于 0 的倍数（R）');return;}
  if (!Number.isFinite(v.threshold) || !['<','>','<=','>='].includes(v.direction)) throw new Error('一票否决条件须设置有效方向和有限数字阈值');
  if (v.kind !== 'indicator' && v.kind!==ADDITION_PROFIT_KIND && (!(v.threshold > 0 && v.threshold <= 100) || v.direction !== '>=')) throw new Error('回撤或跌幅阈值须大于 0 且不超过 100%，达到（≥）即触发');
  if(v.kind===ADDITION_PROFIT_KIND&&(!(v.threshold>=0)||!Number.isFinite(v.geometricMultiple??100)||!((v.geometricMultiple??100)>0)||v.direction!=='>='))throw new Error('加仓止盈须设置大于 0 的几何仓位倍数及不小于 0 的涨幅百分比');
  if (v.kind === 'indicator' && (!v.snapshot || !v.metric)) throw new Error('一票否决指标缺少公式快照');
}
/** 盈亏比止盈要用 L₀：方案里须同时启用静态回撤（取最小的那条百分比）。 */
export function payoffStopL0Pct(vetoes: readonly QualityHoldingVeto[] = []): number | undefined {
  const stops = activeHoldingVetoes(vetoes).filter(v => v.kind === 'static-drawdown' && v.mirrorStage?.stage!=='after' && (v.direction === '>=' || v.direction === '>') && v.threshold > 0 && v.threshold <= 100);
  const limited=stops.filter(isLimitedStaticDrawdownVeto),selected=limited.length?limited:stops;
  return selected.length ? Math.min(...selected.map(v=>v.threshold)) : undefined;
}
export function validatePayoffStops(vetoes: readonly QualityHoldingVeto[] = [], limitedPct?: number, hasEntryLine = false) {
  if (activeHoldingVetoes(vetoes).some(v => v.kind === PAYOFF_STOP_KIND) && !hasEntryLine && limitedPct == null && payoffStopL0Pct(vetoes) == null) throw new Error('盈亏比止盈需要初始最大预期亏损 L₀：请设置起始限制静态最大回撤，或启用自由静态最大回撤');
}
/** No conditions keeps old experiment keys byte-for-byte compatible. IDs/order do not change the outcome. */
export function holdingBoxStopIdentity(v:QualityHoldingVeto){
  const r=v.boxStop!,config=r.structure.definition.DBL5_config;
  // Canonical reads apply only to the new opt-in wrapper; frozen objects are never rewritten.
  return boxStopIdentity((v.activation||v.mirrorStage)&&config?{...r,structure:{...r.structure,definition:{...r.structure.definition,DBL5_config:Object.fromEntries(Object.entries(config).sort(([a],[b])=>a.localeCompare(b)))}}}:r);
}
export function holdingVetoIdentity(vetoes: readonly QualityHoldingVeto[] = []): unknown[] {
  return activeHoldingVetoes(vetoes).map(v => [v.kind,v.direction,v.threshold,...compassIdentity(v.compass),...(v.triggerCount?[v.triggerCount]:[]),v.metric ?? null,v.snapshot?.definitionKey ?? null,v.snapshot?.interval ?? null,...(v.kind===ADDITION_PROFIT_KIND?[v.geometricMultiple??100]:[]),...(v.kind===BOX_STOP_KIND?[holdingBoxStopIdentity(v)]:[]),...(v.activation?[v.activation]:[]),...(v.mirrorStage?[[v.mirrorStage.version,v.mirrorStage.stage]]:[]),...(v.limitedStaticVersion?[v.limitedStaticVersion]:[]),...(v.mirrorDeadlineVersion?[v.mirrorDeadlineVersion]:[]),...(v.mirrorLossThreshold?[[v.mirrorLossThreshold.version,v.mirrorLossThreshold.unit,v.mirrorLossThreshold.value]]:[]),...(v.mirrorReviewSchedule?[[v.mirrorReviewSchedule.version,v.mirrorReviewSchedule.intervalHours,v.mirrorReviewSchedule.endHours]]:[])]).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
export interface QualityHoldingPath { entry: number; peak: number; minimum: number; dynamic: number }
/** OHLC cannot tell high/low order within a minute: use prior peak/open→low, and high→close, whose order is known. */
export function advanceQualityHolding(path: QualityHoldingPath, b: ResearchBar): QualityHoldingPath {
  const beforeLow = Math.max(path.peak,b.open), peak = Math.max(beforeLow,b.high);
  return { entry:path.entry,peak,minimum:Math.min(path.minimum,b.low),dynamic:Math.max(path.dynamic,0,(beforeLow-b.low)/beforeLow*100,(peak-b.close)/peak*100) };
}
export const holdingVetoReading = (path: QualityHoldingPath, kind: 'static-drawdown'|'dynamic-drawdown') => kind === 'static-drawdown' ? Math.max(0,(path.entry-path.minimum)/path.entry*100) : path.dynamic;
/**
 * 回撤止损在这一分钟内的成交（止损单式）：止损价在分钟开始前就已确定，盘中最低价碰到即按止损价卖出，不等这一分钟收完。
 * 【用户要求】2026-10-26「已经设置了静态回撤 ≥ 5% 卖出，为什么卖出列的静态回撤还有大于 5% 的」——
 * 以前要等这一分钟收完才检查、再按下一分钟开盘价卖，一分钟里砸穿的部分全算进了回撤。
 * 开盘就跳空越线的由调用方先按开盘价处理。分钟内高低点先后不明：
 *   第一段 开盘→最低：静态止损价 = 买入价 ×（1 − 阈值）；动态止损价 = max(此前峰值, 开盘) ×（1 − 阈值）。价格自上而下先碰到较高的那条。
 *   第二段 最高→收盘（先后确定）：只可能是动态止损被新高抬升后，收盘跌破 新高 ×（1 − 阈值）。
 * 两段都按较差的一侧成交，不借用这一分钟里还没发生的价格。
 */
export interface QualityStopFill { veto: QualityHoldingVeto; price: number; peak: number; reading: number }
export function qualityIntrabarStop(path: QualityHoldingPath, b: ResearchBar, risk: readonly QualityHoldingVeto[]): QualityStopFill | undefined {
  const touched = (price: number, level: number) => price <= level * (1 + 1e-12);
  const beforeLow = Math.max(path.peak, b.open);
  let best: QualityStopFill | undefined;
  for (const v of risk) {
    if (v.kind !== 'static-drawdown' && v.kind !== 'dynamic-drawdown') continue;
    const anchor = v.kind === 'static-drawdown' ? path.entry : beforeLow, level = anchor * (1 - v.threshold / 100);
    if (touched(b.low, level) && (!best || level > best.price)) best = { veto: v, price: level, peak: beforeLow, reading: v.threshold };
  }
  if (best) return best;
  const peak = Math.max(beforeLow, b.high);
  for (const v of risk) {
    if (v.kind !== 'dynamic-drawdown') continue;
    const level = peak * (1 - v.threshold / 100);
    if (touched(b.close, level) && (!best || level > best.price)) best = { veto: v, price: level, peak, reading: v.threshold };
  }
  return best;
}

/** Rolling closed-minute fall. Short holdings start at entry; no pre-entry price or missing minute is substituted. */
export function minuteDropReading(bars: readonly ResearchBar[], minutes: number, entry: number, at: number): { reading: number; start: number } | undefined {
  const start = Math.max(entry, at - minutes * 60_000), window = bars.filter(b => b.openTime >= start && b.openTime < at);
  if (!window.length || window.length !== (at - start) / 60_000 || window.some((b, i) => b.openTime !== start + i * 60_000)) return;
  const first = window[0].open, last = window.at(-1)!.close;
  if (!(first > 0 && last > 0 && Number.isFinite(first) && Number.isFinite(last))) throw new Error('短时跌幅缺少有效价格');
  return { reading: Math.max(0, (first - last) / first * 100), start };
}
