import {qualityConditionMet} from '@/lib/fish/qualityVeto';
import {qualityMetricPlan} from '@/lib/fish/quality';
import {evaluateFishProgram} from '@/lib/fish/algorithm';
import {NewWithdrawalRows} from '../NewWithdrawalRows';
import {parseHoldingVetoDraft,holdingVetoDraft} from '@/lib/fish/qualityFilters';
import {DIRECTIONAL_TWO_ADX_DEF} from '@/lib/deepDig/features';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import NewHoldingSettings from '../NewHoldingSettings';
import {editPeriod,setRoundConditions} from '@/lib/fish/newWithdrawalDraft';
import {LEGACY_QUALITY_ENGINE} from '@/lib/fish/qualityLegacyEngine';
import {MIRROR_DEADLINE_KIND} from '@/lib/fish/qualityMirrorDeadline';
import {AfterMirrorRules,PeriodRules} from '../NewWithdrawalRules';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {STATIC_DRAWDOWN_SELL_CHOICE} from '@/lib/fish/qualityStaticDrawdownSell';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import {mirrorHardStopStage} from '@/lib/fish/qualityMirrorHardStopStages';
import type {HoldingVetoDraft} from '@/lib/fish/qualityFilters';
import type {QualityGroup} from '@/lib/fish/quality';

afterEach(cleanup);
function sample() {
  return freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'fire'),
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:2}});
}
const click=(text:string)=>fireEvent.click(screen.getByText(text,{selector:'button'}));
const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});

it('opens fire first, isolates entry controls and saves different after-mirror thresholds per completed addition',()=>{
  const plan=sample(),original=JSON.stringify(plan);
  const saveDraft=vi.fn<(next:QualityGroup[])=>void>();
  const view=render(<NewHoldingSettings plans={[plan]} saveDraft={saveDraft}/>);
  expect(screen.getByText('消防通道')).toHaveAttribute('aria-pressed','true');
  expect(Array.from(view.container.querySelectorAll('h3')).filter(h=>h.textContent?.includes('撤出预案')).map(h=>h.textContent?.slice(2)))
    .toEqual(['通用撤出预案','镜像之前撤出预案','镜像之后撤出预案']);
  expect(screen.queryByTestId('addition-timing')).toBeNull();
  const add=(scope:string,prefix:string,value:string)=>{
    const section=within(screen.getByLabelText(scope));
    fireEvent.click(section.getByText('添加条件'));
    fireEvent.click(section.getByText('添加否决条件'));
    change(prefix+'持仓否决 1 阈值',value);
    fireEvent.click(screen.getByLabelText(prefix+'启用持仓否决 1'));
  };
  add('镜像之前撤出预案','镜像前 ','7');
  add('镜像之后撤出预案','镜像后 未加仓 ','6');
  click('第 1 次加仓后');
  add('镜像之后撤出预案','镜像后 第 1 次加仓后 ','4.5');
  click('第 2 次加仓后');
  add('镜像之后撤出预案','镜像后 第 2 次加仓后 ','2');
  click('安检通道');
  expect(screen.queryByText('镜像之后撤出预案')).toBeNull();
  expect(screen.getByTestId('addition-timing')).toBeVisible();
  expect(screen.getByTestId('addition-vetoes')).toBeVisible();
  expect(screen.queryByTestId('addition-sell')).toBeNull();
  change('最多加仓次数','1');
  click('消防通道');
  expect(screen.queryByText('第 2 次加仓后',{selector:'button'})).toBeNull();
  expect(screen.getByText(/次的镜像后条件已保留/)).toBeVisible();
  click('安检通道');
  change('最多加仓次数','2');
  click('消防通道');
  click('第 1 次加仓后');
  expect(screen.getByLabelText('镜像后 第 1 次加仓后 持仓否决 1 阈值')).toHaveValue(4.5);
  fireEvent.click(screen.getByRole('button',{name:/保存新版草稿到/}));
  expect(saveDraft,screen.queryAllByRole('alert').map(x=>x.textContent).join(',')).toHaveBeenCalledOnce();
  const saved=saveDraft.mock.calls[0][0][0];
  expect(saved.holdingVetoes?.filter(v=>v.enabled).map(v=>[v.mirrorStage?.stage,v.threshold])).toEqual([['before',7],['after',6]]);
  expect(saved.vetoStages?.map(s=>[s.afterAdditions,s.conditions[0].mirrorStage?.stage,s.conditions[0].threshold]))
    .toEqual([[1,'after',4.5],[2,'after',2]]);
  expect(JSON.stringify(plan)).toBe(original);
  view.unmount();
  render(<NewHoldingSettings plans={[saved]} saveDraft={saveDraft}/>);
  click('第 2 次加仓后');
  expect(screen.getByLabelText('镜像后 第 2 次加仓后 持仓否决 1 阈值')).toHaveValue(2);
},90000);

it('does not recast existing unrestricted rows or drop other rounds when clearing a section',()=>{
  const full:HoldingVetoDraft={choice:'static-drawdown',direction:'>=',threshold:'8',enabled:true};
  const after={...full,mirrorStage:mirrorHardStopStage('after')};
  const before={...full,mirrorStage:mirrorHardStopStage('before')};
  const kept=editPeriod([before,after,full],'after',[]);
  expect(kept).toEqual([before,full]);
  expect(kept[1]).toBe(full);
  const stages=setRoundConditions({enabled:false,stages:[],mode:'overlay',peakBasis:'stage'},2,[after]);
  const both=setRoundConditions(stages,1,[full,after]);
  expect(setRoundConditions(both,1,[])).toEqual(stages);
});

it('tracks enabled round limits, including long schedules and unconfigured rounds',()=>{
  const props={rows:[],update:vi.fn(),stages:{enabled:false,mode:'overlay' as const,peakBasis:'stage' as const,stages:[]},
    updateStages:vi.fn(),maxRounds:'12',enabled:false,mirrorEnabled:false};
  const view=render(<AfterMirrorRules {...props}/>);
  expect(screen.getByText('未加仓')).toHaveAttribute('aria-pressed','true');
  expect(screen.queryByLabelText('镜像后累计加仓次数')).toBeNull();
  expect(screen.getByText(/镜像未启用/)).toBeVisible();
  view.rerender(<AfterMirrorRules {...props} enabled/>);
  expect(screen.getByLabelText('镜像后累计加仓次数').children).toHaveLength(13);
  change('镜像后累计加仓次数','12');
  expect(screen.getByLabelText('镜像后累计加仓次数')).toHaveValue('12');
  view.rerender(<AfterMirrorRules {...props} enabled maxRounds="3"/>);
  expect(screen.getByText('第 3 次加仓后')).toHaveAttribute('aria-pressed','true');
  expect(props.updateStages).not.toHaveBeenCalled();
});

it('keeps the two inspection panels on one round and restores both sets of parameters after a save',()=>{
  const plan=sample(),before=JSON.stringify(plan);
  const saveDraft=vi.fn<(next:QualityGroup[])=>void>();
  const view=render(<NewHoldingSettings plans={[plan]} saveDraft={saveDraft}/>);
  click('安检通道');
  const panels=()=>[screen.getByTestId('addition-vetoes'),screen.getByTestId('addition-timing')];
  const select=(n:number)=>fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByText('第 '+n+' 次'));
  const veto='冲高回落·仅ATR 回落ATR倍数',position='箱体支撑冗余';
  const expectRound=(n:number,atr:number,buffer:number)=>{
    for(const panel of panels())expect(within(panel).getByText('第 '+n+' 次加仓')).toBeVisible();
    expect(screen.getByLabelText(veto)).toHaveValue(atr);
    expect(screen.getByLabelText(position)).toHaveValue(buffer);
  };
  const [vetoPanel,positionPanel]=panels();
  expect(Array.from(screen.getByTestId('quality-addition-editor').querySelectorAll(':scope > section'))).toEqual(panels());
  expect(within(vetoPanel).queryByText(/首仓一票否决/)).not.toBeInTheDocument();
  expect(within(positionPanel).getByTestId('addition-prerequisites')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('否决预设 高胜率'));
  change(veto,'3.25');
  change(position,'0.45');
  select(2);
  expect(screen.getByLabelText('启用加仓否决 冲高回落·仅ATR')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('否决预设 高胜率'));
  change(veto,'4.75');
  change(position,'0.85');
  click('消防通道');
  click('安检通道');
  expectRound(2,4.75,0.85);
  select(1);
  expectRound(1,3.25,0.45);
  fireEvent.click(screen.getByText(/保存新版草稿到/));
  expect(saveDraft,screen.queryAllByRole('alert').map(x=>x.textContent).join(',')).toHaveBeenCalledOnce();
  expect(JSON.stringify(plan)).toBe(before);
  const saved=saveDraft.mock.calls[0][0];
  expect(saved[0].addition?.rounds?.map(r=>r.structure?.buffer)).toEqual([0.45,0.85]);
  view.unmount();
  render(<NewHoldingSettings plans={saved} saveDraft={saveDraft}/>);
  click('安检通道');
  expectRound(1,3.25,0.45);
  select(2);
  expectRound(2,4.75,0.85);
  fireEvent.click(screen.getByText('删除第 2 次加仓'));
  expectRound(1,3.25,0.45);
  expect(screen.getByLabelText('最多加仓次数')).toHaveValue(1);
  change('最多加仓次数','12');
  const chooseByMenu=(value:string)=>fireEvent.change(screen.getByLabelText('选择加仓轮次',{selector:'select'}),{target:{value}});
  chooseByMenu('11');
  change(veto,'5.75');
  change(position,'1.25');
  chooseByMenu('0');
  expectRound(1,3.25,0.45);
  chooseByMenu('11');
  expectRound(12,5.75,1.25);
},90000);

it('keeps management out of withdrawal plans and saves sizing only from inspection',()=>{
  const plan=sample(), original=JSON.stringify(plan);
  const saveDraft=vi.fn<(next:QualityGroup[])=>void>();
  render(<NewHoldingSettings plans={[plan]} saveDraft={saveDraft}/>);
  const general=within(screen.getByLabelText('通用撤出预案'));
  expect(screen.queryByLabelText('仓位管理')).toBeNull();
  expect(screen.getByTestId('quality-sell-plans-editor')).not.toBeVisible();
  expect(general.queryByText(/组合算法|镜像限时|镜像减仓后/)).toBeNull();
  expect(general.queryByLabelText('启用镜像平衡减仓策略')).toBeNull();
  expect(general.getAllByText('添加条件')).toHaveLength(1);
  const before=within(screen.getByLabelText('镜像之前撤出预案'));
  expect(before.getAllByText('添加镜像限时终止')).toHaveLength(1);
  expect(before.queryByText('添加盈亏比止盈')).toBeNull();
  fireEvent.click(before.getByLabelText('启用镜像平衡减仓策略'));
  change('镜像平衡减仓涨幅','6');
  change('通用预案轮次','1');
  expect(general.getAllByText('添加条件')).toHaveLength(1);
  expect(general.getByTestId('addition-sell')).toBeVisible();
  click('安检通道');
  change('杠杆（倍）','5');
  change('名义仓位（USDT）','240');
  click('消防通道');
  expect(screen.queryByLabelText('仓位管理')).toBeNull();
  expect(screen.getByLabelText('镜像平衡减仓涨幅')).toHaveValue(6);
  click('安检通道');
  expect(screen.getByLabelText('名义仓位（USDT）')).toHaveValue(240);
  fireEvent.click(screen.getByRole('button',{name:/保存新版草稿到/}));
  expect(saveDraft).toHaveBeenCalledOnce();
  expect(saveDraft.mock.calls[0][0][0]).toMatchObject({
    positionManagement:{leverage:5,notional:240},mirrorTakeProfit:{enabled:true,gainPct:6},
  });
  expect(JSON.stringify(plan)).toBe(original);
},90000);

it('edits exact pre-mirror copies together without losing interleaved stages, versions or thresholds',()=>{
  const before:HoldingVetoDraft={choice:'static-drawdown',direction:'>=',threshold:'5',enabled:true,mirrorStage:mirrorHardStopStage('before')};
  const general={...before,mirrorStage:undefined};
  const timer={...general,choice:MIRROR_DEADLINE_KIND};
  const after={...before,mirrorStage:mirrorHardStopStage('after')};
  const rows=[before,general,timer,after,{...before},{...before,threshold:'7'}];
  const update=vi.fn();
  render(<PeriodRules rows={rows} label="镜像前 " scope="before" update={update}/>);
  expect(screen.getAllByLabelText(/启用持仓否决/)).toHaveLength(3);
  expect(screen.getByText('相同 ×2')).toBeVisible();
  change('镜像前 持仓否决 1 阈值','4');
  expect(update.mock.calls[0][0]).toEqual([{...before,threshold:'4'},general,timer,after,{...before,threshold:'4'},rows[5]]);
  change('镜像前 持仓否决 2 镜像时限（小时）','9');
  expect(update.mock.calls[1][0][2]).toEqual({...timer,threshold:'9'});
  fireEvent.click(screen.getByLabelText('镜像前 删除持仓否决 1'));
  expect(update.mock.calls[2][0]).toEqual([general,timer,after,rows[5]]);
});

it('shows frozen legacy sizing read-only in inspection only',()=>{
  const plan=freezeQualityPlan({...sample(),engine:LEGACY_QUALITY_ENGINE});
  const saveDraft=vi.fn();
  render(<NewHoldingSettings plans={[plan]} saveDraft={saveDraft}/>);
  expect(screen.getByTestId('quality-monitor-legacy')).toBeVisible();
  expect(screen.queryByLabelText('仓位管理')).toBeNull();
  click('安检通道');
  expect(screen.getByLabelText('杠杆（倍）')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('名义仓位（USDT）')).toHaveAttribute('readonly');
  expect(saveDraft).not.toHaveBeenCalled();
},90000);

it('keeps one toggle per inspection rule and restores the same round values after disabling',()=>{
  render(<NewHoldingSettings plans={[sample()]} saveDraft={vi.fn()}/>);
  click('安检通道');
  const panel=within(screen.getByTestId('addition-vetoes'));
  const toggle=()=>panel.getByLabelText('启用加仓否决 长上影线');
  const param='长上影线 ATR倍数';
  const more=panel.getByText(/更多否决条件/);
  expect(toggle().closest('details')).toBe(more.parentElement);
  expect(panel.queryByLabelText(param)).toBeNull();
  fireEvent.click(more);
  fireEvent.click(toggle());
  change(param,'4.25');
  expect(toggle().closest('details')).toBeNull();
  fireEvent.click(toggle());
  expect(panel.queryByLabelText(param)).toBeNull();
  fireEvent.click(toggle());
  expect(panel.getByLabelText(param)).toHaveValue(4.25);
  fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByText('第 2 次'));
  expect(toggle()).not.toBeChecked();
  expect(panel.queryByLabelText(param)).toBeNull();
},30000);

it('消防通道真实草稿保存事件镜像并恢复两因素ADX与参考线，原模板不变',()=>{
  const plan=sample(),original=JSON.stringify(plan);
  const saveDraft=vi.fn<(next:QualityGroup[])=>void>();
  const view=render(<NewHoldingSettings plans={[plan]} saveDraft={saveDraft}/>);
  fireEvent.click(screen.getByRole('radio',{name:'算法 / 指标事件'}));
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  change('镜像定量参考线','dbl5');
  const save=()=>fireEvent.click(screen.getByRole('button',{name:/保存新版草稿到/}));
  save();
  expect(saveDraft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('DBL-5 防守线断裂'));
  click('＋ 添加镜像指标');
  change('镜像指标 1','directional-two-adx-v1');
  change('镜像读数 1','directional-two-adx-v1:avg_DIRECTIONAL_TWO_ADX_2');
  fireEvent.click(screen.getByLabelText('镜像指标 1 周期参数'));
  fireEvent.change(screen.getByLabelText(/镜像指标 1 .* 周期（根）/),{target:{value:'28'}});
  change('镜像指标 1 平滑根数','1');
  change('镜像指标 1 均值窗口（小时）','24');
  change('镜像判断 1','point');
  change('镜像门槛 1','23');
  save();
  expect(saveDraft,screen.queryAllByRole('alert').map(x=>x.textContent).join(',')).toHaveBeenCalledOnce();
  const saved=saveDraft.mock.calls[0][0][0];
  expect(saved.mirrorTakeProfit?.event?.indicators[0]).toMatchObject({snapshot:{featureId:'directional-two-adx-v1'},rule:{threshold:23,downCross:{mode:'point'}}});
  expect(saved.mirrorTakeProfit?.event?.stop).toBe('dbl5');
  expect(JSON.stringify(plan)).toBe(original);
  view.unmount();
  render(<NewHoldingSettings plans={[saved]} saveDraft={saveDraft}/>);
  expect(screen.getByLabelText('镜像定量参考线')).toHaveValue('dbl5');
  expect(screen.getByLabelText('镜像门槛 1')).toHaveValue(23);
  expect(screen.getByLabelText('镜像判断 1')).toHaveValue('point');
  expect(screen.getByLabelText('镜像指标 1 周期参数')).toHaveTextContent('5m · 28 根 · 平滑 1 · 均值 24h');
  expect(saved.snapshot).toEqual(plan.snapshot);
},90000);

it.each(['亏损全平','盈利全平'] as const)('adds one shared 24h net exit from %s',exitView=>{
  const update=vi.fn();
  const view=render(<NewWithdrawalRows compact scope="all" rows={[]} labelPrefix="" update={update} exitView={exitView}/>);
  fireEvent.click(screen.getByText('添加条件'));
  fireEvent.click(screen.getByText('双因素 ADX · 24h 净累计 < 0'));
  const rules=parseHoldingVetoDraft(update.mock.calls[0][0],[DIRECTIONAL_TWO_ADX_DEF]);
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatchObject({enabled:true,kind:'indicator',metric:'STRENGTH',direction:'<',threshold:0,snapshot:{interval:'5m'}});
  expect(rules[0].mirrorStage).toBeUndefined();
  const {direction,threshold,snapshot,metric}=rules[0];
  const {plan}=qualityMetricPlan(snapshot!,metric);
  expect(plan.strength).toMatchObject({ranked:false,hours:24,mode:'net',source:{step:300000}});
  expect(qualityConditionMet(0,direction,threshold)).toBe(false);
  for(const sign of [-1,1]){
    const bars=Array.from({length:plan.warm+300},(_,i)=>{
      const close=10000+sign*i+Math.sin(i)*2;
      return {openTime:i*300000,open:close,high:close+1,low:close-1,close,volume:10+i%7,quoteVolume:close*(10+i%7),takerBuyVolume:null};
    });
    const v=evaluateFishProgram(bars,plan).value.at(-1)!;
    expect(Math.sign(v)).toBe(sign);
    expect(qualityConditionMet(v,direction,threshold)).toBe(sign<0);
  }
  const rows=holdingVetoDraft(JSON.parse(JSON.stringify(rules)));
  expect(rows[0].time?.strength).toMatchObject({metric:'DIRECTIONAL_TWO_ADX',hours:'24',mode:'net',source:{formula:DIRECTIONAL_TWO_ADX_DEF.formula}});
  expect(parseHoldingVetoDraft(rows,[DIRECTIONAL_TWO_ADX_DEF])).toEqual(rules);
  view.rerender(<NewWithdrawalRows compact scope="all" rows={rows} labelPrefix="" update={update} exitView={exitView==='亏损全平'?'盈利全平':'亏损全平'}/>);
  expect(screen.queryByText('双因素 ADX · 24h 净累计 < 0')).toBeNull();
  expect(screen.getByRole('checkbox')).toBeChecked();
});
