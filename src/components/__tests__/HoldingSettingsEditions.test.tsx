import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {HoldingSettingsEditions} from '../HoldingSettingsEditions';
import {newQualityStudy} from '@/lib/fish/quality';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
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
