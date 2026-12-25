import {it,expect,vi,afterEach} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {useState} from 'react';
import {eventDraft,parseEvent,MirrorEventEditor} from '../MirrorEventEditor';
import {EVENT_MIRROR_MODE,validateQualityMirror} from '@/lib/fish/qualityMirror';
import {eventReader} from '@/lib/fish/qualityMirrorEvent';
import {qualityMetricPlan} from '@/lib/fish/quality';
import type {TradeSignal} from '@/lib/signalLibrary';
import type {ResearchBar} from '@/lib/deepRsa/window';
vi.mock('@/hooks/useFeatureDefinitions',()=>({useFeatureDefinitions:()=>[]}));
afterEach(cleanup);
const create=()=>parseEvent({...eventDraft(),schemeI:{loss:'5',profit:'-5',rank:'95'}},[]);
const entry=Date.UTC(2026,3,1),step=900000;
const options={entry,since:entry,row:{symbol:'ARBUSDT',exchange:'binance'} as TradeSignal,load:vi.fn(),signal:new AbortController().signal,
 vetoes:[{enabled:true,id:'static',label:'静态',kind:'static-drawdown' as const,direction:'>=' as const,threshold:5}]};
const minute=(openTime:number,open:number)=>({openTime,open,high:open,low:open,close:open,volume:1,quoteVolume:open,takerBuyVolume:null} as ResearchBar);
it('烹小鲜可选择并编辑 I，冻结重读后 5 项可执行，错序拒绝',()=>{
 let saved=eventDraft();
 function View(){const [d,set]=useState(saved);saved=d;return <MirrorEventEditor draft={d} update={set}/>;}
 render(<View/>);
 fireEvent.click(screen.getByLabelText(/I 方案/));
 expect(parseEvent(saved,[])).toEqual(create());
 fireEvent.change(screen.getByLabelText('I 方案盈利下穿'),{target:{value:'-8'}});
 const e=parseEvent(saved,[]);
 expect(e.indicators.map(x=>x.rule.threshold)).toEqual([5,5,-8,-8,95]);
 const restored=eventDraft(JSON.parse(JSON.stringify(e)));
 expect(parseEvent(restored,[])).toEqual(e);
 expect(restored.rows).toEqual([]);
 const edited=parseEvent({...restored,schemeI:{...restored.schemeI!,rank:'96'}},[]);
 expect(edited.indicators[4].rule.threshold).toBe(96);
 expect(edited.indicators.map(i=>i.snapshot.definitionKey)).toEqual(e.indicators.map(i=>i.snapshot.definitionKey));
 const plans=e.indicators.map(x=>qualityMetricPlan(x.snapshot,x.rule.metric).plan);
 expect(plans.map(p=>p.step)).toEqual([step,step,step,step,step/3]);
 expect(plans[4].strength).toMatchObject({hours:12,mode:'net',ranked:true,source:{settings:{statistic:'DIRECTIONAL_TWO_ADX'}}});
 const check=()=>validateQualityMirror({enabled:true,mode:EVENT_MIRROR_MODE,event:e,gainPct:0,sellPct:0});
 expect(check).not.toThrow();
 e.indicators.reverse();expect(check).toThrow();
});
it('ARB 亏损掉榜，STO 盈利掉榜，平价和断档不触发',async()=>{
 for(const [open,cost,yes] of [[1.7567,1.7609,true],[.24951,.21284,false],[1,1,false]] as const){
   const r=eventReader(create(),undefined,options);
   r.observe(4,entry,95,step/3);r.observe(4,entry+step/3,94.99,step/3);
   expect(!!await r.fill(minute(entry+step/3,open),cost)).toBe(yes);
 }
 const r=eventReader(create(),undefined,options);
 r.observe(4,entry,96,step/3);r.observe(4,entry+2*step/3,94,step/3);
 expect(await r.fill(minute(entry+2*step/3,99),100)).toBeUndefined();
});
it('跨段只按对应价区下穿，首根开盘必须晚于入场，双命中只做一次',async()=>{
 for(const [i,threshold,open,kind] of [[0,5,100,'exit'],[1,5,99,'exit'],[2,-5,105,'trim'],[3,-5,105,'trim'],[0,5,105,'none'],[3,-5,99,'none']] as const){
  const r=eventReader(create(),undefined,options);
  r.observe(i,entry,threshold,step);r.observe(i,entry+step,threshold-1,step);
  expect(await r.fill(minute(entry+step,open),100)).toBeUndefined();
  r.observe(i,entry+2*step,threshold,step);
  const next=eventReader(create(),JSON.parse(JSON.stringify(r.snapshot())),options);
  next.observe(i,entry+3*step,threshold-1,step);
  const result=await next.fill(minute(entry+3*step,open),100);
  if(kind==='none')expect(result).toBeUndefined();
  if(kind==='exit')expect(result).toMatchObject({exit:{fillPrice:open}});
  if(kind==='trim')expect(result).toMatchObject({fraction:expect.closeTo(.015/.065,12)});
 }
});
import {findQualityIntrabarExit} from '@/lib/fish/qualityIntrabar';
import type {FishReconstructionLoader} from '@/lib/fish/reconstruction';
it('5m 入场所在根掉榜、跳空优先、缺排名和镜像后保持原保护',async()=>{
 const event=create(),rank=event.indicators[4],m=step/3;
 const condition={...qualityMetricPlan(rank.snapshot,rank.rule.metric),rule:rank.rule,eventIndex:4,closeOnly:true};
 async function run(open:number,missing=false,done=false){
  const load:FishReconstructionLoader=async(_row,from,cut,p)=>Array.from({length:(cut-from)/p.step},(_,i)=>{
   const t=from+i*p.step;
   const bar=minute(t,t>=entry+m?open:100);
   if(!p.strength||missing&&t===entry-m)return bar;
   return {...bar,strengthRank:{key:p.strength.key,total:100,rank:t<entry?6:7,percentile:t<entry?95:94,value:10}};
  });
  return findQualityIntrabarExit({...options,load,plan:condition.plan,scale:1,conditions:[condition],
   since:entry+60000,entry:entry+60000,end:entry+m+60000,resumed:false,
   mirror:{enabled:true,event,mode:EVENT_MIRROR_MODE,sellPct:0,gainPct:0},
   mirrorFill:done?{at:entry+120000,price:105,fraction:.5,gainPct:5,atOpen:true}:undefined,
   holding:{entry:100,peak:100,minimum:100,dynamic:0}});
 }
 expect((await run(99)).trigger).toMatchObject({at:entry+m,fillPrice:99});
 expect((await run(94)).trigger?.cause?.kind).toBe('static-drawdown');
 expect((await run(100)).trigger).toBeUndefined();
 expect((await run(99,true)).trigger).toBeUndefined();
 expect((await run(99,false,true)).trigger).toBeUndefined();
});
import {createFishReconstructionLoader} from '@/lib/fish/reconstructionLoader';
import type {FishDataAdapter} from '@/lib/fish/adapters';
import {evaluateInstantMonitor} from '@/lib/fish/instantMonitorExecution';
import {INSTANT_TEMPLATE_MONITOR} from '@/lib/fish/instantMonitorSettings';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
it('从持仓加载器和两币原始 K 线生成前后两根排名，入场所在根由并列首名跌至第二',async()=>{
 const m=60000,at=entry+5*m,end=at+m;
 const markets=['ARB','BBB'].map(base=>({base,symbol:base+'USDT',instrument:base+'USDT',multiplier:1}));
 const adapter:FishDataAdapter={exchange:'binance',btc:()=>markets[0],list:async()=>markets,taker:async(_,b)=>b,
  strengthHistory:async()=>[{at:0,markets}],
  candles:async(market,cut,_,q)=>{
   const dt=Number(q!.interval.slice(0,-1))*m;
   return Array.from({length:q!.count},(_,i)=>{
    const t=cut-(q!.count-i)*dt;
    const price=t<entry?100+Math.sin((t-entry)/dt/6):dt===m?(t<at?100:99):market.base==='ARB'?99:120;
    return {...minute(t,price),volume:10+Math.sin((t-entry)/dt)};
   });
  }};
 const load=createFishReconstructionLoader(new Map([['binance',adapter]]),async()=>end);
 const event=create(),{snapshot,rule}=event.indicators[4];
 const plan=freezeQualityPlan({id:'hold',label:'I',snapshot,metric:rule.metric,vetoFill:'stop',execution:'intrabar-1m',
  mirrorTakeProfit:{enabled:true,event,mode:EVENT_MIRROR_MODE,sellPct:0,gainPct:0},holdingVetoes:options.vetoes});
 const sample={id:'test',enteredAt:entry+m,basis:'capture' as const,importedAt:entry,groups:[],source:{id:'s',symbol:'ARBUSDT',timeMs:entry,timeLabel:'',fallbackZone:''}};
 const monitor={version:INSTANT_TEMPLATE_MONITOR,templateId:'I',name:'I',plan};
 const result=await evaluateInstantMonitor(sample,monitor,end,load,options.signal);
 expect(result).toMatchObject({status:'closed',endTime:at,endPrice:99,exitSnapshot:{cause:{label:expect.stringContaining('（50）')}}});
});
import {eventMirrorFill,MIRROR_I,MIRROR_I15} from '@/lib/fish/qualityMirror';
it('I 新版独立 1.5% 定量不改变 5% 保护，旧版保存后不变',()=>{
 const v2=parseEvent({...eventDraft(),schemeI:{loss:'5',profit:'-5',rank:'95',sizing15:true}},[]);
 expect(v2.nonProfitExit).toBe('mirror-cost-adx-rank-i-v2');
 const v1:typeof v2={...v2,nonProfitExit:MIRROR_I};
 for(const e of [v1,v2]){
  expect(parseEvent(eventDraft(JSON.parse(JSON.stringify(e))),[])).toEqual(e);
  const result=eventMirrorFill(e,1,100,105,'signal',5)!;
  expect(result.fraction).toBeCloseTo(e===v2 ? .015/(.05+.015):.5,13);
  expect(result.event?.staticLine).toBe(95);
  expect(result.event?.stopLine).toBe(e===v2?98.5:95);
 }
 expect(v2.nonProfitExit).toBe(MIRROR_I15);
});
import * as boxModule from '@/lib/fish/qualityBoxStop';
it('A5-B 红叉仅在确认开盘亏损或平价退出，盈利不延后',async()=>{
 const at=entry+300000;
 const spy=vi.spyOn(boxModule,'createBoxStopReader').mockReturnValue({
   read:async(_:unknown,o:any)=>o.onNativeGuard(at,undefined,true)
 } as any);
 try{
   for(const open of [99,100,101]){
     const reader=eventReader(create(),undefined,{...options,paperLossGuard:true});
     const result=await reader.fill(minute(at,open),100);
     expect(!!result&&'exit' in result).toBe(open<=100);
     expect(await reader.fill(minute(at+60000,99),100)).toBeUndefined();
   }
   expect(await eventReader(create(),undefined,options).fill(minute(at,99),100)).toBeUndefined();
 }finally{spy.mockRestore()}
});
