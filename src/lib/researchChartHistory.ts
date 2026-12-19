import { dbl5ProfileForFeature } from '@/lib/dbl5m';
/** Hidden, symbol-isolated prehistory for chart indicator warmup. Never adds visible candles. */
import type { KLineData } from 'klinecharts';
import { chartHistoryInterval, historyStart } from './chartHistoryInterval';
import type { InstantCampaignInput } from './fish/instantCampaign';
import { fetchResearchKlines, RESEARCH_INTERVALS } from '@/lib/deepRsa/marketData';
import { isTuringCupSymbol } from '@/lib/turingCupSymbol';
import { getUserPrefix } from '@/lib/userStoragePrefix';

interface Entry { from: number; desiredFrom:number; bars: KLineData[]; pending: boolean; retryAt: number; views:Map<number,KLineData[]> }
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
export const researchHistoryVersion = () => version;
export function subscribeResearchHistory(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function resetResearchHistory() { entries.clear(); version++; }
const sourceOf = (bar: KLineData) => bar.researchMarketSource as InstantCampaignInput['source'] | undefined;
const historyKey = (symbol: string, interval: string, to: number, bar: KLineData, namespace?: string) =>
  `${sourceOf(bar)?.exchange ?? ''}|${sourceOf(bar)?.market ?? ''}|${isTuringCupSymbol(symbol) ? getUserPrefix() : ''}${namespace ? namespace + '|' : ''}${symbol}|${interval}|${to}`;

export function chartPrehistory(data: KLineData[], bars: number, step: number, namespace?:string): KLineData[] {
  const symbol = data[0]?.researchSymbol;
  const interval = chartHistoryInterval(step);
  if (typeof symbol !== 'string' || !interval || !data.length || !Number.isFinite(bars) || bars <= 0) return [];
  const to = data[0].timestamp, from = historyStart(to,Math.ceil(bars),step);
  const key = historyKey(symbol, interval, to, data[0], namespace);
  let entry = entries.get(key);
  if (!entry) {
    entry = { from: to, desiredFrom:from,bars: [], pending: false, retryAt: 0, views:new Map() };
    entries.set(key, entry);
    // Pending requests retain their own entry; evicted results cannot notify a different chart.
    if (entries.size > 24) entries.delete(entries.keys().next().value!);
  }
  entry.desiredFrom=Math.min(entry.desiredFrom,from);
  if (entry.from > from && !entry.pending && Date.now() >= entry.retryAt) {
    const current = entry;
    current.pending = true;
    // Collect every selected indicator's demand in this render before fetching.
    // Otherwise each larger window forces all formulas to restart once again.
    queueMicrotask(async()=>{try{do{const target=current.desiredFrom;
      const source = sourceOf(data[0]);
      const strict = !!dbl5ProfileForFeature(namespace)||['ati6h','prs6h','sbs_5m'].includes(namespace??'');
      const native = source && RESEARCH_INTERVALS.find(i=>i===interval);
      const result = !source ? await fetchResearchKlines(symbol,target,to,undefined,undefined,interval,strict)
        : native ? await (await import('@/hooks/useFish')).readPageInstantCampaignCandles(
          source,native,target,to,new AbortController().signal) : [];
      if(entries.get(key)!==current)return;
      current.from=target;
      current.bars=result.filter(b => b.openTime < to).map(b => ({ timestamp: b.openTime,
        ...(strict?{researchSymbol:symbol,
          PRS6H_tick_size:data[0].PRS6H_tick_size, ATI6H_tick_size:data[0].ATI6H_tick_size}:{}), ...(b.DBL5_prices?{DBL5_prices:b.DBL5_prices}:{}), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? Number.NaN,
        ...(b.quoteVolume != null ? { turnover: b.quoteVolume } : {}),
        ...(b.takerBuyQuoteVolume != null ? { takerBuyTurnover: b.takerBuyQuoteVolume } : {}),
      }));
      current.views.clear();
      }while(current.desiredFrom<current.from);
      current.pending = false;
      version++;
      for (const fn of listeners) fn();
    }catch{current.pending=false;current.retryAt=Date.now()+30_000;}});
  }
  if(!namespace)return entry.bars;
  // A stable slice is part of the worker channel identity. Re-filtering on every
  // redraw discards completed results before a namespaced indicator can paint.
  let view=entry.views.get(from);
  if(!view){view=entry.bars.filter(b=>b.timestamp>=from);entry.views.set(from,view);}
  return view;
}

/** An exact-state feature must wait for the complete requested prefix, not publish a provisional origin. */
export function chartPrehistoryReady(data:KLineData[],bars:number,step:number,namespace?:string):boolean {
 if(bars<=0)return true;const interval=chartHistoryInterval(step),to=data[0]?.timestamp,symbol=data[0]?.researchSymbol;
 if (typeof symbol !== 'string' || !interval) return false;
 const entry=entries.get(historyKey(symbol,interval,to,data[0],namespace));return !!entry&&!entry.pending&&entry.from<=historyStart(to,Math.ceil(bars),step);
}
