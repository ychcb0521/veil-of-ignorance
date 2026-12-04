import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mergeFishLists } from '@/lib/fish/tombstones';
import type { TradeSignal } from '@/lib/signalLibrary';
import { useVisibleFreshFish } from '../useVisibleFreshFish';

const at = 1_800_000_000_000;
const caught: TradeSignal = { id:'capture', symbol:'REUSDT', timeMs:at-300_000, timeLabel:'', fallbackZone:'',
  freshCatch:true, caughtAt:at, fishLiveCaughtAt:at, fishListUpdatedAt:at };

it('expires on both devices at the original deadline, including after a late mount', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(at + 119_000);
    const view = renderHook(() => useVisibleFreshFish([caught], new Set()));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(view.result.current).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(view.result.current).toHaveLength(0);
    view.unmount();
    const reconnected = renderHook(() => useVisibleFreshFish([caught], new Set()));
    expect(reconnected.result.current).toHaveLength(0);
    reconnected.unmount();
  } finally { vi.useRealTimers(); }
});

it('hides historical synced catches on first render and expires a recent manual catch at 24 hours', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(at + 86_400_000 - 1);
    const manual = {...caught, fishLiveCaughtAt:undefined};
    const older = {...manual, id:'older', caughtAt:at-1, fishListUpdatedAt:Date.now()};
    const legacy = {...older, caughtAt:undefined};
    const view = renderHook(() => useVisibleFreshFish([older, legacy, manual], new Set()));
    expect(view.result.current).toEqual([manual]);
    act(() => { vi.advanceTimersByTime(1); });
    expect(view.result.current).toHaveLength(0);
    view.unmount();
  } finally { vi.useRealTimers(); }
});

it('converges on a later list removal, admission and cleared rating in either merge order', () => {
  const capture = {...caught, quality:5, fishRatingUpdatedAt:at};
  const receiver = {...caught, freshCatch:undefined, fishListUpdatedAt:at+10, fishAdmitted:true as const,
    quality:undefined, fishRatingUpdatedAt:at+20};
  for (const [a,b] of [[capture,receiver],[receiver,capture]]) {
    const merged = mergeFishLists([a], [b]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({fishListUpdatedAt:at+10, fishLiveCaughtAt:at, fishAdmitted:true, fishRatingUpdatedAt:at+20});
    expect(merged[0].freshCatch).toBeFalsy();
    expect(merged[0].quality).toBeUndefined();
  }
});

it('adopts the saved account membership when an old device retained the opposite flag', () => {
  const legacy = {...caught, fishListUpdatedAt:undefined, fishLiveCaughtAt:undefined};
  for (const freshCatch of [true, false]) {
    const result = mergeFishLists([{...legacy, freshCatch:!freshCatch}], [{...legacy, freshCatch}], {}, true);
    expect(Boolean(result[0].freshCatch)).toBe(freshCatch);
  }
  const edited = {...legacy, freshCatch:true, fishListUpdatedAt:at+100};
  expect(mergeFishLists([edited], [{...legacy, freshCatch:false}], {}, true)[0].freshCatch).toBe(true);
});
