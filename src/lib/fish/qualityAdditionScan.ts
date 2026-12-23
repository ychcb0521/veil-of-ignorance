import { TriggerCounts } from './triggerCount';
import { readBackgroundMetric } from './backgroundRuntime';
import { type FishRange, withinCaptureLimit } from '@/lib/fish/thresholdRange';
import { qualityHistoryFrom, qualityInitializationPending } from './qualityInitialization';
import { createIndicatorEntryVetoReader, warmIndicatorEntryVetoes } from './qualityIndicatorEntryVeto';
import {createVetoHistoryReader} from './qualityVetoHistory';
import type {QualityAdditionEntryVeto} from './qualityAdditionVeto';
/** Re-scan closed observations. All custom constraints must hold at one decision time. */
import { compileFishProgram, evaluateFishProgram, type FishProgram } from './algorithm';
import type { FishReconstructionLoader } from './reconstruction';
import type { TradeSignal } from '@/lib/signalLibrary';
import { fishDelay, validateFishBars } from './shared';
import type { AdditionIncreaseObservation, QualityAdditionFill,QualityAdditionObservation } from './qualityAddition';
import type {ResearchBar} from '@/lib/deepRsa/window';
export interface AdditionCandidate {triggerCount?: import('./triggerCount').Counted['triggerCount'];  inclusive?:boolean; captureRange?: FishRange; plan: FishProgram; scale: number; threshold: number; direction: '<' | '>'; metric: string; label: string; featureId?: string; definitionKey?: string }
const MINUTE=60000;
interface ScanOptions {
 candidates:AdditionCandidate[];required?:AdditionCandidate[];checkIncrease?:(at:number)=>Promise<AdditionIncreaseObservation[]|undefined>;row:TradeSignal;entry:number;end:number;notional?:number;quantity?:number;after?:number;
 entryVetoes?:readonly QualityAdditionEntryVeto[];
 allowCandidate?:(at:number)=>Promise<boolean>;
 priceAt?:ReadonlyMap<number,number>;priceGate?:{referencePrice:number;thresholdPct:number;basis:'real-average'|'cost-line'};
 load:FishReconstructionLoader;signal:AbortSignal;
}
function satisfiesCandidate(candidate:AdditionCandidate, reading:number) {
 const {direction,threshold,inclusive}=candidate;
 return direction==='>' ? (inclusive ? reading>=threshold : reading>threshold)
   : (inclusive ? reading<=threshold : reading<threshold);
}
function observation(candidate:AdditionCandidate,bars:readonly ResearchBar[],values:ReturnType<typeof evaluateFishProgram>,i:number,entry:number,load:FishReconstructionLoader):QualityAdditionObservation|undefined{
 const {plan}=candidate,at=bars[i].openTime+plan.step,first=Math.floor(entry/plan.step)*plan.step+plan.step,reading=values.average[i]*candidate.scale;
 const missing=[...(!Number.isFinite(reading)?[values.average]:[]),...values.constraints.filter(c=>!Number.isFinite(c[i]))];
 if(missing.length){if(plan.phase)return;if(missing.every(v=>qualityInitializationPending(load,v,i)))return;throw Error('加仓探测存在缺失读数，不能越过缺口判断加仓');}
 const prsEvidence=values.PRS6H_details?.find(r=>r.PRS6H_at===at);
 if(plan.compiled.usesPrs6h&&!prsEvidence?.PRS6H_event)return;
 if(candidate.captureRange&&!withinCaptureLimit(reading,{range:candidate.captureRange,threshold:candidate.threshold,direction:candidate.direction},1))return;
 if(!satisfiesCandidate(candidate,reading)||values.constraints.some(c=>!c[i]))return;
 if(plan.stateHold&&!(plan.stateHoldAlternatives??[plan.stateHold]).some(route=>at>=first+(route.samples-1)*plan.step&&i>=route.samples-1&&values.average.subarray(i-route.samples+1,i+1).every(v=>Number.isFinite(v)&&v>route.threshold)))return;
 return {...(prsEvidence?{prsEvidence}:{}),at,reading,threshold:candidate.threshold,direction:candidate.direction,metric:candidate.metric,label:candidate.label,featureId:candidate.featureId,definitionKey:candidate.definitionKey,barOpenTime:bars[i].openTime};
}
async function backgroundObservation(candidate:AdditionCandidate, o:ScanOptions, at:number):Promise<QualityAdditionObservation|undefined> {
 const {plan,threshold,direction,metric,label,featureId,definitionKey}=candidate;
 const value=await readBackgroundMetric(o.row,plan,at,o.load,o.signal);
 if(value.initializing)return;
 const reading=value.value;
 if(candidate.captureRange&&!withinCaptureLimit(reading,{range:candidate.captureRange,threshold,direction},1))return;
 if(!satisfiesCandidate(candidate,reading))return;
 return {at,reading,threshold,direction,metric,label,featureId,definitionKey,barOpenTime:value.barOpenTime,background:value.background};
}
/** At t use only the most recent fully closed bar, never the forming/future bar. */
function constraintReader(candidate:AdditionCandidate,o:ScanOptions){
 const {plan}=candidate;let cache:{from:number;to:number;bars:readonly ResearchBar[];values:ReturnType<typeof evaluateFishProgram>}|undefined;
 const read=async(at:number)=>{
  const closedAt=Math.floor(at/plan.step)*plan.step,barAt=closedAt-plan.step;
  if(closedAt<=o.entry)return;
  if(plan.unavailable)throw Error(plan.unavailable);
  if(plan.background)return backgroundObservation(candidate,o,closedAt);
  if(!cache||barAt<cache.from||barAt>=cache.to){
   const from=qualityHistoryFrom(o.load,barAt-plan.warm*plan.step,plan.step),to=Math.min(Math.floor(o.end/plan.step)*plan.step,barAt+500*plan.step);
   if(from<0)throw Error('加仓探测公式预热历史不足');
   const bars=await o.load(o.row,from,to,plan,o.signal);validateFishBars(bars,to,(to-from)/plan.step,plan.step);
   cache={from,to,bars,values:evaluateFishProgram(bars,plan,undefined,o.row)};
  }
  return observation(candidate,cache.bars,cache.values,Math.round((barAt-cache.from)/plan.step),o.entry,o.load);
 };
 if(!candidate.triggerCount)return read;
 const start=Math.floor(o.entry/plan.step)*plan.step;
 let cursor=start,counts=new TriggerCounts(),last:QualityAdditionObservation|undefined;
 return async(at:number)=>{
  if(at<cursor){cursor=start;counts=new TriggerCounts();last=undefined;}
  while(cursor+plan.step<=at){
   const next=await read(cursor+plan.step);
   cursor+=plan.step;
   last=counts.met(candidate,'required',cursor,!!next)?next:undefined;
  }
  return last;
 };
}
/**
 * 箱体时机的指标前提：事件时刻 at 各条前提须同时满足（各自只读当时最后一根已收盘 K 线）。
 * 全部满足返回各条读数；任一不满足返回 undefined。
 */
export function requiredConditionsReader(required:readonly AdditionCandidate[],o:Pick<ScanOptions,'row'|'entry'|'end'|'load'|'signal'>){
 const readers=required.map(candidate=>constraintReader(candidate,{...o,candidates:[]}));
 return async(at:number):Promise<QualityAdditionObservation[]|undefined>=>{
  const out:QualityAdditionObservation[]=[];
  for(const read of readers){const confirmed=await read(at);if(!confirmed)return;out.push(confirmed);}
  return out;
 };
}
export async function findQualityAdditionTrigger(o:ScanOptions):Promise<Omit<QualityAdditionFill,'quantity'|'notional'>|undefined>{
 let best:Omit<QualityAdditionFill,'price'|'quantity'|'notional'>|undefined;
 const required=(o.required??[]).map(candidate=>constraintReader(candidate,o));
 for(const candidate of o.candidates){
  const counts=new TriggerCounts();
  const {plan}=candidate,start=Math.floor(Math.max(o.entry,candidate.triggerCount?o.entry:o.after??o.entry)/plan.step)*plan.step;
  if(plan.unavailable)throw Error(plan.unavailable);
  let cursor=start;const stop=Math.floor(Math.min(o.end,best?.at??Infinity)/plan.step)*plan.step;
  while(cursor<stop){
   if(o.signal.aborted)throw new DOMException('已暂停','AbortError');
   // A native reader issues one causal observation at a time. The price gate always
   // uses the traded symbol, even if the investigation follows a different one.
   const cut=Math.min(stop,cursor+(plan.background?1:500)*plan.step);
   if(plan.background&&(cut>=o.end||best&&cut>=best.at))break;
   const from=plan.background?cursor:qualityHistoryFrom(o.load,cursor-plan.warm*plan.step,plan.step);
   if(from<0)throw Error('加仓探测公式预热历史不足');
   const bars=plan.background&&!o.priceGate?[]:await o.load(o.row,from,cut,plan,o.signal);
   if(!plan.background||o.priceGate)validateFishBars(bars,cut,(cut-from)/plan.step,plan.step);
   const values=plan.background?undefined:evaluateFishProgram(bars,plan,undefined,o.row);
   for(let i=0;i<(plan.background?1:bars.length);i++){
    const at=plan.background?cut:bars[i].openTime+plan.step;
    if(at<=o.entry||at<=cursor||at>=o.end||best&&at>=best.at)continue;
    const primary=values?observation(candidate,bars,values,i,o.entry,o.load):await backgroundObservation(candidate,o,at);
    if(!counts.met(candidate,'primary',at,!!primary)||!primary||at<=(o.after??-Infinity))continue;
    const conditions=[primary];let qualified=true;
    for(const read of required){const confirmed=await read(at);if(!confirmed){qualified=false;break;}conditions.push(confirmed);}
    if(!qualified)continue;
    let priceGate:QualityAdditionFill['priceGate'];
    if(o.priceGate){
     const {referencePrice,thresholdPct,basis}=o.priceGate,observedPrice=bars[i].close;
     if(!(referencePrice>0)||!Number.isFinite(referencePrice)||!(observedPrice>0)||!Number.isFinite(observedPrice))throw Error('加仓涨幅基准或收盘价格无效');
     const target=referencePrice*(1+thresholdPct/100);
     if(!Number.isFinite(target))throw Error('加仓涨幅门槛超出有效范围');
     if(observedPrice+Number.EPSILON*8*Math.max(target,observedPrice)<target)continue;
     priceGate={basis,referencePrice,thresholdPct,observedPrice,gainPct:(observedPrice/referencePrice-1)*100,confirmedAt:at};
    }
    const increase = o.checkIncrease ? await o.checkIncrease(at) : undefined;
    if(o.checkIncrease && !increase)continue;
    if(o.allowCandidate&&!await o.allowCandidate(at))continue;
    best={...primary,scanFrom:o.entry,...(required.length?{conditions}:{}),...(priceGate?{priceGate}:{}),...(increase?{indicatorIncrease:increase}:{})};break;
   }
   if(best&&best.at<=cut)break;
   cursor=cut;if(!plan.background||(cursor-start)%(12*plan.step)===0)await fishDelay(0,o.signal);
  }
 }
 if(!best)return;
 const known=o.priceAt?.get(best.at);if(known!=null&&known>0&&Number.isFinite(known))return {...best,price:known};
 const price=compileFishProgram({id:'add-price',name:'加仓成交价',short:'价格',definition:'',formula:'C',scale:1,unit:'',positive:'1',control:'0',interval:'1m'}, {statistic:'结果',direction:'>',threshold:0,constraints:[]});
 const bars=await o.load(o.row,best.at,best.at+MINUTE,price,o.signal);validateFishBars(bars,best.at+MINUTE,1,MINUTE);
 if(!(bars[0].open>0)||!Number.isFinite(bars[0].open))throw Error('缺少有效加仓成交价格');
 return {...best,price:bars[0].open};
}
export async function findQualityAddition(o:ScanOptions):Promise<QualityAdditionFill|undefined>{
 const read=o.entryVetoes?.some(v=>v.enabled&&(v.kind==='indicator'||v.kind==='cba-weak')) ? createIndicatorEntryVetoReader(o.entryVetoes,o) : undefined;
 const rules=o.entryVetoes?.filter(v=>v.enabled&&v.kind==='box-break');
 const live=o.load.liveAdditionVeto;
 const boxKey=live && rules?.length ? JSON.stringify(['fixed-add-box',o.entry,rules,!!o.load.boxAdditionMarketLoad]) : '';
 const readBox=(at:number)=>{
  const calculate=()=>createVetoHistoryReader({...o,rules:rules!})(at);
  return live && at>=live.boundary-60000 && at<=live.boundary ? live.read(boxKey,at,calculate) : calculate();
 };
 if(live && o.end>=live.boundary-60000){
  for(const at of [live.boundary-60000,live.boundary]){
   if(at<=o.after || at>o.end)continue;
   warmIndicatorEntryVetoes(o.entryVetoes ?? [], o, at);
   if(rules?.length)void readBox(at).catch(()=>{});
  }
 }
 const trigger=await findQualityAdditionTrigger(read?{...o,allowCandidate:async at=>{const r=await read(at);return !r.hit&&!r.pending;}}:o);if(!trigger)return;
 if(rules?.length){const result=await readBox(trigger.at);if(result.hit||result.pending)return;}
 const quantity=o.quantity??o.notional!/trigger.price,notional=o.quantity==null?o.notional!:quantity*trigger.price;
 if(!(quantity>0)||!Number.isFinite(quantity)||!(notional>0)||!Number.isFinite(notional))throw Error('加仓数量或成交金额超出可计算范围');
 return {...trigger,quantity,notional};
}
