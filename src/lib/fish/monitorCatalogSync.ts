import { supabase } from '@/integrations/supabase/client';
import { monitorCatalogKeys, NEW_HOLDING_TEMPLATE_IDS_KEY } from '@/lib/qualityPlanCatalogMerge';
import { hasUnsyncedState, hydrateSimState, queueSimStatePush, pushSimStateImmediately, simStateWriteFailed } from '@/lib/simStateSync';
import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';

import { QUALITY_SAVED_PLANS_KEY, readSavedQualityPlans } from './qualitySavedPlans';

export async function confirmSavedMonitorPlans(owner:string) {
  if (getUserId() !== owner) throw Error('监测方案所属账号已切换');
  const entries = readSavedQualityPlans(owner);
  if (!entries.length) return;
  if (!await pushSimStateImmediately(owner,QUALITY_SAVED_PLANS_KEY,entries,{preference:true,waitForRetry:true})) {
    throw Error('监测方案已暂存，云端尚未确认。联网后会继续同步，也可以再次保存。');
  }
}

const watchedKeys = [...monitorCatalogKeys, NEW_HOLDING_TEMPLATE_IDS_KEY] as const;
type Revisions = Map<string, string | null>;

// The active monitor plans and their templates can be large. Poll timestamps, read changed rows only.
export async function refreshMonitorCatalogs(owner: string, revisions: Revisions, signal: AbortSignal) {
  const active = () => !signal.aborted && getUserId() === owner;
  if (!active()) return;
  const { data, error } = await supabase.from('user_sim_state').select('key,updated_at')
    .eq('user_id',owner).in('key',watchedKeys).abortSignal(signal);
  if (error || !data || !active()) return;
  const remote = new Map(data.map(row => [row.key,row.updated_at]));
  const changed = watchedKeys.filter(key => remote.has(key) && revisions.get(key) !== remote.get(key));
  if (changed.length) {
    const result = await hydrateSimState(owner,changed,signal);
    if (!active() || result.status !== 'hydrated') return;
    for (const key of changed) revisions.set(key,remote.get(key)!);
  }
  for (const key of monitorCatalogKeys) {
    // Restore an existing local catalog after an interrupted initial upload, including after a reload.
    if (!simStateWriteFailed(owner,key) && (remote.has(key) || hasUnsyncedState(owner,[key]))) continue;
    const raw = readPersistedStateRaw(getUserPrefix(owner) + key);
    if (!raw) continue;
    const entries: unknown = JSON.parse(raw);
    if (Array.isArray(entries) && entries.length) queueSimStatePush(owner,key,entries,raw);
  }
}

export function watchMonitorCatalogs(owner: string) {
  const lifetime = new AbortController(), revisions: Revisions = new Map();
  let busy = false;
  const refresh = async () => {
    if (busy || document.hidden || navigator.onLine === false || lifetime.signal.aborted) return;
    busy = true;
    try { await refreshMonitorCatalogs(owner,revisions,AbortSignal.any([lifetime.signal,AbortSignal.timeout(15_000)])); }
    catch { /* The next check repeats the unconfirmed read. */ }
    finally { busy = false; }
  };
  void refresh();
  const timer = setInterval(refresh,30_000);
  window.addEventListener('online',refresh);
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',refresh);
  return () => {
    lifetime.abort();
    clearInterval(timer);
    window.removeEventListener('online',refresh);
    window.removeEventListener('focus',refresh);
    document.removeEventListener('visibilitychange',refresh);
  };
}
