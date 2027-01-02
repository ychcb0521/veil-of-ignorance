import {paperRound,paperSize} from '@/lib/fish/paperGap';
import {cooldownHours} from '@/lib/fish/paperLossCooldown';
import {paperLossBlocked,readInstantCampaignJob} from '@/lib/fish/instantCampaignStore';
import {newPaperMemoryExit,newPaperAdditionPolicy,assessPaperAdmission,paperAdmissionDeadline,paperConfirmation,paperRecord,PAPER_ENTRY_VERIFICATION_MS,PAPER_RECOVERY_V3,type PaperAdmissionEvidence,type PaperAdmissionVerification} from '@/lib/fish/paperRecoveryPolicy';
import {liveSymbolOccupied} from '@/lib/fish/instantAdmission';
import {FishIdlePreempted,fishDelay} from '@/lib/fish/shared';
import {paperAdmissionIdle,readPageInstantMonitor,readPaperAdmissionTrade} from './useFish';
import { signalDedupKey } from '@/lib/signalLibrary';
import {readFishLibrary} from '@/lib/fish/libraryLoadQueue';
import { ensureCaptureBlacklistReady } from './useFishAccountSettings';
import { accountCaptureAllows } from '@/lib/fish/captureBlacklist';
import {rememberLiveOnly} from '@/lib/fish/instantLiveOnly';
import {instantPositionInput} from '@/lib/fish/instantCampaign';
import { PaperSeatReleaseUnconfirmed, reserveInstantAdmission } from '@/lib/fish/instantAdmission';
import { readInstantPositionSettings } from '@/lib/fish/instantPositionSettings';
import { freezeAdmissionMargin } from '@/lib/fish/instantMarginAdmission';
import { freezeAdmissionBudget } from '@/lib/fish/instantBalanceCalibration';
import { readInstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { createPreEntryCheckpoint } from '@/lib/fish/preEntryCheckpoint';
import {newPreEntryHours, selectedPreEntryPlan} from '@/lib/fish/preEntryActivePlan';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DIRECT_ADMISSION_RECORD, emptyPreEntryLibrary, isAutomaticPreEntryRound, mergePreEntryLibraries, archivePreEntrySettings, preEntryRecordPending, type PreEntryLibrary, type PreEntryRound, type PreEntryRecord, type PreEntrySettings } from '@/lib/fish/preEntryMonitor';
import { loadPreEntryLibrary } from '@/lib/fish/preEntryMonitorStore';
import { loadPreEntryLibraryV2 } from '@/lib/fish/preEntryMonitorV2Store';
import { loadPreEntryLibraryV3 } from '@/lib/fish/preEntryMonitorV3Store';
import { loadPreEntryLibraryV4 } from '@/lib/fish/preEntryMonitorV4Store';
import { loadPreEntryLibraryV5 } from '@/lib/fish/preEntryMonitorV5Store';
import { loadPreEntryLibraryV6, loadPreEntryWorkspaceDraft, savePreEntryWorkspaceDraft, discardPublishedWorkspaceDraft, savePreEntryLibraryV6 as savePreEntryLibrary, savePreEntryTableClears } from '@/lib/fish/preEntryMonitorV6Store';
import { withPreEntryTableClears } from '@/lib/fish/preEntryTableClears';
import { readActiveInstantRecordIds } from '@/lib/fish/instantCampaignStore';
import { readAutomaticPreEntryCheckpoint, readOpenAdmissionCheckpoints } from '@/lib/fish/preEntryPersistence';
import {projectPreEntryBatch} from '@/lib/fish/preEntryArchiveClient';
import { usesSignalTimeGate, PRE_ENTRY_THREE_STAGE_VERSION, validatePreEntryThreeStage } from '@/lib/fish/preEntryThreeStage';
import { qualitySignalTime, type QualityMonitorTimeBasis } from '@/lib/fish/qualityAdmissionTime';
import { freezeQualityPlan, freezeSavedPlans, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { preEntryPlanFilters } from '@/lib/fish/preEntryIntrabar';
import { PRE_ENTRY_CONDITIONS_VERSION, validatePreEntryConditions } from '@/lib/fish/preEntryConditions';
import { qualityEntryIdentity, qualitySourceIdentity, activeStandaloneBuyFilters, newQualityStudy, qualityRunSamples, type FishQualityStudy, type QualityRunOptions, type QualityProgress, type QualityGroup } from '@/lib/fish/quality';

export type AutomaticScreeningMatch = { record: PreEntryRecord; round: PreEntryRound };
type ScreeningLane = { controller?: AbortController; execution?: Promise<void>; timer?: ReturnType<typeof setTimeout> };

export function usePreEntryMonitor(owner: string | undefined, enabled: boolean, run: (options: QualityRunOptions) => Promise<void>, workspaceMode = false, isolatedWorkspace = false) {
  const [library, setLibrary] = useState<PreEntryLibrary>(emptyPreEntryLibrary);
  const [ready, setReady] = useState(false), [running, setRunning] = useState(false);
  const [automaticRunning, setAutomaticRunning] = useState(false);
  const [automaticError, setAutomaticError] = useState('');
  const [error, setError] = useState(''), [progress, setProgress] = useState<QualityProgress | null>(null);
  const [reload, setReload] = useState(0);
  const [preview, setPreview] = useState<PreEntryLibrary>();
  const [instantReady, setInstantReady] = useState(false);
  const [instantLoadError, setInstantLoadError] = useState('');
  const [missingCheckpoint, setMissingCheckpoint] = useState<string>();
  const [libraryOwner, setLibraryOwner] = useState(owner);
  const instantReadyRef = useRef(false);
  const current = useRef(library), runner = useRef(run);
  const unconfirmedAdmissions = useRef(new Map<string, PreEntryRound>());
  const lanes = useRef<{ manual: ScreeningLane; automatic: ScreeningLane }>({ manual: {}, automatic: {} });
  const epoch = useRef(0);
  const paperReads = useRef(new Set<AbortController>());
  const stopPaperReads = () => {
    for (const controller of paperReads.current) controller.abort(new DOMException('模拟准入已取消', 'AbortError'));
  };
  const persistence = useMemo(() => createPreEntryCheckpoint(async value => {
    if(isolatedWorkspace)return savePreEntryWorkspaceDraft(owner,value);
    if (!workspaceMode) return savePreEntryLibrary(owner,value);
    const draftIds = new Set(current.current.rounds.filter(round => round.workspaceDraft).map(round => round.id));
    const drafts = {version:1 as const,rounds:value.rounds.filter(round => draftIds.has(round.id)),records:value.records.filter(record => draftIds.has(record.roundId))};
    if (drafts.rounds.length || drafts.records.length) await savePreEntryWorkspaceDraft(owner,drafts);
    const saved = {...value,rounds:value.rounds.filter(round => !draftIds.has(round.id)),records:value.records.filter(record => !draftIds.has(record.roundId))};
    if (saved.rounds.length || saved.records.length || saved.settings || saved.settingsHistory || saved.directoryEdits || saved.tableClears) await savePreEntryLibrary(owner,saved);
  },true), [owner,workspaceMode,isolatedWorkspace]);
  const savingDraft = useRef(false);
  const [savingWorkspaceDraft,setSavingWorkspaceDraft] = useState(false);
  const tableClearLock=useRef(false);
  const readyRef = useRef(false); runner.current = run;
  const commit = useCallback((value: PreEntryLibrary) => { current.current = value; setLibrary(value); }, []);
  useEffect(() => {
    const generation = ++epoch.current;
    unconfirmedAdmissions.current.clear(); setMissingCheckpoint(undefined); setLibraryOwner(owner);
    readyRef.current = false; setReady(false); setRunning(false); setAutomaticRunning(false); setAutomaticError(''); setProgress(null); setError('');
    tableClearLock.current=false;savingDraft.current=false;setSavingWorkspaceDraft(false);commit(emptyPreEntryLibrary());
    setPreview(undefined); setInstantReady(false); setInstantLoadError(''); instantReadyRef.current = false;
    let reading = false, retryPositions: ReturnType<typeof setTimeout>;
    const restorePositions = async () => {
      if (isolatedWorkspace || !owner || !workspaceMode || typeof indexedDB === 'undefined' || reading || instantReadyRef.current || readyRef.current) return;
      reading = true; clearTimeout(retryPositions);
      try {
        const ids = await readActiveInstantRecordIds(owner);
        const active = await readOpenAdmissionCheckpoints(owner, ids);
        if (epoch.current !== generation || readyRef.current) return;
        if (active.records.length) commit(mergePreEntryLibraries(current.current, active));
        instantReadyRef.current = true; setInstantReady(true); setInstantLoadError('');
      } catch (cause) {
        if (epoch.current === generation && !readyRef.current) {
          setInstantLoadError(cause instanceof Error ? cause.message : '消化吸收持仓记录读取失败');
          retryPositions = setTimeout(restorePositions, 30_000);
        }
      } finally { reading = false; }
    };
    void restorePositions();
    window.addEventListener('focus', restorePositions);
    window.addEventListener('online', restorePositions);
    const flush = () => { if (readyRef.current) void persistence.save(current.current).catch(() => undefined); };
    window.addEventListener('pagehide', flush);
    return () => {
      for (const lane of Object.values(lanes.current)) {
        lane.controller?.abort();
        clearTimeout(lane.timer);
      }
      stopPaperReads();
      lanes.current = { manual: {}, automatic: {} };
      flush(); epoch.current = generation + 1; clearTimeout(retryPositions);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('focus', restorePositions);
      window.removeEventListener('online', restorePositions);
    };
  }, [owner, commit, persistence, workspaceMode,isolatedWorkspace]);

  useEffect(() => {
    if (!enabled) return;
    const generation = epoch.current;
    let active = true;
    const valid = () => active && epoch.current === generation;
    readyRef.current = false; setReady(false); setError('');
    const read=isolatedWorkspace?(task:()=>Promise<void>)=>task():(task:()=>Promise<void>)=>readFishLibrary(owner,'screening',task);
    void read(async () => {
      if (!valid()) return;
      if(isolatedWorkspace){
        const draft=await loadPreEntryWorkspaceDraft(owner)??emptyPreEntryLibrary();
        if(valid()){commit(draft);readyRef.current=true;setReady(true);}
        return;
      }
      const newLibrary = await loadPreEntryLibraryV6(owner, preview => {
        if (valid()) setPreview(preview);
      }, reload > 0);
      const v5 = await loadPreEntryLibraryV5(owner);
      const v4 = await loadPreEntryLibraryV4(owner);
      const v3 = await loadPreEntryLibraryV3(owner);
      const v2 = await loadPreEntryLibraryV2(owner);
      const legacy = await loadPreEntryLibrary(owner);
      const draft = workspaceMode ? await loadPreEntryWorkspaceDraft(owner) : undefined;
      const old = mergePreEntryLibraries(mergePreEntryLibraries(mergePreEntryLibraries(legacy ?? emptyPreEntryLibrary(), v2 ?? emptyPreEntryLibrary()), v3 ?? emptyPreEntryLibrary()), v4);
      if(v4.settings) old.settings=v4.settings;
      const oldV5=mergePreEntryLibraries(old,v5);if(v5.settings)oldV5.settings=v5.settings;
      const saved = mergePreEntryLibraries(oldV5,newLibrary);
      const published = new Set(saved.rounds.map(round => round.id));
      const drafts = draft && {...draft,rounds:draft.rounds.filter(round => !published.has(round.id)),records:draft.records.filter(record => !published.has(record.roundId))};
      const value = drafts ? mergePreEntryLibraries(saved,drafts) : saved;
      const cold=value.records.filter(r=>!r.processRef&&(r.exclusionProcess?.entries.length??0)>16);
      if(cold.length){const projected=await projectPreEntryBatch(owner,cold),byId=new Map(projected.map(r=>[r.id,r]));value.records=value.records.map(r=>byId.get(r.id)??r);}
      // Once v6 has its own settings, a still-open older page cannot replace
      // them merely by saving its older schema with a later timestamp.
      if (newLibrary.settings) value.settings = newLibrary.settings;
      if (!valid()) return;
      persistence.seed(drafts ? mergePreEntryLibraries(newLibrary,drafts) : newLibrary);
      // An interrupted page has no live task. Keep its frozen conditions and cursor for explicit resume.
      const at = Date.now();
      const recordedRounds = new Set<string>(), pendingRounds = new Set<string>();
      for (const record of value.records) {
        recordedRounds.add(record.roundId);
        if (preEntryRecordPending(record)) pendingRounds.add(record.roundId);
      }
      // Only interrupted history needs a synthetic pause. A live task owns its cursor.
      const live = current.current;
      const hotRounds = live.rounds.filter(isAutomaticPreEntryRound);
      const hotIds = new Set(hotRounds.map(round => round.id));
      const recovered = { ...value, rounds: value.rounds.map(r => {
        if (hotIds.has(r.id)) return r;
        if (r.state !== 'complete' && recordedRounds.has(r.id) && !pendingRounds.has(r.id)) {
          return { ...r, state: 'complete' as const, updatedAt: at };
        }
        return r.state === 'running' ? { ...r, state: 'paused' as const, updatedAt: at } : r;
      }),
        records: value.records.map(r => r.status === 'scanning' && !hotIds.has(r.roundId) ? { ...r, status: 'paused' as const, updatedAt: at } : r) };
      const combined = hotIds.size ? mergePreEntryLibraries(recovered, {
        version: 1, rounds: hotRounds, records: live.records.filter(record => hotIds.has(record.roundId)),
      }) : recovered;
      commit(combined); setMissingCheckpoint(undefined); setPreview(undefined); setInstantLoadError(''); readyRef.current = true; setReady(true);
      if (draft?.rounds.length) {
        const savedInV6 = new Set(newLibrary.rounds.filter(round => round.workspaceSaved).map(round => round.id));
        const duplicates = draft.rounds.filter(round => round.workspaceDraft && round.state === 'complete' && savedInV6.has(round.id)).map(round => round.id);
        if (duplicates.length) void discardPublishedWorkspaceDraft(owner,duplicates).catch(()=>undefined);
      }
    }).catch(reason => { if (valid()) setError(reason instanceof Error ? reason.message : '读取买前监测库失败'); });
    return () => { active = false; };
  }, [owner, enabled, reload, commit, persistence, workspaceMode,isolatedWorkspace]);

  // A tab can close after writing an opening job but before saving the parent receipt.
  // Restore only a durable job. A missing job never replays the old capture.
  useEffect(()=>{
    if(!owner || owner!==libraryOwner || !readyRef.current)return;
    let active=true;
    const recover=async()=>{
      for(const record of library.records.filter(r=>r.paperAdmission?.state==='unverified')){
        const round=library.rounds.find(r=>r.id===record.roundId);if(!round)continue;
        const input=instantPositionInput(paperRecord(record,record.paperAdmission!),round);
        if(!input)continue;
        const job=await readInstantCampaignJob(owner,input.id);
        const evidence=job?.input.paperAdmission;
        if(!active || evidence?.state!=='eligible' || job?.input.recordId!==input.recordId)continue;
        const latest=current.current.records.find(r=>r.id===record.id);
        if(latest?.paperAdmission?.state!=='unverified')continue;
        const restored={...latest,paperAdmission:evidence,updatedAt:Math.max(Date.now(),latest.updatedAt+1),detail:'已从模拟首仓回执恢复'};
        await savePreEntryLibrary(owner,{version:1,rounds:[round],records:[restored]},true);
        if(active)commit(mergePreEntryLibraries(current.current,{version:1,rounds:[],records:[restored]}));
      }
    };
    void recover().catch(()=>{ /* Local storage remains the owner of the saved opening. */ });
    return ()=>{active=false;};
  },[owner,libraryOwner,library,commit]);

  const persistAdmission = useCallback(async (record: PreEntryRecord, completed: PreEntryRound, reserve: boolean, onDeferredMatch?: (match: AutomaticScreeningMatch) => void) => {
    if (reserve && completed.instantTrading && owner) await ensureCaptureBlacklistReady(owner);
    const excluded = reserve && completed.instantTrading && owner && !accountCaptureAllows(owner, record.sample.source);
    if(!excluded && reserve && owner && completed.instantTrading && completed.instantMonitor?.paperExecution===PAPER_RECOVERY_V3 &&
       record.sample.source.seatBooks?.includes('paper')!==false){
      const admit=async()=>{
      const times=paperConfirmation(record,completed),source=record.sample.source, monitor=completed.instantMonitor;
      // Persist the ordinary live signal first. Its campaign id, anchor and frozen strategy remain unchanged.
      const live=!!completed.liveCapturedAt && !!completed.instantPosition?.balanceObservedAt && source.seatBooks?.includes('live')!==false && !liveSymbolOccupied(owner,source.symbol);
      const parent:PreEntryRecord={...record,status:'unmatched',matchedAt:undefined,liveOnlyMatchedAt:live?record.matchedAt:undefined,
        detail:'模拟盘正在复核入场',paperAdmission:{...times,state:'unverified'}};
      const previous=(await readAutomaticPreEntryCheckpoint(owner,completed.id))?.records.find(r=>r.id===record.id && r.paperAdmission);
      if(previous?.paperAdmission && previous.paperAdmission.state!=='unverified')return previous;
      const childInput=instantPositionInput(paperRecord(record,{...times,state:'unverified'}),completed);
      const readJob = () => childInput ? readInstantCampaignJob(owner, childInput.id) : undefined;
      const existing = await readJob();
      await savePreEntryLibrary(owner,{version:1,rounds:[completed],records:[parent]},true);
      if(live){
        const input=instantPositionInput(record,completed,'live');
        if(input) await rememberLiveOnly(owner,input.id,record.id);
      }
      const replace=(r:PreEntryRecord)=>commit({...current.current,rounds:current.current.rounds.map(x=>x.id===completed.id?completed:x),
        records:current.current.records.map(x=>x.id===r.id?r:x)});
      const generation=epoch.current;
      const active = () => epoch.current === generation;
      replace({...parent});

      const controller = new AbortController(), signal = controller.signal;
      paperReads.current.add(controller);
      const startedAt = Date.now();
      const timeout = new DOMException('模拟入场证据核验超时（30 秒）', 'TimeoutError');
      const timer = setTimeout(() => controller.abort(timeout), PAPER_ENTRY_VERIFICATION_MS);
      const retryUntil = paperAdmissionDeadline(times.capturedAt, startedAt);
      const expired = new DOMException('模拟首仓已超过首次捕获后的 3 分钟有效期', 'TimeoutError');
      const trace: PaperAdmissionVerification = { firstAttemptAt:startedAt, lastAttemptAt:startedAt, attempts:0 };
      const stop = () => { clearTimeout(timer); paperReads.current.delete(controller); };
      const skipped = (reason: string): PaperAdmissionEvidence => ({...times,state:'unavailable',reason});
      const prepare = async (resuming: boolean): Promise<PaperAdmissionEvidence> => {
        const prior = resuming ? await readJob() : existing;
        if (prior) {
          const receipt = prior.input.paperAdmission;
          return prior.input.recordId === childInput?.recordId && receipt?.state === 'eligible'
            ? receipt : skipped('已有模拟准入或仓位记录，等待核对');
        }
        const check = () => {
          if (!active()) throw new DOMException('模拟准入已中断', 'AbortError');
          if (signal.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
          if (Date.now() >= retryUntil) throw retryUntil === startedAt + PAPER_ENTRY_VERIFICATION_MS ? timeout : expired;
        };
        check();
        if (resuming && !accountCaptureAllows(owner,source)) return skipped('捕捞黑名单检查未通过，跳过开仓');
        const hours=cooldownHours(monitor.paperLossCooldown);
        if (hours && await paperLossBlocked(owner,source,times.capturedAt,signal,hours))
          return skipped(`同币亏损冷却 ${hours} 小时，跳过开仓`);
        check();
        const sample = {...record.sample,paperAdmissionCheckAt:times.confirmedAt};
        const size = paperSize(completed.instantPosition,monitor.plan?.paperGap);
        const verified = await assessPaperAdmission(record,completed,
          (through,prior)=>readPageInstantMonitor(sample,monitor,record.matchedAt!,through,signal,prior,times.confirmedAt,size),
          after=>readPaperAdmissionTrade(source,after,signal,()=>{ trace.lastQuoteRequestAt = Date.now(); }));
        check();
        if (verified.state !== 'eligible') return verified;
        const additionPolicy=newPaperAdditionPolicy(monitor);
        const memoryExit=newPaperMemoryExit(monitor);
        const evidence=memoryExit ? {...verified,memoryExit,...(monitor?.plan?.paperGap?.minuteExitPct===15?{roll60:true as const}:{}),...(additionPolicy?{additionPolicy}:{})} : verified;
        const child = paperRecord(record,evidence);
        const checkPaperReserve = () => {
          check();
          if (!accountCaptureAllows(owner,source)) throw Error('捕捞黑名单检查未通过，跳过开仓');
          if (resuming && !paperAdmissionIdle()) throw new FishIdlePreempted('waiting');
        };
        const waitForPaperIdle = async () => {
          for (;;) {
            try { checkPaperReserve(); return; }
            catch (error) {
              if (!(error instanceof FishIdlePreempted)) throw error;
              trace.preemption = {at:Date.now(),phase:error.phase};
              await fishDelay(Math.min(500,Math.max(0,retryUntil-Date.now())),signal);
            }
          }
        };
        const result = await reserveInstantAdmission(owner,child,paperRound(completed),checkPaperReserve,resuming ? waitForPaperIdle : undefined);
        if (result === true) return evidence;
        if (result === 'paper-full') trace.outcome = 'seat-full';
        return {...evidence, state:'unavailable', reason:result==='paper-full' ? '模拟盘名额已满' : '模拟同币占用或本次未获准开仓'};
      };
      const attempt = async (resuming: boolean): Promise<PaperAdmissionEvidence | undefined> => {
        trace.lastAttemptAt = Date.now();
        trace.attempts++;
        try { return await prepare(resuming); }
        catch (cause) {
          const error = signal.aborted && !(cause instanceof PaperSeatReleaseUnconfirmed) ? signal.reason : cause;
          if (error instanceof FishIdlePreempted) {
            trace.preemption = {at:Date.now(),phase:error.phase};
            if (active() && Date.now() < retryUntil) return;
          }
          const prior = (await readJob())?.input.paperAdmission;
          if (prior?.state === 'eligible') return prior;
          trace.outcome = error === timeout ? 'timeout' : error instanceof FishIdlePreempted ? 'expired'
            : error instanceof DOMException && error.name === 'AbortError' ? 'cancelled'
            : error instanceof DOMException && error.name === 'TimeoutError' ? 'expired' : 'unavailable';
          const message = error === expired && !resuming ? expired.message
            : trace.outcome === 'expired' ? '消化吸收抢占后，模拟首仓续核已逾期'
            : error instanceof DOMException || error instanceof Error ? error.message : '模拟入场证据不可核验';
          return skipped(message);
        }
      };
      const saveResult = async (evidence?: PaperAdmissionEvidence, reason?: string) => {
        const finished = evidence || reason;
        const verification: PaperAdmissionVerification = finished ? {...trace, finishedAt:Date.now(),
          outcome:trace.outcome ?? (evidence?.state === 'unavailable' ? 'unavailable' : 'verified')} : {...trace,retryUntil};
        const receipt = {...(evidence ?? (reason ? skipped(reason) : {...times,state:'unverified' as const})), verification};
        const detail = receipt.state==='eligible' ? '模拟盘已准入' : receipt.state==='unverified' ? '消化吸收优先，模拟首仓等待续核'
          : '跳过自动模拟首仓 · '+(receipt.reason??'迟准入');
        const final:PreEntryRecord = {...parent,paperAdmission:receipt,detail,updatedAt:Math.max(Date.now(),parent.updatedAt+1)};
        if (active()) await savePreEntryLibrary(owner,{version:1,rounds:[completed],records:[final]},true);
        return final;
      };

      let deferred = false;
      try {
        const result = await attempt(false);
        if (result) return await saveResult(result);
        const pending = await saveResult();
        const resume = async () => {
          try {
            let result: PaperAdmissionEvidence | undefined;
            while (active() && !signal.aborted && Date.now() < retryUntil) {
              await fishDelay(Math.min(500,Math.max(0,retryUntil-Date.now())),signal).catch(()=>undefined);
              if (!active() || signal.aborted || Date.now() >= retryUntil) break;
              if (!paperAdmissionIdle()) continue;
              result = await withLock(async () => {
                if (!active() || signal.aborted || Date.now() >= retryUntil) return;
                const latest = (await readAutomaticPreEntryCheckpoint(owner,completed.id))?.records.find(r=>r.id===record.id);
                if (latest?.paperAdmission && latest.paperAdmission.state!=='unverified') return latest.paperAdmission;
                return attempt(true);
              }, signal);
              if (result) break;
            }
            if (!active()) return;
            if (!result) trace.outcome = signal.aborted && signal.reason !== timeout ? 'cancelled' : 'expired';
            const final = await saveResult(result, result ? undefined : trace.outcome === 'cancelled'
              ? '模拟准入已取消' : '消化吸收抢占后，模拟首仓续核已逾期');
            if (!active()) return;
            replace(final);
            if (final.paperAdmission?.state==='eligible') onDeferredMatch?.({record:paperRecord(final,final.paperAdmission),round:paperRound(completed)});
          } catch (cause) {
            if (!active()) return;
            trace.outcome = signal.aborted ? 'cancelled' : 'unavailable';
            const final = await saveResult(undefined,cause instanceof Error ? cause.message : '模拟入场续核失败');
            if (active()) replace(final);
          } finally { stop(); }
        };
        deferred = true;
        void resume().catch(() => { /* The saved unverified receipt is never replayed after storage failure. */ });
        return pending;
      } finally { if (!deferred) stop(); }
      };
      const withLock = <T,>(run: () => Promise<T>, signal?: AbortSignal) => navigator.locks
        ? navigator.locks.request('veil-paper-admission:'+owner+':'+record.id,signal ? {signal} : {},run)
        : run();
      return withLock(admit);
    }
    const decision = !excluded && reserve && completed.instantTrading && owner ? await reserveInstantAdmission(owner,record,completed) : true;
    const occupied = decision === false;
    const result = decision === 'paper-full' || decision === 'live-only' ? {...record,status:'unmatched' as const,liveOnlyMatchedAt:record.matchedAt,matchedAt:undefined,detail:decision==='paper-full' ? '模拟盘：持仓已满，跳过自动开仓' : '本次仅核对实盘开仓资格'} : occupied || excluded
      ? { ...record, status: 'unmatched' as const, matchedAt: undefined, detail: excluded ? '捕捞黑名单检查未通过，跳过开仓' : '该标的已有持仓，本次信号跳过开仓' } : record;
    await savePreEntryLibrary(owner, { version: 1, rounds: [completed], records: [result] }, true);
    if(owner && result.liveOnlyMatchedAt && completed.instantPosition?.balanceObservedAt && record.sample.source.seatBooks?.includes('live')!==false) {
      const input=instantPositionInput(record,completed,'live');
      if(input) await rememberLiveOnly(owner,input.id,record.id);
    }
    return result;
  }, [owner]);

  const execute = useCallback(async (round: PreEntryRound, study: FishQualityStudy, onMatch?: (match: AutomaticScreeningMatch) => void) => {
    const automatic = isAutomaticPreEntryRound(round);
    const lane = automatic ? lanes.current.automatic : lanes.current.manual;
    const reportError = automatic ? setAutomaticError : setError;
    if (!(readyRef.current || round.instantTrading && instantReadyRef.current) || lane.controller || !automatic && (tableClearLock.current || savingDraft.current)) return;
    const generation = epoch.current, aborter = new AbortController(); lane.controller = aborter;
    let finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; }); lane.execution = finished;
    let lastRecordPaint = 0, lastProgressPaint = 0;
    const live = () => epoch.current === generation;
    const saveSnapshot = (snapshot: PreEntryLibrary) => automatic
      ? savePreEntryLibrary(owner, { version: 1, rounds: snapshot.rounds.filter(r => r.id === round.id), records: snapshot.records.filter(r => r.roundId === round.id) }, true)
      : persistence.save(snapshot);
    // Release completed histories after durability without making the email wait for archive projection.
    const projectCompleted = async (records: PreEntryRecord[]) => {
      if (!live()) return;
      const currentRows = new Map(current.current.records.map(record => [record.id, record]));
      const cold = records.filter(record => !preEntryRecordPending(record) && !record.processRef
        && (record.exclusionProcess?.entries.length ?? 0) > 16 && currentRows.get(record.id) === record);
      if (!cold.length) return;
      const projected = await projectPreEntryBatch(owner, cold);
      const byId = new Map(cold.map((record, index) => [record.id, { before: record, after: projected[index] }]));
      if (live()) {
        persistence.project(cold, projected);
        commit({ ...current.current, records: current.current.records.map(record => {
          const projection = byId.get(record.id);
          return projection?.before === record ? projection.after : record;
        }) });
      }
    };
    let matchCheckpoint: Promise<boolean> | undefined, admittedRound: PreEntryRound | undefined;
    const checkpointMatch = (record: PreEntryRecord, completed: PreEntryRound): Promise<boolean> => (async () => {
      completed = unconfirmedAdmissions.current.get(completed.id) ?? completed;
      if (completed.instantPosition && (completed.liveCapturedAt || completed.instantPosition.adaptiveMargin || record.sample.source.a45) && owner) {
        let instantPosition = completed.liveCapturedAt && !record.sample.source.a45
          ? freezeAdmissionBudget(owner, completed.instantPosition, record.sample.source.instantCapture?.liveBalanceIssue) : completed.instantPosition;
        if (record.sample.source.a45 || instantPosition.adaptiveMargin && !instantPosition.marginDecision)
          instantPosition = await freezeAdmissionMargin(owner, instantPosition, record.matchedAt, record.sample.source.a45);
        if (!live() || aborter.signal.aborted) return false;
        completed = { ...completed, instantPosition };
        admittedRound = completed;
        unconfirmedAdmissions.current.set(completed.id, completed);
      }
      const saved = await persistAdmission(record, completed, true, onMatch);
      if (live()) {
        commit({ ...current.current, rounds: current.current.rounds.map(r => r.id === completed.id ? completed : r),
          records: current.current.records.map(r => r.id === record.id ? saved : r) });
        unconfirmedAdmissions.current.delete(completed.id);
        setAutomaticError('');
        if (saved.status === 'matched') onMatch?.({ record: saved, round: completed });
              else if(saved.paperAdmission?.state==='eligible') onMatch?.({record:paperRecord(saved,saved.paperAdmission),round:paperRound(completed)});
      }
      void projectCompleted([saved]).catch(() => undefined);
      return true;
    })().catch(() => false);
    const save = async () => {
      try {
        const snapshot = current.current;
        await saveSnapshot(snapshot);
        if (automatic) {
          void projectCompleted(snapshot.records.filter(record => record.roundId === round.id)).catch(() => undefined);
        } else await projectCompleted(snapshot.records);
      } catch (reason) {
        if (live()) reportError(reason instanceof Error ? reason.message : '保存失败，请保留页面并重试');
      }
    };
    const scheduleSave = () => {
      if (lane.timer) return;
      const handle = setTimeout(() => {
        const snapshot = current.current;
        if (!live()) { if (lane.timer === handle) lane.timer = undefined; return; }
        // Keep the timer occupied until storage settles. Slow disks cannot
        // accumulate a queue of copies; the next checkpoint uses the latest data.
        void save().finally(() => {
          if (lane.timer !== handle) return;
          lane.timer = undefined;
          if (live() && lane.controller === aborter && current.current !== snapshot && !matchCheckpoint) scheduleSave();
        });
      }, 1500);
      lane.timer = handle;
    };
    const accept = (record: PreEntryRecord) => {
      if (!live()) return;
      let instantPosition = round.instantPosition;
      if (round.instantTrading && owner && record.status === 'matched' && !matchCheckpoint) {
        try { instantPosition ??= readInstantPositionSettings(owner, record.sample.source.a45?.version ?? false); } catch { /* Invalid settings cannot size a new trade. */ }
        if (!instantPosition) record = { ...record, status: 'unmatched', matchedAt: undefined, detail: '入选时仓位设置不可用，本次未开仓' };
      }
      const previous = automatic ? current.current.records.find(r => r.id === record.id) : undefined;
      if (previous && record.updatedAt <= previous.updatedAt) record = { ...record, updatedAt: previous.updatedAt + 1 };
      const next = { ...current.current, records: current.current.records.map(r => r.id === record.id ? record : r) };
      current.current = next;
      // Fast local archives must not redraw the whole combination table every scanned minute.
      if (record.status !== 'scanning' || performance.now() - lastRecordPaint >= 150) {
        lastRecordPaint = performance.now(); setLibrary(next);
      }
      if (automatic && record.status === 'matched' && !matchCheckpoint) {
        clearTimeout(lane.timer); lane.timer = undefined;
        const instantMonitor = round.instantMonitor ?? (round.instantTrading && owner ? readInstantMonitorSettings(owner) : undefined);
        const capture = record.sample.source.instantCapture;
        admittedRound = { ...round,
          ...(capture && capture.at === round.liveCapturedAt ? { liveConfirmedAt: round.liveConfirmedAt ?? Date.now() } : {}), ...(instantPosition ? { instantPosition } : {}), ...(instantMonitor ? { instantMonitor: structuredClone(instantMonitor) } : {}),
          state: 'complete', updatedAt: record.updatedAt };
        unconfirmedAdmissions.current.set(round.id, admittedRound);
        matchCheckpoint = checkpointMatch(record, admittedRound);
      } else if (!matchCheckpoint) scheduleSave();
    };
    if (automatic) { setAutomaticRunning(true); setAutomaticError(''); }
    else { setRunning(true); setProgress(null); setError(''); }
    commit({ ...current.current, rounds: current.current.rounds.map(r => r.id === round.id ? { ...r, state: 'running', updatedAt: Date.now() } : r) });
    try {
      // Save the frozen batch before executing it. Storage failure must not create an unrecorded run.
      await saveSnapshot(current.current);
      if (!live() || aborter.signal.aborted) return;
      if (round.instantTrading && round.directAdmission) {
        const record = current.current.records.find(row => row.roundId === round.id);
        if (!record) throw Error('直接入选的原始信号缺失');
        accept({ ...record, status:'matched', matchedAt:record.startTime, entryTimeBasis:'signal',
          updatedAt:Date.now(), detail:'未启用买前筛选，按原信号时点直接入选' });
        return;
      }
      await runner.current({ study, signal: aborter.signal, task: 'pre-entry',
        preEntry: { round, records: current.current.records.filter(r => r.roundId === round.id), onRecord: accept },
        onProgress: p => { if (!automatic && live() && (p.done === p.total || performance.now() - lastProgressPaint >= 150)) {
          lastProgressPaint = performance.now(); setProgress(p);
        } }, onResult: () => undefined });
    } catch (reason) { if (live() && !aborter.signal.aborted) reportError(reason instanceof Error ? reason.message : '买前监测失败'); }
    finally {
      if (live()) {
        clearTimeout(lane.timer); lane.timer = undefined;
        const records = current.current.records.filter(r => r.roundId === round.id);
        const matched = automatic ? records.find(record => record.status === 'matched') : undefined;
        const pending = records.some(preEntryRecordPending);
        const ended: PreEntryRound = admittedRound ?? { ...round, state: matched ? 'complete' : aborter.signal.aborted || pending ? 'paused' : 'complete',
          updatedAt: matched?.updatedAt ?? Date.now() };
        if (!matched) {
          commit({ ...current.current, rounds: current.current.rounds.map(r => r.id === round.id ? ended : r) });
          if (!automatic) setProgress({ done: records.filter(r => !preEntryRecordPending(r)).length, total: records.length, current: '' });
          await save();
        } else if (!(await matchCheckpoint) && !await checkpointMatch(matched, ended) && live()) {
          setAutomaticError('入选结果尚未保存，将自动重试');
        }
        if (live()) {
          if (automatic) setAutomaticRunning(false);
          else setRunning(false);
        }
      }
      if (lane.controller === aborter) lane.controller = undefined;
      if (lane.execution === finished) lane.execution = undefined;
      finish();
    }
  }, [commit, persistence, owner, persistAdmission]);
  type ManualScreeningStudy = FishQualityStudy & {screeningTime?:{basis:QualityMonitorTimeBasis;times:NonNullable<FishQualityStudy['staticTimeByEntry']>;skipped:number}};
  const start = useCallback(async (study: ManualScreeningStudy, hours: number, automaticId?: string, recover = false, onMatch?: (match: AutomaticScreeningMatch) => void, automaticSettings?: PreEntrySettings, instantTrading?: true, liveCapturedAt?: number, liveClaimedAt?: number) => {
    const settings = automaticSettings ?? current.current.settings;
    const lane = automaticId ? lanes.current.automatic : lanes.current.manual;
    const reportError = automaticId ? setAutomaticError : setError;
    const canStart = () => readyRef.current || !!(automaticId && instantTrading && instantReadyRef.current);
    if (!canStart() || lane.controller || !automaticId && (tableClearLock.current || savingDraft.current)) return;
    if (automaticId) {
      if (owner && (recover || !readyRef.current)) {
        const generation = epoch.current;
        let saved: PreEntryLibrary | undefined;
        try { saved = await readAutomaticPreEntryCheckpoint(owner, automaticId, !readyRef.current); }
        catch (cause) {
          if (epoch.current === generation) {
            setMissingCheckpoint(automaticId);
            setAutomaticError(cause instanceof Error ? cause.message : '自动筛选进度读取失败');
          }
          return;
        }
        if (generation !== epoch.current || !canStart() || lane.controller) return;
        if (saved && !readyRef.current) {
          const original = saved.records[0]?.sample?.source, queued = qualityRunSamples(study)[0]?.source;
          if (!saved.rounds[0]?.instantTrading || !original || !queued || signalDedupKey(original) !== signalDedupKey(queued)) {
            setMissingCheckpoint(automaticId); return;
          }
        }
        if (saved) {
          commit(mergePreEntryLibraries(current.current, saved));
          setMissingCheckpoint(previous => previous === automaticId ? undefined : previous);
        }
        if (!saved && recover && !readyRef.current && !current.current.rounds.some(round => round.id === automaticId)) {
          setMissingCheckpoint(automaticId); return;
        }
      }
      const existing = current.current.rounds.find(round => round.id === automaticId);
      if (existing) {
        const record = current.current.records.find(record => record.roundId === automaticId);
        if (record && (preEntryRecordPending(record) || record.status === 'error')) {
          await execute(existing, newQualityStudy(study.startedAt), onMatch);
        } else if (record?.status === 'matched' && onMatch) {
          const generation = epoch.current;
          try {
            const frozen = unconfirmedAdmissions.current.get(existing.id) ?? existing;
            const pendingAdmission = existing.state !== 'complete' || unconfirmedAdmissions.current.has(existing.id);
            let completed: PreEntryRound = { ...frozen,
              state: 'complete', updatedAt: Math.max(existing.updatedAt, record.updatedAt) };
            if (pendingAdmission && owner && completed.instantTrading) {
              const position = completed.instantPosition ?? readInstantPositionSettings(owner, record.sample.source.a45?.version ?? false);
              if (!position) throw Error('仓位设置不可用，等待恢复后核对入选');
              let instantPosition = completed.liveCapturedAt && !record.sample.source.a45
                ? freezeAdmissionBudget(owner, position, record.sample.source.instantCapture?.liveBalanceIssue) : position;
              if (record.sample.source.a45 || instantPosition.adaptiveMargin && !instantPosition.marginDecision)
                instantPosition = await freezeAdmissionMargin(owner, instantPosition, record.matchedAt, record.sample.source.a45);
              if (generation !== epoch.current) return;
              completed = { ...completed, instantPosition };
              unconfirmedAdmissions.current.set(existing.id, completed);
            }
            const saved = await persistAdmission(record, completed, pendingAdmission, onMatch);
            if (generation === epoch.current) {
              commit({ ...current.current, rounds: current.current.rounds.map(r => r.id === completed.id ? completed : r),
                records: current.current.records.map(r => r.id === record.id ? saved : r) });
              unconfirmedAdmissions.current.delete(completed.id);
              setAutomaticError('');
              if (saved.status === 'matched') onMatch({ record: saved, round: completed });
              else if(saved.paperAdmission?.state==='eligible') onMatch({record:paperRecord(saved,saved.paperAdmission),round:paperRound(completed)});
            }
          } catch (reason) {
            if (generation === epoch.current) setAutomaticError(reason instanceof Error ? reason.message : '入选结果尚未保存');
          }
        }
        return;
      }
      if (instantTrading && automaticSettings?.screeningEnabled === false) {
        const samples = qualityRunSamples(study);
        const sample = samples[0];
        const at = Date.now(), startTime = sample && qualitySignalTime(sample.source);
        if (samples.length !== 1 || !Number.isSafeInteger(startTime) || startTime <= 0 || startTime > at) {
          reportError('直接入选需要有效的原信号时间'); return;
        }
        const round: PreEntryRound = {id:automaticId, instantTrading, instantSeatVersion:1, liveCapturedAt, liveClaimedAt, directAdmission:true,
          startedAt:at, updatedAt:at, filters:[], hours:0, state:'running'};
        const record: PreEntryRecord = {id:automaticId + ':0:' + DIRECT_ADMISSION_RECORD, roundId:automaticId,
          sample:structuredClone(sample), startTime, cursor:startTime, status:'queued', readings:[], updatedAt:at};
        commit(mergePreEntryLibraries(current.current, {version:1, rounds:[round], records:[record]}));
        await execute(round, newQualityStudy(study.startedAt), onMatch);
        return;
      }
      if (!settings?.plans.length) return;
    }
    // Only legacy research may fall back to a static filter. An independently
    // configured workspace always starts from its own saved screening plan.
    const legacyFilters = !settings && !workspaceMode ? activeStandaloneBuyFilters({ ...study, turingStaticSettings: undefined }) : [];
    const samples = qualityRunSamples(study);
    let plans = settings?.plans ?? (legacyFilters.length ? [{id:'entry-original',label:'买入方案 1',metric:legacyFilters[0].metric,snapshot:legacyFilters[0].snapshot,rule:{metric:legacyFilters[0].metric,direction:legacyFilters[0].direction,threshold:legacyFilters[0].threshold},execution:'intrabar-1m' as const,buyFilters:legacyFilters.slice(1)}] : []);
    const chosen=selectedPreEntryPlan(plans);
    if(plans.length>1&&(automaticId||plans.some(p=>!!p.preEntryThreeStage))){if(!chosen){reportError('请在条件设置中选择并保存唯一的筛选方案');return;}plans=[chosen];}
    let filters;
    const threeStage=plans.some(p=>!!p.preEntryThreeStage);
    try {
      if(threeStage&&plans.some(p=>!p.preEntryThreeStage))throw Error('三阶方案与旧版方案须分别运行，不能混用版本');
      plans.forEach(p=>{if(p.preEntryThreeStage)validatePreEntryThreeStage(p.preEntryThreeStage);else validatePreEntryConditions(p.preEntryConditions);if(planVersionChanges(p).length)throw Error(`「${p.label}」的冻结版本已变化，请保留旧方案并另存新副本`);});
      filters = threeStage ? [] : plans.flatMap(preEntryPlanFilters);
    } catch (cause) { reportError(cause instanceof Error ? cause.message : '筛选条件无效'); return; }
    if (!plans.length || !threeStage&&!filters.length || !samples.length) { reportError('请设置筛选条件，并勾选要监测的信号'); return; }
    if (!Number.isFinite(hours) || hours < 0 || hours > 8784) { reportError('监测时长须为 0～8784 小时'); return; }
    const at = Date.now(), id = automaticId ?? `pre-entry-${crypto.randomUUID()}`;
    const round: PreEntryRound = { id, ...(study.screeningTime?{timeBasis:study.screeningTime.basis,skippedTimeRows:study.screeningTime.skipped}:{}), startedAt: at, updatedAt: at, filters: structuredClone(filters), hours, state: 'running', engine: threeStage?(plans.some(p=>p.preEntryThreeStage?.version===PRE_ENTRY_THREE_STAGE_VERSION)?PRE_ENTRY_THREE_STAGE_VERSION:plans[0].preEntryThreeStage!.version):PRE_ENTRY_CONDITIONS_VERSION, plans: structuredClone(plans.map(freezeQualityPlan)), ...(automaticId ? instantTrading ? { instantTrading, instantSeatVersion:1 as const, liveCapturedAt, liveClaimedAt } : { automatic: true } : workspaceMode ? {workspaceDraft:true as const} : {}) };
    const records: PreEntryRecord[] = samples.flatMap((sample, i) => plans.map(plan => {
      const startTime = study.screeningTime ? (study.screeningTime.times[qualitySourceIdentity(sample.source,sample.enteredAt)]
        ?? study.screeningTime.times[qualityEntryIdentity(sample.source,sample.enteredAt)])!.at!
        : usesSignalTimeGate(round.engine) ? qualitySignalTime(sample.source) : sample.enteredAt ?? sample.source.timeMs;
      return { id: `${id}:${i}:${plan.id}`, roundId: id, planId: plan.id, sample: structuredClone(sample),
        status: 'queued' as const, ...(study.screeningTime?{timeBasis:study.screeningTime.basis}:{}), startTime, cursor: startTime, readings: [], updatedAt: at };
    }));
    const base=!automaticId&&current.current.settings&&current.current.settings.plans.length>plans.length?archivePreEntrySettings(current.current,{...current.current.settings,plans:structuredClone(plans),updatedAt:at}):current.current;
    commit({...mergePreEntryLibraries(base, { version: 1, rounds: [round], records }), settings: automaticId ? base.settings : base.settings ?? {updatedAt:at,plans:structuredClone(plans.map(freezeQualityPlan)),hours}});
    // The screening engine reads its frozen round and records, never the research history.
    // Do not duplicate hundreds of MB of unrelated results when starting a task.
    await execute(round, newQualityStudy(study.startedAt), onMatch);
  }, [execute, commit, owner, workspaceMode, persistAdmission]);
  const resume = useCallback(async (roundId: string, study: FishQualityStudy) => {
    const round = current.current.rounds.find(r => r.id === roundId);
    if (round) await execute(round, newQualityStudy(study.startedAt));
  }, [execute]);
  const restartRequest=useRef(0);
  const restart = useCallback(async (study: ManualScreeningStudy, hours: number, prepare?:()=>Promise<ManualScreeningStudy>) => {
    const generation=epoch.current, request=++restartRequest.current;
    if (prepare) {
      try { study=await prepare(); }
      catch(cause) { if(generation===epoch.current && request===restartRequest.current) setError(cause instanceof Error?cause.message:'读取筛选起点失败'); return; }
    }
    if (generation!==epoch.current || request!==restartRequest.current) return;
    const pending = lanes.current.manual.execution;
    lanes.current.manual.controller?.abort();
    await pending;
    if (epoch.current === generation && request===restartRequest.current) await start(study, hours);
  }, [start]);
  const configure = useCallback((plans: QualityGroup[], hours: number) => {
    if (!readyRef.current) throw Error('入选库尚未恢复完成');
    if (!Number.isFinite(hours) || hours < 0 || hours > 8784) throw Error('筛选时长须为 0～8784 小时');
    if(plans.some(p=>!!p.preEntryThreeStage)&&plans.some(p=>!p.preEntryThreeStage))throw Error('三阶方案与旧版方案须分别保存');
    plans.forEach(p=>{if(p.preEntryThreeStage)validatePreEntryThreeStage(p.preEntryThreeStage);else{preEntryPlanFilters(p);validatePreEntryConditions(p.preEntryConditions);}});
    const settings={plans: structuredClone(freezeSavedPlans(current.current.settings?.plans,plans)), hours, updatedAt:Date.now()};
    const versions=(plans:QualityGroup[]|undefined)=>[...new Set(plans?.map(p=>p.preEntryThreeStage?.version??'legacy'))].sort().join(',');
    const changedVersion=versions(current.current.settings?.plans)!==versions(plans);
    const removedPlans=current.current.settings?.plans.some(old=>!plans.some(p=>p.id===old.id));
    const next = changedVersion||removedPlans?archivePreEntrySettings(current.current,settings):{...current.current,settings};
    commit(next);
    void persistence.save(next).catch(reason=>setError(reason instanceof Error?reason.message:'保存买入方案失败'));
  }, [commit,persistence]);
  const useSavedSettings=useCallback((id:string)=>{
    if(!readyRef.current)throw Error('入选库尚未恢复完成');
    const saved=current.current.settingsHistory?.find(s=>s.id===id);
    if(!saved)throw Error('未找到已存筛选方案集');
    const next=archivePreEntrySettings(current.current,{plans:structuredClone(saved.plans),hours:saved.hours,updatedAt:Date.now()});
    commit(next);void persistence.save(next).catch(reason=>setError(reason instanceof Error?reason.message:'保存方案集选择失败'));
  },[commit,persistence]);
  const clearTableResults=useCallback(async(extraRecords:readonly Pick<PreEntryRecord,'id'|'updatedAt'>[]=[])=>{
    if(!readyRef.current||tableClearLock.current)return false;
    const generation=epoch.current;tableClearLock.current=true;
    const manual = lanes.current.manual;
    manual.controller?.abort();
    await manual.execution;
    if(epoch.current!==generation)return false;
    const automaticIds = new Set(current.current.rounds.filter(isAutomaticPreEntryRound).map(round => round.id));
    const records=[...current.current.records.filter(record => !automaticIds.has(record.roundId)),...extraRecords];
    const at=records.reduce((at,r)=>Math.max(at,r.updatedAt+1,current.current.tableClears?.[r.id]??0),Date.now());
    const marks=Object.fromEntries(records.map(r=>[r.id,at]));
    try{await savePreEntryTableClears(owner,marks);if(epoch.current!==generation)return false;commit(withPreEntryTableClears(current.current,marks));setProgress(null);setError('');return true;}
    catch(reason){if(epoch.current===generation)setError(reason instanceof Error?reason.message:'清除动态筛选结果未保存');return false;}
    finally{if(epoch.current===generation)tableClearLock.current=false;}
  },[commit,owner]);
  const importLibrary=useCallback(async(value:PreEntryLibrary)=>{
    if (!readyRef.current || Object.values(lanes.current).some(lane => lane.controller)) return false;
    const generation=epoch.current;
    // Imported process records are historical; no task is started or resumed.
    const historical={...value,settings:undefined,rounds:value.rounds.map(r=>r.state==='running'?{...r,state:'paused' as const}:r),records:value.records.map(r=>r.status==='scanning'?{...r,status:'paused' as const}:r)};
    const next={...mergePreEntryLibraries(current.current,historical),settings:current.current.settings};
    try{await persistence.save(next);if(epoch.current!==generation)return false;commit({...mergePreEntryLibraries(current.current,next),settings:current.current.settings});return true;}catch{return false;}
  },[commit,persistence]);
  const displayLibrary = useMemo(() => preview ? mergePreEntryLibraries(preview, library) : library, [preview, library]);
  const savedLibrary = useMemo(() => {
    const draftIds = new Set(displayLibrary.rounds.filter(round => round.workspaceDraft).map(round => round.id));
    return !draftIds.size ? displayLibrary : {...displayLibrary,rounds:displayLibrary.rounds.filter(round => !draftIds.has(round.id)),records:displayLibrary.records.filter(record => !draftIds.has(record.roundId))};
  },[displayLibrary]);
  const saveWorkspaceScreening = useCallback(async () => {
    if (!readyRef.current || savingDraft.current) return false;
    const completed = current.current.rounds.filter(round => round.workspaceDraft && round.state === 'complete');
    if (!completed.length) return false;
    const generation = epoch.current;
    const rounds = completed.map(({workspaceDraft,...round}) => ({...round,workspaceSaved:true as const,updatedAt:Math.max(Date.now(),round.updatedAt+1)}));
    const ids = new Set(rounds.map(round => round.id));
    const records = current.current.records.filter(record => ids.has(record.roundId));
    savingDraft.current = true;setSavingWorkspaceDraft(true);setError('');
    try {
      await savePreEntryLibrary(owner,{version:1,rounds,records});
      void discardPublishedWorkspaceDraft(owner,[...ids]).catch(()=>undefined);
      if (generation !== epoch.current) return false;
      commit({...current.current,rounds:current.current.rounds.map(round => rounds.find(saved => saved.id === round.id) ?? round)});
      return true;
    } catch (cause) {
      if (generation === epoch.current) setError(cause instanceof Error ? cause.message : '保存筛选结果失败');
      return false;
    } finally {
      if (generation === epoch.current) {savingDraft.current=false;setSavingWorkspaceDraft(false);}
    }
  },[commit,owner]);
  const sameOwner = libraryOwner === owner;
  return { library: sameOwner ? displayLibrary : emptyPreEntryLibrary(), automaticLibrary: sameOwner ? library : emptyPreEntryLibrary(),
    instantReady: sameOwner && (instantReady || ready), instantLoadError, missingCheckpoint,
    savedLibrary: sameOwner ? savedLibrary : emptyPreEntryLibrary(), saveWorkspaceScreening, savingWorkspaceDraft, ready: sameOwner && ready, running, automaticRunning, automaticError, error, progress, start, resume, restart, configure, useSavedSettings,importLibrary,clearTableResults,
    startAutomatic: (id: string, study: FishQualityStudy, recover: boolean, onMatch?: (match: AutomaticScreeningMatch) => void, settings?: PreEntrySettings, instantTrading?: true, liveCapturedAt?: number, liveClaimedAt?: number) =>
      start(study, newPreEntryHours((settings ?? current.current.settings)?.hours), id, recover, onMatch, settings, instantTrading, liveCapturedAt, liveClaimedAt),
    pauseAutomatic: () => { lanes.current.automatic.controller?.abort(); stopPaperReads(); },
    pause: () => lanes.current.manual.controller?.abort(), retry: () => setReload(n => n + 1) };
}
