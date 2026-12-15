import { backgroundChoices, defaultsToPinBelow, isFullWindowPinChoice, PIN_RATIO_METRIC, pinInitialThreshold } from '@/lib/fish/backgroundRegistry';
import { makeQualityBuyFilter, qualityFilterChoiceKey } from '@/lib/fish/qualityFilters';
import { INDICATOR_ENTRY_VETO_VERSION } from '@/lib/fish/qualityAdditionVeto';
import { InvestigationEnabled } from './InvestigationEnabled';
import { FishSettingsHelp } from './FishSettingsHelp';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { FISH_CAPTURE_EXCLUSIONS_KEY, currentCaptureKey, captureNextKeys } from '@/lib/fish/accountSettings';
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

// Only the capture editor offers this preset. Never seed persisted or running rules on read.
function pinPreset(rows: IndicatorVetoDraft[], applyValues = false): IndicatorVetoDraft[] {
  const existing = new Set(rows.map(row => qualityFilterChoiceKey(row.base)));
  const updated = rows.map((row):IndicatorVetoDraft => {
    const key = qualityFilterChoiceKey(row.base);
    if (!isFullWindowPinChoice(key)) return row;
    const enabled = row.base.metric !== PIN_RATIO_METRIC;
    if (!applyValues || !enabled) return {...row, enabled};
    return {...row, enabled, threshold:pinInitialThreshold(key,'occamB'),
      base:{...row.base, direction:defaultsToPinBelow(key)?'<':'>='}};
  });
  for (const {key} of backgroundChoices) {
    if (!isFullWindowPinChoice(key) || existing.has(key)) continue;
    const below = defaultsToPinBelow(key);
    const {label,metric,snapshot} = makeQualityBuyFilter(key,below?'<':'>',0,true,[]);
    updated.push({
      base:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:below?'<':'>=',threshold:0},
      enabled:metric !== PIN_RATIO_METRIC, threshold:pinInitialThreshold(key,'occamB'),
    });
  }
  return updated;
}

export function useCaptureExclusionState(owner: string | null, visible: boolean) {
  const prefix = getUserPrefix(owner);
  const key = prefix + currentCaptureKey(prefix,FISH_CAPTURE_EXCLUSIONS_KEY);
  const nextKey = prefix + captureNextKeys[FISH_CAPTURE_EXCLUSIONS_KEY];
  const subscribe = useCallback((refresh: () => void) => {
    const stop = subscribePersistedStateHydration(key, refresh);
    const stopNext = subscribePersistedStateHydration(nextKey, refresh);
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === nextKey || event.key === null) refresh(); };
    window.addEventListener('storage', storage);
    return () => { stop(); stopNext(); window.removeEventListener('storage', storage); };
  }, [key,nextKey]);
  const raw = useSyncExternalStore(subscribe, () => readPersistedStateRaw(prefix+currentCaptureKey(prefix,FISH_CAPTURE_EXCLUSIONS_KEY)));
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
  const pending = !!owner && raw === null && confirmedEmpty !== key;
  const defaults = useMemo(() => visible && !pending && raw === null ? pinPreset([]) : undefined, [visible, pending, raw]);
  return {key, raw, pending, defaults};
}

export function FishCaptureExclusions({ state, locked, draft, onDraft }: {
  state: ReturnType<typeof useCaptureExclusionState>; locked: boolean; draft?: IndicatorVetoDraft[]; onDraft: (rows: IndicatorVetoDraft[]) => void;
}) {
  const {raw, pending, defaults} = state;
  const [open, setOpen] = useState(false);
  let saved: CaptureExclusions = [];
  let error = '';
  try { saved = validateCaptureExclusions(JSON.parse(raw ?? '[]')); }
  catch { error = '已保存的排除条件无法读取，命中后需核验才能入选。'; }
  const rows = draft ?? defaults ?? indicatorVetoDrafts(saved) ?? [];
  const hint = draft ? `已选 ${draft.filter(rule => rule.enabled).length} 项 · 未保存`
    : defaults ? '默认勾选 4 项 · 保存后生效' : error ? '读取失败' : pending
      ? '待读取' : `已启用 ${saved.filter(rule => rule.enabled).length} 项`;
  const toolbar = <>
    <FishSettingsHelp label="指标排除说明"><p>捕捞命中后只核对该标的。先查币种黑名单，再查已启用的指标排除条件。指标取本轮捕捞时刻已收盘的 K 线。完整窗口的插针次数、比值和差值未满窗时只跳过本条，继续核对其他条件。下针为零时比值无读数，差值仍按上针次数减下针次数计算。行情读取失败或其他指标读数缺失时跳过该标的。</p></FishSettingsHelp>
    <div className="flex flex-wrap items-center gap-1 text-[11px]">
      <span className="text-muted-foreground">插针预设</span>
      <button type="button" className="rounded border px-2 py-1 disabled:opacity-50" disabled={locked || pending || !!error}
        onClick={() => onDraft(pinPreset(rows))}>默认勾选四项</button>
      <button type="button" className="rounded border px-2 py-1 disabled:opacity-50" disabled={locked || pending || !!error}
        onClick={() => onDraft(pinPreset(rows, true))}>套用 B 数值</button>
      <FishSettingsHelp label="插针预设说明">
        <p>默认勾选上针、下针、合计和差值，关闭比值。仅套用勾选会保留已有参数。</p>
        <p>方案 B 同时设置上针＜8、下针≥16、合计＜19、差值＜−5，保留调查窗口。保存后生效。</p>
      </FishSettingsHelp>
    </div>
  </>;
  return <FishCaptureSettingsSection title="算法条件" hint={hint} onToggle={event => setOpen(event.currentTarget.open)}>
    {open && <div className="mt-2 space-y-2">
      {pending && <p className="text-xs text-muted-foreground">正在读取账号排除条件，读取完成后可编辑。</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <CaptureExclusionFields pinPreset="occamB" help={toolbar} rows={rows}
        enabled={!locked && !pending && !error} onChange={onDraft}/>
    </div>}
  </FishCaptureSettingsSection>;
}
