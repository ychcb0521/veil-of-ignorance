import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FishWorkspaceSource } from '@/components/FishWorkspaceSource';
import { activeFishSettings, useFishQuality } from '@/hooks/useFishQuality';
import { newQualityStudy, importQualityFish, importQualityLibrary, qualityResultKey, qualityComparisonRows, qualityDisplayRows, qualityRunSamples, type QualityRunOptions } from '@/lib/fish/quality';
import { definitionKey, BSS_DEF, STATE_DEF, FEATURES_KEY } from '@/lib/deepDig/features';
import { __resetNotificationCenterForTests, isNotificationHistoryOnly } from '@/lib/notificationCenter';
import type { TradeSignal } from '@/lib/signalLibrary';
import * as workspaceStore from '@/lib/fish/qualityWorkspaceStore';
import * as executionStore from '@/lib/fish/qualityWorkspaceExecutionStore';
import { browseInformationStudy } from '@/lib/fish/browseInformationStudy';

const storage = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/fish/qualityStore', () => ({ loadQualityStudy: storage.load, saveQualityStudy: storage.save }));
// These holding tests assume upstream history has loaded; loading races have a dedicated regression.
const screeningStart=vi.hoisted(()=>vi.fn(async (_study: unknown, _hours: number)=>{}));
const screeningLibrary=vi.hoisted(()=>({version:1,rounds:[],records:[]}));
vi.mock('@/hooks/usePreEntryMonitor',()=>({usePreEntryMonitor:()=>({ready:true,library:screeningLibrary,start:screeningStart})}));
const T = Date.UTC(2026, 9, 20);
const signal: TradeSignal = { id: 'a', symbol: 'AAAUSDT', timeMs: T, timeLabel: '', fallbackZone: '', fish: { featureId: 'bss', featureShort: 'BSS', definitionKey: definitionKey(BSS_DEF), statistic: '结果', cutoffMs: T, threshold: .12, average: .2, cbi2: .2, startAverage: .2, previousAverage: .1, direction: '>', scale: 1 } };
beforeEach(() => { __resetNotificationCenterForTests(); vi.useFakeTimers(); storage.load.mockReset().mockImplementation(async () => ({ study: newQualityStudy() })); storage.save.mockReset().mockResolvedValue(true); });
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); localStorage.clear(); });
it('executes the imported working table independently and retains it on an explicit historical read',async()=>{
  const existing=browseInformationStudy('filter','existing',[['EXISTING',1,'','old']]);
  existing.workspaceUpdatedAt=1;
  const snapshot=browseInformationStudy('filter','selected',[
    ['PICKED',2,'','chosen',[{metric:'BSS',reading:0.13146699636353357,percentile:90.453877893559}]],
    ['UNPICKED',3,'','other'],
  ]);
  const ids=[qualityComparisonRows(snapshot)[0].id];
  const prepare=vi.spyOn(executionStore,'loadQualityWorkspaceExecution').mockImplementation(async(_owner,info,settings)=>({...settings,...info,workspaceExecution:1}));
  const persist=vi.spyOn(executionStore,'saveExecutableQualityStudy').mockImplementation(async(owner,study)=>study.workspaceExecution===1?true:storage.save(owner,study));
  const read=vi.spyOn(workspaceStore,'readQualityWorkspace').mockResolvedValue(existing);
  const imported={...existing,samples:[...existing.samples,snapshot.samples[0]],workspaceUpdatedAt:Date.now()+1,selectedRowIds:ids};
  const write=vi.spyOn(workspaceStore,'importQualityWorkspaceInformation').mockResolvedValue(imported);
  try {
    const hook=renderHook(({enabled})=>useFishQuality('direct-import',[],async()=>{},[],[],enabled,[],true,false),{initialProps:{enabled:false}});
    await flush();
    expect(hook.result.current.study.samples[0].source.symbol).toBe('EXISTING');
    expect(hook.result.current.ready).toBe(true);
    await act(async()=>expect(await hook.result.current.workspace!.importInformation(snapshot,ids)).toBe(true));
    expect(hook.result.current.study.samples.map(row=>row.source.symbol)).toEqual(['EXISTING','PICKED']);
    expect(hook.result.current.study.samples[1].directoryInformation?.detectors?.[0]).toMatchObject({reading:0.13146699636353357,percentile:90.453877893559});
    expect(hook.result.current.workspace!.informationReady).toBe(true);
    expect(hook.result.current.ready).toBe(true);
    await flush(1000);
    expect(storage.load).not.toHaveBeenCalled();expect(storage.save).not.toHaveBeenCalled();
    hook.rerender({enabled:true});await flush();
    expect(storage.load).not.toHaveBeenCalled();
    act(()=>hook.result.current.requestStudyArchive());await flush();
    expect(storage.load).toHaveBeenCalledOnce();
    expect(hook.result.current.study.samples.map(row=>row.source.symbol)).toEqual(['EXISTING','PICKED']);
    hook.unmount();
  } finally { read.mockRestore();write.mockRestore();prepare.mockRestore();persist.mockRestore(); }
});
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
it('runs static filtering and holding monitoring on only checked imported information while history stays closed',async()=>{
 const {enableQualityComparison}=await import('@/lib/fish/qualityComparison');
 const {freezeQualityPlan}=await import('@/lib/fish/qualityPlanVersions');
 const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
 const info=browseInformationStudy('filter','r',[['PICKED',T,'冻结读数','a'],['UNPICKED',T+1,'','b']]);
 info.workspaceUpdatedAt=T;info.selectedRowIds=[qualityComparisonRows(info)[0].id];
 const base=enableQualityComparison(newQualityStudy(T)).sellPlans![0];
 const plan=freezeQualityPlan({...base,rule:{metric:base.metric,direction:'<' as const,threshold:.5}}),frozen=structuredClone(plan);
 const filter=makeQualityBuyFilter('state:state','>',.7);
 const read=vi.spyOn(workspaceStore,'readQualityWorkspace').mockResolvedValue(info);
 const prepare=vi.spyOn(executionStore,'loadQualityWorkspaceExecution').mockImplementation(async()=>({...info,sellPlans:[plan,{...plan,id:'same-seller-copy'}],sellPlansConfigured:true,independentFilters:true,buyFilters:[filter],workspaceExecution:1}));
 const persist=vi.spyOn(executionStore,'saveExecutableQualityStudy').mockResolvedValue(true);
 const tasks:QualityRunOptions[]=[],run=vi.fn(async(options:QualityRunOptions)=>{tasks.push(options);});
 try{
  const h=renderHook(()=>useFishQuality('working-only',[],run,[],[],false,[],true,false));await flush();
  expect(h.result.current.ready).toBe(true);expect(h.result.current.workspace!.archiveReady).toBe(false);
  act(()=>h.result.current.setMonitorPlanCollapsed('same-seller-copy',true));
  await act(async()=>h.result.current.runStaticSettings());await flush();
  expect(tasks.some(task=>task.task==='filter')).toBe(true);
  await act(async()=>h.result.current.start(false,undefined,false,'signal'));await flush(600);
  expect(tasks.length).toBeGreaterThan(1);expect(tasks.every(task=>qualityRunSamples(task.study).every(row=>row.source.symbol==='PICKED'))).toBe(true);
  const sellers=(task:QualityRunOptions)=>task.study.sellPlans!.map(p=>p.id);
  expect(sellers(tasks.find(t=>t.task==='filter')!)).toEqual([plan.id,'same-seller-copy']);
  expect(sellers(tasks.find(t=>t.task==='monitor')!)).toEqual([plan.id]);
  expect(h.result.current.study.sellPlans).toHaveLength(2);
  act(()=>h.result.current.setMonitorPlanCollapsed(plan.id,true));
  const count=tasks.length;
  await act(async()=>h.result.current.start(false,undefined,false,'signal'));
  await act(async()=>h.result.current.restart('signal'));await flush();
  expect(tasks).toHaveLength(count);
  act(()=>h.result.current.setMonitorPlanCollapsed('same-seller-copy',false));
  await act(async()=>h.result.current.restart('signal'));await flush();
  expect(sellers(tasks.at(-1)!)).toEqual(['same-seller-copy']);
  expect(storage.load).not.toHaveBeenCalled();expect(storage.save).not.toHaveBeenCalled();expect(persist).toHaveBeenCalled();expect(plan).toEqual(frozen);
  h.unmount();
 }finally{read.mockRestore();prepare.mockRestore();persist.mockRestore();}
});
const chooseAndStart = (h: { result: { current: ReturnType<typeof useFishQuality> } }) => {
  act(() => h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id)));
  act(() => { void h.result.current.start(); });
};
it('opens the three workspace sources before recovery and imports into the restored study', async () => {
  const replay = { ...signal, id: 'replay', symbol: 'TURING:TEST' };
  const { result, rerender } = renderHook(({ enabled }) =>
    useFishQuality('cold-sources', [signal], async () => {}, [signal], [], enabled, [replay], true, false),
    { initialProps: { enabled: false } });
  await flush();
  expect(storage.load).not.toHaveBeenCalled();
  expect(result.current.ready).toBe(false);

  const sources = result.current.workspace!.sources!;
  const library = sources.library();
  const row = qualityComparisonRows(library)[0];
  expect(row.source.symbol).toBe(signal.symbol);
  expect(qualityComparisonRows(sources.fish())[0].source.symbol).toBe(signal.symbol);
  expect(sources).not.toHaveProperty('turing');
  expect(sources.mined).toBeTypeOf('function');
  expect(result.current.workspace!.importRows(library, [row.id])).toBe(false);
  expect(storage.save).not.toHaveBeenCalled();

  rerender({ enabled: true });
  await flush();
  expect(result.current.ready).toBe(true);
  act(() => expect(result.current.workspace!.importRows(library, [row.id])).toBe(true));
  expect(qualityComparisonRows(result.current.study)).toEqual([expect.objectContaining({ source: expect.objectContaining({ symbol: signal.symbol }) })]);
});

it('keeps selected source records while the combination table loads', () => {
  const snapshot = importQualityLibrary(newQualityStudy(T), [signal]);
  const loadSnapshot = vi.fn(() => snapshot);
  const loadWorkspace = vi.fn();
  const onImport = vi.fn(() => true);
  const view = render(<FishWorkspaceSource name="信号库" loadSnapshot={loadSnapshot} onImport={onImport}
    prepareImport={{ label: '载入组合表', onClick: loadWorkspace }}/>);
  expect(loadSnapshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '信号库' }));
  const dialog = within(screen.getByRole('dialog', { name: '信号库' }));
  fireEvent.click(dialog.getByRole('checkbox', { name: /选取 AAAUSDT/ }));
  fireEvent.click(dialog.getByRole('button', { name: '载入组合表' }));
  expect(loadWorkspace).toHaveBeenCalledOnce();
  expect(onImport).not.toHaveBeenCalled();
  view.rerender(<FishWorkspaceSource name="信号库" loadSnapshot={loadSnapshot} onImport={onImport}/>);
  expect(dialog.getByRole('checkbox', { name: /选取 AAAUSDT/ })).toBeChecked();
  fireEvent.click(dialog.getByRole('button', { name: '导入组合表' }));
  expect(onImport).toHaveBeenCalledWith(snapshot, [qualityComparisonRows(snapshot)[0].id]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps generated readings in the workspace until explicitly saving a frozen filtering round', async () => {
  const { signalReadingKey } = await import('@/lib/fish/qualitySignalReadings');
  const { filterDirectoryStudy } = await import('@/lib/fish/qualityLibraryDirectory');
  const initial = importQualityLibrary(newQualityStudy(T), [signal], T);
  initial.selectedRowIds = qualityDisplayRows(initial).map(row => row.id);
  initial.workspaceUpdatedAt = T;
  storage.load.mockResolvedValue({study:initial});
  const run = vi.fn(async (options:QualityRunOptions) => {
    for (const {metric, rows} of options.signalReadingBatches ?? []) for (const row of rows) {
      options.onSignalReading?.({key:signalReadingKey(row,metric),value:2.75,at:T});
    }
  });
  const view = renderHook(() => useFishQuality('workspace-filtering',[],run,[],[],true,[],true));
  await flush();
  const metric = {id:'guard-distance',label:'距 DBL-5 防守线',metric:'结果',snapshot:signal.fish!};
  await act(async () => { await view.result.current.saveStaticSettings([metric],[]); });
  await act(async () => { await view.result.current.runStaticSettings(); });
  await flush(600);
  const draft = view.result.current.study.workspaceFilterDraft!;
  expect(draft.rounds).toHaveLength(1);
  expect(draft.rounds[0]).toMatchObject({state:'complete',filterSnapshot:{signalReadings:[expect.objectContaining({value:2.75})]}});
  expect(view.result.current.study.filterLibrary).toBeUndefined();
  expect(storage.save.mock.calls.every(([,saved]) => !saved.filterLibrary?.rounds.length)).toBe(true);
  expect(storage.save.mock.calls.at(-1)![1].workspaceFilterDraft.rounds[0].id).toBe(draft.rounds[0].id);
  storage.load.mockResolvedValue({study:storage.save.mock.calls.at(-1)![1]});
  view.unmount();

  const reopened = renderHook(() => useFishQuality('workspace-filtering',[],run,[],[],true,[],true));
  await flush();
  expect(reopened.result.current.study.filterLibrary).toBeUndefined();
  expect(reopened.result.current.study.workspaceFilterDraft?.rounds[0].id).toBe(draft.rounds[0].id);
  await act(async () => { expect(await reopened.result.current.workspace!.saveFiltering()).toBe(true); });
  const saved = reopened.result.current.study.filterLibrary!;
  expect(saved.rounds.map(round=>round.id)).toEqual([draft.rounds[0].id]);
  expect(filterDirectoryStudy(saved,saved.rounds[0]).signalReadings?.[0].value).toBe(2.75);
  expect(reopened.result.current.study.workspaceFilterDraft).toBeUndefined();
  await act(async () => { expect(await reopened.result.current.workspace!.saveFiltering()).toBe(false); });
});

it('keeps one slow autosave in flight and saves the latest edit after it finishes', async () => {
  let release!: (ok: boolean) => void;
  storage.save.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const h = renderHook(() => useFishQuality('slow-storage', [], async () => {}));
  await flush();
  await flush(500);
  expect(storage.save).toHaveBeenCalledTimes(1);
  for (const hours of [12,24,48]) {
    act(() => h.result.current.setObserveHours(hours));
    await flush(500);
  }
  expect(storage.save).toHaveBeenCalledTimes(1);
  await act(async () => { release(true); });
  await flush(500);
  expect(storage.save).toHaveBeenCalledTimes(2);
  expect(storage.save.mock.calls[1][1].observeHours).toBe(48);
});
it('updates library rating metadata after hydration and later edits without starting a calculation',async()=>{
  const librarySignal={...signal,id:'library',fish:undefined},persisted=importQualityLibrary(newQualityStudy(T),[librarySignal],T);
  storage.load.mockResolvedValue({study:persisted});
  const run=vi.fn(async(_options:QualityRunOptions)=>undefined);
  const h=renderHook(({library})=>useFishQuality('rating-sync',[],run,library),{initialProps:{library:[librarySignal]}});
  await flush();
  const id=qualityComparisonRows(h.result.current.study)[0].id,plans=h.result.current.study.sellPlans;
  h.rerender({library:[{...librarySignal,quality:4}]});await flush();
  expect(qualityComparisonRows(h.result.current.study)[0]).toMatchObject({id,source:{quality:4}});
  h.rerender({library:[librarySignal]});await flush();
  expect(qualityComparisonRows(h.result.current.study)[0].source.quality).toBeUndefined();
  expect(h.result.current.study.sellPlans).toBe(plans);expect(run).not.toHaveBeenCalled();
  expect(persisted.samples[0].source.quality).toBeUndefined();
});
it('saves combination-table ratings through reload and stale source imports, including explicit removal, without changing plans or running engines',async()=>{
 const source={...signal,quality:2},run=vi.fn(async()=>{}),h=renderHook(({fish})=>useFishQuality('rating-owner',fish,run),{initialProps:{fish:[source]}});
 await flush();const plans=JSON.stringify(h.result.current.study.sellPlans);
 act(()=>h.result.current.setSourceQuality(source,5));await flush(500);
 expect(qualityComparisonRows(h.result.current.study)[0].source.quality).toBe(5);
 h.rerender({fish:[{...source}]});await flush();expect(qualityComparisonRows(h.result.current.study)[0].source.quality).toBe(5);
 const saved=storage.save.mock.calls.at(-1)![1];h.unmount();storage.load.mockResolvedValue({study:saved});
 const restored=renderHook(()=>useFishQuality('rating-owner',[source],run));await flush();expect(qualityComparisonRows(restored.result.current.study)[0].source.quality).toBe(5);
 act(()=>restored.result.current.setSourceQuality(source,undefined));await flush(500);
 expect(qualityComparisonRows(restored.result.current.study)[0].source.quality).toBeUndefined();
 expect(Object.values(restored.result.current.study.sourceRatings!)[0].quality).toBeNull();expect(JSON.stringify(restored.result.current.study.sellPlans)).toBe(plans);expect(run).not.toHaveBeenCalled();
});
it('retains explicitly saved split plans across an old-study reload and honors later edits and removals',async()=>{
 const {readSavedQualityPlans,qualitySavedPlansKey}=await import('@/lib/fish/qualitySavedPlans');
 const {notifyPersistedStateHydrated,writePersistedStateRaw}=await import('@/lib/persistedStateStorage');
 const first=renderHook(()=>useFishQuality('split-account',[],async()=>{}));await flush();
 const base=first.result.current.study.sellPlans![0],original={...base,rule:{metric:base.metric,direction:'<' as const,threshold:.5}};
 const structure={...structuredClone(original),id:'structure-one',label:'结构型',rule:{...original.rule,threshold:.31}},attack={...structuredClone(original),id:'attack-one',label:'进攻型',rule:{...original.rule,threshold:.41}};
 act(()=>first.result.current.setSellPlans([original,structure,attack]));await flush();
 expect(readSavedQualityPlans('split-account').filter(p=>!p.deleted).map(p=>p.id)).toEqual([original.id,structure.id,attack.id]);
 first.unmount();storage.load.mockResolvedValue({study:{...newQualityStudy(),sellPlansConfigured:true,sellPlans:[original]}});
 const second=renderHook(({owner})=>useFishQuality(owner,[],async()=>{}),{initialProps:{owner:'split-account'}});await flush();
 expect(second.result.current.study.sellPlans?.map(p=>p.id)).toEqual([original.id,structure.id,attack.id]);
 expect(second.result.current.study.sellPlans!.find(p=>p.id===structure.id)!.rule!.threshold).toBe(.31);
 act(()=>second.result.current.setSellPlans(second.result.current.study.sellPlans!.filter(p=>p.id!==attack.id)));await flush();
 const removed=readSavedQualityPlans('split-account').find(p=>p.id===attack.id)!;expect(removed.deleted).toBe(true);
 act(()=>{writePersistedStateRaw(qualitySavedPlansKey('split-account'),JSON.stringify([{id:attack.id,plan:attack,position:2,updatedAt:1}]),{source:'remote'});notifyPersistedStateHydrated(qualitySavedPlansKey('split-account'));});await flush();
 expect(second.result.current.study.sellPlans!.some(p=>p.id===attack.id)).toBe(false);
 storage.load.mockResolvedValue({study:newQualityStudy()});second.rerender({owner:'different-account'});await flush();
 expect(second.result.current.study.sellPlans!.some(p=>p.id===structure.id)).toBe(false);
});
it('reads a Deep dig formula edit before the next run instead of reusing the mounted sell snapshot', async () => {
  const tasks: QualityRunOptions[] = [];
  const h=renderHook(()=>useFishQuality('a',[signal],async o=>{tasks.push(o);}));
  await flush(); chooseAndStart(h); await flush();
  const first=tasks[0].study.sellPlans![0].snapshot.definitionKey;
  const def={...STATE_DEF,formula:STATE_DEF.formula.replace('wb = 1 ','wb = 3 ')};
  localStorage.setItem('sim_anon_'+FEATURES_KEY,JSON.stringify([def]));
  act(()=>{void h.result.current.start();}); await flush();
  expect(tasks[1].study.sellPlans![0].snapshot.definitionKey).toBe(definitionKey({...def,interval:'5m'}));
  expect(tasks[1].study.sellPlans![0].snapshot.definitionKey).not.toBe(first);
  expect(tasks[0].study.sellPlans![0].snapshot.definitionKey).toBe(first);
});

it('automatically imports cabin and fresh fish while panel is absent, preserves copies after source deletion, and persists on unmount', async () => {
  const run = vi.fn(async () => {});
  const h = renderHook(({ rows }) => useFishQuality('a', rows, run), { initialProps: { rows: [signal] } }); await flush();
  expect(h.result.current.study.samples).toHaveLength(1); expect(h.result.current.study.groups[0].rule).toBeUndefined();
  h.rerender({ rows: [] }); await flush(); chooseAndStart(h); await flush(1100); expect(h.result.current.study.samples).toHaveLength(1); expect(run).toHaveBeenCalledTimes(1);
  h.unmount(); expect(storage.save).toHaveBeenLastCalledWith('a', expect.objectContaining({ samples: expect.arrayContaining([expect.objectContaining({ source: signal })]) }));
});
it('applies edited group rules, hides old-rule results, rejects late callbacks and recalculates after manual edits', async () => {
  const tasks: QualityRunOptions[] = [];
  const run = vi.fn(async (o: QualityRunOptions) => { tasks.push(o); });
  const h = renderHook(() => useFishQuality('a', [signal], run)); await flush(); chooseAndStart(h); await flush(1100);
  const old = tasks[0], s = old.study.samples[0], g = old.study.groups[0];
  act(() => h.result.current.setRule(g.id, { metric: 'capture', direction: '<', threshold: .06 }));
  act(() => old.onResult({ key: qualityResultKey(s, g, old.study.observeHours), sampleId: s.id, groupId: g.id, evaluatedAt: T, status: 'closed', returnPct: 999 }));
  expect(h.result.current.study.results).toHaveLength(0);
  await flush(); chooseAndStart(h); await flush(1100); expect(run.mock.calls.at(-1)![0].study.groups[0].rule?.threshold).toBe(.06);
});
it('cancels pending work on account changes and ignores late results from the previous account', async () => {
  const tasks: QualityRunOptions[] = [];
  const run = vi.fn((o: QualityRunOptions) => new Promise<void>(resolve => { tasks.push(o); o.signal.addEventListener('abort', () => resolve()); }));
  const h = renderHook(({ owner, rows }) => useFishQuality(owner, rows, run), { initialProps: { owner: 'a', rows: [signal] } }); await flush(); chooseAndStart(h); await flush(1100);
  const old = tasks[0], s = old.study.samples[0], g = old.study.groups[0];
  h.rerender({ owner: 'b', rows: [] }); await flush();
  expect(old.signal.aborted).toBe(true); expect(h.result.current.study.samples).toHaveLength(0);
  act(() => old.onResult({ key: qualityResultKey(s, g, old.study.observeHours), sampleId: s.id, groupId: g.id, evaluatedAt: T, status: 'closed' }));
  expect(h.result.current.study.results).toHaveLength(0); await flush(500);
  expect(storage.save.mock.calls.filter(([owner]) => owner === 'b').every(([, study]) => study.samples.length === 0)).toBe(true);
});
it('retains samples when saving fails and retries without stopping new catches', async () => {
  storage.save.mockResolvedValue(false);
  const run = vi.fn(async () => {}), h = renderHook(({ rows }) => useFishQuality('a', rows, run), { initialProps: { rows: [signal] } });
  await flush(); await flush(500); expect(h.result.current.warning).toContain('未能保存');
  h.rerender({ rows: [signal, { ...signal, id: 'b', symbol: 'BBBUSDT' }] }); await flush(500);
  expect(h.result.current.study.samples).toHaveLength(2);
  storage.save.mockResolvedValue(true); await flush(16_000); expect(h.result.current.warning).toBe('');
});
it.each([true,false])('keeps source imports available but never periodically restarts returns with legacy tracking %s', async tracking => {
  storage.load.mockResolvedValue({study:{...newQualityStudy(),tracking}});
  const run=vi.fn(async()=>{});
  const h=renderHook(({rows})=>useFishQuality('a',rows,run),{initialProps:{rows:[signal]}});
  await flush(61_000);expect(run).not.toHaveBeenCalled();
  chooseAndStart(h);await flush();expect(run).toHaveBeenCalledTimes(1);
  await flush(180_000);expect(run).toHaveBeenCalledTimes(1);
  h.rerender({rows:[signal,{...signal,id:'b',symbol:'BBBUSDT'}]});await flush(1000);
  expect(h.result.current.study.samples).toHaveLength(2);expect(run).toHaveBeenCalledTimes(1);
});
// 【用户要求】2026-10-26「历史鱼按捕捞时刻买入」
it('restores existing signal-time copies at capture time before reevaluating and saves the migrated study without dropping chosen exits', async () => {
  const imported = importQualityFish(newQualityStudy(T + 1), [{ ...signal, fish: { ...signal.fish!, cutoffMs: T + 3600_000 } }]);
  const legacy = { ...imported, entryMode: 'signal' as const, samples: [{ ...imported.samples[0], enteredAt: T, basis: 'signal' as const }] };
  const sample = legacy.samples[0], group = legacy.groups[0];
  group.rule = { metric: 'capture', direction: '<', threshold: .06 };
  legacy.results.push({ key: qualityResultKey(sample, group, 0), sampleId: sample.id, groupId: group.id, evaluatedAt: T, status: 'closed', returnPct: 99 });
  storage.load.mockResolvedValue({ study: legacy });
  const run = vi.fn(async (_options: QualityRunOptions) => {}), h = renderHook(() => useFishQuality('a', [], run));
  await flush();
  expect(h.result.current.study.samples[0]).toMatchObject({ enteredAt: T + 3600_000, basis: 'capture' });
  expect(h.result.current.study.groups[0].rule).toEqual(group.rule); expect(h.result.current.study.results).toHaveLength(0);
  chooseAndStart(h); await flush(1100);
  expect(run.mock.calls[0][0].study.samples[0].enteredAt).toBe(T + 3600_000);
  expect(storage.save).toHaveBeenCalledWith('a', expect.objectContaining({ entryMode: 'capture', groups: legacy.groups, results: [] }));
  expect(legacy.samples[0].enteredAt).toBe(T);
});
it('persists a selected common sell plan, invalidates changed thresholds, and accepts only the matching matrix result', async () => {
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); }));
  await flush(); chooseAndStart(h); await flush(1100);
  const plan = h.result.current.study.sellPlans![0];
  act(() => h.result.current.setRule(plan.id, { metric: 'state', direction: '<', threshold: .45 }));
  await flush(1100);expect(tasks).toHaveLength(1);act(()=>{void h.result.current.start();});await flush();
  const latest = tasks.at(-1)!, row = qualityComparisonRows(latest.study)[0], applied = latest.study.sellPlans![0];
  act(() => latest.onResult({ key: qualityResultKey(row, applied, 0), sampleId: row.id, groupId: applied.id, evaluatedAt: T, status: 'closed', returnPct: 12 }));
  expect(h.result.current.study.results).toHaveLength(1);
  act(() => h.result.current.selectSell(plan.id));
  await flush(500);
  expect(storage.save).toHaveBeenLastCalledWith('a', expect.objectContaining({ selectedSellId: plan.id }));
  act(() => h.result.current.setRule(plan.id, { metric: 'state', direction: '<', threshold: .4 }));
  expect(h.result.current.study.selectedSellId).toBeUndefined();
  act(() => latest.onResult({ key: qualityResultKey(row, applied, 0), sampleId: row.id, groupId: applied.id, evaluatedAt: T, status: 'closed', returnPct: 999 }));
  expect(h.result.current.study.results[0].returnPct).toBe(12);
});

it('imports signal-library signals as library rows, separately from fish, and keeps them after removal from the library', async () => {
  const lib = { id: 'lib', symbol: 'ZZZUSDT', timeMs: T, timeLabel: '', fallbackZone: '' };
  const h = renderHook(({ library }) => useFishQuality('a', [signal], vi.fn(async () => {}), library), { initialProps: { library: [lib] } }); await flush();
  expect(h.result.current.study.samples.map(s => [s.source.symbol, s.origin ?? 'fish'])).toEqual([['AAAUSDT', 'fish'], ['ZZZUSDT', 'library']]);
  h.rerender({ library: [] }); await flush();
  expect(h.result.current.study.samples).toHaveLength(2);
});
it.each(['turing', 'pre-entry'] as const)('restores damaged %s entries before running and preserves their time on the next reload', async origin => {
  const timeMs = Date.UTC(2026, 2, 29, 5) + (origin === 'pre-entry' ? 2 * 86400_000 : 0);
  const source: TradeSignal = { id: `${origin}-time-regression`, symbol: 'TURING:TURING 50', timeMs, timeLabel: '', fallbackZone: '' };
  const saved = importQualityLibrary(newQualityStudy(), [source], T, origin);
  saved.samples = saved.samples.map(s => ({ ...s, enteredAt: null, basis: 'missing' }));
  saved.selectedRowIds = qualityDisplayRows(saved).map(r => r.id);
  storage.load.mockResolvedValue({ study: saved });
  const empty: TradeSignal[] = [], tasks: QualityRunOptions[] = [];
  const run = async (options: QualityRunOptions) => { tasks.push(options); };
  const h = renderHook(() => useFishQuality('a', empty, run));
  await flush();
  expect(qualityRunSamples(h.result.current.study)).toHaveLength(1);
  expect(h.result.current.study.samples[0]).toMatchObject({ enteredAt: timeMs, basis: 'signal' });
  act(() => { void h.result.current.start(); }); await flush(1100);
  expect(tasks).toHaveLength(1);
  expect(qualityRunSamples(tasks[0].study)[0].enteredAt).toBe(timeMs);
  h.unmount();
  const persisted = storage.save.mock.calls.at(-1)![1];
  expect(persisted.samples[0].enteredAt).toBe(timeMs);
  storage.load.mockResolvedValue({ study: structuredClone(persisted) });
  const reopened = renderHook(() => useFishQuality('a', empty, run)); await flush();
  expect(reopened.result.current.study.samples[0]).toMatchObject({ enteredAt: timeMs, basis: 'signal' });
  expect(qualityRunSamples(reopened.result.current.study)).toHaveLength(1);
  reopened.unmount();
});
it('accepts mining-library signals directly without requiring a copy in the cabin',async()=>{
 const run=vi.fn(async(_o:QualityRunOptions)=>{}),empty:TradeSignal[]=[],mined=[{...signal,id:'mining-only'}];const h=renderHook(()=>useFishQuality('a',empty,run,empty,mined));await flush();expect(h.result.current.study.samples).toHaveLength(1);expect(qualityComparisonRows(h.result.current.study)[0].origins).toEqual(['mined']);chooseAndStart(h);await flush();expect(run).toHaveBeenCalledTimes(1);h.unmount();
});

it('holds a history-only notification scope during a run and releases it immediately on cancel/unmount even if the runner is still pending', async () => {
  const resolvers: (() => void)[] = [];
  const run = vi.fn(() => { expect(isNotificationHistoryOnly()).toBe(true); return new Promise<void>(resolve => resolvers.push(resolve)); });
  const h = renderHook(() => useFishQuality('a', [signal], run)); await flush(); chooseAndStart(h); await flush(1100);
  expect(isNotificationHistoryOnly()).toBe(true);
  act(() => h.result.current.cancel()); expect(isNotificationHistoryOnly()).toBe(false);
  resolvers.shift()!(); await flush();
  act(() => { void h.result.current.start(); }); expect(isNotificationHistoryOnly()).toBe(true);
  h.unmount(); expect(isNotificationHistoryOnly()).toBe(false);
  resolvers.shift()!(); await flush(); expect(isNotificationHistoryOnly()).toBe(false);
});
it('restores notification delivery after a failed quality run', async () => {
  const h = renderHook(() => useFishQuality('a', [signal], async () => { expect(isNotificationHistoryOnly()).toBe(true); throw new Error('test failure'); }));
  await flush(); chooseAndStart(h); await flush(1100);
  expect(h.result.current.error).toBe('test failure'); expect(isNotificationHistoryOnly()).toBe(false);
});

it('waits for an explicit selection and manual run, preserves it in storage, and never includes unselected/new rows', async () => {
  const options: QualityRunOptions[] = [], run = vi.fn(async (o: QualityRunOptions) => { options.push(o); });
  const other = { ...signal, id: 'b', symbol: 'BBBUSDT' };
  const h = renderHook(({ rows }) => useFishQuality('a', rows, run), { initialProps: { rows: [signal, other] } });
  await flush(); await flush(61_000); expect(run).not.toHaveBeenCalled();
  const chosen = qualityDisplayRows(h.result.current.study)[0], id = chosen.id;
  act(() => h.result.current.setSelectedRows([id])); await flush(61_000); expect(run).not.toHaveBeenCalled();
  act(() => { void h.result.current.start(); }); await flush(500);
  expect(run).toHaveBeenCalledTimes(1); expect(qualityRunSamples(options[0].study).map(r => r.id)).toEqual([chosen.signalId]);
  expect(storage.save).toHaveBeenLastCalledWith('a', expect.objectContaining({ selectedRowIds: [id] }));
  h.rerender({ rows: [signal, other, { ...signal, id: 'c', symbol: 'CCCUSDT' }] }); await flush(61_000);
  expect(options.every(o => qualityRunSamples(o.study).map(r => r.id).join() === chosen.signalId)).toBe(true);
  act(() => h.result.current.setSelectedRows([])); const calls = run.mock.calls.length;
  await flush(61_000); act(() => { void h.result.current.start(); }); await flush(); expect(run).toHaveBeenCalledTimes(calls);
});
it('freezes old trials before applying holding vetoes, reruns selected rows and rejects old callbacks',async()=>{
 const {makeQualityHoldingVeto}=await import('@/lib/fish/qualityFilters');
 const tasks:QualityRunOptions[]=[];const h=renderHook(()=>useFishQuality('a',[signal],async o=>{tasks.push(o);}));
 await flush();chooseAndStart(h);await flush();
 const id=h.result.current.study.sellPlans![0].id;act(()=>h.result.current.setRule(id,{metric:'state',direction:'<',threshold:.5}));await flush(600);act(()=>{void h.result.current.start();});await flush();
 const old=tasks.at(-1)!,row=qualityComparisonRows(old.study)[0],plan=old.study.sellPlans![0];
 const result={key:qualityResultKey(row,plan,0),sampleId:row.id,groupId:plan.id,evaluatedAt:T,status:'closed' as const,entryTime:T,entryPrice:100,endTime:T+60000,endPrice:110,returnPct:10,pnl:10};
 act(()=>old.onResult(result));expect(h.result.current.study.campaignRuns).toHaveLength(1);
 const veto=makeQualityHoldingVeto('static-drawdown','>=',10);
 act(()=>(() => { h.result.current.setFilters([]); h.result.current.setHoldingVetoes(id, [veto]); })());await flush(600);expect(tasks).toHaveLength(2);act(()=>{void h.result.current.start();});await flush();
 // 持仓否决仍只归这一套卖出方案；买前过滤不参与。
 expect(tasks.at(-1)!.study.sellPlans!.filter(p=>!p.combo).map(p=>p.holdingVetoes?.[0]?.threshold)).toEqual([10,undefined]);
 expect(h.result.current.study.campaignRuns![0].plan.holdingVetoes).toBeUndefined();
 const latestPlan=tasks.at(-1)!.study.sellPlans![0];expect(qualityResultKey(row,latestPlan,0)).not.toBe(result.key);
 act(()=>old.onResult({...result,returnPct:999}));expect(h.result.current.study.results[0].returnPct).toBe(10);
 await flush(500);expect(storage.save).toHaveBeenLastCalledWith('a',expect.objectContaining({sellPlans:expect.arrayContaining([expect.objectContaining({holdingVetoes:[veto]})])}));
});

it('saves filters without running either task, runs only after Start Filter, and keeps seller settings separate',async()=>{
 const {makeQualityBuyFilter,makeQualityHoldingVeto}=await import('@/lib/fish/qualityFilters');
 const tasks:QualityRunOptions[]=[], h=renderHook(()=>useFishQuality('a',[signal],async o=>{tasks.push(o);}));
 await flush();act(()=>h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r=>r.id)));
 const f=makeQualityBuyFilter('state:state','>',.7), plans=structuredClone(h.result.current.study.sellPlans);
 act(()=>h.result.current.setFilters([f]));await flush(600);
 expect(tasks).toHaveLength(0);expect(h.result.current.study.sellPlans).toEqual(plans);
 act(()=>{void h.result.current.startFilter();});await flush();
 expect(tasks).toHaveLength(1);expect(tasks[0].task).toBe('filter');
 act(()=>h.result.current.setFilters([{...f,threshold:.8}]));await flush(600);
 expect(tasks).toHaveLength(1);expect(h.result.current.study.sellPlans).toEqual(plans);
 const veto=makeQualityHoldingVeto('static-drawdown','>=',10);
 act(()=>h.result.current.setHoldingVetoes(plans![0].id,[veto]));await flush(600);expect(tasks).toHaveLength(1);act(()=>{void h.result.current.start();});await flush();
 expect(tasks.at(-1)!.task).toBe('monitor');
 expect(h.result.current.study.buyFilters).toEqual([{...f,threshold:.8}]);
 expect(h.result.current.study.sellPlans![0].buyFilters).toBeUndefined();
});

it('does not queue monitoring or interrupt it when only filtering settings change', async () => {
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush(); chooseAndStart(h); await flush();
  act(() => h.result.current.setFilters([])); await flush(600);
  expect(tasks[0].signal.aborted).toBe(false); expect(tasks).toHaveLength(1);
  releases.shift()!(); await flush();
  expect(tasks).toHaveLength(1);
});

it('filters fully cached trades without calling the runner, including after restoring saved results', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const f = makeQualityBuyFilter('state:state', '>', .7);
  const run = vi.fn(async (o: QualityRunOptions) => {
    for (const row of qualityRunSamples(o.study)) {
      o.onFilterReading?.({ key: qualityFilterReadingKey(row, f), value: .75 });
      for (const plan of o.study.sellPlans!) o.onResult({ key: qualityResultKey(row, plan, o.study.observeHours), sampleId: row.id, groupId: plan.id, evaluatedAt: T, status: 'open', entryTime: T, entryPrice: 100, returnPct: 1 });
    }
  });
  const {enableQualityComparison} = await import('@/lib/fish/qualityComparison');
  const initial = enableQualityComparison(importQualityFish(newQualityStudy(T),[signal]));
  initial.sellPlans![0].buyFilters = [f];
  storage.load.mockResolvedValue({study:initial});
  const h = renderHook(() => useFishQuality('a', [signal], run)); await flush(); chooseAndStart(h); await flush();
  const planId = h.result.current.study.sellPlans![0].id;
  act(() => h.result.current.setFilters([f])); await flush(600);
  expect(run).toHaveBeenCalledTimes(1);
  const saved = h.result.current.study; h.unmount();
  storage.load.mockResolvedValue({ study: saved });
  const restored = renderHook(() => useFishQuality('a', [], run)); await flush();
  act(() => restored.result.current.setFilters([{ ...f, threshold: .8 }])); await flush(600);
  expect(run).toHaveBeenCalledTimes(1);
  expect(restored.result.current.study.results).toEqual(saved.results);
});

it('finishes the frozen selection after rows change, preserving results of deselected rows', async () => {
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const other = { ...signal, id: 'b', symbol: 'BBBUSDT' };
  const h = renderHook(() => useFishQuality('a', [signal, other], async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush(); chooseAndStart(h); await flush();
  const task = tasks[0], rows = qualityRunSamples(task.study), plan = task.study.sellPlans![0];
  act(() => h.result.current.setSelectedRows([]));
  await flush(61_000);
  expect(task.signal.aborted).toBe(false); expect(h.result.current.running).toBe(true);
  for (const row of rows) act(() => task.onResult({ key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, evaluatedAt: T, status: 'open', entryTime: T, entryPrice: 100, returnPct: 1 }));
  expect(h.result.current.study.results).toHaveLength(2);
  await flush(500);
  expect(storage.save).toHaveBeenLastCalledWith('a', expect.objectContaining({ results: expect.arrayContaining([expect.objectContaining({ sampleId: rows[1].id })]) }));
  releases.shift()!(); await flush();
  expect(h.result.current.running).toBe(false); expect(tasks).toHaveLength(1);
});

it('pauses an old rule on save, preserves its completed work and waits for a manual start', async () => {
  const tasks:QualityRunOptions[]=[],releases:(()=>void)[]=[];
  const h=renderHook(()=>useFishQuality('a',[signal],async o=>{tasks.push(o);await new Promise<void>(resolve=>releases.push(resolve));}));
  await flush();act(()=>h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r=>r.id)));
  const id=h.result.current.study.sellPlans![0].id;act(()=>h.result.current.setRule(id,{metric:'state',direction:'<',threshold:.5}));await flush(600);expect(tasks).toHaveLength(0);
  act(()=>{void h.result.current.start();});await flush();const old=tasks[0],row=qualityRunSamples(old.study)[0],plan=old.study.sellPlans![0];
  const result={key:qualityResultKey(row,plan,0),sampleId:row.id,groupId:id,evaluatedAt:T,status:'closed' as const,entryTime:T,entryPrice:100,endTime:T+60000,endPrice:110,returnPct:10,pnl:10};act(()=>old.onResult(result));
  act(()=>h.result.current.setRule(id,{metric:'state',direction:'<',threshold:.4}));await flush(61000);
  expect(old.signal.aborted).toBe(true);expect(tasks).toHaveLength(1);expect(h.result.current.running).toBe(false);expect(h.result.current.study.campaignRuns![0].plan.rule?.threshold).toBe(.5);expect(h.result.current.study.monitorLibrary!.rounds[0].state).toBe('paused');
  act(()=>old.onResult({...result,returnPct:999}));expect(h.result.current.study.results.some(r=>r.returnPct===999)).toBe(false);
  act(()=>{void h.result.current.start();});await flush();expect(tasks).toHaveLength(2);expect(tasks[1].study.sellPlans![0].rule?.threshold).toBe(.4);
  releases.shift()!();await flush();expect(h.result.current.running).toBe(true);act(()=>h.result.current.cancel());releases.shift()!();await flush();
});

it('archives before restarting with the latest selection and settings, rejects late old callbacks and drops pending follow-ups', async () => {
  const { makeQualityBuyFilter, makeQualityHoldingVeto } = await import('@/lib/fish/qualityFilters');
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const fish = [signal, { ...signal, id: 'b', symbol: 'BBBUSDT' }];
  const h = renderHook(() => useFishQuality('a', fish, async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush();
  act(() => h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id)));
  const id = h.result.current.study.sellPlans![0].id;
  act(() => h.result.current.setRule(id, { metric: 'state', direction: '<', threshold: .5 })); await flush(600);act(()=>{void h.result.current.start();});await flush();
  const old = tasks[0], row = qualityRunSamples(old.study)[0], plan = old.study.sellPlans![0];
  const prior = { key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: id, evaluatedAt: T, status: 'closed' as const, complete: true, entryTime: T, entryPrice: 100, endTime: T + 60000, endPrice: 110, returnPct: 10, pnl: 10 };
  act(() => { old.onResult(prior); old.onProgress({ done: 1, total: 4, current: 'AAAUSDT' }); });
  act(() => h.result.current.setRule(id, { metric: 'state', direction: '<', threshold: .4 }));
  act(() => h.result.current.setObserveHours(12));
  const f = makeQualityBuyFilter('state:state', '>', .8), veto = makeQualityHoldingVeto('static-drawdown', '>=', 5);
  act(() => (() => { h.result.current.setFilters([f]); h.result.current.setHoldingVetoes(id, [veto]); })());
  act(() => h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).filter(r => r.source.symbol === 'BBBUSDT').map(r => r.id)));
  const def = { ...STATE_DEF, formula: STATE_DEF.formula.replace('wb = 1 ', 'wb = 3 ') };
  localStorage.setItem('sim_anon_' + FEATURES_KEY, JSON.stringify([def]));
  act(() => { void h.result.current.restart(); });
  expect(old.signal.aborted).toBe(true);await flush();
  expect(tasks).toHaveLength(2); expect(old.signal.aborted).toBe(true);
  const next = tasks[1];
  expect(next.mode).toBe('restart');
  expect(qualityRunSamples(next.study).map(r => r.source.symbol)).toEqual(['BBBUSDT']);
  expect(next.study.observeHours).toBe(12);
  expect(next.study.sellPlans![0]).toMatchObject({rule:{threshold:.4},holdingVetoes:[veto]});
  expect(next.study.buyFilters).toEqual([makeQualityBuyFilter('state:state', '>', .8)]);expect(next.study.sellPlans![0].buyFilters).toBeUndefined();
  expect(next.study.sellPlans![0].snapshot.definitionKey).toBe(definitionKey({ ...def, interval: '5m' }));
  expect(h.result.current.progress).toEqual({ done: 0, total: 2, current: '' });
  expect(h.result.current.study.campaignRuns![0].result).toEqual(prior);
  act(() => { old.onResult({ ...prior, returnPct: 999 }); old.onProgress({ done: 999, total: 999, current: 'old' }); old.onFilterReading?.({ key: 'late', value: 999 }); });
  releases.shift()!(); await flush();
  expect(h.result.current.running).toBe(true); expect(h.result.current.progress?.done).toBe(0);
  expect(h.result.current.study.campaignRuns![0].result).toEqual(prior);
  expect(h.result.current.study.filterReadings?.some(r => r.key === 'late')).not.toBe(true);
  releases.shift()!(); await flush(1000);
  expect(tasks.filter(t => t.task === 'monitor')).toHaveLength(2); expect(h.result.current.running).toBe(false);
  expect(tasks.filter(t => t.task === 'filter')).toHaveLength(0); expect(h.result.current.filterRunning).toBe(false);
  act(() => { void h.result.current.restart(); }); await flush();expect(tasks).toHaveLength(3);
  expect(tasks[2].mode).toBe('restart');
  const nextRow = qualityRunSamples(next.study)[0], nextPlan = next.study.sellPlans![0];
  act(() => next.onResult({ ...prior, key: qualityResultKey(nextRow, nextPlan, 12), sampleId: nextRow.id, returnPct: 999 }));
  expect(h.result.current.study.results.some(r => r.returnPct === 999)).toBe(false);
  act(() => { h.result.current.cancel(); h.result.current.cancelFilter(); }); releases.forEach(resolve => resolve()); await flush();
});

it('pause invalidates a pending settings run instead of restarting after the delay', async () => {
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); })); await flush();
  act(() => h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id)));
  act(() => h.result.current.setRule(h.result.current.study.sellPlans![0].id, { metric: 'state', direction: '<', threshold: .5 }));
  act(() => h.result.current.cancel()); await flush(61_000);
  expect(tasks).toHaveLength(0);
});
// 【用户要求】2026-10-26「动态最大回撤这里改了数值之后为啥不起作用」：后台正在跑时改否决条件，立刻按新阈值重新开始
it('saves changed holding vetoes, pauses the old batch and restarts only on manual Start', async () => {
  const { makeQualityHoldingVeto } = await import('@/lib/fish/qualityFilters');
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush();
  act(() => h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id)));
  const id = h.result.current.study.sellPlans![0].id;
  act(() => h.result.current.setRule(id, { metric: 'state', direction: '<', threshold: .5 })); await flush(600);act(()=>{void h.result.current.start();});await flush();
  expect(tasks).toHaveLength(1);
  act(() => (() => { h.result.current.setFilters([]); h.result.current.setHoldingVetoes(id, [makeQualityHoldingVeto('dynamic-drawdown', '>=', 10)]); })()); await flush(600);
  expect(tasks[0].signal.aborted).toBe(true);
  expect(tasks).toHaveLength(1);act(()=>{void h.result.current.start();});await flush();
  expect(tasks).toHaveLength(2);
  expect(tasks[1].study.sellPlans!.find(p => p.id === id)!.holdingVetoes?.[0]).toMatchObject({ kind: 'dynamic-drawdown', threshold: 10 });
  act(() => h.result.current.cancel()); releases.forEach(r => r()); await flush();
});

it('runs filtering and monitoring concurrently with separate progress, cancellation and late-callback guards', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush();
  const f = makeQualityBuyFilter('state:state', '>', .7);
  act(() => {
    h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id));
    h.result.current.setFilters([f]);
    void h.result.current.startFilter();
    void h.result.current.start();
  });
  await flush(600);
  expect(tasks).toHaveLength(2);
  const filtering = tasks.find(t => t.task === 'filter')!, monitoring = tasks.find(t => t.task === 'monitor')!;
  expect(h.result.current.filterRunning).toBe(true); expect(h.result.current.running).toBe(true);
  act(() => { filtering.onProgress({ done: 1, total: 2, current: 'filter' }); monitoring.onProgress({ done: 0, total: 2, current: 'monitor' }); });
  expect(h.result.current.filterProgress?.done).toBe(1); expect(h.result.current.progress?.done).toBe(0);
  const row = qualityRunSamples(filtering.study)[0], plan = filtering.study.sellPlans![0], key = qualityFilterReadingKey(row, f);
  act(() => {
    filtering.onFilterReading?.({ key, value: .9 });
    monitoring.onFilterReading?.({ key, error: 'temporary request error' });
    filtering.onResult({ key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, status: 'closed', evaluatedAt: T, returnPct: 999 });
  });
  expect(h.result.current.study.filterReadings?.find(r => r.key === key)?.value).toBe(.9);
  expect(h.result.current.study.results).toHaveLength(0);
  act(() => h.result.current.cancelFilter());
  expect(filtering.signal.aborted).toBe(true); expect(monitoring.signal.aborted).toBe(false);
  act(() => { filtering.onProgress({ done: 999, total: 999, current: 'late' }); filtering.onFilterReading?.({ key: 'late', value: 999 }); });
  expect(h.result.current.filterProgress?.done).toBe(1); expect(h.result.current.study.filterReadings?.some(r => r.key === 'late')).toBe(false);
  // A second uncached condition makes another filter batch, while the old aborted runner is still pending.
  act(() => { h.result.current.setFilters([f, makeQualityBuyFilter('cda:CDA', '>', 0)]); void h.result.current.startFilter(); });
  const next = tasks.at(-1)!; expect(next.task).toBe('filter'); expect(tasks).toHaveLength(3);
  act(() => h.result.current.cancel());
  expect(monitoring.signal.aborted).toBe(true); expect(next.signal.aborted).toBe(false); expect(h.result.current.filterRunning).toBe(true);
  act(() => h.result.current.cancelFilter()); releases.forEach(resolve => resolve()); await flush(1000);
  expect(tasks).toHaveLength(3); expect(h.result.current.filterRunning).toBe(false); expect(h.result.current.running).toBe(false);
});

it('aborts both independent tasks on account change and rejects their late writes', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const h = renderHook(({ owner, rows }) => useFishQuality(owner, rows, async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }), { initialProps: { owner: 'a', rows: [signal] } });
  await flush();
  act(() => {
    h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id));
    h.result.current.setFilters([makeQualityBuyFilter('state:state', '>', .7)]);
    void h.result.current.startFilter(); void h.result.current.start();
  });
  h.rerender({ owner: 'b', rows: [] }); await flush();
  expect(tasks).toHaveLength(2); expect(tasks.every(t => t.signal.aborted)).toBe(true);
  act(() => { for (const t of tasks) t.onFilterReading?.({ key: 'old-account', value: 999 }); });
  releases.forEach(resolve => resolve()); await flush(1000);
  expect(h.result.current.study.filterReadings ?? []).toEqual([]); expect(h.result.current.running).toBe(false); expect(h.result.current.filterRunning).toBe(false);
});

it('imports mined rows without implicitly starting monitoring', async () => {
  const run = vi.fn(async () => {});
  const h = renderHook(({ rows }) => useFishQuality('a', rows, run), { initialProps: { rows: [] as TradeSignal[] } });
  await flush(); h.rerender({ rows: [{ ...signal, mined: { anchorMs: T } }] }); await flush(1000);
  expect(h.result.current.study.selectedRowIds?.length).toBeGreaterThan(0); expect(run).not.toHaveBeenCalled();
});

it('saves every completed monitoring round immediately, reuses identical records and separates new settings', async () => {
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush(); chooseAndStart(h); await flush();
  const task = tasks[0], row = qualityRunSamples(task.study)[0], plan = task.study.sellPlans![0];
  const value = { key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, evaluatedAt: T, status: 'open' as const, entryTime: T, entryPrice: 100, returnPct: 1 };
  act(() => task.onResult(value)); releases.shift()!(); await flush();
  expect(h.result.current.study.monitorLibrary!.rounds).toHaveLength(1);
  expect(h.result.current.study.monitorLibrary!.rounds[0].state).toBe('complete');
  expect(storage.save).toHaveBeenCalledWith('a', expect.objectContaining({ monitorLibrary: expect.objectContaining({ rounds: [expect.objectContaining({ state: 'complete' })] }) }));
  const count = h.result.current.study.monitorLibrary!.records.length;
  act(() => { void h.result.current.start(); }); releases.shift()!(); await flush();
  expect(h.result.current.study.monitorLibrary!.rounds).toHaveLength(2); expect(h.result.current.study.monitorLibrary!.records).toHaveLength(count);
  act(() => h.result.current.setRule(plan.id, { metric: plan.metric, direction: '<', threshold: .42 })); await flush(600);expect(tasks).toHaveLength(2);act(()=>{void h.result.current.start();});await flush();
  releases.shift()!(); await flush();
  expect(h.result.current.study.monitorLibrary!.rounds).toHaveLength(3);
  expect(h.result.current.study.monitorLibrary!.records.length).toBeGreaterThan(count);
  expect(h.result.current.study.monitorLibrary!.records.some(r => r.result?.returnPct === 1)).toBe(true);
});
it('immediately archives partial work on pause and restart even if the old runner never settles', async () => {
  const tasks: QualityRunOptions[] = [], releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(resolve => releases.push(resolve)); }));
  await flush(); chooseAndStart(h); await flush();
  const old = tasks[0], row = qualityRunSamples(old.study)[0], plan = old.study.sellPlans![0];
  const value = { key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, evaluatedAt: T, status: 'open' as const, entryTime: T, entryPrice: 100, returnPct: 1 };
  act(() => old.onResult(value)); act(() => { void h.result.current.restart(); }); await flush();
  expect(old.signal.aborted).toBe(true); expect(h.result.current.study.monitorLibrary!.rounds.map(r => r.state)).toEqual(['paused', 'running']);
  act(() => old.onResult({ ...value, returnPct: 999 }));
  expect(h.result.current.study.monitorLibrary!.records.some(r => r.result?.returnPct === 999)).toBe(false);
  act(() => h.result.current.cancel()); await flush();
  expect(h.result.current.study.monitorLibrary!.rounds.every(r => r.state === 'paused')).toBe(true);
  expect(storage.save).toHaveBeenCalledWith('a', expect.objectContaining({ monitorLibrary: expect.objectContaining({ rounds: expect.arrayContaining([expect.objectContaining({ state: 'paused' })]) }) }));
  releases.forEach(resolve => resolve()); await flush();
});

it('keeps a completed round in memory and reports a failed durable save instead of silently losing it', async () => {
  storage.save.mockResolvedValue(false);
  const h = renderHook(() => useFishQuality('a', [signal], async () => {}));
  await flush(); chooseAndStart(h); await flush();
  expect(h.result.current.study.monitorLibrary!.rounds[0].state).toBe('complete');
  expect(h.result.current.warning).toContain('监测库未能保存');
  storage.save.mockResolvedValue(true); await flush(16000);
  expect(h.result.current.warning).toBe(''); expect(storage.save).toHaveBeenCalledWith('a', expect.objectContaining({ monitorLibrary: expect.objectContaining({ rounds: [expect.objectContaining({ state: 'complete' })] }) }));
});

// 【用户要求】2026-10-27「买前过滤、持仓监测都只针对被选中的数据」：范围 = 已勾选 ∩ 当前筛选下可见
it('runs monitoring and filtering only on checked rows inside the current view, and widens again when the view resets', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const other: TradeSignal = { ...signal, id: 'b', symbol: 'BBBUSDT', timeMs: T - 3_600_000, fish: { ...signal.fish!, cutoffMs: T - 3_600_000 } };
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal, other], async o => { tasks.push(o); }));
  await flush();
  const rows = qualityDisplayRows(h.result.current.study);
  expect(rows).toHaveLength(2);
  act(() => h.result.current.setSelectedRows(rows.map(r => r.id)));
  // 视图只剩 BBB（例如按标的筛选）：两条都勾着，只处理 BBB
  act(() => h.result.current.setScope([rows.find(r => r.source.symbol === 'BBBUSDT')!.id]));
  act(() => { void h.result.current.start(); }); await flush();
  expect(qualityRunSamples(tasks[0].study).map(s => s.source.symbol)).toEqual(['BBBUSDT']);
  // 勾选本身不变
  expect(h.result.current.study.selectedRowIds).toHaveLength(2);
  // 买前过滤同样只处理范围内的
  const plan = h.result.current.study.sellPlans![0];
  act(() => {h.result.current.setFilters([makeQualityBuyFilter('state:state', '>', .7)]);void h.result.current.startFilter();}); await flush(600);
  const filterTask = tasks.find(t => t.task === 'filter')!;
  expect(qualityRunSamples(filterTask.study).map(s => s.source.symbol)).toEqual(['BBBUSDT']);
  // 筛选范围内一条都没勾：不启动
  const count = tasks.length;
  act(() => h.result.current.setScope([]));
  act(() => { void h.result.current.start(); }); await flush();
  expect(tasks).toHaveLength(count);
  // 视图恢复全部：两条都处理
  act(() => h.result.current.setScope(rows.map(r => r.id)));
  act(() => { void h.result.current.start(); }); await flush();
  expect(qualityRunSamples(tasks.at(-1)!.study).map(s => s.source.symbol).sort()).toEqual(['AAAUSDT', 'BBBUSDT']);
});

it('freezes the selected entries for both tasks and rejects readings/results for unselected entries', async () => {
  const {makeQualityBuyFilter} = await import('@/lib/fish/qualityFilters');
  const {qualityFilterReadingKey} = await import('@/lib/fish/quality');
  const {enableQualityComparison} = await import('@/lib/fish/qualityComparison');
  const saved = enableQualityComparison(importQualityFish(newQualityStudy(T),[signal,{...signal,id:'b',symbol:'BBBUSDT'}]));
  const f = makeQualityBuyFilter('state:state','>',.7);
  saved.sellPlans = saved.sellPlans!.map(p=>({...p,buyFilters:[f],rule:{metric:p.metric,direction:'<',threshold:.5}}));
  storage.load.mockResolvedValue({study:saved});
  const tasks: QualityRunOptions[] = [], releases: (()=>void)[] = [];
  const h = renderHook(()=>useFishQuality('a',[],async o=>{tasks.push(o); await new Promise<void>(resolve=>releases.push(resolve));}));
  await flush();
  const displays=qualityDisplayRows(h.result.current.study), selected=displays.find(r=>r.source.symbol==='BBBUSDT')!;
  act(()=>{h.result.current.setSelectedRows([selected.id]);void h.result.current.startFilter();void h.result.current.start();});
  await flush();expect(tasks).toHaveLength(2);
  for(const t of tasks) expect(qualityRunSamples(t.study).map(r=>r.source.symbol)).toEqual(['BBBUSDT']);
  const monitor=tasks.find(t=>t.task==='monitor')!, filtering=tasks.find(t=>t.task==='filter')!;
  const all=qualityComparisonRows(monitor.study), a=all.find(r=>r.source.symbol==='AAAUSDT')!, b=all.find(r=>r.source.symbol==='BBBUSDT')!, plan=monitor.study.sellPlans![0];
  act(()=>{
    for(const task of tasks) task.onFilterReading?.({key:qualityFilterReadingKey(a,f),value:999});
    monitor.onResult({key:qualityResultKey(a,plan,0),sampleId:a.id,groupId:plan.id,status:'closed',evaluatedAt:T,returnPct:999});
    filtering.onFilterReading?.({key:qualityFilterReadingKey(b,f),value:.9});
    monitor.onResult({key:qualityResultKey(b,plan,0),sampleId:b.id,groupId:plan.id,status:'closed',evaluatedAt:T,returnPct:2});
  });
  expect(h.result.current.study.filterReadings?.map(r=>r.key)).toEqual([qualityFilterReadingKey(b,f)]);
  expect(h.result.current.study.results.map(r=>r.sampleId)).toEqual([b.id]);
  expect(h.result.current.study.monitorLibrary?.records.every(r=>r.source.symbol==='BBBUSDT')).toBe(true);
  expect(h.result.current.study.filterLibrary?.records.every(r=>r.source.symbol==='BBBUSDT')).toBe(true);
  act(()=>{h.result.current.cancel();h.result.current.cancelFilter();});releases.forEach(r=>r());await flush();
  act(()=>{h.result.current.setSelectedRows([]);void h.result.current.startFilter();void h.result.current.start();});await flush();expect(tasks).toHaveLength(2);
});

it('reports incomplete filter readings, preserves valid data, and closes a later retry as complete without monitoring',async()=>{
 const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
 const {qualityFilterReadingKey}=await import('@/lib/fish/quality');
 const a=makeQualityBuyFilter('state:state','>',.7),b=makeQualityBuyFilter('cda:CDA','>',0);
 const tasks:QualityRunOptions[]=[];const run=vi.fn(async(o:QualityRunOptions)=>{tasks.push(o);const row=qualityRunSamples(o.study)[0],f=tasks.length===1?a:b;o.onFilterReading?.({key:qualityFilterReadingKey(row,f),value:tasks.length===1?.9:5});});
 const h=renderHook(()=>useFishQuality('a',[signal],run));await flush();
 act(()=>{h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r=>r.id));h.result.current.setFilters([a,b]);void h.result.current.startFilter();});await flush();
 expect(h.result.current.filterError).toContain('1 项');expect(h.result.current.study.filterLibrary?.rounds.at(-1)?.state).toBe('failed');
 expect(h.result.current.study.results).toEqual([]);expect(h.result.current.study.filterReadings).toHaveLength(1);
 act(()=>{void h.result.current.startFilter();});await flush();
 expect(tasks[1].study.filterReadings).toHaveLength(1);expect(tasks.every(t=>t.task==='filter')).toBe(true);
 expect(h.result.current.filterError).toBe('');expect(h.result.current.study.filterLibrary?.rounds.at(-1)?.state).toBe('complete');expect(h.result.current.study.filterReadings).toHaveLength(2);
});
it('archives previous results and applies mirror and vetoes in one selected monitor run, without changing filters or other plans',async()=>{
 const tasks:QualityRunOptions[]=[],h=renderHook(()=>useFishQuality('a',[signal],async o=>{tasks.push(o);}));
 await flush();chooseAndStart(h);await flush();
 const id=h.result.current.study.sellPlans![0].id;
 const beforeFilters=structuredClone(h.result.current.study.buyFilters),other=structuredClone(h.result.current.study.sellPlans![1]);
 const mirror={enabled:true,gainPct:8,sellPct:25};
 act(()=>h.result.current.setHoldingVetoes(id,[],mirror));await flush(600);expect(tasks).toHaveLength(1);act(()=>{void h.result.current.start();});await flush();
 expect(tasks.at(-1)!.task).toBe('monitor');expect(tasks.at(-1)!.study.sellPlans![0].mirrorTakeProfit).toEqual(mirror);
 expect(h.result.current.study.sellPlans![1]).toEqual(other);expect(h.result.current.study.buyFilters).toEqual(beforeFilters);
 const count=tasks.length;act(()=>h.result.current.setHoldingVetoes(id,[],mirror));await flush(600);expect(tasks).toHaveLength(count);
 expect(()=>act(()=>h.result.current.setHoldingVetoes(id,[],{...mirror,sellPct:101}))).toThrow('100%');
});


it('adds and edits dynamic sell plans, aborts obsolete batches and preserves removal and history on reload', async () => {
  const { makeQualitySellPlan } = await import('@/lib/fish/qualitySellPlans');
  const { BUILTIN_FEATURES } = await import('@/lib/deepDig/features');
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async task => {
    tasks.push(task); await new Promise<void>(resolve => task.signal.addEventListener('abort', () => resolve()));
  }));
  await flush();
  act(() => h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id)));
  const added = makeQualitySellPlan('mbi-bear:MBI_bear', '<', -.5, BUILTIN_FEATURES, undefined, 'my-bear');
  act(() => h.result.current.setSellPlans([...h.result.current.study.sellPlans!, added]));
  await flush(600);expect(tasks).toHaveLength(0);act(()=>{void h.result.current.start();});await flush();
  expect(tasks).toHaveLength(1);
  const old = tasks[0], row = qualityRunSamples(old.study)[0], plan = old.study.sellPlans!.find(p => p.id === 'my-bear')!;
  expect(plan).toMatchObject({ rule: { threshold: -.5 }, snapshot: { featureId: 'mbi-bear' } });
  const prior = { key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, evaluatedAt: T, status: 'closed' as const, complete: true, entryTime: T, entryPrice: 100, endTime: T + 60000, endPrice: 99, returnPct: -1, pnl: -1 };
  act(() => old.onResult(prior));
  const edited = makeQualitySellPlan('ctba-bear:CTBA_bear', '<', -20, BUILTIN_FEATURES, added);
  act(() => h.result.current.setSellPlans([...h.result.current.study.sellPlans!.filter(p => p.id !== added.id), edited]));
  expect(old.signal.aborted).toBe(true);
  await flush(600);expect(tasks).toHaveLength(1);act(()=>{void h.result.current.start();});await flush();
  expect(tasks[1].study.sellPlans!.find(p => p.id === added.id)).toMatchObject({ metric: 'CTBA_bear', rule: { threshold: -20 } });
  expect(h.result.current.study.campaignRuns!.some(run => run.result.returnPct === -1)).toBe(true);
  act(() => old.onResult({ ...prior, returnPct: 999 }));
  expect(h.result.current.study.results.some(r => r.returnPct === 999)).toBe(false);
  act(() => h.result.current.setSellPlans([]));
  await flush(600);
  expect(h.result.current.study.sellPlans).toEqual([]);
  expect(h.result.current.study.sellPlansConfigured).toBe(true);
  const saved = structuredClone(h.result.current.study);
  h.unmount();
  storage.load.mockResolvedValue({ study: saved });
  const restored = renderHook(() => useFishQuality('a', [signal], vi.fn(async () => {})));
  await flush(); expect(restored.result.current.study.sellPlans).toEqual([]); restored.unmount();
});

it('saves per-plan addition settings, immediately rejects obsolete monitoring results and preserves them on reload',async()=>{
 const {defaultQualityAddition}=await import('@/lib/fish/qualityAddition');
 const tasks:QualityRunOptions[]=[];
 const h=renderHook(()=>useFishQuality('a',[signal],async task=>{tasks.push(task);await new Promise<void>(resolve=>task.signal.addEventListener('abort',()=>resolve()));}));
 await flush();chooseAndStart(h);await flush();const old=tasks[0],plan=old.study.sellPlans![0],row=qualityRunSamples(old.study)[0];
 const addition={...defaultQualityAddition(),enabled:true,minGainPct:5};
 act(()=>h.result.current.setHoldingVetoes(plan.id,[],undefined,addition));expect(old.signal.aborted).toBe(true);await flush(600);expect(tasks).toHaveLength(1);act(()=>{void h.result.current.start();});await flush();
 expect(tasks[1].study.sellPlans![0].addition).toEqual(addition);expect(tasks[1].study.sellPlans![1].addition).toBeUndefined();
 act(()=>old.onResult({key:qualityResultKey(row,plan,0),sampleId:row.id,groupId:plan.id,evaluatedAt:T,status:'closed',complete:true,entryTime:T,entryPrice:100,endTime:T+60000,endPrice:999,pnl:899,returnPct:899}));
 expect(h.result.current.study.results.some(r=>r.returnPct===899)).toBe(false);
 const saved=structuredClone(h.result.current.study);act(()=>h.result.current.cancel());h.unmount();storage.load.mockResolvedValue({study:saved});
 const restored=renderHook(()=>useFishQuality('a',[signal],vi.fn(async()=>{})));await flush();expect(restored.result.current.study.sellPlans![0].addition).toEqual(addition);restored.unmount();
});

it('saves all seller parameters durably without running, then starts once with the complete final configuration',async()=>{
 const {makeQualityHoldingVeto}=await import('@/lib/fish/qualityFilters');const tasks:QualityRunOptions[]=[],h=renderHook(()=>useFishQuality('a',[signal],async o=>{tasks.push(o);}));await flush();
 act(()=>h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r=>r.id)));const id=h.result.current.study.sellPlans![0].id;
 act(()=>h.result.current.setRule(id,{metric:'state',direction:'<',threshold:.42}));await flush(600);expect(tasks).toHaveLength(0);
 const combo=h.result.current.study.sellPlans!.find(p=>p.combo)!;act(()=>h.result.current.setCombo(combo.id,{metric:combo.metric,direction:'<',threshold:1},{...combo.combo!,switchPct:8}));await flush(600);expect(tasks).toHaveLength(0);
 const veto=makeQualityHoldingVeto('static-drawdown','>=',7);act(()=>h.result.current.setHoldingVetoes(id,[veto],{enabled:true,gainPct:6,sellPct:50}));await flush(600);expect(tasks).toHaveLength(0);
 act(()=>h.result.current.setSellPlans(h.result.current.study.sellPlans!.map(p=>({...p,label:p.label+' 已调整'}))));act(()=>h.result.current.setObserveHours(12));await flush(61000);expect(tasks).toHaveLength(0);
 expect(storage.save).toHaveBeenLastCalledWith('a',expect.objectContaining({observeHours:12,sellPlans:expect.arrayContaining([expect.objectContaining({id,rule:{metric:'state',direction:'<',threshold:.42},holdingVetoes:[veto]})])}));
 act(()=>{void h.result.current.start();});await flush();expect(tasks).toHaveLength(1);expect(tasks[0].study.observeHours).toBe(12);expect(tasks[0].study.sellPlans!.find(p=>p.id===id)).toMatchObject({rule:{threshold:.42},holdingVetoes:[veto],mirrorTakeProfit:{gainPct:6,sellPct:50}});expect(tasks[0].study.sellPlans!.find(p=>p.id===combo.id)!.combo!.switchPct).toBe(8);
});

it('keeps failed account restoration unready and never persists an empty replacement',async()=>{
 storage.load.mockRejectedValueOnce(new Error('账号研究恢复超时，原数据仍保留，请重试。'));
 const h=renderHook(()=>useFishQuality('a',[signal],vi.fn(async()=>{})));await flush(1000);
 expect(h.result.current.ready).toBe(false);expect(h.result.current.error).toContain('原数据仍保留');
 act(()=>window.dispatchEvent(new Event('pagehide')));h.unmount();expect(storage.save).not.toHaveBeenCalled();
});

it('retries a failed account load before enabling editing', async () => {
  const study = {...newQualityStudy(), observeHours: 72};
  storage.load.mockRejectedValueOnce(new Error('账号研究恢复超时')).mockResolvedValueOnce({study});
  const h = renderHook(() => useFishQuality('a', [], vi.fn(async () => {})));
  await flush();
  expect(h.result.current.ready).toBe(false);
  expect(storage.save).not.toHaveBeenCalled();
  act(() => h.result.current.retryStudyLoad());
  await flush();
  expect(storage.load).toHaveBeenCalledTimes(2);
  expect(h.result.current.ready).toBe(true);
  expect(h.result.current.error).toBe('');
  expect(h.result.current.study.observeHours).toBe(72);
});

// 【用户要求】2026-11-02 组合表「清除」：两边互不影响；监测结果先归档再清，过滤只清当前读数
it('clears filter readings and monitor results independently without stopping the other task', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(() => {}); }));
  await flush();
  const f = makeQualityBuyFilter('state:state', '>', .7);
  act(() => { h.result.current.setSelectedRows(qualityDisplayRows(h.result.current.study).map(r => r.id)); h.result.current.setFilters([f]); void h.result.current.startFilter(); void h.result.current.start(); });
  await flush(600);
  const filtering = tasks.find(t => t.task === 'filter')!, monitoring = tasks.find(t => t.task === 'monitor')!;
  const row = qualityRunSamples(monitoring.study)[0], plan = monitoring.study.sellPlans![0];
  act(() => { filtering.onFilterReading?.({ key: qualityFilterReadingKey(row, f), value: .9 }); monitoring.onResult({ key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, status: 'closed', evaluatedAt: T, returnPct: 5 }); });
  expect(h.result.current.study.filterReadings).toHaveLength(1); expect(h.result.current.study.results).toHaveLength(1);
  act(() => h.result.current.clearFilterResults());
  expect(h.result.current.study.filterReadings).toEqual([]); expect(h.result.current.study.results).toHaveLength(1);
  expect(filtering.signal.aborted).toBe(true); expect(monitoring.signal.aborted).toBe(false); expect(h.result.current.running).toBe(true);
  // 【用户要求】2026-11-03 清除组合表的数据不影响监测库：监测库存的是独立副本，清除前后逐条相同
  const library = h.result.current.study.monitorLibrary!;expect(library.records.some(r => r.result?.returnPct === 5)).toBe(true);
  act(() => h.result.current.clearMonitorResults());
  expect(h.result.current.study.results).toEqual([]); expect(monitoring.signal.aborted).toBe(true);
  // 清除会把这一轮记成暂停，只有 updatedAt 变；记录内容逐条不变
  const content = (rs: typeof library.records) => rs.map(({ updatedAt: _u, ...r }) => r);
  expect(content(h.result.current.study.monitorLibrary!.records)).toEqual(content(library.records));
  expect(h.result.current.study.monitorLibrary!.records.some(r => r.result?.returnPct === 5)).toBe(true);
});

// 【用户要求】2026-11-02 方案模板：存 / 删模板只改模板库，不暂停、不重算正在运行的监测
it('saves and deletes plan templates without pausing a running monitor', async () => {
  const { activeQualityPlanTemplates } = await import('@/lib/fish/qualityPlanTemplates');
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(() => {}); }));
  await flush(); chooseAndStart(h); await flush(600);
  const monitoring = tasks.find(t => t.task === 'monitor')!, plan = h.result.current.study.sellPlans![0];
  act(() => h.result.current.savePlanTemplate(plan.id, '好组合'));
  const [t] = activeQualityPlanTemplates(h.result.current.study);
  expect(t).toMatchObject({ name: '好组合', holdingEdition: 'new', plan: { id: plan.id, label: plan.label } }); expect(monitoring.signal.aborted).toBe(false); expect(h.result.current.running).toBe(true);
  expect(() => h.result.current.savePlanTemplate('missing', 'x')).toThrow('先保存');
  act(() => h.result.current.deletePlanTemplate(t.id));
  expect(activeQualityPlanTemplates(h.result.current.study)).toEqual([]); expect(monitoring.signal.aborted).toBe(false);
});

it('confirms new holding templates only after durable account storage and never replaces an in-use plan',async()=>{
  const catalog = await import('@/hooks/useQualityPlanCatalog');
  const {freezeQualityPlan} = await import('@/lib/fish/qualityPlanVersions');
  const persist=vi.spyOn(catalog,'saveDurableQualityPlanCatalog');
  try {
    const h=renderHook(()=>useFishQuality('holding-test', [signal], async()=>{}));
    await flush();
    const before=structuredClone(h.result.current.study.sellPlans!);
    const draft=freezeQualityPlan({...before[0],id:'draft',mirrorTakeProfit:{enabled:true,gainPct:2,sellPct:63.636364}});
    persist.mockRejectedValueOnce(Error('not durable'));
    await act(async()=>{await expect(h.result.current.saveHoldingTemplate(draft,'副本')).rejects.toThrow('模板未保存');});
    expect(h.result.current.templateCatalog.some(t=>t.name==='副本')).toBe(false);
    const stale=structuredClone(draft);
    stale.frozenVersions![0].version='future-v1';
    await act(async()=>{await expect(h.result.current.saveHoldingTemplate(stale,'错误')).rejects.toThrow('算法版本');});
    expect(persist).toHaveBeenCalledOnce();
    let finish!:()=>void;
    persist.mockImplementationOnce((_owner,templates)=>new Promise(resolve=>{finish=()=>resolve([...templates]);}));
    const save=h.result.current.saveHoldingTemplate(draft,'副本');
    expect(h.result.current.templateCatalog.some(t=>t.name==='副本')).toBe(false);
    act(()=>h.result.current.savePlanTemplate(before[0].id,'期间保存'));
    await act(async()=>{finish();await save;});
    const created=await save;
    expect(persist).toHaveBeenLastCalledWith('holding-test',[created]);
    expect(created.holdingEdition).toBe('new');
    expect(created.newHoldingDefault).toBeUndefined();
    expect(h.result.current.templateCatalog.find(t=>t.name==='期间保存')?.holdingEdition).toBe('new');
    expect(created.plan).toEqual(draft);
    expect(h.result.current.templateCatalog).toContainEqual(created);
    expect(h.result.current.study.planTemplates?.some(t=>t.name==='期间保存')).toBe(true);
    expect(h.result.current.study.sellPlans).toEqual(before);
    h.unmount();
    const reopened=renderHook(()=>useFishQuality('holding-test', [signal], async()=>{}));
    await flush();
    expect(reopened.result.current.templateCatalog).toContainEqual(created);
  } finally {persist.mockRestore();}
});

it('never publishes pending saves into another account after a switch',async()=>{
  const catalog=await import('@/hooks/useQualityPlanCatalog');
  const persist=vi.spyOn(catalog,'saveDurableQualityPlanCatalog');
  try {
    const h=renderHook(({owner})=>useFishQuality(owner,[signal],async()=>{}),{initialProps:{owner:'holding-one'}});
    await flush();
    let finish!:()=>void;
    persist.mockImplementationOnce((_owner,templates)=>new Promise(resolve=>{finish=()=>resolve([...templates]);}));
    const save=h.result.current.saveHoldingTemplate(h.result.current.study.sellPlans![0],'原账号专属');
    h.rerender({owner:'holding-two'});
    await flush();
    await act(async()=>{finish();await expect(save).rejects.toThrow('原账号');});
    expect(h.result.current.templateCatalog.some(t=>t.name==='原账号专属')).toBe(false);
  } finally {persist.mockRestore();}
});

it('saves the exact counterfactual plan to the shared catalog, including when its id is reused', async () => {
  const {freezeQualityPlan} = await import('@/lib/fish/qualityPlanVersions');
  const h = renderHook(() => useFishQuality('a', [signal], async () => {}));
  await flush();
  const active = structuredClone(h.result.current.study.sellPlans!);
  const simulation = freezeQualityPlan({...active[0], label: '独立推演', mirrorTakeProfit: {enabled:true, gainPct:17, sellPct:63}});
  const independent = {...simulation, id:'parallel-only'};
  act(() => {
    h.result.current.savePlanTemplate(simulation.id, '相同 ID', simulation);
    h.result.current.savePlanTemplate(independent.id, '仅反事实法', independent);
  });
  expect(h.result.current.study.planTemplates?.find(t => t.name === '相同 ID')?.plan).toEqual(simulation);
  expect(h.result.current.study.planTemplates?.find(t => t.name === '仅反事实法')?.plan).toEqual(independent);
  expect(h.result.current.study.planTemplates?.find(t => t.name === '仅反事实法')?.holdingEdition).toBe('new');
  expect(h.result.current.study.sellPlans).toEqual(active);
  expect(() => h.result.current.savePlanTemplate('wrong-id', '错误', independent)).toThrow('所选方案已变更');
});

it('persists a campaign snapshot absent from current plans and exposes it to the same template library without restarting', async () => {
  const { activeQualityPlanTemplates } = await import('@/lib/fish/qualityPlanTemplates');
  const tasks: QualityRunOptions[] = [];
  const h = renderHook(() => useFishQuality('a', [signal], async o => { tasks.push(o); await new Promise<void>(() => {}); }));
  await flush(); chooseAndStart(h); await flush(600);
  const monitoring = tasks.find(t => t.task === 'monitor')!;
  const { freezeQualityPlan } = await import('@/lib/fish/qualityPlanVersions');
  const historical = freezeQualityPlan({ ...structuredClone(h.result.current.study.sellPlans![0]), id: 'historical-only', label: '历史组合', mirrorTakeProfit: { enabled: true, gainPct: 17, sellPct: 63 } });
  const before = structuredClone(h.result.current.study.sellPlans);
  await act(async () => { await h.result.current.savePlanSnapshot(historical, '战役好组合'); });
  const [template] = activeQualityPlanTemplates(h.result.current.study);
  expect(template.plan).toMatchObject(historical);
  expect(template.holdingEdition).toBe('new');
  expect(template.plan).not.toBe(historical);
  expect(template.plan.frozenVersions?.length).toBeGreaterThan(0);
  expect(storage.save).toHaveBeenCalledWith('a', expect.objectContaining({ planTemplates: [template] }));
  expect(h.result.current.study.sellPlans).toEqual(before);
  expect(monitoring.signal.aborted).toBe(false); expect(h.result.current.running).toBe(true);
});

it('backfills existing study templates into the independent system-archived catalog on load',async()=>{
 const {saveQualityPlanTemplate}=await import('@/lib/fish/qualityPlanTemplates');
 const {makeQualitySellPlan}=await import('@/lib/fish/qualitySellPlans');
 const {BUILTIN_FEATURES}=await import('@/lib/deepDig/features');
 const {readPersistedStateRaw,clearPersistedStateMemoryForTests}=await import('@/lib/persistedStateStorage');
 clearPersistedStateMemoryForTests();localStorage.removeItem('sim_a_quality_plan_templates_v1');
 const plan=makeQualitySellPlan('state:state','<',.5,BUILTIN_FEATURES,undefined,'old-plan');
 const archived=saveQualityPlanTemplate(newQualityStudy(),plan,'已有模板',100);storage.load.mockResolvedValue({study:archived});
 const h=renderHook(()=>useFishQuality('a',[],vi.fn(async()=>{})));await flush();
 const catalog=JSON.parse(readPersistedStateRaw('sim_a_quality_plan_templates_v1')!);
 expect(catalog.some((t:{name:string})=>t.name==='已有模板')).toBe(true);expect(h.result.current.study.planTemplates?.[0].plan?.frozenVersions).toEqual(archived.planTemplates![0].plan!.frozenVersions);
});

it('selects every requested mining entry, preserves distinct anchors and shows the latest recapture time', async () => {
  const june = Date.UTC(2026, 5, 22, 4), november = Date.UTC(2026, 10, 6, 1, 18, 2);
  const first = { ...signal, id: 'first-mine', timeMs: june - 600_000, mined: { anchorMs: june }, caughtAt: november - 86400_000 };
  const repeated = { ...first, id: 'repeat-mine', caughtAt: november };
  const later = { ...first, id: 'another-slot', mined: { anchorMs: june + 43_200_000 }, caughtAt: november };
  const run = vi.fn(async () => {});
  const h = renderHook(() => useFishQuality('a', [signal], run));
  await flush();
  act(() => {
    expect(h.result.current.selectMiningRecords([first, repeated, later])).toEqual({ selected: 2, requested: 2 });
  });
  await flush();
  const study = h.result.current.study;
  expect(qualityRunSamples(study).map(row => [row.enteredAt, row.minedAt])).toEqual([
    [june, november], [june + 43_200_000, november],
  ]);
  expect(importQualityFish(study, [first, repeated, later], Date.now(), 'mined')).toBe(study);
  expect(run).not.toHaveBeenCalled();
});

it('restarts filtering with the current selection, recomputes cached readings and preserves earlier rounds', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const other = { ...signal, id: 'b', symbol: 'BBBUSDT', timeMs: T - 60_000 };
  const filter = makeQualityBuyFilter('state:state', '>', .7);
  const tasks: QualityRunOptions[] = [];
  const releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('static-restart', [signal, other], async task => {
    tasks.push(task);
    await new Promise<void>(resolve => releases.push(resolve));
  }));
  await flush();
  const rows = qualityDisplayRows(h.result.current.study);
  act(() => {
    h.result.current.setFilters([filter]);
    h.result.current.setSelectedRows(rows.map(row => row.id));
    void h.result.current.runStaticSettings();
  });
  await flush();
  const firstTask = tasks[0];
  const firstReading = { key: qualityFilterReadingKey(qualityRunSamples(firstTask.study)[0], filter), value: .9 };
  act(() => {
    firstTask.onFilterReading?.(firstReading);
    h.result.current.setSelectedRows([rows[0].id]);
    void h.result.current.runStaticSettings(true);
  });
  await flush();
  expect(firstTask.signal.aborted).toBe(true);
  expect(tasks).toHaveLength(2);
  const restartedTask = tasks[1];
  expect(qualityRunSamples(restartedTask.study)).toHaveLength(1);
  expect(restartedTask.study.filterReadings ?? []).toEqual([]);
  await act(async () => {
    firstTask.onFilterReading?.({ ...firstReading, value: .1 });
    releases[0]();
    restartedTask.onFilterReading?.({ ...firstReading, value: NaN, error: 'missing' });
    releases[1]();
  });
  expect(h.result.current.study.filterReadings).toContainEqual(firstReading);
  expect(h.result.current.filterError).toContain('1 项过滤读数仍缺数据');
  const rounds = h.result.current.study.filterLibrary!.rounds;
  expect(rounds.map(round => round.state)).toEqual(['paused', 'failed']);
  expect(rounds[0].filterSnapshot?.records.flatMap(record => record.readings)).toContainEqual(firstReading);
  expect(rounds[1].filterSnapshot?.records[0].readings[0]?.error).toBe('missing');
  act(() => { void h.result.current.runStaticSettings(); });
  await flush();
  expect(tasks).toHaveLength(3);
  const retry = tasks[2];
  expect(retry.study.filterReadings?.some(reading => reading.key === firstReading.key)).toBe(false);
  await act(async () => {
    retry.onFilterReading?.({ ...firstReading, value: .8 });
    releases[2]();
  });
  expect(h.result.current.filterError).toBe('');
  expect(h.result.current.study.filterLibrary!.rounds.map(round => round.state)).toEqual(['paused', 'failed', 'complete']);
});

it('continues paused monitoring and filtering in place with frozen rows and completed work', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const other = { ...signal, id: 'b', symbol: 'BBBUSDT', timeMs: T - 60_000 };
  const tasks: QualityRunOptions[] = [];
  const releases: (() => void)[] = [];
  const h = renderHook(() => useFishQuality('resume-587', [signal, other], async task => {
    tasks.push(task);
    await new Promise<void>(resolve => releases.push(resolve));
  }));
  await flush();
  const rows = qualityDisplayRows(h.result.current.study);
  const filter = makeQualityBuyFilter('state:state', '>', .7);
  act(() => {
    h.result.current.setSelectedRows(rows.map(row => row.id));
    h.result.current.setFilters([filter]);
    void h.result.current.start();
    void h.result.current.startFilter();
  });
  await flush();
  const [monitor, filtering] = tasks;
  const sample = qualityRunSamples(monitor.study)[0];
  const group = monitor.study.sellPlans![0];
  const result = {
    key: qualityResultKey(sample, group, monitor.study.observeHours),
    sampleId: sample.id, groupId: group.id, status: 'closed' as const, evaluatedAt: T, returnPct: 5,
  };
  const reading = { key: qualityFilterReadingKey(qualityRunSamples(filtering.study)[0], filter), value: .9 };
  const before = {
    monitor: h.result.current.study.monitorLibrary!.rounds.at(-1)!,
    filter: h.result.current.study.filterLibrary!.rounds.at(-1)!,
    plans: JSON.stringify(h.result.current.study.sellPlans),
  };
  act(() => {
    monitor.onResult(result);
    filtering.onFilterReading?.(reading);
    monitor.onProgress({ done: 1, total: 2, current: '' });
    filtering.onProgress({ done: 1, total: 2, current: '' });
    h.result.current.cancel();
    h.result.current.cancelFilter();
    h.result.current.setSelectedRows([]);
    h.result.current.setScope([]);
  });
  expect(monitor.signal.aborted).toBe(true);
  expect(filtering.signal.aborted).toBe(true);
  expect(h.result.current.study.monitorLibrary!.rounds.at(-1)?.state).toBe('paused');
  expect(h.result.current.study.filterLibrary!.rounds.at(-1)?.state).toBe('paused');
  expect(h.result.current.resumeMonitoring).toBeTypeOf('function');
  expect(h.result.current.resumeFiltering).toBeTypeOf('function');
  act(() => h.result.current.setLockedBatch({ rowIds: [rows[0].id], groupBySignal: false }));
  expect(h.result.current.resumeMonitoring).toBeUndefined();
  expect(h.result.current.resumeFiltering).toBeUndefined();
  act(() => h.result.current.setLockedBatch({ rowIds: rows.map(row => row.id), groupBySignal: false }));
  expect(h.result.current.resumeMonitoring).toBeTypeOf('function');
  expect(h.result.current.resumeFiltering).toBeTypeOf('function');
  act(() => {
    void h.result.current.resumeMonitoring!();
    void h.result.current.resumeFiltering!();
  });
  const [, , resumedMonitor, resumedFilter] = tasks;
  expect(qualityRunSamples(resumedMonitor.study).map(row => row.id)).toEqual(qualityRunSamples(monitor.study).map(row => row.id));
  expect(qualityRunSamples(resumedFilter.study).map(row => row.id)).toEqual(qualityRunSamples(filtering.study).map(row => row.id));
  expect(resumedMonitor.study.results).toContainEqual(result);
  expect(resumedFilter.study.filterReadings).toContainEqual(reading);
  expect(h.result.current.study.monitorLibrary!.rounds).toEqual([expect.objectContaining({ id: before.monitor.id, startedAt: before.monitor.startedAt, state: 'running' })]);
  expect(h.result.current.study.filterLibrary!.rounds).toEqual([expect.objectContaining({ id: before.filter.id, startedAt: before.filter.startedAt, state: 'running' })]);
  act(() => {
    resumedMonitor.onProgress({ done: 0, total: 2, current: '' });
    resumedFilter.onProgress({ done: 0, total: 2, current: '' });
    monitor.onProgress({ done: 2, total: 2, current: 'old callback' });
    filtering.onProgress({ done: 2, total: 2, current: 'old callback' });
  });
  expect(h.result.current.progress?.done).toBe(1);
  expect(h.result.current.filterProgress?.done).toBe(1);
  const next = qualityRunSamples(resumedFilter.study).find(row => qualityFilterReadingKey(row, filter) !== reading.key)!;
  act(() => resumedFilter.onFilterReading?.({ key: qualityFilterReadingKey(next, filter), value: .8 }));
  releases.forEach(release => release());
  await flush();
  expect(h.result.current.study.monitorLibrary!.rounds.at(-1)?.state).toBe('complete');
  expect(h.result.current.study.filterLibrary!.rounds.at(-1)?.state).toBe('complete');
  expect(h.result.current.resumeMonitoring).toBeUndefined();
  expect(h.result.current.resumeFiltering).toBeUndefined();
  expect(h.result.current.study.selectedRowIds).toEqual([]);
  expect(JSON.stringify(h.result.current.study.sellPlans)).toBe(before.plans);
  act(() => h.result.current.setLockedBatch(null));
});

it('runs all three stages on the locked batch despite later selection changes and restores it for the same tab', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const other = { ...signal, id: 'locked-b', symbol: 'BBBUSDT', timeMs: T + 60_000 };
  const newcomer = { ...signal, id: 'locked-c', symbol: 'CCCUSDT', timeMs: T + 120_000 };
  const owner = 'locked-scope-test';
  const run = vi.fn(async (_options: QualityRunOptions) => {});
  screeningStart.mockClear();
  const h = renderHook(({ fish }) => useFishQuality(owner, fish, run), { initialProps: { fish: [signal, other] } });
  await flush();
  const rowIds = qualityDisplayRows(h.result.current.study).filter(row => row.source.symbol === signal.symbol).map(row => row.id);
  act(() => {
    h.result.current.setLockedBatch({ rowIds, groupBySignal: false });
    h.result.current.setFilters([makeQualityBuyFilter('state:state', '>', .7)]);
  });
  h.rerender({ fish: [signal, other, newcomer] });
  await flush();
  const all = qualityDisplayRows(h.result.current.study).map(row => row.id);
  act(() => {
    h.result.current.setSelectedRows(all.filter(id => !rowIds.includes(id)));
    h.result.current.setScope(all);
  });
  await act(async () => {
    await h.result.current.start();
    await h.result.current.startFilter();
    await h.result.current.preEntry.start(48);
  });
  expect(run).toHaveBeenCalledTimes(2);
  for (const [options] of run.mock.calls) {
    expect(qualityRunSamples(options.study).map(row => row.source.symbol)).toEqual([signal.symbol]);
  }
  expect(screeningStart).toHaveBeenCalledOnce();
  expect(qualityRunSamples(screeningStart.mock.calls[0][0] as QualityRunOptions['study']).map(row => row.source.symbol)).toEqual([signal.symbol]);
  h.unmount();

  const restored = renderHook(() => useFishQuality(owner, [signal, other, newcomer], run));
  await flush();
  expect(restored.result.current.lockedBatch?.rowIds).toEqual(rowIds);
  act(() => restored.result.current.setLockedBatch(null));
  expect(restored.result.current.lockedBatch).toBeNull();
});

it('retires cup settings and their selection without modifying the frozen snapshot', () => {
  const study = newQualityStudy();
  const regular = {id:'normal'} as import('@/lib/fish/quality').QualityGroup;
  const retired = {...regular, id:'old', initialization:'turing-origin-v1' as const};
  study.sellPlans = [regular, retired];
  study.selectedSellId = retired.id;
  study.turingStaticSettings = {active:true, plan:retired, updatedAt:1};
  const before = structuredClone(study);
  const current = activeFishSettings(study);
  expect(current.sellPlans).toEqual([regular]);
  expect(current.selectedSellId).toBeUndefined();
  expect(current.turingStaticSettings).toEqual({...before.turingStaticSettings,active:false});
  expect(activeFishSettings(current)).toBe(current);
  expect(study).toEqual(before);
});
