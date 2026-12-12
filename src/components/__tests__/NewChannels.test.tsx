import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import NewHoldingSettings from '../NewHoldingSettings';
import {editPeriod,setRoundConditions} from '@/lib/fish/newWithdrawalDraft';
import {AfterMirrorRules} from '../NewWithdrawalRules';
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
  click('保存全部方案');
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
