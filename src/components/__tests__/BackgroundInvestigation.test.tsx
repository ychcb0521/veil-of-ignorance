import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { BackgroundInvestigation } from '../BackgroundInvestigation';
import { profiles } from '../BackgroundConfigFields';
import NewHoldingSettings from '../NewHoldingSettings';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '@/lib/fish/qualityStaticDrawdownSell';
import { freezeQualityPlan, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import type { QualityGroup } from '@/lib/fish/quality';
import { BACKGROUND_ALGORITHMS, backgroundChoices, readBackgroundConfig } from '@/lib/fish/backgroundRegistry';
import { inspectionMetricChoices, makeQualityBuyFilter, qualityFilterMenuChoices } from '@/lib/fish/qualityFilters';
import { CBI2_DEF } from '@/lib/deepDig/features';
import { qualityMetricPlan } from '@/lib/fish/quality';

afterEach(()=>{cleanup();localStorage.clear();});
const change=(el:HTMLElement,value:string)=>fireEvent.change(el,{target:{value}});
const input=(label:string,value:string)=>change(screen.getByLabelText(label),value);
it('registers five executable methods alongside existing choices, with closed 5m snapshots for all outputs',()=>{
  const old=qualityFilterMenuChoices([CBI2_DEF]);
  const all=inspectionMetricChoices([CBI2_DEF]);
  expect(old.length).toBeGreaterThan(0);
  expect(all.slice(0,old.length)).toEqual(old);
  expect(new Set(BACKGROUND_ALGORITHMS.map(m=>m.id)).size).toBe(5);
  for(const choice of backgroundChoices){
    const rule=makeQualityBuyFilter(choice.key,'>',1,true,[]);
    const {plan}=qualityMetricPlan(rule.snapshot,rule.metric);
    expect(plan.step).toBe(300000);
    expect(plan.background?.metric).toBe(choice.metric);
  }
});
it('saves a local investigation without changing any running settings and rejects invalid parameters',()=>{
  render(<BackgroundInvestigation expanded/>);
  input('调查名称','插针对照');
  input('调查方法','sec_hawkes_pin_toxicity');
  input('背景调查 调查对象','btcusdt');
  input('背景调查 对照池','ETHUSDT, SOLUSDT ETHUSDT');
  input('背景调查 短核半衰期','0');
  fireEvent.click(screen.getByText('保存调查副本'));
  expect(screen.getByRole('alert')).toHaveTextContent('参数');
  expect(profiles()).toEqual([]);
  input('背景调查 短核半衰期','48');
  fireEvent.click(screen.getByText('保存调查副本'));
  expect(profiles()).toMatchObject([{name:'插针对照',config:{symbol:'BTCUSDT',peers:['ETHUSDT','SOLUSDT'],params:{halfLife:48}}}]);
  input('背景调查 短核半衰期','12');
  const picker=screen.getByLabelText('载入本机调查');
  fireEvent.focus(picker);change(picker,'插针对照');
  expect(screen.getByLabelText('背景调查 短核半衰期')).toHaveValue(48);
});
it.each([['bg_event_count','bg_hawkes_htr'],['bg_up_down_pin_ratio','bg_up_down_pin_ratio'],['bg_up_down_pin_difference','bg_up_down_pin_difference'],
  ['bg_down_pin_count','bg_up_pin_count'],['bg_total_pin_count','bg_down_pin_count'],['bg_up_pin_count','bg_total_pin_count']])('freezes distinct investigation inputs in veto %s and position %s, restores them, and rejects version drift',(vetoMetric,positionMetric)=>{
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'),
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:2}});
  const before=JSON.stringify(plan);
  const save=vi.fn<(next:QualityGroup[])=>void>();
  const view=render(<NewHoldingSettings plans={[plan]} saveDraft={save}/>);
  fireEvent.click(screen.getByText('安检通道'));
  const panel=within(screen.getByTestId('addition-vetoes'));
  const add=panel.getAllByLabelText('添加算法否决')[0];
  change(add,'sec_hawkes_pin_toxicity:'+vetoMetric);
  const defaults:Record<string,number|string>={bg_up_pin_count:5,bg_down_pin_count:18,bg_total_pin_count:11,bg_up_down_pin_ratio:0.55,bg_up_down_pin_difference:'-4'};
  if(vetoMetric in defaults) expect(panel.getByLabelText('算法否决 1 阈值')).toHaveValue(defaults[vetoMetric]);
  const signed=vetoMetric==='bg_up_down_pin_difference';
  if(signed){
    input('算法否决 1 阈值','-');
    expect(panel.getByLabelText('算法否决 1 阈值')).toHaveValue('-');
  }
  change(panel.getByLabelText('算法否决 1 阈值'),signed?'－3':'3');
  change(panel.getByLabelText('算法否决 1 本底窗口'),'576');
  input('加仓条件来源','custom');
  input('加仓条件 特征值','sec_hawkes_pin_toxicity');
  input('加仓条件 指标变量','sec_hawkes_pin_toxicity:'+positionMetric);
  if(positionMetric in defaults){
    expect(screen.getByLabelText('加仓条件 指标门槛')).toHaveValue(defaults[positionMetric]);
    expect(screen.getByLabelText('加仓条件 方向')).toHaveValue(positionMetric==='bg_down_pin_count'?'<':'>');
  }
  if(signed){
    input('加仓条件 指标门槛','-');
    expect(screen.getByLabelText('加仓条件 指标门槛')).toHaveValue('-');
  }
  input('加仓条件 指标门槛',signed?'−2.1':'2.1');
  input('加仓条件 本底窗口','864');
  fireEvent.click(screen.getByText(/保存新版草稿到/));
  expect(save,screen.queryAllByRole('alert').map(x=>x.textContent).join(',')).toHaveBeenCalledOnce();
  expect(JSON.stringify(plan)).toBe(before);
  const saved=save.mock.calls[0][0];
  const frozen=freezeQualityPlan(saved[0]);
  expect(planVersionChanges(frozen)).toEqual([]);
  expect(JSON.stringify(frozen.frozenVersions)).toContain('background-risk-5m-v1');
  const round=frozen.addition!.rounds![0];
  const veto=round.entryVetoes!.find(v=>v.kind==='indicator')!.indicator!;
  expect(veto.metric).toBe(vetoMetric);
  expect(veto.threshold).toBe(signed?-3:3);
  expect(round.condition!.threshold).toBe(signed?-2.1:2.1);
  expect(round.condition!.metric).toBe(positionMetric);
  expect(readBackgroundConfig(veto.snapshot)?.params.baseWindow).toBe(576);
  expect(readBackgroundConfig(round.condition!.snapshot)?.params.baseWindow).toBe(864);
  view.unmount();
  render(<NewHoldingSettings plans={saved} saveDraft={save}/>);
  fireEvent.click(screen.getByText('安检通道'));
  expect(screen.getByLabelText('加仓条件 本底窗口')).toHaveValue(864);
  expect(screen.getByLabelText('加仓条件 指标变量')).toHaveValue('sec_hawkes_pin_toxicity:'+positionMetric);
  expect(screen.getByLabelText('算法否决 1 指标')).toHaveValue('sec_hawkes_pin_toxicity:'+vetoMetric);
  if(positionMetric==='bg_up_pin_count'){
    input('加仓条件 指标变量','sec_hawkes_pin_toxicity:bg_total_pin_count');
    expect(screen.getByLabelText('加仓条件 指标门槛')).toHaveValue(11);
  }
  if(signed){
    expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-3');
    expect(screen.getByLabelText('加仓条件 指标门槛')).toHaveValue('-2.1');
    input('加仓条件 指标变量','sec_hawkes_pin_toxicity:bg_up_down_pin_ratio');
    expect(screen.getByLabelText('加仓条件 指标门槛')).toHaveValue(0.55);
  }
  expect(screen.getByLabelText('算法否决 1 本底窗口')).toHaveValue(576);
  const snapshot=structuredClone(veto.snapshot);
  snapshot.definitionKey=snapshot.definitionKey!.replace('background-risk-5m-v1','background-risk-5m-v0');
  expect(()=>qualityMetricPlan(snapshot,veto.metric)).toThrow(/版本/);
},30000);

it('上插针增加不会默认否决，用户明确设置低于门槛后才能生效',()=>{
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'up'),
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:1}});
  render(<NewHoldingSettings plans={[plan]} saveDraft={vi.fn()}/>);
  fireEvent.click(screen.getByText('安检通道'));
  const panel=within(screen.getByTestId('addition-vetoes'));
  change(panel.getAllByLabelText('添加算法否决')[0],'sec_hawkes_pin_toxicity:bg_up_event_count');
  expect(panel.getByLabelText('算法否决 1 比较方式')).toHaveValue('<');
  expect(panel.getByLabelText('算法否决 1 阈值')).toHaveValue(null);
  expect(panel.getByLabelText('算法否决 1 插针方向')).toHaveValue('long');
  change(panel.getByLabelText('算法否决 1 指标'),'sec_hawkes_pin_toxicity:bg_event_count');
  expect(panel.getByLabelText('算法否决 1 比较方式')).toHaveValue('>=');
},90000);
