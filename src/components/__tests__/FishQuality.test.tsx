import { BtcPhaseContext } from '../BtcSignalPhase';
import { fireEvent, render, screen, cleanup, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FishQuality } from '@/components/FishQuality';
import { FishPanel } from '@/components/FishPanel';
import type { QualityBatchLock } from '@/lib/fish/qualityBatchScope';
import { importQualityFish, separateQualityFilters, importQualityLibrary, newQualityStudy, qualityComparisonRows, qualityDisplayRows, qualityResultKey, qualityRunSamples } from '@/lib/fish/quality';
import { enableQualityComparison } from '@/lib/fish/qualityComparison';
import { ATR_PRICE_PCT_DEF, BSS_DEF, CBA_DEF, CBI2_DEF, definitionKey } from '@/lib/deepDig/features';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { RouteLoadBoundary } from '@/components/RouteLoadBoundary';
import { STATIC_DRAWDOWN_SELL_VERSION } from '@/lib/fish/qualityStaticDrawdownSell';
const T = Date.UTC(2026, 9, 20);
// 原有监测方案的保存和启动仍在旧版。默认新版入口另由 HoldingSettingsEditions 覆盖。
function openOriginalMonitor(trigger: HTMLElement = screen.getByLabelText('持仓监测条件')) {
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button',{name:'旧版'}));
}

it('shows directly imported frozen readings and allows table selection before loading the historical study',async()=>{
  const {browseInformationStudy}=await import('@/lib/fish/browseInformationStudy');
  const s=state(), removeRows=vi.fn();
  s.study=browseInformationStudy('filter','chosen',[['PIEVERSEUSDT',T,'','opaque',[
    {metric:'BSS · avg_BSS_2',reading:0.13146699636353357,percentile:90.453877893559,sampleCount:14299},
  ]]]);
  s.study.selectedRowIds=qualityDisplayRows(s.study).map(row=>row.id);
  s.ready=false;
  s.workspace={informationReady:true,importInformation:vi.fn(),importRows:vi.fn(),removeRows,saveMonitoring:vi.fn(),saveFiltering:vi.fn(),sources:undefined};
  render(<FishQuality state={s}/>);
  expect(screen.getByText('PIEVERSEUSDT')).toBeInTheDocument();
  expect(screen.getByText('BSS · avg_BSS_2')).toBeInTheDocument();
  expect(screen.getByText('0.13')).toBeInTheDocument();
  expect(screen.getByText('90.45%')).toBeInTheDocument();
  expect(screen.getByRole('checkbox',{name:'全选当前筛选信号'})).toBeEnabled();
  const sourceRow = within(screen.getByTestId('quality-workspace-source-row'));
  const more = sourceRow.getByRole('button',{name:'组合表更多操作'});
  expect(screen.queryByRole('button',{name:'删除所选行'})).toBeNull();
  fireEvent.click(more);
  const actions = () => within(screen.getByRole('dialog',{name:'组合表操作'}));
  expect(actions().getByRole('button',{name:'导出已选组合表数据'})).toBeEnabled();
  fireEvent.click(actions().getByRole('button',{name:'纵向最大化'}));
  expect(screen.getByRole('region',{name:'纵向最大化的组合表'})).toBeVisible();
  fireEvent.click(more);
  fireEvent.click(actions().getByRole('button',{name:'还原'}));
  expect(screen.queryByRole('region',{name:'纵向最大化的组合表'})).toBeNull();
  fireEvent.click(more);
  fireEvent.click(actions().getByRole('button',{name:'删除所选行'}));
  expect(removeRows).not.toHaveBeenCalled();
  fireEvent.click(actions().getByRole('button',{name:'确认删除所选行'}));
  expect(removeRows).toHaveBeenCalledOnce();
});

it('enables filtering and holding actions for a prepared imported workspace while its historical library stays unopened',async()=>{
 const {browseInformationStudy}=await import('@/lib/fish/browseInformationStudy');
 const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
 const s=state(),plans=s.study.sellPlans!;
 s.study={...browseInformationStudy('filter','r',[['PICKED',T,'冻结读数','saved']]),sellPlans:plans,independentFilters:true,buyFilters:[makeQualityBuyFilter('state:state','>',.7)],workspaceExecution:1,workspaceUpdatedAt:T};
 s.study.selectedRowIds=qualityDisplayRows(s.study).map(row=>row.id);
 s.workspace={archiveReady:false,informationReady:true,importInformation:vi.fn(),importRows:vi.fn(),removeRows:vi.fn(),saveMonitoring:vi.fn(),saveFiltering:vi.fn(),sources:undefined};
 s.runStaticSettings=vi.fn(async()=>{});
 render(<FishQuality state={s}/>);
  openBuyFilters();
 const filtering=screen.getByRole('button',{name:'开始过滤'}),holding=screen.getByRole('button',{name:'开始监测'});
 expect(filtering).toBeEnabled();expect(holding).toBeEnabled();
 fireEvent.click(filtering);expect(s.runStaticSettings).toHaveBeenCalledOnce();
 fireEvent.click(holding);expect(screen.getByRole('button',{name:'基于信号时间'})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'基于信号时间'}));expect(s.start).toHaveBeenCalledWith(false,undefined,false,'signal');
});

it('opens the new monitor first on each visit without submitting a draft, a template or a run',async()=>{
  const s=state(),before=JSON.stringify(s.study);
  s.saveHoldingTemplate=vi.fn(); s.savePlanTemplate=vi.fn(); s.deletePlanTemplate=vi.fn();
  render(<FishQuality state={s}/>);
  const open=()=>fireEvent.click(screen.getByLabelText('持仓监测条件'));
  open();
  expect(await screen.findByRole('group',{name:'新版持仓监测通道'},{timeout:15000})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'旧版'}));
  expect(screen.getByRole('button',{name:'保存全部方案'})).toBeVisible();
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button',{name:'开始监测'})).toBeVisible();
  open();
  expect(screen.getByRole('button',{name:'新版'})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('group',{name:'新版持仓监测通道'})).toBeVisible();
  expect(s.setSellPlans).not.toHaveBeenCalled();
  expect(s.savePlanTemplate).not.toHaveBeenCalled();
  expect(s.saveHoldingTemplate).not.toHaveBeenCalled();
  expect(s.start).not.toHaveBeenCalled();
  expect(JSON.stringify(s.study)).toBe(before);
},45000);

it('defaults the combination sell algorithm to 3% even when the independent stop stays empty', () => {
  const s = state();
  render(<FishQuality state={s}/>);
  openOriginalMonitor();
  fireEvent.change(screen.getByLabelText('卖出算法 1 指标 特征值'), { target: { value: STATIC_DRAWDOWN_SELL_VERSION } });
  expect(screen.getByLabelText('卖出算法 1 门槛')).toHaveValue(3);
  const hardStop = within(screen.getByTestId('quality-hard-stop'));
  expect(within(hardStop.getByLabelText('持仓否决 1 指标')).getByRole('option', { name: '自由静态最大回撤' })).toBeInTheDocument();
  expect(hardStop.getByLabelText('持仓否决 1 阈值')).toHaveValue(null);
  fireEvent.change(screen.getByLabelText('卖出算法 1 门槛'), { target: { value: '2.75' } });
  fireEvent.click(screen.getByRole('button', { name: '保存全部方案' }));
  expect(vi.mocked(s.setSellPlans).mock.calls[0][0][0].rule).toMatchObject({ version: STATIC_DRAWDOWN_SELL_VERSION, threshold: 2.75 });
});
function state(): FishQualityState {
  const signals = [1, 2, 3].map((threshold, i) => ({ id: String(i), symbol: 'AAAUSDT', timeMs: T, timeLabel: '', fallbackZone: '', fish: { featureId: 'bss', featureShort: 'BSS', definitionKey: definitionKey(BSS_DEF), statistic: 'BSS', cutoffMs: T, threshold, average: 4, cbi2: 4, startAverage: 4, previousAverage: 0, direction: '>' as const, scale: 1 } }));
  const study = enableQualityComparison(importQualityFish(newQualityStudy(T + 1), signals));
  study.selectedRowIds = qualityDisplayRows(study).map(r => r.id);
  return { study, ready: true, running: false, progress: null, filterRunning: false, filterProgress: null, filterError: '', startFilter: vi.fn(), cancelFilter: vi.fn(), warning: '', error: '', start: vi.fn(), restart: vi.fn(), cancel: vi.fn(), setRule: vi.fn(), setCombo: vi.fn(), setObserveHours: vi.fn(), selectSell: vi.fn(), setSelectedRows: vi.fn(), setPriority: vi.fn(), setScope: vi.fn(), setFilters: vi.fn(), setHoldingVetoes: vi.fn(), setSellPlans: vi.fn() };
}
/** 三条默认规则（CBI-2·avg₂ / CBA·avg₂ / CBI-2·avg）+ 一条非默认的 CBI-2·avg > 0.06，各一条信号。 */
function defaultDetectorState(): FishQualityState {
  const s = state();
  const fish = (def: typeof CBI2_DEF, statistic: string, threshold: number) => ({ featureId: def.id, featureShort: def.short, definitionKey: definitionKey({ ...def, interval: '5m' }), statistic, cutoffMs: T, threshold, average: 4, cbi2: 4, startAverage: 4, previousAverage: 0, direction: '>' as const, scale: 1, interval: '5m' });
  const signals = [fish(CBI2_DEF, 'avg_CBI2_2', .04), fish(CBA_DEF, 'avg_CBA_2', 8), fish(CBI2_DEF, 'avg_CBI2', .04), fish(CBI2_DEF, 'avg_CBI2', .06)].map((f, i) => ({ id: `d${i}`, symbol: `D${i}USDT`, timeMs: T + i * 60000, timeLabel: '', fallbackZone: '', fish: f }));
  const study = enableQualityComparison(importQualityFish(newQualityStudy(T + 1), signals as never));
  study.selectedRowIds = qualityDisplayRows(study).map(r => r.id);
  return { ...s, study };
}
function openBuyFilters() {
  fireEvent.click(screen.getByRole('button', {name:'买前过滤'}));
}
afterEach(async () => {
  cleanup();
  // 连续同步操作多套监测表单时，给懒加载和 Vitest 的进度回执留出一次事件循环。
  await new Promise<void>(resolve => setImmediate(resolve));
});
it('sends the saved counterfactual plan to the shared template catalog', async () => {
  const store = await import('@/lib/fish/parallelUniverseStore');
  const s = state();
  const saved = {...s.study.sellPlans![0], id: 'parallel-only', label: '已保存的反事实方案'};
  s.runParallelUniverse = vi.fn(async () => {});
  s.savePlanTemplate = vi.fn();
  s.deletePlanTemplate = vi.fn();
  const load = vi.spyOn(store, 'loadParallelSettings').mockResolvedValue({
    plans:[saved], planId:saved.id, observeHours:0, additionCount:2,
  });
  try {
    render(<FishQuality state={s}/>);
  openBuyFilters();
    const edit = screen.getByRole('button', {name:'反事实法'});
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    fireEvent.click(within(screen.getByRole('dialog', {name:'反事实法'})).getByRole('button', {name:'把卖出算法 1 存为模板'}));
    fireEvent.click(screen.getByRole('button', {name:'保存模板'}));
    expect(s.savePlanTemplate).toHaveBeenCalledExactlyOnceWith(saved.id, saved.label, saved);
    expect(s.setSellPlans).not.toHaveBeenCalled();
  } finally {
    load.mockRestore();
  }
});

it('sorts all Parallel Universe columns using the stored row result and keeps missing values last', async () => {
  const store = await import('@/lib/fish/parallelUniverseStore');
  const {qualityEntryIdentity} = await import('@/lib/fish/quality');
  const s = state();
  s.runParallelUniverse = vi.fn(async () => {});
  s.study = importQualityLibrary(s.study, ['A', 'B', 'C', 'D'].map((id, i) => ({
    id, symbol: id + 'SORTUSDT', timeMs: T + i * 60000, timeLabel: '', fallbackZone: '',
  })));
  s.study.samples = s.study.samples.filter(row => row.source.symbol.endsWith('SORTUSDT'));
  const records: import('@/lib/fish/parallelUniverseStore').ParallelTableResult[] = s.study.samples.slice(0, 3).map(row => {
    const symbol = row.source.symbol, id = symbol[0];
    return {
      entryKey: qualityEntryIdentity(row.source, row.enteredAt),
      evaluatedAt: T, planLabel: {A:'Zulu', B:'Alpha', C:'Middle'}[id]!, reason: '推演理由',
      markerAt: id === 'B' ? undefined : T + (id === 'A' ? 60000 : 120000),
      signal: id === 'B' ? undefined : {
        symbol, time: T + (id === 'A' ? 600000 : 300000), buyPrice: 2, stopPrice: 1, source: '平行宇宙', additionCount: 2,
      },
    };
  });
  const load = vi.spyOn(store, 'loadParallelTableResults').mockResolvedValue(records);
  try {
    render(<FishQuality state={s}/>);
    await waitFor(() => expect(screen.getByText('Zulu')).toBeVisible());
    const order = () => screen.getAllByTestId('quality-fish-row').map(row => row.textContent!.match(/[ABCD]SORTUSDT/)![0][0]).join('');
    const cases = [
      ['按推演方案排序', 'BCAD', 'ACBD', 'ascending'],
      ['按推演结果排序', 'CABD', 'BCAD', 'descending'],
      ['按首次满足时间排序', 'ACDB', 'CADB', 'descending'],
      ['按推演过程排序', 'CADB', 'ACDB', 'descending'],
    ] as const;
    for (const [label, first, second, direction] of cases) {
      const button = screen.getByRole('button', {name: label});
      fireEvent.click(button);
      expect(button.closest('th')).toHaveAttribute('aria-sort', direction);
      expect(order()).toBe(first);
      fireEvent.click(button);
      expect(button.closest('th')).toHaveAttribute('aria-sort', direction === 'ascending' ? 'descending' : 'ascending');
      expect(order()).toBe(second);
    }
    expect(s.setSelectedRows).not.toHaveBeenCalled();
  } finally {
    load.mockRestore();
  }
});
it('shows stored templates while holding research loads and resumes normal editing when ready', () => {
  const s = state();
  const template = { id:'saved-template', name:'原持仓模板', savedAt:T, updatedAt:T, plan:s.study.sellPlans![0] };
  const restore = vi.fn(), retry = vi.fn();
  const loading = {...s, study:newQualityStudy(), templateCatalog:[template], ready:false, savePlanTemplate:vi.fn(),
    deletePlanTemplate:vi.fn(), restorePlanTemplate:restore, retryStudyLoad:retry };
  const view = render(<FishQuality state={loading}/>);
  openOriginalMonitor();
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('status')).toHaveTextContent('正在读取持仓监测方案');
  expect(dialog.queryByText('监测方案 0 套', {exact:false})).toBeNull();
  fireEvent.click(dialog.getByRole('button',{name:/模板库/}));
  const picker = within(screen.getByTestId('plan-template-list'));
  expect(picker.getByText('原持仓模板')).toBeVisible();
  expect(picker.queryByRole('button',{name:/新建方案|删除模板|恢复系统存档/})).toBeNull();
  fireEvent.keyDown(screen.getByTestId('plan-template-list'),{key:'Escape'});
  view.rerender(<FishQuality state={{...loading, error:'账号研究恢复超时'}}/>);
  expect(dialog.getByRole('alert')).toHaveTextContent('账号研究恢复超时');
  fireEvent.click(dialog.getByRole('button',{name:'重试加载'}));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.queryByText('正在核对账号与本机研究记录…')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name:'重试恢复账号研究', hidden:true}));
  expect(retry).toHaveBeenCalledTimes(2);
  expect(restore).not.toHaveBeenCalled();
  expect(s.setSellPlans).not.toHaveBeenCalled();
  view.rerender(<FishQuality state={{...loading, ready:true, study:{...s.study, planTemplates:[template]}}}/>);
  expect(dialog.getByRole('button',{name:/从模板新建/})).toBeEnabled();
});
it('rates a merged signal inline, toggles the same star off, and leaves frozen archive ratings read-only',async()=>{
 const {rateQualitySource}=await import('@/lib/fish/qualitySourceRatings');
 const s=state(),plans=JSON.stringify(s.study.sellPlans),jump=vi.fn();
 s.setSourceQuality=vi.fn((source,quality)=>{s.study=rateQualitySource(s.study,source,quality);});
 const view=render(<FishQuality state={s} onJump={jump}/>);
 let row=screen.getAllByTestId('quality-fish-row')[0];fireEvent.click(within(row).getByRole('radio',{name:'4 星'}));
 expect(s.setSourceQuality).toHaveBeenLastCalledWith(expect.objectContaining({symbol:'AAAUSDT'}),4);expect(jump).not.toHaveBeenCalled();
 view.rerender(<FishQuality state={s} onJump={jump}/>);row=screen.getAllByTestId('quality-fish-row')[0];expect(within(row).getByRole('radio',{name:'4 星'})).toHaveAttribute('aria-checked','true');
 fireEvent.click(within(row).getByRole('radio',{name:'4 星'}));expect(s.setSourceQuality).toHaveBeenLastCalledWith(expect.any(Object),undefined);
 view.rerender(<FishQuality state={s} archiveView/>);expect(within(screen.getAllByTestId('quality-fish-row')[0]).queryByRole('radio',{name:'4 星'})).toBeNull();expect(JSON.stringify(s.study.sellPlans)).toBe(plans);expect(s.start).not.toHaveBeenCalled();
});
it('applies multiple screening directories to the main table and keeps holding plans while exposing both entries',async()=>{
 const {firstMatchFixture}=await import('@/lib/fish/__tests__/qualityFirstMatch.fixture'),{library}=firstMatchFixture(),second={...library.rounds[0],id:'second',startedAt:library.rounds[0].startedAt+60000};
 library.rounds.push(second);library.records.push({...structuredClone(library.records[0]),id:'other-record',roundId:'second',sample:{...structuredClone(library.records[0].sample),source:{...library.records[0].sample.source,id:'other',symbol:'OTHERUSDT'}},matchedAt:library.records[0].matchedAt!+60000});
 const s=state(),holding=s.study.sellPlans;
 s.preEntry={library,ready:true,running:false,error:'',progress:null,start:vi.fn(),resume:vi.fn(),restart:vi.fn(),pause:vi.fn(),retry:vi.fn(),configure:vi.fn(),useSavedSettings:vi.fn(),importLibrary:vi.fn(),clearTableResults:vi.fn()};
 s.restoreMonitorStudy=vi.fn(async(snapshot)=>{s.study={...s.study,samples:snapshot.samples,groups:snapshot.groups,selectedRowIds:snapshot.selectedRowIds,screeningResults:snapshot.screeningResults,screeningRounds:snapshot.screeningRounds};return true;});
 render(<FishQuality state={s}/>);chooseSource('pre-entry');
 fireEvent.click(screen.getByLabelText('全选筛选库可见目录'));fireEvent.click(screen.getByRole('button',{name:'应用所选目录（2）'}));
 await waitFor(()=>expect(screen.getByTestId('quality-active-directory')).toHaveTextContent('已选目录（2）'));
 const rows=screen.getAllByTestId('quality-fish-row');expect(rows).toHaveLength(2);
 expect(rows.some(row=>row.textContent?.includes('UAIUSDT'))).toBe(true);expect(rows.some(row=>row.textContent?.includes('OTHERUSDT'))).toBe(true);
 expect(s.restoreMonitorStudy).toHaveBeenCalledWith(expect.objectContaining({samples:expect.any(Array)}),undefined,true);
 expect(s.study.sellPlans).toBe(holding);expect(s.start).not.toHaveBeenCalled();
 expect(vi.mocked(s.setScope).mock.calls.at(-1)![0]).toHaveLength(2);
});
it('shows the original signal first-match buy time and links only the recomputed holding campaign',async()=>{
 const {firstMatchFixture,SIGNAL_AT,MATCHED_AT}=await import('@/lib/fish/__tests__/qualityFirstMatch.fixture');
 const {withQualityScreeningEntries}=await import('@/lib/fish/qualityScreeningResults');
 const {study,library,plan}=firstMatchFixture(),original=qualityComparisonRows(study)[0];
 const old={key:qualityResultKey(original,plan,0),sampleId:original.id,groupId:plan.id,status:'closed' as const,entryTime:SIGNAL_AT,entryPrice:100,endTime:SIGNAL_AT+60000,endPrice:95,pnl:-5,returnPct:-5,evaluatedAt:MATCHED_AT};
 const s=state();s.study=withQualityScreeningEntries({...study,results:[old],screeningResults:library.records,screeningRounds:library.rounds});
 const view=render(<FishQuality state={s}/>),table=screen.getByTestId('quality-fish-table');
 expect(within(table).getByText('2026-04-12 00:26:00').closest('td')).toHaveAttribute('title','模拟买入：2026-04-13 19:40:00（动态筛选首次满足）');
 expect(within(table).getByText('2026-04-13 19:40:00')).toBeInTheDocument();
 expect(table.querySelector(`a[href*="${old.key}"]`)).toBeNull();
 const row=qualityComparisonRows(s.study)[0],result={...old,key:qualityResultKey(row,plan,0),entryTime:MATCHED_AT,entryPrice:104,endTime:MATCHED_AT+60000,endPrice:105,pnl:100/104,returnPct:100/104};
 view.rerender(<FishQuality state={{...s,study:{...s.study,results:[old,result]}}}/>);
 expect(table.querySelector(`a[href*="${result.key}"]`)).not.toBeNull();
 expect(table.querySelector(`a[href*="${old.key}"]`)).toBeNull();
});
it('saves detached structure/attack plans without rebuilding the selected branch from editor defaults', async () => {
 const {buildFusionTemplatePlan}=await import('@/lib/fish/qualityBuiltinTemplates');
 const {BUILTIN_FEATURES}=await import('@/lib/deepDig/features');
 const {freezeQualityPlan}=await import('@/lib/fish/qualityPlanVersions');
 const s=state(),plan=freezeQualityPlan(buildFusionTemplatePlan(BUILTIN_FEATURES,'split-original','原组合'));
 s.study.sellPlans=[plan];const before=structuredClone(plan);
 render(<FishQuality state={s}/>);openOriginalMonitor();
 fireEvent.click(screen.getByLabelText('拆分卖出组合 1'));
 expect(s.setSellPlans).toHaveBeenCalledOnce();
 const structureId=screen.getByTestId('sell-plan-draft-1').getAttribute('data-plan-id');
 expect(screen.getAllByTestId('quality-monitor-editor').some(n=>n.getAttribute('data-plan-id')===structureId)).toBe(true);
 expect(s.setSellPlans).toHaveBeenCalledOnce();const saved=vi.mocked(s.setSellPlans).mock.calls[0][0];
 expect(saved).toHaveLength(3);expect(saved[0]).toEqual(before);
 for(const [i,key] of (['structure','attack'] as const).entries()){
  const {id:_id,label:_label,frozenVersions:_versions,...expected}=before.router![key];
  const {id,label,frozenVersions,...actual}=saved[i+1];expect(actual).toEqual(expected);
 }
 expect(plan).toEqual(before);expect(s.start).not.toHaveBeenCalled();
},30000);
it('saves a Turing copy without enabling default holding conditions or changing the original', () => {
 const s=state(), original=structuredClone(s.study.sellPlans![0]);
 delete original.mirrorTakeProfit; delete original.addition;
 s.study.sellPlans=[original];
 render(<FishQuality state={s}/>);
 openOriginalMonitor();
 fireEvent.click(screen.getByLabelText('新建图灵杯专用副本 1'));
 fireEvent.click(screen.getByRole('button',{name:'保存全部 2 套方案'}));
 const saved=vi.mocked(s.setSellPlans).mock.calls[0][0];
 expect(saved[0]).toEqual(original);
 expect(saved[1].initialization).toBe('turing-origin-v1');
 expect(saved[1].mirrorTakeProfit).toBeUndefined(); expect(saved[1].addition).toBeUndefined();
 expect(saved[1].rule).toEqual(original.rule);
},30000);
it('keeps static and dynamic modules separate and opens the new three-stage settings', () => {
 const s=state();
 s.preEntry={library:{version:1,rounds:[],records:[]},ready:true,running:false,error:'',progress:null,start:vi.fn(),resume:vi.fn(),restart:vi.fn(),pause:vi.fn(),retry:vi.fn(),configure:vi.fn(),useSavedSettings:vi.fn(),importLibrary:vi.fn(),clearTableResults:vi.fn()};
 render(<FishPanel quality={s} signals={[]} progress={null} inputs={{time:'',threshold:''}} onInputsChange={()=>{}}
   selection={{exchanges:['binance'],includeDuplicates:false}} onSelectionChange={()=>{}} onStart={()=>{}} onCancel={()=>{}}
   onJump={()=>{}} onDelete={()=>{}} onRate={()=>{}} jumpingSignalId={null} tradedDayIndex={new Set()} campaignDayIndex={new Set()}/>);
  openBuyFilters();
 const fixed=within(screen.getByTestId('quality-static-controls')),dynamic=within(screen.getByTestId('quality-dynamic-controls')),holding=within(screen.getByTestId('quality-run-controls'));
 expect(fixed.getByRole('button',{name:'开始过滤'})).toBeInTheDocument();
 expect(dynamic.getByRole('button',{name:'开始筛选'}).className).toBe(holding.getByRole('button',{name:'开始监测'}).className);
 expect(dynamic.getByLabelText('动态筛选条件').className).toBe(holding.getByLabelText('持仓监测条件').className);
 expect(dynamic.getByRole('button',{name:'打开筛选库'})).toBeInTheDocument();
 const toggle = dynamic.getByRole('button',{name:/^动态监测$/});
 const instant = within(screen.getByTestId('quality-instant-controls'));
 const screened = within(instant.getByTestId('fish-screened')).getByRole('button',{name:/^筛选鱼\s*0$/});
 expect(screened).toHaveAttribute('aria-expanded','false');
 fireEvent.click(screened);
 expect(screened).toHaveAttribute('aria-expanded','true');
 fireEvent.click(toggle);
 expect(dynamic.queryByRole('button',{name:'打开筛选库'})).toBeNull();
 expect(screened).toBeVisible();
 fireEvent.click(toggle);
 expect(dynamic.getByRole('button',{name:'打开筛选库'})).toBeVisible();
 expect(screen.getByTestId('quality-screening-group')).toHaveAttribute('colspan','4');
 expect(screen.getAllByTestId('quality-screening-column').map(e=>e.textContent)).toEqual(['筛选方案','筛选结果','首次满足时间','排除过程']);
 fireEvent.click(dynamic.getByLabelText('动态筛选条件'));
 expect(screen.getByLabelText('单标的筛选时限（小时）')).toBeInTheDocument();
 expect(screen.queryByText('新增三阶方案')).not.toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'⓪ 必要条件'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'① 事件准入'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'② 排除检查'})).toBeInTheDocument();
 expect(screen.queryByText('返回旧版设置')).not.toBeInTheDocument();
 expect(screen.getByText('保存并开始三阶筛选')).toBeInTheDocument();
 fireEvent.click(screen.getByText('保存三阶方案'));
 expect(s.preEntry.configure).toHaveBeenCalled();
 expect(s.setFilters).not.toHaveBeenCalled();
});
it('does not crash the route when monitoring starts and live results arrive in a scrolled table with rows of different measured heights',()=>{
 const s=state();
 s.study=importQualityLibrary(s.study,Array.from({length:350},(_,i)=>({id:`live-${i}`,symbol:`LIVE${String(i).padStart(3,'0')}USDT`,timeMs:T-(i+1)*3600000,timeLabel:'',fallbackZone:''})));
 let monitorStarted=false;s.start=vi.fn(async()=>{monitorStarted=true;});
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 const height=vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockImplementation(function(){
  // At scrollTop=3300, a 33px estimate starts at row 88, while 40px starts at row 70.
  // Measuring the first rendered row feeds a different estimate back into the window.
  return (this as HTMLElement).matches('[data-testid="quality-fish-row"]') ? monitorStarted&&(this as HTMLElement).textContent?.includes('LIVE087USDT')?40:33 : 0;
 });
 const viewport=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockImplementation(function(){return (this as HTMLElement).matches('[data-testid="quality-fish-table"]')?448:0;});
 try {
  const view=render(<RouteLoadBoundary><FishQuality state={s}/></RouteLoadBoundary>);
  const box=screen.getByTestId('quality-fish-table');box.scrollTop=3300;fireEvent.scroll(box);
  fireEvent.click(screen.getByRole('button',{name:'开始监测'}));fireEvent.click(screen.getByRole('button',{name:'基于信号时间'}));expect(s.start).toHaveBeenCalledTimes(1);
  s.running=true;s.progress={done:0,total:350,current:''};
  s.study={...s.study,results:[...s.study.results]};
  view.rerender(<RouteLoadBoundary><FishQuality state={s}/></RouteLoadBoundary>);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTestId('quality-fish-table')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'暂停监测'})).toBeEnabled();
  for(const row of screen.getAllByTestId('quality-fish-row'))expect(row).toHaveStyle({height:'40px'});
  for(let done=1;done<=3;done++){
   s.progress={done,total:350,current:''};s.study={...s.study,results:[...s.study.results]};
   view.rerender(<RouteLoadBoundary><FishQuality state={s}/></RouteLoadBoundary>);
  }
  box.scrollTop=350*40;fireEvent.scroll(box);expect(screen.getByText('LIVE349USDT')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();expect(log).not.toHaveBeenCalled();
 } finally {height.mockRestore();viewport.mockRestore();log.mockRestore();}
});
it('allows a veto-only sell plan to run and be fixed for detector comparison without an ordinary threshold',async()=>{
 const {makeQualityHoldingVeto}=await import('@/lib/fish/qualityFilters');
 const s=state(),plan=s.study.sellPlans![0];plan.holdingVetoes=[makeQualityHoldingVeto('static-drawdown','>=',5)];
 seedColumnResults(s);
 render(<FishQuality state={s}/>);
 expect(screen.queryByRole('button',{name:'设置状态 S 原始值卖出算法'})).toBeNull();
 // 【用户要求】2026-11-01 卖出列表头只留三栏名称（进程已删），与「静态最大回撤」同一行
 expect(screen.getAllByTestId('quality-sell-parts')[0]).toHaveTextContent(/^加仓次数.*几何仓位.*相对涨幅.*盈亏比$/);
 openOriginalMonitor();fireEvent.click(screen.getByRole('button',{name:'固定此方案，比较探测算法'}));
 expect(s.selectSell).toHaveBeenCalledWith(plan.id);expect(screen.queryByRole('button',{name:'清除门槛'})).toBeNull();

});
it('defaults to one row per symbol/time, toggles detector details from the header and preserves partial and bulk selection',()=>{
 const s=state(), ids=s.study.selectedRowIds!;
 s.study.selectedRowIds=[ids[0]];
 const view=render(<FishQuality state={s}/>);
 const toggle=screen.getByRole('button',{name:'展开探测算法明细'});
 expect(toggle).toHaveAttribute('aria-expanded','false');expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
 const checkbox=()=>within(screen.getAllByTestId('quality-fish-row')[0]).getByRole('checkbox') as HTMLInputElement;
 expect(checkbox().indeterminate).toBe(true);expect(checkbox()).not.toBeChecked();
 expect(within(screen.getByTestId('quality-combination-toolbar')).queryByRole('button',{name:/隐藏未选行|隐藏未运行/})).toBeNull();
 fireEvent.click(toggle);expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3);
 fireEvent.click(toggle);expect(checkbox().indeterminate).toBe(true);
 expect(s.setSelectedRows).not.toHaveBeenCalled();
 fireEvent.click(checkbox());expect(s.setSelectedRows).toHaveBeenLastCalledWith(expect.arrayContaining(ids));
 s.study={...s.study,selectedRowIds:vi.mocked(s.setSelectedRows).mock.calls.at(-1)![0]};view.rerender(<FishQuality state={s}/>);
 expect(qualityRunSamples(s.study)).toHaveLength(1);expect(checkbox()).toBeChecked();
 fireEvent.click(toggle);expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3);expect(s.setSelectedRows).toHaveBeenCalledTimes(1);
 for(const row of screen.getAllByTestId('quality-fish-row'))expect(within(row).getByRole('checkbox')).toBeChecked();
 fireEvent.click(toggle);expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
 fireEvent.click(checkbox());expect(s.setSelectedRows).toHaveBeenLastCalledWith([]);
});
// 【用户要求】2026-11-02 结果不显示区间：同一信号不同时间的买入各占一行；同一次买入的信号库来源仍合并
it('shows each buy of a signal as its own row with exact results, merging only sources of the same buy',()=>{
 const s=state(), first=s.study.samples[0];
 s.study.samples=[first,{...first,id:'later',enteredAt:first.enteredAt!+60000,groups:[s.study.groups[1].id],source:{...first.source,fish:s.study.samples[1].source.fish}}];
 s.study=importQualityLibrary(s.study,[{...first.source,id:'library',fish:undefined}]);
 const samples=qualityComparisonRows(s.study),plan=s.study.sellPlans![0];plan.rule={metric:plan.metric,direction:'<',threshold:.5};
 s.study.results=samples.map((r,i)=>({key:qualityResultKey(r,plan,0),sampleId:r.id,groupId:plan.id,evaluatedAt:T,status:'closed',returnPct:[10,-5,1][i],adversePct:-i,drawdownPct:i*2,heldHours:i+1}));
 s.study.selectedRowIds=qualityDisplayRows(s.study).map(r=>r.id);
 render(<FishQuality state={s}/>);
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(2);expect(screen.getByTestId('quality-row-count')).toHaveTextContent('共 2 行 · 1 条信号');
 expect(screen.getByTestId('quality-fish-table')).not.toHaveTextContent('～');
 for(const r of screen.getAllByTestId('quality-fish-row'))expect(r).not.toHaveTextContent('信号库');
 for(const label of ['+10.00%','-5.00%'])expect(screen.getAllByTitle(new RegExp('收益率 '+label.replace(/[+.]/g,m=>'\\'+m))).length).toBeGreaterThan(0);
 chooseSource('fish');
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
 expect(screen.getByTestId('quality-row-count')).toHaveTextContent('共 1 行 · 1 条信号');
 const merged = screen.getByTestId('quality-fish-row');
 expect(within(merged).getByTitle(/收益率 -5\.00%～\+10\.00%/)).toBeInTheDocument();
 fireEvent.click(within(merged).getByRole('checkbox'));
 expect(s.setSelectedRows).toHaveBeenLastCalledWith([]);
 fireEvent.click(screen.getByRole('button',{name:'展开探测算法明细'}));
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(2);
});
it('keeps source filters working without source badges in detector comparison rows', () => {
  const s=state();
  s.study.samples=s.study.samples.map(row=>({...row,origin:'mined',origins:['mined'],source:{...row.source,mined:{anchorMs:T}}}));
  const plain={...s.study.samples[0].source,id:'manual',symbol:'BBBUSDT',mined:undefined};
  s.study=importQualityFish(s.study,[plain]);
  s.study=importQualityLibrary(s.study,[{id:'library',symbol:'CCCUSDT',timeMs:T,timeLabel:'',fallbackZone:''}]);
  render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button',{name:'展开探测算法明细'}));
  const rows=screen.getAllByTestId('quality-fish-row');
  for(const row of rows) {
    expect(within(row).queryByText('默认值挖掘')).toBeNull();
    expect(within(row).queryByText('信号库')).toBeNull();
  }
  const source = screen.getByLabelText('鱼质量的来源');
  fireEvent.click(source);for (const label of ['全部来源 3','鱼舱 1','信号库 1','捕捞库 1'])expect(screen.getByRole('option',{name:label})).toBeInTheDocument();fireEvent.click(source);
  chooseSource('mined');
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3);
  for(const row of screen.getAllByTestId('quality-fish-row')) { expect(row).toHaveTextContent('AAAUSDT'); expect(within(row).queryByText('默认值挖掘')).toBeNull(); }
  chooseSource('fish');
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
  expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('BBBUSDT');
  chooseSource('library');
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
  expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('CCCUSDT');
});
it('matches the cabin row layout, with two sells, one detector column, and three detector rows for one signal', () => {
  const s = state(); seedColumnResults(s); render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button',{name:'展开探测算法明细'}));
  expect(screen.getByTestId('fish-quality').parentElement).not.toHaveAttribute('data-testid', 'fish-cabin');
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3); expect(screen.getAllByTestId('quality-sell-column')).toHaveLength(2); expect(screen.getAllByTestId('quality-detector-column')).toHaveLength(1);
  ['标的', '信号时间', '探测算法', '市场', '评分', '捕捞过程'].forEach(name => expect(screen.getByRole('columnheader', { name: new RegExp(name) })).toBeVisible());
  expect(screen.queryByTestId('quality-distribution')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^鱼质量/, expanded: true })); expect(screen.queryByTestId('quality-fish-table')).toBeNull();
  expect(s.study.samples).toHaveLength(3);
});
it('opens sell parameter editing from monitoring conditions, outside the combination table', () => {
  const s = state(); render(<FishQuality state={s}/>);
  const table = within(screen.getByTestId('quality-fish-table'));
  expect(table.queryByRole('button', { name: /^设置.*卖出算法$/ })).toBeNull();
  openOriginalMonitor();
  expect(screen.getByTestId('sell-plan-draft-0')).toBeVisible();
  expect(s.setRule).not.toHaveBeenCalled();
  expect(s.setSellPlans).not.toHaveBeenCalled();
});
it('lets the user fix one sell plan for detector comparisons from monitoring settings', () => {
  const s = state(), row = qualityComparisonRows(s.study)[0];
  s.study.cohortIds = []; // Old saved batches must not hide the list after removing this feature.
  s.study.sellPlans!.forEach((p, i) => { p.rule = { metric: p.metric, direction: '<', threshold: i ? -8 : .5 }; s.study.results.push({ key: qualityResultKey(row, p, 0), sampleId: row.id, groupId: p.id, evaluatedAt: T, status: 'closed', returnPct: i ? -5 : 10 }); });
  render(<FishQuality state={s}/>);
  // 【用户要求】2026-10-26 盈亏分布模块删掉
  expect(screen.queryByRole('button', { name: /盈亏分布/ })).toBeNull(); expect(screen.queryByTestId('quality-distribution')).toBeNull();
  const settings=screen.getByLabelText('持仓监测条件');
  openOriginalMonitor(settings);
  fireEvent.click(screen.getByRole('button', { name: '固定此方案，比较探测算法' }));
  fireEvent.click(settings);
  expect(s.selectSell).toHaveBeenCalledWith('sell-state-raw');
  expect(screen.queryByRole('button', { name: /固定当前批次|换用全部/ })).toBeNull();
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('筛选鱼质量信号'), { target: { value: 'ZZZ' } }); expect(screen.queryByTestId('quality-fish-row')).toBeNull();
});
it('keeps monitoring details behind help and removes the observation settings control', () => {
  const s = state(); render(<FishQuality state={s}/>);
  expect(screen.queryByRole('button', { name: '鱼质量观察设置' })).toBeNull();
  expect(screen.queryByLabelText('鱼质量观察小时')).toBeNull();
  expect(screen.queryByText('新方案默认 333 USDT 名义仓位、5 倍杠杆。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '持仓监测说明' }));
  expect(screen.getByText('新方案默认 333 USDT 名义仓位、5 倍杠杆。')).toBeVisible();
  expect(s.setObserveHours).not.toHaveBeenCalled();
  openOriginalMonitor(screen.getByRole('button', {name:'持仓监测条件'}));
  expect(screen.getByTestId('quality-monitor-editor')).toBeVisible(); expect(screen.queryByLabelText('鱼质量观察小时')).toBeNull();
  expect(screen.queryByLabelText('自动跟踪新鱼及更新收益')).toBeNull();
});

// 【用户要求】2026-10-26 信号库的信号纳入卖出比较，并与鱼舱的鱼区分
it('filters by each retained source and keeps detector evidence on signals shared with the cabin', () => {
  const s = state();
  s.study = importQualityLibrary(s.study, [{ id: 'lib', symbol: 'AAAUSDT', timeMs: T, timeLabel: '', fallbackZone: '' }, { id: 'lib2', symbol: 'ZZZUSDT', timeMs: T, timeLabel: '', fallbackZone: '' }]);
  render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button',{name:'展开探测算法明细'}));
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(4);
  for(const row of screen.getAllByTestId('quality-fish-row')) expect(within(row).queryByText('信号库')).toBeNull();
  const source = screen.getByLabelText('鱼质量的来源');
  fireEvent.click(source);expect(screen.getByRole('option',{name:'信号库 2'})).toBeInTheDocument();fireEvent.click(source);
  chooseSource('library'); expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(4);
  const libraryOnly=screen.getAllByTestId('quality-fish-row').find(r=>r.textContent?.includes('ZZZUSDT'))!;expect(within(libraryOnly).getByTestId('quality-detector-cell')).toHaveTextContent('—');expect(within(libraryOnly).queryByTestId('fish-process-open')).toBeNull();
  for (const r of screen.getAllByTestId('quality-fish-row')) expect(within(r).queryByText('信号库')).toBeNull();
  chooseSource('fish'); expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'展开探测算法明细'}));
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3);
  for (const row of screen.getAllByTestId('quality-fish-row')) expect(within(row).getByTestId('quality-detector-cell')).not.toHaveTextContent('—');
  expect(within(screen.getAllByTestId('quality-fish-row')[0]).queryByText('信号库')).toBeNull();
});

it('allows selecting only a filtered source across the scroll window, shows checked rows, and clears selection before a new run', () => {
  const s = state();
  s.study = importQualityLibrary(s.study, Array.from({length: 61}, (_,i) => ({id:`lib-${i}`,symbol:`COIN${i}USDT`,timeMs:T+i*60000,timeLabel:'',fallbackZone:''})));
  s.study.selectedRowIds = [];
  const view = render(<FishQuality state={s}/>);
  expect(screen.getByRole('button', {name:'开始监测'})).toBeDisabled();
  chooseSource('library');
  fireEvent.click(screen.getByLabelText('全选当前筛选信号'));
  const ids = (s.setSelectedRows as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as string[];
  expect(ids).toHaveLength(61); expect(ids).not.toContain(qualityComparisonRows(s.study).find(r => r.origin !== 'library')!.id);
  s.study = {...s.study, selectedRowIds: ids}; view.rerender(<FishQuality state={s}/>);
  expect(screen.getByRole('button', {name:'开始监测'})).toBeEnabled();
  expect(screen.getByLabelText('全选当前筛选信号')).toBeChecked();
  const box = screen.getByTestId('quality-fish-table');
  box.scrollTop = 61 * 33; fireEvent.scroll(box);
  expect(screen.getByText('COIN0USDT')).toBeInTheDocument();
  expect(screen.getAllByRole('checkbox').every(el => (el as HTMLInputElement).checked)).toBe(true);
  fireEvent.click(screen.getAllByRole('checkbox')[1]); expect((s.setSelectedRows as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]).toHaveLength(60);
  fireEvent.click(screen.getByLabelText('全选当前筛选信号')); expect(s.setSelectedRows).toHaveBeenLastCalledWith([]);
});

it('sorts the single detector column in both directions and filters to one exact detector/threshold row', () => {
  const s = state(); render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button',{name:'展开探测算法明细'}));
  fireEvent.click(screen.getByRole('button', {name:'按探测算法排序'}));
  const first = () => screen.getAllByTestId('quality-detector-cell')[0];
  expect(first()).toHaveTextContent('> 1');
  fireEvent.click(screen.getByRole('button', {name:'按探测算法排序'})); expect(first()).toHaveTextContent('> 3');
});

// 【用户反馈】2026-10-26「表头显示 793，但表中完全没这么多」：不再分页，所有行在同一个滚动框里
it('keeps every row reachable in one scroll box, renders only the visible window and counts months within the source filter', () => {
  const s = state();
  const lib = Array.from({ length: 300 }, (_, i) => ({ id: `l${i}`, symbol: `S${String(i).padStart(3, '0')}USDT`, timeMs: T - i * 3600_000, timeLabel: '', fallbackZone: '' }));
  s.study = importQualityLibrary(s.study, lib);
  render(<FishQuality state={s}/>);
  expect(screen.getByTestId('quality-row-count')).toHaveTextContent('共 301 行 · 301 条信号');
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
  const shown = screen.getAllByTestId('quality-fish-row').length;
  expect(shown).toBeGreaterThan(10); expect(shown).toBeLessThan(60);
  const box = screen.getByTestId('quality-fish-table');
  box.scrollTop = 300 * 33; fireEvent.scroll(box);
  expect(screen.getByText('S299USDT')).toBeInTheDocument(); expect(screen.queryByText('S000USDT')).toBeNull();
  chooseSource('fish');
  expect(screen.getByTestId('quality-row-count')).toHaveTextContent('共 1 行 · 1 条信号 · 同一信号已合并（筛选自 301 条信号）');
  expect(within(screen.getByLabelText('鱼质量的月份')).getByRole('option', { name: '全部月份（1）' })).toBeInTheDocument();
});

it('sorts each sell header by numeric return in both directions, keeps missing results last, and links sold trades to campaigns', () => {
  const s = state();
  s.study = importQualityLibrary(s.study, ['LOSS', 'GAIN', 'MISSING'].map((symbol, i) => ({ id: `lib-${i}`, symbol, timeMs: T, timeLabel: '', fallbackZone: '' })));
  s.study.sellPlans!.forEach(p => { p.rule = { metric: p.metric, direction: '<', threshold: .5 }; });
  const rows = qualityComparisonRows(s.study);
  s.study.results = rows.filter(r => r.source.symbol !== 'MISSING').flatMap(row => s.study.sellPlans!.map(p => {
    const value = row.source.symbol === 'GAIN' ? 30 : row.source.symbol === 'LOSS' ? -20 : 10;
    return { key: qualityResultKey(row, p, 0), sampleId: row.id, groupId: p.id, evaluatedAt: T + 600000, status: 'closed' as const, entryTime: T, entryPrice: 100, endTime: T + 600000, endPrice: 100 + value, returnPct: value, pnl: value, peakPct: 40 };
  }));
  render(<FishQuality state={s}/>);
  const symbols = () => screen.getAllByTestId('quality-fish-row').map(r => r.textContent);
  for (const label of ['状态 S 原始值', 'CDA-5mins 原始值']) {
    // 【用户要求】2026-11-01 卖出列不再有收益率栏（进程已删）：按同口径的首仓涨幅排序（本例出场价＝100＋收益率）
    fireEvent.click(screen.getByRole('button', { name: `按${label}首仓涨幅排序` }));
    expect(symbols()[0]).toContain('GAIN'); expect(symbols().at(-1)).toContain('MISSING');
    fireEvent.click(screen.getByRole('button', { name: `按${label}首仓涨幅排序` }));
    expect(symbols()[0]).toContain('LOSS'); expect(symbols().at(-1)).toContain('MISSING');
  }
  const link = screen.getAllByTestId('quality-sell-additions')[0].closest('a')!;
  expect(link.getAttribute('href')).toMatch(/^\/journal\/campaigns\/fish-sell-.*\?section=quality$/);
  expect(screen.getAllByTestId('quality-price-change-header')[1]).toHaveAttribute('aria-sort', 'ascending');
});

// 【用户要求】2026-10-26 盈亏分布模块与卖出方案同步提示都删掉，盘面保持干净
it('shows no profit-distribution panel or definition-sync notice, even after a run finishes', () => {
  const s = state(), row = qualityComparisonRows(s.study)[0], p = s.study.sellPlans![0];
  p.rule = { metric: p.metric, direction: '<', threshold: .5 };
  const view = render(<FishQuality state={{ ...s, running: true }}/>);
  s.study = { ...s.study, results: [{ key: qualityResultKey(row, p, 0), sampleId: row.id, groupId: p.id, evaluatedAt: T, status: 'closed', returnPct: -12, peakPct: 24 }] };
  view.rerender(<FishQuality state={s}/>);
  expect(screen.queryByTestId('quality-distribution')).toBeNull();
  expect(screen.queryByText(/卖出方案已同步/)).toBeNull(); expect(screen.queryByText(/正在纠错/)).toBeNull();
});
it('hands the evaluator the on-screen rows first and updates that order after scrolling', () => {
  const s = state();
  s.study = importQualityLibrary(s.study, Array.from({ length: 200 }, (_, i) => ({ id: `l${i}`, symbol: `S${String(i).padStart(3, '0')}USDT`, timeMs: T - (i + 1) * 3600_000, timeLabel: '', fallbackZone: '' })));
  render(<FishQuality state={s}/>);
  const rows = qualityComparisonRows(s.study), byId = new Map(rows.map(r => [r.id, r.source.symbol]));
  const firstCall = vi.mocked(s.setPriority).mock.calls.at(-1)![0];
  expect(byId.get(firstCall[0])).toBe('AAAUSDT'); expect(new Set(firstCall).size).toBe(rows.length);
  const box = screen.getByTestId('quality-fish-table'); box.scrollTop = 200 * 33; fireEvent.scroll(box);
  const afterScroll = vi.mocked(s.setPriority).mock.calls.at(-1)![0];
  expect(byId.get(afterScroll[0])).not.toBe('AAAUSDT'); expect(screen.getByText(byId.get(afterScroll[0])!)).toBeInTheDocument();
});

// 【用户要求】2026-10-26 比较卖出时的买入过滤（条件由用户设）
it('saves an ATR percentage from the static filter settings', () => {
  const s = state();
  render(<FishQuality state={s}/>);
  openBuyFilters();
  fireEvent.click(screen.getByRole('button', { name: '买入过滤条件' }));
  fireEvent.click(screen.getByRole('button', { name: '添加条件' }));
  fireEvent.change(screen.getByLabelText('买入条件 1 指标'), { target: { value: 'atr-price-pct-v1:ATRP' } });
  fireEvent.change(screen.getByLabelText('买入条件 1 K 线周期'), { target: { value: '15m' } });
  fireEvent.change(screen.getByLabelText('买入条件 1 ATR 周期（根）'), { target: { value: '7' } });
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  const [filter] = vi.mocked(s.setFilters).mock.calls[0][0];
  expect(filter.direction).toBe('<');
  expect(filter.snapshot).toMatchObject({ interval: '15m', unit: '%', statistic: 'ATRP' });
  expect(JSON.parse(filter.snapshot.definitionKey!)[0]).toContain('atr(H, L, C, 7) / C * 100');
});
it('shows the ATR filter judgment beside its percent without consuming the three signal readings',async()=>{
  const {makeQualityBuyFilter,makeQualitySignalMetrics}=await import('@/lib/fish/qualityFilters');
  const {qualityFilterReadingKey}=await import('@/lib/fish/quality');
  const {readQualityTableSheet}=await import('@/lib/fish/qualityTableExport');
  const s=state(), key='atr-price-pct-v1:ATRP', filter=makeQualityBuyFilter(key,'<',3);
  const metrics=makeQualitySignalMetrics([key,'atr-price-pct-v1:avg_ATRP','atr-price-pct-v1:avg_ATRP_2'],[ATR_PRICE_PCT_DEF]);
  s.study=separateQualityFilters({...s.study,buyFilters:[filter],signalMetrics:metrics,filterReadings:[]});
  const view=render(<FishQuality state={s}/>);
  openBuyFilters();
  expect(screen.getAllByTestId('quality-signal-reading-column')).toHaveLength(3);
  expect(screen.getByRole('columnheader',{name:/是否满足.*< 3%/})).toBeVisible();
  const firstRow=()=>within(screen.getAllByTestId('quality-fish-row')[0]);
  expect(firstRow().getByTestId('quality-atr-status')).toHaveTextContent('待计算');
  const row=qualityComparisonRows(s.study)[0], readingKey=qualityFilterReadingKey(row,filter);
  for (const [value,expected] of [[2.4,'满足'],[3,'不满足'],[4,'不满足']] as const) {
    s.study={...s.study,filterReadings:[{key:readingKey,value}]};
    view.rerender(<FishQuality state={s}/>);
    expect(firstRow().getByTestId('quality-atr-status').textContent).toBe(expected);
    expect(firstRow().getByTestId('quality-filter-cell').textContent).toBe(value+'%');
    const table=screen.getByTestId('quality-fish-table').querySelector('table')!;
    const sheet=readQualityTableSheet(table,{selectedOnly:false}),idx=sheet.columns.findIndex(c=>c.header==='波动率占比（%）');
    expect(sheet.rows[0].slice(idx-1,idx+1)).toEqual([expected,value+'%']);
    expect(table.tHead!.rows[2].cells.length).toBe(table.querySelectorAll('col').length);
  }
  s.study={...s.study,filterReadings:[{key:readingKey,error:'行情缺失'}],buyFilters:[makeQualityBuyFilter(key,'>',3)]};
  view.rerender(<FishQuality state={s}/>);
  expect(firstRow().getByTestId('quality-atr-status')).toHaveTextContent('缺数据');
  expect(firstRow().getByTestId('quality-filter-cell').textContent).toBe('—');
  fireEvent.click(screen.getByRole('button',{name:'买入过滤条件'}));
  expect(screen.getByLabelText('买入条件 1 方向')).toHaveValue('>');
});

it('saves standalone conditions and shows their judgments without masking selling results', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const s = state(); render(<FishQuality state={s}/>);
  openBuyFilters();
  fireEvent.click(screen.getByRole('button', { name: '买入过滤条件' }));
  expect(screen.getByText('未设置过滤条件')).toBeVisible();
  expect(screen.queryByTestId('quality-holding-veto-editor')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '添加条件' }));
  expect(screen.getByLabelText('买入条件 1 指标')).toHaveValue('state:state'); expect(screen.getByLabelText('买入条件 1 门槛')).toHaveValue(.7);
  fireEvent.change(screen.getByLabelText('买入条件 1 门槛'), { target: { value: '' } }); fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  expect(screen.getByRole('alert')).toHaveTextContent('有限数字'); expect(s.setFilters).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('买入条件 1 门槛'), { target: { value: '0.65' } }); fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  expect(s.setFilters).toHaveBeenCalledWith([expect.objectContaining({ label: '状态 S 原始值', metric: 'state', direction: '>', threshold: .65, enabled: true })]);
  cleanup();
  const f = makeQualityBuyFilter('state:state', '>', .65), row = qualityComparisonRows(s.study)[0];
  s.study = separateQualityFilters({ ...s.study, buyFilters: [f], filterReadings: [{ key: qualityFilterReadingKey(row, f), value: .5 }] });
  render(<FishQuality state={s}/>);
  openBuyFilters();
  fireEvent.click(screen.getByRole('button', { name: '静态过滤说明' }));
  expect(screen.getByText(/信号时点读数按原信号时间生成/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '静态过滤说明' }));
  expect(within(screen.getAllByTestId('quality-fish-row')[0]).queryByText('未买入')).toBeNull();
  expect(screen.getAllByTestId('quality-filter-cell')[0]).toHaveAttribute('data-filter-state','fail');
  // 【用户要求】2026-10-26 比较卖出与比较探测合并为一个视图：没有分页
  expect(screen.queryByRole('tab', { name: /比较探测/ })).toBeNull();
});
// 【用户要求】2026-10-26「鱼质量中的所有表头都要能够排序」
it('refreshes visible stars for an existing merged library signal and clears them when its rating is removed',()=>{
  const s=state(),signal={id:'library',symbol:'AAAUSDT',timeMs:T,timeLabel:'',fallbackZone:''};
  s.study=importQualityLibrary(s.study,[signal],T);
  const view=render(<FishQuality state={s}/>);
  expect(screen.getByLabelText('评分 0 星')).toBeInTheDocument();
  s.study=importQualityLibrary(s.study,[{...signal,quality:5}],T+1);
  view.rerender(<FishQuality state={s}/>);
  expect(screen.getByLabelText('评分 5 星')).toBeInTheDocument();
  expect(screen.queryByLabelText('评分 0 星')).not.toBeInTheDocument();
  s.study=importQualityLibrary(s.study,[signal],T+2);
  view.rerender(<FishQuality state={s}/>);
  expect(screen.getByLabelText('评分 0 星')).toBeInTheDocument();
  expect(s.start).not.toHaveBeenCalled();
});
it('sorts by every header, keeping empty values last in both directions', () => {
  const s = state();
  s.study = importQualityLibrary(s.study, [{ id: 'l1', symbol: 'BBBUSDT', timeMs: T - 3600_000, timeLabel: '', fallbackZone: '', quality: 5 }, { id: 'l2', symbol: 'CCCUSDT', timeMs: T - 7200_000, timeLabel: '', fallbackZone: '', quality: 2 }]);
  const plan = s.study.sellPlans![0]; plan.rule = { metric: plan.metric, direction: '<', threshold: .5 };
  const rows = qualityComparisonRows(s.study), lib1 = rows.find(r => r.source.symbol === 'BBBUSDT')!, lib2 = rows.find(r => r.source.symbol === 'CCCUSDT')!;
  s.study.results.push({ key: qualityResultKey(lib1, plan, 0), sampleId: lib1.id, groupId: plan.id, evaluatedAt: T, status: 'closed', returnPct: -3, entryTime: T, entryPrice: 100, endTime: T + 60_000, endPrice: 97 }, { key: qualityResultKey(lib2, plan, 0), sampleId: lib2.id, groupId: plan.id, evaluatedAt: T, status: 'closed', returnPct: 8, entryTime: T, entryPrice: 100, endTime: T + 60_000, endPrice: 108 });
  render(<FishQuality state={s}/>);
  const symbols = () => [...new Set(screen.getAllByTestId('quality-fish-row').map(r => r.textContent!.match(/[A-Z]{3}USDT/)![0]))];
  for (const label of ['标的', '信号时间', '市场', '评分', '捕捞过程', '探测算法']) expect(screen.getByRole('button', { name: `按${label}排序` })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '按评分排序' })); expect(symbols()).toEqual(['BBBUSDT', 'CCCUSDT', 'AAAUSDT']);
  fireEvent.click(screen.getByRole('button', { name: '按评分排序' })); expect(symbols()).toEqual(['CCCUSDT', 'BBBUSDT', 'AAAUSDT']); // 无评分仍在最后
  fireEvent.click(screen.getByRole('button', { name: '按状态 S 原始值首仓涨幅排序' })); expect(symbols()).toEqual(['CCCUSDT', 'BBBUSDT', 'AAAUSDT']);
  fireEvent.click(screen.getByRole('button', { name: '按状态 S 原始值首仓涨幅排序' })); expect(symbols()).toEqual(['BBBUSDT', 'CCCUSDT', 'AAAUSDT']);
  fireEvent.click(screen.getByRole('button', { name: '按捕捞过程排序' })); expect(symbols()[0]).toBe('AAAUSDT');
  fireEvent.click(screen.getByRole('button', { name: '按标的排序' })); expect(symbols()).toEqual(['AAAUSDT', 'BBBUSDT', 'CCCUSDT']);
  expect(screen.getByRole('columnheader', { name: /标的/ })).toHaveAttribute('aria-sort', 'ascending');
});
it('sorts ordinary and batch catches by actual capture time in both directions, with missing times last', () => {
  const s = state();
  s.study.samples = s.study.samples.map((sample, index) => ({
    ...sample, origin: index < 2 ? 'mined' : 'fish', origins: index < 2 ? ['mined'] : ['fish'],
    source: {
      ...sample.source, symbol: index < 2 ? 'AAAUSDT' : 'BBBUSDT',
      timeMs: index < 2 ? T : T - 60_000, mined: index < 2 ? { anchorMs: T } : undefined,
      caughtAt: T + (index < 2 ? 10_000 : 30_000),
    },
  }));
  s.study = importQualityLibrary(s.study, [{ id: 'manual', symbol: 'CCCUSDT', timeMs: T + 60_000, timeLabel: '', fallbackZone: '' }]);
  render(<FishQuality state={s}/>);
  const symbols = () => screen.getAllByTestId('quality-fish-row').map(row => row.textContent!.match(/[A-Z]{3}USDT/)![0]);
  const heading = screen.getByTestId('quality-mined-at-column');
  const button = within(heading).getByRole('button', { name: '按捕捞时间排序' });
  expect(symbols()).toEqual(['CCCUSDT', 'AAAUSDT', 'BBBUSDT']);
  fireEvent.click(button);
  expect(heading).toHaveAttribute('aria-sort', 'descending');
  expect(symbols()).toEqual(['BBBUSDT', 'AAAUSDT', 'CCCUSDT']);
  fireEvent.click(button);
  expect(heading).toHaveAttribute('aria-sort', 'ascending');
  expect(symbols()).toEqual(['AAAUSDT', 'BBBUSDT', 'CCCUSDT']);
  fireEvent.click(screen.getByRole('button', { name: '展开探测算法明细' }));
  expect(symbols()).toEqual(['AAAUSDT', 'AAAUSDT', 'BBBUSDT', 'CCCUSDT']);
});
it('sorts sell outcomes among bought signals only; not-bought and pending rows stay last', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const s = state();
  s.study = importQualityLibrary(s.study, ['BBB', 'CCC', 'DDD'].map((b, i) => ({ id: b, symbol: `${b}USDT`, timeMs: T - (i + 1) * 3600_000, timeLabel: '', fallbackZone: '' })));
  const plan = s.study.sellPlans![0], f = makeQualityBuyFilter('state:state', '>', .7); plan.rule = { metric: plan.metric, direction: '<', threshold: .5 };
  const rows = qualityComparisonRows(s.study), by = (sym: string) => rows.find(r => r.source.symbol === sym)!;
  // BBB 收益最高但没买入，CCC 待判断，DDD 买入
  s.study.results.push(...[['BBBUSDT', 50], ['CCCUSDT', 40], ['DDDUSDT', 1]].map(([sym, v]) => ({ key: qualityResultKey(by(sym as string), plan, 0), sampleId: by(sym as string).id, groupId: plan.id, evaluatedAt: T, status: 'closed' as const, returnPct: v as number, entryTime: T, entryPrice: 100, endTime: T + 60_000, endPrice: 100 + (v as number) })));
  s.study = { ...s.study, buyFilters: [f], filterReadings: [{ key: qualityFilterReadingKey(by('BBBUSDT'), f), value: .1 }, { key: qualityFilterReadingKey(by('DDDUSDT'), f), value: .9 }] };
  render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button', { name: '按状态 S 原始值首仓涨幅排序' }));
  expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('DDDUSDT');
});
it('links only sold or held trades to their campaign; a registered buy waiting for a threshold is not a link', () => {
  const s = state(), row = qualityComparisonRows(s.study)[0], [sPlan, cPlan] = s.study.sellPlans!;
  sPlan.rule = { metric: sPlan.metric, direction: '<', threshold: .5 };
  s.study.results.push({ key: qualityResultKey(row, sPlan, 0), sampleId: row.id, groupId: sPlan.id, evaluatedAt: T, status: 'closed', entryTime: T, entryPrice: 10, endTime: T + 60_000, endPrice: 11, pnl: 10, returnPct: 10 },
    { key: qualityResultKey(row, cPlan, 0), sampleId: row.id, groupId: cPlan.id, evaluatedAt: T, status: 'waiting', entryTime: T, entryPrice: 10 });
  render(<FishQuality state={s}/>);
  const first = screen.getAllByTestId('quality-fish-row')[0];
  const [sold, waiting] = within(first).getAllByTestId('quality-sell-additions');
  expect(sold.closest('a')).not.toBeNull(); expect(waiting.closest('a')).toBeNull();
});
it('replaces dynamic drawdown with peak gain and sorts each seller independently, preserving zero and missing values',()=>{
 const s=state();s.study=importQualityLibrary(s.study,['HIGH','LOW','MISSING'].map(symbol=>({id:symbol,symbol,timeMs:T,timeLabel:'',fallbackZone:''})));
 const [sp,cp]=s.study.sellPlans!;sp.rule={metric:sp.metric,direction:'<',threshold:.5};cp.rule={metric:cp.metric,direction:'<',threshold:-8};
 for(const row of qualityComparisonRows(s.study).filter(r=>['HIGH','LOW'].includes(r.source.symbol))) for(const p of [sp,cp]){
  const high=row.source.symbol==='HIGH',state=p===sp;
  s.study.results.push({key:qualityResultKey(row,p,0),sampleId:row.id,groupId:p.id,evaluatedAt:T,status:'closed',returnPct:high?10:-5,adversePct:state?(high?-25:0):(high?-2:-40),drawdownPct:state?(high?35:8):(high?6:50),peakPct:state?(high?35:0):(high?6:50)});
 }
 render(<FishQuality state={s}/>);
 const high=()=>screen.getAllByTestId('quality-fish-row').find(r=>r.textContent?.includes('HIGH'))!;
 const low=()=>screen.getAllByTestId('quality-fish-row').find(r=>r.textContent?.includes('LOW'))!;
 const missing=()=>screen.getAllByTestId('quality-fish-row').find(r=>r.textContent?.includes('MISSING'))!;
 expect(within(high()).getAllByTestId('quality-static-drawdown').map(x=>x.textContent)).toEqual(['25.00%','2.00%']);
 expect(within(high()).getAllByTestId('quality-peak-gain').map(x=>x.textContent)).toEqual(['+35.00%','+6.00%']);
 expect(within(low()).getAllByTestId('quality-static-drawdown')[0]).toHaveTextContent('0.00%');
 expect(within(missing()).getAllByTestId('quality-static-drawdown').every(x=>x.textContent==='—')).toBe(true);
 for(const type of ['静态最大回撤','峰值涨幅']){
  fireEvent.click(screen.getByRole('button',{name:`按状态 S 原始值${type}排序`}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('HIGH');
  fireEvent.click(screen.getByRole('button',{name:`按状态 S 原始值${type}排序`}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('LOW');
  expect(screen.getAllByTestId('quality-fish-row').at(-1)).toHaveTextContent('MISSING');
  fireEvent.click(screen.getByRole('button',{name:`按CDA-5mins 原始值${type}排序`}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('LOW');
 }
 expect(screen.queryByRole('tab',{name:/比较探测/})).toBeNull();
});
// 【用户要求】2026-10-26「卖出比较的列表，我希望可以批量选中，比如按住 shift 就可以进行连续选择」
it('shift-click selects (or clears) the whole run of rows between the last clicked row and this one, in on-screen order', () => {
  const s = state();
  s.study = importQualityLibrary(s.study, Array.from({length: 8}, (_,i) => ({id:`lib-${i}`,symbol:`COIN${i}USDT`,timeMs:T+i*60000,timeLabel:'',fallbackZone:''})));
  s.study.selectedRowIds = [];
  const view = render(<FishQuality state={s}/>);
  chooseSource('library');
  const set = s.setSelectedRows as ReturnType<typeof vi.fn>;
  const boxes = () => screen.getAllByTestId('quality-fish-row').map(row => within(row).getByRole('checkbox'));
  const symbols = () => screen.getAllByTestId('quality-fish-row').map(row => row.textContent!.match(/COIN\d+USDT/)![0]);
  const shown = symbols();
  fireEvent.click(boxes()[1]);
  let ids = set.mock.calls.at(-1)![0] as string[];
  expect(ids).toHaveLength(1);
  s.study = {...s.study, selectedRowIds: ids}; view.rerender(<FishQuality state={s}/>);
  fireEvent.click(boxes()[5], {shiftKey: true});
  ids = set.mock.calls.at(-1)![0] as string[];
  expect(ids).toHaveLength(5);
  s.study = {...s.study, selectedRowIds: ids}; view.rerender(<FishQuality state={s}/>);
  expect(boxes().map(b => (b as HTMLInputElement).checked)).toEqual(shown.map((_, i) => i >= 1 && i <= 5));
  // 再按住 Shift 往回点一行已选的：从上次点的那行到这一行一起取消
  fireEvent.click(boxes()[3], {shiftKey: true});
  ids = set.mock.calls.at(-1)![0] as string[];
  s.study = {...s.study, selectedRowIds: ids}; view.rerender(<FishQuality state={s}/>);
  expect(boxes().map(b => (b as HTMLInputElement).checked)).toEqual(shown.map((_, i) => i >= 1 && i <= 2));
  expect(boxes()[0]).toHaveAttribute('title', '按住 Shift 点另一行可连续选择');
});
it('provides two unconfigured drawdown vetoes, validates the user threshold, and can add an account indicator veto', () => {
 const s=state();render(<FishQuality state={s}/>);openOriginalMonitor(screen.getByRole('button', {name:'持仓监测条件'}));
 const legacy=screen.getByTestId('quality-hard-stop-legacy');fireEvent.click(legacy.querySelector('summary')!);
 const editor=within(legacy).getByTestId('quality-holding-veto-editor');
 expect(within(editor).getByLabelText('持仓否决 1 指标')).toHaveValue('static-drawdown');
 expect(within(editor).getByLabelText('持仓否决 2 指标')).toHaveValue('dynamic-drawdown');
 expect(within(editor).getByLabelText('持仓否决 1 阈值')).toHaveValue(null);expect(within(editor).getByLabelText('启用持仓否决 1')).not.toBeChecked();
 fireEvent.click(within(editor).getByLabelText('启用持仓否决 1'));fireEvent.click(screen.getByRole('button',{name:/^保存到「状态 S 原始值」$/}));
 expect(screen.getByRole('alert')).toHaveTextContent('填写有限数字');expect(s.setHoldingVetoes).not.toHaveBeenCalled();expect(s.setSellPlans).not.toHaveBeenCalled();
 fireEvent.change(within(editor).getByLabelText('持仓否决 1 阈值'),{target:{value:'-10'}});fireEvent.click(screen.getByRole('button',{name:/^保存到「状态 S 原始值」$/}));
 expect(screen.getByRole('alert')).toHaveTextContent('大于 0');
 fireEvent.change(within(editor).getByLabelText('持仓否决 1 阈值'),{target:{value:'12'}});
 fireEvent.click(within(editor).getByRole('button',{name:'添加否决条件'}));
 fireEvent.change(within(editor).getByLabelText('持仓否决 3 指标'),{target:{value:'state:state'}});
 fireEvent.change(within(editor).getByLabelText('持仓否决 3 方向'),{target:{value:'<='}});
 fireEvent.change(within(editor).getByLabelText('持仓否决 3 阈值'),{target:{value:'.4'}});fireEvent.click(within(editor).getByLabelText('启用持仓否决 3'));
 fireEvent.click(screen.getByRole('button',{name:/^保存到「状态 S 原始值」$/}));
 expect(s.setFilters).not.toHaveBeenCalled();expect(s.setObserveHours).not.toHaveBeenCalled();
 expect(s.setSellPlans).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({id:s.study.sellPlans![0].id,holdingVetoes:[expect.objectContaining({kind:'static-drawdown',threshold:12,enabled:true}),expect.objectContaining({kind:'indicator',metric:'state',direction:'<=',threshold:.4,enabled:true})],mirrorTakeProfit:undefined})]));
});
it('shows the effective decimal threshold for duplicate static vetoes without silently enabling a dynamic veto',async()=>{
 const {makeQualityHoldingVeto}=await import('@/lib/fish/qualityFilters');
 const s=state();s.study.sellPlans![0].holdingVetoes=[makeQualityHoldingVeto('static-drawdown','>=',7.7),makeQualityHoldingVeto('static-drawdown','>=',30)];
 render(<FishQuality state={s}/>);openOriginalMonitor(screen.getByRole('button', {name:'持仓监测条件'}));
 const summary=screen.getByTestId('quality-veto-risk-summary');
 expect(summary).toHaveTextContent('自由静态最大回撤 ≥ 7.7%（同类条件中较小阈值先触发）；动态回撤否决未启用');
 expect(s.setHoldingVetoes).not.toHaveBeenCalled();expect(s.setSellPlans).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('持仓否决 2 指标'),{target:{value:'dynamic-drawdown'}});
 expect(summary).toHaveTextContent('自由静态最大回撤 ≥ 7.7%；动态回撤 ≥ 30%');
 fireEvent.click(screen.getByRole('button',{name:'保存到「状态 S 原始值」'}));
 expect(s.setSellPlans).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({id:'sell-state-raw',holdingVetoes:[expect.objectContaining({kind:'static-drawdown',threshold:7.7}),expect.objectContaining({kind:'dynamic-drawdown',threshold:30})],mirrorTakeProfit:undefined})]));
});
// 【用户要求】2026-10-26 从鱼质量点进交易战役，返回时回到鱼质量原来的位置
it('opens with the remembered tab, filters and sort when coming back from a campaign', async () => {
  const { saveQualityReturn, armQualityReturn, finishQualityReturn } = await import('@/lib/fish/qualityReturn');
  window.history.replaceState({ key: 'fish-entry', idx: 1 }, '');
  saveQualityReturn({ ui: { open: true, query: 'AAA', month: '', algorithm: '', origin: '', phase: 'detect', detectorExpanded: true, sort: 'symbol', ascending: true, tableTop: 0 }, scroll: [] });
  expect(armQualityReturn()).toBe(true);
  render(<FishQuality state={state()}/>);
  expect(screen.getByTestId('quality-mode')).toHaveTextContent('持仓监测');
  expect(screen.getByLabelText('筛选鱼质量信号')).toHaveValue('AAA');
  expect(screen.getByRole('columnheader', {name: /标的/})).toHaveAttribute('aria-sort', 'ascending');
  expect(screen.getByRole('button',{name:'展开探测算法明细'})).toHaveAttribute('aria-expanded','true');
  finishQualityReturn();
  cleanup();
  render(<FishQuality state={state()}/>);
  expect(screen.getByLabelText('筛选鱼质量信号')).toHaveValue('');
});
// 【用户要求】2026-10-26「每一个过滤门槛与卖出算法绑定」「在每个卖出算法的动态最大回撤的后面，再增加一个持仓时间」
it('edits standalone filters without masking sell outcomes, with sortable holding times', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const s = state();
  s.study = importQualityLibrary(s.study, [{ id: 'l1', symbol: 'BBBUSDT', timeMs: T - 3600_000, timeLabel: '', fallbackZone: '' }, { id: 'l2', symbol: 'CCCUSDT', timeMs: T - 7200_000, timeLabel: '', fallbackZone: '' }]);
  const [sPlan, cPlan] = s.study.sellPlans!, f = makeQualityBuyFilter('state:state', '>', .7);
  for (const p of [sPlan, cPlan]) p.rule = { metric: p.metric, direction: '<', threshold: .5 };
  sPlan.buyFilters = [f]; cPlan.buyFilters = [];
  s.study = separateQualityFilters(s.study);
  const rows = qualityComparisonRows(s.study), by = (sym: string) => rows.find(r => r.source.symbol === sym)!;
  s.study.filterReadings = [{ key: qualityFilterReadingKey(by('BBBUSDT'), f), value: .1 }, { key: qualityFilterReadingKey(by('CCCUSDT'), f), value: .9 }];
  s.study.results = ['BBBUSDT', 'CCCUSDT'].flatMap((sym, i) => [sPlan, cPlan].map(p => ({ key: qualityResultKey(by(sym), p, 0), sampleId: by(sym).id, groupId: p.id, evaluatedAt: T, status: 'closed' as const, entryTime: T, entryPrice: 100, endTime: T + 1, endPrice: 101, returnPct: 1, pnl: 1, heldHours: i ? 30 : .5 })));
  render(<FishQuality state={s}/>);
  openBuyFilters();
  const row = (sym: string) => screen.getAllByTestId('quality-fish-row').find(r => r.textContent!.includes(sym))!;
  // BBB 在状态 S 方案下没买入（不满足 > 0.7），在 CDA 方案（不过滤）下照常有结果
  const held = (sym: string) => within(row(sym)).getAllByTestId('quality-held-time').map(c => c.textContent);
  expect(held('BBBUSDT')).toEqual(['30 分钟', '30 分钟']);
  expect(held('CCCUSDT')).toEqual(['30.0 小时', '30.0 小时']);
  expect(within(row('BBBUSDT')).queryByText('未买入')).toBeNull();
  // 镜像与探测标签固定分列：峰值 → 首仓涨幅 → 半仓镜像 → 探测标签 → 持仓时间
  const headers = screen.getAllByRole('columnheader').map(h => h.textContent ?? '');
  const peak = headers.findIndex(h => h.startsWith('峰值涨幅'));
  expect(headers[peak + 1]).toMatch(/^首仓涨幅/);
  expect(headers[peak + 2]).toMatch(/^镜像平衡减仓/);
  // 2026-11-01 半仓镜像后重复的「加仓次数」列已删（卖出列里已有）
  // 2026-11-02 持仓监测里的「探测标签」已删（买前过滤已有）
  expect(headers[peak + 3]).toMatch(/^镜像时间/);
  expect(headers[peak + 4]).toMatch(/^持仓时间/);
  expect(headers.some(h=>h.startsWith('动态最大回撤'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '按CDA-5mins 原始值持仓时间排序' }));
  const order = () => [...new Set(screen.getAllByTestId('quality-fish-row').map(r => r.textContent!.match(/[A-Z]{3}USDT/)![0]))];
  expect(order().slice(0, 2)).toEqual(['CCCUSDT', 'BBBUSDT']);
  expect(screen.queryByRole('button',{name:'设置状态 S 原始值的买入过滤'})).toBeNull();
  expect(screen.queryByTestId('quality-filter-owner')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'买入过滤条件'}));
  expect(screen.queryByRole('tablist',{name:'选择要设置过滤的卖出方案'})).toBeNull();
  fireEvent.change(screen.getByLabelText('买入条件 1 门槛'),{target:{value:'0.8'}});
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  expect(s.setFilters).toHaveBeenLastCalledWith([expect.objectContaining({metric:'state',threshold:.8})]);
  expect(s.start).not.toHaveBeenCalled(); expect(s.startFilter).not.toHaveBeenCalled();
});

// 【用户要求】2026-10-27 把「重新开始」做进「开始监测」：主按钮开始 / 暂停，▾ 里「从头重新计算」
it('folds restart into the start button menu, during a run too, and requires a selected row', () => {
  const s = state(); s.running = true; s.progress = { done: 3, total: 6, current: 'AAAUSDT' };
  const view = render(<FishQuality state={s}/>);
  expect(screen.queryByRole('button', { name: '重新开始' })).toBeNull();
  const more = screen.getByRole('button', { name: '开始监测的其他方式' });
  expect(more).toBeEnabled();
  fireEvent.click(more);
  expect(screen.getByText(/先停止当前批次/)).toBeVisible();
  expect(screen.getByText('从头重新计算')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '基于筛选时间' }));
  expect(s.restart).toHaveBeenCalledExactlyOnceWith('screening'); expect(s.start).not.toHaveBeenCalled();
  expect(screen.queryByText('从头重新计算')).toBeNull();
  s.running = false; view.rerender(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button', { name: '开始监测' }));
  expect(s.start).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '基于筛选时间' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '基于信号时间' }));
  expect(s.start).toHaveBeenCalledExactlyOnceWith(false, undefined, false, 'signal');
  expect(s.restart).toHaveBeenCalledOnce();
  s.study = { ...s.study, selectedRowIds: [] }; view.rerender(<FishQuality state={s}/>);
  expect(screen.getByRole('button', { name: '开始监测的其他方式' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '开始监测' })).toBeDisabled();
});
it('passes each selected static calculation time to the filter runner',()=>{
  const s=state(),runStaticSettings=vi.fn();
  s.study.independentFilters=true;
  s.study.signalMetrics=[{id:'metric',label:'读数',metric:'结果',snapshot:s.study.sellPlans![0].snapshot}];
  render(<FishQuality state={{...s,runStaticSettings}}/>);
  for(const [label,basis] of [['信号','signal'],['筛选','screening'],['反事实','counterfactual']]){
    fireEvent.click(screen.getByLabelText('开始过滤的其他方式'));
    fireEvent.click(screen.getByRole('button',{name:'基于'+label+'时间'}));
    expect(runStaticSettings).toHaveBeenLastCalledWith(true,basis);
  }
});
it('offers counterfactual time for both starting and restarting holding monitoring', () => {
  const s = state();
  render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button', { name: '开始监测' }));
  fireEvent.click(screen.getByRole('button', { name: '基于反事实时间' }));
  expect(s.start).toHaveBeenCalledExactlyOnceWith(false, undefined, false, 'counterfactual');
  fireEvent.click(screen.getByRole('button', { name: '开始监测的其他方式' }));
  fireEvent.click(screen.getByRole('button', { name: '基于反事实时间' }));
  expect(s.restart).toHaveBeenCalledExactlyOnceWith('counterfactual');
});

// 【用户要求】2026-10-27「持仓一票否决卖出其实是隶属于持仓监测模块」
it('keeps holding vetoes under 持仓监测, per sell plan', async () => {
  const { makeQualityHoldingVeto } = await import('@/lib/fish/qualityFilters');
  const s = state(); s.study.sellPlans![1].holdingVetoes = [makeQualityHoldingVeto('dynamic-drawdown', '>=', 20)];
  render(<FishQuality state={s}/>);
  openBuyFilters();
  const monitor = screen.getByRole('region', { name: '持仓监测模块' }), filter = screen.getByTestId('quality-filter-controls');
  fireEvent.click(within(monitor).getByRole('button', { name: '持仓监测说明' })); expect(screen.getByText('1 项监测条件')).toBeVisible();
  fireEvent.click(within(monitor).getByRole('button', { name: '持仓监测说明' })); expect(screen.queryByText('1 项监测条件')).toBeNull();
  fireEvent.click(within(filter).getByRole('button', { name: '静态过滤说明' })); expect(screen.getByRole('dialog', { name: '静态过滤说明' })).not.toHaveTextContent('否决');
  fireEvent.click(within(filter).getByRole('button', { name: '静态过滤说明' }));
  openOriginalMonitor(within(monitor).getByRole('button', {name:'持仓监测条件'}));
  const tab = screen.getByRole('tab', { name: new RegExp(s.study.sellPlans![1].label) });
  fireEvent.click(tab);
  expect(screen.getByTestId('quality-monitor-editor')).toHaveTextContent(`持仓监测 · ${s.study.sellPlans![1].label}`);
  expect(screen.getByLabelText('持仓否决 1 阈值')).toHaveValue(20);
});
// 【用户要求】2026-10-26「比较探测中，我希望可以在列表中的表头直接选中对应的算法（可以选中一个，也可以选中多个）」
it('picks one or several detectors straight from the detector header, keeps the toolbar in sync and clears with 全部', () => {
  // 2026-11-06 打开组合表时显示全部历史算法；预设只用于主动筛选。
  const s = defaultDetectorState(); render(<FishQuality state={s}/>);
  fireEvent.click(screen.getByRole('button', { name: '展开探测算法明细' }));
  const symbols = () => screen.getAllByTestId('quality-fish-row').map(r => r.textContent!.match(/D\dUSDT/)![0]).sort();
  expect(symbols()).toEqual(['D0USDT', 'D1USDT', 'D2USDT', 'D3USDT']);
  fireEvent.click(screen.getByRole('button', { name: '在表头选择探测算法' }));
  const picker = screen.getByTestId('quality-detector-picker');
  const boxes = () => within(picker).getAllByRole('checkbox') as HTMLInputElement[];
  expect(boxes()).toHaveLength(3); expect(boxes().map(b => b.checked)).toEqual([false, false, false]);
  expect(within(picker).queryByRole('checkbox', { name: /> 0\.06$/ })).toBeNull();
  expect(within(picker).getByRole('button', { name: '全部' })).toBeDisabled();
  // 2026-11-02 筛选栏的探测算法下拉已删除（表头已有）
  expect(screen.queryByRole('button', { name: '鱼质量的探测算法' })).toBeNull();
  fireEvent.click(boxes()[1]);
  expect(symbols()).toEqual(['D1USDT']);
  fireEvent.click(boxes()[0]);
  expect(symbols()).toEqual(['D0USDT', 'D1USDT']);
  expect(screen.getByRole('button', { name: '在表头选择探测算法' })).toHaveTextContent('2');
  expect(within(picker).getByText('已选 2 / 3')).toBeInTheDocument();
  // 再点一次取消其中一个；「仅此」只看这一项
  fireEvent.click(boxes()[1]);
  expect(symbols()).toEqual(['D0USDT']);
  fireEvent.click(within(picker).getAllByRole('button', { name: /^只看 / })[2]);
  expect(symbols()).toEqual(['D2USDT']);
  fireEvent.click(within(picker).getByRole('button', { name: '全部' }));
  expect(symbols()).toEqual(['D0USDT', 'D1USDT', 'D2USDT', 'D3USDT']);
});

it('places independent filter results immediately after capture, runs without sell rules and sorts readings with missing values last', async () => {
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const s = state(), f = makeQualityBuyFilter('state:state', '>', .7);
  s.study = importQualityLibrary(s.study, ['LOWUSDT', 'HIGHUSDT', 'PENDINGUSDT'].map((symbol, i) => ({ id: symbol, symbol, timeMs: T + i * 60000, timeLabel: '', fallbackZone: '' })));
  s.study.sellPlans = s.study.sellPlans!.map(p => ({ ...p, buyFilters: [f] }));
  s.study.selectedRowIds = qualityDisplayRows(s.study).map(r => r.id);
  s.study.filterReadings = qualityComparisonRows(s.study).filter(r => r.source.symbol !== 'PENDINGUSDT').map(r => ({ key: qualityFilterReadingKey(r, f), value: r.source.symbol === 'LOWUSDT' ? .5 : .9, at: T }));
  const view = render(<FishQuality state={s}/>);
  openBuyFilters();
  const headerRows = screen.getByTestId('quality-fish-table').querySelectorAll('thead tr');
  const headers = within(headerRows[headerRows.length - 1] as HTMLElement).getAllByRole('columnheader'), filterColumn = screen.getByTestId('quality-filter-column');
  expect(headers[7]).toHaveTextContent('捕捞过程'); expect(headers[8]).toBe(filterColumn); expect(filterColumn).toHaveTextContent('过滤 · 状态 S 原始值'); expect(filterColumn).toHaveTextContent('> 0.7');
  expect(screen.getAllByTestId('quality-filter-column')).toHaveLength(1);
  const run = screen.getByRole('button', { name: '开始过滤' }); expect(run).toBeEnabled(); fireEvent.click(run); expect(s.startFilter).toHaveBeenCalledTimes(1);
  const reading = (symbol: string) => within(screen.getAllByTestId('quality-fish-row').find(row => row.textContent!.includes(symbol))!).getByTestId('quality-filter-cell');
  expect(reading('LOWUSDT')).toHaveTextContent('0.5不满足'); expect(reading('HIGHUSDT')).toHaveTextContent('0.9满足'); expect(reading('PENDINGUSDT')).toHaveTextContent('—待计算');
  const sorter = within(filterColumn).getByRole('button', { name: /读数排序/ }); fireEvent.click(sorter);
  expect(filterColumn).toHaveAttribute('aria-sort', 'descending'); expect(screen.getAllByTestId('quality-fish-row').at(-1)).toHaveTextContent('PENDINGUSDT');
  fireEvent.click(sorter); expect(filterColumn).toHaveAttribute('aria-sort', 'ascending'); expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('LOWUSDT');
  s.study = { ...s.study, sellPlans: s.study.sellPlans.map(p => ({ ...p, buyFilters: [{ ...f, threshold: .4 }] })) };
  view.rerender(<FishQuality state={s}/>); expect(reading('LOWUSDT')).toHaveTextContent('0.5满足'); expect(s.startFilter).toHaveBeenCalledTimes(1);
});

it('jumps from the symbol without toggling selection, including merged rows and library rows, and respects unavailable charts', () => {
  const s = state(), jump = vi.fn();
  s.study = importQualityLibrary(s.study, [{ id: 'lib', symbol: 'LIBUSDT', timeMs: T, timeLabel: '', fallbackZone: '' }]);
  const view = render(<FishQuality state={s} onJump={jump} canJump={() => true}/>);
  for (const symbol of ['AAAUSDT', 'LIBUSDT']) {
    fireEvent.click(screen.getByRole('button', { name: `查看 ${symbol} 盘面` }));
    expect(jump.mock.calls.at(-1)![0]).toMatchObject({ symbol, timeMs: T });
  }
  expect(s.setSelectedRows).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '展开探测算法明细' }));
  expect(screen.getAllByRole('button', { name: '查看 AAAUSDT 盘面' })).toHaveLength(3);
  view.rerender(<FishQuality state={s} onJump={jump} canJump={source => source.symbol !== 'LIBUSDT'}/>);
  const unavailable = screen.getByRole('button', { name: '查看 LIBUSDT 盘面' });
  expect(unavailable).toBeDisabled(); fireEvent.click(unavailable); expect(jump).toHaveBeenCalledTimes(2);
});
// 【用户要求】2026-10-26「我找不到鱼质量中的自动挖掘入口了」：合并后自动挖掘面板常驻显示，不用切分页
it('shows the continuous-mining panel right away in the merged 卖出与探测 view', async () => {
  const { newMiningState, currentDefaultRules } = await import('@/lib/fish/mining');
  const mining = { state: { ...newMiningState(), rules: currentDefaultRules() }, running: false, anchorMs: null, progress: null, waiting: '', start: vi.fn(), pause: vi.fn(), setTarget: vi.fn() };
  render(<FishQuality state={state()} mining={mining as never}/>);
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.getByTestId('quality-mode')).toHaveTextContent('持仓监测');
  expect(screen.getByTestId('fish-mining-panel')).toBeVisible();
  expect(screen.getByRole('region', { name: '批量捕捞模块' })).toBeVisible();
  expect(screen.getByRole('region', { name: '买前过滤模块' })).toBeVisible();
  expect(screen.getByRole('region', { name: '持仓监测模块' })).toBeVisible();
  const modules = screen.getByTestId('quality-modules');
  expect(Array.from(modules.children).map(el => el.getAttribute('aria-label'))).toEqual(['批量捕捞模块', '买前过滤模块', '持仓监测模块']);
  fireEvent.click(within(screen.getByRole('region', { name: '批量捕捞模块' })).getByRole('button', { name: '批量捕捞' }));
  expect(screen.getByRole('region', { name: '批量捕捞模块' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '开始批量捕捞' })).toBeNull();
  fireEvent.click(within(screen.getByRole('region', { name: '批量捕捞模块' })).getByRole('button', { name: '批量捕捞' }));
  expect(screen.getByRole('button', { name: '开始批量捕捞' })).toBeInTheDocument();
  expect(screen.queryByLabelText('固定卖出方案')).toBeNull();
});
// 【用户要求】2026-10-27「这个地方属于同一个模块，放在一起」「卖出改成：监测」「把过滤独立出来，与监测并列」
it('keeps filtering and monitoring in workflow order with controls on the left', () => {
  const s = state(); s.running = true; s.progress = { done: 2333, total: 2360, current: '' };
  render(<FishQuality state={s}/>);
  openBuyFilters();
  const group = screen.getByRole('region', { name: '持仓监测模块' }), filter = screen.getByTestId('quality-filter-controls');
  expect(within(group).getByTestId('quality-mode')).toHaveTextContent('持仓监测');
  for (const name of ['暂停监测', '开始监测的其他方式', '持仓监测条件']) expect(within(group).getByRole('button', { name })).toBeInTheDocument();
  expect(within(group).getByRole('status')).toHaveTextContent('监测进行中2333 / 236098.9%');
  expect(within(group).getByRole('progressbar',{name:'持仓监测处理进度'})).toHaveAttribute('aria-valuenow','2333');
  expect(within(group).queryByRole('button', { name: '开始监测' })).toBeNull();
  expect(within(group).queryByRole('button', { name: '买入过滤条件' })).toBeNull();
  expect(within(filter).getByRole('button', { name: '买入过滤条件' })).toBeInTheDocument();
  expect(within(filter).queryByRole('button', { name: '持仓监测条件' })).toBeNull();
  expect(filter.nextElementSibling).toBe(group);
  expect(group.parentElement).not.toHaveClass('justify-between');
});

it('shows a holding market cooldown as automatic waiting while preserving progress and pause controls',()=>{
 const s=state();s.running=true;s.progress={done:33,total:89,current:'RETRYUSDT',waitingUntil:T+180000};s.study.monitorTimeBasis='signal';
 render(<FishQuality state={s}/>);const group=screen.getByRole('region',{name:'持仓监测模块'});
 expect(within(group).getByRole('status')).toHaveTextContent('等待续跑');expect(within(group).getByRole('status')).toHaveTextContent('33 / 89');
 expect(within(group).getByRole('progressbar')).toHaveAttribute('title',expect.stringMatching(/UTC\+8.*监测起点：信号时间/));
 fireEvent.click(within(group).getByRole('button',{name:'暂停监测'}));expect(s.cancel).toHaveBeenCalledOnce();
});

it('keeps a historical 429 result recoverable without a red permanent-error dump or changing its saved reason',()=>{
 const s=state(),row=qualityRunSamples(s.study)[0],plan=s.study.sellPlans![0];
 const saved={key:qualityResultKey(row,plan,s.study.observeHours),sampleId:row.id,groupId:plan.id,status:'error' as const,evaluatedAt:T,reason:'币安 · klines?symbol=AAAUSDT · 币安 HTTP 429：行情限频'};
 s.study.results=[saved];render(<FishQuality state={s}/>);
 expect(screen.getAllByTestId('quality-monitor-rate-wait')[0]).toHaveTextContent('行情限流 · 待续跑');expect(screen.queryByTestId('quality-monitor-error')).toBeNull();expect(s.study.results[0]).toEqual(saved);
});

it('starts and pauses filtering and monitoring independently while bulk mining is running', async () => {
  const { newMiningState } = await import('@/lib/fish/mining');
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const s = state(); s.study.sellPlans![0].buyFilters = [makeQualityBuyFilter('state:state', '>', .7)];
  const mining = { state: { ...newMiningState(), enabled: true }, running: true, anchorMs: T, progress: { done: 12, total: 518 }, waiting: '', start: vi.fn(), pause: vi.fn(), setTarget: vi.fn() };
  const view = render(<FishQuality state={s} mining={mining as never}/>);
  openBuyFilters();
  const filter = () => screen.getByRole('region', { name: '买前过滤模块' }), monitor = () => screen.getByRole('region', { name: '持仓监测模块' });
  fireEvent.click(within(filter()).getByRole('button', { name: '开始过滤' })); expect(s.startFilter).toHaveBeenCalledOnce(); expect(s.start).not.toHaveBeenCalled();
  s.filterRunning = true; s.filterProgress = { done: 1, total: 2, current: '', matched: 1 }; view.rerender(<FishQuality state={s} mining={mining as never}/>);
  const start = within(monitor()).getByRole('button', { name: '开始监测' }); expect(start).toBeEnabled(); fireEvent.click(start); fireEvent.click(screen.getByRole('button',{name:'基于筛选时间'})); expect(s.start).toHaveBeenCalledExactlyOnceWith(false,undefined,false,'screening');
  s.running = true; s.progress = { done: 0, total: 2, current: '' }; view.rerender(<FishQuality state={s} mining={mining as never}/>);
  expect(within(filter()).getByRole('status')).toHaveTextContent(/过滤进行中\s*1\s*\/\s*2\s*50\.0%/);
  expect(within(filter()).getByText('命中 1')).toBeVisible();
  expect(within(filter()).getByRole('progressbar',{name:'买前过滤处理进度'})).toHaveAttribute('aria-valuenow','1'); expect(within(monitor()).getByRole('status')).toHaveTextContent(/监测进行中\s*0\s*\/\s*2\s*0\.0%/);
  fireEvent.click(within(filter()).getByRole('button', { name: '暂停过滤' })); expect(s.cancelFilter).toHaveBeenCalledOnce(); expect(s.cancel).not.toHaveBeenCalled(); expect(mining.pause).not.toHaveBeenCalled();
  fireEvent.click(within(monitor()).getByRole('button', { name: '暂停监测' })); expect(s.cancel).toHaveBeenCalledOnce(); expect(mining.pause).not.toHaveBeenCalled();
});

it('offers 1-minute and 5-minute fall vetoes with user percentage thresholds and applies both to the chosen plan', () => {
 const s=state();render(<FishQuality state={s}/>);
 openOriginalMonitor(screen.getByRole('button', {name:'持仓监测条件'}));
 fireEvent.change(screen.getByLabelText('持仓否决 1 指标'),{target:{value:'drop-1m'}});
 fireEvent.change(screen.getByLabelText('持仓否决 2 指标'),{target:{value:'drop-5m'}});
 for(const [i,value] of [[1,'2.5'],[2,'4']] as const){fireEvent.click(screen.getByLabelText(`启用持仓否决 ${i}`));fireEvent.change(screen.getByLabelText(`持仓否决 ${i} 阈值`),{target:{value}});expect(screen.getByLabelText(`持仓否决 ${i} 方向`)).toBeDisabled();}
 expect(screen.getByTestId('quality-veto-risk-summary')).toHaveTextContent('1分钟内跌幅 ≥ 2.5%；5分钟内跌幅 ≥ 4%');
 fireEvent.click(screen.getByRole('button',{name:'保存到「状态 S 原始值」'}));
 expect(s.setSellPlans).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({id:'sell-state-raw',holdingVetoes:[expect.objectContaining({kind:'drop-1m',threshold:2.5,enabled:true}),expect.objectContaining({kind:'drop-5m',threshold:4,enabled:true})],mirrorTakeProfit:undefined})]));
});


function seedColumnResults(s:FishQualityState){
  const row=qualityDisplayRows(s.study)[0];
  for(const p of s.study.sellPlans!){
    const key=qualityResultKey(row,p,s.study.observeHours);
    if(!s.study.results.some(r=>r.key===key))s.study.results.push({key,sampleId:row.id,groupId:p.id,status:'closed',entryTime:T,entryPrice:100,endTime:T+60000,endPrice:95,pnl:-5,returnPct:-5,evaluatedAt:T+60000});
  }
}

it('separates matching sellers and collapses only the selected plan’s columns',()=>{
  const s=state(), original=s.study.sellPlans![0];
  s.study.sellPlans=[original,{...original,id:'copy',label:'独立副本'}];
  seedColumnResults(s);
  render(<FishQuality state={s}/>);
  const group=screen.getByTestId('quality-monitor-group') as HTMLTableCellElement;
  const table=screen.getByTestId('quality-fish-table').querySelector('table')!;
  const checkWidths=()=>expect(table.tHead!.rows[2].cells.length).toBe(table.tBodies[0].rows[0].cells.length);
  expect(screen.getByRole('columnheader',{name:'卖出方案 独立副本'})).toBeVisible();
  expect(screen.queryByText('2 个水平')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'折叠卖出方案 独立副本'}));
  expect(group.colSpan).toBe(9);
  expect(screen.queryByRole('button',{name:'按独立副本盈亏比排序'})).toBeNull();
  checkWidths();
  fireEvent.click(screen.getByRole('button',{name:'折叠卖出方案 '+original.label}));
  expect(group.colSpan).toBe(2);
  expect(screen.getByRole('button',{name:'开始监测'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'展开卖出方案 独立副本'}));
  checkWidths();
  expect(screen.getByRole('button',{name:'按独立副本盈亏比排序'})).toBeVisible();
  expect(screen.getByRole('button',{name:'开始监测'})).toBeEnabled();
  expect(s.setSellPlans).not.toHaveBeenCalled();
});

it('keeps the actual drawdown and removes the threshold column from the combination table and export', async () => {
  const s = state(); seedColumnResults(s); render(<FishQuality state={s}/>);
  expect(screen.getByTestId('quality-monitor-group')).toHaveAttribute('colspan', '16');
  expect(screen.queryByRole('columnheader', { name: '限制静态最大回撤' })).not.toBeInTheDocument();
  expect(screen.queryByTestId('quality-limited-drawdown')).not.toBeInTheDocument();
  const table = screen.getByTestId('quality-fish-table').querySelector('table')!;
  expect(table.querySelectorAll('colgroup col')).toHaveLength(table.tHead!.rows[2].cells.length);
  const { readQualityTableSheet } = await import('@/lib/fish/qualityTableExport');
  const sheet = readQualityTableSheet(table, { selectedOnly: false });
  expect(sheet.columns.map(column => column.header)).toContain('静态最大回撤');
  expect(sheet.columns.map(column => column.header)).not.toContain('限制静态最大回撤');
  expect(sheet.rows.length).toBeGreaterThan(0);
  expect(sheet.rows.every(row => row.length === sheet.columns.length)).toBe(true);
  expect(screen.queryAllByTestId('quality-half-mirror')).toHaveLength(2);
  // BSS 不是默认探测算法：下拉里不列，表头不报数
  expect(screen.getByRole('columnheader', { name: '探测变量数量' })).toHaveTextContent('');
  fireEvent.click(screen.getByRole('button', { name: '在表头选择探测算法' }));
  expect(within(screen.getByTestId('quality-detector-picker')).getByText('当前数据里没有默认探测算法的信号')).toBeInTheDocument();
  expect(within(screen.getByTestId('quality-detector-picker')).queryAllByRole('checkbox')).toHaveLength(0);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryAllByRole('button', { name: /统计分析/ })).toHaveLength(0);
  expect(screen.queryByTestId('quality-statistics-dialog')).not.toBeInTheDocument();
  expect(screen.queryByTestId('quality-screening-statistics-dialog')).not.toBeInTheDocument();
  expect(within(screen.getByTestId('quality-fish-table')).queryByRole('button', { name: /^设置.*卖出算法$/ })).toBeNull();
  expect(s.setRule).not.toHaveBeenCalled(); expect(s.setSelectedRows).not.toHaveBeenCalled(); expect(s.start).not.toHaveBeenCalled();
});

// 【用户要求】2026-10-27「买前过滤、持仓监测都只针对被选中的数据」：提示本轮范围，筛选外勾着的不算
it('tells the hook which rows are in view and shows how many checked signals this run will process', () => {
  const s = state(); render(<FishQuality state={s}/>);
  expect(screen.getByTestId('quality-run-scope')).toHaveTextContent('本轮处理已勾选 1 条');
  expect(vi.mocked(s.setScope).mock.calls.at(-1)![0]).toHaveLength(qualityDisplayRows(s.study).length);
  fireEvent.change(screen.getByLabelText('筛选鱼质量信号'), { target: { value: 'ZZZ' } });
  expect(vi.mocked(s.setScope).mock.calls.at(-1)![0]).toEqual([]);
  // 2026-11-04 勾选都在筛选外时写明在哪，并给「切到包含勾选的筛选」
  expect(screen.getByTestId('quality-selection-scope')).toHaveTextContent(/本轮处理 0 条 · 勾选的 1 条都在当前筛选外（.+ 1）切到包含勾选的筛选/);
  expect(screen.getByRole('button', { name: '开始监测' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '开始监测' })).toHaveAttribute('title', expect.stringContaining('切到包含勾选的筛选'));
});


it('removes the redundant run-state column while keeping the standard source and selection controls',()=>{
 const s=state();render(<FishQuality state={s}/>);
 expect(screen.queryByTestId('quality-run-state-column')).toBeNull();expect(screen.queryByTestId('quality-run-state-cell')).toBeNull();expect(screen.queryByRole('button',{name:'在表头筛选运行状态'})).toBeNull();
 expect(screen.getByRole('button',{name:'按信号时间排序'})).toBeInTheDocument();expect(screen.getByRole('checkbox',{name:'全选当前筛选信号'})).toBeInTheDocument();expect(s.start).not.toHaveBeenCalled();
});

it('explains unavailable filtering and provides a resume/retry action that reuses cached readings independently',async()=>{
 const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
 const s=state();s.study=separateQualityFilters(s.study);const h=render(<FishQuality state={s}/>);
  openBuyFilters();
 expect(screen.getByRole('button',{name:'开始过滤'})).toBeDisabled();
 // 旁边已有「条件设置」，不再另写「未设置过滤条件 · 点此设置」；原因放在按钮悬停里
 expect(screen.queryByText(/点此设置/)).toBeNull();expect(screen.getByRole('button',{name:'开始过滤'})).toHaveAttribute('title','先设置并启用买入过滤条件，或添加读数算法');
 fireEvent.click(screen.getByRole('button',{name:'买入过滤条件'}));expect(screen.getByTestId('quality-buy-filter-editor')).toBeVisible();
 cleanup();s.study.buyFilters=[makeQualityBuyFilter('state:state','>',.7)];s.filterProgress={done:1857,total:2054,current:''};
 s.resumeFiltering=vi.fn();render(<FishQuality state={s}/>);openBuyFilters();fireEvent.click(screen.getByRole('button',{name:'继续过滤'}));expect(s.resumeFiltering).toHaveBeenCalledOnce();expect(s.startFilter).not.toHaveBeenCalled();expect(s.start).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'继续过滤'})).toHaveAttribute('title',expect.stringContaining('有效读数直接复用'));
 cleanup();render(<FishQuality state={{...s,resumeFiltering:undefined,filterError:'本轮还有 2 项缺数据'}}/>);openBuyFilters();expect(screen.getByRole('button',{name:'重试缺数据'})).toBeEnabled();expect(screen.getByRole('alert')).toHaveTextContent('2 项');
});

it('saves the chosen L0 source beneath the mirror settings on the active holding plan',async()=>{
 const {makeQualitySellPlan,replaceQualitySellPlans}=await import('@/lib/fish/qualitySellPlans');
 const s=state();
 s.study=replaceQualitySellPlans(s.study,[{...makeQualitySellPlan('sell-dbl5-guard:line','<',0,[]),id:'sell-state-raw'}]);
 render(<FishQuality state={s}/>);
 openOriginalMonitor();
 const select=screen.getByRole('combobox',{name:'L0 选择'});
 expect(screen.getByLabelText('启用镜像平衡减仓策略').compareDocumentPosition(select)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(select).toHaveValue('');
 fireEvent.change(select,{target:{value:'selected-l0-dbl5-execution-line-v1'}});
 fireEvent.click(screen.getByRole('button',{name:/保存到/}));
 expect(s.setSellPlans).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({id:'sell-state-raw',payoffRiskVersion:'selected-l0-dbl5-execution-line-v1'})]));
});

it('offers mirror values on explicit enable and validates custom percentages before saving any settings',()=>{
 const s=state();render(<FishQuality state={s}/>);
 openOriginalMonitor();
 const enable=screen.getByLabelText('启用镜像平衡减仓策略');
 expect(enable).not.toBeChecked();
 expect(screen.getByLabelText('镜像平衡减仓涨幅')).toBeDisabled();
 fireEvent.click(enable);
 expect(screen.getByLabelText('镜像平衡减仓涨幅')).toHaveValue(5);
 expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(50);
 fireEvent.change(screen.getByLabelText('镜像平衡减仓卖出百分比'),{target:{value:'101'}});
 fireEvent.click(screen.getByRole('button',{name:/保存到/}));
 expect(screen.getByRole('alert')).toHaveTextContent('不超过 100%');expect(s.setHoldingVetoes).not.toHaveBeenCalled();expect(s.setSellPlans).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('镜像平衡减仓涨幅'),{target:{value:'8'}});
 fireEvent.change(screen.getByLabelText('镜像平衡减仓卖出百分比'),{target:{value:'25'}});
 fireEvent.click(screen.getByRole('button',{name:/保存到/}));
 expect(s.setSellPlans).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({id:'sell-state-raw',holdingVetoes:undefined,mirrorTakeProfit:{enabled:true,gainPct:8,sellPct:25}})]));
});

it('saving an unrelated holding stop does not enable an absent mirror or rewrite the saved template', async () => {
 const {makeQualityHoldingVeto}=await import('@/lib/fish/qualityFilters');
 const {saveQualityPlanTemplate}=await import('@/lib/fish/qualityPlanTemplates');
 const s=state(),original={...s.study.sellPlans![0],holdingVetoes:[makeQualityHoldingVeto('static-drawdown','>=',12)]};
 expect(original.mirrorTakeProfit).toBeUndefined();
 s.study=saveQualityPlanTemplate({...s.study,sellPlans:[original,...s.study.sellPlans!.slice(1)]},original,'冻结原始方案',T);
 const savedTemplate=JSON.stringify(s.study.planTemplates);
 render(<FishQuality state={s}/>);
 openOriginalMonitor();
 expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
 fireEvent.click(screen.getByLabelText('算法 / 指标事件'));
 fireEvent.change(screen.getByLabelText('持仓否决 1 阈值'),{target:{value:'15'}});
 fireEvent.click(screen.getByRole('button',{name:/^保存到/}));
 expect(s.setSellPlans).toHaveBeenCalledOnce();
 const [edited]=vi.mocked(s.setSellPlans).mock.calls[0][0];
 expect(edited.holdingVetoes?.[0].threshold).toBe(15);
 expect(edited.mirrorTakeProfit).toBeUndefined();
 expect(edited.addition).toEqual(original.addition);
 expect(edited.snapshot).toEqual(original.snapshot);
 expect(JSON.stringify(s.study.planTemplates)).toBe(savedTemplate);
});

it('shows executed mirror reductions after each peak column and sorts actual mirror price gains independently of final returns while absent fills stay last',()=>{
 const s=state();s.study=importQualityLibrary(s.study,['FILLED','ZERO','OFF'].map(symbol=>({id:symbol,symbol,timeMs:T,timeLabel:'',fallbackZone:''})));
 const [plan]=s.study.sellPlans!;plan.mirrorTakeProfit={enabled:true,gainPct:5,sellPct:50};
 seedColumnResults(s);
 for(const row of qualityComparisonRows(s.study).filter(r=>r.origin==='library')) {
  const filled=row.source.symbol!=='OFF',gain=row.source.symbol==='ZERO'?0:7.5;
  s.study.results.push({key:qualityResultKey(row,plan,0),sampleId:row.id,groupId:plan.id,evaluatedAt:T,status:'closed',entryPrice:100,returnPct:gain,peakPct:15,...(filled?{mirrorFill:{at:T,price:row.source.symbol==='ZERO'?108:105,fraction:.5,gainPct:5,atOpen:false}}:{})});
 }
 render(<FishQuality state={s}/>);
 const row=(name:string)=>screen.getAllByTestId('quality-fish-row').find(r=>r.textContent?.includes(name))!;
 expect(within(row('FILLED')).getAllByTestId('quality-half-mirror')[0]).toHaveTextContent('+5.00%');
 expect(within(row('FILLED')).getAllByTestId('quality-half-mirror')[0]).toHaveTextContent('已卖 50%');
 expect(within(row('ZERO')).getAllByTestId('quality-half-mirror')[0]).toHaveTextContent('+8.00%');
 expect(within(row('OFF')).getAllByTestId('quality-half-mirror')[0]).toHaveTextContent('未触发');
 // 未启用镜像的方案也保留独立状态列，不能挤入探测标签。
 expect(within(row('OFF')).getAllByTestId('quality-half-mirror')).toHaveLength(2);
 expect(within(row('OFF')).getAllByTestId('quality-half-mirror')[1]).toHaveTextContent('未启用');
 expect(screen.getByTestId('quality-monitor-group')).toHaveAttribute('colspan', String(s.study.sellPlans!.length * 8));
 fireEvent.click(screen.getByRole('button',{name:'按状态 S 原始值镜像平衡减仓实际涨幅排序'}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('ZERO');
 fireEvent.click(screen.getByRole('button',{name:'按状态 S 原始值镜像平衡减仓实际涨幅排序'}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('FILLED');
 expect(screen.queryAllByTestId('quality-dynamic-drawdown')).toHaveLength(0);
});

it('places mirror elapsed time immediately after mirror reduction, sorts it numerically, and leaves missing executions last', () => {
 const s=state();s.study=importQualityLibrary(s.study,['FAST','LATE','ZERO','NONE','MISSING'].map(symbol=>({id:symbol,symbol,timeMs:T,timeLabel:'',fallbackZone:''})));
 const plan=s.study.sellPlans![0];
 for(const row of qualityComparisonRows(s.study).filter(row=>row.origin==='library')) {
  const symbol=row.source.symbol,elapsed=symbol==='LATE'?7200000:symbol==='FAST'?600000:0;
  s.study.results.push({key:qualityResultKey(row,plan,0),sampleId:row.id,groupId:plan.id,evaluatedAt:T+10800000,status:'closed',entryTime:symbol==='MISSING'?undefined:T,entryPrice:100,endTime:T+10800000,endPrice:110,heldHours:3,
   ...(symbol==='NONE'?{}:{mirrorFill:{at:T+elapsed,price:105,fraction:.5,gainPct:5,atOpen:false}})});
 }
 const before=JSON.stringify(s.study);
 render(<FishQuality state={s}/>);
 const row=(symbol:string)=>screen.getAllByTestId('quality-fish-row').find(row=>row.textContent?.includes(symbol))!;
 const duration=(symbol:string)=>within(row(symbol)).getAllByTestId('quality-mirror-time')[0];
 expect(duration('FAST')).toHaveTextContent('10 分钟');expect(duration('LATE')).toHaveTextContent('2.0 小时');
 expect(duration('ZERO')).toHaveTextContent('0 秒');expect(duration('NONE')).toHaveTextContent('—');expect(duration('MISSING')).toHaveTextContent('—');
 expect(within(row('FAST')).getAllByTestId('quality-half-mirror')[0].nextElementSibling).toBe(duration('FAST'));
 expect(duration('FAST').nextElementSibling).toHaveAttribute('data-testid','quality-held-time');
 const table=screen.getByTestId('quality-fish-table').querySelector('table')!;
 expect(table.querySelectorAll('colgroup col')).toHaveLength(table.tHead!.rows[2].cells.length);
 fireEvent.click(screen.getByRole('button',{name:`按${plan.label}镜像时间排序`}));
 expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('LATE');
 fireEvent.click(screen.getByRole('button',{name:`按${plan.label}镜像时间排序`}));
 expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('ZERO');
 const values=screen.getAllByTestId('quality-fish-row').map(row=>within(row).getAllByTestId('quality-mirror-time')[0].textContent);
 expect(values.slice(0,3)).toEqual(['0 秒','10 分钟','2.0 小时']);expect(values.slice(3).every(value=>value==='—')).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:`展开${plan.label}卖后反事实`}));
 expect(screen.getByTestId('quality-monitor-group')).toHaveAttribute('colspan',String(8+9));
 expect(table.querySelectorAll('colgroup col')).toHaveLength(table.tHead!.rows[2].cells.length);
 expect(JSON.stringify(s.study)).toBe(before);
});

it.each([true,false])('keeps merged mirror time consistent with all constituent buys, complete=%s', complete => {
 const s=state(),first=s.study.samples[0],plan=s.study.sellPlans![0];
 s.study.samples=[first,{...first,id:'later',enteredAt:first.enteredAt!+60000,groups:[s.study.groups[1].id],source:{...first.source,fish:s.study.samples[1].source.fish}}];
 plan.rule={metric:plan.metric,direction:'<',threshold:.5};
 s.study.results=qualityComparisonRows(s.study).map((row,i)=>({key:qualityResultKey(row,plan,0),sampleId:row.id,groupId:plan.id,evaluatedAt:T+10800000,status:'closed',entryTime:T+i*60000,entryPrice:100,endTime:T+10800000,endPrice:110,
  ...(complete||i===0?{mirrorFill:{at:T+i*60000+(i+1)*600000,price:105,fraction:.5,gainPct:5,atOpen:false}}:{})}));
 s.study.selectedRowIds=qualityDisplayRows(s.study).map(row=>row.id);
 render(<FishQuality state={s}/>);chooseSource('fish');
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
 expect(screen.getAllByTestId('quality-mirror-time')[0]).toHaveTextContent(complete?'10 分钟～20 分钟':'—');
});

it('places folded capture values after ratings, aligns each detector reading after expansion and sorts numerically without changing selection',()=>{
 const s=state(),values=[.125,0,-.084];
 const sources=s.study.samples.map((sample,i)=>({...sample.source,fish:{...sample.source.fish!,average:values[i],scale:100}}));
 s.study=enableQualityComparison(importQualityFish(newQualityStudy(T),sources));s.study.selectedRowIds=qualityDisplayRows(s.study).map(r=>r.id);
 render(<FishQuality state={s}/>);
 const header=screen.getByTestId('quality-detector-value-column'),toggle=screen.getByRole('button',{name:'展开探测值明细'});
 expect(header.previousElementSibling).toHaveTextContent('评分');expect(toggle).toHaveAttribute('aria-expanded','false');
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);expect(screen.getByTestId('quality-detector-value-cell')).toHaveTextContent('3 项');
 fireEvent.click(toggle);expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3);
 expect(screen.getByRole('button',{name:'展开探测算法明细'})).toHaveAttribute('aria-expanded','true');
 for(const text of ['12.50','0.00','-8.40'])expect(within(screen.getByTestId('quality-fish-table')).getAllByText(text,{exact:true}).filter(el=>!el.closest('[data-testid="quality-run-state-cell"]'))).toHaveLength(1);
 fireEvent.click(screen.getByRole('button',{name:'按探测值排序'}));expect(screen.getAllByTestId('quality-detector-value-cell')[0]).toHaveTextContent(/^12\.50/);
 fireEvent.click(screen.getByRole('button',{name:'按探测值排序'}));expect(screen.getAllByTestId('quality-detector-value-cell')[0]).toHaveTextContent(/^-8\.40/);
 fireEvent.click(toggle);expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);expect(s.setSelectedRows).not.toHaveBeenCalled();
});

it('keeps algorithm cards and monitoring tabs in the same live order, preserves addition drafts by ID through rename and deletion, and commits once',()=>{
 const s=state(),first=s.study.sellPlans![0],second=s.study.sellPlans![1];
 s.study.sellPlans=[first,second,{...structuredClone(first),id:'same-variable-later',label:'另一个 S 方案'}];
 const before=structuredClone(s.study);render(<FishQuality state={s}/>);openOriginalMonitor();
 const tabs=()=>within(screen.getByRole('tablist',{name:'选择要设置持仓监测的卖出方案'})).getAllByRole('tab');
 expect(tabs().map(t=>t.getAttribute('data-plan-id'))).toEqual(s.study.sellPlans.map(p=>p.id));
 fireEvent.click(screen.getByRole('button',{name:'新增卖出算法'}));
 expect(screen.getByTestId('sell-plan-draft-count')).toHaveTextContent('4 套');expect(screen.getByTestId('monitor-plan-draft-count')).toHaveTextContent('4 套');
 const addedId=screen.getByTestId('sell-plan-draft-3').getAttribute('data-plan-id');
 fireEvent.change(screen.getByLabelText('卖出算法 4 名称'),{target:{value:'新加仓方案'}});
 expect(tabs().find(t=>t.getAttribute('aria-selected')==='true')).toHaveAttribute('data-plan-id',addedId);
 fireEvent.click(screen.getByLabelText('启用条件加仓'));fireEvent.click(screen.getByLabelText('启用加仓涨幅门槛'));fireEvent.change(screen.getByLabelText('加仓涨幅门槛'),{target:{value:'7.5'}});
 fireEvent.click(tabs().find(t=>t.getAttribute('data-plan-id')===second.id)!);
 fireEvent.click(screen.getByLabelText('启用条件加仓'));fireEvent.click(screen.getByLabelText('启用加仓涨幅门槛'));fireEvent.change(screen.getByLabelText('加仓涨幅门槛'),{target:{value:'12.5'}});
 fireEvent.change(screen.getByLabelText('卖出算法 4 名称'),{target:{value:'改名后的加仓方案'}});
 expect(screen.getByLabelText('加仓涨幅门槛')).toHaveValue(7.5);
 fireEvent.focus(screen.getByLabelText('删除卖出算法 1'));
 expect(screen.getByTestId('quality-monitor-editor')).toHaveAttribute('data-plan-id',addedId);
 fireEvent.click(screen.getByLabelText('删除卖出算法 1'));
 expect(tabs()).toHaveLength(3);expect(screen.getByTestId('monitor-plan-draft-count')).toHaveTextContent('3 套');
 expect(screen.getByTestId('quality-monitor-editor')).toHaveAttribute('data-plan-id',addedId);expect(screen.getByLabelText('加仓涨幅门槛')).toHaveValue(7.5);
 fireEvent.click(tabs().find(t=>t.getAttribute('data-plan-id')===second.id)!);expect(screen.getByLabelText('加仓涨幅门槛')).toHaveValue(12.5);
 fireEvent.click(screen.getByRole('button',{name:'保存全部 3 套方案'}));
 expect(s.setSellPlans).toHaveBeenCalledOnce();const saved=vi.mocked(s.setSellPlans).mock.calls[0][0];
 expect(saved.map(p=>p.id)).toEqual([second.id,'same-variable-later',addedId]);
 expect(saved[0].addition).toMatchObject({enabled:true,quantityMode:'calculator',minGainPct:12.5});
 expect(saved[2]).toMatchObject({label:'改名后的加仓方案',addition:{enabled:true,quantityMode:'calculator',minGainPct:7.5}});
 expect(s.setHoldingVetoes).not.toHaveBeenCalled();expect(s.study).toEqual(before);
});
it('removes the selected monitor target when every draft is deleted and creates a fresh matching target when adding again',()=>{
 const s=state();render(<FishQuality state={s}/>);openOriginalMonitor();
 fireEvent.click(screen.getByLabelText('删除卖出算法 1'));fireEvent.click(screen.getByLabelText('删除卖出算法 1'));
 expect(screen.getByTestId('monitor-plan-draft-count')).toHaveTextContent('0 套');expect(screen.queryByTestId('quality-monitor-editor')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'新增卖出算法'}));
 expect(screen.getByTestId('monitor-plan-draft-count')).toHaveTextContent('1 套');
 expect(screen.getByTestId('quality-monitor-editor').getAttribute('data-plan-id')).toBe(screen.getByTestId('sell-plan-draft-0').getAttribute('data-plan-id'));
});

it('saves renamed algorithms and edited addition conditions together from the upper save button',()=>{
 const s=state();render(<FishQuality state={s}/>);openOriginalMonitor();
 fireEvent.click(screen.getByLabelText('启用条件加仓'));fireEvent.click(screen.getByLabelText('启用加仓涨幅门槛'));fireEvent.change(screen.getByLabelText('加仓涨幅门槛'),{target:{value:'7.5'}});
 fireEvent.change(screen.getByLabelText('箱体支撑冗余'),{target:{value:'2'}});
 fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByRole('tab',{name:'第 2 次'}));fireEvent.click(screen.getByLabelText('第 2 次加仓后改用卖出算法'));fireEvent.change(screen.getByLabelText('第 2 次加仓后卖出 指标门槛'),{target:{value:'.5'}});fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByRole('tab',{name:'第 3 次'}));fireEvent.click(screen.getByLabelText('第 3 次加仓后改用卖出算法'));fireEvent.change(screen.getByLabelText('第 3 次加仓后卖出 指标门槛'),{target:{value:'.8'}});fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByRole('tab',{name:'第 1 次'}));
 const legacy=screen.getByTestId('quality-hard-stop-legacy');fireEvent.click(legacy.querySelector('summary')!);
 fireEvent.click(within(legacy).getByRole('button',{name:'添加加仓止盈约束'}));fireEvent.click(screen.getAllByLabelText(/^启用持仓否决/).at(-1)!);fireEvent.change(screen.getByLabelText(/几何仓位倍数/),{target:{value:'125'}});fireEvent.change(screen.getByLabelText(/均衡价涨幅/),{target:{value:'6'}});
 fireEvent.change(screen.getByLabelText('卖出算法 1 名称'),{target:{value:'改名并保留加仓'}});fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(s.setSellPlans).toHaveBeenCalledOnce();expect(vi.mocked(s.setSellPlans).mock.calls[0][0][0]).toMatchObject({id:s.study.sellPlans![0].id,label:'改名并保留加仓',addition:{enabled:true,quantityMode:'calculator',minGainPct:7.5,source:'structure',structure:{buffer:2},rounds:[{source:'structure',structure:{buffer:2}},{source:'structure',structure:{buffer:0}},{source:'structure',structure:{buffer:0}}]}});expect(vi.mocked(s.setSellPlans).mock.calls[0][0][0].holdingVetoes).toEqual(expect.arrayContaining([expect.objectContaining({kind:'addition-geometric-profit',geometricMultiple:125,threshold:6,enabled:true})]));expect(vi.mocked(s.setSellPlans).mock.calls[0][0][0].sellStages).toMatchObject([{afterAdditions:2,rule:{threshold:.5}},{afterAdditions:3,rule:{threshold:.8}}]);expect(s.start).not.toHaveBeenCalled();
});

it('names the combination table and keeps bottom and horizontal scroll stable when the browser would clamp temporarily shortened rows',()=>{
 const s=state();s.study=importQualityLibrary(s.study,Array.from({length:350},(_,i)=>({id:`stable-${i}`,symbol:`STABLE${String(i).padStart(3,'0')}USDT`,timeMs:T-(i+1)*60000,timeLabel:'',fallbackZone:''})));
 let clamp=false;
 const height=vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockImplementation(function(){if(!this.matches('[data-testid="quality-fish-row"]'))return 0;if(clamp&&this.style.height==='33px'){const box=document.querySelector<HTMLElement>('[data-testid="quality-fish-table"]');if(box){box.scrollTop=Math.min(box.scrollTop,200);box.scrollLeft=0;}}return 66;});
 const viewport=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockImplementation(function(){return this.matches('[data-testid="quality-fish-table"]')?448:0;});
 try{const view=render(<FishQuality state={s}/>),box=screen.getByTestId('quality-fish-table');expect(screen.getByTestId('quality-combination-title')).toHaveTextContent('组合表');clamp=true;
  for(const top of [7000,18000,350*66]){box.scrollTop=top;box.scrollLeft=1600;fireEvent.scroll(box);expect(box.scrollTop).toBe(top);expect(box.scrollLeft).toBe(1600);}
  expect(screen.getByText('STABLE349USDT')).toBeInTheDocument();s.study={...s.study,results:[...s.study.results]};view.rerender(<FishQuality state={s}/>);expect(box.scrollTop).toBe(350*66);expect(box.scrollLeft).toBe(1600);
 }finally{height.mockRestore();viewport.mockRestore();}
});

it('shows actual addition counts per plan, distinguishes unknown states, sorts counts and exports the same values',async()=>{
 const s=state(),p=s.study.sellPlans![0];p.addition={enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',repeat:true};
 s.study={...importQualityLibrary(newQualityStudy(T),['NONE','ONE','MULTI','PENDING','ERROR'].map((symbol,i)=>({id:symbol,symbol:symbol+'USDT',timeMs:T-i*60000,timeLabel:'',fallbackZone:''}))),sellPlans:[p]};
 const rows=qualityComparisonRows(s.study),fill={at:T+60000,price:110,quantity:1,notional:110,reading:1,threshold:.8,direction:'>' as const,metric:'raw',label:'条件',scanFrom:T,barOpenTime:T};
 s.study.results=rows.filter(r=>r.source.symbol!=='PENDINGUSDT').map(r=>({key:qualityResultKey(r,p,0),sampleId:r.id,groupId:p.id,evaluatedAt:T+60000,status:r.source.symbol==='ERRORUSDT'?'error' as const:'open' as const,entryTime:T,entryPrice:100,endTime:T+60000,endPrice:110,returnPct:10,...(r.source.symbol==='ONEUSDT'?{additionFill:fill}:r.source.symbol==='MULTIUSDT'?{additionFill:fill,additionFills:[fill,{...fill,at:T+120000},{...fill,at:T+180000}]}:{})}));
 render(<FishQuality state={s}/>);const cellFor=(symbol:string)=>within(screen.getAllByTestId('quality-fish-row').find(r=>within(r).queryByText(symbol,{exact:true}))!).getByTestId('quality-sell-additions');
 // 【用户要求】2026-11-01 半仓镜像后重复的「加仓次数」列已删，次数只在卖出列的「加仓次数」一栏
 expect(screen.queryByTestId('quality-addition-header')).toBeNull();expect(screen.queryByTestId('quality-addition-count')).toBeNull();
 expect(cellFor('NONEUSDT')).toHaveTextContent('0 次');expect(cellFor('ONEUSDT')).toHaveTextContent('1 次');expect(cellFor('MULTIUSDT')).toHaveTextContent('3 次');expect(cellFor('PENDINGUSDT')).toHaveTextContent('—');expect(cellFor('ERRORUSDT')).toHaveTextContent('—');
 fireEvent.click(screen.getByRole('button',{name:`按${p.label}加仓次数排序`}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('MULTIUSDT');fireEvent.click(screen.getByRole('button',{name:`按${p.label}加仓次数排序`}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('NONEUSDT');
 const {buildQualitySheets}=await import('@/lib/fish/qualityExport'),sheets=buildQualitySheets(s.study,rows),sheet=sheets[0],idx=sheet.columns.findIndex(c=>c.header===`${p.label} · 加仓次数`);expect(sheet.rows.find(r=>r[0]==='MULTIUSDT')![idx]).toBe(3);expect(sheet.rows.find(r=>r[0]==='PENDINGUSDT')![idx]).toBeNull();for(const out of sheets)expect(out.rows.every(r=>r.length===out.columns.length)).toBe(true);
});
it('shows exact addition counts for each buy of the same signal in its own row',()=>{
 const s=state(),first=s.study.samples[0],p=s.study.sellPlans![0];p.addition={enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',repeat:true};s.study.samples=[first,{...first,id:'count-later',enteredAt:first.enteredAt!+60000,groups:[s.study.groups[1].id],source:{...first.source,fish:s.study.samples[1].source.fish}}];s.study.sellPlans=[p];
 const fill={at:T+60000,price:110,quantity:1,notional:110,reading:1,threshold:.8,direction:'>' as const,metric:'raw',label:'条件',scanFrom:T,barOpenTime:T};s.study.results=qualityComparisonRows(s.study).map((r,i)=>({key:qualityResultKey(r,p,0),sampleId:r.id,groupId:p.id,evaluatedAt:T,status:'open',entryTime:r.enteredAt,entryPrice:100,endTime:T+120000,endPrice:110,additionFills:Array.from({length:i?3:1},(_,j)=>({...fill,at:T+(j+1)*60000}))}));
 render(<FishQuality state={s}/>);expect(screen.getAllByTestId('quality-sell-additions').map(c=>c.textContent).sort()).toEqual(['1 次','3 次']);
});

const roundTab=(n:number)=>fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByRole('tab',{name:`第 ${n} 次`}));
const addRoundVeto=(n:number,kind:string,threshold:string)=>{roundTab(n);fireEvent.click(within(screen.getByTestId('addition-sell-vetoes')).getByRole('button',{name:'添加否决条件'}));const i=within(screen.getByTestId('addition-sell-vetoes')).getAllByLabelText(/持仓否决 \d+ 阈值/).length;
 fireEvent.change(screen.getByLabelText(`第 ${n} 次加仓后 持仓否决 ${i} 指标`),{target:{value:kind}});fireEvent.change(screen.getByLabelText(`第 ${n} 次加仓后 持仓否决 ${i} 阈值`),{target:{value:threshold}});fireEvent.click(screen.getByLabelText(`第 ${n} 次加仓后 启用持仓否决 ${i}`));};
// 【用户要求】2026-11-01 加仓「卖出」= 一条条否决条件，像硬性终止那样可不断增加（如碰到 K、5 分钟跌幅超 10%）；存为方案的 vetoStages。
it('saves per-round sell veto conditions from the addition editor without starting monitoring, and restores them on reopen',()=>{
 const s=state(),view=render(<FishQuality state={s}/>);openOriginalMonitor();
 expect(screen.queryByLabelText('启用一票条件次数切换')).toBeNull();expect(within(screen.getByTestId('addition-sell')).getByLabelText('碰到K卖出')).toBeChecked();
 expect(within(screen.getByTestId('addition-timing')).getByLabelText('箱体支撑冗余')).toBeInTheDocument();
 addRoundVeto(2,'drop-5m','10');addRoundVeto(2,'dynamic-drawdown','20');addRoundVeto(3,'dynamic-drawdown','15');
 roundTab(1);expect(within(screen.getByTestId('addition-sell-vetoes')).queryAllByLabelText(/持仓否决 \d+ 阈值/)).toHaveLength(0);
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(s.setSellPlans).toHaveBeenCalledOnce();const saved=vi.mocked(s.setSellPlans).mock.calls[0][0];expect(saved[0]).toMatchObject({vetoStageMode:'overlay',vetoPeakBasis:'stage',vetoStages:[{afterAdditions:2,conditions:[{kind:'drop-5m',threshold:10,enabled:true},{kind:'dynamic-drawdown',threshold:20,enabled:true}]},{afterAdditions:3,conditions:[{kind:'dynamic-drawdown',threshold:15,enabled:true}]}]});expect(saved[1].vetoStages).toBeUndefined();expect(s.start).not.toHaveBeenCalled();
 view.unmount();s.study={...s.study,sellPlans:saved};render(<FishQuality state={s}/>);openOriginalMonitor();roundTab(2);expect(screen.getByLabelText('第 2 次加仓后 持仓否决 1 阈值')).toHaveValue(10);expect(screen.getByLabelText('第 2 次加仓后 持仓否决 2 阈值')).toHaveValue(20);
 fireEvent.click(screen.getByLabelText('第 2 次加仓后 删除持仓否决 2'));fireEvent.click(screen.getByLabelText('第 2 次加仓后 删除持仓否决 1'));roundTab(3);expect(screen.getByLabelText('第 3 次加仓后 持仓否决 1 阈值')).toHaveValue(15);
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));expect(vi.mocked(s.setSellPlans).mock.calls.at(-1)![0][0].vetoStages).toMatchObject([{afterAdditions:3}]);

},30_000);

it('copies pending combination, per-round additions, mirror and both exit stages together and keeps later edits independent',()=>{
 const s=state(),a=s.study.sellPlans![0],b=s.study.sellPlans![1];s.study.sellPlans=[{...a,label:'组合模板',rule:{metric:a.metric,direction:'<',threshold:.5},combo:{switchPct:5.1,beforeLabel:a.label,after:{label:b.label,metric:b.metric,snapshot:b.snapshot,rule:{metric:b.metric,direction:'<',threshold:.4}}}}];const before=structuredClone(s.study.sellPlans);render(<FishQuality state={s}/>);openOriginalMonitor();
 fireEvent.click(screen.getByLabelText('启用条件加仓'));fireEvent.change(screen.getByLabelText('最多加仓次数'),{target:{value:'7'}});fireEvent.change(screen.getByLabelText('箱体支撑冗余'),{target:{value:'3.25'}});fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));fireEvent.change(screen.getByLabelText('镜像平衡减仓涨幅'),{target:{value:'8'}});addRoundVeto(6,'dynamic-drawdown','20');addRoundVeto(7,'dynamic-drawdown','15');roundTab(6);fireEvent.click(screen.getByLabelText('第 6 次加仓后改用卖出算法'));fireEvent.change(screen.getByLabelText('第 6 次加仓后卖出 指标门槛'),{target:{value:'.4'}});fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByRole('tab',{name:'第 7 次'}));fireEvent.click(screen.getByLabelText('第 7 次加仓后改用卖出算法'));fireEvent.change(screen.getByLabelText('第 7 次加仓后卖出 指标门槛'),{target:{value:'.7'}});fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByRole('tab',{name:'第 1 次'}));fireEvent.change(screen.getByLabelText('卖出算法 1 门槛'),{target:{value:'.25'}});
 fireEvent.click(screen.getByLabelText('复制卖出算法 1'));expect(s.setSellPlans).not.toHaveBeenCalled();expect(screen.getByTestId('sell-plan-draft-count')).toHaveTextContent('2 套');const copyId=screen.getByTestId('sell-plan-draft-1').getAttribute('data-plan-id');expect(screen.getByTestId('quality-monitor-editor')).toHaveAttribute('data-plan-id',copyId);expect(screen.getByLabelText('箱体支撑冗余')).toHaveValue(3.25);expect(screen.getByLabelText('镜像平衡减仓涨幅')).toHaveValue(8);expect(screen.getByLabelText('卖出算法 2 门槛')).toHaveValue(.25);
 fireEvent.change(screen.getByLabelText('箱体支撑冗余'),{target:{value:'4.5'}});fireEvent.change(screen.getByLabelText('镜像平衡减仓涨幅'),{target:{value:'9'}});roundTab(6);expect(screen.getByLabelText('第 6 次加仓后 持仓否决 1 阈值')).toHaveValue(20);fireEvent.change(screen.getByLabelText('第 6 次加仓后 持仓否决 1 阈值'),{target:{value:'18'}});fireEvent.change(screen.getByLabelText('卖出算法 2 门槛'),{target:{value:'.35'}});
 fireEvent.click(within(screen.getByRole('tablist',{name:'选择要设置持仓监测的卖出方案'})).getAllByRole('tab')[0]);expect(screen.getByLabelText('箱体支撑冗余')).toHaveValue(3.25);expect(screen.getByLabelText('镜像平衡减仓涨幅')).toHaveValue(8);roundTab(6);expect(screen.getByLabelText('第 6 次加仓后 持仓否决 1 阈值')).toHaveValue(20);fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));expect(s.setSellPlans).toHaveBeenCalledOnce();const [original,copy]=vi.mocked(s.setSellPlans).mock.calls[0][0];expect(original).toMatchObject({id:a.id,rule:{threshold:.25},addition:{maxRounds:7,structure:{buffer:3.25}},mirrorTakeProfit:{gainPct:8},vetoStages:[{afterAdditions:6,conditions:[{threshold:20}]},{afterAdditions:7,conditions:[{threshold:15}]}]});expect(copy).toMatchObject({id:copyId,label:'组合模板（副本）',rule:{threshold:.35},addition:{maxRounds:7,structure:{buffer:4.5}},mirrorTakeProfit:{gainPct:9},vetoStages:[{afterAdditions:6,conditions:[{threshold:18}]},{afterAdditions:7,conditions:[{threshold:15}]}]});expect(copy.combo).toEqual(original.combo);expect(copy.sellStages).toEqual(original.sellStages);expect(s.study.sellPlans).toEqual(before);expect(s.start).not.toHaveBeenCalled();
});

// 2026-11-02 相对涨幅后加「盈亏比」（交易战役同口径）
it('shows the sell column as named, aligned parts: additions, geometric position, relative gain and payoff ratio (progress removed)',()=>{
 const s=state();seedColumnResults(s);render(<FishQuality state={s}/>);
 const parts=screen.getAllByTestId('quality-sell-parts')[0];expect([...parts.children].map(c=>c.textContent)).toEqual(['加仓次数','几何仓位','相对涨幅','盈亏比']);
 const cells=screen.getAllByTestId('quality-sell-relative-gain');expect(cells.length).toBeGreaterThan(0);
 for(const c of cells){const button=c.parentElement!;expect([...button.children].map(x=>x.getAttribute('data-testid'))).toEqual(['quality-sell-additions','quality-sell-geometric','quality-sell-relative-gain','quality-sell-payoff']);}
 expect(screen.getByRole('button',{name:`按${s.study.sellPlans![0].label}相对涨幅排序`})).toBeInTheDocument();expect(screen.getByRole('button',{name:`按${s.study.sellPlans![0].label}盈亏比排序`})).toBeInTheDocument();
});

// 【用户要求】2026-11-02 组合表：探测值 / 探测算法 / 捕捞过程 / 过滤读数 / 入场读数都归「买前过滤」，「卖出算法」改名「持仓监测」；
// 两个模块的开始按钮旁有隐形的「隐藏」「清除」，只作用于组合表里已产生的结果
it('groups detector, filter and entry columns under 买前过滤, renames 持仓监测, and hides or clears each module’s results independently', async () => {
  localStorage.clear();
  const { makeQualityBuyFilter } = await import('@/lib/fish/qualityFilters');
  const { qualityFilterReadingKey } = await import('@/lib/fish/quality');
  const s = state(), f = makeQualityBuyFilter('state:state', '>', .65), row = qualityComparisonRows(s.study)[0];
  s.study = separateQualityFilters({ ...s.study, buyFilters: [f], filterReadings: [{ key: qualityFilterReadingKey(row, f), value: .9 }] });
  const plan = s.study.sellPlans![0];
  s.study.results = [{ key: qualityResultKey(row, plan, 0), sampleId: row.id, groupId: plan.id, status: 'closed', evaluatedAt: T, returnPct: 5 }];
  s.clearFilterResults = vi.fn(); s.clearMonitorResults = vi.fn();
  render(<FishQuality state={s}/>);
  openBuyFilters();
  const categories = screen.getByTestId('quality-algorithm-categories'), plans = 1; // only one plan has results
  expect(categories).toHaveTextContent('静态过滤'); expect(categories).toHaveTextContent('持仓监测');
  expect(categories).not.toHaveTextContent('过滤算法'); expect(categories).not.toHaveTextContent('卖出算法');
  expect(screen.getByTestId('quality-filter-group')).toHaveAttribute('colspan', '4'); expect(screen.queryByTestId('quality-entry-header')).toBeNull();
  const firstSell = screen.getAllByTestId('quality-sell-column')[0];
  for (const header of [screen.getByTestId('quality-detector-value-column'), screen.getByTestId('quality-detector-column'), ...screen.getAllByTestId('quality-filter-column')])
    expect(header.compareDocumentPosition(firstSell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // 隐藏过滤：买前过滤整组（探测值、探测算法、捕捞过程、过滤读数）都不显示；监测不受影响
  fireEvent.click(screen.getByRole('button', { name: '隐藏组合表中的静态过滤结果' }));
  expect(screen.queryAllByTestId('quality-filter-cell')).toHaveLength(0); expect(screen.queryByTestId('quality-filter-group')).toBeNull();
  for (const gone of ['quality-detector-value-column', 'quality-detector-column', 'quality-detector-value-cell', 'quality-detector-cell']) expect(screen.queryAllByTestId(gone)).toHaveLength(0);
  expect(screen.getAllByTestId('quality-sell-column')).toHaveLength(plans);
  const table = screen.getByTestId('quality-fish-table').querySelector('table')!; expect(table.querySelectorAll('col')).toHaveLength(table.querySelectorAll('thead tr:last-child th').length);
  // 隐藏监测：持仓监测整组收起；过滤的隐藏状态保持
  fireEvent.click(screen.getByRole('button', { name: '隐藏组合表中的监测结果' }));
  expect(screen.queryAllByTestId('quality-sell-column')).toHaveLength(0); expect(screen.queryByTestId('quality-monitor-group')).toBeNull();
  cleanup(); render(<FishQuality state={s}/>);
  openBuyFilters();
  expect(screen.getByRole('button', { name: '显示组合表中的静态过滤结果' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '显示组合表中的静态过滤结果' })); fireEvent.click(screen.getByRole('button', { name: '显示组合表中的监测结果' }));
  expect(screen.getAllByTestId('quality-filter-cell').length).toBeGreaterThan(0); expect(screen.getAllByTestId('quality-sell-column')).toHaveLength(plans);
  // 清除要再确认一次，各清各的
  fireEvent.click(screen.getByRole('button', { name: '清除组合表中的监测结果' }));
  expect(s.clearMonitorResults).not.toHaveBeenCalled(); expect(screen.getByText(/交易战役与监测库保留/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '确认清除' }));
  expect(s.clearMonitorResults).toHaveBeenCalledTimes(1); expect(s.clearFilterResults).not.toHaveBeenCalled();
  await waitFor(()=>expect(screen.queryByRole('button',{name:'确认清除'})).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: '清除组合表中的静态过滤结果' })); fireEvent.click(screen.getByRole('button', { name: '确认清除' }));
  expect(s.clearFilterResults).toHaveBeenCalledTimes(1); expect(s.clearMonitorResults).toHaveBeenCalledTimes(1);
  // 清除过滤之后（没有读数）过滤列整列不显示，不再满屏「待计算」
  cleanup(); render(<FishQuality state={{ ...s, study: { ...s.study, filterReadings: [] } }}/>);
  expect(screen.queryAllByTestId('quality-filter-column')).toHaveLength(0); expect(screen.getByTestId('quality-filter-group')).toHaveAttribute('colspan', '3');
  // 隐藏 / 清除放在行尾，不插在开始按钮和「条件设置」之间
  for (const kind of ['filter', 'monitor']) expect(screen.getByTestId(`quality-${kind}-result-tools`).parentElement).toHaveClass('ml-auto');
  localStorage.clear();
});

// 【用户要求】2026-11-02 像 Excel 那样：每行左侧行号，底部显示已选行数
it('numbers rows like a spreadsheet and shows how many rows are selected', () => {
  const s = state(); render(<FishQuality state={s}/>);
  const rows = screen.getAllByTestId('quality-fish-row');
  expect(screen.getAllByTestId('quality-row-number').map(n => n.textContent)).toEqual(rows.map((_, i) => String(i + 1)));
  expect(screen.getByTestId('quality-selected-row-count')).toHaveTextContent(`已选 ${rows.length} 行`);
  cleanup(); render(<FishQuality state={{ ...s, study: { ...s.study, selectedRowIds: [] } }}/>);
  expect(screen.queryByTestId('quality-selected-row-count')).toBeNull(); expect(screen.getByTestId('quality-row-count')).toHaveTextContent('共');
});

// 【用户要求】2026-11-02 持仓监测的组合算法存成模板，以后一键新建（全部参数照搬）
it('saves a saved plan as a named template and creates a new plan from a template with every parameter', async () => {
  const { saveQualityPlanTemplate, activeQualityPlanTemplates } = await import('@/lib/fish/qualityPlanTemplates');
  const s = state(), a = s.study.sellPlans![0];
  const good = { ...a, label: '好组合', rule: { metric: a.metric, direction: '<' as const, threshold: .45 }, mirrorTakeProfit: { enabled: true, gainPct: 2.5, sellPct: 67 },
    holdingVetoes: [{ id: 'v1', label: '持仓过程静态最大回撤', kind: 'static-drawdown' as const, direction: '>=' as const, threshold: 5, enabled: true }] };
  s.study = saveQualityPlanTemplate(s.study, good, '好组合', 1);
  delete s.study.planTemplates!.at(-1)!.holdingEdition; // 此用例模拟历史旧版模板。
  s.savePlanTemplate = vi.fn(); s.deletePlanTemplate = vi.fn();
  render(<FishQuality state={s}/>); openOriginalMonitor();
  // 存为模板：已保存的方案可存，弹出命名框
  fireEvent.click(screen.getByLabelText('把卖出算法 1 存为模板'));
  fireEvent.change(screen.getByLabelText('模板名称'), { target: { value: '我的模板' } }); fireEvent.click(screen.getByText('保存模板', {selector:'button'}));
  expect(s.savePlanTemplate).toHaveBeenCalledWith(a.id, '我的模板');
  // 有未保存修改时不能存（模板保存的是已保存的设置）
  fireEvent.change(screen.getByLabelText('卖出算法 1 门槛'), { target: { value: '.3' } });
  expect(screen.getByLabelText('把卖出算法 1 存为模板')).toBeDisabled();
  // 从模板新建：新方案带上模板的全部参数，保存时一起写入
  const count = s.study.sellPlans!.length;
  fireEvent.click(screen.getByText('模板库 · 从模板新建', {selector:'button'}));
  expect(within(screen.getByTestId('plan-template-list')).getByText('好组合')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('用模板 好组合 新建方案'));
  expect(screen.getByTestId('sell-plan-draft-count')).toHaveTextContent(`${count + 1} 套`);
  expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(67);
  fireEvent.click(screen.getByText('保存全部方案', {selector:'button'}));
  const saved = vi.mocked(s.setSellPlans).mock.calls.at(-1)![0], made = saved.at(-1)!;
  expect(made.id).not.toBe(a.id); expect(made.label).toBe('好组合');
  expect(made).toMatchObject({ rule: { threshold: .45 }, mirrorTakeProfit: { gainPct: 2.5, sellPct: 67 }, holdingVetoes: [{ kind: 'static-drawdown', threshold: 5, enabled: true }] });
  fireEvent.click(screen.getByText('模板库 · 从模板新建', {selector:'button'}));
  fireEvent.click(screen.getByLabelText('用模板 好组合 新建方案'));
  fireEvent.change(screen.getByLabelText('镜像平衡减仓卖出百分比'), { target: { value: '68' } });
  fireEvent.click(screen.getByText('保存全部方案', {selector:'button'}));
  const modified = vi.mocked(s.setSellPlans).mock.calls.at(-1)![0].at(-1)!;
  expect(modified.label).toMatch(/^监测_\d{8}_[A-Z]+$/);
  expect(modified.mirrorTakeProfit?.sellPct).toBe(68);
  // 删除要再确认一次
  fireEvent.click(screen.getByText('模板库 · 从模板新建', {selector:'button'})); fireEvent.click(screen.getByLabelText('删除模板 好组合'));
  expect(s.deletePlanTemplate).not.toHaveBeenCalled(); fireEvent.click(screen.getByLabelText('确认删除模板 好组合'));
  expect(s.deletePlanTemplate).toHaveBeenCalledWith(activeQualityPlanTemplates(s.study)[0].id);
},30_000);

it('keeps branch edits when changing advantage controls and saves the overlay to both branches',async()=>{
 const {buildFusionTemplatePlan}=await import('@/lib/fish/qualityBuiltinTemplates');
 const {buildQualityAdvantageTemplate}=await import('@/lib/fish/qualityAdvantageTemplate');
 const {BUILTIN_FEATURES}=await import('@/lib/deepDig/features');
 const s=state(),p=buildQualityAdvantageTemplate(buildFusionTemplatePlan(BUILTIN_FEATURES),'advantage');
 s.study.sellPlans=[p];s.study.selectedSellId=p.id;
 render(<FishQuality state={s}/>);openOriginalMonitor();
 const branch=screen.getByTestId('router-branch-structure');
 fireEvent.change(within(branch).getByLabelText('镜像平衡减仓卖出百分比'),{target:{value:'12'}});
 fireEvent.click(screen.getByLabelText('筛掉同步走弱的加仓机会'));
 fireEvent.change(screen.getByLabelText('优势状态软退出确认次数'),{target:{value:'1'}});
 expect(within(screen.getByTestId('router-branch-structure')).getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(12);
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(s.setSellPlans).toHaveBeenCalledOnce();const saved=vi.mocked(s.setSellPlans).mock.calls[0][0][0];
 for(const plan of [saved,saved.router!.structure,saved.router!.attack]){
  expect(plan.advantage).toMatchObject({screenWeak:false,confirmations:1});expect(plan.mirrorTakeProfit?.sellPct).toBe(12);
 }
 expect(saved.router!.structure.addition).toEqual(p.router!.structure.addition);
 expect(s.start).not.toHaveBeenCalled();
},60000);

it('creates a frozen routed plan from the template library without flattening it or starting a run',async()=>{
 const {freezeQualityPlan}=await import('@/lib/fish/qualityPlanVersions');
 const {defaultStructureAddition}=await import('@/lib/fish/qualityAdditionStructure');
 const s=state(),structure={...s.study.sellPlans![0],addition:{enabled:true,source:'structure' as const,stricterPct:10,quantityMode:'calculator' as const,maxRounds:2,structure:defaultStructureAddition(),rounds:[0,1].map(()=>({source:'structure' as const,stricterPct:10,structure:defaultStructureAddition()}))}};
 const attack={...structuredClone(structure),id:'attack'};
 const p=freezeQualityPlan({...structure,router:{version:'second-structural-addition-state-router-v1',afterAdditions:2,threshold:.9,structure,attack}});
 s.study.planTemplates=[{id:'hybrid-tpl',name:'结构为底·强势进攻',savedAt:1,updatedAt:1,plan:p}];s.savePlanTemplate=vi.fn();s.deletePlanTemplate=vi.fn();
 render(<FishQuality state={s}/>);openOriginalMonitor();fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));
 fireEvent.click(screen.getByRole('button',{name:'用模板 结构为底·强势进攻 新建方案'}));
 expect(screen.getByTestId('quality-router-editor')).toHaveTextContent('此前已收盘');
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(s.setSellPlans).toHaveBeenCalledOnce();const saved=vi.mocked(s.setSellPlans).mock.calls[0][0].at(-1)!;expect(saved.router).toEqual(p.router);expect(saved.id).not.toBe(p.id);expect(s.start).not.toHaveBeenCalled();
},60000);

it.each([true,false])('saves a routed template and explicitly starts selected signals: selected=%s',async(selected)=>{
 const {freezeQualityPlan,planVersionChanges}=await import('@/lib/fish/qualityPlanVersions');
 const {replaceQualitySellPlans}=await import('@/lib/fish/qualitySellPlans');
 const {defaultStructureAddition}=await import('@/lib/fish/qualityAdditionStructure');
 const s=state(),structure={...s.study.sellPlans![0],addition:{enabled:true,source:'structure' as const,stricterPct:10,quantityMode:'calculator' as const,maxRounds:2,structure:defaultStructureAddition(),rounds:[0,1].map(()=>({source:'structure' as const,stricterPct:10,structure:defaultStructureAddition()}))}};
 const p=freezeQualityPlan({...structure,router:{version:'second-structural-addition-state-router-v1',afterAdditions:2,threshold:.9,structure,attack:{...structuredClone(structure),id:'attack'}}});
 s.study.planTemplates=[{id:'route-tpl',name:'条件分支',savedAt:1,updatedAt:1,plan:p}];s.savePlanTemplate=vi.fn();s.deletePlanTemplate=vi.fn();if(!selected)s.study.selectedRowIds=[];
 s.setSellPlans=vi.fn(plans=>{s.study=replaceQualitySellPlans(s.study,plans);});
 s.start=vi.fn(async()=>{const saved=s.study.sellPlans!.at(-1)!;expect(saved.router).toEqual(p.router);expect(planVersionChanges(saved)).toEqual([]);});
 render(<FishQuality state={s}/>);openOriginalMonitor();fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));fireEvent.click(screen.getByRole('button',{name:'用模板 条件分支 新建方案'}));
 const run=screen.getByRole('button',{name:'保存并开始监测'});expect(screen.getByRole('button',{name:'保存方案'})).toBeEnabled();expect(s.start).not.toHaveBeenCalled();
 if(!selected){expect(run).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'保存方案'}));expect(s.setSellPlans).toHaveBeenCalledOnce();expect(s.start).not.toHaveBeenCalled();}
 else{expect(run).toBeEnabled();fireEvent.click(run);fireEvent.click(screen.getByRole('button',{name:'基于信号时间'}));expect(s.setSellPlans).toHaveBeenCalledOnce();expect(s.start).toHaveBeenCalledOnce();expect(vi.mocked(s.setSellPlans).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(s.start).mock.invocationCallOrder[0]);}
 expect(screen.queryByTestId('quality-router-editor')).toBeNull();
},60000);

it('edits a copied routed plan, saves and runs its new version, and saves it as a separate template',async()=>{
 const {freezeQualityPlan,planVersionChanges}=await import('@/lib/fish/qualityPlanVersions');
 const {replaceQualitySellPlans}=await import('@/lib/fish/qualitySellPlans');
 const {saveQualityPlanTemplate}=await import('@/lib/fish/qualityPlanTemplates');
 const {defaultStructureAddition}=await import('@/lib/fish/qualityAdditionStructure');
 const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
 const {BUILTIN_FEATURES}=await import('@/lib/deepDig/features');
 const prerequisite=makeQualityBuyFilter('state:state','>',.65,true,BUILTIN_FEATURES);
 const s=state(),structure={...s.study.sellPlans![0],mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:50},addition:{enabled:true,source:'structure' as const,stricterPct:10,quantityMode:'calculator' as const,maxRounds:3,repeat:true,structure:defaultStructureAddition(),rounds:[0,1,2].map(()=>({source:'structure' as const,stricterPct:10,structure:defaultStructureAddition(),prerequisites:[prerequisite]}))}};
 const original=freezeQualityPlan({...structure,router:{version:'second-structural-addition-state-router-v1',afterAdditions:2,threshold:.9,structure,attack:{...structuredClone(structure),id:'attack'}}});
 const preserved=structuredClone(original);s.study.sellPlans=[original];s.study.planTemplates=[{id:'original',name:'原模板',savedAt:1,updatedAt:1,plan:structuredClone(original)}];
 s.setSellPlans=vi.fn(plans=>{s.study=replaceQualitySellPlans(s.study,plans);});
 s.savePlanTemplate=vi.fn((id,name)=>{s.study=saveQualityPlanTemplate(s.study,s.study.sellPlans!.find(p=>p.id===id)!,name);});s.deletePlanTemplate=vi.fn();
 const view=render(<FishQuality state={s}/>);openOriginalMonitor();fireEvent.click(screen.getByRole('button',{name:'复制卖出算法 1'}));
 const copyEditor=screen.getAllByTestId('quality-router-editor').at(-1)!,shared=within(copyEditor).getByTestId('router-branch-structure');
 fireEvent.change(within(copyEditor).getByLabelText('分支状态 S 门槛'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'保存并开始监测'}));fireEvent.click(screen.getByRole('button',{name:'基于信号时间'}));expect(s.start).not.toHaveBeenCalled();expect(s.setSellPlans).not.toHaveBeenCalled();expect(screen.getByRole('alert')).toHaveTextContent('请填写分支状态 S 门槛');
 fireEvent.change(within(copyEditor).getByLabelText('分支状态 S 门槛'),{target:{value:'.8'}});
 fireEvent.change(within(shared).getByLabelText('镜像平衡减仓卖出百分比'),{target:{value:'23'}});
 fireEvent.change(within(shared).getByLabelText('卖出算法 1 门槛'),{target:{value:'.45'}});
 const guardSwitch='启用加仓否决 距 DBL-5-5mins 防守线过远',guardAtr='距 DBL-5-5mins 防守线过远 ATR倍数';
 const editGuard=(branch:HTMLElement,atr:string)=>{
  fireEvent.click(within(branch).getByRole('tab',{name:'第 3 次'}));
  expect(within(branch).getByLabelText(guardSwitch)).not.toBeChecked();
  fireEvent.click(within(branch).getByLabelText(guardSwitch));
  fireEvent.change(within(branch).getByLabelText(guardAtr),{target:{value:atr}});
 };
 fireEvent.click(within(shared).getByLabelText(/币安实盘按手续费保本量减仓/));
 await new Promise<void>(resolve => setTimeout(resolve, 0));
 editGuard(shared,'2.25');
 fireEvent.click(within(copyEditor).getByRole('tab',{name:'进攻分支'}));
 const attack=within(copyEditor).getByTestId('router-branch-attack');
 fireEvent.change(within(attack).getByLabelText('最多加仓次数'),{target:{value:'4'}});
 editGuard(attack,'4.75');
 await new Promise<void>(resolve => setTimeout(resolve, 0));
 // Switching back keeps unfinished edits; the root action builds both branch forms without an inner save.
 fireEvent.click(within(copyEditor).getByRole('tab',{name:'结构分支'}));expect(within(shared).getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(23);
 fireEvent.click(screen.getByRole('button',{name:'保存并开始监测'}));fireEvent.click(screen.getByRole('button',{name:'基于信号时间'}));expect(s.start).toHaveBeenCalledOnce();
 const copied=s.study.sellPlans![1];expect(planVersionChanges(copied)).toEqual([]);expect(copied.router!.threshold).toBe(.8);
 expect(copied.router!.structure.rule!.threshold).toBe(.45);expect(copied.router!.attack.rule!.threshold).toBe(.45);
 expect(copied.router!.structure.mirrorTakeProfit!.sellPct).toBe(23);expect(copied.router!.attack.mirrorTakeProfit!.sellPct).toBe(23);
 expect(copied.router!.structure.mirrorTakeProfit!.liveSizing).toBe('mirror-live-fee-breakeven-v1');
 expect(copied.router!.attack.mirrorTakeProfit!.liveSizing).toBe('mirror-live-fee-breakeven-v1');
 expect(copied.router!.attack.addition!.maxRounds).toBe(4);expect(copied.router!.structure.addition!.maxRounds).toBe(3);
 expect(copied.router!.structure.addition!.rounds![2].entryVetoes).toMatchObject([{kind:'guard-distance',atr:2.25}]);
 expect(copied.router!.attack.addition!.rounds![2].entryVetoes).toMatchObject([{kind:'guard-distance',atr:4.75}]);
 expect(s.study.sellPlans![0]).toEqual(preserved);expect(s.study.planTemplates![0].plan).toEqual(preserved);
 s.study=JSON.parse(JSON.stringify(s.study));view.rerender(<FishQuality state={s}/>);
 openOriginalMonitor();fireEvent.click(screen.getByRole('button',{name:'把卖出算法 2 存为模板'}));fireEvent.change(screen.getByLabelText('模板名称'),{target:{value:'副本新组合'}});fireEvent.click(screen.getByRole('button',{name:'保存模板'}));
 expect(s.savePlanTemplate).toHaveBeenCalledWith(copied.id,'副本新组合');expect(s.study.planTemplates).toHaveLength(2);expect(s.study.planTemplates![1].plan!.router!.threshold).toBe(.8);expect(planVersionChanges(s.study.planTemplates![1].plan!)).toEqual([]);
 expect(s.study.planTemplates![1].plan!.router!.structure.addition!.rounds![2].entryVetoes).toEqual(copied.router!.structure.addition!.rounds![2].entryVetoes);
 expect(s.study.planTemplates![1].plan!.router!.attack.addition!.rounds![2].entryVetoes).toEqual(copied.router!.attack.addition!.rounds![2].entryVetoes);
},120000);

function chooseSource(value:string){const names:Record<string,string>={library:'信号库',fish:'鱼舱',mined:'捕捞库',turing:'图灵杯','pre-entry':'筛选库','':'全部来源'};fireEvent.click(screen.getByRole('combobox',{name:'鱼质量的来源'}));fireEvent.click(screen.getByRole('option',{name:new RegExp('^'+names[value])}));}

it('restores both table axes, measured row height and populated results on campaign return',async()=>{
 const {saveQualityReturn,armQualityReturn,finishQualityReturn}=await import('@/lib/fish/qualityReturn');
 window.history.replaceState({key:'complete-table-return',idx:4},'');
 saveQualityReturn({ui:{open:true,query:'',month:'',origin:'',sort:'symbol',ascending:true,tableTop:660,tableLeft:1400,rowPx:66,screeningRunId:'frozen-screening'},scroll:[]});expect(armQualityReturn()).toBe(true);
 const s=state(),p=s.study.sellPlans![0],row=qualityComparisonRows(s.study)[0];s.study.results=[{key:qualityResultKey(row,p,0),sampleId:row.id,groupId:p.id,evaluatedAt:T,status:'closed',entryPrice:100,endPrice:110,returnPct:10,pnl:10}];
 render(<FishQuality state={s}/>);const table=screen.getByTestId('quality-fish-table');
 await waitFor(()=>expect(table.scrollLeft).toBe(1400));expect(table.scrollTop).toBe(660);
 expect(screen.getAllByTestId('quality-fish-row')[0].style.height).toBe('66px');expect(s.study.results).toHaveLength(1);expect(s.setScope).toHaveBeenLastCalledWith(expect.any(Array),expect.objectContaining({workingRoundId:'frozen-screening'}));finishQualityReturn();
});

it('remembers the table on chart collapse and anchors the same signal when background rows arrive',async()=>{
 const {armQualityReturn,finishQualityReturn}=await import('@/lib/fish/qualityReturn');finishQualityReturn();sessionStorage.clear();window.history.replaceState({key:'chart-return',idx:1},'');
 const s=state(),signals=Array.from({length:45},(_,i)=>({id:'anchor-'+i,symbol:'RET'+String(i).padStart(3,'0'),timeMs:T+i*60000,timeLabel:'',fallbackZone:''}));s.study=importQualityLibrary(s.study,signals);let view=render(<FishQuality state={s}/>);
 fireEvent.change(screen.getByLabelText('筛选鱼质量信号'),{target:{value:'RET'}});fireEvent.click(screen.getByRole('button',{name:'按标的排序'}));const table=screen.getByTestId('quality-fish-table');table.scrollTop=660;table.scrollLeft=1100;fireEvent.scroll(table);view.unmount();
 s.study=importQualityLibrary(s.study,[{id:'background-new',symbol:'RET000A',timeMs:T,timeLabel:'',fallbackZone:''}]);expect(armQualityReturn()).toBe(true);view=render(<FishQuality state={s}/>);
 await waitFor(()=>{expect(screen.getByTestId('quality-fish-table').scrollTop).toBe(693);expect(screen.getByTestId('quality-fish-table').scrollLeft).toBe(1100);});expect(screen.getByLabelText('筛选鱼质量信号')).toHaveValue('RET');expect(screen.getByText('RET020')).toBeInTheDocument();view.unmount();finishQualityReturn();
});

it('locks only checked rows in the current scope and keeps new signals outside until unlocked', () => {
  const base = state();
  const b = { id: 'new-b', symbol: 'BBBUSDT', timeMs: T + 60_000, timeLabel: '', fallbackZone: '' };
  const c = { ...b, id: 'new-c', symbol: 'CCCUSDT', timeMs: T + 120_000 };
  const study = importQualityLibrary(base.study, [b], T + 1);
  const selected = { ...study, selectedRowIds: qualityDisplayRows(study).map(row => row.id) };
  const setLockedBatch = vi.fn<(batch: QualityBatchLock | null) => void>();
  const view = render(<FishQuality state={{ ...base, study: selected, setLockedBatch }}/>);
  fireEvent.change(screen.getByLabelText('筛选鱼质量信号'), { target: { value: 'AAA' } });
  fireEvent.click(screen.getByRole('button', { name: '锁定所选' }));
  const lockedBatch = setLockedBatch.mock.calls[0][0]!;
  expect(new Set(lockedBatch.rowIds)).toEqual(new Set(qualityDisplayRows(selected).filter(row => row.source.symbol === 'AAAUSDT').map(row => row.id)));

  const incoming = importQualityLibrary(selected, [c], T + 2);
  view.rerender(<FishQuality state={{ ...base, study: { ...incoming, selectedRowIds: [] }, lockedBatch, setLockedBatch }}/>);
  const toolbar = within(screen.getByTestId('quality-combination-toolbar'));
  expect(toolbar.getByTestId('quality-locked-batch')).toHaveTextContent('已锁定 1 条信号');
  expect(toolbar.getByRole('button', { name: '解除锁定' })).toBeEnabled();
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
  expect(screen.queryByText('BBBUSDT')).toBeNull();
  expect(screen.queryByText('CCCUSDT')).toBeNull();
  const box = screen.getByRole('checkbox', { name: /选择 AAAUSDT/ });
  expect(box).toBeChecked();
  expect(box).toBeDisabled();
  expect(screen.getByRole('button', { name: '开始监测' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '导出已选组合表数据' })).toBeEnabled();
  expect(base.setScope).toHaveBeenLastCalledWith(expect.arrayContaining(lockedBatch.rowIds), expect.any(Object));
  fireEvent.click(screen.getByRole('button', { name: '解除锁定' }));
  expect(setLockedBatch).toHaveBeenLastCalledWith(null);
  view.rerender(<FishQuality state={{ ...base, study: incoming, lockedBatch: null, setLockedBatch }}/>);
  expect(screen.getByLabelText('筛选鱼质量信号')).toHaveValue('AAA');
  fireEvent.change(screen.getByLabelText('筛选鱼质量信号'), { target: { value: '' } });
  expect(screen.getByText('CCCUSDT')).toBeVisible();
});

it('opens the existing regret library from workspace sources even when buy filters are collapsed', async () => {
  const s = state();
 s.preEntry={library:{version:1,rounds:[],records:[]},ready:true,running:false,error:'',progress:null,start:vi.fn(),resume:vi.fn(),restart:vi.fn(),pause:vi.fn(),retry:vi.fn(),configure:vi.fn(),useSavedSettings:vi.fn(),importLibrary:vi.fn(),clearTableResults:vi.fn()};
  s.workspace = {informationReady:true,importInformation:vi.fn(),importRows:vi.fn(),removeRows:vi.fn(),saveMonitoring:vi.fn(),saveFiltering:vi.fn(),sources:undefined};
  s.runParallelUniverse = vi.fn(async () => {});
  render(<FishQuality state={s}/>);
  const filters = screen.getByRole('button', {name:'买前过滤'});
  expect(filters).toHaveAttribute('aria-expanded', 'false');
  const sections = ['静态过滤', '动态监测', '平行宇宙'];
  const group = within(screen.getByTestId('quality-filter-controls'));
  for (const name of sections) expect(group.queryByRole('button', {name})).toBeNull();
  fireEvent.click(filters);
  for (const name of sections) expect(group.getByRole('button', {name})).toBeVisible();
  fireEvent.click(filters);
  expect(filters).toHaveAttribute('aria-expanded', 'false');
  const sources = within(screen.getByTestId('quality-workspace-sources'));
  const sourceToggle = sources.getByRole('button', {name:'来源'});
  expect(sourceToggle).toHaveAttribute('aria-expanded', 'false');
  expect(sources.getAllByRole('button')).toEqual([sourceToggle]);
  fireEvent.click(sourceToggle);
  for (const name of ['信号库','图灵杯','鱼舱','捕捞库','过滤库','筛选库','后悔库','监测库']) {
    expect(sources.getByRole('button', {name})).toBeVisible();
  }
  const openRegret = sources.getByRole('button', {name:'后悔库'});
  fireEvent.click(openRegret);
  const dialog = await screen.findByRole('dialog', {name:'后悔库'});
  fireEvent.keyDown(dialog, {key:'Escape'});
  await waitFor(() => expect(screen.queryByRole('dialog', {name:'后悔库'})).toBeNull());
  fireEvent.click(openRegret);
  expect(await screen.findByRole('dialog', {name:'后悔库'})).toBeVisible();
  expect(s.runParallelUniverse).not.toHaveBeenCalled();
});


it('displays the archived plan, result, match time and evidence on the imported signal row', async () => {
  const store = await import('@/lib/fish/parallelUniverseStore');
  const {qualityEntryIdentity} = await import('@/lib/fish/quality');
  const s = state();
  s.runParallelUniverse = vi.fn(async () => {});
  s.study = importQualityLibrary(newQualityStudy(T), [{
    id: 'regret:saved-attempt', symbol: 'IMPORTUSDT', timeMs: T, timeLabel: '', fallbackZone: '',
  }], T, 'regret');
  const sample = s.study.samples[0];
  const live = vi.spyOn(store, 'loadParallelTableResults').mockResolvedValue([]);
  const archive = vi.spyOn(store, 'loadImportedRegretTableResults').mockResolvedValue([{
    entryKey: qualityEntryIdentity(sample.source, T), evaluatedAt: T + 1, planLabel: '归档推演方案',
    reason: '归档触发依据', signal: {symbol: 'IMPORTUSDT', time: T, buyPrice: 2, stopPrice: 1,
      additionCount: 2, source: '平行宇宙'},
  }]);
  try {
    render(<FishQuality state={s}/>);
    const row = within(screen.getByTestId('quality-fish-row'));
    expect(await row.findByText('归档推演方案')).toBeVisible();
    expect(row.getByText('已生成信号')).toBeVisible();
    expect(row.getAllByText('2026-10-20 08:00:00')).toHaveLength(2);
    fireEvent.click(row.getByRole('button', {name:'查看'}));
    expect(screen.getByText('归档触发依据')).toBeVisible();
  } finally {
    live.mockRestore();
    archive.mockRestore();
  }
});

it('shows the configured DBL-5 percentage in the working table even when the old ATR reading exists', async () => {
  const {qualityFilterReadingKey} = await import('@/lib/fish/quality');
  const {makeQualitySignalMetrics} = await import('@/lib/fish/qualityFilters');
  const {guardDistanceSignalChoices} = await import('@/lib/fish/qualityGuardDistance');
  const {signalReadingKey} = await import('@/lib/fish/qualitySignalReadings');
  const s = state();
  s.study.independentFilters = true;
  const view = render(<FishQuality state={s}/>);
  openBuyFilters();
  fireEvent.click(screen.getByRole('button', {name:'买入过滤条件'}));
  fireEvent.click(screen.getByRole('button', {name:'添加条件'}));
  fireEvent.change(screen.getByLabelText('买入条件 1 指标'), {target:{value:'static-dbl5-distance-v2:nearest'}});
  fireEvent.change(screen.getByLabelText('买入条件 1 方向'), {target:{value:'<'}});
  fireEvent.change(screen.getByLabelText('买入条件 1 门槛'), {target:{value:'3'}});
  fireEvent.change(screen.getByLabelText('买入条件 1 冗余 ATR'), {target:{value:'.5'}});
  fireEvent.click(screen.getByRole('button', {name:'保存设置'}));
  const [filter] = vi.mocked(s.setFilters).mock.calls[0][0];
  expect(filter).toMatchObject({metric:'nearest', direction:'<', threshold:3, staticDblDistance:{version:'static-dbl5-distance-v2', atr:.5}});
  const [metric] = makeQualitySignalMetrics([guardDistanceSignalChoices[0].key], []);
  const row = qualityComparisonRows(s.study)[0];
  s.study = {...s.study, buyFilters:[filter], signalMetrics:[metric],
    filterReadings:[{key:qualityFilterReadingKey(row, filter), value:2.8}],
    signalReadings:[{key:signalReadingKey(row, metric), value:-1.25}]};
  view.rerender(<FishQuality state={s}/>);
  expect(screen.getByTestId('quality-filter-column')).toHaveTextContent('安全回撤（%）');
  expect(screen.getByTestId('quality-filter-column')).toHaveTextContent('冗余 0.5 ATR · v2');
  expect(screen.getByRole('columnheader', {name:/是否满足/})).toHaveTextContent('< 3%');
  expect(screen.getAllByTestId('quality-filter-cell')[0].textContent).toBe('2.80%');
  expect(screen.getAllByTestId('quality-drawdown-status')[0].textContent).toBe('满足');
  expect(screen.queryByTestId('quality-signal-reading-column')).toBeNull();
  expect(screen.queryByText('-1.25 ATR')).toBeNull();

  // The screenshot combines a frozen v1 nearest-line filter with an unrelated unbuffered guard preview.
  const {makeStaticDblDistance, staticDblDistanceChoice} = await import('@/lib/fish/qualityStaticDblDistance');
  const legacy = makeStaticDblDistance(staticDblDistanceChoice('static-dbl5-distance-v1:nearest')!, '<', 3, true, .8);
  s.study = {...s.study, buyFilters:[legacy], filterReadings:[]};
  view.rerender(<FishQuality state={s}/>);
  expect(screen.queryByTestId('quality-signal-reading-column')).toBeNull();
  expect(screen.getByTestId('quality-filter-column')).toHaveTextContent('冗余 0.8 ATR · v1');
  expect(screen.getAllByTestId('quality-filter-cell')[0].textContent).toBe('—');
  expect(screen.getAllByTestId('quality-drawdown-status')[0].textContent).toBe('待计算');
  s.study = {...s.study, filterReadings:[{key:qualityFilterReadingKey(row,legacy), value:3}]};
  view.rerender(<FishQuality state={s}/>);
  expect(screen.getAllByTestId('quality-filter-cell')[0].textContent).toBe('3.00%');
  expect(screen.getAllByTestId('quality-drawdown-status')[0].textContent).toBe('不满足');
});

it('configures a same-signal percentage threshold from the legacy combination-table column', async () => {
  const {makeQualitySignalMetrics} = await import('@/lib/fish/qualityFilters');
  const {guardDistanceSignalChoices} = await import('@/lib/fish/qualityGuardDistance');
  const {signalReadingKey,signalGuardPercentMetric} = await import('@/lib/fish/qualitySignalReadings');
  const {qualityFilterReadingKey} = await import('@/lib/fish/quality');
  const [metric] = makeQualitySignalMetrics([guardDistanceSignalChoices[0].key],[]);
  const s = state(), row = qualityComparisonRows(s.study)[0];
  s.saveStaticSettings = vi.fn(async () => true);
  s.runStaticSettings = vi.fn(async () => {});
  const raw = {key:signalReadingKey(row,metric),value:2.88589};
  s.study = {...s.study,independentFilters:true,signalMetrics:[metric],signalReadings:[raw]};
  const view = render(<FishQuality state={s}/>);
  expect(screen.getAllByTestId('quality-signal-reading-cell')[0]).toHaveTextContent('待计算');
  expect(screen.queryByText(/2.88589/)).toBeNull();
  expect(screen.getAllByText('未设门槛').length).toBeGreaterThan(0);
  const pct = signalGuardPercentMetric(metric);
  s.study = {...s.study,signalReadings:[raw,{key:signalReadingKey(row,pct),value:2.3541}]};
  view.rerender(<FishQuality state={s}/>);
  expect(screen.getAllByTestId('quality-signal-reading-cell')[0]).toHaveTextContent('2.35%');
  fireEvent.click(screen.getByRole('button',{name:'设置百分比门槛'}));
  expect(screen.getByLabelText('买入条件 1 门槛')).toHaveValue(3);
  fireEvent.change(screen.getByLabelText('买入条件 1 冗余 ATR'),{target:{value:'.5'}});
  fireEvent.click(screen.getByRole('button',{name:'保存并运行'}));
  await waitFor(()=>expect(s.runStaticSettings).toHaveBeenCalledOnce());
  const [metrics,filters] = vi.mocked(s.saveStaticSettings).mock.calls[0];
  expect(metrics).toEqual([]);
  const [filter] = filters!;
  expect(filter).toMatchObject({signalGuardAtr:.5,threshold:3,direction:'<',snapshot:{unit:'%'}});
  s.study = {...s.study,buyFilters:[filter],signalMetrics:[],filterReadings:[{key:qualityFilterReadingKey(row,filter),value:3}]};
  view.rerender(<FishQuality state={s}/>);
  expect(screen.getAllByTestId('quality-filter-cell')[0].textContent).toBe('3.00%');
  expect(screen.getAllByTestId('quality-drawdown-status')[0].textContent).toBe('不满足');
  expect(s.study.signalReadings![0]).toEqual(raw);
});

it('keeps sell controls but removes the first-entry gate from holding settings',()=>{
 const s=state();render(<FishQuality state={s}/>);openOriginalMonitor();
 const card=screen.getByTestId('sell-plan-draft-0');
 expect(within(card).getByLabelText('卖出算法 1 门槛')).toBeInTheDocument();
 expect(screen.queryByRole('region',{name:'拒绝开仓'})).not.toBeInTheDocument();
 expect(screen.queryByText(/首仓一票否决/)).not.toBeInTheDocument();
}, 30000);

it('鱼质量首次进入默认折叠，可手动展开和收起', async () => {
  const { FISH_PANEL_DEFAULTS } = await import('@/components/fishPanelDefaults');
  const previous = FISH_PANEL_DEFAULTS.quality;
  // setup.ts expands sections for other tests. Read the original production default.
  vi.resetModules();
  const defaults = await import('@/components/fishPanelDefaults');
  try {
    FISH_PANEL_DEFAULTS.quality = defaults.FISH_PANEL_DEFAULTS.quality;
    render(<FishQuality state={state()} />);
    const button = screen.getByRole('button', { name: '鱼质量' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
  } finally {
    FISH_PANEL_DEFAULTS.quality = previous;
  }
});

it('按账户原始开仓间隔筛选并排序，同刻为零，首次为空', async()=>{
 const s=defaultDetectorState();
 s.study.samples.forEach((r,i)=>{r.source.actualOpenGapMinutes=[null,90,0,45][i];});
 render(<FishQuality state={s}/>);
 const upper=await screen.findByLabelText('最长开仓间隔');
 fireEvent.change(upper,{target:{value:'90'}});
 fireEvent.click(screen.getByText('距上次实际开仓的时间间隔'));
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(3);
 expect(screen.getByText('1小时30分钟')).toBeTruthy();
 fireEvent.change(upper,{target:{value:'0'}});
 expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(1);
 expect(screen.getByText('0小时0分钟')).toBeTruthy();
});
it('hides empty holding columns and appends newly populated plans across remounts',()=>{
 const s=state(), a=s.study.sellPlans![0], b={...a,id:'column-b',label:'先运行'};
 s.study.sellPlans=[a,b];
 const row=qualityDisplayRows(s.study)[0];
 const result=(p:typeof a)=>({key:qualityResultKey(row,p,s.study.observeHours),sampleId:row.id,groupId:p.id,status:'closed' as const,entryTime:T,entryPrice:100,endTime:T+60000,endPrice:95,pnl:-5,returnPct:-5,evaluatedAt:T+60000});
 const show=()=> <FishQuality state={{...s,account:'column-order-test'}}/>;
 const names=()=>screen.queryAllByRole('columnheader',{name:/^卖出方案 /}).map(h=>h.getAttribute('aria-label'));
 const v=render(show());
 expect(names()).toEqual([]);
 s.study={...s.study,results:[result(b)]};v.rerender(show());
 expect(names()).toEqual(['卖出方案 先运行']);
 s.study={...s.study,results:[result(a),result(b)]};v.rerender(show());
 const order=['卖出方案 先运行','卖出方案 '+a.label];
 expect(names()).toEqual(order);
 v.unmount();render(show());expect(names()).toEqual(order);
});

it('组合表按信号时刻在市场前展示唯一的场外周期，保留未知',()=>{
 const s=defaultDetectorState();
 s.study.samples.forEach((r,i)=>{r.source.actualOpenGapMinutes=i;});
 render(<BtcPhaseContext.Provider value={at=>at===T?'进场期':at===T+60000?'退场期':'—'}>
   <FishQuality state={s}/>
 </BtcPhaseContext.Provider>);
 const market=screen.getByRole('button',{name:'按市场排序'}).closest('th')!;
 const button=screen.getByRole('button',{name:'按场外周期排序'});
 const phase=button.closest('th')!;
 expect(market.previousElementSibling).toBe(phase);
 for(const [i,label] of ['进场期','退场期','—'].entries()){
   const row=screen.getAllByTestId('quality-fish-row').find(r=>r.textContent?.includes('D'+i+'USDT'))!;
   expect(row.children[(phase as HTMLTableCellElement).cellIndex]).toHaveTextContent(label);
 }
 const labels=()=>screen.getAllByTestId('quality-fish-row').map(row=>row.children[phase.cellIndex].textContent);
 const unknown=labels().filter(label=>label==='—');
 fireEvent.click(button);
 expect(phase).toHaveAttribute('aria-sort','ascending');
 expect(labels()).toEqual(['进场期','退场期',...unknown]);
 fireEvent.click(button);
 expect(phase).toHaveAttribute('aria-sort','descending');
 expect(labels()).toEqual(['退场期','进场期',...unknown]);
});
