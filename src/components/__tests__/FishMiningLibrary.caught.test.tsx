import { BtcPhaseContext } from '../BtcSignalPhase';
// 【用户要求】2026-10-27「捕捞库中命中算法这里只显示探测算法（也就是被哪个算法捕捉到的）」
import { fireEvent, render, screen, within,waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FishWorkspaceRows } from '@/components/FishWorkspaceSource';
import { FishMiningLibrary } from '@/components/FishMiningLibrary';
import { FishBulkDeleteContext } from '@/components/FishBulkDeletion';
import { emptyMiningLibrary, type FishMiningLibrary as Library } from '@/lib/fish/miningLibrary';
import { fishCatchKey, fishVisibleCatchKey } from '@/lib/fish/records';
import type { TradeSignal } from '@/lib/signalLibrary';

const store = vi.hoisted(() => ({ library: null as unknown }));
vi.mock('@/lib/fish/miningLibraryStore', () => ({ MINING_LIBRARY_EVENT: 'x',updateMiningLibrary:vi.fn(), loadMiningLibrary: async () => store.library }));

async function openFamily(family='CBI-2'){
 await waitFor(()=>expect(screen.getByLabelText('打开捕捞归档 mining-family-'+family)).toBeInTheDocument());
 fireEvent.click(screen.getByLabelText('打开捕捞归档 mining-family-'+family));fireEvent.click(screen.getByText('挖掘记录详情'));
 await screen.findAllByTestId('mining-library-row');
}
const A = Date.UTC(2026, 4, 16, 4);
const snap = (featureShort: string, statistic: string, algorithmKey: string) => ({ average: 0.05, cbi2: 0, startAverage: 0, previousAverage: 0, cutoffMs: A, threshold: 0.04, featureShort, statistic, algorithmKey });
const signal = (symbol: string, hit: number[], key = 'k1'): TradeSignal => ({ id: symbol, symbol, timeMs: A - 3_600_000, timeLabel: '', fallbackZone: '', mined: { anchorMs: A },
  fish: { ...snap('CBI-2', 'avg_CBI2_2', key), combination: 'or', hitAlgorithms: hit, algorithms: [snap('CBI-2', 'avg_CBI2_2', 'a'), snap('S', 'avg_state_2', 'b'), snap('CBA', 'avg_CBA_2', 'c')] } });
const record = (s: TradeSignal, id: string, catchKey: string, at: number) => ({ id, runId: 'r', anchorMs: A, catchKey, signal: s, firstSavedAt: at, updatedAt: at });

it('sorts the entire searched family by its own frozen hit readings and keeps imported selections stable',async()=>{
  const records=Array.from({length:65},(_,i)=>{
    const s=signal('FISH'+String(i).padStart(2,'0'),[1]);
    s.timeMs+=i*1000;
    const first=s.fish!.algorithms![0];
    Object.assign(first,{average:(i-60)/10,scale:10,startAverage:999,threshold:-100});
    if(i===0){
      s.fish!.algorithms!.push({...first,statistic:'second',average:12});
      s.fish!.hitAlgorithms=[1,4];
    }
    if(i===1){first.statistic='结果';delete first.scale;}
    if(i===2)first.average=NaN;
    if(i===61)first.average=0; // Equal readings share the inclusive rank.
    if(i>=63)first.interval='1h';
    // Older captures can carry the OR mode only on the run.
    delete s.fish!.combination;
    s.fish!.algorithms![2]={...first,featureShort:'CBI-2',average:500};
    return record(s,s.id,s.id,A);
  });
  store.library={...emptyMiningLibrary(),records,runs:[{id:'r',rules:[],combination:'or'}]};
  const onImport=vi.fn((_study:unknown,_ids:readonly string[])=>true);
  render(<FishMiningLibrary renderStudy={(snapshot,close,mining)=>
    <FishWorkspaceRows snapshot={snapshot} mining={mining} onImport={onImport} onDone={close}/>}/>);
  fireEvent.click(screen.getByRole('button',{name:'打开捕捞库'}));
  fireEvent.click(await screen.findByLabelText('打开捕捞归档 mining-family-CBI-2'));
  const view=within(await screen.findByTestId('quality-workspace-source-rows'));
  const firstRow=()=>view.getAllByRole('row')[1];
  const sort=(label:string)=>fireEvent.click(view.getByRole('button',{name:'按'+label+'排序'}));
  const host=view.getByRole('region',{name:'捕捞明细'});
  expect(view.getAllByRole('columnheader')).toHaveLength(8);
  expect(view.getByRole('columnheader',{name:'场外周期'})).toBeVisible();
  expect(view.queryByRole('button',{name:'下一页'})).toBeNull();
  expect(view.getByRole('table')).toHaveAttribute('aria-rowcount','66');
  expect(firstRow()).toHaveTextContent('FISH64');
  fireEvent.scroll(host,{target:{scrollTop:28*40}});
  await waitFor(()=>expect(host.querySelector('tr[aria-rowindex="42"]')).toBeInTheDocument());
  sort('探测数值');
  expect(host.scrollTop).toBe(0);
  expect(firstRow()).toHaveTextContent('FISH00');
  const values=within(firstRow()).getAllByRole('cell')[3];
  expect(values).toHaveTextContent('avg_CBI2_2-60');
  expect(values).toHaveTextContent('second120');
  expect(values).not.toHaveTextContent('500');
  const percentiles=within(firstRow()).getAllByRole('cell')[4];
  expect(within(percentiles).getByText('1.64%')).toHaveAttribute('title',expect.stringContaining('61 个有效读数'));
  expect(within(percentiles).getByText('100.00%')).toHaveAttribute('title','second · 1 个有效读数');
  fireEvent.click(within(firstRow()).getByRole('checkbox'));
  sort('探测数值');
  expect(firstRow()).toHaveTextContent('FISH03');
  fireEvent.scroll(host,{target:{scrollTop:28*60}});
  await waitFor(()=>expect(host.querySelector('tr[aria-rowindex="65"]')).toBeInTheDocument());
  const tail=view.getAllByRole('row').slice(-2);
  expect(tail.map(r=>r.textContent).join(' ')).toContain('未记录');
  expect(tail.map(r=>r.textContent).join(' ')).toContain('原值 -5.90（倍率未记录）');
  expect(tail.map(r=>within(r).getAllByRole('cell')[4].textContent)).toEqual(['—','—']);
  fireEvent.change(view.getByRole('textbox'),{target:{value:'fish6'}});
  expect(within(firstRow()).getAllByRole('cell')[3]).toHaveTextContent(/^0\.00$/);
  expect(view.getAllByText('98.36%')).toHaveLength(2);
  sort('百分位');
  expect(firstRow()).toHaveTextContent('FISH64');
  sort('百分位');
  expect(firstRow()).toHaveTextContent('FISH63');
  expect(within(firstRow()).getAllByRole('cell')[4]).toHaveTextContent('50.00%');
  sort('标的');sort('市场');sort('入场时间');sort('信号时间');
  fireEvent.change(view.getByRole('textbox'),{target:{value:''}});
  sort('选取');
  expect(firstRow()).toHaveTextContent('FISH00');
  expect(within(firstRow()).getByRole('checkbox')).toBeChecked();
  fireEvent.click(view.getByRole('button',{name:'导入组合表'}));
  expect(onImport).toHaveBeenCalledTimes(1);
  expect(onImport.mock.calls[0][1]).toHaveLength(1);
});

it('shows only the detectors that actually caught each signal, merges identical rows, and keeps alias-repaired fish in the hold', async () => {
  const ake = signal('AKEUSDT', [1, 3]), akeOld = { ...signal('AKEUSDT', [1, 3], 'k-old') };
  const doge = signal('DOGEUSDT', [2]);
  const library: Library = { ...emptyMiningLibrary(), runs: [{ id: 'r', signature: 's', rules: [], startMs: A, stepMs: 43_200_000, firstAt: A, updatedAt: A }],
    anchors: [{ id: 'r|a', runId: 'r', anchorMs: A, scannedAt: A, updatedAt: A, found: 3, added: 3, recordIds: ['1', '2', '3'], attempts: 1 }],
    records: [record(ake, '1', 'ake-new', 2), record(akeOld, '2', 'ake-old', 1), record(doge, '3', 'doge', 1)] };
  store.library = library;
  // 鱼舱里 AKE 只有修过别名后的那条（键与旧记录不同），DOGE 已删除
  const hold = new Set([fishCatchKey(ake), fishVisibleCatchKey(ake)]);
  render(<FishMiningLibrary account="u" holdKeys={() => hold}/>);
  fireEvent.click(screen.getByRole('button', { name: '打开捕捞库' }));
  fireEvent.click(screen.getByRole('button',{name:'更多归档操作'}));fireEvent.click(screen.getByRole('button', { name: '载入完整库并管理' }));await openFamily();
  const rows=await screen.findAllByTestId('mining-library-row');expect(rows).toHaveLength(1);
  const cells=within(rows[0]).getAllByRole('cell').map(c=>c.textContent);
  expect(cells[0]).toBe('AKEUSDT');expect(cells[3]).toContain('CBI-2');expect(cells[3]).toContain('avg_CBA_2');expect(cells[3]).not.toContain('avg_state_2');
  expect(screen.getByText('CBI-2 系列')).toBeInTheDocument();expect(screen.getByText('CBA 系列')).toBeInTheDocument();expect(screen.getByText('S 系列')).toBeInTheDocument();
  await openFamily('S');
  const dogeRows=screen.getAllByTestId('mining-library-row');expect(dogeRows).toHaveLength(1);expect(dogeRows[0]).toHaveTextContent('DOGEUSDT');expect(dogeRows[0]).toHaveTextContent('avg_state_2');
  expect(screen.queryByRole('columnheader',{name:'鱼舱'})).not.toBeInTheDocument();

});


it('从捕捞库顶部按原信号时间筛选完整库，并能切回全部',async()=>{
 const records=['ENTRY','EXIT','UNKNOWN'].map((name,i)=>{
   const s={...signal(name,[1]),timeMs:A+i,caughtAt:A+100};
   return record(s,name,name,A+200);
 });
 store.library={...emptyMiningLibrary(),records};
 render(<BtcPhaseContext.Provider value={t=>t===A?'进场期':t===A+1?'退场期':'—'}><FishMiningLibrary/></BtcPhaseContext.Provider>);
 fireEvent.click(screen.getByRole('button',{name:'打开捕捞库'}));
 const filter=screen.getByRole('combobox',{name:'场外周期'});
 expect(filter).toHaveValue('');
 fireEvent.change(filter,{target:{value:'进场期'}});
 await openFamily();
 const symbols=()=>screen.getAllByTestId('mining-library-row').map(row=>within(row).getAllByRole('cell')[0].textContent);
 expect(symbols()).toEqual(['ENTRY']);
 for(const [phase,expected] of [['退场期','EXIT'],['—','UNKNOWN']]){
   fireEvent.change(filter,{target:{value:phase}});
   await waitFor(()=>expect(symbols()).toEqual([expected]));
 }
 fireEvent.change(filter,{target:{value:''}});
 await waitFor(()=>expect(symbols().sort()).toEqual(['ENTRY','EXIT','UNKNOWN']));
});

it('keeps different historical thresholds visible even when their old shorthand labels and signal times are identical',async()=>{
 const a=signal('AAAUSDT',[1]),b=structuredClone(a);a.fish!.algorithms![0]={...a.fish!.algorithms![0],direction:'>',threshold:.04};b.fish!.algorithms![0]={...b.fish!.algorithms![0],direction:'>',threshold:.05};
 store.library={...emptyMiningLibrary(),records:[record(a,'a','a',1),record(b,'b','b',2)]};
 render(<FishMiningLibrary/>);fireEvent.click(screen.getByRole('button',{name:'打开捕捞库'}));await openFamily();
 const rows=await screen.findAllByTestId('mining-library-row');expect(rows).toHaveLength(2);expect(rows.map(r=>r.textContent).join(' ')).toContain('avg_CBI2_2 > 0.04');expect(rows.map(r=>r.textContent).join(' ')).toContain('avg_CBI2_2 > 0.05');
 fireEvent.change(screen.getByLabelText('搜索捕捞库'),{target:{value:'avg_CBI2_2 > 0.05'}});expect(screen.getAllByTestId('mining-library-row')).toHaveLength(1);
});

it('shows exact Beijing mining times, sorts repeated captures separately, and selects only the matching threshold for deletion', async () => {
  const old = signal('AAAUSDT', [1]), newer = structuredClone(old), repeat = structuredClone(newer);
  for (const [capture, id, threshold, caughtAt] of [
    [old, 'capture-early', 0.04, A + 11_000],
    [newer, 'capture-new', 0.05, A + 23_000],
    [repeat, 'capture-repeat', 0.05, A + 35_000],
  ] as const) {
    capture.id = id;
    capture.caughtAt = caughtAt;
    capture.fish!.algorithms![0] = { ...capture.fish!.algorithms![0], direction: '>', threshold };
  }
  store.library = { ...emptyMiningLibrary(), records: [
    record(newer, 'new', 'new', A + 23_000),
    { ...record(repeat, 'repeat', 'repeat', A + 35_000), runId: 'restarted' },
    record(old, 'old', 'old', A + 11_000),
    record(signal('BBBUSDT', [1]), 'missing', 'missing', A + 9_000),
  ] };
  const remove = vi.fn();
  render(<FishBulkDeleteContext.Provider value={remove}><FishMiningLibrary/></FishBulkDeleteContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: '打开捕捞库' }));await openFamily();
  await screen.findAllByTestId('mining-library-mined-at');
  const dates = () => screen.getAllByTestId('mining-library-mined-at').map(cell => cell.textContent);
  const sort = screen.getByRole('button', { name: '按捕捞时间排序' });
  fireEvent.click(sort);
  expect(dates()).toEqual(['2026-05-16 12:00:35', '2026-05-16 12:00:23', '2026-05-16 12:00:11', '—']);
  fireEvent.click(sort);
  expect(dates()).toEqual(['2026-05-16 12:00:11', '2026-05-16 12:00:23', '2026-05-16 12:00:35', '—']);

  fireEvent.click(screen.getByRole('checkbox', { name: '选择挖掘记录 AAAUSDT new' }));
  const search = screen.getByLabelText('搜索捕捞库');
  fireEvent.change(search, { target: { value: '2026-05-16 12:00:11' } });
  expect(dates()).toEqual(['2026-05-16 12:00:11']);
  fireEvent.change(search, { target: { value: 'avg_CBI2_2 > 0.04' } });
  fireEvent.click(screen.getByRole('button', { name: '全选当前筛选（1）' }));
  fireEvent.click(screen.getByRole('button', { name: '删除所选（1）' }));
  expect(remove).toHaveBeenCalledWith({
    kind: 'mining', ids: ['old'], targets: [{ source: old, entry: A, origin: 'mined', miningCaptureId: old.id }],
  });
});

it('bulk selects a sorted, filtered range across the scroll window and supports the header checkbox', async () => {
  const captures = Array.from({ length: 20 }, (_, i) => {
    const source = { ...signal(`KEEP${String(i).padStart(2, '0')}USDT`, [1]), caughtAt: A + (i + 1) * 1000 };
    return record(source, String(i), String(i), source.caughtAt);
  });
  const excluded = { ...signal('OTHERUSDT', [1]), caughtAt: A + 10_500 };
  store.library = { ...emptyMiningLibrary(), records: [...captures, record(excluded, 'excluded', 'excluded', excluded.caughtAt)] };
  const remove = vi.fn();
  render(<FishBulkDeleteContext.Provider value={remove}><FishMiningLibrary/></FishBulkDeleteContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: '打开捕捞库' }));await openFamily();
  await screen.findAllByTestId('mining-library-row');

  fireEvent.change(screen.getByLabelText('搜索捕捞库'), { target: { value: 'KEEP' } });
  fireEvent.click(screen.getByRole('button', { name: '按捕捞时间排序' }));
  const first = screen.getByRole('checkbox', { name: '选择挖掘记录 KEEP19USDT 19' });
  const last = screen.getByRole('checkbox', { name: '选择挖掘记录 KEEP00USDT 0' });
  const header = screen.getByRole('checkbox', { name: '全选当前筛选的捕捞库记录' });
  expect(screen.queryByRole('checkbox', { name: '选择挖掘记录 KEEP03USDT 3' })).not.toBeInTheDocument();

  fireEvent.click(first);
  expect(header).toBePartiallyChecked();
  fireEvent.click(last, { shiftKey: true });
  expect(header).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: '删除所选（20）' }));
  expect(remove.mock.calls[0][0].ids).toEqual(captures.map(capture => capture.id).reverse());

  fireEvent.click(first, { shiftKey: true });
  expect(screen.getByRole('button', { name: '删除所选（0）' })).toBeDisabled();
  fireEvent.click(header);
  expect(screen.getByRole('button', { name: '删除所选（20）' })).toBeEnabled();
  fireEvent.click(header);
  expect(screen.getByRole('button', { name: '删除所选（0）' })).toBeDisabled();
});

it('hands the selected actual mining date to the combination table with each original anchor', async () => {
  const old = { ...signal('OLDUSDT', [1]), caughtAt: Date.UTC(2026, 10, 4, 1) };
  const selected = { ...signal('NEWUSDT', [2]), caughtAt: Date.UTC(2026, 10, 6, 1, 18), mined: undefined };
  store.library = { ...emptyMiningLibrary(), records: [record(old, 'old', 'old', A), record(selected, 'new', 'new', A)] };
  const useInTable = vi.fn(() => true);
  render(<FishMiningLibrary onSelectInTable={useInTable}/>);
  fireEvent.click(screen.getByRole('button', { name: '打开捕捞库' }));await openFamily('S');
  await screen.findAllByTestId('mining-library-row');
  fireEvent.change(screen.getByLabelText('搜索捕捞库'), { target: { value: '2026-11-06' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '全选当前筛选的捕捞库记录' }));
  fireEvent.click(screen.getByRole('button', { name: '在组合表中勾选' }));
  expect(useInTable).toHaveBeenCalledWith([{ ...selected, mined: { anchorMs: A } }]);
  expect(screen.queryByRole('dialog', { name: '捕捞库' })).not.toBeInTheDocument();
});
