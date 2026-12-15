import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {FishQuality} from '@/components/FishQuality';
import {newQualityStudy,importQualityLibrary,qualityComparisonRows,qualityResultKey} from '@/lib/fish/quality';
import {enableQualityComparison} from '@/lib/fish/qualityComparison';
import {qualityEntryKey,qualityEntryParts} from '@/lib/fish/qualityEntry';
import {buildQualitySheets} from '@/lib/fish/qualityExport';
import type {FishQualityState} from '@/hooks/useFishQuality';
const T=Date.UTC(2026,9,20),M=60000;afterEach(()=>{cleanup();localStorage.clear();sessionStorage.clear();});
function state(){const study=enableQualityComparison(importQualityLibrary(newQualityStudy(),[0,1].map(i=>({id:'r'+i,symbol:'READ'+i+'USDT',timeMs:T+i*M,timeLabel:'',fallbackZone:''}))));
 study.sellPlans=study.sellPlans!.map((p,j)=>({...p,rule:{metric:p.metric,direction:'<' as const,threshold:.5},...(j?{}:{mirrorTakeProfit:{enabled:true,gainPct:50,sellPct:50}})}));
 study.results=qualityComparisonRows(study).flatMap((row,i)=>study.sellPlans!.map(p=>({key:qualityResultKey(row,p,0),sampleId:row.id,groupId:p.id,evaluatedAt:T+20*M,status:'closed' as const,entryTime:row.enteredAt!,entryPrice:100,endTime:T+10*M,endPrice:i?97:90,returnPct:i?-3:20,pnl:i?-3:20,...(!i&&p===study.sellPlans![0]?{mirrorFill:{at:T+5*M,price:150,fraction:.5,gainPct:50,atOpen:false}}:{})})));
 study.entryReadings=qualityComparisonRows(study).flatMap((row,i)=>study.sellPlans!.flatMap((p,j)=>qualityEntryParts(p).map(part=>{const r=study.results.find(r=>r.sampleId===row.id&&r.groupId===p.id)!;return {key:qualityEntryKey(row.source,r,p,part)!,entryTime:r.entryTime!,evaluatedAt:T+20*M,mode:'intrabar' as const,metric:part.metric,value:10-i+j*10,at:r.entryTime!,barOpenTime:T-5*M};})));
 return {study,ready:true,running:false,progress:null,filterRunning:false,filterProgress:null,filterError:'',warning:'',error:'',start:vi.fn(),restart:vi.fn(),cancel:vi.fn(),startFilter:vi.fn(),cancelFilter:vi.fn(),setRule:vi.fn(),setCombo:vi.fn(),setObserveHours:vi.fn(),selectSell:vi.fn(),setSelectedRows:vi.fn(),setPriority:vi.fn(),setScope:vi.fn(),setFilters:vi.fn(),setHoldingVetoes:vi.fn(),setSellPlans:vi.fn(),entry:{owner:'a',running:false,progress:null,error:'',request:vi.fn(),cancel:vi.fn()}} satisfies FishQualityState;}
const row=(i:number)=>screen.getAllByTestId('quality-fish-row').find(r=>r.textContent!.includes('READ'+i+'USDT'))!;
it('places final price change before mirror gain and time without duplicating detector labels',()=>{
 const s=state(),a=s.study.sellPlans![0],b=s.study.sellPlans![1];render(<FishQuality state={s}/>);
 /* 【用户要求】2026-11-02 入场读数与探测值重复，组合表不再显示这一列，也不再为它取数 */expect(screen.queryByTestId('quality-entry-header')).toBeNull();
 for(const p of [a,b]){const price=screen.getByRole('button',{name:'按'+p.label+'首仓涨幅排序'}).closest('th')!;const mirror=screen.getByRole('button',{name:'按'+p.label+'镜像平衡减仓实际涨幅排序'}).closest('th')!;expect(price.nextElementSibling).toBe(mirror);expect(mirror.nextElementSibling).toHaveTextContent(/^镜像时间/);expect(screen.queryByTestId('quality-detector-label-header')).toBeNull();}
 expect(screen.queryByTestId('quality-entry-value')).not.toBeInTheDocument();
 expect(within(row(0)).getAllByTestId('quality-sale-price-change')[0]).toHaveTextContent('-10.00%');expect(within(row(0)).getAllByTestId('quality-half-mirror')[0]).toHaveTextContent('+50.00%');expect(row(0)).not.toHaveTextContent('+20.00%');
 expect(within(row(0)).getAllByTestId('quality-half-mirror')[1]).toHaveTextContent('未启用');expect(screen.queryByRole('button',{name:'展开'+b.label+'探测标签'})).toBeNull();expect(screen.queryAllByTestId('quality-detector-label-item')).toHaveLength(0);
 expect(s.entry.request).not.toHaveBeenCalled();expect(s.start).not.toHaveBeenCalled();expect(s.restart).not.toHaveBeenCalled();
});
it('sorts numeric entry values and price changes independently and exports unchanged ROI with both new fields',()=>{
 const s=state(),p=s.study.sellPlans![0],sheets=buildQualitySheets(s.study,qualityComparisonRows(s.study)),main=sheets[0],runs=sheets.find(s=>s.name==='运行结果')!;
 for(const sheet of sheets)expect(sheet.rows.every(r=>r.length===sheet.columns.length)).toBe(true);
 const entry=main.columns.findIndex(c=>c.header===p.label+' · 入场读数'),price=main.columns.findIndex(c=>c.header===p.label+' · 首仓涨幅 %');expect(main.rows[0][entry]).toBe(10);expect(main.rows[0][entry+1]).toBe(20);expect(main.rows[0][price]).toBeCloseTo(-10);expect(main.columns[price+1].header).toContain('镜像平衡减仓实际涨幅');expect(runs.columns.some(c=>c.header==='卖出算法入场读数')).toBe(true);expect(runs.columns.some(c=>c.header==='卖出涨跌幅 %')).toBe(true);
 render(<FishQuality state={s}/>);expect(screen.queryByRole('button',{name:'按'+p.label+'入场读数排序'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'按'+p.label+'首仓涨幅排序'}));expect(screen.getAllByTestId('quality-fish-row')[0]).toHaveTextContent('READ1USDT');
});
it('separates missing readings and unfinished sales from real zero and offers targeted entry retries',()=>{
 const s=state(),p=s.study.sellPlans![0];s.study.entryReadings=s.study.entryReadings!.map((r,i)=>i===0?{...r,value:0}:i===1?{...r,value:undefined,error:'缺历史'}:r);s.study.results=s.study.results.map((r,i)=>i===0?{...r,status:'open' as const}:r);render(<FishQuality state={s}/>);expect(within(row(0)).getAllByTestId('quality-sale-price-change')[0]).toHaveTextContent('持仓中');expect(s.entry.request).not.toHaveBeenCalled();expect(s.start).not.toHaveBeenCalled();
});

it('collapses each plan independently and uses consistent column sizes without changing results',()=>{
 const s=state(),before=JSON.stringify(s.study);render(<FishQuality state={s}/>);
 expect(screen.queryByTestId('quality-entry-header')).toBeNull();
 const table=screen.getByTestId('quality-fish-table').querySelector('table')!;expect(table).toHaveClass('table-fixed');expect(table.querySelectorAll('col')).toHaveLength(table.querySelectorAll('thead tr:last-child th').length);expect(JSON.stringify(s.study)).toBe(before);
});
