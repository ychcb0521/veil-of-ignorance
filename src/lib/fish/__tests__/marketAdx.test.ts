import {freezeSavedPlans,planVersionChanges,qualityPlanVersions} from '../qualityPlanVersions';
import {findQualityIntrabarExit} from '../qualityIntrabar';
import {findQualityAdditionTrigger} from '../qualityAdditionScan';
import {EVENT_MIRROR_MODE} from '../qualityMirror';
import {readQualityMetricAt} from '../qualityEntry';
import {expect,it} from 'vitest';
import {marketPoint,marketSeries,marketChoices} from '../marketAdx';
import {marketDefinitions,readStrength} from '../strengthDefinition';
import {qualityFilterMenuChoices,makeQualityBuyFilter} from '../qualityFilters';
import {makeQualitySellPlan} from '../qualitySellPlans';
import {qualityMetricPlan} from '../quality';
import {withAdditionMetricTime} from '../qualityAdditionMetric';
import {evaluateFishProgram} from '../algorithm';
import {createFishReconstructionLoader} from '../reconstructionLoader';
import {shareMarketChartLoads,loadStrengthChart,strengthChartPlan} from '../strengthChartLoader';
import {DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF} from '../../deepDig/features';
import type {FishDataAdapter} from '../adapters';

it('两副图共享同一横截面，各自保留读数和公式键',async()=>{
  const plans=marketDefinitions.map(def=>strengthChartPlan({marketId:def.id}));
  const share=shareMarketChartLoads();
  let calls=0;
  const load=share(async(_row,from,_cut,p)=>{
    calls++;
    return [{openTime:from,open:1,high:1,low:1,close:1,volume:10,quoteVolume:10,takerBuyVolume:null,
      marketAdx:{mean:-10,own:12,positive:20,negative:80,count:100,key:p.strength!.key}}];
  },'test');
  const row={id:'q',symbol:'Q',timeMs:300000,timeLabel:'',fallbackZone:''};
  const values=await Promise.all(plans.map(async p=>evaluateFishProgram(await load(row,0,300000,p,new AbortController().signal),p).average[0]));
  expect(calls).toBe(1);expect(values).toEqual([-10,22]);
});
it('等权、当根成交额权重、正负覆盖率及零值',()=>{
  const values:Array<[number,number]>=[[30,1],[-10,3],[0,2],[NaN,9]];
  expect(marketPoint(values,'equal')).toEqual({count:3,mean:20/3,positive:100/3,negative:100/3});
  expect(marketPoint(values,'quote')!.mean).toBe(0);
  expect(marketPoint([[7,0]],'quote')!.mean).toBeNaN();
  expect(()=>marketPoint([[7,NaN]],'quote')).toThrow(/成交额/);
});
it('均值、近端四段权重与保留正负号的积分，缺口后重新预热',()=>{
 const step=3600000;
 const bars=[-4,-2,2,8,0].map((mean,i)=>({openTime:i*step,marketAdx:{mean,positive:1,negative:2,count:3,own:5,key:i===4?'other':'k'}}));
 const m=marketSeries(bars,'k',false,step,4,4);
 expect(m.MKT_NET[3]).toBe(4);expect(m.avg_MKT_ADX[3]).toBe(1);expect(m.avg_MKT_ADX_2[3]).toBe(3);
 expect(m.MKT_ADX[4]).toBeNaN();expect(m.MKT_NET[4]).toBeNaN();
 expect(marketSeries(bars,'k',true,step,4,4).MKT_NET[3]).toBe(16);
});
it('安检、卖出、冻结公式及选项恢复',()=>{
 const menu=qualityFilterMenuChoices([DIRECTIONAL_TWO_ADX_DEF]);
 for(const def of marketDefinitions){
   const choices=menu.filter(c=>c.featureId===def.id);
   expect(choices.map(c=>c.metric)).toEqual(marketChoices(def.id).map(c=>c.name));
   for(const c of choices){
     const filter=makeQualityBuyFilter(c.key,'>',3,true,[]);
     const sell=makeQualitySellPlan(c.key,'<',3,[]);
     expect(filter.snapshot.definitionKey).toEqual(sell.snapshot.definitionKey);
     const init=readStrength(def)!;
     const next=withAdditionMetricTime(filter,{strength:{...init,hours:'6',compareHours:'12',source:TWO_ADX_RETURN_DEF,
       metric:'TWO_ADX_RETURN',market:{...init.market!,weight:'quote'},sourceTime:{interval:'15m',adxBars:'28',smoothBars:'7'}}});
     const plan=qualityMetricPlan(JSON.parse(JSON.stringify(next.snapshot)),c.metric).plan;
     expect(plan.step).toBe(900000);expect(plan.strength!.source.def.formula).toContain('BASE_VOLUME, 28, 7');
     expect(plan.strength!.market!.weight).toBe('quote');
     expect(next.snapshot.definitionKey).not.toEqual(filter.snapshot.definitionKey);
   }
 }
});
it('大盘冻结版本不接受更改权重。安检、加仓、主卖出与镜像只用已收盘大盘值',async()=>{
  const def=marketDefinitions[0],metric='MKT_ADX';
  const sell=makeQualitySellPlan(def.id+':'+metric,'>',4,[]);
  const frozen=freezeSavedPlans(undefined,[sell])[0];
  expect(qualityPlanVersions(sell).some(v=>v.key==='market-adx-v1')).toBe(true);
  expect(planVersionChanges(JSON.parse(JSON.stringify(frozen)))).toHaveLength(0);
  const {snapshot}=sell;
  const init=readStrength(def)!;
  const changed=withAdditionMetricTime(makeQualityBuyFilter(def.id+':'+metric,'>',4,true,[]),
    {strength:{...init,hours:'24',compareHours:'24',market:{relative:false,weight:'quote'}}});
  expect(planVersionChanges({...frozen,snapshot:changed.snapshot})).not.toHaveLength(0);
  const plan=qualityMetricPlan(snapshot,metric).plan;
  const step=plan.step,close=step*5500000,end=close+step*2;
  const signal=new AbortController().signal;
  const row={symbol:'AAAUSDT',id:'sample',timeMs:end,timeLabel:'',fallbackZone:''};
  const load:import('../reconstruction').FishReconstructionLoader=async(_,from,cut,p)=>{
    const dt=p.step;
    return Array.from({length:(cut-from)/dt},(_,i)=>{
      const openTime=from+i*dt;
      return {openTime,open:12,high:12,low:12,close:12,volume:5,quoteVolume:60,takerBuyVolume:null,
        marketAdx:{mean:openTime+dt>=close?7:-5,positive:65,negative:35,count:100,own:10,key:p.strength?.key}};
    });
  };
  const rule={metric,direction:'>' as const,threshold:4};
  const options={plan,load,row,signal,entry:close-step,since:close-step,end,resumed:false,scale:1};
  expect(await readQualityMetricAt(row,snapshot,metric,close-60000,'intrabar',load,end,signal,'买入')).toMatchObject({value:-5,at:close-step});
  expect((await findQualityIntrabarExit({...options,rule})).trigger).toMatchObject({at:close,reading:7});
  expect(await findQualityAdditionTrigger({...options,candidates:[{plan,scale:1,label:'大盘',...rule}]})).toMatchObject({at:close,reading:7});
  const mirror=await findQualityIntrabarExit({...options,conditions:[{plan,scale:1,eventIndex:0,rule}],
    holding:{entry:10,peak:12,minimum:10,dynamic:0},
    vetoes:[{id:'dd',label:'回撤',direction:'>=',threshold:10,kind:'static-drawdown',enabled:true}],
    mirror:{enabled:true,gainPct:0,sellPct:0,mode:EVENT_MIRROR_MODE,
      event:{match:'any',stop:'static',feePct:0.05,indicators:[{snapshot,label:'大盘',rule}]}}});
  expect(mirror.mirrorFill).toMatchObject({at:close,price:12});
});

it('真实 ADX 逐标的横截面和图表一致，未入选标的计入，稳定币、未来不计入',async()=>{
 const markets=['AAA','BBB','CCC','USDC'].map(base=>({base,symbol:base+'USDT',instrument:base+'USDT',multiplier:1}));
 const step=300000,cut=step*5500000;
 const row={id:'x',symbol:'AAAUSDT',timeMs:cut,timeLabel:'',fallbackZone:''};
 const signal=new AbortController().signal;
 function bars(n:number,index:number){
   return Array.from({length:n},(_,i)=>{
     const close=1000+Math.sin(i/10)+i*(index===1?-0.1:0.15);
     return {openTime:cut-step*(n-i),open:close-0.2,close,low:close-1,high:close+1,volume:100+i,quoteVolume:index+1,takerBuyVolume:null};
   });
 }
 const adapter:FishDataAdapter={exchange:'binance',btc:()=>markets[0],list:async()=>markets,
   taker:async(_,b)=>b,strengthHistory:async()=>[{at:0,markets}],
   candles:async(m,_,_s,q)=>bars(q!.count,markets.findIndex(x=>x.base===m.base))};
 const load=createFishReconstructionLoader(new Map([['binance',adapter]]),async()=>cut);
 for(const def of marketDefinitions) for(const weight of ['equal','quote'] as const){
   const config=readStrength(def)!;
   const time={strength:{...config,hours:'24',compareHours:'24',market:{...config.market!,weight}}};
   const plan=strengthChartPlan({marketId:def.id,time});
   const n=plan.N;
   const values=[0,1,2].map(i=>evaluateFishProgram(bars(n,i),plan.strength!.source).average.at(-1)!);
   const mean=weight==='quote'?(values[0]+2*values[1]+3*values[2])/6:(values[0]+values[1]+values[2])/3;
   const expected=config.market!.relative?values[0]-mean:mean;
   const sample=await load(row,cut-n*step,cut,plan,signal);
   expect(evaluateFishProgram(sample,plan).average.at(-1)).toBeCloseTo(expected,9);
   const chart=await loadStrengthChart(load,row,cut-(n-plan.warm)*step,step,plan,false,signal);
   expect(chart.data.points[cut].value).toBeCloseTo(expected,9);
 }
});
