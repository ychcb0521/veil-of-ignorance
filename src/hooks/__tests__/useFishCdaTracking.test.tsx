import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usdtFollowCampaigns } from '@/lib/fish/usdtFollow';
import { useFishCdaTracking } from '../useFishCdaTracking';
import { readPageScreenedCda, readPageInstantCampaignCandles, markPageInstantPosition, readPageInstantMonitor } from '../useFish';
import { readAutomaticPreEntryCheckpoint } from '@/lib/fish/preEntryPersistence';
import type { ScreenedCdaTrigger } from '@/lib/fish/screenedCda';
import type { PreEntryLibrary, PreEntryRecord, PreEntryRound } from '@/lib/fish/preEntryMonitor';
import { instantPositionInput } from '@/lib/fish/instantCampaign';
import { readInstantPositionQuote } from '@/lib/fish/instantPositionQuote';
import { publishInstantCampaigns, saveInstantCampaignInput } from '@/lib/fish/instantCampaignStore';
import { INSTANT_TEMPLATE_MONITOR } from '@/lib/fish/instantMonitorSettings';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '@/lib/fish/qualityStaticDrawdownSell';
import { freezeQualityPlan } from '@/lib/fish/qualityPlanVersions';
import { instantManualCheckpointKey, instantMonitorCheckpointKey, SCREENED_POSITION_KEY } from '@/lib/fish/instantPositionProgress';
import { qualityResultKey, type QualityResult } from '@/lib/fish/quality';
import { estimatePaperMirror, paperRecord, prepareFixedPaperMirror, type PaperAdmissionEvidence } from '@/lib/fish/paperRecoveryPolicy';

const traffic=vi.hoisted(()=>({active:false}));
const preferences = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/fish/fishPreferencesDb', () => ({
  readFishPreferences: async (keys: string[]) => keys.map(key => preferences.get(key)),
  readFishPreferenceEntries: async (prefix: string, filter = (_: unknown) => true) =>
    [...preferences].filter(([key, value]) => key.startsWith(prefix) && filter(value)).map(([key, value]) => [key.slice(prefix.length), value]),
  updateFishPreference: async (key: string, merge: (previous: unknown) => unknown) => {
    const next = merge(preferences.get(key)); preferences.set(key, structuredClone(next)); return next;
  },
  writeFishPreference: async (key: string, value: unknown) => { preferences.set(key, structuredClone(value)); },
  writeFishPreferences: async (entries: [string, unknown][]) => {
    for (const [key, value] of entries) preferences.set(key, structuredClone(value));
  },
}));
vi.mock('@/lib/fish/instantMinuteStream', () => ({ watchInstantMinuteStreams: () => () => undefined }));
vi.mock('../useFish', () => ({ whenPageTradingIdle:(s:AbortSignal,run:(s:AbortSignal)=>unknown)=>traffic.active?Promise.reject(new DOMException("交易优先","AbortError")):run(s), readPageScreenedCda: vi.fn(), readPageInstantCampaignCandles: vi.fn(), markPageInstantPosition: vi.fn(), readPageInstantMonitor: vi.fn() }));
vi.mock('@/lib/fish/preEntryPersistence', () => ({ readAutomaticPreEntryCheckpoint: vi.fn(), readAutomaticPreEntrySales: async () => [] }));
vi.mock('@/lib/fish/instantPositionQuote', () => ({ readInstantPositionQuote: vi.fn() }));
vi.mock('@/lib/fish/instantCampaignStore', () => ({
  publishInstantCampaigns: vi.fn(), saveInstantCampaignInput: vi.fn(async () => undefined),
}));
afterEach(() => { traffic.active=false;localStorage.clear(); preferences.clear(); vi.useRealTimers(); vi.resetAllMocks(); });

it('advances the restored paper admission after a live-priority interruption, records one mirror, and continues after remount',async()=>{
  const owner='ake-restored', baseAt=1796995320000, bar={openTime:1796997180000,open:.0006151,high:.0006232};
  const now=bar.openTime+180_000;
  vi.useFakeTimers({now});
  const trade={symbol:'AKEUSDT',at:1796994919663,price:.0006041,tradeId:'303018599'};
  const evidence:PaperAdmissionEvidence={version:'paper-recovery-v3',state:'eligible',trade,capturedAt:1796994907477,
    confirmedAt:1796994919289,signalAt:1796994900000,through:1796994900000};
  const sample={id:'ake-sample',source:{id:'ake-signal',symbol:trade.symbol,timeMs:evidence.signalAt,timeLabel:'',fallbackZone:''},
    readings:{},groups:[],enteredAt:null,basis:'signal' as const,importedAt:trade.at};
  const record:PreEntryRecord={id:'pre-entry-auto-AKEUSDT%401796994900000:0:instant-direct',roundId:'r',sample,
    status:'unmatched',startTime:evidence.signalAt,cursor:evidence.through,readings:[],updatedAt:1796994945144,paperAdmission:evidence};
  const monitor={version:INSTANT_TEMPLATE_MONITOR,templateId:'ake',name:'D',
    plan:freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]),
      mirrorTakeProfit:{enabled:true,gainPct:2.5,sellPct:58.3}})};
  const round:PreEntryRound={id:'r',state:'complete',instantTrading:true,filters:[],hours:1,
    startedAt:evidence.signalAt,updatedAt:record.updatedAt,instantMonitor:monitor};
  const virtual=paperRecord(record,evidence);
  const key=SCREENED_POSITION_KEY+owner+':'+encodeURIComponent(virtual.id);
  const order=prepareFixedPaperMirror({id:'fish-instant-1e6z31jb36kmr:tp',symbol:trade.symbol,effectiveAt:record.updatedAt,
    entry:trade.price,initial:829040.8926005628,gainPct:2.5,sellPct:58.3})!;
  const base:QualityResult={key:'ake',sampleId:sample.id,groupId:monitor.plan.id,evaluatedAt:baseAt,
    status:'open',entryTime:evidence.signalAt,endTime:baseAt,entryPrice:trade.price,endPrice:.000604,
    paperRecovery:{version:'paper-recovery-v3',trade,order}};
  preferences.set(key,{after:baseAt,monitorResult:base});
  vi.mocked(readPageInstantMonitor).mockImplementation(async(_sample,_monitor,_buy,through,_signal,prior)=>{
    let mirrorFill=prior?.mirrorFill;
    if(!mirrorFill && through>bar.openTime){
      const result=estimatePaperMirror(order,bar,false,order.initial)!;
      mirrorFill={...result,at:bar.openTime,gainPct:2.5};
    }
    return {...base,evaluatedAt:through,endTime:through,mirrorFill};
  });
  const audit={current:{enabled:false,busy:true}};
  const library:PreEntryLibrary={version:1,rounds:[round],records:[record]};
  const mount=()=>renderHook(()=>useFishCdaTracking(owner,library,true,{config:{enabled:false,emails:[]}} as never,true,audit));
  traffic.active=true;
  let view=mount();
  try{
    await act(()=>vi.advanceTimersByTimeAsync(5500));
    expect(readPageInstantMonitor).not.toHaveBeenCalled();
    expect(view.result.current.admitted).toHaveLength(1);
    traffic.active=false;
    await act(()=>vi.advanceTimersByTimeAsync(6000));
    const saved=view.result.current.monitorResults?.get(virtual.id);
    expect(saved?.mirrorFill).toMatchObject({at:bar.openTime,price:.0006192025,fraction:.583});
    expect(saved!.endTime).toBeGreaterThan(bar.openTime);
    expect(publishInstantCampaigns).toHaveBeenCalledTimes(1);
    view.unmount();
    view=mount();
    await act(()=>vi.advanceTimersByTimeAsync(120_000));
    const restored=view.result.current.monitorResults?.get(virtual.id);
    expect(restored?.mirrorFill).toEqual(saved?.mirrorFill);
    expect(restored!.endTime).toBeGreaterThan(saved!.endTime!);
    expect(publishInstantCampaigns).toHaveBeenCalledTimes(1);
    expect(saveInstantCampaignInput).not.toHaveBeenCalled();
  }finally{view.unmount();}
});

it('keeps the market timeout visible until the idle audit saves the missing minute', async () => {
  const owner = 'timeout-audit', start = Date.UTC(2026,10,16,10), target = start + 120_000;
  vi.useFakeTimers({now:target+2000});
  const monitor = {version:INSTANT_TEMPLATE_MONITOR, templateId:'fixture', name:'fixture',
    plan:freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]))};
  const sample = {id:'sample',source:{id:'signal',symbol:'NIGHTUSDT',timeMs:start,timeLabel:'',fallbackZone:''},
    readings:{},groups:[],basis:'signal' as const,importedAt:start,enteredAt:start};
  const record:PreEntryRecord = {id:'position', roundId:'round',status:'matched',matchedAt:start,updatedAt:start,
    startTime:start,cursor:start,readings:[],sample};
  const round:PreEntryRound = {id:'round',startedAt:start,updatedAt:start,hours:1,state:'complete',automatic:true,filters:[],instantMonitor:monitor};
  const library:PreEntryLibrary = {version:1,records:[record],rounds:[round]};
  const base:QualityResult = {key:'base',sampleId:sample.id,groupId:monitor.plan.id,evaluatedAt:start,status:'open',
    entryTime:start,endTime:target-60_000,entryPrice:100,endPrice:100};
  const key=SCREENED_POSITION_KEY+owner+':'+record.id;
  preferences.set(key,{after:base.endTime,monitorResult:base});
  const timeout='行情超时，等待自动恢复';
  vi.mocked(readPageInstantMonitor).mockRejectedValue(Error(timeout));
  const native=vi.fn(async()=>({result:{...base,endTime:target}}));
  const audit={current:{enabled:true,busy:true,native}};
  const notify={config:{enabled:false,emails:[]}} as never;
  const view=renderHook(()=>useFishCdaTracking(owner,library,true,notify,true,audit));
  try {
    await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
    expect(view.result.current.error).toContain(timeout);
    expect(preferences.get(key)).toMatchObject({after:target-60_000});
    audit.current.busy=false;
    await act(async()=>{await vi.advanceTimersByTimeAsync(6000);});
    expect(native).toHaveBeenCalled();
    expect(preferences.get(key)).toMatchObject({after:target});
    expect(view.result.current.error).toBe('');
  } finally {view.unmount();}
});

it('stores the switch for one screened fish, reads it after reload, and only evaluates the new template from its boundary', async () => {
  const minute = 60_000, start = Date.UTC(2026, 10, 16, 10), owner = 'fixture-switch';
  vi.useFakeTimers({ now: start + 2 * minute + 1000 });
  const makeMonitor = (id: string, threshold: number) => ({ version: INSTANT_TEMPLATE_MONITOR, templateId: id, name: id,
    plan: freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', threshold, [])) });
  const monitor = makeMonitor('original', 5), target = makeMonitor('selected', 3);
  const source = { id: 'TEST', symbol: 'TESTUSDT', timeMs: start, timeLabel: '', fallbackZone: '' };
  const sample = { id: 's', source, basis: 'signal' as const, groups: [], enteredAt: start, importedAt: start };
  const record: PreEntryRecord = { id: 'fish', roundId: 'round', matchedAt: start, updatedAt: start, status: 'matched',
    startTime: start, cursor: start, readings: [], sample };
  const round: PreEntryRound = { id: record.roundId, startedAt: start, updatedAt: start, hours: 1, state: 'complete', automatic: true, filters: [], instantMonitor: monitor };
  const library: PreEntryLibrary = { version: 1, records: [record], rounds: [round] };
  const base: QualityResult = { key: qualityResultKey(sample, monitor.plan, 0), sampleId: sample.id, groupId: monitor.plan.id,
    evaluatedAt: Date.now(), status: 'open', entryTime: start, endTime: start + 2 * minute, entryPrice: 100, endPrice: 101 };
  const key = SCREENED_POSITION_KEY + owner + ':' + record.id;
  preferences.set(key, { after: base.endTime, monitorResult: base });
  vi.mocked(readPageInstantMonitor).mockImplementation(async (_sample, _monitor, _entry, through, _signal, prior) => ({ ...prior!, endTime: through }));
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_name: string, _options: unknown, perform: (lock: object) => unknown) => perform({}) } });
  const notify = { config: { enabled: false, emails: [] } } as never;
  const mount = () => renderHook(() => useFishCdaTracking(owner, library, true, notify, true));
  let view = mount();
  try {
    await act(async () => {});
    await act(() => view.result.current.switchMonitor!(record.id, target, 0));
    const effectiveAt = start + 3 * minute;
    expect(preferences.get(instantManualCheckpointKey(key))).toMatchObject({ alert: { at: Date.now() }, delivered: true });
    expect(preferences.get(instantMonitorCheckpointKey(key))).toMatchObject({ after: effectiveAt, monitorResult: { entryPrice: 100,
      instantMonitorSwitches: [{ from: monitor, to: target, effectiveAt }] } });
    expect(view.result.current.alerts.size).toBe(0);
    view.unmount();
    view = mount();
    await act(async () => {});
    await act(() => vi.advanceTimersByTimeAsync(2 * minute + 2000));
    expect(readPageInstantMonitor).toHaveBeenLastCalledWith({...sample,mirrorLiveAt:expect.any(Number)}, target, start, start + 4 * minute, expect.any(AbortSignal),
      expect.objectContaining({ endTime: effectiveAt }), undefined, undefined);
    expect(preferences.get(instantMonitorCheckpointKey(key))).toMatchObject({ after: start + 4 * minute });
    expect(round.instantMonitor).toEqual(monitor);
  } finally {
    view.unmount();
    if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
    else Reflect.deleteProperty(navigator, 'locks');
  }
});

it('settles a restored clock exit at the minute opening price and keeps the original notification receipt', async () => {
  const minute = 60_000, deadline = Date.UTC(2026, 10, 27, 10, 5), start = deadline - 60 * minute;
  vi.useFakeTimers({ now: deadline });
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'clock', name: 'clock',
    plan: freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, [])) };
  const sample = { id: 'Y', source: { id: 'Y', symbol: 'YBUSDT', timeMs: start, timeLabel: '', fallbackZone: '' },
    basis: 'signal' as const, groups: [], enteredAt: start, importedAt: start };
  const record: PreEntryRecord = { id: 'y-clock', roundId: 'round', matchedAt: start, updatedAt: start, status: 'matched',
    startTime: start, cursor: start, readings: [], sample };
  const round: PreEntryRound = { id: record.roundId, state: 'complete', automatic: true, instantMonitor: monitor,
    startedAt: start, updatedAt: start, hours: 1, filters: [] };
  const pending: QualityResult = { key: sample.id, sampleId: sample.id, groupId: monitor.plan.id, status: 'open',
    entryTime: start, entryPrice: 0.0601, endTime: deadline, endPrice: 0.05947, evaluatedAt: deadline,
    pendingExit: { at: deadline, reading: -1.13, atOpen: true, cause: { id: 'loss', label: 'loss', kind: 'mirror-loss-review',
      direction: '>=', threshold: 1, mirrorDeadlineVersion: 'holding-mirror-pnl-threshold-v6' } } };
  const key = SCREENED_POSITION_KEY + 'clock:' + record.id;
  preferences.set(key, { after: deadline, monitorResult: pending, delivered: true, sent: ['a@example.test'],
    alert: { at: deadline, closePrice: pending.endPrice, observedAt: deadline + 27,
      evidence: { version: INSTANT_TEMPLATE_MONITOR, reason: 'template', detail: 'pending' } } });
  vi.mocked(readPageInstantMonitor).mockResolvedValue({ ...pending, status: 'closed', pendingExit: undefined, endPrice: 0.05943, pnl: -0.61 });
  const library: PreEntryLibrary = { version: 1, records: [record], rounds: [round] };
  const notify = { config: { enabled: false, emails: [] } } as never;
  const view = renderHook(() => useFishCdaTracking('clock', library, true, notify, true));
  try {
    await act(async () => {});
    expect(saveInstantCampaignInput).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(minute + 2000));
    expect(saveInstantCampaignInput).toHaveBeenCalledTimes(1);
    expect(saveInstantCampaignInput).toHaveBeenCalledWith('clock', expect.objectContaining({
      sell: expect.objectContaining({ at: deadline, observedAt: deadline + 27, closePrice: 0.05943 }),
      monitorResult: expect.objectContaining({ status: 'closed' }) }));
    expect(preferences.get(key)).toMatchObject({ delivered: true, sent: ['a@example.test'] });
    await act(() => vi.advanceTimersByTimeAsync(minute));
    expect(readPageInstantMonitor).toHaveBeenCalledTimes(1);
  } finally { view.unmount(); }
});

it.each([false,true])('simulated overdue close yields to new signals and settles one paper receipt (native=%s)',async(native)=>{
  const start=Date.UTC(2026,10,27,10), minute=60000, owner='paper-test';
  vi.useFakeTimers({now:start+10*minute});
  const monitor={version:INSTANT_TEMPLATE_MONITOR,templateId:'m',name:'m',plan:freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]))};
  const sample={id:'S',source:{id:'S',symbol:'YBUSDT',timeMs:start,timeLabel:'',fallbackZone:''},basis:'signal' as const,groups:[],enteredAt:start,importedAt:start};
  const record:PreEntryRecord={id:'paper-1',roundId:'r',matchedAt:start,updatedAt:start,status:'matched',startTime:start,cursor:start,readings:[],sample};
  const round:PreEntryRound={id:'r',state:'complete',automatic:true,instantMonitor:monitor,startedAt:start,updatedAt:start,hours:1,filters:[]};
  const base:QualityResult={key:qualityResultKey(sample,monitor.plan,0),sampleId:sample.id,groupId:monitor.plan.id,status:'open',entryTime:start,entryPrice:10,endTime:start+minute,endPrice:10,evaluatedAt:start+minute,initialNotional:100};
  const storedKey=SCREENED_POSITION_KEY+owner+':'+record.id;
  preferences.set(storedKey,{after:base.endTime,monitorResult:base});
  const triggerAt=start+2*minute, nativeAt=start+5*minute;
  vi.mocked(readPageInstantMonitor).mockResolvedValue({...base,status:'closed',endTime:triggerAt,endPrice:12});
  vi.mocked(readInstantPositionQuote).mockImplementation(async()=>({at:Date.now(),price:8,kind:'mark'}));
  const sync=vi.fn(async()=>({result:{...base,status:'closed' as const,endTime:nativeAt,endPrice:8,pnl:-20,remainingQuantity:0,simulatedExitAudit:{triggerAt,observedAt:nativeAt,quoteAt:nativeAt}}}));
  traffic.active=true;
  const control={current:{enabled:true,busy:true,native:native?sync:undefined}};
  const library:PreEntryLibrary={version:1,rounds:[round],records:[record]};
  const view=renderHook(()=>useFishCdaTracking(owner,library,true,{config:{enabled:false,emails:[]}} as never,true,control));
  try {
    await act(()=>vi.advanceTimersByTimeAsync(6000));
    expect(saveInstantCampaignInput).not.toHaveBeenCalled();
    traffic.active=false;
    control.current.busy=false;
    await act(()=>vi.advanceTimersByTimeAsync(15000));
    expect(saveInstantCampaignInput,view.result.current.simulatedAudit).toHaveBeenCalledTimes(1);
    expect((preferences.get(storedKey) as {alert:ScreenedCdaTrigger}).alert.evidence).toBeUndefined();
    expect(preferences.get('instant-simulated-exit-v1:'+storedKey)).toMatchObject({monitorResult:{status:'closed',pnl:-20,endPrice:8,simulatedExitAudit:{triggerAt}}});
    expect(usdtFollowCampaigns(view.result.current)).toEqual([]);
    if(native) expect(readPageInstantMonitor).not.toHaveBeenCalled();
    else expect(vi.mocked(readPageInstantMonitor).mock.calls[0][0].exitAudit).toBe(true);
  } finally {view.unmount();}
});

it('starts all due template batches on the minute boundary without waiting for the polling interval', async () => {
  const minute = 60_000, at = Date.UTC(2026, 10, 26, 15, 35);
  const start = at - minute;
  vi.useFakeTimers({ now: at - 125 });
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'test', name: 'test',
    plan: freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, [])) };
  const rows = Array.from({ length: 4 }, (_, index): PreEntryRecord => {
    const id = 'fish' + index;
    return { id, roundId: 'round', status: 'matched', updatedAt: start, matchedAt: start,
      startTime: start, cursor: start, readings: [], sample: { id, groups: [], enteredAt: start, basis: 'signal',
        source: { id, symbol: 'SEIUSDT', timeMs: start, timeLabel: '', fallbackZone: '' }, importedAt: start } };
  });
  const library: PreEntryLibrary = { version: 1, records: rows, rounds: [{ id: 'round', state: 'complete',
    automatic: true, instantMonitor: monitor, startedAt: start, updatedAt: start, hours: 1, filters: [] }] };
  for (const record of rows) preferences.set(SCREENED_POSITION_KEY + 'wake:' + record.id, { after: start });
  const observed: number[] = [];
  let firstOpen = false;
  vi.mocked(readPageInstantMonitor).mockImplementation(async (sample, _monitor, _at, through) => {
    observed.push(Date.now());
    const preview = sample.id === 'fish0' ? { at: through, round: 1, line: 100,
      ...(firstOpen ? { price: 101, quantity: 2 } : {}), detail: '开盘核算' } : undefined;
    return { key: sample.id, sampleId: sample.id, groupId: '', status: 'open', evaluatedAt: through, endTime: through,
      openingAdditionPreview: preview };
  });
  const notify = { config: { enabled: false, emails: [] } } as never;
  const view = renderHook(() => useFishCdaTracking('wake', library, true, notify, true));
  try {
    await act(async () => {});
    await act(() => vi.advanceTimersByTimeAsync(124));
    expect(observed).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(observed).toEqual(rows.map(() => at));
    firstOpen = true;
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(observed).toHaveLength(5);
    const stored = view.result.current.monitorResults?.get('fish0');
    expect(stored?.openingAdditionPreview?.quantity).toBe(2);
    expect(stored?.additionFills).toBeUndefined();
  } finally { view.unmount(); }
});

it('checks a fresh opening immediately with the last closed minute before catching up older positions', async () => {
  const minute=60_000, minuteEnd=Date.UTC(2026,10,26,15,35), now=minuteEnd+11000;
  vi.useFakeTimers({now});
  const monitor={version:INSTANT_TEMPLATE_MONITOR, templateId:'entry',name:'entry',
    plan:freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]))};
  const records:PreEntryRecord[]=['old','fresh'].map(id=>{
    const time=id==='fresh'?now:minuteEnd-4*minute;
    return {id,roundId:id,matchedAt:time,status:'matched',updatedAt:time,startTime:time,cursor:time,readings:[],
      sample:{id,groups:[],enteredAt:time,importedAt:time,basis:'signal',source:{id,symbol:'OPUSDT',timeMs:time,timeLabel:'',fallbackZone:'',
        ...(id==='fresh'?{instantCapture:{at:now,page:'test'}}:{})}}};
  });
  const rounds:PreEntryRound[]=records.map(r=>({id:r.id,instantTrading:true,startedAt:r.updatedAt,updatedAt:r.updatedAt,
    state:'complete',filters:[],hours:1,instantMonitor:monitor, ...(r.id==='fresh'?{liveCapturedAt:now}:{})}));
  for (const r of records) preferences.set(SCREENED_POSITION_KEY+'priority:'+r.id,{after:Math.floor(r.updatedAt/minute)*minute});
  const calls:string[]=[];
  vi.mocked(readPageInstantMonitor).mockImplementation(async (sample,_settings,_buyAt,through)=>{
    calls.push(sample.id);
    expect(through).toBe(minuteEnd);
    return {key:sample.id,sampleId:sample.id,groupId:monitor.plan.id,status:'open',evaluatedAt:through,endTime:through};
  });
  const view=renderHook(()=>useFishCdaTracking('priority',{version:1,records,rounds},true,{config:{enabled:false,emails:[]}} as never,true));
  try {
    await act(async()=>{});
    expect(calls).toEqual(['fresh','old']);
    expect(view.result.current.monitorResults?.get('fresh')?.entryStopPreparedAt).toBe(now);
  } finally { view.unmount(); }
});

it('watches newly admitted automatic fish after enabling, survives reload and retries only unsent mail', async () => {
  const T=Date.UTC(2026,10,12), M=60000;
  vi.useFakeTimers({now:T+M});
  const make = (id:string, updatedAt:number, automatic:boolean) => {
    const source = {id,symbol:id,timeMs:T,timeLabel:'',fallbackZone:''};
    const record:PreEntryRecord = {id,roundId:id,status:'matched',updatedAt,matchedAt:T+2*M,
      startTime:T,cursor:T+2*M,readings:[],sample:{id,source,basis:'signal',groups:[],enteredAt:T,importedAt:T}};
    const round:PreEntryRound = {id,startedAt:T,updatedAt,hours:48,state:'complete',automatic,filters:[]};
    return {record,round};
  };
  const records = [make('OLD',T,true),make('MANUAL',T+2*M,false),make('NEW',T+2*M,true)];
  const library:PreEntryLibrary = {version:1,records:records.map(x=>x.record),rounds:records.map(x=>x.round)};
  const sendCdaAlert = vi.fn(async (_r:PreEntryRecord,_s:PreEntryRound,_trigger:ScreenedCdaTrigger,emails:string[], options:{onRecipient:(value:string)=>void|Promise<void>}) => {
    await options.onRecipient(emails[0]);
    return emails.length===1;
  });
  const notify = {config:{enabled:true,emails:['a@example.test','b@example.test'],serviceId:'service_test',templateId:'template_test',publicKey:'test'},sendCdaAlert};
  vi.mocked(readAutomaticPreEntryCheckpoint).mockImplementation(async (_owner, id) => {
    const source = records.find(x=>x.round.id===id)!;
    return {version:1,records:[source.record],rounds:[source.round]};
  });
  vi.mocked(readPageScreenedCda).mockImplementation(async (tasks,_snapshot,through,_signal,onRead) => {
    for(const {id} of tasks) await onRead(id,{through,trigger:{at:through,value:-11.75}});
  });
  const mount = () => renderHook(() => useFishCdaTracking('fixture-cda',library,true,notify as never));
  let view=mount();
  expect(view.result.current.enabled).toBe(false);
  await act(async () => {});
  const originalSet = Storage.prototype.setItem;
  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (key.startsWith('veil.fish-cda-tracking')) throw new DOMException('storage full', 'QuotaExceededError');
    originalSet.call(this, key, value);
  });
  await act(() => view.result.current.setEnabled(true));
  expect(quota).not.toHaveBeenCalled();
  quota.mockRestore();
  expect(view.result.current.active).toBe(1);
  await act(()=>vi.advanceTimersByTimeAsync(4*M-1));
  expect(readPageScreenedCda).not.toHaveBeenCalled();
  await act(()=>vi.advanceTimersByTimeAsync(2001));
  expect(vi.mocked(readPageScreenedCda).mock.calls[0][0].map(task=>task.id)).toEqual(['NEW']);
  expect(sendCdaAlert.mock.calls[0].slice(2,4)).toEqual([expect.objectContaining({at:T+5*M,value:-11.75}),['a@example.test','b@example.test']]);
  expect(view.result.current.alerts.get('NEW')).toEqual({at:T+5*M,value:-11.75,observedAt:T+5*M+2000});
  view.unmount();view=mount();
  await act(()=>vi.advanceTimersByTimeAsync(9000));
  expect(sendCdaAlert.mock.calls[1].slice(2,4)).toEqual([expect.objectContaining({at:T+5*M,value:-11.75}),['b@example.test']]);
  expect(view.result.current.awaitingMail).toBe(0);
  await act(()=>vi.advanceTimersByTimeAsync(12*M));
  expect(readPageScreenedCda).toHaveBeenCalledOnce();
  expect(sendCdaAlert).toHaveBeenCalledTimes(2);
  await act(() => view.result.current.setEnabled(false));
  view.unmount();view=mount();
  await act(async () => {});
  expect(view.result.current.enabled).toBe(false);
  expect(view.result.current.alerts.get('NEW')).toEqual({at:T+5*M,value:-11.75,observedAt:T+5*M+2000});
  expect(view.result.current.alerts.size).toBe(1);
});

it('gives a confirmed manual action priority over an unpublished automatic exit and recovers protective orders', async () => {
  const minute = 60_000, buyAt = Date.UTC(2026, 10, 14, 1, 30);
  vi.useFakeTimers({ now: buyAt + minute + 1000 });
  const source = { id: 'TEST', symbol: 'TESTUSDT', timeMs: buyAt, timeLabel: '', fallbackZone: '' };
  const record: PreEntryRecord = { id: 'fish', roundId: 'round', matchedAt: buyAt, updatedAt: buyAt, status: 'matched',
    startTime: buyAt, cursor: buyAt, readings: [], sample: { id: 's', source, basis: 'signal', groups: [], enteredAt: buyAt, importedAt: buyAt } };
  const round: PreEntryRound = { id: record.roundId, startedAt: buyAt, updatedAt: buyAt, hours: 1, state: 'complete', automatic: true, filters: [] };
  const library: PreEntryLibrary = { version: 1, records: [record], rounds: [round] };
  const position = { ...instantPositionInput(record, round)!, entryPrice: 100, marginUsdt: 40, leverage: 5 };
  const notify = { config: { enabled: false, emails: [] } } as never;
  let finishAuto: (() => void) | undefined;
  vi.mocked(readAutomaticPreEntryCheckpoint).mockResolvedValue(library);
  vi.mocked(readPageScreenedCda).mockImplementation(async (_tasks, _snapshot, through, _signal, onResult) => {
    await new Promise<void>(resolve => { finishAuto = resolve; });
    await onResult(record.id, { through, trigger: { at: buyAt + 5 * minute, value: -11.75 } });
  });
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  let held = false;
  let previous = Promise.resolve();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (
      _name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: object | null) => Promise<void>,
    ) => {
      if (options.ifAvailable && held) return callback(null);
      held = true;
      const work = previous.then(() => callback({}));
      previous = work.catch(() => undefined);
      try { await work; } finally { held = false; }
    },
  } });
  try {
    const mount = () => renderHook(() => useFishCdaTracking('manual-fixture', library, true, notify, true));
    let view = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(finishAuto).toBeTypeOf('function');
    vi.mocked(readInstantPositionQuote).mockImplementation(async () => ({ at: Date.now(), price: 100, kind: 'mark' }));
    vi.mocked(markPageInstantPosition).mockImplementation(async () => ({ at: Date.now(), price: 100 }));
    await act(async () => {
      const user = view.result.current.managePosition!(position, { kind: 'protect', levels: { tp: 110, sl: 95, percentage: 50 } });
      finishAuto!();
      await user;
    });
    expect(view.result.current.alerts.size).toBe(0);
    expect(saveInstantCampaignInput).not.toHaveBeenCalled();
    expect(view.result.current.manualPositions?.get(record.id)?.orders).toEqual({ tp: 110, sl: 95, percentage: 50 });
    view.unmount();
    // A manual takeover retains the last automatic snapshot, even after a full sale.
    const manualKey = instantManualCheckpointKey(SCREENED_POSITION_KEY + 'manual-fixture:' + encodeURIComponent(record.id));
    preferences.set(manualKey, { ...preferences.get(manualKey) as object, monitorResult: {
      status: 'open', entryTime: buyAt, entryPrice: 100, evaluatedAt: buyAt, endTime: buyAt, endPrice: 100,
    } });
    view = mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.result.current.manualPositions?.get(record.id)?.orders).toEqual({ tp: 110, sl: 95, percentage: 50 });
    vi.mocked(readPageInstantCampaignCandles).mockImplementation(async (_source, _interval, from, through) =>
      Array.from({ length: (through - from) / minute }, (_, index) => ({
        openTime: from + index * minute, open: 100, high: 111, low: 98, close: 111, volume: 1, takerBuyVolume: null,
      })));
    await act(() => vi.advanceTimersByTimeAsync(minute + 2000));
    const partial = view.result.current.manualPositions?.get(record.id);
    expect(partial?.orders).toEqual({ tp: null, sl: 95, percentage: 50 });
    expect(partial?.fills).toHaveLength(1);
    expect(partial?.fills[0]).toMatchObject({ reason: 'take-profit', fraction: .5, price: 111 });
    expect(view.result.current.watchdogRows).toContainEqual(expect.objectContaining({ id: record.id, open: true }));
    expect(publishInstantCampaigns).toHaveBeenCalledExactlyOnceWith('manual-fixture');
    expect(saveInstantCampaignInput).not.toHaveBeenCalled();
    await act(() => view.result.current.managePosition!(position, { kind: 'close', fraction: 1 }));
    expect(view.result.current.alerts.get(record.id)?.manual?.fills.map(fill => fill.reason)).toEqual(['take-profit', 'manual']);
    expect(view.result.current.monitorResults?.get(record.id)?.status).toBe('open');
    expect(view.result.current.watchdogRows).toContainEqual(expect.objectContaining({ id: record.id, open: false }));
    expect(readPageScreenedCda).toHaveBeenCalledTimes(1);
    expect(saveInstantCampaignInput).toHaveBeenCalledTimes(1);
    view.unmount();
  } finally {
    if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
    else Reflect.deleteProperty(navigator, 'locks');
  }
});

it('starts live-only opening while an earlier paper scan is blocked', async () => {
  const minute=60_000, minuteEnd=Date.UTC(2026,10,26,15,35), now=minuteEnd+11000;
  vi.useFakeTimers({now});
  const monitor={version:INSTANT_TEMPLATE_MONITOR, templateId:'entry',name:'entry',
    plan:freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]))};
  const records:PreEntryRecord[]=['old','fresh'].map(id=>{
    const time=id==='fresh'?now:minuteEnd-4*minute;
    return {id,roundId:id,matchedAt:time,status:'matched',updatedAt:time,startTime:time,cursor:time,readings:[],
      sample:{id,groups:[],enteredAt:time,importedAt:time,basis:'signal',source:{id,symbol:'OPUSDT',timeMs:time,timeLabel:'',fallbackZone:'',
        ...(id==='fresh'?{instantCapture:{at:now,page:'test'}}:{})}}};
  });
  const rounds:PreEntryRound[]=records.map(r=>({id:r.id,instantTrading:true,startedAt:r.updatedAt,updatedAt:r.updatedAt,
    state:'complete',filters:[],hours:1,instantMonitor:monitor, ...(r.id==='fresh'?{liveCapturedAt:now}:{})}));
  for (const r of records) preferences.set(SCREENED_POSITION_KEY+'priority:'+r.id,{after:Math.floor(r.updatedAt/minute)*minute});
  records[1].liveOnlyMatchedAt=now;
  let release!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve});
  const calls:string[]=[];
  vi.mocked(readPageInstantMonitor).mockImplementation(async (sample,_settings,_buyAt,through)=>{
    calls.push(sample.id); if(sample.id==='old') await blocked;
    expect(through).toBe(minuteEnd);
    return {key:sample.id,sampleId:sample.id,groupId:monitor.plan.id,status:'open',evaluatedAt:through,endTime:through};
  });
  const old=records.slice(0,1);
  const view=renderHook((count:number)=>useFishCdaTracking('priority',{version:1,records:count===1?old:records,rounds},true,{config:{enabled:false,emails:[]}} as never,true),{initialProps:1});
  try {
    await act(async()=>{});
    expect(calls).toEqual(['old']);
    view.rerender(2);
    await act(async()=>{});
    expect(calls).toEqual(['old','fresh']);
    expect(view.result.current.monitorResults?.get('fresh')?.entryStopPreparedAt).toBe(now);
  } finally { release(); view.unmount(); }
});
