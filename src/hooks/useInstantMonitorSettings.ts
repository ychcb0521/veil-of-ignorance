import { useCallback, useEffect, useRef, useState } from 'react';
import { getUnpersistedStateMetadata, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { FISH_INSTANT_MONITOR_KEY, INSTANT_TEMPLATE_MONITOR, instantMonitorTemplateIssue, readInstantMonitorSettings, type InstantMonitorPlanChoice } from '@/lib/fish/instantMonitorSettings';
import { readFishPreferences, updateFishPreference } from '@/lib/fish/fishPreferencesDb';
import { pushSimStateImmediately, sameJsonContent } from '@/lib/simStateSync';

type Backup = { raw: string; savedAt: number; synced?: true };
const backupKey = (owner: string) => 'instant-monitor-settings.v1/' + encodeURIComponent(owner);
const syncOptions = { preference: true, waitForRetry: true };
type Pending = { owner: string; backup: Backup; localBackup?: Promise<boolean> };

async function markBackupSynced(owner: string, backup: Backup) {
  try {
    if (typeof indexedDB === 'undefined') return;
    await updateFishPreference<Backup | null>(backupKey(owner), previous =>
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
    const raw = readPersistedStateRaw(getUserPrefix(owner) + FISH_INSTANT_MONITOR_KEY);
    if (raw === null || !sameJsonContent(raw, item.backup.raw)) {
      // Another tab replaced the local selection. Do not send the superseded copy.
      pending.current = undefined;
      setPendingOwner(undefined);
      return Promise.resolve(false);
    }
    const result = pushSimStateImmediately(item.owner, FISH_INSTANT_MONITOR_KEY, JSON.parse(item.backup.raw), syncOptions)
      .catch(() => false).then(confirmed => {
        if (inFlight.current?.item === item) inFlight.current = undefined;
        if (confirmed) void Promise.resolve(item.localBackup).then(() => markBackupSynced(item.owner, item.backup));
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
    const key = getUserPrefix(owner) + FISH_INSTANT_MONITOR_KEY;
    const refresh = () => setSaved({ owner, settings: readInstantMonitorSettings(owner) });
    const onStorage = (event: StorageEvent) => { if (event.key === key) refresh(); };
    const unsubscribe = subscribePersistedStateHydration(key, refresh);
    window.addEventListener('storage', onStorage);
    refresh();

    let active = true;
    const onOnline = () => { retryDelay.current = 1_000; void syncPending(); };
    window.addEventListener('online', onOnline);

    const startingRaw = readPersistedStateRaw(key);
    const restoreBackup = async () => {
      const [backup] = typeof indexedDB === 'undefined' ? [] : await readFishPreferences<Backup | null>([backupKey(owner)]);
      if (!active || !backup || pending.current || inFlight.current || readPersistedStateRaw(key) !== startingRaw) return;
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
        pending.current = { owner, backup };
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
      unsubscribe();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('storage', onStorage);
      if (pending.current?.owner === owner) pending.current = undefined;
      setPendingOwner(current => current === owner ? undefined : current);
      if (inFlight.current?.item.owner === owner) inFlight.current = undefined;
    };
  }, [owner, syncPending]);
  const save = useCallback(async (template?: InstantMonitorPlanChoice, paperExecution?:typeof import('@/lib/fish/paperRecoveryPolicy').PAPER_RECOVERY_V3) => {
    if (!owner) throw new Error('请先登录后保存持仓监测设置');
    const issue = template && instantMonitorTemplateIssue(template);
    if (issue) throw new Error(issue);
    const settings = template ? {
      version: INSTANT_TEMPLATE_MONITOR, ...(paperExecution?{paperExecution}:{}), templateId: template.id, name: template.name, plan: structuredClone(template.plan),
    } : null;
    const key = getUserPrefix(owner) + FISH_INSTANT_MONITOR_KEY;
    const backup = { raw: JSON.stringify(settings), savedAt: Date.now() };
    const savedLocally = writePersistedStateRaw(key, backup.raw);
    const localBackup = (async () => {
      try {
        if (typeof indexedDB === 'undefined') return false;
        // A full localStorage must not make the frozen plan exist only in memory.
        const stored = await updateFishPreference<Backup | null>(backupKey(owner), previous => {
          if (readPersistedStateRaw(key) !== backup.raw) return previous ?? null;
          return backup;
        });
        return stored?.raw === backup.raw && stored.savedAt === backup.savedAt;
      } catch { return false; }
    })();
    pending.current = { owner, backup, localBackup };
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
