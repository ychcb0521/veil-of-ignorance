import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { intervalToMs, type KlineData } from './useBinanceData';
import { useReplayKlines } from './useReplayKlines';
import { CAMPAIGN_CHART_INTERVALS } from '@/lib/campaignChartContentSpan';
import { readPersistedStateRaw, subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { normalizeReplayKlines } from '@/lib/replayKlineWindow';
import type { IndicatorConfig } from '@/components/CandlestickChart';
import type { AccelerationMarketSource } from './useCleanAccelerationMinutes';

// ADX averages use the actual interval. Some research companions instead count
// bars on a 5-minute base, so reserve the larger window. Leave the old viewport
// overscan intact for panning, with a full mean and Wilder seed before it.
export function replayIndicatorBars(raw: string | null, step: number) {
  if (!raw || !(step > 0)) return 0;
  let settings: IndicatorConfig[];
  try { settings = JSON.parse(raw); } catch { return 0; }
  if (!Array.isArray(settings)) return 0;
  return indicatorBars(settings, step);
}

export function isChartAdx(item: IndicatorConfig) {
  return ['ADX','DIRECTIONAL_ADX','ADX_SIGNED_RETURN'].includes(item.type);
}

function indicatorBars(settings: IndicatorConfig[], step: number) {
  let bars = 0;
  for (const item of settings) {
    if (!item?.enabled) continue;
    const period = Number.isFinite(item.period) && item.period > 0 ? item.period : 14;
    const adx = isChartAdx(item);
    const hours = item.avgHours && Number.isFinite(item.avgHours) && item.avgHours > 0 ? item.avgHours : 24;
    const averaged = item.showAverage || (item.showAverage2 !== false && (adx || item.avgHours != null || item.showAverage2));
    const window = averaged ? Math.ceil(hours * 3600000 / (adx ? step : Math.min(step,300000))) + 2 : 0;
    bars = Math.max(bars, window + Math.ceil(period * (adx ? 24 : 2)));
  }
  return bars;
}

// Keep the seed outside the chart timeline, including after loading older candles.
export function useAdxHistory(symbol: string, before: number, step: number,
  settings: IndicatorConfig[], source?: AccelerationMarketSource) {
  const count = Math.min(12000, indicatorBars(settings.filter(isChartAdx), step));
  const interval = count && symbol ? CAMPAIGN_CHART_INTERVALS.find(i=>intervalToMs(i)===step) : undefined;
  const from = Math.max(0, before-count*step);
  const need = !!interval && from < before;
  const prefix = useReplayKlines(need ? symbol : '', from, before-1, interval, source);
  const history = useMemo(()=>{
    if (!need || prefix.loading || prefix.error) return null;
    const bars = normalizeReplayKlines(prefix.klines.filter(b=>b.time>=from && b.time<before))
      .map(({time,open,high,low,close})=>({timestamp:time,open,high,low,close}));
    return {symbol, step, bars};
  },[need,prefix.loading,prefix.error,prefix.klines,from,before,symbol,step]);
  return {history, error:need && prefix.error, retry:prefix.reload};
}

export function useReplayIndicatorHistory(
  symbol: string, step: number, source: AccelerationMarketSource | undefined,
  full: KlineData[], active: KlineData[],
) {
  const key = getUserPrefix() + 'indicators';
  const subscribe = useCallback((refresh:()=>void)=>subscribePersistedStateHydration(key, refresh),[key]);
  const read = useCallback(()=>readPersistedStateRaw(key),[key]);
  const raw = useSyncExternalStore(subscribe, read);
  const interval = CAMPAIGN_CHART_INTERVALS.find(i=>intervalToMs(i)===step);
  const requested = useMemo(()=>symbol && interval && active.length ? replayIndicatorBars(raw,step) : 0,
    [raw,step,symbol,interval,active.length]);
  // Bound corrupted or extreme preferences to eight additional public pages.
  const count = Math.min(requested,12000);
  const index = useMemo(()=>count ? full.indexOf(active[0]) : 0,[count,full,active]);
  const before = full[0]?.time ?? 0;
  const from = Math.max(0,before-Math.max(0,count-index)*step);
  const need = index >= 0 && from < before;
  const prefix = useReplayKlines(need ? symbol : '',from,before-1,interval,source);
  const loading = need && prefix.loading;
  const error = need ? prefix.error : null;
  const data = useMemo(()=>{
    if (!count || index < 0) return active;
    const cached = full.slice(Math.max(0,index-count), index);
    const extra = need && !loading && !error
      ? normalizeReplayKlines(prefix.klines.filter(b=>b.time>=from && b.time<before)) : [];
    if (!extra.length && !cached.length) return active;
    return [...extra,...cached,...active];
  },[active,full,index,count,need,loading,error,prefix.klines,from,before]);
  return {data,loading,error,retry:prefix.reload,limited:requested>count};
}
