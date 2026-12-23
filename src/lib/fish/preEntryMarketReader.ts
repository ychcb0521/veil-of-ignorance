import { TriggerCounts, requiredCount } from './triggerCount';
import { withinCaptureLimit } from './thresholdRange';
import { evaluateOnBars } from '../deepDig/features';
import { createFormulaEvaluationCache } from '../deepDig/formula';
import type { ResearchBar } from '../deepRsa/window';
import type { TradeSignal } from '../signalLibrary';
import { aggregateQualityMinute } from './qualityIntrabar';
import { qualityMetricPlan } from './quality';
import { qualityHistoryFrom, qualityInitializationPending, TURING_SCREENING_INITIALIZATION_VERSION } from './qualityInitialization';
import { completeZeroTradeBar, zeroTradeReadingPending } from './qualityZeroTrade';
import { isTuringCupSymbol } from '../turingCupSymbol';
import { qualityConditionMet } from './qualityVeto';
import { validateFishBars } from './shared';
import type { FishReconstructionLoader } from './reconstruction';
import { expressionConditions, type EntryMarketCondition, type EntryMarketExpression } from './preEntryThreeStage';
import { compileFishProgram, evaluateFishProgram, FISH_STATE_HOLD_TEXT } from './algorithm';

export interface EntryConditionReading { id:string; label?:string; at:number; value?:number; met?:boolean; pending?:string; zeroTrade?:boolean }
export function expressionResult(e:EntryMarketExpression,readings:ReadonlyMap<string,EntryConditionReading>):boolean|undefined {
  if('condition' in e)return e.condition.enabled?readings.get(e.condition.id)?.met:undefined;
  const values=e.children.filter(child=>expressionConditions(child).some(c=>c.enabled)).map(child=>expressionResult(child,readings));
  if(!values.length)return undefined;
  // Unknown cannot silently pass an exclusion. Evaluate the whole expression.
  if(e.join==='all')return values.includes(false)?false:values.includes(undefined)?undefined:true;
  return values.includes(true)?true:values.includes(undefined)?undefined:false;
}
export async function createPreEntryMarketReader(o:{condition:EntryMarketCondition;metricPlan?:ReturnType<typeof qualityMetricPlan>;row:TradeSignal;since:number;origin?:number;load:FishReconstructionLoader;signal:AbortSignal}) {
  const c=o.condition,base=o.metricPlan ?? qualityMetricPlan(c.snapshot,c.metric),scale=base.scale;
  const plan=c.originalDetector?compileFishProgram(base.plan.def,{...base.plan.settings,direction:c.direction as '<'|'>',constraints:c.originalDetector.constraints.filter(text=>text!==FISH_STATE_HOLD_TEXT).map((text,i)=>({id:'entry-detector-'+i,text,enabled:true}))}):base.plan;
  if(plan.unavailable)throw Error(plan.unavailable);
  const start=Math.floor(o.since/plan.step)*plan.step,from=qualityHistoryFrom(o.load,start-plan.warm*plan.step,plan.step);
  if(from<0)throw Error(c.label+'：指标预热历史不足');
  // The strength evaluator also needs the contemporaneous cross section.
  // Read whole closed bars once per scan chunk and index only up to each decision.
  let strength: {from:number; cut:number; output:ReturnType<typeof evaluateFishProgram>} | undefined;
  async function preload(until:number) {
    if (!(plan.strength||plan.phase)) return;
    const cut=Math.floor(until/plan.step)*plan.step;
    if (cut<start || strength && cut<=strength.cut) return;
    const begin=o.load.turingInitialization ? from : Math.max(from,(strength?.cut??start)-(plan.warm+1)*plan.step);
    if (begin>=cut) return;
    const bars=await o.load(o.row,begin,cut,plan,o.signal);
    validateFishBars(bars,cut,(cut-begin)/plan.step,plan.step);
    strength={from:begin,cut,output:evaluateFishProgram(bars,plan,undefined,o.row)};
  }
  let history=!(plan.strength||plan.phase)&&from<start?[...await o.load(o.row,from,start,plan,o.signal)]:[];
  if(!(plan.strength||plan.phase)&&from<start)validateFishBars(history,start,(start-from)/plan.step,plan.step);
  let partial:ResearchBar|undefined,cache=createFormulaEvaluationCache(),hadValue=false,observationOrigin=o.origin??o.since;
  // Reuse only the finite scalar until history changes. The current minute,
  // zero-volume rule and origin-dependent constraints are evaluated on every read.
  let closedValue: number | undefined;
  let counts=new TriggerCounts();
  const read=(at:number,minute:ResearchBar):EntryConditionReading=>{
    if ((plan.strength||plan.phase)) {
      const close=Math.floor(at/plan.step)*plan.step;
      if (!strength || close>strength.cut || close<=strength.from) return {id:c.id,at,pending:plan.phase?'等待进退场期信号':'等待已收盘的累积强度数据'};
      const i=(close-strength.from)/plan.step-1;
      const output=strength.output;
      const value=output.average[i]*scale;
      if (!Number.isFinite(value) || output.constraints.some(x=>!Number.isFinite(x[i]))) {
        return {id:c.id,at,pending:plan.phase?'进场期信号库无对应历史':'累积窗口或同期市场排名数据不足'};
      }
      if(isTuringCupSymbol(o.row.symbol)&&completeZeroTradeBar(minute))return {id:c.id,at,value,pending:'零成交分钟暂不准入',zeroTrade:true};
      let met=c.range ? withinCaptureLimit(value,{range:c.range,direction:'>',threshold:0},1) : qualityConditionMet(value,c.direction,c.threshold);
      if (c.originalDetector) {
        if (c.snapshot.range) met=withinCaptureLimit(value,{direction:c.snapshot.direction??'>',threshold:c.snapshot.threshold,range:c.snapshot.range},1)&&(c.originalDetector.useOriginalRange||met);
        if (output.constraints.some(x=>!x[i])) met=false;
      }
      return {id:c.id,at,value,met:counts.met(c,c.id,close,met)};
    }
    const bars=c.timing==='closed'?history:partial?[...history,partial]:history;
    if(!bars.length)return {id:c.id,at,pending:'等待指标首根已收盘数据'};
    let value = closedValue;
    if (value === undefined) {
      const out=evaluateOnBars(bars,plan.compiled,plan.def,cache).vars.get(plan.averageName),index=bars.length-1;
      // Only closed candles are immutable. partial is rebuilt on each push,
      // and trimming discards this cache together with the old time origin.
      cache.closedPrefix = history.length;
      const values=typeof out==='number'?[out]:out??[];
      value=(typeof out==='number'?out:out?.[index]??NaN)*scale;
      if(!Number.isFinite(value)){
        if(isTuringCupSymbol(o.row.symbol)&&plan.compiled.usesAmounts&&zeroTradeReadingPending(bars,values,typeof out==='number'?0:index))return {id:c.id,at,pending:'等待零成交后的有效读数',zeroTrade:true};
        if(!hadValue&&qualityInitializationPending(o.load,values,typeof out==='number'?0:index))return {id:c.id,at,pending:'等待指标初始化'};
        throw Error(c.label+'：指标存在缺失读数，不能越过缺口筛选');
      }
      if (c.timing === 'closed') closedValue = value;
    }
    hadValue=true;
    if(isTuringCupSymbol(o.row.symbol)&&completeZeroTradeBar(minute))return {id:c.id,at,value,pending:'零成交分钟暂不准入',zeroTrade:true};
    let met=c.range ? withinCaptureLimit(value,{range:c.range,direction:'>',threshold:0},1) : qualityConditionMet(value,c.direction,c.threshold);
    if(c.originalDetector){
      if(c.snapshot.range){
        const inRange=withinCaptureLimit(value,{direction:c.snapshot.direction??'>',threshold:c.snapshot.threshold,range:c.snapshot.range},1);
        met=inRange&&(c.originalDetector.useOriginalRange||met);
      }
      const output=evaluateFishProgram(bars,plan,undefined,o.row),i=bars.length-1,closedAt=bars[i].openTime+plan.step;
      const missing=output.constraints.filter(x=>!Number.isFinite(x[i]));
      if(missing.length){if(missing.every(x=>qualityInitializationPending(o.load,x,i)))return {id:c.id,at,value,pending:'等待原探测约束初始化'};throw Error(c.label+'：原探测约束读数缺失');}
      met=met&&!output.constraints.some(x=>!x[i]);
      if(plan.compiled.usesPrs6h&&!output.PRS6H_details?.find(r=>r.PRS6H_at===closedAt)?.PRS6H_event)met=false;
      const first=Math.floor(observationOrigin/plan.step)*plan.step+plan.step;
      if(plan.stateHold&&!((plan.stateHoldAlternatives??[plan.stateHold]).some(route=>closedAt>=first+(route.samples-1)*plan.step&&i>=route.samples-1&&output.average.subarray(i-route.samples+1,i+1).every(v=>Number.isFinite(v)&&v>route.threshold))))met=false;
    }
    return {id:c.id,at,value,met:counts.met(c,c.id,at,met)};
  };
  return {condition:c,plan,start,preload,resetObservationOrigin(at:number){observationOrigin=at;counts=new TriggerCounts();},push(minute:ResearchBar){
    if((plan.strength||plan.phase)||minute.openTime<start||o.load.turingInitialization?.version===TURING_SCREENING_INITIALIZATION_VERSION&&minute.openTime<from)return;
    partial=aggregateQualityMinute(partial,minute,plan.step);
    const at=minute.openTime+60000;
    // Closed-only conditions observe the just-closed candle at its boundary.
    if(at%plan.step===0){history.push(partial);partial=undefined;closedValue=undefined;}
  },read,trim(){
    if(!o.load.turingInitialization&&history.length>plan.warm+500){history=history.slice(-Math.max(1,plan.warm));cache=createFormulaEvaluationCache();closedValue=undefined;}
  }};
}
