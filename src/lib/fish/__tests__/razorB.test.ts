import {expect,it} from 'vitest';
import {razorBHit,firstRazorB} from '../razorB';
it('剃刀B不包含等号或无振幅，按十进制比较',()=>{
  expect(razorBHit(.9,.776,.7822)).toBe(false); // API3: exactly 5%
 expect(razorBHit(1,.919,.92)).toBe(false);
  expect(razorBHit(.00001,.000008,.0000081)).toBe(false);
  expect(razorBHit(.00001,.000008,.00000809999)).toBe(true);
  expect(razorBHit(1,1,1)).toBe(false);
  expect(razorBHit(1,.5,.9)).toBe(false);
});
it('含当前和建仓前，缺口不触发，滚动剔除旧峰，续算与整段一致',()=>{
  const m=60000,rows=Array.from({length:301},(_,i)=>({openTime:i*m,high:i?91:100,low:90,close:90.1}));
  const hit=firstRazorB(rows,299*m,301*m);
  expect(hit?.at).toBe(300*m);
  expect(firstRazorB(rows,298*m,299*m)).toBeUndefined();
  expect(firstRazorB(rows,299*m,300*m)).toEqual(hit);
  expect(firstRazorB(rows,300*m,301*m)).toBeUndefined();
  expect(firstRazorB(rows.filter((_,i)=>i!==111),299*m,301*m)).toBeUndefined();
});

import {definitionKey} from '@/lib/deepDig/features';
import {evaluateQualitySample,type QualityGroup,type QualitySample} from '../quality';
import type {FishReconstructionLoader} from '../reconstruction';
import {a5Gap} from '../paperGap';

it('整段与续算同一开盘价全平，旧方案不变，缺次开价挂起',async()=>{
 const T=Date.UTC(2026,0,1);
 const M=60000,def={id:'late-add',name:'late-add',short:'add',definition:'',formula:`raw=if(T>=${T+20*M},1,0)`,scale:1,unit:'',positive:'1',control:'0',interval:'1m' as const};
 const snapshot={featureId:def.id,definitionKey:definitionKey(def),statistic:'raw',interval:'1m',scale:1,threshold:.5,cutoffMs:T,average:0,cbi2:0,startAverage:0,previousAverage:0};
 const sample:QualitySample={id:'a',enteredAt:T,basis:'signal',importedAt:T,groups:[],source:{id:'s',symbol:'TESTUSDT',timeMs:T,timeLabel:'',fallbackZone:''}};
 const group:QualityGroup={id:'g',label:'test',metric:'raw',snapshot,rule:{metric:'raw',direction:'<',threshold:-1},execution:'intrabar-1m'};
 const plan:QualityGroup={...group,paperGap:{...a5Gap(),razorBExit:'razor-b-5h-8-5-v1'}};
 let low=90;
 const load:FishReconstructionLoader=async(_row,from,to,p)=>Array.from({length:(to-from)/p.step},(_,i)=>{
   const openTime=from+i*p.step,open=openTime<T+2*M?99:Math.max(low,93),close=openTime===T+M?low+.1:open;
   return {openTime,open,close,high:100,low,volume:1,quoteVolume:100,takerBuyVolume:.5,takerBuyQuoteVolume:50};
 });
 const run=(g:QualityGroup,end:number,previous?:Awaited<ReturnType<typeof evaluateQualitySample>>)=>evaluateQualitySample(sample,g,0,end,load,new AbortController().signal,previous);
 const prev=await run(plan,T+M),full=await run(plan,T+3*M),pending=await run(plan,T+2*M,prev);
 expect((await run(group,T+3*M)).status).toBe('open');
 expect(full).toMatchObject({status:'closed',endTime:T+2*M,endPrice:93,exitSnapshot:{razorBExit:{high:100,low:90}}});
 expect(pending.pendingExit?.razorBExit).toBeDefined();
 for(const part of [prev,pending])expect(await run(plan,T+3*M,part)).toMatchObject({status:'closed',endTime:full.endTime,endPrice:full.endPrice,reason:full.reason});
 low=94;
 const liveSample:QualitySample={...sample,binanceEntry:{version:'binance-manual-monitor-v1',orderId:'1',price:99,quantity:1}};
 const live=(price:5|8,until=T+3*M)=>evaluateQualitySample(liveSample,{...group,live373:{version:'live-return373b-v1',doubleVeto:{addition:{enabled:false}} as never,digest:{version:'digest-1373',windows:[],liveExits:{version:'live-exits-v1',price}}}},0,until,load,new AbortController().signal,undefined,99);
 const observed=await live(5);
 const {binanceManualAdvance}=await import('../binanceManualStrategy');
 const decision=binanceManualAdvance({revision:1,monitor:{plan:group}} as never,{endTime:T,status:'open'} as never,observed)?.decision;
 expect(decision).toMatchObject({kind:'close',action:{action:'close',at:T+2*M}});
 expect(observed).toMatchObject({status:'closed',endTime:T+2*M,exitSnapshot:{razorBExit:{dropPct:5}}});
 const noQuote=await live(5,T+2*M);
 expect(noQuote.pendingExit?.liveMarketExit).toBe(true);
 expect(binanceManualAdvance({revision:1,monitor:{plan:group}} as never,{endTime:T,status:'open'} as never,noQuote)?.decision?.kind).toBe('close');
 expect((await live(8)).status).toBe('open');
 expect((await evaluateQualitySample(liveSample,plan,0,T+3*M,load,new AbortController().signal,undefined,99)).status).toBe('open');

 expect((await run(plan,T+3*M)).status).toBe('open');
 for(const gap of [a5Gap(),plan.paperGap!]){
   const fine:QualityGroup={...group,paperGap:{...gap,razorB555Exit:'razor-b-5h-5-5-v1'}};
   const early=await run(fine,T+M);
   const exit=await run(fine,T+3*M,early);
   expect(exit).toMatchObject({status:'closed',endTime:T+2*M,endPrice:94,exitSnapshot:{razorBExit:{dropPct:5}}});
   expect(exit.reason).toContain('＞ 5%');
   expect((await run(fine,T+3*M)).pnl).toBe(exit.pnl);
 }

});

it('5/5/5 与 5/8/5 的独立严格边界',()=>{
 expect(razorBHit(100,94.9,95,5)).toBe(false);
 expect(razorBHit(100,94,94.3,5)).toBe(false);
 expect(razorBHit(100,94,94.2999,5)).toBe(true);
 expect(razorBHit(100,94,94.2999)).toBe(false);
 const bars=Array.from({length:300},(_,i)=>({openTime:i*60000,high:100,low:94,close:94.1}));
 expect(firstRazorB(bars,0,18000000,5)?.at).toBe(18000000);
 expect(firstRazorB(bars,0,18000000,8)).toBeUndefined();
 expect(firstRazorB(bars,0,17999999,5)).toBeUndefined();
});
