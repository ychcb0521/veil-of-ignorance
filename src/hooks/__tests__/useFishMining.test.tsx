import { noteBinanceRateLimit } from '@/lib/binanceRateLimit';
// 持续挖掘的调度：一档接一档补历史；取数器忙时等待；被捕捞打断原地重扫；出错重试；到目标就停
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initialMiningSettings, saveMiningSettings } from '@/lib/fish/miningSettings';
import { FISH_ACCOUNT_CONTINUITY_KEY } from '@/lib/fish/accountSettings';
import { useFishMining } from '@/hooks/useFishMining';
import { miningCards, currentDefaultRules, MINING_BAND_ROUND_KEY, MINING_GAP_ROUND_KEY, MINING_START_MS, MINING_STEP_MS, MINING_STALL_MS, MINING_ROUND_LOGICAL_KEY, MINING_RANGE_LOGICAL_KEY, MINING_LINKED_ROUND_KEY, miningKey, saveMiningState, newMiningState, readMiningState } from '@/lib/fish/mining';
import { BUILTIN_FEATURES } from '@/lib/deepDig/features';
import { fishFeatureDefinitions } from '@/lib/fish/features';
import type { TradeSignal } from '@/lib/signalLibrary';

const defs = fishFeatureDefinitions(BUILTIN_FEATURES), selection = { exchanges: ['binance' as const], includeDuplicates: false };
const sig = (symbol: string, t: number): TradeSignal => ({ id: `${symbol}-${t}`, symbol, timeMs: t - 600_000, timeLabel: '', fallbackZone: '', freshCatch: true,
  fish: { featureId: 'cbi2', featureShort: 'CBI-2', statistic: '结果', cutoffMs: t, threshold: .04, direction: '>', average: .1, cbi2: .1, startAverage: .1, previousAverage: 0, scale: 1 } as never });
beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ shouldAdvanceTime: false }); vi.setSystemTime(MINING_START_MS + 2 * MINING_STEP_MS + 1000); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
it('scans both interval boundaries, stops permanently after its last anchor and restores that bound',async()=>{
 const {h,mine}=setup(),startMs=MINING_START_MS,endMs=startMs+MINING_STEP_MS;
 act(()=>h.result.current.restart({startMs,endMs,target:100,rules:currentDefaultRulesForRange()}));await flush(20);
 expect(mine.mock.calls.map(c=>c[0].anchorMs)).toEqual([startMs,endMs]);expect(h.result.current.state).toMatchObject({endMs,enabled:false,anchorsDone:2,cursorMs:endMs+MINING_STEP_MS});
 expect(readMiningState()).toMatchObject({endMs,anchorsDone:2,continuityGapHours:12});
 expect(localStorage.getItem(miningKey(MINING_GAP_ROUND_KEY))).not.toBeNull();
 expect(localStorage.getItem(miningKey(MINING_RANGE_LOGICAL_KEY))).toBeNull();
 await flush(10*MINING_STEP_MS);expect(mine).toHaveBeenCalledTimes(2);
});
it('scans a partial final window without changing the preceding cadence or running beyond the end', async () => {
  const { h, mine } = setup();
  const startMs = MINING_START_MS, hour = 3_600_000, endMs = startMs + 2.5 * hour;
  const rules = currentDefaultRulesForRange();
  const defaults = initialMiningSettings(newMiningState(), selection);
  const settings = { ...defaults, rules, target: 100, scan: { ...defaults.scan, lookbackHours: 1 } };
  act(() => h.result.current.restart({ startMs, endMs, target: 100, rules, settings }));
  await flush(20);
  expect(mine.mock.calls.map(([scan]) => scan.anchorMs)).toEqual([startMs, startMs + hour, startMs + 2 * hour, endMs]);
  expect(mine.mock.calls.map(([scan]) => scan.lookbackHours)).toEqual([1, 1, 1, .5]);
  expect(readMiningState()).toMatchObject({ stepMs: hour, endMs, enabled: false, anchorsDone: 4 });
  await flush(hour);
  expect(mine).toHaveBeenCalledTimes(4);
});
it('starts the next hour at the exact linked cutoff and uses the same span to look back', async () => {
  const nine = Date.parse('2026-01-01T09:00:00+08:00'), hour = 3_600_000;
  vi.setSystemTime(nine+7_123);
  const { h, mine } = setup();
  const rules = currentDefaultRulesForRange(), defaults = initialMiningSettings(newMiningState(), selection);
  const settings = { ...defaults, rules, target: 100, scan: { ...defaults.scan, lookbackHours: 1 } };
  act(() => h.result.current.restart({startMs:nine, target:100, rules, settings}));
  await flush(20);
  expect(mine.mock.calls.map(([scan])=>[scan.anchorMs-scan.lookbackHours*hour,scan.anchorMs])).toEqual([[nine-hour,nine]]);
  await flush(nine+hour-Date.now()-1);
  expect(mine).toHaveBeenCalledTimes(1);
  await flush(1);
  expect(mine.mock.calls.map(([scan])=>[scan.anchorMs-scan.lookbackHours*hour,scan.anchorMs])).toEqual([[nine-hour,nine],[nine,nine+hour]]);
});
it('uses a linked stride longer than twelve hours with a short final window', async () => {
  const hour=3_600_000, startMs=MINING_START_MS, endMs=startMs+60*hour;
  vi.setSystemTime(endMs+1_000);
  const {h,mine}=setup();
  const rules=currentDefaultRulesForRange(), defaults=initialMiningSettings(newMiningState(),selection);
  const settings={...defaults,rules,target:100,scan:{...defaults.scan,lookbackHours:24}};
  act(()=>h.result.current.restart({startMs,endMs,target:100,rules,settings}));
  await flush(20);
  expect(mine.mock.calls.map(([scan])=>[scan.anchorMs,scan.lookbackHours])).toEqual(
    [[startMs,24],[startMs+24*hour,24],[startMs+48*hour,24],[endMs,12]]);
  expect(readMiningState()).toMatchObject({stepMs:24*hour,scan:{linkedLookback:true},anchorsDone:4});
});
const currentDefaultRulesForRange=()=>newMiningState().rules.length?newMiningState().rules:[{id:'bounded',featureId:'cbi2',statistic:'结果',threshold:'0.04'}];
it('rejects a reversed time range before stopping or replacing the current round',async()=>{
 const {h,mine,stop}=setup();const before=readMiningState();act(()=>h.result.current.restart({startMs:MINING_START_MS,endMs:MINING_START_MS-1,target:100,rules:currentDefaultRulesForRange()}));await flush();
 expect(readMiningState()).toEqual(before);expect(mine).not.toHaveBeenCalled();expect(stop).not.toHaveBeenCalled();
});
function setup(o: { mine?: (s: any) => Promise<TradeSignal[]>; busy?: () => boolean; definitions?: typeof defs } = {}) {
  const list = { current: [] as TradeSignal[] }, commit = vi.fn((next: TradeSignal[]) => { list.current = next; }), onMined = vi.fn(), stop = vi.fn();
  const mine = vi.fn(o.mine ?? (async (s: any) => [sig(`A${s.anchorMs}USDT`, s.anchorMs)]));
  const h = renderHook(() => useFishMining({ account: 'a', selection, defs:o.definitions??defs, mine, busy: o.busy ?? (() => false), stop, signalsRef: list, commit, onMined }));
  return { h, mine, commit, list, onMined, stop };
}

it('starts with a frozen 12h interval in the new slot when the account has no explicit gap', async () => {
  const { h } = setup({ mine: async ({ anchorMs }) => anchorMs === MINING_START_MS + MINING_STEP_MS ? [] : [sig('ORDIUSDT', anchorMs)] });
  act(() => h.result.current.start());
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 12, mined: 2, anchorsDone: 3 });
  expect(localStorage.getItem(miningKey(MINING_GAP_ROUND_KEY))).not.toBeNull();
});
it('keeps an existing v9 round on 192h, preserving it when the next round defaults to 12h', async () => {
  const old = { ...newMiningState(), ...initialMiningSettings(newMiningState(), selection), round: { id: 'old-band', startedAt: 1 } };
  const key = miningKey(MINING_BAND_ROUND_KEY);
  localStorage.setItem(key, JSON.stringify(old));
  const { h } = setup({ mine: async ({ anchorMs }) => anchorMs === MINING_START_MS + MINING_STEP_MS ? [] : [sig('ORDIUSDT', anchorMs)] });
  act(() => h.result.current.start());
  await flush(20);
  expect(readMiningState()).toMatchObject({ round: old.round, mined: 1, anchorsDone: 3 });
  expect(readMiningState().continuityGapHours).toBeUndefined();
  act(() => h.result.current.pause());
  const snapshot = localStorage.getItem(key);
  act(() => h.result.current.restart({ startMs: MINING_START_MS, target: 100, rules: currentDefaultRulesForRange() }));
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 12, mined: 2, anchorsDone: 3 });
  expect(localStorage.getItem(key)).toBe(snapshot);
});

const setCaptureGap = (continuityGapHours: number) => localStorage.setItem(miningKey(FISH_ACCOUNT_CONTINUITY_KEY), JSON.stringify({
  version: 1, cards: miningCards(currentDefaultRules()), combination: 'or', selection,
  lookbackHours: 12, downwardWick: { enabled: false, hours: 12, atrMultiple: 2 }, continuityGapHours,
}));
it.each([false, true])('freezes the saved gap at first start and refreshes it only on restart (configured %s)', async configured => {
  setCaptureGap(0);
  const { h } = setup({ mine: async ({ anchorMs }) => [sig('ORDIUSDT', anchorMs)] });
  if (configured) {
    const settings = initialMiningSettings(newMiningState(), selection);
    settings.scan.lookbackHours = 12;
    saveMiningSettings(settings);
  }
  act(() => h.result.current.start());
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 0, mined: 3 });
  expect(localStorage.getItem(miningKey(MINING_GAP_ROUND_KEY))).not.toBeNull();
  act(() => h.result.current.pause());
  setCaptureGap(96);
  act(() => h.result.current.start());
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 0, mined: 3 });
  const opts = { startMs: MINING_START_MS, target: 100, rules: currentDefaultRulesForRange() };
  act(() => h.result.current.restart(opts));
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 96, mined: 1 });
  setCaptureGap(192);
  act(() => h.result.current.restart(opts));
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 192, mined: 1 });
});
it.each([undefined, newMiningState().continuity])('resumes a paused legacy round unchanged and pauses its old slot on a custom restart (%s)', async continuity => {
  saveMiningState({ ...newMiningState(), round: { id: 'older', startedAt: 1 }, continuity });
  setCaptureGap(0);
  const { h } = setup({ mine: async ({ anchorMs }) => [sig('ORDIUSDT', anchorMs)] });
  act(() => h.result.current.start());
  await flush(20);
  expect(readMiningState().continuityGapHours).toBeUndefined();
  expect(readMiningState().continuity).toBe(continuity);
  expect(readMiningState().mined).toBe(1);
  act(() => h.result.current.restart({ startMs: MINING_START_MS, target: 100, rules: currentDefaultRulesForRange() }));
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuityGapHours: 0, mined: 3 });
  expect(JSON.parse(localStorage.getItem(miningKey(MINING_ROUND_LOGICAL_KEY))!)).toMatchObject({ enabled: false, round: { id: 'older' } });
});

it('freezes independently saved conditions, automatically advances by the lookback, and resumes with the frozen conditions', async () => {
  const { h, mine } = setup();
  const settings = initialMiningSettings(newMiningState(), selection);
  settings.rules = [{ ...currentDefaultRulesForRange()[0], direction: '<' }];
  settings.selection = { exchanges: ['okx'], includeDuplicates: true };
  settings.stepMs = MINING_STEP_MS / 2; // Legacy profile cadence is ignored for a new round.
  const stepMs = 3 * 3_600_000;
  settings.target = 2;
  settings.scan = { ...settings.scan, combination: 'and', lookbackHours: 3,
    downwardWick: { enabled: false, hours: 9, atrMultiple: 2 },
    turnover: { ...settings.scan.turnover, enabled: false } };
  saveMiningSettings(settings);
  await flush();
  expect(mine).not.toHaveBeenCalled();
  act(() => h.result.current.start());
  await flush(20);
  expect(mine.mock.calls.map(call => call[0].anchorMs)).toEqual([MINING_START_MS, MINING_START_MS + stepMs]);
  expect(mine.mock.calls[0][0]).toMatchObject({ exchanges: ['okx'], includeDuplicates: true, lookbackHours: 3,
    combination: 'and', turnoverFloors: [], downwardWick: settings.scan.downwardWick, algorithm: { direction: '<' } });
  expect(readMiningState()).toMatchObject({ scan: { ...settings.scan, continuous: true }, stepMs, anchorsDone: 2 });
  expect(localStorage.getItem(miningKey(MINING_GAP_ROUND_KEY))).not.toBeNull();
  expect(localStorage.getItem(miningKey(MINING_LINKED_ROUND_KEY))).toBeNull();
  act(() => h.result.current.pause());
  saveMiningSettings({ ...settings, stepMs: MINING_STEP_MS, selection, scan: { ...settings.scan, lookbackHours: 7 } });
  act(() => h.result.current.setTarget(3));
  act(() => h.result.current.start());
  await flush(20);
  expect(mine.mock.calls[2][0]).toMatchObject({ anchorMs: MINING_START_MS + 2 * stepMs, exchanges: ['okx'], lookbackHours: 3 });
});

it('does nothing until started, then backfills anchor after anchor with the four default algorithms (union: any one hit is mined)', async () => {
  const { h, mine, list, onMined } = setup();
  await flush(); expect(mine).not.toHaveBeenCalled();
  act(() => h.result.current.start()); await flush(10);
  expect(mine.mock.calls.map(c => c[0].anchorMs)).toEqual([MINING_START_MS, MINING_START_MS + MINING_STEP_MS, MINING_START_MS + 2 * MINING_STEP_MS]);
  expect(mine.mock.calls[0][0]).toMatchObject({ combination: 'or' });
  expect(mine.mock.calls[0][0].algorithms.map((a: any) => a.feature.id)).toEqual(['cbi2', 'cba', 'cbi2', 'cba']);
  expect(list.current).toHaveLength(3); expect(list.current.every(s => s.mined && !s.freshCatch)).toBe(true);
  expect(onMined).toHaveBeenCalledTimes(3);
  expect(readMiningState()).toMatchObject({ mined: 3, anchorsDone: 3, cursorMs: MINING_START_MS + 3 * MINING_STEP_MS });
  // 追上现在：下一档到点才挖
  await flush(30_000); expect(mine).toHaveBeenCalledTimes(3);
  vi.setSystemTime(MINING_START_MS + 3 * MINING_STEP_MS); await flush(30_000); expect(mine).toHaveBeenCalledTimes(4);
});
it('stops at the target and resumes when the target is raised', async () => {
  const { h, mine } = setup();
  act(() => h.result.current.setTarget(2)); act(() => h.result.current.start()); await flush(10);
  expect(mine).toHaveBeenCalledTimes(2); expect(readMiningState().mined).toBe(2);
  act(() => h.result.current.setTarget(3)); await flush(10); expect(mine).toHaveBeenCalledTimes(3);
});
it('waits while the fetcher is busy, rescans the same anchor after yielding, and retries errors two minutes later', async () => {
  let busy = true, attempt = 0;
  const { h, mine } = setup({ busy: () => busy, mine: async (s: any) => {
    attempt++;
    if (attempt === 1) throw new DOMException('已让路给捕捞', 'AbortError');
    if (attempt === 2) throw new Error('网络中断');
    return [sig('XUSDT', s.anchorMs)];
  } });
  act(() => h.result.current.start()); await flush(10);
  expect(mine).not.toHaveBeenCalled(); expect(h.result.current.waiting).toContain('取数器正忙');
  busy = false; await flush(1000);
  expect(mine).toHaveBeenCalledTimes(1); expect(readMiningState().cursorMs).toBe(MINING_START_MS); // 让路：不前进
  await flush(1000);
  expect(mine).toHaveBeenCalledTimes(2); // 下一次巡检原地重扫，这次出错
  expect(mine.mock.calls[1][0].anchorMs).toBe(MINING_START_MS);
  expect(readMiningState()).toMatchObject({ cursorMs: MINING_START_MS, lastError: '网络中断' });
  await flush(60_000); expect(mine).toHaveBeenCalledTimes(2); // 2 分钟内不重试
  await flush(90_000); expect(mine.mock.calls[2][0].anchorMs).toBe(MINING_START_MS);
  expect(readMiningState().lastError).toBe('');
});
it('pause stops the running anchor and keeps the cursor', async () => {
  let release: (v: TradeSignal[]) => void = () => {};
  const { h, stop } = setup({ mine: () => new Promise(r => { release = r; }) });
  act(() => h.result.current.start()); await flush(10);
  expect(h.result.current.running).toBe(true);
  act(() => h.result.current.pause()); expect(stop).toHaveBeenCalled();
  release([sig('LATEUSDT', MINING_START_MS)]); await flush(10);
  expect(readMiningState()).toMatchObject({ enabled: false, cursorMs: MINING_START_MS, mined: 0 }); // 暂停后不收这一档
});
// 【用户要求】2026-10-26 下次点开时按时间顺序接上：进度丢了（或被旧快照盖回去）也从鱼舱里最后挖到的那一档往后挖
it('resumes after the last mined anchor found in the cabin even when the saved progress was lost', async () => {
  const first = setup();
  act(() => first.h.result.current.start()); await flush(10);
  expect(first.mine).toHaveBeenCalledTimes(3);
  const cabin = first.list.current;
  first.h.unmount();
  // 模拟进度被盖回最初的快照：开着，但游标回到起点
  const key = miningKey(MINING_GAP_ROUND_KEY);
  localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), cursorMs: MINING_START_MS, anchorsDone: 0, mined: 0, minedKeys: [], lastAnchorMs: null }));
  vi.setSystemTime(MINING_START_MS + 3 * MINING_STEP_MS);
  const list = { current: cabin }, mine = vi.fn(async (s: any) => [sig(`B${s.anchorMs}USDT`, s.anchorMs)]);
  const h = renderHook(() => useFishMining({ account: 'a', selection, defs, mine, busy: () => false, stop: vi.fn(), signalsRef: list, commit: (next: TradeSignal[]) => { list.current = next; } }));
  expect(h.result.current.state).toMatchObject({ cursorMs: MINING_START_MS + 3 * MINING_STEP_MS, anchorsDone: 3, mined: 3 });
  await flush(10);
  expect(mine.mock.calls.map(c => c[0].anchorMs)).toEqual([MINING_START_MS + 3 * MINING_STEP_MS]);
  expect(readMiningState()).toMatchObject({ cursorMs: MINING_START_MS + 4 * MINING_STEP_MS, anchorsDone: 4, mined: 4 });
});

it('holds configuration errors for user repair instead of retrying forever, then retries after the definition is restored',async()=>{
 const available:typeof defs=[];
 saveMiningState({...newMiningState(),enabled:true,rules:[{id:'first',featureId:'cbi2',statistic:'结果',threshold:'0.04'}]});
 const {h,mine}=setup({definitions:available});await flush(10);
 expect(h.result.current.state).toMatchObject({errorKind:'configuration',retryAt:null,cursorMs:MINING_START_MS});
 await flush(10*60_000);expect(mine).not.toHaveBeenCalled();
 available.push(defs.find(d=>d.id==='cbi2')!);act(()=>h.result.current.retry!());await flush(10);
 expect(mine).toHaveBeenCalled();expect(h.result.current.state.lastError).toBe('');
});
it('persists cooldown across refresh, backs repeated failures off, and supports immediate manual retry without resetting the cursor',async()=>{
 const first=setup({mine:async()=>{throw new Error('网络中断');}});act(()=>first.h.result.current.start());await flush(10);
 const due=readMiningState().retryAt!;expect(due-Date.now()).toBeGreaterThan(119000);first.h.unmount();
 let okay=false;const next=setup({mine:async s=>{if(!okay)throw new Error('网络中断');return [sig('RECOVERUSDT',s.anchorMs)];}});
 await flush(60_000);expect(next.mine).not.toHaveBeenCalled();await flush(90_000);
 expect(next.mine).toHaveBeenCalledTimes(1);expect(readMiningState().retryCount).toBe(2);expect(readMiningState().retryAt!-Date.now()).toBeGreaterThan(200000);
 okay=true;act(()=>next.h.result.current.retry!());await flush(10);
 expect(next.mine.mock.calls[1][0].anchorMs).toBe(MINING_START_MS);expect(readMiningState().lastError).toBe('');expect(readMiningState().retryCount).toBe(0);
});
it('stops a stalled anchor and ignores its late result, retaining the same cursor for retry',async()=>{
 let release!:(v:TradeSignal[])=>void;const {h,stop,commit}=setup({mine:()=>new Promise(r=>{release=r;})});
 act(()=>h.result.current.start());await flush(10);await flush(MINING_STALL_MS);
 expect(stop).toHaveBeenCalled();expect(h.result.current.running).toBe(false);expect(readMiningState()).toMatchObject({cursorMs:MINING_START_MS,errorKind:'transient'});expect(readMiningState().lastError).toContain('5 分钟');
 release([sig('LATEUSDT',MINING_START_MS)]);await flush(10);expect(commit).not.toHaveBeenCalled();
});
it('waits offline without reporting a scan failure and resumes when the browser comes online',async()=>{
 const online=vi.spyOn(navigator,'onLine','get').mockReturnValue(false),{h,mine}=setup();
 act(()=>h.result.current.start());await flush(10);expect(mine).not.toHaveBeenCalled();expect(h.result.current.waiting).toContain('网络已断开');
 online.mockReturnValue(true);act(()=>window.dispatchEvent(new Event('online')));await flush(10);expect(mine).toHaveBeenCalled();expect(readMiningState().lastError).toBe('');
});
it('rejects an old account failure after switching accounts',async()=>{
 const rejects:((e:Error)=>void)[]=[],list={current:[] as TradeSignal[]},mine=vi.fn(()=>new Promise<TradeSignal[]>((_,reject)=>rejects.push(reject)));
 const h=renderHook(({account})=>useFishMining({account,selection,defs,mine,busy:()=>false,stop:vi.fn(),signalsRef:list,commit:vi.fn()}),{initialProps:{account:'a'}});
 act(()=>h.result.current.start());await flush(10);h.rerender({account:'b'});await flush(10);
 rejects[0](new Error('旧账号失败'));await flush(10);expect(h.result.current.state.lastError).toBe('');expect(readMiningState().lastError).toBe('');
});

it('recovers invalid saved settings with defaults without erasing already-mined progress',async()=>{
 saveMiningState({...newMiningState(),enabled:true,cursorMs:MINING_START_MS+MINING_STEP_MS,anchorsDone:1,mined:220,rules:[{id:'bad',featureId:'cbi2',statistic:'missing',threshold:'bad'}]});
 const {h,mine}=setup();await flush(10);expect(h.result.current.state.errorKind).toBe('configuration');
 act(()=>h.result.current.resetConfiguration!());await flush(10);
 expect(mine).toHaveBeenCalled();expect(mine.mock.calls[0][0].anchorMs).toBe(MINING_START_MS+MINING_STEP_MS);expect(readMiningState().mined).toBeGreaterThanOrEqual(220);expect(readMiningState().anchorsDone).toBeGreaterThanOrEqual(1);
});
it('ends the round while a scan is pending, rejects late results and requires an explicit new round', async () => {
  let finish!: (rows: TradeSignal[]) => void;
  let scans = 0;
  const {h,mine,stop,commit} = setup({mine:async s => ++scans === 1 ? [sig('SAVED',s.anchorMs)] : new Promise(r => {finish=r;})});
  act(() => h.result.current.start());
  await flush(20);
  expect(mine).toHaveBeenCalledTimes(2);
  const previous = readMiningState();
  stop.mockClear();
  act(() => h.result.current.stop());
  await flush(10);
  expect(stop).toHaveBeenCalledOnce();
  expect(h.result.current.running).toBe(false);
  finish([sig('LATE',previous.cursorMs)]);
  await flush(10);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(readMiningState()).toMatchObject({enabled:false, stopped:true, mined:1, anchorsDone:1, cursorMs:previous.cursorMs});
  h.unmount();
  const next = setup();
  act(() => { window.dispatchEvent(new Event('online')); next.h.result.current.retry!(); next.h.result.current.start(); });
  await flush(120000);
  expect(next.mine).not.toHaveBeenCalled();
  act(() => next.h.result.current.restart({startMs:previous.cursorMs, target:1, rules:currentDefaultRulesForRange()}));
  await flush(20);
  expect(next.mine).toHaveBeenCalledOnce();
  expect(readMiningState().stopped).toBeUndefined();
  expect(readMiningState().round?.id).toBeDefined();
});
it('cancels a scheduled retry without disturbing a different task using the scanner', async () => {
  saveMiningState({...newMiningState(),enabled:true,retryAt:Date.now()+120000,errorKind:'transient',lastError:'行情超时',mined:4});
  const {h,mine,stop} = setup();
  act(() => h.result.current.stop());
  await flush(180000);
  expect(readMiningState()).toMatchObject({enabled:false,stopped:true,retryAt:null,mined:4});
  expect(mine).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it('pauses immediately even when a request ignores abort, and never accepts its late result',async()=>{
 let release!:(value:TradeSignal[])=>void;const {h,commit}=setup({mine:()=>new Promise(resolve=>{release=resolve;})});
 act(()=>h.result.current.start());await flush(10);act(()=>h.result.current.pause());await flush(10);
 expect(h.result.current.running).toBe(false);release([sig('LATEUSDT',MINING_START_MS)]);await flush(10);expect(commit).not.toHaveBeenCalled();expect(readMiningState().cursorMs).toBe(MINING_START_MS);
});

it('treats an unsupported frozen venue as a configuration problem and repairs only the scope on request',async()=>{
 saveMiningState({...newMiningState(),enabled:true,rules:[{id:'first',featureId:'cbi2',statistic:'结果',threshold:'.04'}],selection:{exchanges:['bybit'],includeDuplicates:false}});
 const {h,mine}=setup();await flush(10);expect(mine).not.toHaveBeenCalled();expect(readMiningState().errorKind).toBe('configuration');
 act(()=>h.result.current.useCurrentScope!());await flush(10);expect(mine).toHaveBeenCalled();expect(readMiningState().selection?.exchanges).toEqual(['binance']);
});

it('automatically recovers the actual fourth-rule avg_az error on legacy a formulas, retaining the existing cursor',async()=>{
 const {DRIFT_SPEED_Z_DEF}=await import('@/lib/deepDig/features');
 const {LEGACY_FISH_DEFAULT_RULES}=await import('@/lib/fish/cards');
 const available=defs.map(def=>def.id==='drift-speed-z'?fishFeatureDefinitions([{...DRIFT_SPEED_Z_DEF,formula:DRIFT_SPEED_Z_DEF.formula.replace('az = ema','a = ema')}])[0]:def);
 saveMiningState({...newMiningState(),enabled:true,cursorMs:MINING_START_MS+MINING_STEP_MS,anchorsDone:1,mined:220,rules:LEGACY_FISH_DEFAULT_RULES.map(r=>({...r})),lastError:'算法 4：所选统计量已不存在或不是序列，请重新选择',errorKind:'configuration'});
 const {h,mine}=setup({definitions:available});await flush(10);
 expect(mine).toHaveBeenCalled();expect(mine.mock.calls[0][0].anchorMs).toBe(MINING_START_MS+MINING_STEP_MS);
 expect(mine.mock.calls[0][0].algorithms[3].algorithm).toMatchObject({statistic:'avg_a',threshold:.15});
 expect(h.result.current.state.ruleRepairs?.at(-1)).toContain('avg_az → avg_a');expect(readMiningState().mined).toBeGreaterThanOrEqual(220);
});


it('replaces persisted old requirements before the first scan and sends exactly four algorithms combined as a union',async()=>{
 const {LEGACY_FISH_DEFAULT_RULES}=await import('@/lib/fish/cards');
 saveMiningState({...newMiningState(),presetRevision:undefined,enabled:true,cursorMs:MINING_START_MS+MINING_STEP_MS,anchorsDone:1,mined:220,
   rules:LEGACY_FISH_DEFAULT_RULES.map(r=>({...r})),lastError:'算法 4 统计量已不存在',errorKind:'configuration'});
 const {mine}=setup();await flush(10);
 expect(mine).toHaveBeenCalled();const sent=mine.mock.calls[0][0];
 expect(sent.anchorMs).toBe(MINING_START_MS+MINING_STEP_MS);expect(sent.combination).toBe('or');
 expect(sent.algorithms.map((a:any)=>[a.feature.id,a.algorithm.statistic,a.algorithm.direction,a.algorithm.threshold])).toEqual([
   ['cbi2','avg_CBI2_2','>',.04],['cba','avg_CBA_2','>',8],['cbi2','avg_CBI2','>',.04],['cba','avg_CBA','>',8],
 ]);expect(readMiningState().mined).toBeGreaterThanOrEqual(220);
});

it('waits through a persisted Binance cooldown even after manual retry, then resumes the same saved anchor without losing progress',async()=>{
 saveMiningState({...newMiningState(),enabled:true,cursorMs:MINING_START_MS+MINING_STEP_MS,anchorsDone:1,mined:105,lastError:'币安 time HTTP 429',retryCount:10});
 noteBinanceRateLimit({status:429,headers:{get:()=>"180"}});
 const {h,mine}=setup();await flush(10);expect(mine).not.toHaveBeenCalled();expect(h.result.current.waiting).toContain('限频');
 act(()=>h.result.current.retry!());await flush(10);expect(mine).not.toHaveBeenCalled();
 await flush(150000);expect(mine).not.toHaveBeenCalled();expect(readMiningState().mined).toBe(105);
 await flush(60000);expect(mine.mock.calls[0][0].anchorMs).toBe(MINING_START_MS+MINING_STEP_MS);expect(readMiningState().mined).toBeGreaterThanOrEqual(105);expect(readMiningState().retryCount).toBe(0);
});

it('restarts from the selected time with fresh counters even when old fish and a failed cursor are ahead', async () => {
  const { h, list, mine } = setup();
  act(() => h.result.current.start());
  await flush(10);
  const previous = [...list.current];
  saveMiningState({ ...readMiningState(), selection: { exchanges: ['bybit'], includeDuplicates: false }, lastError: '旧轮失败', retryCount: 3 });

  const startMs = MINING_START_MS - 5 * 3_600_000;
  const rules = [{ id: 'new', featureId: 'cbi2', statistic: '结果', threshold: '0.2' }];
  act(() => h.result.current.restart({ startMs, target: 1, rules }));
  expect(readMiningState()).toMatchObject({ startMs, cursorMs: startMs, mined: 0, anchorsDone: 0, retryCount: 0, lastError: '' });
  await flush(10);
  expect(mine.mock.calls.at(-1)?.[0]).toMatchObject({
    anchorMs: startMs, exchanges: ['binance'], algorithms: [{ algorithm: { threshold: 0.2 } }],
  });
  const state = readMiningState();
  expect(state).toMatchObject({ target: 1, mined: 1, anchorsDone: 1, cursorMs: startMs + MINING_STEP_MS });
  expect(list.current).toEqual(expect.arrayContaining(previous));
  expect(list.current.at(-1)?.mined).toEqual({ anchorMs: startMs, roundId: state.round?.id });
});

it.each(['result', 'error'])('discards a previous round’s late %s even if another tab restarts at the same anchor', async outcome => {
  let resolve!: (fish: TradeSignal[]) => void;
  let reject!: (error: Error) => void;
  const oldScan = new Promise<TradeSignal[]>((accept, fail) => { resolve = accept; reject = fail; });
  const { h, mine, commit } = setup({ mine: () => oldScan });
  act(() => h.result.current.start());
  await flush(10);
  expect(h.result.current.running).toBe(true);
  const rules = readMiningState().rules;
  saveMiningState({ ...newMiningState(), enabled: true, rules, continuityGapHours: 12, round: { id: 'other-tab', startedAt: Date.now() } });
  mine.mockImplementation(() => new Promise(() => {}));

  if (outcome === 'result') resolve([sig('OLDUSDT', MINING_START_MS)]);
  else reject(new Error('旧轮失败'));
  await flush(10);
  expect(commit).not.toHaveBeenCalled();
  expect(readMiningState()).toMatchObject({ cursorMs: MINING_START_MS, mined: 0, lastError: '', round: { id: 'other-tab' } });
  expect(mine).toHaveBeenCalledTimes(2);
});

it('cancels the running scan when restarting locally and starts the new round without waiting for its old result', async () => {
  let resolveOld!: (fish: TradeSignal[]) => void;
  const oldScan = new Promise<TradeSignal[]>(resolve => { resolveOld = resolve; });
  saveMiningState({ ...newMiningState(), rules: currentDefaultRules(), selection }); // 正在续跑的 v1 轮次
  const { h, mine, stop, list } = setup({ mine: () => oldScan });
  act(() => h.result.current.start());
  await flush(10);
  const startMs = MINING_START_MS;
  mine.mockImplementation(async () => [sig('NEWUSDT', startMs)]);
  act(() => h.result.current.restart({ startMs, target: 1, rules: readMiningState().rules }));
  expect(stop).toHaveBeenCalledOnce();
  expect(JSON.parse(localStorage.getItem(miningKey())!)).toMatchObject({ enabled: false, cursorMs: startMs });
  await flush(10);
  resolveOld([sig('OLDUSDT', startMs)]);
  await flush(10);
  expect(mine).toHaveBeenCalledTimes(2);
  expect(list.current.map(signal => signal.symbol)).toEqual(['NEWUSDT']);
});


it('does not poll when unused and stops an in-flight anchor when another tab pauses the same round',async()=>{
 const scheduled=vi.spyOn(globalThis,'setInterval');
 let finish!:(value:TradeSignal[])=>void;
 const pending=new Promise<TradeSignal[]>(resolve=>{finish=resolve;});
 const {h,mine,stop,commit}=setup({mine:async()=>pending});
 await flush(120_000);
 expect(scheduled).not.toHaveBeenCalled();
 act(()=>h.result.current.restart({startMs:MINING_START_MS,target:100,rules:currentDefaultRulesForRange()}));
 await flush(10);expect(mine).toHaveBeenCalledOnce();
 const running=readMiningState(),key=miningKey(MINING_GAP_ROUND_KEY);
 const update=(enabled:boolean)=>{
  const newValue=JSON.stringify({...running,enabled});
  localStorage.setItem(key,newValue);window.dispatchEvent(new StorageEvent('storage',{key,newValue}));
 };
 act(()=>update(false));await flush(10);
 expect(stop).toHaveBeenCalledOnce();
 expect(h.result.current.state).toMatchObject({enabled:false,cursorMs:MINING_START_MS});
 await act(async()=>finish([sig('LATEUSDT',MINING_START_MS)]));expect(commit).not.toHaveBeenCalled();
 mine.mockImplementationOnce(async()=>new Promise<TradeSignal[]>(()=>{}));
 act(()=>update(true));await flush(10);
 expect(mine).toHaveBeenCalledTimes(2);
 expect(mine.mock.calls[1][0].anchorMs).toBe(MINING_START_MS);
});

// 旧版空白挖掘状态没有连续性标记，第一次「开始」须冻结为当前口径。
it('空白挖掘状态第一次开始采用当前链式算法并冻结 12 小时间隔', async () => {
  const { h } = setup();
  saveMiningState({ ...newMiningState(), continuity: undefined });
  expect(readMiningState().continuity).toBeUndefined();
  const settings = initialMiningSettings(newMiningState(), selection);
  settings.target = 1;
  saveMiningSettings(settings);
  await flush();
  act(() => h.result.current.start());
  await flush(20);
  expect(readMiningState()).toMatchObject({ continuity: 'capture-continuity-192h-v1', continuityGapHours: 12, enabled: expect.any(Boolean) });
  expect(readMiningState().round).toBeDefined();
});
