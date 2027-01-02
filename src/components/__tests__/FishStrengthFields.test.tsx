import {expect,it} from 'vitest';
import {useState} from 'react';
import {fireEvent,render,screen} from '@testing-library/react';
import {strengthDefinition,readStrength} from '@/lib/fish/strengthDefinition';
import {type AdditionMetricTime,withFishDefinitionTime} from '@/lib/fish/qualityAdditionMetric';
import {FishMetricTimeFields} from '../FishMetricTimeFields';

it('独立编辑累积源指标参数、方向、累计窗口及对比时间',()=>{
  let current: AdditionMetricTime={};
  function Fields() {
    const [time,set]=useState<AdditionMetricTime>({});
    return <FishMetricTimeFields label="测试" definition={strengthDefinition} metric="STRENGTH_CHANGE"
      time={time} onChange={next=>{current=next;set(next);}}/>;
  }
  render(<Fields/>);
  const field=(label:string)=>screen.getByLabelText('测试 '+label);
  const change=(label:string,value:string)=>fireEvent.change(field(label),{target:{value}});
  expect(field('累积时长（小时）')).toHaveValue(24);
  change('累积读数','avg_DIRECTIONAL_TWO_ADX_2');
  change('累积时长（小时）','12');
  change('排名对比（小时前）','3');
  change('累积方式','positive');
  change('源指标 K 线周期','15m');
  change('源指标 平滑根数','7');
  const applied=readStrength(withFishDefinitionTime(strengthDefinition,'STRENGTH_CHANGE',current))!;
  expect(applied).toMatchObject({hours:12,mode:'positive',compareHours:3,source:{interval:'15m'},metric:'avg_DIRECTIONAL_TWO_ADX_2'});
  expect(applied.source.formula).toContain('BASE_VOLUME, 14, 7)');
  change('累积指标','two-adx-return-v1');
  expect(field('累积读数')).toHaveValue('TWO_ADX_RETURN');
  expect(field('累积时长（小时）')).toHaveValue(12);
  expect(field('源指标 平滑根数')).toHaveValue(null);
  change('累积指标','bss');
  expect(field('累积读数')).toHaveValue('BSS');
  change('累积方式','positiveRatio');
  expect(readStrength(withFishDefinitionTime(strengthDefinition,'STRENGTH_CHANGE',current)))
    .toMatchObject({source:{id:'bss'},metric:'BSS',mode:'positiveRatio',hours:12,compareHours:3});
});

import {FishAlgorithmCard,type FishCard} from '../FishAlgorithmCard';
import {MirrorEventEditor,eventDraft,parseEvent} from '../MirrorEventEditor';
import {qualityDefinition} from '@/lib/fish/quality';
import {DIRECTIONAL_TWO_ADX_DEF} from '@/lib/deepDig/features';
import {STRENGTH_ID} from '@/lib/fish/strengthDefinition';
import {afterEach,vi} from 'vitest';
import {cleanup} from '@testing-library/react';
afterEach(cleanup);
import {compileFishPreference} from '@/lib/fish/scanPlan';
it('折叠角色卡直接配置排名，可组合、取消、恢复，完全不需要累积值阈值',()=>{
  let saved:FishCard;
  function Card(){
    const [card,set]=useState<FishCard>({id:'4',featureId:DIRECTIONAL_TWO_ADX_DEF.id,enabled:true,
      pref:{statistic:'DIRECTIONAL_TWO_ADX',direction:'>',threshold:'0',constraints:[]}});
    saved=card;
    return <FishAlgorithmCard card={card} binding={<span>第3步</span>} index={4} locked={false}
      defs={[DIRECTIONAL_TWO_ADX_DEF,strengthDefinition]} onChange={set} onDelete={()=>{}}/>;
  }
  render(<Card/>);
  const field=(n:string)=>screen.getByLabelText('算法 4 '+n);
  const plan=()=>compileFishPreference(strengthDefinition,JSON.parse(JSON.stringify(saved.pref)));
  fireEvent.change(field('特征值'),{target:{value:'strength-ranking-v1'}});
  expect(field('累积时长（小时）')).toBeVisible();
  expect(screen.queryByLabelText('算法 4 统计量')).toBeNull();
  expect(plan().settings.range).toEqual({min:95});
  fireEvent.click(field('启用绝对排名'));
  fireEvent.click(field('启用排名变化'));
  fireEvent.change(field('排名对比（小时前）'),{target:{value:'3'}});
  expect(plan().strength?.lag).toBe(36);
  expect(plan().texts).toHaveLength(2);
  fireEvent.click(field('启用排名百分位'));
  expect(plan().settings.range).toEqual({max:30});
  fireEvent.click(field('启用绝对排名'));
  expect(plan().settings.range).toEqual({min:20});
  fireEvent.click(field('启用排名变化'));
  expect(()=>plan()).toThrow(/至少启用/);
});

it('捕捞卡切换到全市场排名变化后保留累积时间，且对比时间可以独立编辑',()=>{
  function Card() {
    const [card,update]=useState<FishCard>({id:'a',featureId:DIRECTIONAL_TWO_ADX_DEF.id,enabled:true,
      pref:{statistic:'DIRECTIONAL_TWO_ADX',direction:'>',threshold:'0',constraints:[]}});
    return <FishAlgorithmCard card={card} defs={[DIRECTIONAL_TWO_ADX_DEF,strengthDefinition]} index={1}
      locked={false} onChange={update} onDelete={vi.fn()}/>;
  }
  render(<Card/>);
  const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
  set('捕捞算法',STRENGTH_ID);
  set('捕捞算法 累积时长（小时）','12');
  set('捕捞统计量','STRENGTH_PERCENTILE');
  expect(screen.getByDisplayValue('95')).toBeVisible();
  set('捕捞统计量','STRENGTH_CHANGE');
  set('捕捞算法 排名对比（小时前）','1');
  expect(screen.getByLabelText('捕捞算法 累积时长（小时）')).toHaveValue(12);
  expect(screen.getByLabelText('捕捞算法 排名对比（小时前）')).toHaveValue(1);
});
it('镜像编辑器三个同指标窗口分别保存，重开保留各自参数',()=>{
  let current=eventDraft();
  current.breakGuard=false;
  function Panel() {
    const [d,set]=useState(current);
    return <MirrorEventEditor draft={d} update={next=>{current=next;set(next);}}/>;
  }
  const panel=render(<Panel/>);
  const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
  const windows=[6,12,24];
  for (const [index,hours] of windows.entries()) {
    const i=index+1;
    fireEvent.click(screen.getByText('＋ 添加镜像指标'));
    set('镜像指标 '+i,STRENGTH_ID);
    set('镜像读数 '+i,STRENGTH_ID+':STRENGTH_PERCENTILE');
    set('镜像门槛 '+i,'95');
    set('镜像指标 '+i+' 累积时长（小时）',String(hours));
  }
  const saved=parseEvent(current,[]);
  expect(saved.indicators.map(x=>readStrength(qualityDefinition(x.snapshot))!.hours)).toEqual(windows);
  panel.unmount();
  current=eventDraft(JSON.parse(JSON.stringify(saved)));
  render(<Panel/>);
  windows.forEach((h,i)=>expect(screen.getByLabelText('镜像指标 '+(i+1)+' 累积时长（小时）')).toHaveValue(h));
  expect(parseEvent(current,[])).toEqual(saved);
});

import {classifyFishProgram,compileFishProgram,evaluateFishProgram} from '@/lib/fish/algorithm';
import {makeStrengthDefinition} from '@/lib/fish/strengthDefinition';
import {FishProcessDetail} from '../FishProcess';
it('捕捞过程显示同一时刻的强度、名次、总数、百分位和变动幅度',()=>{
  const def=makeStrengthDefinition({...readStrength(strengthDefinition)!,
    source:{...strengthDefinition,id:'test-value',formula:'VALUE = C',interval:'5m'},metric:'VALUE',hours:1,compareHours:.25});
  const plan=compileFishProgram(def,{statistic:'STRENGTH_CHANGE',direction:'>',threshold:1,constraints:[]});
  const bars=Array.from({length:plan.N},(_,i)=>{
    const rank=i===plan.N-1?1:3;
    return {openTime:i*plan.step,open:12,high:12,low:12,close:12,volume:1,quoteVolume:12,takerBuyVolume:null,
      strengthRank:{key:plan.strength!.key,rank,total:3,percentile:100*(4-rank)/3,value:12}};
  });
  const out=classifyFishProgram('TESTUSDT',bars,evaluateFishProgram(bars,plan),plan.N*plan.step,plan);
  expect(out.signal?.fish?.strengthEvidence?.[0]).toMatchObject({rank:1,total:3,percentile:100,previousRank:3,change:2});
  render(<FishProcessDetail signal={out.signal!}/>);
  expect(screen.getByTestId('fish-process-detail')).toHaveTextContent('上升 2 名');
});

import {NET_ROLLING_DEFS} from '@/lib/deepDig/features';
it.each(NET_ROLLING_DEFS)('$id 下拉选用后可独立配置累积与滚动窗口',def=>{
  let saved:FishCard;
  function Card(){
    const [card,set]=useState<FishCard>({id:'4',featureId:DIRECTIONAL_TWO_ADX_DEF.id,enabled:true,
      pref:{statistic:'DIRECTIONAL_TWO_ADX',direction:'>',threshold:'0',constraints:[]}});
    saved=card;
    return <FishAlgorithmCard card={card} index={4} locked={false}
      defs={[DIRECTIONAL_TWO_ADX_DEF,...NET_ROLLING_DEFS]} onChange={set} onDelete={()=>{}}/>;
  }
  render(<Card/>);
  const change=(key:string,value:string)=>fireEvent.change(screen.getByLabelText('算法 4 '+key),{target:{value}});
  change('特征值',def.id);
  change('累积时长（小时）','6');
  change('滚动时长（小时）','8');
  const plan=compileFishPreference(def,JSON.parse(JSON.stringify(saved!.pref)));
  expect(plan.def).toMatchObject({halfLifeHours:6,avgHours:8});
  expect(plan.settings.threshold).toBe(def.id==='net-drawdown-v1'?55:95);
});
