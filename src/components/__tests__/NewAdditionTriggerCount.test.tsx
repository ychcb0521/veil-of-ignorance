import {FLOW_SELL_VERSION} from '@/lib/fish/qualityFlow';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {SIGNED_ADX_DEF} from '@/lib/deepDig/features';
import type {QualityGroup} from '@/lib/fish/quality';
import {freezeQualityPlan,planVersionChanges} from '@/lib/fish/qualityPlanVersions';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {STATIC_DRAWDOWN_SELL_CHOICE} from '@/lib/fish/qualityStaticDrawdownSell';
import NewHoldingSettings from '../NewHoldingSettings';

import { L0_DBL5, L0_DRAWDOWN } from '@/lib/fish/qualityVeto';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { LIVE_ENTRY_V2, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';

afterEach(cleanup);

it.each([false,true])('精简全平入口并保留原转弱规则 enabled=%s',enabled=>{
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'),
    ...(enabled?{flowExit:{version:FLOW_SELL_VERSION,cba:true as const}}:{})});
  const save=vi.fn();
  render(<NewHoldingSettings plans={[plan]} saveDraft={save}
    instant={{renderActions:editor=><button onClick={()=>save(editor.build(undefined,plan.id))}>保存设置</button>}}/>);
  for(const action of ['亏损全平','盈利全平']){
    fireEvent.click(screen.getByText(action,{selector:'button'}));
    expect(screen.queryByText('5 分钟转弱卖出 · 未启用')).toBeNull();
    expect(screen.queryByLabelText('启用加仓优先')).toBeNull();
    expect(screen.queryByLabelText('撤出阶段说明')).toBeNull();
    if(enabled)expect(screen.getByLabelText('CBA 转弱卖出')).toBeChecked();
    else expect(screen.queryByLabelText('CBA 转弱卖出')).toBeNull();
  }
  fireEvent.click(screen.getByText('保存设置'));
  const saved=save.mock.calls[0][0][0];
  expect(saved.flowExit).toEqual(plan.flowExit);
  expect(saved.vetoStageMode).toEqual(plan.vetoStageMode);
});

it.each([
  [L0_DRAWDOWN,NATIVE_STOP_TEMPLATE_LINES_VERSION,LIVE_ENTRY_V5,'首仓名义金额','保本线只用于','+2.5%'],
  [L0_DBL5,NATIVE_STOP_TIGHTEST_VERSION,LIVE_ENTRY_V2,'首仓数量','加仓保底价','120 秒'],
] as const)('keeps cooking rules read-only and preserves %s on save',(payoffRiskVersion,nativeStopVersion,liveEntryVersion,...terms)=>{
  const rules={payoffRiskVersion,nativeStopVersion,liveEntryVersion};
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'),...rules});
  const save=vi.fn();
  render(<NewHoldingSettings plans={[plan]} saveDraft={save}
    instant={{renderActions:editor=><button onClick={()=>save(editor.build(undefined,plan.id))}>保存设置</button>}}/>);
  fireEvent.click(screen.getByText('亏损全平',{selector:'button'}));
  for(const label of ['L0 选择','币安实盘止损口径','币安实盘首仓有效期']) expect(screen.queryByLabelText(label)).toBeNull();
  const summary=screen.getByText('内置规则说明');
  const details=summary.closest('details')!;
  expect(details.open).toBe(false);
  fireEvent.click(summary);
  expect(details.open).toBe(true);
  for(const term of terms) expect(details).toHaveTextContent(term);
  fireEvent.click(screen.getByText('保存设置'));
  expect(save.mock.calls[0][0][0]).toMatchObject(rules);
});

it('copies the cooking position trigger count into new rounds and restores separate edits',()=>{
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'),
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:1}});
  const original=JSON.stringify(plan);
  const save=vi.fn<(plans:QualityGroup[])=>void>();
  const button=(text:string)=>fireEvent.click(screen.getByText(text,{selector:'button'}));
  const open=(selected:QualityGroup)=>{
    const view=render(<NewHoldingSettings plans={[selected]} saveDraft={save}
      instant={{renderActions:editor=><button onClick={()=>save(editor.build(undefined,selected.id))}>保存设置</button>}}/>);
    button('加仓');button('安检通道');
    return view;
  };
  const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  const second=()=>fireEvent.click(screen.getByRole('tab',{name:'第 2 次'}));
  const field='加仓条件 触发次数';
  const session=open(plan);
  fireEvent.change(screen.getAllByLabelText('添加算法否决')[0],{target:{value:'adx-v1:ADX'}});
  change('算法否决 1 阈值','50');
  change('算法否决 1 触发次数','5');
  button('加仓触发');
  change('加仓条件来源','custom');
  change('加仓条件 特征值',SIGNED_ADX_DEF.id);
  change('加仓条件 方向','<');
  change('加仓条件 指标门槛','10');
  expect(screen.getByLabelText(field)).toBeVisible();
  expect(screen.getByLabelText(field)).toHaveValue(1);
  change(field,'2');
  fireEvent.click(screen.getByText('方向条件 · 第 1 次加仓'));
  button('＋ 添加方向条件');
  change('加仓方向条件 1 特征值','cda');
  change('加仓方向条件 1 触发次数','6');
  change('最多加仓次数','2');
  second();
  expect(screen.getByLabelText(field)).toHaveValue(2);
  expect(screen.getByLabelText('加仓方向条件 1 触发次数')).toHaveValue(6);
  expect(screen.getByLabelText('算法否决 1 触发次数')).toHaveValue(5);
  change(field,'3');
  button('亏损全平');
  const phases=screen.getByRole('group',{name:'消防操作'});
  expect(within(phases).getAllByRole('button').map(b=>b.textContent)).toEqual(['亏损全平','减仓','加仓','盈利全平']);
  expect(screen.queryByText('第 1 次加仓后',{selector:'button'})).toBeNull();
  expect(screen.getByLabelText('一票次数切换峰值口径')).toBeVisible();
  button('减仓');
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeVisible();
  button('亏损时减仓');
  expect(screen.getByLabelText('支撑线下移时减仓')).toBeVisible();
  expect(screen.queryByTestId('addition-sell')).toBeNull();
  button('盈利全平');
  expect(screen.queryByLabelText('币安实盘止损口径')).toBeNull();
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeVisible();
  button('加仓');
  expect(screen.queryByLabelText('支撑线下移时减仓')).toBeNull();
  expect(screen.queryByLabelText('一票次数切换峰值口径')).toBeNull();
  button('平衡线位置及冗余');
  expect(screen.getByTestId('addition-prerequisites')).not.toBeVisible();
  button('加仓触发');
  fireEvent.click(screen.getByRole('tab',{name:'第 1 次'}));
  const section=within(screen.getByLabelText('通用撤出预案'));
  fireEvent.click(section.getByText('添加条件'));
  fireEvent.click(section.getByText('添加否决条件'));
  fireEvent.click(screen.getByLabelText('第 1 次加仓后 启用持仓否决 1'));
  const exit='第 1 次加仓后 持仓否决 1 ';
  change(exit+'指标','adx-signed-return-v1:ADX_SIGNED_RETURN');
  change(exit+'方向','<');
  change(exit+'阈值','10');
  expect(screen.getByLabelText(exit+'触发次数')).toBeVisible();
  expect(screen.getByLabelText(exit+'触发次数')).toHaveValue(1);
  change(exit+'触发次数','2');
  second();
  fireEvent.click(screen.getByLabelText('第 2 次加仓后改用卖出算法'));
  change('第 2 次加仓后卖出 特征值',SIGNED_ADX_DEF.id);
  change('第 2 次加仓后卖出 指标门槛','10');
  change('第 2 次加仓后卖出 触发次数','7');
  button('保存设置');
  const saved=freezeQualityPlan(save.mock.calls[0][0][0]);
  for(const round of saved.addition!.rounds!) {
    expect(round.condition).toMatchObject({snapshot:{featureId:SIGNED_ADX_DEF.id},direction:'<',threshold:10});
    expect(round.conditions?.[1].triggerCount?.n).toBe(6);
    expect(round.entryVetoes?.find(v=>v.kind==='indicator')?.indicator?.triggerCount?.n).toBe(5);
  }
  expect(saved.sellStages?.[0].rule.triggerCount?.n).toBe(7);
  expect(saved.vetoStages).toMatchObject([{afterAdditions:1,conditions:[{direction:'<',threshold:10,triggerCount:{n:2}}]}]);
  expect(saved.addition?.rounds?.map(round=>round.condition?.triggerCount?.n)).toEqual([2,3]);
  expect(planVersionChanges(saved)).toEqual([]);
  expect(JSON.stringify(plan)).toEqual(original);
  session.unmount();
  open(saved);
  expect(screen.getByLabelText('算法否决 1 触发次数')).toHaveValue(5);
  button('加仓触发');
  expect(screen.getByLabelText('加仓方向条件 1 触发次数')).toHaveValue(6);
  expect(screen.getByLabelText(field)).toHaveValue(2);
  change(field,'4');
  second();
  expect(screen.getByLabelText(field)).toHaveValue(3);
  change(field,'1');
  button('亏损全平');
  button('加仓');
  fireEvent.click(screen.getByRole('tab',{name:'第 1 次'}));
  expect(screen.getByLabelText(exit+'触发次数')).toHaveValue(2);
  second();
  expect(screen.getByLabelText('第 2 次加仓后卖出 触发次数')).toHaveValue(7);
  button('保存设置');
  const updated=save.mock.calls[1][0][0].addition!;
  expect(updated.condition?.triggerCount?.n).toBe(4);
  expect(updated.rounds![0].condition?.triggerCount?.n).toBe(4);
  expect(updated.rounds![1].condition).not.toHaveProperty('triggerCount');
  expect(saved.addition!.rounds!.map(round=>round.condition?.triggerCount?.n)).toEqual([2,3]);
},30000);

it('未启用加仓仍可进入加仓后，不显示通用条件或虚构轮次',()=>{
  const plan=freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'));
  render(<NewHoldingSettings plans={[plan]} saveDraft={vi.fn()} instant={{renderActions:()=>null}}/>);
  fireEvent.click(screen.getByRole('button',{name:'加仓'}));
  expect(screen.getByText(/暂无加仓轮次/)).toBeVisible();
  expect(screen.queryByRole('group',{name:'加仓后轮次'})).toBeNull();
  expect(screen.queryByTestId('addition-sell')).toBeNull();
});

it('按用途展示全平条件，切换入口保留止盈阈值和共用指标',()=>{
  const plan=freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'));
  render(<NewHoldingSettings plans={[plan]} saveDraft={vi.fn()} instant={{renderActions:()=>null}}/>);
  const button=(text:string)=>fireEvent.click(screen.getByText(text,{selector:'button'}));
  const general=within(screen.getByLabelText('通用撤出预案'));
  const add=(name:string)=>{
    fireEvent.click(general.getByText('添加条件'));
    fireEvent.click(general.getByText(name));
  };
  expect(general.queryByText('添加盈亏比止盈')).toBeNull();
  button('盈利全平');
  expect(general.queryByText('添加箱体终止')).toBeNull();
  add('添加盈亏比止盈');
  const threshold=general.getByDisplayValue('5000').getAttribute('aria-label')!;
  fireEvent.change(general.getByLabelText(threshold),{target:{value:'42'}});
  add('添加指标条件');
  const metric=general.getAllByLabelText(/通用 持仓否决 .* 指标$/).at(-1)!.getAttribute('aria-label')!;
  const shared=general.getByLabelText(metric);
  button('亏损全平');
  expect(general.queryByLabelText(threshold)).toBeNull();
  expect(general.getByLabelText(metric)).toBe(shared);
  button('盈利全平');
  expect(general.getByLabelText(threshold)).toHaveValue(42);
});
