import {it,expect} from 'vitest';
import {phaseDefinitions,phaseChoices,phaseReader,phaseIndex} from '../entryPhases';
import {compileFishPreference} from '../scanPlan';
import {qualityFilterMenuChoices,makeQualityBuyFilter} from '../qualityFilters';
import {makeQualitySellPlan} from '../qualitySellPlans';
import {qualityMetricPlan} from '../quality';
import {evaluateFishProgram,classifyFishProgram} from '../algorithm';
import type {EntryPeriodSignal} from '../../entryPeriodSignals';
import {freezeSavedPlans,planVersionChanges,qualityPlanVersions} from '../qualityPlanVersions';
import {findQualityIntrabarExit} from '../qualityIntrabar';
import {findQualityAdditionTrigger} from '../qualityAdditionScan';
import {EVENT_MIRROR_MODE} from '../qualityMirror';
import {readQualityMetricAt} from '../qualityEntry';

const row={symbol:'ETHUSDT'};
const period=(timeMs:number,endTimeMs?:number,symbol='ETH',market='crypto')=>({symbol,timeMs,entryPeriod:{market,endTimeMs}} as EntryPeriodSignal);
const index=phaseIndex([period(10,30),period(10),period(20,40),period(40,50),period(70),period(80,90,'BTC/USDT'),period(60,65,'ETH','us')]);
it('合并相邻或嵌套进场，按最新记录结束，未知不冒充退场，隔离美股与 BTC',()=>{
  const [enter,exit]=phaseDefinitions.map(d=>phaseReader(row,d.id,'EP_SELF_SWITCH',index));
  expect([9,10,11,20,40,50,60,70,80].map(enter)).toEqual([NaN,1,0,0,0,0,0,1,0]);
  expect([0,30,40,50,51,70].map(exit)).toEqual([NaN,0,0,1,0,0]);
  expect(phaseReader(row,phaseDefinitions[1].id,'EP_SELF',index)(69)).toBe(1);
  expect(phaseReader(row,phaseDefinitions[0].id,'EP_BTC_SWITCH',index)(80)).toBe(1);
});
it('捕捞仅切换时入选',()=>{
  for(const def of phaseDefinitions){
    const pref={statistic:'EP_SELF_SWITCH',direction:'>' as const,threshold:'0',constraints:[]};
    expect(()=>compileFishPreference(def,{...pref,statistic:'EP_SELF'})).toThrow();
    const p=compileFishPreference(def,pref);
    expect(p.step).toBe(60000);
    const bars=Array.from({length:p.N},(_,i)=>({openTime:i*p.step,open:1,high:1,low:1,close:1,volume:10,quoteVolume:10,takerBuyVolume:null,phaseValue:i===p.N-1?1:NaN}));
    const run=()=>classifyFishProgram('ETHUSDT',bars,evaluateFishProgram(bars,p),p.N*p.step,p);
    expect(run().outcome).toBe('hit');
    bars.at(-1)!.phaseValue=0;
    expect(run().outcome).toBe('below');
  }
});
it('安检、加仓与卖出镜像快照保留四种读数',()=>{
  for(const def of phaseDefinitions)for(const {name} of phaseChoices){
    const key=def.id+':'+name;
    expect(qualityFilterMenuChoices(phaseDefinitions).some(c=>c.key===key)).toBe(true);
    for(const v of [makeQualityBuyFilter(key,'>',0,true,[]),makeQualitySellPlan(key,'>',0,[])]){
      const {plan}=qualityMetricPlan(v.snapshot,name);
      expect(plan.statisticName).toBe(name);
      expect(plan.phase).toBe(true);
    }
  }
});
it('收盘切换只命中一次，覆盖安检、卖出、镜像和加仓',async()=>{
  const def=phaseDefinitions[0],metric='EP_BTC_SWITCH';
  const sell=makeQualitySellPlan(def.id+':'+metric,'>',0,[]);
  const frozen=freezeSavedPlans(undefined,[sell])[0];
  expect(qualityPlanVersions(sell).some(v=>v.key==='entry-period-v1')).toBe(true);
  expect(planVersionChanges(JSON.parse(JSON.stringify(frozen)))).toHaveLength(0);
  const {snapshot}=sell;
  const plan=qualityMetricPlan(snapshot,metric).plan;
  const step=plan.step,close=step*5500000,end=close+step*2;
  const signal=new AbortController().signal;
  const row={symbol:'AAAUSDT',id:'sample',timeMs:end,timeLabel:'',fallbackZone:''};
  const load:import('../reconstruction').FishReconstructionLoader=async(_,from,cut,p)=>{
    const dt=p.step;
    return Array.from({length:(cut-from)/dt},(_,i)=>{
      const openTime=from+i*dt;
      return {openTime,open:12,high:12,low:12,close:12,volume:5,quoteVolume:60,takerBuyVolume:null,
        phaseValue:openTime+dt===close?1:0};
    });
  };
  const rule={metric,direction:'>' as const,threshold:0};
  const options={plan,load,row,signal,entry:close-step,since:close-step,end,resumed:false,scale:1};
  expect(await readQualityMetricAt(row,snapshot,metric,close-60000,'intrabar',load,end,signal,'买入')).toMatchObject({value:0,at:close-step});
  expect((await findQualityIntrabarExit({...options,rule})).trigger).toMatchObject({at:close,reading:1});
  expect(await findQualityAdditionTrigger({...options,candidates:[{plan,scale:1,label:'大盘',...rule}]})).toMatchObject({at:close,reading:1});
  const mirror=await findQualityIntrabarExit({...options,conditions:[{plan,scale:1,eventIndex:0,rule}],
    holding:{entry:10,peak:12,minimum:10,dynamic:0},
    vetoes:[{id:'dd',label:'回撤',direction:'>=',threshold:10,kind:'static-drawdown',enabled:true}],
    mirror:{enabled:true,gainPct:0,sellPct:0,mode:EVENT_MIRROR_MODE,
      event:{match:'any',stop:'static',feePct:0.05,indicators:[{snapshot,label:'大盘',rule}]}}});
  expect(mirror.mirrorFill).toMatchObject({at:close,price:12});
});
