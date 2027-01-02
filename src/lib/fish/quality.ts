import {EVENT_MIRROR_MODE} from './qualityMirror';
import type {MirrorObservation} from './qualityMirrorEvent';
import {HoldingCompassTracker,type CompassState} from './holdingCompassTracker';
import {holdingThresholdText} from './holdingCompass';
import { SELL_DURATION_VERSION, DownCrossTracker, sellThresholdText, type DownCross, type CrossState, type CrossEvidence } from './qualityDownCross';
import { TriggerCounts } from './triggerCount';
import { BOUNDARY_VERSION, hasBoundaryRules, revisedBoundaries } from './qualityBoundaries';
import { readBackgroundConfig } from './backgroundRegistry';
import { backgroundTransport } from './backgroundRuntime';
import {stableEntryJson} from './preEntryThreeStage';
import { encodeFishRange } from '@/lib/fish/thresholdRange';
import {
  readHoldingImpulse1115Classification,HOLDING_IMPULSE_1115_CLASSIFICATION_VERSION,
  type HoldingImpulse1115Rule,type HoldingImpulse1115Reading,
} from './holdingImpulse1115Classification';
import {HOLDING_LEDGER_ADDITION_VERSION} from './qualityHoldingLedger';
import {boxAdditionBlockedAt,BOX_SECOND_BREAK_VERSION,BOX_SECOND_EXIT_VERSION} from './qualityBoxStop';
import {qualitySignalTime,qualityLibraryEntryAt,qualityMonitorEntryAt,qualityMonitoringSample,qualityRowMonitorTimeBasis,type QualityMonitorEntry,type QualityMonitorTimeBasis} from './qualityAdmissionTime';
import {preEntryWindowLoader} from './preEntryWindowLoader';
import { qualityHistoryFrom, qualityInitializationPending, withTuringInitialization } from './qualityInitialization';
import { evaluateQualityRouter, routerResultFingerprint } from './qualityPlanRouter';
import { createQualityAdvantageReader, advanceQualitySoftConfirmation, requiredSoftConfirmations, qualityAdvantageIdentity, validateQualityAdvantage, type QualityAdvantageState } from './qualityAdvantage';
import {ADDITION_FIRST,type VetoStageMode,orderedVetoStages,qualityVetoStagesIdentity,validateQualityVetoStages,stagedHoldingVetoes,beginVetoStagePath,type QualityVetoStage,type QualityVetoStageActivation} from './qualityVetoStages';
import {orderedSellStages,qualitySellStagesIdentity,qualityStagePlan,validateQualitySellStages,qualitySellStagesLabel,type QualitySellStage,type QualitySellStageActivation} from './qualitySellStages';
import {findCalculatorAdditions} from './qualityAdditionCalculator';
import { additionIdentity, additionMirrorIdentity, isPartialMirror, qualityAdditionConditions, qualityAdditionPrerequisites, qualityAdditionRoundLimit, type QualityAdditionRoundRule, additionPosition, qualityAdditionFills, stricterAdditionThreshold, activeDetectorPrerequisite, validateQualityAddition, type QualityAdditionRule, type QualityAdditionFill } from './qualityAddition';
import { findQualityAddition, type AdditionCandidate } from './qualityAdditionScan';
/** Independent paper experiments; orders and account balances are never modified. */
import type { QualityCampaignRun } from './qualityCampaignArchive';
import type { QualityMonitorLibrary } from './qualityMonitorLibrary';
import type { QualityFilterLibrary } from './qualityFilterLibrary';
import type { QualityRepairBatch } from './qualityRepair';
import type { TradeSignal } from '@/lib/signalLibrary';
import type { ResearchBar } from '@/lib/deepRsa/window';
import { compileFeatureFormula, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import { intervalMs, type ResearchInterval } from '@/lib/deepRsa/marketData';
import { compileFishProgram, evaluateFishProgram, shortFishHash, FISH_STATE_HOLD_TEXT, type FishSnapshot, type FishProgram } from './algorithm';
import { fishSourceLabel, fishMetricLabel } from './records';
import { signalDedupKey, normalizeSignalQuality } from '@/lib/signalLibrary';
import {isSignalLibraryOrigin,fishCaptureTime,miningCaptureTime,qualityOrigins,resolveLegacySourceMemberships,type QualityOrigin,type LegacySourceResolutions} from './qualitySources';
import { isDelayedTuringReplaySample } from '@/lib/turingReplaySamples';
import {flowExitReader,flowExitIdentity,type FlowExit} from './qualityFlow';
import {FLOW_STEP} from './turingFlow';
import type { FishReconstructionLoader } from './reconstruction';
import { evaluateLegacyQualitySample, isLegacyQualityPlan, LEGACY_QUALITY_ENGINE } from './qualityLegacyEngine';
import { fishDelay, validateFishBars } from './shared';
import { loadQualityScanChunk } from './qualityScanChunk';
import { computeHoldingDynamicMaxDrawdownPct, computePeakPriceChangePct } from '@/lib/campaignMainPriceChange';
import { findQualityIntrabarExit, type QualityIntrabarCondition, type QualityTrigger } from './qualityIntrabar';
import { initialLimitedDrawdownPct, initialPayoffRiskThreshold, isStaticDrawdownSell, qualityExitAlgorithmLabel, qualityExitThresholdText, validateQualityExitRule } from './qualityStaticDrawdownSell';
import {MIRROR_DEADLINE_KIND,mirrorDeadlineAt,mirrorCompletedBy} from './qualityMirrorDeadline';
import {MIRROR_LOSS_REVIEW_KIND,reviewMirrorLoss,type MirrorLossReviewStates,type MirrorLossReviewCheck} from './qualityMirrorLossReview';
import { activeHoldingVetoes, holdingVetoName, advanceQualityHolding, holdingVetoIdentity, L0_DBL5, L0_DRAWDOWN, isSelectedL0, DBL5_PAYOFF_RISK_VERSION, LIMITED_PAYOFF_RISK_VERSION, validateHoldingVeto, type QualityHoldingVeto, type QualityExitCause } from './qualityVeto';

import { isMirrorI, mirrorIdentity, mirrorExecutionIdentity, validateQualityMirror, mirrorPnlBreakdown, type QualityMirrorTakeProfit, type QualityMirrorFill } from './qualityMirror';

import { staticDblDistancePct } from './dblDistancePct';
import { DBL5_SELL_VERSION, isDbl5Sell, dbl5SellAsBox, initialDbl5RiskVetoes } from './qualityDbl5Sell';
import { ARCHIVED_BOX_TICK_VERSION, archivedBoxMarketRepair, BOX_ADDITION_INVALID_DATA, isBoxStopDataError, qualityBoxMarketRepair, type BoxMarketRepairVersion } from './qualityBoxMarketRepair';

import { QUALITY_NOTIONAL, qualityPositionIdentity, qualityPositionSize, type QualityPositionManagement } from './qualityPositionManagement';

export { QUALITY_NOTIONAL };
export const QUALITY_MINUTE = 60_000;
export type QualityEntryMode = 'capture' | 'signal';
export interface QualityExitRule { downCross?:DownCross; triggerCount?: import('./triggerCount').Counted['triggerCount'];  metric: string; direction: '<' | '>' | '>='; threshold: number; version?: DownCross['version'] | typeof import('./qualityStaticDrawdownSell').STATIC_DRAWDOWN_SELL_VERSION | typeof import('./qualityStaticDrawdownSell').TIMED_STATIC_DRAWDOWN_VERSION | typeof DBL5_SELL_VERSION | typeof import("./qualityDbl5Sell").DBL5_SELL_OR_VERSION; boxSell?: import('./qualityBoxStop').BoxStopRule; bandThresholds?: number[]; mirrorScopeVersion?: typeof import('./qualityStaticDrawdownSell').PRE_MIRROR_STATIC_SELL_VERSION }
export interface QualityGroup {
  /** Executor-created copy after the first confirmed fill. Never part of the saved paper template. */
  live373?:{digest?:import('./liveDigest').DigestRules;version:'live-return373b-v1';doubleVeto:import('./paperDoubleVeto').DoubleVeto};
  paperGap?:import('./paperGap').PaperGap;
  /** Historical snapshot only. Never bind a saved rule to a current opening. */
  firstEntryVetoes?: import('./qualityAdditionVeto').QualityAdditionEntryVeto[];
  impulse1115Classification?:HoldingImpulse1115Rule;
  preEntryThreeStage?: import('./preEntryThreeStage').PreEntryThreeStage;
  preEntryConditions?: import('./preEntryConditions').PreEntryConditions;
  staticFilter?: import('./qualityStaticFilterPlan').QualityStaticFilter;
  initialization?: import('./qualityInitialization').QualityInitialization;
  advantage?: import('./qualityAdvantage').QualityAdvantageRule;
  id: string; label: string; metric: string; snapshot: FishSnapshot; rule?: QualityExitRule;
  /** Absent on historical close-confirmation experiments. */
  execution?: 'intrabar-1m';
  /** New sell runs freeze the account definition; unmarked older runs retain their original snapshot. */
  definitionSource?: 'account';
  router?: import('./qualityPlanRouter').QualityPlanRouter;
  holdingVetoes?: QualityHoldingVeto[];
  payoffRiskVersion?: typeof L0_DBL5 | typeof L0_DRAWDOWN | typeof LIMITED_PAYOFF_RISK_VERSION | typeof DBL5_PAYOFF_RISK_VERSION;
  positionManagement?: QualityPositionManagement;
  /** 币安实盘交易所止损口径；缺省 = v1 按阶段单一参照（原样保留）。 */
  nativeStopVersion?: import('./usdtNativeStop').NativeStopVersion;
  /** 币安实盘加仓执行口径；缺省 = v1（120 秒时效、看不到镜像或预算不足即跳过，原样保留）。 */
  liveAdditionVersion?: typeof import('./usdtLiveAddition').LIVE_ADDITION_V2;
  /** 币安实盘首仓有效期口径；缺省 = v1（首次捕到至入选确认须 120 秒内，原样保留）。 */
  liveEntryVersion?: import('./usdtLiveEntry').LiveEntryVersion;
  mirrorTakeProfit?: QualityMirrorTakeProfit;
  addition?: QualityAdditionRule;
  /** 回撤否决的成交方式版本：'stop' = 盘中触及止损价即按止损价成交（2026-10-26 起）；缺省 = 旧版（下一分钟开盘价）。 */
  vetoFill?: 'stop';
  /**
   * 历史绑定条件，供旧试验还原；independentFilters 工作流不读取此字段。
   */
  buyFilters?: QualityBuyFilter[];
  /**
   * 组合卖出（如「卖出算法组合1」）：前段按本方案自己的 snapshot / rule（CDA）判断卖出；
   * 持仓中最高价首次比买入价高出 switchPct% 的那一分钟收盘起，改按 after（状态 S）判断。持仓否决两段都有效。
   */
  combo?: QualitySellCombo;
  flowExit?:FlowExit;
  sellStages?:QualitySellStage[];
  vetoStages?:QualityVetoStage[];vetoStageMode?:VetoStageMode;vetoPeakBasis?:'holding'|'stage';
  /** 【用户要求】2026-11-02 保存时冻结的版本清单（所有算法的引擎版本号与公式指纹）；与当前代码不符时拒绝运行。 */
  frozenVersions?: import('./qualityPlanVersions').PlanVersionEntry[];
  /** 【用户要求】2026-11-03 复原旧模板：标了旧引擎的方案用冻结的 10-31 引擎计算（见 qualityLegacyEngine.ts）；缺省＝当前引擎。 */
  engine?: import('./qualityLegacyEngine').QualityEngineId;
}
export interface QualitySellCombo { switchPct: number; beforeLabel: string; after: { label: string; metric: string; snapshot: FishSnapshot; rule: QualityExitRule } }
/** 组合方案的身份（参与结果编号、监测库与存档的区分）；普通方案为 null，旧编号不变。 */
export const qualityComboIdentity = (g: Pick<QualityGroup, 'combo'>) => g.combo ? ['combo-v1', g.combo.switchPct, g.combo.after.metric, g.combo.after.snapshot.featureId,
  g.combo.after.snapshot.definitionKey, g.combo.after.snapshot.interval, g.combo.after.snapshot.scale, g.combo.after.rule.direction, g.combo.after.rule.threshold, ...(g.combo.after.rule.downCross?[g.combo.after.rule.downCross]:[]), ...(g.combo.after.rule.triggerCount?[g.combo.after.rule.triggerCount]:[]), ...(g.combo.after.rule.version ? [g.combo.after.rule.version] : []), ...(g.combo.after.rule.bandThresholds ? [g.combo.after.rule.bandThresholds] : []), ...(g.combo.after.rule.mirrorScopeVersion ? [g.combo.after.rule.mirrorScopeVersion] : []), ...(g.combo.after.rule.boxSell ? [g.combo.after.rule.boxSell] : [])] : null;
/** 卖出条件的显示文字：普通方案「< 0.5」；组合方案「CDA < 0.5 → 涨 5.1% 后 状态 S < 0.5」。 */
export function qualityRuleText(g: QualityGroup): string {
  const base = g.combo && g.rule ? `${qualityExitAlgorithmLabel(g.rule,g.combo.beforeLabel)} ${qualityExitThresholdText(g.rule)} → 涨 ${g.combo.switchPct}% 后 ${qualityExitAlgorithmLabel(g.combo.after.rule,g.combo.after.label)} ${qualityExitThresholdText(g.combo.after.rule)}` : g.rule ? qualityExitThresholdText(g.rule) : hasQualityExit(g) ? g.mirrorTakeProfit?.enabled ? '镜像止盈' : activeHoldingVetoes(g.holdingVetoes).length ? '仅一票否决' : '加仓与持仓估值' : '设置门槛';
  const stages=qualitySellStagesLabel(g);
  const label=stages?`${base} · ${stages}`:base;
  return g.flowExit ? [label,g.flowExit.cba&&'CBA 转弱卖出',g.flowExit.ctba&&'CTBA 转弱卖出'].filter(Boolean).join(' · ') : label;
}
/** Holding vetoes are independent exits, even without an ordinary sell threshold. */
// An addition-only plan still needs a valued holding path, even without an exit threshold.
export const hasQualityExit = (group: QualityGroup) => !!group.flowExit || !!group.router || !!group.addition?.enabled || (group.combo ? !!group.rule : !!group.rule || !!group.mirrorTakeProfit?.enabled || activeHoldingVetoes(group.holdingVetoes).length > 0);
export interface QualitySample {
  manualActions?: import('./manualActions').ManualAction[];
  /** Ephemeral paper account reader, never serialized with the monitor result. */
  return373Reader?:import('./paperEquity').Return373Reader;
  paperReserves?:import('./paperAdditionBudget').PaperReserveReader;
  /** Explicit calculation anchor on a frozen static-filter input or archived result. */
  staticTime?: {basis: QualityMonitorTimeBasis; at: number | null};
  importedMonitoring?: import("./qualityTemplateTable").ImportedMonitoring[];
  id: string; source: TradeSignal; groups: string[]; enteredAt: number | null;
  /** Exact information copied from a selected directory; no archive or detector recomputation. */
  directoryInformation?: {scope: import('./libraryBrowse').BrowseScope; directoryId: string; recordId: string; detail?: string; detectors?: import('./filterDetectorReadings').FilterDetectorReading[]};
  /** Verified first exchange order for a position adopted by the live monitor. */
  /** Transient read-only replay from an exchange-confirmed checkpoint. */
  exitAudit?: true;
  paperAdmissionCheckAt?:number;
  paperRecovery?:{version:'paper-recovery-v3';roll60?:true;memoryExit?:{version:'paper-memory-dual-v1';costs:import('./instantCosts').InstantCostModel};additionPolicy?:import('./paperRecoveryPolicy').PaperAdmissionEvidence['additionPolicy'];additionBudget?:import('./paperAdditionBudget').PaperAdditionBudget;resumedAt?:number;trade?:import('./paperRecoveryPolicy').PaperTrade;order?:import('./paperRecoveryPolicy').PaperMirrorOrder};
  offlineReplayVersion?: 'paper-offline-replay-v2';
  /** mirror-catchup-v1：本次回放的实时时钟，用于判断镜像触价是否已错过。不参与结果身份。 */
  mirrorLiveAt?: number;
  binanceEntry?: { version: 'binance-manual-monitor-v1'; exchangeMirror?: 'exchange-mirror-fill-v1'; orderId: string; price: number; quantity: number };
  /** First-match admission for holding only; never changes the original scan/capture input. */
  monitorEntry?: QualityMonitorEntry;
  counterfactualAt?: number;
  basis: 'capture' | 'detected' | 'signal' | 'missing'; importedAt: number;
  /** Independent upstream memberships; identical signal and entry times share one display row. */
  origin?: QualityOrigin; origins?:QualityOrigin[];
  /** Derived per-row capture readings; never replaces any saved source snapshot. */
  readings?: Record<string, FishSnapshot>;
  /** Most recent actual capture time on this display row. Keep the legacy field name for saved rows. */
  minedAt?: number;
  /** Derived display rows share one signalId / paper trade; detectorId selects their attribution. */
  signalId?: string; detectorId?: string;
}
export interface QualityResult {
  accountReplay?: { margin: number; equity: number; fee: number; funding: number; actualR: number };
  holdingCompassState?:CompassState;
  mirrorObservation?:MirrorObservation;
  openingEventPending?:true;
  sellCrossState?:CrossState;
  triggerCounts?: import('./triggerCount').TriggerState;
  paperRecovery?:QualitySample['paperRecovery'];
  missedPaperAdditions?:import('./paperRecoveryPolicy').MissedPaperAddition[];
  missedPaperDetails?:string;
  simulatedSkippedThrough?: number;
  simulatedExitAudit?: { triggerAt:number; observedAt:number; quoteAt:number };
  offlineReplay?: import('./paperOfflineReplay').PaperOfflineReplayMeta;
  /** Wall-clock time the live page first calculated an eligible opening stop. */
  entryStopPreparedAt?: number;
  mirrorLossReviews?:MirrorLossReviewStates;
  impulse1115Classification?:HoldingImpulse1115Reading;
  followBasis?: import('./usdtFollowMonitorBasis').UsdtFollowMonitorBasis;
  instantMonitorSwitches?: import('./instantMonitorSwitchCheckpoint').InstantMonitorSwitch[];
  boxMarketRepair?: BoxMarketRepairVersion;
  initialization?: NonNullable<FishReconstructionLoader['turingInitialization']>;
  advantageState?: QualityAdvantageState;
  key: string; sampleId: string; groupId: string; evaluatedAt: number;
  routeDecision?: import('./qualityPlanRouter').QualityRouteDecision;
  entryRejected?: true;
  status: 'open' | 'closed' | 'waiting' | 'error'; reason?: string;
  selectedL0Pct?: number | null;
  initialDbl5RiskPct?: number | null;
  /** Reporting only: opening distance to the native seller line plus its own ATR buffer. */
  dbl5SellerRiskPctV1?:number|null;
  entryTime?: number; entryPrice?: number; endTime?: number; endPrice?: number;
  returnPct?: number; pnl?: number; peakPct?: number; adversePct?: number;
  drawdownPct?: number; uncapturedPct?: number; heldHours?: number; complete?: boolean;
  /** First and only mirror sale, as a fraction of original coin quantity. */
  mirrorFill?: QualityMirrorFill; remainingFraction?: number; realizedPnl?: number;
  /** mirror-catchup-v1：已错过、尚未补卖的镜像触价。 */
  mirrorMissed?: import('./qualityMirror').QualityMirrorMissed;
  mirrorRealizedPnl?: number; remainingPnl?: number; initialNotional?: number;
  atrRejectedAdditions?: QualityAdditionFill[]; // Qualified ATRP-vetoed rounds with zero acquired inventory.
  marginRejectedAdditions?: QualityAdditionFill[]; // Qualified signals with an explicit exchange margin rejection, never acquisitions.
  additionFill?: QualityAdditionFill; additionFills?:QualityAdditionFill[]; additionNote?: string;
  openingImpulseDecision?: {version:'binance-impulse-open-v1';fill:QualityAdditionFill;
    sellStage?:QualitySellStageActivation;vetoStage?:QualityVetoStageActivation};
  openingAdditionPreview?:import('./qualityAdditionCalculator').InstantAdditionPreview;
  additionGuardPlus?:import('@/lib/dbl5GuardPlus').Dbl5GuardPlusRow;
  /** 被「加仓否决」拦下的加仓（时间、第几次、原因与读数）。 */
  additionVetoes?: { at: number; round: number; kind: string; label: string; reading: string; lockPeak?: number; lockAt?: number }[];
  /** 【用户要求】2026-11-03 未加仓理由：支撑线上移（新 C）却没加仓的每一次；additionSkipsFrom＝从这一刻起才有记录（旧结果续算时晚于买入）。 */
  additionSkips?: import('./qualityAdditionCalculator').AdditionSkipRecord[]; additionSkipsFrom?: number; impulseTimingAuditFrom?: number; totalInvested?: number;
  /** 支撑线下移时按减仓计算器执行的减仓（时间、比例、移出成本、已实现盈亏、K 的前后值）。 */
  preBuyStopSales?: (import('./qualityAddition').PositionSale & {orderId:string;tradeId:string})[];
  additionReductions?: import('./qualityAddition').QualityReductionFill[];
  averageEntryPrice?: number; remainingQuantity?: number; remainingCost?: number;
  boxStopStates?:Record<string,import('./qualityBoxStop').BoxStopState>;
  /** Opt-in first box break; latched for this holding even across seller/veto stage changes. */
  additionsBlockedAt?:number;
  activeVetoStage?:QualityVetoStageActivation;vetoStageSwitches?:QualityVetoStageActivation[];vetoPath?:import('./qualityVeto').QualityHoldingPath;
  activeSellStage?:QualitySellStageActivation; sellStageSwitches?:QualitySellStageActivation[];
  exitReading?: number;
  holdingNetPeak?: import('./holdingNetExit').NetPeak;
  pendingExit?: QualityTrigger;
  exitSnapshot?: { razorBExit?:QualityTrigger['razorBExit']; downCross?:CrossEvidence; flowExit?:QualityTrigger['flowExit']; barOpenTime: number; observedAt: number; previous?: { at: number; reading: number }; cause?: QualityExitCause; atOpen?:boolean; stage?: 'before' | 'after'; advantage?:QualityAdvantageState };
}
/** Drawdowns are nonnegative losses; an absent measurement is never a measured zero. */
/** 持仓否决试验的版本号：同步过的方案为 v3（止损价成交），旧试验保持 v2。 */
export const qualityVetoVersion = (g: Pick<QualityGroup, 'vetoFill'>) => g.vetoFill === 'stop' ? 'holding-veto-v3' : 'holding-veto-v2';
export function qualityDrawdownPct(result: QualityResult | undefined, kind: 'static' | 'dynamic'): number | null {
  if (!result || !['open','closed'].includes(result.status)) return null;
  const value = kind === 'static' ? result.adversePct : result.drawdownPct;
  return value != null && Number.isFinite(value) ? Math.max(0,kind === 'static' ? -value : value) : null;
}
/**
 * 【用户要求】2026-10-26「在比较卖出的时候，再增加一些买入的过滤机制，比如只有符合状态S大于0.7才买入（选择权给我）」
 * 买入过滤：全部启用的条件都满足才买入；读数取买入时刻之前最后一根已收盘的 K 线（不看买入之后）。
 */
export interface QualityBuyFilter { countBars?:number; triggerCount?: import('./triggerCount').Counted['triggerCount'];  signalGuardAtr?: number; staticDblDistance?: {version:import("./qualityStaticDblDistance").StaticDblDistanceVersion;atr:number;rules:import("./qualityDbl5Sell").Dbl5SellRule[]}; id: string; label: string; metric: string; direction: '<' | '>'; threshold: number; enabled: boolean; snapshot: FishSnapshot; initialization?: QualityGroup['initialization'] }
/** 买入时刻的读数缓存：与门槛无关，改门槛不必重新取数。 */
export interface QualityFilterReading { countMet?:boolean; key: string; value?: number; at?: number; error?: string }
export interface FishQualityStudy {
  /** Last static run per original entry. Null restores the original calculation defaults. */
  staticTimeByEntry?: Record<string, NonNullable<QualitySample['staticTime']> | null>;
  /** Isolated working execution; never save this partial study over the historical archive. */
  workspaceExecution?:1;
  sourceRatings?:import('./qualitySourceRatings').QualitySourceRatings;
  screeningResults?:import('./preEntryMonitor').PreEntryRecord[];
  screeningRounds?:import('./preEntryMonitor').PreEntryRound[];
  deletedReadings?: import('./libraryDeletion').SourceDeletions;
  deletedSources?: import('./libraryDeletion').SourceDeletions;
  resolvedLegacySources?:LegacySourceResolutions;
  entryReadings?: import('./qualityEntry').QualityEntryReading[];
  postExitReadings?: import('./qualityPostExit').QualityPostExitReading[];
  version: 1; startedAt: number; entryMode: QualityEntryMode; observeHours: number;
  /** Explicit entry-time input for the most recent holding batch. Older studies retain their original basis. */
  monitorTimeBasis?: QualityMonitorTimeBasis;
  /** Each live row retains its last monitoring input even when another selection runs. */
  monitorTimeBasisByRow?: Record<string, QualityMonitorTimeBasis>;
  /** Legacy saved field; automatic periodic evaluation has been removed. */
  tracking: boolean;
  groups: QualityGroup[]; samples: QualitySample[]; results: QualityResult[];
  /** Shared sell experiments, independent of the detecting algorithm. Legacy group rules remain saved. */
  sellPlans?: QualityGroup[]; selectedSellId?: string; selectedRowIds?: string[];
  /** Explicitly managed lists must never have deleted default plans recreated. */
  sellPlansConfigured?: boolean;
  /** 持仓监测方案模板（整套参数快照，见 qualityPlanTemplates）。 */
  planTemplates?: import('./qualityPlanTemplates').QualityPlanTemplate[];
  /** Legacy saved field; no longer restricts display or execution. */
  cohortIds?: string[];
  /** Frozen evaluated trades, including earlier sell thresholds, for comparison campaigns. */
  campaignRuns?: QualityCampaignRun[];
  monitorLibrary?: QualityMonitorLibrary;
  /** 过滤库：买前过滤每一轮的冻结条件与判断（见 qualityFilterLibrary）。 */
  filterLibrary?: QualityFilterLibrary;
  campaignRepair?: QualityRepairBatch;
  buyFilters?: QualityBuyFilter[]; filterReadings?: QualityFilterReading[];
  workspaceUpdatedAt?: number;
  workspaceMonitorDraft?: QualityMonitorLibrary;
  workspaceFilterDraft?: QualityFilterLibrary;
  workspaceFilterDraftUpdatedAt?: number;
  signalMetrics?: import('./qualitySignalReadings').QualitySignalMetric[];
  signalMetricsUpdatedAt?: number;
  turingStaticSettings?: import('./qualityStaticFilterPlan').TuringStaticSettings;
  signalReadings?: QualityFilterReading[];
  /** New workflow: filters are standalone experiments and never gate sell monitoring. */
  independentFilters?: true;
  /** Exact pre-migration bindings retained for historical provenance, never executed. */
  legacyFilterBindings?: { planId: string; filters: QualityBuyFilter[] }[];
  /** 已自动勾选过的挖掘信号（之后用户取消勾选就不再勾回来）。 */
  minedAutoSelected?: string[];
}
export const newQualityStudy = (now = Date.now()): FishQualityStudy => ({ version: 1, startedAt: now, entryMode: 'capture', observeHours: 0, tracking: false, groups: [], samples: [], results: [], selectedRowIds: [] });
/**
 * 【用户要求】2026-10-26「历史鱼按捕捞时刻买入」：信号时间是「一直持续到扫描时刻」那段行情的起点，
 * 在起点买入等于事先知道信号会撑到扫描时刻，并白拿起点到扫描之间的涨幅；捕捞时刻才是当时真能下单的时点。
 * 已有历史样本改按捕捞时刻重新评估（旧收益作废）；实时发现的鱼和已选的卖出规则保留。
 */
export function migrateQualityCaptureEntries(study: FishQualityStudy): FishQualityStudy {
  study=reconcilePreEntryEntries(study);
  let changed = study.entryMode !== 'capture';
  const reset = new Set<string>();
  const repairedRows = new Map<string, string>();
  const samples = study.samples.map(sample => {
    if (sample.basis === 'detected') return sample;
    // Library signals already carry an absolute entry timestamp, including the Turing replay
    // timeline and pre-entry matches. They do not require a fish capture snapshot.
    if (qualityOrigins(sample).some(isSignalLibraryOrigin)) {
      if ((Number.isFinite(sample.enteredAt) && sample.enteredAt! > 0)
        || qualityLibraryEntryAt(sample.source)==null) return sample;
      // Repair copies cleared by the old capture migration using only their recorded timestamp.
      const enteredAt = qualityLibraryEntryAt(sample.source);
      repairedRows.set(`row-${shortFishHash(qualityEntryIdentity(sample.source, sample.enteredAt))}`,
        `row-${shortFishHash(qualityEntryIdentity(sample.source, enteredAt))}`);
      changed = true;
      return { ...sample, enteredAt, basis: 'signal' as const };
    }
    const cutoff = qualityOrigins(sample).includes('mined') ? qualityMiningEntryAt(sample.source) : sample.source.fish?.cutoffMs;
    const enteredAt = cutoff != null && Number.isFinite(cutoff) && cutoff > 0 ? cutoff : null;
    const basis = enteredAt == null ? 'missing' : 'capture';
    if (sample.enteredAt === enteredAt && sample.basis === basis) return sample;
    changed = true;
    if (sample.enteredAt !== enteredAt) reset.add(sample.id);
    return { ...sample, enteredAt, basis } as QualitySample;
  });
  if (!changed) return study;
  const selectedRowIds = repairedRows.size ? study.selectedRowIds?.map(id => {
    const [base, ...tail] = id.split('/detector/');
    return (repairedRows.get(base) ?? base) + (tail.length ? `/detector/${tail.join('/detector/')}` : '');
  }) : study.selectedRowIds;
  return { ...study, entryMode: 'capture', samples, selectedRowIds, results: study.results.filter(r => !reset.has(r.sampleId)) };
}
export function qualityMembers(s: TradeSignal): FishSnapshot[] {
  const f = s.fish;
  if (!f) return [];
  return f.algorithms?.length
    ? (f.combination === 'or' ? (f.hitAlgorithms ?? []).map(i => f.algorithms![i - 1]).filter(Boolean) : f.algorithms)
    : [f];
}
export const qualityGroupId = (f: FishSnapshot) => shortFishHash(JSON.stringify([
  f.featureId, f.definitionKey, f.statistic, f.interval, f.H, f.scale, f.unit, f.direction, f.threshold, f.constraints, ...(f.range?[encodeFishRange(f.range.min,f.range.max)]:[]),
]));
/** A union's displayed start changes when another member joins. Attribute each member's original run once. */
function memberKey(source: TradeSignal, f: FishSnapshot): string {
  let start = source.timeMs;
  const bars = f.cutoffIndex != null && f.startIndex != null ? f.cutoffIndex - f.startIndex : f.aboveBars != null ? f.aboveBars - 1 : null;
  if (bars != null && Number.isInteger(bars) && bars >= 0 && Number.isFinite(f.cutoffMs)) {
    const step = intervalMs((f.interval ?? '5m') as ResearchInterval);
    start = Math.floor(f.cutoffMs / step) * step - bars * step;
  }
  return `${signalDedupKey({ ...source, timeMs: start })}|${qualityGroupId(f)}`;
}
/** Snapshot parameters, including non-default hl/avgh, are encoded in definitionKey. Never use today's formula. */
export function qualityDefinition(f: FishSnapshot): DeepDigFeatureDef {
  const saved: unknown = JSON.parse(f.definitionKey ?? 'null');
  if (!Array.isArray(saved) || typeof saved[0] !== 'string' || !saved[0].trim()) throw new Error('缺少捕获时的公式快照，请重新捕捞');
  const extra = saved.slice(4).filter((v): v is string => typeof v === 'string');
  const numeric = (prefix: string, fallback: number) => {
    const value = extra.find(v => v.startsWith(prefix));
    const n = value ? Number(value.slice(prefix.length)) : fallback;
    if (!(n > 0) || !Number.isFinite(n)) throw new Error('捕获快照的周期参数无效');
    return n;
  };
  return {
    id: f.featureId ?? 'captured', name: f.featureName ?? '捕获算法', short: f.featureShort ?? '捕获算法', definition: '',
    formula: saved[0], scale: f.scale ?? 1, unit: f.unit ?? '', positive: typeof saved[1] === 'string' ? saved[1] : '1',
    control: typeof saved[2] === 'string' ? saved[2] : '0', groupVars: 2,
    interval: (f.interval ?? extra.find(v => /^\d+[mhdwM]$/.test(v)) ?? '5m') as ResearchInterval,
    halfLifeHours: numeric('hl=', 6), avgHours: numeric('avgh=', 24),
    ...(saved[0].includes('DBL5C_raw_')&&extra.some(v=>v.startsWith('researchHours='))?{researchWindowHours:numeric('researchHours=',6)}:{}),
    chartTemplate: extra.find(v => v.startsWith('chart='))?.slice(6),
    ...Object.fromEntries(['DBL5C_parameters','ATI6H_parameters','ATI6H_volume_mode','ATI6H_dependency','SBS5M_config','SBS5M_dimension','DBL5_config','DBL5_dimension','DBL5_initialization_start','DBL5_research_symbol'].flatMap(k=>{const v=extra.find(v=>v.startsWith(k+'='));return v&&(k!=='DBL5_initialization_start'||v.length>k.length+1)?[[k,['ATI6H_volume_mode','SBS5M_dimension','DBL5_dimension','DBL5_research_symbol'].includes(k)?v.slice(k.length+1):JSON.parse(v.slice(k.length+1))]]:[]})),
    ...(extra.some(v=>v.startsWith('PRS6H_config='))?{PRS6H_config:JSON.parse(extra.find(v=>v.startsWith('PRS6H_config='))!.slice('PRS6H_config='.length))}:{}),
    ...(/\bmbiz2\s*\(/.test(saved[0])?{MBI2_T_HOURS:numeric('MBI2_T_HOURS=',25*5/60),MBI2_Z0:numeric('MBI2_Z0=',1.25),MBI2_BAND:numeric('MBI2_BAND=',.2),MBI2_CONFIRM:numeric('MBI2_CONFIRM=',.8)}:{}),
    ...(f.featureId === 'mbi' || /\bmbiz\s*\(/.test(saved[0]) ? { MBI_N: numeric('MBI_N=', 25), MBI_Z0: numeric('MBI_Z0=', 1.25) } : {}),
  };
}
export function qualityMetricPlan(f: FishSnapshot, metric = 'capture'): { plan: FishProgram; scale: number } {
  const background = readBackgroundConfig(f);
  if (background) {
    if (f.interval !== '5m' || f.H || f.constraints?.length) throw Error('背景调查仅可按原生 5 分钟线计算');
    return {plan:backgroundTransport(background, metric === 'capture' ? f.statistic ?? '' : metric), scale:1};
  }
  let def = qualityDefinition(f), statistic = metric === 'capture' ? f.statistic ?? '结果' : metric;
  if (metric === 'capture' && f.H != null && f.H > 0) {
    const last = compileFeatureFormula(def.formula).program.statements.at(-1)!;
    const expression = last.name ?? `(${def.formula.split('\n')[last.line - 1]})`;
    let alias = '__qualityCapture';
    while (def.formula.includes(alias)) alias += '_';
    def = { ...def, formula: `${def.formula}\n${alias} = avg(${statistic === '结果' ? expression : statistic}, ${f.H})` };
    statistic = alias;
  }
  const plan = compileFishProgram(def, { statistic, direction: '>', threshold: 0, constraints: [] });
  if (plan.unavailable) throw new Error(plan.unavailable);
  return { plan, scale: metric === 'capture' ? f.scale ?? 1 : 1 };
}
const qualityMiningEntryAt = (source: TradeSignal): number | null => {
  const anchor = source.mined?.anchorMs ?? source.fish?.cutoffMs;
  return typeof anchor === 'number' && Number.isFinite(anchor) && anchor > 0 ? anchor : null;
};
export const qualityEntryIdentity = (source: TradeSignal, enteredAt: number | null) => `${signalDedupKey(source)}|${enteredAt}`;
// Two signals can share a screening close. Keep their original times until the
// user chooses a time basis, including across workspace imports and cache keys.
export function qualitySourceIdentity(source: TradeSignal, enteredAt: number | null) {
  const entry=qualityEntryIdentity(source,enteredAt), original=qualitySignalTime(source);
  return source.preEntryMonitor ? entry+'|source:'+original : entry;
}
export const qualityMiningEntryKey = (source: TradeSignal) => qualityEntryIdentity(source, qualityMiningEntryAt(source));

/** Every mined capture can join its own historical entry. Repeated captures at that entry still share one paper trade. */
function importQualityMining(study: FishQualityStudy, signals: readonly TradeSignal[], now: number): FishQualityStudy {
  const keyFor = (source: TradeSignal, ids: string[]) => JSON.stringify([
    qualityMiningEntryKey(source), source.id, source.mined?.roundId, miningCaptureTime(source), ids.sort(),
  ]);
  const prior = new Map(study.samples.filter(s => qualityOrigins(s).includes('mined')).map(s => [
    keyFor(s.source, qualityMembers(s.source).map(qualityGroupId)), s,
  ]));
  const groups = new Map(study.groups.map(group => [group.id, group]));
  const samples = new Map(study.samples.map(sample => [sample.id, sample]));
  let changed = false;
  for (const source of signals) {
    const members = new Map(qualityMembers(source).map(snapshot => [qualityGroupId(snapshot), snapshot]));
    const ids = [...members.keys()];
    const key = keyFor(source, [...ids]);
    const existing = prior.get(key);
    const enteredAt = qualityMiningEntryAt(source);
    if (existing && existing.enteredAt === enteredAt && existing.groups.length === ids.length && ids.every(id => existing.groups.includes(id))) continue;
    const sample: QualitySample = {
      id: existing?.id ?? `mine-${shortFishHash(key)}`, source: structuredClone(source), groups: ids,
      enteredAt, basis: enteredAt === null ? 'missing' : 'capture', importedAt: existing?.importedAt ?? now,
      origin: existing ? existing.origin : 'mined', origins: existing?.origins ?? ['mined'],
    };
    samples.set(sample.id, sample);
    prior.set(key, sample);
    for (const [id, snapshot] of members) if (!groups.has(id)) {
      groups.set(id, { id, label: fishSourceLabel(snapshot), metric: fishMetricLabel(snapshot), snapshot: structuredClone(snapshot) });
    }
    changed = true;
  }
  return changed ? { ...study, groups: [...groups.values()], samples: [...samples.values()] } : study;
}

export function importQualityFish(study: FishQualityStudy, signals: readonly TradeSignal[], now = Date.now(),origin:QualityOrigin='fish'): FishQualityStudy {
  const previous=study;study=resolveLegacySourceMemberships(study,signals,origin);
  if (origin === 'mined') return importQualityMining(study, signals, now);
  const groups = new Map(study.groups.map(g => [g.id, g])), samples = new Map(study.samples.map(s => [s.id, s]));
  const seen = new Set(study.samples.filter(s=>qualityOrigins(s).includes(origin)).flatMap(s => qualityMembers(s.source).filter(f => s.groups.includes(qualityGroupId(f))).map(f => memberKey(s.source, f))));
  let changed = previous!==study;
  for (const source of signals) {
    const members = [...new Map(qualityMembers(source).map(f => [qualityGroupId(f), f])).values()].filter(f => !seen.has(memberKey(source, f)));
    const ids = members.map(qualityGroupId);
    if (!ids.length) continue;
    // Archiving/reopening a panel cannot buy the same signal again; changed capture settings are a new experiment.
    const id = shortFishHash(JSON.stringify(members.map(f => memberKey(source, f)).sort()));
    if (samples.has(id)) {const prior=samples.get(id)!;if(!qualityOrigins(prior).includes(origin)){samples.set(id,{...prior,origins:[...qualityOrigins(prior),origin]});changed=true;}continue;}
    const cutoff = source.fish?.cutoffMs;
    const live = source.freshCatch && (source.caughtAt ?? 0) >= study.startedAt && cutoff != null && Math.abs((source.caughtAt ?? 0) - cutoff) < 3_600_000;
    const enteredAt = live ? source.caughtAt : study.entryMode === 'signal' ? source.timeMs : cutoff;
    samples.set(id, { id, source: structuredClone(source), groups: ids, enteredAt: Number.isFinite(enteredAt) && enteredAt! > 0 ? enteredAt! : null,
      basis: !Number.isFinite(enteredAt) || enteredAt! <= 0 ? 'missing' : live ? 'detected' : study.entryMode === 'signal' ? 'signal' : 'capture', importedAt: now,origin,origins:[origin] });
    members.forEach(f => { const key = qualityGroupId(f); if (!groups.has(key)) groups.set(key, { id: key, label: fishSourceLabel(f), metric: fishMetricLabel(f), snapshot: structuredClone(f) }); });
    members.forEach(f => seen.add(memberKey(source, f)));
    changed = true;
  }
  return changed ? { ...study, groups: [...groups.values()], samples: [...samples.values()] } : study;
}
/**
 * 【用户要求】2026-10-26「在检查卖出算法时，需要将信号库中的信号也纳入进来（注意要与鱼舱里的鱼做区分）」
 * 信号库的信号复制一份进来，按信号时间买入；没有探测算法（groups 为空），只参加第一步卖出比较。
 * 三个来源独立保存；同一信号和入场时刻合并显示，删除只清理对应来源。
 */
export const qualityLibrarySampleId = (source: TradeSignal) => `lib-${shortFishHash(source.preEntryMonitor ? source.id : signalDedupKey(source))}`;
/** Rating is display metadata, never a replacement for the frozen trading snapshot. */
function sourceWithQuality(source:TradeSignal,value:number|undefined):TradeSignal {
  const quality=normalizeSignalQuality(value);
  if(normalizeSignalQuality(source.quality)===quality)return source;
  const {quality:_,...rest}=source;
  return quality==null?rest:{...rest,quality};
}
/** Repair active admitted samples from their own admission record, retaining old results and frozen history. */
function reconcilePreEntryEntries(study:FishQualityStudy,incoming:readonly TradeSignal[]=[]):FishQualityStudy {
  const byRecord=new Map(incoming.filter(s=>s.preEntryMonitor).map(s=>[JSON.stringify([s.preEntryMonitor!.roundId,s.preEntryMonitor!.recordId]),s]));
  const aliases=new Map<string,string>();
  const samples=study.samples.map(sample=>{
    const marker=sample.source.preEntryMonitor;if(!marker)return sample;
    const current=byRecord.get(JSON.stringify([marker.roundId,marker.recordId]));
    const source=current?{...sample.source,...structuredClone(current)}:sample.source;
    const enteredAt=qualityLibraryEntryAt(source),basis=enteredAt==null?'missing' as const:'signal' as const;
    if(enteredAt===sample.enteredAt&&basis===sample.basis&&source.timeMs===sample.source.timeMs&&JSON.stringify(source.preEntryMonitor)===JSON.stringify(marker))return sample;
    const oldRow=`row-${shortFishHash(qualityEntryIdentity(sample.source,sample.enteredAt))}`,newRow=`row-${shortFishHash(qualityEntryIdentity(source,enteredAt))}`;
    aliases.set(oldRow,newRow);
    return {...sample,source,enteredAt,basis};
  });
  if(samples.every((s,i)=>s===study.samples[i]))return study;
  // Keep existing source selections too: an old merged row may still represent another library.
  const selected=study.selectedRowIds,extra=selected?.flatMap(id=>{
    for(const [oldRow,newRow]of aliases)if(id===oldRow||id.startsWith(oldRow+'/detector/'))return [newRow+id.slice(oldRow.length)];
    return [];
  });
  const rows=qualityComparisonRows({...study,samples}),validRows=new Set([...rows,...expandQualityRows(rows)].map(r=>r.id));
  const kept=selected?.filter(id=>!([...aliases.keys()].some(old=>id===old||id.startsWith(old+'/detector/')))||validRows.has(id));
  return {...study,samples,...(selected?{selectedRowIds:[...new Set([...kept!,...extra!])]}:{})};
}
export function importQualityLibrary(study: FishQualityStudy, signals: readonly TradeSignal[], now = Date.now(), origin: 'library' | 'turing' | 'pre-entry' | 'regret' = 'library'): FishQualityStudy {
  study=resolveLegacySourceMemberships(study,signals,origin);
  if(origin==='pre-entry')study=reconcilePreEntryEntries(study,signals);
  if(origin==='library'){
    const ratings=new Map(signals.map(source=>[signalDedupKey(source),source.quality]));
    const samples=study.samples.map(sample=>{
      const key=signalDedupKey(sample.source);
      if(!qualityOrigins(sample).includes('library')||!ratings.has(key))return sample;
      const source=sourceWithQuality(sample.source,ratings.get(key));
      return source===sample.source?sample:{...sample,source};
    });
    if(samples.some((sample,index)=>sample!==study.samples[index]))study={...study,samples};
  }
  // A first-candle sample can share the exact timestamp of a legacy sample in a short archive.
  // Keep its row identity and attach the current source so it stays visible and runnable.
  if (origin === 'turing' && study.samples.some(s => isDelayedTuringReplaySample(s.source))) {
    const current = new Map(signals.map(source => [qualityLibrarySampleId(source), source]));
    const samples = study.samples.map(sample => {
      const source = current.get(sample.id);
      return source && isDelayedTuringReplaySample(sample.source) && !isDelayedTuringReplaySample(source)
        ? { ...sample, source: structuredClone(source) } : sample;
    });
    if (samples.some((sample, index) => sample !== study.samples[index])) study = { ...study, samples };
  }
  const ids = new Set(study.samples.map(s => s.id)), added: QualitySample[] = [];
  for (const source of signals) {
    const id = qualityLibrarySampleId(source);
    if (ids.has(id)) continue;
    ids.add(id);
    const enteredAt = qualityLibraryEntryAt(source);
    added.push({ id, source: structuredClone(source), groups: [], enteredAt, basis: enteredAt == null ? 'missing' : 'signal', importedAt: now, origin, origins: [origin] });
  }
  return added.length ? { ...study, samples: [...study.samples, ...added] } : study;
}
export const HOLDING_DIRECT_ENTRY_V2 = 'holding-direct-entry-v2';
export const HISTORICAL_FIRST_ENTRY_V1 = 'holding-first-entry-veto-v1';
type HoldingEntryVersion = typeof HOLDING_DIRECT_ENTRY_V2 | typeof HISTORICAL_FIRST_ENTRY_V1;
export const hasArchivedEntryRules = (g: QualityGroup): boolean =>
  !!g.firstEntryVetoes?.length || !!g.router && (hasArchivedEntryRules(g.router.structure) || hasArchivedEntryRules(g.router.attack));

export const qualityResultKey = (s: QualitySample, g: QualityGroup, hours: number, timeBasis?: QualityMonitorTimeBasis,
  entryVersion: HoldingEntryVersion = HOLDING_DIRECT_ENTRY_V2) => {
  const identity: unknown[] = [s.signalId ?? s.id, qualityMonitorEntryAt(s, timeBasis), g.id, g.rule ?? null, hours, g.snapshot.definitionKey, g.snapshot.statistic, g.snapshot.interval, g.snapshot.scale, g.snapshot.H];
  if(g.live373)identity.push(stableEntryJson(g.live373));
  if(!s.binanceEntry&&g.paperGap?.additionNet55)identity.push(g.paperGap.additionNet55);
  if(!s.binanceEntry&&g.paperGap?.razorB555Exit)identity.push(g.paperGap.razorB555Exit);
  if(!s.binanceEntry&&g.paperGap?.razorBExit)identity.push(g.paperGap.razorBExit);
  if(!s.binanceEntry&&g.paperGap?.holdingNetExit)identity.push(g.paperGap.holdingNetExit);
  if(!s.binanceEntry&&g.paperGap?.minuteExitPct!==undefined)identity.push(['paper-minute-exit-v1',g.paperGap.minuteExitPct]);
  if(!s.binanceEntry&&g.paperGap?.return373B)identity.push(g.paperGap.return373B);
  if(!s.binanceEntry&&g.paperGap?.additionBudget)identity.push(g.paperGap.additionBudget);
  if(g.paperGap?.doubleVeto)identity.push(stableEntryJson(g.paperGap.doubleVeto));
  if (g.firstEntryVetoes?.length) identity.push([HISTORICAL_FIRST_ENTRY_V1,stableEntryJson(g.firstEntryVetoes)]);
  // Separate new runs from completed v1 rejections, including rules saved on a router branch.
  // Actual exchange fills already bypassed the legacy gate. Their checkpoint keys must not change.
  if (entryVersion === HOLDING_DIRECT_ENTRY_V2 && !s.binanceEntry && hasArchivedEntryRules(g)) identity.push(entryVersion);
  if (hasBoundaryRules(g) && revisedBoundaries(g)) identity.push(BOUNDARY_VERSION);
  if (s.binanceEntry) identity.push(s.binanceEntry);
  if (g.initialization) identity.push(g.initialization);
  if (g.positionManagement) identity.push(qualityPositionIdentity(g.positionManagement));
  if (g.router) identity.push(routerResultFingerprint(g.router));
  const advantage=qualityAdvantageIdentity(g);if(advantage)identity.push(advantage);
  if (isLegacyQualityPlan(g)) identity.push(LEGACY_QUALITY_ENGINE);
  if (g.execution === 'intrabar-1m') identity.push('intrabar-1m-v1');
  const vetoStages=qualityVetoStagesIdentity(g);if(vetoStages)identity.push(vetoStages);
  if(g.flowExit)identity.push(flowExitIdentity(g.flowExit));
  const sellStages=qualitySellStagesIdentity(g);if(sellStages)identity.push(sellStages);
  const combo = qualityComboIdentity(g); if (combo) identity.push(combo);
  // v3：回撤止损改为盘中触及按止损价成交（2026-10-26），旧结果需要重算
  const vetoes=holdingVetoIdentity(g.holdingVetoes);if(vetoes.length)identity.push([qualityVetoVersion(g),vetoes]);
  if (g.payoffRiskVersion) identity.push(g.payoffRiskVersion);
  if (mirrorIdentity(g.mirrorTakeProfit).length) identity.push(mirrorIdentity(g.mirrorTakeProfit));
  if (mirrorExecutionIdentity(g).length) identity.push(mirrorExecutionIdentity(g));
  if (additionIdentity(g.addition).length) {
    identity.push(additionIdentity(g.addition));
    identity.push(...additionMirrorIdentity(g.addition,g.mirrorTakeProfit));
    if(g.addition?.source==='detector') identity.push(Object.entries(s.readings ?? Object.fromEntries(qualityMembers(s.source).map(f=>[qualityGroupId(f),f]))).sort(([a],[b])=>a.localeCompare(b)).map(([id,f])=>[id,f.definitionKey,f.statistic,f.threshold,f.direction,f.H,f.constraints,...(f.range?[encodeFishRange(f.range.min,f.range.max)]:[])]));
  }
  return shortFishHash(JSON.stringify(identity));
};
/** A fish occupies one row, even when several capture rules/rounds caught the same signal. */
// 样本数组不变时复用合并结果：评估中每出一个结果 study 都会换，但 samples 不变，不必整表重算。
const comparisonCache = new WeakMap<readonly QualitySample[], QualitySample[]>();
export function qualityComparisonRows(study: Pick<FishQualityStudy, 'samples'>): QualitySample[] {
  const cached = comparisonCache.get(study.samples);
  if (cached) return cached;
  const built = buildComparisonRows(study);
  comparisonCache.set(study.samples, built);
  return built;
}
export function comparisonIdentity(study:Pick<FishQualityStudy,'samples'>) {
  const admitted = new Map<string,number>();
  const collisions = new Set<string>();
  for (const sample of study.samples) {
    if (!sample.source.preEntryMonitor) continue;
    const entry=qualityEntryIdentity(sample.source,sample.enteredAt), time=qualitySignalTime(sample.source);
    if(admitted.has(entry) && admitted.get(entry)!==time) collisions.add(entry);
    admitted.set(entry,time);
  }
  if(!collisions.size)return qualityEntryIdentity;
  return (source:TradeSignal,at:number|null)=>{
    const entry=qualityEntryIdentity(source,at);
    return collisions.has(entry) ? qualitySourceIdentity(source,at) : entry;
  };
}

function buildComparisonRows(study: Pick<FishQualityStudy, 'samples'>): QualitySample[] {
  const rows = new Map<string, QualitySample>();
  const identify=comparisonIdentity(study);
  for (const sample of study.samples) {
    const identity=identify(sample.source,sample.enteredAt);
    const prior = rows.get(identity);
    const readings = Object.fromEntries(qualityMembers(sample.source).filter(f => sample.groups.includes(qualityGroupId(f))).map(f => [qualityGroupId(f), f]));
    const origins=[...new Set([...(prior?qualityOrigins(prior):[]),...qualityOrigins(sample)])];
    const minedAt = Math.max(prior?.minedAt ?? 0, sample.minedAt ?? 0, fishCaptureTime(sample.source) ?? 0) || undefined;
    const preferDetector=prior&&!prior.groups.length&&sample.groups.length;
    const preferredSource=preferDetector?sample.source:prior?.source??sample.source;
    // Detector provenance may supply the row body, while the library owns its
    // rating (including an explicit removal). Preserve both independently.
    const ratingSource=qualityOrigins(sample).includes('library')?sample.source:prior&&qualityOrigins(prior).includes('library')?prior.source:undefined;
    const source=ratingSource?sourceWithQuality(preferredSource,ratingSource.quality):preferredSource;
    rows.set(identity, prior ? { ...prior, source, minedAt,...(preferDetector?{basis:sample.basis}:{}),origin:origins.length===1?origins[0]:undefined,origins,groups: [...new Set([...prior.groups, ...sample.groups])], readings: { ...prior.readings, ...readings } }
      : { ...sample,source,minedAt,origins,id: `row-${shortFishHash(identity)}`, groups: [...sample.groups], readings });
  }
  return [...rows.values()];
}
export function expandQualityRows(rows: readonly QualitySample[]): QualitySample[] {
  return rows.flatMap(row => row.signalId ? [row] : (row.groups.length ? row.groups : [undefined]).map(detectorId => ({
    ...row, signalId: row.id, detectorId, id: `${row.id}/detector/${detectorId ?? 'none'}`, groups: detectorId ? [detectorId] : [],
  })));
}
/** Preserve existing library-only results/selection when adopting the shared row identity. */
export function migrateQualitySourceRows(study:FishQualityStudy):FishQualityStudy{
 const aliases=new Map<string,QualitySample>();
 const previousEntries=new Map<string,QualitySample[]>();
 for(const row of qualityComparisonRows(study)){
  if(row.source.preEntryMonitor){
   const key='row-'+shortFishHash(qualityEntryIdentity(row.source,row.enteredAt));
   if(key!==row.id)previousEntries.set(key,[...(previousEntries.get(key)??[]),row]);
  }
  const old=`row-${shortFishHash(`lib|${signalDedupKey(row.source)}|${row.enteredAt}`)}`;
  if(!previousEntries.has('row-'+shortFishHash(qualityEntryIdentity(row.source,row.enteredAt))))aliases.set(old,row);
 }
 // Ambiguous cached readings must not migrate to either of the new rows.
 let changed=false;const plans=new Map([...study.groups,...(study.sellPlans??[])].map(p=>[p.id,p]));
 const results=study.results.map(r=>{const row=aliases.get(r.sampleId),plan=plans.get(r.groupId);if(!row||!plan)return r;changed=true;const priorKey=qualityResultKey({...row,id:r.sampleId,signalId:undefined,groups:[],readings:{}},plan,study.observeHours),detectorAddition=plan.addition?.enabled&&plan.addition.source==='detector'&&row.groups.length>0;return {...r,sampleId:row.id,key:r.key===priorKey&&!detectorAddition?qualityResultKey(row,plan,study.observeHours):r.key};});
 const selectedRowIds=study.selectedRowIds?.flatMap(id=>{const [base,...tail]=id.split('/detector/'),row=aliases.get(base);
 const matches=previousEntries.get(base);
 if(matches){changed=true;return matches.map(r=>r.id+id.slice(base.length));}
 if(!row)return id;changed=true;return row.id+(tail.length?`/detector/${tail.join('/detector/')}`:'');});
 if(!changed)return study;
 const newest=new Map<string,QualityResult>();for(const r of results)if(!newest.has(r.key)||newest.get(r.key)!.evaluatedAt<=r.evaluatedAt)newest.set(r.key,r);
 return {...study,results:[...newest.values()],selectedRowIds:[...new Set(selectedRowIds)]};
}
export const qualityDisplayRows = (study: Pick<FishQualityStudy, 'samples'>) => expandQualityRows(qualityComparisonRows(study));
export function qualityRunSamples(study: FishQualityStudy): QualitySample[] {
  if (!study.sellPlans && !study.independentFilters) return study.samples.filter(s => !isDelayedTuringReplaySample(s.source));
  const signals = qualityComparisonRows(study).filter(s => !isDelayedTuringReplaySample(s.source));
  const selected = new Set(study.selectedRowIds ?? []);
  const selectedSignals = new Set(expandQualityRows(signals).filter(r => selected.has(r.id) || selected.has(r.signalId!)).map(r => r.signalId));
  return signals.filter(s => selectedSignals.has(s.id));
}
/**
 * 挖掘到的鱼导入后自动勾选它的全部探测行，交给固定的卖出方案评估（比较探测）。
 * 每条信号只自动勾一次；用户之后取消勾选就保持取消。没有新的返回原对象。
 */
export function selectMinedRows(study: FishQualityStudy): FishQualityStudy {
  if (!study.sellPlans) return study;
  const done = new Set(study.minedAutoSelected ?? []), fresh = qualityDisplayRows(study).filter(r => (r.source.mined || qualityOrigins(r).includes('mined')) && !done.has(r.signalId!));
  if (!fresh.length) return study;
  const selected = new Set(study.selectedRowIds ?? []);
  fresh.forEach(r => selected.add(r.id));
  return { ...study, selectedRowIds: [...selected], minedAutoSelected: [...done, ...new Set(fresh.map(r => r.signalId!))] };
}
/** 参与运行的卖出方案；还没设前段门槛的组合方案不跑（否则只是重复登记 CDA 那套的买入）。 */
export function qualityMonitorRunSamples(study: FishQualityStudy): QualitySample[] {
  const seen=new Set<string>();
  return qualityRunSamples(study)
    .filter(row=>{
      if(study.monitorTimeBasis!=='screening' || !row.source.preEntryMonitor)return true;
      const key=qualityEntryIdentity(row.source,row.enteredAt);
      if(seen.has(key))return false;
      seen.add(key);return true;
    })
    .filter(row => !study.monitorTimeBasis || qualityMonitorEntryAt(row, study.monitorTimeBasis) != null)
    .map(row => qualityMonitoringSample(row, study.monitorTimeBasis));
}

export const qualityRunGroups = (study: FishQualityStudy) => study.sellPlans ? study.sellPlans.filter(p => !p.combo || !!p.rule) : study.groups;
export function qualityExitSuggestions(group: QualityGroup): { label: string; rule: QualityExitRule }[] {
  const t = group.snapshot.threshold, direction: '<' | '>' = group.snapshot.direction === '<' ? '>' : '<';
  return [
    { label: '回穿捕获门槛', rule: { metric: 'capture', direction, threshold: t } },
    { label: '缓冲 50% 门槛幅度', rule: { metric: 'capture', direction, threshold: t + (direction === '<' ? -1 : 1) * Math.abs(t) / 2 } },
    { label: '穿过零轴', rule: { metric: 'capture', direction, threshold: 0 } },
  ].map(v => ({ ...v, label: `${v.label}（${v.rule.direction} ${v.rule.threshold}）` }));
}

// Preserve the original v1 cache key. For v2, JSON storage may reorder frozen rule fields.
export function staticDblDistanceKeyParts(filter: QualityBuyFilter) {
  if (filter.signalGuardAtr !== undefined) return [filter.signalGuardAtr];
  const config = filter.staticDblDistance;
  if (!config) return [];
  return [config.version === 'static-dbl5-distance-v2' ? stableEntryJson(config) : config];
}
export const qualityFilterReadingKey = (row: QualitySample, f: QualityBuyFilter) => shortFishHash(JSON.stringify(['buy-filter', row.signalId ?? row.id, ...(row.staticTime ? ['static-time-v1',row.staticTime.basis,row.staticTime.at] : [f.signalGuardAtr !== undefined ? qualitySignalTime(row.source) : row.enteredAt]), f.snapshot.definitionKey, f.metric, f.snapshot.interval, ...(f.triggerCount?[f.direction,f.threshold,f.triggerCount,f.countBars]:[]), ...(f.initialization ? [f.initialization] : []), ...staticDblDistanceKeyParts(f)]));
/** 某套卖出方案的买入过滤（含停用的）；方案没单独设过时沿用旧版本的全局过滤。 */
export const planBuyFilters = (study: FishQualityStudy, plan: QualityGroup | undefined): QualityBuyFilter[] => study.independentFilters ? [] : plan ? plan.buyFilters ?? study.buyFilters ?? [] : [];
/** 某套卖出方案启用中的买入过滤。 */
export const activeBuyFilters = (study: FishQualityStudy, plan: QualityGroup | undefined) => planBuyFilters(study, plan).filter(f => f.enabled && Number.isFinite(f.threshold));
/** 任何一套卖出方案开着买入过滤。 */
export const anyBuyFilters = (study: FishQualityStudy) => study.independentFilters ? activeStandaloneBuyFilters(study).length > 0 : (study.sellPlans ?? []).some(plan => activeBuyFilters(study, plan).length > 0);
/** Standalone catalog, also used to migrate all old plan-owned conditions without losing levels. */
export function standaloneBuyFilters(study: FishQualityStudy): QualityBuyFilter[] {
  if (study.independentFilters) return study.buyFilters ?? [];
  const filters = new Map<string, QualityBuyFilter>();
  for (const f of [...(study.buyFilters ?? []), ...(study.sellPlans ?? []).flatMap(p => p.buyFilters ?? [])]) {
    const key = JSON.stringify([f.snapshot.definitionKey,f.snapshot.interval,f.metric,f.direction,f.threshold,...(f.triggerCount?[f.triggerCount,f.countBars]:[]),...staticDblDistanceKeyParts(f)]);
    const prior = filters.get(key);
    if (!prior || !prior.enabled && f.enabled) filters.set(key, f);
  }
  return [...filters.values()];
}
export const activeStandaloneBuyFilters = (study: FishQualityStudy) => {
  const saved = study.independentFilters ? study.turingStaticSettings : undefined;
  const filters = saved?.active && saved.plan.staticFilter
    ? saved.plan.staticFilter.filters.map(filter => ({ ...filter, initialization: saved.plan.initialization }))
    : standaloneBuyFilters(study);
  return filters.filter(f => f.enabled && Number.isFinite(f.threshold));
};
/** Call after archiving legacy trials. Re-running migration never overwrites later independent edits. */
export function separateQualityFilters(study: FishQualityStudy): FishQualityStudy {
  if (study.independentFilters) return study;
  return { ...study, independentFilters: true, buyFilters: structuredClone(standaloneBuyFilters(study)),
    legacyFilterBindings: (study.sellPlans ?? []).filter(p => p.buyFilters).map(p => ({planId:p.id,filters:structuredClone(p.buyFilters!)})),
    sellPlans: study.sellPlans?.map(({buyFilters: _legacy, ...plan}) => plan) };
}
/** Filters can run independently; no entry-price or sell simulation is needed without an exit. */
export const onlyQualityFilters = (study: FishQualityStudy) => anyBuyFilters(study) && !(study.sellPlans ?? []).some(hasQualityExit);
/** 把旧版本的全局过滤落到每套方案上（之后各改各的），并去掉全局那份。 */
export function materializePlanBuyFilters(study: FishQualityStudy): FishQualityStudy {
  if (study.independentFilters || !study.buyFilters) return study;
  const { buyFilters, ...rest } = study;
  return { ...rest, sellPlans: study.sellPlans?.map(plan => plan.buyFilters ? plan : { ...plan, buyFilters: structuredClone(buyFilters) }) };
}
export type QualityFilterStatus = { state: 'none' | 'pass' | 'fail' | 'pending' | 'error'; detail: string };
/** 一行在某套卖出方案下是否买入：没有启用的条件 = none；任一条件缺数据 = error；任一不满足 = fail；还没读数 = pending。 */
export function qualityFilterStatus(study: FishQualityStudy, row: QualitySample, plan: QualityGroup | undefined, readings: ReadonlyMap<string, QualityFilterReading> = new Map((study.filterReadings ?? []).map(r => [r.key, r]))): QualityFilterStatus {
  return filterStatusForConditions(qualityMonitoringSample(row, qualityRowMonitorTimeBasis(study, row)), activeBuyFilters(study, plan), readings);
}

function filterStatusForConditions(row: QualitySample, filters: readonly QualityBuyFilter[], readings: ReadonlyMap<string, QualityFilterReading>): QualityFilterStatus {
  if (!filters.length) return { state: 'none', detail: '' };
  const parts: string[] = []; let pending = false, error = false, fail = false;
  for (const f of filters) {
    const r = readings.get(qualityFilterReadingKey(row, f));
    if (!r) { pending = true; parts.push(`${f.label} 待读数`); continue; }
    if (r.error || !Number.isFinite(r.value)) { error = true; parts.push(`${f.label} 缺数据：${r.error ?? '读数无效'}`); continue; }
    const ok = f.triggerCount ? r.countMet===true : f.direction === '>' ? r.value! > f.threshold : r.value! < f.threshold;
    if (!ok) fail = true;
    parts.push(`${f.label} ${+r.value!.toPrecision(4)} ${ok ? '满足' : '不满足'} ${f.direction} ${f.threshold}`);
  }
  return { state: error ? 'error' : fail ? 'fail' : pending ? 'pending' : 'pass', detail: parts.join('；') };
}
/** 买入时刻之前最后一根已收盘 K 线上的读数（原值，倍率 1）。 */
export async function evaluateQualityFilter(row: QualitySample, f: QualityBuyFilter, now: number, load: FishReconstructionLoader, signal: AbortSignal, marketStart?: QualityRunOptions['marketStart']): Promise<QualityFilterReading> {
  const key = qualityFilterReadingKey(row, f);
  if (row.staticTime) row = {...row, enteredAt:row.staticTime.at};
  try {
    if (f.metric.startsWith('signal-guard-distance-pct-v1/')) {
      if (f.signalGuardAtr === undefined || f.snapshot.unit !== '%') throw Error('缺少冻结的信号距离参数');
      const {readSignalGuardDistance} = await import('./qualitySignalReadings');
      return {key,...await readSignalGuardDistance(f,row,now,load,signal,marketStart,f.signalGuardAtr)};
    }
    if (!row.enteredAt) return { key, error: '缺少有效买入时间' };
    if (f.staticDblDistance || f.snapshot.featureId==='static-dbl5-distance-v1' || f.snapshot.featureId==='static-dbl5-distance-v2') {
      const {readStaticDblDistance}=await import('./qualityStaticDblDistance');
      const initialized = f.staticDblDistance?.version === 'static-dbl5-distance-v2' && f.initialization
        ? withTuringInitialization(load, row.source.symbol, await marketStart?.(row.source.symbol) ?? NaN) : load;
      return {key,...await readStaticDblDistance(row,f,initialized,signal)};
    }
    if(f.triggerCount) {
      const size=f.countBars??24;
      if(!Number.isSafeInteger(size)||size<1)throw Error('次数回看根数无效');
      const {plan,scale}=qualityMetricPlan(f.snapshot,f.metric);
      const cut=Math.floor(row.enteredAt/plan.step)*plan.step;
      const counted=new TriggerCounts();
      let value=NaN,countMet=false;
      const observe=(at:number,v:number)=>{
        if(!Number.isFinite(v))throw Error('次数回看读数缺失');
        value=v;
        countMet=counted.met(f,'static',at,f.direction==='>'?v>f.threshold:v<f.threshold);
      };
      if(f.initialization||readBackgroundConfig(f.snapshot)){
        const initialized=f.initialization?withTuringInitialization(load,row.source.symbol,await marketStart?.(row.source.symbol)??NaN):load;
        const {readQualityMetricAt}=await import('./qualityEntry');
        for(let i=size-1;i>=0;i--){
          const at=cut-i*plan.step;
          const reading=await readQualityMetricAt(row.source,f.snapshot,f.metric,at,'closed',initialized,now,signal,'买入');
          if(reading.initializing)throw Error('次数回看等待指标初始化');
          observe(at,reading.value);
        }
      }else{
        const from=cut-(plan.warm+size)*plan.step;
        if(from<0)throw Error('次数回看历史不足');
        const bars=await load({...row.source,timeMs:now},from,cut,plan,signal);
        validateFishBars(bars,cut,plan.warm+size,plan.step);
        const values=evaluateFishProgram(bars,plan,undefined,row.source).average;
        for(let i=bars.length-size;i<bars.length;i++)observe(bars[i].openTime+plan.step,values[i]*scale);
      }
      return {key,value,at:cut,countMet};
    }
    if (f.initialization || readBackgroundConfig(f.snapshot)) {
      const initialized = f.initialization ? withTuringInitialization(load, row.source.symbol, await marketStart?.(row.source.symbol) ?? NaN) : load;
      const { readQualityMetricAt } = await import('./qualityEntry');
      const reading = await readQualityMetricAt(row.source, f.snapshot, f.metric, row.enteredAt, 'closed', initialized, now, signal, '买入');
      return reading.initializing ? { key, error: '买入时刻等待指标初始化' } : { key, value: reading.value, at: reading.at };
    }
    const { plan, scale } = qualityMetricPlan(f.snapshot, f.metric);
    const cut = Math.floor(row.enteredAt / plan.step) * plan.step, from = qualityHistoryFrom(load, cut - (plan.warm + 1) * plan.step, plan.step);
    if (from < 0) return { key, error: '公式预热所需历史不足' };
    const bars = await load({ ...row.source, timeMs: now }, from, cut, plan, signal);
    validateFishBars(bars, cut, (cut - from) / plan.step, plan.step);
    const value = evaluateFishProgram(bars, plan,undefined,row.source).average.at(-1)! * scale;
    return Number.isFinite(value) ? { key, value, at: cut } : { key, error: '买入时刻读数缺失' };
  } catch (error) {
    abort(signal);
    return { key, error: error instanceof Error ? error.message : '行情读取失败' };
  }
}

export const pricePlan = (interval:'1m'|'5m'='1m') => compileFishProgram({ id: 'quality-price', short: '价格', name: '价格', definition: '', formula: 'C', scale: 1, unit: '', positive: '1', control: '0', interval }, { statistic: '结果', direction: '>', threshold: 0, constraints: [] });
const abort = (signal: AbortSignal) => { if (signal.aborted) throw new DOMException('已取消', 'AbortError'); };
/** Observe the saved timing policy causally; only the execution minute open contributes to a fill. */
/** Replay each selected seller only until the next actual addition boundary. */
export async function evaluateQualitySample(sample:QualitySample,group:QualityGroup,observeHours:number,now:number,load:FishReconstructionLoader,signal:AbortSignal,previous?:QualityResult, initialNotional=qualityPositionSize(group).notional,liveAt?:number,continueAfterMirrorMarker=false,
 entryVersion: HoldingEntryVersion = HOLDING_DIRECT_ENTRY_V2):Promise<QualityResult>{
 if (entryVersion === HISTORICAL_FIRST_ENTRY_V1 && liveAt != null) throw Error('历史首仓规则仅供离线复现');
 // An already filled position has identical post-entry rules. Reuse only its exact open checkpoint
 // in memory, never a rejection, pending result, or checkpoint from a different template.
 if (entryVersion === HOLDING_DIRECT_ENTRY_V2 && !sample.binanceEntry && previous?.status === 'open' &&
     !previous.entryRejected && previous.sampleId === sample.id && previous.groupId === group.id &&
     previous.entryPrice! > 0 && hasArchivedEntryRules(group)) {
  const row = qualityMonitoringSample(sample);
  if (previous.key === qualityResultKey(row,group,observeHours,undefined,HISTORICAL_FIRST_ENTRY_V1)) {
   previous = {...previous,key:qualityResultKey(row,group,observeHours)};
  }
 }
 let result=await evaluateQualitySampleCore(sample,group,observeHours,now,load,signal,previous,initialNotional,liveAt,continueAfterMirrorMarker,entryVersion);
 // Forward execution must publish trade decisions without waiting for display-only market reads.
 // The holding-monitor/replay path reads this observer independently with no live execution clock.
 if(liveAt!=null)return result;
 if(!group.router && isDbl5Sell(group.rule) && result.entryTime!=null && result.entryPrice!>0 && (result.status==="open" || result.status==="closed")){
  const price=result.entryPrice!, at=result.entryTime;
  let risk=previous?.key===result.key && previous.entryPrice===price && previous.entryTime===at ? previous.dbl5SellerRiskPctV1 : undefined;
  if(risk==null){
   const distances:number[]=[];
   try {
    const {createBoxStopReader}=await import("./qualityBoxStop");
    const reader=createBoxStopReader({vetoes:[dbl5SellAsBox(group.rule,"opening-seller")],row:sample.source,entry:at,since:at,load,signal});
    await reader.read({openTime:at,open:price,high:price,low:price,close:price,volume:0,takerBuyVolume:0},{onRawReference:(line,atr,buffer)=>{
     distances.push(staticDblDistancePct(price,line,atr,buffer));
    }});
    risk=distances.length?Math.min(...distances):null;
   } catch {abort(signal);risk=null;}
  }
  result={...result,dbl5SellerRiskPctV1:risk};
 }
 if(!group.impulse1115Classification||group.router||!['open','closed','waiting'].includes(result.status)||result.entryTime==null||!(result.entryPrice!>0))return result;
 const observationAt=result.endTime??Math.min(Math.floor(now/QUALITY_MINUTE)*QUALITY_MINUTE,
   observeHours===0?Infinity:result.entryTime+Math.ceil(observeHours*60)*QUALITY_MINUTE);
 try{
  const observation=await readHoldingImpulse1115Classification(group.impulse1115Classification,{
   row:sample.source,entry:result.entryTime,at:observationAt,load,signal,
   previous:previous?.key===result.key?previous.impulse1115Classification:undefined,
  });
  return {...result,impulse1115Classification:observation};
 }catch(error){
  abort(signal);
  return {...result,impulse1115Classification:{version:HOLDING_IMPULSE_1115_CLASSIFICATION_VERSION,
   identity:'unavailable',entry:result.entryTime,from:result.entryTime,through:result.entryTime,
   requestedAt:observationAt,status:'waiting',message:error instanceof Error?error.message:'等待持仓分类证据'}};
 }
}
async function evaluateQualitySampleCore(sample:QualitySample,group:QualityGroup,observeHours:number,now:number,load:FishReconstructionLoader,signal:AbortSignal,previous?:QualityResult, initialNotional=qualityPositionSize(group).notional,liveAt?:number,continueAfterMirrorMarker=false,
 entryVersion: HoldingEntryVersion = HOLDING_DIRECT_ENTRY_V2):Promise<QualityResult>{
 sample=qualityMonitoringSample(sample);
 const keyFor=(plan:QualityGroup)=>qualityResultKey(sample,plan,observeHours,undefined,entryVersion);
 if(sample.monitorEntry?.error)return {key:keyFor(group),sampleId:sample.id,groupId:group.id,evaluatedAt:now,status:'error',reason:sample.monitorEntry.error};
 if (entryVersion === HISTORICAL_FIRST_ENTRY_V1) {
  const { historicalFirstEntryDecision } = await import('./legacy/holdingFirstEntryVetoV1');
  const decision = await historicalFirstEntryDecision(sample,group,keyFor(group),now,load,signal,previous);
  if (decision) return decision;
 }
 if(group.router){
  const key=keyFor(group);
  try{return {...await evaluateQualityRouter(group.router,(p,prior)=>evaluateQualitySample(sample,p,observeHours,now,load,signal,prior,initialNotional,liveAt,continueAfterMirrorMarker,entryVersion),p=>keyFor(p),previous?.key===key?previous:undefined,!!sample.binanceEntry),key,groupId:group.id,...(group.positionManagement ? { initialNotional } : {})};}
  catch(error){abort(signal);return {key,sampleId:sample.id,groupId:group.id,evaluatedAt:now,status:'error',reason:error instanceof Error?error.message:'条件分支计算失败'};}
 }

 let initialPayoffRiskPct: number | null | undefined = group.payoffRiskVersion===L0_DRAWDOWN ? initialLimitedDrawdownPct(group) ?? null : group.payoffRiskVersion===LIMITED_PAYOFF_RISK_VERSION ? initialPayoffRiskThreshold(group) : undefined;
 if ((group.payoffRiskVersion===DBL5_PAYOFF_RISK_VERSION || group.payoffRiskVersion===L0_DBL5) && sample.enteredAt) {
  const key=keyFor(group);
  const savedRisk = group.payoffRiskVersion===L0_DBL5 ? previous?.selectedL0Pct : previous?.initialDbl5RiskPct;
  if (previous?.key===key && savedRisk!==undefined) initialPayoffRiskPct=savedRisk;
  else {
   const entry=Math.ceil(sample.enteredAt/QUALITY_MINUTE)*QUALITY_MINUTE;
   if (Math.floor(now/QUALITY_MINUTE)*QUALITY_MINUTE>entry) try {
    const at=sample.binanceEntry ? sample.source.timeMs : entry;
    const [bar]=sample.binanceEntry ? [] : await load({...sample.source,timeMs:entry+QUALITY_MINUTE},entry,entry+QUALITY_MINUTE,pricePlan(),signal);
    const price=sample.binanceEntry?.price??sample.paperRecovery?.trade?.price??bar?.open;
    if (!(price>0) || !Number.isFinite(price)) throw Error('缺少首仓买入价');
    const {createBoxStopReader}=await import('./qualityBoxStop');
    const reader=createBoxStopReader({vetoes:initialDbl5RiskVetoes(group),row:{...sample.source,timeMs:at},entry:at,since:at,load,signal});
    await reader.read({openTime:at,open:price,high:price,low:price,close:price,volume:0,takerBuyVolume:0});
    const distances=reader.latestLines().filter(line=>line<price).map(line=>(price-line)/price*100);
    initialPayoffRiskPct=distances.length?Math.min(...distances):null;
   } catch(error) {
    abort(signal);
    return {key,sampleId:sample.id,groupId:group.id,evaluatedAt:now,status:'error',reason:error instanceof Error?error.message:'首仓 DBL-5 风险读取失败'};
   }
  }
 }
 const additionFirst=group.vetoStageMode===ADDITION_FIRST;
 if(!additionFirst&&!group.sellStages?.length&&!group.vetoStages?.length&&!group.advantage)return evaluateQualityPhase(sample,group,observeHours,now,load,signal,previous,{initialNotional,initialPayoffRiskPct,liveAt,continueAfterMirrorMarker,entryVersion});
 const key=keyFor(group),base={key,sampleId:sample.id,groupId:group.id,evaluatedAt:now};
 try{
  validateQualitySellStages(group);validateQualityVetoStages(group);validateQualityAdvantage(group);
  // 先验证用户保存的原始范围。未加仓时，同类规则覆盖后临时分配给通用规则的另一半不能当作用户设置。
  if(additionFirst)activeHoldingVetoes(group.holdingVetoes).forEach(validateHoldingVeto);
  const stages=orderedSellStages(group),vetoStages=orderedVetoStages(group),boundaries=[...new Set([...stages,...vetoStages].map(s=>s.afterAdditions))].sort((a,b)=>a-b),trackVetoPath=!!vetoStages.length,entry=sample.enteredAt==null?NaN:Math.ceil(sample.enteredAt/QUALITY_MINUTE)*QUALITY_MINUTE,end=Math.min(Math.floor(now/QUALITY_MINUTE)*QUALITY_MINUTE,observeHours===0?Infinity:entry+Math.ceil(observeHours*60)*QUALITY_MINUTE);
  let state=previous?.key===key&&previous.status==='open'&&previous.entryPrice!>0&&previous.endTime!>=entry&&previous.endTime!<=end?previous:undefined;
  const switches=[...(state?.sellStageSwitches??[])],vetoSwitches=[...(state?.vetoStageSwitches??[])];
  for(let i=0;i<=boundaries.length;i++){
   // Add only the next actual boundary, including plans without a round limit.
   // Future positions cannot change earlier exits; no new cap is introduced.
   const carried=state?.followBasis?.carriedAdditions??0;
   const count=carried+(additionFirst?0:(state?.marginRejectedAdditions?.length??0)+(state?.atrRejectedAdditions?.length??0))+qualityAdditionFills(state??{}).length;
   if(additionFirst && group.addition?.enabled && count<qualityAdditionRoundLimit(group.addition)){
     const next=count+1;
     if(!vetoStages.some(s=>s.afterAdditions===next)){
       vetoStages.push({afterAdditions:next,conditions:[]});
       vetoStages.sort((a,b)=>a.afterAdditions-b.afterAdditions);
       if(!boundaries.includes(next)){boundaries.push(next);boundaries.sort((a,b)=>a-b);}
     }
   }
   if(group.advantage){const next=count+1;if(next<=qualityAdditionRoundLimit(group.addition!)&&!boundaries.includes(next)){boundaries.push(next);boundaries.sort((a,b)=>a-b);}}
   const selected=stages.filter(s=>s.afterAdditions<=count).at(-1),selectedVeto=additionFirst?vetoSwitches.find(s=>s.afterAdditions===count):vetoStages.filter(s=>s.afterAdditions<=count).at(-1),nextCount=boundaries.find(n=>n>count),phase={...qualityStagePlan(group,selected),holdingVetoes:stagedHoldingVetoes(group,count)};
   const prior=state?{...state,key:keyFor(phase)}:undefined;
   let replay=await evaluateQualityPhase(sample,phase,observeHours,now,load,signal,prior,{initialNotional,initialPayoffRiskPct,pauseAfterAdditionCount:nextCount,trackVetoPath,liveAt,continueAfterMirrorMarker,entryVersion});
   // A discarded seller's later data cannot invalidate an earlier successful switch.
   if(replay.status==='error'&&nextCount!=null&&phase.addition?.enabled&&phase.addition.quantityMode==='calculator'){
    const probePlan={...phase,rule:undefined,combo:undefined,holdingVetoes:[]};
    const probePrior=state?{...state,key:keyFor(probePlan),pendingExit:undefined,exitSnapshot:undefined}:undefined;
    const probe=await evaluateQualityPhase(sample,probePlan,observeHours,now,load,signal,probePrior,{initialNotional,pauseAfterAdditionCount:nextCount,trackVetoPath,liveAt,continueAfterMirrorMarker,entryVersion});
    if(probe.sellStageBoundary)replay=await evaluateQualityPhase(sample,phase,observeHours,Math.min(now,probe.endTime!+QUALITY_MINUTE),load,signal,prior,{initialNotional,initialPayoffRiskPct,pauseAfterAdditionCount:nextCount,ordinaryUntil:probe.endTime,conditionsUntil:probe.endTime,trackVetoPath,liveAt,continueAfterMirrorMarker,entryVersion});
   }
   const {sellStageBoundary,...result}=replay;
   if(sellStageBoundary&&nextCount!=null){
    const seller=stages.find(s=>s.afterAdditions===nextCount),veto=vetoStages.find(s=>s.afterAdditions===nextCount);
    if(seller){
      switches.push({...seller,at:result.endTime!});
      delete result.sellCrossState;
    }
    if(veto)vetoSwitches.push({...veto,at:result.endTime!,mode:group.vetoStageMode??'overlay',peakBasis:group.vetoPeakBasis??'stage'});
    state={...result,key,...(veto?{vetoPath:beginVetoStagePath(group,result)}:{}),...(switches.length?{activeSellStage:switches.at(-1),sellStageSwitches:switches}:{}),...(vetoSwitches.length?{activeVetoStage:vetoSwitches.at(-1),vetoStageSwitches:vetoSwitches}:{})};continue;
   }
   const decision=result.openingImpulseDecision;
   if(decision && nextCount===carried+(additionFirst?0:(result.marginRejectedAdditions?.length??0)+(result.atrRejectedAdditions?.length??0))+qualityAdditionFills(result).length+1){
     const seller=stages.find(s=>s.afterAdditions===nextCount);
     const veto=vetoStages.find(s=>s.afterAdditions===nextCount);
     result.openingImpulseDecision={...decision,
       ...(seller?{sellStage:{...seller,at:decision.fill.at}}:{}),
       ...(veto?{vetoStage:{...veto,at:decision.fill.at,mode:group.vetoStageMode??'overlay',peakBasis:group.vetoPeakBasis??'stage'}}:{})};
   }
   const active=selected?switches.filter(s=>s.afterAdditions===selected.afterAdditions).at(-1)??{...selected,at:qualityAdditionFills(result)[selected.afterAdditions-carried-1]?.at??result.entryTime!}:undefined;
   const activeVeto=selectedVeto?vetoSwitches.filter(s=>s.afterAdditions===selectedVeto.afterAdditions).at(-1):undefined;
   const reason=result.status==='closed'&&!result.exitSnapshot?.cause&&!result.exitSnapshot?.flowExit&&active?`第 ${active.afterAdditions} 次加仓后，按 ${active.label} ${sellThresholdText(active.rule)} 卖出；${result.reason}`:result.reason;
   return {...result,key,evaluatedAt:now,reason:result.status==='closed'&&activeVeto&&result.exitSnapshot?.cause&&!['addition-support','mirror-take-profit','payoff-ratio','sell-static-drawdown'].includes(result.exitSnapshot.cause.kind)?`第 ${activeVeto.afterAdditions} 次加仓后一票条件：${reason}`:reason,...(activeVeto?{activeVetoStage:activeVeto,vetoStageSwitches:vetoSwitches}:{}),...(active?{activeSellStage:active}:{}),...(switches.length?{sellStageSwitches:switches}:{})};
  }
  throw Error('卖出算法阶段切换未完成');
 }catch(error){abort(signal);return {...base,status:'error',reason:error instanceof Error?error.message:'卖出阶段计算失败'};}
}
async function evaluateQualityPhase(sample: QualitySample, group: QualityGroup, observeHours: number, now: number, load: FishReconstructionLoader, signal: AbortSignal, previous?: QualityResult,runtime:{entryVersion?:HoldingEntryVersion;initialNotional?:number;pauseAfterAdditionCount?:number;ordinaryUntil?:number;conditionsUntil?:number;trackVetoPath?:boolean;initialPayoffRiskPct?:number|null;liveAt?:number;continueAfterMirrorMarker?:boolean}={}): Promise<QualityResult&{sellStageBoundary?:boolean}> {
  const {initialNotional=QUALITY_NOTIONAL,pauseAfterAdditionCount,ordinaryUntil,conditionsUntil,trackVetoPath,initialPayoffRiskPct,liveAt,continueAfterMirrorMarker}=runtime;
  const key = qualityResultKey(sample, group, observeHours, undefined, runtime.entryVersion), base = { key, sampleId: sample.id, groupId: group.id, evaluatedAt: now };
  const actualPrice = sample.binanceEntry?.price ?? sample.paperRecovery?.trade?.price;
  if (sample.binanceEntry && (!(actualPrice! > 0) || !Number.isFinite(actualPrice) ||
    !(sample.binanceEntry.quantity > 0) || !Number.isFinite(sample.binanceEntry.quantity) ||
    Math.abs(initialNotional - actualPrice! * sample.binanceEntry.quantity) > 1e-9 * initialNotional)) {
    return { ...base, status: 'error', reason: '币安首仓的成交金额、币数和均价无法核对' };
  }
  if (!sample.enteredAt) return { ...base, status: 'error', reason: '缺少有效买入时间，不能可靠还原买入时点' };
  if (!(observeHours >= 0 && observeHours <= 24 * 366) || !Number.isFinite(observeHours)) return { ...base, status: 'error', reason: '观察时长须在 0～8784 小时之间；0 为持续至卖出' };
  const entry = Math.ceil(sample.enteredAt / QUALITY_MINUTE) * QUALITY_MINUTE;
  const limit = observeHours === 0 ? Infinity : entry + Math.ceil(observeHours * 60) * QUALITY_MINUTE;
  const availableEnd = Math.floor(now / QUALITY_MINUTE) * QUALITY_MINUTE, end = Math.min(availableEnd, limit);
  if (end <= entry) return { ...base, status: 'waiting', reason: '等待入场后的首根 1 分钟 K 线' };
  try {
    const row = { ...sample.source, timeMs: now }, pp = pricePlan();
    const lossReviewRules=activeHoldingVetoes(group.holdingVetoes).filter(v=>v.kind===MIRROR_LOSS_REVIEW_KIND);
    lossReviewRules.forEach(validateHoldingVeto);
    const started=sample.binanceEntry?sample.source.timeMs:sample.enteredAt;
    const reviewObservedFrom=Math.max(sample.enteredAt,sample.importedAt,previous?.instantMonitorSwitches?.at(-1)?.effectiveAt??0);
    let reviewPriceSource:readonly ResearchBar[]|undefined,reviewPriceIndex:Map<number,number>|undefined;
    const readReviewPrice=async(at:number,known:readonly ResearchBar[]=[])=>{
      if(known!==reviewPriceSource){reviewPriceSource=known;reviewPriceIndex=new Map(known.map(b=>[b.openTime,b.close]));}
      const saved=reviewPriceIndex!.get(at-QUALITY_MINUTE);if(saved!==undefined)return saved;
      const bars=await load(row,at-QUALITY_MINUTE,at,pp,signal);validateFishBars(bars,at,1,QUALITY_MINUTE);return bars[0].close;
    };
    const lossTrigger=(rule:QualityHoldingVeto,check:MirrorLossReviewCheck,at:number):QualityTrigger=>({at,barOpenTime:at,atOpen:true,reading:check.pnl,
      cause:{id:rule.id,label:holdingVetoName(rule),kind:rule.kind,direction:rule.direction,threshold:rule.threshold,mirrorDeadlineVersion:rule.mirrorDeadlineVersion,mirrorLossReview:check,...(rule.mirrorStage?{mirrorStage:rule.mirrorStage}:{})}});
    if (!hasQualityExit(group)) {
      // Enter now, but wait for a chosen exit experiment before loading the whole holding history.
      const bars = await load(row, entry, entry + QUALITY_MINUTE, pp, signal);
      validateFishBars(bars, entry + QUALITY_MINUTE, 1, QUALITY_MINUTE);
      return { ...base, status: 'waiting', entryTime: entry, entryPrice: actualPrice ?? bars[0].open, reason: '已登记买入，待选择卖出规则后评估收益' };
    }
    const scope = sample.binanceEntry && !previous?.followBasis ? sample.manualActions : undefined;
    if (scope && !scope.includes('reduce') && !previous?.mirrorFill && group.mirrorTakeProfit?.mode!==EVENT_MIRROR_MODE && group.mirrorTakeProfit?.sellPct!==100)
      group = {...group, mirrorTakeProfit:undefined};
    validateQualityMirror(group.mirrorTakeProfit);
    const live373=!!sample.binanceEntry && group.live373?.version==='live-return373b-v1';
    const double=live373?group.live373!.doubleVeto:!sample.binanceEntry?group.paperGap?.doubleVeto:undefined;
    if(double)group={...group,addition:double.addition};
    validateQualityAddition(group.addition);
    validateQualityAdvantage(group);
    const prior = previous?.key === key && previous.status === 'open' && previous.entryPrice! > 0 && previous.endTime! >= entry && previous.endTime! <= end ? previous : undefined;
    const counts = new TriggerCounts(prior?.triggerCounts);
    const compassTracker=new HoldingCompassTracker(prior?.holdingCompassState);
    const crossings = new DownCrossTracker(prior?.sellCrossState);
    const since = Math.max(prior?.endTime ?? entry,Math.ceil((sample.paperRecovery?.trade?.at??0)/QUALITY_MINUTE)*QUALITY_MINUTE);
    const readAdvantage=group.advantage?createQualityAdvantageReader(group.advantage,{row,entry,end,load,signal}):undefined;
    let advantageState=prior?.advantageState;
    const advantageChecks:QualityAdvantageState[]=[];
    const confirmOrdinary=group.advantage&&readAdvantage?async(at:number,seller:string,met:boolean)=>{
      // A false soft reading needs only to reset its streak. Never delay a hard stop
      // to fetch auxiliary history, and never count the pre-entry candle as a new minute.
      const observation=met&&at>entry?await readAdvantage(at):{at:Math.floor(at/(5*QUALITY_MINUTE))*5*QUALITY_MINUTE,grade:'U' as const};
      const required=requiredSoftConfirmations(group.advantage!,(prior?.followBasis?.carriedAdditions??0)+qualityAdditionFills(prior??{}).length+(prior?.marginRejectedAdditions?.length??0)+(prior?.atrRejectedAdditions?.length??0),observation);
      advantageState=advanceQualitySoftConfirmation(advantageState,at,seller,met,required,observation);
      advantageChecks.push(advantageState);
      return {confirmed:met&&advantageState.count>=required,evidence:advantageState};
    }:undefined;
    if (since >= end && !prior?.pendingExit) {
      if(prior&&lossReviewRules.length){
        const review=await reviewMirrorLoss({rules:lossReviewRules,entry:started,end,entryPrice:prior.entryPrice!,notional:initialNotional,
          additions:qualityAdditionFills(prior),reductions:prior.additionReductions,mirror:prior.mirrorFill,actual:!!sample.binanceEntry,observeFrom:sample.binanceEntry?Math.max(since,reviewObservedFrom):since,previous:prior.mirrorLossReviews,readPrice:at=>readReviewPrice(at)});
        return {...prior,evaluatedAt:now,mirrorLossReviews:review.states,...(!continueAfterMirrorMarker&&review.stop?{pendingExit:lossTrigger(review.stop.rule,review.stop.check,since),
          reason:`定时检查：尚未镜像止盈，整笔账面盈亏 ${review.stop.check.pnl.toFixed(2)} U；立即发出市价清仓指令`}:{})};
      }
      // Exchange reconciliation can already have advanced this checkpoint to
      // the latest candle. A due clock stop still acts now, without another bar.
      const due=sample.binanceEntry&&prior&&activeHoldingVetoes(group.holdingVetoes)
        .filter(v=>v.kind===MIRROR_DEADLINE_KIND).sort((a,b)=>a.threshold-b.threshold)
        .find(v=>mirrorDeadlineAt(started,v.threshold)<=end&&!mirrorCompletedBy(prior.mirrorFill,started,mirrorDeadlineAt(started,v.threshold)));
      if(due){validateHoldingVeto(due);return {...prior!,evaluatedAt:now,pendingExit:{at:since,barOpenTime:since,atOpen:true,reading:(since-started)/3_600_000,
        cause:{id:due.id,label:holdingVetoName(due),kind:due.kind,direction:due.direction,threshold:due.threshold,mirrorDeadlineVersion:due.mirrorDeadlineVersion,...(due.mirrorStage?{mirrorStage:due.mirrorStage}:{})}},
        reason:`持仓达到 ${due.threshold} 小时，尚未实现镜像平衡减仓；立即发出市价清仓指令`};}
      return { ...prior!, evaluatedAt: now };
    }
    let trigger: QualityTrigger | undefined = prior?.pendingExit;
    let openingBlock: ((price:number)=>Promise<string|undefined>)|undefined;
    let openingBoxBreak: ((price:number)=>Promise<QualityTrigger|undefined>)|undefined;
    let replayedPrices: ResearchBar[] | undefined;
    let mirrorFill = prior?.mirrorFill;
    let mirrorObservation:MirrorObservation|undefined;
    let openingEvent:Awaited<ReturnType<typeof findQualityIntrabarExit>>['openingEvent'];
    const paperLossGuard=live373 || !sample.binanceEntry&&group.paperGap?.lossGuard==='paper-dbl5-loss-v1';
    const event=group.mirrorTakeProfit?.enabled&&group.mirrorTakeProfit.mode===EVENT_MIRROR_MODE?group.mirrorTakeProfit.event:undefined;
    let mirrorMissed = prior?.mirrorMissed;
    let boxStopStates=prior?.boxStopStates;
    let boxStopStateAt:((at:number)=>Record<string,import('./qualityBoxStop').BoxStopState>)|undefined;
    if (!trigger) {
      const rule = group.rule, combo = group.combo;
      if (rule) validateQualityExitRule(group.snapshot, rule);
      if (combo) {
        if (!rule || !(combo.switchPct > 0)) throw new Error('组合卖出规则无效：前段、后段门槛与分水岭都要设置');
        validateQualityExitRule(combo.after.snapshot, combo.after.rule);
      }
      const staticSell = isStaticDrawdownSell(rule) ? rule : undefined;
      const afterStaticSell = isStaticDrawdownSell(combo?.after.rule) ? combo.after.rule : undefined;
      const boxSell = isDbl5Sell(rule) ? dbl5SellAsBox(rule, 'ordinary-box-sell-before') : undefined;
      const afterBoxSell = isDbl5Sell(combo?.after.rule) ? dbl5SellAsBox(combo.after.rule, 'ordinary-box-sell-after') : undefined;
      const indicatorRule = staticSell || boxSell ? undefined : rule;
      const { plan, scale } = indicatorRule ? qualityMetricPlan(group.snapshot, indicatorRule.metric) : { plan: pp, scale: 1 };
      const vetoes=activeHoldingVetoes(group.holdingVetoes);
      if(group.vetoStageMode!==ADDITION_FIRST)vetoes.forEach(validateHoldingVeto);
      const flowExitAt=group.flowExit?flowExitReader(group.flowExit,{row,since,load,signal}):undefined;
      const intrabar=group.execution === 'intrabar-1m' || vetoes.length || group.mirrorTakeProfit?.enabled || combo || staticSell;
      if (intrabar) {
        let holding;
        // 组合卖出要跟踪最高价（判断是否已过分水岭），与回撤否决、镜像止盈共用同一条持仓路径
        if(vetoes.some(v=>v.kind!=='indicator') || group.mirrorTakeProfit?.enabled || combo || staticSell) {
          const initial=(prior?.entryPrice ?? actualPrice) ? undefined : await load(row,entry,entry+QUALITY_MINUTE,pp,signal);
          if(initial)validateFishBars(initial,entry+QUALITY_MINUTE,1,QUALITY_MINUTE);
          const entryPrice=prior?.entryPrice??actualPrice??initial![0].open;
          holding=trackVetoPath&&prior?.vetoPath?{...prior.vetoPath}:{entry:entryPrice,peak:entryPrice*(1+(prior?.peakPct??0)/100),minimum:entryPrice*(1+(prior?.adversePct??0)/100),dynamic:prior?.drawdownPct??0};
        }
        const conditions:QualityIntrabarCondition[]=vetoes.filter(v=>v.kind==='indicator').map(v=>({...qualityMetricPlan(v.snapshot!,v.metric),...(v.activation?{activation:v.activation}:{}),...(v.mirrorStage?{mirrorStage:v.mirrorStage}:{}),rule:{direction:v.direction,threshold:v.threshold,triggerCount:v.triggerCount,...(v.compass?{compass:v.compass}:{})},cause:{...(v.compass?{compass:v.compass}:{}),id:v.id,label:holdingVetoName(v),kind:v.kind,direction:v.direction,threshold:v.threshold}}));
        if (combo && !afterStaticSell && !afterBoxSell) conditions.push({ ...qualityMetricPlan(combo.after.snapshot, combo.after.rule.metric), rule: combo.after.rule, stage: 'after' as const });
        if(event&&!mirrorFill&&!sample.exitAudit)event.indicators.forEach(({snapshot,rule},eventIndex)=>{
          validateQualityExitRule(snapshot,rule);
          const metric=qualityMetricPlan(snapshot,rule.metric);
          if(isMirrorI(event.nonProfitExit) && eventIndex===4){
            const strength=metric.plan.strength;
            if(!strength?.ranked||strength.market||strength.hours!==12||strength.mode!=='net'||
              strength.source.def.id!=='directional-two-adx-v1'||strength.source.statisticName!=='DIRECTIONAL_TWO_ADX'||
              strength.source.step!==300000)throw Error('I 方案须使用 5 分钟原版 ADX 原值 12 小时净累积排名');
          }
          conditions.push({...metric,rule,eventIndex,closeOnly:true});
        });
        const paperRollEntry=sample.paperRecovery?.roll60 && !sample.binanceEntry && !prior?.instantMonitorSwitches?.length &&
          sample.source.seatBooks?.length===1 && sample.source.seatBooks[0]==='paper' && !prior?.followBasis ? sample.paperRecovery.trade?.at??entry : undefined;
        const replay = await findQualityIntrabarExit({ liveDrop:live373 && group.live373?.digest?.minuteExitPct!==undefined ? {entry:sample.source.timeMs,pct:group.live373.digest.minuteExitPct}:undefined, paperRollEntry,paperMinuteExitPct:sample.binanceEntry||paperRollEntry!==undefined?undefined:group.paperGap?.minuteExitPct,paperLossGuard,priorMirrorEvent:prior?.mirrorObservation,compassTracker,crossings,counts,countStage:prior?.activeSellStage?.afterAdditions, revisedBoundaries:revisedBoundaries(group), flowExitAt,row,plan,scale,rule:indicatorRule,staticSell,afterStaticSell,boxSell,afterBoxSell,entry,holdingStartedAt:sample.binanceEntry?sample.source.timeMs:sample.enteredAt,skipEventReduction:!!scope&&!scope.includes('reduce'),actualMirrorFillOnly:!!sample.binanceEntry,since,end,resumed:!!prior,load,signal,conditions,vetoes,holding,boxStopStates,mirror:event?(sample.exitAudit?undefined:group.mirrorTakeProfit):sample.binanceEntry?.exchangeMirror === 'exchange-mirror-fill-v1' || sample.exitAudit && !sample.paperRecovery && sample.offlineReplayVersion !== 'paper-offline-replay-v2' && group.mirrorTakeProfit?.sellPct < 100 && !group.mirrorTakeProfit.catchUp ? undefined : group.mirrorTakeProfit,mirrorFill,paperRecovery:sample.paperRecovery?{order:sample.paperRecovery.order,remaining:prior?.remainingQuantity??(initialNotional/(prior?.entryPrice??actualPrice??holding?.entry??Infinity)),recoveryAt:sample.exitAudit?sample.mirrorLiveAt:sample.paperRecovery.resumedAt}:undefined,mirrorLiveAt:sample.mirrorLiveAt,mirrorMissed,ordinaryUntil,conditionsUntil,confirmOrdinary,continueAfterMirrorMarker,sellerPeak:prior?.entryPrice?prior.entryPrice*(1+(prior.peakPct??0)/100):undefined,ruleCloseOnly:group.execution!=='intrabar-1m' && !vetoes.length && !combo,
          ...(combo ? { ruleStage: 'before' as const, switchPct: combo.switchPct } : {}) });
        openingEvent=replay.openingEvent;
        mirrorObservation=replay.mirrorObservation;
        openingBlock = replay.openingBlock; openingBoxBreak = replay.openingBoxBreak;
        trigger = replay.trigger; boxStopStates = replay.boxStopStates; boxStopStateAt = replay.boxStopStateAt; replayedPrices = replay.prices; mirrorFill = replay.mirrorFill; mirrorMissed = replay.mirrorMissed;
      } else if (indicatorRule) {
        let cursor = Math.floor(since / plan.step) * plan.step;
        const stop = Math.floor(end / plan.step) * plan.step;
        while (cursor < stop && !trigger) {
          abort(signal);
          const requestedCut = Math.min(stop, cursor + 500 * plan.step), from = qualityHistoryFrom(load, cursor - plan.warm * plan.step, plan.step);
          if (from < 0) throw new Error('公式预热所需历史不足');
          const { bars, cut } = await loadQualityScanChunk(load, row, from, cursor, requestedCut, plan, signal);
          const readings = evaluateFishProgram(bars, plan,undefined,row).average;
          for (let i = 0; i < bars.length; i++) {
            const at = bars[i].openTime + plan.step;
            if (at <= entry || at <= cursor || at > end || prior?.instantMonitorSwitches && at < since) continue;
            const reading = readings[i] * scale;
            if (!Number.isFinite(reading)) { if (plan.phase||qualityInitializationPending(load, readings, i)) continue; throw new Error('卖出指标存在缺失读数，不能越过缺口判断成交'); }
            if (indicatorRule.downCross) {
              const event=crossings.read(indicatorRule,'closed',at,reading,plan.step);
              if(event.evidence){
                trigger={at,reading,previous:event.previous,barOpenTime:bars[i].openTime,downCross:event.evidence};
                break;
              }
            } else if (counts.met(indicatorRule, 'ordinary', at, indicatorRule.direction === '<' ? reading < indicatorRule.threshold : reading > indicatorRule.threshold)) { trigger = { at, reading }; break; }
          }
          cursor = cut;
          await fishDelay(0, signal);
        }
      }
      if(!intrabar&&flowExitAt){
        for(let at=(Math.floor(since/FLOW_STEP)+1)*FLOW_STEP;at<=end&&(!trigger||at<trigger.at);at+=FLOW_STEP){
          const candidate=await flowExitAt(at);
          if(candidate){trigger=candidate;break;}
        }
      }
    }
    // Need the execution minute's open, but never its future high/low. A last-minute trigger waits for that price.
    const priceEnd = trigger && trigger.at < availableEnd ? trigger.at + QUALITY_MINUTE : end;
    if (priceEnd <= since && prior) return { ...prior, evaluatedAt: now };
    let prices: readonly ResearchBar[] | undefined = replayedPrices?.filter(b => b.openTime >= since && b.openTime < priceEnd);
    if (!prices || prices.length !== (priceEnd - since) / QUALITY_MINUTE) prices = await load(row, since, priceEnd, pp, signal);
    validateFishBars(prices, priceEnd, (priceEnd - since) / QUALITY_MINUTE, QUALITY_MINUTE);
    const entryPrice = prior?.entryPrice ?? actualPrice ?? prices[0].open;
    // 【用户要求】2026-12-08 防守线断裂立马执行：实盘逐分钟监测到 5 分钟边界时，红叉一确认就挂起市价退出（pendingExit），
    // 不等下一根 1 分钟收盘。成交价取该分钟开盘（与原回放同价）；读不到开盘价时留到该分钟收盘后按开盘价结算。历史回测不走此路径。
    if(!trigger&&openingBoxBreak&&liveAt!=null&&!sample.exitAudit&&end%300_000===0&&prices.at(-1)?.openTime===end-QUALITY_MINUTE){
      const opening=await load.currentMinuteOpen?.(end);
      const open=opening!=null&&Number.isFinite(opening)&&opening>0?opening:undefined;
      const hit=await openingBoxBreak(open??prices.at(-1)!.close);
      if(hit){const {fillPrice:_fill,fillPeak:_peak,...rest}=hit;trigger={...rest,atOpen:true,...(open!=null?{fillPrice:open,fillPeak:open}:{})};}
    }
    let openingEventPending=false;
    const possibleEvent=((paperLossGuard||event?.breakGuard) && end%300_000===0) ||
      (mirrorObservation?.at===end && mirrorObservation.rows.some(v=>v.matched));
    if(!trigger && possibleEvent && openingEvent && liveAt!=null && !sample.exitAudit &&
        load.currentMinuteOpen && prices.at(-1)?.openTime===end-QUALITY_MINUTE){
      const open=await load.currentMinuteOpen?.(end);
      if(open!=null&&open>0&&Number.isFinite(open)){
        const decision=await openingEvent(open);
        if(decision && 'exit' in decision){
          trigger=decision.exit;
          prices=[...prices,{openTime:end,open,high:open,low:open,close:open,volume:0,takerBuyVolume:null}];
        }else if(!scope || scope.includes('reduce')) mirrorFill=decision as QualityMirrorFill|undefined;
      }
      else openingEventPending=true;
    }
    let exitBar = trigger ? prices.find(b => b.openTime === trigger.at) : undefined;
    let closed = !!exitBar, finalTime = closed ? exitBar!.openTime : end;
    // 回撤止损盘中触及：按止损价成交；其余按卖出分钟的开盘价
    let stopFill = closed && trigger?.fillPrice != null ? trigger.fillPrice : undefined;
    let finalPrice = closed ? stopFill ?? exitBar!.open : prices.at(-1)!.close;
    let sellStageBoundary=false;
    const additionsBlockedAt=boxAdditionBlockedAt(boxStopStates,prior?.additionsBlockedAt);
    let openingAdditionPreview:QualityResult['openingAdditionPreview'];
    let atrRejected=prior?.atrRejectedAdditions;
    const missedPaperAdditions=[...(prior?.missedPaperAdditions??[])];
    let missedPaperDetails=prior?.missedPaperDetails;
    const noteMissed=(round:number,fill:QualityAdditionFill)=>{
      if(fill.at<since || fill.at>finalTime || missedPaperAdditions.some(m=>m.at===fill.at&&m.round===round))return;
      missedPaperAdditions.push({round,at:fill.at,...(Number.isFinite(fill.quantity)&&fill.quantity>0?{quantity:fill.quantity}:{})});
    };
    let additionFill=prior?.additionFill,additionFills=[...qualityAdditionFills(prior??{})], additionNote: string | undefined, additionVetoes=prior?.additionVetoes,additionReductions=prior?.additionReductions,additionSkips=prior?.additionSkips,additionSkipsFrom=prior?.additionSkipsFrom,impulseTimingAuditFrom=prior?.impulseTimingAuditFrom,additionGuardPlus=prior?.additionGuardPlus;
    const carriedAdditions=prior?.followBasis?.carriedAdditions??0;
    if((!scope || scope.includes('add')) && group.addition?.enabled && ((!additionFill&&!carriedAdditions)||group.addition.quantityMode==='calculator')) {
      const config=group.addition;
      if((event||(scope && live373)||config.positionVersion!==HOLDING_LEDGER_ADDITION_VERSION&&config.quantityMode)&&!isPartialMirror(mirrorFill)){
        additionNote=!group.mirrorTakeProfit?.enabled?'首次加仓须先启用镜像止盈':group.mirrorTakeProfit.sellPct>=100?'镜像止盈卖出 100% 后没有余仓，不能加仓':'等待镜像止盈实际成交后再加仓';
      }else{
        const buildAdditionCandidates=(condition:QualityAdditionRoundRule)=>{
        const candidates: AdditionCandidate[]=[];let unavailable:string|undefined;
        const addCandidate=(snapshot:FishSnapshot,metric:string,direction:'<'|'>',threshold:number,label:string, constraints:string[] = [],preserveCaptureRange=false,inclusive=false,triggerCount?:QualityBuyFilter["triggerCount"])=>{
          const base=qualityMetricPlan(snapshot,metric);
          const plan=base.plan.background ? base.plan : compileFishProgram(base.plan.def,{...base.plan.settings,direction,constraints:constraints.filter(text=>text!==FISH_STATE_HOLD_TEXT).map((text,i)=>({id:'add-'+i,text,enabled:true}))});
          candidates.push({...(triggerCount?{triggerCount}:{}),...(inclusive?{inclusive}:{}),...(preserveCaptureRange&&snapshot.range?{captureRange:snapshot.range}:{}),plan,scale:base.scale,metric,label,direction,threshold,featureId:snapshot.featureId,definitionKey:snapshot.definitionKey});
        };
        if(condition.source==='custom') {
          for(const f of qualityAdditionConditions(condition))addCandidate(f.snapshot,f.metric,f.direction,f.threshold,f.label,[],false,false,f.triggerCount);
        } else if(condition.source==='detector') {
          const detectors=Object.values(sample.readings ?? Object.fromEntries(qualityMembers(sample.source).map(f=>[qualityGroupId(f),f])));
          for(const f of detectors) {
            const direction=f.direction??'>';
            addCandidate(f,'capture',direction,stricterAdditionThreshold(f.threshold,direction,condition.stricterPct),f.featureShort??f.featureName??'原探测算法',f.constraints,true);
          }
          if(!candidates.length) additionNote='没有原探测算法；可选择自定义加仓指标';
        }
        // 「方向」条件（必要不充分）：与时机同一时刻全部满足。自选指标时机沿用「首条触发、其余同时满足」。
        let required=condition.source==='custom'?candidates.splice(1):undefined;
        if(condition.source!=='custom'){const timing=candidates.length;for(const f of qualityAdditionPrerequisites(condition))addCandidate(f.snapshot,f.metric,f.direction,f.threshold,f.label,[],false,false,f.triggerCount);
          // 【用户要求】2026-11-03「方向」里的探测算法：这条信号的原探测算法（或所选的那一个）读数须达到原门槛再提高 x%，与其他方向条件同时满足
          const dp=activeDetectorPrerequisite(condition);
          if(dp){const all=Object.values(sample.readings ?? Object.fromEntries(qualityMembers(sample.source).map(f=>[qualityGroupId(f),f]))),pick=all.filter(f=>!dp.featureId||f.featureId===dp.featureId);
            if(!pick.length)unavailable=dp.featureId?`这条信号没有所选的探测算法，方向条件无法满足，不加仓`:'这条信号没有原探测算法，方向条件无法满足，不加仓';
            const inclusive=revisedBoundaries(group);
            for(const f of pick){
              const direction=f.direction??'>';
              const threshold=inclusive && dp.stricterPct===0 ? f.threshold : stricterAdditionThreshold(f.threshold,direction,dp.stricterPct);
              addCandidate(f,'capture',direction,threshold,`${f.featureShort??f.featureName??'原探测算法'} 探测值`,f.constraints,true,inclusive);
            }
          }
          if(candidates.length>timing)required=candidates.splice(timing);}
        return {candidates,required,...(unavailable?{unavailable}:{}),structure:condition.source==='structure'?condition.structure:undefined,impulsePosition:condition.impulsePosition,impulse1115Position:condition.impulse1115Position,classifiedImpulsePositions:condition.classifiedImpulsePositions,minGainPct:condition.minGainPct,entryBufferAtr:condition.entryBufferAtr,supportOffsetAtr:condition.supportOffsetAtr,entryDistanceAtr:condition.entryDistanceAtr,gainBasis:condition.gainBasis,entryVetoes:condition.entryVetoes,indicatorIncrease:condition.indicatorIncrease};};
        const {candidates,required,unavailable}=buildAdditionCandidates(config),roundRules=config.rounds?.map((r,i)=>({...buildAdditionCandidates(r),...(config.alternativeRounds?.[i]?{alternative:buildAdditionCandidates(config.alternativeRounds[i])}:{})}));
        const additionEnd=closed&&trigger?.fillPrice!=null&&!trigger.atOpen?finalTime+QUALITY_MINUTE:finalTime;
        if(config.quantityMode==='calculator'){
          const strictPaper=!sample.binanceEntry && !!group.paperGap?.return373B;
          const budgetedPaper = strictPaper || !sample.binanceEntry && !!(sample.paperRecovery || sample.paperReserves)
            && (group.paperGap?.additionBudget==='paper-add-shared-v2' ||
              (sample.paperRecovery?.additionPolicy==='paper-add-auto-v1' && !prior?.instantMonitorSwitches?.length));
          const opts:Parameters<typeof findCalculatorAdditions>[0]={
            return373Reader:strictPaper ? sample.return373Reader??null : undefined,
            paperReserves:budgetedPaper ? sample.paperReserves??null : undefined,
            paperBudget:budgetedPaper ? sample.paperRecovery?.additionBudget??null : undefined,
            onlyFilledStages:group.vetoStageMode===ADDITION_FIRST,additionsBlockedAt:sample.exitAudit ? since : additionsBlockedAt,positionVersion:config.positionVersion,candidates,required,unavailable,structure:config.source==='structure'?config.structure:undefined,roundRules,impulsePosition:config.impulsePosition,attackFromRound:config.attackFromRound,maxRounds:qualityAdditionRoundLimit(config),minGainPct:config.minGainPct,entryVetoes:config.entryVetoes,indicatorIncrease:config.indicatorIncrease,entryBufferAtr:config.entryBufferAtr,entryDistanceAtr:config.entryDistanceAtr,gainBasis:config.gainBasis,supportOffsetAtr:config.supportOffsetAtr,row,entry,entryPrice,notional:initialNotional,end:additionEnd,since,prices,previous:additionFills,marginRejected:prior?.marginRejectedAdditions,atrRejected,atrRejectExit:config.atrRejectExit,previousReductions:prior?.additionReductions,preBuyStopSales:prior?.preBuyStopSales,previousVetoes:prior?.additionVetoes,roundExits:config.roundExits,geometricLock:config.geometricLock,kStopVersion:config.kStopVersion,breakevenFloor:config.breakevenFloor,supportReduction:config.supportReduction,mirror:mirrorFill,repeat:config.repeat!==false,vetoes:group.holdingVetoes,initialPayoffRiskPct,pauseAfterAdditionCount,load,signal,
            continuation:config.continuation,
            carriedAdditions,impulse1115Position:config.impulse1115Position,classifiedImpulsePositions:config.classifiedImpulsePositions,liveAt,advantage:group.advantage,readAdvantage,ordinaryExit:closed?{at:finalTime,price:finalPrice,atOpen:trigger?.fillPrice==null||!!trigger.atOpen,mirror:trigger?.cause?.kind==='mirror-take-profit'}:undefined};
          if(double?.version==='a5c-double-total3-v2'||double?.version==='a5c-double-raw4-v3'||double?.version==='a5c-net12-v4')opts.totalThree=true;
          if(double)opts.doubleVeto=(await import('./paperDoubleVeto')).doubleVetoReader(double,row,load,signal,
            sample.binanceEntry ? undefined : group.paperGap?.additionNet55);
          const calculated=await findCalculatorAdditions(opts);
          if(sample.paperRecovery && sample.exitAudit && !sample.binanceEntry){
            try{
              await findCalculatorAdditions({...opts,additionsBlockedAt,liveAt:undefined,observeUnfilled:noteMissed});
            }catch(error){if(signal.aborted)throw error; missedPaperDetails='本段离线加仓时点或数量缺少可核验读数';}
          }
          openingAdditionPreview=calculated.openingPreview;
          atrRejected=calculated.atrRejected;
          additionFills=calculated.fills;additionFill=additionFills[0];if(!additionFills.length&&unavailable)additionNote=unavailable;additionReductions=calculated.reductions;
          additionGuardPlus=calculated.guardPlus??additionGuardPlus;
          additionSkipsFrom=prior?(prior.additionSkipsFrom??since):entry;
          if(liveAt!=null)impulseTimingAuditFrom??=prior?since:entry;
          if(calculated.skipped?.length||prior?.additionSkips?.length){const seen=new Map([...(prior?.additionSkips??[]),...(calculated.skipped??[])].map(v=>[JSON.stringify([v.at,v.round,v.kind,v.label,v.reading,v.support]),v]));additionSkips=[...seen.values()].sort((a,b)=>a.at-b.at);}
          if(calculated.vetoed?.length||prior?.additionVetoes?.length){const seen=new Map([...(prior?.additionVetoes??[]),...(calculated.vetoed??[])].map(v=>[JSON.stringify([v.at,v.round,v.kind,v.label,v.reading]),v]));additionVetoes=[...seen.values()].sort((a,b)=>a.at-b.at);}
          if(calculated.stageBoundary){sellStageBoundary=true;closed=false;finalTime=calculated.stageBoundary.at;finalPrice=calculated.stageBoundary.price;trigger=undefined;exitBar=undefined;stopFill=undefined;}
          if(calculated.stop){const stop=calculated.stop;closed=true;finalTime=stop.at;finalPrice=stop.price;stopFill=stop.price;exitBar=prices.find(b=>b.openTime===stop.at);
            trigger={at:stop.at,reading:stop.cause?(stop.price/stop.support-1)*100:stop.support,fillPrice:stop.price,fillPeak:exitBar!.open,barOpenTime:stop.at,atOpen:stop.atOpen,cause:stop.cause??(stop.confirmCloses?{id:'addition-guard',kind:'addition-support',label:'防守线 K',direction:'<',threshold:stop.support,confirmCloses:stop.confirmCloses,...(stop.guardTimeframe?{guardTimeframe:stop.guardTimeframe}:{})}:{id:'addition-support',kind:'addition-support',label:'加仓支撑线 K',direction:'<=',threshold:stop.support})};
            if(mirrorFill&&(mirrorFill.at>stop.at||mirrorFill.at===stop.at&&(stop.atOpen||!mirrorFill.atOpen)))mirrorFill=undefined;
          }
        }else if (!sample.exitAudit || sample.paperRecovery){
          const opts:Parameters<typeof findQualityAddition>[0]={entryVetoes:config.entryVetoes,candidates,required,row,entry,end:Math.min(additionEnd,additionsBlockedAt??Infinity),...(config.minGainPct!=null?{priceGate:{referencePrice:entryPrice,thresholdPct:config.minGainPct,basis:'real-average'}}:{}),...(prior?.simulatedSkippedThrough ? {after:prior.simulatedSkippedThrough} : {}),...(event&&!config.quantityMode?{after:Math.max(mirrorFill!.at,prior?.simulatedSkippedThrough??0)}:{}),...(config.quantityMode?{after:Math.max(mirrorFill!.at,prior?.simulatedSkippedThrough ?? 0),quantity:config.quantityMode==='entry'?initialNotional/entryPrice*(1-mirrorFill!.fraction):config.quantity}:{notional:config.amountMode==='entry'?initialNotional:config.amountUsdt}),load,signal};
          if(sample.exitAudit){
            try{const hit=await findQualityAddition({...opts,after:Math.max(opts.after??0,since-1)});if(hit)noteMissed(1,hit);}
            catch(error){if(signal.aborted)throw error;missedPaperDetails='本段离线加仓时点或数量缺少可核验读数';}
          }else{additionFill=await findQualityAddition(opts);additionFills=additionFill?[additionFill]:[];}
        }
      }
    }
    let mirrorLossReviews=prior?.mirrorLossReviews;
    if(lossReviewRules.length){
      const review=await reviewMirrorLoss({rules:lossReviewRules,entry:started,end:finalTime,entryPrice,notional:initialNotional,
        additions:sample.binanceEntry?qualityAdditionFills(prior??{}):additionFills,reductions:sample.binanceEntry?prior?.additionReductions:additionReductions,
        mirror:sample.binanceEntry?prior?.mirrorFill:mirrorFill,actual:!!sample.binanceEntry,observeFrom:sample.binanceEntry?Math.max(since,reviewObservedFrom):since,previous:prior?.mirrorLossReviews,readPrice:at=>readReviewPrice(at,prices)});
      mirrorLossReviews=review.states;
      if(!continueAfterMirrorMarker&&review.stop&&(!trigger||review.stop.check.at<trigger.at||review.stop.check.at===trigger.at&&!trigger.atOpen)){
        const at=sample.binanceEntry?Math.max(since,review.stop.check.at):review.stop.check.at;
        trigger=lossTrigger(review.stop.rule,review.stop.check,at);exitBar=prices.find(b=>b.openTime===at);closed=!!exitBar;
        finalTime=at;finalPrice=exitBar?.open??review.stop.check.price;stopFill=undefined;sellStageBoundary=false;
        additionFills=sample.binanceEntry?[...qualityAdditionFills(prior??{})]:additionFills.filter(f=>f.at<at);additionFill=additionFills[0];
        additionReductions=sample.binanceEntry?prior?.additionReductions:additionReductions?.filter(f=>f.at<at);
        mirrorFill=sample.binanceEntry?prior?.mirrorFill:undefined;
        atrRejected=atrRejected?.filter(f=>f.at<at);
        additionVetoes=additionVetoes?.filter(v=>v.at<=at);additionSkips=additionSkips?.filter(v=>v.at<=at);
        if(additionGuardPlus&&additionGuardPlus.at>at)additionGuardPlus=undefined;
      }
    }
    // Live monitoring uses the exchange-confirmed checkpoint and the same fee convention as Return373B.
    const memory=live373 ? {version:'paper-memory-dual-v1',costs:{version:'instant-cost-v1' as const,makerRate:.0005,takerRate:.0005}} : sample.paperRecovery?.memoryExit;
    // A late fill can round the first checkpoint up to a 5m close.
    const filledAt=live373?sample.source.timeMs:sample.paperRecovery?.trade?.at??entry;
    const afterMemory=since===Math.ceil(filledAt/QUALITY_MINUTE)*QUALITY_MINUTE ? filledAt : since;
    let holdingNetPeak=prior?.holdingNetPeak;
    let nextOpenExit: {signal:QualityTrigger; close:number}|undefined;
    const memoryEnd=Math.min(finalTime,(trigger?.at??Infinity)-1);
    if(memory?.version==='paper-memory-dual-v1' && !prior?.instantMonitorSwitches?.length &&
       (live373 || !sample.binanceEntry && sample.source.seatBooks?.length===1 && sample.source.seatBooks[0]==='paper' && !prior?.followBasis) &&
       Math.floor(memoryEnd/300000)>Math.floor(afterMemory/300000)){
      const {closedMemory,firstMemoryExit,memoryNet,STEP}=await import('./paperMemoryExit');
      const {cachedInstantFunding,loadInstantFunding}=await import('./instantFunding');
      const cut=Math.floor(memoryEnd/STEP)*STEP;
      const bars=await load(row,Math.floor(afterMemory/STEP)*STEP-1000*STEP,cut,pricePlan('5m'),signal);
      const readings=closedMemory(bars,cut);
      let funding=cachedInstantFunding(sample.source,filledAt,cut-1);
      if(live373 && readings.some(v=>v.at>afterMemory && v.value < -1) && (!funding||funding.through<cut-1)){
        try{funding=await loadInstantFunding(sample.source,filledAt,cut-1,signal);}
        catch(e){if(signal.aborted)throw e;} // Use the existing cached estimate, never suppress an independent stop.
      }
      const hit=firstMemoryExit(readings,afterMemory,cut,trigger?.at??Infinity,
        (at,price)=>memoryNet({entryAt:filledAt,entryPrice,notional:initialNotional,costs:memory.costs,
          additions:additionFills,reductions:additionReductions,mirror:mirrorFill,funding},at,price));
      if(hit){
        const {at,value,side,net}=hit;
        nextOpenExit={signal:{at,reading:value,atOpen:true,barOpenTime:at-STEP,paperMemory:{side,net}},close:hit.close};
      }
    }
    // Existing exits (including the memory rule) win ties. Reconstruct from
    // the actual first fill when a checkpoint has no saved peak.
    const liveExits=live373 && group.live373?.digest?.version==='digest-1373' ? group.live373.digest.liveExits : undefined;
    const paperExitAllowed=!sample.binanceEntry&&!prior?.followBasis;
    if(liveExits?.net90 || (paperExitAllowed&&group.paperGap?.holdingNetExit==='holding-net-dd90-v1')){
      const {STEP,scanNetPeak,holdingNetRows}=await import('./holdingNetExit');
      const cut=Math.floor(Math.min(memoryEnd,(nextOpenExit?.signal.at??Infinity)-1)/STEP)*STEP;
      if(cut>afterMemory){
        const saved=holdingNetPeak?.entry===filledAt && holdingNetPeak.through<=afterMemory ? holdingNetPeak : undefined;
        const start=Math.floor((saved?.through??filledAt)/STEP)*STEP;
        const bars=await load(row,start-1000*STEP,cut,pricePlan('5m'),signal);
        const {state,hit}=scanNetPeak(holdingNetRows(bars,cut),filledAt,afterMemory,cut,saved);
        holdingNetPeak=state;
        if(hit){
          const {at,value,peak,close}=hit;
          nextOpenExit={signal:{at,reading:value,atOpen:true,barOpenTime:at-STEP,holdingNetExit:{peak,value}},close};
        }
      }
    }
    // The 5% condition includes all 8% hits under the same window and position bound.
    const razorDrop=sample.binanceEntry?liveExits?.price:group.paperGap?.razorB555Exit==='razor-b-5h-5-5-v1'?5:group.paperGap?.razorBExit==='razor-b-5h-8-5-v1'?8:undefined;
    if(razorDrop && (paperExitAllowed||liveExits?.price)){
      // A stop reached inside the next minute must not preempt its opening sale.
      const atOpen=trigger && (trigger.atOpen || trigger.fillPrice==null);
      const through=Math.min(finalTime,atOpen?trigger.at-1:Infinity,(nextOpenExit?.signal.at??Infinity)-1);
      const first=Math.floor(afterMemory/QUALITY_MINUTE)*QUALITY_MINUTE;
      if(first+QUALITY_MINUTE<=through){
        const {firstRazorB,RAZOR_B_BARS}=await import('./razorB');
        const start=first-(RAZOR_B_BARS-1)*QUALITY_MINUTE;
        const history=await load(row,start,since,pp,signal);
        const bars=history.filter(b=>b.openTime>=start&&b.openTime<since).concat(prices);
        const hit=firstRazorB(bars,afterMemory,through,razorDrop);
        if(hit){
          const {at,close,...evidence}=hit;
          nextOpenExit={signal:{at,reading:hit.position,atOpen:true,barOpenTime:at-QUALITY_MINUTE,razorBExit:razorDrop===5?{...evidence,dropPct:5}:evidence},close};
        }
      }
    }
    if(nextOpenExit){
      trigger=nextOpenExit.signal;
      if(liveExits&&(trigger.razorBExit||trigger.holdingNetExit))trigger.liveMarketExit=true;
      const at=trigger.at;
      exitBar=prices.find(b=>b.openTime===at);
      if(!exitBar && at===end && !sample.exitAudit){
        const open=await load.currentMinuteOpen?.(at);
        if(open && open>0 && Number.isFinite(open))exitBar={openTime:at,open,high:open,low:open,close:open,volume:0,takerBuyVolume:null};
      }
      closed=!!exitBar;finalTime=at;finalPrice=exitBar?.open??nextOpenExit.close;
      stopFill=undefined;sellStageBoundary=false;
      additionFills=additionFills.filter(f=>f.at<at);additionFill=additionFills[0];
      additionReductions=additionReductions?.filter(f=>f.at<at);
      if(mirrorFill && (mirrorFill.at>at || mirrorFill.at===at && !(trigger.razorBExit && mirrorFill.atOpen)))mirrorFill=undefined;
      atrRejected=atrRejected?.filter(f=>f.at<at);
      additionVetoes=additionVetoes?.filter(v=>v.at<at);
      additionSkips=additionSkips?.filter(v=>v.at<at);
      if(additionGuardPlus && additionGuardPlus.at>=at)additionGuardPlus=undefined;
      openingAdditionPreview=undefined;
    }
    if(boxStopStateAt)boxStopStates=boxStopStateAt(finalTime);
    let openingImpulseDecision:QualityResult['openingImpulseDecision'];
    if(openingAdditionPreview?.openingFill){
      const {openingFill,...display}=openingAdditionPreview;
      openingAdditionPreview=display;
      if(!closed && !trigger && !sellStageBoundary && openingFill.at===finalTime && openingFill.at===end){
        const blocked=await openingBlock?.(openingFill.price);
        if(blocked)openingAdditionPreview={...display,quantity:undefined,detail:blocked};
        else openingImpulseDecision={version:'binance-impulse-open-v1',fill:openingFill};
      }
    }
    const savedAdditionBlock=boxAdditionBlockedAt(boxStopStates,prior?.additionsBlockedAt);
    if(savedAdditionBlock!=null&&savedAdditionBlock<=finalTime)additionNote='首次箱体断裂已确认，本笔持仓停止后续加仓；第二次独立断裂时终止，其他卖出条件继续生效';
    // New additions may precede a mirror found by the initial price replay.
    // Earlier K exits/stage pauses cannot retain that speculative future sale.
    if(group.addition?.positionVersion===HOLDING_LEDGER_ADDITION_VERSION&&mirrorFill&&(mirrorFill.at>finalTime||mirrorFill.at===finalTime&&!(trigger?.razorBExit&&mirrorFill.atOpen)&&(sellStageBoundary||closed&&trigger?.cause?.kind!=='mirror-take-profit')&&(trigger?.atOpen||!mirrorFill.atOpen)))mirrorFill=undefined;
    const held = prices.filter(b => b.openTime < finalTime);
    // Truncate speculative soft confirmations at the actual earlier addition/K/hard exit.
    const savedAdvantage=advantageChecks.filter(s=>s.at<=finalTime).at(-1)??prior?.advantageState;
    const klines = held.map(b => ({ time: b.openTime, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
    const args = { klines, startMs: since, endMs: finalTime - 1, barMs: QUALITY_MINUTE };
    const priceReturnPct = (finalPrice / entryPrice - 1) * 100;
    const breakdown = mirrorPnlBreakdown(initialNotional, entryPrice, finalPrice, mirrorFill);
    const trackLedger=group.addition?.enabled&&group.addition.positionVersion===HOLDING_LEDGER_ADDITION_VERSION;
    const hasRejectedRound=!!prior?.marginRejectedAdditions?.length||!!atrRejected?.length;
    const guardSales=prior?.preBuyStopSales;
    const sales=guardSales?.length?[...additionReductions??[],...guardSales]:additionReductions;
    const position=additionFills.length||trackLedger||hasRejectedRound||guardSales?.length?additionPosition(initialNotional,entryPrice,finalPrice,closed,additionFills,mirrorFill,sales,entry):undefined;
    const returnPct = position?.returnPct ?? breakdown.returnPct;
    let peakPct = Math.max(prior?.peakPct ?? 0, priceReturnPct);
    for (let i = 0; i < klines.length; i += 5000) peakPct = Math.max(peakPct, computePeakPriceChangePct({ ...args, klines: klines.slice(i, i + 5000), side: 'long', entryPrice }) ?? 0);
    // The exit open itself is observable and belongs to the holding path; the rest of the exit candle does not.
    const previousPeak = entryPrice * (1 + (prior?.peakPct ?? 0) / 100);
    // 止损在卖出分钟盘中成交时，算止损价用到的峰值（这一分钟的开盘或新高）排在持仓路径最后
    const fillPeak = stopFill != null ? trigger!.fillPeak ?? exitBar!.open : 0;
    if (fillPeak) peakPct = Math.max(peakPct, (fillPeak / entryPrice - 1) * 100);
    let peak = previousPeak, exitDrawdown = 0;
    for (const b of held) peak = Math.max(peak, b.high);
    peak = Math.max(peak, fillPeak);
    exitDrawdown = Math.max(0, (peak - finalPrice) / peak * 100);
    const low = held.reduce((minimum, b) => Math.min(minimum, b.low), Math.min(entryPrice * (1 + (prior?.adversePct ?? 0) / 100), finalPrice));
    let vetoDynamic=0;
    if(activeHoldingVetoes(group.holdingVetoes).length) {
      let path={entry:entryPrice,peak:previousPeak,minimum:entryPrice*(1+(prior?.adversePct??0)/100),dynamic:prior?.drawdownPct??0};
      for(const b of held)path=advanceQualityHolding(path,b);
      const top=Math.max(path.peak,finalPrice,fillPeak);
      vetoDynamic=Math.max(path.dynamic,0,(top-finalPrice)/top*100);
    }
    let vetoPath:import('./qualityVeto').QualityHoldingPath|undefined;
    if(trackVetoPath){vetoPath=prior?.vetoPath??{entry:entryPrice,peak:previousPeak,minimum:entryPrice*(1+(prior?.adversePct??0)/100),dynamic:prior?.drawdownPct??0};for(const b of held)vetoPath=advanceQualityHolding(vetoPath,b);vetoPath=advanceQualityHolding({...vetoPath,peak:Math.max(vetoPath.peak,fillPeak)},{openTime:finalTime,open:finalPrice,high:finalPrice,low:finalPrice,close:finalPrice,volume:0,takerBuyVolume:0});}
    const drawdownBars = prior ? [{ time: since - QUALITY_MINUTE, open: previousPeak, high: previousPeak, low: previousPeak, close: previousPeak, volume: 0 }, ...klines] : klines;
    return { ...base,...compassTracker.snapshot(finalTime),...counts.snapshot(finalTime),...crossings.snapshot(finalTime),...(sample.paperRecovery?{paperRecovery:sample.exitAudit&&sample.mirrorLiveAt?{...sample.paperRecovery,resumedAt:sample.mirrorLiveAt}:sample.paperRecovery,...(missedPaperAdditions.length?{missedPaperAdditions}:{}),...(missedPaperDetails?{missedPaperDetails}:{})}:{}),...(prior?.simulatedSkippedThrough ? {simulatedSkippedThrough:prior.simulatedSkippedThrough} : {}),...(isSelectedL0(group.payoffRiskVersion)?{selectedL0Pct:initialPayoffRiskPct??null}:{}),...(initialPayoffRiskPct!==undefined && (group.payoffRiskVersion===DBL5_PAYOFF_RISK_VERSION) ? {initialDbl5RiskPct:initialPayoffRiskPct}:{}),...(mirrorLossReviews?{mirrorLossReviews}:{}),...(savedAdditionBlock!=null&&savedAdditionBlock<=finalTime?{additionsBlockedAt:savedAdditionBlock}:{}),...(boxStopStates?{boxStopStates}:{}),...(vetoPath?{vetoPath}:{}),...(additionVetoes?.length?{additionVetoes}:{}),...(additionSkips?.length?{additionSkips}:{}),...(additionSkipsFrom!=null?{additionSkipsFrom}:{}),...(impulseTimingAuditFrom!=null?{impulseTimingAuditFrom}:{}),...(additionReductions?.length&&(additionFills.length||hasRejectedRound)?{additionReductions}:{}),...(sellStageBoundary?{sellStageBoundary:true}:{}), status: closed ? 'closed' : 'open', entryTime: entry, entryPrice, endTime: finalTime, endPrice: finalPrice,
      ...(openingImpulseDecision?{openingImpulseDecision}:{}),
      ...(!closed&&!trigger&&openingAdditionPreview?.at===finalTime?{openingAdditionPreview}:{}),
      ...(additionGuardPlus&&additionGuardPlus.at<=finalTime?{additionGuardPlus}:{}),
      ...(openingEventPending && !trigger && !closed ? {openingEventPending:true as const}:{}),
      ...(mirrorObservation&&!mirrorFill&&!closed?{mirrorObservation}:{}),
      ...(mirrorMissed && !mirrorFill && !closed ? {mirrorMissed} : {}),
      ...(mirrorFill ? {mirrorFill,remainingFraction:closed?0:1-mirrorFill.fraction,mirrorRealizedPnl:breakdown.mirrorPnl,remainingPnl:breakdown.remainingPnl,initialNotional,realizedPnl:breakdown.mirrorPnl+(closed?breakdown.remainingPnl:0)} : {}),
      ...(position&&(additionFill||trackLedger||hasRejectedRound||guardSales?.length) ? {additionFill,...(group.addition?.quantityMode==='calculator'||prior?.instantMonitorSwitches?{additionFills}:{}),totalInvested:position.totalInvested,averageEntryPrice:position.averageEntryPrice,remainingQuantity:position.remainingQuantity,remainingCost:position.remainingCost,
        initialNotional,mirrorRealizedPnl:position.mirrorPnl,remainingPnl:group.addition?.positionVersion===HOLDING_LEDGER_ADDITION_VERSION?position.remainingPnl+position.reductionPnl:position.remainingPnl,realizedPnl:position.realizedPnl,
        remainingFraction:closed?0:position.remainingQuantity/position.totalQuantity} : {}),
      ...(additionNote?{additionNote}:{}),...(savedAdvantage?{advantageState:savedAdvantage}:{}),
      ...(group.positionManagement || prior?.instantMonitorSwitches ? { initialNotional } : {}),
      ...(prior?.instantMonitorSwitches ? { instantMonitorSwitches: prior.instantMonitorSwitches } : {}),
      ...(atrRejected?.length?{atrRejectedAdditions:atrRejected}:{}),
      ...(prior?.marginRejectedAdditions?.length?{marginRejectedAdditions:prior.marginRejectedAdditions}:{}),
      ...(guardSales?.length ? {preBuyStopSales:guardSales} : {}),
      ...(prior?.followBasis ? { followBasis: prior.followBasis } : {}),
      returnPct, pnl: position?.totalPnl ?? breakdown.totalPnl, peakPct, adversePct: (low / entryPrice - 1) * 100,
      drawdownPct: Math.max(prior?.drawdownPct ?? 0, exitDrawdown, vetoDynamic, computeHoldingDynamicMaxDrawdownPct({ ...args, klines: drawdownBars, startMs: prior ? since - QUALITY_MINUTE : since }) ?? 0), uncapturedPct: peakPct - returnPct,
      heldHours: (finalTime - entry) / 3_600_000, complete: !sellStageBoundary&&(closed || end >= limit && !trigger),
      exitReading: closed ? trigger!.reading : undefined,
      ...(holdingNetPeak?{holdingNetPeak}:{}),
      pendingExit: !closed ? trigger : undefined,
      exitSnapshot: trigger?.barOpenTime != null ? {...(trigger.razorBExit?{razorBExit:trigger.razorBExit}:{}),...(trigger.downCross?{downCross:trigger.downCross}:{}),...(trigger.flowExit?{flowExit:trigger.flowExit}:{}),barOpenTime:trigger.barOpenTime,observedAt:trigger.at,previous:trigger.previous,cause:trigger.cause,atOpen:trigger.atOpen,...(trigger.stage ? { stage: trigger.stage } : {}),...(trigger.advantage?{advantage:trigger.advantage}:{})} : undefined,
      reason: trigger?.razorBExit ? '卖出 · 5 小时高点回撤 '+trigger.razorBExit.drop+'% ＞ '+(trigger.razorBExit.dropPct??8)+'%，区间位置 '+trigger.razorBExit.position+'% ＜ 5%，'+(trigger.liveMarketExit?'实盘请求全平':closed?'次开全平':'等待次开价全平') : trigger?.holdingNetExit ? `5 分钟普通 12 小时净累积从持仓正峰 ${trigger.holdingNetExit.peak} 回落至 ${trigger.reading}，回撤 ≥ 90%，${trigger.liveMarketExit?'实盘请求全平':closed?'次开全平':'等待次开价全平'}` : trigger?.paperMemory ? `5 分钟量能充沛度·记忆原值 ${trigger.reading} 低于 ${trigger.paperMemory.side==='净亏'?'-1':'-10'}，整笔${trigger.paperMemory.side}（预估净额 ${trigger.paperMemory.net} U），${closed?'次开全平':'等待次开价全平'}` : trigger?.downCross ? (trigger.stage==='after'?'组合后段 · ':trigger.stage==='before'?'组合前段 · ':'')+
        sellThresholdText({direction:'<',threshold:trigger.downCross.threshold,downCross:trigger.downCross.rule})+
        '，第 '+trigger.downCross.hits+(trigger.downCross.rule.version===SELL_DURATION_VERSION?' 次持续达标（':' 次穿越（')+trigger.downCross.start.reading+' → '+trigger.downCross.end.reading+'）'+
        (trigger.advantage?'，优势分级 '+trigger.advantage.observation.grade+' 已确认 '+trigger.advantage.count+' 根':'')+
        (closed?'，按下一分钟开盘价卖出':'，等待下一分钟开盘数据') : trigger?.flowExit ? trigger.flowExit.metric.toUpperCase()+' 5 分钟收盘由强转弱（> avg₂ → ≤ avg₂），'+(closed?'按下一分钟开盘价卖出全部余仓':'等待下一分钟开盘价') : closed&&trigger?.advantage?`优势分级 ${trigger.advantage.observation.grade}：原软退出连续 ${trigger.advantage.count} 根已完成 1 分钟读数确认（要求 ${trigger.advantage.required} 根），下一分钟开盘卖出`:closed&&trigger?.cause?.geometricLock?`保住有效涨幅：几何仓位 ${trigger.cause.geometricLock.multiple.toFixed(2)} > ${trigger.cause.geometricLock.threshold}，止损从 Kₘ ${+trigger.cause.geometricLock.k.toPrecision(8)} 上移到 ${+trigger.cause.geometricLock.line.toPrecision(8)}（＋${trigger.cause.geometricLock.pct}% × 首次开仓价）；${trigger.atOpen?'开盘跳空越线，按开盘价卖出':'盘中触线，按该价卖出全部持仓'}`:closed&&trigger?.cause?.payoffBasis?`盈亏比止盈：整笔盈亏 ${trigger.cause.payoffBasis.pnl.toFixed(2)} ÷ L₀ ${+trigger.cause.payoffBasis.l0.toPrecision(8)}（初始仓位 × ${trigger.cause.payoffBasis.l0Pct}%）≥ ${trigger.cause.threshold}R；${trigger.atOpen?'开盘跳过目标价，按开盘价':`盘中触及 ${+trigger.cause.payoffBasis.targetPrice.toPrecision(8)}，按目标价`}卖出全部持仓`:closed&&trigger?.cause?.supportDrops?`K 连续下移 ${trigger.cause.supportDrops.count} 次全仓卖出：支撑下移到 ${trigger.cause.supportDrops.support}，K ${trigger.cause.supportDrops.previousK} → ${trigger.cause.supportDrops.newK}；下一分钟开盘价卖出全部持仓`:closed&&trigger?.cause?.kind==='addition-geometric-profit'?`加仓止盈：几何仓位 ${trigger.cause.additionBasis!.geometricMultiple.toPrecision(8)}× ≥ ${trigger.cause.geometricMultiple}×，价格 ${finalPrice.toPrecision(8)} ≥ 均衡价 K ${trigger.cause.additionBasis!.equilibriumPrice.toPrecision(8)} ×（1＋${trigger.cause.threshold}%）；${trigger.atOpen?'开盘达标，按开盘价':'盘中触价，按目标价'}卖出全部余仓与加仓`:closed&&trigger?.cause?.id==='addition-profit-floor'?`上移保本底线 F ${trigger.cause.threshold}，${trigger.atOpen?'开盘触线或越线，按开盘价':'盘中触及 F，按 F'}卖出全部持仓（按 K 定量）`:closed&&trigger?.cause?.id==='addition-floor'?`保本底线 F 止损：${trigger.cause.threshold}；${trigger.atOpen?'开盘跳空越过 F，按开盘价':'盘中触及 F，按 F'}卖出全部持仓（加仓量按 F 算，整笔保本）`:closed&&trigger?.cause?.kind==='addition-support'&&trigger.cause.confirmCloses?`防守线 K 止损：${trigger.cause.threshold}；${trigger.cause.guardTimeframe==='1h'?'1 小时':'5 分钟'}收盘连续 ${trigger.cause.confirmCloses} 根低于 K，下一分钟开盘卖出`:closed&&trigger?.cause?.kind==='addition-support'?`加仓支撑线 K 止损：${trigger.cause.threshold}；${trigger.atOpen?'开盘跳空越线，按开盘价卖出':'盘中触线，按支撑价卖出'}`:closed && trigger?.cause?.kind === 'mirror-take-profit' ? '镜像止盈：全部币数已按止盈价卖出' : closed && !trigger?.cause && trigger?.stage && group.combo ? (trigger.stage === 'after'
        ? `组合卖出：涨幅已达 ${group.combo.switchPct}%，按 ${group.combo.after.label} ${group.combo.after.rule.direction} ${group.combo.after.rule.threshold} 盘中复原达标，下一分钟开盘卖出`
        : `组合卖出：涨幅未达 ${group.combo.switchPct}%，按 ${group.combo.beforeLabel} ${group.rule!.direction} ${group.rule!.threshold} 盘中复原达标，下一分钟开盘卖出`)
        : closed && trigger?.cause?.kind === 'sell-static-drawdown' ? `卖出算法${trigger.stage === 'before' ? '前段' : trigger.stage === 'after' ? '后段' : ''}：${trigger.cause.label} ≥ ${trigger.cause.threshold}%；${trigger.atOpen ? '开盘跳空越线，按开盘价' : '盘中触及止损价，按止损价'}卖出全部余仓`
        : closed && trigger?.cause?.boxBreakEvidence?.version===BOX_SECOND_EXIT_VERSION ? '持仓期间第二次箱体断裂已确认（两次独立防守线红叉），按下一分钟开盘价卖出全部持仓；本条件未在首次断裂时停止加仓'
        : closed && trigger?.cause?.boxBreakEvidence?.version===BOX_SECOND_BREAK_VERSION ? '第二次箱体断裂已确认（两次独立防守线红叉），按下一分钟开盘价卖出全部持仓；第一次断裂后已停止加仓'
        : closed && trigger?.cause?.boxBreakEvidence ? `一票否决：${trigger.cause.boxBreakEvidence.event==='darvas_5m_guard_broken'?'DBL-5-5mins':trigger.cause.label.split(' ')[0]} 防守线断裂（红叉已确认），按下一分钟开盘价卖出全部持仓`
        : trigger?.cause?.kind===MIRROR_LOSS_REVIEW_KIND ? `定时检查（持仓 ${((trigger.cause.mirrorLossReview!.at-started)/3_600_000).toFixed(1)} 小时）：未镜像且整笔账面盈亏 ${trigger.cause.mirrorLossReview!.pnl.toFixed(2)} U；${closed?'已按检查时点首个可用成交价清仓':'立即发出市价清仓指令，模拟成交等待下一分钟价格'}`
        : trigger?.cause?.kind===MIRROR_DEADLINE_KIND ? `持仓达到 ${trigger.cause.threshold} 小时，尚未实现镜像平衡减仓；${closed?'按到期时点的首个可用成交价清仓':'立即发出市价清仓指令，模拟成交等待下一分钟价格'}`
        : closed && trigger?.cause ? `一票否决：${trigger.cause.label} ${holdingThresholdText(trigger.cause)}${['indicator','box-stop'].includes(trigger.cause.kind)?'':'%'}；${trigger.atOpen?'开盘跳空越线，按当分钟开盘价卖出':stopFill != null?'盘中触及止损价，按止损价卖出':'按下一分钟开盘价卖出'}` : closed ? group.execution === 'intrabar-1m' ? '盘中指标按已完成分钟复原，首次达标时按下一分钟开盘价卖出' : '指标收盘确认，下一分钟开盘卖出' : trigger ? '指标已触发，等待下一分钟开盘数据' : end < limit ? mirrorFill ? `镜像止盈已卖出初始币数 ${mirrorFill.fraction * 100}%，剩余 ${(1 - mirrorFill.fraction) * 100}% 持有中` : '持有中' : '观察期结束仍持有，记录期末浮盈' };
  } catch (error) {
    abort(signal);
    return { ...base, status: 'error', reason: error instanceof Error ? error.message : '行情读取失败' };
  }
}
export async function evaluateQualitySampleWithMarketRepair(sample: QualitySample, group: QualityGroup, hours: number, now: number,
  load: FishReconstructionLoader, signal: AbortSignal, previous?: QualityResult, initialNotional=qualityPositionSize(group).notional, liveAt?:number,continueAfterMirrorMarker=false): Promise<QualityResult> {
  const evaluate = (reader: FishReconstructionLoader, prior?: QualityResult) =>
    evaluateQualitySample(sample, group, hours, now, reader, signal, prior, initialNotional, liveAt, continueAfterMirrorMarker);
  const archived = !sample.binanceEntry && liveAt == null && (sample.source.exchange ?? 'binance') === 'binance' && sample.source.market !== 'us_stock'
    ? archivedBoxMarketRepair(load, sample.source.symbol) : undefined;
  if (archived && previous?.boxMarketRepair === ARCHIVED_BOX_TICK_VERSION) {
    return { ...await evaluate(archived, previous), boxMarketRepair: ARCHIVED_BOX_TICK_VERSION };
  }
  const repair = qualityBoxMarketRepair(load, sample.source.symbol);
  const resumeRepair = repair && previous?.boxMarketRepair === repair.version;
  const original = resumeRepair
    ? { ...await evaluate(repair.load, previous), boxMarketRepair: repair.version }
    : await evaluate(load, previous);
  const eligible = (r: QualityResult) => r.status === 'error' && (isBoxStopDataError(r.reason) || r.reason === BOX_ADDITION_INVALID_DATA);
  if (!eligible(original)) return original;
  if (repair && !resumeRepair && (isBoxStopDataError(original.reason) || repair.load.boxAdditionMarketLoad)) {
    const recovered = await evaluate(repair.load, sample.binanceEntry || sample.exitAudit || sample.paperRecovery ? previous : undefined);
    if (recovered.status === 'open' || recovered.status === 'closed') return { ...recovered, boxMarketRepair: repair.version };
    if (!eligible(recovered)) return recovered;
  }
  if (!archived) return original;
  const recovered = await evaluate(archived);
  return recovered.status === 'open' || recovered.status === 'closed'
    ? { ...recovered, boxMarketRepair: ARCHIVED_BOX_TICK_VERSION } : recovered;
}

export interface QualityProgress { done: number; total: number; current: string; waitingUntil?: number; matched?: number }
/** 持仓监测同时计算的行数：取数是瓶颈（逐个等交易所返回），并行能把等待叠起来；请求总量仍由限频预算控制。 */
export const QUALITY_CONCURRENCY = 4, QUALITY_CONCURRENCY_MAX = 8;
export interface QualityRunTiming { sampleId: string; groupId: string; symbol: string; ms: number }
export interface QualityRunOptions {
  parallelUniverse?: {
    additionCount: number;
    unmarkedOnly?: boolean;
    onAttempt: (attempt: import('./parallelUniverse').ParallelAttempt) => Promise<void>;
  };
  /** A finite offline series ends at its last available candle rather than at wall-clock time. */
  marketEnd?: (symbol: string) => Promise<number>;
  marketStart?: (symbol: string) => Promise<number | undefined>;
  preEntry?: import('./preEntryMonitor').PreEntryRun;
  /** 同时计算的行数（默认 QUALITY_CONCURRENCY）。 */
  concurrency?: number;
  /** 每笔评估的用时（调试与耗时统计用）。 */
  onTiming?: (t: QualityRunTiming) => void;
  study: FishQualityStudy; signal: AbortSignal; onProgress: (p: QualityProgress) => void; onResult: (r: QualityResult) => void;
  /** Filter modes reuse saved trades; restart replays selected sell experiments from entry, including completed results. */
  mode?: 'filter' | 'filter-only' | 'restart';
  /** Independent UI tasks; filtering never evaluates exits. Legacy callers retain automatic filter-only behavior. */
  task?: 'filter' | 'monitor' | 'post-exit' | 'entry' | 'pre-entry' | 'signal-values';
  signalReadingBatches?: readonly import('./qualitySignalReadings').QualitySignalReadingBatch[];
  onSignalReading?: (reading: QualityFilterReading) => void;
  entryTargets?: readonly import('./qualityEntry').QualityEntryTarget[];
  onEntryReading?: (r: import('./qualityEntry').QualityEntryReading) => void;
  postExitTargets?: readonly import('./qualityPostExit').QualityPostExitTarget[];
  onPostExitReading?: (r: import('./qualityPostExit').QualityPostExitReading) => void;
  /** 当前界面上的行顺序（看得见的在前）。每算完一条都重新读取，换筛选 / 排序 / 滚动后先算新露出来的行。 */
  priority?: () => readonly string[];
  /** 买入过滤的读数（每行每个条件算一次）。 */
  onFilterReading?: (r: QualityFilterReading) => void;
}
/** A threshold/direction/toggle edit with cached readings and trades needs no runner or market requests. */
export function qualityFilterNeedsData(study: FishQualityStudy, mode: 'filter' | 'filter-only'): boolean {
  if (study.independentFilters && mode === 'filter-only') {
    const readings = new Map((study.filterReadings ?? []).filter(r=>!r.error && Number.isFinite(r.value)).map(r=>[r.key,r]));
    return qualityRunSamples(study).some(row=>activeStandaloneBuyFilters(study).some(f=>!readings.has(qualityFilterReadingKey(row,f))));
  }
  const filtersOnly = onlyQualityFilters(study);
  const readings = new Map((study.filterReadings ?? []).map(r => [r.key, r]));
  const results = new Set(study.results.filter(r => !r.entryRejected).map(r => r.key));
  for (const row of qualityMonitorRunSamples(study)) for (const plan of study.sellPlans ?? []) {
    if (activeBuyFilters(study, plan).some(f => !readings.has(qualityFilterReadingKey(row, f)))) return true;
    const state = qualityFilterStatus(study, row, plan, readings).state;
    if (mode === 'filter' && !filtersOnly && (state === 'none' || state === 'pass' || plan.id === study.selectedSellId) && !results.has(qualityResultKey(row, plan, study.observeHours))) return true;
  }
  return false;
}
export async function collectFishQuality(options: QualityRunOptions, load: FishReconstructionLoader, now: number): Promise<void> {
  if (options.task === 'signal-values') {
    const {collectQualitySignalReadings} = await import('./qualitySignalReadings');
    await collectQualitySignalReadings(options,load,now);
    return;
  }
  if (options.task === 'pre-entry') {
    if (!options.preEntry) throw new Error('缺少买前监测任务');
    const { collectPreEntryMonitor } = await import('./preEntryMonitor');
    await collectPreEntryMonitor(options.preEntry, load, now, options.signal, options.onProgress, { start: options.marketStart, end: options.marketEnd });
    return;
  }
  if(options.task==='entry'){const {collectQualityEntry}=await import('./qualityEntry');await collectQualityEntry(options.entryTargets??[],load,now,options.signal,r=>options.onEntryReading?.(r),options.onProgress);return;}
  if(options.task==='post-exit'){const {collectQualityPostExit}=await import('./qualityPostExit');await collectQualityPostExit(options.postExitTargets??[],load,now,options.signal,r=>options.onPostExitReading?.(r),options.onProgress,options.study.postExitReadings);return;}
  if (options.study.independentFilters && (options.task === 'filter' || options.mode === 'filter-only' || options.task !== 'monitor' && onlyQualityFilters(options.study))) {
    if (options.study.turingStaticSettings?.active) {
      const { validateTuringStaticFilterPlan } = await import('./qualityStaticFilterPlan');
      validateTuringStaticFilterPlan(options.study.turingStaticSettings.plan);
    }
    const {study,signal} = options, filters = activeStandaloneBuyFilters(study);
    const rows = new Map(qualityRunSamples(study).map(row => [row.id,row]));
    const total = rows.size, readings = new Map((study.filterReadings ?? []).filter(r => !r.error && Number.isFinite(r.value)).map(r=>[r.key,r]));
    let done = 0, matched = 0;
    while (rows.size) {
      abort(signal);
      const id = options.priority?.().find(id=>rows.has(id)) ?? rows.keys().next().value!;
      const row = rows.get(id)!; rows.delete(id);
      options.onProgress({done,total,matched,current:row.source.symbol});
      for (const f of filters) {
        const key = qualityFilterReadingKey(row,f);
        if (readings.has(key)) continue;
        const reading = await evaluateQualityFilter(row,f,now,load,signal,options.marketStart);
        abort(signal); readings.set(key,reading); options.onFilterReading?.(reading);
      }
      if (filterStatusForConditions(row, filters, readings).state === 'pass') matched++;
      done++;
      await fishDelay(0, signal);
    }
    options.onProgress({done,total,matched,current:''}); return;
  }
  // A directory copy can re-key a historical result. A rejection is never a reusable fill.
  const { study, signal } = options, previous = new Map<string, QualityResult>(options.mode === 'restart' ? [] : study.results.filter(r => !r.entryRejected).map(r => [r.key, r]));
  const filtersOnly = options.task === 'filter' || options.task !== 'monitor' && onlyQualityFilters(study);
  // 【用户要求】2026-11-02 版本保护：方案冻结的算法版本与当前代码不符时不运行，免得悄悄换成另一版逻辑
  if (study.sellPlans && !filtersOnly) {
    const {planVersionChanges,planVersionChangeText} = await import('./qualityPlanVersions');
    for (const g of qualityRunGroups(study)) { const changes = planVersionChanges(g); if (changes.length) throw new Error(`「${g.label}」保存时冻结的算法版本与当前代码不同，已停止运行：${planVersionChangeText(changes)}。如确认改用新版本，请在条件设置里重新保存这套方案。`); }
  }
  const explicitEntry = !filtersOnly && !!study.monitorTimeBasis;
  const rows = explicitEntry ? qualityMonitorRunSamples(study) : study.sellPlans ? qualityRunSamples(study) : study.samples;
  const parallel = options.parallelUniverse;
  const parallelEngine = parallel ? await import('./parallelUniverse') : undefined;
  const originalCandidates = parallel ? new Map(rows.map(row => [row.id, row])) : undefined;
  const tasks = study.sellPlans
    ? rows.flatMap(s => qualityRunGroups(study).map(g => ({ s, g })))
    : rows.flatMap(s => s.groups.map(id => ({ s, g: study.groups.find(g => g.id === id)! }))).filter(v => v.g);
  if (!explicitEntry && (!study.independentFilters || !filtersOnly)) {
    for (const task of tasks) task.s = qualityMonitoringSample(task.s);
  }
  // 【用户要求】2026-10-26「运行完的币种，结果要立即显示出来」：按界面顺序挑下一行，同一行的几条卖出规则连着算完
  const pending = new Map<string, { s: QualitySample; g: QualityGroup }[]>();
  for (const task of tasks) { const list = pending.get(task.s.id); if (list) list.push(task); else pending.set(task.s.id, [task]); }
  const next = () => {
    for (const id of options.priority?.() ?? []) { const list = pending.get(id); if (list) { pending.delete(id); return list; } }
    const first = pending.entries().next();
    if (first.done) return undefined;
    pending.delete(first.value[0]); return first.value[1];
  };
  // 买入过滤（每套卖出方案各自一套）：先读买入时刻的指标，这套方案下不满足（或缺数据）的行不再按它评估卖出；之后放宽门槛会补算
  const readings = new Map((study.filterReadings ?? []).filter(r => options.mode !== 'restart' || !r.error && Number.isFinite(r.value)).map(r => [r.key, r]));
  const passes = async (row: QualitySample, plan: QualityGroup) => {
    const filters = study.sellPlans ? activeBuyFilters(study, plan) : [];
    if (!filters.length) return true;
    for (const f of filters) {
      const key = qualityFilterReadingKey(row, f);
      if (!readings.has(key)) { abort(signal); const r = await evaluateQualityFilter(row, f, now, load, signal); readings.set(key, r); options.onFilterReading?.(r); }
    }
    const state = filterStatusForConditions(row, filters, readings).state;
    return state === 'none' || state === 'pass';
  };
  let done = 0, failure: unknown;
  // 【用户要求】2026-11-01「持仓监测批量运行好慢」：实测 3 笔 19 秒里 74% 在逐个等币安返回 K 线（每次约 0.3 秒，一次只发一个）。
  // 改为同时算几行（同一行的几套卖出方案仍连着算，共用刚取到的 K 线）；请求总量仍受同一个限频预算约束。
  const worker = async () => {
    for (let batch = failure === undefined ? next() : undefined; batch; batch = failure === undefined ? next() : undefined) {
      // 买入过滤只作用于比较卖出：没买入的行仍按「比较探测」固定的那套卖出方案评估
      const kept: typeof batch = [];
      for (const task of batch) {
        const bought = await passes(task.s, task.g);
        if (task.g.id === study.selectedSellId || bought) {
          kept.push(task);
        } else if (parallel && parallelEngine) {
          abort(signal);
          const { s, g } = task;
          const skipped: QualityResult = {
            key: qualityResultKey(s, g, study.observeHours), sampleId: s.id, groupId: g.id,
            evaluatedAt: now, status: 'waiting', reason: '买入条件未通过或缺少读数',
          };
          await parallel.onAttempt({
            version: parallelEngine.PARALLEL_UNIVERSE_VERSION, id: crypto.randomUUID(),
            candidate: originalCandidates?.get(s.id) ?? s, plan: g, observeHours: study.observeHours,
            unmarkedOnly: parallel.unmarkedOnly, additionCount: parallel.additionCount, baseline: skipped, simulation: skipped,
          });
        }
      }
      if (kept.length < batch.length) { done += batch.length - kept.length; options.onProgress({ done, total: tasks.length, current: '' }); }
      batch = kept; if (!batch.length) continue;
      for (const { s, g } of batch) {
        abort(signal);
        options.onProgress({ done, total: tasks.length, current: `${s.source.symbol} · ${g.label}` });
        const cached = previous.get(qualityResultKey(s, g, study.observeHours));
        if (filtersOnly || options.mode === 'filter-only' || options.mode === 'filter' && cached) { done++; continue; }
        const finished = cached?.complete || cached?.status === 'closed' && Number.isFinite(cached.returnPct);
        if (!finished && !(!hasQualityExit(g) && cached?.status === 'waiting' && cached.entryPrice! > 0)) {
          // 【用户要求】2026-11-03 旧模板复原：标了旧引擎的方案交给冻结的 10-31 引擎
          const t = performance.now();
          // The loader reports availability errors on the affected row, rather than ending the whole batch.
          const marketEnd = await options.marketEnd?.(s.source.symbol).catch(() => now) ?? now;
          let result: QualityResult;
          try {
            if (s.monitorEntry?.error) throw new Error(s.monitorEntry.error);
            // Batch 5m transport per trade; every engine still receives its exact closed prefix.
            const tradeLoad = preEntryWindowLoader(load, marketEnd);
            const initializedLoad = g.initialization ? withTuringInitialization(tradeLoad, s.source.symbol, await options.marketStart?.(s.source.symbol) ?? NaN) : tradeLoad;
            if (options.parallelUniverse) {
              if (s.binanceEntry) throw Error('平行宇宙仅接受模拟候选');
              if (isLegacyQualityPlan(g)) throw Error('此冻结旧版方案不支持镜像前标记');
              const { replayParallelCandidate, PARALLEL_UNIVERSE_VERSION } = await import('./parallelUniverse');
              const attempt = await replayParallelCandidate(s.source.symbol, options.parallelUniverse.additionCount,
                continueAfterMirrorMarker => evaluateQualitySampleWithMarketRepair(s, g, study.observeHours, marketEnd, initializedLoad, signal, undefined, undefined, undefined, continueAfterMirrorMarker), options.parallelUniverse.unmarkedOnly);
              abort(signal);
              await options.parallelUniverse.onAttempt({ ...attempt, version: PARALLEL_UNIVERSE_VERSION,
                id: crypto.randomUUID(), candidate: originalCandidates?.get(s.id) ?? s, plan: g, observeHours: study.observeHours,
                additionCount: options.parallelUniverse.additionCount, unmarkedOnly: options.parallelUniverse.unmarkedOnly });
              result = attempt.simulation;
            } else if (isLegacyQualityPlan(g)) {
              result = await evaluateLegacyQualitySample(s, g, study.observeHours, marketEnd, tradeLoad, signal, qualityResultKey(s, g, study.observeHours));
            } else {
              result = await evaluateQualitySampleWithMarketRepair(s, g, study.observeHours, marketEnd, initializedLoad, signal, cached);
            }
            if (initializedLoad.turingInitialization) result = {...result, initialization: initializedLoad.turingInitialization};
          } catch (cause) {
            abort(signal);
            if (options.parallelUniverse) throw cause;
            result = {key:qualityResultKey(s,g,study.observeHours),sampleId:s.id,groupId:g.id,evaluatedAt:now,status:'error',reason:cause instanceof Error?cause.message:'行情初始化失败'};
          }
          options.onTiming?.({ sampleId: s.id, groupId: g.id, symbol: s.source.symbol, ms: performance.now() - t });
          options.onResult(marketEnd === now ? result : { ...result, evaluatedAt: now });
        }
        done++;
        await fishDelay(0, signal);
      }
    }
  };
  const lanes = Math.max(1, Math.min(QUALITY_CONCURRENCY_MAX, Math.floor(options.concurrency ?? QUALITY_CONCURRENCY)));
  await Promise.all(Array.from({ length: lanes }, () => worker().catch(error => { failure ??= error; })));
  if (failure !== undefined) throw failure;
  options.onProgress({ done, total: tasks.length, current: '' });
}
export function qualityGroupSummary(study: FishQualityStudy, group: QualityGroup) {
  const samples = study.samples.filter(s => s.groups.includes(group.id));
  const keys = new Set(samples.map(s => qualityResultKey(s, group, study.observeHours, qualityRowMonitorTimeBasis(study, s))));
  const results = study.results.filter(r => keys.has(r.key));
  const valid = results.filter(r => r.status === 'open' || r.status === 'closed'), closed = valid.filter(r => r.status === 'closed');
  const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  return { total: samples.length, valid: valid.length, closed: closed.length, open: valid.length - closed.length + results.filter(r => r.status === 'waiting' && r.entryPrice! > 0).length,
    failed: results.filter(r => r.status === 'error').length, pending: samples.length - results.length + results.filter(r => r.status === 'waiting' && !r.entryRejected).length,
    averageReturn: mean(valid.map(r => r.returnPct!)), averagePeak: mean(valid.map(r => r.peakPct!)),
    pnl: valid.reduce((a, r) => a + r.pnl!, 0), closedWinRate: closed.length ? closed.filter(r => r.pnl! > 0).length / closed.length * 100 : null };
}
