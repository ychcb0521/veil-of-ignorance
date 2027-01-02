import {parseBinanceKlineRow,type ResearchBar} from '../deepRsa/window';

const finals=new Map<string,ResearchBar>();
export function closedMinute(symbol:string,cut:number) {
  const bar=finals.get(symbol);
  return bar && bar.openTime+MINUTE===cut ? bar : undefined;
}

const MINUTE = 60_000;
const openings = new Map<string, { at: number; price: number }>();
const eventTimes = new Map<string, number>();

/** A recent exchange timestamp at or beyond the requested cutoff proves the minute is closed. */
export function instantStreamClock(symbol: string, cutoff: number) {
  const at = eventTimes.get(symbol);
  if (at === undefined || at < cutoff || Math.abs(Date.now() - at) > 5000) return undefined;
  return at;
}

export function instantMinuteOpening(symbol: string, at: number) {
  const opening = openings.get(symbol);
  return opening?.at === at ? opening.price : undefined;
}

/** Wake once the exchange minute-close grace has elapsed, independently of polling phase. */
export function watchMinuteBoundary(wake: () => void, grace: number) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    timer = setTimeout(() => { wake(); schedule(); }, MINUTE - ((Date.now() - grace) % MINUTE + MINUTE) % MINUTE);
  };
  schedule();
  return () => clearTimeout(timer);
}

// Coalesce minute boundaries while the execution service is busy. Ordinary
// polls do not create an unbounded retry loop on a slow connection.
export function watchExitChecks(check:()=>Promise<void>, grace:number, signal:AbortSignal) {
  let busy=false, pending=false;
  const refresh=async()=>{
    if (busy || signal.aborted) return;
    busy=true;
    try {
      do { pending=false; await check(); } while (pending && !signal.aborted);
    } finally { busy=false; }
  };
  const stop=watchMinuteBoundary(()=>{pending=true; void refresh()},grace);
  const timer=setInterval(refresh,6000);
  signal.addEventListener('abort',()=>{stop();clearInterval(timer)}, {once:true});
  void refresh();
  return refresh;
}

// Start at most one additional independent read. Return its result in input
// order so that acknowledgements and any trading decisions remain serial.
export async function* exitReads<T,R>(rows:readonly T[], signal:AbortSignal, read:(row:T)=>Promise<R>) {
  const start=(row:T)=>read(row).then(value=>()=>value, error=>()=>{throw error});
  let next=rows.length && !signal.aborted ? start(rows[0]) : undefined;
  for(let i=0;next && !signal.aborted;i++){
    const current=next;
    next=i+1<rows.length ? start(rows[i+1]) : undefined;
    const result=await current;
    if (!signal.aborted) yield {row:rows[i],result};
  }
}

// A live and a simulated book can observe the same contract. Share its
// socket until the last reader leaves; a stale socket cannot publish after that.
const subscriptions = new Map<string,Set<()=>void>>();
export function watchInstantMinuteStreams(symbols: string[], wake: () => void) {
  const fresh = [...new Set(symbols)].filter(s=>!subscriptions.has(s));
  const notify=()=>wake();
  for (const s of symbols) {
    if (!subscriptions.has(s)) subscriptions.set(s,new Set());
    subscriptions.get(s)!.add(notify);
  }
  for(let i=0;i<fresh.length;i+=64) connectMinutes(fresh.slice(i,i+64));
  return ()=>{
    for(const s of symbols){
      const listeners=subscriptions.get(s);
      if (!listeners?.delete(notify) || listeners.size) continue;
      subscriptions.delete(s);
      openings.delete(s);eventTimes.delete(s);finals.delete(s);
      const release=streamsBySymbol.get(s);
      streamsBySymbol.delete(s);
      release?.();
    }
  };
}
const streamsBySymbol=new Map<string,()=>void>();
function connectMinutes(symbols:string[]) {
  const streams = symbols.map(symbol => encodeURIComponent(symbol.toLowerCase()) + '@kline_1m').join('/');
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let backoff = 1000;
  const reconnect = () => {
    if (stopped) return;
    retry = setTimeout(connect, backoff);
    backoff = Math.min(60_000, backoff * 2);
  };
  const connect = () => {
    try { socket = new WebSocket('wss://fstream.binance.com/market/stream?streams=' + streams); }
    catch { reconnect(); return; }
    socket.onmessage = event => {
      if (stopped || typeof event.data !== 'string') return;
      let data;
      try { data = JSON.parse(event.data)?.data; } catch { return; }
      const k = data?.k;
      if (!k || streamsBySymbol.get(data.s)!==release || data.e !== 'kline' || k.s !== data.s || k.i !== '1m'
        || !Number.isSafeInteger(k.t) || k.t % MINUTE !== 0 || k.T !== k.t + MINUTE - 1) return;
      backoff = 1000;
      if (Number.isSafeInteger(data.E) && data.E >= k.t && data.E <= k.T + 5000 && Math.abs(Date.now() - data.E) <= 5000) {
        eventTimes.set(data.s, Math.max(eventTimes.get(data.s) ?? 0, data.E));
        if (k.x===true && data.E>=k.T && k.t%MINUTE===0 && k.t>(finals.get(data.s)?.openTime??-1) &&
            [k.o,k.h,k.l,k.c,k.v,k.q,k.V,k.Q].every(v=>typeof v==='string' && v.trim()!=='')) {
          const bar=parseBinanceKlineRow([k.t,k.o,k.h,k.l,k.c,k.v,k.T,k.q,k.n,k.V,k.Q]);
          if (bar && bar.quoteVolume!=null && bar.takerBuyVolume!=null && bar.takerBuyQuoteVolume!=null)
            finals.set(data.s,bar);
        }
      }
      const wake=()=>subscriptions.get(data.s)?.forEach(fn=>fn());
      const price = Number(k.o);
      const last = openings.get(data.s);
      if (Number(k.n) > 0 && price > 0 && Number.isFinite(price) && (!last || last.at < k.t)) {
        openings.set(data.s, { at: k.t, price });
        wake();
      } else if (k.x === true) wake();
    };
    socket.onclose = reconnect;
  };
  const release=()=>{
    if(symbols.some(s=>streamsBySymbol.get(s)===release))return;
    stopped = true;
    clearTimeout(retry);
    if (socket) { socket.onclose = null; socket.close(); }
  };
  symbols.forEach(s=>streamsBySymbol.set(s,release));
  connect();
}
