import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useFishScreeningAutomation } from '../useFishScreeningAutomation';
import type { AutomaticScreeningMatch } from '../usePreEntryMonitor';
import { readAutomaticPreEntryCheckpoint } from '@/lib/fish/preEntryPersistence';
import type { PreEntryLibrary, PreEntryRecord, PreEntryRound, PreEntrySettings } from '@/lib/fish/preEntryMonitor';
import { FISH_AUTOMATIC_SCREENING_KEY } from '@/lib/fish/preEntryActivePlan';
import { emptyPreEntryThreeStage } from '@/lib/fish/preEntryThreeStage';
import { notifyPersistedStateHydrated, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import type { TradeSignal } from '@/lib/signalLibrary';

const { blacklistGate } = vi.hoisted(() => ({ blacklistGate: vi.fn() }));
vi.mock('@/hooks/useFishAccountSettings', async original => ({
  ...await original<typeof import('@/hooks/useFishAccountSettings')>(),
  ensureCaptureBlacklistReady: async (owner: string) => {
    blacklistGate();
    const key = 'sim_' + owner + '_fish-capture-blacklist.v1';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, '[]');
  },
}));
vi.mock('@/lib/fish/preEntryPersistence', () => ({ readAutomaticPreEntryCheckpoint: vi.fn() }));
afterEach(() => { blacklistGate.mockReset(); vi.useRealTimers(); localStorage.clear(); vi.clearAllMocks(); });
const T = Date.UTC(2026, 10, 12);
const signal = (symbol: string): TradeSignal => ({ id: symbol, symbol, timeMs: T, timeLabel: '', fallbackZone: '' });

it('rejects a relayed blacklist coin and rechecks queued coins before screening', async () => {
  vi.useFakeTimers({now:T});
  const owner = 'blocked-relay';
  const key = 'sim_' + owner + '_fish-capture-blacklist.v1';
  localStorage.setItem(key, '["PEPE"]');
  const monitor = {ready:true,running:true,library:{rounds:[],records:[]},startAutomatic:vi.fn()};
  const view = renderHook(() => useFishScreeningAutomation(owner,true,monitor as never,{config:{enabled:false}} as never));
  await act(async () => {
    await view.result.current.enqueueSaved({...signal('1000PEPEUSDT'),instantCapture:{at:T,page:'other',relayed:true}},T);
  });
  expect(view.result.current.pending).toBe(0);
  await act(async () => { await view.result.current.enqueueSaved(signal('NEWUSDT'),T); });
  expect(view.result.current.pending).toBe(1);
  localStorage.setItem(key,'["PEPE","NEW"]');
  monitor.running=false;
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  expect(view.result.current.pending).toBe(0);
  expect(monitor.startAutomatic).not.toHaveBeenCalled();
});

// new-fish-mail-v1（2026-12-12）：入选不再发信，新鱼邮件在进入新鱼时发；入选任务在持久匹配后直接收尾。
it('queues a capture once, waits for a durable match, and finishes the job without an admission mail', async () => {
  vi.useFakeTimers({ now: T });
  const library: PreEntryLibrary = { version: 1, rounds: [], records: [], settings: { updatedAt: T, plans: [{} as never], hours: 48 } };
  const writeResult = (id: string, source: TradeSignal, status: PreEntryRecord['status']) => {
    if (!library.rounds.some(round => round.id === id)) library.rounds.push({
      id, startedAt: T, updatedAt: T, filters: [], hours: 48, state: 'complete', automatic: true,
    });
    const row: PreEntryRecord = {
      id: id + ':0:plan', roundId: id, startTime: T, cursor: T, updatedAt: Date.now(), readings: [],
      sample: { id: source.id, source, basis: 'signal', groups: [], importedAt: T, enteredAt: T }, status,
      ...(status === 'matched' ? { matchedAt: T + 60_000 } : {}),
    };
    library.records = [...library.records.filter(record => record.roundId !== id), row];
  };
  const monitor = { ready: true, running: true, library, startAutomatic: vi.fn(async (id: string, source: TradeSignal) => {
    writeResult(id, source, source.symbol === 'BADUSDT' ? 'unmatched' : 'queued');
  }) };
  const send = vi.fn(async (_record: PreEntryRecord, _round: PreEntryRound, recipients: string[], receipt: { onRecipient: (email: string) => void }) => {
    receipt.onRecipient(recipients[0]);
    return recipients.length === 1;
  });
  const notify = { config: { enabled: true, emails: ['a@example.test', 'b@example.test'], serviceId: 'service_demo', templateId: 'template_demo', publicKey: 'key' }, sendAdmission: send };
  const mount = () => renderHook(() => useFishScreeningAutomation('test-owner', true, monitor as never, notify as never));
  const wait = (time = 1400) => act(async () => { await vi.advanceTimersByTimeAsync(time); });
  let view = mount();
  act(() => { view.result.current.enqueue(signal('OKUSDT')); view.result.current.enqueue(signal('OKUSDT')); view.result.current.enqueue(signal('BADUSDT')); });
  await wait();
  expect(monitor.startAutomatic).not.toHaveBeenCalled();
  expect(view.result.current.screeningPending).toBe(true);
  monitor.running = false;
  await wait(4000);
  expect(monitor.startAutomatic.mock.calls.map(([,source]) => source.symbol)).toEqual(['OKUSDT', 'BADUSDT']);
  expect(send).not.toHaveBeenCalled();
  expect(view.result.current.screeningPending).toBe(true);
  const [id, source] = monitor.startAutomatic.mock.calls[0];
  writeResult(id, source, 'matched');
  await wait();
  expect(send).not.toHaveBeenCalled();
  vi.mocked(readAutomaticPreEntryCheckpoint).mockResolvedValue({ version: 1, records: library.records.filter(record => record.roundId === id), rounds: library.rounds.filter(round => round.id === id) });
  await wait();
  view.unmount();
  view = mount();
  await wait(63_000);
  expect(send).not.toHaveBeenCalled();
  expect(view.result.current.pending).toBe(0);
  expect(view.result.current.awaitingMail).toBe(0);
  expect(view.result.current.screeningPending).toBe(false);
  act(() => view.result.current.enqueue(source));
  await wait(2500);
  expect(send).not.toHaveBeenCalled();
  expect(monitor.startAutomatic).toHaveBeenCalledTimes(2);
});

it('finishes a committed match immediately while manual screening is still running, without an admission mail', async () => {
  vi.useFakeTimers({now:T});
  const library:PreEntryLibrary={version:1,rounds:[],records:[],settings:{updatedAt:T,plans:[{} as never],hours:48}};
  let confirm: (() => void) | undefined;
  const monitor={ready:true,running:true,automaticRunning:false,library,startAutomatic:vi.fn(async (id:string,source:TradeSignal,_recover:boolean,onMatch:(match:AutomaticScreeningMatch)=>void)=>{
    await new Promise<void>(resolve=>{confirm=resolve;});
    const round:PreEntryRound={id,startedAt:T,updatedAt:T,filters:[],hours:48,state:'complete',automatic:true};
    const record:PreEntryRecord={id:id+':0:p',roundId:id,status:'matched',startTime:T,cursor:T,matchedAt:T,updatedAt:T,readings:[],
      sample:{id:source.id,source,basis:'signal',groups:[],importedAt:T,enteredAt:T}};
    onMatch({record,round});
  })};
  const sendAdmission=vi.fn(async()=>true);
  const notify={config:{enabled:true,emails:['a@example.test'],serviceId:'service_demo',templateId:'template_demo',publicKey:'key'},sendAdmission};
  const view=renderHook(()=>useFishScreeningAutomation('instant-owner',true,monitor as never,notify as never));
  await act(async()=>{view.result.current.enqueue(signal('INSTANTUSDT'));});
  expect(monitor.startAutomatic).toHaveBeenCalledOnce();
  expect(sendAdmission).not.toHaveBeenCalled();
  await act(async()=>confirm?.());
  expect(Date.now()).toBe(T);
  expect(monitor.running).toBe(true);
  expect(sendAdmission).not.toHaveBeenCalled();
  expect(view.result.current.awaitingMail).toBe(0);
  expect(view.result.current.pending).toBe(0);
});

it('freezes the independently saved settings per catch, including queued work resumed after a reload', async () => {
  vi.useFakeTimers({now:T});
  const owner = 'independent-owner', key = 'sim_'+owner+'_'+FISH_AUTOMATIC_SCREENING_KEY;
  const config = (label: string, hours: number): PreEntrySettings => ({
    updatedAt: T, hours, plans: [{id:label,label,preEntryThreeStage:emptyPreEntryThreeStage()} as PreEntrySettings['plans'][number]],
  });
  const savedA = config('自动 A', 4), savedB = config('自动 B', 6);
  const library: PreEntryLibrary = {version:1,rounds:[],records:[],settings:config('手动 A', 48)};
  const startAutomatic = vi.fn(async (_id:string,_source:TradeSignal,_recover:boolean,_onMatch:unknown,_settings?:PreEntrySettings) => {});
  const monitor = {ready:true,running:false,automaticRunning:false,library,startAutomatic};
  const notify = {config:{enabled:false},sendAdmission:vi.fn()};
  writePersistedStateRaw(key, JSON.stringify(savedA));
  const mount = () => renderHook(() => useFishScreeningAutomation(owner,true,monitor as never,notify as never));
  const first = mount();
  const {createInstantBalanceCalibration} = await import('@/lib/fish/instantBalanceCalibration');
  const calibration = createInstantBalanceCalibration(owner,'test',async()=> '0',()=>{},async()=>{});
  await calibration.refresh();
  act(() => {
    first.result.current.setAutoPaused(true);
    first.result.current.enqueue({...signal('EARLYUSDT'),instantCapture:{at:T,page:'test'}},T);
    calibration.dispose();
    library.settings = config('手动 B', 72);
    writePersistedStateRaw(key, JSON.stringify(savedB));
    notifyPersistedStateHydrated(key);
    first.result.current.enqueue(signal('LATEUSDT'));
  });
  expect(startAutomatic).not.toHaveBeenCalled();
  first.unmount();
  const second = mount();
  await act(async () => {
    second.result.current.setAutoPaused(false);
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(startAutomatic.mock.calls.map(([,source,,,settings])=>[source.symbol,settings])).toEqual([
    ['EARLYUSDT',savedA],['LATEUSDT',savedB],
  ]);
  expect(startAutomatic.mock.calls[0][1].instantCapture?.liveBalanceIssue).toContain('实盘');
  expect(library.settings?.plans[0].label).toBe('手动 B');
});


it('runs a fresh capture once with its frozen settings while legacy work waits for its archive', async () => {
  vi.useFakeTimers({now:T});
  const owner = 'priority', prefix = 'veil.fish-screening-queue.v1:' + owner + ':';
  const saved = { updatedAt:T, hours:4, plans:[{id:'plan',label:'买前',preEntryThreeStage:emptyPreEntryThreeStage()}] };
  const legacy = {key:prefix+'job:legacy', id:'old', source:signal('OLD'), settings:saved, nextCheckAt:0};
  localStorage.setItem(legacy.key, JSON.stringify(legacy));
  writePersistedStateRaw('sim_'+owner+'_'+FISH_AUTOMATIC_SCREENING_KEY,JSON.stringify(saved));
  const monitor = {ready:false,instantReady:true,library:{version:1,records:[],rounds:[]},startAutomatic:vi.fn(async()=>{})};
  const notify = {config:{enabled:false}, sendAdmission:vi.fn()};
  const h = renderHook(({ready}) => useFishScreeningAutomation(owner,ready,monitor as never,notify as never), {initialProps:{ready:false}});
  await act(async () => { h.result.current.enqueue(signal('NEW'),T); h.result.current.enqueue(signal('NEW'),T); });
  expect(monitor.startAutomatic).not.toHaveBeenCalled();
  h.rerender({ready:true});
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(monitor.startAutomatic.mock.calls).toHaveLength(1);
  expect(monitor.startAutomatic).toHaveBeenCalledWith(expect.any(String),signal('NEW'),false,expect.any(Function),saved,true,T,expect.any(Number));
  expect(h.result.current.needsHistory).toBe(true);
  monitor.ready=true; h.rerender({ready:true});
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(monitor.startAutomatic).toHaveBeenCalledTimes(2);
  expect(monitor.startAutomatic).toHaveBeenLastCalledWith('old', legacy.source, false, expect.any(Function), saved, undefined, undefined, undefined);
  h.unmount();
});

it('leaves an empty or paused queue dormant and wakes immediately when a queued capture may run',async()=>{
 vi.useFakeTimers({now:T});
 const timeouts=vi.spyOn(globalThis,'setTimeout'), intervals=vi.spyOn(globalThis,'setInterval');
 const scheduledScanPoll=()=>[...timeouts.mock.calls,...intervals.mock.calls].some(([,ms])=>ms===1200);
 const library:PreEntryLibrary={version:1,rounds:[],records:[],settings:{updatedAt:T,plans:[{} as never],hours:48}};
 const monitor={ready:true,running:false,library,pauseAutomatic:vi.fn(),startAutomatic:vi.fn(async()=>{})};
 const notify={config:{enabled:false,emails:[]},sendAdmission:vi.fn()};
 const view=renderHook(()=>useFishScreeningAutomation('dormant-screening',true,monitor as never,notify as never));
 await act(async()=>vi.advanceTimersByTimeAsync(60_000));
 expect(scheduledScanPoll()).toBe(false);
 await act(async()=>{view.result.current.setAutoPaused(true);view.result.current.enqueue(signal('PAUSEDUSDT'));});
 expect(view.result.current.pending).toBe(1);
 expect(monitor.startAutomatic).not.toHaveBeenCalled();
 expect(scheduledScanPoll()).toBe(false);
 await act(async()=>view.result.current.setAutoPaused(false));
 await act(async()=>vi.advanceTimersByTimeAsync(10));
 expect(monitor.startAutomatic).toHaveBeenCalledOnce();
 timeouts.mockRestore(); intervals.mockRestore();
});

it('screens a fresh live capture before overdue work, then processes the backlog', async () => {
  vi.useFakeTimers({now:T});
  const startAutomatic = vi.fn(async (_id:string, _source:TradeSignal) => {});
  const monitor = {ready:true, running:true, library:{version:1,rounds:[],records:[],settings:{updatedAt:T,hours:48,plans:[{}]}},startAutomatic};
  const view = renderHook(() => useFishScreeningAutomation('fresh-first', true, monitor as never, {config:{enabled:false}} as never));
  await act(async () => {
    view.result.current.enqueue(signal('BACKLOG'), T - 121_000);
    view.result.current.enqueue({...signal('FRESH'),instantCapture:{at:T,page:'other-tab'}}, T);
  });
  monitor.running = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(startAutomatic.mock.calls.map(([,source]) => source.symbol)).toEqual(['FRESH','BACKLOG']);
});

it('lets two ready tabs claim a fresh catch once while the capture tab has no settings', async () => {
  vi.useFakeTimers({now:T});
  const owner = 'shared-live-catch', held = new Set<string>();
  const locks = {request: async (name:string, _options:unknown, run:(lock:object|null)=>Promise<void>) => {
    if (held.has(name)) return run(null);
    held.add(name);
    try { return await run({name}); } finally { held.delete(name); }
  }};
  const source = {...signal('NEW'),instantCapture:{at:T,page:'capture-tab'}};
  const key = 'veil.fish-screening-queue.v1:' + owner + ':instant-job:shared';
  localStorage.setItem(key, JSON.stringify({key,id:'shared',source,liveCapturedAt:T,instantTrading:true,
    optionalScreening:true,nextCheckAt:0}));
  let finish: () => void;
  const startAutomatic = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const monitor = {ready:true,library:{rounds:[],records:[]},startAutomatic};
  const mount = () => renderHook(() => useFishScreeningAutomation(owner,true,monitor as never,{config:{enabled:false}} as never));
  const descriptor = Object.getOwnPropertyDescriptor(navigator,'locks');
  Object.defineProperty(navigator,'locks',{configurable:true,value:locks});
  try {
    const first = mount(), second = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    expect(startAutomatic).toHaveBeenCalledTimes(1);
    expect(startAutomatic).toHaveBeenCalledWith('shared',source,false,expect.any(Function),
      expect.objectContaining({screeningEnabled:false}),true,T,expect.any(Number));
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(1200); });
    expect(startAutomatic).toHaveBeenCalledTimes(1);
    first.unmount(); second.unmount();
  } finally {
    if (descriptor) Object.defineProperty(navigator,'locks',descriptor);
    else Reflect.deleteProperty(navigator,'locks');
  }
});

it('freezes direct admission for a new catch without inheriting manual conditions',async()=>{
  vi.useFakeTimers({now:T});
  const owner='direct-selection',config={updatedAt:T,hours:4,plans:[{id:'manual',label:'manual',preEntryThreeStage:emptyPreEntryThreeStage()}]};
  const startAutomatic=vi.fn(async()=>{});
  const monitor={ready:true,running:false,library:{rounds:[],records:[],settings:config},startAutomatic};
  const h=renderHook(()=>useFishScreeningAutomation(owner,true,monitor as never,{config:{enabled:false}} as never));
  await act(async()=>{h.result.current.setAutoPaused(true);h.result.current.enqueue(signal('NEW'),T);});
  writePersistedStateRaw('sim_'+owner+'_'+FISH_AUTOMATIC_SCREENING_KEY,JSON.stringify(config));
  await act(async()=>{h.result.current.setAutoPaused(false);await vi.advanceTimersByTimeAsync(2000);});
  expect(startAutomatic).toHaveBeenCalledWith(expect.any(String),signal('NEW'),false,expect.any(Function),
    expect.objectContaining({screeningEnabled:false,plans:[]}),true,T,expect.any(Number));
});

it('keeps a scan failure tied to its signal until that signal recovers', async () => {
  vi.useFakeTimers({now:T});
  const records: {roundId:string; status:string}[] = [];
  const startAutomatic = vi.fn(async (id:string, source:TradeSignal) => {
    if (source.symbol === 'AAA' && !records.length) throw Error('fixture');
    records.push({roundId:id,status:'unmatched'});
  });
  const monitor = {ready:true,running:true,library:{rounds:[],records},startAutomatic};
  const view = renderHook(() => useFishScreeningAutomation('retry',true,monitor as never,{config:{enabled:false}} as never));
  await act(async () => { for (const s of ['AAA','BBB']) await view.result.current.enqueueSaved(signal(s),T); });
  monitor.running = false;
  await act(async () => vi.advanceTimersByTimeAsync(4000));
  expect(startAutomatic.mock.calls.map(c=>c[1].symbol)).toEqual(['AAA','BBB']);
  expect(view.result.current.attemptIssue).toContain('AAA');
  expect(view.result.current.attemptIssue).toContain('执行筛选');
  await act(async () => vi.advanceTimersByTimeAsync(62_000));
  expect(startAutomatic.mock.calls.map(c=>c[1].symbol)).toEqual(['AAA','BBB','AAA']);
  expect(view.result.current.attemptIssue).toBe('');
  expect(view.result.current.pending).toBe(0);
});

it('lets other due signals proceed after a pre-claim exception and clears a completed cross-tab warning', async () => {
  vi.useFakeTimers({now:T});
  const records: {roundId:string;status:string}[]=[];
  const startAutomatic=vi.fn(async (id:string)=>{records.push({roundId:id,status:'unmatched'});});
  const monitor={ready:true,running:true,library:{rounds:[],records},startAutomatic};
  const view=renderHook(()=>useFishScreeningAutomation('preclaim',true,monitor as never,{config:{enabled:false}} as never));
  await act(async()=>{for(const s of ['BAD','NEXT']) await view.result.current.enqueueSaved(signal(s),T);});
  blacklistGate.mockImplementationOnce(()=>{throw Error('check');});
  monitor.running=false;
  await act(async()=>vi.advanceTimersByTimeAsync(3500));
  expect(startAutomatic.mock.calls.map(c=>c[0])).toEqual([expect.stringContaining('NEXT')]);
  expect(view.result.current.attemptIssue).toContain('核对黑名单');
  const key=Object.keys(localStorage).find(k=>k.includes(':instant-job:BAD'))!;
  await act(async()=>{localStorage.setItem(key,JSON.stringify({done:true,revision:T+4000}));window.dispatchEvent(new StorageEvent('storage',{key}));});
  expect(view.result.current.pending).toBe(0);
  expect(view.result.current.attemptIssue).toBe('');
  await act(async()=>vi.advanceTimersByTimeAsync(65_000));
  expect(startAutomatic).toHaveBeenCalledOnce();
});

it('quietly rechecks an old claimed signal with no checkpoint without consuming it or refreshing its capture time', async () => {
  vi.useFakeTimers({now:T});
  const key='veil.fish-screening-queue.v1:old-claim:instant-job:OLD';
  const captured=T-3_600_000, claimed=captured+1000;
  const job={key,id:'old',source:signal('OLD'),runner:'other-tab',liveCapturedAt:captured,liveClaimedAt:claimed,
    instantTrading:true,settings:{hours:0,plans:[],screeningEnabled:false},nextCheckAt:0};
  localStorage.setItem(key,JSON.stringify(job));
  const startAutomatic=vi.fn(async()=>{});
  const monitor={ready:false,instantReady:true,library:{rounds:[],records:[]},startAutomatic};
  const view=renderHook(()=>useFishScreeningAutomation('old-claim',true,monitor as never,{config:{enabled:false}} as never));
  await act(async()=>vi.advanceTimersByTimeAsync(3000));
  expect(startAutomatic).toHaveBeenCalledWith('old',job.source,true,expect.any(Function),job.settings,true,captured,claimed);
  expect(view.result.current.attemptIssue).toBe('');
  expect(view.result.current.backgroundRecoveryOnly).toBe(true);
  expect(view.result.current.pending).toBe(1);
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({id:'old',liveCapturedAt:captured,liveClaimedAt:claimed});
  const evidence=JSON.parse(sessionStorage.getItem('veil.fish-screening-queue.v1:old-claim:scan-diagnostics')!);
  expect(evidence.map((e:{event:string})=>e.event)).toEqual(['未读到原任务检查点']);
  startAutomatic.mockRejectedValueOnce(Error('offline'));
  await act(async()=>vi.advanceTimersByTimeAsync(65_000));
  expect(startAutomatic.mock.calls.length).toBeGreaterThan(1);
  expect(view.result.current.backgroundRecoveryOnly).toBe(true);
  expect(view.result.current.attemptIssue).toBe('');
});

it('expires a repeated interruption while the job is still queued and eligible for retry', async () => {
  vi.useFakeTimers({now:T});
  const monitor={ready:true,running:true,library:{rounds:[],records:[]},startAutomatic:vi.fn()};
  const view=renderHook(()=>useFishScreeningAutomation('expiry',true,monitor as never,{config:{enabled:false}} as never));
  await act(async()=>{await view.result.current.enqueueSaved(signal('TTL'),T);});
  blacklistGate.mockClear().mockImplementation(()=>{throw Error('offline');});
  monitor.running=false;
  await act(async()=>vi.advanceTimersByTimeAsync(3500));
  expect(view.result.current.attemptIssue).toContain('TTL');
  await act(async()=>vi.advanceTimersByTimeAsync(32_000));
  expect(view.result.current.attemptIssue).toBe('');
  expect(view.result.current.pending).toBe(1);
  expect(blacklistGate.mock.calls.length).toBeGreaterThan(1);
});
