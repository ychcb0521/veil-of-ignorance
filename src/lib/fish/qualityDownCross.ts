import {durationMs,durationText,firstDurationHit,validateDuration} from './crossing';
import {requiredCount,type Counted} from './triggerCount';

export const DOWN_CROSS_VERSION='sell-down-cross-v1';
export const SELL_DURATION_VERSION='sell-duration-v1';
export type DownCross = {version:typeof SELL_DURATION_VERSION;mode:'duration-down'|'duration-up';hours:number} | {version:typeof DOWN_CROSS_VERSION} & (
  {mode:'point'} | {mode:'range'; start:number; hours?:number});
export interface DownCrossDraft {mode:DownCross['mode']; start?:string; hours?:string}
type Rule = Counted & {direction:string;threshold:number;downCross?:DownCross;version?:string};
type Observation={at:number;reading:number};
export interface CrossEvidence {start:Observation; end:Observation; hits:number; rule:DownCross; threshold:number}
export interface CrossState extends Observation {key:string;hits:number;armed?:Observation;confirmation?:CrossEvidence}

export function checkDownCross(rule:Rule) {
  const c=rule.downCross;
  if(c?.version===SELL_DURATION_VERSION){
    if((rule.version!=null && rule.version!==SELL_DURATION_VERSION) ||
       (c.mode!=='duration-up' && c.mode!=='duration-down') || rule.direction!==(c.mode==='duration-up'?'>':'<') ||
       !Number.isFinite(rule.threshold) || 'start' in c)throw Error('持续时间须设置有效方向和单一阈值');
    validateDuration(c.hours);
    requiredCount(rule);
    return;
  }
  if(c===undefined){
    if(rule.version===SELL_DURATION_VERSION)throw Error('缺少卖出持续时间条件');
    if(rule.version===DOWN_CROSS_VERSION)throw Error('缺少卖出下穿条件');
    return;
  }
  if(!c || c.version!==DOWN_CROSS_VERSION || !['point','range'].includes(c.mode) ||
    (rule.version!=null&&rule.version!==DOWN_CROSS_VERSION) || rule.direction!=='<' || !Number.isFinite(rule.threshold))throw Error('下穿只适用于数值指标，须填写有效终点并使用支持的下穿版本');
  if(c.mode==='point' && ('start' in c || 'hours' in c))throw Error('单点下穿不能设置区间参数');
  if(c.mode==='range'){
    if(!Number.isFinite(c.start)||c.start<=rule.threshold)throw Error('区间下穿起点须大于终点');
    if(c.hours!==undefined && (!Number.isFinite(c.hours)||!Number.isFinite(c.hours*3600000)||c.hours<=0))throw Error('下穿时限须为正数，留空不限时');
  }
  requiredCount(rule);
}
export function crossDraft(c?:DownCross):DownCrossDraft|undefined {
  if(c?.version===SELL_DURATION_VERSION)return {mode:c.mode,hours:String(c.hours)};
  return c?.mode==='range'?{mode:c.mode,start:String(c.start),hours:c.hours?.toString()}:c?{mode:c.mode}:undefined;
}
export function crossFields(d:DownCrossDraft|undefined,threshold?:number){
  if(!d)return {};
  if(d.mode==='duration-up'||d.mode==='duration-down'){
    const downCross:DownCross={version:SELL_DURATION_VERSION,mode:d.mode,hours:Number(d.hours)};
    checkDownCross({direction:d.mode==='duration-up'?'>':'<',threshold:threshold??NaN,downCross});
    return {version:SELL_DURATION_VERSION,downCross} as const;
  }
  const downCross:DownCross=d.mode==='point'?{version:DOWN_CROSS_VERSION,mode:'point'}:
    {version:DOWN_CROSS_VERSION,mode:d.mode,start:d.start?.trim()?Number(d.start):NaN,...(d.hours?.trim()?{hours:Number(d.hours)}:{})};
  checkDownCross({direction:'<',threshold:threshold??NaN,downCross});
  // Older validators reject unsupported rule versions before treating the operator as a plain '<'.
  return {version:DOWN_CROSS_VERSION,downCross} as const;
}
export function sellThresholdText(rule:{direction:string;threshold:number;downCross?:DownCross}){
  const c=rule.downCross;
  if(!c)return rule.direction+' '+rule.threshold;
  if(c.version===SELL_DURATION_VERSION)return durationText(c.mode==='duration-up'?'>':'<',rule.threshold,c.hours);
  if(c.mode==='point')return '单点下穿 '+rule.threshold+'（前值 ≥，当前 <）';
  return '区间下穿 ≥ '+c.start+' → < '+rule.threshold+(c.hours!==undefined?'（'+c.hours+' 小时内）':'（不限时）');
}

// A competing exit or addition can truncate a window after it was scanned.
export class DownCrossTracker {
  private readonly states:CrossState[]=[];
  constructor(private readonly prior?:CrossState){}
  read(rule:Rule,key:string,at:number,reading:number,step:number,holdForConfirmation=false) {
    const c=rule.downCross!;
    const last=this.states.at(-1)??this.prior;
    const same=last?.key===key?last:undefined;
    if(same && at<=same.at)return {previous:undefined,evidence:undefined};
    const prev=same && same.at+step===at?same:undefined;
    const point={at,reading};
    const next:CrossState={key,at,reading,hits:same?.hits??0};
    if(c.version===SELL_DURATION_VERSION){
      if(Number.isFinite(reading) && (c.mode==='duration-up'?reading>rule.threshold:reading<rule.threshold)){
        const start=prev?.armed??point;
        next.armed=start;
        if(firstDurationHit(start.at,at,step,durationMs(c.hours))){
          next.hits++;
          if(next.hits>=requiredCount(rule))next.confirmation={start,end:point,hits:next.hits,rule:c,threshold:rule.threshold};
        }else if(holdForConfirmation&&prev?.confirmation)next.confirmation=prev.confirmation;
      }
      this.states.push(next);
      return {previous:prev?{at:prev.at,reading:prev.reading}:undefined,evidence:next.confirmation};
    }
    const level=c.mode==='point'?rule.threshold:c.start;
    const anchor=prev?.armed;
    const valid=anchor && (c.mode==='point'||c.hours===undefined||at-anchor.at<=c.hours*3600000);
    if(reading>=level)next.armed=point;
    else if(reading<rule.threshold){
      if(valid){
        next.hits++;
        if(next.hits>=requiredCount(rule))next.confirmation={start:anchor,end:point,hits:next.hits,rule:c,threshold:rule.threshold};
      }else if(holdForConfirmation&&prev?.confirmation)next.confirmation=prev.confirmation;
    }else if(valid)next.armed=anchor;
    this.states.push(next);
    return {previous:prev?{at:prev.at,reading:prev.reading}:undefined,evidence:next.confirmation};
  }
  snapshot(end:number){
    for(let i=this.states.length-1;i>=0;i--)if(this.states[i].at<=end)return {sellCrossState:this.states[i]};
    return this.prior && this.prior.at<=end?{sellCrossState:this.prior}:{};
  }
}
