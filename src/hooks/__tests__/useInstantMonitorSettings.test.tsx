import {a5Gap} from '@/lib/fish/paperGap';
import {FISH_INSTANT_MONITOR_V6_KEY,FISH_INSTANT_MONITOR_V7_KEY} from '@/lib/fish/instantMonitorSettings';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { freezeQualityPlan } from '@/lib/fish/qualityPlanVersions';
import { defaultAdditionContinuation } from '@/lib/fish/qualityAdditionContinuation';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '@/lib/fish/qualityStaticDrawdownSell';
import { FISH_INSTANT_MONITOR_V2_KEY, readInstantMonitorSettings, FISH_INSTANT_MONITOR_KEY } from '@/lib/fish/instantMonitorSettings';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { pushSimStateImmediately } from '@/lib/simStateSync';
import * as preferences from '@/lib/fish/fishPreferencesDb';
import { useInstantMonitorSettings } from '../useInstantMonitorSettings';

vi.mock('@/lib/simStateSync', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/simStateSync')>(), pushSimStateImmediately: vi.fn(),
}));

const owner = 'monitor-settings-fixture';
const key = getUserPrefix(owner) + FISH_INSTANT_MONITOR_KEY;

afterEach(() => {
  cleanup();
  localStorage.removeItem(key);
  localStorage.removeItem(getUserPrefix(owner) + FISH_INSTANT_MONITOR_V2_KEY);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('本机持仓备份首次读取失败，15 秒后自动恢复就绪且不回写账号', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('indexedDB', {});
  const read = vi.spyOn(preferences, 'readFishPreferences')
    .mockRejectedValueOnce(Error('暂不可用')).mockResolvedValueOnce([undefined,undefined]);
  const push = vi.mocked(pushSimStateImmediately).mockClear();
  const { result } = renderHook(() => useInstantMonitorSettings(owner));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.restoreStatus).toBe('error');
  await act(() => vi.advanceTimersByTimeAsync(14_999));
  expect(read).toHaveBeenCalledOnce();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current.restoreStatus).toBe('ready');
  expect(push).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBeNull();
});

it('acknowledges local persistence before the cloud replies and keeps syncing', async () => {
  let reply!: (confirmed: boolean) => void;
  vi.mocked(pushSimStateImmediately).mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  const { result } = renderHook(() => useInstantMonitorSettings(owner));
  await waitFor(() => expect(result.current.restoreStatus).toBe('ready'));
  await act(async () => { await result.current.save(); });
  expect(localStorage.getItem(key)).toBe('null');
  expect(result.current.pendingCloud).toBe(true);
  await act(async () => { reply(true); });
  expect(result.current.pendingCloud).toBe(false);
});

it('automatically retries a failed cloud acknowledgment without reopening settings', async () => {
  vi.useFakeTimers();
  const push = vi.mocked(pushSimStateImmediately);
  push.mockClear().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { result } = renderHook(() => useInstantMonitorSettings(owner));
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(async () => { await result.current.save(); });
  expect(result.current.pendingCloud).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(push).toHaveBeenCalledTimes(2);
  expect(result.current.pendingCloud).toBe(false);
});

it('keeps the latest edit pending when an older reply arrives, and retries immediately on reconnect', async () => {
  vi.useFakeTimers();
  let first!: (ok: boolean) => void;
  const push = vi.mocked(pushSimStateImmediately);
  push.mockClear().mockReturnValueOnce(new Promise(resolve => { first = resolve; }))
    .mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { result } = renderHook(() => useInstantMonitorSettings(owner));
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(async () => { await result.current.save(); await result.current.save(); first(true); });
  expect(result.current.pendingCloud).toBe(true);
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(result.current.pendingCloud).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(push).toHaveBeenCalledTimes(3);
});

it('keeps the old page selection intact and never revives it after a v2 reset', async()=>{
  const push=vi.mocked(pushSimStateImmediately).mockClear().mockResolvedValue(true);
  const old=freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'old'));
  const raw=JSON.stringify({version:'instant-template-monitor-v1',templateId:'before',name:'原版',plan:old});
  localStorage.setItem(key,raw);
  const {result}=renderHook(()=>useInstantMonitorSettings(owner));
  await waitFor(()=>expect(result.current.restoreStatus).toBe('ready'));
  expect(result.current.settings?.templateId).toBe('before');
  const plan=freezeQualityPlan({...old,addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',
    continuation:defaultAdditionContinuation()}});
  await act(async()=>result.current.save({id:'next',name:'长趋势',plan},'paper-recovery-v3'));
  expect(result.current.settings?.templateId).toBe('next');
  expect(readInstantMonitorSettings(owner)?.paperExecution).toBe('paper-recovery-v3');
  expect(push.mock.calls[0][1]).toBe(FISH_INSTANT_MONITOR_V2_KEY);
  await act(async()=>result.current.save());
  expect(push.mock.calls[1][1]).toBe(FISH_INSTANT_MONITOR_V2_KEY);
  expect(readInstantMonitorSettings(owner)).toBeUndefined();
  expect(localStorage.getItem(key)).toBe(raw);
});

it('isolates the paper balance cap from older pages, including after clearing',async()=>{
 const push=vi.mocked(pushSimStateImmediately).mockClear().mockResolvedValue(true);
 const {result}=renderHook(()=>useInstantMonitorSettings(owner));
 await waitFor(()=>expect(result.current.restoreStatus).toBe('ready'));
 const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'budget'),
   paperGap:{...a5Gap(),additionBudget:'paper-add-shared-v2'}});
 await act(async()=>result.current.save({id:'budget',name:'缩量',plan},'paper-recovery-v3'));
 expect(readInstantMonitorSettings(owner)?.plan.paperGap?.additionBudget).toBe('paper-add-shared-v2');
 await act(async()=>result.current.save());
 expect(push.mock.calls.map(c=>c[1])).toEqual([FISH_INSTANT_MONITOR_V6_KEY,FISH_INSTANT_MONITOR_V6_KEY]);
});

it('持仓90%使用独立版本键，重开可读、清空不覆盖旧方案',async()=>{
 const push=vi.mocked(pushSimStateImmediately).mockClear().mockResolvedValue(true);
 const legacy=getUserPrefix(owner)+FISH_INSTANT_MONITOR_V6_KEY;
 const current=getUserPrefix(owner)+FISH_INSTANT_MONITOR_V7_KEY;
 localStorage.setItem(legacy,'null');
 try{
  const {result,unmount}=renderHook(()=>useInstantMonitorSettings(owner));
  await waitFor(()=>expect(result.current.restoreStatus).toBe('ready'));
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'net'),
    paperGap:{...a5Gap(),holdingNetExit:'holding-net-dd90-v1'}});
  await act(async()=>result.current.save({id:'net',name:'持仓90%',plan},'paper-recovery-v3',true));
  unmount();
  const reopened=renderHook(()=>useInstantMonitorSettings(owner));
  await waitFor(()=>expect(reopened.result.current.restoreStatus).toBe('ready'));
  expect(reopened.result.current.settings?.plan.paperGap?.holdingNetExit).toBe('holding-net-dd90-v1');
  await act(async()=>reopened.result.current.save());
  expect(push.mock.calls.map(c=>c[1])).toEqual([FISH_INSTANT_MONITOR_V7_KEY,FISH_INSTANT_MONITOR_V7_KEY]);
  expect(localStorage.getItem(legacy)).toBe('null');
 }finally{localStorage.removeItem(legacy);localStorage.removeItem(current);}
});
