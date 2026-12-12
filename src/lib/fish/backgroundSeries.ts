import { BackgroundRiskEngine, fuseBackground, medianBackgroundPrior,
  type BackgroundBar, type BackgroundResult } from './backgroundRisk';
import { backgroundWarmBars, normalizeBackgroundConfig, type BackgroundConfig } from './backgroundRegistry';

export const BACKGROUND_STEP = 300_000;
export interface BackgroundReplay {
  config:BackgroundConfig;
  first:number;
  last:number;
  histories:Record<string,readonly BackgroundBar[]>;
}
export function replayBackground({config:raw,first,last,histories}:BackgroundReplay,
  progress?:(completed:number,total:number)=>void):BackgroundResult[] {
  const {symbol,peers,params,stopAtr}=normalizeBackgroundConfig(raw);
  const step=BACKGROUND_STEP;
  if(!symbol || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first%step || last%step || last<first)
    throw Error('调查起止时间须为按顺序排列的 5 分钟收盘时刻');
  const start=first-backgroundWarmBars(params)*step;
  const pool=[symbol,...peers.filter(peer=>peer!==symbol)];
  const streams=pool.map(name=>{
    const bars=(histories[name]??[]).filter(bar=>bar.openTime>=start && bar.openTime+step<=last);
    return {bars,engine:new BackgroundRiskEngine(params),index:0};
  });
  const results:BackgroundResult[]=[];
  const total=(last-first)/step+1;
  for(let asOf=first;asOf<=last;asOf+=step){
    const context={asOf,stopAtr};
    const readings=streams.map(stream=>{
      const {bars,engine}=stream;
      while(stream.index<bars.length && bars[stream.index].openTime+step<asOf) engine.warm(bars[stream.index++]);
      if(bars[stream.index]?.openTime+step!==asOf) return;
      return engine.update(bars[stream.index++],context);
    });
    const [target,...others]=readings;
    if(!target) throw Error('调查对象缺少对应的已收盘 5 分钟线，无法回放该区间');
    const samples=others.filter((row):row is BackgroundResult=>!!row);
    const prior=samples.length ? medianBackgroundPrior(samples) : undefined;
    results.push(prior?fuseBackground(target,{...context,prior},params):target);
    if(results.length%24===0 || results.length===total) progress?.(results.length,total);
  }
  return results;
}
