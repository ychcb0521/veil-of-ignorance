import {forgetLiveOnly} from '@/lib/fish/instantLiveOnly';
import {notifyFull,seatRequest} from '@/lib/fish/instantSeatCloud';
import type { UsdtOpenOrderChange, UsdtOpenOrderSnapshot } from '@/lib/fish/usdtOpenOrders';
import { captureBlacklistIsCurrent, ensureCaptureBlacklistReady } from './useFishAccountSettings';
import { accountCaptureAllows } from '@/lib/fish/captureBlacklist';
import { recentMissedEntries } from '@/lib/fish/usdtMissedEntries';
import { deviceRole } from '@/lib/fish/deviceRoles';
import { USDT_LINK_RECHECK } from '@/lib/fish/usdtIssueText';
import { watchExecutorHeartbeat } from '@/lib/fish/usdtHeartbeat';
import { watchMinuteBoundary } from '@/lib/fish/instantMinuteStream';
import { MANAGED_CLOSE_GRACE } from '@/lib/fish/binanceManualMonitor';
import { usdtMirrorRevision, type UsdtMirrorHistory, type UsdtMirrorPosition, type UsdtMirrorSnapshot } from '@/lib/fish/usdtPositionMirror';
import type { UsdtCampaignBatch, UsdtLiveCampaign } from '@/lib/fish/usdtLiveCampaign';
import type { BinanceManualAnchor, BinanceManualDecision, BinanceManualState } from '@/lib/fish/binanceManualMonitor';
import type { InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { instantPositionInput } from '@/lib/fish/instantCampaign';
import { wantsMirrorI15, wantsEventMirror, wantsFeeMirror } from '@/lib/fish/usdtLiveCompatibility';
import { USDT_FOLLOW_MONITOR_BASIS } from '@/lib/fish/usdtFollowMonitorBasis';
import type { QualityResult } from '@/lib/fish/quality';
import type { UsdtPositionControlRequest, UsdtPositionControlResult } from '@/lib/fish/usdtPositionControls';
import type { UsdtDeskOpenRequest, UsdtDeskQuote } from '@/lib/fish/usdtOrderDesk';
import { guardPageReload, pageWorkFinished } from '@/lib/pageRecovery';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FishCdaTracking } from './useFishCdaTracking';
import { readFishPreferences, writeFishPreference } from '@/lib/fish/fishPreferencesDb';
import { fishCaughtBy } from '@/lib/fish/records';
import { currentUsdtFollowCampaign, usdtFollowCampaigns, type UsdtFollowStatus } from '@/lib/fish/usdtFollow';
import { liveEntryVersionOf } from '@/lib/fish/usdtLiveEntryV2';
import { liveEntryDeadline, liveEntryOpen, liveEntryRule, liveEntryRuleOf, USDT_EXECUTION_PATH, USDT_EXECUTION_SAFETY } from '@/lib/fish/usdtLiveEntry';
import { advanceFrozenUsdtFollow } from '@/lib/fish/usdtFrozenContinuation';
import type { UsdtFollowCampaign } from '@/lib/fish/usdtFollow';
import { usdtFollowBatches } from '@/lib/fish/usdtFollowBatches';

const endpoint = 'http://127.0.0.1:47321/api/usdt-follow';
const executionEndpoint = 'http://127.0.0.1:47321' + USDT_EXECUTION_PATH;
const key = (owner: string) => 'veil.usdt-follow-pairing.v1:' + owner;
const manuallyDisconnected = 'disconnected';
const pairingCode = /^[0-9a-f]{64}$/;

async function readPairing(owner: string) {
  const storageKey = key(owner);
  let verified = true;
  const [saved] = await readFishPreferences<string>([storageKey]).catch(() => { verified = false; return []; });
  if (saved === manuallyDisconnected) return { token: undefined, verified: true, manual: true };
  if (typeof saved === 'string' && pairingCode.test(saved)) return { token: saved, verified: true };
  try {
    const legacy = localStorage.getItem(storageKey);
    if (legacy === manuallyDisconnected) return { token: undefined, verified, manual: true };
    if (legacy && pairingCode.test(legacy)) return { token: legacy, verified: true };
    return { token: undefined, verified };
  } catch { return { token: undefined, verified: false }; }
}
interface FollowState {
  pooledLiveEntry?:1;
  connected: boolean;
  paused: boolean;
  startedAt: number;
  statuses: UsdtFollowStatus[];
  positionMirror?: 1;
  openOrderMirror?: 1;
  openOrderControls?: 1;
  campaignMirror?: 1;
  guardPlusAdditions?: 1;
  manualMonitor?: 1;
  manualMonitorFrom?: number;
  monitorSwitch?: 1;
  manualActions?: 1;
  followMonitorSwitch?: typeof USDT_FOLLOW_MONITOR_BASIS;
  positionControls?: 1;
  orderDesk?: 1;
  feeMirrorSizing?: number;
  mirrorI15Sizing?: number;
  eventMirrorSizing?: number;
  executionSafety?: number;
  simulatedExitAudit?: {due:number; last?:number; running:boolean; issue?:string; watching:number; closed:number; ids:string[]};
  nativeExitAudit?: {due:number; last?:number; result?:string; running:boolean; issue?:string};
  paperExitFollow?: string;
  paperLiveConsistency?: string;
  controlRevision?: number;
  handoff?: { stage: string; authorized: boolean; issue?: string };
  /** executor-watchdog-v1 */
  watchdog?: import('@/lib/fish/executorWatchdog').ExecutorWatchdogLocal;
  exitTakeover?: import('@/lib/fish/executorTakeover').ExecutorTakeoverState;
  /** account-circuit-breaker-v1 */
  liveSeatLimit?:import('@/lib/fish/liveSeatLimit').LiveSeatStatus;
  instantSeatLimit?:number;
  mirrorSeatRelease?:1;
  cooldown?:import('@/lib/fish/instantCooldown').CooldownStatus;
  digest1344?:number;
  exits1373?:number;
  live373?:number;
  c1319?:FundingStatus;
  lossPause?:import('@/lib/fish/liveLossPause').LossPauseStatus & {issue?:string};
  accountBreaker?: import('@/lib/fish/executorBreaker').AccountBreakerStatus;
}
export interface FundingStatus {
  version:1; session:string; revision:number; suffix:string; enabled:boolean; pending:boolean;
  state?:'checking'|'dispatch'|'receipt'|'failed'|'complete'|'fallback';
  at?:number; amount?:string; remainingEquity?:string;
}
const disconnected: FollowState = { connected: false, paused: false, startedAt: 0, statuses: [] };

export function useUsdtFollow(owner: string | undefined, tracking: FishCdaTracking) {
  const trackingRef = useRef(tracking);
  trackingRef.current = tracking;
  const [pairing, setPairing] = useState<{ owner?: string; token?: string; verified?: boolean; manual?: boolean }>({});
  const [state, setState] = useState<{ owner?: string; data: FollowState }>({ data: disconnected });
  const [issue, setIssue] = useState('');
  const token = pairing.owner === owner ? pairing.token : undefined;
  const campaigns = useMemo(() => token ? usdtFollowCampaigns(tracking) : [],
    [token, tracking.admitted, tracking.localSales, tracking.alerts, tracking.monitorResults, tracking.mirrorFills, tracking.manualPositions]);
  const openingAlgorithms = useMemo(() => {
    const labels = new Map<string, string>();
    for (const campaign of campaigns) {
      const source = campaign.frozenMonitor?.admission.record.sample.source;
      if (!source?.fish) continue;
      const label = fishCaughtBy(source).join(' · ');
      if (label) labels.set(campaign.id, label);
    }
    return labels;
  }, [campaigns]);
  const latest = useRef(campaigns);
  latest.current = campaigns;
  const wake = useRef<() => void>();
  const commandPending = useRef<{ kind: 'pause' | 'resume'; revision?: number }>();
  const control = useRef<{ mirrorI15Sizing?:number; eventMirrorSizing?:number; atrRejectExit?:number; marginRejectExit?:number; executionSafety?: number; controlRevision?: number }>({});
  const pairingChannel = useRef<BroadcastChannel>();
  const pairingWrite = useRef(0);
  useEffect(() => {
    if (!owner) return;
    let active = true;
    let revision = 0, retry: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      clearTimeout(retry);
      const request = ++revision;
      const write = pairingWrite.current;
      const pairing = await readPairing(owner);
      if (active && request === revision && write === pairingWrite.current) {
        setPairing(previous => !pairing.verified && !pairing.manual && previous.owner === owner && previous.token
          ? previous : { owner, ...pairing });
        if (!pairing.verified) retry = setTimeout(refresh, 15_000);
      }
    };
    const storage = (event: StorageEvent) => { if (event.key === key(owner)) void refresh(); };
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(key(owner));
      channel.onmessage = () => void refresh();
      pairingChannel.current = channel;
    } catch { /* A page reload will read the saved pairing. */ }
    void refresh();
    window.addEventListener('storage', storage);
    return () => {
      active = false; clearTimeout(retry);
      window.removeEventListener('storage', storage);
      channel?.close();
      pairingChannel.current = undefined;
    };
  }, [owner]);

  useEffect(() => {
    setIssue('');
    setState({ owner, data: disconnected });
    if (!owner || !token) return;
    const lifetime = new AbortController();
    let running = false, pending = false, startedAt = 0;
    let supportsSeatLimit = false;
    let cooldownStatus:FollowState['cooldown'];
    function cooldownCaptures(){
      if(!cooldownStatus?.periods.length)return [];
      return latest.current.flatMap(c=>{
        const source=c.frozenMonitor?.admission.record?.sample?.source;
        const capturedAt=source?.instantCapture?.at??c.liveEntry?.capturedAt;
        if(!c.frozenMonitor?.admission.round.instantTrading || !source?.timeMs || !capturedAt ||
          source.seatBooks && !source.seatBooks.includes('live'))return [];
        const symbol=c.source.symbol.replace(/\//g,'').toUpperCase();
        const hit=cooldownStatus!.periods.find(p=>p.symbol===symbol && capturedAt>=p.closedAt && capturedAt<p.expiresAt && (p.releasedAt===undefined || capturedAt<=p.releasedAt));
        return hit && !hit.captures.some(s=>s.id===symbol+'@'+source.timeMs)?
          [{symbol,signalAt:source.timeMs,campaign:c.id,capturedAt}]:[];
      }).slice(0,100);
    }
    const forgotten=new Set<string>();
    const savedFull = new Set<string>(), writingFull=new Set<string>();
    let supportsEventMirror = false;
    let supportsFeeMirror = false;
    let supportsDigest=false, supportsExits=false;
    let supportsGuardPlus = false;
    let supportsHandoff = false;
    let known = new Set<string>();
    let awaitingFirstOrder = new Set<string>();
    // The executor sends the complete journal on every heartbeat. Only reuse a
    // decoded report after reading an identical response from this pairing.
    let lastResponse = '';
    let lastReport: FollowState | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let connectedOnce = false;
    let legacyPaused = false;
    let legacyMirror: FollowState | undefined;
    let lastLegacyProbe = 0;
    control.current = {};
    commandPending.current = undefined;
    const syncCampaigns = (now: number) => {
      const tradeSince = deviceRole(owner,'trade');
      // A missing account read can postpone new entries without holding up existing stops or exits.
      let needsBlacklist = false;
      const allowsNew = (campaign: UsdtFollowCampaign) => {
        if (captureBlacklistIsCurrent(owner)) return accountCaptureAllows(owner, campaign.frozenMonitor?.admission.record.sample.source ?? campaign.source);
        needsBlacklist = true;
        return false;
      };
      const current = latest.current
        .filter(row => known.has(row.id) ? !awaitingFirstOrder.has(row.id) || allowsNew(row) : control.current.executionSafety === USDT_EXECUTION_SAFETY
          && supportsSeatLimit && tradeSince >= 0 && row.liveEntry && row.liveEntry.capturedAt >= tradeSince
          && liveEntryOpen(row.liveEntry, now)
          && row.admittedAt >= startedAt && now - row.admittedAt <= liveEntryRuleOf(row.liveEntry).windowMs
          && allowsNew(row))
        .flatMap(row => {
          if(row.frozenMonitor?.admission.round.liveDigest?.version==='digest-1373' && (!supportsExits||!supportsDigest||!supportsHandoff))return [];
          if(row.frozenMonitor?.admission.round.liveDigest && !supportsDigest && !known.has(row.id))return [];
          const campaign = currentUsdtFollowCampaign(row, supportsGuardPlus, now, supportsEventMirror && supportsHandoff, control.current.mirrorI15Sizing===1);
          if (!campaign || campaign.liveEntry?.version === 2 && !supportsFeeMirror) return [];
          const { frozenMonitor, ...legacy } = campaign;
          const safe = supportsHandoff ? campaign : legacy;
          return [control.current.executionSafety === USDT_EXECUTION_SAFETY ? safe
            : { ...safe, actions: safe.actions.filter(action => action.action !== 'add') }];
        });
      if (needsBlacklist) void ensureCaptureBlacklistReady(owner).catch(() => undefined);
      return current;
    };
    const request = (kind: 'status' | 'sync' | 'pause' | 'resume', entries: UsdtFollowCampaign[], revision?: number) =>
      fetch(kind === 'sync' || revision !== undefined ? executionEndpoint : endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        credentials: 'omit', redirect: 'error', priority: 'high',
        signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(kind === 'status' ? 6000 : 12000)]),
        body: JSON.stringify({ owner, command: kind, campaigns: entries, live373:1,digest1344:1,exits1373:1,
          ...(kind==='sync' && cooldownStatus ? {cooldownCaptures:cooldownCaptures()}:{}),
          ...(kind==='sync' && savedFull.size ? {seatReceipts:[...savedFull].slice(0,100)}:{}),
          ...(revision === undefined ? {} : {controlRevision: revision}) }),
      });
    const tick = async () => {
      if (lifetime.signal.aborted) return;
      if (running) { pending = true; return; }
      clearTimeout(retry);
      running = true;
      const pendingCommand = commandPending.current;
      let command: 'status' | 'sync' | 'pause' | 'resume' = pendingCommand?.kind ?? (connectedOnce ? 'sync' : 'status');
      const now = Date.now();
      try {
        let response: Response;
        let payload;
        let wire = '';
        const readReport = async (res: Response) => {
          wire = await res.text();
          return lastReport && wire === lastResponse ? lastReport : JSON.parse(wire);
        };
        let syncIssue = '';
        try {
          const current = command === 'sync' ? syncCampaigns(now) : [];
          const priority = (campaign: UsdtFollowCampaign) => campaign.actions.some(a => a.action === 'close') ? 0
            : campaign.liveEntry && liveEntryOpen(campaign.liveEntry, now) ? 1 : 2;
          const batches = command === 'sync' && supportsHandoff ? usdtFollowBatches(current.sort((a,b) => priority(a) - priority(b)))
            : [command === 'sync' ? current.slice(-250) : []];
          response = await request(command, batches[0], pendingCommand?.revision);
          payload = await readReport(response);
          for (const batch of batches.slice(1)) {
            if (!response.ok) break;
            response = await request(command, batch, pendingCommand?.revision);
            payload = await readReport(response);
          }
          if (command !== 'status' && ((!response.ok && !payload?.staleControl) || payload?.connected !== true || !Array.isArray(payload.statuses)))
            throw Error(payload?.error || '同步回报无效');
        } catch (error) {
          if (lifetime.signal.aborted) return;
          if (command !== 'status') syncIssue = '执行器同步待核对：' + (error instanceof Error ? error.message : '未收到回报');
          if (pendingCommand && commandPending.current === pendingCommand) commandPending.current = undefined;
          // Confirm liveness separately. A lost write response must never be replayed as a heartbeat.
          command = 'status';
          response = await request('status', []);
          payload = await readReport(response);
        }
        if (command === 'status' && response.status === 400 && payload.error === '未知的实盘指令') {
          if (!legacyMirror || now - lastLegacyProbe >= 15_000) {
            response = await fetch(endpoint, {
              method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
              credentials: 'omit', redirect: 'error', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(25_000)]),
              body: JSON.stringify({ owner, command: 'positions', withDetails: true }),
            });
            payload = await response.json();
            if (!response.ok || !Array.isArray(payload.positions)) throw Error(payload.error || '本机币安持仓暂不可读');
            lastLegacyProbe = now;
            legacyMirror = { ...disconnected, connected: true, positionMirror: 1, campaignMirror: 1,
              ...(payload.positions.some((row: UsdtMirrorPosition) => row.protectionOrders !== undefined || row.protectionIssue)
                ? { positionControls: 1 } : {}) };
          }
          payload = { ...legacyMirror, paused: legacyPaused };
          wire = JSON.stringify(payload);
          response = new Response(null, { status: 200 });
        }
        const stale = response.status === 409 && payload.staleControl === true;
        if (!response.ok && !stale) throw Error(typeof payload.error === 'string' ? payload.error : '本机执行端拒绝连接');
        if (payload.connected !== true || !Array.isArray(payload.statuses)) throw Error('本机执行端回报无效');
        if (lifetime.signal.aborted) return;
        if (command === 'status' && !connectedOnce && payload.executionSafety === USDT_EXECUTION_SAFETY) pending = true;
        connectedOnce = payload.executionSafety === USDT_EXECUTION_SAFETY;
        if (command === 'pause' && !connectedOnce) legacyPaused = true;
        if(control.current.mirrorI15Sizing!==payload.mirrorI15Sizing)pending=true;
        control.current = { mirrorI15Sizing:payload.mirrorI15Sizing, eventMirrorSizing:payload.eventMirrorSizing, atrRejectExit:payload.atrRejectExit, marginRejectExit:payload.marginRejectExit, executionSafety: payload.executionSafety, controlRevision: payload.controlRevision };
        supportsSeatLimit = payload.instantSeatLimit === 6;
        if(payload.cooldown && payload.cooldown.revision!==cooldownStatus?.revision){
          const skipped=new Set<string>(payload.cooldown.periods.flatMap(p=>p.captures.map(c=>c.id)));
          for(const c of latest.current){
            const source=c.frozenMonitor?.admission.record?.sample?.source;
            if(source && skipped.has(c.source.symbol.replace(/\//g,'').toUpperCase()+'@'+source.timeMs))
              window.dispatchEvent(new CustomEvent('veil-live-cooldown',{detail:{owner,source}}));
          }
        }
        cooldownStatus=payload.cooldown;
        for(const row of payload.statuses as UsdtFollowStatus[]) {
          if(row.liveOnly && ['ignored','closed'].includes(row.state) && !forgotten.has(row.id)){
            forgotten.add(row.id);void forgetLiveOnly(owner,row.id).catch(()=>forgotten.delete(row.id));
          }
          if(row.cooldownSource)window.dispatchEvent(new CustomEvent('veil-live-cooldown',{detail:{owner,source:row.cooldownSource}}));
          if(row.lossPauseSource)window.dispatchEvent(new CustomEvent('veil-live-loss-pause',{detail:{owner,source:row.lossPauseSource}}));
          if(row.seatExpiredSource)window.dispatchEvent(new CustomEvent('veil-live-seat-expired',{detail:{owner,source:row.seatExpiredSource}}));
          const source=row.seatFullSource;
          if(!source) savedFull.delete(row.id);
          if(!source || savedFull.has(row.id) || writingFull.has(row.id)) continue;
          writingFull.add(row.id);
          void seatRequest(owner,row.id,row.symbol,source.instantCapture?.at ?? row.entryTrace?.capturedAt ?? now,'live-full',[],source)
            .then(()=>{savedFull.add(row.id);if(!lifetime.signal.aborted)notifyFull(owner,source,'live');})
            .catch(()=>{}).finally(()=>writingFull.delete(row.id));
        }
        startedAt = payload.startedAt;
        const capabilityChanged=supportsGuardPlus!==(payload.guardPlusAdditions===1);
        if(supportsDigest!==(payload.digest1344===1))pending=true;
        supportsDigest=payload.digest1344===1;
        if(supportsExits!==(payload.exits1373===1))pending=true;
        supportsExits=payload.exits1373===1;
        supportsGuardPlus=payload.guardPlusAdditions===1;
        if (supportsEventMirror !== (payload.eventMirrorSizing === 1)) pending = true;
        supportsEventMirror = payload.eventMirrorSizing === 1;
        if (supportsFeeMirror !== (payload.feeMirrorSizing === 1)) pending = true;
        supportsFeeMirror = payload.feeMirrorSizing === 1;
        if(capabilityChanged)pending=true;
        if (supportsHandoff !== (payload.handoff?.protocol === 1)) pending = true;
        supportsHandoff = payload.handoff?.protocol === 1;
        known = new Set(payload.statuses.filter((row: UsdtFollowStatus) => !['ignored', 'closed'].includes(row.state)).map((row: UsdtFollowStatus) => row.id));
        awaitingFirstOrder = new Set(payload.statuses.filter((row: UsdtFollowStatus) =>
          (row.state === 'waiting' || row.state === 'blocked') && !row.orderId && !(row.quantity && row.quantity > 0)
          && !row.executions?.some(execution => execution.side === 'BUY' && execution.fills.length)
        ).map((row: UsdtFollowStatus) => row.id));
        if (command !== 'status' && commandPending.current === pendingCommand) commandPending.current = undefined;
        failures = 0;
        if (wire !== lastResponse) {
          lastReport = payload;
          lastResponse = wire;
          setState(previous=>{
            const saved=previous.owner===owner ? previous.data.c1319 : undefined;
            // A poll that began before the edit must not roll back its acknowledgement.
            return {owner,data:saved && saved.session===payload.c1319?.session && saved.revision>payload.c1319.revision
              ? {...payload,c1319:saved} : payload as FollowState};
          });
        }
        setIssue(stale ? payload.error : syncIssue || (!supportsSeatLimit ? '当前执行器未支持六席限制，新的实盘自动首仓暂缓' : ''));
      } catch (error) {
        if (lifetime.signal.aborted) return;
        connectedOnce = false;
        lastResponse = '';
        lastReport = undefined;
        setState(previous => !previous.data.connected ? previous : { owner, data: { ...previous.data, connected: false } });
        // Fail closed immediately. One early status-only check bridges a missed
        // heartbeat without reissuing a lost command or starting another loop.
        if (error instanceof TypeError || error instanceof DOMException) {
          if (++failures === 1) {
            setIssue(USDT_LINK_RECHECK);
            retry = setTimeout(() => { if (!running && !connectedOnce) void tick(); }, 450);
          } else {
            setIssue(error.name === 'TimeoutError' || error.name === 'AbortError'
              ? '本机执行端响应超时，正在重连。实盘开仓暂缓'
              : '无法连接本机执行端，正在重连。请检查执行器运行状态和浏览器的本地网络权限');
          }
        } else setIssue(error instanceof Error ? error.message : '正在后台重连本机执行端');
      } finally {
        running = false;
        if (pending && !lifetime.signal.aborted) { pending = false; void tick(); }
        else pageWorkFinished();
      }
    };
    wake.current = tick;
    const releaseReloadGuard = guardPageReload(() => running || !!commandPending.current);
    // A slow poll already serves the heartbeat. Only new campaign work and
    // explicit controls need another immediate pass when it finishes.
    const stopHeartbeat = watchExecutorHeartbeat(() => { if (!running) void tick(); });
    tick();
    return () => { releaseReloadGuard(); lifetime.abort(); clearTimeout(retry); stopHeartbeat(); wake.current = undefined; };
  }, [owner, token]);
  useEffect(() => { wake.current?.(); }, [campaigns]);

  const savePairing = useCallback(async (value: string) => {
    if (!owner) throw Error('请先登录');
    const write = ++pairingWrite.current;
    const channel = pairingChannel.current;
    try {
      await writeFishPreference(key(owner), value);
    } catch {
      throw Error('浏览器暂时无法保存配对码，请稍后重试。');
    }
    if (write !== pairingWrite.current) return;
    // Ignore a read that started before this transaction committed.
    pairingWrite.current++;
    const manual = value === manuallyDisconnected;
    try {
      // Notify tabs without BroadcastChannel and retire the legacy plaintext token.
      if (manual) localStorage.setItem(key(owner), manuallyDisconnected);
      else localStorage.removeItem(key(owner));
    } catch { /* IndexedDB remains authoritative. */ }
    setPairing({ owner, token: manual ? undefined : value, verified: true, manual });
    if (pairingChannel.current === channel) channel?.postMessage('saved');
  }, [owner]);
  const connect = useCallback(async (value: string) => {
    const token = value.trim().toLowerCase();
    if (!pairingCode.test(token)) throw Error('请输入本机执行端的 64 位配对码');
    await savePairing(token);
  }, [savePairing]);
  const disconnect = useCallback(() => savePairing(manuallyDisconnected), [savePairing]);
  const pause = useCallback(() => {
    commandPending.current = { kind: 'pause', revision: control.current.controlRevision };
    wake.current?.();
  }, []);
  const resume = useCallback(() => {
    if (control.current.executionSafety !== USDT_EXECUTION_SAFETY || !Number.isSafeInteger(control.current.controlRevision)) return;
    commandPending.current = { kind: 'resume', revision: control.current.controlRevision };
    wake.current?.();
  }, []);
  const readMirror = useCallback(async <T,>(content:Record<string,unknown>, signal:AbortSignal, timeout:number, safe = false, ordersOnly = false):Promise<T> => {
    if (!owner || !token) throw Error('请先连接本机 U 本位执行端');
    const monitor = content.monitor as InstantMonitorSettings | undefined;
    const decision=content.decision as BinanceManualDecision|undefined;
    if(decision?.kind==='mirror' && decision.evidence?.event?.sizing && control.current.mirrorI15Sizing!==1)
      throw Error('执行器不支持 I 方案 1.5% 定量，未提交减仓');
    if (decision?.kind==='mirror' && decision.evidence?.event && control.current.eventMirrorSizing!==1)
      throw Error('执行器不支持事件镜像动态定量，未提交减仓');
    if (wantsEventMirror(monitor?.plan)) throw Error('事件镜像须从新战役首仓开始使用');
    if (wantsFeeMirror(monitor?.plan)) throw Error('手续费保本镜像需从新战役首仓开始使用');
    if (monitor?.plan.addition?.atrRejectExit && control.current.atrRejectExit !== 1)
      throw Error('该模板已启用真实波动率否决后的卖出设置，请先更新本机实盘执行器');
    if (monitor?.plan.addition?.marginRejectExit && control.current.marginRejectExit !== 1)
      throw Error('该模板已启用本金不足时的卖出设置，请先更新本机实盘执行器');
    const auth = ordersOnly ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
      new TextEncoder().encode('veil-open-orders-v1:' + token))), byte => byte.toString(16).padStart(2, '0')).join('') : token;
    const releaseReloadGuard = guardPageReload(() => true);
    try {
      const response = await fetch(ordersOnly ? 'http://127.0.0.1:47322/api/usdt-follow' : safe ? executionEndpoint : endpoint, {
        method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Bearer '+auth },
        credentials:'omit', redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)]),
        body:JSON.stringify({...content,owner}),
      });
      const payload = await response.json();
      if (!response.ok) throw Error(typeof payload?.error === 'string' ? payload.error : '本机执行端拒绝读取币安仓位');
      return payload as T;
    } finally { releaseReloadGuard(); }
  },[owner,token]);
  const nativeOrders = state.owner === owner && state.data.openOrderMirror === 1;
  const readOpenOrders = useCallback(async (signal: AbortSignal) => {
    const data = await readMirror<UsdtOpenOrderSnapshot>({command:'open-orders'}, signal, 25_000, false, !nativeOrders);
    if (!Array.isArray(data.orders) || !Number.isSafeInteger(data.observedAt)) throw Error('币安当前委托回报无效');
    return data;
  }, [readMirror, nativeOrders]);
  const changeOpenOrder = useCallback(async (change: UsdtOpenOrderChange, signal: AbortSignal) => {
    const response = await readMirror<{ confirmed: boolean }>({ command: 'change-open-order', change }, signal, 60_000, true);
    if (response.confirmed !== true) throw Error('币安操作回报待核实');
  }, [readMirror]);
  const readPositions=useCallback(async (signal:AbortSignal) => {
    const result=await readMirror<UsdtMirrorSnapshot>({command:'positions',withDetails:true},signal,25000);
    if(!Array.isArray(result.positions)||!Number.isSafeInteger(result.observedAt)) throw Error('币安持仓回报无效');
    return result;
  },[readMirror]);
  const readAuditPositions = useCallback(async (signal: AbortSignal) => {
    const result = await readMirror<UsdtMirrorSnapshot>({command:'positions'},signal,15000);
    if (!Array.isArray(result.positions) || !Number.isSafeInteger(result.observedAt)) throw Error('币安持仓回报无效');
    return result;
  },[readMirror]);
  const readPositionHistory=useCallback(async (position:UsdtMirrorPosition,signal:AbortSignal) => {
    const result=await readMirror<UsdtMirrorHistory>({command:'position-history',symbol:position.symbol,positionSide:position.positionSide,
      revision:usdtMirrorRevision(position)},signal,60000);
    if(!Array.isArray(result.fills)) throw Error('币安逐笔成交回报无效');
    return result;
  },[readMirror]);
  const readCampaigns = useCallback(async (since: number, open: Pick<UsdtLiveCampaign, 'symbol' | 'openedAt'>[], signal: AbortSignal) => {
    const batch = await readMirror<UsdtCampaignBatch>({command:'position-campaigns', since, open}, signal, 70_000);
    if (!Number.isSafeInteger(batch.observedAt) || !Array.isArray(batch.campaigns)) throw Error('币安实盘战役回报无效');
    return batch;
  }, [readMirror]);
  const syncSimulatedWatch = useCallback<import('@/lib/fish/simulatedExitAudit').SimulatedAuditCommand>((id,watch,signal) =>
    readMirror({command:'simulated-exit-watch',id,watch},signal,6000,true), [readMirror]);
  const readManualMonitor = useCallback((signal: AbortSignal) =>
    readMirror<BinanceManualState>({ command: 'manual-monitor-status',manualActions:1,live373:1,digest1344:1,exits1373:1, atrRejectExit:1, marginRejectExit:1, followBasisVersion: USDT_FOLLOW_MONITOR_BASIS }, signal, 10_000), [readMirror]);
  // A distinct wire version makes old executors reject a scoped binding rather than run the full template.
  const selectManualMonitor = useCallback((anchor: BinanceManualAnchor, enabled: boolean, selectionRevision: number | undefined,
    monitor: InstantMonitorSettings | undefined, controlRevision: number | undefined, automatic: boolean, signal: AbortSignal) =>
    readMirror({ command: 'manual-monitor-selection', confirmed: true, anchor, enabled, selectionRevision, monitor: manualWire(monitor),
      controlRevision, automatic }, signal, 60_000, true), [readMirror]);
  const adoptManualMonitor = useCallback((anchor: BinanceManualAnchor, monitor: InstantMonitorSettings, controlRevision: number, signal: AbortSignal) =>
    readMirror({ command: 'manual-monitor-adopt', anchor, monitor: manualWire(monitor), confirmed: true,
      controlRevision }, signal, 60_000, true), [readMirror]);
  const switchManualMonitor = useCallback((id: string, planEpoch: number, monitor: InstantMonitorSettings, signal: AbortSignal) =>
    readMirror({ command: 'manual-monitor-switch', id, planEpoch, monitor: manualWire(monitor), confirmed: true }, signal, 60_000, true), [readMirror]);
  const switchFollowMonitor = useCallback((id: string, anchor: BinanceManualAnchor, planEpoch: number, monitor: InstantMonitorSettings, signal: AbortSignal) => {
    const entry = trackingRef.current.admitted?.find(({ record, round }) => instantPositionInput(record, round)?.id === id);
    const original = entry?.round.instantMonitor;
    const sample = entry?.record.sample;
    return readMirror({ command: 'follow-monitor-switch', id, anchor, planEpoch, monitor, confirmed: true,
      followBasisVersion: USDT_FOLLOW_MONITOR_BASIS, original,
      followSample: sample && { groups: sample.groups, readings: sample.readings, fish: sample.source.fish },
    }, signal, 60_000, true);
  }, [readMirror]);
  const advanceManualMonitor = useCallback((id: string, revision: number, checkpoint: QualityResult, decision: BinanceManualDecision | undefined, signal: AbortSignal, planEpoch?: number) =>
    readMirror({ command: 'manual-monitor-update',manualActions:1,live373:1,digest1344:1,exits1373:1, id, revision, checkpoint, decision, planEpoch,
      followBasisVersion: checkpoint.followBasis?.version }, signal, 15_000, true), [readMirror]);
  const readWatchdogBinding = useCallback((signal:AbortSignal)=>
    readMirror<{hash?:string}>({command:'watchdog-binding'},signal,20000,true),[readMirror]);
  const verifyWatchdog = useCallback((signal:AbortSignal)=>
    readMirror<{watchdog:import('@/lib/fish/executorWatchdog').ExecutorWatchdogLocal}>({command:'watchdog-verify'},signal,20000,true),[readMirror]);
  const configureWatchdog = useCallback((config: import('@/lib/fish/executorWatchdog').ExecutorWatchdogConfig | null, signal: AbortSignal) =>
    readMirror<{watchdog: import('@/lib/fish/executorWatchdog').ExecutorWatchdogLocal}>({ command: 'watchdog-config', config }, signal, 20_000, true), [readMirror]);
  const configureTakeover = useCallback((enabled: boolean, signal: AbortSignal) =>
    readMirror<{exitTakeover: import('@/lib/fish/executorTakeover').ExecutorTakeoverState}>({ command: 'exit-takeover-config', enabled }, signal, 20_000, true), [readMirror]);
  const readSeatLimit=useCallback((signal:AbortSignal)=>
    readMirror<{liveSeatLimit:import('@/lib/fish/liveSeatLimit').LiveSeatStatus}>({command:'seat-limit-status'},signal,20000,true),[readMirror]);
  const configureSeatLimit=useCallback((revision:number,limit:number|null,signal:AbortSignal)=>
    readMirror<{liveSeatLimit:import('@/lib/fish/liveSeatLimit').LiveSeatStatus}>({command:'seat-limit-config',revision,limit},signal,20000,true),[readMirror]);
  const releaseCooldown=useCallback((symbol:string,id:string,signal:AbortSignal)=>
    readMirror<{cooldown:import('@/lib/fish/instantCooldown').CooldownStatus}>({command:'cooldown-release',symbol,id},signal,20000,true),[readMirror]);
  const configureFunding=useCallback(async (status:FundingStatus,enabled:boolean,signal:AbortSignal)=>{
    const {c1319:next}=await readMirror<{c1319?:FundingStatus}>({
      command:'c1319-config',session:status.session,revision:status.revision,enabled,
      ...(enabled?{confirm:'C1000'}:{}),
    },signal,15000,true);
    if(!next || next.version!==1 || next.session!==status.session || next.suffix!==status.suffix ||
       next.revision!==status.revision+1 || next.enabled!==enabled)
      throw Error('未收到有效的补款设置回执，请核对执行器状态');
    setState(previous=>{
      const current=previous.data.c1319;
      return previous.owner===owner && current?.session===next.session && current.revision<next.revision
        ? {...previous,data:{...previous.data,c1319:next}} : previous;
    });
    return next;
  },[owner,readMirror]);
  const configureLossPause=useCallback((request:{revision:number;threshold:number}|{revision:number;reset:true},signal:AbortSignal)=>
    readMirror<{lossPause:import('@/lib/fish/liveLossPause').LossPauseStatus}>({command:'loss-pause-config',...request},signal,20000,true),[readMirror]);
  const configureBreaker = useCallback(async (request: { config: import('@/lib/fish/executorBreaker').AccountBreakerSettings } | { reset: true }, signal: AbortSignal) =>
  {
    const reply=await readMirror<{accountBreaker: import('@/lib/fish/executorBreaker').AccountBreakerStatus}>({ command: 'account-breaker-config', ...request }, signal, 30_000, true);
    const next=reply.accountBreaker;
    if(next)setState(previous=>previous.owner===owner && (previous.data.accountBreaker?.checkedAt??0)<=(next.checkedAt??Infinity)
      ? {...previous,data:{...previous.data,accountBreaker:next}} : previous);
    return reply;
  }, [owner,readMirror]);
  const controlPosition = useCallback((request: UsdtPositionControlRequest, signal: AbortSignal) =>
    readMirror<UsdtPositionControlResult>({ command: 'position-control', request }, signal, 70_000), [readMirror]);
  const readDeskQuote = useCallback((symbol: string, signal: AbortSignal) =>
    readMirror<UsdtDeskQuote>({command:'desk-info',symbol},signal,25_000,true),[readMirror]);
  const deskOpen = useCallback((request: UsdtDeskOpenRequest, signal: AbortSignal) =>
    readMirror<UsdtPositionControlResult>({command:'desk-open',request},signal,60_000,true),[readMirror]);
  const deskClose = useCallback((request: UsdtPositionControlRequest, signal: AbortSignal) =>
    readMirror<UsdtPositionControlResult>({command:'desk-close',request},signal,70_000,true),[readMirror]);
  const data = token && state.owner === owner ? state.data : disconnected;
  useEffect(() => {
    if (!owner || !token || !data.connected || !data.handoff?.authorized || data.handoff.stage !== 'active') return;
    const abort = new AbortController();
    let busy = false;
    const tick = async () => {
      if (busy || abort.signal.aborted) return;
      busy = true;
      try {
        const frozen = await readMirror<{epoch:number; campaigns:{campaign:UsdtFollowCampaign;revision:number}[]}>(
          {command:'handoff-monitor-state'},abort.signal,15_000);
        const market = await import('./useFish');
        for (const saved of frozen.campaigns) {
          if (abort.signal.aborted) return;
          const next = await advanceFrozenUsdtFollow(saved.campaign,Date.now(), (state,end) => {
            const {record,round} = state.admission;
            const monitor = state.checkpoint?.instantMonitorSwitches?.at(-1)?.to ?? round.instantMonitor!;
            return market.readPageInstantMonitor({...record.sample,mirrorLiveAt:Date.now()},monitor,record.matchedAt!,end,abort.signal,state.checkpoint,undefined,round.instantPosition);
          }, (from,to) => market.readPageInstantCampaignCandles(saved.campaign.frozenMonitor!.admission.record.sample.source,'1m',from,to,abort.signal));
          if (next) await readMirror({command:'handoff-monitor-update',epoch:frozen.epoch,revision:saved.revision,campaign:next},
            abort.signal,15_000,true);
        }
      } catch (error) {
        if (!abort.signal.aborted) setIssue(error instanceof Error ? error.message : '交接持仓监测等待恢复');
      } finally { busy = false; }
    };
    const stopBoundary=watchMinuteBoundary(() => void tick(), MANAGED_CLOSE_GRACE);
    const timer = setInterval(() => void tick(),6000);
    void tick();
    return () => { abort.abort(); clearInterval(timer); stopBoundary(); };
  },[owner,token,data.connected,data.handoff?.authorized,data.handoff?.stage,readMirror]);
  const entryReports = useMemo(() => {
    const rows = data.statuses.filter(row => row.issue).map(row => ({ id: row.id, symbol: row.symbol, issue: row.issue!, orderId: row.orderId }));
    const reported = new Set(data.statuses.map(row => row.id));
    for (const campaign of campaigns) {
      const open = campaign.actions[0];
      const admission = campaign.frozenMonitor?.admission;
      const capture = admission?.record.sample.source.instantCapture;
      if(!reported.has(campaign.id) && data.connected && data.mirrorI15Sizing!==1 && wantsMirrorI15(admission?.round.instantMonitor?.plan)){
        rows.push({id:campaign.id,symbol:campaign.source.symbol,issue:'本机执行器尚不支持 I 方案 1.5% 定量，未提交首仓',orderId:undefined});
      } else if (!reported.has(campaign.id) && wantsEventMirror(admission?.round.instantMonitor?.plan) && data.connected && data.eventMirrorSizing !== 1) {
        rows.push({id:campaign.id,symbol:campaign.source.symbol,issue:'本机执行器尚不支持事件镜像动态定量，未提交首仓',orderId:undefined});
      } else if (!reported.has(campaign.id) && campaign.liveEntry?.version === 2 && data.connected && data.feeMirrorSizing !== 1) {
        rows.push({id:campaign.id,symbol:campaign.source.symbol,issue:'本机执行器尚不支持手续费保本镜像，未提交首仓',orderId:undefined});
      } else if (!reported.has(campaign.id) && capture && admission.round.liveConfirmedAt !== undefined && !campaign.liveEntry &&
          admission.round.liveConfirmedAt - capture.at > liveEntryRule(liveEntryVersionOf(admission.round.instantMonitor?.plan)).maxConfirmMs) {
        const admissionType = admission.round.directAdmission ? '直接入选' : '筛选确认';
        const limit = String(liveEntryRule(liveEntryVersionOf(admission.round.instantMonitor?.plan)).maxConfirmMs / 60_000);
        rows.push({ id: campaign.id, symbol: campaign.source.symbol, issue: `首次捕到至${admissionType}超过 ${limit} 分钟，未提交首仓`, orderId: undefined });
      } else if (!reported.has(campaign.id) && campaign.liveEntry &&
          admission?.round.liveClaimedAt && Date.now() > liveEntryDeadline(campaign.liveEntry)) {
        // 【用户要求】2026-12-07 未触发记录要全：执行端断开、启动对账未完成（禁止交易）或同步失败时，
        // 执行端账本里根本没有这笔信号，以前这类不进列表。
        rows.push({id:campaign.id, symbol:campaign.source.symbol, orderId:undefined,
          issue: data.connected && data.handoff?.authorized ? '首仓窗口已过，本机账本未见该信号接收回执，交接状态待核对'
            : '首仓窗口已过，执行端未接收该信号（执行端未连接、启动对账未完成禁止交易，或同步失败），未提交买单'});
      } else if (!reported.has(campaign.id) && campaign.liveEntry && open?.action === 'open' && campaign.admittedAt - open.at > liveEntryRuleOf(campaign.liveEntry).windowMs) {
        rows.push({ id: campaign.id, symbol: campaign.source.symbol, issue: `筛选确认时已超过 ${liveEntryRuleOf(campaign.liveEntry).windowMs / 60_000} 分钟开仓时限`, orderId: undefined });
      }
    }
    return rows;
  }, [campaigns, data.statuses, data.connected, data.mirrorI15Sizing, data.eventMirrorSizing, data.feeMirrorSizing, data.handoff?.authorized]);
  const missedEntries = useMemo(() => recentMissedEntries(entryReports, data.statuses, campaigns), [entryReports, data.statuses, campaigns]);
  return { ...data, radarCampaigns: campaigns, openingAlgorithms, entryReports, missedEntries, owner, syncSimulatedWatch, pairingReady: !!owner && pairing.owner === owner && (!!token || !!pairing.verified), paired: !!token, manuallyDisconnected: pairing.owner === owner && !!pairing.manual, issue, connect, disconnect, pause, resume, readSeatLimit, configureSeatLimit, configureFunding, releaseCooldown, configureLossPause, readWatchdogBinding, verifyWatchdog, configureWatchdog, configureTakeover, configureBreaker, readOpenOrders, changeOpenOrder, readPositions, readAuditPositions, readPositionHistory, readCampaigns,
    readManualMonitor, adoptManualMonitor, selectManualMonitor, switchManualMonitor, switchFollowMonitor, advanceManualMonitor, controlPosition, readDeskQuote, deskOpen, deskClose };
}

function manualWire(monitor?: InstantMonitorSettings) {
  return monitor?.manualActions ? {...monitor,version:'manual-actions-v1'} : monitor;
}
