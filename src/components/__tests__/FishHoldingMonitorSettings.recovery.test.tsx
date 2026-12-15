import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {HoldingMonitorSettings} from '../FishHoldingMonitorSettings';
import {enableQualityComparison} from '@/lib/fish/qualityComparison';
import {newQualityStudy} from '@/lib/fish/quality';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import {STATIC_DRAWDOWN_SELL_CHOICE} from '@/lib/fish/qualityStaticDrawdownSell';
import type {FishQualityState} from '@/hooks/useFishQuality';
afterEach(cleanup);
it('opens and saves independently restored conditions while the historical study is still blocked',()=>{
 const settings={...newQualityStudy(),sellPlansConfigured:true,sellPlans:[freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'saved-plan'))]},saved=JSON.stringify(settings.sellPlans);
 const state={study:newQualityStudy(),ready:false,monitorSettings:{study:settings,ready:true},setSellPlans:vi.fn(),selectSell:vi.fn(),start:vi.fn()} as unknown as FishQualityState;
 render(<HoldingMonitorSettings state={state} activeId={null} onSelect={()=>{}} done={()=>{}} selectedCount={0}/>);
 expect(screen.queryByText('正在读取持仓监测方案…')).toBeNull();
 fireEvent.change(screen.getByLabelText('卖出算法 1 门槛'),{target:{value:'3.25'}});
 expect(screen.getByRole('button',{name:'保存全部方案'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(state.setSellPlans).toHaveBeenCalledOnce();
 expect(JSON.stringify(settings.sellPlans)).toBe(saved);
 expect(state.start).not.toHaveBeenCalled();
});
it('does not rescan historical recovery records for every form keystroke',()=>{
 const settings=enableQualityComparison(newQualityStudy()),records=vi.fn(()=>[]);
 settings.monitorLibrary={version:1,importedLegacy:false,settings:[],rounds:[],get records(){return records();}};
 const state={study:settings,ready:true,setSellPlans:vi.fn(),selectSell:vi.fn(),start:vi.fn()} as unknown as FishQualityState;
 render(<HoldingMonitorSettings state={state} activeId={null} onSelect={()=>{}} done={()=>{}} selectedCount={0}/>);
 const reads=records.mock.calls.length;
 for(const value of ['1','1.2','1.25'])fireEvent.change(screen.getByLabelText('卖出算法 1 门槛'),{target:{value}});
 expect(records).toHaveBeenCalledTimes(reads);
});

it('keeps an explicit account save retryable until the cloud confirms it',async()=>{
 const settings=enableQualityComparison(newQualityStudy());
 const state={study:settings,ready:true,setSellPlans:vi.fn(),selectSell:vi.fn(),start:vi.fn()} as unknown as FishQualityState;
 let reject!: (e:Error)=>void;
 const confirm=vi.fn().mockImplementationOnce(()=>new Promise((_resolve,r)=>{reject=r;})).mockResolvedValue(undefined);
 render(<HoldingMonitorSettings state={state} activeId={null} onSelect={()=>{}} done={()=>{}} selectedCount={0} confirmSaved={confirm}/>);
 fireEvent.change(screen.getByLabelText('卖出算法 1 门槛'),{target:{value:'3.25'}});
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(screen.getByRole('status')).toHaveTextContent('正在同步');
 await act(async()=>reject(new Error('云端尚未确认')));
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'重试同步'})));
 expect(confirm).toHaveBeenCalledTimes(2);
 expect(screen.queryByRole('alert')).toBeNull();
 expect(state.setSellPlans).toHaveBeenCalledOnce();
});

it('keeps CBA and CTBA sale toggles independent when saving and reopening a plan',()=>{
 const original=freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'flow-plan'));
 const before=JSON.stringify(original);
 const save=vi.fn();
 function edit(plan:typeof original){
   const settings={...newQualityStudy(),sellPlansConfigured:true,sellPlans:[plan]};
   const state={study:settings,ready:true,setSellPlans:save,selectSell:vi.fn(),start:vi.fn()} as unknown as FishQualityState;
   return render(<HoldingMonitorSettings state={state} activeId={null} onSelect={()=>{}} done={()=>{}} selectedCount={0}/>);
 }
 const first=edit(original);
 expect(screen.getByLabelText('CBA 转弱卖出')).not.toBeChecked();
 expect(screen.getByLabelText('CTBA 转弱卖出')).not.toBeChecked();
 fireEvent.click(screen.getByLabelText('CTBA 转弱卖出'));
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 const copy=save.mock.calls[0][0][0];
 expect(copy.flowExit).toEqual({version:'flow-turn-exit-5m-v1',ctba:true});
 first.unmount();
 edit(copy);
 expect(screen.getByLabelText('CBA 转弱卖出')).not.toBeChecked();
 expect(screen.getByLabelText('CTBA 转弱卖出')).toBeChecked();
 fireEvent.click(screen.getByLabelText('CTBA 转弱卖出'));
 fireEvent.click(screen.getByRole('button',{name:'保存全部方案'}));
 expect(save.mock.calls[1][0][0].flowExit).toBeUndefined();
 expect(JSON.stringify(original)).toBe(before);
},30000);
