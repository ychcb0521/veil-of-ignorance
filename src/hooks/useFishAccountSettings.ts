import { validateContinuityGapHours } from '@/lib/fish/captureContinuity';
import { B8_ID } from '@/lib/fish/b8Capture';
import { TREND_D_EACH_BAR_ID } from '@/lib/fish/trendD';
import { supabase } from '@/integrations/supabase/client';
import { runAccountSyncRequest } from '@/lib/accountSyncTransport';
import {readFishLibrary} from '@/lib/fish/libraryLoadQueue';
import { useCallback, useEffect, useState } from 'react';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { notifyPersistedStateHydrated, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { cacheCaptureTemplateCatalog, hydrateSimState, mergeCachedCaptureTemplates, pushSimStateImmediately } from '@/lib/simStateSync';
import { positionPreferenceKeys } from '@/lib/fish/instantPositionSettings';
import { monitorPreferenceKeys } from '@/lib/fish/instantMonitorSettings';
import { FISH_LIVE_EXTRAS_KEY } from '@/lib/fish/liveExtrasSettings';
import { FISH_AUTOMATIC_SCREENING_KEY } from '@/lib/fish/preEntryActivePlan';
import { A45_FULL_VERSION, A45_VERSION, A45_X3_VERSION } from '@/lib/fish/captureFlowSettings';
import { versionedCaptureProfileKeys, captureProfileKey, FISH_ACCOUNT_COUNT_KEY, FISH_ACCOUNT_EVIDENCE_KEY, FISH_ACCOUNT_CONTINUITY_KEY, FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_FULL_KEY, FISH_ACCOUNT_X3_KEY, captureNextKeys, currentCaptureKey, FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_OPEN_KEY, FISH_CAPTURE_EXCLUSIONS_KEY, FISH_CAPTURE_TEMPLATES_KEY, readFishAccountSettings, type FishAccountSettings } from '@/lib/fish/accountSettings';
import { FISH_LOOKBACK_KEY, FISH_LOOKBACK_POLICY_KEY, readFishLookbackPreference, saveFishLookback } from '@/lib/fish/lookback';
import { FISH_WICK_SETTINGS_KEY, readFishDownwardWick, saveFishDownwardWick, validateFishDownwardWick, type FishDownwardWick } from '@/lib/fish/downwardWick';

import { FishTimeoutError, withFishRequestDeadline } from '@/lib/fish/shared';
import { loadCaptureBlacklistMode, captureBlacklistMode, captureBlacklistNeedsConfirmation, confirmCaptureBlacklistMode, subscribeCaptureBlacklistMode, FISH_CAPTURE_BLACKLIST_MODE_KEY, FISH_CAPTURE_BLACKLIST_KEY } from '@/lib/fish/captureBlacklist';
import { FISH_CAPTURE_TURNOVER_KEY, readCaptureTurnoverSettings, validateFishTurnoverSettings, type FishTurnoverSettings } from '@/lib/fish/turnoverSettings';

export async function persistFishAccountPreference(userId: string, key: string, value: unknown) {
  if (getUserId() !== userId) throw new Error('设置所属账号已切换，请重新打开设置');
  const prefix = getUserPrefix(userId);
  const profile = key === FISH_ACCOUNT_SETTINGS_KEY || key === FISH_ACCOUNT_CONTINUITY_KEY || key === FISH_ACCOUNT_EVIDENCE_KEY || key===FISH_ACCOUNT_COUNT_KEY
    ? value as FishAccountSettings : undefined;
  const current = profile ? captureProfileKey(prefix, profile, key) : currentCaptureKey(prefix, key);
  const gapHours = profile?.continuityGapHours;
  if (gapHours !== undefined) validateContinuityGapHours(gapHours);
  else if (profile && (current === FISH_ACCOUNT_CONTINUITY_KEY || current === FISH_ACCOUNT_EVIDENCE_KEY || current===FISH_ACCOUNT_COUNT_KEY)) {
    // A retried pre-v9 draft never chose a gap. Only an explicit edit or template may change it.
    const savedGap = readFishAccountSettings(prefix + current)?.continuityGapHours;
    if (savedGap !== undefined) value = { ...profile, continuityGapHours: savedGap };
  }
  // Keep the newest profile active even after explicitly loading an older policy.
  const version = profile?.flow?.version;
  const isLevel = profile?.cards?.some(c => c.featureId === TREND_D_EACH_BAR_ID);
  const isB8 = profile?.cards?.some(c => c.featureId === B8_ID);
  const routed = !!profile?.razors;
  const bands = profile?.razors?.version === 'capture-razors-v2';
  key = current===FISH_ACCOUNT_COUNT_KEY ? FISH_ACCOUNT_COUNT_KEY : current === FISH_ACCOUNT_EVIDENCE_KEY ? FISH_ACCOUNT_EVIDENCE_KEY :
    current === FISH_ACCOUNT_CONTINUITY_KEY ? FISH_ACCOUNT_CONTINUITY_KEY :
    bands || current === FISH_ACCOUNT_BAND_KEY ? FISH_ACCOUNT_BAND_KEY :
    routed || current === FISH_ACCOUNT_RAZOR_KEY ? FISH_ACCOUNT_RAZOR_KEY : isB8 || current === FISH_ACCOUNT_B8_KEY ? FISH_ACCOUNT_B8_KEY :
    isLevel || current === FISH_ACCOUNT_LEVEL_KEY ? FISH_ACCOUNT_LEVEL_KEY :
    version === A45_FULL_VERSION || current === FISH_ACCOUNT_FULL_KEY ? FISH_ACCOUNT_FULL_KEY :
    version === A45_X3_VERSION ? FISH_ACCOUNT_X3_KEY :
    version === A45_VERSION && current === FISH_ACCOUNT_SETTINGS_KEY ? captureNextKeys[key] : current;
  const storageKey = prefix + key;
  let savedLocally = writePersistedStateRaw(storageKey, JSON.stringify(value));
  notifyPersistedStateHydrated(storageKey);
  if (key === FISH_CAPTURE_TEMPLATES_KEY) {
    const cached = await cacheCaptureTemplateCatalog(storageKey, value);
    if (getUserId() !== userId) throw new Error('设置所属账号已切换，请重新打开设置');
    if (cached) {
      savedLocally = true;
      value = mergeCachedCaptureTemplates(storageKey, cached);
    }
  }
  const confirmed = await pushSimStateImmediately(userId, key, value, { preference: true, waitForRetry: true });
  if (!confirmed) {
    if (key === FISH_CAPTURE_TEMPLATES_KEY && savedLocally) throw new Error('模板已保存在本机，云端尚未确认。联网后会自动同步。');
    throw new Error(savedLocally ? '参数已暂存本机，云端尚未确认；请联网后再次保存，确认后再换设备' : '参数暂存在此页面，本机和云端都未确认保存，请保留页面并重试');
  }
}

const fishPreferenceKeys = [...versionedCaptureProfileKeys, ...Object.values(captureNextKeys), FISH_CAPTURE_OPEN_KEY, FISH_CAPTURE_BLACKLIST_MODE_KEY, 'fish_notify_v1', 'fish_mail_transport_v1', FISH_CAPTURE_EXCLUSIONS_KEY, FISH_ACCOUNT_SETTINGS_KEY, FISH_AUTOMATIC_SCREENING_KEY, ...positionPreferenceKeys, FISH_LIVE_EXTRAS_KEY, FISH_LOOKBACK_KEY, FISH_LOOKBACK_POLICY_KEY, FISH_WICK_SETTINGS_KEY, FISH_CAPTURE_TURNOVER_KEY];
const exclusionsCheckedAt = new Map<string, number>();
export class CapturePreferenceUnavailable extends Error {}
export async function ensureCaptureExclusionsReady(owner: string, signal: AbortSignal) {
  if (getUserId() !== owner) throw Error('捕捞账号已切换');
  const age = Date.now() - (exclusionsCheckedAt.get(owner) ?? -Infinity);
  if (age >= 0 && age < 30_000) return;
  const result = await withFishRequestDeadline(cancel => hydrateSimState(owner, [FISH_CAPTURE_EXCLUSIONS_KEY,captureNextKeys[FISH_CAPTURE_EXCLUSIONS_KEY]], cancel), signal, 15_000)
    .catch(error => {
      if (error instanceof FishTimeoutError) throw new CapturePreferenceUnavailable('账号捕捞排除条件读取超时');
      throw error;
    });
  if (signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
  if (getUserId() !== owner) throw Error('捕捞账号已切换');
  if (result.status === 'table-missing') throw Error('账号捕捞排除条件的云端存储不可用');
  if (result.status === 'error') throw new CapturePreferenceUnavailable('尚未确认账号的捕捞排除条件');
  exclusionsCheckedAt.set(owner, Date.now());
}
const confirmedReads = new Set<(owner: string) => void>();
const blacklistReads = new Map<string, Promise<void>>();
const blacklistCheckedAt = new Map<string, number>();
export function onFishAccountPreferencesConfirmed(listener: (owner: string) => void) {
  confirmedReads.add(listener);
  return () => { confirmedReads.delete(listener); };
}
// Adopt an explicit switch from a pre-sync device only if this account has no cloud row.
const seedingModes = new Set<string>();
async function seedLegacyBlacklistMode(owner: string) {
  if (seedingModes.has(owner)) return;
  seedingModes.add(owner);
  try {
    const prefix = getUserPrefix(owner);
    await loadCaptureBlacklistMode(prefix);
    const current = () => getUserId() === owner && readPersistedStateRaw(prefix + FISH_CAPTURE_BLACKLIST_MODE_KEY) === null;
    if (!current()) return;
    const mode = captureBlacklistMode(prefix);
    if (mode === 'loading' || mode === 'default') return;
    const response = await runAccountSyncRequest(() => supabase.from('user_sim_state')
      .upsert({user_id:owner,key:FISH_CAPTURE_BLACKLIST_MODE_KEY,value:mode},
        {onConflict:'user_id,key',ignoreDuplicates:true}), {current,preference:true});
    if (response && !response.error && current()) await hydrateSimState(owner,[FISH_CAPTURE_BLACKLIST_MODE_KEY],AbortSignal.timeout(15_000));
  } finally { seedingModes.delete(owner); }
}

// The saved catalog can be large. Its cache and cloud read must not gate the active rules.
function readPreferences(owner: string, keys: string[], timeoutMs = 15_000) {
  return withFishRequestDeadline(signal => {
    if (getUserId() !== owner) throw Error('设置所属账号已切换');
    return hydrateSimState(owner, keys, signal);
  }, new AbortController().signal, timeoutMs);
}

const catalogReads = new Set<string>();
async function refreshCaptureCatalog(owner: string) {
  if (getUserId() !== owner || catalogReads.has(owner)) return;
  catalogReads.add(owner);
  try {
    await readPreferences(owner, [FISH_CAPTURE_TEMPLATES_KEY]);
  } finally { catalogReads.delete(owner); }
}

async function readPreferenceGroup(owner: string, keys: string[], timeoutMs?: number) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 600));
    if (getUserId() !== owner) return false;
    const result = await readPreferences(owner, keys, attempt ? undefined : timeoutMs).catch(() => undefined);
    if (getUserId() !== owner || result?.status === 'table-missing') return false;
    if (result?.status === 'hydrated' || result?.status === 'empty') return true;
    if (navigator.onLine === false) return false;
  }
  return false;
}

// The editor needs only the applied v2/v1 selection. Keep these keys out of
// the general request so a slower, older response cannot overwrite this read.
const monitorReads = new Map<string, Promise<boolean>>();
export function loadInstantMonitorPreferences(owner: string) {
  const pending = monitorReads.get(owner);
  if (pending) return pending;
  const read = readPreferenceGroup(owner, [...monitorPreferenceKeys], 6_000);
  monitorReads.set(owner, read);
  const release = () => { if (monitorReads.get(owner) === read) monitorReads.delete(owner); };
  void read.then(release, release);
  return read;
}

async function hydrateFishPreferences(owner: string, monitor: Promise<boolean>) {
  if (getUserId() !== owner) return false;
  const blacklist = ensureCaptureBlacklistReady(owner).catch(() => undefined);
  const [settingsReady, monitorReady] = await Promise.all([readPreferenceGroup(owner, fishPreferenceKeys), monitor]);
  // Automation still needs all groups, including the capture/position policy.
  if (!settingsReady || !monitorReady) return false;
  await blacklist;
  if (getUserId() !== owner) return false;
  exclusionsCheckedAt.set(owner, Date.now());
  void seedLegacyBlacklistMode(owner).catch(() => undefined);
  void refreshCaptureCatalog(owner).catch(() => undefined);
  for (const listener of confirmedReads) listener(owner);
  return true;
}

const initialReads = new Map<string, Promise<boolean>>();
export function loadFishAccountPreferences(owner: string) {
  const pending = initialReads.get(owner);
  if (pending) return pending;
  const monitor = loadInstantMonitorPreferences(owner);
  const read = readFishLibrary(owner, 'instant', () => hydrateFishPreferences(owner, monitor));
  initialReads.set(owner, read);
  const release = () => { if (initialReads.get(owner) === read) initialReads.delete(owner); };
  void read.then(release, release);
  return read;
}
export function captureBlacklistIsCurrent(owner: string): boolean {
  const last = blacklistCheckedAt.get(owner);
  const age = last === undefined ? Infinity : Date.now() - last;
  const prefix = getUserPrefix(owner);
  if (getUserId() !== owner) return false;
  if (captureBlacklistMode(prefix) === 'off') return true;
  return !captureBlacklistNeedsConfirmation(prefix) && age >= 0 && age < 30_000
    && readPersistedStateRaw(getUserPrefix(owner) + FISH_CAPTURE_BLACKLIST_KEY) !== null;
}

/** A new device may mount the capture panel before account hydration finishes. */
export async function ensureCaptureBlacklistReady(owner: string) {
  if (owner !== getUserId()) throw new Error('捕捞账号尚未就绪或已切换');
  const prefix = getUserPrefix(owner);
  await loadCaptureBlacklistMode(prefix);
  if (owner !== getUserId()) throw new Error('捕捞账号已切换');
  if (captureBlacklistMode(prefix) === 'off' || captureBlacklistIsCurrent(owner)) return;
  let unsubscribe = () => {};
  const disabled = new Promise<void>(resolve => {
    unsubscribe = subscribeCaptureBlacklistMode(() => {
      if (captureBlacklistMode(prefix) === 'off') resolve();
    });
  });
  try { await Promise.race([readAccountCaptureBlacklist(owner), disabled]); }
  finally { unsubscribe(); }
  if (owner !== getUserId()) throw new Error('捕捞账号已切换');
  if (!captureBlacklistIsCurrent(owner)) throw new CapturePreferenceUnavailable('黑名单设置已变更，需重新确认');
}

export async function readAccountCaptureBlacklist(owner: string) {
  if (owner !== getUserId()) throw new Error('捕捞账号尚未就绪或已切换');
  const key = getUserPrefix(owner) + FISH_CAPTURE_BLACKLIST_KEY;
  const prefix = getUserPrefix(owner);
  await loadCaptureBlacklistMode(prefix);
  if (owner !== getUserId()) throw new Error('捕捞账号已切换');
  const mode = captureBlacklistMode(prefix);
  if (mode !== 'off' && captureBlacklistIsCurrent(owner)) return;
  const readKey = JSON.stringify([owner, mode]);
  const pending = blacklistReads.get(readKey);
  if (pending) return pending;
  const read = async () => {
    const controller = new AbortController();
    const unsubscribe = subscribeCaptureBlacklistMode(() => {
      if (captureBlacklistMode(prefix) !== mode) controller.abort();
    });
    const result = await withFishRequestDeadline(signal => hydrateSimState(owner, [FISH_CAPTURE_BLACKLIST_KEY], signal), controller.signal, 15_000)
      .catch(error => {
        if (error instanceof FishTimeoutError) throw new CapturePreferenceUnavailable('账号捕捞黑名单读取超时');
        if (controller.signal.aborted) throw new CapturePreferenceUnavailable('黑名单设置已变更，需重新确认');
        throw error;
      }).finally(unsubscribe);
    if (owner !== getUserId()) throw new Error('捕捞账号已切换');
    if (result.status === 'empty' && readPersistedStateRaw(key) === null) {
      writePersistedStateRaw(key, '[]', {source:'remote', updatedAt:Date.now()});
      notifyPersistedStateHydrated(key);
    }
    if (result.status === 'table-missing') throw new Error('账号捕捞黑名单的云端存储不可用');
    if (result.status === 'error' || readPersistedStateRaw(key) === null) {
      throw new CapturePreferenceUnavailable('尚未读取账号的捕捞黑名单');
    }
    if (captureBlacklistMode(prefix) === mode) {
      confirmCaptureBlacklistMode(prefix, mode);
      blacklistCheckedAt.set(owner, Date.now());
    }
  };
  const task = read().finally(() => blacklistReads.delete(readKey));
  blacklistReads.set(readKey, task);
  return task;
}
export function useFishAccountSettings(refreshOnFocus = false) {
  const userId = getUserId(), prefix = getUserPrefix();
  const fullKey = prefix + FISH_ACCOUNT_SETTINGS_KEY, wickKey = prefix + FISH_WICK_SETTINGS_KEY, turnoverKey = prefix + FISH_CAPTURE_TURNOVER_KEY;
  const lookbackKey = prefix + FISH_LOOKBACK_KEY, policyKey = prefix + FISH_LOOKBACK_POLICY_KEY;
  const [snapshot, setSnapshot] = useState(() => ({ fullKey, value: readFishAccountSettings(fullKey) }));
  const [lookbackSnapshot, setLookbackSnapshot] = useState(() => ({ prefix, value: readFishLookbackPreference(prefix) }));
  const [wickSnapshot, setWickSnapshot] = useState(() => ({ prefix, value: readFishDownwardWick(prefix) }));
  const [turnoverSnapshot, setTurnoverSnapshot] = useState(() => ({ prefix, value: readCaptureTurnoverSettings(prefix) }));
  const turnover = turnoverSnapshot.prefix === prefix ? turnoverSnapshot.value : readCaptureTurnoverSettings(prefix);
  const settings = snapshot.fullKey === fullKey ? snapshot.value : readFishAccountSettings(fullKey);
  const lookback = lookbackSnapshot.prefix === prefix ? lookbackSnapshot.value : readFishLookbackPreference(prefix);
  const downwardWick = wickSnapshot.prefix === prefix ? wickSnapshot.value : readFishDownwardWick(prefix);
  useEffect(() => {
    const refreshWick = () => setWickSnapshot({ prefix, value: readFishDownwardWick(prefix) });
    const refreshTurnover = () => setTurnoverSnapshot({ prefix, value: readCaptureTurnoverSettings(prefix) });
    const refreshLookback = () => setLookbackSnapshot({ prefix, value: readFishLookbackPreference(prefix) });
    const refreshSettings = () => {
      setSnapshot({ fullKey, value: readFishAccountSettings(fullKey) });
      refreshWick();
      refreshLookback();
    };
    const profiles = [...versionedCaptureProfileKeys, captureNextKeys[FISH_ACCOUNT_SETTINGS_KEY], FISH_ACCOUNT_SETTINGS_KEY]
      .map(key => prefix + key);
    const unsubscribeProfiles = profiles.map(key => subscribePersistedStateHydration(key, refreshSettings));
    const nextTurnover=prefix+captureNextKeys[FISH_CAPTURE_TURNOVER_KEY];
    const stopFloors=subscribePersistedStateHydration(nextTurnover,refreshTurnover);
    const unsubscribeLookback = subscribePersistedStateHydration(lookbackKey, refreshLookback);
    const unsubscribePolicy = subscribePersistedStateHydration(policyKey, refreshLookback);
    const unsubscribeWick = subscribePersistedStateHydration(wickKey, refreshWick);
    const unsubscribeTurnover = subscribePersistedStateHydration(turnoverKey, refreshTurnover);
    const onStorage = (event: StorageEvent) => {
      if (event.key && profiles.includes(event.key)) refreshSettings();
      else if (event.key === lookbackKey || event.key === policyKey) refreshLookback();
      else if (event.key === wickKey) refreshWick();
      else if (event.key === turnoverKey || event.key === nextTurnover) refreshTurnover();
    };
    window.addEventListener('storage', onStorage);
    refreshSettings();
    refreshTurnover();
    return () => {
      unsubscribeProfiles.forEach(stop => stop());
      stopFloors();
      unsubscribeLookback();
      unsubscribePolicy();
      unsubscribeWick();
      unsubscribeTurnover();
      window.removeEventListener('storage', onStorage);
    };
  }, [prefix, fullKey, lookbackKey, policyKey, wickKey, turnoverKey]);
  useEffect(() => {
    if (!userId || !refreshOnFocus) return;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try { await loadFishAccountPreferences(userId); }
      catch { /* The next refresh retries the account read. */ }
      finally { pending = false; }
    };
    pending = true;
    void loadFishAccountPreferences(userId).catch(() => false).finally(() => { pending = false; });
    const timer = setInterval(() => void refresh(), 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [userId, refreshOnFocus]);
  const persist = useCallback((key: string, value: unknown) => {
    if (!userId) throw new Error('请先登录后保存账号参数');
    return persistFishAccountPreference(userId, key, value);
  }, [userId]);
  const save = useCallback((value: FishAccountSettings) => persist(FISH_ACCOUNT_SETTINGS_KEY, value), [persist]);
  const saveLookback = useCallback(async (value: unknown, followsInterval = false) => {
    const hours = saveFishLookback(value, !userId);
    const policy = { hours, followsInterval };
    if (!userId) {
      const saved = writePersistedStateRaw(policyKey, JSON.stringify(policy));
      notifyPersistedStateHydrated(policyKey);
      if (!saved) throw new Error('浏览器暂时无法保存扫描覆盖时间，请保留页面并重试');
    } else {
      const latest = readFishAccountSettings(fullKey);
      if (latest) await save({ ...latest, lookbackHours: hours, lookbackFollowsInterval: followsInterval });
      else await Promise.all([persist(FISH_LOOKBACK_POLICY_KEY, policy), persist(FISH_LOOKBACK_KEY, hours)]);
    }
    return hours;
  }, [userId, fullKey, policyKey, persist, save]);
  const saveDownwardWick = useCallback(async (value: FishDownwardWick) => {
    if (userId) await persist(FISH_WICK_SETTINGS_KEY, validateFishDownwardWick(value));
    else {
      if (!saveFishDownwardWick(value, prefix)) throw new Error('浏览器暂时无法保存插针设置，请重试');
      notifyPersistedStateHydrated(prefix + FISH_WICK_SETTINGS_KEY);
    }
  }, [userId, prefix, persist]);
  const saveTurnover = useCallback(async (value: FishTurnoverSettings) => {
    const next = validateFishTurnoverSettings(value);
    if (userId) await persist(FISH_CAPTURE_TURNOVER_KEY, next);
    else {
      if (!writePersistedStateRaw(turnoverKey, JSON.stringify(next))) throw new Error('浏览器暂时无法保存成交额设置');
      notifyPersistedStateHydrated(turnoverKey);
    }
  }, [userId, turnoverKey, persist]);
  return { settings, lookback, downwardWick, turnover, save, saveLookback, saveDownwardWick, saveTurnover };
}
