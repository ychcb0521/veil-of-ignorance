import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {HoldingSettingsEditions} from '../HoldingSettingsEditions';
import {newQualityStudy} from '@/lib/fish/quality';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {defaultAdditionContinuation} from '@/lib/fish/qualityAdditionContinuation';
import {planVersionChanges,freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import {STATIC_DRAWDOWN_SELL_CHOICE} from '@/lib/fish/qualityStaticDrawdownSell';
import type {FishQualityState} from '@/hooks/useFishQuality';

afterEach(() => { cleanup(); localStorage.clear(); });
function setup() {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'saved-plan'));
  const original = JSON.stringify(plan);
  const study = {...newQualityStudy(),sellPlansConfigured:true,sellPlans:[plan]};
  const state = {study, ready:true, account:'alice', setSellPlans:vi.fn(), start:vi.fn(),
    savePlanTemplate:vi.fn(), deletePlanTemplate:vi.fn()} as unknown as FishQualityState;
  const props = {state,activeId:null,onSelect:vi.fn(),done:vi.fn(),selectedCount:5};
  return {plan, original, props, state};
}
const click = (name:string) => fireEvent.click(name === '保存全部方案'
  ? screen.getByRole('button',{name}) : screen.getByText(name,{selector:'button'}));
const threshold = () => screen.getAllByLabelText('卖出算法 1 门槛').find(el => !el.closest('[hidden]')) as HTMLInputElement;
const change = (value:string) => fireEvent.change(threshold(),{target:{value}});

it('keeps both pending forms, persists only the new copy and isolates accounts',async()=>{
  const {plan,original,props,state}=setup();
  const view=render(<HoldingSettingsEditions {...props}/>);
  expect(screen.getByRole('button',{name:'旧版'})).toHaveAttribute('aria-pressed','true');
  const originalMenus=screen.getAllByLabelText('添加算法否决') as HTMLSelectElement[];
  for(const menu of originalMenus)expect(Array.from(menu.options).some(option=>option.value.startsWith('sec_'))).toBe(false);
  change('4.25');
  click('新版');
  await waitFor(()=>expect(threshold().value).toBe('3'),{timeout:5000});
  change('5.25');
  click('旧版');
  expect(threshold().value).toBe('4.25');
  click('新版');
  expect(threshold().value).toBe('5.25');
  fireEvent.click(screen.getByText('管理卖出方案'));
  click('保存全部方案');
  expect(screen.getByText('新版草稿已保存到本机')).toBeInTheDocument();
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.start).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  expect(state.deletePlanTemplate).not.toHaveBeenCalled();
  expect(props.done).not.toHaveBeenCalled();
  expect(JSON.stringify(plan)).toBe(original);
  view.unmount();
  const reopened=render(<HoldingSettingsEditions {...props}/>);
  expect(threshold().value).toBe('3');
  click('新版');
  expect(threshold().value).toBe('5.25');
  reopened.rerender(<HoldingSettingsEditions {...props} state={{...state,account:'bob'}}/>);
  click('新版');
  expect(threshold().value).toBe('3');
},60000);

it('retains the original save path and never creates a draft by switching',async()=>{
  const {props,state}=setup();
  render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText(/新版草稿仅保存在本机/);
  click('旧版');
  change('6.25');
  click('保存全部方案');
  expect(state.setSellPlans).toHaveBeenCalledOnce();
  expect(Object.keys(localStorage).some(key=>key.startsWith('veil:holding:new:'))).toBe(false);
},30000);

it('seeds an editable per-account draft without consuming the earlier local draft or changing a frozen selection', async()=>{
  const {plan, props, state}=setup();
  const previousKey='veil:holding:new:draft:1:"alice"';
  const previous=JSON.stringify({schema:1,plans:[plan]});
  localStorage.setItem(previousKey,previous);
  const seeded=freezeQualityPlan({...plan,id:'saved-long',label:'长趋势组合',
    mirrorTakeProfit:{enabled:true,gainPct:2,sellPct:30},
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:2,
      continuation:defaultAdditionContinuation()}});
  const template={id:'tpl-long',plan:seeded,name:'长趋势组合',savedAt:12,updatedAt:12,newHoldingDefault:true as const};
  state.templateCatalog=[template];
  const before=JSON.stringify(template);
  const view=render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('安检通道',{selector:'button'});
  click('安检通道');
  expect(screen.getByLabelText('长趋势加仓回看根数')).toHaveValue(36);
  fireEvent.change(screen.getByLabelText('加仓最低延续收益风险比'),{target:{value:'0.4'}});
  fireEvent.click(screen.getByRole('button',{name:/保存新版草稿到/}));
  expect(screen.getByText('新版草稿已保存到本机')).toBeInTheDocument();
  const saved=JSON.parse(localStorage.getItem(previousKey+':template:tpl-long')!).plans[0];
  expect(saved.addition.continuation.minRR).toBe(.4);
  expect(planVersionChanges(saved)).toEqual([]);
  expect(localStorage.getItem(previousKey)).toEqual(previous);
  expect(JSON.stringify(template)).toBe(before);
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  click('查看原新版草稿');
  expect(threshold().value).toBe('3');
  click('返回默认模板草稿');
  view.unmount();
  render(<HoldingSettingsEditions {...props}/>);
  click('新版');click('安检通道');
  expect(screen.getByLabelText('加仓最低延续收益风险比')).toHaveValue(.4);
},30000);

it('uses the selected default while the catalog is loading and respects a later tombstone', async()=>{
  const {plan,state,props}=setup();
  state.instantMonitor={settings:{templateId:'fast',version:'instant-template-monitor-v1',plan,name:'长趋势组合',newHoldingDefault:true},
    save:vi.fn(),pendingCloud:false,restoreStatus:'ready'};
  const view=render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  expect(await screen.findByText('长趋势组合',{selector:'strong'})).toBeInTheDocument();
  const tombstone={id:'fast',name:'长趋势组合',deleted:true as const,savedAt:1,updatedAt:2};
  view.rerender(<HoldingSettingsEditions {...props} state={{...state,templateCatalog:[tombstone]}}/>);
  expect(screen.queryByText('长趋势组合',{selector:'strong'})).toBeNull();
  expect(threshold().value).toBe('3');
},30000);
