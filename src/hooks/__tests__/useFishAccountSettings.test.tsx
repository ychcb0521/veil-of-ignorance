import { getUserPrefix } from '@/lib/userStoragePrefix';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as gateway from '@/lib/authGateway';
import { createAuthFetch } from '@/lib/authTransport';
const cloud = vi.hoisted(() => ({ rows: new Map<string, {key:string;value:unknown;updated_at:string}>(), reads: [] as string[][], stallKey: "", fail: false, mismatch:false, writes: 0, setHeader:vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({supabase:{from:()=>({
  upsert:(row:{user_id:string;key:string;value:unknown;updated_at:string})=>{
    cloud.writes++;
    const error = cloud.fail ? {code:'500',message:'offline'} : null;
    if (!error) cloud.rows.set(row.user_id+row.key,row);
    return Object.assign(Promise.resolve({error}), {setHeader:cloud.setHeader,select:() => ({single:() => Promise.resolve({error,data:error ? null : cloud.mismatch ? {...row,value:[]} : row})})});
  },
  select:()=>({not:()=>({eq:(_field:string,uid:string)=>{
    const result={data:[...cloud.rows.entries()].filter(([id])=>id.startsWith(uid)).map(([,row])=>row),error:null};
    return {then:(resolve:(r:unknown)=>void)=>Promise.resolve(result).then(resolve),in:(_key:string,keys:string[])=>{
      cloud.reads.push(keys);
      if (keys.includes(cloud.stallKey)) return {abortSignal:() => new Promise(()=>{})};
      const response=Promise.resolve({...result,error:cloud.fail ? {message:'offline'} : null,data:result.data.filter(row=>keys.includes(row.key))});
      return Object.assign(response,{abortSignal:(signal:AbortSignal)=>signal.aborted?Promise.reject(signal.reason):response});
    }};
  }})})
})}}));
import { ensureCaptureBlacklistReady, loadFishAccountPreferences, loadInstantMonitorPreferences, onFishAccountPreferencesConfirmed, persistFishAccountPreference, useFishAccountSettings } from '../useFishAccountSettings';
import { accountCaptureAllows, captureBlacklistMode, FISH_CAPTURE_BLACKLIST_MODE_KEY, setCaptureBlacklistEnabled, FISH_CAPTURE_BLACKLIST_KEY, readCaptureBlacklist } from '@/lib/fish/captureBlacklist';
import { __resetSimStateSyncForTests, hydrateSimState } from '@/lib/simStateSync';
import {a45CaptureFlow} from '@/lib/fish/captureFlowSettings';
import {readFishAccountSettings, readSubmittedFishAccountProfile, rememberFishAlgorithmSubmission, captureNextKeys, FISH_CAPTURE_OPEN_KEY, FISH_CAPTURE_TEMPLATES_KEY, FISH_ACCOUNT_SETTINGS_KEY, type FishAccountSettings } from '@/lib/fish/accountSettings';
import { loadFishCardsForScan, readFishCards, readFishCombination } from '@/lib/fish/cards';
import { makeRazors } from '@/lib/fish/captureRazors';
import { readFishLookback, resolveFishCaptureLookback } from '@/lib/fish/lookback';
import { resetFishAuto } from '@/lib/fish/autoScan';
import { FISH_WICK_SETTINGS_KEY, readFishDownwardWick } from '@/lib/fish/downwardWick';
import { ensureCaptureExclusionsReady } from '../useFishAccountSettings';
import { FISH_ACCOUNT_CONTINUITY_KEY, FISH_CAPTURE_EXCLUSIONS_KEY } from '@/lib/fish/accountSettings';
import { FISH_INSTANT_MONITOR_V11_KEY,FISH_INSTANT_MONITOR_V10_KEY,FISH_INSTANT_MONITOR_V9_KEY,FISH_INSTANT_MONITOR_V8_KEY, FISH_INSTANT_MONITOR_V7_KEY, FISH_INSTANT_MONITOR_V6_KEY, FISH_INSTANT_MONITOR_V5_KEY, FISH_INSTANT_MONITOR_V4_KEY, FISH_INSTANT_MONITOR_V3_KEY, FISH_INSTANT_MONITOR_KEY, FISH_INSTANT_MONITOR_V2_KEY, readInstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { DEFAULT_ADAPTIVE_MARGIN, DEFAULT_INSTANT_POSITION, FISH_INSTANT_POSITION_KEY, FISH_INSTANT_POSITION_V2_KEY, FISH_INSTANT_POSITION_V3_KEY, FISH_INSTANT_POSITION_V4_KEY, FISH_INSTANT_POSITION_V5_KEY, FISH_INSTANT_POSITION_V9_KEY, FISH_INSTANT_POSITION_V8_KEY, FISH_INSTANT_POSITION_V7_KEY, FISH_INSTANT_POSITION_V6_KEY, INSTANT_SETTLED_MIRROR_V5, INSTANT_REPORT_FLAT_V4, INSTANT_POSITIVE_NET_V3, INSTANT_MIRROR_WIN_V2, readInstantPositionSettings } from '@/lib/fish/instantPositionSettings';
import { useInstantPositionSettings } from '../useInstantPositionSettings';
import { captureExclusionKey, readCaptureExclusions } from '@/lib/fish/captureExclusions';
import { captureTemplateVersion, freezeFishCaptureTemplate, validateFishCaptureTemplate } from '@/lib/fish/captureTemplates';
import { readCaptureTurnoverSettings } from '@/lib/fish/turnoverSettings';
import { fishFeatureDefinitions } from '@/lib/fish/features';
import { ADX_DEF, CBI2_DEF } from '@/lib/deepDig/features';
import { makeQualityBuyFilter } from '@/lib/fish/qualityFilters';
import { INDICATOR_ENTRY_VETO_VERSION } from '@/lib/fish/qualityAdditionVeto';
const login=(id:string)=>localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id}}));
const value:FishAccountSettings={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'avg_CBI2_2',direction:'<',threshold:'0.987',constraints:[]}}],combination:'or',lookbackHours:24,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection:{exchanges:['binance'],includeDuplicates:true},auto:{mode:'manual',hours:8}};
beforeEach(()=>{localStorage.clear();__resetSimStateSyncForTests();cloud.rows.clear();cloud.reads.length=0;cloud.fail=false;cloud.writes=0;login('A');});
afterEach(()=>__resetSimStateSyncForTests());
it('keeps continuity hours in v9 across lookback changes, v8 writes, device restores and account changes', async () => {
  const owner = 'continuity-owner';
  login(owner);
  const v8 = 'fish-account-settings.v8', v9 = 'fish-account-settings.v9';
  await persistFishAccountPreference(owner, v8, value);
  expect(readFishAccountSettings()).toEqual(value);
  const view = renderHook(() => useFishAccountSettings());
  const profile = { ...value, continuityGapHours: 0.5 };
  await act(async () => view.result.current.save(profile));
  expect(cloud.rows.get(owner+v9)?.value).toEqual(profile);
  expect(cloud.rows.get(owner+v8)?.value).toEqual(value);
  await act(async () => { await view.result.current.saveLookback(36); });
  await act(async () => persistFishAccountPreference(owner, v8, { ...value, lookbackHours: 48 }));
  expect(view.result.current.settings).toMatchObject({ lookbackHours: 36, continuityGapHours: 0.5 });
  view.unmount();

  localStorage.clear(); __resetSimStateSyncForTests(); login(owner);
  await loadFishAccountPreferences(owner);
  expect(readFishAccountSettings()).toMatchObject({ lookbackHours: 36, continuityGapHours: 0.5 });
  const restored = renderHook(() => useFishAccountSettings());
  cloud.rows.set(owner+v9, { key: v9, value: { ...value, continuityGapHours: 0 }, updated_at: '2000-01-01T00:00:00Z' });
  await act(async () => { await hydrateSimState(owner,[v9]); });
  expect(restored.result.current.settings?.continuityGapHours).toBe(0);
  const key = getUserPrefix(owner) + v9;
  localStorage.setItem(key, JSON.stringify(profile));
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
  expect(restored.result.current.settings?.continuityGapHours).toBe(0.5);
  // An older unacknowledged tab submission may be retried by the updated page.
  await act(async () => restored.result.current.save(value));
  expect(cloud.rows.get(owner+v9)?.value).toEqual(profile);
  // Applying an old template explicitly restores the historical 192h default.
  const reset = { ...value, continuityGapHours: 192 };
  await act(async () => restored.result.current.save(reset));
  expect(cloud.rows.get(owner+v9)?.value).toEqual(reset);
  expect(restored.result.current.settings).toEqual(reset);
  const saveA = restored.result.current.save;
  login('B'); restored.rerender();
  expect(restored.result.current.settings).toBeNull();
  await expect(saveA(profile)).rejects.toThrow('账号已切换');
  expect(cloud.rows.has('B'+v9)).toBe(false);
  restored.unmount();
});
it.each([-1, 8785, Infinity, null, '12'])('rejects invalid continuity hours %s before saving or restoring a profile', async gap => {
  const profile = { ...value, continuityGapHours: gap };
  await expect(persistFishAccountPreference('A', FISH_ACCOUNT_SETTINGS_KEY, profile)).rejects.toThrow();
  expect(cloud.writes).toBe(0);
  expect(readFishAccountSettings()).toBeNull();
  localStorage.setItem(getUserPrefix('A')+FISH_ACCOUNT_CONTINUITY_KEY, JSON.stringify(profile));
  expect(readFishAccountSettings()).toBeNull();
});
it('confirms the default buy-after selection through the non-null account column and restores it on another device', async () => {
  const key = FISH_INSTANT_MONITOR_KEY;
  await persistFishAccountPreference('A', key, null);
  expect(cloud.rows.get('A'+key)?.value).toEqual({version:'instant-default-monitor-v1'});
  localStorage.clear(); __resetSimStateSyncForTests(); login('A');
  await hydrateSimState('A',[key]);
  expect(localStorage.getItem(getUserPrefix('A')+key)).toBe('null');
  expect(readInstantMonitorSettings('A')).toBeUndefined();
});
it('keeps the fixed v1 position intact while syncing adaptive sizing, disabling it and switching users', async () => {
  login('position-owner');
  const v1 = FISH_INSTANT_POSITION_KEY, v2 = FISH_INSTANT_POSITION_V2_KEY;
  const fixed = { ...DEFAULT_INSTANT_POSITION, marginPct: 4, leverage: 20 };
  const adaptive = { ...fixed, adaptiveMargin: DEFAULT_ADAPTIVE_MARGIN };
  const {result, unmount} = renderHook(() => useInstantPositionSettings('position-owner'));
  await act(async () => result.current.save(fixed));
  expect(cloud.rows.get('position-owner'+v1)?.value).toEqual(fixed);
  expect(cloud.rows.has('position-owner'+v2)).toBe(false);
  await act(async () => result.current.save(adaptive));
  expect(result.current.settings).toEqual(adaptive);
  expect(readInstantPositionSettings('position-owner')).toEqual(adaptive);
  expect(readInstantPositionSettings('B')).toEqual(DEFAULT_INSTANT_POSITION);
  expect(cloud.rows.get('position-owner'+v1)?.value).toEqual(fixed);
  expect(cloud.rows.get('position-owner'+v2)?.value).toEqual(adaptive);
  unmount();
  localStorage.clear(); __resetSimStateSyncForTests(); login('position-owner');
  await loadFishAccountPreferences('position-owner');
  expect(readInstantPositionSettings('position-owner')).toEqual(adaptive);
  const restored = renderHook(() => useInstantPositionSettings('position-owner'));
  await act(async () => persistFishAccountPreference('position-owner', v1, DEFAULT_INSTANT_POSITION));
  expect(restored.result.current.settings).toEqual(adaptive);
  await act(async () => restored.result.current.save(fixed));
  expect(cloud.rows.get('position-owner'+v2)?.value).toEqual(fixed);
  expect(cloud.rows.get('position-owner'+v1)?.value).toEqual(DEFAULT_INSTANT_POSITION);
  expect(readInstantPositionSettings('position-owner')).toEqual(fixed);
  await act(async () => restored.result.current.refresh());
  expect(cloud.reads[cloud.reads.length - 1]).toEqual([FISH_INSTANT_POSITION_V9_KEY,FISH_INSTANT_POSITION_V8_KEY,FISH_INSTANT_POSITION_V7_KEY,FISH_INSTANT_POSITION_V6_KEY,FISH_INSTANT_POSITION_V5_KEY,FISH_INSTANT_POSITION_V4_KEY,FISH_INSTANT_POSITION_V3_KEY,v2,v1]);
  login('B');
  await expect(restored.result.current.save(adaptive)).rejects.toThrow('账号已切换');
  restored.unmount();
});
it('does not fall back to fixed sizing on a corrupt adaptive preference', () => {
  localStorage.setItem(getUserPrefix('A')+FISH_INSTANT_POSITION_V2_KEY, JSON.stringify({
    ...DEFAULT_INSTANT_POSITION, adaptiveMargin: {...DEFAULT_ADAPTIVE_MARGIN, winPct: 0},
  }));
  const {result, unmount} = renderHook(() => useInstantPositionSettings('A'));
  expect(result.current.settings).toBeNull();
  expect(result.current.issue).toContain('无效');
  expect(() => readInstantPositionSettings('A')).toThrow('盈利后保证金比例');
  unmount();
});
it('preserves the adaptive position upsert through the production retry gateway', async () => {
  const origin = 'https://veil-of-ignorance-ten.vercel.app';
  const search = '?on_conflict=user_id%2Ckey&select=key%2Cvalue';
  const body = JSON.stringify({user_id:'test', key:FISH_INSTANT_POSITION_V2_KEY,
    value:{ ...DEFAULT_INSTANT_POSITION, adaptiveMargin:DEFAULT_ADAPTIVE_MARGIN }});
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(JSON.parse(body)));
  const response = await createAuthFetch(fetcher, 1000, origin)(gateway.AUTH_BACKEND_ORIGIN+'/rest/v1/user_sim_state'+search, {
    method:'POST', body, headers:{[gateway.INSTANT_CAMPAIGN_HEADER]:'1', 'Content-Type':'application/json'},
  });
  expect(await response.json()).toEqual(JSON.parse(body));
  const [route, request] = fetcher.mock.calls[0];
  expect(route).toEqual(origin+'/instant-campaign-api'+search);
  expect(request).toMatchObject({ method:'POST', body, cache:'no-store' });
  expect(new Headers(request?.headers).has(gateway.INSTANT_CAMPAIGN_HEADER)).toBe(false);
});
it.each([FISH_CAPTURE_EXCLUSIONS_KEY,FISH_ACCOUNT_SETTINGS_KEY,FISH_ACCOUNT_CONTINUITY_KEY,FISH_INSTANT_POSITION_V2_KEY,FISH_INSTANT_POSITION_V3_KEY,FISH_INSTANT_POSITION_V4_KEY,FISH_INSTANT_POSITION_V5_KEY,FISH_INSTANT_POSITION_V6_KEY])('confirms %s in the write response and retries an unconfirmed save', async key => {
  const {label,metric,snapshot} = makeQualityBuyFilter('adx-v1:ADX','<',25,true,[ADX_DEF]);
  const rules = [{kind:'indicator',enabled:true,indicator:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:'<=',threshold:25}}];
  const submitted = key === FISH_ACCOUNT_CONTINUITY_KEY ? { ...value, continuityGapHours: 8784 } : key === FISH_ACCOUNT_SETTINGS_KEY ? value : key === FISH_INSTANT_POSITION_V6_KEY ? {...DEFAULT_INSTANT_POSITION,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_SETTLED_MIRROR_V5}} : key === FISH_INSTANT_POSITION_V5_KEY ? {...DEFAULT_INSTANT_POSITION,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_REPORT_FLAT_V4}} : key === FISH_INSTANT_POSITION_V4_KEY ? {...DEFAULT_INSTANT_POSITION,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_POSITIVE_NET_V3}} : key === FISH_INSTANT_POSITION_V3_KEY ? {...DEFAULT_INSTANT_POSITION,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_MIRROR_WIN_V2}} : key === FISH_INSTANT_POSITION_V2_KEY
    ? { ...DEFAULT_INSTANT_POSITION, adaptiveMargin: DEFAULT_ADAPTIVE_MARGIN } : rules;
  const origin = vi.spyOn(gateway,'productionAuthOrigin').mockReturnValue('https://veil-of-ignorance-ten.vercel.app');
  cloud.setHeader.mockClear();
  vi.useFakeTimers();
  try {
    cloud.mismatch=true;
    const rejected = expect(persistFishAccountPreference('A',key,submitted)).rejects.toThrow('云端尚未确认');
    await vi.advanceTimersByTimeAsync(4000);
    await rejected;
    expect(cloud.writes).toBe(2);
    expect(cloud.setHeader.mock.calls).toEqual([[gateway.INSTANT_CAMPAIGN_HEADER,'1']]);
    cloud.mismatch=false;
    await persistFishAccountPreference('A',key,submitted);
    localStorage.clear();
    __resetSimStateSyncForTests();
    login('A');
    if (key === FISH_ACCOUNT_SETTINGS_KEY || key === FISH_ACCOUNT_CONTINUITY_KEY) {
      await hydrateSimState('A',[key]);
      expect(readFishAccountSettings()).toEqual(submitted);
      expect(readFishCards()).toEqual(value.cards);
    } else if (key === FISH_INSTANT_POSITION_V2_KEY || key === FISH_INSTANT_POSITION_V3_KEY || key === FISH_INSTANT_POSITION_V4_KEY || key === FISH_INSTANT_POSITION_V5_KEY || key === FISH_INSTANT_POSITION_V6_KEY) {
      await hydrateSimState('A',[key]);
      expect(readInstantPositionSettings('A')).toEqual(submitted);
    } else {
      await ensureCaptureExclusionsReady('A',new AbortController().signal);
      expect(readCaptureExclusions()).toEqual(rules);
    }
  } finally { origin.mockRestore(); cloud.mismatch=false; vi.useRealTimers(); }
});
it('confirms the independent exclusion preference before first capture and preserves the frozen template on an account change',async()=>{
  login('capture-veto-device');
  const owner='capture-veto-device', key=FISH_CAPTURE_EXCLUSIONS_KEY, signal=new AbortController().signal;
  const {label,metric,snapshot}=makeQualityBuyFilter('adx-v1:ADX','<',30,true,[ADX_DEF]);
  const rules=[{kind:'indicator' as const,enabled:true,indicator:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:'<=' as const,threshold:30}}];
  cloud.rows.set(owner+key,{key,value:rules,updated_at:new Date().toISOString()});
  cloud.fail=true;
  await expect(ensureCaptureExclusionsReady(owner,signal)).rejects.toThrow('尚未确认');
  cloud.fail=false;
  await ensureCaptureExclusionsReady(owner,signal);
  expect(readCaptureExclusions()).toEqual(rules);
  expect(cloud.writes).toBe(0);
  const legacy=freezeFishCaptureTemplate({cards:value.cards,combination:value.combination,selection:value.selection,
    wick:value.downwardWick,turnover:readCaptureTurnoverSettings(),lookback:{hours:24,followsInterval:false}},fishFeatureDefinitions([CBI2_DEF]));
  const original=JSON.stringify(legacy);
  const copy=freezeFishCaptureTemplate({...legacy,exclusions:readCaptureExclusions()},[]);
  validateFishCaptureTemplate(legacy);
  expect(JSON.stringify(legacy)).toBe(original);
  expect(legacy.exclusions).toBeUndefined();
  expect(captureTemplateVersion(legacy)).toBe(1);
  expect(captureTemplateVersion(copy)).toBe(2);
  login('other-capture-device');
  expect(readCaptureExclusions()).toEqual([]);
  expect(copy.exclusions).toEqual(rules);
  expect(captureExclusionKey(copy.exclusions)).toBe(captureExclusionKey([{indicator:rules[0].indicator,enabled:true,kind:'indicator'}]));
  expect(()=>validateFishCaptureTemplate({...copy,exclusions:[{...rules[0],indicator:{...rules[0].indicator,threshold:NaN}}]})).toThrow();
});
it('shares the first account read before scanning or merging an import on a new device', async () => {
  login('new-device');
  const key = FISH_CAPTURE_BLACKLIST_KEY;
  cloud.rows.set('new-device' + key, {key, value:['PEPE'], updated_at:new Date().toISOString()});
  await Promise.all([ensureCaptureBlacklistReady('new-device'), ensureCaptureBlacklistReady('new-device')]);
  expect(cloud.reads).toEqual([[key]]);
  expect(readCaptureBlacklist()).toEqual(['PEPE']);
  expect(cloud.writes).toBe(0);
});
it('distinguishes an unavailable account list from a verified empty list and retries', async () => {
  login('offline-owner');
  cloud.fail=true;
  await expect(ensureCaptureBlacklistReady('offline-owner')).rejects.toThrow('尚未读取');
  const key = 'sim_offline-owner_' + FISH_CAPTURE_BLACKLIST_KEY;
  expect(localStorage.getItem(key)).toBeNull();
  cloud.fail=false;
  await ensureCaptureBlacklistReady('offline-owner');
  expect(localStorage.getItem(key)).toBe('[]');
  expect(cloud.writes).toBe(0);
  login('another-owner');
  await expect(ensureCaptureBlacklistReady('offline-owner')).rejects.toThrow('账号');
});

it('can skip an unavailable blacklist locally and requires a fresh confirmation after re-enabling', async () => {
  login('switch-user');
  const prefix = 'sim_switch-user_';
  const source = {symbol:'BTCUSDT'};
  const key = FISH_CAPTURE_BLACKLIST_KEY;
  cloud.rows.set('switch-user' + key, {key,value:['BTC'],updated_at:new Date().toISOString()});
  await ensureCaptureBlacklistReady('switch-user');
  expect(accountCaptureAllows('switch-user',source)).toBe(false);
  setCaptureBlacklistEnabled(prefix,false);
  cloud.fail=true; cloud.reads.length=0;
  await ensureCaptureBlacklistReady('switch-user');
  expect(cloud.reads).toEqual([]);
  expect(accountCaptureAllows('switch-user',source)).toBe(true);
  expect(accountCaptureAllows('other-user',source)).toBe(false);
  setCaptureBlacklistEnabled(prefix,true);
  await expect(ensureCaptureBlacklistReady('switch-user')).rejects.toThrow();
  expect(accountCaptureAllows('switch-user',{symbol:'ETHUSDT'})).toBe(false);
  cloud.fail=false;
  await ensureCaptureBlacklistReady('switch-user');
  expect(accountCaptureAllows('switch-user',source)).toBe(false);
  expect(accountCaptureAllows('switch-user',{symbol:'ETHUSDT'})).toBe(true);
});

it('restores the separate capture blacklist on a clean device and isolates accounts', async () => {
  await persistFishAccountPreference('A', FISH_CAPTURE_BLACKLIST_KEY, ['龙虾', '1INCH']);
  expect(cloud.rows.get('A' + FISH_CAPTURE_BLACKLIST_KEY)?.value).toEqual(['龙虾', '1INCH']);
  localStorage.clear();
  __resetSimStateSyncForTests();
  login('A');
  expect(await loadFishAccountPreferences('A')).toBe(true);
  expect(readCaptureBlacklist()).toEqual(['龙虾', '1INCH']);
  login('B');
  expect(readCaptureBlacklist()).toEqual([]);
});
it('explicit save is acknowledged by the account server; a clean second computer restores the entire configuration',async()=>{
  const first=renderHook(()=>useFishAccountSettings());
  expect(cloud.writes).toBe(0);
  await act(async()=>first.result.current.save(value));
  expect(cloud.rows.get('A'+FISH_ACCOUNT_SETTINGS_KEY)?.value).toEqual(value);
  first.unmount();localStorage.clear();__resetSimStateSyncForTests();login('A');
  await hydrateSimState('A');
  const second=renderHook(()=>useFishAccountSettings());
  expect(second.result.current.settings).toEqual(value);
  expect(readFishCards()).toEqual(value.cards);expect(readFishCombination()).toBe('or');
  expect(readFishLookback()).toBe(24);expect(readFishDownwardWick()).toEqual(value.downwardWick);
  expect(resetFishAuto()).toMatchObject({mode:'manual',hours:8});
  // Opening cannot republish a preset over the saved server configuration.
  expect(cloud.writes).toBe(1);
});
it('an already open computer adopts another computer’s save on focus, while other accounts stay isolated',async()=>{
  await hydrateSimState('A');
  const confirmed = vi.fn();
  const unsubscribe = onFishAccountPreferencesConfirmed(confirmed);
  const view=renderHook(()=>useFishAccountSettings(true));
  await act(async()=>{await Promise.resolve();});
  confirmed.mockClear();
  cloud.rows.set('A'+FISH_ACCOUNT_SETTINGS_KEY,{key:FISH_ACCOUNT_SETTINGS_KEY,value,updated_at:new Date(Date.now()+1000).toISOString()});
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  await waitFor(()=>expect(view.result.current.settings).toEqual(value));
  expect(confirmed.mock.calls).toEqual([['A']]);
  unsubscribe();
  login('B');view.rerender();
  await waitFor(()=>expect(view.result.current.settings).toBeNull());
  expect(readFishCards()).toEqual([]);
});
it('a failed cloud save reports failure and keeps the local value available for retry',async()=>{
  cloud.fail=true;const view=renderHook(()=>useFishAccountSettings());
  await act(async()=>{await expect(view.result.current.save(value)).rejects.toThrow('云端尚未确认');});
  expect(view.result.current.settings).toEqual(value);expect(cloud.rows.size).toBe(0);
  cloud.fail=false;
  await act(async()=>view.result.current.save(value));
  expect(cloud.rows.get('A'+FISH_ACCOUNT_SETTINGS_KEY)?.value).toEqual(value);
}, 15_000);

it('server preferences win even when the other computer’s clock is behind',async()=>{
 const view=renderHook(()=>useFishAccountSettings());
 await act(async()=>view.result.current.save(value));
 const remote={...value,lookbackHours:48};
 cloud.rows.set('A'+FISH_ACCOUNT_SETTINGS_KEY,{key:FISH_ACCOUNT_SETTINGS_KEY,value:remote,updated_at:'2000-01-01T00:00:00.000Z'});
 await act(async()=>{await hydrateSimState('A',[FISH_ACCOUNT_SETTINGS_KEY]);});
 expect(view.result.current.settings).toEqual(remote);
});

it('updates coverage in saved account settings without replacing fixed algorithms and restores it on another computer', async () => {
 const first=renderHook(()=>useFishAccountSettings());
 await act(()=>first.result.current.save(value));
 await act(()=>first.result.current.saveLookback(1));
 expect(cloud.rows.get('A'+FISH_ACCOUNT_SETTINGS_KEY)?.value).toEqual({...value,lookbackHours:1,lookbackFollowsInterval:false});
 expect(readFishLookback()).toBe(1);
 first.unmount();localStorage.clear();__resetSimStateSyncForTests();login('A');
 await hydrateSimState('A');
 expect(readFishLookback()).toBe(1);
 expect(readFishCards()).toEqual(value.cards);
 login('B');
 expect(readFishLookback()).toBe(1);
 const second=renderHook(()=>useFishAccountSettings());
 await act(()=>second.result.current.saveLookback(4));
 expect(readFishLookback()).toBe(4);
 login('A');
 expect(readFishLookback()).toBe(1);
 second.unmount();
});

it('persists coverage for an account without a fixed algorithm snapshot', async () => {
 const first=renderHook(()=>useFishAccountSettings());
 expect(readFishLookback()).toBe(1);
 await act(()=>first.result.current.saveLookback(2));
 expect(first.result.current.settings).toBeNull();
 first.unmount();localStorage.clear();__resetSimStateSyncForTests();login('A');
 await hydrateSimState('A');
 expect(readFishLookback()).toBe(2);
 const second=renderHook(()=>useFishAccountSettings());
 await act(async()=>{await expect(second.result.current.saveLookback(0)).rejects.toThrow('扫描覆盖时间');});
 expect(readFishLookback()).toBe(2);
 second.unmount();
});

it('saves custom wick settings separately and adopts them on another device without replacing the existing account settings', async () => {
  const first = renderHook(() => useFishAccountSettings());
  await act(() => first.result.current.save(value));
  const original = first.result.current.settings;
  const wick = { enabled:true, hours:1, atrMultiple:4.25 };
  await act(() => first.result.current.saveDownwardWick(wick));
  expect(first.result.current.settings).toBe(original);
  expect(first.result.current.downwardWick).toEqual(wick);
  expect(cloud.rows.get('A'+FISH_ACCOUNT_SETTINGS_KEY)?.value).toEqual(value);
  expect(cloud.rows.get('A'+FISH_WICK_SETTINGS_KEY)?.value).toEqual(wick);
  await act(() => first.result.current.saveLookback(2));
  expect(readFishDownwardWick()).toEqual(wick);

  first.unmount();localStorage.clear();__resetSimStateSyncForTests();login('A');
  await hydrateSimState('A');
  const second=renderHook(()=>useFishAccountSettings(true));
  expect(second.result.current.downwardWick).toEqual(wick);
  expect(second.result.current.settings).toEqual({...value,lookbackHours:2,lookbackFollowsInterval:false});
  const remote = {...wick,hours:24,atrMultiple:3.75};
  cloud.rows.set('A'+FISH_WICK_SETTINGS_KEY,{key:FISH_WICK_SETTINGS_KEY,value:remote,updated_at:'2000-01-01T00:00:00.000Z'});
  await act(()=>hydrateSimState('A',[FISH_WICK_SETTINGS_KEY]));
  expect(second.result.current.downwardWick).toEqual(remote);
  login('B');second.rerender();
  expect(second.result.current.downwardWick).toEqual({enabled:true,hours:48,atrMultiple:3});
});

it('restores an explicit one-hour override without a fixed snapshot and can resume following the frequency', async () => {
  const schedule = {mode:'auto' as const, hours:5/60};
  const first = renderHook(() => useFishAccountSettings());
  expect(resolveFishCaptureLookback(first.result.current.lookback, schedule)).toBe(5/60);
  await act(() => first.result.current.saveLookback(1));
  first.unmount();localStorage.clear();__resetSimStateSyncForTests();login('A');
  await hydrateSimState('A');
  const second = renderHook(() => useFishAccountSettings());
  expect(resolveFishCaptureLookback(second.result.current.lookback, schedule)).toBe(1);
  await act(() => second.result.current.saveLookback(1, true));
  expect(resolveFishCaptureLookback(second.result.current.lookback, schedule)).toBe(5/60);
});

it('restores the saved blacklist switch, default expansion and schedule over a previous device schedule',async()=>{
  login('capture-settings-A');
  const owner = 'capture-settings-A';
  const device = renderHook(()=>useFishAccountSettings());
  await act(async()=>device.result.current.save({...value,captureScheduleRevision:'new-choice',auto:{mode:'auto',hours:1,intervalMinutes:2}}));
  await persistFishAccountPreference(owner,FISH_CAPTURE_OPEN_KEY,false);
  await persistFishAccountPreference(owner,FISH_CAPTURE_BLACKLIST_MODE_KEY,'off');
  device.unmount();
  localStorage.clear(); __resetSimStateSyncForTests(); login(owner);
  localStorage.setItem(getUserPrefix()+'fish-auto-schedule.v1',JSON.stringify({mode:'manual',hours:8,revision:'old-choice'}));
  expect(await loadFishAccountPreferences(owner)).toBe(true);
  expect(resetFishAuto()).toMatchObject({mode:'auto',hours:2/60});
  expect(captureBlacklistMode(getUserPrefix())).toBe('off');
  expect(localStorage.getItem(getUserPrefix()+FISH_CAPTURE_OPEN_KEY)).toBe('false');
  login('capture-settings-B');
  expect(captureBlacklistMode(getUserPrefix())).toBe('default');
  expect(localStorage.getItem(getUserPrefix()+FISH_CAPTURE_OPEN_KEY)).toBeNull();
  await expect(persistFishAccountPreference(owner,FISH_CAPTURE_OPEN_KEY,true)).rejects.toThrow('账号已切换');
});

it('hydrates versioned buy-after snapshots independently of a polling older page',async()=>{
  const old={version:'instant-template-monitor-v1',templateId:'old',name:'old',plan:{frozenVersions:[]}};
  const next={...old,templateId:'new',name:'new'};
  const v1=FISH_INSTANT_MONITOR_KEY,v2=FISH_INSTANT_MONITOR_V2_KEY;
  cloud.rows.set('A'+v2,{key:v2,value:next,updated_at:new Date().toISOString()});
  cloud.rows.set('A'+v1,{key:v1,value:old,updated_at:new Date().toISOString()});
  await loadFishAccountPreferences('A');
  expect(readInstantMonitorSettings('A')).toEqual(next);
  expect(readInstantMonitorSettings('B')).toBeUndefined();
  expect(JSON.parse(localStorage.getItem(getUserPrefix('A')+v1)!)).toEqual(old);
  await persistFishAccountPreference('A',v2,null);
  expect(cloud.rows.get('A'+v2)?.value).toEqual({version:'instant-default-monitor-v1'});
  expect(cloud.rows.get('A'+v1)?.value).toEqual(old);
  localStorage.clear();__resetSimStateSyncForTests();login('A');
  await hydrateSimState('A',[v2,v1]);
  expect(readInstantMonitorSettings('A')).toBeUndefined();
});

it('stores mirror sizing separately and keeps new fixed preferences ahead of legacy tab writes',async()=>{
  login('mirror-user');
  const owner='mirror-user';
  const old={...DEFAULT_INSTANT_POSITION,adaptiveMargin:DEFAULT_ADAPTIVE_MARGIN};
  const next={...old,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_MIRROR_WIN_V2}} as const;
  const {result,unmount}=renderHook(()=>useInstantPositionSettings(owner));
  await act(async()=>result.current.save(old));
  await act(async()=>result.current.save(next));
  expect(cloud.rows.get(owner+FISH_INSTANT_POSITION_V2_KEY)?.value).toEqual(old);
  expect(cloud.rows.get(owner+FISH_INSTANT_POSITION_V3_KEY)?.value).toEqual(next);
  await act(async()=>persistFishAccountPreference(owner,FISH_INSTANT_POSITION_V2_KEY,old));
  expect(readInstantPositionSettings(owner)).toEqual(next);
  await act(async()=>result.current.save(DEFAULT_INSTANT_POSITION));
  expect(readInstantPositionSettings(owner)).toEqual(DEFAULT_INSTANT_POSITION);
  unmount();
});

it('keeps v4 ahead of v3 writes, including after adaptive sizing is switched off',async()=>{
  const owner='positive-user';
  login(owner);
  const old={...DEFAULT_INSTANT_POSITION,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_MIRROR_WIN_V2}} as const;
  const next={...old,adaptiveMargin:{...old.adaptiveMargin,version:INSTANT_POSITIVE_NET_V3,lossPct:0.5}} as const;
  const {result,unmount}=renderHook(()=>useInstantPositionSettings(owner));
  await act(async()=>result.current.save(old));
  await act(async()=>result.current.save(next));
  expect(cloud.rows.get(owner+FISH_INSTANT_POSITION_V3_KEY)?.value).toEqual(old);
  expect(cloud.rows.get(owner+FISH_INSTANT_POSITION_V4_KEY)?.value).toEqual(next);
  await act(async()=>persistFishAccountPreference(owner,FISH_INSTANT_POSITION_V3_KEY,old));
  expect(readInstantPositionSettings(owner)).toEqual(next);
  await act(async()=>result.current.save(DEFAULT_INSTANT_POSITION));
  expect(readInstantPositionSettings(owner)).toEqual(DEFAULT_INSTANT_POSITION);
  unmount();
});

it('keeps v5 separate from legacy positive-net tabs and preserves an explicit disable',async()=>{
  const owner='flat-user';
  login(owner);
  const old={...DEFAULT_INSTANT_POSITION,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_POSITIVE_NET_V3}} as const;
  const next={...old,adaptiveMargin:{...old.adaptiveMargin,version:INSTANT_REPORT_FLAT_V4,lossPct:0.5}} as const;
  const {result,unmount}=renderHook(()=>useInstantPositionSettings(owner));
  await act(async()=>result.current.save(old));
  await act(async()=>result.current.save(next));
  expect(cloud.rows.get(owner+FISH_INSTANT_POSITION_V4_KEY)?.value).toEqual(old);
  expect(cloud.rows.get(owner+FISH_INSTANT_POSITION_V5_KEY)?.value).toEqual(next);
  await act(async()=>persistFishAccountPreference(owner,FISH_INSTANT_POSITION_V4_KEY,old));
  expect(readInstantPositionSettings(owner)).toEqual(next);
  await act(async()=>result.current.save(DEFAULT_INSTANT_POSITION));
  expect(readInstantPositionSettings(owner)).toEqual(DEFAULT_INSTANT_POSITION);
  unmount();
});

it('烹小鲜按新到旧读取八版监测键，与捕捞批次并行且不提前放行整组设置',async()=>{
  vi.useFakeTimers();
  const owner='monitor-priority';
  const confirm=vi.fn(),off=onFishAccountPreferencesConfirmed(confirm);
  try {
    login(owner);
    cloud.stallKey=FISH_ACCOUNT_SETTINGS_KEY;
    const all=loadFishAccountPreferences(owner);
    const monitor=loadInstantMonitorPreferences(owner);
    expect(loadInstantMonitorPreferences(owner)).toBe(monitor);
    await vi.advanceTimersByTimeAsync(10);
    expect(cloud.reads.filter(keys=>keys.includes(FISH_INSTANT_MONITOR_KEY))).toEqual([[FISH_INSTANT_MONITOR_V11_KEY,FISH_INSTANT_MONITOR_V10_KEY,FISH_INSTANT_MONITOR_V9_KEY,FISH_INSTANT_MONITOR_V8_KEY,FISH_INSTANT_MONITOR_V7_KEY,FISH_INSTANT_MONITOR_V6_KEY,FISH_INSTANT_MONITOR_V5_KEY,FISH_INSTANT_MONITOR_V4_KEY,FISH_INSTANT_MONITOR_V3_KEY,FISH_INSTANT_MONITOR_V2_KEY,FISH_INSTANT_MONITOR_KEY]]);
    expect(await monitor).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    cloud.stallKey='';
    await vi.advanceTimersByTimeAsync(16000);
    expect(await all).toBe(true);
    expect(confirm).toHaveBeenCalledWith(owner);
  } finally { cloud.stallKey='';off();vi.useRealTimers(); }
});

it('监测两版键超时不得先放行整体，重试保留原有网络等候时间',async()=>{
  vi.useFakeTimers();
  const owner='monitor-slow';
  const confirm=vi.fn(),off=onFishAccountPreferencesConfirmed(confirm);
  try {
    login(owner);
    cloud.stallKey=FISH_INSTANT_MONITOR_KEY;
    const all=loadFishAccountPreferences(owner);
    await vi.advanceTimersByTimeAsync(12_700);
    expect(confirm).not.toHaveBeenCalled();
    expect(cloud.reads.filter(keys=>keys.includes(FISH_INSTANT_MONITOR_KEY))).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await all).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    cloud.stallKey='';
    const retry=loadFishAccountPreferences(owner);
    await vi.advanceTimersByTimeAsync(10);
    expect(await retry).toBe(true);
    expect(confirm).toHaveBeenCalledOnce();
  } finally { cloud.stallKey='';off();vi.useRealTimers(); }
});

it('shares a bounded account read, ignores a stuck template catalog and preserves active settings',async()=>{
  vi.useFakeTimers();
  const confirm=vi.fn(), off=onFishAccountPreferencesConfirmed(confirm);
  try {
    const owner='catalog-delay';
    login(owner);
    cloud.rows.set(owner+FISH_ACCOUNT_SETTINGS_KEY,{key:FISH_ACCOUNT_SETTINGS_KEY,value,updated_at:new Date().toISOString()});
    cloud.stallKey=FISH_CAPTURE_TEMPLATES_KEY;
    const read=loadFishAccountPreferences(owner);
    expect(loadFishAccountPreferences(owner)).toBe(read);
    await vi.advanceTimersByTimeAsync(10);
    expect(confirm).toHaveBeenCalledWith(owner);
    expect(await read).toBe(true);
    expect(readFishCards()).toEqual(value.cards);
    expect(cloud.reads.find(keys=>keys.includes(FISH_ACCOUNT_SETTINGS_KEY))).not.toContain(FISH_CAPTURE_TEMPLATES_KEY);
    expect(cloud.reads).toContainEqual([FISH_CAPTURE_TEMPLATES_KEY]);
    await vi.advanceTimersByTimeAsync(16000);
    expect(confirm).toHaveBeenCalledTimes(1);
  } finally { cloud.stallKey='';off();vi.useRealTimers(); }
});

it.each(['success','switch','failure'] as const)('recovers a timed out active read only for the same confirmed owner (%s)',async outcome=>{
  vi.useFakeTimers();
  const confirm=vi.fn(), off=onFishAccountPreferencesConfirmed(confirm);
  try {
    const owner='timeout-'+outcome;
    login(owner);
    cloud.stallKey=FISH_ACCOUNT_SETTINGS_KEY;
    const pending=loadFishAccountPreferences(owner);
    await vi.advanceTimersByTimeAsync(15100);
    expect(confirm).not.toHaveBeenCalled();
    cloud.stallKey='';
    if(outcome==='switch') login('changed');
    cloud.fail=outcome==='failure';
    await vi.advanceTimersByTimeAsync(600);
    expect(await pending).toBe(outcome==='success');
    expect(confirm).toHaveBeenCalledTimes(outcome==='success'?1:0);
    expect(cloud.reads.filter(keys=>keys.includes(FISH_ACCOUNT_SETTINGS_KEY))).toHaveLength(outcome==='switch'?1:2);
  } finally { cloud.stallKey='';cloud.fail=false;off();vi.useRealTimers(); }
});

it('restores the A45 profile and V5 sizing ahead of edits from an older page',async()=>{
  login('a45');
  const a={...value,flow:{...a45CaptureFlow}};
  await persistFishAccountPreference('a45',FISH_ACCOUNT_SETTINGS_KEY,a);
  await persistFishAccountPreference('a45',FISH_INSTANT_POSITION_V7_KEY,{...DEFAULT_INSTANT_POSITION,leverage:20});
  expect(cloud.rows.get('a45'+captureNextKeys[FISH_ACCOUNT_SETTINGS_KEY])?.value).toEqual(a);
  localStorage.clear();__resetSimStateSyncForTests();login('a45');
  await persistFishAccountPreference('a45',FISH_ACCOUNT_SETTINGS_KEY,value);
  await persistFishAccountPreference('a45',FISH_INSTANT_POSITION_V6_KEY,DEFAULT_INSTANT_POSITION);
  localStorage.clear();__resetSimStateSyncForTests();login('a45');
  await loadFishAccountPreferences('a45');
  expect(readFishAccountSettings()).toEqual(a);
  expect(readInstantPositionSettings('a45')?.leverage).toBe(20);
  await persistFishAccountPreference('a45',FISH_ACCOUNT_SETTINGS_KEY,{...value,lookbackHours:3});
  expect(readFishAccountSettings()?.lookbackHours).toBe(3);
  expect(cloud.rows.get('a45'+FISH_ACCOUNT_SETTINGS_KEY)?.value).toEqual(value);
});

it('switches paper sizing with the selected A template, keeping older keys and signals independent',async()=>{
  const {a45X3CaptureFlow}=await import('@/lib/fish/captureFlowSettings');
  const {FISH_ACCOUNT_X3_KEY}=await import('@/lib/fish/accountSettings');
  const a={...value,flow:a45CaptureFlow}, triple={...value,flow:a45X3CaptureFlow};
  const settings=(scale:number)=>({...DEFAULT_INSTANT_POSITION, leverage:20,marginPct:5*scale,
    adaptiveMargin:{version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5,winPct:5.5*scale,lossPct:scale}});
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,a);
  await persistFishAccountPreference('A',FISH_INSTANT_POSITION_V7_KEY,settings(1));
  await persistFishAccountPreference('A',FISH_INSTANT_POSITION_V8_KEY,settings(3));
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,triple);
  localStorage.clear();__resetSimStateSyncForTests();login('A');
  await loadFishAccountPreferences('A');
  const view=renderHook(()=>useInstantPositionSettings('A'));
  for(const profile of [triple,a,triple]){
    await act(async()=>{await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,profile);});
    expect(readFishAccountSettings()).toEqual(profile);
    expect(view.result.current.settings).toEqual(settings(profile===a?1:3));
    expect(readInstantPositionSettings('A',false)).toEqual(settings(1));
    expect(readInstantPositionSettings('A',true)).toEqual(settings(3));
    expect(cloud.rows.get('A'+FISH_ACCOUNT_X3_KEY)?.value).toEqual(profile);
    expect(cloud.rows.get('A'+captureNextKeys[FISH_ACCOUNT_SETTINGS_KEY])?.value).toEqual(a);
  }
  await expect(view.result.current.save(settings(1))).rejects.toThrow();
  view.unmount();
});

it('persists v4 independently of older tabs, routing pending budgets by frozen admission',async()=>{
  const {a45X3CaptureFlow,a45FullCaptureFlow,A45_FULL_VERSION,A45_X3_VERSION}=await import('@/lib/fish/captureFlowSettings');
  const {FISH_ACCOUNT_FULL_KEY,FISH_ACCOUNT_X3_KEY}=await import('@/lib/fish/accountSettings');
  const triple={...value,flow:a45X3CaptureFlow}, full={...value,flow:a45FullCaptureFlow};
  const base={...DEFAULT_INSTANT_POSITION,leverage:20,marginPct:15,adaptiveMargin:{
    version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5,winPct:16.5,lossPct:3}};
  const newer={...base,availableUsdt:530};
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,triple);
  await persistFishAccountPreference('A',FISH_INSTANT_POSITION_V8_KEY,base);
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,full);
  expect(readInstantPositionSettings('A')).toBeUndefined();
  await persistFishAccountPreference('A',FISH_INSTANT_POSITION_V9_KEY,newer);
  localStorage.clear();__resetSimStateSyncForTests();login('A');
  await loadFishAccountPreferences('A');
  const view=renderHook(()=>useInstantPositionSettings('A'));
  expect(view.result.current.settings).toEqual(newer);
  await expect(view.result.current.save({...newer,marginPct:5})).rejects.toThrow();
  for(const profile of [triple,full]){
    await act(async()=>{await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,profile)});
    expect(readFishAccountSettings()).toEqual(profile);
    expect(view.result.current.settings).toEqual(profile===full?newer:base);
    expect(readInstantPositionSettings('A',false)).toEqual(DEFAULT_INSTANT_POSITION);
    expect(readInstantPositionSettings('A',A45_FULL_VERSION)).toEqual(newer);
    expect(readInstantPositionSettings('A',A45_X3_VERSION)).toEqual(base);
    expect(cloud.rows.get('A'+FISH_ACCOUNT_FULL_KEY)?.value).toEqual(profile);
    expect(cloud.rows.get('A'+FISH_ACCOUNT_X3_KEY)?.value).toEqual(triple);
  }
  await act(async()=>{
    await persistFishAccountPreference('A',FISH_ACCOUNT_X3_KEY,value);
    await persistFishAccountPreference('A',FISH_INSTANT_POSITION_V8_KEY,{...base,availableUsdt:100});
  });
  expect(readFishAccountSettings()).toEqual(full);
  expect(view.result.current.settings).toEqual(newer);
  view.unmount();
});

it('isolates per-close D from older tabs and supports loading a legacy card into the new profile',async()=>{
  const {a45FullCaptureFlow}=await import('@/lib/fish/captureFlowSettings');
  const {FISH_ACCOUNT_LEVEL_KEY,FISH_ACCOUNT_FULL_KEY}=await import('@/lib/fish/accountSettings');
  const {TREND_D_EACH_BAR_ID}=await import('@/lib/fish/trendD');
  const legacy={...value,flow:a45FullCaptureFlow};
  const level={...legacy,cards:[{...value.cards[0],featureId:TREND_D_EACH_BAR_ID,pref:{...value.cards[0].pref,statistic:'SIGNAL'}}]};
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,legacy);
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,level);
  expect(cloud.rows.get('A'+FISH_ACCOUNT_FULL_KEY)?.value).toEqual(legacy);
  expect(cloud.rows.get('A'+FISH_ACCOUNT_LEVEL_KEY)?.value).toEqual(level);
  await persistFishAccountPreference('A',FISH_ACCOUNT_FULL_KEY,value);
  localStorage.clear();__resetSimStateSyncForTests();login('A');
  await loadFishAccountPreferences('A');
  expect(readFishAccountSettings()).toEqual(level);
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,legacy);
  expect(readFishAccountSettings()).toEqual(legacy);
  expect(cloud.rows.get('A'+FISH_ACCOUNT_FULL_KEY)?.value).toEqual(value);
  expect(cloud.rows.get('A'+FISH_ACCOUNT_LEVEL_KEY)?.value).toEqual(legacy);
});

const evidenceProfile:FishAccountSettings={
  ...value, continuityGapHours:18, cards:[{...value.cards[0],role:'a'}],
  roles:[{id:'a',name:'嗅探 1 号',combination:'and',evidence:{mode:'at-least',minimum:1,cards:[
    {id:'s',enabled:true,featureId:'state',pref:{statistic:'state',direction:'>',threshold:'0.65',constraints:[]}},
  ]}}],
};
it('趋势证据+ v10 云端恢复、旧设备回写及主动删除证据后均保持正确版本',async()=>{
  const owner='evidence-owner',v10='fish-account-settings.v10';
  login(owner);
  const older={...value,continuityGapHours:12};
  await persistFishAccountPreference(owner,FISH_ACCOUNT_SETTINGS_KEY,older);
  const view=renderHook(()=>useFishAccountSettings());
  await act(async()=>view.result.current.save(evidenceProfile));
  expect(cloud.rows.get(owner+v10)?.value).toEqual(evidenceProfile);
  expect(cloud.rows.get(owner+FISH_ACCOUNT_CONTINUITY_KEY)?.value).toEqual(older);
  await act(async()=>{await view.result.current.saveLookback(36);});
  await act(async()=>persistFishAccountPreference(owner,FISH_ACCOUNT_CONTINUITY_KEY,{...older,continuityGapHours:4}));
  const active={...evidenceProfile,lookbackHours:36,lookbackFollowsInterval:false};
  expect(view.result.current.settings).toEqual(active);
  view.unmount();
  localStorage.clear();__resetSimStateSyncForTests();login(owner);
  await loadFishAccountPreferences(owner);
  expect(readFishAccountSettings()).toEqual(active);
  expect(loadFishCardsForScan([])).toEqual(active.cards);
  await persistFishAccountPreference(owner,FISH_ACCOUNT_SETTINGS_KEY,older);
  expect(readFishAccountSettings()).toEqual(older);
  expect(cloud.rows.get(owner+v10)?.value).toEqual(older);
  login('B');
  expect(readFishAccountSettings()).toBeNull();
});
it('趋势证据+ 拒绝无效模式、角色关联和 N，账号损坏时定时捕捞不会回退到默认卡',async()=>{
  const v10=getUserPrefix()+'fish-account-settings.v10';
  for (const change of [
    (s:FishAccountSettings)=>{s.roles![0].evidence!.mode='bad' as never;},
    (s:FishAccountSettings)=>{s.roles![0].evidence!.minimum=2;},
    (s:FishAccountSettings)=>{s.cards[0].role='missing';},
    (s:FishAccountSettings)=>{s.roles={} as never;},
    (s:FishAccountSettings)=>{delete s.roles;},
  ]) {
    const bad=structuredClone(evidenceProfile);
    change(bad);
    await expect(persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,bad)).rejects.toThrow();
    await expect(persistFishAccountPreference('A','fish-account-settings.v10',bad)).rejects.toThrow();
    expect(cloud.writes).toBe(0);
    localStorage.setItem(v10,JSON.stringify(bad));
    expect(readFishAccountSettings()).toBeNull();
    expect(loadFishCardsForScan(['cbi2','cba'])).toEqual([]);
  }
  const off=structuredClone(evidenceProfile);
  off.roles![0].evidence!.cards[0].enabled=false;
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,off);
  expect(readFishAccountSettings()).toEqual(off);
});

it('趋势证据+ 重试仅保留当前提交，旧页面未确认的草稿不能覆盖新账号设置',async()=>{
  const prefix=getUserPrefix();
  const clearOld=rememberFishAlgorithmSubmission(prefix,value);
  const clearFirst=rememberFishAlgorithmSubmission(prefix,evidenceProfile);
  const edited={...evidenceProfile,lookbackHours:36};
  const clearLatest=rememberFishAlgorithmSubmission(prefix,edited);
  try {
    clearFirst();
    expect(readSubmittedFishAccountProfile(prefix)).toEqual(edited);
    await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,edited);
    clearLatest();
    expect(readSubmittedFishAccountProfile(prefix)).toBeNull();
    expect(readFishAccountSettings()).toEqual(edited);
  } finally {clearOld();clearFirst();clearLatest();}
});

it('星标证据和剃刀用独立 v12，停用卡也保护，恢复时不受旧版草稿、回写或切换模板影响',async()=>{
  const owner='stars-owner',v11='fish-account-settings.v11',v12='fish-account-settings.v12';
  login(owner);
  const older=structuredClone(evidenceProfile);
  older.cards[0].pref.count='2';
  await persistFishAccountPreference(owner,FISH_ACCOUNT_SETTINGS_KEY,older);
  expect(cloud.rows.get(owner+v11)?.value).toEqual(older);
  const next=structuredClone(older);
  next.roles![0].evidence!.cards.push({id:'ratio',enabled:false,featureId:'star-volume-1h-1m-v1',
    pref:{threshold:'1',direction:'>',statistic:'结果',constraints:[]}});
  const prefix=getUserPrefix(), stale=rememberFishAlgorithmSubmission(prefix,older);
  const clear=rememberFishAlgorithmSubmission(prefix,next);
  try {
    expect(sessionStorage.getItem(prefix+v12)).toBe(JSON.stringify(next));
    expect(readSubmittedFishAccountProfile(prefix)).toEqual(next);
    const view=renderHook(()=>useFishAccountSettings());
    await act(async()=>view.result.current.save(next));
    expect(cloud.rows.get(owner+v12)?.value).toEqual(next);
    expect(cloud.rows.get(owner+v11)?.value).toEqual(older);
    clear();
    expect(readSubmittedFishAccountProfile(prefix)).toBeNull();
    await act(async()=>persistFishAccountPreference(owner,v11,{...older,lookbackHours:6}));
    expect(view.result.current.settings).toEqual(next);
    view.unmount();
    localStorage.clear();__resetSimStateSyncForTests();login(owner);
    expect(await loadFishAccountPreferences(owner)).toBe(true);
    expect(readFishAccountSettings()).toEqual(next);
    await persistFishAccountPreference(owner,FISH_ACCOUNT_SETTINGS_KEY,evidenceProfile);
    expect(cloud.rows.get(owner+v12)?.value).toEqual(evidenceProfile);
    expect(readFishAccountSettings()).toEqual(evidenceProfile);
    login('B');
    expect(readFishAccountSettings()).toBeNull();
  } finally {clear();stale();}
});
it('仅含星标剃刀时也保护 v12，不允许角色关联损坏后忽略剃刀',async()=>{
  const star:FishAccountSettings={...value,cards:[{...value.cards[0],role:'a'}],
    roles:[{id:'a',name:'A',combination:'and',razorId:'r'}],razors:makeRazors([{
      id:'r',name:'R',rules:[],gates:[{kind:'day-mdd-1m-v1',enabled:true,limit:{mode:'>',lower:12}}]
    }],{})};
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,star);
  expect(cloud.rows.get('Afish-account-settings.v12')?.value).toEqual(star);
  expect(readFishAccountSettings()).toEqual(star);
  const broken={...star,roles:undefined};
  await expect(persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,broken)).rejects.toThrow();
  expect(readFishAccountSettings()).toEqual(star);
});

it('可变回撤使用独立 v13，旧 v12 写入无法改动勾选状态或周期',async()=>{
  const star:FishAccountSettings={...value,cards:[{...value.cards[0],role:'a'}],
    roles:[{id:'a',name:'A',combination:'and',razorId:'r'}],razors:makeRazors([{
      id:'r',name:'R',rules:[],gates:[{kind:'day-mdd-1m-v1',enabled:true,limit:{mode:'>',lower:12}}]
    }],{})};
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,star);
  const variable:FishAccountSettings={...star,razors:makeRazors([{
    id:'r',name:'R',rules:[],gates:[{kind:'window-mdd-1m-v1',enabled:false,window:6,limit:{mode:'>',lower:3}}]
  }],{})};
  await persistFishAccountPreference('A',FISH_ACCOUNT_SETTINGS_KEY,variable);
  expect(cloud.rows.get('Afish-account-settings.v13')?.value).toEqual(variable);
  expect(cloud.rows.get('Afish-account-settings.v12')?.value).toEqual(star);
  await persistFishAccountPreference('A','fish-account-settings.v12',star);
  expect(readFishAccountSettings()).toEqual(variable);
  localStorage.clear();__resetSimStateSyncForTests();login('A');
  expect(await loadFishAccountPreferences('A')).toBe(true);
  expect(readFishAccountSettings()).toEqual(variable);
});
