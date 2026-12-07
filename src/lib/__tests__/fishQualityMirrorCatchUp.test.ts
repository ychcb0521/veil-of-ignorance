// 【用户要求】2026-12-07 错过镜像止盈且现价高于镜像价时，按当时止损线、成本线、现价算出比例补卖；实盘与模拟盘一致。
import { describe, expect, it } from 'vitest';
import { definitionKey } from '@/lib/deepDig/features';
import { evaluateQualitySample, qualityResultKey, type QualityGroup, type QualitySample } from '@/lib/fish/quality';
import { LIVE_FEE_MIRROR, MIRROR_CATCHUP_V1, mirrorCatchUpFraction, mirrorIdentity, validateQualityMirror } from '@/lib/fish/qualityMirror';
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
// 第 2 分钟最高 106 触及镜像价 105，此后开盘 110
const rising=loader(t=>t===T?bar(t,100,100,99,100):t===T+M?bar(t,100,106,100,104):t<T+M?bar(t):bar(t,110,111,109,110));
const run=(g:QualityGroup,path:FishReconstructionLoader,minutes:number,liveAt?:number,prior?:Awaited<ReturnType<typeof evaluateQualitySample>>)=>
 evaluateQualitySample(liveAt==null?base:{...base,mirrorLiveAt:liveAt},g,0,T+minutes*M,path,signal(),prior);

describe('mirror-catchup-v1',()=>{
 it('比例 =（成本 − 止损线）÷（现价 − 止损线），不超过原定比例；缺止损线时按原比例',()=>{
  expect(mirrorCatchUpFraction(100,95,110,50)).toBeCloseTo(1/3);
  expect(mirrorCatchUpFraction(100,95,102,50)).toBe(.5);
  expect(mirrorCatchUpFraction(100,undefined,110,50)).toBe(.5);
  expect(()=>validateQualityMirror({enabled:true,gainPct:5,sellPct:100,catchUp:MIRROR_CATCHUP_V1})).toThrow();
  expect(()=>validateQualityMirror({enabled:true,gainPct:5,sellPct:50,catchUp:MIRROR_CATCHUP_V1})).not.toThrow();
  // 【用户要求】2026-12-07 补卖可与「币安实盘按手续费保本量减仓」同时勾选。
  expect(()=>validateQualityMirror({enabled:true,gainPct:2.5,sellPct:58.3,liveSizing:LIVE_FEE_MIRROR,catchUp:MIRROR_CATCHUP_V1})).not.toThrow();
 });
 it('未勾选的方案身份、结果键与版本清单完全不变',()=>{
  const old=group(false);
  expect(mirrorIdentity(old.mirrorTakeProfit)).toEqual(['mirror-limit-v1',5,50]);
  expect(mirrorIdentity(group().mirrorTakeProfit)).toEqual(['mirror-limit-v1',5,50,MIRROR_CATCHUP_V1]);
  expect(qualityResultKey(base,old,0)).not.toBe(qualityResultKey(base,group(),0));
  expect(planVersionChanges(freezeQualityPlan(old))).toEqual([]);
  const tag=(g:QualityGroup)=>qualityPlanVersions(g).find(v=>v.key==='mirror')?.version;
  expect(tag(old)).not.toContain(MIRROR_CATCHUP_V1);expect(tag(group())).toContain(MIRROR_CATCHUP_V1);
 });
 it('及时读到的触价照旧按镜像价成交；不传实时时钟（研究回放）也照旧',async()=>{
  const live=await run(group(),rising,3,T+3*M);
  expect(live.mirrorFill).toMatchObject({at:T+M,price:105,fraction:.5});expect(live.mirrorFill?.catchUp).toBeUndefined();
  const research=await run(group(),rising,10);
  expect(research.mirrorFill).toMatchObject({at:T+M,price:105,fraction:.5});
  const unchecked=await run(group(false),rising,10,T+10*M);
  expect(unchecked.mirrorFill).toMatchObject({at:T+M,price:105,fraction:.5});
 });
 it('错过后在实时分钟按开盘价补卖，比例按止损线 95、成本 100、现价 110 算出 1/3',async()=>{
  const r=await run(group(),rising,10,T+10*M);
  expect(r.status).toBe('open');
  expect(r.mirrorFill).toMatchObject({at:T+8*M,price:110,atOpen:true,catchUp:{version:MIRROR_CATCHUP_V1,missedAt:T+M,target:105,stopLine:95}});
  expect(r.mirrorFill!.fraction).toBeCloseTo(1/3);
  expect(r.mirrorMissed).toBeUndefined();
 });
 it('错过记录随检查点保存，下一次回放再补卖',async()=>{
  const first=await run(group(),rising,5,T+10*M);
  expect(first.mirrorFill).toBeUndefined();expect(first.mirrorMissed).toEqual({at:T+M,target:105});
  const next=await run(group(),rising,10,T+10*M,first);
  expect(next.mirrorFill).toMatchObject({at:T+8*M,price:110,catchUp:{missedAt:T+M}});
 });
 it('现价已回落到镜像价以下就不补卖；之后实时再次触价按原规则成交',async()=>{
  const fell=loader(t=>t===T+M?bar(t,100,106,100,104):t===T+9*M?bar(t,103,105.5,103,104):t<=T?bar(t):bar(t,103,104,102,103));
  const r=await run(group(),fell,9,T+10*M);
  expect(r.mirrorFill).toBeUndefined();expect(r.mirrorMissed).toBeUndefined();
  const again=await run(group(),fell,10,T+10*M,r);
  expect(again.mirrorFill).toMatchObject({at:T+9*M,price:105,fraction:.5});expect(again.mirrorFill?.catchUp).toBeUndefined();
 });
});
