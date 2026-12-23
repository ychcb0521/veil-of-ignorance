import type { FishDataAdapter } from './adapters';
import type { FishMarket, FishExchange } from './exchanges';
import { readFishPreferences, updateFishPreference } from './fishPreferencesDb';

const DAY=86_400_000;
type Snapshot={at:number;markets:readonly FishMarket[]};
type Window=Snapshot & {last:number};
const key=(exchange:FishExchange,day:number)=>'strength-universe-v1:'+exchange+':'+day;
const known = new Map<FishExchange,Window>();
const signature=(markets:readonly FishMarket[])=>JSON.stringify(markets);

/** Public exchange membership only. Record observations, not the filtered capture candidates.
 * Daily runs compress identical lists and stop at the last actual observation. */
export async function recordStrengthUniverse(exchange:FishExchange,markets:readonly FishMarket[],at:number) {
  if (!markets.length || !Number.isFinite(at)) return;
  const ordered=[...markets].sort((a,b)=>a.instrument.localeCompare(b.instrument));
  const prior=known.get(exchange);
  if (prior && at<=prior.last) return;
  const day=Math.floor(at/DAY);
  const same=prior && Math.floor(prior.last/DAY)===day && signature(ordered)===signature(prior.markets);
  const current:Window={at:same?prior.at:at,last:at,markets:ordered};
  known.set(exchange,current);
  if (typeof indexedDB==='undefined') return;
  try {
    await updateFishPreference<Window[]>(key(exchange,day),(history=[])=>{
      const tail=history.at(-1);
      if (tail && tail.last>=at) return history;
      if (tail && signature(tail.markets)===signature(ordered)) return [...history.slice(0,-1),{...tail,last:at}];
      return [...history,{at,last:at,markets:ordered}];
    });
  } catch { /* A local archive failure must not interrupt ordinary capture. */ }
}

export async function strengthUniverse(adapter:FishDataAdapter,from:number,cut:number,signal:AbortSignal,step:number) {
  if (signal.aborted) throw new DOMException('已取消','AbortError');
  const rows:Snapshot[]=[];
  const now=Date.now();
  if (adapter.strengthHistory) {
    rows.push(...await adapter.strengthHistory(from,cut,signal));
  } else {
    const current = adapter.strengthLive && cut<=now && now-cut<step;
    const latest=known.get(adapter.exchange);
    const markets=current ? (latest && now-latest.last<60_000 ? latest.markets : await adapter.list(signal)) : undefined;
    const first=Math.floor(from/DAY), last=Math.floor(cut/DAY);
    if (Number.isSafeInteger(first) && Number.isSafeInteger(last) && first<=last && typeof indexedDB!=='undefined') {
      for (let day=first;day<=last;day+=30) {
        if (signal.aborted) throw new DOMException('已取消','AbortError');
        const keys=Array.from({length:Math.min(30,last-day+1)},(_,i)=>key(adapter.exchange,day+i));
        const segments=await readFishPreferences<Window[]>(keys).catch(()=>[]);
        for(const group of segments) for (const span of group??[]) {
          if (span.last<from || span.at>cut) continue;
          rows.push(span,{at:span.last+1,markets:[]});
        }
      }
    }
    if (markets) rows.push({at:cut,markets});
  }
  if (signal.aborted) throw new DOMException('已取消','AbortError');
  const sorted=rows.filter(r=>Number.isFinite(r.at)&&r.at<=cut).sort((a,b)=>a.at-b.at);
  const all=new Map<string,FishMarket>();
  const timeline=sorted.flatMap((row,i)=>{
    if (sorted[i+1]?.at<=Math.max(from,row.at)) return [];
    const instruments=new Set<string>();
    for (const market of row.markets) {
      all.set(market.instrument,market);
      instruments.add(market.instrument);
    }
    return [{at:row.at,instruments}];
  });
  return {
    markets:[...all.values()],
    includes(market:FishMarket,close:number) {
      if (!Number.isFinite(close) || close<from || close>cut) return false;
      let lo=0,hi=timeline.length;
      while(lo<hi){
        const mid=Math.floor((lo+hi)/2);
        if(timeline[mid].at<=close) lo=mid+1; else hi=mid;
      }
      return lo>0 && timeline[lo-1].instruments.has(market.instrument);
    },
  };
}
