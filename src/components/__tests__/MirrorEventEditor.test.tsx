import {MirrorEventEditor,eventDraft,parseEvent} from '../MirrorEventEditor';
import {DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF,evaluateOnBars} from '@/lib/deepDig/features';
import {qualityMetricPlan,evaluateQualitySample,qualityResultKey,type QualitySample} from '@/lib/fish/quality';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {freezeQualityPlan,planVersionChanges} from '@/lib/fish/qualityPlanVersions';
import type {FishReconstructionLoader} from '@/lib/fish/reconstruction';
import {additionMetricTime} from '@/lib/fish/qualityAdditionMetric';
import {useState} from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {FishQualityMirrorEditor,mirrorDraft,parseMirrorDraft,type MirrorDraft} from '../FishQualityMirrorEditor';
import {NewMirrorTrigger} from '../NewMirrorTrigger';
import {DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF} from '@/lib/deepDig/features';
import {EVENT_MIRROR_MODE,validateQualityMirror} from '@/lib/fish/qualityMirror';
import {TooltipProvider} from '../ui/tooltip';
import {qualityFilterMenuChoices} from '@/lib/fish/qualityFilters';

vi.mock('@/hooks/useFeatureDefinitions',()=>({useFeatureDefinitions:()=>[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF]}));
afterEach(cleanup);
it.each([NewMirrorTrigger,FishQualityMirrorEditor])('镜像事件可编辑、恢复，固定卖出比例隐藏',Editor=>{
 let current:MirrorDraft;
 function Test(){
   const [draft,setDraft]=useState<MirrorDraft>({enabled:true,gainPct:'5',sellPct:'50'});
   current=draft;
   return <TooltipProvider><Editor draft={draft} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></TooltipProvider>;
 }
 render(<Test/>);
 const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
 fireEvent.click(screen.getByRole('radio',{name:'算法 / 指标事件'}));
 expect(screen.queryByLabelText('镜像平衡减仓卖出百分比')).toBeNull();
 fireEvent.click(screen.getByText('＋ 添加镜像指标'));
 fireEvent.click(screen.getByText('DBL-5 防守线断裂'));
 change('镜像定量参考线','higher');
 const defs=[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF];
 const avg=qualityFilterMenuChoices(defs).find(c=>c.metric==='avg_DIRECTIONAL_TWO_ADX_2')!;
 expect(avg).toBeDefined();
 change('镜像读数 1',avg.key);
 change('镜像判断 1','range');change('镜像起点 1','60');change('镜像门槛 1','35');
 const saved=parseMirrorDraft(current!,defs);
 expect(saved.event).toMatchObject({stop:'higher',indicators:[{rule:{metric:avg.metric,threshold:35,downCross:{mode:'range',start:60}}}]});
 expect(()=>validateQualityMirror(saved)).not.toThrow();
 expect(parseMirrorDraft(mirrorDraft(saved),[])).toEqual(saved);
 change('镜像判断 1','duration-down');change('镜像门槛 1','0');change('镜像指标 1 持续时间','1');
 const timed=parseMirrorDraft(current!,defs);
 expect(timed.event?.indicators[0].rule).toMatchObject({direction:'<',threshold:0,downCross:{mode:'duration-down',hours:1}});
 expect(()=>validateQualityMirror(timed)).not.toThrow();
 expect(parseMirrorDraft(mirrorDraft(timed),[])).toEqual(timed);
 fireEvent.click(screen.getByRole('radio',{name:'固定涨幅'}));
 expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(50);
});

it.each([NewMirrorTrigger,FishQualityMirrorEditor])('未勾选也展示全部触发方式，预选事件须显式勾选才启用',Editor=>{
 let current:MirrorDraft;
 function Test(){
   const [draft,setDraft]=useState<MirrorDraft>({enabled:false,gainPct:'7',sellPct:'35'});
   current=draft;
   return <TooltipProvider><Editor draft={draft} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></TooltipProvider>;
 }
 render(<Test/>);
 const enable=screen.getByLabelText('启用镜像平衡减仓策略');
 for(const name of ['固定涨幅','DBL-5 反推触发价','算法 / 指标事件'])expect(screen.getByRole('radio',{name})).toBeVisible();
 fireEvent.click(screen.getByRole('radio',{name:'算法 / 指标事件'}));
 expect(screen.getByRole('radio',{name:'算法 / 指标事件'})).toBeChecked();
 expect(enable).not.toBeChecked();
 expect(screen.queryByLabelText('镜像定量参考线')).toBeNull();
 expect(parseMirrorDraft(current!)).toEqual({enabled:false,gainPct:7,sellPct:35});
 fireEvent.click(enable);
 expect(screen.getByLabelText('镜像定量参考线')).toBeEnabled();
 expect(parseMirrorDraft(current!)).toMatchObject({enabled:true,mode:EVENT_MIRROR_MODE});
 fireEvent.click(screen.getByRole('radio',{name:'固定涨幅'}));
 expect(screen.getByLabelText('镜像平衡减仓涨幅')).toHaveValue(7);
 expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(35);
});
it.each([NewMirrorTrigger,FishQualityMirrorEditor])('只读副本能看见事件选项，不能切换或启用',Editor=>{
 const setDraft=vi.fn();
 render(<TooltipProvider><fieldset disabled><Editor draft={{enabled:false,gainPct:'5',sellPct:'50'}} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></fieldset></TooltipProvider>);
 const event=screen.getByRole('radio',{name:'算法 / 指标事件'});
 expect(event).toBeVisible();expect(event).toBeDisabled();
 expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeDisabled();
 expect(setDraft).not.toHaveBeenCalled();
});

it.each([NewMirrorTrigger,FishQualityMirrorEditor])('镜像各行使用主卖出的周期、平滑、均值编辑器，保存后可独立还原',Editor=>{
 let current:MirrorDraft;
 const defs=[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF],original=JSON.stringify(defs);
 function Test({initial}:{initial:MirrorDraft}){
   const [draft,setDraft]=useState(initial);
   current=draft;
   return <TooltipProvider><Editor draft={draft} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></TooltipProvider>;
 }
 const page=render(<Test initial={{enabled:true,gainPct:'5',sellPct:'50'}}/>);
 const change=(label:string|RegExp,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
 fireEvent.click(screen.getByRole('radio',{name:'算法 / 指标事件'}));
 fireEvent.click(screen.getByText('DBL-5 防守线断裂'));
 for(const i of [1,2]){
   fireEvent.click(screen.getByText('＋ 添加镜像指标'));
   change('镜像门槛 '+i,'5');
   change('镜像读数 '+i,'directional-two-adx-v1:avg_DIRECTIONAL_TWO_ADX'+(i===1?'_2':''));
   fireEvent.click(screen.getByLabelText('镜像指标 '+i+' 周期参数'));
 }
 change('镜像判断 1','point');
 change(/镜像指标 1 .* 周期（根）/,'28');change('镜像指标 1 平滑根数','1');change('镜像指标 1 均值窗口（小时）','24');
 change('镜像指标 2 K 线周期','15m');change('镜像指标 2 平滑根数','7');change('镜像指标 2 均值窗口（小时）','6');
 const saved=parseMirrorDraft(current!,defs), [a,b]=saved.event!.indicators;
 expect(a.rule).toMatchObject({threshold:5,downCross:{mode:'point'}});
 expect(additionMetricTime(a.snapshot)).toEqual({adxBars:'28',smoothBars:'1',window:'24'});
 expect(additionMetricTime(b.snapshot)).toEqual({interval:'15m',smoothBars:'7',window:'6'});
 expect(parseMirrorDraft(mirrorDraft(saved),[])).toEqual(saved);
 page.unmount();
 render(<Test initial={mirrorDraft(saved)}/>);
 expect(screen.getByLabelText('镜像指标 1 周期参数')).toHaveTextContent('5m · 28 根 · 平滑 1 · 均值 24h');
 expect(screen.getByLabelText('镜像指标 2 周期参数')).toHaveTextContent('15m · 14 根 · 平滑 7 · 均值 6h');
 change('镜像指标 1 平滑根数','0');
 expect(()=>parseMirrorDraft(current!,defs)).toThrow(/平滑根数/);
 expect(JSON.stringify(defs)).toBe(original);
});

it('平滑跟随与显式相同值独立保存，后续修改周期只带动跟随项',()=>{
 const def=DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF,choice=def.id+':'+def.chartCore;
 const event=parseEvent({...eventDraft(),breakGuard:false,rows:[
   {choice,direction:'<',threshold:'1',time:{adxBars:'18'}},
   {choice,direction:'<',threshold:'1',time:{adxBars:'18',smoothBars:'18'}},
 ]},[def]);
 const restored=eventDraft(event);
 restored.rows.forEach(r=>{r.time={...r.time,adxBars:'21'};});
 const [follow,fixed]=parseEvent(restored,[]).indicators;
 expect(additionMetricTime(follow.snapshot)).toEqual({adxBars:'21'});
 expect(additionMetricTime(fixed.snapshot)).toEqual({adxBars:'21',smoothBars:'18'});
 expect(JSON.parse(follow.snapshot.definitionKey!)[0]).toContain('Q, 21)');
 expect(JSON.parse(fixed.snapshot.definitionKey!)[0]).toContain('Q, 21, 18)');
});
it.each(['DIRECTIONAL_TWO_ADX','avg_DIRECTIONAL_TWO_ADX','avg_DIRECTIONAL_TWO_ADX_2'])('镜像 %s 真实读数使用自身参数，改变门槛前后独立触发，不污染同指标主卖出',async metric=>{
 const defs=[DIRECTIONAL_TWO_ADX_DEF],choice='directional-two-adx-v1:'+metric;
 const main=makeQualitySellPlan(choice,'<',-101,defs);
 const row={choice,direction:'>' as const,threshold:'-101'};
 const make=(time?:{adxBars:string;smoothBars:string;window?:string})=>freezeQualityPlan({...main,
   holdingVetoes:[{id:'s',label:'静态回撤',kind:'static-drawdown',direction:'>=',threshold:5,enabled:true}],
   mirrorTakeProfit:{enabled:true,mode:EVENT_MIRROR_MODE,sellPct:0,gainPct:0,
     event:parseEvent({...eventDraft(),breakGuard:false,rows:[{...row,time}]},defs)}});
 const original=make(),frozen=JSON.stringify(original);
 const tuned=make({adxBars:'28',smoothBars:'1',...(metric.startsWith('avg_')?{window:'24'}:{})});
 expect(planVersionChanges(tuned)).toEqual([]);
 expect(tuned.snapshot).toEqual(main.snapshot);
 const {snapshot}=tuned.mirrorTakeProfit!.event!.indicators[0];
 const {plan}=qualityMetricPlan(snapshot,metric);
 const M=60000,T=Date.UTC(2026,11,21);
 const sample:QualitySample={id:'test',enteredAt:T,basis:'capture',importedAt:T,groups:[],source:{id:'s',symbol:'AAAUSDT',timeMs:T,timeLabel:'',fallbackZone:''}};
 const bar=(t:number,step:number)=>{
   const i=(t-T)/(5*M),price=i<0?100+Math.cos(i/8)*3+Math.sin(i*1.7):i<1?100:110;
   return {openTime:t,open:price,high:price+1,low:price-1,close:price,volume:(i<0?5+Math.sin(i):1)*step/M,takerBuyVolume:null};
 };
 const load:FishReconstructionLoader=async(_row,from,end,p)=>Array.from({length:(end-from)/p.step},(_,i)=>bar(from+i*p.step,p.step));
 const bars=await load(sample.source,T-plan.warm*plan.step,T+plan.step,plan,new AbortController().signal);
 const series=evaluateOnBars([...bars],plan.compiled,plan.def).vars.get(plan.averageName)!;
 const expected=typeof series==='number'?series:series[bars.length-1];
 const run=(group:typeof tuned,minutes:number)=>evaluateQualitySample(sample,group,0,T+minutes*M,load,new AbortController().signal);
 const checkpoint=await run(tuned,5),old=await run(original,5);
 const changed=checkpoint.mirrorObservation?.rows[0].value;
 expect(changed,checkpoint.reason).toBeCloseTo(expected,9);
 expect(old.mirrorObservation?.rows[0].value).not.toBeCloseTo(expected,5);
 expect(qualityResultKey(sample,tuned,0)).not.toEqual(qualityResultKey(sample,original,0));
 const split=(expected+old.mirrorObservation!.rows[0].value!)/2;
 const withSplit=(group:typeof tuned)=>{
   const copy=structuredClone(group);
   const row=copy.mirrorTakeProfit!.event!.indicators[0];
   const direction=expected>split?'>' as const:'<' as const;
   row.rule={...row.rule,threshold:split,direction};row.snapshot={...row.snapshot,threshold:split,direction};
   return freezeQualityPlan(copy);
 };
 const filled=await run(withSplit(tuned),6),control=await run(withSplit(original),6);
 expect(filled.mirrorFill,filled.reason).toMatchObject({at:T+5*M,price:110});
 expect(control.status).toBe('open');expect(control.mirrorFill).toBeUndefined();
 const settings=structuredClone(tuned);
 settings.mirrorTakeProfit!.event!.indicators[0].rule.threshold=expected+1;
 expect(planVersionChanges(settings)).not.toEqual([]);
 const blocked=await run(freezeQualityPlan(settings),6);
 expect(blocked.status).toBe('open');expect(blocked.mirrorFill).toBeUndefined();
 expect(JSON.stringify(original)).toBe(frozen);
});

it('镜像减仓展示两条冻结的原值算法，编辑共用门槛只更新盈利分支',()=>{
 const initial=parseEvent({...eventDraft(),schemeI:{loss:'2',profit:'-4',rank:'95'}},[]);
 let draft=eventDraft(initial);
 function Form(){
   const [value,set]=useState(draft);
   return <MirrorEventEditor view="profit" draft={value} update={next=>{draft=next;set(next);}}/>;
 }
 render(<Form/>);
 expect(screen.getByText('带方向的两因素ADX')).toBeVisible();
 expect(screen.getByText('带方向的两因素ADX-自制')).toBeVisible();
 expect(screen.getByText('14 · 平滑 3 · 价格权重 10 · 量权重 0.1')).toBeVisible();
 expect(screen.getByText('15m 原值 · 任一下穿')).toBeVisible();
 const input=screen.getByLabelText('I 方案盈利下穿');
 expect(input).toHaveValue(-4);
 fireEvent.click(screen.getByLabelText('镜像前触发说明'));
 expect(screen.getByText(/前值 ≥ -4，当前值 < -4/)).toBeVisible();
 fireEvent.change(input,{target:{value:'-6'}});
 expect(screen.getByText(/前值 ≥ -6，当前值 < -6/)).toBeVisible();
 const edited=parseEvent(draft,[]);
 expect(edited.indicators.map(i=>i.rule.threshold)).toEqual([2,2,-6,-6,95]);
 expect(edited.indicators.map(i=>i.snapshot.definitionKey)).toEqual(initial.indicators.map(i=>i.snapshot.definitionKey));
});
