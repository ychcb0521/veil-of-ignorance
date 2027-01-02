import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useFishDeviceRole } from '@/lib/fish/deviceRoles';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { freezeQualityPlan } from '@/lib/fish/qualityPlanVersions';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '@/lib/fish/qualityStaticDrawdownSell';
import { INSTANT_TEMPLATE_MONITOR } from '@/lib/fish/instantMonitorSettings';
import { instantPositionInput } from '@/lib/fish/instantCampaign';
import { USDT_ENTRY_MAX_AGE_MS } from '@/lib/fish/usdtLiveEntry';
import type { PreEntryRecord, PreEntryRound } from '@/lib/fish/preEntryMonitor';
import type { FishCdaTracking } from '@/hooks/useFishCdaTracking';

vi.mock('../useFishAccountSettings', () => ({
  captureBlacklistIsCurrent: () => localStorage.getItem('sim_fixture_fish-capture-blacklist.v1') !== null,
  ensureCaptureBlacklistReady: vi.fn(async () => {}),
}));
const pairing = vi.hoisted(() => 'a'.repeat(64));
let savedPairing: string;
let seatLimit:number|undefined;
vi.mock('@/lib/fish/fishPreferencesDb', async original => ({ ...await original<typeof import('@/lib/fish/fishPreferencesDb')>(),
  readFishPreferences: vi.fn(async () => [savedPairing]),
  writeFishPreference: vi.fn(async (_key: string, value: string) => { savedPairing = value; }) }));
const T = Date.UTC(2026,10,22,12,30);
let commands: {url:string;command:string;campaigns:unknown[]}[];
let known: {id:string;symbol:string;state:string}[];

function admission(capturedAt:number|undefined=T, admittedAt=T) {
  const source={id:'source',symbol:'JTOUSDT',exchange:'binance' as const,timeMs:admittedAt,timeLabel:'',fallbackZone:''};
  const record:PreEntryRecord={id:'entry',roundId:'round',status:'matched',startTime:admittedAt,cursor:admittedAt,
    matchedAt:admittedAt,updatedAt:admittedAt,readings:[],sample:{id:source.id,source,basis:'signal',groups:[],enteredAt:admittedAt,importedAt:admittedAt}};
  const plan=freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]));
  const round:PreEntryRound={id:'round',startedAt:admittedAt,updatedAt:admittedAt,state:'complete',instantTrading:true,
    liveCapturedAt:capturedAt,hours:1,filters:[],instantMonitor:{version:INSTANT_TEMPLATE_MONITOR,templateId:'frozen',name:'fixture',plan},
    instantPosition:{version:1,availableUsdt:1234,marginPct:5,leverage:8,balanceObservedAt:T-60_000}};
  const tracking={admitted:[{record,round}],alerts:new Map(),enabled:false,active:0,awaitingMail:0,error:'',saving:false,
    setEnabled:async()=>{}} satisfies FishCdaTracking;
  return {tracking,id:instantPositionInput(record,round)!.id};
}

beforeEach(() => {
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(T);
  commands=[];known=[];savedPairing=pairing;seatLimit=6;
  localStorage.removeItem('veil.usdt-follow-pairing.v1:fixture');
  localStorage.setItem('sim_fixture_fish-capture-blacklist.v1', '[]');
  // jsdom lacks AbortSignal.any; transport is mocked, so the lifetime signal is sufficient here.
  vi.stubGlobal('AbortSignal',{any:(signals:AbortSignal[])=>signals[0],timeout:()=>new AbortController().signal});
  vi.stubGlobal('fetch',vi.fn(async (url:string,init:RequestInit) => {
    const body=JSON.parse(init.body as string);commands.push({url,...body});
    return new Response(JSON.stringify({connected:true,paused:false,startedAt:T-300_000,executionSafety:2,instantSeatLimit:seatLimit,
      guardPlusAdditions:1,statuses:known}),{headers:{'Content-Type':'application/json'}});
  }));
});
afterEach(() => { cleanup();vi.unstubAllGlobals();vi.useRealTimers(); });
const sync=()=>commands.filter(command=>command.command==='sync');

it('confirms liveness with a read-only probe when a sync loses its response', async () => {
  const {tracking} = admission();
  const view = renderHook(() => useUsdtFollow('fixture',tracking));
  await waitFor(() => expect(sync().length).toBeGreaterThan(0));
  const transport = vi.mocked(fetch);
  transport.mockRejectedValueOnce(new DOMException('timeout','TimeoutError'));
  const start = transport.mock.calls.length;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(transport.mock.calls.slice(start).map(([,init]) => JSON.parse(String(init?.body)).command)).toEqual(['sync','status']);
  expect(view.result.current).toMatchObject({paired:true,connected:true});
  expect(view.result.current.issue).toContain('同步待核对');
});

it('keeps trying in a hidden page, verifies recovery and drops expired entries', async () => {
  let pulse: () => void;
  class Heartbeat {
    onmessage = () => {};
    postMessage() { pulse = () => this.onmessage(); }
    terminate() {}
  }
  vi.stubGlobal('Worker', Heartbeat);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  try {
    const {tracking} = admission();
    const view = renderHook(() => useUsdtFollow('fixture',tracking));
    await waitFor(() => expect(sync().length).toBeGreaterThan(0));
    const transport = vi.mocked(fetch);
    const offline = () => Promise.reject(TypeError('offline'));
    for (let i = 0; i < 4; i++) transport.mockImplementationOnce(offline);
    await act(async () => pulse());
    expect(view.result.current).toMatchObject({paired:true,connected:false});
    await act(async () => pulse());
    expect(view.result.current.connected).toBe(false);
    vi.setSystemTime(T + USDT_ENTRY_MAX_AGE_MS + 1);
    const start = commands.length;
    await act(async () => pulse());
    expect(commands.slice(start).map(row => row.command)).toEqual(['status','sync']);
    expect(sync().at(-1)?.campaigns).toEqual([]);
    expect(view.result.current).toMatchObject({paired:true,connected:true,issue:''});
  } finally { hidden.mockRestore(); }
});

it('persists an explicit disconnect across wakeups and remounts until the user connects again', async () => {
  const {tracking} = admission();
  const mount = () => renderHook(() => useUsdtFollow('fixture', tracking));
  const first = mount();
  await waitFor(() => expect(first.result.current.connected).toBe(true));
  localStorage.setItem('veil.usdt-follow-pairing.v1:fixture',pairing);
  await act(() => first.result.current.disconnect());
  expect(first.result.current).toMatchObject({paired:false,connected:false,manuallyDisconnected:true});
  const count = commands.length;
  first.unmount();
  const next = mount();
  await waitFor(() => expect(next.result.current.manuallyDisconnected).toBe(true));
  await act(async () => { window.dispatchEvent(new Event('pageshow')); window.dispatchEvent(new Event('online')); });
  expect(commands).toHaveLength(count);
  await act(() => next.result.current.connect(pairing));
  await waitFor(() => expect(next.result.current.connected).toBe(true));
  expect(commands[count].command).toBe('status');
});

it('sends a fresh calibrated admission to the safe executor endpoint with its original capture time',async () => {
  const {tracking,id}=admission();renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().some(command=>command.campaigns.length===1)).toBe(true));
  expect(sync().at(-1)).toMatchObject({url:'http://127.0.0.1:47321/api/usdt-follow/safe',campaigns:[{id,
    liveEntry:{capturedAt:T,templateId:'frozen',notional:493.6,leverage:8},actions:[{id:'open',at:T,action:'open'}]}]});
});

it.each(['historical','expired'] as const)('does not submit a %s admission as a new live order',async kind => {
  const {tracking}=kind==='historical'?admission(undefined):admission(T-180_000,T-USDT_ENTRY_MAX_AGE_MS-1);
  if(kind==='historical')tracking.admitted[0].round.liveCapturedAt=undefined;
  renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().length).toBeGreaterThan(0));
  expect(sync().every(command=>command.campaigns.length===0)).toBe(true);
});

it.each([19_000,120_001])('uses the original capture clock for direct admission from a different tab (%i ms)',async delay => {
  const caught = T - delay;
  const {tracking,id} = admission(caught,T);
  const {record,round} = tracking.admitted[0];
  record.sample.source.instantCapture = {at:caught,page:'capture-tab'};
  round.liveConfirmedAt = T;
  round.directAdmission = true;
  const view = renderHook(() => useUsdtFollow('fixture',tracking));
  await waitFor(() => expect(sync().length).toBeGreaterThan(0));
  if (delay <= USDT_ENTRY_MAX_AGE_MS) {
    expect(sync().at(-1)?.campaigns).toMatchObject([{id,liveEntry:{capturedAt:caught,confirmedAt:T}}]);
  } else {
    expect(sync().every(command => command.campaigns.length === 0)).toBe(true);
    expect(view.result.current.missedEntries[0]?.issue).toContain('直接入选超过 2 分钟');
  }
});

it.each(['["JTO/USDT"]',null])('blocks a fresh live campaign with list %s',async list => {
  if (list === null) localStorage.removeItem('sim_fixture_fish-capture-blacklist.v1');
  else localStorage.setItem('sim_fixture_fish-capture-blacklist.v1', list);
  const {tracking}=admission();
  renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().length).toBeGreaterThan(0));
  expect(sync().every(command=>command.campaigns.length===0)).toBe(true);
});

it('also blocks a previously received signal still waiting for its first order', async () => {
  localStorage.setItem('sim_fixture_fish-capture-blacklist.v1', '["JTO"]');
  const {tracking,id}=admission();
  known=[{id,symbol:'JTOUSDT',state:'waiting'}];
  renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().length).toBeGreaterThan(0));
  expect(sync().every(command=>command.campaigns.length===0)).toBe(true);
});

it('keeps synchronizing an executor-confirmed existing position without authorizing a new historical entry',async () => {
  const {tracking,id}=admission(undefined,T-180_000);tracking.admitted[0].round.liveCapturedAt=undefined;
  localStorage.setItem('sim_fixture_fish-capture-blacklist.v1', '["JTO"]');
  known=[{id,symbol:'JTOUSDT',state:'tracking'}];renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().some(command=>command.campaigns.length===1)).toBe(true));
  expect(sync().at(-1)?.campaigns[0]).toMatchObject({id});
  expect(sync().at(-1)?.campaigns[0]).not.toHaveProperty('liveEntry');
});

it('retains an existing campaign while the device switch blocks a fresh first entry',async () => {
  const {tracking} = admission();
  const existing = admission(T-10_000,T-10_000);
  existing.tracking.admitted[0].record.id = 'prior-position';
  const prior = existing.tracking.admitted[0];
  const id = instantPositionInput(prior.record,prior.round)!.id;
  tracking.admitted.push(prior);
  known = [{id,symbol:'JTOUSDT',state:'tracking'}];
  const role = renderHook(() => useFishDeviceRole('fixture','trade'));
  try {
    act(() => role.result.current.setEnabled(false));
    renderHook(() => useUsdtFollow('fixture',tracking));
    await waitFor(() => expect(sync().length).toBeGreaterThan(0));
    expect(sync().at(-1)?.campaigns.map((row:{id:string}) => row.id)).toEqual([id]);
  } finally { localStorage.removeItem('veil.device-role.v1:fixture:trade'); }
});

it('an older executor still receives management updates but no new campaign',async()=>{
  seatLimit=undefined;
  const {tracking}=admission(),other=admission(T-10_000,T-10_000);
  other.tracking.admitted[0].record.id='already-open';
  const admitted=other.tracking.admitted[0],id=instantPositionInput(admitted.record,admitted.round)!.id;
  known=[{id,symbol:'JTOUSDT',state:'tracking'}];
  tracking.admitted.push(admitted);
  renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().some(c=>c.campaigns.length)).toBe(true));
  expect(sync().flatMap(c=>c.campaigns).every(c=>(c as {id:string}).id===id)).toBe(true);
});

it('a matched live-only projection can open on the independent live book after a paper skip',async()=>{
  const {tracking,id}=admission();
  tracking.admitted[0].record.liveOnlyMatchedAt=T;
  expect(instantPositionInput(tracking.admitted[0].record,tracking.admitted[0].round)).toBeUndefined();
  renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(sync().flatMap(c=>c.campaigns)).toContainEqual(expect.objectContaining({id,liveEntry:expect.objectContaining({capturedAt:T})})));
});

it('blocks stale state, then checks status before syncing after one transient outage', async () => {
  const {tracking} = admission();
  const view = renderHook(() => useUsdtFollow('fixture', tracking));
  await waitFor(() => expect(sync().length).toBeGreaterThan(0));
  const transport = vi.mocked(fetch);
  const start = transport.mock.calls.length;
  vi.useRealTimers();
  vi.useFakeTimers({now:T, toFake:['Date','setTimeout','clearTimeout']});
  transport.mockRejectedValueOnce(new DOMException('lost', 'TimeoutError')).mockRejectedValueOnce(TypeError('offline'));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(view.result.current).toMatchObject({paired:true, connected:false});
  expect(view.result.current.issue).toContain('重新核验本机连接');
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  const calls = transport.mock.calls.slice(start).map(([,init]) => JSON.parse(String(init?.body)));
  expect(calls.map(c => c.command)).toEqual(['sync','status','status','sync']);
  expect(calls[2].campaigns).toEqual([]);
  expect(view.result.current).toMatchObject({paired:true, connected:true, issue:''});
});

it('does not queue repeated heartbeats behind a slow response or replay lost pause commands', async () => {
  const {tracking} = admission();
  const view = renderHook(() => useUsdtFollow('fixture', tracking));
  await waitFor(() => expect(sync().length).toBeGreaterThan(0));
  const transport = vi.mocked(fetch);
  const start = transport.mock.calls.length;
  let fail!: (error: Error) => void;
  transport.mockImplementationOnce(() => new Promise<Response>((_,reject) => { fail = reject; }));
  await act(async () => {
    view.result.current.pause();
    for (let i=0; i<8; i++) window.dispatchEvent(new Event('online'));
    fail(TypeError('dropped'));
  });
  expect(transport.mock.calls.slice(start).map(([,init]) => JSON.parse(String(init?.body)).command)).toEqual(['pause','status']);
  expect(view.result.current.issue).toContain('同步待核对');
});

it('cancels delayed connection checks when the paired view goes away', async () => {
  const {tracking} = admission();
  const view = renderHook(() => useUsdtFollow('fixture', tracking));
  await waitFor(() => expect(sync().length).toBeGreaterThan(0));
  vi.useRealTimers();
  vi.useFakeTimers({now:T, toFake:['Date','setTimeout','clearTimeout']});
  vi.mocked(fetch).mockRejectedValueOnce(TypeError('offline')).mockRejectedValueOnce(TypeError('offline'));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(view.result.current.connected).toBe(false);
  view.unmount();
  const count = vi.mocked(fetch).mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetch).toHaveBeenCalledTimes(count);
});

it('C1319 仅向已配对的安全路径发送单次设置，校验回执并拒绝旧会话',async()=>{
  const {tracking}=admission();
  const off={version:1 as const,session:'s',revision:0,enabled:false,pending:false,suffix:'2345'};
  const on={...off,revision:1,enabled:true};
  const wire:Record<string,unknown>[]=[];
  vi.mocked(fetch).mockImplementation(async(input,init)=>{
    const body=JSON.parse(String(init?.body));
    if(body.command==='c1319-config'){
      wire.push({url:String(input),...body});
      return Response.json({c1319:body.enabled?on:{...off,revision:2,session:'another'}});
    }
    return Response.json({connected:true,paused:true,startedAt:T-300_000,executionSafety:2,instantSeatLimit:6,statuses:[],c1319:off});
  });
  const view=renderHook(()=>useUsdtFollow('fixture',tracking));
  await waitFor(()=>expect(view.result.current.c1319).toEqual(off));
  await act(async()=>{await view.result.current.configureFunding(off,true,new AbortController().signal)});
  expect(view.result.current.c1319).toEqual(on);
  expect(wire).toEqual([{url:'http://127.0.0.1:47321/api/usdt-follow/safe',owner:'fixture',command:'c1319-config',
    enabled:true,session:'s',revision:0,confirm:'C1000'}]);
  await expect(view.result.current.configureFunding(on,false,new AbortController().signal)).rejects.toThrow('回执');
  expect(wire).toHaveLength(2);
  expect(view.result.current.c1319).toEqual(on);
});

it.each([false,true])('only routes a new digest opening to a compatible executor (%s)',async compatible=>{
 const {tracking,id}=admission();
 const {record,round}=tracking.admitted[0];
 record.liveOnlyMatchedAt=T;
 round.instantMonitor!.templateId='tpl-my9wk860-7yvsxa';
 round.liveDigest={version:'digest-1344',windows:[{from:48,until:72,enabled:true,reset:false},{from:240,until:null,enabled:false,reset:true}],minuteExitPct:15,doubleVeto:{} as never};
 vi.stubGlobal('fetch',vi.fn(async (url:string,init:RequestInit)=>{
   commands.push({url,...JSON.parse(init.body as string)});
   return Response.json({connected:true,paused:false,startedAt:T-300000,executionSafety:2,instantSeatLimit:6,
      handoff:{protocol:1},guardPlusAdditions:1,statuses:[],digest1344:compatible?1:undefined});
 }));
 renderHook(()=>useUsdtFollow('fixture',tracking));
 await waitFor(()=>expect(sync().length).toBeGreaterThan(0));
 if(compatible)await waitFor(()=>expect(sync().flatMap(c=>c.campaigns)).toContainEqual(expect.objectContaining({
  id,frozenMonitor:expect.objectContaining({admission:expect.objectContaining({round:expect.objectContaining({liveDigest:round.liveDigest})})})
 })));
 else expect(sync().flatMap(c=>c.campaigns)).toEqual([]);
});
it.each([false,true])('only routes new live sells opening to a compatible executor (%s)',async compatible=>{
 const {tracking,id}=admission();
 const {record,round}=tracking.admitted[0];
 record.liveOnlyMatchedAt=T;
 round.instantMonitor!.templateId='tpl-my9wk860-7yvsxa';
 round.liveDigest={version:'digest-1373',liveExits:{version:'live-exits-v1',net90:true,price:5},windows:[{from:48,until:72,enabled:true,reset:false},{from:240,until:null,enabled:false,reset:true}],minuteExitPct:15,doubleVeto:{} as never};
 vi.stubGlobal('fetch',vi.fn(async (url:string,init:RequestInit)=>{
   commands.push({url,...JSON.parse(init.body as string)});
   return Response.json({connected:true,paused:false,startedAt:T-300000,executionSafety:2,instantSeatLimit:6,
      handoff:{protocol:1},guardPlusAdditions:1,statuses:[],digest1344:1,exits1373:compatible?1:undefined});
 }));
 renderHook(()=>useUsdtFollow('fixture',tracking));
 await waitFor(()=>expect(sync().length).toBeGreaterThan(0));
 if(compatible)await waitFor(()=>expect(sync().flatMap(c=>c.campaigns)).toContainEqual(expect.objectContaining({
  id,frozenMonitor:expect.objectContaining({admission:expect.objectContaining({round:expect.objectContaining({liveDigest:round.liveDigest})})})
 })));
 else expect(sync().flatMap(c=>c.campaigns)).toEqual([]);
});
