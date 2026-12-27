import type { TradeSignal } from '../signalLibrary';
import type { FishReconstructionLoader } from './reconstruction';
import type { QualityTrigger } from './qualityIntrabar';
import { FLOW_BARS, FLOW_STEP, FLOW_VERSION, flowPlan, flowReading, flowWeak, type FlowMetric } from './turingFlow';

export const FLOW_SELL_VERSION = 'flow-turn-exit-5m-v1' as const;
export type FlowExit = { version: typeof FLOW_SELL_VERSION; cba?: true; ctba?: true };
export function flowExitIdentity(config: FlowExit) {
  if(config.version !== FLOW_SELL_VERSION || !(config.cba || config.ctba) ||
    [config.cba,config.ctba].some(v=>v!==undefined&&v!==true))throw Error('CBA/CTBA 转弱卖出版本或条件无效');
  return [FLOW_SELL_VERSION,FLOW_VERSION,!!config.cba,!!config.ctba];
}
type Context = {row:TradeSignal;load:FishReconstructionLoader;signal:AbortSignal};
export type FlowEvidence = {metric:FlowMetric;avg2:number;previousAvg2:number;version:typeof FLOW_SELL_VERSION};
function flowWindow(o:Context,count:number){
  let cache:Awaited<ReturnType<FishReconstructionLoader>>=[];
  let through=0;
  return async(cut:number)=>{
    const start=cut-count*FLOW_STEP;
    if(start<Math.max(0,o.load.turingInitialization?.startMs??0))return [];
    const from=cache.length===count&&start<through&&through<=cut?through:start;
    if(from<cut){
      // The signal may predate this position or screening observation.
      // A missing amount window cannot be substituted with prices or block a hard stop.
      const next=await o.load({...o.row,timeMs:cut},from,cut,flowPlan(),o.signal).catch(error=>{
        if(o.signal.aborted||error instanceof Error&&error.name==='AbortError')throw error;
        return [];
      });
      cache=[...(from===start?[]:cache),...next].filter(b=>b.openTime>=start&&b.openTime<cut);
      through=cut;
    }
    return cache;
  };
}
export function cbaVetoReader(o:Context) {
  const window=flowWindow(o,FLOW_BARS);
  let last:{cut:number;weak:boolean|undefined}|undefined;
  return async (at:number) => {
    const cut=Math.floor(at/FLOW_STEP)*FLOW_STEP;
    if(last?.cut!==cut) {
      const bars=await window(cut);
      last={cut,weak:flowWeak(bars,cut,'cba')};
    }
    return last.weak;
  };
}

// Check only consecutive closed observations, including the last pre-entry
// observation as a baseline. Never replay the boundary of a resumed phase.
export function flowExitReader(config:FlowExit,o:Context & {since:number}) {
  flowExitIdentity(config);
  const window=flowWindow(o,FLOW_BARS+1);
  const enabled=(['cba','ctba'] as const).filter(metric=>config[metric]);
  return async (at:number):Promise<QualityTrigger|undefined>=>{
    if(at<=o.since || at%FLOW_STEP) return;
    const bars=await window(at);
    for(const metric of enabled){
      const current=flowReading(bars,at,metric);
      if(!current?.weak)continue;
      const previous=flowReading(bars,at-FLOW_STEP,metric);
      if(previous&&!previous.weak)return {
        flowExit:{metric,version:config.version,avg2:current.avg2,previousAvg2:previous.avg2},
        at,barOpenTime:at-FLOW_STEP,reading:current.raw,previous:{at:at-FLOW_STEP,reading:previous.raw}
      };
    }
  };
}
