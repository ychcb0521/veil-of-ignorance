import type {TradeSignal} from '../signalLibrary';
import type {StrengthChartConfig,StrengthChartData,StrengthChartPoint} from '../strengthChart';
import {selectedStrengthLines} from '../strengthChart';
import {compileFishProgram, strengthValues, type FishProgram} from './algorithm';
import {withFishDefinitionTime} from './qualityAdditionMetric';
import {strengthDefinition} from './strengthDefinition';
import type {FishReconstructionLoader} from './reconstruction';
import {FishError} from './shared';

export function strengthChartPlan(config?:StrengthChartConfig){
  const lines=selectedStrengthLines(config);
  const statistic=lines.some(l=>l.key==='change')?'STRENGTH_CHANGE':
    lines.some(l=>l.key!=='value')?'STRENGTH_PERCENTILE':'STRENGTH';
  const def=withFishDefinitionTime(strengthDefinition,statistic,config?.time);
  const plan=compileFishProgram(def,{statistic,direction:'>',threshold:0,constraints:[]},'evidence');
  if(plan.unavailable)throw Error(plan.unavailable);
  return plan;
}
export async function loadStrengthChart(load:FishReconstructionLoader,row:TradeSignal,from:number,chartStep:number,
    plan:FishProgram,showValue:boolean,signal:AbortSignal){
  const {step}=plan, spec=plan.strength!;
  const through=Math.floor(row.timeMs/step)*step;
  const start=Math.floor(from/step)*step-plan.warm*step;
  if(start<0 || through<=start)throw Error('累积强度预热历史不足');
  let notice='';
  const bars=await load(row,start,through,plan,signal).catch(async error=>{
    if(signal.aborted||!showValue||!spec.ranked||!(error instanceof FishError&&error.kind==='history'))throw error;
    notice=error.message;
    const local=compileFishProgram(plan.def,{statistic:'STRENGTH',direction:'>',threshold:0,constraints:[]},'evidence');
    return load(row,start,through,local,signal);
  });
  if(signal.aborted)throw new DOMException('已取消','AbortError');
  const scores=showValue?strengthValues(bars,spec):[];
  const points:StrengthChartData['points']={};
  for(let i=0;i<bars.length;i++){
    const bar=bars[i],at=bar.openTime+step;
    if(at>through)continue;
    const point:StrengthChartPoint={};
    if(scores[i]!=null)point.value=scores[i]!;
    const r=(bar as typeof bar & {strengthRank?:{key:string;percentile:number;rank:number;value:number}}).strengthRank;
    if(r&&r.key===spec.key){
      point.percentile=r.percentile;
      point.rank=r.rank;
      point.value=r.value;
      const prior=points[at-spec.lag*step]?.rank;
      if(spec.lag && prior!=null)point.change=prior-r.rank;
    }
    points[at]=point;
  }
  const latest=points[through];
  if(!notice&&spec.ranked&&!latest?.rank)notice='缺少同期市场排名';
  if(!notice&&spec.lag&&latest?.change==null)notice='缺少对比时点的排名';
  return {data:{step,chartStep,through,points},notice};
}
