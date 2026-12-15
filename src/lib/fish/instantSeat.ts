import { isTrendDBarSignal } from './trendD';
import type { TradeSignal } from '../signalLibrary';
import { LIVE_ENTRY_V2_MAX_CONFIRM_MS } from './usdtLiveEntry';
import { signalDedupKey } from '../signalLibrary';

export const SEAT_FULL = '持仓已满，跳过自动开仓';
export type SeatBook = 'paper' | 'live';
export const seatSymbol = (s: string) => s.replace(/\//g,'').trim().toUpperCase();
export const attemptKey = (s: TradeSignal) => signalDedupKey(s) + (s.seatAttempt ? '|capture:' + s.seatAttempt : '');
export const cabinGroupKey = (s: TradeSignal) => signalDedupKey(s) + (s.seatFull?.length ? '|full:' + (s.seatAttempt ?? 0) : '');

/** Only the scanner calls this. Replays keep the attempt they already carry. */
export function nextSeatCapture(prior: readonly TradeSignal[], signal: TradeSignal) {
  const key=signalDedupKey(signal),rows=prior.filter(s=>signalDedupKey(s)===key);
  if (!rows.length) return signal;
  if (isTrendDBarSignal(signal)) return;
  const last = rows.reduce((max,s)=>Math.max(max,s.seatAttempt ?? 0),0);
  // Each book keeps its own last evaluated occurrence. A paper-only retry cannot consume the live book's eligibility.
  const books = (['paper','live'] as const).filter(book=>{
    if (signal.a45 && book!=='paper') return false;
    const relevant=rows.filter(s=>!s.seatBooks || s.seatBooks.includes(book));
    const latest=relevant.reduce((n,s)=>Math.max(n,s.seatAttempt ?? 0),-1);
    return relevant.some(s=>(s.seatAttempt ?? 0)===latest && s.seatFull?.includes(book));
  });
  return books.length ? {...signal,seatAttempt:last+1,seatBooks:books} : undefined;
}
export function markSeatFull(list: TradeSignal[], source: TradeSignal, book: SeatBook): TradeSignal[] {
  const key = attemptKey(source), at = source.instantCapture?.at ?? source.caughtAt ?? source.timeMs;
  const matching = list.filter(s => attemptKey(s) === key);
  if (matching.some(s => s.seatFull?.includes(book))) return list;
  const found = matching.find(s => s.seatFull?.length) ?? matching.find(s => s.instantCapture?.at === at || s.fishLiveCaughtAt === at)
    ?? matching.find(s => s.id === source.id);
  const base = found ?? source;
  const archive = base.fishArchive ?? {id:'seat-'+encodeURIComponent(key),at};
  const marked: TradeSignal = {...base,instantCapture:source.instantCapture ?? base.instantCapture,
    fishArchive:archive,id:base.fishArchive ? base.id : base.id+'|archive:'+archive.id,
    freshCatch:undefined,caughtAt:base.caughtAt ?? at,fishListUpdatedAt:Math.max(Date.now(),(base.fishListUpdatedAt??0)+1),
    seatFull:[...new Set([...(base.seatFull ?? []),book])]};
  return found ? list.map(s => s===found ? marked : s) : [...list,marked];
}


/** Keep evidence only from independent real scanner callbacks while an earlier entry decision is in flight.
 * A reload, archive scan or receipt without such a callback cannot manufacture a new occurrence. */
export function pendingSeatCatches() {
  const waiting = new Map<string, { signal:TradeSignal; at:number; page:string }[]>();
  const prune = (now:number) => {
    for (const [key,hits] of waiting) {
      while (hits.length && now-hits[0].at > LIVE_ENTRY_V2_MAX_CONFIRM_MS) hits.shift();
      if (!hits.length) waiting.delete(key);
    }
  };
  return {
    clear: () => waiting.clear(),
    observe(signal:TradeSignal, at:number, page:string, now:number) {
      prune(now);
      if (signal.fishArchive || signal.seatFull || signal.instantCapture || now-at>LIVE_ENTRY_V2_MAX_CONFIRM_MS) return;
      const key=signalDedupKey(signal), hits=waiting.get(key) ?? [];
      if (!hits.some(hit=>hit.at===at)) hits.push({signal,at,page});
      waiting.set(key,hits);
    },
    take(prior:TradeSignal[], receipt:TradeSignal, now:number) {
      prune(now);
      const key=signalDedupKey(receipt), hits=waiting.get(key);
      const previousAt=receipt.instantCapture?.at ?? receipt.fishLiveCaughtAt;
      if (!hits || previousAt===undefined) return;
      while (hits.length && hits[0].at<=previousAt) hits.shift();
      const hit=hits[0], next=hit && nextSeatCapture(prior,hit.signal);
      if (!next?.seatAttempt || !hit) return;
      hits.shift();
      return {...next,instantCapture:{at:hit.at,page:hit.page}};
    },
  };
}

// An expiry annotates the same capture. It never creates a capture or a full-seat retry.
export function markSeatExpired(list:TradeSignal[], source:TradeSignal,field:'liveSeatExpired'|'liveLossPaused'|'liveCooldownSkipped'='liveSeatExpired'){
  const at=source.instantCapture?.at ?? source.fishLiveCaughtAt ?? source.caughtAt;
  if(!at)return list;
  const key=attemptKey(source);
  const matches=(s:TradeSignal)=>!s[field] && attemptKey(s)===key && (s.instantCapture?.at ?? s.fishLiveCaughtAt ?? s.caughtAt)===at;
  return list.some(matches)?list.map(s=>matches(s)?{...s,[field]:true as const,fishListUpdatedAt:Math.max(Date.now(),(s.fishListUpdatedAt??0)+1)}:s):list;
}
