import {shortFishHash} from './algorithm';
import { wantsMirrorI15, wantsEventMirror, wantsFeeMirror } from './usdtLiveCompatibility';
import { instantMonitorSize } from './instantMonitorExecution';
import { instantPositionInput } from './instantCampaign';
import { qualityAdditionFills, type QualityAdditionFill } from './qualityAddition';
import type { FishCdaTracking, ScreenedFishAdmission } from '@/hooks/useFishCdaTracking';
import type { QualityGroup, QualityResult } from './quality';
import { INSTANT_TEMPLATE_MONITOR, instantMonitorTemplateIssue } from './instantMonitorSettings';
import { isLegacyQualityPlan } from './qualityLegacyEngine';
import { legacyLiveEntryVersion, liveEntryConfirmationValidFor, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5, validUsdtLiveEntry, type UsdtLiveEntry } from './usdtLiveEntry';
import { liveEntryVersionOf } from './usdtLiveEntryV2';
import type { UsdtFrozenMonitor } from './usdtFrozenMonitor';

export type UsdtFollowAction =
  | { id: string; at: number; action: 'open' | 'close' }
  | { id: string; at: number; action: 'add'; notional: number; impulseFreshUntil?: number }
  | { id: string; at: number; action: 'mirror' | 'support-reduction' | 'manual-reduction'; fraction: number; atOpen?: boolean };
export interface UsdtFollowCampaign {
  live373?:'live-return373b-v1';
  id: string;
  source: { symbol: string; exchange?: string; market?: string };
  admittedAt: number;
  notional: number;
  leverage: number;
  liveEntry?: UsdtLiveEntry;
  requiresGuardPlus?: true;
  frozenMonitor?: UsdtFrozenMonitor;
  actions: UsdtFollowAction[];
}
export interface UsdtEntryTrace {
  capturedAt?: number;
  claimedAt?: number;
  admittedAt?: number;
  stopPreparedAt?: number;
  receivedAt?: number;
  /** entry-prewarm-v1：执行端在等止损价时已切好逐仓和杠杆的时刻。 */
  prewarmedAt?: number;
  checkpointReceivedAt?: number;
  stopReceivedAt?: number;
  decidedAt?: number;
  waitingFor?: 'checkpoint' | 'invalid-checkpoint' | 'line' | 'connection';
  /** 网页侧本机记录（liveEntryWebTrace），执行器不读写。 */
  webFirstTryAt?: number;
  webComputedAt?: number;
  webTries?: number;
  webReason?: string;
}
export interface UsdtFollowStatus {
  liveOnly?: true;
  cooldownSource?: import('../signalLibrary').TradeSignal;
  lossPauseSource?: import('../signalLibrary').TradeSignal;
  seatExpiredSource?: import('../signalLibrary').TradeSignal;
  seatFullSource?: import('../signalLibrary').TradeSignal;
  entryTrace?: UsdtEntryTrace;
  mirrorTransitions?: {orderId:string; firstTradeId:string; filledAt:number; stageSwitchedAt?:number; protectionConfirmedAt?:number;
    protectionPrice?:number; protectionAlgoId?:string; protectionClientId?:string}[];
  feeMirror?: { quantity: string; percent: number; openingFeeUsdt: number; takerRate: number; exitPrice: number; projectedNetUsdt?: number };
  feeMirrorIssue?: string;
  executionLeverage?: number;
  id: string;
  followMonitorTemplateId?: string;
  /** paper-live-consistency-v1：与模拟盘逐项核对（开仓、加仓、镜像、退出；不比仓位大小）。旧执行端没有此字段。 */
  paperCheck?: import('./paperLiveConsistency').PaperLiveCheck;
  canSwitchFollowMonitor?: boolean;
  symbol: string;
  state: 'ignored' | 'waiting' | 'blocked' | 'tracking' | 'closed';
  market?: string;
  asset?: string;
  quantity?: number;
  entryPrice?: number;
  realizedUsdt?: number;
  feeUsdt?: number;
  feesByAsset?: Record<string, number>;
  limitUsdt?: number;
  orderId?: string;
  issue?: string;
  /** live-close-retry-v2：最近一次平仓未成交时币安的回报，用于重试与最终人工核对提示。 */
  lastCloseIssue?: string;
  withheldExitAt?: number;
  unexpectedExit?: { exitAt: number; observedAt: number; quantity: string; issue?: string };
  /** executor-exit-takeover-v1：网页断开期间由执行端判定并排入的全平。 */
  takeover?: { at: number; actionId: string; signalAt: number; note: string }[];
  executions?: { actionId: string; orderId: string; side: 'BUY' | 'SELL'; signalAt?: number;
    fills: { id: string; at: number; price: number; quantity: number; realized: number; commission: number; commissionAsset: string }[] }[];
}

function usesGuardPlus(plan?: QualityGroup): boolean {
  if(plan?.router)return usesGuardPlus(plan.router.structure)||usesGuardPlus(plan.router.attack);
  const addition=plan?.addition;
  return !!addition?.enabled&&[...(addition.rounds?.length?addition.rounds:[addition]),...(addition.alternativeRounds??[])]
    .some(rule=>!!rule.classifiedImpulsePositions?.length||!!rule.impulse1115Position||rule.source==='structure'&&!!rule.structure?.guardPlusVersion);
}

/** Only a complete, same-boundary monitor decision may enter the live action queue. */
export function openingImpulseFill(monitor?: QualityResult) {
  const decision=monitor?.openingImpulseDecision;
  if (!monitor || monitor.status!=='open' || monitor.pendingExit || decision?.version!=='binance-impulse-open-v1') return;
  const fill=decision.fill, event=fill?.structureEvidence?.guardPlus?.early_impulse_event;
  if (!event?.impulse_id || fill.at!==monitor.endTime || event.available_at!==fill.at || event.fresh_until!==fill.at+300_000 ||
      ![fill.price,fill.quantity,fill.notional].every(value=>Number.isFinite(value)&&value>0) ||
      qualityAdditionFills(monitor).some(prior=>prior.at>=fill.at || prior.structureEvidence?.guardPlus?.early_impulse_event?.impulse_id===event.impulse_id)) return;
  return fill;
}

export function followAdditionId(fill: QualityAdditionFill, index: number) {
  const structure = fill.structureEvidence;
  if (structure?.impulseClassification) return 'add-class-' + shortFishHash(structure.eventId);
  const impulse = structure?.guardPlus?.early_impulse_event;
  return impulse ? 'add-' + impulse.impulse_id : 'add-' + (index + 1);
}

function followCampaign({ record, round }: ScreenedFishAdmission, tracking: FishCdaTracking): UsdtFollowCampaign | undefined {
  if (record.sample.source.seatBooks && !record.sample.source.seatBooks.includes('live')) return;
  const input = instantPositionInput(record, round, 'live');
  if (!input) return;
  const monitor = tracking.monitorResults?.get(record.id);
  // Simulated audit receipts belong exclusively to the paper ledger, including their frozen checkpoint.
  if (monitor?.simulatedExitAudit || monitor?.simulatedSkippedThrough != null && monitor.simulatedSkippedThrough === monitor.endTime) return;
  const sale = tracking.alerts.get(record.id);
  const manual = sale?.manual ?? tracking.manualPositions?.get(record.id);
  const mirror = monitor?.mirrorFill ?? sale?.mirror ?? tracking.mirrorFills?.get(record.id);
  const size = instantMonitorSize(input.monitor, input.instantPosition);
  const frozen = input.monitor;
  const sizing = 'notional' in size ? size : undefined;
  const capture = record.sample.source.instantCapture;
  const confirmedAt = capture && round.liveConfirmedAt;
  const openAt = confirmedAt ?? input.buyAt;
  const admittedAt = confirmedAt ?? record.updatedAt;
  const entryVersion = liveEntryVersionOf(frozen?.plan);
  const legacyEntry = legacyLiveEntryVersion(entryVersion);
  const entryWindow = entryVersion === LIVE_ENTRY_V3 || entryVersion === LIVE_ENTRY_V4 || entryVersion === LIVE_ENTRY_V5 ? entryVersion : undefined;
  const mayOpen = !capture || capture.at === round.liveCapturedAt && typeof capture.page === 'string' && capture.page.length > 0
    && confirmedAt !== undefined && input.buyAt <= confirmedAt && liveEntryConfirmationValidFor(capture.at, confirmedAt, entryVersion);
  let liveEntry: UsdtLiveEntry | undefined;
  if (mayOpen && !capture?.liveBalanceIssue && !input.instantPosition?.liveBalanceIssue && (!input.instantPosition || input.instantPosition.balanceObservedAt) && round.instantTrading && round.liveCapturedAt !== undefined && frozen?.version === INSTANT_TEMPLATE_MONITOR &&
    sizing && !isLegacyQualityPlan(frozen.plan)) {
    try {
      if (!instantMonitorTemplateIssue({ id: frozen.templateId, name: frozen.name, plan: frozen.plan })) {
        liveEntry = { version: wantsFeeMirror(frozen.plan) ? 2 : 1, capturedAt: round.liveCapturedAt, ...(confirmedAt !== undefined ? {confirmedAt} : {}),
          ...(legacyEntry && confirmedAt !== undefined ? {entryVersion: legacyEntry} : {}),
          ...(entryWindow && confirmedAt !== undefined ? {entryWindow} : {}), templateId: frozen.templateId,
          notional: sizing.notional, leverage: sizing.leverage };
      }
    } catch { /* Invalid historical template data cannot authorize a live entry. */ }
  }
  const actions: UsdtFollowAction[] = [{ id: 'open', at: openAt, action: 'open' }];
  // An event in the paper ledger must never be turned into a fixed-fraction live sale.
  // Only the actual-position monitor can submit its event and the executor sizes it.
  if (mirror && !mirror.event && !wantsEventMirror(frozen?.plan)) actions.push({ id: 'mirror', at: mirror.at, ...(mirror.fraction === 1
    ? { action: 'close' as const } : { action: 'mirror' as const, fraction: mirror.fraction, atOpen: mirror.atOpen }) });
  const opening=!sale && !manual && mirror?.fraction!==1 ? openingImpulseFill(monitor) : undefined;
  const fills=qualityAdditionFills(monitor ?? {});
  for (const [index, fill] of (opening ? [...fills,opening] : fills).entries()) {
    const impulse=fill.structureEvidence?.guardPlus?.early_impulse_event,classified=fill.structureEvidence?.impulseClassification;
    actions.push({ id: followAdditionId(fill, index), at: fill.at, action: 'add', notional: fill.notional,
      ...(classified?{impulseFreshUntil:classified.confirmedAt+300000}:impulse?{impulseFreshUntil:impulse.fresh_until}:{}) });
  }
  for (const [index, fill] of (monitor?.additionReductions ?? []).entries()) {
    actions.push({ id: 'support-' + (index + 1), at: fill.at, action: 'support-reduction', fraction: fill.fraction });
  }
  for (const [index, fill] of (manual?.fills ?? []).entries()) {
    actions.push({ id: 'manual-' + (index + 1), at: fill.at, ...(fill.fraction === 1
      ? { action: 'close' as const } : { action: 'manual-reduction' as const, fraction: fill.fraction }) });
  }
  if (sale && mirror?.fraction !== 1 && !manual?.fills.some(fill => fill.fraction === 1)) {
    actions.push({ id: 'close', at: sale.at, action: 'close' });
  }
  // Within a minute a support reduction precedes its successor addition.
  const priority = { open: 0, 'support-reduction': 2, add: 3, mirror: 4, 'manual-reduction': 5, close: 6 };
  const order = (action: UsdtFollowAction) => action.action === 'mirror' && action.atOpen ? 1 : priority[action.action];
  // Paper decisions before the live opening cannot add to or reduce the new real position.
  // A prior full exit must still suppress opening and reach an already established ledger.
  const liveActions = confirmedAt === undefined ? actions : actions.flatMap(action =>
    action.at >= openAt ? [action] : action.action === 'close' ? [{ ...action, at:openAt }] : []);
  liveActions.sort((a, b) => a.at - b.at || order(a) - order(b));
  const campaign: UsdtFollowCampaign = { id: input.id, source: input.source, admittedAt,
    notional: 'notional' in size ? Number(size.notional) : size.marginUsdt * size.leverage, leverage: size.leverage, actions:liveActions,
    ...((opening || usesGuardPlus(input.monitor?.plan) || usesGuardPlus(monitor?.instantMonitorSwitches?.at(-1)?.to.plan))?{requiresGuardPlus:true}:{}),
    ...(input.monitor ? { frozenMonitor: { version: 1, admission: { record, round }, checkpoint: monitor,
      manual, mirror, sale } as UsdtFrozenMonitor } : {}) };
  return validUsdtLiveEntry({ ...campaign, liveEntry }) ? { ...campaign, liveEntry } : campaign;
}

export function requiresEventMirror(campaign:UsdtFollowCampaign) {
  return wantsEventMirror(campaign.frozenMonitor?.admission.round.instantMonitor?.plan);
}

export function currentUsdtFollowCampaign(campaign:UsdtFollowCampaign, supportsGuardPlus:boolean, now:number, eventMirrorSizing=false, mirrorI15Sizing=false):UsdtFollowCampaign|undefined {
  if(!mirrorI15Sizing && wantsMirrorI15(campaign.frozenMonitor?.admission.round.instantMonitor?.plan))return;
  if(!eventMirrorSizing && requiresEventMirror(campaign))return;
  if(campaign.requiresGuardPlus&&!supportsGuardPlus)return;
  if(!campaign.requiresGuardPlus)return campaign;
  return {...campaign,actions:campaign.actions.filter(action=>action.action!=='add'||action.impulseFreshUntil===undefined||
    action.at<=now&&now<action.impulseFreshUntil)};
}

export function usdtFollowCampaigns(tracking: FishCdaTracking) {
  const campaigns = new Map<string, UsdtFollowCampaign>();
  for (const entry of [...(tracking.admitted ?? []), ...(tracking.localSales ?? [])]) {
    const campaign = followCampaign(entry, tracking);
    if (campaign) campaigns.set(campaign.id, campaign);
  }
  return [...campaigns.values()];
}
