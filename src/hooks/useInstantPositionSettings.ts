import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { hydrateSimState } from '@/lib/simStateSync';
import { FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_FULL_KEY, FISH_ACCOUNT_X3_KEY } from '@/lib/fish/accountSettings';
import { assertA45Settings } from '@/lib/fish/instantA45';
import { A45_FULL_VERSION, A45_X3_VERSION } from '@/lib/fish/captureFlowSettings';
import { FISH_INSTANT_POSITION_V9_KEY, FISH_INSTANT_POSITION_V8_KEY, FISH_INSTANT_POSITION_V7_KEY, DEFAULT_INSTANT_POSITION, FISH_INSTANT_POSITION_V2_KEY, FISH_INSTANT_POSITION_V3_KEY, FISH_INSTANT_POSITION_V4_KEY, FISH_INSTANT_POSITION_V5_KEY, FISH_INSTANT_POSITION_V6_KEY, INSTANT_SETTLED_MIRROR_V5, INSTANT_REPORT_FLAT_V4, INSTANT_POSITIVE_NET_V3, INSTANT_MIRROR_WIN_V2, instantPositionPreference, instantPositionRaw, parseInstantPositionPreference,
  positionPreferenceKey, positionPreferenceKeys, type InstantPositionSettings } from '@/lib/fish/instantPositionSettings';
import { persistFishAccountPreference } from './useFishAccountSettings';

export function useInstantPositionSettings(owner?: string) {
  const keys = useMemo(() => owner ? [FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY,FISH_ACCOUNT_FULL_KEY,FISH_ACCOUNT_X3_KEY,...positionPreferenceKeys].map(key => getUserPrefix(owner) + key) : [], [owner]);
  const subscribe = useCallback((notify: () => void) => {
    if (!keys.length) return () => {};
    const unsubscribe = keys.map(key => subscribePersistedStateHydration(key, notify));
    const onStorage = (event: StorageEvent) => { if (event.key === null || keys.includes(event.key)) notify(); };
    window.addEventListener('storage', onStorage);
    return () => { unsubscribe.forEach(stop => stop()); window.removeEventListener('storage', onStorage); };
  }, [keys]);
  const raw = useSyncExternalStore(subscribe, () => {
    if (!owner) return null;
    const saved = instantPositionRaw(owner);
    return saved===null && [FISH_INSTANT_POSITION_V9_KEY,FISH_INSTANT_POSITION_V8_KEY].includes(positionPreferenceKey(owner)) ? '' : saved;
  });
  const parsed = useMemo(() => {
    try { return { settings: parseInstantPositionPreference(raw) }; }
    catch { return { settings: null, issue: '已存仓位参数无效，请重新设置' }; }
  }, [raw]);
  const save = async (settings: InstantPositionSettings | null) => {
    if (!owner) throw Error('请先登录后保存仓位设置');
    const value = instantPositionPreference(settings ?? DEFAULT_INSTANT_POSITION);
    const current = positionPreferenceKey(owner);
    if (current===FISH_INSTANT_POSITION_V9_KEY) assertA45Settings(value,A45_FULL_VERSION);
    if (current===FISH_INSTANT_POSITION_V8_KEY) assertA45Settings(value,A45_X3_VERSION);
    const preference = current===FISH_INSTANT_POSITION_V9_KEY || current===FISH_INSTANT_POSITION_V8_KEY || current===FISH_INSTANT_POSITION_V7_KEY ? current : value.adaptiveMargin?.version === INSTANT_SETTLED_MIRROR_V5 || current === FISH_INSTANT_POSITION_V6_KEY
      ? FISH_INSTANT_POSITION_V6_KEY
      : value.adaptiveMargin?.version === INSTANT_REPORT_FLAT_V4 || current === FISH_INSTANT_POSITION_V5_KEY
      ? FISH_INSTANT_POSITION_V5_KEY
      : value.adaptiveMargin?.version === INSTANT_POSITIVE_NET_V3 || current === FISH_INSTANT_POSITION_V4_KEY
      ? FISH_INSTANT_POSITION_V4_KEY
      : value.adaptiveMargin?.version === INSTANT_MIRROR_WIN_V2 || current === FISH_INSTANT_POSITION_V3_KEY
      ? FISH_INSTANT_POSITION_V3_KEY : value.adaptiveMargin ? FISH_INSTANT_POSITION_V2_KEY : current;
    await persistFishAccountPreference(owner, preference, value);
  };
  const refresh = useCallback(async () => {
    if (!owner) return;
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(10_000)
      : undefined;
    await hydrateSimState(owner, positionPreferenceKeys, signal).catch(() => undefined);
  }, [owner]);
  return { ...parsed, save, refresh, ...(owner ? { owner } : {}) };
}
