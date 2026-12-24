import {DIRECTIONAL_TWO_ADX_DEF,featureWindowMs} from '@/lib/deepDig/features';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {defaultBoxBreak} from '@/lib/fish/qualityBoxStop';
import {computeDbl5,dbl5Numeric} from '@/lib/dbl5m';
// 【用户要求】2026-12-07 错过镜像止盈且现价高于镜像价时，按当时止损线、成本线、现价算出比例补卖；实盘与模拟盘一致。
import { describe, expect, it } from 'vitest';
import { definitionKey } from '@/lib/deepDig/features';
import { evaluateQualitySample, qualityResultKey, type QualityGroup, type QualitySample } from '@/lib/fish/quality';
import { EVENT_MIRROR_MODE, MIRROR_CATCHUP_V1, eventMirrorFill, mirrorIdentity, validateQualityMirror } from '@/lib/fish/qualityMirror';
import { freezeQualityPlan, planVersionChanges, qualityPlanVersions } from '@/lib/fish/qualityPlanVersions';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { FishReconstructionLoader } from '@/lib/fish/reconstruction';
const M=60_000,T=Date.UTC(2026,9,28),signal=()=>new AbortController().signal;
const bar=(t:number,open=100,high=open,low=open,close=open):ResearchBar=>({openTime:t,open,high,low,close,volume:1,quoteVolume:100,takerBuyVolume:.5,takerBuyQuoteVolume:50,refClose:100});
const base:QualitySample={id:'a',enteredAt:T,basis:'capture',importedAt:T,groups:[],source:{id:'a',symbol:'AAAUSDT',timeMs:T,timeLabel:'',fallbackZone:''}};
function group(catchUp=true):QualityGroup {
 const def={id:'mirror',name:'test',short:'test',formula:'raw = C',scale:1,unit:'',definition:'',positive:'1',control:'0',interval:'5m' as const};
 return {id:'g',label:'test',metric:'raw',execution:'intrabar-1m',snapshot:{featureId:def.id,definitionKey:definitionKey(def),statistic:'raw',interval:'5m',scale:1,threshold:0,direction:'>',average:0,cbi2:0,startAverage:0,previousAverage:0,cutoffMs:T},
  mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:50,...(catchUp?{catchUp:MIRROR_CATCHUP_V1}:{})},
  holdingVetoes:[{id:'s',label:'静态回撤',kind:'static-drawdown',direction:'>=',threshold:5,enabled:true}]};
}
const loader=(minute:(t:number)=>ResearchBar):FishReconstructionLoader=>async(_row,a,b,p)=>Array.from({length:(b-a)/p.step},(_,i)=>{
 const t=a+i*p.step;if(p.step===M)return minute(t);
 const minutes=Array.from({length:p.step/M},(_,j)=>minute(t+j*M));
 return {...minutes[0],openTime:t,high:Math.max(...minutes.map(b=>b.high)),low:Math.min(...minutes.map(b=>b.low)),close:minutes.at(-1)!.close};
});

function plan(){
 const g=group(false);
 g.mirrorTakeProfit={enabled:true,mode:EVENT_MIRROR_MODE,gainPct:0,sellPct:0,event:{stop:'static',feePct:0,match:'any',
  indicators:[{label:'收盘价',snapshot:g.snapshot,rule:{metric:'raw',threshold:102,direction:'>'}}]}};
 return g;
}
const path=loader(t=>t<T+4*M?bar(t):t===T+4*M?bar(t,100,104,100,104):bar(t,110));
const run=(g:QualityGroup,n:number,prior?:Awaited<ReturnType<typeof evaluateQualitySample>>)=>evaluateQualitySample(base,g,0,T+n*M,path,signal(),prior);
it('指标收盘确认后按下一分钟开盘价动态定量，续算保持一致',async()=>{
 const g=plan(),before=await run(g,5),full=await run(g,10),resumed=await run(g,10,before);
 expect(before.mirrorFill).toBeUndefined();
 expect(full.mirrorFill,full.reason).toMatchObject({at:T+5*M,price:110,event:{stopLine:95}});
 expect(full.mirrorFill!.fraction).toBeCloseTo(1/3);
 expect(resumed.mirrorFill).toEqual(full.mirrorFill);
});
it('选线、保本、缺线与无利润',()=>{
 const e=plan().mirrorTakeProfit!.event!;
 const fill=(stop:typeof e.stop,p=110,k?:number,feePct=0)=>eventMirrorFill({...e,stop,feePct},T,100,p,'测试',5,k);
 expect(fill('static')?.fraction).toBeCloseTo(1/3);
 expect(fill('dbl5',110,98)?.fraction).toBeCloseTo(1/6);
 expect(fill('higher',110,92)?.fraction).toBeCloseTo(1/3);
 expect(fill('higher',110,98)?.fraction).toBeCloseTo(1/6);
 expect(fill('higher')).toBeUndefined();
 expect(fill('static',100)).toBeUndefined();
 expect(fill('static',100.05,undefined,.05)).toBeUndefined();
 expect(fill('static',110,undefined,.05)?.fraction).toBeCloseTo((100*1.0005/.9995-95)/15,10);
});
it('参数冻结，不污染旧版',()=>{
 const a=plan(),b=plan();b.mirrorTakeProfit!.event!.feePct=.1;
 expect(qualityResultKey(base,a,0)).not.toEqual(qualityResultKey(base,b,0));
 expect(qualityPlanVersions(a)).not.toEqual(qualityPlanVersions(b));
 expect(planVersionChanges(freezeQualityPlan(a))).toEqual([]);
 expect(mirrorIdentity(group(false).mirrorTakeProfit)).toEqual(['mirror-limit-v1',5,50]);
});

it('真实带方向的两因素ADX 收盘可判定，当分钟开盘可拿到价格时不多等一分钟',async()=>{
 const g=plan(),e=g.mirrorTakeProfit!.event!;
 const adx=makeQualitySellPlan('directional-two-adx-v1:DIRECTIONAL_TWO_ADX','>',-101,[DIRECTIONAL_TWO_ADX_DEF]);
 e.indicators=[{label:adx.label,rule:adx.rule!,snapshot:adx.snapshot}];
 const market=loader(t=>bar(t,t<T?100+Math.sin(t/300000):t===T?100:110));
 market.currentMinuteOpen=async()=>undefined;
 const pending=await evaluateQualitySample(base,g,0,T+5*M,market,signal(),undefined,100,T+5*M);
 expect(pending.openingEventPending).toBe(true);expect(pending.mirrorFill).toBeUndefined();
 market.currentMinuteOpen=async()=>110;
 const result=await evaluateQualitySample(base,g,0,T+5*M,market,signal(),undefined,100,T+5*M);
 expect(result.mirrorFill,result.reason).toMatchObject({at:T+5*M,price:110,event:{stopLine:95}});
 const more=await evaluateQualitySample(base,g,0,T+10*M,market,signal(),result,100,T+10*M);
 expect(more.mirrorFill).toEqual(result.mirrorFill);
});
it('DBL-5 原生红叉按下一开盘成交，已失效的线不能定量，同刻全平优先',async()=>{
 const row=base.source;
 const rule=defaultBoxBreak(),step=5*M,from=T-Math.ceil(featureWindowMs(rule.structure.definition)/step)*step;
 let seed=7,price=10000;
 const random=()=>((seed=(seed*1103515245+12345)%2147483648)/2147483648);
 const bars=Array.from({length:700},(_,i)=>{
  const drift=i<200?0:i<500?6:(11800-price)*.02,open=price,close=Math.max(100,Math.round(open+drift+(random()-.5)*60));
  const wick=i>=500&&random()<.08?120:20,high=Math.max(open,close)+Math.round(random()*20),low=Math.max(1,Math.min(open,close)-Math.round(random()*wick));price=close;
  return {...bar(from+i*step,open,high,low,close),DBL5_tick_size:1,DBL5_closed:true};
 });
 const expected=computeDbl5(bars,{symbol:row.symbol,tickSize:1,config:rule.structure.definition.DBL5_config,initializationStart:from}).rows.find(r=>r.at>T&&dbl5Numeric(r,'_DBL5_guard_broken')===1)!;
 expect(expected).toBeDefined();

 const g=plan(),e=g.mirrorTakeProfit!.event!;
 e.indicators=[];e.box=rule;e.breakGuard=true;
 const market=loader(t=>bar(t, t>=expected.at?110:100));
 market.boxStopMarketLoad=async(_row,a,b)=>bars.filter(x=>x.openTime>=a&&x.openTime<b);
 market.currentMinuteOpen=async()=>110;
 const live=()=>evaluateQualitySample(base,g,0,expected.at,market,signal(),undefined,100,expected.at);
 const first=await live();
 expect(first.mirrorFill,first.reason).toMatchObject({at:expected.at,price:110,event:{stopLine:95}});
 e.stop='dbl5';expect(()=>validateQualityMirror(g.mirrorTakeProfit)).toThrow('已失效');
 e.indicators=plan().mirrorTakeProfit!.event!.indicators;
 const broken=await live();expect(broken.status).toBe('open');expect(broken.mirrorFill).toBeUndefined();
 e.stop='static';g.holdingVetoes!.push({id:'red',enabled:true,label:'断裂',kind:'box-stop',direction:'<=',threshold:0,boxStop:rule});
 const exit=await live();
 expect(exit.mirrorFill).toBeUndefined();
 expect(exit.pendingExit).toBeDefined();
});

it('多指标独立下穿，限时，全部满足，收盘确认后断点恢复',async()=>{
 const g=plan(),e=g.mirrorTakeProfit!.event!;
 const row=e.indicators[0],version='sell-down-cross-v1' as const;
 e.match='all';e.indicators=[{...row,rule:{metric:'raw',direction:'<',threshold:105,version,downCross:{version,mode:'point'}}},
  {...row,rule:{metric:'raw',direction:'<',threshold:105,version,downCross:{version,mode:'range',start:110,hours:1}}}];
 const market=loader(t=>bar(t,t<T+M?100:t<T+5*M?110:t<T+10*M?104:108));
 const run=(n:number,prior?:Awaited<ReturnType<typeof evaluateQualitySample>>)=>evaluateQualitySample(base,g,0,T+n*M,market,signal(),prior);
 const early=await run(6),boundary=await run(10,early),next=await run(11,boundary);
 expect(next.mirrorFill,next.reason).toMatchObject({at:T+10*M,price:108});
 expect(next.mirrorFill).toEqual((await run(11)).mirrorFill);
 e.minGainPct=9;expect((await run(11)).mirrorFill).toBeUndefined();
});
it('重排 JSON 字段不变，实际修改门槛必须拒绝沿用版本',()=>{
 const g=plan(),frozen=freezeQualityPlan(g);
 const e=frozen.mirrorTakeProfit!.event!;
 frozen.mirrorTakeProfit!.event=Object.fromEntries(Object.entries(e).reverse()) as typeof e;
 expect(planVersionChanges(frozen)).toEqual([]);
 expect(qualityResultKey(base,frozen,0)).toEqual(qualityResultKey(base,g,0));
 frozen.mirrorTakeProfit!.event.indicators[0].rule.threshold++;
 expect(planVersionChanges(frozen)).not.toEqual([]);
});

it.each([99,100,110])('事件镜像按开盘价 %s 分流，旧版不变',async price=>{
 const g=plan(),market=loader(t=>t<T+4*M?bar(t):t===T+4*M?bar(t,100,104,100,104):bar(t,price));
 const replay=()=>evaluateQualitySample(base,g,0,T+8*M,market,signal());
 const old=await replay();
 if(price<=100)expect(old.status).toBe('open');
 g.mirrorTakeProfit!.event!.nonProfitExit='mirror-nonprofit-exit-v1';
 const result=await replay();
 if(price>100)expect(result.mirrorFill?.fraction).toBeCloseTo(1/3);
 else {
   expect(result.mirrorFill).toBeUndefined();
   expect(result).toMatchObject({status:'closed',endPrice:price,endTime:T+5*M});
   market.currentMinuteOpen=async()=>price;
   const live=await evaluateQualitySample(base,g,0,T+5*M,market,signal(),undefined,100,T+5*M);
   expect(live).toMatchObject({status:'closed',endPrice:price,endTime:T+5*M});
 }
});
