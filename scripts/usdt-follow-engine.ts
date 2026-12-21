import {entryIocCap,LIVE_FIRST_IOC} from './usdt-ioc-price.ts';
import {mergedSeatLots,hasMergedSeat,hasAutomaticSeat,hasSeatMirrorFill} from './usdt-seat-quantity.ts';
import { randomUUID } from 'node:crypto';
import { hasIndependentEntryStopRule, independentEntryStop, persistentStaticStopPct, templatePhaseStopLine } from '../src/lib/fish/qualityStaticDrawdownSell.ts';
import { LIVE_ADDITION_V1_WINDOW_MS, LIVE_ADDITION_V2_WINDOW_MS, lateAdditionPriceValid, wantsLiveAdditionV2 } from '../src/lib/fish/usdtLiveAddition.ts';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION, tightestNativeStop, wantsTemplateLineNativeStop, wantsTightestNativeStop, type NativeStopCandidate } from '../src/lib/fish/usdtNativeStop.ts';
import { calculateAdditionFloor, freezeAdditionFloor } from './usdt-addition-floor.ts';
import { sizeFeeMirror, sizeEventMirror } from './usdt-fee-mirror.ts';
import { wantsEventMirror, wantsFeeMirror, feeMirrorDrawdown, liveFreeStaticDrawdown, nativeMirrorTakeProfitRule, resolveLiveAdditionRound } from '../src/lib/fish/usdtLiveCompatibility.ts';
import type { createUsdtPositionControls } from './usdt-position-controls.ts';
import { frozenLimitedStopPct, FROZEN_PHASE_STOP } from './usdt-frozen-phase-stop.ts';
import { DEFAULT_LIVE_SEAT_LIMIT, FULL_LIVE_SEATS, validSeatLimit, type LiveSeatConfig, type LiveSeatStatus } from '../src/lib/fish/liveSeatLimit.ts';
import { COOLDOWN_SKIP } from '../src/lib/fish/instantCooldown.ts';
import type { createInstantCooldown } from './usdt-instant-cooldown.ts';
import { LOSS_PAUSE_SKIP } from '../src/lib/fish/liveLossPause.ts';
import { UnsentOrder, UnsentLossPause, openingLookup, pendingOpening, UnresolvedFlatOpening, UsdtApiError, usdtOrderId, formatQuantity, quantityUnits, type UsdtExchange, type UsdtMarket, type UsdtPositionMode } from './usdt-exchange.ts';
import { openUsdtFollowStore, type UsdtCampaignLedger, type UsdtEntryGuard, type UsdtOrder } from './usdt-follow-store.ts';
import type { UsdtFollowAction, UsdtFollowCampaign } from '../src/lib/fish/usdtFollow.ts';
import { BINANCE_MANUAL_MONITOR_VERSION, MANAGED_MINUTE, binanceManualId, initialBinanceManualCheckpoint, type BinanceManualAnchor, type BinanceManualDecision, type BinanceManualPosition } from '../src/lib/fish/binanceManualMonitor.ts';
import type { InstantMonitorSettings } from '../src/lib/fish/instantMonitorSettings.ts';
import { qualityAdditionFills, additionExitForRound, ADDITION_POSITION_FLOOR_INTRABAR_VERSION, ADDITION_K_TOUCH_VERSION, type QualityAdditionExitRule, type QualityAdditionFill } from '../src/lib/fish/qualityAddition.ts';
import { followAdditionId, openingImpulseFill } from '../src/lib/fish/usdtFollow.ts';
import type { QualityResult } from '../src/lib/fish/quality.ts';
import { usdtLiveCampaignId, type UsdtLiveCampaign } from '../src/lib/fish/usdtLiveCampaign.ts';
import { createManagedUsdtLedger, matchesManualAnchor, mergeUsdtExitFills, settleManagedUsdtDecision, verifyManagedUsdtFills } from './usdt-managed-execution.ts';
import { calculateHoldingLedgerAddition, HOLDING_LEDGER_ADDITION_VERSION, replayQualityHoldingLedger } from '../src/lib/fish/qualityHoldingLedger.ts';
import type { UsdtMirrorSnapshot } from '../src/lib/fish/usdtPositionMirror.ts';
import { liveEntryDeadline, liveEntryOpen, liveEntryPriceAllows, liveEntryRuleOf, validUsdtLiveEntry } from '../src/lib/fish/usdtLiveEntry.ts';
import { rebaseInstantMonitorCheckpoint } from '../src/lib/fish/instantMonitorSwitchCheckpoint.ts';
import { USDT_FOLLOW_MONITOR_BASIS } from '../src/lib/fish/usdtFollowMonitorBasis.ts';
import { ENTRY_PCT_FALLBACK, validEntryStopPct } from '../src/lib/fish/usdtEntryStopFallback.ts';
import { comparePaperLive, paperExit, paperFollowSnapshot, samePaperActions, PAPER_LIVE_CONSISTENCY, type PaperFollowSnapshot } from '../src/lib/fish/paperLiveConsistency.ts';

const increaseAgeMs = 120_000;
const positionTimeout = 45_000;
// Strategy and adopted positions both get up to three unfilled market closes before waiting for a manual check.
const maxFailedCloses = 3;
/**
 * live-close-retry-v2（2026-12-07）：平仓前三次未成交照旧快速重试；之后不再立即停下等人工，
 * 而是每次先按币安实际余仓重新对账、重算数量，再按退避间隔（10 秒起翻倍，最长 5 分钟）自动重试，
 * 共 10 次（约 15 分钟）仍未成交才停下并由网页发邮件。订单编号仍按 close、close:1… 递增，写盘后才提交，不会重复平仓。
 */
export const LIVE_CLOSE_RETRY_VERSION = 'live-close-retry-v2';
export const maxCloseAttempts = 10;
export const closeRetryDelay = (failed: number) => failed < maxFailedCloses ? 0 : Math.min(300_000, 10_000 * 2 ** (failed - maxFailedCloses));
/** 同一笔战役连续出错时的等待：限频（429/418/-1003）至少 30 秒，其余从 3 秒起翻倍，最长 30 秒。 */
export function stepRetryDelay(error: unknown, failures: number) {
  const limited = error instanceof UsdtApiError && ([429, 418].includes(error.status) || error.code === -1003)
    || error instanceof Error && /HTTP 4(?:29|18)|-1003\b/.test(error.message);
  const base = Math.min(30_000, 3000 * 2 ** Math.max(0, failures - 1));
  return limited ? Math.max(30_000, Math.min(120_000, 30_000 * 2 ** Math.max(0, failures - 1))) : base;
}
/** live-exit-alarm-v2：跟随实盘监测按币安实际首仓时间计时；延迟退出的报警时点顺延同一建仓延迟，并多给一分钟成交与核对。 */
export function delayedExitDueAt(closeAt: number, paperOpenAt?: number, liveEffectiveAt?: number) {
  const lag = paperOpenAt !== undefined && liveEffectiveAt !== undefined ? Math.max(0, liveEffectiveAt - paperOpenAt) : 0;
  return closeAt + (liveEffectiveAt !== undefined ? lag + 120_000 : 60_000);
}
const closeRetryMs = 5000;
/**
 * live-close-fastlane-v1（2026-12-07 用户同意）：平仓只做一轮成交对账——同一步里刚对过账（3 秒内）就不再重读成交历史，
 * 交给 check() 回读的实际持仓数量与均价把关；没对过账时，成交历史与 check() 并行读取。待平仓的战役在执行端排第一，
 * 网页送来平仓决定时如果执行端正忙，忙完立刻再跑一轮，不等下一秒。平仓数量、只减仓和重试口径不变。
 */
export const LIVE_CLOSE_FASTLANE_VERSION = 'live-close-fastlane-v1';
const closeReuseMs = 3000;
/**
 * live-addition-fastlane-v1（2026-12-07 用户同意）：加仓同一步只完整读一遍币安成交历史——核对原止损和 check() 之后复用这一遍
 * （check() 回读实际持仓数量与均价把关）；预挂保护止损后只读一次实际持仓数量，变了就停下、下一步完整对账；
 * 最新卖一价和保护止损核验并行读取；待加仓在执行端排在待平仓之后、新开仓之前。加仓数量、额度、预挂保护和 1% 价格上限不变。
 */
export const LIVE_ADDITION_FASTLANE_VERSION = 'live-addition-fastlane-v1';
const stepReuseMs = 5_000;
const unsettledBuyIssue = '买单回报尚未核实，继续按原订单编号对账';
const unfilledOpeningIssue = '币安无此首仓订单，发单后 20 分钟内无持仓、无逐笔成交，按未成交结束，不补单';
const externalReductionIssue = '币安出现策略外减仓，请按实际余仓重新确认切换';
const freshIncrease = (action:UsdtFollowAction, at:number, lateAddition = false) =>
  lateAddition&&action.action==='add'
    ? action.at<=at&&at<Math.max(action.impulseFreshUntil ?? 0, action.at+LIVE_ADDITION_V2_WINDOW_MS)
    : action.action==='add'&&action.impulseFreshUntil!==undefined
    ? action.at<=at&&at<action.impulseFreshUntil
    : action.at<=at&&at-action.at<=increaseAgeMs;
type Store = ReturnType<typeof openUsdtFollowStore>;

/** A line requiring candle-close confirmation cannot be submitted as a touch stop. */
export function fixedAdditionExit(fill?: QualityAdditionFill, exit?: QualityAdditionExitRule) {
  const sizing = fill?.sizing;
  if (!sizing) return;
  if (sizing.profitFloor != null) return sizing.profitFloor;
  if (!fill.structureEvidence?.guardCloses || fill.kStopVersion === ADDITION_K_TOUCH_VERSION)
    return Math.max(sizing.support, sizing.guardK ?? 0, sizing.positionK ?? 0);
  if (exit?.breakevenFloor?.enabled && exit.breakevenFloor.version === ADDITION_POSITION_FLOOR_INTRABAR_VERSION)
    return sizing.support;
  if (sizing.guardK != null || sizing.positionK != null && sizing.positionK !== sizing.support) return sizing.support;
}

/** executor-exit-takeover-v1: Binance already holds both a confirmed stop and a live take-profit for this position. */
export const takeoverExchangeProtected = (row: Pick<UsdtCampaignLedger, 'nativeStop' | 'entryGuards'>) =>
  !!row.nativeStop?.confirmed && !row.nativeStop.exitAt &&
  !!row.entryGuards?.open?.some(guard => guard.type === 'TAKE_PROFIT_MARKET' && guard.state === 'active');

export function createUsdtFollower(store: Store, exchange: UsdtExchange, owner: string, mode: UsdtPositionMode, startedAt: number,
  readManaged?: (anchor: BinanceManualAnchor, requireComplete?:boolean) => Promise<UsdtLiveCampaign>, managedClock = Date.now,
  protectionIds?: (symbol: string, campaignId: string) => string[], readPositions?: (fresh?:boolean) => Promise<UsdtMirrorSnapshot>,
  protection?: { cleanup: (symbol: string) => Promise<void>; beforeOpening: (symbol: string) => Promise<void> },
  nativeProtection?: Pick<ReturnType<typeof createUsdtPositionControls>, 'guardFollowPosition' | 'entryGuard'> & Partial<Pick<ReturnType<typeof createUsdtPositionControls>, 'inspectFollowStop' | 'checkHandoffExit'>> | null, strictEntry=false, readOpenLeg?:(symbol:string,leg:'LONG'|'BOTH')=>Promise<UsdtLiveCampaign|undefined>,lossGate?:(capturedAt:number)=>string|undefined,prepareLoss?:()=>(()=>boolean)|Promise<()=>boolean>, instantCooldown?:ReturnType<typeof createInstantCooldown>) {
  const stored = store.readAll();
  const rows = new Map(stored.filter(row => !row.managed?.mappingOnly).map(row => [row.campaign.id, row]));
  const mappingOnly = new Map(stored.filter(row => row.managed?.mappingOnly).map(row => [row.campaign.id, row]));
  const captureIds=new Map<string,string>();
  for(const row of rows.values()){
    const roundId=row.campaign.frozenMonitor?.admission.round.id;
    if(roundId && row.campaign.liveEntry) captureIds.set(roundId,row.campaign.id);
  }
  const markets = new Map<string, { value: UsdtMarket; at: number }>();
  const cooldown = new Map<string, number>();
  const stepFailures = new Map<string, number>();
  const managedChecked = new Map<string, number>();
  let active = false;
  let stepping:UsdtCampaignLedger | undefined;
  let manual = false;
  let frozen = false;
  let finishTick: (() => void) | undefined;
  let rerun = false;
  // executor-watchdog-v1: the last time Binance refused a signed request (bad key, IP whitelist, permissions).
  let authFailure: { at: number; text: string } | undefined;
  let lastContactAt = 0;
  let accepting = !store.paused();
  let entryAfter = startedAt;
  const waitsOnStartup=new Set(stored.filter(r=>strictEntry && r.seatWait && !r.orders.open && r.entryExecution===LIVE_FIRST_IOC && !store.paused()).map(r=>r.campaign.id));
  const resumeBoundary=Number(store.local('strict-seat-resume-boundary') ?? 0);
  const openingBoundary=(row:UsdtCampaignLedger)=>waitsOnStartup.has(row.campaign.id)?resumeBoundary:entryAfter;
  const openingSync = new Map<string, number>();
  const prewarmed = new Set<string>();
  // One authorized executor owns this account's SQLite ledger. ingest() and write() are synchronous.
  const seatSymbol = (s:string) => s.replace(/\//g,'').toUpperCase();
  const symbolOf = (r:UsdtCampaignLedger) => seatSymbol(r.status.market || r.campaign.source.symbol);
  const hasSeat=(r:UsdtCampaignLedger,now=Date.now(),boundary=0)=>strictEntry?hasMergedSeat(r,now,waitsOnStartup.has(r.campaign.id)?resumeBoundary:boundary):hasAutomaticSeat(r,now,boundary);
  const uncertain='实盘席位尚待币安核对，原有效期内重核';
  type SeatProofs = Map<UsdtCampaignLedger,{orders:string; held:boolean; mirrored?:boolean}>&{snapshotOk?:boolean};
  const seatConfig=():LiveSeatConfig=>store.local<LiveSeatConfig>('live-seat-limit-v1')??{revision:0,limit:DEFAULT_LIVE_SEAT_LIMIT};
  let lastProofs:SeatProofs|undefined, proofAt=0, proofSequence=0;
  function seatBook(now:number, proofs?:SeatProofs, candidate?:UsdtCampaignLedger) {
    const occupied=new Set<string>(), confirmed=new Set<string>();
    let afterCandidate=false;
    for(const row of rows.values()) {
      if(row===candidate){afterCandidate=true;continue;}
      if(afterCandidate && !row.orders.open)continue;
      if(!hasSeat(row,now,entryAfter)) continue;
      const key=symbolOf(row), proof=proofs?.get(row);
      const usable=proof && (proof.held || stepping!==row) && proof.orders===JSON.stringify(row.orders);
      if(usable && (!proof.held || proof.mirrored)) continue;
      if(!proofs && hasSeatMirrorFill(row,now)) continue;
      occupied.add(key);
      if(!proofs || !row.orders.open || usable && proof.held) confirmed.add(key);
    }
    return {occupied,confirmed,verified:!strictEntry || !!proofs?.snapshotOk && [...occupied].every(s=>confirmed.has(s))};
  }
  function seatIssue(symbol:string, now:number, proofs?:SeatProofs, candidate?:UsdtCampaignLedger) {
    const {limit}=seatConfig();
    if(limit===null)return;
    const {occupied,confirmed,verified}=seatBook(now,proofs,candidate);
    if(!verified)return uncertain;
    if(occupied.size<limit || confirmed.has(symbol))return;
    return confirmed.size>=limit && !occupied.has(symbol) ? FULL_LIVE_SEATS :strictEntry?uncertain:
      '实盘席位尚待币安核对，本次未提交自动首仓';
  }
  const write = (row: UsdtCampaignLedger) => {
    const trace = row.status.entryTrace;
    if (trace && !trace.decidedAt && (row.status.state === 'ignored' || row.orders.open)) {
      trace.decidedAt = Date.now();
      openingSync.delete(row.campaign.id);
    }
    store.save(row);
    rows.set(row.campaign.id, row);
  };
  const checkOpeningCheckpoint = (campaign: UsdtFollowCampaign, symbol: string, now: number) => {
    const monitor = campaign.frozenMonitor;
    const plan = monitor?.admission.round.instantMonitor?.plan;
    const checkpoint = monitor?.checkpoint;
    const sample = monitor?.admission.record?.sample;
    const valid = !!plan && checkpoint?.status === 'open' && !checkpoint.pendingExit &&
      sample?.source.symbol === symbol && checkpoint.sampleId === sample.id && checkpoint.groupId === plan.id &&
      Number.isFinite(checkpoint.endTime) && checkpoint.endTime! <= now;
    return {valid, fixed: valid ? independentEntryStop(plan, checkpoint) : undefined};
  };
  const syncCheckpoint = (row: UsdtCampaignLedger, incoming: UsdtFollowCampaign, now: number) => {
    const trace = row.status.entryTrace;
    const checkpoint = incoming.frozenMonitor?.checkpoint;
    if (!trace || trace.decidedAt || !checkpoint) return;
    trace.checkpointReceivedAt ??= now;
    if (!trace.stopReceivedAt) {
      const plan = incoming.frozenMonitor!.admission.round.instantMonitor?.plan;
      const {valid, fixed} = checkOpeningCheckpoint(incoming, row.campaign.source.symbol, now);
      // entry-pct-fallback-v1: a valid static percentage is enough to open, with or without a confirmed box line.
      if (valid && plan && (fixed || validEntryStopPct(persistentStaticStopPct(plan)))) {
        trace.stopReceivedAt = now;
        cooldown.delete(row.campaign.id);
      }
    }
    const prepared = checkpoint.entryStopPreparedAt;
    if (prepared && Number.isSafeInteger(prepared) && prepared >= (trace.capturedAt ?? 0) && prepared <= now)
      trace.stopPreparedAt ??= prepared;
  };

  const takeoverKey = (row: UsdtCampaignLedger) => JSON.stringify([row.campaign.actions.map(action => action.id), row.skipped,
    Object.keys(row.orders), row.status.quantity, row.status.state, row.campaign.frozenMonitor?.checkpoint?.endTime ?? null]);
  /** 实盘已被手动切换到另一套持仓方案：和模拟盘不再是同一方案，不跟随模拟盘退出。 */
  const switchedFromPaper = (row: UsdtCampaignLedger) => !!row.managed && (!!row.managed.planEpoch || !!row.managed.checkpoint?.instantMonitorSwitches?.length);
  /** paper-exit-follow-v1：跟单实盘仍持有而模拟盘已经退出时，立即排一笔全部平仓。返回是否新排了平仓。 */
  const remedyPaperExit = (row: UsdtCampaignLedger, now: number): boolean => {
    const managed = row.managed, exit = paperExit(row.paperFollow);
    if (!managed?.followBasis || !exit || rows.get(row.campaign.id) !== row || frozen) return false;
    if (switchedFromPaper(row)) return false; // The user moved this live position to another plan on purpose.
    if (!((row.status.quantity ?? 0) > 0) || !['tracking', 'blocked'].includes(row.status.state)) return false;
    if (managed.pending || row.nativeStop?.exitAt) return false; // A close already runs, or another decision settles first.
    const action: UsdtFollowAction = { id: 'managed-' + managed.revision, action: 'close', at: now };
    const reason = '模拟盘已退出 · ' + exit.reason;
    managed.pending = { kind: 'close', reason, through: Math.ceil(now / MANAGED_MINUTE) * MANAGED_MINUTE, action };
    row.campaign.actions.push(action);
    managed.revision++;
    row.paperExitRemedy = { at: now, paperExitAt: exit.at, reason, actionId: action.id };
    write(row);
    return true;
  };
  const notePaper = (row: UsdtCampaignLedger, snapshot: PaperFollowSnapshot, now: number) => {
    if (!samePaperActions(row.paperFollow, snapshot)) {
      // A snapshot never forgets an exit already seen (an older tab may still sync the open position).
      const priorExit = row.paperFollow && paperExit(row.paperFollow) && !paperExit(snapshot);
      if (!priorExit) { row.paperFollow = snapshot; write(row); }
    }
    // The close itself is queued at the start of the next tick, never in the middle of another row's step.
  };

  const ingest = (campaigns: UsdtFollowCampaign[], now = Date.now(), recovering = false, proofs?:SeatProofs, receivedAt=now) => {
    for (const incoming of campaigns) {
      if (mappingOnly.has(incoming.id)) continue;
      const row = rows.get(incoming.id);
      if (row && store.local('imported-monitor:' + incoming.id) && !recovering) continue;
      if (row?.managed) {
        // Only the managed-position protocol may advance this ledger. paper-exit-follow-v1: but a paper exit closes it at once.
        if (!recovering && !row.campaign.frozenMonitor?.admission.record?.liveOnlyMatchedAt && row.managed.followBasis && incoming.source.symbol === row.campaign.source.symbol) notePaper(row, paperFollowSnapshot(incoming, now), now);
        continue;
      }
      if (!row) {
        const open = incoming.actions[0];
        const coolIssue=!recovering && validUsdtLiveEntry(incoming) ? instantCooldown?.gate(incoming,receivedAt) : undefined;
        if(coolIssue){
          const next:UsdtCampaignLedger={campaign:incoming,orders:{},skipped:[],status:{id:incoming.id,symbol:incoming.source.symbol,
            state:'ignored',issue:coolIssue,cooldownSource:incoming.frozenMonitor?.admission.record?.sample?.source,
            entryTrace:{capturedAt:incoming.liveEntry!.capturedAt,receivedAt,admittedAt:incoming.admittedAt}}};
          write(next);continue;
        }
        if (!validUsdtLiveEntry(incoming) || !liveEntryOpen(incoming.liveEntry,now) || incoming.liveEntry.capturedAt < entryAfter || !accepting || incoming.admittedAt < entryAfter || open.at < entryAfter || now - incoming.admittedAt > liveEntryRuleOf(incoming.liveEntry).windowMs ||
          now - open.at > liveEntryRuleOf(incoming.liveEntry).windowMs || incoming.actions.some(action => action.action === 'close')) continue;
        const roundId=incoming.frozenMonitor?.admission.round.id;
        if(roundId && captureIds.has(roundId) && captureIds.get(roundId)!==incoming.id) continue;
        const plan = incoming.frozenMonitor?.admission.round.instantMonitor?.plan;
        const feeSized = wantsFeeMirror(plan);
        const invalidFeeMirror = (incoming.liveEntry.version === 2) !== feeSized ||
          feeSized && (!nativeMirrorTakeProfitRule(plan) || !feeMirrorDrawdown(plan));
        const pauseIssue=lossGate?.(incoming.liveEntry.capturedAt);
        const issue = pauseIssue ?? (invalidFeeMirror ? '手续费保本镜像缺少匹配的冻结配置或镜像后自由静态回撤，已跳过首仓' : seatIssue(seatSymbol(incoming.source.symbol),now,proofs));
        const waiting=strictEntry && issue===uncertain;
        const next: UsdtCampaignLedger = { campaign: incoming, ...(strictEntry?{entryExecution:LIVE_FIRST_IOC,openingBasis:checkOpeningCheckpoint(incoming,incoming.source.symbol,now).valid?incoming.frozenMonitor?.checkpoint?.entryPrice:undefined}:{}),
          ...(waiting?{seatWait:{since:receivedAt,nextAt:now+5000}}:{}), orders: {}, skipped: [], status: { id: incoming.id, symbol: incoming.source.symbol,
          entryTrace: { capturedAt: incoming.liveEntry.capturedAt, claimedAt: incoming.frozenMonitor?.admission.round.liveClaimedAt,
            admittedAt: incoming.admittedAt, receivedAt },
          state: issue&&!waiting ? 'ignored' : 'waiting', ...(issue ? {issue} : {}),
          ...(pauseIssue===LOSS_PAUSE_SKIP?{lossPauseSource:incoming.frozenMonitor?.admission.record?.sample?.source}:{}),
          ...(issue==='持仓已满，跳过自动开仓' && incoming.frozenMonitor ? {seatFullSource:incoming.frozenMonitor.admission.record?.sample?.source} : {}) } };
        if (!recovering) openingSync.set(incoming.id, receivedAt);
        syncCheckpoint(next, incoming, now);
        write(next);
        if(roundId) captureIds.set(roundId,incoming.id);
        continue;
      }
      if (row.campaign.notional !== incoming.notional || row.campaign.leverage !== incoming.leverage ||
          row.campaign.source.symbol !== incoming.source.symbol || row.campaign.admittedAt !== incoming.admittedAt ||
          row.campaign.source.exchange !== incoming.source.exchange || row.campaign.source.market !== incoming.source.market) {
        throw Error('同一消化吸收战役的冻结参数不一致');
      }
      if (row.status.state === 'closed' || row.status.state === 'ignored') continue;
      if (row.campaign.frozenMonitor && incoming.frozenMonitor &&
        JSON.stringify(row.campaign.frozenMonitor.admission.round.instantMonitor) !== JSON.stringify(incoming.frozenMonitor.admission.round.instantMonitor))
        throw Error('同一实盘战役的冻结监测模板不一致');
      if (!row.orders.open && !recovering) {
        const last = openingSync.get(incoming.id) ?? 0;
        const priorCheckpoint = row.campaign.frozenMonitor?.checkpoint;
        const current = incoming.frozenMonitor?.checkpoint;
        // A reconnecting page must acknowledge this signal and its latest saved strategy state.
        // Other rows, missing checkpoints and old tab snapshots cannot release a waiting buy.
        const currentEnough = !priorCheckpoint || current && current.sampleId === priorCheckpoint.sampleId &&
          current.groupId === priorCheckpoint.groupId && (current.endTime ?? 0) >= (priorCheckpoint.endTime ?? 0);
        if (now - last <= positionTimeout || currentEnough) openingSync.set(incoming.id, Math.max(last,receivedAt));
      }
      const prior = new Map(row.campaign.actions.map(action => [action.id, action]));
      const takenOver = new Set(row.takeover?.ids ?? []);
      let changed = false;
      for (const action of incoming.actions) {
        const saved = prior.get(action.id);
        if (saved && JSON.stringify(saved) !== JSON.stringify(action)) {
          // executor-exit-takeover-v1: the executor already acted on this id while the page was away; keep its record.
          if (!takenOver.has(action.id)) throw Error('同一消化吸收动作的已记载条件不一致');
          continue;
        }
        if (!saved) { prior.set(action.id, action); changed = true; }
      }
      if (changed) {
        const merged = incoming.actions.map(action => takenOver.has(action.id) ? prior.get(action.id)! : action);
        row.campaign.actions = [...merged, ...[...prior.values()].filter(old => !incoming.actions.some(action => action.id === old.id))];
        write(row);
      }
      if (incoming.frozenMonitor && !store.local('imported-monitor:' + row.campaign.id)) {
        const previous = row.campaign.frozenMonitor?.checkpoint?.endTime ?? 0;
        if ((incoming.frozenMonitor.checkpoint?.endTime ?? 0) >= previous) {
          if (!row.campaign.frozenMonitor) row.missingOpeningPlan = true;
          syncCheckpoint(row, incoming, now);
          row.campaign.frozenMonitor = incoming.frozenMonitor;
          write(row);
        }
      }
    }
    lastContactAt = Math.max(lastContactAt,receivedAt);
  };

  // Read-only evidence for this allocation. Never advance a monitor or edit the trading ledger here.
  let retrySeatAt=0;
  async function readSeatProofs(at=Date.now()):Promise<SeatProofs> {
    const proofs:SeatProofs=new Map();
    if(strictEntry && at<retrySeatAt)return proofs;
    const sequence=++proofSequence;
    const candidates=[...rows.values()].filter(row=>row.orders.open && hasSeat(row,Date.now(),entryAfter));
    const snapshot=(strictEntry || candidates.length) && readPositions ? await readPositions(true).catch(()=>undefined) : undefined;
    proofs.snapshotOk=Array.isArray(snapshot?.positions);
    for(const row of candidates) {
      if(!hasSeat(row,Date.now(),entryAfter) || !row.orders.open) continue;
      const orders=JSON.stringify(row.orders);
      try {
        const market=await readMarket(row.campaign.source.symbol);
        if(!market) continue;
        let reconciled=row;
        const open=row.orders.open;
        if(!open.terminal) {
          // Inspect the existing deterministic order only. Never send, retry or advance a strategy here.
          const report:Awaited<ReturnType<UsdtExchange['order']>>=await exchange.order(market,mode,openingLookup(row,open),false).catch(error=>{
            if(error instanceof UnresolvedFlatOpening && error.retirable && pendingOpening(row,owner))
              return {terminal:true,fills:[],exchangeId:undefined};
            throw error;
          });
          if(!report) continue;
          const onlyBuy=Object.values(row.orders).every(o=>o===open || o.side!=='BUY' || o.terminal && !o.fills?.length);
          const empty=report.terminal && !report.fills.length && !open.fills?.length && onlyBuy;
          if(!strictEntry || !report.terminal || empty){proofs.set(row,{orders,held:!empty});continue;}
          if(!report.exchangeId || open.exchangeId && open.exchangeId!==report.exchangeId || !report.fills.length)continue;
          const returned=new Map(report.fills.map(f=>[f.id,f]));
          if(open.fills?.some(f=>{const r=returned.get(f.id);return !r||r.at!==f.at||r.quantity!==f.quantity||r.price!==f.price;}))continue;
          reconciled=structuredClone(row);
          reconciled.orders.open={...open,exchangeId:report.exchangeId,terminal:true,fills:report.fills};
          if(reconciled.manualOpening)for(const [id,o] of Object.entries(reconciled.manualOpening.orders))reconciled.orders[id]??=o;
        }
        if(Object.values(reconciled.orders).some(o=>o.side==='BUY' && !o.terminal)) continue;
        const position=snapshot?.positions.find(p=>p.symbol===market?.symbol && p.positionSide===(mode==='hedge'?'LONG':'BOTH') && p.direction==='long');
        // An unchanged venue position plus the previously confirmed ledger needs no trade-history scan.
        const lastFill=Math.max(0,...Object.values(reconciled.orders).flatMap(o=>(o.fills??[]).map(f=>f.at)));
        if(position && (!strictEntry || mergedSeatLots(reconciled).marked) && lastFill>0 && position.updatedAt===lastFill &&
          quantityUnits(position.quantity,market.step)===balance(reconciled).held && Number(position.entryPrice)===balance(reconciled).entry) {
          proofs.set(row,{orders,held:true,mirrored:hasSeatMirrorFill(reconciled,Date.now())}); continue;
        }
        const anchor=openAnchor(reconciled,market);
        if(!anchor || !readManaged) continue;
        const actual=await readManaged(anchor,true);
        if(!matchesManualAnchor(anchor,actual) || JSON.stringify(row.orders)!==orders) continue;
        if(strictEntry && !actual.closedAt && (!position || quantityUnits(position.quantity,market.step)!==quantityUnits(actual.quantity,market.step)))continue;
        const copy=structuredClone(reconciled);
        const byId=new Map(actual.fills.map(f=>[f.id,f]));
        if(Object.values(copy.orders).some(o=>(o.fills??[]).some(f=>{
          const t=byId.get(f.id);
          return !t || t.orderId!==o.exchangeId || t.side!==o.side || t.at!==f.at ||
            quantityUnits(t.positionQuantity,market.step)!==f.quantity || Number(t.price)!==f.price;
        }))) continue;
        mergeUsdtExitFills(copy,actual,market,true,true);
        if(balance(copy).held!==quantityUnits(actual.quantity,market.step)) continue;
        proofs.set(row,{orders,held:strictEntry?mergedSeatLots(copy).marked:hasSeat(copy),mirrored:hasSeatMirrorFill(copy,Date.now())});
      } catch { /* Missing or incomplete exchange evidence keeps the reservation. */ }
    }
    if(strictEntry && (!proofs.snapshotOk || candidates.some(r=>!proofs.has(r))))retrySeatAt=at+5000;
    if(sequence===proofSequence){lastProofs=proofs;proofAt=Date.now();}
    return proofs;
  }
  const seatStatus=():LiveSeatStatus=>{
    const now=Date.now(),book=seatBook(now,lastProofs);
    return {...seatConfig(),used:now-proofAt<15_000 && book.verified ? book.occupied.size : null};
  };
  let admissions=Promise.resolve();
  function ingestCurrent(campaigns:UsdtFollowCampaign[], assertWritable?:()=>void) {
    // Updates for existing positions never wait behind a seat audit.
    const receivedAt=Date.now();
    ingest(campaigns.filter(c=>rows.has(c.id)),receivedAt);
    const incoming=campaigns.filter(c=>!rows.has(c.id) && !mappingOnly.has(c.id) && validUsdtLiveEntry(c));
    if(!incoming.length) return Promise.resolve();
    const admit=(batch:UsdtFollowCampaign[])=>{
      const next=admissions.then(async()=>{
        let proofs:SeatProofs | undefined;
        for(const c of batch) {
          const now=Date.now();
          assertWritable?.();
          if(rows.has(c.id)) { ingest([c],receivedAt); continue; }
          if(instantCooldown?.gate(c,receivedAt)){ingest([c],now,false,undefined,receivedAt);continue;}
          if(accepting && validUsdtLiveEntry(c) && liveEntryOpen(c.liveEntry,now) &&
            c.liveEntry.capturedAt>=entryAfter && seatConfig().limit!==null && !proofs && (strictEntry || readManaged &&
            new Set([...rows.values()].filter(r=>hasAutomaticSeat(r,now,entryAfter)).map(symbolOf)).size>=(seatConfig().limit??Infinity)))
            proofs=await readSeatProofs();
          assertWritable?.();
          const decided=Date.now();
          if(strictEntry && !rows.has(c.id) && validUsdtLiveEntry(c) && liveEntryOpen(c.liveEntry,receivedAt) && !liveEntryOpen(c.liveEntry,decided)){
            ingest([c],receivedAt,false,undefined,receivedAt);
            const expired=rows.get(c.id);
            if(expired?.seatWait){delete expired.seatWait;expired.status.state='ignored';expired.status.issue='有效期内未核清实盘席位，本次留舱，未提交买单';expired.status.seatExpiredSource=c.frozenMonitor?.admission.record?.sample?.source;write(expired);}
          }else ingest([c],decided,false,proofs,receivedAt);
        }
      });
      admissions=next.catch(()=>{});
      return next;
    };
    if(!instantCooldown || !accepting)return admit(incoming);
    // The shared seat decision still serializes admissions. Exchange reads for one
    // symbol take place outside that queue so they cannot hold another symbol.
    return Promise.all(incoming.map(async c=>{
      assertWritable?.();
      if(!instantCooldown.gate(c,receivedAt))await instantCooldown.prepare(c).catch(()=>undefined);
      await admit([c]);
    })).then(()=>undefined);
  }

  const mayIncrease = (row: UsdtCampaignLedger, action: UsdtFollowAction, at: number, signalTime: number) =>
    accepting && at - lastContactAt <= positionTimeout && action.at >= (action.action==='open'?openingBoundary(row):entryAfter)
    && (row.managed || validUsdtLiveEntry(row.campaign) && (action.action !== 'open' ||
      row.campaign.liveEntry.capturedAt >= openingBoundary(row) && liveEntryOpen(row.campaign.liveEntry, at) &&
      at - (openingSync.get(row.campaign.id) ?? 0) <= positionTimeout))
    && freshIncrease(action, signalTime, wantsLiveAdditionV2(livePlan(row)));
  const livePlan = (row: UsdtCampaignLedger) =>
    row.managed?.monitor.plan ?? (row.missingOpeningPlan ? undefined : row.campaign.frozenMonitor?.admission.round.instantMonitor?.plan);

  function balance(row: UsdtCampaignLedger) {
    let held = 0, entry = 0, initial = 0, realized = 0, fee = 0;
    const feesByAsset: Record<string, number> = Object.create(null);
    const fills = Object.entries(row.orders).flatMap(([key, order]) =>
      (order.fills ?? []).map(fill => ({ ...fill, opening: key === 'open', side: order.side })));
    fills.sort((a, b) => a.at - b.at || a.id.length - b.id.length || a.id.localeCompare(b.id));
    for (const fill of fills) {
      if (fill.side === 'BUY') {
        entry = (entry * held + fill.price * fill.quantity) / (held + fill.quantity);
        held += fill.quantity;
        if (fill.opening) initial += fill.quantity;
      } else {
        held -= fill.quantity;
        if (held < 0) throw Error('实盘减仓量超过战役余仓');
      }
      realized += fill.realized;
      feesByAsset[fill.commissionAsset] = (feesByAsset[fill.commissionAsset] ?? 0) + fill.commission;
      if (fill.commissionAsset === 'USDT') fee += fill.commission;
    }
    return { held, entry, initial, realized, fee, feesByAsset };
  }

  const syncBalance = (row: UsdtCampaignLedger, market: UsdtMarket) => {
    const current = balance(row);
    Object.assign(row.status, { market: market.symbol, asset: market.symbol.slice(0, -4),
      quantity: Number(formatQuantity(current.held, market.step)), entryPrice: current.held ? current.entry : undefined,
      realizedUsdt: current.realized, feeUsdt: current.fee, feesByAsset: current.feesByAsset, limitUsdt: row.campaign.notional,
      executions: Object.entries(row.orders).flatMap(([actionId, order]) => order.exchangeId && order.fills?.length ? [{
        actionId: order.historicalActionId ?? actionId, orderId: order.exchangeId, side: order.side,
        ...(actionId === 'close' && {signalAt: row.campaign.actions.find(action => action.id === actionId)?.at}),
        fills: order.fills.map(fill => ({ ...fill, quantity: Number(formatQuantity(fill.quantity, market.step)) })),
      }] : []),
    });
    const sizing = row.status.feeMirror;
    if (sizing) {
      const sales = Object.values(row.orders).filter(o => o !== row.orders.open && o.fills?.length);
      // The entry fee was already valued in USDT when the mirror was sized.
      if (row.orders.mirror?.fills?.length && sales.every(o => o.side === 'SELL' && o.fills!.every(f => f.commissionAsset === 'USDT'))) {
        const sellFees = sales.reduce((sum, o) => sum + o.fills!.reduce((v,f) => v + f.commission, 0), 0);
        const remaining = Number(formatQuantity(current.held, market.step));
        sizing.projectedNetUsdt = current.realized - sizing.openingFeeUsdt - sellFees +
          remaining * (sizing.exitPrice * (1 - sizing.takerRate) - current.entry);
      } else delete sizing.projectedNetUsdt;
    }
    return current;
  };

  async function readMarket(symbol: string) {
    const cached = markets.get(symbol);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value;
    const value = await exchange.market(symbol);
    if (value) markets.set(symbol, { value, at: Date.now() });
    return value;
  }

  async function adopt(anchor: BinanceManualAnchor, monitor: InstantMonitorSettings, revision = store.controlRevision(),
    selection?: { detachedRevision?: number }) {
    if (!readManaged || !accepting) throw Error('请先开启本机实盘跟随');
    if (anchor.positionSide !== (mode === 'hedge' ? 'LONG' : 'BOTH')) throw Error('币安持仓模式与手动仓位不符');
    const id = binanceManualId(anchor);
    if ([...rows.values()].some(row => row.campaign.id !== id && row.status.market === anchor.symbol &&
        row.orders.open?.exchangeId === anchor.openingOrderId && row.orders.open.fills?.some(fill => fill.id === anchor.openingTradeId)))
      throw Error('该笔首仓已由消化吸收跟单');
    const detached = mappingOnly.get(id);
    if (detached && (!selection || detached.managed!.selectionRevision !== selection.detachedRevision))
      throw Error('本仓位已解除监测，请使用添加监测重新启用');
    if (!detached && selection?.detachedRevision !== undefined) throw Error('仓位监测状态已变化，请重新同步');
    if (rows.has(id)) return rows.get(id)!.managed;
    const [actual, market] = await Promise.all([readManaged(anchor), readMarket(anchor.symbol)]);
    if (!market) throw Error('币安 USDT 永续合约无法核对');
    const row = createManagedUsdtLedger(anchor, monitor, actual, market, managedClock(), !!selection);
    if (detached) {
      const recorded = new Set(actual.fills.map(fill => fill.id));
      for (const [key, order] of Object.entries(detached.orders)) {
        if (key === 'open') continue;
        if (order.fills?.some(fill => !recorded.has(fill.id))) throw Error('等待币安同步此前已确认的成交');
        for (const fill of order.fills ?? []) delete row.orders['binance:' + fill.id];
        const archiveKey = key.startsWith('binance:') ? key : 'binance:previous:' + key;
        row.orders[archiveKey] = { ...order, historicalActionId: order.historicalActionId ?? key };
      }
    }
    const initial = syncBalance(row, market);
    await exchange.check(market, mode, initial.held, initial.entry, false, 0, selection ? 'manual-position' : 'existing-position', protectionIds?.(market.symbol, usdtLiveCampaignId(actual)));
    if (rows.has(id)) return rows.get(id)!.managed;
    if (!accepting || revision !== store.controlRevision()) throw Error('实盘跟随状态已变化，请重新确认策略托管');
    if ([...rows.values()].some(row => row.campaign.source.symbol === anchor.symbol &&
      (balance(row).held > 0 || Object.values(row.orders).some(order => !order.terminal)))) {
      throw Error('该币安合约已有一笔由本机跟随的交易');
    }
    const managed = row.managed!;
    managed.armedAt = Math.max(managed.armedAt, managedClock());
    if (selection) {
      if (!initial.held || initial.held !== quantityUnits(actual.quantity, market.step)) throw Error('币安实际余仓数量待核实');
      managed.entryPrice = initial.entry;
      managed.entryQuantity = Number(formatQuantity(initial.held, market.step));
      managed.realizedBefore = initial.realized;
      managed.monitoringFrom = Math.ceil(managed.armedAt / MANAGED_MINUTE) * MANAGED_MINUTE;
      managed.revision = (detached?.managed?.revision ?? -1) + 1;
      managed.selectionRevision = (detached?.managed?.selectionRevision ?? -1) + 1;
      row.campaign.notional = managed.entryQuantity * initial.entry;
    }
    write(row);
    mappingOnly.delete(id);
    return row.managed;
  }

  function setManualMonitoring(id: string, revision: number) {
    const detached = mappingOnly.get(id);
    if (detached?.managed?.selectionRevision === revision + 1) return;
    const current = rows.get(id);
    if (!current?.managed || current.managed.followBasis || (current.managed.selectionRevision ?? 0) !== revision || current.status.state === 'closed')
      throw Error('手动仓位监测状态已变化，请重新同步');
    if (Object.values(current.orders).some(order => !order.terminal)) throw Error('策略委托回报尚未齐全，请在核对后解除监测');
    const row = structuredClone(current);
    row.managed!.mappingOnly = true;
    row.managed!.selectionRevision = revision + 1;
    row.managed!.revision++;
    delete row.managed!.pending;
    row.status.state = 'ignored';
    store.releaseManualMonitoring(row);
    mappingOnly.set(id, row);
    rows.delete(id);
    cooldown.delete(id);
  }

  async function switchManaged(id: string, epoch: number, monitor: InstantMonitorSettings) {
    const current = rows.get(id);
    if (!current?.managed || current.managed.followBasis || current.status.state !== 'tracking' || !readManaged) throw Error('只可切换对账完成的手动托管持仓');
    const row = structuredClone(current);
    const managed = row.managed!;
    if ((managed.planEpoch ?? 0) !== epoch) throw Error('持仓方案已在别处切换，请重新选择');
    if (managed.monitor.templateId === monitor.templateId) throw Error('当前持仓已使用此模板');
    if (managed.pending || Object.values(row.orders).some(order => !order.terminal)) throw Error('正在核对实盘委托，请等成交回报');
    const [actual, market] = await Promise.all([readManaged(managed.anchor), readMarket(managed.anchor.symbol)]);
    if (!market || verifyManagedUsdtFills(row, actual, market)) throw Error('实盘仓位已平仓或等待对账');
    const held = balance(row);
    if (!held.held || quantityUnits(actual.quantity, market.step) !== held.held) throw Error('实盘仓位数量已变化，请等待对账');
    await exchange.check(market, mode, held.held, held.entry, false, 0, managed.monitoringFrom ? 'manual-position' : 'existing-position', protectionIds?.(market.symbol, id));
    if (rows.get(id) !== current) throw Error('仓位正在同步，请重新确认切换');
    const checkpoint = initialBinanceManualCheckpoint(managed);
    const initialNotional = managed.entryPrice * managed.entryQuantity;
    const expected = replayQualityHoldingLedger({ notional: initialNotional, entryPrice: managed.entryPrice, entryAt: checkpoint.entryTime!,
      additions: checkpoint.additionFills ?? (checkpoint.additionFill ? [checkpoint.additionFill] : []),
      mirror: checkpoint.mirrorFill, reductions: [...checkpoint.additionReductions??[],...checkpoint.preBuyStopSales??[]], details: false });
    if (Math.abs(expected.held - Number(formatQuantity(held.held, market.step))) > Math.max(1e-9, expected.held * 1e-12)
      || Math.abs(expected.cost / expected.held - held.entry) > Math.max(1e-8, held.entry * 1e-5)) {
      throw Error('策略成交与币安余仓的数量或均价不一致，请先核对');
    }
    managed.checkpoint = rebaseInstantMonitorCheckpoint(checkpoint, initialNotional, managed.monitor, monitor, managedClock());
    managed.monitor = monitor;
    managed.planEpoch = epoch + 1;
    managed.revision++;
    write(row);
    return managed;
  }

  async function switchFollowMonitor(id: string, anchor: BinanceManualAnchor, epoch: number, monitor: InstantMonitorSettings,
    original?: InstantMonitorSettings, followSample?: BinanceManualPosition['followSample']) {
    const current = rows.get(id);
    if (!current?.campaign.liveEntry || !readManaged || !readPositions ||
      (current.status.state !== 'tracking' && current.status.issue !== externalReductionIssue) ||
      (current.managed && !current.managed.followBasis)) throw Error('找不到可核对的系统跟单实盘仓位');
    const previous = current.managed;
    if ((previous?.planEpoch ?? 0) !== epoch) throw Error('持仓方案已在别处切换，请重新选择');
    const originalId = current.campaign.liveEntry.templateId;
    const from = previous?.monitor ?? (original?.templateId === originalId ? original : { templateId: originalId, name: '原跟单方案' });
    if (from.templateId === monitor.templateId && current.status.issue !== externalReductionIssue) throw Error('当前持仓已使用此模板');
    if (monitor.plan.engine || monitor.plan.initialization) throw Error('该模板须从开仓开始运行，无法接手已有持仓');
    const unsettled = () => current.managed?.pending || Object.values(current.orders).some(order => !order.terminal) ||
      current.campaign.actions.some(action => !current.orders[action.id] && !current.skipped.includes(action.id));
    if (unsettled()) throw Error('原方案有委托或信号等待处理，请等成交核对完成');
    const market = await readMarket(anchor.symbol);
    const opening = market && openAnchor(current, market);
    if (!market || !opening || binanceManualId(opening) !== binanceManualId(anchor) || opening.openedAt !== anchor.openedAt)
      throw Error('实盘首仓编号已变化，请重新同步');
    const actual = await readOriginalPosition(current, market);
    const row = structuredClone(current);
    mergeUsdtExitFills(row, actual, market, true);
    const held = syncBalance(row, market);
    if (actual.closedAt || held.held <= 0 || quantityUnits(actual.quantity, market.step) !== held.held) throw Error('实盘余仓已变化，请重新同步');
    const position = (await readPositions()).positions.find(p => p.symbol === anchor.symbol && p.positionSide === anchor.positionSide && p.direction === 'long');
    const entryPrice = Number(position?.entryPrice);
    if (!position || quantityUnits(position.quantity, market.step) !== held.held || !(entryPrice > 0) || !Number.isFinite(entryPrice) ||
      Math.abs(entryPrice - held.entry) > Math.max(1e-8, held.entry * 1e-5)) throw Error('币安余仓或成本均价暂未对齐');
    await exchange.check(market, mode, held.held, entryPrice, false, 0, 'existing-position', protectionIds?.(market.symbol, binanceManualId(anchor)));
    if (rows.get(id) !== current || unsettled()) throw Error('原方案出现新的待处理信号，请重新确认切换');
    const carriedAdditions = row.campaign.actions.filter(action => action.action === 'add' && row.orders[action.id]?.fills?.length).length;
    if (monitor.plan.router?.afterAdditions && carriedAdditions >= monitor.plan.router.afterAdditions)
      throw Error('已越过新模板一次性分流的轮次，请选择能接续当前轮次的方案');
    const at = managedClock();
    const latestFill = Math.max(at, ...Object.values(row.orders).flatMap(order => (order.fills ?? []).map(fill => fill.at)));
    const effectiveAt = Math.max(previous?.checkpoint?.endTime ?? 0, Math.ceil(latestFill / MANAGED_MINUTE) * MANAGED_MINUTE);
    const quantity = Number(formatQuantity(held.held, market.step));
    const followBasis = { version: USDT_FOLLOW_MONITOR_BASIS, effectiveAt, carriedAdditions, quantity, entryPrice, realizedBefore: held.realized };
    const managed: BinanceManualPosition = { version: BINANCE_MANUAL_MONITOR_VERSION, anchor, monitor, armedAt: at,
      entryPrice, entryQuantity: quantity, planEpoch: epoch + 1, revision: (previous?.revision ?? 0) + 1,
      followBasis, followSample: previous?.followSample ?? followSample };
    managed.checkpoint = { ...initialBinanceManualCheckpoint(managed), instantMonitorSwitches: [
      ...previous?.checkpoint?.instantMonitorSwitches ?? [], { at, effectiveAt, from, to: monitor, followBasis },
    ] };
    row.managed = managed;
    row.status.state = 'tracking';
    row.status.issue = undefined;
    write(row);
    return managed;
  }

  function updateManaged(id: string, revision: number, checkpoint: QualityResult, decision?: BinanceManualDecision, planEpoch?: number, followBasisVersion?: string, pageContact = true) {
    const current = rows.get(id);
    if (!current?.managed || pooledSupervisor(current) || current.status.state === 'closed') throw Error('找不到仍在持有的手动托管仓位');
    if (current.managed.revision !== revision || current.managed.pending || current.managed.planEpoch !== planEpoch) return current.managed;
    if (current.managed.followBasis && followBasisVersion !== USDT_FOLLOW_MONITOR_BASIS) throw Error('请更新网页后继续实盘策略');
    if (current.status.state !== 'tracking' && !(current.status.state === 'blocked' && decision?.kind === 'close')) throw Error('币安实盘仓位等待对账');
    const row = structuredClone(current);
    const managed = row.managed!;
    const entry = managed.followBasis?.effectiveAt ?? managed.monitoringFrom ?? Math.ceil(managed.anchor.openedAt / MANAGED_MINUTE) * MANAGED_MINUTE;
    const earliest = Math.max(entry, managed.checkpoint?.endTime ?? Math.ceil(managed.armedAt / MANAGED_MINUTE) * MANAGED_MINUTE);
    const now = managedClock();
    if (checkpoint.status !== 'open' || checkpoint.entryPrice !== managed.entryPrice ||
      checkpoint.entryTime !== entry || !Number.isSafeInteger(checkpoint.endTime) ||
      checkpoint.endTime! % MANAGED_MINUTE !== 0 || checkpoint.endTime! < earliest || checkpoint.endTime! > now + MANAGED_MINUTE) {
      throw Error('手动托管检查点未与同一笔成交对齐');
    }
    if (checkpoint.preBuyStopSales && JSON.stringify(checkpoint.preBuyStopSales) !== JSON.stringify(managed.checkpoint?.preBuyStopSales ?? []))
      throw Error('预保护减仓记录与币安成交不一致');
    if (managed.checkpoint?.preBuyStopSales?.length) {
      const actual=balance(row);
      const quantity=row.status.quantity!;
      checkpoint={...checkpoint,preBuyStopSales:managed.checkpoint.preBuyStopSales,remainingQuantity:quantity,
        remainingCost:quantity*actual.entry,averageEntryPrice:actual.entry,realizedPnl:actual.realized-(managed.followBasis?.realizedBefore ?? managed.realizedBefore ?? 0)};
    }
    if (JSON.stringify(checkpoint.marginRejectedAdditions ?? []) !== JSON.stringify(managed.checkpoint?.marginRejectedAdditions ?? []))
      throw Error('本金不足的加仓轮次须以执行器记录为准');
    if (managed.followBasis) {
      const prior = managed.checkpoint!;
      const realizedReductions = (value: QualityResult) => (value.additionReductions ?? []).filter(fill => fill.fraction > 0);
      if (checkpoint.initialNotional !== prior.initialNotional ||
        JSON.stringify(checkpoint.additionFills ?? (checkpoint.additionFill ? [checkpoint.additionFill] : [])) !==
          JSON.stringify(prior.additionFills ?? (prior.additionFill ? [prior.additionFill] : [])) ||
        JSON.stringify(checkpoint.mirrorFill) !== JSON.stringify(prior.mirrorFill) ||
        JSON.stringify(realizedReductions(checkpoint)) !== JSON.stringify(realizedReductions(prior))) {
        throw Error('实盘策略进度与已确认的成交不一致');
      }
    }
    if (decision) {
      const action = decision.action;
      if (!action || action.id !== 'managed-' + revision || !['add', 'mirror', 'support-reduction', 'close'].includes(decision.kind)
        || decision.kind !== action.action || !Number.isSafeInteger(action.at)
        || action.at < earliest || action.at > now + 1000 || decision.through < action.at ||
        !Number.isSafeInteger(decision.through) || decision.through > now + MANAGED_MINUTE || decision.through % MANAGED_MINUTE !== 0) {
        throw Error('手动托管动作未通过核对');
      }
      if (action.action === 'add' && (decision.kind !== 'add' || !(action.notional > 0 && Number.isFinite(action.notional))
        || action.at !== decision.evidence?.at || action.notional !== decision.evidence.notional
        || (action.impulseFreshUntil !== undefined && (action.at % 300_000 !== 0 || action.impulseFreshUntil !== action.at + 300_000)))) {
        throw Error('手动托管加仓金额或时点未通过核对');
      }
      if ((action.action === 'mirror' || action.action === 'support-reduction') &&
        ((decision.kind !== 'mirror' && decision.kind !== 'support-reduction') || !(action.fraction > 0 && action.fraction < 1)
          || action.fraction !== decision.evidence?.fraction || action.at !== decision.evidence.at)) {
        throw Error('手动托管减仓比例或时点未通过核对');
      }
      if(decision.kind==='mirror' && (wantsEventMirror(managed.monitor.plan) || decision.evidence?.event)){
        if(!wantsEventMirror(managed.monitor.plan) || !decision.evidence?.event || managed.checkpoint?.mirrorFill ||
            Object.values(row.orders).some(order=>order.role==='mirror' && order.fills?.length))
          throw Error('事件镜像方案、触发证据或实际成交状态不符');
      }
      if (checkpoint.endTime! > action.at) throw Error('手动托管动作早于已确认进度');
      if (managed.exchangeMirror && decision.kind === 'mirror') {
        // Older pages can still report a candle touch. The native order keeps its identity.
        // Continue monitoring subsequent candles without queuing a second sell or blocking additions.
        if (!row.orders.mirror && !checkpoint.mirrorFill)
          checkpoint = {...checkpoint,endTime:Math.max(checkpoint.endTime!,decision.through)};
      } else {
        managed.pending = decision;
        row.campaign.actions.push(action);
      }
    }
    if (managed.exchangeMirror && !managed.checkpoint?.mirrorFill && (checkpoint.endTime ?? 0) > (managed.checkpoint?.endTime ?? 0))
      row.beforeMirror = managed.checkpoint;
    managed.checkpoint = managed.planEpoch == null ? checkpoint : {
      ...checkpoint, instantMonitorSwitches: managed.checkpoint!.instantMonitorSwitches, followBasis: managed.followBasis,
    };
    managed.revision++;
    if (pageContact) lastContactAt = Date.now();
    write(row);
    return managed;
  }

  async function acceptManagedUpdate(...args: Parameters<typeof updateManaged>) {
    const row = rows.get(args[0]);
    if (row?.managed?.exchangeMirror && row.nativeStop && !row.orders.mirror?.terminal) {
      const market = await readMarket(row.campaign.source.symbol);
      if (!market) throw Error('币安合约规格待核实');
      if (!row.orders.mirror) await maintainMirror(row,market);
      else if (!await readMirrorChild(row,market)) throw Error('镜像子委托回报待核实');
    }
    return updateManaged(...args);
  }

  function skipManagedAction(row: UsdtCampaignLedger, market: UsdtMarket, action: UsdtFollowAction, current: ReturnType<typeof balance>) {
    if (row.managed?.pending?.action.id !== action.id) return;
    row.orders[action.id] = { id: usdtOrderId(owner, row.campaign.id, action.id), side: action.action === 'add' ? 'BUY' : 'SELL',
      quantity: '0', terminal: true, fills: [] };
    settleManagedUsdtDecision(row, action.id, market, current);
  }

  function reconcileExit(row: UsdtCampaignLedger, actual: UsdtLiveCampaign, market: UsdtMarket) {
    const fullExit = !!row.nativeStop?.exitAt || (row.managed ? row.managed.pending?.kind === 'close' : row.campaign.actions.some(a => a.action === 'close'));
    const next = structuredClone(row);
    const pendingBuy = Object.values(next.orders).some(order => order.side === 'BUY' && !order.terminal);
    if (pendingBuy) {
      const known = new Set(Object.values(next.orders).flatMap(order => (order.fills ?? []).map(fill => fill.id)));
      if (actual.fills.some(fill => fill.side === 'BUY' && !known.has(fill.id))) {
        throw Error('币安有尚未归属的买入成交，等待核对实盘余仓');
      }
    }
    const pooled=row.entryExecution===LIVE_FIRST_IOC && !!row.orders.open?.fills?.length;
    const fills = mergeUsdtExitFills(next, actual, market, true, fullExit||pooled);
    if (!fills.length && !actual.closedAt) return false;
    const held = syncBalance(next, market);
    if (held.held !== quantityUnits(actual.quantity, market.step)) throw Error('币安实际成交与当前余仓暂未对齐');
    if(pooled && !mergedSeatLots(next).marked && !pendingBuy){
      next.status.state='closed';next.status.issue='自动参与的合并仓已清零';write(next);return true;
    }
    const managed = next.managed;
    if (managed) {
      if (!fullExit || actual.closedAt) {
        if (managed.pending) next.skipped.push(managed.pending.action.id);
        managed.pending = undefined;
      }
      managed.revision++;
      if (fills.length) {
        const at = fills.at(-1)!.at;
        const quantity = Number(formatQuantity(held.held, market.step));
        const prior = managed.checkpoint;
        if (prior && !actual.closedAt) {
          managed.checkpoint = { ...prior, remainingQuantity: quantity, remainingCost: held.entry * quantity,
            averageEntryPrice: held.entry, realizedPnl: held.realized - (managed.realizedBefore ?? managed.followBasis?.realizedBefore ?? 0), pendingExit: undefined,
            endTime: Math.max(prior.endTime ?? 0, Math.ceil(at / MANAGED_MINUTE) * MANAGED_MINUTE) };
        } else if (!prior && !actual.closedAt) {
          managed.exchangeReduction = { at, quantity, entryPrice: held.entry, realized: held.realized - (managed.realizedBefore ?? managed.followBasis?.realizedBefore ?? 0) };
        }
      }
    }
    const pausedAfterReduction = !pooled && !!managed?.followBasis && !!fills.length && !actual.closedAt;
    next.status.state = pendingBuy || pausedAfterReduction ? 'blocked' : actual.closedAt ? 'closed' : 'tracking';
    next.status.issue = pendingBuy ? unsettledBuyIssue : pausedAfterReduction ? externalReductionIssue : undefined;
    write(next);
    return true;
  }

  function openAnchor(row: UsdtCampaignLedger, market: UsdtMarket) {
    const open = row.orders.open;
    const first = [...(open?.fills ?? [])].sort((a, b) =>
      a.at - b.at || a.id.length - b.id.length || a.id.localeCompare(b.id))[0];
    return row.managed?.anchor ?? (open?.fills?.length?row.manualOpening?.anchor:undefined) ?? (open?.exchangeId && first ? {
      symbol: market.symbol, positionSide: mode === 'hedge' ? 'LONG' as const : 'BOTH' as const,
      openedAt: first.at, openingTradeId: first.id, openingOrderId: open.exchangeId,
    } : undefined);
  }

  async function readOriginalPosition(row: UsdtCampaignLedger, market: UsdtMarket):Promise<UsdtLiveCampaign & {activeSegment?:UsdtLiveCampaign;closedCampaignIds?:string[]}> {
    const anchor = openAnchor(row, market);
    if (!anchor || !readManaged) throw Error('缺少可核对的币安首仓成交，暂缓实盘操作');
    const actual = await readManaged(anchor,row.entryExecution===LIVE_FIRST_IOC);
    if (!matchesManualAnchor(anchor, actual)) throw Error('币安仓位已换成另一笔首仓，暂缓实盘操作');
    if (!actual.closedAt) return actual;
    // A pre-buy stop can flatten the old leg between the final verification and the IOC fill.
    // Join only a sale by this guard and the reopening trade by this campaign's original IOC.
    let segment=actual;
    const fills=[...actual.fills];
    const closedCampaignIds:string[]=[];
    while (segment.closedAt) {
      const last=segment.fills.at(-1);
      const chronological=(a:{at:number;id:string},b:{at:number;id:string})=>a.at-b.at || a.id.length-b.id.length || a.id.localeCompare(b.id);
      const next=Object.entries(row.orders).filter(([,o])=>o.role==='add' && o.exchangeId && o.fills?.length)
        .map(([key,order])=>({key,order,first:order.fills!.reduce((a,b)=>chronological(a,b)<=0?a:b)}))
        .filter(({first})=>last && chronological(first,last)>0)
        .sort((a,b)=>chronological(a.first,b.first))[0];
      if (!next || !last) break;
      const guard=row.entryGuards?.[next.key]?.find(g=>g.increase);
      let closingId=row.orders['pre-buy-stop:'+next.key]?.exchangeId ?? guard?.child?.exchangeId;
      if (!closingId && guard && nativeProtection) {
        const child=await nativeProtection.entryGuard(market.symbol,mode==='hedge'?'LONG':'BOTH',guard,'inspect');
        if (child) {guard.child=child;closingId=child.exchangeId;write(row);}
      }
      if (closingId!==last.orderId || last.side!=='SELL') throw Error('加仓前原仓位已平，等待确认预保护成交归属');
      const reopened:BinanceManualAnchor={...anchor,openedAt:next.first.at,openingOrderId:next.order.exchangeId!,openingTradeId:next.first.id};
      const active=await readManaged(reopened);
      if (!matchesManualAnchor(reopened,active)) throw Error('加仓重开仓位的首笔成交待核对');
      closedCampaignIds.push(usdtLiveCampaignId(segment));
      fills.push(...active.fills);
      segment=active;
    }
    return segment===actual ? actual : {...actual,closedAt:segment.closedAt,quantity:segment.quantity,fills,activeSegment:segment,closedCampaignIds};
  }

  const lastMirrorCheck = new Map<string, number>();
  const lastGuardCheck = new Map<string, number>();
  const lastStepAt = new Map<string, number>();
  async function checkStop(row: UsdtCampaignLedger, market: UsdtMarket, read = () => readOriginalPosition(row, market)) {
    const stop = row.nativeStop;
    const fills = row.orders.open?.fills;
    if (!stop || stop.exitAt || !fills?.length || balance(row).held <= 0) return;
    if (!nativeProtection) throw Error('交易所止损执行接口不可用，暂停加仓');
    const actual = await read();
    if (actual.closedAt) { reconcileExit(row, actual, market); return; }
    const total = fills.reduce((sum, fill) => sum + fill.quantity, 0);
    const entry = fills.reduce((sum, fill) => sum + fill.quantity * fill.price, 0) / total;
    const tick = market.priceTick!;
    const plan = row.managed?.monitor.plan ?? row.campaign.frozenMonitor?.admission.round.instantMonitor?.plan;
    const additions = Object.entries(row.orders).filter(([key,o]) => key !== 'open' && o.side === 'BUY' && o.fills?.length && !key.startsWith('binance:'))
      .sort(([,a],[,b]) => a.fills![0].at - b.fills![0].at);
    // Restore the original round evidence if an earlier runtime omitted an intrabar F.
    const checkpoint = row.managed?.checkpoint ?? row.campaign.frozenMonitor?.checkpoint;
    for (const [index,[key,order]] of additions.entries()) {
      if (order.fixedExit != null || order.floorInputs || order.preBuyProtection) continue;
      const action = row.campaign.actions.find(a => a.id === key && a.action === 'add');
      const evidence = action && qualityAdditionFills(checkpoint ?? {}).find((f,i) => f.at === action.at && followAdditionId(f,i) === key);
      if (!evidence) continue;
      const rejected = [...checkpoint?.marginRejectedAdditions ?? [],...checkpoint?.atrRejectedAdditions ?? []].filter(f => f.at < evidence.at).length;
      const round = index + rejected;
      const resolved = resolveLiveAdditionRound(plan,round,checkpoint?.routeDecision,evidence.lane);
      if (resolved) order.fixedExit = fixedAdditionExit(evidence,additionExitForRound(resolved.rule,round + 1));
    }
    const floor = additions.map(([,order]) => order.fixedExit).filter((p): p is number => p != null && Number.isFinite(p) && p > 0).at(-1);
    const mirrored = Object.entries(row.orders).some(([k,o]) => (k === 'mirror' || o.role === 'mirror') && o.side === 'SELL' && o.fills?.length);
    const free = mirrored && liveFreeStaticDrawdown(plan,additions.length,checkpoint?.routeDecision);
    const vetoRound = Math.max(additions.length + (checkpoint?.marginRejectedAdditions?.length ?? 0) +
      (checkpoint?.atrRejectedAdditions?.length ?? 0), checkpoint?.activeVetoStage?.afterAdditions ?? 0);
    const limited = frozenLimitedStopPct(plan, vetoRound, mirrored, checkpoint?.routeDecision);
    const phase = floor ? 'addition' : mirrored && (free || limited || stop.projection === FROZEN_PHASE_STOP) ? 'mirror' : 'entry';
    const venue=actual.activeSegment ?? actual;
    const venueCampaignId=usdtLiveCampaignId(venue);
    const crossed=!!actual.activeSegment && stop.venueCampaignId!==venueCampaignId;
    let trigger: number;
    let workingType: 'MARK_PRICE' | 'CONTRACT_PRICE';
    if (wantsTemplateLineNativeStop(plan)) {
      // native-stop-template-lines-v3: only the template's sell lines (each already minus its own redundancy) compete;
      // the addition breakeven floor F sizes the addition and is never a stop by itself. Raise-only holds within one stage.
      const round = limited !== undefined || stop.projection === FROZEN_PHASE_STOP ? vetoRound : additions.length;
      const stage = (mirrored ? 'mirrored' : 'pre-mirror') + ':' + round;
      const candidates: NativeStopCandidate[] = [
        {source:'limited-static', price:limited && entry * (1 - limited / 100), round:'up'},
        {source:'entry-line', price:phase === 'entry' ? stop.fixedEntry : undefined, round:'down'},
        {source:'entry-static', price:stop.pct ? entry * (1 - stop.pct / 100) : undefined, round:phase === 'entry' && stop.fixedEntry ? 'down' : 'up'},
        {source:'template-line', price:plan && checkpoint ? templatePhaseStopLine(plan, checkpoint, mirrored) : undefined, round:'down'},
        {source:'free-static', price:free ? entry * (1 - free / 100) : undefined, round:'up'},
      ];
      const held = !crossed && stop.tightest === NATIVE_STOP_TEMPLATE_LINES_VERSION && stop.stage === stage &&
        (limited === undefined || stop.projection === FROZEN_PHASE_STOP && stop.projectionBasis === entry) && stop.price && stop.price > 0 ? stop.price : undefined;
      let best = tightestNativeStop(candidates, Number(tick));
      // An active contract-price trigger is adjudicated by Binance. A bid at the line
      // cannot justify discarding a tighter frozen line or cancelling its existing stop.
      if (limited === undefined && stop.projection !== FROZEN_PHASE_STOP && best && !(held && best.trigger <= held)) {
        best = tightestNativeStop(candidates, Number(tick), Number(await exchange.book(market.symbol, 'SELL')));
      }
      if (held && (!best || best.trigger <= held)) {
        trigger = held;
        workingType = stop.workingType ?? 'CONTRACT_PRICE';
      } else {
        if (!best) throw Error('交易所保护价待核验');
        trigger = best.trigger;
        workingType = limited === undefined && best.source === 'entry-static' && phase === 'entry' && !stop.fixedEntry ? 'MARK_PRICE' : 'CONTRACT_PRICE';
        if (stop.source !== best.source) stop.source = best.source;
      }
      if (stop.tightest !== NATIVE_STOP_TEMPLATE_LINES_VERSION) stop.tightest = NATIVE_STOP_TEMPLATE_LINES_VERSION;
      if (stop.stage !== stage) stop.stage = stage;
      if (limited !== undefined) {
        stop.projection = FROZEN_PHASE_STOP;
        stop.projectionBasis = entry;
      }
    } else if (wantsTightestNativeStop(plan)) {
      // native-stop-tightest-v2: every in-force exit reference competes; the highest (least loss) wins and never moves down.
      const candidates: NativeStopCandidate[] = [
        {source:'entry-line', price:phase === 'entry' ? stop.fixedEntry : undefined, round:'down'},
        // Same rounding as v1 at entry, so v2 opens with the identical stop.
        {source:'entry-static', price:stop.pct ? entry * (1 - stop.pct / 100) : undefined, round:phase === 'entry' && stop.fixedEntry ? 'down' : 'up'},
        {source:'box-line', price:plan && checkpoint ? independentEntryStop(plan, checkpoint) : undefined, round:'down'},
        {source:'free-static', price:free ? entry * (1 - free / 100) : undefined, round:'up'},
        {source:'addition-floor', price:floor, round:'up'},
      ];
      const held = !crossed && stop.tightest === NATIVE_STOP_TIGHTEST_VERSION && stop.price && stop.price > 0 ? stop.price : undefined;
      let best = tightestNativeStop(candidates, Number(tick));
      // A stop at or above the bid would fire at once and Binance rejects it; the web monitor owns that exit.
      if (best && !(held && best.trigger <= held)) best = tightestNativeStop(candidates, Number(tick), Number(await exchange.book(market.symbol, 'SELL')));
      if (held && (!best || best.trigger <= held)) {
        trigger = held;
        workingType = stop.workingType ?? 'CONTRACT_PRICE';
      } else {
        if (!best) throw Error('交易所保护价待核验');
        trigger = best.trigger;
        workingType = best.source === 'entry-static' && phase === 'entry' && !stop.fixedEntry ? 'MARK_PRICE' : 'CONTRACT_PRICE';
        if (stop.source !== best.source) stop.source = best.source;
      }
      if (stop.tightest !== NATIVE_STOP_TIGHTEST_VERSION) stop.tightest = NATIVE_STOP_TIGHTEST_VERSION;
    } else {
      const base = floor ?? (free ? entry * (1 - free / 100) : Math.max(stop.fixedEntry ?? 0, stop.pct ? entry * (1 - stop.pct / 100) : 0));
      if (!(base > 0)) throw Error('交易所保护价待核验');
      workingType = phase !== 'entry' || stop.fixedEntry ? 'CONTRACT_PRICE' : 'MARK_PRICE';
      const ticks = base / Number(tick);
      trigger = Number(formatQuantity(phase === 'entry' && stop.fixedEntry ? Math.floor(ticks + 1e-9) : Math.ceil(ticks - 1e-9), tick));
    }
    let rotated=false;
    const rotate = () => {
      if(rotated)return;rotated=true;
      stop.replacement = {previous:[...new Set([...(stop.replacement?.previous ?? []),
        ...(stop.replacement?.bridge ? [stop.replacement.bridge] : []),stop.id])],closedCampaignIds:actual.closedCampaignIds ?? stop.replacement?.closedCampaignIds};
      stop.id = randomUUID();
    };
    if(stop.protectedQuantity!==actual.quantity){
      if(row.entryExecution===LIVE_FIRST_IOC && stop.protectedQuantity && stop.price!=null)rotate();
      delete stop.confirmed;
      stop.protectedQuantity=actual.quantity;write(row);
    }
    if (crossed || stop.price !== trigger || stop.phase !== phase || stop.workingType !== workingType) {
      if (crossed || stop.price != null && (stop.price !== trigger || (stop.workingType ?? (stop.fixedEntry ? 'CONTRACT_PRICE' : 'MARK_PRICE')) !== workingType)) rotate();
      delete stop.confirmed;
      Object.assign(stop,{price:trigger,phase,workingType,venueCampaignId});
      write(row);
    }
    if (stop.replacement && !stop.replacement.bridge) {
      stop.replacement.bridge = randomUUID();
      write(row);
    }
    const transition = phase === 'mirror' ? row.status.mirrorTransitions?.at(-1) : undefined;
    const addition = phase === 'addition' ? additions.at(-1)?.[1] : undefined;
    const confirm = (proof:{at:number;algoId:string;clientAlgoId:string}) => {
      if(lossGate && proof.clientAlgoId && proof.algoId && row.lossStopSources?.[proof.clientAlgoId]?.algoId!==proof.algoId){
        (row.lossStopSources??={})[proof.clientAlgoId]={algoId:proof.algoId,flat:stop.source==='free-static'};write(row);
      }
      if (addition?.fillFloor && (addition.floorProtection?.algoId !== proof.algoId || addition.floorProtection.quantity !== actual.quantity)) {
        addition.floorProtection = {...proof,trigger,quantity:actual.quantity};
        write(row);
      }
      if (!transition || transition.protectionConfirmedAt) return;
      transition.protectionConfirmedAt = proof.at;
      transition.protectionAlgoId = proof.algoId;
      transition.protectionClientId = proof.clientAlgoId;
      transition.protectionPrice = trigger;
      write(row);
    };
    const coveredAdd=additions.some(([key])=>row.entryGuards?.[key]?.some(g=>g.increase && g.state==='active'));
    const result = phase === 'entry' && !stop.replacement && !coveredAdd
      ? row.entryExecution===LIVE_FIRST_IOC?await nativeProtection.guardFollowPosition(stop.id,venue,trigger,workingType,undefined,false,confirm,true):await nativeProtection.guardFollowPosition(stop.id,venue,trigger,workingType)
      : await nativeProtection.guardFollowPosition(stop.id,venue,trigger,workingType,stop.replacement,true,confirm,...(row.entryExecution===LIVE_FIRST_IOC?[true] as const:[]));
    if (result === 'covered' || result === 'covered-retain') {
      const proof = await nativeProtection.inspectFollowStop?.(venue,trigger,workingType);
      if (proof && !proof.full) {
        delete stop.confirmed;
        write(row);
        throw Error(proof.text+'，暂停加仓');
      }
      if (stop.temporaryMark || stop.replacement || stop.confirmed?.id !== stop.id || stop.confirmed.phase !== phase || stop.confirmed.price !== trigger || stop.confirmed.revision !== proof?.revision) {
        delete stop.temporaryMark;
        stop.confirmed = {id:stop.id, phase, price:trigger, at:Date.now(),revision:proof?.revision};
        delete stop.replacement;
        write(row);
      }
      if (row.status.issue?.startsWith('止损 ') && row.status.issue.endsWith('暂停加仓')) {
        delete row.status.issue;
        write(row);
      }
      for (const [key,guards] of Object.entries(row.entryGuards ?? {})) {
        if (result === 'covered-retain') break;
        const buy=row.orders[key];
        if (!buy?.fills?.length || key === 'open' && !buy.terminal) continue;
        for (const guard of guards) {
          if (guard.type !== 'STOP_MARKET' || !guard.quantity || guard.state !== 'active') continue;
          // Recheck without the order being retired. Overlapping partial stops may be essential.
          const independent = await nativeProtection.inspectFollowStop?.(venue,trigger,workingType,[guard.id]);
          if (stop.projection === FROZEN_PHASE_STOP && !independent?.full) continue;
          if (independent && (!independent.full || independent.revision !== proof?.revision)) continue;
          await retireBuyGuard(row,key,guard,market,independent?.assertCurrent);
        }
      }
      lastGuardCheck.set(row.campaign.id, Date.now());
      return;
    }
    if (result === 'exit') {
      stop.exitAt = Date.now();
      row.status.issue = '正式止损未确认，正在核对余仓及退出委托';
      write(row);
      return;
    }
    delete stop.confirmed;
    write(row);
    if (result === 'temporary-mark') {
      stop.temporaryMark=true;
      row.status.issue='止损 暂由标记价覆盖全余仓，正在交接合约价止损，暂停加仓';
      lastGuardCheck.set(row.campaign.id,Date.now());write(row);return;
    }
    if (result === 'retry-formal') { stop.id = randomUUID(); write(row); }
    if (result === 'retry-bridge' && stop.replacement) { stop.replacement.bridge = randomUUID(); write(row); }
    if (result === 'replace') { rotate(); write(row); }
    const coverage = await nativeProtection.inspectFollowStop?.(venue,trigger,workingType);
    throw Error(coverage ? coverage.text+'，正式止损交接待核，暂停加仓' : '交易所止损尚未确认，正在核对，暂停加仓');
  }

  async function readMirrorChild(row: UsdtCampaignLedger, market: UsdtMarket) {
    const order = row.orders.mirror;
    if (!order || order.terminal) return;
    const report = await exchange.order(market,mode,order,false);
    if (!report) return;
    applyReport(row,'mirror',market,report);
    if (report.fills.length) await checkStop(row,market);
    return report;
  }

  // Warm fee inputs after the opening fills settle. Do not delay entry protection or
  // share fees between positions. A failed lookup never substitutes a configured rate.
  const prewarmedEventFees=new WeakSet<UsdtOrder>();
  const eventFees=new WeakMap<UsdtOrder,{at:number;read:ReturnType<UsdtExchange['mirrorFees']>}>();
  function readEventFees(open:UsdtOrder,symbol:string) {
    const cached=eventFees.get(open);
    if(cached && Date.now()-cached.at<300_000)return cached.read;
    const read=exchange.mirrorFees(symbol,open.fills!);
    const item={at:Date.now(),read};
    eventFees.set(open,item);
    read.catch(()=>{if(eventFees.get(open)===item)eventFees.delete(open);});
    return read;
  }

  async function maintainMirror(row: UsdtCampaignLedger, market: UsdtMarket) {
    const open = row.orders.open;
    if (!nativeProtection || !row.nativeStop || !open?.terminal || !open.fills?.length || row.orders.mirror ||
        row.nativeStop.exitAt || !market.priceTick || balance(row).held <= 0) return;
    const plan = row.managed?.monitor.plan ?? row.campaign.frozenMonitor?.admission.round.instantMonitor?.plan;
    if(wantsEventMirror(plan)){
      if(!row.managed?.checkpoint?.mirrorFill && !row.managed?.pending && !prewarmedEventFees.has(open)){
        prewarmedEventFees.add(open);
        void readEventFees(open,market.symbol);
      }
      return;
    }
    const rule = nativeMirrorTakeProfitRule(plan);
    const guards = row.entryGuards?.open;
    if (!guards || !rule) return;
    let guard = guards.find(g => g.type === 'TAKE_PROFIT_MARKET');
    const leg = mode === 'hedge' ? 'LONG' : 'BOTH';
    if (!guard) {
      if (!row.nativeStop.confirmed || row.status.withheldExitAt) return;
      const units = open.fills.reduce((sum,f) => sum + f.quantity, 0);
      const entry = open.fills.reduce((sum,f) => sum + f.price * f.quantity, 0) / units;
      const step = market.marketStep && Number(market.marketStep) > 0 ? market.marketStep : market.step;
      let quantity: string;
      if (rule.liveSizing) {
        try {
          if (row.campaign.liveEntry?.version !== 2 || Object.keys(row.orders).some(key => key !== 'open'))
            throw Error('首仓后已有其他委托，原始镜像保本量待核对');
          const drawdown = feeMirrorDrawdown(plan);
          if (!drawdown) throw Error('镜像后自由静态回撤尚未确认');
          const fees = await exchange.mirrorFees(market.symbol, open.fills);
          if (rows.get(row.campaign.id) !== row || row.nativeStop.exitAt || (row.managed ? row.managed.pending?.kind === 'close' : row.campaign.actions.some(a => a.action === 'close' && a.id !== 'mirror')))
            return;
          const sizing = sizeFeeMirror(open.fills, market, rule.gainPct, drawdown, fees);
          quantity = sizing.quantity;
          row.status.feeMirror = sizing;
          delete row.status.feeMirrorIssue;
        } catch (error) {
          const message = error instanceof Error ? error.message : '账户费用待核对';
          if (row.status.feeMirrorIssue !== message) { row.status.feeMirrorIssue = message; write(row); }
          return;
        }
      } else {
        quantity = formatQuantity(Math.floor(units * Number(market.step) * rule.sellPct / 100 / Number(step) + 1e-9), step);
      }
      const sized = quantityUnits(quantity, market.step);
      if (sized < market.min || sized > market.max || sized > balance(row).held) return;
      guard = {id:usdtOrderId(owner,row.campaign.id,'open:tp'), type:'TAKE_PROFIT_MARKET',
        workingType:'CONTRACT_PRICE', price:formatQuantity(Math.ceil(entry * (1 + rule.gainPct / 100) / Number(market.priceTick) - 1e-9), market.priceTick),
        quantity, state:'sent'};
      guards.push(guard);
      write(row);
      try { await nativeProtection.entryGuard(market.symbol, leg, guard, 'place'); }
      catch (error) {
        if (guard.state === 'retired') row.nativeStop.exitAt = Date.now();
        write(row);
        throw error;
      }
      guard.state = 'active';
      write(row);
    }
    if (guard.state === 'retired') return;
    await inspectMirror(row, market, guard);
  }

  async function inspectMirror(row: UsdtCampaignLedger, market: UsdtMarket, guard: UsdtEntryGuard) {
    if (!nativeProtection) throw Error('交易所镜像回报接口不可用');
    const leg = mode === 'hedge' ? 'LONG' : 'BOTH';
    let child;
    try { child = await nativeProtection.entryGuard(market.symbol, leg, guard, 'inspect'); }
    catch (error) {
      if (guard.state === 'retired' && row.nativeStop && balance(row).held > 0) {
        row.nativeStop.exitAt = Date.now();
        write(row);
      }
      throw error;
    }
    if (guard.state === 'retired') {
      row.status.feeMirrorIssue = '原镜像保护单已终止，币安未返回成交子委托';
      write(row);
      return;
    }
    if (child) {
      if (Number(child.quantity) !== Number(guard.quantity)) throw Error('镜像子委托数量不一致');
      row.orders.mirror = {...child, side:'SELL', role:'mirror', terminal:false, sentAt:Date.now()};
      write(row);
      await readMirrorChild(row,market);
    }
  }

  async function retireBuyGuard(row:UsdtCampaignLedger,key:string,guard:UsdtEntryGuard,market:UsdtMarket,permit?:()=>void) {
    if (!nativeProtection) throw Error('交易所预保护接口待核对');
    const child = guard.child ?? await nativeProtection.entryGuard(market.symbol,mode === 'hedge'?'LONG':'BOTH',guard,'cancel',...(permit ? [permit] as const : []));
    if (child) {
      if (!(Number(child.quantity)>0 && Number(child.quantity)<=Number(guard.quantity))) throw Error('预保护子单数量超出原委托');
      const saleKey='pre-buy-stop:'+key;
      guard.child=child;
      const sale=row.orders[saleKey] ??= {...child,side:'SELL',role:'pre-buy-stop',terminal:false,sentAt:Date.now(),heldBefore:formatQuantity(balance(row).held,market.step)};
      if (sale.exchangeId!==child.exchangeId || sale.id!==child.id) throw Error('预保护子单身份变化');
      write(row);
      if (!sale.terminal) {
        const report=await exchange.order(market,mode,sale,false);
        if (!report) throw Error('预保护已触发，按原子单号核对实际减仓');
        applyReport(row,saleKey,market,report);
        if (!report.terminal) throw Error('预保护部分成交，等待原子单最终回报');
      }
    }
    guard.state='retired';
    write(row);
  }

  async function inspectPendingBuyGuard(row:UsdtCampaignLedger,key:string,market:UsdtMarket) {
    if (!nativeProtection) return;
    for (const guard of row.entryGuards?.[key] ?? []) {
      if (!guard.increase || guard.state !== 'active') continue;
      const child=guard.child ?? await nativeProtection.entryGuard(market.symbol,mode === 'hedge'?'LONG':'BOTH',guard,'inspect');
      if (child) {
        guard.child=child;
        write(row);
        await retireBuyGuard(row,key,guard,market);
      }
    }
  }

  function expiredGuards(row: UsdtCampaignLedger) {
    return Object.entries(row.entryGuards ?? {}).filter(([key]) => {
      const order = row.orders[key];
      return !order || order.terminal && (!order.fills?.length || row.status.state === 'closed' || balance(row).held === 0);
    });
  }

  async function retireGuards(row: UsdtCampaignLedger, retryKey?:string) {
    for (const [key, guards] of expiredGuards(row)) {
      for (const guard of guards) {
        if (guard.type === 'TAKE_PROFIT_MARKET' && guard.state !== 'retired' && row.orders.open?.fills?.length && !balance(row).held) {
          const market = await readMarket(row.campaign.source.symbol);
          if (!market) throw Error('等待合约规格核对历史镜像子委托');
          if (!row.orders.mirror) await inspectMirror(row,market,guard);
          else if (!row.orders.mirror.terminal) await readMirrorChild(row,market);
          if (row.orders.mirror && !row.orders.mirror.terminal)
            throw Error('余仓已平，等待原镜像子委托的最终成交回报');
        }
        if (guard.state === 'sent' || guard.state === 'active') {
          if (!nativeProtection) throw Error('预挂保护单待撤销，交易所接口不可用');
          if (guard.increase) {
            const market=await readMarket(row.campaign.source.symbol);
            if (!market) throw Error('预保护等待核对合约规格');
            await retireBuyGuard(row,key,guard,market);
          } else await nativeProtection.entryGuard(row.campaign.source.symbol, mode === 'hedge' ? 'LONG' : 'BOTH', guard, 'cancel');
        }
        guard.state = 'retired';
        write(row);
      }
      delete row.entryGuards![key];
      if (!row.orders[key] && key!==retryKey) {
        if (!row.skipped.includes(key)) row.skipped.push(key);
        const managed=row.managed;
        if (managed?.pending?.action.id===key) {
          if (managed.checkpoint) managed.checkpoint.endTime=Math.max(managed.checkpoint.endTime??0,managed.pending.through);
          managed.pending=undefined;
          managed.revision++;
        }
      }
      write(row);
    }
  }

  const anomalyChecked = new Map<string, number>();
  async function recordDelayedExit(row: UsdtCampaignLedger, now: number) {
    if (!readPositions || row.status.unexpectedExit || row.status.state === 'closed' || row.status.state === 'ignored'
      || !row.orders.open?.fills?.length || row.managed && !row.managed.followBasis) return;
    const close = row.campaign.actions.find(action => action.action === 'close' && action.at !== row.status.withheldExitAt);
    if (!close) return;
    const follow = row.managed?.followBasis;
    const due = delayedExitDueAt(close.at, row.campaign.actions[0]?.at, follow?.effectiveAt);
    if (!close || due > now || (anomalyChecked.get(row.campaign.id) ?? 0) + 15_000 > now) return;
    anomalyChecked.set(row.campaign.id, now);
    const snapshot = await readPositions();
    const symbol = row.status.market ?? row.campaign.source.symbol;
    const position = snapshot.positions.find(p => p.symbol === symbol && p.direction === 'long'
      && p.positionSide === (mode === 'hedge' ? 'LONG' : 'BOTH'));
    if (!position || snapshot.observedAt < due || rows.get(row.campaign.id) !== row) return;
    row.status.unexpectedExit = { exitAt: close.at, observedAt: snapshot.observedAt, quantity: position.quantity, issue: row.status.issue };
    write(row);
  }

  /**
   * entry-prewarm-v1（2026-12-07 用户同意）：首仓在等止损价的空档，先清理该合约残留的保护委托、切逐仓、设杠杆，
   * 止损价一到只剩核对、预挂止损和下单。每笔信号只预热一次；失败不影响开仓，开仓时照旧完整核对。
   * 不改变是否开仓、开多少、杠杆上限和止损的口径。
   */
  async function prewarmOpening(row: UsdtCampaignLedger, market: UsdtMarket, notional: number, stopDistance?: number) {
    const id = row.campaign.id;
    if (prewarmed.has(id) || !(notional > 0)) return;
    prewarmed.add(id);
    try {
      if(row.entryExecution===LIVE_FIRST_IOC && (!readPositions || (await readPositions(true)).positions.some(p=>p.symbol===market.symbol && Number(p.quantity)>0)))return;
      await protection?.beforeOpening(market.symbol);
      const leverage = await exchange.prepareOpening(market, row.campaign.leverage, notional, stopDistance);
      if (leverage && row.status.entryTrace && rows.get(id) === row) row.status.entryTrace.prewarmedAt = Date.now();
    } catch { /* The opening itself repeats every check and reports its own issue. */ }
  }
  function missedOpeningReason(row: UsdtCampaignLedger, now: number, closing: boolean) {
    const campaign = row.campaign, trace = row.status.entryTrace;
    if (closing) return '策略已要求平仓';
    if (!accepting) return '执行器已暂停新增仓位';
    if (!validUsdtLiveEntry(campaign) || campaign.liveEntry.capturedAt < entryAfter) return '首仓授权不适用于本次执行';
    if (trace?.stopReceivedAt && trace.stopReceivedAt > liveEntryDeadline(campaign.liveEntry)) return '可用止损价送达时首仓窗口已过';
    if (now - (openingSync.get(campaign.id) ?? 0) > positionTimeout || trace?.waitingFor === 'connection')
      return '连接中断，有效期内未恢复本信号同步';
    if (!trace?.checkpointReceivedAt && trace) return '有效期内未收到持仓监测检查点';
    if (trace?.waitingFor === 'invalid-checkpoint') return '有效期内未收到匹配本信号且可开仓的检查点';
    if (trace?.waitingFor === 'line' && !trace.stopReceivedAt) return '检查点已收到，有效期内未取得策略确认的独立止损价';
    if (trace?.stopReceivedAt && row.waitingForEntryStop) return '已收到可用止损价，首仓复核未在有效期内完成';
    return row.status.issue ?? '首仓未在有效期内完成';
  }
  function pooledSupervisor(row:UsdtCampaignLedger){
    const anchor=row.managed?.anchor;
    return !!anchor && !row.managed?.followBasis && [...rows.values()].some(v=>v!==row&&v.manualOpening?.anchor.openingTradeId===anchor.openingTradeId&&
      v.manualOpening.anchor.symbol===anchor.symbol&&v.manualOpening.anchor.positionSide===anchor.positionSide&&
      !!v.orders.open&&(!v.orders.open.terminal || !!v.orders.open.fills?.length));
  }
  async function step(row: UsdtCampaignLedger, now: number) {
    if(pooledSupervisor(row))return;
    if (row.status.state === 'closed' || row.status.state === 'ignored') return;
    const { campaign } = row;
    const opened = row.orders.open;
    if(!opened && campaign.liveEntry && instantCooldown?.gate(campaign,row.status.entryTrace?.receivedAt)){
      row.status.state='ignored';row.status.issue=COOLDOWN_SKIP;delete row.seatWait;
      row.status.cooldownSource=campaign.frozenMonitor?.admission.record?.sample?.source;return write(row);
    }
    if(!opened && campaign.liveEntry && lossGate?.(campaign.liveEntry.capturedAt)===LOSS_PAUSE_SKIP){
      row.status.state='ignored';row.status.issue=LOSS_PAUSE_SKIP;delete row.seatWait;
      row.status.lossPauseSource=campaign.frozenMonitor?.admission.record?.sample?.source;return write(row);
    }
    const outstanding = Object.entries(row.orders).filter(([,order]) => !order.terminal);
    const existing = outstanding.find(([k,o]) => o.side === 'SELL' && k !== 'mirror' && o.role !== 'pre-buy-stop') ??
      outstanding.find(([,o]) => o.side === 'BUY') ?? outstanding[0];
    const closing: UsdtFollowAction | undefined = row.nativeStop?.exitAt
      ? {id:'exchange-stop-close', action:'close', at:row.nativeStop.exitAt} : row.managed
      ? row.managed.pending?.action.action === 'close' ? row.managed.pending.action : undefined
      : campaign.actions.filter(action => action.action === 'close' && action.at !== row.status.withheldExitAt)
        .sort((a, b) => Number(a.id === 'mirror') - Number(b.id === 'mirror'))[0];
    if (!opened && !existing && (closing || !accepting || campaign.actions[0].at < openingBoundary(row)
      || !validUsdtLiveEntry(campaign) || campaign.liveEntry.capturedAt < openingBoundary(row) ||
      !liveEntryOpen(campaign.liveEntry, now) || now > campaign.actions[0].at + liveEntryRuleOf(campaign.liveEntry).windowMs)) {
      if(row.seatWait && !closing && accepting && validUsdtLiveEntry(campaign) && !liveEntryOpen(campaign.liveEntry,now))row.status.seatExpiredSource=campaign.frozenMonitor?.admission.record?.sample?.source;
      const reason = row.seatWait?'有效期内未核清实盘席位，本次留舱':missedOpeningReason(row, now, !!closing);
      delete row.seatWait;
      row.status.state = 'ignored';
      row.status.issue = reason + '，未提交买单';
      return write(row);
    }
    if (!opened && !existing && now - (openingSync.get(campaign.id) ?? 0) > positionTimeout) {
      if (row.status.entryTrace) row.status.entryTrace.waitingFor = 'connection';
      if (row.status.issue !== '连接中断，等候本信号在有效期内重新同步') {
        row.status.state = 'waiting';
        row.status.issue = '连接中断，等候本信号在有效期内重新同步';
        write(row);
      }
      return;
    }
    if(row.seatWait){
      if(now<row.seatWait.nextAt)return;
      const check=admissions.then(async()=>{
        if(!row.seatWait || row.status.state==='ignored')return;
        row.seatWait.nextAt=Date.now()+5000;
        const proofs=seatConfig().limit===null?undefined:await readSeatProofs(Math.max(now,Date.now())), at=Math.max(now,Date.now());
        if(!row.seatWait || row.orders.open || !accepting)return;
        if(!campaign.liveEntry || !liveEntryOpen(campaign.liveEntry,at) || at>campaign.actions[0].at+liveEntryRuleOf(campaign.liveEntry).windowMs){
          row.status.seatExpiredSource=campaign.frozenMonitor?.admission.record?.sample?.source;delete row.seatWait;row.status.state='ignored';row.status.issue='有效期内未核清实盘席位，本次留舱';write(row);return;
        }
        const issue=seatIssue(seatSymbol(campaign.source.symbol),at,proofs);
        row.status.issue=issue;
        if(issue!==uncertain){
          delete row.seatWait;row.status.state=issue?'ignored':'waiting';
          if(issue==='持仓已满，跳过自动开仓')row.status.seatFullSource=campaign.frozenMonitor?.admission.record?.sample?.source;
        }
        write(row);
      });
      admissions=check.catch(()=>{});await check;
      return;
    }
    const market = (!campaign.source.market && (!campaign.source.exchange || campaign.source.exchange === 'binance'))
      ? await readMarket(campaign.source.symbol) : undefined;
    if (!market) {
      if (opened) throw Error('实盘持仓的原合约规格暂不可用');
      row.status.state = 'ignored';
      row.status.issue = '当前标的缺少同一币安 USDT 永续合约';
      return write(row);
    }
    // live-close-fastlane-v1 / live-addition-fastlane-v1: the fill reconciliation this step already did, reused by a close or an
    // addition instead of reading the whole fill history again (check() still rereads the live position quantity and entry).
    let stepRead: { at: number; actual: Awaited<ReturnType<typeof readOriginalPosition>> } | undefined;
    const readStep = async () => {
      const actual = await readOriginalPosition(row, market);
      stepRead = { at: Date.now(), actual };
      return actual;
    };
    const reuseStep = (within: number) => stepRead && Date.now() - stepRead.at <= within ? stepRead.actual : undefined;
    if (!existing && !closing && row.nativeStop && balance(row).held > 0 &&
        (!row.nativeStop.temporaryMark || (lastGuardCheck.get(campaign.id) ?? 0)+2000<=now) && (row.nativeStop.replacement || !row.nativeStop.confirmed || (lastGuardCheck.get(campaign.id) ?? 0) + 10000 < Date.now())) {
      await checkStop(row, market, readStep);
      if (row.nativeStop.exitAt || rows.get(campaign.id) !== row) return;
    }
    if (!existing && !row.nativeStop?.exitAt && !row.orders.mirror &&
        (lastMirrorCheck.get(campaign.id) ?? 0) + 1000 <= now) {
      lastMirrorCheck.set(campaign.id, now);
      await maintainMirror(row, market);
      if (row.orders.mirror || rows.get(campaign.id) !== row || row.nativeStop?.exitAt) return;
    }
    let current = syncBalance(row, market);
    let unsettledBuyId: string | undefined;
    if (existing) {
      const [key, order] = existing;
      const canCheckExit = closing && order.side === 'BUY' && current.held > 0;
      const knownGuardUnits=row.orders['pre-buy-stop:'+key]?.fills?.reduce((sum,f)=>sum+f.quantity,0) ?? 0;
      const lookup=openingLookup(row,order);
      const verifiedBase=knownGuardUnits && lookup.heldBefore!=null ? quantityUnits(lookup.heldBefore,market.step)-knownGuardUnits : undefined;
      const original=verifiedBase!=null && verifiedBase>=0 ? {...lookup,heldBefore:formatQuantity(verifiedBase,market.step)} : lookup;
      const report = await exchange.order(market, mode, original, false).catch(async error => {
        if (order.side==='BUY') await inspectPendingBuyGuard(row,key,market);
        // unfilled-opening-retire-v1: 20 minutes on, Binance has no such order, no position and no trade in the window.
        if (error instanceof UnresolvedFlatOpening && error.retirable && key === 'open' && pendingOpening(row, owner))
          return { terminal: true, fills: [], issue: unfilledOpeningIssue };
        if (!canCheckExit) {
          if ((order.fixedExit || key === 'mirror' || order.role === 'mirror') && order.fills?.length) await checkStop(row, market);
          throw error;
        }
        return undefined;
      });
      if (report) {
        applyReport(row, key, market, report);
        if ((order.side === 'BUY' || key === 'mirror' || order.role === 'mirror') && report.fills.length && row.nativeStop) {
          await checkStop(row, market);
          if (key === 'open' && rows.get(campaign.id) === row) await maintainMirror(row, market);
        }
        await retireGuards(row);
      }
      if (!report && order.side==='BUY') await inspectPendingBuyGuard(row,key,market);
      if (!report && (order.fixedExit || key === 'mirror' || order.role === 'mirror') && order.fills?.length && !closing) await checkStop(row, market);
      if (order.side === 'BUY' && key !== 'open' && !row.nativeStop?.exitAt) {
        const mirror = row.orders.mirror;
        if (!mirror) await maintainMirror(row,market);
        else if (!mirror.terminal) await readMirrorChild(row,market);
      }
      if (report?.terminal) return;
      if (!report && order.sentAt === undefined) {
        // Ledgers from older executors have no submission time; start the missing-order clock now.
        order.sentAt = Date.now();
        write(row);
      }
      if (!canCheckExit) {
        if (!report) throw Error(order.side === 'BUY' ? unsettledBuyIssue : '币安订单回报未齐，正在按原编号核对');
        return;
      }
      unsettledBuyId = order.id;
      current = syncBalance(row, market);
    }
    if (row.managed && !row.nativeStop?.exitAt) {
      if (!readManaged) throw Error('当前执行器无法核对手动托管仓位');
      const pending = row.managed.pending;
      if (!pending && (managedChecked.get(campaign.id) ?? 0) + 12_000 > now) return;
      // live-addition-fastlane-v1: a decision step reuses the guard check's read from a moment ago.
      const actual = (pending ? reuseStep(stepReuseMs) : undefined) ?? await readStep();
      if (row !== rows.get(campaign.id)) return;
      managedChecked.set(campaign.id, now);
      if ((readPositions || closing) && reconcileExit(row, actual, market)) return;
      if (verifyManagedUsdtFills(row, actual, market)) {
        syncBalance(row, market);
        row.status.state = 'closed';
        row.status.issue = undefined;
        row.managed.pending = undefined;
        return write(row);
      }
      current = syncBalance(row, market);
      if (!pending) {
        if (row.status.issue === externalReductionIssue) return;
        if (row.status.state !== 'tracking' && !closing) {
          row.status.state = 'tracking';
          row.status.issue = undefined;
          write(row);
        }
        return;
      }
    }
    if (!row.managed && closing && !readPositions && readManaged && current.held) {
      const actual = await readStep();
      if (reconcileExit(row, actual, market)) return;
    }
    if (!row.managed && readPositions && readManaged && opened?.exchangeId && opened.fills?.length && current.held) {
      const positionSide = mode === 'hedge' ? 'LONG' : 'BOTH';
      const snapshot = await readPositions();
      const position = snapshot.positions.find(item => item.symbol === market.symbol && item.positionSide === positionSide && item.direction === 'long');
      if (!position || quantityUnits(position.quantity, market.step) !== current.held ||
        Math.abs(Number(position.entryPrice) - current.entry) > Math.max(1e-8, current.entry * 1e-5)) {
        const actual = await readStep();
        if (reconcileExit(row, actual, market)) return;
      }
    }
    if (opened && !current.held) {
      row.status.state = current.initial ? 'closed' : 'ignored';
      if (!current.initial) row.status.issue ||= '首仓未成交';
      return write(row);
    }
    let action: UsdtFollowAction | undefined = unsettledBuyId ? closing
      : row.managed?.followBasis ? row.managed.pending?.action
      : campaign.actions.find(event => !row.orders[event.id] && !row.skipped.includes(event.id)
        && !(event.action === 'close' && event.at === row.status.withheldExitAt));
    if (closing && current.held && action?.action !== 'close') {
      // If the position is already closing, replaying missed buys or partial exits could add risk.
      row.skipped.push(...campaign.actions.filter(event => event.action !== 'close' && !row.orders[event.id] && !row.skipped.includes(event.id)).map(event => event.id));
      action = closing;
    }
    if (closing && current.held && !action && !row.skipped.includes(closing.id)) action = closing;
    if (!action || row.skipped.includes(action.id)) return;
    if ((action.action === 'mirror' || action.id === 'mirror') && (row.managed?.exchangeMirror || row.campaign.liveEntry?.version === 2 || row.entryGuards?.open?.some(g => g.type === 'TAKE_PROFIT_MARKET'))) {
      await maintainMirror(row, market);
      return;
    }
    const side = action.action === 'open' || action.action === 'add' ? 'BUY' : 'SELL';
    const signalNow = row.managed ? managedClock() : now;
    if(side==='BUY' && row.limitBreach){row.status.issue='冻结限价与实际成交冲突，暂停增加风险并保留退出管理';write(row);return;}
    if (side === 'BUY' && !mayIncrease(row, action, now, signalNow)) {
      row.skipped.push(action.id);
      row.status.issue = '该笔买入已过时，未追单';
      skipManagedAction(row, market, action, current);
      return write(row);
    }
    const pendingOther = [...rows.values()].some(other => other !== row && symbolOf(other) === market.symbol && !(other.managed?.anchor && row.manualOpening?.anchor.openingTradeId===other.managed.anchor.openingTradeId && pooledSupervisor(other))
      && !(row.entryExecution===LIVE_FIRST_IOC && action.action==='open' && other.managed && !other.managed.followBasis && !other.managed.pending && !Object.values(other.orders).some(o=>!o.terminal))
      && (balance(other).held > 0 || Object.keys(other.entryGuards ?? {}).length > 0 || Object.values(other.orders).some(order => !order.terminal)));
    if (pendingOther) throw Error('同一合约已有另一笔实盘战役');
    const eventSale=action.action==='mirror' && wantsEventMirror(livePlan(row));
    const book = action.action === 'close' || eventSale ? undefined : await exchange.book(market.symbol, side);
    // Legacy increases retain their frozen sizing rule. Strict first orders also budget for the enforceable IOC cap.
    if (side === 'BUY' && !market.priceTick) throw Error('无法核对币安最小价格单位');
    const sizingPrice = side === 'BUY'
      ? Number(formatQuantity(Math.floor(Number(book) * 1.01 / Number(market.priceTick)), market.priceTick!)) : undefined;
    if (side === 'BUY' && !(sizingPrice! > 0)) throw Error('币安卖一价暂不可用，未提交买单');
    const guarded=action.action==='open' && row.entryExecution===LIVE_FIRST_IOC;
    if(guarded && row.openingBasis==null && checkOpeningCheckpoint(campaign,campaign.source.symbol,now).valid && campaign.frozenMonitor?.checkpoint?.entryPrice){
      row.openingBasis=campaign.frozenMonitor.checkpoint.entryPrice;write(row);
    }
    const cap=guarded?entryIocCap(row.openingBasis,market.priceTick):undefined;
    if(guarded && (!cap || !(Number(book)<=Number(cap)))){
      row.status.issue=cap?'等待合约卖一价回到冻结入场价 +2.5% 以内':'等待可核验的冻结模拟入场价和价格精度';write(row);return;
    }
    const price = cap?Math.max(Number(cap),Number(sizingPrice)):Number(sizingPrice ?? book);
    if (action.action === 'open' && !row.managed && campaign.liveEntry
      && !liveEntryPriceAllows(campaign.liveEntry, now, Number(book), campaign.frozenMonitor?.checkpoint?.entryPrice)) {
      // live-entry-v2/v4: past the capture age the simulated entry price must still hold (1% / 3%); keep waiting inside the window.
      const waiting = `首仓等待卖一价回到模拟盘入场价 ${liveEntryRuleOf(campaign.liveEntry).latePct}% 以内`;
      if (row.status.issue !== waiting) {
        row.status.issue = waiting;
        write(row);
      }
      return;
    }
    let notional = action.action === 'open' ? campaign.notional : action.action === 'add' ? action.notional : 0;
    const baselineUnits = row.managed?.monitoringFrom ? quantityUnits(String(row.managed.entryQuantity), market.step) : current.initial;
    const checkpoint = row.managed?.checkpoint ?? campaign.frozenMonitor?.checkpoint;
    const decision = row.managed?.pending;
    const addEvidence = action.action === 'add' ? (() => {
      if (decision?.kind === 'add') return decision.evidence;
      const additions = [...qualityAdditionFills(checkpoint ?? {})];
      const openingImpulse = openingImpulseFill(checkpoint);
      if (openingImpulse) additions.push(openingImpulse);
      return additions.find((fill, i) => followAdditionId(fill, i) === action.id && fill.at === action.at);
    })() : undefined;
    let additionExit: QualityAdditionExitRule | undefined;
    let floorInputs:UsdtOrder['floorInputs'];
    let calculatorMaxCoins: number | undefined;
    const lateAddition = action.action === 'add' && wantsLiveAdditionV2(livePlan(row));
    if (lateAddition && signalNow - action.at > LIVE_ADDITION_V1_WINDOW_MS && !lateAdditionPriceValid(Number(book), addEvidence?.price)) {
      // live-addition-v2: past the original window the frozen signal price must still hold; keep waiting, do not void.
      row.status.issue = '加仓补单等待卖一价回到信号价 1% 以内';
      write(row);
      return;
    }
    if (action.action === 'add') {
      const basePlan = row.managed?.monitor.plan ?? (row.missingOpeningPlan ? undefined : campaign.frozenMonitor?.admission.round.instantMonitor?.plan);
      const completedRounds = Object.entries(row.orders).filter(([id, order]) => id !== 'open' && order.side === 'BUY' && order.fills?.length && !id.startsWith('binance:')).length;
      const rejectedRounds = (checkpoint?.marginRejectedAdditions?.length ?? 0) + (checkpoint?.atrRejectedAdditions?.length ?? 0);
      const resolved = resolveLiveAdditionRound(basePlan, completedRounds + rejectedRounds, checkpoint?.routeDecision, addEvidence?.lane);
      let ceiling: number | undefined;
      if (resolved) {
        const { rule, round: config } = resolved;
        additionExit = additionExitForRound(rule, completedRounds + rejectedRounds + 1);
        if (nativeProtection) {
          floorInputs = freezeAdditionFloor(config,additionExit,addEvidence);
          if (floorInputs) calculateAdditionFloor(floorInputs,price);
        }
        if (config.quantityMode === 'fixed') ceiling = Number(config.quantity) * price;
        else if (config.quantityMode === 'entry' && row.orders.mirror?.terminal && row.orders.mirror.fills?.length) {
          const reduced = row.orders.mirror.fills.reduce((sum, fill) => sum + fill.quantity, 0);
          ceiling = (baselineUnits - reduced) * Number(market.step) * price;
        } else if (config.quantityMode === 'entry' && lateAddition) {
          row.status.issue = '等待镜像实际成交后补加仓';
          write(row);
          return;
        } else if (!config.quantityMode) ceiling = config.amountMode === 'entry' ? campaign.notional : config.amountUsdt;
        else if (config.quantityMode === 'calculator') {
          const mirrorReady = rule.positionVersion === HOLDING_LEDGER_ADDITION_VERSION
            || !!(row.orders.mirror?.terminal && row.orders.mirror.fills?.length)
            || !!row.managed?.checkpoint?.mirrorFill;
          const support = floorInputs ? calculateAdditionFloor(floorInputs,price).sizing.support : addEvidence?.sizing?.support;
          const signalPrice = addEvidence?.price;
          if (mirrorReady && support !== undefined && signalPrice !== undefined &&
              Number.isFinite(support) && support > 0 && Number.isFinite(signalPrice) && signalPrice > support) {
            const step = Number(market.step);
            const heldCoins = current.held * step;
            const realized = current.realized - (row.managed?.followBasis?.realizedBefore ?? row.managed?.realizedBefore ?? 0);
            const ledger = { held: heldCoins, cost: heldCoins * current.entry, realized };
            const atExec = calculateHoldingLedgerAddition(ledger, price, support);
            if (!atExec.error && atExec.addCoins > 0) {
              calculatorMaxCoins = atExec.addCoins;
              const signalSupport = floorInputs ? calculateAdditionFloor(floorInputs,signalPrice).sizing.support : support;
              const atSignal = calculateHoldingLedgerAddition(ledger, signalPrice, signalSupport);
              const liveExecNotional = atExec.addCoins * price;
              const liveSignalNotional = !atSignal.error && atSignal.addCoins > 0 ? atSignal.addCoins * signalPrice : 0;
              // Allow up to the 1% opening IOC slippage cushion when validating paper-vs-live notional;
              // the submitted order quantity is still strictly capped to atExec.addCoins without cushion.
              let slipNotional = 0;
              if (!row.managed) {
                const slipBudget = calculateHoldingLedgerAddition(
                  { held: heldCoins, cost: heldCoins * current.entry * 0.99, realized }, signalPrice, support);
                if (!slipBudget.error && slipBudget.addCoins > 0) slipNotional = slipBudget.addCoins * signalPrice;
              }
              ceiling = Math.max(liveExecNotional, liveSignalNotional, slipNotional) * (1 + 1e-6);
            } else {
              ceiling = 0;
            }
          } else if (lateAddition && !mirrorReady) {
            row.status.issue = '等待镜像实际成交后补加仓';
            write(row);
            return;
          }
        }
      }
      if (lateAddition && ceiling !== undefined && Number.isFinite(ceiling) && ceiling > 0 && notional > ceiling) {
        // live-addition-v2: a smaller live risk budget shrinks this round instead of skipping it.
        notional = ceiling / (1 + 1e-6);
      }
      if (!(ceiling !== undefined && Number.isFinite(ceiling) && ceiling > 0 && notional <= ceiling)) {
        row.skipped.push(action.id);
        skipManagedAction(row, market, action, current);
        row.status.issue = ceiling === undefined ? '执行器无法独立核验本轮冻结额度，已跳过加仓'
          : ceiling === 0 ? '实盘风险预算不足，已跳过加仓'
          : '请求超过本轮冻结加仓额度，已跳过加仓';
        return write(row);
      }
    }
    const stepSize = Number(market.step);
    const desired = eventSale ? 0 : action.action === 'close' ? current.held
      : 'fraction' in action ? Math.floor((action.action === 'mirror'
        ? row.managed?.followBasis ? Math.round(row.managed.followBasis.quantity / stepSize) : baselineUnits : current.held) * action.fraction + 1e-9)
      : Math.floor(notional / price / stepSize + 1e-9);
    let limit = side === 'BUY' ? market.max : current.held;
    if (calculatorMaxCoins !== undefined) {
      limit = Math.min(limit, Math.floor(calculatorMaxCoins / stepSize + 1e-9));
    }
    if (decision?.kind === 'add' && decision.evidence.sizing) {
      const support = floorInputs ? calculateAdditionFloor(floorInputs,price).sizing.support : decision.evidence.sizing.support;
      if (price <= support) limit = 0;
      else if (decision.evidence.positionVersion === HOLDING_LEDGER_ADDITION_VERSION) {
        const held = current.held * stepSize;
        const budget = calculateHoldingLedgerAddition({ held, cost: held * current.entry,
          realized: current.realized - (row.managed?.followBasis?.realizedBefore ?? row.managed?.realizedBefore ?? 0) }, price, support);
        limit = budget.error ? 0 : Math.min(limit, Math.floor(budget.addCoins / stepSize + 1e-9));
      } else {
        // The saved legacy formula selected coin quantity at the strategy price.
        // Keep the same risk budget at an adverse executable quote.
        const signalSupport = floorInputs ? calculateAdditionFloor(floorInputs,decision.evidence.price).sizing.support : support;
        const plannedRisk = decision.evidence.quantity * (decision.evidence.price - signalSupport);
        limit = Math.min(limit, Math.max(0, Math.floor(plannedRisk / (price - support) / stepSize + 1e-9)));
      }
    }
    const units = Math.min(desired, market.max, limit);
    let quantity = formatQuantity(units, market.step);
    if (!eventSale && (units < market.min || (side === 'BUY' && Number(quantity) * price < market.minNotional)
      || (side === 'SELL' && action.action !== 'close' && Number(quantity) * price < market.minNotional))) {
      row.skipped.push(action.id);
      row.status.state = opened ? 'tracking' : 'ignored';
      if (action.action === 'close') row.status.state = 'blocked';
      row.status.issue = '按方案金额或减仓比例换算后低于币安最小委托';
      if (action.action !== 'close') skipManagedAction(row, market, action, current);
      return write(row);
    }
    const opening = opened?.fills?.[0];
    const liveId = opened?.exchangeId && opening ? usdtLiveCampaignId({
      symbol: market.symbol, positionSide: mode === 'hedge' ? 'LONG' : 'BOTH', direction: 'long',
      fills: [{ id:opening.id, orderId:opened.exchangeId }],
    }) : undefined;
    const liveLeverage = !campaign.frozenMonitor?.admission.round.instantPosition && readPositions && liveId ? store.positionLeverage(liveId)?.leverage : undefined;
    let checkedCheckpoint: QualityResult | undefined;
    const maySendBuy = () => {
      const checkedAt = Math.max(now, Date.now());
      if (action.action === 'open' && checkedCheckpoint && campaign.frozenMonitor?.checkpoint !== checkedCheckpoint) {
        const latest = campaign.frozenMonitor?.checkpoint;
        const plan = campaign.frozenMonitor?.admission.round.instantMonitor?.plan;
        if (!plan || latest?.status !== 'open' || latest.pendingExit || latest.sampleId !== checkedCheckpoint.sampleId ||
            latest.groupId !== plan.id || !latest.endTime || latest.endTime > checkedAt ||
            independentEntryStop(plan, latest) !== row.nativeStop?.fixedEntry && !(row.nativeStop?.entryFallback && row.nativeStop.fixedEntry === undefined)) return false;
      }
      return mayIncrease(row, action, checkedAt, row.managed ? managedClock() : checkedAt) &&
        !(row.managed ? row.managed.pending?.action.action === 'close' : row.campaign.actions.some(event => event.action === 'close'));
    };
    const checkLoss=()=>{
      if(action.action==='open' && campaign.liveEntry){
        const reason=instantCooldown?.gate(campaign,row.status.entryTrace?.receivedAt) ?? lossGate?.(campaign.liveEntry.capturedAt);
        if(reason)throw new UnsentLossPause(reason);
      }
    };
    const confirmOpening = () => {
      checkLoss();
      if (!maySendBuy()) throw Error('开仓条件已失效，暂缓修改实盘合约设置');
    };
    if (action.action === 'open' && nativeProtection !== undefined) {
      const frozen = campaign.frozenMonitor?.admission.round.instantMonitor;
      const openCheckpoint = campaign.frozenMonitor?.checkpoint;
      if (row.status.entryTrace) delete row.status.entryTrace.waitingFor;
      if (!frozen || !nativeProtection || !readManaged || !market.priceTick) {
        row.status.state = 'ignored';
        row.status.issue = !frozen ? '首仓缺少冻结的买后方案，无法核验独立止损价' : '交易所止损接口或合约价格精度不可用，已跳过首仓';
        return write(row);
      }
      const {valid: validCheckpoint, fixed} = checkOpeningCheckpoint(campaign, market.symbol, now);
      checkedCheckpoint = validCheckpoint ? openCheckpoint : undefined;
      const hasBoxRule = hasIndependentEntryStopRule(frozen.plan);
      const pct = persistentStaticStopPct(frozen.plan);
      const validPct = pct !== undefined && pct > 0 && pct < 100;
      if (!fixed) {
        if (validPct && validCheckpoint) {
          // entry-pct-fallback-v1: the box line is not confirmed yet; open on the template's static percentage stop.
          row.nativeStop ??= { id: randomUUID(), pct, ...(hasBoxRule ? { entryFallback: ENTRY_PCT_FALLBACK } : {}) };
        } else {
          if (!hasBoxRule && !validPct && validCheckpoint) {
            row.status.state = 'ignored';
            row.status.issue = '缺少可核验的首仓止损价或交易所保护接口，已跳过实盘开仓';
            return write(row);
          }
          row.waitingForEntryStop = true;
          if (row.status.entryTrace) row.status.entryTrace.waitingFor = !openCheckpoint ? 'checkpoint' : !validCheckpoint ? 'invalid-checkpoint' : 'line';
          await prewarmOpening(row, market, Number(quantity) * price, validPct ? pct! / 100 : undefined);
          throw Error(!openCheckpoint ? '等候本信号的持仓监测检查点' : !validCheckpoint
            ? '等候匹配本信号且可开仓的检查点' : '检查点已收到，等候本次信号的独立止损价');
        }
      } else {
        if (fixed >= Number(book)) {
          row.status.state = 'ignored';
          row.status.issue = '独立止损价已达到或高于卖一价，已跳过首仓';
          return write(row);
        }
        // A line confirmed before the buy is sent replaces the percentage fallback, exactly as before this version.
        if (row.nativeStop?.entryFallback && row.nativeStop.fixedEntry === undefined && !row.orders.open && row.nativeStop.price === undefined) {
          row.nativeStop.fixedEntry = fixed;
          delete row.nativeStop.entryFallback;
        }
        row.nativeStop ??= { id: randomUUID(), fixedEntry: fixed, ...(validPct ? { pct } : {}) };
      }
    }
    if (action.action === 'add' && nativeProtection !== undefined) {
      if (!row.nativeStop) throw Error('原仓位缺少已冻结交易所止损，暂停加仓');
      await checkStop(row, market, async () => reuseStep(stepReuseMs) ?? readStep());
      if (row.nativeStop.temporaryMark && !row.nativeStop.exitAt) throw Error('止损 正在交接合约价保护，暂停加仓');
      if (row.nativeStop.exitAt || rows.get(campaign.id) !== row) return;
    }
    if(guarded && readPositions){
      const leg=mode==='hedge'?'LONG':'BOTH';
      const before=(await readPositions(true)).positions.find(p=>p.symbol===market.symbol&&p.direction==='long'&&p.positionSide===leg);
      if(!before){delete row.manualOpening;}
      else{
        const others=[...rows.values()].filter(v=>v!==row&&symbolOf(v)===market.symbol&&v.status.state!=='closed'&&v.status.state!=='ignored');
        if(others.some(v=>v.campaign.liveEntry && hasSeat(v,now,entryAfter) || v.managed?.pending || Object.values(v.orders).some(o=>!o.terminal)))
          throw Error('同合约已有自动仓或未决委托，等待原委托核清');
        const manual=others.find(v=>v.managed && !v.managed.followBasis)?.managed;
        const actual=manual&&readManaged?await readManaged(manual.anchor,true):await readOpenLeg?.(market.symbol,leg);
        const first=actual?.fills[0],anchor=first&&actual?{symbol:market.symbol,positionSide:leg,openedAt:actual.openedAt,openingTradeId:first.id,openingOrderId:first.orderId} as BinanceManualAnchor:undefined;
        if(!actual || actual.closedAt || !anchor || !matchesManualAnchor(anchor,actual)||Number(actual.quantity)!==Number(before.quantity))
          throw Error('同向手动仓尚未核清，暂不提交自动首仓');
        if(before.marginMode!=='isolated'||before.leverage!==campaign.leverage)throw Error('手动仓杠杆或保证金模式与冻结要求不一致，保留原设置');
        const temp={...row,orders:{}};mergeUsdtExitFills(temp,actual,market,true,true);const base=balance(temp);
        if(base.held!==quantityUnits(before.quantity,market.step)||Math.abs(base.entry-Number(before.entryPrice))>Math.max(1e-8,base.entry*1e-5))throw Error('手动余仓与逐笔成交不一致');
        row.manualOpening={anchor,quantity:base.held,entry:base.entry,orders:temp.orders};
      }
    }
    if (action.action === 'open' && !row.manualOpening) await protection?.beforeOpening(market.symbol);
    // liquidation-guard-v1：首仓止损距离取固定止损价与百分比止损中离开仓价更远的一条（偏保守）。
    const stopDistance = action.action === 'open' && row.nativeStop ? Math.max(row.nativeStop.pct ? row.nativeStop.pct / 100 : 0,
      row.nativeStop.fixedEntry && price > 0 ? (price - row.nativeStop.fixedEntry) / price : 0) || undefined : undefined;
    const openingArgs: [confirm?: () => void, notional?: number, reducing?: boolean, stopDistance?: number] = action.action === 'open' ? [confirmOpening, Number(quantity) * price, false, stopDistance] : side === 'SELL' ? [undefined, undefined, true] : [];
    const trackedGuards = Object.values(row.entryGuards ?? {}).flat().filter(g => g.state === 'active').map(g => g.id);
    const previousProtection = liveId ? protectionIds?.(market.symbol, row.nativeStop?.venueCampaignId ?? liveId) : undefined;
    const checking = exchange.check(market, mode, guarded&&row.manualOpening?row.manualOpening.quantity:current.held, guarded&&row.manualOpening?row.manualOpening.entry:current.entry, action.action === 'open'&&!row.manualOpening,
      side === 'BUY' ? liveLeverage ?? row.status.executionLeverage ?? campaign.leverage : 0,
      guarded&&row.manualOpening?'joined-position':row.managed ? campaign.frozenMonitor?.admission.round.instantPosition && row.managed.followBasis ? 'frozen-leverage' : row.managed.monitoringFrom ? 'manual-position' : 'existing-position' : undefined, trackedGuards.length ? [...(previousProtection ?? []), ...trackedGuards] : previousProtection, unsettledBuyId,
      ...openingArgs);
    const fastClose = action.action === 'close';
    // live-close-fastlane-v1: a close reuses this step's reconciled fills (check() rereads the live position quantity and entry);
    // without one, the fill history is read alongside check() instead of after it.
    // live-addition-fastlane-v1: an addition does the same; event mirrors share that path. Existing price mirrors keep the sequential reread.
    const fastAdd = action.action === 'add';
    const reuseVerified = fastAdd || eventSale;
    const reread = action.action === 'open' || fastClose && reuseStep(closeReuseMs) || reuseVerified && reuseStep(stepReuseMs)
      ? undefined : fastClose || reuseVerified ? readOriginalPosition(row, market) : undefined;
    reread?.catch(() => undefined);
    const executionLeverage = await checking;
    if (action.action === 'open' && executionLeverage) row.status.executionLeverage = executionLeverage;
    if (action.action !== 'open' && (!fastClose && !reuseVerified || reread)) {
      const actual = await (reread ?? readOriginalPosition(row, market));
      if (row !== rows.get(campaign.id) || reconcileExit(row, actual, market)) return;
      if (quantityUnits(actual.quantity, market.step) !== current.held) throw Error('币安首仓已核实，实际余仓仍待对账');
    }
    let eventMirror:UsdtOrder['eventMirror'];
    if(eventSale){
      const plan=livePlan(row);
      const event=(plan?.router?.structure??plan)?.mirrorTakeProfit?.event;
      const evidence=decision?.kind==='mirror'?decision.evidence.event:undefined;
      const live=()=>rows.get(campaign.id)===row && !row.nativeStop?.exitAt && row.managed?.pending===decision &&
        !row.orders[action.id] && !row.managed?.checkpoint?.mirrorFill;
      if(!live())return;
      try {
        if(!event||!evidence||!opened?.terminal||!opened.fills?.length||!row.managed?.followBasis||
            current.held!==current.initial||Object.values(row.orders).some(o=>o!==opened && o.fills?.length))
          throw Error('首仓或事件证据不完整，不能按网页比例卖出');
        if(paperExit(row.paperFollow) && !switchedFromPaper(row))throw Error('模拟盘全平优先');
        const fees=await readEventFees(opened,market.symbol);
        const bid=Number(await exchange.book(market.symbol,'SELL'));
        if(!live())return;
        if(paperExit(row.paperFollow) && !switchedFromPaper(row))throw Error('模拟盘全平优先');
        eventMirror=sizeEventMirror(market,opened.fills,fees,bid,event,evidence,liveFreeStaticDrawdown(plan,0));
        quantity=eventMirror.quantity;
      } catch(error) {
        if(!live())return;
        row.skipped.push(action.id);
        row.status.issue='本次事件镜像未委托，'+(error instanceof Error?error.message:'定量失败');
        skipManagedAction(row,market,action,current);
        return write(row);
      }
    }
    if (side === 'BUY' && !maySendBuy()) return;
    const attempts = Object.entries(row.orders).filter(([key]) => key === closing?.id || key.startsWith(closing?.id + ':'));
    const failedCloses = attempts.filter(([, order]) => !order.fills?.length).length;
    if (action.action === 'close' && failedCloses >= maxFailedCloses) {
      const reason = row.status.issue && !/^平仓第 \d+ 次未成交|^平仓已自动重试/.test(row.status.issue) ? row.status.issue : row.status.lastCloseIssue;
      if (reason) row.status.lastCloseIssue = reason;
      if (failedCloses >= maxCloseAttempts) {
        row.skipped.push(action.id);
        row.status.state = 'blocked';
        row.status.issue = '平仓已自动重试 ' + failedCloses + ' 次仍未成交，币安仍有余仓，等待人工核对' + (reason ? '。最后一次币安回报：' + reason : '');
        return write(row);
      }
      // live-close-retry-v2: the position was re-read and reconciled above; wait out the back-off, then resend at the actual balance.
      const lastSent = Math.max(0, ...attempts.map(([, order]) => order.sentAt ?? 0));
      const retryAt = lastSent + closeRetryDelay(failedCloses);
      if (Date.now() < retryAt) {
        const issue = '平仓第 ' + failedCloses + ' 次未成交' + (reason ? '（' + reason + '）' : '') + '，已按币安实际余仓重算，'
          + new Date(retryAt + 8 * 3600_000).toISOString().slice(11, 19) + ' 自动重试';
        if (row.status.state !== 'waiting' || row.status.issue !== issue) {
          row.status.state = 'waiting';
          row.status.issue = issue;
          write(row);
        }
        cooldown.set(campaign.id, Math.min(retryAt, Date.now() + 15_000));
        return;
      }
    }
    const priorCloses = attempts.length;
    const key = action.action === 'close' && priorCloses ? action.id + ':' + priorCloses : action.id;
    const order: UsdtOrder = { id: usdtOrderId(owner, campaign.id, key), side, quantity,...(cap?{entryExecution:LIVE_FIRST_IOC,limitPrice:cap}:{}), heldBefore: formatQuantity(guarded&&row.manualOpening?row.manualOpening.quantity:current.held, market.step), terminal: false, sentAt: Date.now() };
    if(eventMirror)order.eventMirror=eventMirror;
    if(lossGate && action.action==='close' && action.id!=='mirror'){
      const cp=row.managed?.checkpoint??campaign.frozenMonitor?.checkpoint, cause=cp?.exitSnapshot?.cause;
      const linked=row.managed?.pending?.kind==='close' && row.managed.pending.action.id===action.id;
      if(cause?.kind==='static-drawdown' && !cause.limitedStaticVersion &&
        (cp?.endTime===action.at || linked && row.managed?.pending?.kind==='close' && cp?.reason===row.managed.pending.reason))order.lossExitBasis='free-static';
      else if(cause?.kind==='static-drawdown' && !cause.limitedStaticVersion ||
        linked && row.managed?.pending?.kind==='close' && row.managed.pending.reason.includes('自由静态'))order.lossExitBasis='unverified';
    }
    if (action.action === 'add' || action.action === 'mirror' || key === 'mirror') order.role = action.action === 'add' ? 'add' : 'mirror';
    let verifyAddCoverage:(()=>void)|undefined;
    if (side === 'BUY' && nativeProtection !== undefined) {
      const plan = row.managed?.monitor.plan ?? campaign.frozenMonitor?.admission.round.instantMonitor?.plan;
      const tick = market.priceTick;
      if (!nativeProtection || !row.nativeStop || !tick || !plan) throw Error('缺少已核验的交易所保护');
      const guards: UsdtEntryGuard[] = [];
      if (action.action === 'open') {
        const limited = frozenLimitedStopPct(plan, 0, false);
        const rawTrigger = row.nativeStop.fixedEntry ?? Number(book) * (1 - row.nativeStop.pct! / 100) * 0.99;
        let trigger = formatQuantity(Math.floor(rawTrigger / Number(tick) + 1e-9), tick);
        if (limited !== undefined) {
          // The opening ask is provisional. The first real buy fills replace this basis in checkStop.
          const checkpoint = campaign.frozenMonitor?.checkpoint;
          const candidates: NativeStopCandidate[] = [
            {source:'limited-static', price:Number(book) * (1 - limited / 100), round:'up'},
            {source:'entry-line', price:row.nativeStop.fixedEntry, round:'down'},
            {source:'entry-static', price:row.nativeStop.pct && Number(book) * (1 - row.nativeStop.pct / 100), round:'up'},
            {source:'template-line', price:checkpoint && templatePhaseStopLine(plan, checkpoint, false), round:'down'},
          ];
          const best = tightestNativeStop(candidates, Number(tick));
          if (!best || best.trigger >= Number(book)) throw Error('镜像前预保护价待核实');
          trigger = formatQuantity(Math.round(best.trigger / Number(tick)), tick);
        }
        if (!(Number(trigger) > 0) || Number(trigger) >= Number(book)) throw Error('独立止损低于合约最小价位');
        // An armed SELL on a pre-existing manual long could execute before the first automatic fill.
        // Until a real buy joins that leg only its previous owner may manage it.
        if(!(guarded && row.manualOpening))guards.push({id:usdtOrderId(owner,campaign.id,key + ':sl'), type:'STOP_MARKET', price:trigger,
          quantity, workingType:'CONTRACT_PRICE', increase:true, state:'planned'});
      } else if (floorInputs) {
        order.floorInputs = floorInputs;
      }
      if (action.action === 'add') {
        const projected=order.floorInputs ? calculateAdditionFloor(order.floorInputs,Number(book)).trigger : order.fixedExit;
        const raw=projected ?? row.nativeStop.price;
        if (!(raw && raw>0)) throw Error('加仓前缺少可核验的预保护价');
        const trigger=formatQuantity(Math.ceil(raw/Number(tick)-1e-9),tick);
        if (Number(trigger)>=Number(book)) throw Error('加仓预保护价已触及，等候新机会');
        guards.push({id:usdtOrderId(owner,campaign.id,key+':sl'),type:'STOP_MARKET',state:'planned',increase:true,
          quantity,price:trigger,workingType:projected ? 'CONTRACT_PRICE' : row.nativeStop.workingType});
      }
      (row.entryGuards ??= {})[key] = guards;
      write(row);
      try {
        const leg = mode === 'hedge' ? 'LONG' : 'BOTH';
        for (const guard of guards) {
          confirmOpening();
          guard.state = 'sent';
          write(row);
          await nativeProtection.entryGuard(market.symbol, leg, guard, 'place');
          guard.state = 'active';
          write(row);
        }
        // live-addition-fastlane-v1: one position read shows whether the pre-buy stop already sold the held long (the next step
        // reconciles the full fills); the fresh ask and the stop verification are read together.
        const [held, freshAsk] = await Promise.all([
          action.action === 'add' ? exchange.heldUnits(market, mode) : undefined,
          exchange.book(market.symbol,'BUY').then(Number),
          (async () => {
            for (const guard of guards) {
              await nativeProtection.entryGuard(market.symbol,leg,guard,'verify');
              guard.verifiedAt=Date.now();
              order.preBuyProtection={clientAlgoId:guard.id,algoId:guard.exchangeId,quantity:guard.quantity!,price:guard.price,verifiedAt:guard.verifiedAt};
            }
          })(),
        ]);
        if (action.action === 'add' && held !== current.held) throw Error('加仓前实际余仓变化，重新评估');
        if (!(freshAsk>0 && freshAsk<=Number(book)*1.01+Number.EPSILON*freshAsk*4))
          throw Error('预保护核验期间卖一价上涨超过 1%，未提交市价买单');
        if (action.action === 'add' && nativeProtection.inspectFollowStop) {
          const stop = row.nativeStop;
          const actual = stepRead?.actual;
          if (!actual || !stop?.price || !stop.workingType || !stop.confirmed?.revision)
            throw Error('当前余仓的正式止损待核，暂停加仓');
          const {id,price,workingType,phase}=stop;
          const revision=stop.confirmed.revision;
          const proof = await nativeProtection.inspectFollowStop(actual.activeSegment ?? actual,
            price,workingType,guards.map(g => g.id)).catch(error => {
              throw new UnsentOrder(error instanceof Error ? error.message : '止损回报待核，暂停加仓');
            });
          if (!proof.full || proof.revision !== revision)
            throw new UnsentOrder(proof.text+'，余仓保护需重新核对，暂停加仓');
          verifyAddCoverage=()=>{
            if (row.nativeStop!==stop || stop.exitAt || stop.id!==id || stop.price!==price ||
                stop.phase!==phase || stop.workingType!==workingType || stop.confirmed?.revision!==revision)
              throw Error('正式止损目标已变化，等待重新核验，暂停加仓');
            proof.assertCurrent?.();
          };
        }
        confirmOpening();
      } catch (error) {
        const rejected = guards.some(guard => guard.state === 'retired');
        const reason = error instanceof Error ? error.message : '交易所未确认';
        row.status.issue = error instanceof UnsentOrder ? reason : `${action.action === 'add' ? '加仓' : '首仓'}预挂止损${rejected ? '被拒' : '未确认'}，未提交买单。${reason}`;
        write(row);
        await retireGuards(row,error instanceof UnsentOrder ? key : undefined);
        if (rejected) { row.status.state = action.action === 'open' ? 'ignored' : balance(row).held ? 'tracking' : 'closed'; return write(row); }
        throw Error(row.status.issue);
      }
    }
    if(guarded && row.manualOpening){
      const prior=row.manualOpening;
      const verified=readManaged?await readManaged(prior.anchor,true):await readOpenLeg?.(market.symbol,prior.anchor.positionSide);
      if(!verified || verified.closedAt || !matchesManualAnchor(prior.anchor,verified) || quantityUnits(verified.quantity,market.step)!==prior.quantity)
        throw Error('合并前原手动仓发生变化，本次未发单');
      const before={...row,orders:{}};mergeUsdtExitFills(before,verified,market,true,true);
      if(JSON.stringify(before.orders)!==JSON.stringify(prior.orders))throw Error('合并前手动成交已变化，重新核对');
      confirmOpening();
    }
    let verifyHandoffExit:(()=>void)|undefined;
    if (action.id==='exchange-stop-close' && nativeProtection?.checkHandoffExit) {
      const actual=await readOriginalPosition(row,market);
      if (reconcileExit(row,actual,market)) return;
      const scoped = row.nativeStop?.projection === FROZEN_PHASE_STOP ? row : undefined;
      const permit=await nativeProtection.checkHandoffExit(actual.activeSegment ?? actual,quantity,scoped);
      if (permit==='restored') {
        if (row.nativeStop) {delete row.nativeStop.exitAt;delete row.nativeStop.confirmed;write(row);}
        return;
      }
      verifyHandoffExit=permit;
    }
    if(action.action==='open' && campaign.liveEntry)await instantCooldown?.prepare(campaign);
    const permit=action.action==='open' && campaign.liveEntry ? await prepareLoss?.() : undefined;
    let wireSeats:SeatProofs|undefined, wireSeatAt=0;
    const seatFence=action.action==='open' && (strictEntry || seatConfig().revision>0);
    if(seatFence && seatConfig().limit!==null){
      wireSeats=Date.now()-proofAt<5000 && lastProofs?.snapshotOk ? lastProofs : await readSeatProofs();
      wireSeatAt=proofAt;
    }
    const checkDispatch=()=>{
      try {verifyAddCoverage?.();verifyHandoffExit?.();} catch (error) {throw new UnsentOrder(error instanceof Error?error.message:'止损回报已变化，暂停加仓');}
      checkLoss();
      if(seatFence || action.action==='open' && seatConfig().revision>0){
        const proof=lastProofs && proofAt>=Date.now()-5000?lastProofs:wireSeatAt>=Date.now()-5000?wireSeats:undefined;
        const seat=seatIssue(symbolOf(row),Date.now(),proof,row);
        if(seat)throw new UnsentOrder(seat);
      }
      if(action.action==='open' && instantCooldown && !instantCooldown.ready(campaign))throw new UnsentLossPause('冷静期清仓回报更新中，重新核对后提交');
      if(permit && (!permit() || !maySendBuy()))throw new UnsentLossPause('首仓条件有更新，重新核对后再提交');
    };
    let report;
    try {
      checkDispatch();
      order.sentAt=Date.now();
      row.orders[key] = order;
      row.status.state = 'waiting';
      row.status.issue = unsettledBuyId ? unsettledBuyIssue : undefined;
      write(row); // Durable before POST. An ambiguous POST is only ever queried by this same ID.
      report=await exchange.order(market,mode,order,true,...(verifyAddCoverage || verifyHandoffExit || action.action==='open' && (lossGate || instantCooldown || seatFence)?[checkDispatch] as const:[]));
    }
    catch(e){
      if(!(e instanceof UnsentOrder))throw e;
      delete row.orders[key];row.status.state=e.message===LOSS_PAUSE_SKIP || e.message===COOLDOWN_SKIP || e.message===FULL_LIVE_SEATS?'ignored':'waiting';
      if(e.message===FULL_LIVE_SEATS){delete row.seatWait;row.status.seatFullSource=campaign.frozenMonitor?.admission.record?.sample?.source;}
      if(e.message===uncertain){row.seatWait={since:row.status.entryTrace?.receivedAt??now,nextAt:Date.now()+5000};}
      if(e.message===COOLDOWN_SKIP){delete row.seatWait;row.status.cooldownSource=campaign.frozenMonitor?.admission.record?.sample?.source;}row.status.issue=e.message;
      if(e.message===LOSS_PAUSE_SKIP)row.status.lossPauseSource=campaign.frozenMonitor?.admission.record?.sample?.source;
      write(row);
      await retireGuards(row,row.status.state==='ignored'?undefined:key);return;
    }
    if (!report) throw Error('币安订单回报未齐，正在按原编号核对');
    applyReport(row, key, market, report);
    if ((side === 'BUY' || key === 'mirror' || order.role === 'mirror') && report.fills.length) {
      await checkStop(row, market);
      if (key === 'open' && rows.get(campaign.id) === row) await maintainMirror(row, market);
    }
    await retireGuards(row);
  }

  function syncLiveMonitor(row: UsdtCampaignLedger, key: string, market: UsdtMarket, held: ReturnType<typeof balance>) {
    const order = row.orders[key];
    const frozen = row.campaign.frozenMonitor;
    const anchor = openAnchor(row,market);
    if (!row.managed && key === 'open' && order.terminal && held.initial && anchor && row.nativeStop && readPositions &&
        frozen?.admission.round.instantMonitor && !frozen.admission.round.instantMonitor.plan.engine && readManaged) {
      const monitor = frozen.admission.round.instantMonitor;
      const pooled=!!row.manualOpening && row.entryExecution===LIVE_FIRST_IOC;
      const quantity = Number(formatQuantity(pooled?held.held:held.initial,market.step));
      const armedAt=pooled?Math.min(...order.fills!.map(f=>f.at)):anchor.openedAt;
      const firstMinute = Math.ceil(armedAt / MANAGED_MINUTE) * MANAGED_MINUTE;
      const sample = frozen.admission.record?.sample;
      const managed: BinanceManualPosition = { version:BINANCE_MANUAL_MONITOR_VERSION, anchor, monitor,
        armedAt, entryPrice:held.entry, entryQuantity:quantity, revision:0, planEpoch:0,
        exchangeMirror:nativeMirrorTakeProfitRule(monitor.plan) ? 'exchange-mirror-fill-v1' : undefined,
        followSample:sample && {groups:sample.groups,readings:sample.readings,fish:sample.source.fish},
        followBasis:{version:USDT_FOLLOW_MONITOR_BASIS,effectiveAt:firstMinute,quantity,entryPrice:held.entry,
          realizedBefore:pooled?held.realized:0,carriedAdditions:0} };
      const initial = initialBinanceManualCheckpoint(managed);
      const prior = frozen.checkpoint;
      managed.checkpoint = {...initial,instantMonitorSwitches:[],boxStopStates:prior && (prior.endTime ?? 0) <= anchor.openedAt ? prior.boxStopStates : undefined};
      row.managed = managed;
    }
    const managed = row.managed;
    const checkpoint = managed?.checkpoint;
    if (!managed || !checkpoint || (key !== 'mirror' && order.role !== 'mirror') || !order.fills?.length || !held.initial) return;
    const first = Math.min(...order.fills.map(f => f.at));
    if (first < managed.armedAt) return;
    const units = order.fills.reduce((sum,f) => sum + f.quantity,0);
    const price = order.fills.reduce((sum,f) => sum + f.price*f.quantity,0) / units;
    const minute = Math.floor(first / MANAGED_MINUTE) * MANAGED_MINUTE;
    const fill = {at:minute,executedAt:first,atOpen:first === minute,price,
      ...(order.eventMirror?{event:order.eventMirror.event}:{}),
      fraction:Math.min(1,Number(formatQuantity(units,market.step))/managed.entryQuantity),gainPct:(price/managed.entryPrice-1)*100};
    const transition = row.status.mirrorTransitions?.find(t => t.orderId === order.exchangeId);
    if (transition && transition.stageSwitchedAt == null) transition.stageSwitchedAt = Date.now();
    if (JSON.stringify(checkpoint.mirrorFill) === JSON.stringify(fill)) return;
    // Discard only an unsent decision made against the old phase. Sent orders retain their original identity.
    const pending = managed.pending;
    if (pending && !row.orders[pending.action.id]) {
      row.skipped.push(pending.action.id);
      managed.pending = undefined;
    }
    const quantity = Number(formatQuantity(held.held,market.step));
    const boundary = Math.ceil(first / MANAGED_MINUTE)*MANAGED_MINUTE;
    const prior = row.beforeMirror;
    const base = !checkpoint.mirrorFill && (checkpoint.endTime ?? 0) > boundary && prior && (prior.endTime ?? 0) <= boundary &&
      JSON.stringify(qualityAdditionFills(prior)) === JSON.stringify(qualityAdditionFills(checkpoint)) &&
      JSON.stringify(prior.additionReductions) === JSON.stringify(checkpoint.additionReductions) ? prior : checkpoint;
    delete row.beforeMirror;
    managed.checkpoint = {...base, endTime:Math.max(base.endTime ?? 0,boundary),
      mirrorFill:fill, remainingQuantity:quantity, remainingCost:quantity*held.entry,
      averageEntryPrice:held.entry,realizedPnl:held.realized-(managed.followBasis?.realizedBefore ?? managed.realizedBefore ?? 0),pendingExit:undefined};
    managed.revision++;
  }

  function applyReport(row: UsdtCampaignLedger, key: string, market: UsdtMarket, report: NonNullable<Awaited<ReturnType<UsdtExchange['order']>>>) {
    const previous = row.orders[key];
    const previousManaged = row.managed && structuredClone(row.managed);
    const previousStatus = structuredClone(row.status);
    const previousExitAt = row.nativeStop?.exitAt;
    const previousSkipped = [...row.skipped];
    const previousCheckpoint = row.beforeMirror;
    if (previous.exchangeId && report.exchangeId !== previous.exchangeId) throw Error('币安订单编号与本机记录不同');
    const breach=previous.entryExecution===LIVE_FIRST_IOC && report.fills.some(f=>!(f.price>0 && previous.limitPrice && f.price<=Number(previous.limitPrice)));
    const trades = new Map(report.fills.map(f => [f.id,f]));
    if (trades.size !== report.fills.length || previous.fills?.some(f => {
      const seen = trades.get(f.id);
      return !seen || seen.quantity !== f.quantity || seen.price !== f.price || seen.at !== f.at;
    }))
      throw Error('币安返回了较旧的累计成交记录');
    // A concurrent account snapshot may have imported these same child executions before the algo report arrived.
    const imported = Object.entries(row.orders).filter(([id, order]) => id.startsWith('binance:') &&
      order.exchangeId === report.exchangeId && order.side === previous.side && order.fills?.length &&
      order.fills.every(f => report.fills.some(m => m.id === f.id && m.quantity === f.quantity && m.price === f.price)));
    for (const [id] of imported) delete row.orders[id];
    const next = { ...previous, terminal: report.terminal, exchangeId: report.exchangeId, fills: report.fills };
    row.orders[key] = next;
    const priorManual=key==='open'&&row.manualOpening&&report.fills.length?Object.entries(row.manualOpening.orders).filter(([id])=>!(id in row.orders)):[];
    for(const [id,order] of priorManual)row.orders[id]=order;
    try {
      const held = syncBalance(row, market);
      const pendingBuy = Object.values(row.orders).some(order => order.side === 'BUY' && !order.terminal);
      row.status.state = report.terminal ? pendingBuy ? 'blocked' : held.held ? 'tracking' : held.initial ? 'closed' : 'ignored' : 'waiting';
      row.status.orderId = report.exchangeId;
      row.status.issue = pendingBuy && report.terminal ? unsettledBuyIssue : report.issue ?? (report.terminal && report.fills.reduce((sum, fill) => sum + fill.quantity, 0)
        < quantityUnits(previous.quantity, market.step) ? '订单部分成交，余仓按币安回报跟踪' : undefined);
      if (next.role === 'pre-buy-stop' && next.exchangeId && row.managed?.checkpoint) {
        const checkpoint=row.managed.checkpoint;
        const sales=[...checkpoint.preBuyStopSales??[]];
        const fresh=report.fills.filter(f=>!sales.some(s=>s.orderId===next.exchangeId && s.tradeId===f.id))
          .sort((a,b)=>a.at-b.at || a.id.length-b.id.length || a.id.localeCompare(b.id));
        let before=held.held+fresh.reduce((n,f)=>n+f.quantity,0);
        for (const f of fresh) {
          const quantity=Number(formatQuantity(f.quantity,market.step));
          sales.push({orderId:next.exchangeId,tradeId:f.id,at:f.at,quantity,price:f.price,fraction:f.quantity/before,
            costRemoved:quantity*f.price-f.realized,realizedPnl:f.realized});
          before-=f.quantity;
        }
        if (fresh.length) {
          const remaining=Number(formatQuantity(held.held,market.step));
          row.managed.checkpoint={...checkpoint,preBuyStopSales:sales,remainingQuantity:remaining,remainingCost:remaining*held.entry,
            averageEntryPrice:held.entry,realizedPnl:held.realized-(row.managed.followBasis?.realizedBefore ?? row.managed.realizedBefore ?? 0),
            endTime:Math.max(checkpoint.endTime??0,Math.ceil(fresh.at(-1)!.at/MANAGED_MINUTE)*MANAGED_MINUTE)};
          row.managed.revision++;
          if (pendingBuy && !held.held) row.status.state='waiting';
        }
      }
      if (next.floorInputs && report.fills.length) {
        const units = report.fills.reduce((sum,f) => sum+f.quantity,0);
        const price = report.fills.reduce((sum,f) => sum+f.quantity*f.price,0)/units;
        try {
          next.fillFloor = calculateAdditionFloor(next.floorInputs,price);
          next.fixedExit = next.fillFloor.trigger;
        } catch (error) {
          // A real fill must survive an exceptional price that makes the frozen floor impossible.
          if (!row.nativeStop) throw error;
          row.nativeStop.exitAt ??= Date.now();
          row.status.issue = '实际成交价无法形成冻结方案要求的保护价，已启动市价平仓';
        }
      }
      if ((key === 'mirror' || next.role === 'mirror') && next.side === 'SELL' && next.exchangeId && report.fills.length) {
        const first = report.fills.reduce((a,b) => a.at < b.at || a.at === b.at && (a.id.length-b.id.length || a.id.localeCompare(b.id))<=0 ? a : b);
        const transitions = row.status.mirrorTransitions ??= [];
        const prior=transitions.find(t => t.orderId === next.exchangeId);
        if (prior && first.at<prior.filledAt) {prior.firstTradeId=first.id;prior.filledAt=first.at;}
        if (!prior && !previous.fills?.length) transitions.push({orderId:next.exchangeId,firstTradeId:first.id,filledAt:first.at});
      }
      settleManagedUsdtDecision(row, key, market, held, report.insufficientMargin);
      syncLiveMonitor(row,key,market,held);
      const closingId = row.managed ? row.managed.pending?.kind === 'close' ? row.managed.pending.action.id : undefined
        : row.campaign.actions.find(action => action.action === 'close')?.id;
      if (closingId && (key === closingId || key.startsWith(closingId + ':')) && report.terminal && !report.fills.length) {
        cooldown.set(row.campaign.id, Date.now() + closeRetryMs); // Retry an unfilled close after a short pause.
      }
      if(breach){row.limitBreach=true;row.status.state='blocked';row.status.issue='币安逐笔首仓成交与冻结限价冲突，已保存实际成交，请核对';}
      write(row);
    } catch (error) {
      row.orders[key] = previous;
      for(const [id] of priorManual)delete row.orders[id];
      Object.assign(row.orders, Object.fromEntries(imported));
      row.managed = previousManaged;
      row.status = previousStatus;
      if (row.nativeStop) row.nativeStop.exitAt = previousExitAt;
      row.skipped = previousSkipped;
      row.beforeMirror = previousCheckpoint;
      throw error;
    }
  }

  const paperCheck = (row: UsdtCampaignLedger) => {
    const managed = row.managed, checkpoint = managed?.checkpoint, now = Date.now();
    const additions = managed ? (managed.followBasis?.carriedAdditions ?? 0) + (checkpoint?.additionFills?.length ?? (checkpoint?.additionFill ? 1 : 0))
      : row.campaign.actions.filter(a => a.action === 'add' && row.orders[a.id]?.fills?.length).length;
    const held = row.status.quantity ?? 0;
    const opened = !!managed || !!row.orders.open?.fills?.length;
    const items = comparePaperLive(row.paperFollow!, { opened, ignored: row.status.state === 'ignored' && !opened,
      waiting: row.status.state === 'waiting', additions, held,
      mirrored: !!checkpoint?.mirrorFill || !!row.orders.mirror?.fills?.length,
      closed: row.status.state === 'closed' || opened && !(held > 0),
      closing: managed?.pending?.kind === 'close' || !!row.nativeStop?.exitAt, issue: row.status.issue, ownPlan: switchedFromPaper(row) }, now);
    return { version: PAPER_LIVE_CONSISTENCY, checkedAt: now, paperAt: row.paperFollow!.receivedAt, items,
      ...(row.paperExitRemedy ? { remedy: { at: row.paperExitRemedy.at, paperExitAt: row.paperExitRemedy.paperExitAt, reason: row.paperExitRemedy.reason } } : {}) };
  };

  return {
    seatStatus,
    async inspectSeats(){await readSeatProofs();return seatStatus();},
    configureSeats(revision:number,limit:number|null){
      const prior=seatConfig();
      if(!Number.isSafeInteger(revision) || prior.revision!==revision)throw Error('实盘名额设置已变化，请核对最新状态');
      if(!validSeatLimit(limit))throw Error('名额上限必须为正整数');
      if(prior.limit!==limit)store.setLocal('live-seat-limit-v1',{revision:prior.revision+1,limit});
      return seatStatus();
    },
    get processing() { return active || manual; },
    auditIdle() {
      if (frozen || manual) return false;
      const now = Date.now();
      for (const row of rows.values()) {
        if (['closed','ignored'].includes(row.status.state)) continue;
        if (!row.orders.open && row.campaign.liveEntry && liveEntryOpen(row.campaign.liveEntry, now)) return false;
        if ((row.status.quantity ?? 0) > 0 && (row.managed?.pending || row.nativeStop?.exitAt || row.nativeStop?.replacement ||
            Object.values(row.orders).some(order => !order.terminal && order.role !== 'mirror' && order.role !== 'pre-buy-stop'))) return false;
      }
      return true;
    },
    queueAuditedClose(id:string, revision:number, checkpoint:QualityResult, decision:BinanceManualDecision, epoch?:number) {
      const row = rows.get(id);
      const held = row?.status.quantity ?? 0;
      if (!(held > 0) || !Number.isFinite(checkpoint.remainingQuantity) ||
          Math.abs(held - checkpoint.remainingQuantity!) > 8 * Number.EPSILON * held ||
          (decision.kind !== 'close' && !(decision.kind === 'mirror' && decision.evidence?.catchUp)) || active || !this.auditIdle() || !row?.managed ||
          row.managed.revision !== revision || row.managed.planEpoch !== epoch || row.managed.pending)
        throw Error('实盘状态已变化，等待空闲后重新核验');
      return updateManaged(id, revision, checkpoint, decision, epoch, USDT_FOLLOW_MONITOR_BASIS, false);
    },
    acknowledgeSeatReceipts(ids:unknown) {
      if(!Array.isArray(ids)) return;
      for(const id of ids.slice(0,100)){
        const r=rows.get(id);
        if(r?.status.state==='ignored' && r.status.seatFullSource){
          delete r.status.seatFullSource;
          store.save(r); // notification metadata only; never change the trade or its reservation interval
        }
      }
    },
    ingest, ingestCurrent, adopt, setManualMonitoring, mappingOnly: () => [...mappingOnly].map(([id, row]) => ({ id, revision: row.managed!.selectionRevision! })), switchManaged, switchFollowMonitor, updateManaged, acceptManagedUpdate,
    updateRecovered(incoming: UsdtFollowCampaign) {
      const row = rows.get(incoming.id);
      if (!row || row.managed || !store.local('imported-monitor:' + incoming.id) || !incoming.frozenMonitor ||
        JSON.stringify(row.campaign.frozenMonitor?.admission) !== JSON.stringify(incoming.frozenMonitor.admission) ||
        (incoming.frozenMonitor.checkpoint?.endTime ?? 0) < (row.campaign.frozenMonitor?.checkpoint?.endTime ?? 0))
        throw Error('交接监测状态身份或进度不符');
      ingest([incoming], Date.now(), true);
      row.campaign.frozenMonitor = incoming.frozenMonitor;
      write(row);
    },
    captureFrozenMonitors(campaigns: UsdtFollowCampaign[]) {
      for (const incoming of campaigns) {
        const row = rows.get(incoming.id), frozen = incoming.frozenMonitor;
        if (!row || row.managed || !frozen || store.local('imported-monitor:' + incoming.id) || ['closed','ignored'].includes(row.status.state)) continue;
        if (row.campaign.source.symbol !== incoming.source.symbol || row.campaign.notional !== incoming.notional ||
          row.campaign.leverage !== incoming.leverage || row.campaign.admittedAt !== incoming.admittedAt ||
          row.campaign.liveEntry?.templateId !== frozen.admission.round.instantMonitor?.templateId ||
          JSON.stringify(row.campaign.actions[0]) !== JSON.stringify(incoming.actions[0]))
          throw Error('原网页监测快照与实盘战役不符');
        if ((frozen.checkpoint?.endTime ?? 0) < (row.campaign.frozenMonitor?.checkpoint?.endTime ?? 0)) continue;
        if (row.campaign.frozenMonitor &&
          JSON.stringify(row.campaign.frozenMonitor.admission.round.instantMonitor) !== JSON.stringify(frozen.admission.round.instantMonitor))
          throw Error('原冻结模板已变化，禁止覆盖');
        row.campaign.frozenMonitor = frozen;
        write(row);
      }
    },
    async runPositionControl<T>(run: () => Promise<T>) {
      if (frozen) throw Error('执行器已冻结，禁止实盘操作');
      if (manual) throw Error('另一笔实盘操作正在进行，请稍后重试');
      manual = true;
      try {
        if (active) await new Promise<void>(resolve => { finishTick = resolve; });
        return await run();
      } finally { manual = false; }
    },
    async quiesce() {
      frozen = true;
      accepting = false;
      while (active || manual) await new Promise(resolve => setTimeout(resolve, 10));
    },
    thaw() { frozen = false; accepting = !store.paused(); entryAfter = Date.now(); waitsOnStartup.clear();store.setLocal('strict-seat-resume-boundary',entryAfter); lastContactAt = 0; },
    async reconcileForHandoff() {
      if (active || manual) throw Error('执行器仍在处理上一笔操作');
      for (const row of rows.values()) {
        if (['closed', 'ignored'].includes(row.status.state)) continue;
        const market = await readMarket(row.campaign.source.symbol);
        if (!market) throw Error('交接缺少原合约规格');
        for (const [key, order] of Object.entries(row.orders)) {
          if (order.terminal) continue;
          let report;
          try { report = await exchange.order(market, mode, openingLookup(row, order), false); }
          catch (error) {
            if (error instanceof UnresolvedFlatOpening && pendingOpening(row, owner)) continue;
            throw error;
          }
          if (!report) throw Error('未决订单尚未查明，交接保持冻结，禁止换编号补单');
          applyReport(row, key, market, report);
        }
        const held = syncBalance(row, market);
        if (held.held && readManaged && row.orders.open?.exchangeId && row.orders.open.fills?.length) {
          const actual = await readOriginalPosition(row, market);
          if (reconcileExit(row, actual, market)) continue;
        }
        write(row);
      }
    },
    managed: (includeFollow = false) => [...rows.values()].filter(row => row.managed && !pooledSupervisor(row) && row.status.state !== 'closed' && (includeFollow || !row.managed.followBasis))
      .map(row => ({ position: row.managed!, status: row.status })),
    managedArchive: (id: string) => {
      const managed = rows.get(id)?.managed;
      return managed && { version: managed.version, monitor: managed.monitor, armedAt: managed.armedAt,
        ...(managed.checkpoint ? { checkpoint: managed.checkpoint } : {}),
        ...(managed.checkpoint?.selectedL0Pct !== undefined ? { selectedL0Pct: managed.checkpoint.selectedL0Pct } : {}),
        ...(managed.checkpoint?.instantMonitorSwitches ? { switches: managed.checkpoint.instantMonitorSwitches } : {}),
        ...(managed.checkpoint?.status === 'closed' ? { exitReason: managed.checkpoint.reason } : {}) };
    },
    pauseNewOrders: () => { store.setPaused(true); accepting = false; },
    resumeNewOrders: (now = Date.now()) => { if (frozen) throw Error('交接冻结尚未解除'); store.setPaused(false); entryAfter = now; waitsOnStartup.clear();store.setLocal('strict-seat-resume-boundary',now); accepting = true; },
    get entryAfter() { return entryAfter; },
    /** executor-watchdog-v1: what the watchdog checks, without touching any ledger. */
    watchdogRows: () => [...rows.values()].filter(row => row.status.state !== 'closed' && row.status.state !== 'ignored').map(row => ({
      id: row.campaign.id, symbol: row.status.market ?? row.campaign.source.symbol, held: (row.status.quantity ?? 0) > 0,
      blocked: row.status.state === 'blocked', issue: row.status.issue,
      stopUnconfirmed: !!row.nativeStop && !row.nativeStop.exitAt && !row.nativeStop.confirmed })),
    /**
     * executor-exit-takeover-v1：网页断开时可由执行端接管退出判定的普通跟单仓位。
     * 币安上已同时挂好止盈和止损的仓位交给交易所，不在此列（用户 2026-12-07 要求）。
     */
    takeoverCandidates: () => [...rows.values()].flatMap(row => {
      const checkpoint = row.campaign.frozenMonitor?.checkpoint, admission = row.campaign.frozenMonitor?.admission;
      if (row.managed || row.status.state !== 'tracking' || !((row.status.quantity ?? 0) > 0) || !row.orders.open?.fills?.length ||
        !row.campaign.liveEntry || !admission?.round.instantMonitor || !admission.record.matchedAt || checkpoint?.status !== 'open' ||
        !Number.isSafeInteger(checkpoint.endTime) || row.nativeStop?.exitAt || row.status.withheldExitAt) return [];
      const unsettled = row.campaign.actions.some(action => !row.orders[action.id] && !row.skipped.includes(action.id)) ||
        Object.values(row.orders).some(order => !order.terminal && order.role !== 'mirror' && order.role !== 'pre-buy-stop');
      return [{ id: row.campaign.id, symbol: row.status.market ?? row.campaign.source.symbol, key: takeoverKey(row), unsettled,
        exchangeProtected: takeoverExchangeProtected(row), actionIds: row.campaign.actions.map(action => action.id),
        watch: { sample: admission.record.sample, buyAt: admission.record.matchedAt, base: checkpoint, position: admission.round.instantPosition,
          monitor: checkpoint.instantMonitorSwitches?.at(-1)?.to ?? admission.round.instantMonitor } }];
    }),
    /** Queue a full close decided by the executor. Refuses if the ledger moved since the candidate was read. */
    queueTakeover(id: string, key: string, action: UsdtFollowAction, note: string, at = Date.now()) {
      const row = rows.get(id);
      if (!row || active || manual || frozen || takeoverKey(row) !== key || row.campaign.actions.some(saved => saved.id === action.id)) return false;
      row.campaign.actions = [...row.campaign.actions, action];
      row.takeover = { ids: [...(row.takeover?.ids ?? []), action.id] };
      row.status.takeover = [...(row.status.takeover ?? []), { at, actionId: action.id, signalAt: action.at, note }].slice(-20);
      write(row);
      return true;
    },
    get authFailure() { return authFailure; },
    get paused() { return !accepting; },
    statuses: () => [...rows.values(), ...mappingOnly.values()].map(row => row.campaign.liveEntry && (!row.managed || row.managed.followBasis)
      ? { ...row.status,...(row.campaign.frozenMonitor?.admission.record?.liveOnlyMatchedAt ? {liveOnly:true as const}:{}), followMonitorTemplateId: row.managed?.monitor.templateId ?? row.campaign.liveEntry.templateId,
        canSwitchFollowMonitor: !row.managed?.pending && (row.status.state === 'tracking' || row.status.issue === externalReductionIssue),
        ...(row.paperFollow ? { paperCheck: paperCheck(row) } : {}) }
      : row.status),
    /** paper-exit-follow-v1：执行端巡检确认模拟盘已退出（网页不再同步这笔）时调用。 */
    notePaperExit(followId: string, at: number, reason: string, now = Date.now()) {
      const row = rows.get(followId);
      if (!row?.managed?.followBasis || paperExit(row.paperFollow)) return false;
      const actions = [...(row.paperFollow?.actions ?? row.campaign.actions.filter(a => a.action === 'open').map(a => ({ id: a.id, action: a.action, at: a.at }))),
        { id: 'close', action: 'close' as const, at }];
      notePaper(row, { version: PAPER_LIVE_CONSISTENCY, receivedAt: now, actions, exitReason: reason }, now);
      void this.tick();
      return true;
    },
    async tick(now = Date.now()) {
      if (active || manual || frozen) { if (active) rerun = true; return; }
      active = true;
      rerun = false;
      try {
        for (const row of [...rows.values()]) if (row.paperFollow) remedyPaperExit(row, now);
        const priority = (row: UsdtCampaignLedger) => {
          if (row.nativeStop?.exitAt || row.orders.open && (row.status.quantity ?? 0) > 0 &&
              row.campaign.actions.some(event => event.action === 'close')) return 0;
          if (row.managed?.pending?.action.action === 'close' && (row.status.quantity ?? 0) > 0) return 0;
          if ((row.status.quantity ?? 0) > 0 && (row.managed ? row.managed.pending?.action.action === 'add'
            : row.campaign.actions.some(a => a.action === 'add' && !row.orders[a.id] && !row.skipped.includes(a.id)))) return 0.5;
          if (row.orders.open && (row.status.quantity ?? 0) > 0 && (row.nativeStop?.replacement || !row.nativeStop?.confirmed ||
            Object.values(row.orders).some(o=>!o.terminal))) return 0;
          if (!row.orders.open && row.campaign.liveEntry && liveEntryOpen(row.campaign.liveEntry, now)) return 1;
          if ((row.status.quantity ?? 0) > 0) return 2;
          return 3;
        };
        const prioritized = [...rows.values()].filter(r => !['closed','ignored'].includes(r.status.state) ||
          Object.keys(r.entryGuards ?? {}).length).sort((a,b) => priority(a) - priority(b) ||
            (lastStepAt.get(a.campaign.id) ?? 0) - (lastStepAt.get(b.campaign.id) ?? 0));
        let checkedHistorical = false;
        for (const row of prioritized) {
          if (manual || frozen) break;
          if (row !== rows.get(row.campaign.id)) continue;
          if ((cooldown.get(row.campaign.id) ?? 0) > now) continue;
          if (row.status.state === 'closed' && !Object.keys(row.entryGuards ?? {}).length) continue;
          const historical = (row.status.quantity ?? 0) === 0 && row.orders.open && !row.orders.open.terminal &&
            now - (row.orders.open.sentAt ?? now) > 60_000 && !row.orders.open.fills?.length;
          if (historical && checkedHistorical) continue;
          if (historical) checkedHistorical = true;
          lastStepAt.set(row.campaign.id,Date.now());
          stepping=row;
          try { await retireGuards(row); await step(row, now); stepFailures.delete(row.campaign.id); }
          catch (error) {
            if (error instanceof UsdtApiError && (error.status === 401 || [-2014, -2015, -1022].includes(error.code ?? 0)))
              authFailure = { at: Date.now(), text: error.code === -2015 ? 'API Key、IP 白名单或权限不符（-2015）'
                : error.code === -2014 ? 'API Key 格式无效（-2014）' : error.code === -1022 ? '签名无效（-1022）' : 'HTTP 401' };
            if (row !== rows.get(row.campaign.id)) continue;
            if(error instanceof UnsentLossPause && !row.orders.open && error.message===COOLDOWN_SKIP){
              row.status.state='ignored';row.status.issue=error.message;delete row.seatWait;
              row.status.cooldownSource=row.campaign.frozenMonitor?.admission.record?.sample?.source;write(row);continue;
            }
            if(error instanceof UnsentLossPause && !row.orders.open && error.message===LOSS_PAUSE_SKIP){
              row.status.state='ignored';row.status.issue=error.message;delete row.seatWait;
              row.status.lossPauseSource=row.campaign.frozenMonitor?.admission.record?.sample?.source;write(row);continue;
            }
            if (row.status.state !== 'closed' && row.status.state !== 'ignored') row.status.state = 'blocked';
            row.status.issue = error instanceof Error ? error.message : '币安同步暂不可用';
            write(row);
            const failures = (stepFailures.get(row.campaign.id) ?? 0) + 1;
            stepFailures.set(row.campaign.id, failures);
            cooldown.set(row.campaign.id, Date.now() + (error instanceof UnresolvedFlatOpening ? 60_000 : stepRetryDelay(error, failures)));
          }
          finally { stepping=undefined; }
          const updated = rows.get(row.campaign.id);
          if (updated) await recordDelayedExit(updated, now).catch(() => undefined);
          if (updated?.status.state === 'closed') {
            lastStepAt.delete(row.campaign.id);
            await protection?.cleanup(row.campaign.source.symbol).catch(() => undefined);
          }
        }
      } finally {
        active = false;
        finishTick?.();
        finishTick = undefined;
        // live-close-fastlane-v1: a page decision that arrived mid-tick runs now instead of on the next one-second timer.
        if (rerun && !manual && !frozen) { rerun = false; setTimeout(() => void this.tick(), 0); }
      }
    },
  };
}
