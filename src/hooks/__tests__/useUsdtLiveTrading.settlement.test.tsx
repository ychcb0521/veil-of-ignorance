import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { isUsdtTransientIssue, USDT_LIST_SUPERSEDED } from '@/lib/fish/usdtIssueText';
import { useUsdtLiveTrading } from '../useUsdtLiveTrading';
import type { UsdtLiveCampaign } from '@/lib/fish/usdtLiveCampaign';
import { usdtMirrorRevision, type UsdtMirrorPosition } from '@/lib/fish/usdtPositionMirror';

const store = vi.hoisted(() => ({ save: vi.fn(), sync: vi.fn() }));
vi.mock('@/lib/fish/fishPreferencesDb', () => ({ readFishPreferences: async () => [], updateFishPreference: vi.fn() }));
vi.mock('@/lib/fish/usdtLiveCampaignStore', () => ({ readUsdtCampaigns: async () => [], saveUsdtCampaignBatch: store.save, syncClosedUsdtCampaigns: store.sync }));
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reads current positions and their exchange fills after reconnecting in a hidden tab', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const position: UsdtMirrorPosition = {symbol:'AAAUSDT', positionSide:'LONG', direction:'long', quantity:'1',
    entryPrice:'2', markPrice:'2', unrealizedPnl:'0', updatedAt:123};
  const follow = {positionMirror:1 as const, readPositions:vi.fn().mockResolvedValue({observedAt:123,positions:[position]}),
    readPositionHistory:vi.fn().mockResolvedValue({openedAt:123,fills:[]}), readCampaigns:vi.fn()};
  const view = renderHook(({connected}) => useUsdtLiveTrading('owner', {...follow,connected}), {initialProps:{connected:false}});
  expect(follow.readPositions).not.toHaveBeenCalled();
  view.rerender({connected:true});
  await waitFor(() => expect(view.result.current.histories.get(usdtMirrorRevision(position))?.openedAt).toBe(123));
  expect(follow.readPositions).toHaveBeenCalledTimes(1);
});

it('delivers confirmed campaign closures before archive persistence or cloud synchronization finishes', async () => {
  vi.stubGlobal('indexedDB', {});
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  store.save.mockImplementation(() => new Promise(() => {}));
  const campaign = { symbol: 'AAAUSDT', positionSide: 'LONG', direction: 'long', asset: 'USDT', openedAt: 1000,
    closedAt: 2000, quantity: '0', fills: [{ id: '1', orderId: '1', action: 'open' }] } as UsdtLiveCampaign;
  const follow = { connected: true, positionMirror: 1 as const, campaignMirror: 1 as const,
    readPositions: vi.fn().mockResolvedValue({ observedAt: Date.now(), positions: [] }),
    readCampaigns: vi.fn().mockResolvedValue({ observedAt: Date.now(), campaigns: [campaign] }),
    readPositionHistory: vi.fn() };
  const settlements = vi.fn();
  renderHook(() => useUsdtLiveTrading('owner', follow, settlements));
  await waitFor(() => expect(settlements).toHaveBeenCalledWith([campaign]));
  expect(store.save).toHaveBeenCalled();
  expect(store.sync).not.toHaveBeenCalled();
});

function mirror(readPositions: ReturnType<typeof vi.fn>) {
  const follow = { positionMirror:1 as const, connected:true, readPositions, readCampaigns:vi.fn(), readPositionHistory:vi.fn() };
  return renderHook(({owner}) => useUsdtLiveTrading(owner, follow), {initialProps:{owner:'A'}});
}
const tick = async (ms:number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

it('keeps old data blocked until a new list succeeds, then moves the next poll off the collision', async () => {
  vi.useFakeTimers();
  try {
    const read = vi.fn().mockResolvedValueOnce({observedAt:100,positions:[]})
      .mockRejectedValueOnce(Error(USDT_LIST_SUPERSEDED)).mockResolvedValue({observedAt:200,positions:[]});
    const view = mirror(read);
    await tick(8000);
    expect(view.result.current.snapshot?.observedAt).toBe(100);
    expect(isUsdtTransientIssue(view.result.current.issue)).toBe(true);
    await tick(500);
    expect(read).toHaveBeenCalledTimes(2);
    await tick(500);
    expect(read).toHaveBeenCalledTimes(3);
    expect(view.result.current.snapshot?.observedAt).toBe(200);
    expect(view.result.current.issue).toBeUndefined();
    await tick(7000);
    expect(read).toHaveBeenCalledTimes(3);
    await tick(1000);
    expect(read).toHaveBeenCalledTimes(4);
    view.unmount();
  } finally { vi.useRealTimers(); }
});

it.each([['币安止损单终态与当前回报冲突，等待重新核验，暂停加仓',1],[USDT_LIST_SUPERSEDED,2],['账号不匹配',1]] as const)(
  'limits rechecks and keeps a persistent alert for %s', async (message,count) => {
    vi.useFakeTimers();
    try {
      const read = vi.fn().mockRejectedValue(Error(message));
      const view = mirror(read);
      await tick(4000);
      expect(read).toHaveBeenCalledTimes(count);
      expect(view.result.current.issue).toBe(message);
      expect(isUsdtTransientIssue(view.result.current.issue)).toBe(false);
      expect(view.result.current.snapshot).toBeUndefined();
      view.unmount();
      await tick(10000);
      expect(read).toHaveBeenCalledTimes(count);
    } finally { vi.useRealTimers(); }
  });

it('cancels the superseded read timer on owner change and coalesces manual refreshes',async()=>{
  vi.useFakeTimers();
  try {
    const read=vi.fn().mockRejectedValueOnce(Error(USDT_LIST_SUPERSEDED))
      .mockResolvedValueOnce({observedAt:222,positions:[]}).mockImplementation(()=>new Promise(()=>{}));
    const view=mirror(read);
    await tick(1);
    view.rerender({owner:'B'});
    await tick(1200);
    expect(read).toHaveBeenCalledTimes(2);
    expect(view.result.current.snapshot?.observedAt).toBe(222);
    act(()=>{view.result.current.retryPositions();view.result.current.retryPositions();});
    await tick(10000);
    expect(read).toHaveBeenCalledTimes(3);
    view.unmount();
    expect(read.mock.calls[2][0].aborted).toBe(true);
  } finally { vi.useRealTimers(); }
});
