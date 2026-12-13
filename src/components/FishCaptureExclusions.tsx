import { InvestigationEnabled } from './InvestigationEnabled';
import { FishSettingsHelp } from './FishSettingsHelp';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { FISH_CAPTURE_EXCLUSIONS_KEY } from '@/lib/fish/accountSettings';
import { validateCaptureExclusions, type CaptureExclusions } from '@/lib/fish/captureExclusions';
import { indicatorVetoDrafts, type IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import { notifyPersistedStateHydrated, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { ensureCaptureExclusionsReady, persistFishAccountPreference } from '@/hooks/useFishAccountSettings';
import { FishIndicatorEntryVetoFields } from './FishIndicatorEntryVetoFields';
import { FishCaptureSettingsSection } from './FishCaptureSettingsSection';

// A submission awaiting acknowledgement belongs to this account and browser tab.
// Keep it separate from active rules so reopening the page never submits a draft.
export function readSubmittedExclusions(prefix: string): IndicatorVetoDraft[] | undefined {
  try {
    const raw = sessionStorage.getItem(prefix + FISH_CAPTURE_EXCLUSIONS_KEY);
    return raw === null ? undefined : indicatorVetoDrafts(validateCaptureExclusions(JSON.parse(raw))) ?? [];
  } catch { return undefined; }
}

export function rememberSubmittedExclusions(prefix: string, rules?: CaptureExclusions) {
  try {
    const key = prefix + FISH_CAPTURE_EXCLUSIONS_KEY;
    if (rules === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(rules));
  } catch { /* The editor still retains the draft when tab storage is unavailable. */ }
}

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
  return <InvestigationEnabled.Provider value={true}><FishIndicatorEntryVetoFields {...props} definitions={definitions}/></InvestigationEnabled.Provider>;
}

export function FishCaptureExclusions({ owner, visible, locked, draft, onDraft }: {
  owner: string | null; visible: boolean; locked: boolean; draft?: IndicatorVetoDraft[]; onDraft: (rows?: IndicatorVetoDraft[]) => void;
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
  const [confirmedEmpty, setConfirmedEmpty] = useState<string>();
  useEffect(() => {
    if (!visible || !owner || raw !== null || confirmedEmpty === key) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    const check = () => {
      void ensureCaptureExclusionsReady(owner, controller.signal).then(() => {
        if (!controller.signal.aborted && readPersistedStateRaw(key) === null) setConfirmedEmpty(key);
      }, () => { if (!controller.signal.aborted) retry = setTimeout(check, 30_000); });
    };
    check();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [owner, key, raw, visible, confirmedEmpty]);
  let saved: CaptureExclusions = [];
  let error = '';
  try { saved = validateCaptureExclusions(JSON.parse(raw ?? '[]')); }
  catch { error = '已保存的排除条件无法读取，命中后需核验才能入选。'; }
  const hint = draft ? `已选 ${draft.filter(rule => rule.enabled).length} 项 · 未保存`
    : error ? '读取失败' : owner && raw === null && confirmedEmpty !== key
      ? '待读取' : `已启用 ${saved.filter(rule => rule.enabled).length} 项`;
  return <FishCaptureSettingsSection title="指标排除" hint={hint} onToggle={event => setOpen(event.currentTarget.open)}>
    {open && <div className="mt-2 space-y-2">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <CaptureExclusionFields help={<FishSettingsHelp label="指标排除说明"><p>捕捞命中后只核对该标的。先查币种黑名单，再查已启用的指标排除条件。指标取本轮捕捞时刻已收盘的 K 线。完整窗口的插针次数、比值和差值未满窗时只跳过本条，继续核对其他条件。下针为零时比值无读数，差值仍按上针次数减下针次数计算。行情读取失败或其他指标读数缺失时跳过该标的。</p></FishSettingsHelp>} rows={draft ?? indicatorVetoDrafts(saved) ?? []}
        enabled={!locked} onChange={onDraft}/>
    </div>}
  </FishCaptureSettingsSection>;
}
