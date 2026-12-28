import type {TradeSignal} from '../signalLibrary';
import type {StrengthChartConfig,StrengthChartData,StrengthChartPoint} from '../strengthChart';
import {selectedStrengthLines} from '../strengthChart';
import {evaluateFishProgram,compileFishProgram, strengthValues, type FishProgram} from './algorithm';
import {withFishDefinitionTime} from './qualityAdditionMetric';
import {marketChoices,type MarketBar} from './marketAdx';
import {marketDefinitions,strengthDefinition} from './strengthDefinition';
import type {FishReconstructionLoader} from './reconstruction';
import {FishError} from './shared';

// One in-flight market snapshot per chart, symbol, raw formula and cutoff.
// Each pane retains its own ID, time series and independent cancellation.
export function shareMarketChartLoads(){
  type Flight={controller:AbortController;users:number;task:ReturnType<FishReconstructionLoader>};
  const pending=new Map<string,Flight>();
  return (load:FishReconstructionLoader,account:string):FishReconstructionLoader=>async(row,from,cut,plan,signal)=>{
    const spec=plan.strength;
    if(!spec?.market)return load(row,from,cut,plan,signal);
    if(signal.aborted)throw new DOMException('已取消','AbortError');
    const key=JSON.stringify([account,row.symbol,row.market,row.exchange,row.underlying,from,cut,spec.source.def,spec.market.weight]);
    let flight=pending.get(key);
    if(!flight){
      const controller=new AbortController();
      flight={controller,users:0,task:load(row,from,cut,plan,controller.signal)};
      pending.set(key,flight);
    }
    const batch=flight;
    batch.users++;
    let released=false;
    const release=()=>{
      if(released)return;
      released=true;
      if(--batch.users===0){pending.delete(key);batch.controller.abort();}
    };
    signal.addEventListener('abort',release,{once:true});
    try{
      const bars=await batch.task;
      if(signal.aborted)throw new DOMException('已取消','AbortError');
      return bars.map(bar=>{
        const point=(bar as MarketBar).marketAdx;
        return point?{...bar,marketAdx:{...point,key:spec.key}}:bar;
      });
    }finally{signal.removeEventListener('abort',release);release();}
  };
}
export function strengthChartPlan(config?:StrengthChartConfig){
  if(config?.marketId){
    const def=marketDefinitions.find(d=>d.id===config.marketId);
    const statistic=config.marketMetric??'MKT_ADX';
    if(!def||!marketChoices(def.id).some(m=>m.name===statistic))throw Error('大盘读数无效');
    const plan=compileFishProgram(withFishDefinitionTime(def,statistic,config.time),{statistic,direction:'>',threshold:0,constraints:[]},'evidence');
    if(plan.unavailable)throw Error(plan.unavailable);
    return plan;
  }
  const lines=selectedStrengthLines(config);
  const statistic=lines.some(l=>l.key==='change')?'STRENGTH_CHANGE':
    lines.some(l=>l.key!=='value')?'STRENGTH_PERCENTILE':'STRENGTH';
  const def=withFishDefinitionTime(strengthDefinition,statistic,config?.time);
  const plan=compileFishProgram(def,{statistic,direction:'>',threshold:0,constraints:[]},'evidence');
  if(plan.unavailable)throw Error(plan.unavailable);
  return plan;
}
export async function loadStrengthChart(load:FishReconstructionLoader,row:TradeSignal,from:number,chartStep:number,
    plan:FishProgram,showValue:boolean,signal:AbortSignal,sample=false){
  const {step}=plan, spec=plan.strength!;
  const through=Math.floor(row.timeMs/step)*step;
  const start=Math.floor(from/step)*step-plan.warm*step;
  if(start<0 || through<=start)throw Error('累积强度预热历史不足');
  let notice='';
  const bars=await load(row,start,through,plan,signal).catch(async error=>{
    if(spec.market||signal.aborted||(!showValue&&!String(error?.message).includes('缺少同时刻的全市场合约名单'))||!spec.ranked||!(error instanceof FishError&&error.kind==='history'))throw error;
    notice=error.message;
    const local=compileFishProgram(plan.def,{statistic:'STRENGTH',direction:'>',threshold:0,constraints:[]},'evidence');
    return load(row,start,through,local,signal);
  });
  if(signal.aborted)throw new DOMException('已取消','AbortError');
  if(spec.market){
    const values=evaluateFishProgram(bars,plan).average;
    const points:StrengthChartData['points']={};
    bars.forEach((bar,i)=>{
      const at=bar.openTime+step;
      if(at<=through&&Number.isFinite(values[i]))points[at]={value:values[i]};
    });
    const label=marketChoices(plan.def.id).find(m=>m.name===plan.statisticName)?.label;
    return {data:{step,chartStep,through,points,label},notice:points[through]?'':'缺少同期名单或完整指标窗口'};
  }
  const scores=showValue?strengthValues(bars,spec):[];
  const points:StrengthChartData['points']={};
  for(let i=0;i<bars.length;i++){
    const bar=bars[i],at=bar.openTime+step;
    if(at>through)continue;
    const point:StrengthChartPoint={};
    if(scores[i]!=null)point.value=scores[i]!;
    const r=(bar as typeof bar & {strengthRank?:{key:string;percentile:number;rank:number;value:number;total:number}}).strengthRank;
    if(r&&r.key===spec.key&&(!sample||r.total>1)){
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
