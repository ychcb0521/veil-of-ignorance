import {freezeQualityPlan,planVersionChanges} from '@/lib/fish/qualityPlanVersions';
import {return373Reader} from '@/lib/fish/paperEquityLedger';
import {readPaperAdditionReserves} from '@/lib/fish/paperAdditionReserves';
import {binanceSymbolFilters} from '@/lib/marketLotSize';
import {liveDigest} from '@/lib/fish/liveDigest';
import {paperRound} from '@/lib/fish/paperGap';
import {manualInstantMonitorClose as settlePaperExit} from '@/lib/fish/instantMonitorExecution';
import {PAPER_ENTRY_MAX_AGE_MS,PAPER_ADD_AUTO,paperRecord,PAPER_RECOVERY_V3,activationEstimate,paperActivationTrade} from '@/lib/fish/paperRecoveryPolicy';
import { auditSimulatedPosition, migrateSimulatedAuditDue, SIMULATED_AUDIT_PERIOD, validSimulatedWatch, type SimulatedWatch, type SimulatedAuditCommand } from '@/lib/fish/simulatedExitAudit';
import { whenPageTradingIdle } from './useFish';
import { liveEntryConfirmationValidFor, liveEntryRule } from '@/lib/fish/usdtLiveEntry';
import { liveEntryVersionOf } from '@/lib/fish/usdtLiveEntryV2';
import { hasIndependentEntryStopRule, independentEntryStop, persistentStaticStopPct } from '@/lib/fish/qualityStaticDrawdownSell';
import { watchInstantMinuteStreams } from '@/lib/fish/instantMinuteStream';
import { toast } from 'sonner';
import { instantMonitorSale, instantMonitorExitDue } from '@/lib/fish/instantMonitorExecution';
import { qualityResultKey, type QualityResult } from '@/lib/fish/quality';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FishSnapshot } from '@/lib/fish/algorithm';
import { fishEmailQuotaRetryAt, fishMailStale, fishNotifyMissing } from '@/lib/fish/notify';
import { isAutomaticPreEntryRound, type PreEntryLibrary, type PreEntryRecord, type PreEntryRound } from '@/lib/fish/preEntryMonitor';
import { readAutomaticPreEntryCheckpoint, readAutomaticPreEntrySales } from '@/lib/fish/preEntryPersistence';
import { freezeScreenedCda, SCREENED_CDA_STEP, SCREENED_CDA_GUARD_RULE, SCREENED_PRICE_EXIT_RULE, validScreenedSale, type ScreenedPriceProgress, type ScreenedCdaGuardProgress, type ScreenedCdaTrigger } from '@/lib/fish/screenedCda';
import { readFishPreferences, readFishPreferenceEntries, updateFishPreference, writeFishPreference, writeFishPreferences } from '@/lib/fish/fishPreferencesDb';
import { markPageInstantPosition, readPageInstantCampaignCandles, readPageInstantMonitor, readPageScreenedCda } from './useFish';
import { screenedFishMailLock } from './useFishScreeningAutomation';
import { simulatedExitCheckpointKey, instantManualCheckpointKey, instantMonitorCheckpointKey, SCREENED_POSITION_KEY } from '@/lib/fish/instantPositionProgress';
import { instantOpeningNotional, instantCampaignInput, instantPositionDisplay, instantPositionInput, instantPositionValuation, type InstantPositionFill, type InstantPositionInput } from '@/lib/fish/instantCampaign';
import { instantMonitorSample, instantMonitorSize } from '@/lib/fish/instantMonitorExecution';
import type { InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { rebaseInstantMonitor } from '@/lib/fish/instantMonitorSwitch';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { readOpenInstantPositions, publishInstantCampaigns, saveInstantCampaignInput } from '@/lib/fish/instantCampaignStore';
import { noteLiveEntryWebTry, noteLiveEntryWebStart } from '@/lib/fish/liveEntryWebTrace';
import { qualityAdditionFills } from '@/lib/fish/qualityAddition';
import { INSTANT_MANUAL_EXECUTION, INSTANT_MANUAL_MINUTE, applyInstantManualFill, cancelInstantProtection, instantManualTrigger, validateInstantManualLevels, type InstantManualAction, type InstantManualExecution } from '@/lib/fish/instantManualExecution';
import { readInstantPositionQuote } from '@/lib/fish/instantPositionQuote';
import { validateFishBars } from '@/lib/fish/shared';
import { formatPrice, formatSignedUSDT } from '@/lib/formatters';
import { cardCloseLotSize } from '@/lib/marketLotSize';
import { normalizePositionLimitMode } from '@/lib/positionLimitMode';
import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import type { PaperWatchdogRow } from '@/lib/fish/paperWatchdog';
import type { useFishNotify } from './useFishNotify';

const POLL_MS = 2000;
const CLOSE_GRACE_MS = 1000;
type Settings = { enabledAt: number; snapshot: FishSnapshot };
export interface ScreenedFishAdmission { record: PreEntryRecord; round: PreEntryRound }
interface Checkpoint {
  after: number;
  monitorResult?: QualityResult;
  alert?: ScreenedCdaTrigger;
  progress?: ScreenedCdaGuardProgress;
  risk?: ScreenedPriceProgress;
  manual?: InstantManualExecution;
  sent?: string[];
  delivered?: true;
  nextMailAt?: number;
  failures?: number;
}
function awaitingSimulatedExit(checkpoint?: Checkpoint) {
  const result = checkpoint?.monitorResult;
  return result?.status === 'open' && !!checkpoint?.alert && result.pendingExit?.at === checkpoint.alert.at
    && instantMonitorExitDue(result);
}

export interface SimAuditControl {liveSeatIds?:ReadonlySet<string>;enabled:boolean; busy:boolean; watchIds?:readonly string[]; native?:SimulatedAuditCommand}
export interface FishCdaTracking {
  simulatedAudit?: string;
  enabled: boolean;
  active: number;
  awaitingMail: number;
  alerts: ReadonlyMap<string, ScreenedCdaTrigger>;
  admitted?: readonly ScreenedFishAdmission[];
  localSales?: readonly ScreenedFishAdmission[];
  hasPendingSaleMail?: boolean;
  campaignIssue?: string;
  managePosition?: (input: InstantPositionFill, action: InstantManualAction) => Promise<void>;
  manualPositions?: ReadonlyMap<string, InstantManualExecution>;
  mirrorFills?: ReadonlyMap<string, NonNullable<ScreenedPriceProgress['mirror']>>;
  monitorResults?: ReadonlyMap<string, QualityResult>;
  switchMonitor?: (recordId: string, monitor: InstantMonitorSettings, revision: number) => Promise<void>;
  error: string;
  saving: boolean;
  setEnabled: (enabled: boolean) => Promise<void>;
  watchdogRows?: readonly PaperWatchdogRow[];
}

function readLocal<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined; }
  catch { return undefined; }
}

function initialCursor(record: PreEntryRecord, enabledAt: number) {
  const start = Math.max(record.matchedAt!, enabledAt);
  return Math.ceil(start / SCREENED_CDA_STEP) * SCREENED_CDA_STEP - SCREENED_CDA_STEP;
}

/** Opt-in watches are owned by the authenticated app, regardless of the open panel. */
export function useFishCdaTracking(owner: string | undefined, library: PreEntryLibrary | undefined, ready: boolean,
  notify: ReturnType<typeof useFishNotify>, autoPositions = false, auditControl?: {current:SimAuditControl}): FishCdaTracking {
  const [simulatedAudit, setSimulatedAudit] = useState('');
  const configKey = owner ? SCREENED_POSITION_KEY + encodeURIComponent(owner) : '';
  const jobPrefix = configKey + ':';
  const [settings, setSettings] = useState<Settings>();
  const activeSettings = useMemo(() => {
    if (!autoPositions || settings) return settings;
    try { return { enabledAt: 0, snapshot: freezeScreenedCda() }; }
    catch { return undefined; }
  }, [autoPositions, settings]);
  const [saving, setSaving] = useState(!!configKey);
  const [error, setError] = useState('');
  const [savedSales, setSavedSales] = useState<{ owner: string; admitted: ScreenedFishAdmission[]; pendingMail: boolean }>();
  const [revision, setRevision] = useState(0);
  const [refreshVersion, refreshCheckpoints] = useState(0);
  const checkpoints = useRef(new Map<string, Checkpoint>());
  const readCheckpoints = useCallback(async (keys: string[]) => {
    const rows = await readFishPreferences<Checkpoint>([...keys, ...keys.map(instantManualCheckpointKey), ...keys.map(instantMonitorCheckpointKey), ...keys.map(simulatedExitCheckpointKey)]);
    return keys.map((key, index) => rows[3 * keys.length + index] ?? rows[2 * keys.length + index] ?? rows[keys.length + index] ?? rows[index] ?? readLocal<Checkpoint>(key));
  }, []);
  const changes = useRef<BroadcastChannel>();
  const setEnabled = useCallback(async (enabled: boolean) => {
    if (!configKey) return;
    setSaving(true);
    try {
      const next = enabled ? { enabledAt: Date.now(), snapshot: freezeScreenedCda() } : undefined;
      await writeFishPreference(configKey, next ?? null);
      // An already open 630 tab still reads its own saved toggle.
      if (!enabled && readLocal<Settings>(configKey)) {
        try { localStorage.setItem(configKey, 'null'); } catch { /* The new toggle is already durable. */ }
      }
      setSettings(next);
      changes.current?.postMessage('settings');
      setError('');
    } catch (cause) {
      setError(cause instanceof DOMException ? 'CDA 追踪设置未能保存到浏览器数据库，请重试'
        : cause instanceof Error ? cause.message : 'CDA 追踪设置保存失败');
    } finally { setSaving(false); }
  }, [configKey]);
  const admitted = useMemo(() => {
    if (!owner || !ready || !library) return [];
    const rounds = new Map(library.rounds.filter(round => isAutomaticPreEntryRound(round) && round.state === 'complete').map(round => [round.id, round]));
    return library.records.flatMap(record => {
      const round = rounds.get(record.roundId);
      if(round && record.paperAdmission?.version===PAPER_RECOVERY_V3){
        const books:ScreenedFishAdmission[]=[];
        if(record.liveOnlyMatchedAt && round.liveCapturedAt && round.instantPosition?.balanceObservedAt)
          {
            const monitor=round.instantMonitor;
            const {paperExecution:_paper,paperLossCooldown:_cooldown,...liveMonitor}=monitor??{};
            // The live book only receives the verified holding rules, never simulation admission options.
            if('plan' in liveMonitor&&monitor?.plan?.paperGap&&monitor.plan.frozenVersions?.length&&!planVersionChanges(monitor.plan).length){
              const {paperGap,frozenVersions,...holding}=monitor.plan;
              const projected=freezeQualityPlan(holding);
              if(frozenVersions.filter(v=>v.key!=='paper-gap'&&v.key!=='live-exits').every(v=>projected.frozenVersions?.some(p=>p.key===v.key&&p.version===v.version)))liveMonitor.plan=projected;
            }
            const digest=monitor&&liveMonitor.plan!==monitor.plan?liveDigest(monitor.templateId,monitor.plan.paperGap):undefined;
            if(!monitor?.plan?.paperGap?.liveExits||digest?.version==='digest-1373')
              books.push({record:{...record,status:'matched',matchedAt:record.liveOnlyMatchedAt},round:monitor?{...round,liveDigest:digest,instantMonitor:liveMonitor as typeof monitor}:round});
          }
        if(record.paperAdmission.state==='eligible')books.push({record:paperRecord(record,record.paperAdmission),round:paperRound(round)});
        return books;
      }
      if (round && record.liveOnlyMatchedAt && record.status === 'unmatched' && round.liveCapturedAt && round.instantPosition?.balanceObservedAt && record.sample.source.seatBooks?.includes('live')!==false)
        return [{record:{...record,status:'matched' as const,matchedAt:record.liveOnlyMatchedAt},round}];
      return round && record.status === 'matched' && Number.isFinite(record.matchedAt) && record.matchedAt! > 0
        ? [{ record, round }] : [];
    });
  }, [library?.records, library?.rounds, owner, ready]);
  const entries = useMemo(() => {
    if (!autoPositions) return settings ? admitted.filter(({record}) => record.updatedAt >= settings.enabledAt) : [];
    if (!owner || savedSales?.owner !== owner) return admitted;
    const present = new Set(admitted.map(({ record }) => record.id));
    const pending = savedSales.admitted.filter(({ record }) => !present.has(record.id)
      && awaitingSimulatedExit(checkpoints.current.get(jobPrefix + encodeURIComponent(record.id))));
    return pending.length ? [...admitted, ...pending] : admitted;
  }, [admitted, autoPositions, settings, owner, savedSales, jobPrefix]);
  const current = useRef({ entries, notify });
  current.current = { entries, notify };
  const wake = useRef<() => void>();
  const setPoll = useRef<(enabled: boolean) => void>();
  const manual = useRef<(input: InstantPositionFill, action: InstantManualAction) => Promise<void>>();
  const switchCurrent = useRef<NonNullable<FishCdaTracking['switchMonitor']>>();
  const switchMonitor = useCallback<NonNullable<FishCdaTracking['switchMonitor']>>(async (...args) => {
    if (!switchCurrent.current) throw Error('消化吸收正在初始化，请稍后再试');
    await switchCurrent.current(...args);
  }, []);
  const managePosition = useCallback(async (input: InstantPositionFill, action: InstantManualAction) => {
    if (!manual.current) throw Error('消化吸收正在初始化，请稍后再试');
    await manual.current(input, action);
  }, []);

  useEffect(() => {
    if (!configKey) return;
    let alive = true;
    const refresh = async () => {
      try {
        const [saved] = await readFishPreferences<Settings | null>([configKey]);
        if (alive) setSettings(saved === undefined ? readLocal<Settings>(configKey) : saved ?? undefined);
      } catch {
        if (alive) setError('CDA 追踪的浏览器数据库暂不可用，请重新打开页面');
      } finally { if (alive) setSaving(false); }
    };
    const refreshLegacy = (event: StorageEvent) => {
      if (event.key === configKey || event.key === null) void refresh();
      if (event.key?.startsWith(jobPrefix)) refreshCheckpoints(version => version + 1);
    };
    try {
      changes.current = new BroadcastChannel(configKey);
      changes.current.onmessage = event => {
        if (event.data === 'settings') void refresh();
        if (event.data === 'alert') refreshCheckpoints(version => version + 1);
      };
    } catch { /* The stored settings will also be read when the page opens. */ }
    window.addEventListener('storage', refreshLegacy);
    void refresh();
    return () => {
      alive = false;
      window.removeEventListener('storage', refreshLegacy);
      changes.current?.close();
      changes.current = undefined;
    };
  }, [configKey, jobPrefix]);

  useEffect(() => {
    if (!owner || typeof indexedDB === 'undefined') return;
    let active = true;
    void (async () => {
      const [stored, overridden, switched, simulated] = await Promise.all([
        readFishPreferenceEntries<Checkpoint>(jobPrefix, saved => !!saved?.alert),
        readFishPreferenceEntries<Checkpoint>(instantManualCheckpointKey(jobPrefix)),
        readFishPreferenceEntries<Checkpoint>(instantMonitorCheckpointKey(jobPrefix)),
        readFishPreferenceEntries<Checkpoint>(simulatedExitCheckpointKey(jobPrefix)),
      ]);
      const sales = new Map(stored.filter(([, saved]) => validScreenedSale(saved.alert)));
      const overrides = new Map([...overridden, ...switched, ...simulated]);
      for (const [suffix, saved] of overrides) {
        if (validScreenedSale(saved.alert)) sales.set(suffix, saved);
        else sales.delete(suffix);
      }
      // Existing browser checkpoints from before IndexedDB are read without rewriting.
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key?.startsWith(jobPrefix)) continue;
          const suffix = key.slice(jobPrefix.length);
          const saved = readLocal<Checkpoint>(key);
          if (!sales.has(suffix) && !overrides.has(suffix) && saved && validScreenedSale(saved.alert)) sales.set(suffix, saved);
        }
      } catch { /* The IndexedDB sales remain available. */ }
      if (!active || !sales.size) return;
      for (const [suffix, saved] of sales) {
        const key = jobPrefix + suffix;
        if (!checkpoints.current.get(key)?.alert || awaitingSimulatedExit(checkpoints.current.get(key)) && saved.monitorResult?.status === 'closed') checkpoints.current.set(key, saved);
      }
      const pendingMail = [...sales.values()].some(saved => !saved.delivered);
      setSavedSales(previous => ({ owner, admitted: previous?.owner === owner ? previous.admitted : [], pendingMail }));
      const ids = [...sales.keys()].flatMap(key => {
        try { return [decodeURIComponent(key)]; } catch { return []; }
      });
      const saved = await readAutomaticPreEntrySales(owner, ids);
      if (!active) return;
      setSavedSales({ owner, admitted: saved, pendingMail });
      setRevision(value => value + 1);
    })().catch(() => undefined); // Full library recovery remains available for older archives.
    return () => { active = false; };
  }, [owner, jobPrefix, refreshVersion]);

  const localSales = owner && savedSales?.owner === owner ? savedSales.admitted : undefined;

  useEffect(() => {
    if (!admitted.length) return;
    let active = true;
    const keys = admitted.map(({record}) => jobPrefix + encodeURIComponent(record.id));
    void readCheckpoints(keys).then(rows => {
      if (!active) return;
      keys.forEach((key, i) => {
        const saved = rows[i];
        const existing = checkpoints.current.get(key);
        if (saved && (!existing || awaitingSimulatedExit(existing) && saved.monitorResult?.status === 'closed' || !existing.alert && (!!saved.alert || !!saved.manual || saved.after >= existing.after))) checkpoints.current.set(key, saved);
      });
      setRevision(value => value + 1);
      wake.current?.();
    }, () => { if (active) setError('CDA 追踪进度读取失败，请重试'); });
    return () => { active = false; };
  }, [admitted, jobPrefix, refreshVersion, readCheckpoints]);

  useEffect(() => {
    const settings = activeSettings;
    if (!owner || (!settings && !autoPositions)) return;
    const lifetime = new AbortController();
    let scanning = false, mailing = false;
    const retry = new Map<string, number>();
    // Keep the input before this close only while waiting for its first traded opening price.
    const openingInputs = new Map<string, { through: number; checkpoint?: Checkpoint }>();
    const errors = new Map<string, string>();
    const failedThrough = new Map<string, number>();
    const clearRecoveredTimeout = (id: string, saved: Checkpoint) => {
      const failedAt = failedThrough.get(id);
      if (failedAt === undefined || !saved.monitorResult ||
        (saved.monitorResult.status !== 'closed' && !(saved.after >= failedAt))) return;
      failedThrough.delete(id);
      if (errors.delete(id)) setError(errors.values().next().value ?? '');
    };
    const limitMode = () => {
      const raw = readPersistedStateRaw(getUserPrefix(owner) + 'position_limit_mode');
      try { return normalizePositionLimitMode(JSON.parse(raw ?? 'null')); }
      catch { return normalizePositionLimitMode(null); }
    };
    const manualPending = new Set<string>();
    const intentKey = (id: string) => instantManualCheckpointKey(jobPrefix) + 'intent:' + encodeURIComponent(id);
    const hasManualIntent = (id: string) => manualPending.has(id) || (readLocal<{ until: number }>(intentKey(id))?.until ?? 0) > Date.now();
    const keyOf = (record: PreEntryRecord) => jobPrefix + encodeURIComponent(record.id);
    const read = (record: PreEntryRecord) => checkpoints.current.get(keyOf(record)) ?? readLocal<Checkpoint>(keyOf(record));
    const refresh = async (records: readonly PreEntryRecord[]) => {
      const keys = records.map(keyOf), values = await readCheckpoints(keys);
      let changed = false;
      keys.forEach((key, i) => {
        const value = values[i];
        if (value && JSON.stringify(checkpoints.current.get(key)) !== JSON.stringify(value)) {
          checkpoints.current.set(key, value);
          clearRecoveredTimeout(records[i].id, value);
          changed = true;
        }
      });
      if (changed) setRevision(revision => revision + 1);
    };
    const save = async (record: PreEntryRecord, value: Checkpoint) => {
      const key = keyOf(record);
      const switched = !!value.monitorResult?.instantMonitorSwitches;
      const simulated = !!value.monitorResult?.simulatedExitAudit;
      const storageKey = simulated ? simulatedExitCheckpointKey(key) : switched ? instantMonitorCheckpointKey(key) : value.manual ? instantManualCheckpointKey(key) : key;
      if (simulated && value.alert && !checkpoints.current.get(key)?.monitorResult?.simulatedExitAudit) {
        // Older tabs see a stopped watch without a sell instruction or a live campaign.
        const stopped:Checkpoint = {after:value.after,alert:{at:value.alert.at},delivered:true};
        await writeFishPreferences([[storageKey,value],[key,stopped],[instantMonitorCheckpointKey(key),stopped],[instantManualCheckpointKey(key),stopped]]);
        if (readLocal<Checkpoint>(key)) {
          try {localStorage.setItem(key,JSON.stringify(stopped));} catch { /* IndexedDB remains authoritative. */ }
        }
      } else if (value.alert && value.monitorResult) {
        // Mail delivery and simulated settlement use separate locks. Keep both receipts.
        value = await updateFishPreference<Checkpoint>(storageKey, stored => {
          if (!stored?.alert || stored.alert.at !== value.alert!.at) return value;
          const result = awaitingSimulatedExit(value) && stored.monitorResult?.status === 'closed' ? stored : value;
          return { ...value, monitorResult: result.monitorResult, alert: result.alert, after: result.after,
            sent: [...new Set([...(stored.sent ?? []), ...(value.sent ?? [])])], delivered: stored.delivered || value.delivered };
        });
      } else {
        await writeFishPreference(storageKey, value);
      }
      checkpoints.current.set(key, value);
      // Keep receipts visible to a concurrently open 630 page using a legacy watch.
      if (!simulated && !value.manual && !switched && readLocal<Settings>(configKey)) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* IndexedDB is the durable source. */ }
      }
      setRevision(revision => revision + 1);
    };
    const lock = (name: string, callback: () => Promise<void>) => navigator.locks
      ? navigator.locks.request(name, { ifAvailable: true }, found => found ? callback() : undefined)
      : callback();

    const send = () => {
      if (mailing || lifetime.signal.aborted) return;
      const { config } = current.current.notify;
      if (!config.enabled || fishNotifyMissing(config) || fishEmailQuotaRetryAt(config, getUserPrefix(owner))) return;
      const next = current.current.entries.find(({record}) => {
        if(record.liveOnlyMatchedAt) return false;
        const checkpoint = read(record);
        return checkpoint?.alert && !checkpoint.delivered && (checkpoint.nextMailAt ?? 0) <= Date.now();
      });
      if (!next) return;
      mailing = true;
      void lock(screenedFishMailLock(owner), async () => {
        const { record, round } = next;
        await refresh([record]);
        const checkpoint = read(record);
        if (lifetime.signal.aborted || !checkpoint?.alert || checkpoint.delivered || (checkpoint.nextMailAt ?? 0) > Date.now()) return;
        // CDA alerts that waited out a mail outage are closed without a late email.
        if (fishMailStale(checkpoint.alert.at)) { await save(record, { ...checkpoint, delivered: true }); return; }
        const live = current.current.notify;
        if (!live.config.enabled || fishNotifyMissing(live.config) || fishEmailQuotaRetryAt(live.config, getUserPrefix(owner))) return;
        const sent = new Set(checkpoint.sent);
        const recipients = live.config.emails.filter(email => !sent.has(email));
        if (!recipients.length) { await save(record, { ...checkpoint, delivered: true }); return; }
        // Keep a recovery delay for a tab that closes after requesting an email.
        const inFlight = { ...checkpoint, nextMailAt: Date.now() + 60_000 };
        await save(record, inFlight);
        const ok = await live.sendCdaAlert(record, round, checkpoint.alert, recipients, {
          signal: lifetime.signal,
          onRecipient: async email => { sent.add(email); await save(record, { ...inFlight, sent: [...sent] }); },
        });
        if (lifetime.signal.aborted) return;
        const failures = (checkpoint.failures ?? 0) + 1;
        await save(record, ok ? { ...checkpoint, delivered: true, sent: [...sent] }
          : { ...checkpoint, sent: [...sent], failures, nextMailAt: Date.now() + Math.min(60_000, 5000 * 2 ** Math.min(failures - 1, 4)) });
      }).catch(() => { if (!lifetime.signal.aborted) setError('CDA 邮件待重试'); })
        .finally(() => { mailing = false; });
    };

    // Re-read open legacy watches from their original start to recover either
    // condition already reached. Confirmed sales and delivery receipts stay as saved.
    const start = (record: PreEntryRecord) => initialCursor(record, autoPositions ? 0 : settings?.enabledAt ?? Infinity);
    const cursor = (record: PreEntryRecord, checkpoint?: Checkpoint) => !autoPositions || checkpoint?.progress?.version === SCREENED_CDA_GUARD_RULE
      ? checkpoint?.after ?? start(record) : start(record);
    // live-entry-v2/v4 plans keep preparing the entry stop for their window after confirmation, not after capture;
    // v1/v3 count from capture (120 s / 300 s).
    const liveEntryOpen = (round: ScreenedFishAdmission['round']) => {
      const captured = round.liveCapturedAt ?? 0, now = Date.now();
      const version = liveEntryVersionOf(round.instantMonitor?.plan), rule = liveEntryRule(version);
      if (!rule.fromConfirm || round.liveConfirmedAt === undefined)
        return liveEntryConfirmationValidFor(captured, now, rule.fromConfirm ? undefined : version);
      return liveEntryConfirmationValidFor(captured, round.liveConfirmedAt, version) && now >= round.liveConfirmedAt
        && now - round.liveConfirmedAt <= rule.windowMs
        && (rule.maxFromCaptureMs === undefined || now - captured <= rule.maxFromCaptureMs);
    };
    const pendingLiveEntry = ({ record, round }: ScreenedFishAdmission) =>
      autoPositions && !!round.instantTrading && round.liveCapturedAt === record.sample.source.instantCapture?.at &&
      liveEntryOpen(round) && !read(record)?.monitorResult?.entryStopPreparedAt;
    const watchFor = ({record,round}: ScreenedFishAdmission): SimulatedWatch | undefined => {
      const saved=read(record), base=saved?.monitorResult;
      if (record.liveOnlyMatchedAt || !base || saved?.manual || saved?.alert || !round.instantMonitor) return;
      const watch={id:record.id,sample:base.paperRecovery?{...record.sample,paperRecovery:base.paperRecovery}:record.sample,monitor:base.instantMonitorSwitches?.at(-1)?.to ?? round.instantMonitor,
        position:record.paperParentId && round.instantMonitor.plan.paperGap?.return373B
          ? record.paperAdmission?.equityOrder : round.instantPosition,buyAt:record.matchedAt!,base};
      return validSimulatedWatch(watch) ? watch : undefined;
    };
    const onlineKey=configKey+':simulated-reconnected';
    let reconnectedThrough=readLocal<number>(onlineKey) ?? 0;
    const missedThrough=(w:SimulatedWatch)=>Math.max(reconnectedThrough,failedThrough.get(w.id) ?? 0);
    const missed = (w:SimulatedWatch, target:number) =>
      target - w.base.endTime! >= 2*60000 || Math.min(target,missedThrough(w)) > w.base.endTime!;
    const eligible = (entry: ScreenedFishAdmission, target: number) => {
      if(entry.record.liveOnlyMatchedAt && !liveEntryOpen(entry.round) && auditControl?.current.liveSeatIds
          && !auditControl.current.liveSeatIds.has(instantPositionInput(entry.record,entry.round,'live')?.id ?? '')) return false;
      const checkpoint = read(entry.record);
      if ((checkpoint?.alert && !awaitingSimulatedExit(checkpoint)) || hasManualIntent(entry.record.id) || (retry.get(entry.record.id) ?? 0) > Date.now()) return false;
      const watch = auditControl && watchFor(entry);
      if (watch && missed(watch,target)) return false;
      if (checkpoint?.manual) return !!checkpoint.manual.orders && checkpoint.manual.through < target;
      if (entry.round.instantMonitor) {
        const preview = checkpoint?.monitorResult?.openingAdditionPreview;
        return (!checkpoint?.monitorResult && pendingLiveEntry(entry)) ||
          (checkpoint?.after ?? Math.floor(entry.record.matchedAt! / 60_000) * 60_000) < target
          || preview?.at === target && preview.price == null && openingInputs.get(entry.record.id)?.through === target;
      }
      return !!settings && (autoPositions
          ? cursor(entry.record, checkpoint) < Math.floor(target / SCREENED_CDA_STEP) * SCREENED_CDA_STEP
            || (checkpoint?.risk?.through ?? Math.floor(entry.record.matchedAt! / 60_000) * 60_000) < target
          : cursor(entry.record, checkpoint) < target);
    };
    const checkTemplate = async ({ record, round }: ScreenedFishAdmission, target: number, checkpoint?: Checkpoint) => {
      const monitor = checkpoint?.monitorResult?.instantMonitorSwitches?.at(-1)?.to ?? round.instantMonitor!;
      const firstMinute = Math.floor(record.matchedAt! / 60000)*60000 + 60000;
      const paper=!!record.paperParentId && record.paperAdmission?.version===PAPER_RECOVERY_V3;
      const strict=paper && !!monitor.plan.paperGap?.return373B;
      const position=strict?record.paperAdmission?.equityOrder:round.instantPosition;
      if(strict&&!position?.paperEquity)throw Error('Return373B 缺少首仓权益凭证');
      const recoverEntry = !record.liveOnlyMatchedAt && auditControl && !checkpoint?.monitorResult && (paper || target-firstMinute >= 60000);
      if (recoverEntry) {
        const opened=(await readOpenInstantPositions(owner)).find(row=>row.recordId===record.id && row.buyAt===record.matchedAt);
        if (!opened) throw Error('等待模拟首仓成交检查点');
        if (pendingLiveEntry({ record, round })) noteLiveEntryWebTry(record.id, { reason: '首分钟内未算出，改用模拟首仓成交补出检查点（不含箱体止损线）' });
        const entryTime=firstMinute-60000, notional=instantOpeningNotional(opened);
        const seed:QualityResult={key:qualityResultKey(instantMonitorSample(record.sample,opened.buyAt),monitor.plan,0),
          sampleId:record.sample.id,groupId:monitor.plan.id,status:'open',evaluatedAt:entryTime,
          entryTime,endTime:entryTime,entryPrice:opened.entryPrice,endPrice:opened.entryPrice,initialNotional:notional,
          remainingQuantity:notional/opened.entryPrice,remainingCost:notional};
        if(paper){
          const trade=record.paperAdmission?.trade;
          const end=trade?Math.ceil(trade.at/60000)*60000:entryTime;
          if(end>target)return {...seed,status:'waiting' as const,reason:'等待模拟首仓后的完整行情分钟'};
          const order=opened.paperMirrorOrder;
          if(order && (order.version!==PAPER_RECOVERY_V3 || order.id!==opened.id+':tp' || order.symbol!==(opened.source.binanceSymbol??opened.source.symbol) || order.effectiveAt<opened.buyAt))throw Error('模拟镜像委托凭据与本仓不符');
          seed.endTime=end;seed.paperRecovery={version:PAPER_RECOVERY_V3,trade,order};
          if(opened.paperAdmission?.roll60)seed.paperRecovery.roll60=true;
          if(opened.paperAdmission?.memoryExit==='paper-memory-dual-v1' && opened.costs){
            seed.paperRecovery.memoryExit={version:opened.paperAdmission.memoryExit,costs:opened.costs};
          }
          if(opened.paperAdmission?.additionPolicy===PAPER_ADD_AUTO)seed.paperRecovery.additionPolicy=PAPER_ADD_AUTO;
          if((monitor.plan.paperGap?.return373B || seed.paperRecovery.additionPolicy || monitor.plan.paperGap?.additionBudget) && opened.costs && opened.instantPosition){
            const market=binanceSymbolFilters('usdm',opened.source.binanceSymbol??opened.source.symbol)?.market;
            if(market)seed.paperRecovery.additionBudget={...market,availableUsdt:opened.instantPosition.availableUsdt,
              leverage:opened.leverage,takerRate:opened.costs.takerRate,makerRate:opened.costs.makerRate};
          }
          if(order && order.effectiveAt<end){
            const touched=await paperActivationTrade(order,lifetime.signal);
            if(touched){
              const fill=activationEstimate(order,touched,seed.remainingQuantity!);
              seed.mirrorFill={...fill,at:Math.floor(touched.at/60000)*60000,gainPct:(fill.price/opened.entryPrice-1)*100};
              if(fill.estimate.quantity>=seed.remainingQuantity!){
                const closed=settlePaperExit(seed,monitor,touched.at,fill.price);
                return {...closed,reason:'预挂模拟镜像全部退出 · '+fill.estimate.note};
              }
              seed.remainingQuantity!-=fill.estimate.quantity;
              seed.remainingCost=seed.remainingQuantity!*opened.entryPrice;
              seed.remainingFraction=1-fill.fraction;
              seed.realizedPnl=seed.mirrorRealizedPnl=fill.estimate.quantity*(fill.price-opened.entryPrice);
            }
          }
        }
        return seed;
      }
      const result = await readPageInstantMonitor({...record.sample,
        ...(paper?{paperRecovery:checkpoint?.monitorResult?.paperRecovery}:{}),
        ...(paper && monitor.plan.paperGap?.return373B && navigator.locks ?
          {return373Reader:return373Reader(owner,monitor.templateId,record.id,record.matchedAt!,lifetime.signal)} :
          paper && (monitor.plan.paperGap?.additionBudget==='paper-add-shared-v2' ||
          checkpoint?.monitorResult?.paperRecovery?.additionPolicy===PAPER_ADD_AUTO) ?
          {paperReserves:(at:number)=>readPaperAdditionReserves(owner,record.id,record.matchedAt!,at)} : {}),
        mirrorLiveAt: Date.now()}, monitor, record.matchedAt!, target, lifetime.signal, checkpoint?.monitorResult, undefined, position);
      if (lifetime.signal.aborted) throw Error('持仓监测已取消');
      if (result.status === 'error') throw Error(result.reason || '持仓监测行情待重试');
      return result;
    };
    const saveTemplate = async ({ record, round }: ScreenedFishAdmission, result: QualityResult, through: number) => {
      if (hasManualIntent(record.id)) return;
      const prior = read(record);
      const previous = prior?.monitorResult;
      if (awaitingSimulatedExit(prior) && result.status !== 'closed') return;
      if (previous?.entryStopPreparedAt) {
        result = { ...result, entryStopPreparedAt: previous.entryStopPreparedAt };
      } else if (result.status === 'open' && !result.pendingExit && pendingLiveEntry({record, round})) {
        const plan = round.instantMonitor!.plan;
        const priceReady = hasIndependentEntryStopRule(plan) ? independentEntryStop(plan, result) : persistentStaticStopPct(plan);
        if (priceReady) result = { ...result, entryStopPreparedAt: Date.now() };
      }
      const alert = instantMonitorExitDue(result) ? { ...instantMonitorSale(result), observedAt: prior?.alert?.observedAt ?? Date.now() } : undefined;
      await save(record, { ...prior, after: through, monitorResult: result, alert });
      clearRecoveredTimeout(record.id, read(record)!);
      changes.current?.postMessage('alert');
      if (alert) {
        const input = instantCampaignInput(record, round, alert, result);
        if (input) await saveInstantCampaignInput(owner, input);
        send();
      } else if (result.mirrorFill?.at !== previous?.mirrorFill?.at
        || qualityAdditionFills(result).length !== qualityAdditionFills(previous ?? {}).length
        || (result.additionReductions?.length ?? 0) !== (previous?.additionReductions?.length ?? 0)) {
        publishInstantCampaigns(owner);
      }
    };
    const lastRegistered = new Map<string, QualityResult>();
    const retired = new Set<string>();
    const previousAuditKey=configKey + ':simulated-exit-audit';
    const auditKey=previousAuditKey + ':10m';
    let auditDue = readLocal<number>(auditKey) ?? migrateSimulatedAuditDue(readLocal<number>(previousAuditKey) ?? undefined, Date.now());
    try { if (auditControl && autoPositions && !localStorage.getItem(auditKey)) localStorage.setItem(auditKey,JSON.stringify(auditDue)); } catch { /* Keep the in-memory deadline. */ }
    let auditing=false;
    const auditTick = async () => {
      const control=auditControl?.current;
      if (!control || auditing || lifetime.signal.aborted || !navigator.onLine) return;
      // Optional background inspection may yield. A lagging open paper position still owns a web retry.
      const background=()=>!!auditControl?.current.enabled && !auditControl.current.busy && !scanning;
      auditing=true;
      const idle=()=>!lifetime.signal.aborted && navigator.onLine;
      try {
        auditDue=Math.max(auditDue,readLocal<number>(auditKey) ?? 0);
        const periodic=background() && Date.now() >= auditDue;
        const target=Math.floor((Date.now()-CLOSE_GRACE_MS)/60000)*60000;
        if (background() && control.native) {
          const ids=[...new Set([...(control.watchIds ?? []),...lastRegistered.keys()])].filter(id=>!retired.has(id));
          const savedRows=ids.length ? await readCheckpoints(ids.map(id=>jobPrefix+encodeURIComponent(id))) : [];
          for (const [index,id] of ids.entries()) {
            if (!idle()) return;
            const saved=savedRows[index];
            if (saved?.alert || saved?.manual) {
              await control.native(id,null,lifetime.signal);
              lastRegistered.delete(id); retired.add(id);
            }
          }
        }
        let issue='';
        for (const entry of current.current.entries) {
          try {
            if (!idle()) return;
            const id=entry.record.id, watch=watchFor(entry);
            if (!watch) continue;
            const gap=missed(watch,Math.floor(Date.now()/60000)*60000);
            const native=background() && !entry.record.paperParentId && (watch.sample.source.exchange ?? 'binance') === 'binance' && watch.sample.source.market !== 'us_stock' ? control.native : undefined;
            if (!background() && !gap) continue;
            const recoveryKey=configKey+':gap:'+encodeURIComponent(id);
            const old=readLocal<{since:number;from:number;saved:number;reason:string;worker:string}>(recoveryKey);
            const since=old?.from===watch.base.endTime ? old.since : Date.now();
            const reason=!control.enabled?'巡检未启用':control.busy?'巡检忙碌':scanning?'普通扫描进行中':'检查点落后';
            const note=(worker:string,saved:number)=>{
              if(!gap)return;
              const value={since,from:watch.base.endTime,saved,reason,worker,waitMs:Date.now()-since};
              try { localStorage.setItem(recoveryKey,JSON.stringify(value)); } catch { /* Storage failure must not block recovery. */ }
              setSimulatedAudit(entry.record.sample.source.symbol+' · '+reason+' · '+worker+' · 等待 '+Math.floor(value.waitMs/1000)+' 秒 · 已落盘 '+new Date(saved).toLocaleTimeString('zh-CN'));
            };
            let marketMinute=watch.base.endTime!;
            let worker='网页恢复'; if(gap) note(native?'执行器巡检':worker,watch.base.endTime!);
            let result:QualityResult|undefined;
            if (native && (lastRegistered.get(id)!==watch.base || periodic || gap)) {
              try { result=(await native(id,watch,lifetime.signal)).result; lastRegistered.set(id,watch.base); if(result)worker='执行器巡检'; }
              catch(error) { if(!gap || !idle())throw error; }
            }
            if (!gap && !periodic) continue;
            if (!result || result.status==='open' && result.endTime! <= watch.base.endTime!) {
              if (!gap || target <= watch.base.endTime!) continue;
              // Leave the newest closed minute to the ordinary strategy whenever possible.
              const through=Math.min(target,Math.max(watch.base.endTime!+60000,target-60000,missedThrough(watch)));
              worker='网页恢复'; marketMinute=through;
              result=await whenPageTradingIdle(lifetime.signal, signal=>
                auditSimulatedPosition(watch,through,signal,readPageInstantMonitor));
            }
            if (!idle() || !result || result.status==='open' && result.endTime! <= watch.base.endTime!) continue;
            const checked=result;
            await lock(configKey+':scan',async()=>{
              await refresh([entry.record]);
              const latest=watchFor(entry);
              if (!idle() || !latest || hasManualIntent(id) || JSON.stringify(latest)!==JSON.stringify(watch)) return;
              await saveTemplate(entry,checked,checked.endTime!);
              const stored=read(entry.record);
              if(stored?.monitorResult===checked || stored?.after===checked.endTime)
                note(worker,worker==='网页恢复'?marketMinute:Math.floor((checked.simulatedExitAudit?.triggerAt ?? checked.endTime!)/60000)*60000);
              if (checked.status==='closed') setSimulatedAudit(entry.record.sample.source.symbol+' 已按巡检时行情模拟平仓');
            });
          } catch(error) {
            if (!idle()) return;
            issue=entry.record.sample.source.symbol+' · '+(error instanceof Error ? error.message : '等待模拟行情');
          }
        }
        if (issue) { setSimulatedAudit(issue+' · 空闲后重试'); return; }
        if (periodic) {
          auditDue=Date.now()+SIMULATED_AUDIT_PERIOD;
          try {localStorage.setItem(auditKey,JSON.stringify(auditDue));} catch { /* This tab retains the deadline. */ }
        }
        if (background()) setSimulatedAudit(previous=>previous.includes('模拟平仓') || previous.includes('已落盘') ? previous :
          (control.native?'执行器已连接':'网页巡检')+' · 下次 '+new Date(auditDue).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}));
      } catch(error) {
        if (idle()) setSimulatedAudit(error instanceof Error && error.name!=='AbortError' ? error.message+' · 空闲后重试' : '交易优先，空闲后继续');
      } finally {auditing=false;}
    };
    const saveManual = async (input: InstantPositionInput, saved: Checkpoint | undefined, state: InstantManualExecution) => {
      const key = jobPrefix + encodeURIComponent(input.recordId);
      const last = state.fills.at(-1);
      const alert: ScreenedCdaTrigger | undefined = last?.fraction === 1 ? {
        at: last.at, observedAt: Date.now(), closePrice: last.price, mirror: saved?.risk?.mirror, manual: state,
        evidence: { version: INSTANT_MANUAL_EXECUTION, reason: last.reason, priceAt: last.priceAt },
      } : undefined;
      const checkpoint = { ...saved, after: saved?.after ?? state.through, manual: state, alert };
      if (saved?.monitorResult?.instantMonitorSwitches) {
        await writeFishPreference(instantMonitorCheckpointKey(key), checkpoint);
      } else if (saved?.manual) {
        await writeFishPreference(instantManualCheckpointKey(key), checkpoint);
      } else {
        // Older tabs stop scanning upon seeing an alert. Deliberately omit the
        // sale evidence so they do not issue an email or create a false exit.
        const pausedForOldTabs: Checkpoint = { ...saved, after: checkpoint.after, alert: { at: state.startedAt }, delivered: true };
        await writeFishPreferences([[key, pausedForOldTabs], [instantManualCheckpointKey(key), checkpoint]]);
      }
      checkpoints.current.set(key, checkpoint);
      setRevision(revision => revision + 1);
      changes.current?.postMessage('alert');
      if (alert) {
        // The normal campaign pass also retries from this durable checkpoint.
        await saveInstantCampaignInput(owner, { ...input, sell: alert, monitorResult: checkpoint.monitorResult }).catch(() => undefined);
        send();
      } else if (state.fills.length !== (saved?.manual?.fills.length ?? 0)) {
        publishInstantCampaigns(owner);
      }
    };
    const scanManual = async (entry: ScreenedFishAdmission, target: number) => {
      const { record, round } = entry;
      const input = instantPositionInput(record, round);
      const saved = read(record), state = saved?.manual;
      if (!input || !saved || !state?.orders || state.through >= target) return;
      const through = Math.min(state.through + 120 * INSTANT_MANUAL_MINUTE, target);
      const bars = await readPageInstantCampaignCandles(input.source, '1m', state.through, through, lifetime.signal);
      validateFishBars(bars, through, (through - state.through) / INSTANT_MANUAL_MINUTE, INSTANT_MANUAL_MINUTE);
      if (lifetime.signal.aborted || hasManualIntent(record.id)) return;
      let next = state;
      let lastConsumed = state.through;
      const notices: (() => void)[] = [];
      const size = { ...input, ...instantMonitorSize(input.monitor, input.instantPosition), entryPrice: state.entryPrice };
      const mode = limitMode();
      for (const bar of bars) {
        if (!next.orders) break;
        lastConsumed = bar.openTime + INSTANT_MANUAL_MINUTE;
        const fill = instantManualTrigger(next.orders, bar, next.ordersAt ?? next.startedAt);
        if (!fill) continue;
        const label = fill.reason === 'take-profit' ? '止盈' : '止损';
        const held = instantPositionValuation(size, saved.monitorResult, saved.risk?.mirror, fill.price, next);
        const lot = cardCloseLotSize(input.source.symbol, [instantPositionDisplay(size, held)], fill.fraction, fill.price, 'tpsl', mode).refusal;
        if (lot) {
          next = cancelInstantProtection(next, fill.reason === 'take-profit' ? 'tp' : 'sl');
          notices.push(() => toast.error(`${label}触发时超过单笔市价上限，委托已撤销`, {
            description: `${input.source.symbol}：${lot.title}（${lot.source}）`,
          }));
          continue;
        }
        next = applyInstantManualFill(next, fill);
        notices.push(() => toast.success(`${label}已触发：${input.source.symbol} @ ${formatPrice(fill.price, input.source.symbol)}`, {
          description: `${formatSignedUSDT((held.pnl ?? 0) * fill.fraction)} USDT`,
        }));
      }
      await saveManual(input, saved, { ...next, through: lastConsumed });
      for (const notice of notices) notice();
    };
    // A paper scan can hold :scan across slow market reads. Only the separate
    // live book's first checkpoint is independent of paper balances and exits.
    const opening = new Set<string>();
    const separateOpening = (entry: ScreenedFishAdmission) =>
      autoPositions && !!entry.record.liveOnlyMatchedAt && !!entry.round.instantMonitor &&
      !read(entry.record)?.monitorResult && !read(entry.record)?.manual && !read(entry.record)?.alert;
    const tick = () => {
      send();
      if (lifetime.signal.aborted || navigator.onLine === false) return;
      const openings = current.current.entries.filter(separateOpening);
      openings.sort((a,b) => Number(pendingLiveEntry(b)) - Number(pendingLiveEntry(a)));
      for (const entry of openings) {
        if (opening.size >= 3) break;
        if (!opening.has(entry.record.id) && (pendingLiveEntry(entry) || opening.size < 1)) scan(entry);
      }
      if (!scanning) scan();
    };
    const scan = (live?: ScreenedFishAdmission) => {
      const step = autoPositions ? 60_000 : SCREENED_CDA_STEP;
      // Template market reads independently verify the exchange clock and the closed-bar cutoff.
      const now = Date.now();
      const templateTarget = Math.floor(now / step) * step;
      const target = Math.floor((now - CLOSE_GRACE_MS) / step) * step;
      const targetFor = (entry: ScreenedFishAdmission) => {
        const checkpoint = read(entry.record);
        if (!autoPositions || !entry.round.instantMonitor || checkpoint?.manual) return target;
        // A restored exit only needs the minute containing its scheduled opening fill.
        return awaitingSimulatedExit(checkpoint)
          ? Math.min(templateTarget, checkpoint!.alert!.at + 60_000) : templateTarget;
      };
      const eligibleEntries = (live ? [live] : current.current.entries).filter(entry =>
        (live || (!opening.has(entry.record.id) && !separateOpening(entry))) && eligible(entry, targetFor(entry)));
      const fresh = eligibleEntries.filter(pendingLiveEntry);
      const due = fresh.length
        ? eligibleEntries.filter(entry => pendingLiveEntry(entry) || read(entry.record)?.manual || read(entry.record)?.alert)
        : eligibleEntries;
      if (!due.length) return;
      if (live) opening.add(live.record.id);
      else scanning = true;
      let continueScan = false;
      void lock(configKey + (live ? ':live-opening:' + live.record.id : ':scan'), async () => {
        // The admission record must be durable before its first CDA evaluation.
        await refresh(due.map(entry => entry.record));
        if (live && !separateOpening(live)) return;
        const candidates = due.filter(entry => eligible(entry, targetFor(entry)));
        const work = await Promise.all(candidates.map(async entry => {
          const { record, round } = entry;
          const checkpoint = read(record);
          try {
            if (!checkpoint) {
              const durable = await readAutomaticPreEntryCheckpoint(owner, round.id);
              const match = durable?.records.find(saved => saved.id === (record.paperParentId ?? record.id) && (record.paperParentId ? saved.paperAdmission?.state==='eligible' : saved.status === 'matched' || saved.liveOnlyMatchedAt === record.matchedAt));
              if (!match || (!autoPositions && match.updatedAt < (settings?.enabledAt ?? Infinity))) {
                retry.set(record.id, Date.now() + 5000);
                return;
              }
            }
            return entry;
          } catch {
            retry.set(record.id, Date.now() + 5000);
            errors.set(record.id, record.sample.source.symbol + ' · 等待入选记录恢复');
            setError(errors.values().next().value ?? '');
            return;
          }
        }));
        if (lifetime.signal.aborted) return;
        const admitted = work.filter(entry => entry !== undefined);
        const manualEntries = admitted.filter(entry => !!read(entry.record)?.manual).sort((a, b) =>
          read(a.record)!.manual!.through - read(b.record)!.manual!.through).slice(0, 3);
        const templateQueue = admitted.filter(entry => entry.round.instantMonitor && !read(entry.record)?.manual);
        const cursorOf = (entry: ScreenedFishAdmission) => read(entry.record)?.after ?? entry.record.matchedAt!;
        // Protect the current candle's window when several historical positions also need recovery.
        templateQueue.sort((a, b) => Number(!!read(b.record)?.alert) - Number(!!read(a.record)?.alert)
          || Number(pendingLiveEntry(b)) - Number(pendingLiveEntry(a))
          || Number(cursorOf(b) >= templateTarget - step) - Number(cursorOf(a) >= templateTarget - step)
          || cursorOf(a) - cursorOf(b));
        const templates = templateQueue.slice(0, 3);
        continueScan = templateQueue.length > templates.length || due.length < eligibleEntries.length;
        const legacy = admitted.filter(entry => !entry.round.instantMonitor && !read(entry.record)?.manual);
        // Share the admission lock until the checkpoint is persisted. Concurrent
        // paper positions must not both consume the same pre-add balance.
        const track = (entry:ScreenedFishAdmission,run:()=>Promise<void>) =>
          entry.record.paperParentId && entry.round.instantMonitor?.plan.paperGap?.return373B && navigator.locks
            ? navigator.locks.request('veil-instant-admission:'+owner,{signal:lifetime.signal},run)
            : run();
        await Promise.all([
          ...manualEntries.map(async entry => {
            try {
              await scanManual(entry, target);
              retry.delete(entry.record.id);
              if (errors.delete(entry.record.id)) setError(errors.values().next().value ?? '');
            } catch (cause) {
              if (lifetime.signal.aborted) return;
              retry.set(entry.record.id, Date.now() + 5000);
              errors.set(entry.record.id, entry.record.sample.source.symbol + ' · ' + (cause instanceof Error ? cause.message : '止盈止损行情待重试'));
              setError(errors.values().next().value ?? '');
            }
          }),
          ...templates.map(entry => track(entry,async () => {
            const { record } = entry;
            const target = targetFor(entry);
            // Diagnostics only: why the first live-entry checkpoint is late (shown in 首仓时间记录).
            const firstLive = !read(record)?.monitorResult && pendingLiveEntry(entry);
            try {
              const stored = read(record);
              const pending = openingInputs.get(record.id);
              const repeatOpening = pending?.through === target && stored?.after === target;
              const input = repeatOpening ? pending.checkpoint : stored;
              if (!repeatOpening) openingInputs.delete(record.id);
              if (firstLive) noteLiveEntryWebStart(record.id);
              const result = await checkTemplate(entry, target, input);
              openingInputs.delete(record.id);
              const preview = result.openingAdditionPreview;
              if (preview?.at === target && preview.price == null) {
                openingInputs.set(record.id, { through: target, checkpoint: input });
              }
              if (repeatOpening && stored?.monitorResult) {
                if (!hasManualIntent(record.id) && preview) {
                  await save(record, { ...stored, monitorResult: { ...stored.monitorResult, openingAdditionPreview: preview, openingImpulseDecision: result.openingImpulseDecision } });
                }
                retry.set(record.id, Date.now() + POLL_MS);
                return;
              }
              if (openingInputs.has(record.id)) retry.set(record.id, Date.now() + POLL_MS);
              else if (result.status === 'waiting' || (result.status === 'open' && result.endTime! < target)) {
                retry.set(record.id, Date.now() + 5000);
              } else retry.delete(record.id);
              if (result.status === 'open' || result.status === 'closed') await saveTemplate(entry, result, result.endTime!);
              if (firstLive) noteLiveEntryWebTry(record.id, read(record)?.monitorResult ? { computed: true }
                : { reason: result.reason || (result.status === 'waiting' ? '持仓监测等待中' : '持仓监测未给出结果（' + result.status + '）') });
              if (errors.delete(record.id)) setError(errors.values().next().value ?? '');
            } catch (cause) {
              if (lifetime.signal.aborted) return;
              if (firstLive) noteLiveEntryWebTry(record.id, { reason: cause instanceof Error ? cause.message : '持仓监测行情待重试' });
              retry.set(record.id, Date.now() + 5000);
              if (auditControl && cause instanceof Error && /network|fetch|timed? ?out|timeout|socket|econn|网络|断开|超时|HTTP 5\d\d/i.test(cause.message))
                failedThrough.set(record.id,target);
              errors.set(record.id, record.sample.source.symbol + ' · ' + (cause instanceof Error ? cause.message : '持仓监测行情待重试'));
              setError(errors.values().next().value ?? '');
            }
          })),
          settings && legacy.length ? (async () => {
              const tasks = legacy.map(({ record }) => {
                const checkpoint = read(record);
                return { id: record.id, source: record.sample.source, after: cursor(record, checkpoint),
                    ...(autoPositions ? { observeAfter: record.matchedAt!, progress: checkpoint?.progress, risk: checkpoint?.risk } : {}) };
              });
              const records = new Map(legacy.map(({ record }) => [record.id, record]));
              await readPageScreenedCda(tasks, settings.snapshot, target, lifetime.signal, async (id, result, cause) => {
                if (lifetime.signal.aborted) return;
                const record = records.get(id);
                if (!record || hasManualIntent(id)) return;
                if (!result) {
                  retry.set(id, Date.now() + 5000);
                  errors.set(id, record.sample.source.symbol + ' · ' + (cause instanceof Error ? cause.message : '等待 CDA 行情'));
                  setError(errors.values().next().value ?? '');
                  return;
                }
                if (result.pendingError) {
                  retry.set(id, Date.now() + 5000);
                  errors.set(id, record.sample.source.symbol + ' · ' + result.pendingError);
                  setError(errors.values().next().value ?? '');
                } else {
                  retry.delete(id);
                  if (errors.delete(id)) setError(errors.values().next().value ?? '');
                }
                const previous = read(record);
                const hasNewRisk = !!result.risk && result.risk.through > (previous?.risk?.through ?? 0);
                if (result.trigger || hasNewRisk || result.through > cursor(record, previous)) {
                  const alert = result.trigger && { ...result.trigger, observedAt: Date.now() };
                  await save(record, { after: result.through, alert, progress: result.progress, risk: result.risk });
                  if (result.trigger) {
                    changes.current?.postMessage('alert');
                    send();
                  } else if (result.risk?.mirror && !previous?.risk?.mirror) {
                    changes.current?.postMessage('alert');
                    publishInstantCampaigns(owner);
                  }
                }
              });
          })() : undefined,
        ]);
      }).catch(cause => {
        if (!lifetime.signal.aborted) {
          for (const {record} of due) retry.set(record.id, Date.now() + 5000);
          setError(cause instanceof Error ? cause.message : 'CDA 行情待重试');
        }
      }).finally(() => {
        if (live) opening.delete(live.record.id);
        else scanning = false;
        if (!lifetime.signal.aborted && (continueScan || Math.floor(Date.now() / step) * step > templateTarget)) tick();
      });
    };
    switchCurrent.current = async (recordId, monitor, revision) => {
      if (!autoPositions || !navigator.locks) throw Error('请在支持跨标签页并发保护的浏览器中切换');
      await navigator.locks.request(configKey + ':scan', { signal: lifetime.signal }, async () => {
        const entry = current.current.entries.find(item => item.record.id === recordId);
        if (!entry) throw Error('找不到正在持有的筛选鱼');
        const { record, round } = entry;
        if (round.liveCapturedAt != null) throw Error('该筛选鱼有实盘跟随资格，请在币安实盘持仓中管理');
        if (!round.instantMonitor || isLegacyQualityPlan(round.instantMonitor.plan)) throw Error('该持仓的原方案暂不支持接续');
        await refresh([record]);
        const saved = read(record);
        if (!saved?.monitorResult || saved.alert || saved.manual || hasManualIntent(recordId)) throw Error('持仓已卖出、等待首仓核对或正在手动管理');
        const history = saved.monitorResult.instantMonitorSwitches ?? [];
        if (history.length !== revision) throw Error('持仓方案已在别处切换，请重新选择');
        const from = history.at(-1)?.to ?? round.instantMonitor;
        if (from.templateId === monitor.templateId) throw Error('当前持仓已使用此模板');
        const closedMinute = () => Math.floor((Date.now() - CLOSE_GRACE_MS) / INSTANT_MANUAL_MINUTE) * INSTANT_MANUAL_MINUTE;
        const target = closedMinute();
        if (saved.after > target) throw Error('上一次切换等待生效，请稍后再试');
        const result = saved.after === target ? saved.monitorResult : await checkTemplate(entry, target, saved);
        if (result.status === 'closed') {
          await saveTemplate(entry, result, result.endTime!);
          throw Error('原方案已触发卖出');
        }
        if (result.endTime !== target || target !== closedMinute() || lifetime.signal.aborted || hasManualIntent(recordId)) throw Error('最新行情或手动操作等待核对，请稍后再试');
        const { marginUsdt, leverage } = instantMonitorSize(round.instantMonitor, round.instantPosition);
        const sample = instantMonitorSample(record.sample, record.matchedAt!);
        const at = Date.now();
        const next = rebaseInstantMonitor(sample, result, result.initialNotional ?? marginUsdt * leverage, from, monitor, at);
        const key = keyOf(record);
        const checkpoint = { ...saved, after: next.endTime!, monitorResult: next };
        // Old tabs see a stopped watch without sale evidence. The switched watch has its own checkpoint.
        const paused: Checkpoint = { after: checkpoint.after, alert: { at }, delivered: true };
        await writeFishPreferences([[key, paused], [instantManualCheckpointKey(key), paused], [instantMonitorCheckpointKey(key), checkpoint]]);
        checkpoints.current.set(key, checkpoint);
        setRevision(value => value + 1);
        changes.current?.postMessage('alert');
        publishInstantCampaigns(owner);
      });
      wake.current?.();
    };
    manual.current = async (input, action) => {
      if (manualPending.has(input.recordId)) throw Error('这笔仓位正在处理，请稍后再试');
      manualPending.add(input.recordId);
      const keyForIntent = intentKey(input.recordId);
      const intent = { token: crypto.randomUUID(), until: Date.now() + 60_000 };
      try { localStorage.setItem(keyForIntent, JSON.stringify(intent)); } catch { /* Same-tab intent is already visible. */ }
      const perform = async () => {
        const key = jobPrefix + encodeURIComponent(input.recordId);
        const [stored] = await readCheckpoints([key]);
        const saved = stored ?? checkpoints.current.get(key) ?? readLocal<Checkpoint>(key);
        if (validScreenedSale(saved?.alert)) throw Error('这笔仓位已经卖出');
        const orders = saved?.manual?.orders;
        if (action.kind === 'protect' && action.expectedOrders &&
          (!orders || orders.tp !== action.expectedOrders.tp || orders.sl !== action.expectedOrders.sl ||
            orders.percentage !== action.expectedOrders.percentage)) throw Error('保护委托已变化，请重新选择');
        if (action.kind === 'cancel') {
          if (action.side && action.expectedPrice != null && orders?.[action.side] !== action.expectedPrice) {
            throw Error('保护委托已变化，请重新选择');
          }
          if (!saved?.manual?.orders) return;
          await saveManual(input, saved, cancelInstantProtection(saved.manual, action.side));
          toast.success('止盈/止损委托已撤销');
          return;
        }
        let mark: { at: number; price: number };
        try {
          mark = await readInstantPositionQuote(input.source, AbortSignal.any([lifetime.signal, AbortSignal.timeout(4000)]));
          if (mark.at < input.buyAt || Date.now() - mark.at > 20_000) throw Error('标记价格已延迟');
        } catch {
          mark = await markPageInstantPosition(input, lifetime.signal);
          if (Date.now() - mark.at > 120_000) throw Error('行情已延迟，请稍后重试');
        }
        if (lifetime.signal.aborted) throw Error('操作已取消');
        const at = Math.max(Date.now(), mark.at, input.buyAt + 1, saved?.manual?.fills.at(-1)?.at ?? 0);
        const through = Math.floor(at / INSTANT_MANUAL_MINUTE) * INSTANT_MANUAL_MINUTE;
        const state: InstantManualExecution = saved?.manual ?? {
          version: INSTANT_MANUAL_EXECUTION, startedAt: at, entryPrice: input.entryPrice, through, fills: [],
        };
        const held = instantPositionValuation(input, saved?.monitorResult, saved?.risk?.mirror, mark.price, state);
        if (!(held.remainingQuantity > 0)) throw Error('这笔仓位已经卖出');
        const display = instantPositionDisplay(input, held);
        if (action.kind === 'protect') {
          validateInstantManualLevels(action.levels, mark.price);
          const { tp, sl, percentage } = action.levels;
          for (const [label, price] of [['止盈', tp], ['止损', sl]] as const) {
            if (price == null) continue;
            const lot = cardCloseLotSize(input.source.symbol, [display], percentage / 100, price, 'tpsl', limitMode()).refusal;
            if (lot) throw Error(`${label}（${percentage}% 仓位）：${lot.title}`);
          }
          await saveManual(input, saved, { ...state, orders: action.levels, ordersAt: at, through });
          toast.success('止盈/止损委托已下达', {
            description: `TP: ${tp || '-'} / SL: ${sl || '-'} · ${percentage}% 仓位`,
          });
          return;
        }
        const { fraction } = action;
        if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) throw Error('平仓数量无效');
        const lot = action.all ? null : cardCloseLotSize(input.source.symbol, [display], fraction, mark.price, 'market-close', limitMode()).refusal;
        if (lot) throw Error(`市价平仓：${lot.title}。请分次市价平仓，或设 100% 止盈止损。`);
        const next = applyInstantManualFill({ ...state, through, ordersAt: at }, { at, priceAt: mark.at, price: mark.price, fraction, reason: 'manual' });
        await saveManual(input, saved, next);
        toast.success(`市价平仓成功，已结算盈亏：${formatSignedUSDT((held.pnl ?? 0) * fraction)} USDT`, {
          description: `${input.source.symbol} · 消化吸收模拟 · ${+(fraction * 100).toPrecision(8)}% 仓位`,
        });
      };
      try {
        if (navigator.locks) await navigator.locks.request(configKey + ':scan', { signal: lifetime.signal }, perform);
        else {
          if (scanning) throw Error('正在核对自动卖出，请稍后重试');
          scanning = true;
          try { await perform(); } finally { scanning = false; }
        }
      } finally {
        try {
          if (readLocal<typeof intent>(keyForIntent)?.token === intent.token) localStorage.removeItem(keyForIntent);
        } catch { /* An abandoned intent expires automatically. */ }
        manualPending.delete(input.recordId);
        retry.delete(input.recordId);
        wake.current?.();
      }
    };
    const auditTimer=auditControl && autoPositions ? window.setInterval(()=>void auditTick(),5000) : undefined;
    wake.current = tick;
    let timer: number | undefined;
    let closeTimer: number | undefined;
    const scheduleClose = () => {
      const remaining = INSTANT_MANUAL_MINUTE - Date.now() % INSTANT_MANUAL_MINUTE;
      closeTimer = window.setTimeout(() => {
        scheduleClose();
        tick();
      }, remaining);
    };
    setPoll.current = enabled => {
      if (enabled && autoPositions && closeTimer === undefined) scheduleClose();
      if (!enabled && closeTimer !== undefined) {
        window.clearTimeout(closeTimer);
        closeTimer = undefined;
      }
      if (enabled && timer === undefined) timer = window.setInterval(tick, POLL_MS);
      else if (!enabled && timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const onOnline=()=>{
      if (auditControl && autoPositions) {
        reconnectedThrough=Math.floor(Date.now()/60000)*60000;
        try {localStorage.setItem(onlineKey,JSON.stringify(reconnectedThrough));} catch { /* Retained for this page. */ }
      }
      tick();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => {
      lifetime.abort();
      window.clearInterval(auditTimer);
      wake.current = undefined;
      manual.current = undefined;
      switchCurrent.current = undefined;
      setPoll.current?.(false);
      setPoll.current = undefined;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [configKey, jobPrefix, owner, activeSettings, autoPositions, readCheckpoints, auditControl]);

  useEffect(() => { wake.current?.(); }, [entries, notify.config]);
  const counts = useMemo(() => {
    const streamSymbols = new Set<string>();
    if (autoPositions && ready && owner) for (const {paperAdmission:receipt,sample} of library?.records ?? []) {
      if (receipt?.state==='unverified' && Date.now()-receipt.capturedAt<PAPER_ENTRY_MAX_AGE_MS &&
          (sample.source.exchange??'binance')==='binance' && /^[\p{L}\d]+USDT$/u.test(sample.source.symbol))
        streamSymbols.add(sample.source.symbol);
    }
    let active = 0, awaitingMail = 0, watching = false;
    for (const { record, round } of entries) {
      const key = jobPrefix + encodeURIComponent(record.id);
      const checkpoint = checkpoints.current.get(key) ?? readLocal<Checkpoint>(key);
      if (!checkpoint?.alert || awaitingSimulatedExit(checkpoint)) {
        if(!record.liveOnlyMatchedAt) active++;
        const source = record.sample.source;
        const opening = !checkpoint?.monitorResult && round.liveCapturedAt && Date.now()-round.liveCapturedAt<liveEntryRule(liveEntryVersionOf(round.instantMonitor?.plan)).windowMs;
        if (round.instantMonitor && (opening || checkpoint?.monitorResult?.status === 'open') && !checkpoint?.manual
          && (source.exchange ?? 'binance') === 'binance' && /^[\p{L}\d]+USDT$/u.test(source.symbol)) {
          streamSymbols.add(source.symbol);
        }
        if (!checkpoint?.manual || checkpoint.manual.orders) watching = true;
      }
      if (!record.liveOnlyMatchedAt && checkpoint?.alert && !checkpoint.delivered) awaitingMail++;
    }
    return { active, awaitingMail, watching, streamSymbols: [...streamSymbols].sort().join(',') };
  }, [entries, jobPrefix, revision, autoPositions, ready, owner, library?.records]);
  useEffect(() => {
    if (!autoPositions || !counts.streamSymbols || typeof WebSocket === 'undefined') return;
    return watchInstantMinuteStreams(counts.streamSymbols.split(','), () => wake.current?.());
  }, [autoPositions, owner, counts.streamSymbols]);
  const shouldPoll = counts.watching || (counts.awaitingMail > 0 && notify.config.enabled && !fishNotifyMissing(notify.config));
  useEffect(() => { setPoll.current?.(shouldPoll); }, [shouldPoll, configKey, activeSettings, autoPositions]);

  const { alerts, monitorResults } = useMemo(() => {
    const alerts = new Map<string, ScreenedCdaTrigger>(), monitorResults = new Map<string, QualityResult>();
    for (const { record } of [...(localSales ?? []), ...admitted]) {
      const key = jobPrefix + encodeURIComponent(record.id);
      const saved = checkpoints.current.get(key);
      const alert = (saved ?? readLocal<Checkpoint>(key))?.alert;
      if (validScreenedSale(alert)) alerts.set(record.id, alert);
      if (saved?.monitorResult) monitorResults.set(record.id, saved.monitorResult);
    }
    return { alerts, monitorResults };
  }, [admitted, localSales, jobPrefix, revision]);
  const mailIssue = settings && counts.awaitingMail ? !notify.config.enabled ? '邮件提醒已关闭' : fishNotifyMissing(notify.config) : '';
  const { mirrorFills, manualPositions } = useMemo(() => {
    const mirrorFills = new Map<string, NonNullable<ScreenedPriceProgress['mirror']>>();
    const manualPositions = new Map<string, InstantManualExecution>();
    for (const { record } of admitted) {
      const saved = checkpoints.current.get(jobPrefix + encodeURIComponent(record.id));
      const fill = saved?.alert?.mirror ?? saved?.risk?.mirror;
      if (fill) mirrorFills.set(record.id, fill);
      if (saved?.manual) manualPositions.set(record.id, saved.manual);
    }
    return { mirrorFills, manualPositions };
  }, [admitted, jobPrefix, revision]);
  const watchdogRows = useMemo<PaperWatchdogRow[]>(() => {
    const byId = new Map<string, PaperWatchdogRow>();
    for (const { record } of [...(localSales ?? []), ...entries]) {
      if(record.liveOnlyMatchedAt) continue;
      const key = jobPrefix + encodeURIComponent(record.id);
      const saved = checkpoints.current.get(key) ?? readLocal<Checkpoint>(key);
      if (!saved) continue;
      const result = saved.monitorResult;
      const pendingExit = awaitingSimulatedExit(saved);
      // Manual exits retain the last automatic snapshot. Only a validated full
      // sale supersedes it; a pending template exit still needs monitoring.
      const manualClosed = saved.alert?.evidence?.version === INSTANT_MANUAL_EXECUTION && validScreenedSale(saved.alert);
      const open = !manualClosed && (result ? result.status === 'open'
        : (!saved.alert && (!saved.manual || !!saved.manual.orders) && !!record.matchedAt));
      const evaluatedAt = saved.manual ? saved.manual.through : (saved.after ?? result?.evaluatedAt ?? record.matchedAt);
      byId.set(record.id, {
        id: record.id,
        symbol: record.sample.source.symbol,
        open,
        evaluatedAt,
        pendingExitAt: pendingExit && !manualClosed ? (saved.alert?.observedAt ?? result?.pendingExit?.at) : undefined,
        alertAt: saved.alert ? (saved.alert.observedAt ?? saved.alert.at) : undefined,
        mailPending: !!saved.alert && !saved.delivered,
      });
    }
    return [...byId.values()];
  }, [entries, localSales, jobPrefix, revision]);
  return { simulatedAudit, enabled: !!activeSettings, managePosition, switchMonitor, manualPositions, mirrorFills, monitorResults, saving, error: error || mailIssue || '', setEnabled, alerts, admitted, localSales, hasPendingSaleMail: !!owner && savedSales?.owner === owner && savedSales.pendingMail, active: counts.active, awaitingMail: counts.awaitingMail, watchdogRows };
}
