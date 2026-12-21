import { watchMonitorCatalogs } from '@/lib/fish/monitorCatalogSync';
import { useUsdtExitAudit } from '@/hooks/useUsdtExitAudit';
import { registerInstantHoldingCheck } from '@/lib/fish/instantAdmission';
import {QualityTemplateNamesContext} from './QualityTemplateNamesContext';
import {mergeQualityPlanTemplates} from '@/lib/fish/qualityPlanTemplates';
import {qualityTemplateNames} from '@/lib/fish/qualityTemplateNames';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useFishQuality, type FishQualityState, type QualityRunner } from '@/hooks/useFishQuality';
import { guardPageReload } from '@/lib/pageRecovery';
import { pageMarketWorkActive, runPageFishQuality } from '@/hooks/useFish';
import type { TradeSignal } from '@/lib/signalLibrary';
import { useFishNotify } from '@/hooks/useFishNotify';
import { useFishCdaTracking } from '@/hooks/useFishCdaTracking';
import { usePaperWatchdog, type PaperWatchdogState } from '@/hooks/usePaperWatchdog';
import { fishNotifyMissing } from '@/lib/fish/notify';
import { useQualityPlanCatalog } from '@/hooks/useQualityPlanCatalog';
import { useInstantCampaigns } from '@/hooks/useInstantCampaigns';
import {useInstantTradeMail} from '@/hooks/useInstantTradeMail';
import { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { useUsdtLiveTrading } from '@/hooks/useUsdtLiveTrading';
import { useBinanceManualMonitor } from '@/hooks/useBinanceManualMonitor';
import { useFishScreeningAutomation } from '@/hooks/useFishScreeningAutomation';
import { useFishDeviceRelay } from '@/hooks/useFishDeviceRelay';
import { useFishDeviceRole } from '@/lib/fish/deviceRoles';

import { useInstantBalanceCalibration } from '@/hooks/useInstantBalanceCalibration';
import {prioritizeInstantScreening} from '@/lib/fish/libraryLoadQueue';
import {loadFishAccountPreferences, loadInstantMonitorPreferences, onFishAccountPreferencesConfirmed} from '@/hooks/useFishAccountSettings';
import { useInstantPositionSettings } from '@/hooks/useInstantPositionSettings';
import { useInstantMonitorSettings } from '@/hooks/useInstantMonitorSettings';
import { UsdtAdoptionHost } from '@/components/UsdtAdoptionDialog';

const EMPTY: readonly TradeSignal[] = [];
type InstantPositionsView = Pick<ReturnType<typeof useFishCdaTracking>, 'monitorResults' | 'mirrorFills' | 'manualPositions'> & {
  positions: ReturnType<typeof useInstantCampaigns>['positions'];
  history?: ReturnType<typeof useInstantCampaigns>['history'];
  usdtFollow?: ReturnType<typeof useUsdtFollow>;
  balanceCalibration?: ReturnType<typeof useInstantBalanceCalibration>;
  usdtLive?: ReturnType<typeof useUsdtLiveTrading> & { management?: ReturnType<typeof useBinanceManualMonitor>; exitAudit?: string; simulatedAudit?: string };
  manage?: ReturnType<typeof useFishCdaTracking>['managePosition'];
  paperWatchdog?: PaperWatchdogState;
};
export const InstantPositionsContext = createContext<InstantPositionsView | null>(null);
export const useScreenedInstantPositions = () => useContext(InstantPositionsContext);
const FishQualityContext = createContext<{ state: FishQualityState; sources: (fish: readonly TradeSignal[], library: readonly TradeSignal[], turing: readonly TradeSignal[], researchOpen: boolean, screeningOpen: boolean) => void; activate: () => void; enqueue: ReturnType<typeof useFishScreeningAutomation>['enqueue']; notify: ReturnType<typeof useFishNotify> & {tradeMailIssue?:string} } | null>(null);

/** Owned by the authenticated app shell, outside the route boundary and collapsible panels. */
export function FishQualityProvider({ owner, children, run = runPageFishQuality }: { owner?: string; children: ReactNode; run?: QualityRunner }) {
  const [input, setInput] = useState({ fish: EMPTY, library: EMPTY, turing: EMPTY });
  const [requested, setRequested] = useState(false);
  const [screeningRequested, setScreeningRequested] = useState(false);
  // The mining directory owns its archive and reads it on open.
  const state = useFishQuality(owner, input.fish, run, input.library, EMPTY, requested, input.turing, true, screeningRequested);
  useEffect(() => owner ? watchMonitorCatalogs(owner) : undefined, [owner]);
  const [preferenceAttempt, setPreferenceAttempt] = useState(0);
  const [monitorOwner, setMonitorOwner] = useState<string>();
  const requestMonitor = useRef<() => void>();
  useEffect(() => { setMonitorOwner(undefined); }, [owner]);
  const [preferences, setPreferences] = useState<{owner: string; ready: boolean}>();
  useEffect(() => {
    setPreferences(undefined);
    if (!owner) return;
    let active = true;
    let confirmed = false;
    let pending = false;
    let delay = 2_000;
    let timer: ReturnType<typeof setTimeout>;
    let monitorTimer: ReturnType<typeof setTimeout>;
    let monitorPending = false;
    let monitorChecked = false;
    let monitorDelay = 2_000;
    const finish = (ready: boolean) => {
      if (!active || confirmed) return;
      confirmed = ready;
      if (ready) clearTimeout(monitorTimer);
      clearTimeout(timer);
      setPreferences({owner, ready});
      if (!ready) {
        timer = setTimeout(read, delay);
        delay = Math.min(15_000, delay * 2);
      }
    };
    // A stalled account batch must not delay recovery of the editor. Only
    // the batch can release screening/trading, even after the editor recovers.
    function readMonitor() {
      if (!active || confirmed || monitorPending || monitorChecked || !owner) return;
      clearTimeout(monitorTimer);
      monitorPending = true;
      void loadInstantMonitorPreferences(owner).catch(() => false).then(ok => {
        monitorPending = false;
        if (!active || confirmed) return;
        if (ok) {
          monitorChecked = true;
          setMonitorOwner(owner);
        } else {
          monitorTimer = setTimeout(readMonitor, monitorDelay);
          monitorDelay = Math.min(15_000, monitorDelay * 2);
        }
      });
    }
    requestMonitor.current = () => {
      monitorDelay = 2_000;
      readMonitor();
    };
    function read() {
      if (confirmed || !active) return;
      readMonitor();
      if (pending) return;
      clearTimeout(timer);
      pending = true;
      void loadFishAccountPreferences(owner!).then(finish, () => finish(false)).finally(() => { pending = false; });
    }
    const unsubscribe = onFishAccountPreferencesConfirmed(id => { if (id === owner) finish(true); });
    window.addEventListener('online', read);
    read();
    return () => {
      active = false;
      requestMonitor.current = undefined;
      clearTimeout(timer);
      clearTimeout(monitorTimer);
      unsubscribe();
      window.removeEventListener('online', read);
    };
  }, [owner, preferenceAttempt]);
  const preferenceStatus = preferences && preferences.owner === owner ? (preferences.ready ? 'ready' : 'error') : 'loading';
  const notify = useFishNotify(owner, undefined, undefined, true);
  const instantMonitor = useInstantMonitorSettings(owner);
  const instantPosition = useInstantPositionSettings(owner);
  const preEntry = state.preEntry;
  const automaticReady=preEntry.automaticReady??preEntry.ready;
  const executionMonitor = { ...preEntry,...preEntry.automaticState,ready:automaticReady, library: preEntry.automaticLibrary };
  const simAudit = useRef<import('@/hooks/useFishCdaTracking').SimAuditControl>({enabled:false,busy:true});
  const cdaTracking = useFishCdaTracking(owner, executionMonitor.library, automaticReady || preEntry.instantReady && preferenceStatus === 'ready', notify, true, simAudit);
  const paperWatchdog = usePaperWatchdog(owner, cdaTracking.watchdogRows, notify.config.enabled && !fishNotifyMissing(notify.config));
  const usdtFollow = useUsdtFollow(owner, cdaTracking);
  const balanceCalibration = useInstantBalanceCalibration(owner, usdtFollow);
  const usdtLive = useUsdtLiveTrading(owner, usdtFollow, balanceCalibration.campaigns);
  const tradeMailIssue=useInstantTradeMail(owner,cdaTracking,usdtFollow.statuses,usdtLive.issue?undefined:usdtLive.snapshot,usdtLive.histories);
  const management = useBinanceManualMonitor(usdtFollow, usdtLive, instantMonitor.settings);
  const { issue: campaignIssue, positions, history } = useInstantCampaigns(owner, cdaTracking, true);
  const holdingsReady = usdtFollow.pairingReady && (!usdtFollow.paired || usdtFollow.connected && !!usdtLive.snapshot && !usdtLive.issue);
  const fastReady = preferenceStatus === 'ready' && instantMonitor.restoreStatus === 'ready' && preEntry.instantReady && holdingsReady;
  const tradingDevice = useFishDeviceRole(owner,'trade');
  const automatic = useFishScreeningAutomation(owner, tradingDevice.enabled && (automaticReady || fastReady), executionMonitor, notify,
    preferenceStatus === 'ready' && !!instantPosition.settings, preferenceStatus === 'ready');
  simAudit.current = {
    liveSeatIds:usdtFollow.connected ? new Set(usdtFollow.statuses.filter(s=>s.state!=='ignored' && s.state!=='closed').map(s=>s.id)) : undefined,
    enabled:tradingDevice.enabled && usdtFollow.pairingReady && (!usdtFollow.paired || usdtFollow.connected && !!usdtFollow.handoff?.authorized),
    busy:automatic.pending > 0 && !automatic.paused, watchIds:usdtFollow.simulatedExitAudit?.ids,
    native:usdtFollow.simulatedExitAudit ? usdtFollow.syncSimulatedWatch : undefined,
  };
  useEffect(() => guardPageReload(() => simAudit.current.busy || pageMarketWorkActive()), []);
  const exitAudit = useUsdtExitAudit(usdtFollow, automatic.pending > 0 && !automatic.paused, tradingDevice.enabled);
  const relay = useFishDeviceRelay(owner,automatic.enqueueSaved,!!(usdtFollow.connected && usdtFollow.handoff?.authorized && !usdtFollow.paused && preferenceStatus === 'ready' && !automatic.paused && (automaticReady || fastReady)), notify.sendNewFish);
  let waitingReason = automatic.waitingReason;
  if (!automaticReady && automatic.pending && !automatic.paused) {
    if (preferenceStatus !== 'ready') waitingReason = preferenceStatus === 'error' ? '账号设置读取失败，正在自动重试' : '正在读取消化吸收设置';
    else if (instantMonitor.restoreStatus !== 'ready') waitingReason = instantMonitor.restoreStatus === 'error' ? '烹小鲜读取失败，正在重试' : '正在核对烹小鲜';
    else if (!preEntry.instantReady) waitingReason = preEntry.instantLoadError || '正在核对消化吸收持仓记录';
    else if (!holdingsReady) waitingReason = '正在核对实盘连接与持仓';
  }
  const automaticScreening = { ...automatic, enqueue:relay.onCatch, deviceStatus:relay.status, waitingReason };
  useEffect(() => owner ? registerInstantHoldingCheck(owner, symbol => {
    const code = symbol.replace(/\//g, '').toUpperCase();
    if ((!automaticReady && !holdingsReady) || (usdtFollow.connected && (!usdtLive.snapshot || usdtLive.issue))) {
      throw Error('实盘持仓尚未核对，等待同步后再判断开仓');
    }
    return (usdtLive.snapshot?.positions ?? []).some(row => row.symbol.replace(/\//g, '').toUpperCase() === code && Number(row.quantity) > 0);
  }, usdtFollow.connected && usdtFollow.pooledLiveEntry===1) : undefined, [owner, automaticReady, holdingsReady, usdtFollow.connected, usdtFollow.pooledLiveEntry, usdtLive.snapshot, usdtLive.issue]);
  const needsArchive = automatic.needsHistory || notify.config.enabled && cdaTracking.hasPendingSaleMail;
  useEffect(() => {
    if (owner) prioritizeInstantScreening(owner, !!needsArchive);
    if (needsArchive) setScreeningRequested(true);
    return () => { if (owner) prioritizeInstantScreening(owner, false); };
  }, [owner, needsArchive]);
  const sources = useCallback((fish: readonly TradeSignal[], library: readonly TradeSignal[], turing: readonly TradeSignal[], researchOpen: boolean, screeningOpen: boolean) => {
    if (researchOpen) setRequested(true);
    if (screeningOpen) setScreeningRequested(true);
    setInput(prior => prior.fish === fish && prior.library === library && prior.turing === turing ? prior : { fish, library, turing });
  }, []);
  const activate = useCallback(() => setRequested(true), []);
  const location = useLocation();
  const templates=useMemo(()=>mergeQualityPlanTemplates(state.study.planTemplates,state.templateCatalog),[state.study.planTemplates,state.templateCatalog]);
  const namingCatalog = state.templateCatalog.length > 0 ? state.templateCatalog : templates;
  const names=useMemo(()=>({owner,resolver:qualityTemplateNames({planTemplates:namingCatalog})}),[owner,namingCatalog]);
  return <FishQualityContext.Provider value={{ state: { ...state, requestStudyArchive: () => {activate();state.requestStudyArchive();}, requestScreeningArchive: screeningRequested?undefined:() => setScreeningRequested(true), monitorPreferencesReady:!!owner && monitorOwner === owner, requestMonitorPreferences:()=>requestMonitor.current?.(), instantPreferenceStatus:preferenceStatus, retryInstantPreferences:()=>setPreferenceAttempt(n=>n+1), automaticScreening, instantMonitor, instantPosition, cdaTracking: { ...cdaTracking, campaignIssue } }, sources, activate, enqueue: automaticScreening.enqueue, notify:{...notify,tradeMailIssue} }}>
    <QualityTemplateNamesContext.Provider value={names}><InstantPositionsContext.Provider value={{ positions, history, monitorResults: cdaTracking.monitorResults, mirrorFills: cdaTracking.mirrorFills, manualPositions: cdaTracking.manualPositions, usdtFollow, balanceCalibration, usdtLive: { ...usdtLive, management, exitAudit, simulatedAudit:cdaTracking.simulatedAudit }, manage: cdaTracking.managePosition, paperWatchdog }}><UsdtAdoptionHost follow={usdtFollow} management={management}>{children}</UsdtAdoptionHost></InstantPositionsContext.Provider></QualityTemplateNamesContext.Provider>
    {(state.running || state.filterRunning || state.postExit?.running || state.preEntry?.running) && location.pathname !== '/' && <div role="status" className="fixed bottom-4 right-4 z-50 space-y-1 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg">
      {state.preEntry?.running && <div>买前筛选后台运行中 · {state.preEntry.progress?.done ?? 0}/{state.preEntry.progress?.total ?? 0}</div>}
      {state.filterRunning && <div>过滤后台运行中 · {state.filterProgress?.done ?? 0}/{state.filterProgress?.total ?? 0}</div>}
      {state.postExit?.running&&<div>卖后反事实补算中 · {state.postExit.progress?.done??0}/{state.postExit.progress?.total??0}</div>}
      {state.running && <div>收益后台更新中 · {state.progress?.done ?? 0}/{state.progress?.total ?? 0}</div>}
    </div>}
  </FishQualityContext.Provider>;
}

export function useFishCaptureAutomation() {
  const context = useContext(FishQualityContext);
  if (!context) throw new Error('FishQualityProvider is required');
  return { enqueue: context.enqueue, notify: context.notify };
}

export function usePageFishQuality(fish: readonly TradeSignal[], library: readonly TradeSignal[], turing: readonly TradeSignal[] = EMPTY, researchOpen = true, screeningOpen = researchOpen): FishQualityState {
  const context = useContext(FishQualityContext);
  if (!context) throw new Error('FishQualityProvider is required');
  const { sources } = context;
  useEffect(() => { sources(fish, library, turing, researchOpen, screeningOpen); }, [sources, fish, library, turing, researchOpen, screeningOpen]);
  return context.state;
}

/** 战役只在用户选择存模板时激活研究存储，平时保持轻量只读。 */
type TemplateActions = {ready: boolean; activate: () => void; save: FishQualityState['savePlanSnapshot']};
const ArchiveTemplateActions = createContext<TemplateActions | null>(null);

export function ArchiveCampaignTemplates({owner, children}: {owner: string; children: ReactNode}) {
  const [requested, setRequested] = useState(false);
  const [actions, setActions] = useState<Pick<TemplateActions, 'ready' | 'save'>>({ready: false, save: undefined});
  const [catalog] = useQualityPlanCatalog(owner);
  const names = useMemo(() => ({owner, resolver: qualityTemplateNames({planTemplates: catalog})}), [owner, catalog]);
  const activate = useCallback(() => setRequested(true), []);
  return <ArchiveTemplateActions.Provider value={{...actions, activate}}>
    {requested && <ArchiveTemplateWriter owner={owner} onChange={setActions} />}
    <QualityTemplateNamesContext.Provider value={names}>{children}</QualityTemplateNamesContext.Provider>
  </ArchiveTemplateActions.Provider>;
}

function ArchiveTemplateWriter({owner, onChange}: {owner: string; onChange: (value: Pick<TemplateActions, 'ready' | 'save'>) => void}) {
  const {ready, savePlanSnapshot} = useFishQuality(owner, EMPTY, runPageFishQuality, EMPTY, EMPTY, true, EMPTY, true, false);
  useEffect(() => { onChange({ready, save: savePlanSnapshot}); }, [ready, savePlanSnapshot, onChange]);
  return null;
}

export function useCampaignQualityTemplates() {
  const archive = useContext(ArchiveTemplateActions);
  const context = useContext(FishQualityContext);
  return context ? { ready: context.state.ready, activate: context.activate, save: context.state.savePlanSnapshot } : archive;
}
