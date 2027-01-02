import {PAPER_LOSS_COOLDOWN} from '@/lib/fish/paperLossCooldown';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getUnpersistedStateMetadata, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import {hasMemory5} from '@/lib/fish/razorLimits';
import { FISH_INSTANT_MONITOR_V11_KEY,FISH_INSTANT_MONITOR_V10_KEY,FISH_INSTANT_MONITOR_V9_KEY,FISH_INSTANT_MONITOR_V8_KEY, FISH_INSTANT_MONITOR_V7_KEY, FISH_INSTANT_MONITOR_V6_KEY, FISH_INSTANT_MONITOR_V5_KEY, FISH_INSTANT_MONITOR_V4_KEY, FISH_INSTANT_MONITOR_V3_KEY, FISH_INSTANT_MONITOR_V2_KEY, FISH_INSTANT_MONITOR_KEY, monitorPreferenceKey, monitorPreferenceKeys, type MonitorPreferenceKey, INSTANT_TEMPLATE_MONITOR, instantMonitorTemplateIssue, readInstantMonitorSettings, type InstantMonitorPlanChoice } from '@/lib/fish/instantMonitorSettings';
import { readFishPreferences, updateFishPreference } from '@/lib/fish/fishPreferencesDb';
import { pushSimStateImmediately, sameJsonContent } from '@/lib/simStateSync';

type Backup = { raw: string; savedAt: number; synced?: true };
const backupKey = (owner: string, key: MonitorPreferenceKey) =>
  (key === FISH_INSTANT_MONITOR_V11_KEY ? 'instant-monitor-settings.v11/' : key === FISH_INSTANT_MONITOR_V10_KEY ? 'instant-monitor-settings.v10/' : key === FISH_INSTANT_MONITOR_V9_KEY ? 'instant-monitor-settings.v9/' : key === FISH_INSTANT_MONITOR_V8_KEY ? 'instant-monitor-settings.v8/' : key === FISH_INSTANT_MONITOR_V7_KEY ? 'instant-monitor-settings.v7/' : key === FISH_INSTANT_MONITOR_V6_KEY ? 'instant-monitor-settings.v6/' : key === FISH_INSTANT_MONITOR_V5_KEY ? 'instant-monitor-settings.v5/' : key === FISH_INSTANT_MONITOR_V4_KEY ? 'instant-monitor-settings.v4/' : key === FISH_INSTANT_MONITOR_V3_KEY ? 'instant-monitor-settings.v3/' : key === FISH_INSTANT_MONITOR_V2_KEY ? 'instant-monitor-settings.v2/' : 'instant-monitor-settings.v1/') + encodeURIComponent(owner);
const syncOptions = { preference: true, waitForRetry: true };
type Pending = { owner: string; preference: MonitorPreferenceKey; backup: Backup; localBackup?: Promise<boolean> };

async function markBackupSynced(owner: string, preference: MonitorPreferenceKey, backup: Backup) {
  try {
    if (typeof indexedDB === 'undefined') return;
    await updateFishPreference<Backup | null>(backupKey(owner, preference), previous =>
      previous?.raw === backup.raw && previous.savedAt === backup.savedAt ? { ...previous, synced: true } : previous ?? null);
  } catch { /* The server already confirmed the snapshot. */ }
}

export function useInstantMonitorSettings(owner: string | undefined) {
  const [saved, setSaved] = useState(() => ({ owner, settings: owner ? readInstantMonitorSettings(owner) : undefined }));
  const [pendingOwner, setPendingOwner] = useState<string>();
  const [restore, setRestore] = useState<{ owner: string; ok: boolean }>();
  const inFlight = useRef<{ item: Pending; result: Promise<boolean> }>();
  const pending = useRef<Pending>();
  const retryTimer = useRef<ReturnType<typeof setTimeout>>();
  const retryDelay = useRef(1_000);
  const syncPending = useCallback(function sync(): Promise<boolean> {
    const item = pending.current;
    if (!item || item.owner !== owner) return Promise.resolve(false);
    if (inFlight.current?.item === item) return inFlight.current.result;
    clearTimeout(retryTimer.current);
    const raw = readPersistedStateRaw(getUserPrefix(owner) + item.preference);
    if (item.preference !== monitorPreferenceKey(owner) || raw === null || !sameJsonContent(raw, item.backup.raw)) {
      // Another tab replaced the local selection. Do not send the superseded copy.
      pending.current = undefined;
      setPendingOwner(undefined);
      return Promise.resolve(false);
    }
    const result = pushSimStateImmediately(item.owner, item.preference, JSON.parse(item.backup.raw), syncOptions)
      .catch(() => false).then(confirmed => {
        if (inFlight.current?.item === item) inFlight.current = undefined;
        if (confirmed) void Promise.resolve(item.localBackup).then(() => markBackupSynced(item.owner, item.preference, item.backup));
        if (pending.current !== item) return confirmed;
        if (confirmed) {
          pending.current = undefined;
          setPendingOwner(undefined);
        } else if (navigator.onLine !== false) {
          retryTimer.current = setTimeout(sync, retryDelay.current);
          retryDelay.current = Math.min(30_000, retryDelay.current * 2);
        }
        return confirmed;
      });
    inFlight.current = { item, result };
    return result;
  }, [owner]);
  useEffect(() => {
    if (!owner) return;
    const keys = monitorPreferenceKeys.map(k => getUserPrefix(owner) + k);
    const refresh = () => setSaved({ owner, settings: readInstantMonitorSettings(owner) });
    const onStorage = (event: StorageEvent) => { if (event.key && keys.includes(event.key)) refresh(); };
    const unsubscribe = keys.map(key => subscribePersistedStateHydration(key, refresh));
    window.addEventListener('storage', onStorage);
    refresh();

    let active = true;
    const onOnline = () => { retryDelay.current = 1_000; void syncPending(); };
    window.addEventListener('online', onOnline);

    const initial = keys.map(key => readPersistedStateRaw(key));
    const restoreBackup = async () => {
      if (typeof indexedDB === 'undefined') return;
      const backups = await readFishPreferences<Backup | null>(monitorPreferenceKeys.map(k => backupKey(owner, k)));
      const preference = monitorPreferenceKeys.find((k,i)=>initial[i]!==null||backups[i])??FISH_INSTANT_MONITOR_KEY;
      const index = monitorPreferenceKeys.indexOf(preference);
      const backup = backups[index], key = keys[index], startingRaw = initial[index];
      if (!active || !backup || pending.current || inFlight.current || readPersistedStateRaw(key) !== startingRaw ||
        (preference === FISH_INSTANT_MONITOR_KEY && monitorPreferenceKey(owner) !== preference)) return;
      const metadata = getUnpersistedStateMetadata(key);
      let shadow = 0;
      try { shadow = Number(localStorage.getItem(key + '__syncts')) || 0; } catch { /* Storage unavailable. */ }
      const existingAt = Math.max(shadow, metadata?.updatedAt ?? 0);
      const matchesBackup = startingRaw !== null && sameJsonContent(startingRaw, backup.raw);
      if (matchesBackup && backup.synced) return;
      if (startingRaw !== null && !matchesBackup && existingAt >= backup.savedAt) return;

      if (!matchesBackup) {
        writePersistedStateRaw(key, backup.raw, backup.synced ? { source: 'remote', updatedAt: backup.savedAt } : undefined);
      }
      if (!backup.synced) {
        pending.current = { owner, preference, backup };
        setPendingOwner(owner);
        if (navigator.onLine !== false) onOnline();
      }
    };
    let retry: ReturnType<typeof setTimeout>;
    const read = () => void restoreBackup().then(() => {
      if (active) setRestore({ owner, ok: true });
    }, () => {
      if (active) { setRestore({ owner, ok: false }); retry = setTimeout(read, 15_000); }
    });
    read();
    return () => {
      active = false; clearTimeout(retry); clearTimeout(retryTimer.current);
      unsubscribe.forEach(stop => stop());
      window.removeEventListener('online', onOnline);
      window.removeEventListener('storage', onStorage);
      if (pending.current?.owner === owner) pending.current = undefined;
      setPendingOwner(current => current === owner ? undefined : current);
      if (inFlight.current?.item.owner === owner) inFlight.current = undefined;
    };
  }, [owner, syncPending]);
  const save = useCallback(async (template?: InstantMonitorPlanChoice, paperExecution?:typeof import('@/lib/fish/paperRecoveryPolicy').PAPER_RECOVERY_V3, cooldown?:boolean) => {
    if (!owner) throw new Error('请先登录后保存持仓监测设置');
    if(template?.plan.paperGap&&!paperExecution)throw Error('模拟首仓规则需要启用离线恢复 v3');
    const issue = template && instantMonitorTemplateIssue(template);
    if (issue) throw new Error(issue);
    const previousCooldown=readInstantMonitorSettings(owner)?.paperLossCooldown;
    const settings = template ? {
      ...(paperExecution && (cooldown ?? !!previousCooldown) ? {paperLossCooldown:previousCooldown??PAPER_LOSS_COOLDOWN} : {}),
      version: INSTANT_TEMPLATE_MONITOR, ...(paperExecution?{paperExecution}:{}), templateId: template.id, name: template.name, plan: structuredClone(template.plan),
    } : null;
    const preference = template?.plan.paperGap?.liveExits || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V11_KEY
      ? FISH_INSTANT_MONITOR_V11_KEY : template?.plan.paperGap?.razorB555Exit || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V10_KEY
      ? FISH_INSTANT_MONITOR_V10_KEY : template?.plan.paperGap?.razorBExit || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V9_KEY
      ? FISH_INSTANT_MONITOR_V9_KEY : template?.plan.paperGap?.additionNet55 || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V8_KEY
      ? FISH_INSTANT_MONITOR_V8_KEY : template?.plan.paperGap?.holdingNetExit || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V7_KEY
      ? FISH_INSTANT_MONITOR_V7_KEY : template?.plan.paperGap?.additionBudget || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V6_KEY ? FISH_INSTANT_MONITOR_V6_KEY : hasMemory5(template?.plan.paperGap?.doubleVeto?.capture.razors) || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V5_KEY ? FISH_INSTANT_MONITOR_V5_KEY : template?.plan.paperGap?.minuteExitPct!==undefined || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V4_KEY ? FISH_INSTANT_MONITOR_V4_KEY : template?.plan.paperGap || monitorPreferenceKey(owner)===FISH_INSTANT_MONITOR_V3_KEY ? FISH_INSTANT_MONITOR_V3_KEY : template?.plan.addition?.continuation || template?.plan.router?.structure.addition?.continuation ||
      template?.plan.router?.attack.addition?.continuation ? FISH_INSTANT_MONITOR_V2_KEY : monitorPreferenceKey(owner);
    const key = getUserPrefix(owner) + preference;
    const backup = { raw: JSON.stringify(settings), savedAt: Date.now() };
    const savedLocally = writePersistedStateRaw(key, backup.raw);
    const localBackup = (async () => {
      try {
        if (typeof indexedDB === 'undefined') return false;
        // A full localStorage must not make the frozen plan exist only in memory.
        const stored = await updateFishPreference<Backup | null>(backupKey(owner, preference), previous => {
          if (readPersistedStateRaw(key) !== backup.raw) return previous ?? null;
          return backup;
        });
        return stored?.raw === backup.raw && stored.savedAt === backup.savedAt;
      } catch { return false; }
    })();
    pending.current = { owner, preference, backup, localBackup };
    retryDelay.current = 1_000;
    setPendingOwner(owner);
    const cloudSave = syncPending();

    // Either durable destination can acknowledge the save while the other is stalled.
    const localSave = savedLocally ? Promise.resolve(true) : localBackup;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const confirmed = await Promise.race([
        localSave.then(success => success || cloudSave),
        cloudSave.then(success => success || localSave),
        new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), 20_000); }),
      ]);
      if (confirmed && readPersistedStateRaw(key) === backup.raw) return;
      throw new Error('本机和云端暂未确认保存，请保留页面并重试。');
    } finally {
      clearTimeout(timeout);
    }
  }, [owner, syncPending]);
  return { restoreStatus: restore?.owner !== owner || !restore ? 'loading' as const : restore.ok ? 'ready' as const : 'error' as const, settings: saved.owner === owner ? saved.settings : undefined, save, pendingCloud: !!owner && pendingOwner === owner };
}
