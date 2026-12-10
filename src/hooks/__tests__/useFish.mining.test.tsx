// 持续挖掘让路：挖掘不算「忙」（定时捕捞不用等），一开始捕捞就打断这一档、等取数器空出来再捕
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FISH_CAPTURE_BLACKLIST_KEY } from '@/lib/fish/captureBlacklist';
const blacklistRead = vi.hoisted(() => vi.fn(async (_owner: string) => {}));
vi.mock('@/hooks/useFishAccountSettings', async original => ({
  ...await original<typeof import('@/hooks/useFishAccountSettings')>(),
  ensureCaptureBlacklistReady: async (owner: string) => {
    await blacklistRead(owner);
    const key = 'sim_' + owner + '_fish-capture-blacklist.v1';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, '[]');
  },
}));
const hydrate = vi.hoisted(() => vi.fn(async () => ({ status: 'empty', applied: 0 })));
vi.mock('@/lib/simStateSync', () => ({ queueSimStatePush: vi.fn(), hydrateSimState: hydrate }));
vi.mock('@/lib/fish/session', () => ({ saveFishSession: vi.fn(async () => {}), loadFishSession: vi.fn(async () => null) }));
const runHitRate = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock('@/lib/fish/hitRate', async original => ({...await original<typeof import('@/lib/fish/hitRate')>(),runFishHitRate:runHitRate}));
const calls = vi.hoisted(() => [] as { anchorMs?: number; aborted: () => boolean; checkpoint?: unknown; blockedBases?: string[] }[]);
vi.mock('@/lib/fishScanner', async original => {
  const real = await original<typeof import('@/lib/fishScanner')>();
  class FakeScanner {
    running = false;
    isBusy() { return this.running; }
    async scan(o: any) {
      if (this.running) throw new Error('扫描正在进行');
      this.running = true; calls.push({ anchorMs: o.anchorMs, aborted: () => o.signal.aborted, checkpoint: o.checkpoint, blockedBases: o.blockedBases });
      try {
        await new Promise<void>(resolve => { const t = setTimeout(resolve, o.anchorMs ? 10_000 : 10); o.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }); });
        if (!o.signal.aborted && (!o.allowHit || await o.allowHit({symbol:'XUSDT', exchange:'binance', base:'X'}, o.signal))) {
          await o.loadExclusions?.();
          if (!o.signal.aborted) o.onSignal({ id: 'x', symbol: 'XUSDT', timeMs: 1, timeLabel: '', fallbackZone: '', fish: { cutoffMs: 2, threshold: 1, average: 1, cbi2: 1, startAverage: 1, previousAverage: 0 } });
        }
        return { ...real.initialFishProgress(), status: o.signal.aborted ? 'aborted' : 'complete' };
      } finally { this.running = false; }
    }
  }
  return { ...real, FishScanner: FakeScanner };
});
const { useFish } = await import('@/hooks/useFish');
const { archiveExpiredFreshFish } = await import('@/hooks/useFish');
beforeEach(() => { localStorage.clear(); calls.length = 0; blacklistRead.mockReset(); hydrate.mockClear(); vi.useRealTimers(); });

it('moves only expired fresh signals into the cabin on a timed sweep', () => {
  const now = Date.UTC(2026, 11, 4);
  const old = {id:'old-signal',symbol:'OLDUSDT',timeMs:now-3*86_400_000,caughtAt:now-2*86_400_000,freshCatch:true};
  const recent = {id:'recent-signal',symbol:'NEWUSDT',timeMs:now-600_000,caughtAt:now-600_000,freshCatch:true};
  const archived = {id:'already-archived',symbol:'ARCHUSDT',timeMs:now-4*86_400_000,caughtAt:now-4*86_400_000};
  const result = archiveExpiredFreshFish([old,recent,archived] as any, now);
  expect(result).toHaveLength(3);
  expect(result.find(row => row.symbol === 'OLDUSDT')).toMatchObject({fishArchive:{at:now}});
  expect(result.find(row => row.symbol === 'OLDUSDT')?.freshCatch).toBeUndefined();
  expect(result.find(row => row.symbol === 'NEWUSDT')).toMatchObject({freshCatch:true});
  expect(result.find(row => row.symbol === 'ARCHUSDT')).toBe(archived);
});

it('keeps the same capture pending across a 15-second exclusion read timeout, without restarting the scan', async () => {
  vi.useFakeTimers();
  const owner = 'capture-timeout';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:owner}}));
  hydrate.mockImplementationOnce(() => new Promise(() => {}));
  const {result} = renderHook(() => useFish(owner));
  let pending!: Promise<unknown>;
  act(() => { pending = result.current.startWithProgress({}, true); });
  await act(async () => { await vi.advanceTimersByTimeAsync(15_020); });
  expect(result.current.progress).toMatchObject({status:'running', notice:expect.stringContaining('账号捕捞排除条件读取超时')});
  expect(calls).toHaveLength(1);
  await act(async () => { await result.current.startWithProgress({}, true); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2010); });
  expect(await pending).toMatchObject({status:'complete'});
  expect(hydrate).toHaveBeenCalledTimes(2);
  expect(calls).toHaveLength(1);
});

it('archives expired catches restored while capture waits for account settings', async () => {
  vi.useFakeTimers();
  const now = Date.parse('2026-12-04T11:01:48+08:00');
  vi.setSystemTime(now);
  const owner = 'late-fish-restore';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:owner}}));
  hydrate.mockImplementationOnce(() => new Promise(() => {}));
  const {result} = renderHook(() => useFish(owner));
  let pending!: Promise<unknown>;
  act(() => { pending = result.current.startWithProgress({}, true); });
  await act(async () => { await vi.advanceTimersByTimeAsync(15_020); });
  const {FISH_STORAGE_KEY, loadFishSignals} = await import('@/lib/fishSignals');
  const {writePersistedStateRaw} = await import('@/lib/persistedStateStorage');
  const times = [
    ['LISTAUSDT', '2026-11-29T01:20:57+08:00'],
    ['OPGUSDT', '2026-11-25T10:49:34+08:00'],
    ['NEWUSDT', '2026-12-04T11:01:00+08:00'],
  ];
  const rows = times.map(([symbol, time]) => ({
    id:symbol, symbol, timeMs:Date.parse(time) - 60_000, caughtAt:Date.parse(time), freshCatch:true,
    fishListUpdatedAt:now, timeLabel:'', fallbackZone:'', quality:4,
  }));
  const restore = () => {
    writePersistedStateRaw(FISH_STORAGE_KEY, JSON.stringify(rows));
    window.dispatchEvent(new StorageEvent('storage', {key:FISH_STORAGE_KEY}));
  };
  try {
    await act(async () => { restore(); });
    expect(result.current.progress?.notice).toContain('自动重试');
    expect(calls).toHaveLength(1);
    expect(loadFishSignals().filter(s => s.freshCatch).map(s => s.symbol)).toEqual(['NEWUSDT']);
    await act(async () => { restore(); });
    const archived = result.current.signals.filter(s => s.fishArchive);
    expect(archived.map(s => s.symbol).sort()).toEqual(['LISTAUSDT','OPGUSDT']);
    expect(archived.every(s => !s.freshCatch && s.quality === 4)).toBe(true);
  } finally {
    await act(async () => { result.current.cancel(); await pending; });
  }
});

it('cancels during the account retry delay without issuing another read or admitting the candidate', async () => {
  vi.useFakeTimers();
  const owner = 'cancel-account-read';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:owner}}));
  hydrate.mockResolvedValueOnce({status:'error',applied:0});
  const {result} = renderHook(() => useFish(owner));
  let pending!: Promise<unknown>;
  act(() => { pending = result.current.startWithProgress({}); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(result.current.progress?.notice).toContain('自动重试');
  await act(async () => { result.current.cancel(); await pending; await vi.advanceTimersByTimeAsync(60_000); });
  expect(result.current.progress?.status).toBe('cancelled');
  expect(calls).toHaveLength(1);
  expect(hydrate).toHaveBeenCalledTimes(1);
});

it('uses the saved account list locally at each hit even when the account service is slow', async () => {
  const owner = 'local-capture-list';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:owner}}));
  const key = 'sim_' + owner + '_' + FISH_CAPTURE_BLACKLIST_KEY;
  localStorage.setItem(key, '["X"]');
  const {result} = renderHook(() => useFish(owner));
  await act(() => result.current.start({}, true));
  expect(result.current.signals).toHaveLength(0);
  localStorage.setItem(key, '[]');
  await act(async () => { await result.current.startWithProgress({}, true); });
  expect(result.current.signals.some(s => s.symbol === 'XUSDT')).toBe(true);
  expect(blacklistRead).not.toHaveBeenCalled();
});

it('starts scanning with a missing list, then holds the first hit until the account confirms it', async () => {
  const owner = 'first-hit-read';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:owner}}));
  let release!: () => void;
  blacklistRead.mockImplementationOnce(() => new Promise<void>(resolve => {release=resolve;}));
  vi.useFakeTimers();
  const {result} = renderHook(() => useFish(owner));
  let pending!:Promise<void>;
  act(() => {pending=result.current.start({},true);});
  await act(async () => {await vi.advanceTimersByTimeAsync(0);});
  expect(calls).toHaveLength(1);
  expect(blacklistRead).not.toHaveBeenCalled();
  await act(async () => {await vi.advanceTimersByTimeAsync(10);});
  expect(blacklistRead).toHaveBeenCalledTimes(1);
  expect(result.current.signals).toHaveLength(0);
  localStorage.setItem('sim_' + owner + '_' + FISH_CAPTURE_BLACKLIST_KEY, '["X"]');
  await act(async () => {release(); await pending;});
  expect(result.current.signals).toHaveLength(0);
});

it('keeps the original capture time while retrying a genuinely unknown list', async () => {
  vi.useFakeTimers();
  const owner = 'blacklist-retry';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:owner}}));
  const {CapturePreferenceUnavailable} = await import('../useFishAccountSettings');
  blacklistRead.mockRejectedValueOnce(new CapturePreferenceUnavailable('账号捕捞黑名单读取超时'));
  const onNewFish = vi.fn();
  const {result} = renderHook(() => useFish(owner,{onNewFish}));
  let pending!: Promise<void>;
  act(() => {pending = result.current.start({}, true);});
  await act(async () => {await vi.advanceTimersByTimeAsync(10);});
  const detectedAt = Date.now();
  expect(result.current.progress?.notice).toContain('2 秒后自动重试');
  expect(onNewFish).not.toHaveBeenCalled();
  await act(async () => {await vi.advanceTimersByTimeAsync(2000); await pending;});
  expect(calls).toHaveLength(1);
  expect(blacklistRead).toHaveBeenCalledTimes(2);
  expect(onNewFish).toHaveBeenCalledWith(expect.objectContaining({symbol:'XUSDT'}), detectedAt);
});

it('mines without counting as busy, yields to a capture, and the capture runs once the fetcher is free', async () => {
  const { result } = renderHook(() => useFish(undefined));
  let mined: Promise<unknown> | undefined;
  act(() => { mined = result.current.mine({ anchorMs: 123 }); mined.catch(() => {}); });
  await act(async () => { await Promise.resolve(); });
  expect(result.current.busy()).toBe(false); // 定时捕捞不用等挖掘
  await act(async () => { await result.current.start({}); });
  await expect(mined).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls.map(c => c.anchorMs)).toEqual([123, undefined]); // 先打断挖掘，再捕
  expect(calls[0].aborted()).toBe(true);
  expect(result.current.signals.some(s => s.symbol === 'XUSDT' && s.freshCatch)).toBe(true); // 捕捞结果照常进新鱼
});
it('excludes a blocked result from new catches and continuous mining even when an adapter emits it', async () => {
  const onNewFish = vi.fn();
  localStorage.setItem('sim_anon_' + FISH_CAPTURE_BLACKLIST_KEY, '["X/USDT"]');
  const {result} = renderHook(() => useFish(undefined, {onNewFish}));
  await act(() => result.current.start({}, true));
  await act(async () => { expect(await result.current.mine({})).toEqual([]); });
  expect(calls.map(call => call.blockedBases)).toEqual([undefined, undefined]);
  expect(onNewFish).not.toHaveBeenCalled();
  expect(result.current.signals).toHaveLength(0);
});

it('returns the anchor hits without touching the fish list, and refuses to start while a capture is running', async () => {
  const { result } = renderHook(() => useFish(undefined));
  vi.useFakeTimers();
  let found: unknown;
  await act(async () => { const p = result.current.mine({ anchorMs: 456 }); await vi.advanceTimersByTimeAsync(10_000); found = await p; });
  expect(found).toEqual([expect.objectContaining({ symbol: 'XUSDT' })]);
  expect(result.current.signals).toHaveLength(0);
  let capture: Promise<void> | undefined;
  act(() => { capture = result.current.start({}); });
  await expect(result.current.mine({ anchorMs: 789 })).rejects.toThrow('取数器正忙');
  await act(async () => { await vi.advanceTimersByTimeAsync(20); await capture; });
});


it('keeps the same mining checkpoint after interruption and clears it after completion or changed settings', async () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useFish(undefined));
  const interrupted = async (anchorMs: number, roundId?: string) => {
    let pending!: Promise<unknown>;
    await act(async () => { pending = result.current.mine({ anchorMs }, undefined, roundId).catch(e => e); result.current.stopMining(); await pending; });
    return calls.at(-1)!.checkpoint;
  };
  const checkpoint = await interrupted(123);
  expect(checkpoint).toBeInstanceOf(Map);
  expect(await interrupted(123)).toBe(checkpoint);
  expect(await interrupted(456)).not.toBe(checkpoint);
  const second = calls.at(-1)!.checkpoint;
  await act(async () => { const pending = result.current.mine({ anchorMs: 456 }); await vi.advanceTimersByTimeAsync(10_000); await pending; });
  expect(calls.at(-1)!.checkpoint).toBe(second);
  const previousRound = await interrupted(456);
  expect(previousRound).not.toBe(second);
  const newRound = await interrupted(456, 'restart');
  expect(newRound).not.toBe(previousRound);
  expect(await interrupted(456, 'restart')).toBe(newRound);
  vi.useRealTimers();
});


it('aborts an old mining owner on unmount so a remounted control never waits behind an orphan scan', async () => {
  vi.useFakeTimers();
  const first = renderHook(() => useFish(undefined));
  let pending!: Promise<unknown>;
  act(() => { pending = first.result.current.mine({ anchorMs: 123 }).catch(e => e); });
  const checkpoint = calls.at(-1)!.checkpoint;
  first.unmount();
  expect(await pending).toMatchObject({ name: 'AbortError' });
  expect(calls.at(-1)!.aborted()).toBe(true);
  const next = renderHook(() => useFish(undefined));
  let found: unknown;
  await act(async () => { const run = next.result.current.mine({ anchorMs: 123 }); await vi.advanceTimersByTimeAsync(10_000); found = await run; });
  expect(found).toEqual([expect.objectContaining({ symbol: 'XUSDT' })]);
  expect(calls.at(-1)!.checkpoint).toBe(checkpoint);
  vi.useRealTimers();
});

it('never reuses mining decisions after switching accounts', async () => {
  vi.useFakeTimers();
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'account-a'}}));
  const h = renderHook(({ owner }) => useFish(owner), { initialProps: { owner: 'account-a' } });
  let pending!: Promise<unknown>;
  act(() => { pending = h.result.current.mine({ anchorMs: 123 }).catch(e => e); });
  await act(async () => { await Promise.resolve(); });
  const previous = calls.at(-1)!.checkpoint;
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'account-b'}}));
  act(() => { h.rerender({ owner: 'account-b' }); });
  expect(await pending).toMatchObject({ name: 'AbortError' });
  await act(async () => { const next = h.result.current.mine({ anchorMs: 123 }).catch(e => e); await Promise.resolve(); h.result.current.stopMining(); await next; });
  expect(calls.at(-1)!.checkpoint).not.toBe(previous);
  vi.useRealTimers();
});

it('漏报测试让批量捕捞结束当前档，等取数器释放后只启动一次', async () => {
  const { result } = renderHook(() => useFish(undefined));
  const waiting = vi.fn();
  let mined!: Promise<unknown>;
  act(() => { mined = result.current.mine({ anchorMs: 123 },undefined,'round'); void mined.catch(()=>{}); });
  await act(async () => {
    await result.current.testHitRate({samples:[],mode:'targets',settings:{},signal:new AbortController().signal,onProgress:vi.fn(),onWindow:vi.fn(),onWaiting:waiting});
  });
  await expect(mined).rejects.toMatchObject({name:'AbortError'});
  expect(calls[0].aborted()).toBe(true);
  expect(waiting).toHaveBeenCalledWith('等待批量捕捞结束当前档…');
  expect(runHitRate).toHaveBeenCalledTimes(1);
  expect(result.current.busy()).toBe(false);
});

it.each(['paper','live'] as const)('a delayed %s receipt releases exactly one independent scanner callback, never a redelivery',async book=>{
  vi.useFakeTimers();
  const owner='late-full-'+book,onNewFish=vi.fn();
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:owner}}));
  const {result}=renderHook(()=>useFish(owner,{onNewFish}));
  const scan=async()=>{
    let p!:Promise<void>;
    act(()=>{p=result.current.start({},true);});
    await act(async()=>{await vi.advanceTimersByTimeAsync(12);await p;});
  };
  await scan();
  expect(onNewFish).toHaveBeenCalledTimes(1);
  const first=onNewFish.mock.calls[0][0];
  await scan();
  expect(onNewFish).toHaveBeenCalledTimes(1);
  const {SEAT_EVENT}=await import('@/lib/fish/instantSeatCloud');
  const receipt=()=>window.dispatchEvent(new CustomEvent(SEAT_EVENT,{detail:{owner,source:first,book}}));
  act(()=>{receipt();receipt();});
  expect(onNewFish).toHaveBeenCalledTimes(2);
  const [second,at]=onNewFish.mock.calls[1];
  expect(second.seatBooks).toEqual([book]);
  expect(second.seatAttempt).toBe(1);
  expect(at).toBeGreaterThan(first.instantCapture.at);
  expect(second.instantCapture.at).toBe(at);
  expect(result.current.signals.some(s=>s.seatFull?.includes(book))).toBe(true);
});
