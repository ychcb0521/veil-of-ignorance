import {durationMs,firstDurationHit} from './crossing';
import {requiredCount,type Counted} from './triggerCount';
import {withinCaptureLimit} from './thresholdRange';
import type {HoldingCompass} from './holdingCompass';
import type {QualityOperator} from './qualityVeto';

type Reading={at:number;reading:number};
type State=Reading & {
  since?:number; hits:number; active?:boolean; anchor?:Reading;
  originAt?:number; priorBars?:number; extreme?:number;
};
export type CompassState=Record<string,State>;
type Rule=Counted & {direction:QualityOperator;threshold:number;compass:HoldingCompass};
const HOUR=3600000;

// One history per active row. Truncate at the winning fill, even if another
// indicator already scanned past an addition or an earlier competing exit.
export class HoldingCompassTracker {
  private readonly history=new Map<string,State[]>();
  constructor(private readonly prior:CompassState={}){}
  read(rule:Rule,key:string,at:number,reading:number,step:number){
    const states=this.history.get(key)??[];
    const last=states.at(-1)??this.prior[key];
    if(last && at<=last.at)return {met:false};
    const prev=last&&last.at+step===at?last:undefined;
    const next:State={at,reading,hits:last?.hits??0};
    const sign=rule.direction==='>'?1:-1;
    const x=sign*reading, target=sign*rule.threshold;
    const c=rule.compass;
    let hit=false;
    if(c.mode==='duration'){
      if(Number.isFinite(x) && x>target){
        next.since=prev?.since??at;
        hit=firstDurationHit(next.since,at,step,durationMs(c.hours));
      }
    }else if(c.mode==='point'){
      hit=!!prev && sign*prev.reading<=target && x>target;
    }else if(c.mode==='range'){
      next.active=withinCaptureLimit(reading,{range:c.range,direction:'>',threshold:0},1);
      hit=next.active&&!prev?.active;
    }else if(c.mode==='cross'){
      const {start,hours}=c.crossing;
      if(x<sign*start)next.anchor={at,reading};
      else if(prev?.anchor && at-prev.anchor.at<=hours*HOUR){
        if(x>=target)hit=true;
        else next.anchor=prev.anchor;
      }
    }else{
      // Streaming equivalent of originSeries. Each fire condition exits independently,
      // so the first reach is also the decision time. Retention never adds a second hit.
      const o=c.originCrossing,axis=sign*o.start;
      const previous=prev?sign*prev.reading:NaN;
      if(x<axis){
        next.priorBars=(previous<axis?prev?.priorBars??0:0)+1;
        next.extreme=previous<axis?Math.min(prev?.extreme??x,x):x;
      }else{
        const origin=previous<axis?at:prev?.originAt;
        if(origin!=null && (o.allowPullback||x>=previous)){
          if(o.strictTarget?x>target:x>=target){
            const hours=(at-origin)/HOUR;
            hit=(!o.ageEnabled||hours<=o.ageHours!)&&hours>=(o.minHours??0)&&hours<=(o.maxHours??Infinity)
              &&(prev?.priorBars??0)*step/HOUR>=(o.priorHours??0)
              &&(o.priorExtreme===undefined||prev!.extreme!<=sign*o.priorExtreme);
          }else{
            next.originAt=origin;
            next.priorBars=prev?.priorBars;
            next.extreme=prev?.extreme;
          }
        }
      }
    }
    if(hit)next.hits++;
    states.push(next);
    this.history.set(key,states);
    return {met:hit&&next.hits>=requiredCount(rule),previous:prev?{at:prev.at,reading:prev.reading}:undefined};
  }
  snapshot(end:number){
    const state:CompassState={};
    for(const [key,states] of this.history){
      let i=states.length-1;
      while(i>=0&&states[i].at>end)i--;
      const last=states[i]??this.prior[key];
      if(last&&last.at<=end)state[key]=last;
    }
    return Object.keys(state).length?{holdingCompassState:state}:{};
  }
}
