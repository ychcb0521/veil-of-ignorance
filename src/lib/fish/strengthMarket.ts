import {marketPoint,type MarketPoint} from './marketAdx';
import {intervalOf} from '../deepDig/features';
import type {ResearchBar} from '../deepRsa/window';
import {indicatorQuote} from '../volumeAdx';
import {strengthValues,type FishProgram} from './algorithm';
import {rankStrength} from './cumulativeStrength';
import type {FishDataAdapter} from './adapters';
import {isFishStablecoin,type FishMarket} from './exchanges';
import {FishError,validateFishBars} from './shared';
import {strengthUniverse} from './strengthUniverse';

const firstScore=(spec:NonNullable<FishProgram['strength']>)=>
  spec.market?spec.source.warm-1:spec.source.warm+Math.ceil(Math.round(spec.hours*3600000)/spec.source.step)-2;
type Peer={quotes?:Float64Array;values:Float64Array;rank:Uint32Array};
const missing='累积强度缺少同时刻的全市场合约名单，无法核验排名';
async function build(adapter:FishDataAdapter,market:FishMarket,bars:readonly ResearchBar[],plan:FishProgram,signal:AbortSignal){
  const spec=plan.strength!,{step}=plan;
  const from=bars[0].openTime,cut=bars.at(-1)!.openTime+step;
  const first=firstScore(spec),length=bars.length-first;
  const universe=await strengthUniverse(adapter,from+(first+1)*step,cut,signal,step);
  const markets=universe.markets.filter(m=>m.market===market.market&&(m.market==='us_stock'||!isFishStablecoin(m.base)));
  if(!markets.length)throw new FishError(spec.market?'缺少同期大盘标的名单':missing,'history');
  const query={interval:intervalOf(plan.def),count:bars.length,allowPartial:true,beforeCutoff:true,marketEvidence:plan.requiresMarketEvidence};
  const references=spec.source.compiled.usesBtc?new Map(bars.map(b=>[b.openTime,b.refClose])):undefined;
  const peers=new Map<string,Peer>();
  const bounded=(data:ResearchBar[])=>data.filter(b=>b.openTime>=from&&b.openTime+step<=cut);
  async function read(m:FishMarket){
    let raw=bounded(await adapter.candles(m,cut,signal,query));
    if(raw.length<=first)return [];
    if(spec.source.usesTaker)raw=bounded(await adapter.taker(m,raw,signal,query));
    return references?raw.map(b=>({...b,refClose:references.get(b.openTime)})):raw;
  }
  let next=0;
  async function worker(){
    while(next<markets.length){
      if(signal.aborted)throw new DOMException('已取消','AbortError');
      const m=markets[next++];
      let data:readonly ResearchBar[];
      try { data=m.instrument===market.instrument?bars:await read(m); }
      catch(error){
        // A network failure cannot be counted as an ineligible symbol.
        if(error instanceof FishError&&error.kind==='history')continue;
        next=markets.length;
        throw error;
      }
      if(data.length<=first)continue;
      if(data.some((b,i)=>!(b.close>0)||(b.openTime-from)%step!==0||i>0&&b.openTime<=data[i-1].openTime||
         spec.source.compiled.usesAmounts&&(!Number.isFinite(indicatorQuote(spec.source.def,b))||
         spec.source.usesTaker&&!Number.isFinite(b.takerBuyQuoteVolume))))
        throw new FishError('累积强度同市场行情无效：'+m.symbol,'readings');
      const scores=strengthValues(data,spec);
      const values=new Float64Array(length).fill(NaN);
      const quotes=spec.market?.weight==='quote'?new Float64Array(length).fill(NaN):undefined;
      for(let i=first;i<data.length;i++){
        const value=scores[i],open=data[i].openTime;
        if(value!=null&&Number.isFinite(value)&&universe.includes(m,open+step)){
          const j=(open-from)/step-first;
          values[j]=value;
          if(quotes)quotes[j]=data[i].quoteVolume??NaN;
        }
      }
      peers.set(m.instrument,{values,quotes,rank:new Uint32Array(length)});
    }
  }
  await Promise.all(Array.from({length:Math.min(4,markets.length)},worker));
  const totals=new Uint32Array(length);
  const points:Array<MarketPoint|undefined>=[];
  for(let i=0;i<length;i++){
    if(signal.aborted)throw new DOMException('已取消','AbortError');
    if(spec.market){
      const readings:Array<[number,number]>=[];
      for(const peer of peers.values())if(Number.isFinite(peer.values[i]))readings.push([peer.values[i],peer.quotes?.[i]??0]);
      points[i]=marketPoint(readings,spec.market.weight);
      continue;
    }
    const values=new Map<string,number>();
    for(const [id,peer] of peers)if(Number.isFinite(peer.values[i]))values.set(id,peer.values[i]);
    totals[i]=values.size;
    for(const [id,r] of rankStrength(values))peers.get(id)!.rank[i]=r.rank;
  }
  return {peers,totals,points};
}

// One scope per reconstruction or scan. No sharing between accounts, archive
// runs or venues. Different readouts reuse the same complete market pass.
export function createStrengthMarket(){
  const batches=new WeakMap<FishDataAdapter,Map<string,ReturnType<typeof build>>>();
  return async (adapter:FishDataAdapter,market:FishMarket,bars:readonly ResearchBar[],plan:FishProgram,signal:AbortSignal)=>{
    const spec=plan.strength;
    if(!spec?.ranked||bars.length<=firstScore(spec))return bars;
    validateFishBars(bars,bars.at(-1)!.openTime+plan.step,bars.length,plan.step);
    // A comparison lag selects a previous score only; it cannot change a
    // timestamp's population, percentile or rank.
    const key=JSON.stringify([market.market,spec.source.def,spec.source.statisticName,spec.market?.weight??spec.hours,spec.mode,
      bars[0].openTime,bars.at(-1)!.openTime]);
    let cache=batches.get(adapter);
    if(!cache){cache=new Map();batches.set(adapter,cache);}
    let batch=cache.get(key);
    if(!batch){
      batch=build(adapter,market,bars,plan,signal);
      if(cache.size>=4)cache.delete(cache.keys().next().value!);
      cache.set(key,batch);
      batch.catch(()=>{if(cache.get(key)===batch)cache.delete(key);});
    }
    const {peers,totals,points}=await batch;
    if(signal.aborted)throw new DOMException('已取消','AbortError');
    const peer=peers.get(market.instrument);
    if(!peer&&!spec.market)throw new FishError(missing+'（'+market.symbol+'）','history');
    const first=firstScore(spec);
    return bars.map((bar,index)=>{
      const i=index-first;
      if(i<0)return bar;
      if(spec.market){
        const point=points[i];
        return point?{...bar,marketAdx:{...point,key:spec.key,own:peer?.values[i]??NaN}}:bar;
      }
      if(!peer)return bar;
      const rank=peer.rank[i],total=totals[i];
      return !rank?bar:{...bar,strengthRank:{key:spec.key,rank,total,percentile:100*(total-rank+1)/total,value:peer.values[i]}};
    });
  };
}
