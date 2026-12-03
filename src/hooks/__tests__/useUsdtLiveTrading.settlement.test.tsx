import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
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
