import {expect,it} from 'vitest';
import {definitionKey} from '../../deepDig/features';
import {evaluateQualitySample, qualityResultKey, type QualityGroup, type QualitySample, type QualityResult} from '../quality';
import {freezeQualityPlan,planVersionChanges} from '../qualityPlanVersions';
import {validateQualityExitRule} from '../qualityStaticDrawdownSell';

const M=60000,T=Date.UTC(2026,3,2,17);
const sample={id:'a',enteredAt:T,basis:'capture',importedAt:T,groups:['g'],source:{id:'a',symbol:'AAAUSDT',timeMs:T,timeLabel:'',fallbackZone:''}} as QualitySample;
const def={id:'cross-test',name:'test',short:'test',formula:'raw = C',scale:1,unit:'',definition:'',positive:'1',control:'0',interval:'5m' as const};
const version='sell-down-cross-v1' as const;
function plan(start?:number,hours?:number,n=1):QualityGroup{
  return {id:'g',label:'test',metric:'raw',execution:'intrabar-1m',snapshot:{featureId:def.id,definitionKey:definitionKey(def),statistic:'raw',interval:'5m',scale:1,threshold:105,direction:'<',average:0,cbi2:0,startAverage:0,previousAverage:0,cutoffMs:T},
    rule:{metric:'raw',direction:'<',threshold:105,downCross:start==null?{version,mode:'point'}:{version,mode:'range',start,...(hours==null?{}:{hours})},
      ...(n>1?{triggerCount:{version:'independent-trigger-v1',n}}:{})}};
}
function run(g:QualityGroup,seq:number[],k=seq.length,prior?:QualityResult){
 return evaluateQualitySample(sample,g,0,T+k*M,async(_row,a,b,p)=>Array.from({length:(b-a)/p.step},(_,i)=>{
  const openTime=a+i*p.step,j=(openTime+p.step-T)/M-1,close=seq[j]??100,open=seq[j-1]??100;
  return {openTime,open,close,high:Math.max(close,open),low:Math.min(close,open),volume:1,quoteVolume:100,takerBuyVolume:.5,takerBuyQuoteVolume:50,refClose:100};
 }),new AbortController().signal,prior);
}
it.each([
 ['below from entry',plan(),[103,104,102,99,99],null],
 ['strict end',plan(),[103,105,105,104,104],4],
 ['arm once',plan(110),[106,110,108,105,104,108],5],
 ['timeout',plan(110,3/60),[110,108,107,105,103,98],null],
 ['latest start',plan(110,3/60),[110,108,110,107,105,103,98],6],
 ['must rearm',plan(110,undefined,2),[110,103,102,104,108,102,103],null],
 ['second',plan(110,undefined,2),[110,103,102,104,108,102,110,103,101],8],
 ['resume long',plan(110),[110,...Array(76).fill(106),104,103],78],
 ['closed', {...plan(110),execution:undefined},[100,100,100,100,110,100,100,100,100,104,105],10],
] as [string,QualityGroup,number[],number|null][])('%s one-shot and resumed',async(_,g,seq,expected)=>{
  const check=(r:QualityResult)=>{
    expect(r.status,r.reason).toBe(expected==null?'open':'closed');
    if(expected!=null)expect(r.endTime).toBe(T+expected*M);
  };
  check(await run(g,seq));
  for(const split of new Set([1,Math.floor(seq.length/2),seq.length-1])){
    const prior=await run(g,seq,split);
    expect(prior.status).toBe('open');
    check(await run(g,seq,seq.length,JSON.parse(JSON.stringify(prior))));
  }
});
it('locks the cross in version and result identities, rejects invalid rules',()=>{
 const frozen=freezeQualityPlan(plan(110));
 expect(planVersionChanges(frozen)).toEqual([]);
 const copy=structuredClone(frozen);delete copy.rule!.downCross;
 expect(planVersionChanges(copy).length).toBeGreaterThan(0);
 expect(qualityResultKey(sample,frozen,0)).not.toBe(qualityResultKey(sample,copy,0));
 for(const bad of [plan(105),plan(104),plan(110,0),plan(110,-1),plan(110,NaN)])expect(()=>validateQualityExitRule(bad.snapshot,bad.rule)).toThrow();
});

it('rejects crossing in legacy engine, holds qualifying evidence only for confirmation',async()=>{
 const {DownCrossTracker,crossFields}=await import('../qualityDownCross');
 const {withLegacyEngine}=await import('../qualityLegacyEngine');
 const g=plan(110);Object.assign(g.rule!,crossFields({mode:'range',start:'110'},105));
 expect(()=>withLegacyEngine(g)).toThrow('旧引擎');
 const stage={afterAdditions:1,label:g.label,metric:g.metric,rule:g.rule!,snapshot:g.snapshot};
 const saved=freezeQualityPlan({...g,rule:undefined,sellStages:[stage]});
 expect(planVersionChanges(saved)).toEqual([]);
 expect(saved.frozenVersions!.some(x=>x.key==='sell-down-cross-addition-1')).toBe(true);
 for(const confirm of [true,false]){
  const tracker=new DownCrossTracker();
  const read=(t:number,x:number)=>tracker.read(g.rule!,'a',t,x,1,confirm).evidence;
  expect(read(1,110)).toBeUndefined();expect(read(2,103)).toBeDefined();
  expect(!!read(3,101)).toBe(confirm);expect(read(4,105)).toBeUndefined();expect(read(5,103)).toBeUndefined();
  expect(read(6,110)).toBeUndefined();expect(read(8,104)).toBeUndefined();
 }
});

import {HOLDING_COMPASS_VERSION as compassVersion,type HoldingCompass} from '../holdingCompass';
import {CROSSING_VERSION,ORIGIN_AGE_VERSION} from '../crossing';
function cooking(compass:HoldingCompass,direction:'<'|'>'='<',n=1):QualityGroup{
 const g=plan();
 return {...g,rule:undefined,holdingVetoes:[{kind:'indicator',id:'v1',label:'avg_2',enabled:true,metric:'raw',snapshot:g.snapshot,
  direction,threshold:105,compass,...(n>1?{triggerCount:{version:'independent-trigger-v1',n}}:{})}]};
}
const point={version:compassVersion,mode:'point'} as const;
const interval={version:compassVersion,mode:'cross',crossing:{version:CROSSING_VERSION,start:110,hours:3/60}} as const;
const origin={version:compassVersion,mode:'origin',originCrossing:{version:ORIGIN_AGE_VERSION,ageEnabled:true,ageHours:2/60,
  requireTarget:true,start:110,minHours:1/60,maxHours:3/60,priorHours:1/60,priorExtreme:111,allowPullback:true,retain:true}} as const;
it.each([
 ['already low',cooking(point),[100,101,103,102],null],
 ['first down',cooking(point),[102,105,105,104,101],4],
 ['first up',cooking(point,'>'),[102,105,106,107],3],
 ['two down',cooking(point,'<',2),[106,104,102,105,103,102],5],
 ['touch',cooking(interval),[110,105,111,107,109,105,103],6],
 ['expired',cooking(interval),[111,110,108,107,105,104],null],
 ['origin',cooking(origin),[111,110,109,105,104],4],
 ['too early',cooking(origin),[111,105,104,103],null],
 ['range',cooking({version:compassVersion,mode:'range',range:{min:104,max:105}},'<',2),[105,104,107,105,104],4],
] as [string,QualityGroup,number[],number|null][])('holding compass %s',async(_,g,seq,expected)=>{
 const check=(result:QualityResult)=>{
   expect(result.status,result.reason).toBe(expected==null?'open':'closed');
   if(expected!=null){
     expect(result.endTime).toBe(T+expected*M);
     expect(result.exitSnapshot?.cause?.compass).toEqual(g.holdingVetoes![0].compass);
   }
 };
 check(await run(g,seq));
 for(let split=1;split<seq.length;split++){
   const prior=await run(g,seq,split);
   expect(prior.status).toBe('open');
   check(await run(g,seq,seq.length,JSON.parse(JSON.stringify(prior))));
 }
});
it('separates main, simultaneous vetoes and frozen plan versions',async()=>{
 const g=cooking(interval);
 g.rule=plan(119).rule;
 g.holdingVetoes!.push({...cooking(point,'<',2).holdingVetoes![0],id:'v2'});
 const saved=freezeQualityPlan(g);
 const copy=structuredClone(saved);
 delete copy.holdingVetoes![0].compass;
 expect(planVersionChanges(saved)).toEqual([]);
 expect(planVersionChanges(copy).length).toBeGreaterThan(0);
 expect(qualityResultKey(sample,g,0)).not.toBe(qualityResultKey(sample,copy,0));
 const result=await run(g,[106,102,107,104,102]);
 expect(result.exitSnapshot?.cause?.id).toBe('v2');
 expect(result.reason).toContain('单点下穿');
});

const duration={version:'holding-compass-v2',mode:'duration',hours:1} as const;
it('持续时间严格超过一小时才退出，持仓前不累计，恢复计时与整段一致',async()=>{
 const g=cooking(duration);
 const seq=[106,...Array(63).fill(103)];
 const prior=await run(g,seq,62);
 expect(prior.status,prior.reason).toBe('open');
 for(const result of [await run(g,seq),await run(g,seq,64,JSON.parse(JSON.stringify(prior)))]){
   expect(result.status,result.reason).toBe('closed');
   expect(result.endTime).toBe(T+63*M);
   expect(result.reason).toContain('持续低于 105');
   expect(result.exitSnapshot?.cause?.compass).toEqual(duration);
 }
 const frozen=freezeQualityPlan(g);
 expect(planVersionChanges(frozen)).toEqual([]);
 const changed=structuredClone(frozen);
 changed.holdingVetoes![0].compass={...duration,hours:2};
 expect(planVersionChanges(changed).length).toBeGreaterThan(0);
 expect(qualityResultKey(sample,g,0)).not.toBe(qualityResultKey(sample,changed,0));
});
it('持续时间回到阈值重算，每段只计一次',async()=>{
 const g=cooking({...duration,hours:1/60},'>',2);
 const seq=[107,106,105,106,106,106,106,107,105,107,107,107,107];
 const prior=await run(g,seq,11);
 expect(prior.status,prior.reason).toBe('open');
 const result=await run(g,seq,13,JSON.parse(JSON.stringify(prior)));
 expect(result.status,result.reason).toBe('closed');
 expect(result.endTime).toBe(T+12*M);
});

it('主卖出持续时间分段恢复，退出证据包含起止时间，按指定方向核验',async()=>{
 const {crossFields}=await import('../qualityDownCross');
 for(const sign of [1,-1]){
   const direction=sign>0?'>' as const:'<' as const;
   const g=plan();
   g.rule={metric:'raw',direction,threshold:105,...crossFields({mode:sign>0?'duration-up':'duration-down',hours:'1'},105)};
   const seq=[105,...Array(63).fill(105+sign)];
   const prior=await run(g,seq,62);
   expect(prior.status,prior.reason).toBe('open');
   for(const r of [await run(g,seq),await run(g,seq,64,JSON.parse(JSON.stringify(prior))) ]){
     expect(r.status,r.reason).toBe('closed');
     expect(r.endTime).toBe(T+63*M);
     expect(r.exitSnapshot?.downCross).toMatchObject({start:{at:T+2*M},end:{at:T+63*M},hits:1});
   }
   const frozen=freezeQualityPlan(g);
   expect(planVersionChanges(frozen)).toEqual([]);
   expect(()=>validateQualityExitRule(g.snapshot,{...g.rule,direction:direction==='>'?'<':'>'})).toThrow();
 }
});

it('带方向的两因素 ADX avg_2 持续低于 0 超过一小时才卖出，主卖出和消防独立复核',async()=>{
 const {DIRECTIONAL_TWO_ADX_DEF}=await import('../../deepDig/features');
 const {makeQualitySellPlan}=await import('../qualitySellPlans');
 const {crossFields}=await import('../qualityDownCross');
 const base=makeQualitySellPlan('directional-two-adx-v1:avg_DIRECTIONAL_TWO_ADX_2','<',0,[DIRECTIONAL_TWO_ADX_DEF]);
 const main:QualityGroup={...base,execution:'intrabar-1m',rule:{...base.rule!,...crossFields({mode:'duration-down',hours:'1'},0)}};
 const fire:QualityGroup={...base,execution:'intrabar-1m',rule:undefined,holdingVetoes:[{
   kind:'indicator',id:'duration',label:base.label,enabled:true,metric:base.metric,snapshot:base.snapshot,direction:'<',threshold:0,compass:duration
 }]};
 const load:Parameters<typeof evaluateQualitySample>[4]=async(_row,from,end,p)=>Array.from({length:(end-from)/p.step},(_,i)=>{
   const openTime=from+i*p.step,open=100-(openTime-T)/M*.01,close=open-p.step/M*.01;
   return {openTime,open,close,high:open+.01,low:close-.01,volume:10*p.step/M,takerBuyVolume:null};
 });
 for(const g of [main,fire]){
   const frozen=freezeQualityPlan(g);
   const read=(minutes:number,prior?:QualityResult)=>evaluateQualitySample(sample,frozen,0,T+minutes*M,load,new AbortController().signal,prior);
   const partial=await read(60);
   expect(partial.status,partial.reason).toBe('open');
   for(const r of [await read(62),await read(62,JSON.parse(JSON.stringify(partial)))]){
     expect(r.status,r.reason).toBe('closed');
     expect(r.exitSnapshot?.observedAt).toBe(T+61*M);
     expect(r.reason).toContain('持续低于 0');
   }
 }
});
