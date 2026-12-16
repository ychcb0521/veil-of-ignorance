import {freezeQualityPlan,freezeSavedPlans,planVersionChanges} from '@/lib/fish/qualityPlanVersions';
import { expect, it } from 'vitest';
import { definitionKey } from '@/lib/deepDig/features';
import { evaluateQualitySample, qualityResultKey, type QualityGroup, type QualitySample } from '@/lib/fish/quality';
import { defaultQualityAddition, validateQualityAddition } from '@/lib/fish/qualityAddition';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { FishReconstructionLoader } from '@/lib/fish/reconstruction';
import {mirrorHardStopStage} from '@/lib/fish/qualityMirrorHardStopStages';

const M=60000,T=Date.UTC(2026,9,29);
const def={id:'test-add',name:'价格',short:'价格',definition:'',formula:'raw = C',scale:1,unit:'',positive:'1',control:'0',interval:'1m' as const};
const snapshot={featureId:def.id,featureName:def.name,featureShort:def.short,definitionKey:definitionKey(def),statistic:'raw',interval:'1m',scale:1,threshold:100,direction:'>' as const,average:100,cbi2:100,startAverage:100,previousAverage:99,cutoffMs:T};
const row:QualitySample={id:'a',enteredAt:T,basis:'capture',importedAt:T,groups:[],source:{id:'a',symbol:'TESTUSDT',timeMs:T,timeLabel:'',fallbackZone:'',fish:snapshot}};
function group():QualityGroup {return {id:'g',label:'卖出',metric:'raw',snapshot,execution:'intrabar-1m',rule:{metric:'raw',direction:'<',threshold:0},addition:{...defaultQualityAddition(),quantityMode:undefined,quantity:undefined,amountMode:'entry',amountUsdt:100,enabled:true,source:'custom',condition:{id:'add',label:'价格',metric:'raw',direction:'>',threshold:105,enabled:true,snapshot}}};}
const bar=(at:number,open=100,close=open,high=Math.max(open,close),low=Math.min(open,close)):ResearchBar=>({openTime:at,open,high,low,close,volume:1,quoteVolume:100,takerBuyVolume:.5,takerBuyQuoteVolume:50});
const load=(path:(at:number)=>ResearchBar):FishReconstructionLoader=>async(_row,from,to,p)=>Array.from({length:(to-from)/p.step},(_,i)=>{
 const at=from+i*p.step;if(p.step===M)return path(at);
 const list=Array.from({length:p.step/M},(_,j)=>path(at+j*M));return {...list[0],high:Math.max(...list.map(b=>b.high)),low:Math.min(...list.map(b=>b.low)),close:list.at(-1)!.close};
});
const run=(g:QualityGroup,path:FishReconstructionLoader,minutes=5,s=row)=>evaluateQualitySample(s,g,0,T+minutes*M,path,new AbortController().signal);
it('decimal grid of 1000 exact +-boundary replays per rule, one step past each boundary as control',async()=>{
 const drop:QualityGroup={...group(),addition:undefined,vetoFill:'stop',holdingVetoes:[{id:'d',kind:'drop-1m',direction:'>=',threshold:2,label:'drop',enabled:true}]};
 const mirror:QualityGroup={...group(),addition:undefined,vetoFill:'stop',mirrorTakeProfit:{enabled:true,gainPct:10,sellPct:50},holdingVetoes:[{id:'a',kind:'static-drawdown',direction:'>=',threshold:5,label:'after',enabled:true,mirrorStage:mirrorHardStopStage('after')}]};
 const data:any[]=[];
 for(let i=1;i<=1000;i++){
  const price=i/100;
  const result:any={price};
  for (const offset of [0,1]){
   const close=(i*98-offset)/10000,open=(i*110+offset)/10000,low=i*94/10000;
   const d=await run(drop,load(at=>at<T?bar(at,price):at===T?bar(at,price,close):bar(at,close)),3);
   const m=await run(mirror,load(at=>at===T+M?bar(at,open,price,open,low):bar(at,price)),2);
   if(!['open','closed'].includes(d.status)||!['open','closed'].includes(m.status)||!m.mirrorFill) throw Error(JSON.stringify({price,d:d.status,m:m.status,reason:d.reason+'/'+m.reason}));
   result['drop'+offset]=d.status;result['mirror'+offset]=m.status;
   if(d.status==='open')result['dropMissAt'+offset]=close;
   if(m.status==='open')result['mirrorMissAt'+offset]=open;
  }
  data.push(result);
 }
 for (const key of ['drop0','drop1','mirror0','mirror1']){
  const miss=data.filter(d=>d[key]==='open');
  console.log('grid',key,'sample',data.length,'still open',miss.length,'closed',data.length-miss.length,'first miss',miss[0]);
  expect(miss).toHaveLength(0);
 }
},120000);


function detector(pct:number):QualityGroup{
 const g=group();
 return {...g,addition:{...g.addition!,source:'detector',stricterPct:5,detectorPrerequisite:{enabled:true,stricterPct:pct}}};
}
it('valid 0% prerequisite runs like a positive increment',async()=>{
 const path=load(at=>at<T?bar(at):bar(at,100,111));
 const g=detector(0);validateQualityAddition(g.addition!);
 const r=await run(g,path), c=await run(detector(1),path);
 expect(c.additionFill?.at).toBe(T+M);expect(r.additionFill?.at).toBe(T+M);
});
it('10% prerequisite stated as >= in UI includes the equality boundary',async()=>{
 const g=detector(10);
 const path=(close:number)=>load(at=>at<T?bar(at):bar(at,100,close));
 const r=await run(g,path(110)), c=await run(g,path(110.01));
 expect(c.additionFill?.at).toBe(T+M);expect(r.status).toBe('open');expect(r.additionFill?.at).toBe(T+M);
});
it('exact open 110 at 10% mirror activates the stop at open',async()=>{
 const g:QualityGroup={...group(),addition:undefined,vetoFill:'stop',mirrorTakeProfit:{enabled:true,gainPct:10,sellPct:50},holdingVetoes:[{id:'a',kind:'static-drawdown',direction:'>=',threshold:5,label:'after',enabled:true,mirrorStage:mirrorHardStopStage('after')}]};
 const path=(open:number)=>load(at=>at===T+M?bar(at,open,100,open,94):bar(at));
 const r=await run(g,path(110),2), c=await run(g,path(110.01),2);
 expect(c.status).toBe('closed');expect(c.endPrice).toBe(95);expect(r.mirrorFill?.atOpen).toBe(true);expect(r.endPrice).toBe(95);
 const frozen=freezeQualityPlan(g);
 const old={...frozen,frozenVersions:frozen.frozenVersions!.filter(v=>v.key!=='holding-boundaries')};
 expect(planVersionChanges(old)).toEqual([]);
 expect(freezeQualityPlan(old).frozenVersions).toEqual(old.frozenVersions);
 expect(freezeSavedPlans([], [old])[0].frozenVersions).toEqual(old.frozenVersions);
 expect(qualityResultKey(row,old,0)).not.toBe(qualityResultKey(row,frozen,0));
 expect((await run(old,path(110),2)).status).toBe('open');
 expect((await run(frozen,path(110),2)).status).toBe('closed');
});

it('current calculator accepts both +10% equality and 0%',async()=>{
 const g=(pct:number):QualityGroup=>({...detector(pct),mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:50},addition:{...detector(pct).addition!,quantityMode:'calculator',quantity:1,repeat:false}});
 const path=(close:number)=>load(at=>at<T?bar(at,100,100,101,99):at===T?bar(at,100,close,close,99):bar(at,close,close,close+1,close-1));
 const z=await run(g(0),path(110),3), r=await run(g(10),path(110),3), c=await run(g(10),path(110.01),3);
 expect(z.additionFill?.at).toBe(T+M);expect(r.status).toBe('open');expect(r.additionFill?.at).toBe(T+M);expect(c.additionFill?.at).toBe(T+M);
});
it.each([1,5] as const)('exact 2% drop over %i minutes satisfies >= in rule',async n=>{
 const g:QualityGroup={...group(),addition:undefined,vetoFill:'stop',holdingVetoes:[{id:'d',kind:n===1?'drop-1m':'drop-5m',direction:'>=',threshold:2,label:'drop',enabled:true}]};
 const path=(close:number)=>load(at=>at<T+(n-1)*M?bar(at,8.45):at===T+(n-1)*M?bar(at,8.45,close):bar(at,close));
 const r=await run(g,path(8.281),n+6), c=await run(g,path(8.2809),n+6);
 expect(c.status).toBe('closed');expect(c.endTime).toBe(T+n*M);expect(r.status).toBe('closed');expect((await run(g,path(8.2811),n+6)).status).toBe('open');
});
