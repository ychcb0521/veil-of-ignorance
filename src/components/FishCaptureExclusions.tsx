import { useCallback, useState, useSyncExternalStore } from 'react';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { FISH_CAPTURE_EXCLUSIONS_KEY } from '@/lib/fish/accountSettings';
import { validateCaptureExclusions, type CaptureExclusions } from '@/lib/fish/captureExclusions';
import { indicatorVetoDrafts, parseIndicatorVetoRows, type IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import { notifyPersistedStateHydrated, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { persistFishAccountPreference } from '@/hooks/useFishAccountSettings';
import { FishIndicatorEntryVetoFields } from './FishIndicatorEntryVetoFields';

export async function saveCaptureExclusions(owner: string | null, rules: CaptureExclusions) {
  if (owner !== getUserId()) throw Error('捕捞账号已切换');
  validateCaptureExclusions(rules);
  if (owner) return persistFishAccountPreference(owner, FISH_CAPTURE_EXCLUSIONS_KEY, rules);
  const key = getUserPrefix(owner) + FISH_CAPTURE_EXCLUSIONS_KEY;
  if (!writePersistedStateRaw(key, JSON.stringify(rules))) throw Error('排除条件未能保存至本机');
  notifyPersistedStateHydrated(key);
}

export function CaptureExclusionFields(props: Omit<Parameters<typeof FishIndicatorEntryVetoFields>[0], 'definitions'>) {
  const definitions = useFeatureDefinitions();
  return <FishIndicatorEntryVetoFields {...props} definitions={definitions}/>;
}

export function FishCaptureExclusions({ owner, locked, draft, onDraft }: {
  owner: string | null; locked: boolean; draft?: IndicatorVetoDraft[]; onDraft: (rows?: IndicatorVetoDraft[]) => void;
}) {
  const key = getUserPrefix(owner) + FISH_CAPTURE_EXCLUSIONS_KEY;
  const subscribe = useCallback((refresh: () => void) => {
    const stop = subscribePersistedStateHydration(key, refresh);
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) refresh(); };
    window.addEventListener('storage', storage);
    return () => { stop(); window.removeEventListener('storage', storage); };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, () => readPersistedStateRaw(key));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  let saved: CaptureExclusions = [];
  let error = '';
  try { saved = validateCaptureExclusions(JSON.parse(raw ?? '[]')); }
  catch { error = '已保存的排除条件无法读取，捕捞须等待配置修复。'; }
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await saveCaptureExclusions(owner, parseIndicatorVetoRows(draft));
      onDraft(undefined);
      setMessage('已保存，下次捕捞生效');
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  return <details className="min-w-0 rounded-md border border-border/60 p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">排除模块 · 已启用 {saved.filter(rule => rule.enabled).length} 项{draft && ' · 有未保存的修改'}</summary>
    {open && <div className="mt-2 space-y-2">
      <p className="text-muted-foreground">捕捞达标且所有启用的排除条件均未命中，才入选新鱼。指标取本轮捕捞时刻已收盘的 K 线，读数缺失时跳过该标的。</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <CaptureExclusionFields rows={draft ?? indicatorVetoDrafts(saved) ?? []}
        enabled={!locked && !busy} onChange={rows => { onDraft(rows); setMessage(''); }}/>
      <button type="button" className="rounded-md border border-border/60 px-2 py-1 disabled:opacity-40"
        disabled={locked || busy || !draft} onClick={() => void save()}>保存排除条件</button>
      {message && <p role="status">{message}</p>}
    </div>}
  </details>;
}
