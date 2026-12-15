import {it,expect} from 'vitest';
import {evaluateQualitySample,qualityResultKey,newQualityStudy,type QualityGroup,type QualitySample} from '../quality';
import {FLOW_SELL_VERSION,flowExitReader} from '../qualityFlow';
import {FLOW_STEP as F} from '../turingFlow';
import {FishError} from '../shared';
import type {FishReconstructionLoader} from '../reconstruction';
import {freezeQualityPlan,planVersionChanges} from '../qualityPlanVersions';
import {saveQualityPlanTemplate,qualityPlanFromTemplate} from '../qualityPlanTemplates';
import {CBA_WEAK_VETO_VERSION} from '../qualityAdditionVeto';
import {createIndicatorEntryVetoReader} from '../qualityIndicatorEntryVeto';

const M=60000,T=Date.UTC(2026,10,9,12);
const sample:QualitySample={id:'flow-test',enteredAt:T,basis:'signal',importedAt:T,groups:[],
  source:{id:'flow',symbol:'FLOWUSDT',timeMs:T-M,timeLabel:'',fallbackZone:''}};
const group:QualityGroup={id:'g',label:'转弱测试',metric:'raw',snapshot:{average:1,cbi2:1,startAverage:1,previousAverage:1,cutoffMs:T,threshold:1}};
const signal=new AbortController().signal;
const load:FishReconstructionLoader=async(row,from,to,p)=>{
  if(p.step===F)expect(to).toBeLessThanOrEqual(row.timeMs);
  return Array.from({length:(to-from)/p.step},(_,i)=>{
    const openTime=from+i*p.step;
    const price=p.step===M?(openTime===T+F?103:100):openTime===T-F?120:openTime>=T?80:100+Math.sin(openTime/F);
    return {openTime,open:price,close:price,low:price-1,high:price+1,volume:1,quoteVolume:price,takerBuyVolume:.5,takerBuyQuoteVolume:price/2};
  });
};
for(const metric of ['cba','ctba'] as const)for(const execution of [undefined,'intrabar-1m'] as const){
  it(metric+' '+execution+' waits for the next open and persists independent sale evidence',async()=>{
    const plan:QualityGroup={...group,execution,flowExit:{version:FLOW_SELL_VERSION,[metric]:true}};
    const run=(now:number,previous?:Awaited<ReturnType<typeof evaluateQualitySample>>)=>evaluateQualitySample(sample,plan,0,now,load,signal,previous);
    const before=await run(T+F-M);
    expect(before.status,before.reason).toBe('open');
    expect(before.pendingExit).toBeUndefined();
    const pending=await run(T+F,before);
    expect(pending.pendingExit?.flowExit?.metric,pending.reason).toBe(metric);
    const result=await run(T+F+M,pending);
    expect(result).toMatchObject({status:'closed',endTime:T+F,endPrice:103,exitSnapshot:{flowExit:{metric}}});
    expect(result.exitReading!).toBeLessThanOrEqual(result.exitSnapshot!.flowExit!.avg2);
    expect(result.exitSnapshot!.previous!.reading).toBeGreaterThan(result.exitSnapshot!.flowExit!.previousAvg2);
    expect((await run(T+3*F)).endTime).toBe(T+F);
    const reader=flowExitReader(plan.flowExit!,{row:sample.source,load,signal,since:T+F});
    expect(await reader(T+F)).toBeUndefined();
    expect(await reader(T+2*F)).toBeUndefined();
  });
}
it('retains both switches and blocks changes to frozen sale rules',()=>{
  const plan=freezeQualityPlan({...group,flowExit:{version:FLOW_SELL_VERSION,cba:true,ctba:true}});
  const saved=saveQualityPlanTemplate(newQualityStudy(T),plan,'转弱',T),before=JSON.stringify(saved);
  const copy=qualityPlanFromTemplate({...saved.planTemplates![0],plan:saved.planTemplates![0].plan!},'copy');
  expect(copy.flowExit).toEqual(plan.flowExit);
  expect(planVersionChanges(copy)).toEqual([]);
  delete copy.flowExit!.ctba;
  expect(planVersionChanges(copy).length).toBeGreaterThan(0);
  expect(qualityResultKey(sample,copy,0)).not.toEqual(qualityResultKey(sample,plan,0));
  expect(JSON.stringify(saved)).toBe(before);
});
it('only vetoes while awaiting the first actual fill',async()=>{
  const read=createIndicatorEntryVetoReader([{kind:'cba-weak',enabled:true,flowVersion:CBA_WEAK_VETO_VERSION}],{row:sample.source,load,signal});
  expect((await read(T+F)).hit?.kind).toBe('cba-weak');
  expect((await read(T+F+M)).hit?.kind).toBe('cba-weak');
  expect(await read(T+F+M,false)).toEqual({});
});
it('does not prevent ordinary protective exits on incomplete flow history',async()=>{
  const missing:FishReconstructionLoader=async(...args)=>{
    if(args[3].step===F)throw new FishError('history','history');
    return load(...args);
  };
  const plan:QualityGroup={...group,execution:'intrabar-1m',flowExit:{version:FLOW_SELL_VERSION,cba:true},mirrorTakeProfit:{enabled:true,gainPct:2,sellPct:100}};
  const result=await evaluateQualitySample(sample,plan,0,T+2*F,missing,signal);
  expect(result.status,result.reason).toBe('closed');
  expect(result.exitSnapshot?.flowExit).toBeUndefined();
  expect(result.endTime).toBe(T+F);
});
