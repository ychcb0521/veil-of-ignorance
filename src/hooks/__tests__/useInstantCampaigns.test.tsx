import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { readPendingInstantCampaignJobs, syncInstantCampaign } from '@/lib/fish/instantCampaignStore';
import { useInstantCampaigns } from '../useInstantCampaigns';
import { openPageInstantPosition } from '../useFish';
import type { FishCdaTracking } from '../useFishCdaTracking';

vi.mock('@/lib/fish/instantCampaignStore', () => ({
  readInstantPositionLedger: vi.fn(async () => ({ positions: [], history: [] })),
  reconcileOpenInstantPositions: vi.fn(async () => undefined),
  readPendingInstantCampaignJobs: vi.fn(),
  saveInstantCampaignInput: vi.fn(),
  saveInstantCampaignSnapshot: vi.fn(),
  saveInstantPosition: vi.fn(),
  subscribeInstantCampaigns: vi.fn(() => () => undefined),
  syncInstantCampaign: vi.fn(),
}));

vi.mock('../useFish', () => ({
  buildPageInstantCampaign: vi.fn(),
  openPageInstantPosition: vi.fn(),
}));

it('retries reading existing archive jobs after a storage failure without waiting for a new signal', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('indexedDB', {});
  const jobs = vi.mocked(readPendingInstantCampaignJobs);
  const snapshot = { id: 'fish-instant-fixture', sell: { at: 2000 } };
  const storageError = new Error('浏览器数据库暂不可用');
  jobs.mockRejectedValueOnce(storageError).mockRejectedValueOnce(storageError);
  jobs.mockResolvedValue([{ input: snapshot, snapshot }] as Awaited<ReturnType<typeof readPendingInstantCampaignJobs>>);
  const tracking: FishCdaTracking = {
    enabled: true, active: 0, awaitingMail: 0, alerts: new Map(), error: '', saving: false, setEnabled: vi.fn(),
  };
  const view = renderHook(() => useInstantCampaigns('fixture-owner', tracking, true));
  try {
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(view.result.current.issue).toContain('浏览器数据库暂不可用');
    expect(syncInstantCampaign).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(syncInstantCampaign).toHaveBeenCalledExactlyOnceWith('fixture-owner', snapshot, expect.any(AbortSignal));
    expect(view.result.current.issue).toBe('');
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('keeps the frozen sale for retry and clears a stale warning after another tab completes it', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('indexedDB', {});
  const snapshot = { id:'fish-instant-sei', source:{symbol:'SEIUSDT'}, sell:{at:2000} };
  const jobs = vi.mocked(readPendingInstantCampaignJobs);
  jobs.mockResolvedValue([{input:snapshot,snapshot}] as Awaited<ReturnType<typeof readPendingInstantCampaignJobs>>);
  const sync = vi.mocked(syncInstantCampaign);
  sync.mockClear().mockRejectedValueOnce(new Error('<!DOCTYPE html><html>' + 'x'.repeat(5000)))
    .mockRejectedValueOnce(new Error('站点安全验证待完成'));
  const tracking: FishCdaTracking = {
    enabled:true, active:0, awaitingMail:0, alerts:new Map(), error:'', saving:false, setEnabled:vi.fn(),
  };
  const view = renderHook(() => useInstantCampaigns('fixture-owner', tracking, true));
  try {
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(view.result.current.issue).toMatch(/^SEIUSDT · 战役待同步（云端接口返回了网页/);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenLastCalledWith('fixture-owner',snapshot,expect.any(AbortSignal));
    expect(view.result.current.issue).toContain('站点安全验证待完成');
    jobs.mockResolvedValue([]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(view.result.current.issue).toBe('');
    expect(sync).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('keeps the saved archive warning on reconnect until its retry confirms the snapshot', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('indexedDB', {});
  const snapshot = {id:'fish-instant-bulla',source:{symbol:'BULLAUSDT'},sell:{at:2000}};
  vi.mocked(readPendingInstantCampaignJobs).mockResolvedValue([{input:snapshot,snapshot}] as Awaited<ReturnType<typeof readPendingInstantCampaignJobs>>);
  let confirm!: () => void;
  const sync = vi.mocked(syncInstantCampaign).mockReset().mockRejectedValueOnce(new Error('TypeError: Failed to fetch'))
    .mockImplementationOnce(() => new Promise<void>(resolve => { confirm = resolve; }));
  const view = renderHook(() => useInstantCampaigns('owner', {
    enabled:true, active:0, awaitingMail:0, alerts:new Map(), error:'', saving:false, setEnabled:vi.fn(),
  }, true));
  try {
    await act(() => vi.advanceTimersByTimeAsync(0));
    const pending = view.result.current.issue;
    expect(pending).toContain('BULLAUSDT · 战役待同步');
    expect(pending).toContain('本机已保存');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(sync).toHaveBeenCalledTimes(2);
    expect(view.result.current.issue).toBe(pending);
    await act(async () => { confirm(); });
    expect(view.result.current.issue).toBe('');
  } finally { view.unmount(); vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it('processes a new local position while a previous archive is still waiting for the cloud', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('indexedDB', {});
  const snapshot = {id:'fish-instant-slow', source:{symbol:'BTWUSDT'}, sell:{at:2000}};
  const jobs = vi.mocked(readPendingInstantCampaignJobs);
  const saved = {input:snapshot, snapshot};
  type Jobs = Awaited<ReturnType<typeof readPendingInstantCampaignJobs>>;
  jobs.mockResolvedValue([saved] as Jobs);
  const sync = vi.mocked(syncInstantCampaign);
  let finish!: () => void;
  sync.mockReset().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const tracking: FishCdaTracking = {
    enabled:true, active:0, awaitingMail:0, alerts:new Map(), error:'', saving:false, setEnabled:vi.fn(),
  };
  const view = renderHook(() => useInstantCampaigns('fixture-owner',tracking,true));
  try {
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(sync).toHaveBeenCalledOnce();
    const input = {id:'fish-instant-later', source:{symbol:'BTCUSDT'}};
    jobs.mockResolvedValue([saved,{input}] as Jobs);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(openPageInstantPosition).toHaveBeenCalledWith(input,expect.any(AbortSignal));
    expect(sync).toHaveBeenCalledOnce();
    jobs.mockResolvedValue([]);
    await act(async () => { finish(); });
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
