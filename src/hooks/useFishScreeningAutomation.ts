import {attemptKey} from '@/lib/fish/instantSeat';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TradeSignal } from '@/lib/signalLibrary';
import { fishEmailQuotaRetryAt, fishMailStale, fishNotifyMissing } from '@/lib/fish/notify';
import { readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { DEFAULT_PRE_ENTRY_HOURS, FISH_AUTOMATIC_SCREENING_KEY, newInstantScreeningSettings, readAutomaticScreeningSettings, selectedPreEntryPlan } from '@/lib/fish/preEntryActivePlan';
import { TURING_SCREENING_INITIALIZATION_VERSION } from '@/lib/fish/qualityInitialization';
import { isAutomaticPreEntryRound, type PreEntryRecord, type PreEntrySettings } from '@/lib/fish/preEntryMonitor';
import { isScreeningJob, readLocalScreeningQueue, readLocalScreeningValue, readScreeningQueue, readScreeningValue,
  screeningQueueJobKey, screeningQueuePrefix, writeScreeningQueueValue, type ScreeningJob as Job, type ScreeningQueueValue } from '@/lib/fish/screeningQueue';
import type { QualityGroup } from '@/lib/fish/quality';
import { validatePreEntryThreeStage } from '@/lib/fish/preEntryThreeStage';
import { freezeSavedPlans, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { accountCaptureAllows } from '@/lib/fish/captureBlacklist';
import { ensureCaptureBlacklistReady, persistFishAccountPreference } from './useFishAccountSettings';
import { readAutomaticPreEntryCheckpoint } from '@/lib/fish/preEntryPersistence';
import type { AutomaticScreeningMatch } from './usePreEntryMonitor';
import type { FishQualityState } from './useFishQuality';
import type { useFishNotify } from './useFishNotify';

import { USDT_ENTRY_MAX_AGE_MS, LIVE_ENTRY_V2_MAX_CONFIRM_MS } from '@/lib/fish/usdtLiveEntry';

function freshCapture(job: Job, now: number) {
  return job.instantTrading && job.liveCapturedAt !== undefined && now >= job.liveCapturedAt && now - job.liveCapturedAt <= USDT_ENTRY_MAX_AGE_MS;
}

const MINUTE = 60_000;
const SCAN_NOTICE_MS = 30_000;
export const screenedFishMailLock = (owner: string) => screeningQueuePrefix(owner) + 'mail';

type ScanIssue = { stage: string; at: number; retryAfter: number; waiting?: boolean };

// Keep a short, tab-local diagnostic trail without storing signals, settings or raw network errors.
function noteScan(prefix: string, job: Job, stage: string, event: string, reason?: unknown) {
  try {
    const key = prefix + 'scan-diagnostics';
    const previous: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    const name = reason instanceof Error && /^[A-Za-z]{1,48}$/.test(reason.name) ? reason.name : undefined;
    const detail = reason instanceof Error && /^(账号捕捞黑名单读取超时|黑名单设置已变更，需重新确认|捕捞账号尚未就绪或已切换|捕捞账号已切换|账号捕捞黑名单的云端存储不可用|尚未读取账号的捕捞黑名单|入选库存储超时|入选库存储不可用|读取自动筛选进度失败)$/.test(reason.message) ? reason.message : undefined;
    sessionStorage.setItem(key, JSON.stringify([...(Array.isArray(previous) ? previous.slice(-19) : []),
      { at: Date.now(), id: job.id, stage, event, name, detail }]));
  } catch { /* Diagnostics must never block processing. */ }
}

function createQueueSession(owner?: string) {
  const prefix = owner ? screeningQueuePrefix(owner) : '';
  return {
    prefix,
    entries: prefix ? readLocalScreeningQueue(prefix) : new Map<string, ScreeningQueueValue>(),
    scanIssues: new Map<string, ScanIssue>(),
    pendingWrites: new Map<string, ScreeningQueueValue>(),
    failedWrites: new Set<string>(),
    ready: typeof indexedDB === 'undefined',
    readFailed: false,
    channel: undefined as BroadcastChannel | undefined,
    tails: new Map<string, Promise<boolean>>(),
  };
}

type Monitor = NonNullable<FishQualityState['preEntry']>;

/** The authenticated app shell owns capture work and email receipts across panel changes. */
export function useFishScreeningAutomation(owner: string | undefined, ready: boolean, monitor: Monitor | undefined, notify: ReturnType<typeof useFishNotify>, positionReady = true, preferencesReady = true) {
  const [saved, setSaved] = useState(() => ({ owner, value: owner ? readAutomaticScreeningSettings(owner) : undefined }));
  const settings = saved.owner === owner ? saved.value : owner ? readAutomaticScreeningSettings(owner) : undefined;
  useEffect(() => {
    if (!owner) return;
    const key = getUserPrefix(owner) + FISH_AUTOMATIC_SCREENING_KEY;
    const refresh = () => setSaved({ owner, value: readAutomaticScreeningSettings(owner) });
    const onStorage = (event: StorageEvent) => { if (event.key === key) refresh(); };
    const unsubscribe = subscribePersistedStateHydration(key, refresh);
    window.addEventListener('storage', onStorage);
    refresh();
    return () => { unsubscribe(); window.removeEventListener('storage', onStorage); };
  }, [owner]);

  const saveSettings = useCallback(async (plans: QualityGroup[], hours: number, enabled = true) => {
    if (!owner) throw Error('请先登录后保存筛选鱼条件');
    const previous = readAutomaticScreeningSettings(owner);
    const updatedAt = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1);
    if (!enabled) {
      await persistFishAccountPreference(owner, FISH_AUTOMATIC_SCREENING_KEY, {
        plans: previous?.plans ?? [], hours: previous?.hours ?? DEFAULT_PRE_ENTRY_HOURS, updatedAt, screeningEnabled:false,
      } satisfies PreEntrySettings);
      return;
    }
    if (!Number.isFinite(hours) || hours <= 0 || hours > 8784) throw Error('单标的筛选时限须大于 0 且不超过 8784 小时');
    if (plans.length !== 1 || !plans[0].preEntryThreeStage) throw Error('请保存一套三阶筛选方案');
    if (plans[0].initialization === TURING_SCREENING_INITIALIZATION_VERSION) throw Error('图灵杯方案适用于手动回放，请为新鱼选择常规筛选方案');
    validatePreEntryThreeStage(plans[0].preEntryThreeStage);
    const frozen = structuredClone(freezeSavedPlans(previous?.plans, plans));
    if (planVersionChanges(frozen[0]).length) throw Error('冻结的算法版本已变化，请保留原方案并使用可执行的副本');
    await persistFishAccountPreference(owner, FISH_AUTOMATIC_SCREENING_KEY, {
      plans: frozen, hours, updatedAt,
    } satisfies PreEntrySettings);
  }, [owner]);

  const queue = useMemo(() => createQueueSession(owner), [owner]);
  const { prefix } = queue;
  const pauseKey = prefix ? prefix + 'paused' : '';
  const [paused, setPaused] = useState(() => !!pauseKey && readPersistedStateRaw(pauseKey) === '1');
  const [storageIssue, setStorageIssue] = useState(false);
  const [jobs, setJobs] = useState(() => [...queue.entries.values()].filter(isScreeningJob));
  const current = useRef({ ready, monitor, notify, paused, positionReady, preferencesReady });
  current.current = { ready, monitor, notify, paused, positionReady, preferencesReady };
  const currentQueue = useRef(queue);
  currentQueue.current = queue;
  const wake = useRef<(resume?: boolean) => void>();
  const tab = useRef<string>();
  if (!tab.current) tab.current = crypto.randomUUID();

  const publish = useCallback(() => {
    if (currentQueue.current !== queue) return;
    for (const key of queue.scanIssues.keys()) {
      const value = queue.entries.get(key);
      if (!isScreeningJob(value) || value.matched) queue.scanIssues.delete(key);
    }
    setJobs([...queue.entries.values()].filter(isScreeningJob));
    setStorageIssue(queue.failedWrites.size > 0);
  }, [queue]);

  const persist = useCallback((key: string, value: ScreeningQueueValue) => {
    const previous = queue.tails.get(key);
    const write = async () => {
      if (queue.pendingWrites.get(key) !== value) return false;
      const durable = await writeScreeningQueueValue(prefix, key, value);
      if (queue.pendingWrites.get(key) === value) {
        if (durable) {
          queue.pendingWrites.delete(key);
          queue.failedWrites.delete(key);
          try { queue.channel?.postMessage(key); } catch { /* Another tab can still recover on focus. */ }
        } else queue.failedWrites.add(key);
        publish();
      }
      return durable;
    };
    const task = previous ? previous.then(write) : write();
    queue.tails.set(key, task);
    void task.then(() => { if (queue.tails.get(key) === task) queue.tails.delete(key); });
    return task;
  }, [queue, prefix, publish]);

  const save = useCallback((job: Job, done = false) => {
    const revision = Math.max(Date.now(), (queue.entries.get(job.key)?.revision ?? 0) + 1);
    const value: ScreeningQueueValue = done ? { done: true, revision } : { ...job, revision };
    queue.entries.set(job.key, value);
    queue.pendingWrites.set(job.key, value);
    publish();
    return persist(job.key, value);
  }, [queue, publish, persist]);

  const enqueueSaved = useCallback((source: TradeSignal, liveCapturedAt?: number) => {
    if (!owner) return;
    const identity = encodeURIComponent(attemptKey(source));
    const legacyKey = prefix + 'job:' + identity;
    const instantKey = prefix + 'instant-job:' + identity;
    const settings = current.current.preferencesReady ? newInstantScreeningSettings(owner) : undefined;
    const job: Job = { key: instantKey, id: 'pre-entry-auto-' + identity, source, nextCheckAt: 0,
      optionalScreening:true, settings, instantTrading: true,
      ...(liveCapturedAt !== undefined ? { liveCapturedAt } : {}) };
    const add = async () => {
      await ensureCaptureBlacklistReady(owner);
      if (currentQueue.current !== queue || !accountCaptureAllows(owner, source)) return true;
      for (const key of [legacyKey,instantKey]) {
        const pending = queue.pendingWrites.get(key);
        if (pending) return queue.tails.get(key) ?? persist(key,pending);
        if (queue.entries.has(key) || readLocalScreeningValue(key)) return true;
      }
      const prior = typeof indexedDB === 'undefined' ? [] : await Promise.all([readScreeningValue(legacyKey), readScreeningValue(instantKey)]);
      if (prior.some(Boolean) || queue.entries.has(instantKey)) return true;
      const durable = await save(job);
      if (durable) window.dispatchEvent(new CustomEvent(prefix + 'enqueued', {detail:job.key}));
      return durable;
    };
    const lock = navigator.locks;
    const added = lock ? lock.request(instantKey + ':enqueue', add).catch(add) : add();
    return added.then(saved => {
      if (currentQueue.current === queue) wake.current?.();
      if (!saved) throw Error('本机待处理队列尚未保存');
    });
  }, [owner, prefix, queue, save, persist]);
  const enqueue = useCallback((source: TradeSignal, at?: number) => { void enqueueSaved(source,at)?.catch(() => undefined); },[enqueueSaved]);

  const setAutoPaused = useCallback((value: boolean) => {
    if (!pauseKey) return;
    const durable = writePersistedStateRaw(pauseKey, value ? '1' : '0');
    if (durable) queue.failedWrites.delete(pauseKey); else queue.failedWrites.add(pauseKey);
    publish();
    current.current.paused = value;
    setPaused(value);
    if (value) current.current.monitor?.pauseAutomatic?.();
    if (!value) queueMicrotask(() => wake.current?.(true));
  }, [pauseKey, queue, publish]);

  useEffect(() => {
    if (!owner) return;
    const initialPause = readPersistedStateRaw(pauseKey) === '1';
    current.current.paused = initialPause;
    setPaused(initialPause);
    publish();
    const lifetime = new AbortController();
    const busy = { scan: false, mail: false };
    const refreshKey = async (key: string) => {
      const value = await readScreeningValue(key);
      if (lifetime.signal.aborted || queue.pendingWrites.has(key)) return;
      if (value && (value.revision ?? 0) >= (queue.entries.get(key)?.revision ?? 0)) {
        queue.entries.set(key, value);
        publish();
      }
      wake.current?.();
    };
    let loading = false;
    const hydrate = async () => {
      if (loading || lifetime.signal.aborted) return;
      loading = true;
      try {
        for (const [key, value] of await readScreeningQueue(prefix)) {
          if (lifetime.signal.aborted) return;
          if (!queue.pendingWrites.has(key) && (value.revision ?? 0) >= (queue.entries.get(key)?.revision ?? 0)) queue.entries.set(key, value);
        }
        queue.readFailed = false;
      } catch { queue.readFailed = true; }
      finally {
        loading = false;
        if (!lifetime.signal.aborted) {
          queue.ready = true;
          publish();
          wake.current?.();
        }
      }
    };
    try {
      queue.channel = new BroadcastChannel(prefix);
      queue.channel.onmessage = event => {
        if (typeof event.data === 'string' && screeningQueueJobKey(prefix, event.data)) void refreshKey(event.data);
      };
    } catch { /* Existing tabs can also signal changes through local storage. */ }
    const refresh = (event: StorageEvent) => {
      if (event.key === pauseKey) {
        const next = readPersistedStateRaw(pauseKey) === '1';
        current.current.paused = next;
        setPaused(next);
        if (next) current.current.monitor?.pauseAutomatic?.();
        else wake.current?.(true);
      }
      if (!event.key) void hydrate();
      else if (screeningQueueJobKey(prefix, event.key)) void refreshKey(event.key);
    };
    const onEnqueued = (event: Event) => { void refreshKey((event as CustomEvent<string>).detail); };
    window.addEventListener(prefix + 'enqueued', onEnqueued);
    window.addEventListener('storage', refresh);
    const readJob = async (key: string) => {
      const stored = await readScreeningValue(key);
      const previous = queue.entries.get(key);
      const value = queue.pendingWrites.get(key) ?? (stored && (stored.revision ?? 0) >= (previous?.revision ?? 0) ? stored : previous);
      if (value && value !== previous) {
        queue.entries.set(key, value);
        publish();
      }
      return isScreeningJob(value) ? value : undefined;
    };
    const exclusive = async (kind: 'scan' | 'mail', run: () => Promise<boolean | void>, onError: (cause: unknown) => void) => {
      if (busy[kind] || lifetime.signal.aborted) return;
      busy[kind] = true;
      let advanced: boolean | void = undefined;
      try {
        advanced = navigator.locks
          ? await navigator.locks.request(kind === 'mail' ? screenedFishMailLock(owner) : prefix + kind, { ifAvailable: true }, lock => lock ? run() : undefined)
          : await run();
      } catch (cause) {
        if (!lifetime.signal.aborted) onError(cause);
      } finally {
        busy[kind] = false;
        if (advanced && !lifetime.signal.aborted) queueMicrotask(() => wake.current?.());
      }
    };
    const mail = (entry: Job, match?: AutomaticScreeningMatch) => {
      const config = current.current.notify.config;
      if (config.enabled && (fishNotifyMissing(config) || fishEmailQuotaRetryAt(config, getUserPrefix(owner)))) return;
      void exclusive('mail', async () => {
        const job = await readJob(entry.key);
        if (!job || (job.nextMailAt ?? 0) > Date.now() || lifetime.signal.aborted) return;
        const saved = match ? undefined : await readAutomaticPreEntryCheckpoint(owner, job.id);
        const round = match?.round ?? saved?.rounds[0], record = match?.record ?? saved?.records[0];
        if (!round || round.id !== job.id || round.state !== 'complete' || !isAutomaticPreEntryRound(round) || record?.roundId !== job.id || record.status !== 'matched'
          || !Number.isFinite(record.matchedAt) || record.matchedAt! <= 0 || lifetime.signal.aborted) return;
        // Admissions that waited out a mail outage are dropped instead of sent late.
        if (fishMailStale(record.matchedAt)) { await save(job, true); return true; }
        const live = current.current.notify;
        if (!live.config.enabled) { await save(job, true); return true; }
        if (fishNotifyMissing(live.config) || fishEmailQuotaRetryAt(live.config, getUserPrefix(owner))) return;
        const sent = new Set(job.sent);
        const recipients = live.config.emails.filter(recipient => !sent.has(recipient));
        if (!recipients.length) { await save(job, true); return true; }
        // Keep a recovery delay if the tab closes during an unacknowledged request.
        if (!await save({ ...job, matched: true, nextMailAt: Date.now() + MINUTE })) return;
        if (lifetime.signal.aborted) return;
        const delivered = await live.sendAdmission(record, round, recipients, {
          signal: lifetime.signal,
          onRecipient: async recipient => {
            sent.add(recipient);
            const latest = await readJob(job.key);
            if (latest && !await save({ ...latest, sent: [...sent], nextMailAt: Date.now() + MINUTE })) throw Error('邮件回执保存待重试');
          },
        });
        if (lifetime.signal.aborted) return;
        const latest = await readJob(job.key);
        if (!latest) return;
        if (delivered) await save(latest, true);
        else {
          const mailFailures = (latest.mailFailures ?? 0) + 1;
          await save({ ...latest, mailFailures, nextMailAt: Date.now() + Math.min(MINUTE, 5000 * 2 ** Math.min(mailFailures - 1, 4)) });
        }
        return true;
      }, cause => noteScan(prefix, entry, '发送入选通知', '待重试', cause));
    };
    let retryAt = 0;
    const resumeJobs = new Set<string>();
    const tick = (resumeNow = false) => {
      if (lifetime.signal.aborted) return;
      if (resumeNow) for (const [key, value] of queue.entries) if (isScreeningJob(value)) resumeJobs.add(key);
      const now = Date.now();
      if (now >= retryAt && (queue.failedWrites.size || queue.readFailed)) {
        retryAt = now + 5000;
        if (queue.readFailed) void hydrate();
        for (const key of queue.failedWrites) {
          if (key === pauseKey) {
            if (writePersistedStateRaw(key, current.current.paused ? '1' : '0')) { queue.failedWrites.delete(key); publish(); }
          } else {
            const value = queue.pendingWrites.get(key);
            if (value && !queue.tails.has(key)) void persist(key, value);
          }
        }
      }
      const { ready, monitor, paused } = current.current;
      const retryStorage = queue.failedWrites.size > 0 || queue.readFailed;
      if (!queue.ready || !ready || !monitor || !(monitor.ready || monitor.instantReady && !queue.readFailed)) return retryStorage;
      const jobs = [...queue.entries.values()].filter(isScreeningJob);
      if (!jobs.length) return retryStorage;
      const ids = new Set(jobs.map(job => job.id));
      const records = new Map(monitor.library.records.filter(record => ids.has(record.roundId)).map(record => [record.roundId, record]));
      const completed = new Set(monitor.library.rounds.filter(round => ids.has(round.id) && round.state === 'complete').map(round => round.id));
      const preference = readAutomaticScreeningSettings(owner);
      const legacy = preference?.screeningEnabled === false
        ? preference.plans.length ? { ...preference, screeningEnabled:undefined } : monitor.library.settings
        : preference ?? monitor.library.settings;
      const currentChoice = current.current.preferencesReady ? newInstantScreeningSettings(owner) : undefined;
      const jobSettings = (job: Job) => job.settings ?? (job.optionalScreening ? currentChoice : legacy);
      const isMail = (job: Job) => job.matched || completed.has(job.id) && records.get(job.id)?.status === 'matched';
      const paperRetryPending = (record: PreEntryRecord | undefined) => record?.paperAdmission?.state === 'unverified' &&
        (record.paperAdmission.verification?.retryUntil ?? 0) > Date.now();
      const canScreen = (job: Job) => !paperRetryPending(records.get(job.id)) && (!job.instantTrading || current.current.positionReady) && (monitor.ready || job.instantTrading) &&
        (records.has(job.id) || jobSettings(job)?.screeningEnabled === false || jobSettings(job)?.plans.length || job.runner && !monitor.ready);
      // Ready tabs compete for the account's scan lock and reread the durable job before claiming it.
      const next = jobs.filter(job => canScreen(job) && !isMail(job) && (queue.scanIssues.get(job.key)?.retryAfter ?? 0) <= now && (resumeJobs.has(job.key) || job.nextCheckAt <= now))
        .reduce<Job | undefined>((first, job) => {
          if (!first) return job;
          const fresh = !!freshCapture(job, now);
          if (fresh !== !!freshCapture(first, now)) return fresh ? job : first;
          return job.nextCheckAt < first.nextCheckAt ? job : first;
        }, undefined);
      let stage = '获取筛选锁';
      if (next && !paused && !(monitor.automaticRunning ?? monitor.running)) void exclusive('scan', async () => {
        stage = '读取筛选队列';
        const job = await readJob(next.key);
        const active = current.current.monitor;
        if (!current.current.ready || !job || !canScreen(job) || job.matched || !resumeJobs.has(job.key) && job.nextCheckAt > Date.now() || !active?.startAutomatic
          || (active.automaticRunning ?? active.running) || current.current.paused || lifetime.signal.aborted) return;
        stage = '核对黑名单';
        await ensureCaptureBlacklistReady(owner);
        if (lifetime.signal.aborted) return;
        if (!accountCaptureAllows(owner, job.source)) return save(job, true);
        // Persist the next attempt before starting, so a reload can safely resume the same frozen round.
        const settings = jobSettings(job);
        resumeJobs.delete(job.key);
        const liveClaimedAt = job.liveCapturedAt ? job.liveClaimedAt ?? Date.now() : undefined;
        stage = '保存任务认领';
        if (!await save({ ...job, settings, liveClaimedAt,
          runner: tab.current, nextCheckAt: Date.now() + MINUTE })) return;
        if (lifetime.signal.aborted || current.current.paused || !current.current.ready) return;
        let matchedWrite: Promise<boolean> | undefined;
        stage = '执行筛选';
        await active.startAutomatic(job.id, job.source, !!job.runner && (!active.ready || job.runner !== tab.current), match => {
          const latest = queue.entries.get(job.key);
          if (!isScreeningJob(latest) || lifetime.signal.aborted) return;
          matchedWrite = save({ ...latest, matched: true });
          void matchedWrite.then(() => mail(job, match));
        }, settings, job.instantTrading, job.liveCapturedAt, liveClaimedAt);
        if (lifetime.signal.aborted) return;
        stage = '核对筛选检查点';
        if (matchedWrite) { await matchedWrite; return true; }
        const saved = await readJob(job.key);
        if (!saved || saved.matched) return true;
        const checkpoint = typeof indexedDB === 'undefined' ? undefined : await readAutomaticPreEntryCheckpoint(owner, job.id);
        const record = checkpoint?.records[0] ?? current.current.monitor?.library.records.find(record => record.roundId === job.id);
        if (paperRetryPending(record)) return true;
        if ((record?.status === 'unmatched' || record?.status === 'warming') && (checkpoint || typeof indexedDB === 'undefined')) {
          await save(saved, true);
          return true;
        }
        if (record && queue.scanIssues.delete(job.key)) noteScan(prefix, job, stage, '已读到筛选记录');
        // A previous claim alone does not establish that a frozen round ever reached storage.
        if (!record && job.runner && job.liveCapturedAt && Date.now() - job.liveCapturedAt > LIVE_ENTRY_V2_MAX_CONFIRM_MS) {
          const old = queue.scanIssues.get(job.key);
          if (!old?.waiting) noteScan(prefix, job, stage, '未读到原任务检查点');
          queue.scanIssues.set(job.key, {stage, at: old?.waiting ? old.at : Date.now(), retryAfter: 0, waiting: true});
        }
        const failures = record?.status === 'error' ? (job.failures ?? 0) + 1 : 0;
        const nextClose = (Math.floor(Date.now() / MINUTE) + 1) * MINUTE + 2000;
        await save({ ...saved, failures, nextCheckAt: failures ? Date.now() + Math.min(15, 2 ** Math.min(failures, 4)) * MINUTE : nextClose });
        return true;
      }, cause => {
        const at = Date.now();
        // A failure before claiming must not monopolize the next timer tick.
        const previous = queue.scanIssues.get(next.key);
        const issue = previous && (previous.waiting || previous.stage === stage) ? previous : { stage, at };
        queue.scanIssues.set(next.key, { ...issue, retryAfter: at + 5000 });
        noteScan(prefix, next, stage, '中断', cause);
        publish();
      });
      const pendingMail = jobs.find(job => (job.nextMailAt ?? 0) <= now && isMail(job));
      if (pendingMail) mail(pendingMail);
      const config = current.current.notify.config;
      return retryStorage || (!paused && jobs.some(job => paperRetryPending(records.get(job.id)) || canScreen(job) && !isMail(job)))
        || ((!config.enabled || !fishNotifyMissing(config)) && jobs.some(isMail));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (resumeNow = false) => {
      if (timer !== undefined) clearTimeout(timer);
      timer = tick(resumeNow) ? setTimeout(() => poll(), 1200) : undefined;
    };
    wake.current = poll;
    const onVisible = () => poll();
    const refreshAndPoll = () => { void hydrate(); poll(); };
    window.addEventListener('online', refreshAndPoll);
    window.addEventListener('focus', refreshAndPoll);
    document.addEventListener('visibilitychange', onVisible);
    void hydrate();
    poll();
    return () => {
      lifetime.abort();
      wake.current = undefined;
      clearTimeout(timer);
      window.removeEventListener(prefix + 'enqueued', onEnqueued);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('online', refreshAndPoll);
      window.removeEventListener('focus', refreshAndPoll);
      document.removeEventListener('visibilitychange', onVisible);
      queue.channel?.close();
      queue.channel = undefined;
    };
  }, [owner, pauseKey, persist, prefix, publish, queue, save]);
  useEffect(() => { wake.current?.(); }, [ready, preferencesReady, positionReady, monitor?.ready, monitor?.instantReady, monitor?.automaticRunning, monitor?.library.settings, paused, settings, notify.config, jobs.length, storageIssue]);

  const matchedIds = useMemo(() => {
    if (!jobs.length || !monitor) return undefined;
    const complete = new Set(monitor.library.rounds.filter(round => round.state === 'complete').map(round => round.id));
    return new Set(monitor.library.records.filter(record => record.status === 'matched' && complete.has(record.roundId)).map(record => record.roundId));
  }, [jobs.length, monitor?.library]);
  const pendingJobs = jobs.filter(job => !job.matched && !matchedIds?.has(job.id));
  const fallback = selectedPreEntryPlan((settings ?? monitor?.library.settings)?.plans);
  const pendingIds = pendingJobs.length && !fallback ? new Set(pendingJobs.map(job => job.id)) : undefined;
  const screeningPending = pendingJobs.length > 0 && (!!fallback
    || pendingJobs.some(job => job.optionalScreening || selectedPreEntryPlan(job.settings?.plans))
    || !!pendingIds && !!monitor?.library.records.some(record => pendingIds.has(record.roundId)));
  const directPending = pendingJobs.length > 0 && pendingJobs.every(job => job.settings?.screeningEnabled === false);
  const pending = pendingJobs.length;
  const needsArchive = (job: Job) => !job.instantTrading || job.id === monitor?.missingCheckpoint ||
    !job.optionalScreening && !fallback && !selectedPreEntryPlan(job.settings?.plans) && !job.runner;
  const needsHistory = !monitor?.ready && (pendingJobs.some(needsArchive) || !!monitor?.instantLoadError);
  let waitingReason: string | undefined;
  if (pending && !monitor?.automaticRunning && !paused) {
    if (preferencesReady && pendingJobs.some(job => job.optionalScreening && !job.settings) && owner && !newInstantScreeningSettings(owner)) waitingReason = '买前设置无效，请重新保存';
    else if (!queue.ready) waitingReason = '正在读取待筛队列';
    else if (!monitor?.ready && queue.readFailed) waitingReason = '待筛队列读取失败，正在重试';
    else if (!positionReady && pendingJobs.every(job => job.instantTrading)) waitingReason = '等待仓位设置';
    else if (needsHistory && pendingJobs.every(needsArchive)) {
      waitingReason = monitor?.missingCheckpoint ? '正在恢复该信号的原始筛选进度' : '正在恢复待处理信号的原始条件';
    }
  }
  const backgroundRecoveryOnly = pending > 0 && pendingJobs.every(job => queue.scanIssues.get(job.key)?.waiting);
  // Expiry belongs to the first interruption of this job/stage. Retrying must not renew the notice.
  const now = Date.now();
  const recentIssue = !paused && pendingJobs.flatMap(job => {
    const issue = queue.scanIssues.get(job.key);
    return issue && !issue.waiting && now < issue.at + SCAN_NOTICE_MS ? [{ job, issue }] : [];
  }).sort((a, b) => b.issue.at - a.issue.at)[0];
  const expiresAt = recentIssue ? recentIssue.issue.at + SCAN_NOTICE_MS : undefined;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(publish, Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt, publish]);
  const attemptIssue = recentIssue ? recentIssue.job.source.symbol + ' · ' + recentIssue.issue.stage + '中断，正在自动重试' : '';
  return { enqueue, enqueueSaved, paused, setAutoPaused, pending, backgroundRecoveryOnly, directPending, needsHistory, waitingReason, screeningPending, awaitingMail: jobs.length - pending, storageIssue,
    attemptIssue, settings, saveSettings };
}
