import { joinRuleTexts } from '@/lib/fish/sniffRoles';
import { pendingEvidence } from '@/lib/fish/trendEvidence';
import { isFishRoleSet, sameFishCombination } from '@/lib/fish/intersection';
import {routeCrowd} from '@/lib/fish/razorCheck';
import {markSeatExpired} from '@/lib/fish/instantSeat';
import { isTrendDBarSignal } from '@/lib/fish/trendD';
import { nextSeatCapture, markSeatFull, pendingSeatCatches } from '@/lib/fish/instantSeat';
import { readFullReceipts, SEAT_EVENT, type SeatNotice } from '@/lib/fish/instantSeatCloud';
import { accountCaptureAllows, captureBlacklistAvailable, loadCaptureBlacklistMode, type CaptureSymbol } from '@/lib/fish/captureBlacklist';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { readFishAccountSettings } from '@/lib/fish/accountSettings';
import { CandidateHistory } from '@/lib/fish/captureFlowCheck';
import { captureExclusionKey, readCaptureExclusions } from '@/lib/fish/captureExclusions';
import { CapturePreferenceUnavailable, ensureCaptureBlacklistReady, ensureCaptureExclusionsReady } from './useFishAccountSettings';
import {loadFishSession,saveFishSession} from '@/lib/fish/session';
import { archiveFishForNextRound, collapseVisibleFish, mergeFishSignals, fishCatchKey, fishDedupKey } from '@/lib/fish/records';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FishScanner, initialFishProgress, combineFishRound, selectFishRound, deriveFishRound, saveFishMemberRound, fishSelectionKey, saveFishCombinationRound, type FishCombinationRound, type FishProgress, type FishScanSettings } from '@/lib/fishScanner';
import type { FishProgram } from '@/lib/fish/algorithm';
import { runFishHitRate, type FishHitRateOptions } from '@/lib/fish/hitRate';
import { fishDelay, FishTimeoutError, withFishRequestDeadline } from '@/lib/fish/shared';
import { fishRuleText } from '@/lib/fishRule';
import type { FishCombination } from '@/lib/fish/intersection';
import { backupFishSignals, restoreFishSignals, loadFishSignals, loadFishTombstones, saveFishSignals, recordFishDeletion, FISH_STORAGE_KEY, FISH_DELETED_KEY } from '@/lib/fishSignals';
import { loadFishLibraryBackup } from '@/lib/fish/libraryStore';
import { applyFishTombstones } from '@/lib/fish/tombstones';
import {mergeFishLists} from '@/lib/fish/tombstones';
import { mergeCabinImport } from '@/lib/fish/cabinTransfer';
import {freshFishExpiresAt,fishSignalInRoundWindow,reconcileFreshFish,type FishRoundWindow} from '@/lib/fish/roundWindow';
import { CAPTURE_CHAIN_LIVE_LOGICAL_KEY, CAPTURE_CONTINUITY_192H_VERSION, CURRENT_CAPTURE_CONTINUITY, LEGACY_CONTINUITY_GAP_HOURS, activeCaptureSeen, captureChainStorageKey, captureSeenStorageKey, captureStorageKey, captureTarget, continuousTargetsFor, newOccurrence, nextCaptureChainStore, nextCaptureSeen, nextCaptureTargets, projectCaptures, readCaptureChainStore, readCaptureSeen, readTargets, saveCaptureChainStore, saveCaptureSeen, saveTargets, type CaptureChainStore, type CaptureSeen, type CaptureView } from '@/lib/fish/captureContinuity';
import { signalDedupKey, signalTimeKey, type TradeSignal } from '@/lib/signalLibrary';
import { subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { queueSimStatePush } from '@/lib/simStateSync';

import { watchAccountFish } from '@/lib/fish/accountFishSync';
import { instantCapturePage } from '@/lib/fish/usdtLiveEntry';
import { deviceRole, useFishDeviceRole } from '@/lib/fish/deviceRoles';

async function waitForCapturePreference(owner: string, signal: AbortSignal, read: (signal: AbortSignal) => Promise<void>, onWaiting?: (notice: string) => void) {
  for (let retryMs = 2000; ; retryMs = Math.min(retryMs * 2, 30_000)) {
    if (signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    if (owner !== getUserId()) throw Error('捕捞账号已切换');
    try {
      await withFishRequestDeadline(read, signal, 20_000);
      return;
    } catch (error) {
      if (signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
      if (owner !== getUserId()) throw Error('捕捞账号已切换');
      if (!(error instanceof CapturePreferenceUnavailable || error instanceof FishTimeoutError)) throw error;
      const reason = error instanceof CapturePreferenceUnavailable ? error.message : '账号捕捞条件读取超时';
      onWaiting?.(`${reason}，${retryMs / 1000} 秒后自动重试`);
      await fishDelay(retryMs, signal);
    }
  }
}

async function allowCaptureHit(owner: string | undefined, source: CaptureSymbol, signal: AbortSignal, onWaiting?: (notice: string) => void) {
  if (owner && source.market !== 'us_stock' && !captureBlacklistAvailable(owner)) {
    await loadCaptureBlacklistMode(getUserPrefix(owner));
    if (!captureBlacklistAvailable(owner)) {
      await waitForCapturePreference(owner, signal, () => ensureCaptureBlacklistReady(owner), onWaiting);
    }
  }
  return !signal.aborted && (owner ?? null) === getUserId() && accountCaptureAllows(owner, source);
}

/** 去掉「新鱼」标记（归入「鱼舱」）。 */
export function withoutFresh(signal: TradeSignal): TradeSignal {
  if (!signal.freshCatch) return signal;
  const { freshCatch: _drop, ...rest } = signal;
  return { ...rest, fishListUpdatedAt: Math.max(Date.now(), (signal.fishListUpdatedAt ?? 0) + 1) };
}

/** 这一轮写进鱼列表的改动：新加的记录、以及被这一轮改成「新鱼」的原有记录（改之前的样子）。切换交集 / 并集时据此撤销重做。 */
interface RoundWrites { added: Set<string>; refreshed: Map<string, TradeSignal> }
const emptyWrites = (): RoundWrites => ({ added: new Set(), refreshed: new Map() });

function undoRoundCatch(source: TradeSignal, writes: RoundWrites): TradeSignal {
  const key = fishDedupKey(source);
  if (writes.added.has(key)) return withoutFresh(source);
  const old = writes.refreshed.get(key);
  return old ? { ...old, quality:source.quality, fishRatingUpdatedAt:source.fishRatingUpdatedAt,
    fishAdmitted:source.fishAdmitted, fishLiveCaughtAt:source.fishLiveCaughtAt,
    fishListUpdatedAt:Math.max(Date.now(), (source.fishListUpdatedAt ?? 0) + 1) } : source;
}
/** 把一条捕到的鱼记进列表（标「新鱼」）；没有变化返回 null。同时记下这一轮的改动。 */
function applyCatch(list: TradeSignal[], signal: TradeSignal, writes: RoundWrites, liveAt?: number): TradeSignal[] | null {
  const key = fishDedupKey(signal);
  // 记下捕到的时刻：之前的删除记号压不住这次新捕到的（见 fish/tombstones.ts）
  const past = list.filter(s => fishCatchKey(s) === fishCatchKey(signal));
  const archivedAt = Math.max(0, ...past.map(s => s.fishArchive?.at ?? 0));
  const caughtAt = Math.max(Date.now(), archivedAt + 1);
  const identity = signalDedupKey(signal);
  const rated = list.filter(s => signalDedupKey(s) === identity && (s.quality !== undefined || s.fishRatingUpdatedAt))
    .sort((a,b) => (b.fishRatingUpdatedAt ?? 0) - (a.fishRatingUpdatedAt ?? 0) || (b.caughtAt ?? 0) - (a.caughtAt ?? 0))[0];
  const prior = list.find(s => fishDedupKey(s) === key);
  const firstLiveAt = list.filter(s => (s.seatAttempt ?? 0) === (signal.seatAttempt ?? 0)).reduce((at,s) => s.fishLiveCaughtAt && signalDedupKey(s) === identity
    ? Math.min(at, s.fishLiveCaughtAt) : at, liveAt ?? Infinity);
  const membership = { fishListUpdatedAt: Math.max(caughtAt, (prior?.fishListUpdatedAt ?? 0) + 1),
    fishLiveCaughtAt: Number.isFinite(firstLiveAt) ? firstLiveAt : undefined };
  const merged = mergeFishSignals(list, [{ ...signal, ...membership, quality: rated?.fishRatingUpdatedAt ? rated.quality : signal.quality ?? rated?.quality, fishRatingUpdatedAt:rated?.fishRatingUpdatedAt, freshCatch: true, caughtAt }]);
  if (merged.length !== list.length) { writes.added.add(key); return merged; }
  // 已经在列表里（同一标的@时间）：标成新鱼、读数换成这一轮的，评分保留
  const previous = prior;
  if (!previous || (previous.freshCatch && JSON.stringify(previous.fish) === JSON.stringify(signal.fish) && previous.binanceSymbol === signal.binanceSymbol)) return null;
  if (!writes.added.has(key) && !writes.refreshed.has(key)) writes.refreshed.set(key, previous);
  return list.map(s => s === previous ? { ...s, ...membership, fish: signal.fish, binanceSymbol: signal.binanceSymbol, freshCatch: true, caughtAt } : s);
}

const FRESH_FISH_SWEEP_MS = 60_000;

export function archiveExpiredFreshFish(list: TradeSignal[], now = Date.now()): TradeSignal[] {
  const expired = list.filter(signal => signal.freshCatch
    && now >= freshFishExpiresAt(signal));
  if (!expired.length) return list;
  const archived = archiveFishForNextRound(expired, now);
  const replacements = new Map(expired.map((signal, index) => [signal, withoutFresh(archived[index])]));
  return list.map(signal => replacements.get(signal) ?? signal);
}

// Shared across TimeControl instances and panel remounts in this browser page.
let pageScanner: FishScanner | null = null;
export function pageMarketWorkActive() { return pageScanner?.blocksPageReload() ?? false; }
/** Survive control remounts; keys include the account, anchor and frozen rules. */
const pageMiningCheckpoint: { current: { key: string; results: import('@/lib/fishScanner').FishScanCheckpoint } | null } = { current: null };
// Keep the page queue lazy and independent of the component lifetime.
const sharedScanner = () => pageScanner ??= new FishScanner();
export const paperAdmissionIdle = () => pageScanner?.paperAdmissionIdle() ?? true;
export const runPageFishQuality = async (...args: Parameters<FishScanner['quality']>) => sharedScanner().quality(...args);
export const readPageScreenedCda = async (...args: Parameters<FishScanner['trackScreenedCda']>) => sharedScanner().trackScreenedCda(...args);
export const readPaperAdmissionTrade = (...args: Parameters<FishScanner['paperAdmissionTrade']>) => sharedScanner().paperAdmissionTrade(...args);
export const readPageInstantMonitor = async (...args: Parameters<FishScanner['trackInstantMonitor']>) => sharedScanner().trackInstantMonitor(...args);
export const openPageInstantPosition = async (...args: Parameters<FishScanner['openInstantPosition']>) => sharedScanner().openInstantPosition(...args);
export const markPageInstantPosition = async (...args: Parameters<FishScanner['markInstantPosition']>) => sharedScanner().markInstantPosition(...args);
export const buildPageInstantCampaign = async (...args: Parameters<FishScanner['buildInstantCampaign']>) => sharedScanner().buildInstantCampaign(...args);
export const readPageInstantCampaignCandles = async (...args: Parameters<FishScanner['readInstantCampaignCandles']>) => sharedScanner().readInstantCampaignCandles(...args);
export function whenPageTradingIdle<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>) {
  return sharedScanner().whenLiveIdle(signal, run);
}

export function useFish(userId: string | undefined, options: { onNewFish?: (fish: TradeSignal, liveCapturedAt?: number) => void } = {}) {
  const onNewFish = useRef(options.onNewFish); onNewFish.current = options.onNewFish;
  const [signals, setSignals] = useState(loadFishSignals);
  const signalsRef = useRef(signals); signalsRef.current = signals;
  const ownerRef = useRef(userId); ownerRef.current = userId;
  const controller = useRef<AbortController | null>(null);
  const capture = useFishDeviceRole(userId,'capture');
  useEffect(() => { if (!capture.enabled) controller.current?.abort(); },[capture.enabled]);
  const [progress, setProgress] = useState<FishProgress | null>(null);
  const writesRef = useRef<RoundWrites>(emptyWrites());
  const roundRef = useRef<{ data: FishCombinationRound; mode: FishCombination; keys:string[] } | null>(null);
  const [hasRound,setHasRound]=useState(false);
  /** 本轮实际扫过的算法（含当时的阈值）：面板据此说明哪些改动能当场重判、哪些要重新捕捞。 */
  const [roundPlans,setRoundPlans]=useState<FishProgram[]|null>(null);
  const activeView = useRef<CaptureView>();
  const lastTargets = useRef(new Map<string,string[]>());
  const lastSeen = useRef(new Map<string,CaptureSeen>());
  const lastChain = useRef(new Map<string,CaptureChainStore>());
  const generation=useRef(0);
  const recoveryArchiveBefore=useRef<number>();
  const edits=useRef(new Map<string,{signal?:TradeSignal;deleted?:boolean}>());
  // 捕捞中可改的交集 / 并集，以及本轮逐币结论（扫描时逐步填满）
  const combinationRef=useRef<FishCombination>('and');
  const liveRef=useRef<{round:FishCombinationRound;keys?:readonly string[]; refreshMode?:()=>void}|null>(null);
  const progressRef=useRef(progress);progressRef.current=progress;
  const captureWindow=useRef<FishRoundWindow|null>(null);
  const reconcile=useCallback((list:TradeSignal[])=>reconcileFreshFish(list,captureWindow.current?new Set([...writesRef.current.added,...writesRef.current.refreshed.keys()]):null,captureWindow.current??undefined),[]);
  const persist=useCallback(()=>{const r=roundRef.current,owner=ownerRef.current,version=generation.current;if(r)void saveFishSession(owner,{...r,added:[...writesRef.current.added],refreshed:[...writesRef.current.refreshed],edits:[...edits.current],progress:progressRef.current}).catch(()=>{if(owner===ownerRef.current&&version===generation.current)setProgress(p=>p?{...p,notice:'本机结果保存失败，刷新后需要重新捕捞'}:p);});},[]);
  const commit = useCallback((input: TradeSignal[], onBackup?: (result: Promise<boolean>) => void) => {
    // 整行显示相同的（同一信号、不同算法键）只留一条
    const next = collapseVisibleFish(reconcile(input));
    if(roundRef.current&&!controller.current){
      const before=new Map(signalsRef.current.map(s=>[fishDedupKey(s),s]));
      const after=new Map(next.map(s=>[fishDedupKey(s),s]));
      for(const key of new Set([...writesRef.current.added,...writesRef.current.refreshed.keys()])){
        if(before.has(key)&&!after.has(key))edits.current.set(key,{deleted:true});
        else if(before.get(key)!==after.get(key)&&after.has(key))edits.current.set(key,{signal:after.get(key)});
      }
    }
    signalsRef.current = next; setSignals(next); const saved = saveFishSignals(next, ownerRef.current ?? null, onBackup);
    persist();
    return saved;
  }, [persist,reconcile]);
  useEffect(() => {
    let cancelled = false;
    recoveryArchiveBefore.current = undefined;captureWindow.current=null;progressRef.current=null;
    const refresh = (merge=true) => {const loaded=loadFishSignals(),next=reconcile(merge?mergeFishLists(signalsRef.current,loaded,loadFishTombstones()):loaded);signalsRef.current=next;setSignals(next);};
    const hydrated = () => { refresh(); backupFishSignals(signalsRef.current, userId ?? null); };
    // Read the durable library before mirroring a possibly stale localStorage cache into it.
    refresh(false); setProgress(null);roundRef.current=null;writesRef.current=emptyWrites();edits.current.clear();setHasRound(false);setRoundPlans(null);
    const version=++generation.current;
    void loadFishLibraryBackup(userId).then(backup => {
      if (cancelled || ownerRef.current !== userId) return;
      const next = restoreFishSignals(backup, signalsRef.current, userId ?? null, recoveryArchiveBefore.current);
      const recovered=reconcile(next);signalsRef.current = recovered; setSignals(recovered);
      return loadFishSession(userId);
    }).then(saved=>{if(!saved||cancelled||version!==generation.current)return;
      const snapshot = saved.data?.captureView;
      if (snapshot?.current && !saved.needsRescan) {
        const storageKey=captureStorageKey(userId,snapshot.historical);
        // A session restored from account storage is only a fallback. Never
        // replace a newer local empty result with an older positive list.
        if (!lastTargets.current.has(storageKey)) lastTargets.current.set(storageKey,snapshot.current);
      }
      const restoreProgress = (value: FishProgress | null) => {
        if (!controller.current && !progressRef.current) { progressRef.current = value; setProgress(value); }
      };
      captureWindow.current={anchorMs:saved.data?.anchorMs,lookbackHours:saved.data?.lookbackHours};if(saved.needsRescan){const next={...(saved.progress??initialFishProgress()),status:'complete' as const,notice:saved.needsRescan};restoreProgress(next);signalsRef.current=reconcile(signalsRef.current);setSignals(signalsRef.current);return;}roundRef.current={data:saved.data,mode:saved.mode,keys:saved.keys};writesRef.current={added:new Set(saved.added),refreshed:new Map(saved.refreshed)};edits.current=new Map(saved.edits);restoreProgress(saved.progress);signalsRef.current=reconcile(signalsRef.current);setSignals(signalsRef.current);setHasRound(true);setRoundPlans(saved.data.plans);}).catch(()=>{});
    const unsubscribe = subscribePersistedStateHydration(FISH_STORAGE_KEY, hydrated), unsubscribeDeleted = subscribePersistedStateHydration(FISH_DELETED_KEY, hydrated);
    const storage = (e: StorageEvent) => { if (e.key === FISH_STORAGE_KEY || e.key === FISH_DELETED_KEY || e.key === null) hydrated(); };
    const stopSync = userId ? watchAccountFish(userId) : undefined;
    window.addEventListener('storage', storage);
    return () => { cancelled = true; stopSync?.(); ++generation.current; controller.current?.abort(); controller.current = null; mineController.current?.abort(); unsubscribe(); unsubscribeDeleted(); window.removeEventListener('storage', storage); };
  }, [userId,reconcile]);
  const recombineRef=useRef<((mode:FishCombination,keys:readonly string[],plans?:readonly FishProgram[])=>boolean)|null>(null);
  const hitRateBusy = useRef(false);
  const [pendingHits]=useState(pendingSeatCatches);
  useEffect(()=>()=>pendingHits.clear(),[userId,pendingHits]);
  const refreshSeatReceipts=useRef<()=>Promise<void>>();
  const duringScanReceipt=useRef<(s:TradeSignal)=>void>();
  // Position status can change between scans of the very same close.
  const checkHolding = (owner:string) => {
    const scan: import('@/lib/fish/instantAdmission').CaptureHoldingRead = {};
    return async (symbol:string) => {
      const { trendDSymbolHeld } = await import('@/lib/fish/instantAdmission');
      return trendDSymbolHeld(owner, symbol, scan);
    };
  };
  const liveHistory = useRef<{owner:string; book:CandidateHistory}>();
  const roundHistory = useRef<CandidateHistory>();
  const miningHistory = useRef<{key:string; book:CandidateHistory}>();
  const startWithProgress = useCallback(async (settings: FishScanSettings = {}, liveCapture = false, reportProgress?: (value: FishProgress) => void) => {
    if (controller.current || hitRateBusy.current || deviceRole(ownerRef.current,'capture') < 0) return;
    const gapHours = settings.continuityGapHours ?? LEGACY_CONTINUITY_GAP_HOURS;
    // 持续挖掘让路：先打断这一档，等取数器空出来（这一档之后原地重扫）
    if (mineController.current) { mineController.current.abort(); await minePromise.current?.catch(() => undefined); if (controller.current || hitRateBusy.current) return; }
    if (deviceRole(ownerRef.current,'capture') < 0) return;
    selectionCheck.current?.abort();
    const mine = new AbortController(); controller.current = mine;
    const owner = ownerRef.current;
    const scanStarted = performance.now();
    const storageKey=captureStorageKey(owner, settings.anchorMs!=null && !settings.automaticRetry);
    const last=readTargets(storageKey) ?? lastTargets.current.get(storageKey);
    // capture-continuity-192h-v1：距上次命中不超过本轮设定间隔都算同一段，只记首次（按本轮时间计）。
    // 12h 记录（v2 键）照旧写给 1194 页面；本页只按 v3 链判定，升级边界时从 v2 接上。
    const historicalRound=settings.anchorMs!=null && !settings.automaticRetry;
    // 限流重试仍用原锚点取行情。实时连续性只按本次扫描的开始时间判断。
    const roundAt=historicalRound ? settings.anchorMs! : Date.now();
    const seenKey=captureSeenStorageKey(owner, historicalRound);
    const seen=readCaptureSeen(seenKey) ?? lastSeen.current.get(seenKey);
    const chainKey=captureChainStorageKey(owner, historicalRound);
    const chainStore:CaptureChainStore|undefined=readCaptureChainStore(chainKey) ?? lastChain.current.get(chainKey)
      ?? (seen ? {version:CAPTURE_CONTINUITY_192H_VERSION,seen,breaks:{}} : undefined);
    const hits=new Set<string>(), held=new Set<string>(), signalTimes:CaptureSeen={},windowStarts:CaptureSeen={};
    const priorBySignal=new Map<string,TradeSignal[]>();
    // 复用鱼舱中的实时回执识别同一信号，手动历史记录不计为实时接手。
    const history=new Map<string,number>();
    for(const s of signalsRef.current){
      const liveAt=Math.max(s.instantCapture?.at ?? 0,s.fishLiveCaughtAt ?? 0);
      if (!s.mined || liveAt) {
        const timeKey=signalTimeKey(s);
        history.set(timeKey,Math.max(liveAt,history.get(timeKey) ?? 0));
      }
      const key=signalDedupKey(s),rows=priorBySignal.get(key);
      if(rows)rows.push(s);else priorBySignal.set(key,[s]);
    }
    duringScanReceipt.current=s=>{
      const key=signalDedupKey(s), rows=priorBySignal.get(key);
      if(rows) rows.push(s);
    };
    if(liveCapture && settings.anchorMs==null) void refreshSeatReceipts.current?.();
    const delivered = new Set<string>();
    const observed = new Set<string>();
    const valid = () => controller.current === mine && ownerRef.current === owner;
    let scanStartedThisRound = false;
    try {
      if ((owner ?? null) !== getUserId()) throw new Error('捕捞账号已切换');
      const activeSeen=activeCaptureSeen(chainStore);
      const rolling=liveCapture && !historicalRound && settings.continuityGapHours!==undefined;
      const legacy=rolling && activeSeen!==undefined ? undefined : last;
      const continuous=continuousTargetsFor(CURRENT_CAPTURE_CONTINUITY,activeSeen,legacy,roundAt,gapHours);
      // 只重验已入段且有明确起点的标的。按本轮开始时的快照固定名单，不能边扫边扩大。
      const renewFrom=new Map<string,number>();
      if (rolling && gapHours>0) for (const key of continuous) {
        const first=chainStore?.lastSignals?.[key];
        if (!first || !(first.timeMs>0)) continue;
        const from=first.windowStartMs;
        renewFrom.set(key,typeof from==='number' && from>0 && from<=first.timeMs ? from : first.timeMs);
      }
      const previous=new Set(continuous);
      const view: CaptureView={previous:continuous, recaptured:[], token:crypto.randomUUID(), historical:historicalRound};
      const delayedHitTimes = new Map<string, number>();
      const showWaiting = (notice: string) => {
        if (!valid() || mine.signal.aborted) return;
        const value = {...(progressRef.current ?? initialFishProgress()), notice};
        progressRef.current = value; setProgress(value); reportProgress?.(value);
      };
      scanStartedThisRound = true;
      activeView.current=view;
      // Only final candidates from the scanner (after OR/AND and admissions)
      // count. Keep the first hit and its detection time even if a route changes.
      const observe = (raw: TradeSignal) => {
        const key=captureTarget(raw);
        if (hits.has(key)) return;
        hits.add(key);
        if (previous.has(key)) return;
        // 间隔短于扫描步长时，同根可能仍在回看窗口内。只查本模式的派发记录，重排也不能重复入舱。
        signalTimes[key]=raw.timeMs;
        const timeKey=signalTimeKey(raw);
        // 换卡后可能再次选到上上根。回执晚于持仓打断才算，避免挡住平仓后重新命中。
        const received=!historicalRound && (history.get(timeKey) ?? 0) > (chainStore?.breaks[key] ?? 0);
        if ((rolling || gapHours!==LEGACY_CONTINUITY_GAP_HOURS) && (received || chainStore?.lastSignals?.[key]?.timeMs===raw.timeMs)) {
          // 超期间隔后仍在长回看内的旧根只去重，不能重启计时挡住后续新信号。
          if (rolling) hits.delete(key);
          previous.add(key);
          view.previous.push(key);
          return;
        }
        if (rolling && raw.fish?.lookbackAnchorMs && raw.fish.lookbackHours)
          windowStarts[key]=raw.fish.lookbackAnchorMs-raw.fish.lookbackHours*3_600_000;
        if ((last || chainStore) && history.has(timeKey)) {
          view.recaptured.push(key);
          return newOccurrence(raw,view.token);
        }
        return raw;
      };
      // Move the previous round immediately. Background persistence must never gate market scanning.
      const at = Date.now();
      recoveryArchiveBefore.current ??= at;
      const archived = collapseVisibleFish(archiveFishForNextRound(signalsRef.current, at));
      if (archived !== signalsRef.current) {
        signalsRef.current = archived; setSignals(archived);
        saveFishSignals(archived, ownerRef.current ?? null);
      }
      ++generation.current;roundRef.current=null;setHasRound(false);setRoundPlans(null);edits.current.clear();void saveFishSession(ownerRef.current,null).catch(()=>{});
      writesRef.current = emptyWrites(); roundRef.current = null;
      captureWindow.current={anchorMs:settings.anchorMs,lookbackHours:settings.lookbackHours};
      const starting={...initialFishProgress(),anchorMs:settings.anchorMs??null,lookbackHours:settings.lookbackHours};progressRef.current=starting;setProgress(starting);
      combinationRef.current = settings.combination ?? 'and'; liveRef.current = null;
      roundHistory.current = undefined;
      if (settings.flow?.crowd || routeCrowd(settings)) {
        if (settings.anchorMs == null) {
          const prefix=getUserPrefix(owner ?? null);
          if (liveHistory.current?.owner !== prefix)
            liveHistory.current={owner:prefix, book:new CandidateHistory(prefix+'capture-candidates.v1')};
          roundHistory.current=liveHistory.current.book;
        } else roundHistory.current=new CandidateHistory();
      }
      const result = await sharedScanner().scan({ ...settings, candidateHistory:roundHistory.current,
        renewal:renewFrom.size ? { from:renewFrom, onHit:signal=>{
          if (valid() && !mine.signal.aborted && accountCaptureAllows(owner,signal)) hits.add(captureTarget(signal));
        }} : undefined,
        // A rate-limit retry still belongs to the live sequence. Manual history
        // and batch replays must never use today's positions.
        heldSymbol: owner && !view.historical ? checkHolding(owner) : undefined,
        onHeld: key => held.add(key),
        loadExclusions: async () => {
          if (owner) await waitForCapturePreference(owner,mine.signal,signal => ensureCaptureExclusionsReady(owner,signal),showWaiting);
          return readCaptureExclusions(getUserPrefix(owner ?? null));
        },
        allowHit: (source, signal) => {
          const key = source.exchange + ':' + source.symbol;
          if (liveCapture && settings.anchorMs == null && !delayedHitTimes.has(key)) delayedHitTimes.set(key,Date.now());
          return allowCaptureHit(owner,source,signal,showWaiting);
        },
        signal: mine.signal, resumeOnRateLimit: liveCapture, combinationRef,
        onLiveRound: (round, refreshMode) => { if (valid()) liveRef.current = { round, keys: settings.displayAlgorithmKeys, refreshMode }; },
        onProgress: progress => {
          if (!valid()) return;
          const value = progress.status === 'running'
            ? progress
            : { ...progress, elapsedMs: Math.round(performance.now() - scanStarted) };
          captureWindow.current = { anchorMs: value.anchorMs ?? settings.anchorMs, lookbackHours: settings.lookbackHours };
          progressRef.current = value;
          setProgress(value);
          reportProgress?.(value);
        },
        onRecombinedSignal: raw => {
          if (!valid() || mine.signal.aborted || !accountCaptureAllows(owner,raw)) return;
          const signal=observe(raw);
          if (!signal) return;
          const edit = edits.current.get(fishDedupKey(signal));
          if (edit?.deleted) return;
          const next = applyCatch(signalsRef.current,edit?.signal ? {...signal,quality:edit.signal.quality} : signal,writesRef.current);
          if (next) commit(next);
        },
        onSignal: signal => {
          if (valid() && !mine.signal.aborted && accountCaptureAllows(owner, signal) && fishSignalInRoundWindow(signal, captureWindow.current ?? undefined)) {
            const occurrence=observe(signal);
            if (!occurrence) return;
            signal=occurrence;
            const detectedAt = liveCapture && settings.anchorMs == null ? delayedHitTimes.get((signal.exchange ?? 'binance') + ':' + signal.symbol) ?? Date.now() : undefined;
            const existing=priorBySignal.get(signalDedupKey(signal)) ?? [];
            // Mining never dispatches a real-time catch. Genuine seat receipts still count.
            const prior=detectedAt!==undefined && isTrendDBarSignal(signal)
              ? existing.filter(s=>!s.mined || s.instantCapture || s.fishLiveCaughtAt || s.seatFull?.length)
              : existing;
            const fresh = nextSeatCapture(prior,signal);
            if (!fresh && settings.anchorMs == null && isTrendDBarSignal(signal)) return;
            const baseKey=signalDedupKey(signal);
            if (!fresh && detectedAt!==undefined && !observed.has(baseKey) && prior.some(s=>s.instantCapture || s.fishLiveCaughtAt)) {
              observed.add(baseKey);
              pendingHits.observe(signal,detectedAt,instantCapturePage(),Date.now());
            }
            // Recombination / historical scans cannot mint an occurrence.
            const deliver = !!fresh && (!fresh.seatAttempt || detectedAt !== undefined) && !delivered.has(signalDedupKey(signal));
            if (deliver && fresh && detectedAt !== undefined) signal = {...fresh,instantCapture:{at:detectedAt,page:instantCapturePage()}};
            else if (fresh?.seatAttempt || prior.some(s=>s.seatFull?.length)) return;
            const key = fishDedupKey(signal);
            const next = applyCatch(signalsRef.current, signal, writesRef.current, detectedAt);
            if (!next) return;
            const identity = signalDedupKey(signal);
            if (deliver && writesRef.current.added.has(key)) {
              const caught = next.find(source => fishDedupKey(source) === key);
              if (caught) {
                delivered.add(identity);
                if (detectedAt !== undefined) {
                  onNewFish.current?.({ ...caught, instantCapture: { at: detectedAt, page: instantCapturePage() } }, detectedAt);
                } else onNewFish.current?.(caught);
              }
            }
            commit(next);
          }
        },
        onRound: round => { if (valid()) {roundRef.current = { data: {...round,captureView:view,checkHoldings:!view.historical}, mode: combinationRef.current,keys:settings.retainMembers?['pending']:round.plans.map(fishSelectionKey) };setHasRound(true);setRoundPlans(round.plans);} },
      });
      // Already delivered hits remain real if cancellation occurs later. An
      // unfinished scan must not mark any unvisited instruments as misses.
      if (result.status==='complete' && result.finalSelection) {
        const selected = new Set(result.finalSelection);
        for (const key of hits) if (!selected.has(key)) hits.delete(key);
      }
      const hasSelection = !settings.retainMembers || settings.displayAlgorithmKeys?.length !== 0;
      if (valid() && hasSelection && (hits.size || held.size || (!mine.signal.aborted && result.status==='complete'))) {
        // A confirmed holding breaks the streak even if another instrument
        // later fails or the rest of this scan is cancelled.
        // Missing data or a cancelled scan is not a gap: unhit targets keep their last hit time until the gap limit passes.
        const nextSeen=nextCaptureSeen(seen,last,hits,roundAt,held);
        const nextChain=nextCaptureChainStore(chainStore,legacy,hits,roundAt,held,gapHours,signalTimes,windowStarts);
        // Old pages read only the plain list of the previous round, kept exactly as before.
        const next=nextCaptureTargets(last ?? [],hits,mine.signal.aborted ? {...result,status:'cancelled'} : result)
          .filter(key=>!held.has(key));
        view.current=next;
        lastTargets.current.set(storageKey,next);
        lastSeen.current.set(seenKey,nextSeen);
        lastChain.current.set(chainKey,nextChain);
        // 实时链跟账号同步：换设备、刷新都接着判；云端合并同标的取较晚命中，见 mergeCaptureChainStores。
        const chainSaved=saveCaptureChainStore(chainKey,nextChain);
        if (chainSaved && owner && !historicalRound) queueSimStatePush(owner,CAPTURE_CHAIN_LIVE_LOGICAL_KEY,nextChain);
        if (rolling && progressRef.current) {
          const renewed=[...hits].filter(key=>previous.has(key) && !held.has(key));
          const value={...progressRef.current,continuity:{scanAt:roundAt,renewed}};
          progressRef.current=value;
          setProgress(value);
        }
        if (!chainSaved || !saveCaptureSeen(seenKey,nextSeen) || !saveTargets(storageKey,next)) {
          const notice='本轮连续捕捞记录只保存在当前页面，刷新后可能重复';
          setProgress(p=>p && {...p,notice});
        }
      }
      return {...result, delivery:{held:held.size,consecutive:[...hits].filter(key=>previous.has(key)).length,dispatched:delivered.size}};
    } catch (error) {
      if (valid()) {
        const next = mine.signal.aborted ? { ...initialFishProgress(), status: 'cancelled' as const }
          : { ...initialFishProgress(), status: 'aborted' as const, error: error instanceof Error ? error.message : String(error) };
        progressRef.current = next; setProgress(next);
        return next;
      }
    } finally {
      if (controller.current === mine) {
        controller.current = null;
        activeView.current=undefined;
        duringScanReceipt.current=undefined;
        liveRef.current = null;
        if (scanStartedThisRound) {
          const round = roundRef.current;
          if (round && settings.retainMembers) recombineRef.current?.(combinationRef.current, settings.displayAlgorithmKeys ?? round.data.plans.map(fishSelectionKey));
          persist();
        }
      }
    }
  }, [commit,persist,pendingHits]);
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const apply = ({owner,source,book}:SeatNotice) => {
      if (!source || owner !== ownerRef.current || owner !== getUserId()) return;
      const next = markSeatFull(signalsRef.current,source,book);
      duringScanReceipt.current?.({...source,seatFull:[book]});
      if (next !== signalsRef.current && !commit(applyFishTombstones(next,loadFishTombstones()))) throw Error('满仓鱼舱回执尚未写入本机');
      if (deviceRole(userId,'capture') < 0) return;
      const hit=pendingHits.take(signalsRef.current,source,Date.now());
      if (!hit || !accountCaptureAllows(owner,hit)) return;
      const list=applyCatch(signalsRef.current,hit,emptyWrites(),hit.instantCapture.at);
      if (!list) return;
      duringScanReceipt.current?.(hit);
      commit(list);
      onNewFish.current?.(hit,hit.instantCapture.at);
    };
    const onFull = (e:Event) => {try {apply((e as CustomEvent<SeatNotice>).detail);} catch { /* poll retries the durable receipt */ }};
    const expired=(e:Event)=>{
      const data=(e as CustomEvent<{owner:string;source:TradeSignal}>).detail;
      if(!data?.source || data.owner!==userId || ownerRef.current!==userId)return;
      const list=markSeatExpired(signalsRef.current,data.source,e.type==='veil-live-cooldown'?'liveCooldownSkipped':e.type==='veil-live-loss-pause'?'liveLossPaused':'liveSeatExpired');
      if(list!==signalsRef.current)commit(list);
    };
    window.addEventListener('veil-live-cooldown',expired);
    window.addEventListener('veil-live-loss-pause',expired);
    window.addEventListener('veil-live-seat-expired',expired);
    window.addEventListener(SEAT_EVENT,onFull);
    let channel:BroadcastChannel|undefined;
    try{channel=new BroadcastChannel(SEAT_EVENT);channel.onmessage=e=>onFull(new CustomEvent(SEAT_EVENT,{detail:e.data}));}catch{/* cloud polling remains available */}
    let busy=false;
    const poll=async () => {
      if(busy || !navigator.onLine) return;
      busy=true;
      try {
        for(const book of ['paper','live'] as const) {
          const key='veil-seat-receipt-v1:'+userId+':'+book;
          let cursor=Number(localStorage.getItem(key)) || 0;
          for (;;) {
            const rows=await readFullReceipts(userId,cursor,controller.signal,book);
            if(controller.signal.aborted || ownerRef.current!==userId) return;
            for(const row of rows) {apply({owner:userId,source:row.source,book});cursor=row.seq;}
            if(rows.length) localStorage.setItem(key,String(cursor));
            if(rows.length<200) break;
          }
        }
      } catch { /* Offline receipts remain in the account ledger. */ }
      finally { busy=false; }
    };
    refreshSeatReceipts.current=poll;void poll();const timer=setInterval(poll,10000);
    return ()=>{refreshSeatReceipts.current=undefined;controller.abort();channel?.close();clearInterval(timer);window.removeEventListener('veil-live-cooldown',expired);window.removeEventListener('veil-live-loss-pause',expired);window.removeEventListener('veil-live-seat-expired',expired);window.removeEventListener(SEAT_EVENT,onFull);};
  },[userId,commit,pendingHits]);
  const start = useCallback(async (settings?: FishScanSettings, liveCapture?: boolean) => {
    await startWithProgress(settings, liveCapture);
  }, [startWithProgress]);
  const estimate=useCallback(async(settings:FishScanSettings,signal:AbortSignal)=>{
    const owner = ownerRef.current;
    if (signal.aborted || (owner ?? null) !== getUserId()) return null;
    return sharedScanner().estimateMarkets?.(settings,signal) ?? null;
  },[]);
  const availableScanner = useCallback(() => {
    if (hitRateBusy.current) throw new Error('漏报测试进行中，请在测试结束后再试');
    return sharedScanner();
  }, []);
  const suggest = useCallback(async (...args: Parameters<FishScanner['suggest']>) => availableScanner().suggest(...args), [availableScanner]);
  const turnover = useCallback(async (...args: Parameters<FishScanner['turnover']>) => availableScanner().turnover(...args), [availableScanner]);
  const reconstruct = useCallback(async (...args: Parameters<FishScanner['reconstruct']>) => availableScanner().reconstruct(...args), [availableScanner]);
  const quality = runPageFishQuality;
  const cancel = useCallback(() => controller.current?.abort(), []);
  /** 是否有捕捞 / 建议 / 复原等在用取数器（定时自动捕捞据此等待）。持续挖掘不算：捕捞一开始就会打断它。 */
  const busy = useCallback(() => hitRateBusy.current || !!controller.current || (!mineController.current && !!pageScanner?.isBusy()), []);
  /**
   * 持续挖掘扫一档：不动「新鱼」、不发邮件、不留本轮摘要，只把命中的鱼交回去（由挖掘决定怎么入舱）。
   * 取数器正被别的任务占着时抛错；被捕捞打断时抛 AbortError。
   */
  const mineController = useRef<AbortController | null>(null), minePromise = useRef<Promise<unknown> | null>(null);
  const miningCheckpoint = pageMiningCheckpoint;
  const mine = useCallback(async (settings: FishScanSettings, onProgress?: (p: FishProgress) => void, roundId?: string): Promise<TradeSignal[]> => {
    const sc = sharedScanner();
    if (controller.current || mineController.current || hitRateBusy.current || sc.isBusy()) throw new Error('取数器正忙');
    const mine = new AbortController(); mineController.current = mine;
    const owner = ownerRef.current;
    const scan = async () => {
      if ((owner ?? null) !== getUserId()) throw new Error('捕捞账号已切换');
      const checkpointKey = JSON.stringify([owner, roundId, settings]);
      if (miningCheckpoint.current?.key !== checkpointKey) miningCheckpoint.current = { key: checkpointKey, results: new Map() };
      const checkpoint = miningCheckpoint.current;
      const found: TradeSignal[] = [];
      const scope=JSON.stringify([owner,roundId,settings.flow]);
      if ((settings.flow?.crowd || routeCrowd(settings)) && miningHistory.current?.key!==scope)
        miningHistory.current={key:scope,book:new CandidateHistory()};
      const result = await sc.scan({
        ...settings, candidateHistory:miningHistory.current?.book, allowHit: (source, signal) => allowCaptureHit(owner, source, signal), saveSummary: false, checkpoint: checkpoint.results, signal: mine.signal,
        onProgress: p => onProgress?.(p), onSignal: source => { found.push(source); },
      });
      if (mine.signal.aborted) throw new DOMException('已让路给捕捞', 'AbortError');
      const venues = Object.values(result.venues ?? {});
      if (result.status !== 'complete' || venues.some(v => v.status === 'aborted')) {
        throw new Error(result.error || venues.map(v => v.error).filter(Boolean).join('；') || '这一档没扫完');
      }
      const failures = result.failedRequests ?? result.counts.failed;
      if (failures) throw Error(`本档 ${failures} 项取数失败，保留进度并重试`);
      if (miningCheckpoint.current === checkpoint) miningCheckpoint.current = null;
      return found.filter(source => owner === ownerRef.current && accountCaptureAllows(owner, source));
    };
    const run = scan();
    minePromise.current = run;
    try { return await run; }
    finally { if (mineController.current === mine) { mineController.current = null; minePromise.current = null; } }
  }, []);
  const stopMining = useCallback(() => mineController.current?.abort(), []);
  const testHitRate = useCallback(async (options: FishHitRateOptions) => {
    const sc = sharedScanner();
    if (hitRateBusy.current) throw new Error('已有一轮漏报测试进行中');
    if (options.signal.aborted) return;
    const owner = ownerRef.current;
    hitRateBusy.current = true;
    try {
      const mining = mineController.current;
      if (mining) {
        options.onWaiting?.('等待批量捕捞结束当前档…');
        mining.abort();
      } else if (controller.current || sc.isBusy()) {
        options.onWaiting?.(controller.current ? '等待当前捕捞结束…' : '等待当前行情任务结束…');
      }
      while (controller.current || mineController.current || sc.isBusy()) {
        await fishDelay(150,options.signal);
        if (ownerRef.current !== owner) return;
      }
      if (options.signal.aborted || ownerRef.current !== owner) return;
      options.onWaiting?.(null);
      await runFishHitRate(sc, options);
    } finally {
      hitRateBusy.current = false;
      options.onWaiting?.(null);
    }
  }, []);
  /**
   * 任选本轮算法子集与交集 / 并集：用保存的逐币结论直接重新合并，「新鱼」换成另一种结果，不用重扫。
   * 先撤掉这一轮写进列表的改动（新加的删掉、被改成新鱼的恢复原样），再按新方式写入。
   * 传了 plans（当前卡片编译好的算法）时，阈值只往严里调了的卡用本轮留下的读数当场重判（deriveFishRound）；其余设置变了就不切换。
   * 【用户要求】2026-10-20「并集这里捕捉完之后，我希望当我点击交集的时候，可以灵活切换到交集的结果」。
   */
  const confirmCandidates = useCallback(async (round:FishCombinationRound, pending:TradeSignal[], signal:AbortSignal) => {
    const owner = ownerRef.current;
    await sharedScanner().confirmRoundCandidates(round,pending,{
      candidateHistory:roundHistory.current,
      heldSymbol:owner && round.checkHoldings ? checkHolding(owner) : undefined,
      allowHit:(source,cancel)=>allowCaptureHit(owner,source,cancel),
      loadExclusions:async()=>{
        if (owner) await waitForCapturePreference(owner,signal,cancel=>ensureCaptureExclusionsReady(owner,cancel));
        const rules = readCaptureExclusions(getUserPrefix(owner ?? null));
        if ((round.exclusionKey || Object.values(round.admissions ?? {}).includes(true)) && captureExclusionKey(rules,readFishAccountSettings()?.flow) !== round.exclusionKey)
          throw Error('捕捞排除条件已变更，请按当前设置重新捕捞');
        return rules;
      },
    },signal);
  },[]);
  // Reclassifying a catch may archive it, never delete it. Only completed rounds restore edited ratings.
  const applySelection = useCallback((signals: TradeSignal[], completed?: NonNullable<typeof roundRef.current>) => {
    let list = signalsRef.current.map(s => undoRoundCatch(s, writesRef.current));
    const writes = emptyWrites(), combined = signals.filter(s => accountCaptureAllows(ownerRef.current, s));
    // Retained members are recombined even after a normal scan. Do not
    // resurrect an already delivered bar archived by the preceding round.
    const delivered = completed?.data.checkHoldings
      ? new Set(list.filter(s=>s.fishArchive && (s.fishLiveCaughtAt || s.instantCapture)).map(s=>signalDedupKey(s)))
      : undefined;
    for (const raw of projectCaptures(combined,completed?.data.captureView ?? activeView.current)) {
      if (delivered?.has(signalDedupKey(raw)) && isTrendDBarSignal(raw)) continue;
      const edit = edits.current.get(fishDedupKey(raw));
      if (edit?.deleted) continue;
      const signal = completed && edit?.signal ? {...raw,quality:edit.signal.quality} : raw;
      list = applyCatch(list, signal, writes) ?? list;
    }
    writesRef.current = writes;
    if (completed) roundRef.current = completed;
    list = collapseVisibleFish(reconcile(list));
    signalsRef.current = list; setSignals(list); saveFishSignals(list,ownerRef.current ?? null);
    return combined.length;
  }, [reconcile]);
  const selectionCheck = useRef<AbortController | null>(null);
  useEffect(() => () => selectionCheck.current?.abort(),[userId]);
  const recombine = useCallback((mode: FishCombination, algorithmKeys: readonly string[], plans?: readonly FishProgram[]): boolean => {
    const round = roundRef.current;
    selectionCheck.current?.abort();
    if (!round || controller.current) return false;
    try {
      if ((!round.data.admissions || round.data.exclusionKey || Object.values(round.data.admissions).includes(true)) && round.data.exclusionKey !== captureExclusionKey(readCaptureExclusions(getUserPrefix(ownerRef.current ?? null)),readFishAccountSettings()?.flow)) return false;
    } catch { return false; }
    const selected=selectFishRound(round.data,algorithmKeys)??(plans?deriveFishRound(round.data,plans):null);if(!selected)return false;
    // 指定顺序时调换任意两张卡都要重新判定，即使角色成员的槽位序号没变。
    const ordered=isFishRoleSet(mode)&&mode.roles.some(r=>r.mode==='ordered'||r.requiresEvidence);
    const signature=(keys:readonly string[])=>JSON.stringify(ordered?keys:[...keys].sort());
    if(sameFishCombination(round.mode,mode)&&signature(round.keys)===signature(algorithmKeys))return true;
    if(selected.plans.some(p=>p.settings.trendEvidence)){
      for(const members of selected.results.values()){
        if(pendingEvidence(selected.plans.map((_,i)=>members.get(i)),selected.plans,mode,selected.anchorMs,selected.lookbackHours).length)return false;
      }
    }
    const {signals, counts, pending, exclusions} = combineFishRound(selected, mode);
    if (pending.length) {
      const owner = ownerRef.current, check = new AbortController();
      selectionCheck.current = check;
      const current = () => !check.signal.aborted && roundRef.current === round && ownerRef.current === owner && !controller.current;
      const checkedRound = {...round.data, admissions:{...round.data.admissions}};
      void confirmCandidates(checkedRound,pending,check.signal).then(()=>{
        if (!current()) return;
        roundRef.current = {...round,data:checkedRound};
        recombineRef.current?.(mode,algorithmKeys,plans);
      }).catch(error=>{
        if (current()) setProgress(value => value && {...value, notice:error instanceof Error ? error.message : String(error)});
      });
      return true;
    }
    const hit = applySelection(signals,{...round, mode, keys:[...algorithmKeys]});
    saveFishCombinationRound(selected, mode);
    selected.plans.forEach((p,j)=>{if(!round.data.plans.includes(p))saveFishMemberRound(selected,j);});
    const rule = joinRuleTexts(selected.plans.map(p => fishRuleText(p.def, p.settings.direction, p.settings.threshold, p.texts.length, p.settings.statistic,p.settings.range,p.settings.crossing,p.settings.originCrossing)), mode);
    const previous=progressRef.current;
    if(previous){const next={...previous,...(selected.admissions ? {exclusionDetails:exclusions} : {}),anchorMs:selected.anchorMs,lookbackHours:selected.lookbackHours,rule,algorithmHits:selected.memberHits,cutoffMs:selected.plans[0]?Math.floor(selected.anchorMs/selected.plans[0].step)*selected.plans[0].step:previous.cutoffMs,blocked:counts.blocked??0,history:counts.history??0,
      counts:{...initialFishProgress().counts,hit,below:counts.below??0,failed:counts.failed??0,gap:counts.gap??0,readings:counts.readings??0,unknown:counts.unknown??0,outside:counts.outside??0}};progressRef.current=next;setProgress(next);}
    persist();return true;
  }, [persist,applySelection,confirmCandidates]);
  recombineRef.current=recombine;
  /**
   * 捕捞中切换交集 / 并集：之后判完的币按新组合出；已判完的当场按新组合重排「新鱼」（本轮刚进来、新组合不要的移进「鱼」，不丢）。
   * 【用户要求】2026-10-21「我希望捕捞运行的过程中，我也可以灵活切换到并集」。没在捕捞时返回 false（由 recombine 处理）。
   */
  const switchLive = useCallback((mode: FishCombination): boolean => {
    if (!controller.current) return false;
    combinationRef.current = mode;
    const live = liveRef.current;
    if (!live) return true;
    const picked = (live.keys && selectFishRound(live.round, live.keys)) || live.round;
    const hit = applySelection(combineFishRound(picked, mode).signals);
    // 规则文字与命中数当场换过来（扫描下一次报进度时也会按新组合算）
    const prev = progressRef.current;
    if (prev) { const next = { ...prev, rule: joinRuleTexts(picked.plans.map(p => fishRuleText(p.def, p.settings.direction, p.settings.threshold, p.texts.length, p.settings.statistic,p.settings.range,p.settings.crossing,p.settings.originCrossing)), mode), counts: { ...prev.counts, hit } }; progressRef.current = next; setProgress(next); }
    live.refreshMode?.();
    return true;
  }, [applySelection]);
  /**
   * 邮件用的鱼：本轮所选算法的并集（任一算法命中就算），不管面板上选的是交集还是并集；没有本轮结果时用「新鱼」列表。
   * 【用户要求】2026-10-21「我希望发邮件时，默认为并集里的鱼」。用户删过的不发；整行显示相同的只留一条。
   */
  const unionFish = useCallback(async (): Promise<TradeSignal[]> => {
    const r = roundRef.current;
    if (!r) return signalsRef.current.filter(s => s.freshCatch && accountCaptureAllows(ownerRef.current, s));
    const pool = (r.keys[0] !== 'pending' && selectFishRound(r.data, r.keys)) || r.data;
    const picked = pool.admissions ? {...pool,admissions:{...pool.admissions}} : pool;
    const emailMode:FishCombination=isFishRoleSet(r.mode)&&picked.plans.some(p=>p.settings.trendEvidence)
      ? {roles:r.mode.roles} : 'or';
    let result = combineFishRound(picked,emailMode);
    if (result.pending.length) {
      const owner = ownerRef.current, check = new AbortController();
      const generationAtStart = generation.current;
      await confirmCandidates(picked,result.pending,check.signal);
      if (ownerRef.current !== owner || generation.current !== generationAtStart || roundRef.current !== r) return [];
      result = combineFishRound(picked,emailMode);
    }
    const list = projectCaptures(result.signals,r.data.captureView).filter(s => !edits.current.get(fishDedupKey(s))?.deleted && accountCaptureAllows(ownerRef.current, s));
    return collapseVisibleFish(applyFishTombstones(list, loadFishTombstones()));
  }, [confirmCandidates]);
  /**
   * 用户手动删除一条鱼：记删除记号（跨设备同步，别处的旧副本带不回来），再从列表里去掉。
   * 【用户要求】2026-10-20「渔部分的鱼只要没删除，就一直保留」——只有这里算删除。
   */
  const removeMany=useCallback((ids:readonly string[])=>{const selected=new Set(ids),gone=signalsRef.current.filter(s=>selected.has(s.id));if(!gone.length)return;recordFishDeletion(gone,ownerRef.current??null);commit(signalsRef.current.filter(s=>!selected.has(s.id)));},[commit]);
  const remove = useCallback((id:string) => removeMany([id]),[removeMany]);
  const importCabin = useCallback(async (records: readonly TradeSignal[]) => {
    const result = mergeCabinImport(signalsRef.current, records, loadFishTombstones());
    let backup: Promise<boolean> | undefined;
    const saved = !result.added || commit(result.signals, value => { backup = value; });
    return { added: result.added, skipped: result.skipped, durable: saved || !!(await backup) };
  }, [commit]);
  useEffect(() => {
    const sweep = () => {
      const next = archiveExpiredFreshFish(signalsRef.current);
      if (next !== signalsRef.current) commit(next);
    };
    sweep();
    const timer = window.setInterval(sweep, FRESH_FISH_SWEEP_MS);
    window.addEventListener('focus', sweep);
    window.addEventListener('online', sweep);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', sweep);
      window.removeEventListener('online', sweep);
    };
  }, [commit, signals]);
  return { switchLive, unionFish, signals, signalsRef, commit, importCabin, progress, start, startWithProgress, cancel, mine, stopMining, testHitRate, estimate, suggest, reconstruct, quality, recombine, hasRound, roundPlans, turnover, remove, removeMany, busy };
}
