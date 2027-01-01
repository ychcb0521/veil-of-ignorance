import { DEFAULT_ADAPTIVE_MARGIN, FISH_INSTANT_POSITION_V2_KEY } from '@/lib/fish/instantPositionSettings';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { createInstantBalanceCalibration } from '@/lib/fish/instantBalanceCalibration';
import * as campaigns from '@/lib/fish/instantCampaignStore';
import * as checkpoints from '@/lib/fish/preEntryPersistence';
vi.mock('../useFishAccountSettings', async original => ({...await original<typeof import('../useFishAccountSettings')>(), ensureCaptureBlacklistReady:vi.fn(async () => {})}));
import * as admissions from '@/lib/fish/instantAdmission';
import {collectFishQuality,qualityEntryIdentity} from '@/lib/fish/quality';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRE_ENTRY_CONDITIONS_VERSION } from '@/lib/fish/preEntryConditions';
import { usePreEntryMonitor } from '../usePreEntryMonitor';
import { emptyPreEntryLibrary, PRE_ENTRY_INTRABAR_VERSION, PRE_ENTRY_ZERO_TRADE_VERSION } from '@/lib/fish/preEntryMonitor';
import { importQualityLibrary, newQualityStudy, qualityComparisonRows, type QualityRunOptions } from '@/lib/fish/quality';
import { definitionKey } from '@/lib/deepDig/features';
import { emptyPreEntryThreeStage, PRE_ENTRY_THREE_STAGE_V5, PRE_ENTRY_THREE_STAGE_VERSION } from '@/lib/fish/preEntryThreeStage';
import { freezeQualityPlan } from '@/lib/fish/qualityPlanVersions';

const storage = vi.hoisted(() => ({ draftLoad:vi.fn(), draftSave:vi.fn(), load: vi.fn(), save: vi.fn(), clear: vi.fn(), v5Load: vi.fn(), v5Save: vi.fn(), v4Load: vi.fn(), v4Save: vi.fn(), v2Load: vi.fn(), v2Save: vi.fn(), v1Load: vi.fn(), v1Save: vi.fn(), v3Load: vi.fn(), v3Save: vi.fn() }));
vi.mock('@/lib/fish/preEntryMonitorStore', () => ({ loadPreEntryLibrary: storage.v1Load, savePreEntryLibrary: storage.v1Save }));
vi.mock('@/lib/fish/preEntryMonitorV2Store', () => ({ loadPreEntryLibraryV2: storage.v2Load, savePreEntryLibraryV2: storage.v2Save }));
vi.mock('@/lib/fish/preEntryMonitorV3Store', () => ({ loadPreEntryLibraryV3: storage.v3Load, savePreEntryLibraryV3: storage.v3Save }));
vi.mock('@/lib/fish/preEntryMonitorV6Store', () => ({ loadPreEntryLibraryV6: storage.load, loadPreEntryWorkspaceDraft: storage.draftLoad, savePreEntryWorkspaceDraft:storage.draftSave, savePreEntryLibraryV6: storage.save, savePreEntryTableClears: storage.clear }));
vi.mock('@/lib/fish/preEntryMonitorV5Store', () => ({ loadPreEntryLibraryV5: storage.v5Load, savePreEntryLibraryV5: storage.v5Save }));
vi.mock('@/lib/fish/preEntryMonitorV4Store', () => ({ loadPreEntryLibraryV4: storage.v4Load, savePreEntryLibraryV4: storage.v4Save }));
const t = Date.UTC(2026, 2, 29, 5);
function study() {
  const s = importQualityLibrary(newQualityStudy(), [{ id: 's', symbol: 'TURING:TURING 1', timeMs: t, timeLabel: '', fallbackZone: '' }], t, 'turing');
  const def = { id: 'test', short: 'test', name: 'test', definition: '', formula: 'raw = C', scale: 1, unit: '', positive: '1', control: '0', interval: '5m' as const };
  return { ...s, independentFilters: true as const, selectedRowIds: qualityComparisonRows(s).map(r => r.id), buyFilters: [{ id: 'f', label: '买盘', enabled: true, metric: 'raw', direction: '>' as const, threshold: 100,
    snapshot: { featureId: def.id, featureShort: def.short, definitionKey: definitionKey(def), statistic: 'raw', interval: '5m' as const, scale: 1, direction: '>' as const, threshold: 100, cutoffMs: t, average: 0, cbi2: 0, startAverage: 0, previousAverage: 0 } }] };
}
beforeEach(() => { vi.clearAllMocks(); storage.load.mockImplementation(async () => emptyPreEntryLibrary()); storage.save.mockResolvedValue(undefined); storage.clear.mockResolvedValue(undefined); storage.v5Load.mockResolvedValue(emptyPreEntryLibrary()); storage.v4Load.mockResolvedValue(emptyPreEntryLibrary()); storage.v1Load.mockResolvedValue(emptyPreEntryLibrary()); storage.v2Load.mockResolvedValue(emptyPreEntryLibrary()); storage.v3Load.mockResolvedValue(emptyPreEntryLibrary()); });
it('freezes the alternative start time on the manual round and record without moving the source',async()=>{
 const run=vi.fn(async(_task:QualityRunOptions)=>{}),s=study(),at=t+3600000;
 const h=renderHook(()=>usePreEntryMonitor('manual-time-basis',true,run));
 await waitFor(()=>expect(h.result.current.ready).toBe(true));
 const sample=s.samples[0],key=qualityEntryIdentity(sample.source,sample.enteredAt);
 await act(()=>h.result.current.restart(s,2,async()=>({...s,screeningTime:{basis:'counterfactual',skipped:1,times:{[key]:{at,basis:'counterfactual'}}}})));
 expect(run).toHaveBeenCalledOnce();
 const job=run.mock.calls[0][0].preEntry!;
 expect(job.round).toMatchObject({hours:2,timeBasis:'counterfactual',skippedTimeRows:1});
 expect(job.records[0]).toMatchObject({startTime:at,cursor:at,sample:{enteredAt:t,source:{timeMs:t}}});
});
it('persists a table-only clear without deleting history or frozen settings, and retains results when saving fails',async()=>{
 const input=study(),sample=qualityComparisonRows(input)[0],saved={...emptyPreEntryLibrary(),rounds:[{id:'r',state:'complete' as const,startedAt:t,updatedAt:t,filters:input.buyFilters,hours:1}],records:[{id:'record',roundId:'r',sample,status:'matched' as const,matchedAt:t+60000,startTime:t,cursor:t+60000,updatedAt:t+60000,readings:[{key:'f',value:101}]}]},before=structuredClone(saved);
 storage.load.mockResolvedValue(saved);const run=vi.fn(),h=renderHook(()=>usePreEntryMonitor('clear-owner',true,run));await waitFor(()=>expect(h.result.current.ready).toBe(true));
 storage.clear.mockRejectedValueOnce(Error('保存失败'));await act(()=>h.result.current.clearTableResults());expect(h.result.current.library.records[0].tableClearedAt).toBeUndefined();
 await act(()=>h.result.current.clearTableResults());const result=h.result.current.library.records[0];expect(result.tableClearedAt).toBeGreaterThan(before.records[0].updatedAt);expect(result.updatedAt).toBe(before.records[0].updatedAt);expect(result.readings).toEqual(before.records[0].readings);expect(result.sample).toEqual(before.records[0].sample);expect(result.status).toBe('matched');expect(result.matchedAt).toBe(t+60000);expect(h.result.current.library.rounds).toEqual(before.rounds);expect(run).not.toHaveBeenCalled();expect(storage.v4Save).not.toHaveBeenCalled();expect(storage.save).not.toHaveBeenCalled();expect(storage.clear).toHaveBeenLastCalledWith('clear-owner',{record:result.tableClearedAt});
});
it('stops the current screening task before clearing its final displayed observations',async()=>{
 const run=vi.fn(async(task:QualityRunOptions)=>{const record=task.preEntry!.records[0];task.preEntry!.onRecord({...record,status:'scanning',readings:[{key:'f',value:123}],updatedAt:Date.now()});await new Promise<void>(resolve=>task.signal.addEventListener('abort',()=>resolve(),{once:true}));});
 const h=renderHook(()=>usePreEntryMonitor('clear-running',true,run));await waitFor(()=>expect(h.result.current.ready).toBe(true));act(()=>{void h.result.current.start(study(),1);});await waitFor(()=>expect(run).toHaveBeenCalledOnce());await act(()=>h.result.current.clearTableResults());
 expect(h.result.current.running).toBe(false);expect(h.result.current.library.records[0].tableClearedAt).toBeGreaterThan(h.result.current.library.records[0].updatedAt);expect(h.result.current.library.records[0].readings[0].value).toBe(123);expect(h.result.current.library.rounds[0].state).toBe('paused');
});
it.each(['recovered', 'failed'] as const)('keeps instant screening independent of a %s historical restore', async outcome => {
  vi.stubGlobal('indexedDB', {});
  vi.spyOn(campaigns, 'readActiveInstantRecordIds').mockResolvedValue([]);
  vi.spyOn(checkpoints, 'readAutomaticPreEntryCheckpoint').mockResolvedValue(undefined);
  const reserve = vi.spyOn(admissions, 'reserveInstantAdmission').mockResolvedValue(false);
  const readBalance = vi.fn().mockResolvedValue('1234.56');
  const calibration = createInstantBalanceCalibration('priority', 'fixture', readBalance, () => {}, async () => {});
  await calibration.refresh();
  readBalance.mockImplementation(() => new Promise(() => {}));
  const matched = vi.fn();
  const input = study(), filter = input.buyFilters[0];
  const plan = freezeQualityPlan({ id: 'p', label: '买前', metric: filter.metric, snapshot: filter.snapshot,
    rule: { metric: filter.metric, direction: filter.direction, threshold: filter.threshold } });
  const settings = { plans: [plan], updatedAt: t, hours: 4 };
  const frozen = structuredClone(settings);
  const preview = { ...emptyPreEntryLibrary(), settings: { ...settings, hours: 876 } };
  let endArchive!: () => void, endScan!: () => void, task!: QualityRunOptions;
  storage.load.mockImplementation((_owner, show) => {
    show(preview);
    return new Promise((resolve, reject) => { endArchive = () => outcome === 'failed' ? reject(Error('分片版本不一致')) : resolve(emptyPreEntryLibrary()); });
  });
  const run = vi.fn(async (options: QualityRunOptions) => {
    task = options;
    await new Promise<void>(resolve => { endScan = resolve; });
  });
  localStorage.setItem('sim_priority_fish-capture-blacklist.v1', '[]');
  const view = renderHook(({browse}) => usePreEntryMonitor('priority', browse, run, true), {initialProps:{browse:false}});
  try {
    await waitFor(() => expect(view.result.current.instantReady).toBe(true));
    expect(storage.load).not.toHaveBeenCalled();
    await act(() => view.result.current.startAutomatic('interrupted', input, true, matched, settings, true));
    expect(run).not.toHaveBeenCalled();
    expect(view.result.current.missingCheckpoint).toBe('interrupted');
    const sample = qualityComparisonRows(input)[0];
    vi.mocked(checkpoints.readAutomaticPreEntryCheckpoint).mockResolvedValueOnce({version:1,
      rounds:[{id:'mismatched',instantTrading:true,startedAt:t,updatedAt:t,hours:4,state:'complete',plans:[plan],filters:[]}],
      records:[{id:'mismatched:0:p',roundId:'mismatched',status:'matched',matchedAt:t,startTime:t,cursor:t,
        updatedAt:t,readings:[],sample:{...sample,source:{...sample.source,symbol:'OTHERUSDT'}}}],
    });
    await act(() => view.result.current.startAutomatic('mismatched', input, true, matched, settings, true));
    expect(view.result.current.missingCheckpoint).toBe('mismatched');
    expect(run).not.toHaveBeenCalled();
    expect(matched).not.toHaveBeenCalled();
    let running!: Promise<void>;
    act(() => { running = view.result.current.startAutomatic('fresh', input, false, matched, settings, true, t); });
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(task.preEntry!.round).toMatchObject({ id:'fresh', hours:4, plans:frozen.plans, liveCapturedAt:t });
    view.rerender({browse:true});
    await waitFor(() => expect(view.result.current.library.settings?.hours).toBe(876));
    expect(view.result.current.automaticLibrary.settings).toBeUndefined();
    await act(() => view.result.current.start(input, 4));
    expect(run).toHaveBeenCalledOnce();
    await act(async () => endArchive());
    expect(view.result.current.ready).toBe(outcome === 'recovered');
    expect(task.signal.aborted).toBe(false);
    expect(view.result.current.automaticLibrary.rounds.find(r => r.id === 'fresh')?.state).toBe('running');
    act(() => task.preEntry!.onRecord({...task.preEntry!.records[0], status:'matched', matchedAt:t+60000, updatedAt:Date.now()+1}));
    endScan(); await act(() => running);
    expect(reserve).toHaveBeenCalledOnce();
    expect(readBalance).toHaveBeenCalledOnce();
    expect(reserve.mock.calls[0][2].instantPosition).toMatchObject({availableUsdt:1234.56, marginPct:5, leverage:5, balanceObservedAt:expect.any(Number)});
    expect(matched).not.toHaveBeenCalled();
    expect(view.result.current.automaticLibrary.records[0].status).toBe('unmatched');
    expect(settings).toEqual(frozen);
    expect(storage.save.mock.calls.every(([,value,immediate]) => immediate && !value.settings && value.rounds.every(r => r.id === 'fresh'))).toBe(true);
  } finally { calibration.dispose(); view.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});

describe('买前监测独立任务', () => {
  it('retains both frozen settings when switching versions and can run the old set again',async()=>{
    const f=study().buyFilters[0],oldPlan=freezeQualityPlan({id:'old',label:'原版资产',metric:f.metric,snapshot:f.snapshot,rule:{metric:f.metric,direction:f.direction,threshold:f.threshold}});
    const saved={updatedAt:1,plans:[oldPlan],hours:12},before=structuredClone(saved);
    storage.v4Load.mockResolvedValue({...emptyPreEntryLibrary(),settings:saved});
    const tasks:QualityRunOptions[]=[],{result}=renderHook(()=>usePreEntryMonitor('alice',true,async task=>{tasks.push(task);}));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    act(()=>result.current.configure([{id:'v5',label:'三阶副本',metric:f.metric,snapshot:f.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()}],0));
    const oldId=result.current.library.settingsHistory![0].id;
    expect(result.current.library.settingsHistory![0].plans).toEqual(before.plans);
    act(()=>result.current.useSavedSettings(oldId));
    expect(result.current.library.settings!.plans[0].frozenVersions).toEqual(oldPlan.frozenVersions);
    await act(()=>result.current.start(study(),12));
    expect(tasks[0].preEntry!.round.engine).toBe(PRE_ENTRY_CONDITIONS_VERSION);
    const newId=result.current.library.settingsHistory!.find(s=>s.plans[0].id==='v5')!.id;
    act(()=>result.current.useSavedSettings(newId));
    await act(()=>result.current.start(study(),0));
    expect(tasks[1].preEntry!.round.engine).toBe(PRE_ENTRY_THREE_STAGE_VERSION);
    expect(saved).toEqual(before);expect(storage.v4Save).not.toHaveBeenCalled();
  });
  it('runs v5 only for explicitly configured three-stage copies and writes no older library',async()=>{
    const run=vi.fn(async(_options:QualityRunOptions)=>undefined),{result}=renderHook(()=>usePreEntryMonitor('alice',true,run));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    const f=study().buyFilters[0],p={id:'v5',label:'三阶副本',metric:f.metric,snapshot:f.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()};
    act(()=>result.current.configure([p],0));
    await act(()=>result.current.start(study(),0));
    expect(run.mock.calls[0][0].preEntry.round.engine).toBe(PRE_ENTRY_THREE_STAGE_VERSION);
    expect(storage.save).toHaveBeenCalled();
    for(const save of [storage.v5Save,storage.v4Save,storage.v3Save,storage.v2Save,storage.v1Save])expect(save).not.toHaveBeenCalled();
  });
  it('protects saved v5 settings from a newer timestamp written by an older page',async()=>{
    const f=study().buyFilters[0],p={id:'v5',label:'三阶副本',metric:f.metric,snapshot:f.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()};
    storage.load.mockResolvedValue({...emptyPreEntryLibrary(),settings:{updatedAt:1,plans:[p],hours:3}});
    storage.v4Load.mockResolvedValue({...emptyPreEntryLibrary(),settings:{updatedAt:999,plans:[{...p,id:'old',preEntryThreeStage:undefined}],hours:999}});
    const {result}=renderHook(()=>usePreEntryMonitor('alice',true,vi.fn()));
    await waitFor(()=>expect(result.current.ready).toBe(true));
    expect(result.current.library.settings).toMatchObject({hours:3,plans:[{id:'v5'}]});
  });
  it('finishes a fully attempted round with data errors and retries only the frozen batch', async () => {
    const run = vi.fn(async (task: QualityRunOptions) => {
      const record = task.preEntry!.records[0];
      task.preEntry!.onRecord({ ...record, status: run.mock.calls.length === 1 ? 'error' : 'matched', detail: '历史不足', updatedAt: Date.now() });
      task.onProgress({ done: 0, total: 1, current: record.sample.source.symbol });
    });
    const { result } = renderHook(() => usePreEntryMonitor('alice', true, run));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.start(study(), 12));
    expect(result.current.library.rounds[0].state).toBe('complete');
    expect(result.current.progress).toMatchObject({ done: 1, total: 1 });
    expect(result.current.library.records[0].status).toBe('error');
    await act(() => result.current.resume(result.current.library.rounds[0].id, study()));
    expect(result.current.library.rounds).toHaveLength(1);
    expect(result.current.library.records[0].status).toBe('matched');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each(['error', 'queued'] as const)('recovers a legacy paused round containing a %s record', async status => {
    const input = study(), sample = qualityComparisonRows(input)[0];
    storage.load.mockResolvedValue({ ...emptyPreEntryLibrary(), rounds: [{ id: 'old', state: 'paused', startedAt: 1, updatedAt: 1, filters: [], hours: 0 }],
      records: [{ id: 'row', roundId: 'old', sample, status, startTime: t, cursor: t, readings: [], updatedAt: 1, detail: '历史不足' }] });
    const { result } = renderHook(() => usePreEntryMonitor('alice', true, vi.fn()));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.library.rounds[0].state).toBe(status === 'error' ? 'complete' : 'paused');
    expect(result.current.library.records[0]).toMatchObject({ status, detail: '历史不足' });
  });

  it('freezes selected rows and filters before starting and saves matches independently', async () => {
    let task!: QualityRunOptions, finish!: () => void;
    const run = vi.fn(async (options: QualityRunOptions) => { task = options; await new Promise<void>(resolve => { finish = resolve; }); });
    const { result } = renderHook(() => usePreEntryMonitor('alice', true, run));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const input = study(); let started!: Promise<void>;
    act(() => { started = result.current.start(input, 12); });
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    input.buyFilters[0].threshold = 999;
    expect(task.study.results).toEqual([]);expect(task.study.samples).toEqual([]);
    expect(task.study).not.toHaveProperty('campaignRuns');
    expect(task.preEntry!.round.filters[0].threshold).toBe(100);
    expect(task.preEntry!.records).toHaveLength(1);
    expect(task.preEntry!.round.engine).toBe(PRE_ENTRY_CONDITIONS_VERSION);
    expect(storage.save).toHaveBeenCalledWith('alice', expect.objectContaining({ rounds: [expect.objectContaining({ hours: 12 })] }));
    act(() => task.preEntry!.onRecord({ ...task.preEntry!.records[0], status: 'matched', matchedAt: t + 300000, updatedAt: Date.now() }));
    await act(async () => { finish(); await started; });
    expect(result.current.library.records[0].status).toBe('matched');
    expect(result.current.library.rounds[0].state).toBe('complete');
    expect(result.current.running).toBe(false);
  });
  it('ignores late results after switching accounts and cancels only its own task', async () => {
    let task!: QualityRunOptions, finish!: () => void;
    const run = async (options: QualityRunOptions) => { task = options; await new Promise<void>(resolve => { finish = resolve; }); };
    const { result, rerender } = renderHook(({ owner }) => usePreEntryMonitor(owner, true, run), { initialProps: { owner: 'alice' } });
    await waitFor(() => expect(result.current.ready).toBe(true));
    let started!: Promise<void>; act(() => { started = result.current.start(study(), 0); });
    await waitFor(() => expect(task).toBeDefined());
    rerender({ owner: 'bob' }); await waitFor(() => expect(result.current.ready).toBe(true));
    expect(task.signal.aborted).toBe(true);
    act(() => task.preEntry!.onRecord({ ...task.preEntry!.records[0], status: 'matched', matchedAt: t + 300000 }));
    await act(async () => { finish(); await started; });
    expect(result.current.library.records).toHaveLength(0);
    expect(storage.save.mock.calls.filter(([owner]) => owner === 'bob')).toHaveLength(0);
  });
  it('does not execute an unsaved round when local persistence fails', async () => {
    storage.save.mockRejectedValue(Error('磁盘写入失败'));
    const run = vi.fn(); const { result } = renderHook(() => usePreEntryMonitor('alice', true, run));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.start(study(), 0));
    expect(run).not.toHaveBeenCalled(); expect(result.current.error).toContain('磁盘写入失败');
    expect(result.current.library.rounds[0].state).toBe('paused');
  });
  it('waits for a running round to stop before restarting and retains both frozen rounds', async () => {
    const tasks: QualityRunOptions[] = []; let finishFirst!: () => void;
    const run = async (task: QualityRunOptions) => {
      tasks.push(task);
      if (tasks.length === 1) await new Promise<void>(resolve => { finishFirst = resolve; });
      else task.preEntry!.onRecord({ ...task.preEntry!.records[0], status: 'matched', matchedAt: t + 60000, updatedAt: Date.now() });
    };
    const { result } = renderHook(() => usePreEntryMonitor('alice', true, run));
    await waitFor(() => expect(result.current.ready).toBe(true));
    let first!: Promise<void>, restarted!: Promise<void>;
    act(() => { first = result.current.start(study(), 12); });
    await waitFor(() => expect(tasks).toHaveLength(1));
    const next = study();
    const plan = structuredClone(tasks[0].preEntry!.round.plans![0]);
    plan.rule!.threshold = 200;
    act(() => result.current.configure([plan], 24));
    act(() => { restarted = result.current.restart(next, 24); });
    expect(tasks[0].signal.aborted).toBe(true); expect(tasks).toHaveLength(1);
    await act(async () => { finishFirst(); await first; await restarted; });
    expect(tasks).toHaveLength(2);
    expect(tasks[0].preEntry!.round.filters[0].threshold).toBe(100);
    expect(tasks[1].preEntry!.round.filters[0].threshold).toBe(200);
    expect(result.current.library.rounds.map(r => [r.hours, r.state])).toEqual([[12, 'paused'], [24, 'complete']]);
    expect(result.current.library.records).toHaveLength(2);
  });
});

it('stores dynamic plans independently and freezes every plan before running',async()=>{
 const tasks:QualityRunOptions[]=[];
 const {result}=renderHook(()=>usePreEntryMonitor('separate-settings',true,async o=>{tasks.push(o);}));
 await waitFor(()=>expect(result.current.ready).toBe(true));
 const input=study();
 await act(()=>result.current.start(input,6));
 input.buyFilters[0].threshold=999;
 await act(()=>result.current.start(input,12));
 expect(tasks[1].preEntry!.round.filters[0].threshold).toBe(100);
 const first=tasks[1].preEntry!.round.plans![0];
 const second={...structuredClone(first),id:'second',label:'另一个买入方案',rule:{...first.rule!,threshold:200}};
 act(()=>result.current.configure([first,second],24));
 second.rule.threshold=300;
 await act(()=>result.current.start(input,24));
 expect(tasks[2].preEntry!.records).toHaveLength(2);
 expect(tasks[2].preEntry!.round.plans![1].rule!.threshold).toBe(200);
 expect(input.buyFilters[0].threshold).toBe(999);
});

it('imports v2 rounds without changing their engine and writes only to the v5 store', async () => {
 const input=study(), sample=qualityComparisonRows(input)[0];
 const old={...emptyPreEntryLibrary(),rounds:[{id:'old',engine:PRE_ENTRY_INTRABAR_VERSION,startedAt:1,updatedAt:1,state:'paused' as const,filters:input.buyFilters!,hours:0}],records:[{id:'old-row',roundId:'old',sample,status:'error' as const,startTime:t,cursor:t,readings:[],updatedAt:1,detail:'旧版缺失读数'}]};
 storage.v2Load.mockResolvedValue(old);
 const tasks:QualityRunOptions[]=[];
 const {result}=renderHook(()=>usePreEntryMonitor('migration',true,async task=>{tasks.push(task);}));
 await waitFor(()=>expect(result.current.ready).toBe(true));
 expect(result.current.library.records[0].detail).toBe('旧版缺失读数');
 await act(()=>result.current.resume('old',input));
 expect(tasks[0].preEntry!.round.engine).toBe(PRE_ENTRY_INTRABAR_VERSION);
 await act(()=>result.current.start(input,0));
 expect(tasks[1].preEntry!.round.engine).toBe(PRE_ENTRY_CONDITIONS_VERSION);
 expect(result.current.library.records).toHaveLength(2);
 expect(storage.save).toHaveBeenCalled();expect(storage.v3Save).not.toHaveBeenCalled();expect(storage.v2Save).not.toHaveBeenCalled();expect(storage.v1Save).not.toHaveBeenCalled();
 expect(old.rounds[0].engine).toBe(PRE_ENTRY_INTRABAR_VERSION);
});

it('keeps v5 settings when an old v3 page saved a later timestamp, while preserving its old round',async()=>{
 const current={updatedAt:10,hours:24,plans:[]},old={updatedAt:100,hours:48,plans:[]};
 storage.load.mockResolvedValue({...emptyPreEntryLibrary(),settings:current});
 storage.v3Load.mockResolvedValue({...emptyPreEntryLibrary(),settings:old,rounds:[{id:'v3',engine:PRE_ENTRY_ZERO_TRADE_VERSION,startedAt:1,updatedAt:1,state:'complete',filters:[],hours:48}]});
 const {result}=renderHook(()=>usePreEntryMonitor('settings-isolation',true,vi.fn()));
 await waitFor(()=>expect(result.current.ready).toBe(true));
 expect(result.current.library.settings).toEqual(current);
 expect(result.current.library.rounds[0].engine).toBe(PRE_ENTRY_ZERO_TRADE_VERSION);
 expect(storage.v3Save).not.toHaveBeenCalled();
});

it('starts an existing frozen v5 plan with its v5 round label and leaves its parameters and versions unchanged',async()=>{
 const f=study().buyFilters[0],config=emptyPreEntryThreeStage();config.version=PRE_ENTRY_THREE_STAGE_V5;const oldPlan=freezeQualityPlan({id:'v5-saved',label:'已存 v5',metric:f.metric,snapshot:f.snapshot,preEntryThreeStage:config}),before=structuredClone(oldPlan);
 storage.v5Load.mockResolvedValue({...emptyPreEntryLibrary(),settings:{updatedAt:1,plans:[oldPlan],hours:12}});const tasks:QualityRunOptions[]=[],h=renderHook(()=>usePreEntryMonitor('v5-owner',true,async task=>{tasks.push(task);}));await waitFor(()=>expect(h.result.current.ready).toBe(true));await act(()=>h.result.current.start(study(),12));
 expect(tasks[0].preEntry!.round.engine).toBe(PRE_ENTRY_THREE_STAGE_V5);expect(tasks[0].preEntry!.round.plans![0]).toEqual(before);expect(h.result.current.library.settings!.plans[0]).toEqual(before);expect(storage.v5Save).not.toHaveBeenCalled();
});

it('keeps v6 settings authoritative when an older v5 page saves later, while retaining its history read-only',async()=>{
 const f=study().buyFilters[0],config=emptyPreEntryThreeStage(),p=freezeQualityPlan({id:'v6',label:'新版',metric:f.metric,snapshot:f.snapshot,preEntryThreeStage:config}),newer={updatedAt:1,plans:[p],hours:2};
 storage.load.mockResolvedValue({...emptyPreEntryLibrary(),settings:newer});storage.v5Load.mockResolvedValue({...emptyPreEntryLibrary(),settings:{updatedAt:Date.now()+10000,plans:[{...p,id:'old-page',preEntryThreeStage:{...config,version:PRE_ENTRY_THREE_STAGE_V5}}],hours:88}});
 const h=renderHook(()=>usePreEntryMonitor('split-storage',true,vi.fn()));await waitFor(()=>expect(h.result.current.ready).toBe(true));expect(h.result.current.library.settings).toEqual(newer);await act(()=>h.result.current.clearTableResults());expect(storage.clear).toHaveBeenCalled();expect(storage.save).not.toHaveBeenCalled();expect(storage.v5Save).not.toHaveBeenCalled();
});

it('starts only the confirmed saved second screening plan and archives every excluded setting intact',async()=>{
 const f=study().buyFilters[0],selected=freezeQualityPlan({id:'selected',label:'三阶筛选 2',metric:f.metric,snapshot:f.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()}),other={...structuredClone(selected),id:'other',label:'三阶筛选 3'},settings={updatedAt:1,plans:[other,selected],hours:12},before=structuredClone(settings);
 storage.load.mockResolvedValue({...emptyPreEntryLibrary(),settings});const tasks:QualityRunOptions[]=[],h=renderHook(()=>usePreEntryMonitor('single-plan',true,async task=>{tasks.push(task);}));await waitFor(()=>expect(h.result.current.ready).toBe(true));await act(()=>h.result.current.start(study(),12));
 expect(tasks[0].preEntry!.round.plans).toEqual([selected]);expect(tasks[0].preEntry!.records).toHaveLength(1);expect(h.result.current.library.settings!.plans).toEqual([selected]);expect(h.result.current.library.settingsHistory!.some(s=>JSON.stringify(s.plans)===JSON.stringify(before.plans))).toBe(true);expect(settings).toEqual(before);
});

vi.mock('@/lib/fish/preEntryGuardEvent',async original=>{
 const actual=await original<typeof import('@/lib/fish/preEntryGuardEvent')>();
 return {...actual,createPreEntryGuardReader:({row}:{row:{symbol:string}})=>async(at:number)=>({line:90,regime:'range',broken:false,event:row.symbol==='TURING:TURING 1'&&at===t+5*60000?{id:'event',at,kind:'first',price:90,regime:'range',previousPrice:null,previousRegime:null,boxId:null,segment:0,broken:false,tickSize:'1',algorithmVersion:'dbl-5-v2',guardVersion:'dbl5-guard-v1',parameters:{},initializationStart:t,initializationId:'fixture',dataChecksum:'fixture'}:undefined})};
});
it('runs the complete batch from queued through admission, timeout and data failure, then saves a completed round',async()=>{
 const input=importQualityLibrary(newQualityStudy(),[1,2,3].map(i=>({id:'s'+i,symbol:'TURING:TURING '+i,timeMs:t,timeLabel:'',fallbackZone:''})),t,'turing');
 input.selectedRowIds=qualityComparisonRows(input).map(r=>r.id);
 const filter=study().buyFilters[0],p={id:'three',label:'三阶',metric:filter.metric,snapshot:filter.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()};
 const run=vi.fn(async(options:QualityRunOptions)=>collectFishQuality(options,async(row,from,to,program)=>{
   if(row.symbol==='TURING:TURING 3')throw Error('测试行情缺口');
   return Array.from({length:(to-from)/program.step},(_,i)=>({openTime:from+i*program.step,open:100,close:100,high:101,low:99,volume:1,quoteVolume:100,takerBuyVolume:.5,takerBuyQuoteVolume:50}));
 },t+72*3600000));
 const {result}=renderHook(()=>usePreEntryMonitor('alice',true,run));
 await waitFor(()=>expect(result.current.ready).toBe(true));
 act(()=>result.current.configure([p],48));
 await act(()=>result.current.start(input,48));
 expect(result.current.running).toBe(false);expect(result.current.library.rounds.at(-1)?.state).toBe('complete');
 const records=result.current.library.records;
 expect(records).toHaveLength(3);
 expect(records.find(r=>r.sample.source.symbol==='TURING:TURING 1')).toMatchObject({status:'matched',cursor:t+5*60000,matchedAt:t+5*60000});
 expect(records.find(r=>r.sample.source.symbol==='TURING:TURING 2')).toMatchObject({status:'unmatched',cursor:t+48*3600000});
 expect(records.find(r=>r.sample.source.symbol==='TURING:TURING 3')).toMatchObject({status:'error',detail:'测试行情缺口'});
 expect(result.current.progress).toMatchObject({done:3,total:3});
 expect(storage.save.mock.calls.at(-1)?.[1]).toMatchObject({rounds:[{state:'complete',hours:48}]});
 for(const save of [storage.v1Save,storage.v2Save,storage.v3Save,storage.v4Save,storage.v5Save])expect(save).not.toHaveBeenCalled();
});

it('checkpoints only changed records and never queues repeated whole-library saves behind a slow disk',async()=>{
 let task!:QualityRunOptions,finish!:()=>void,release!:()=>void;
 const run=vi.fn(async(options:QualityRunOptions)=>{task=options;await new Promise<void>(resolve=>{finish=resolve;});});
 const h=renderHook(()=>usePreEntryMonitor('slow-disk',true,run));await waitFor(()=>expect(h.result.current.ready).toBe(true));
 let started!:Promise<void>;act(()=>{started=h.result.current.start(study(),48);});await waitFor(()=>expect(run).toHaveBeenCalledOnce());
 const record=task.preEntry!.records[0];
 storage.save.mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;}));
 vi.useFakeTimers();
 try{
  act(()=>task.preEntry!.onRecord({...record,status:'scanning',cursor:t+60000,updatedAt:t+1}));
  await act(()=>vi.advanceTimersByTimeAsync(1500));expect(storage.save).toHaveBeenCalledTimes(2);
  expect(storage.save.mock.calls[1][1].rounds).toEqual([]);expect(storage.save.mock.calls[1][1].records).toHaveLength(1);
  for(let i=2;i<=12;i++){act(()=>task.preEntry!.onRecord({...record,status:'scanning',cursor:t+i*60000,updatedAt:t+i}));await act(()=>vi.advanceTimersByTimeAsync(1500));}
  expect(storage.save).toHaveBeenCalledTimes(2);
  act(()=>{finish();});await act(async()=>{release();await started;});
  const latest=storage.save.mock.calls.at(-1)![1];expect(latest.records[0].cursor).toBe(t+12*60000);expect(latest.rounds[0].state).toBe('paused');
  expect(h.result.current.running).toBe(false);
 }finally{vi.useRealTimers();h.unmount();}
});

it('executes the dedicated automatic plan without creating manual settings', async () => {
  const filter = study().buyFilters[0];
  const plan = freezeQualityPlan({id:'auto-only',label:'自动专用',metric:filter.metric,snapshot:filter.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()});
  const tasks: QualityRunOptions[] = [];
  const {result} = renderHook(() => usePreEntryMonitor('automatic-only',true,async task => { tasks.push(task); }));
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.startAutomatic('catch-one',study(),false,undefined,{plans:[plan],updatedAt:t,hours:4}));
  expect(tasks[0].preEntry?.round).toMatchObject({id:'catch-one',automatic:true,hours:4,plans:[plan]});
  expect(result.current.library.settings).toBeUndefined();
});


it('requires a dedicated screening plan for a new workspace run even if static filtering is configured',async()=>{
 const run=vi.fn(async()=>undefined), input=study();
 const {result}=renderHook(()=>usePreEntryMonitor('workspace-independent-screening',true,run,true));
 await waitFor(()=>expect(result.current.ready).toBe(true));
 await act(()=>result.current.start(input,48));
 expect(run).not.toHaveBeenCalled();
 expect(result.current.library.rounds).toHaveLength(0);
 expect(result.current.library.settings).toBeUndefined();
 expect(result.current.error).toContain('设置筛选条件');
});

it('runs a checked working-table batch in an isolated draft without loading or writing historical screening archives',async()=>{
 const input=study(),filter=input.buyFilters[0];
 storage.draftLoad.mockResolvedValue({...emptyPreEntryLibrary(),settings:{updatedAt:t,hours:0,plans:[{id:'working',label:'当前筛选',metric:filter.metric,snapshot:filter.snapshot,preEntryThreeStage:emptyPreEntryThreeStage()}]}});
 storage.draftSave.mockResolvedValue(undefined);
 const run=vi.fn(async(task:QualityRunOptions)=>{});
 const h=renderHook(()=>usePreEntryMonitor('isolated-owner',true,run,true,true));
 await waitFor(()=>expect(h.result.current.ready).toBe(true));
 expect(storage.load).not.toHaveBeenCalled();expect(storage.v5Load).not.toHaveBeenCalled();expect(storage.v1Load).not.toHaveBeenCalled();
 await act(()=>h.result.current.start(input,0));
 expect(run).toHaveBeenCalledOnce();expect(run.mock.calls[0][0].preEntry!.records).toHaveLength(1);
 expect(h.result.current.library.rounds[0].workspaceDraft).toBe(true);
 await waitFor(()=>expect(storage.draftSave).toHaveBeenCalled());expect(storage.save).not.toHaveBeenCalled();
 h.unmount();
});

it.each([true,false,'paper-full'] as const)('admits without a screening run while respecting the position reservation (%s)', async available => {
  const reserve = vi.spyOn(admissions,'reserveInstantAdmission').mockResolvedValue(available);
  const run = vi.fn(), match = vi.fn();
  localStorage.setItem('sim_direct-owner_fish-capture-blacklist.v1', '[]');
 const h = renderHook(()=>usePreEntryMonitor('direct-owner',true,run));
  try {
    await waitFor(()=>expect(h.result.current.ready).toBe(true));
    const captured=Date.now(), input=study();
    input.samples[0].source.instantCapture={at:captured,page:'fixture'};
    await act(()=>h.result.current.startAutomatic('direct',input,false,match,
      {screeningEnabled:false,plans:[],hours:48,updatedAt:t},true,captured));
    expect(h.result.current.library.rounds[0].liveConfirmedAt).toBeGreaterThanOrEqual(captured);
    expect(run).not.toHaveBeenCalled();
    expect(reserve).toHaveBeenCalledOnce();
    expect(h.result.current.library.rounds[0]).toMatchObject({directAdmission:true,state:'complete',instantPosition:{version:1}});
    expect(h.result.current.library.records[0]).toMatchObject({id:'direct:0:instant-direct',
      matchedAt:available===true ? t : undefined, status:available===true ? 'matched' : 'unmatched',...(available==='paper-full'?{liveOnlyMatchedAt:t,detail:'模拟盘：持仓已满，跳过自动开仓'}:{})});
    expect(match).toHaveBeenCalledTimes(available===true ? 1 : 0);
  } finally { reserve.mockRestore(); }
});

it.each(['open','closed','blocked'] as const)('isolates a delayed v3 paper admission from live delivery (%s)',async status=>{
 const monitors=await import('@/lib/fish/instantMonitorSettings'), data=await import('../useFish');
 const gate=vi.spyOn(campaigns,'paperLossBlocked').mockResolvedValue(status==='blocked');
 const plan=vi.spyOn(monitors,'readInstantMonitorSettings').mockReturnValue({paperLossCooldown:'same-symbol-net-loss-36h-v1',version:monitors.INSTANT_TEMPLATE_MONITOR,templateId:'saved',name:'saved',paperExecution:'paper-recovery-v3',plan:{id:'p',paperGap:{version:'paper-gap-v1',minuteExitPct:15,doubleVeto:{version:'a5c-double-total3-v2',addition:{enabled:true,quantityMode:'calculator',maxRounds:4}}}}} as never);
 const durable=vi.spyOn(checkpoints,'readAutomaticPreEntryCheckpoint').mockResolvedValue(undefined);
 const lookup=vi.spyOn(campaigns,'readInstantCampaignJob').mockResolvedValue(undefined);
 const reserve=vi.spyOn(admissions,'reserveInstantAdmission').mockResolvedValue(true);
 const evaluate=vi.spyOn(data,'readPageInstantMonitor').mockImplementation(async(_s,_m,_a,through)=>({status:status==='blocked'?'open':status,endTime:status==='open'?through:t+60000,key:'p',sampleId:'s',groupId:'p',evaluatedAt:through}));
 const quote=vi.spyOn(data,'readPaperAdmissionTrade').mockImplementation(async(source,after)=>({symbol:source.symbol,at:after,price:12.34,tradeId:'123'}));
 const owner='v3-'+status;
 const read=vi.fn().mockResolvedValue('0');
 const zero=createInstantBalanceCalibration(owner,'fixture',read,()=>{},async()=>{});
 await zero.refresh();
 localStorage.setItem('sim_'+owner+'_fish-capture-blacklist.v1','[]');
 const match=vi.fn(), h=renderHook(()=>usePreEntryMonitor(owner,true,vi.fn()));
 try{
  await waitFor(()=>expect(h.result.current.ready).toBe(true));
  const captured=Date.now(), input=study();input.samples[0].source.instantCapture={at:captured,page:'fixture'};
  await act(()=>h.result.current.startAutomatic('capture',input,false,match,{screeningEnabled:false,plans:[],hours:48,updatedAt:t},true,captured));
  const parent=h.result.current.library.records[0];expect(parent.status).toBe('unmatched');
  expect(parent.liveOnlyMatchedAt).toBeUndefined();
  const persisted=storage.save.mock.calls.flatMap(([,lib])=>lib.rounds).find(r=>r.id==='capture' && r.instantPosition?.liveBalanceIssue);
  expect(persisted?.instantPosition).toMatchObject({availableUsdt:800,liveBalanceIssue:expect.stringContaining('实盘')});
  expect(persisted?.instantPosition?.balanceObservedAt).toBeUndefined();
  read.mockResolvedValue('900');await zero.refresh();
  expect(gate.mock.calls[0][2]).toBe(captured);
  if(status==='blocked'){
    expect(parent.paperAdmission?.reason).toContain('同币亏损冷却 36 小时');
    expect(reserve).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
    return;
  }
  expect(parent.paperAdmission?.state).toBe(status==='open'?'eligible':'strategy-exited');
  if(status==='open'){
   expect(parent.paperAdmission).toMatchObject({additionPolicy:'paper-add-auto-v1',memoryExit:'paper-memory-dual-v1',roll60:true});
   expect(reserve.mock.calls[0][2].instantMonitor?.plan.paperGap?.additionBudget).toBeUndefined();
   expect(reserve.mock.calls[0][1]).toMatchObject({id:parent.id+'~paper-v3',sample:{source:{seatBooks:['paper']}},paperAdmission:{trade:{price:12.34,tradeId:'123'}}});
   expect(match).toHaveBeenCalledOnce();
  }else{expect(reserve).not.toHaveBeenCalled();expect(quote).not.toHaveBeenCalled();}
 }finally{zero.dispose();h.unmount();[gate,plan,durable,lookup,reserve,evaluate,quote].forEach(m=>m.mockRestore());}
});

it.each(['resume', 'expired', 'existing', 'paused', 'invalid', 'full', 'timeout'] as const)(
  'handles MMTUSDT interrupted paper admission without holding the screening lane (%s)', async outcome => {
    const monitors = await import('@/lib/fish/instantMonitorSettings');
    const data = await import('../useFish');
    const { FishRequestPool } = await import('@/lib/fish/shared');
    const { firstBinancePaperTrade } = await import('@/lib/fish/paperRecoveryPolicy');
    const signalAt = Date.parse('2026-12-11T16:25:00.000+08:00');
    const capturedAt = signalAt + 28_390, confirmedAt = signalAt + 38_304;
    const firstTradeAt = signalAt + 40_179;
    const pool = new FishRequestPool(true);
    const live = new AbortController();
    let release: (() => void) | undefined, wireReads = 0;
    const plan = vi.spyOn(monitors,'readInstantMonitorSettings').mockReturnValue({
      version:monitors.INSTANT_TEMPLATE_MONITOR, templateId:'saved', name:'saved', paperExecution:'paper-recovery-v3', plan:{id:'p'},
    } as never);
    const checkpoint = vi.spyOn(checkpoints,'readAutomaticPreEntryCheckpoint').mockResolvedValue(undefined);
    const lookup = vi.spyOn(campaigns,'readInstantCampaignJob').mockResolvedValue(undefined);
    if (outcome === 'existing') lookup.mockResolvedValueOnce(undefined).mockResolvedValue({input:{recordId:'existing'},opened:{}} as never);
    const reserve = vi.spyOn(admissions,'reserveInstantAdmission').mockImplementation(async (_owner,_record,_round,guard) => {
      guard?.();
      return outcome === 'full' ? 'paper-full' : true;
    });
    const evaluate = vi.spyOn(data,'readPageInstantMonitor');
    const idle = vi.spyOn(data,'paperAdmissionIdle').mockImplementation(() => !pool.hasLiveWork());
    const time = vi.spyOn(Date,'now').mockReturnValue(confirmedAt);
    const realSetTimeout = globalThis.setTimeout;
    const accelerated = outcome === 'timeout' ? vi.spyOn(globalThis,'setTimeout').mockImplementation(
      (handler, ms, ...args) => realSetTimeout(handler, ms === 30_000 ? 75 : ms, ...args),
    ) : undefined;
    const quote = vi.spyOn(data,'readPaperAdmissionTrade').mockImplementation((source,after,signal,onQuoteRequest) =>
      pool.whenLiveIdle(signal, async readSignal => {
        expect(after).toBe(confirmedAt);
        return firstBinancePaperTrade(source.symbol,after,readSignal,async (_url,opts) => {
          onQuoteRequest?.();
          wireReads++;
          if (wireReads === 1) return new Promise<Response>((_resolve,reject) => {
            opts?.signal?.addEventListener('abort',() => reject(new DOMException('signal is aborted without reason','AbortError')),{once:true});
            if (outcome === 'timeout') return;
            time.mockReturnValue(confirmedAt+21_700);
            release = pool.prioritize(live.signal);
          });
          return Response.json([{T:outcome==='invalid'?confirmedAt-1:firstTradeAt,a:56373461,p:'0.1174',q:'1'}]);
        });
      }));
    const owner='mmt-paper-'+outcome;
    localStorage.setItem('sim_'+owner+'_fish-capture-blacklist.v1','[]');
    const match=vi.fn(), h=renderHook(() => usePreEntryMonitor(owner,true,vi.fn()));
    try {
      await waitFor(() => expect(h.result.current.ready).toBe(true));
      const input=study();
      Object.assign(input.samples[0].source,{symbol:'MMTUSDT',timeMs:signalAt,instantCapture:{at:capturedAt,page:'fixture'}});
      await act(() => h.result.current.startAutomatic('mmt',input,false,match,
        {screeningEnabled:false,plans:[],hours:48,updatedAt:signalAt},true,capturedAt));
      expect(h.result.current.automaticRunning).toBe(false);
      if (outcome === 'timeout') {
        expect(h.result.current.library.records[0].paperAdmission).toMatchObject({
          state:'unavailable',reason:'模拟入场证据核验超时（30 秒）',verification:{attempts:1,outcome:'timeout'},
        });
        expect(quote).toHaveBeenCalledTimes(1);
        expect(reserve).not.toHaveBeenCalled();
        expect(match).not.toHaveBeenCalled();
        return;
      }
      expect(h.result.current.library.records[0].paperAdmission).toMatchObject({
        state:'unverified',verification:{attempts:1,lastQuoteRequestAt:confirmedAt,preemption:{phase:'reading',at:confirmedAt+21_700}},
      });
      expect(reserve).not.toHaveBeenCalled();
      expect(evaluate).not.toHaveBeenCalled();
      if (outcome==='paused') act(() => h.result.current.pauseAutomatic());
      if (outcome==='expired') time.mockReturnValue(confirmedAt+30_000);
      release?.();
      await waitFor(() => expect(h.result.current.library.records[0].paperAdmission?.state).not.toBe('unverified'),{timeout:2000});
      const evidence = h.result.current.library.records[0].paperAdmission;
      if (outcome==='resume') {
        expect(evidence).toMatchObject({state:'eligible',trade:{symbol:'MMTUSDT',at:firstTradeAt,price:0.1174,tradeId:'56373461'}});
        expect(reserve).toHaveBeenCalledTimes(1);
        expect(match).toHaveBeenCalledTimes(1);
        await act(() => h.result.current.startAutomatic('mmt',input,false,match,
          {screeningEnabled:false,plans:[],hours:48,updatedAt:signalAt},true,capturedAt));
        expect(reserve).toHaveBeenCalledTimes(1);
      } else {
        expect(evidence?.state).toBe('unavailable');
        expect(match).not.toHaveBeenCalled();
        expect(reserve).toHaveBeenCalledTimes(outcome==='full' ? 1 : 0);
        expect(wireReads).toBe(outcome==='invalid'||outcome==='full' ? 2 : 1);
        if(outcome==='full') expect(evidence?.verification?.outcome).toBe('seat-full');
        if(outcome==='expired') expect(evidence?.verification?.outcome).toBe('expired');
        if(outcome==='paused') expect(evidence?.verification?.outcome).toBe('cancelled');
      }
    } finally {
      release?.();
      h.unmount();
      accelerated?.mockRestore();
      [plan,checkpoint,lookup,reserve,evaluate,idle,time,quote].forEach(mock=>mock.mockRestore());
    }
  });

it('freezes a previous net loss before reserving a direct admission and never sizes it from a simultaneous close', async () => {
  const owner = 'margin-direct';
  const reserve = vi.spyOn(admissions, 'reserveInstantAdmission').mockResolvedValue(true);
  const key = getUserPrefix(owner) + FISH_INSTANT_POSITION_V2_KEY;
  localStorage.setItem(key, JSON.stringify({ version: 1, availableUsdt: 800, marginPct: 5, leverage: 20, adaptiveMargin: DEFAULT_ADAPTIVE_MARGIN }));
  localStorage.setItem(getUserPrefix(owner) + 'fish-capture-blacklist.v1', '[]');
  const session = createInstantBalanceCalibration(owner, 'test', async () => '1000', () => {}, async () => {});
  const h = renderHook(() => usePreEntryMonitor(owner, true, vi.fn()));
  try {
    const fill = { price: '10', quantity: '1', positionQuantity: '1', commission: 0.1, commissionAsset: 'USDT' };
    session.campaigns([t-1, t].map((at, i) => ({
      symbol:'AAAUSDT', direction:'long', asset:'USDT', positionSide:'LONG', quantity:'0', openedAt:at-1, closedAt:at,
      fills:[
        {...fill,id:String(1+2*i),orderId:String(1+2*i),at:at-1,side:'BUY',action:'open',realized:0},
        {...fill,id:String(2+2*i),orderId:String(2+2*i),at,side:'SELL',action:'reduce',realized:i ? 10 : 0.1},
      ],
    })));
    await act(async () => { await session.refresh(); });
    await waitFor(()=>expect(h.result.current.ready).toBe(true));
    const captured = Date.now(), input = study();
    input.samples[0].source.instantCapture = {at:captured,page:'fixture'};
    await act(()=>h.result.current.startAutomatic('adaptive',input,false,vi.fn(),
      {screeningEnabled:false,plans:[],hours:48,updatedAt:t},true,captured));
    const budget = reserve.mock.calls[0][2].instantPosition;
    expect(budget).toMatchObject({availableUsdt:1000,marginPct:1,leverage:20,
      marginDecision:{book:'live',basePct:5,previousNetUsdt:-0.1}});
    expect(h.result.current.library.rounds[0].instantPosition).toEqual(budget);
  } finally {
    reserve.mockRestore(); session.dispose(); h.unmount();
    localStorage.removeItem(key); localStorage.removeItem(getUserPrefix(owner) + 'fish-capture-blacklist.v1');
  }
});
