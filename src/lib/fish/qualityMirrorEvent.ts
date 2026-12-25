import {defaultBoxBreak,BOX_BREAK_VERSION,createBoxStopReader} from './qualityBoxStop';
import {DownCrossTracker,sellThresholdText,type CrossState} from './qualityDownCross';
import {isMirrorI,NON_PROFIT_EXIT,eventMirrorFill,type MirrorEvent} from './qualityMirror';
import {isLimitedStaticDrawdownVeto,qualityConditionMet,type QualityHoldingVeto} from './qualityVeto';
import type {ResearchBar} from '../deepRsa/window';

export interface MirrorObservation {
  at:number;
  rows:{cross?:CrossState;matched:boolean;value?:number}[];
}
export function eventDrawdown(vetoes:readonly QualityHoldingVeto[]){
  const thresholds=vetoes.filter(v=>v.enabled && v.kind==='static-drawdown' &&
    v.direction==='>='&&!isLimitedStaticDrawdownVeto(v)&&v.mirrorStage?.stage!=='before').map(v=>v.threshold);
  if(thresholds.length&&thresholds.every(x=>x>0&&x<100))return Math.min(...thresholds);
}

/** Keep event observations separate from ordinary sellers and from each other.
 * A matched candle remains pending only until its next opening trade. */
export function eventReader(e:MirrorEvent,previous:MirrorObservation|undefined,
 o:Pick<Parameters<typeof createBoxStopReader>[0],'row'|'entry'|'since'|'load'|'signal'> & {paperLossGuard?:boolean;vetoes?:readonly QualityHoldingVeto[]}) {
  if(e.box&&e.box.version!==BOX_BREAK_VERSION)throw Error('镜像须使用原生防守线断裂');
  const rule=o.paperLossGuard?defaultBoxBreak([],'dbl5-guard-v1'):e.box;
  const box=rule?createBoxStopReader({paperLossGuard:o.paperLossGuard,row:o.row,entry:o.entry,since:o.since,load:o.load,signal:o.signal,
    vetoes:[{enabled:true,id:'event-guard',label:'镜像防守线',kind:'box-stop',direction:'>=',threshold:1,boxStop:rule}]}):undefined;
  const dd=eventDrawdown(o.vetoes??[]);
  if(e.stop!=='dbl5'&&dd==null)throw Error('事件镜像须启用镜像后有效的自由静态最大回撤');
  let guard:number|undefined, brokenAt:number|undefined;
  let observation=previous;
  const trackers=e.indicators.map((_,i)=>new DownCrossTracker(previous?.rows[i]?.cross));
  function observe(index:number,at:number,value:number,step:number){
    if(observation?.at!==at)observation={at,rows:e.indicators.map((_,i)=>({matched:false,cross:observation?.rows[i]?.cross}))};
    const {rule}=e.indicators[index];
    const matched=rule.downCross?!!trackers[index].read(rule,String(index),at,value,step).evidence:qualityConditionMet(value,rule.direction,rule.threshold);
    observation.rows[index]={matched,value,cross:trackers[index].snapshot(at).sellCrossState};
  }
  async function fill(minute:ResearchBar,cost:number){
    const at=minute.openTime;
    if(at<=o.entry)return;
    if(box)await box.read(minute,{openingOnly:true,onNativeGuard:(time,line,broken)=>{
      guard=line;
      if(broken)brokenAt=time;
    }});
    const labels:string[]=[];
    if(e.breakGuard&&brokenAt===at)labels.push('DBL-5 防守线断裂');
    if(observation?.at===at)observation.rows.forEach((row,i)=>{
      const v=e.indicators[i];
      if(isMirrorI(e.nonProfitExit)){
        // Four 15m rows track both thresholds regardless of the price on the previous candle.
        // The fifth row is a separate loss-only exit, including the entry candle's 5m close.
        if(i===4){
          if(minute.open>=cost)return;
        }else if(at-900000<=o.entry || (i<2)!==(minute.open<=cost))return;
      }
      if(row.matched)labels.push(v.label+' '+sellThresholdText(v.rule)+'（'+row.value+'）');
    });
    if(o.paperLossGuard&&!labels.length&&brokenAt===at&&at%300000===0&&minute.open>0&&minute.open<=cost)
      labels.push('DBL-5 亏损红叉');
    if(!labels.length||e.match==='all'&&labels.length!==e.indicators.length+Number(!!e.breakGuard))return;
    if((e.nonProfitExit===NON_PROFIT_EXIT||isMirrorI(e.nonProfitExit)) && minute.open>0 && minute.open<=cost){
      const exit:import('./qualityIntrabar').QualityTrigger={
        at,barOpenTime:at,atOpen:true,reading:minute.open,fillPrice:minute.open,
        cause:{kind:'indicator',id:e.nonProfitExit,label:labels.join('、')+' · 镜像亏损或平价全平',direction:'<=',threshold:cost}
      };
      return {exit};
    }
    return eventMirrorFill(e,at,cost,minute.open,labels.join('、'),dd,guard);
  }
  return {observe,fill,snapshot:()=>observation};
}
