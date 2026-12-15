import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { hydrateSimState } from '@/lib/simStateSync';
import { FISH_INSTANT_POSITION_V7_KEY, DEFAULT_INSTANT_POSITION, FISH_INSTANT_POSITION_V2_KEY, FISH_INSTANT_POSITION_V3_KEY, FISH_INSTANT_POSITION_V4_KEY, FISH_INSTANT_POSITION_V5_KEY, FISH_INSTANT_POSITION_V6_KEY, INSTANT_SETTLED_MIRROR_V5, INSTANT_REPORT_FLAT_V4, INSTANT_POSITIVE_NET_V3, INSTANT_MIRROR_WIN_V2, instantPositionPreference, instantPositionRaw, parseInstantPositionPreference,
  positionPreferenceKey, positionPreferenceKeys, type InstantPositionSettings } from '@/lib/fish/instantPositionSettings';
import { persistFishAccountPreference } from './useFishAccountSettings';

export function useInstantPositionSettings(owner?: string) {
  const keys = useMemo(() => owner ? positionPreferenceKeys.map(key => getUserPrefix(owner) + key) : [], [owner]);
  const subscribe = useCallback((notify: () => void) => {
    if (!keys.length) return () => {};
    const unsubscribe = keys.map(key => subscribePersistedStateHydration(key, notify));
    const onStorage = (event: StorageEvent) => { if (event.key === null || keys.includes(event.key)) notify(); };
    window.addEventListener('storage', onStorage);
    return () => { unsubscribe.forEach(stop => stop()); window.removeEventListener('storage', onStorage); };
  }, [keys]);
  const raw = useSyncExternalStore(subscribe, () => owner ? instantPositionRaw(owner) : null);
  const parsed = useMemo(() => {
    try { return { settings: parseInstantPositionPreference(raw) }; }
    catch { return { settings: null, issue: '已存仓位参数无效，请重新设置' }; }
  }, [raw]);
  const save = async (settings: InstantPositionSettings | null) => {
    if (!owner) throw Error('请先登录后保存仓位设置');
    const value = instantPositionPreference(settings ?? DEFAULT_INSTANT_POSITION);
    const current = positionPreferenceKey(owner);
    const preference = current===FISH_INSTANT_POSITION_V7_KEY ? current : value.adaptiveMargin?.version === INSTANT_SETTLED_MIRROR_V5 || current === FISH_INSTANT_POSITION_V6_KEY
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
