import {MATURITY_BARS} from '@/lib/trendMaturity';
import { momentumSpec,TWO_ADX_RETURN, DIRECTIONAL_TWO_ADX, directionalTwoAdxHistory, hasVadxComponent } from '@/lib/directionalTwoAdx';
import { priceVadxHistory } from '@/lib/priceVadx';
import { smoothAdxHistory } from '@/lib/smoothAdxHistory';
import { isSmoothAdx } from '@/lib/volumeAdx';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { chartAmountFields, type KlineData } from './useBinanceData';
import { useReplayKlines } from './useReplayKlines';
import { chartHistoryInterval, historyStart, usesCampaignReader } from '@/lib/chartHistoryInterval';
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
  return hasVadxComponent(item.type) || isSmoothAdx(item.type) || ['ADX','DIRECTIONAL_ADX','DIRECTIONAL_ADX_ATR','DIRECTIONAL_ADX_ATR_VD_A','DIRECTIONAL_ADX_ATR_VD','ADX_SIGNED_RETURN','ADX_SIGNED_RETURN_ATR'].includes(item.type);
}

function indicatorBars(settings: IndicatorConfig[], step: number) {
  let bars = 0;
  for (const item of settings) {
    if (!item?.enabled) continue;
    const period = Number.isFinite(item.period) && item.period > 0 ? item.period : 14;
    const adx = isChartAdx(item);
    const hours = item.avgHours && Number.isFinite(item.avgHours) && item.avgHours > 0 ? item.avgHours : 24;
    const averaged = item.showPositiveSum || item.showNegativeSum || item.showPositiveRatio || item.showAverage || (item.showAverage2 !== false && (adx || item.avgHours != null || item.showAverage2));
    const window = averaged ? Math.ceil(hours * 3600000 / (adx ? step : Math.min(step,300000))) + 2 : 0;
    // A 24h rolling volume baseline feeds a second 24h z-score, before any chart average.
    if (hasVadxComponent(item.type)) {
      const history=(momentumSpec(item.type)||item.type===DIRECTIONAL_TWO_ADX.core||item.type===TWO_ADX_RETURN.core)?directionalTwoAdxHistory:priceVadxHistory;
      bars=Math.max(bars,window+history(period,item.smoothBars??3)+1);
      continue;
    }
    const volumeHistory = isSmoothAdx(item.type) ? smoothAdxHistory(period,item.smoothBars??period,step/60000) : item.type.startsWith('DIRECTIONAL_ADX_ATR_VD') ? 2*Math.ceil(86400000/step) : 0;
    bars = Math.max(bars, window + Math.max(volumeHistory,Math.ceil(period * (adx ? 24 : 2))));
  }
  return bars;
}

// Keep the seed outside the chart timeline, including after loading older candles.
export function useTechnicalHistory(symbol: string, before: number, step: number,
  settings: IndicatorConfig[], source?: AccelerationMarketSource, maturity=false) {
  const count = useMemo(()=>maturity ? (step===300000?MATURITY_BARS:0) : Math.min(12000,settings.reduce((max,item)=>{
    if (isChartAdx(item)) return Math.max(max,indicatorBars([item],step));
    const period = Number.isFinite(item.period) && item.period > 0 ? item.period : 14;
    // DSP and CBA-2 express their decay in 5m-based hours. CBI also uses
    // a 24h baseline. Standard rolling indicators express periods in bars.
    const unit = ['DSP','CBA-2'].includes(item.type) ? 12 : 1;
    return Math.max(max, item.type==='CBI' ? 576 : 128, Math.ceil(24*period*unit));
  },0)),[settings,step,maturity]);
  const interval = count && symbol ? chartHistoryInterval(step) : undefined;
  const from = historyStart(before,count,step);
  const need = !!interval && from < before;
  const prefix = useReplayKlines(need ? symbol : '', from, usesCampaignReader(source) ? before : before-1, interval, source,maturity?'background':'interactive');
  const history = useMemo(()=>{
    if (!need || prefix.loading || prefix.error) return null;
    const bars = normalizeReplayKlines(prefix.klines.filter(b=>b.time>=from && b.time<before))
      .map(b=>({timestamp:b.time,open:b.open,high:b.high,low:b.low,close:b.close,
        volume:b.volume,...chartAmountFields(b, 1, true)}));
    return {symbol, step, bars};
  },[need,prefix.loading,prefix.error,prefix.klines,from,before,symbol,step]);
  return {history, loading:need && prefix.loading, error:need && prefix.error, retry:prefix.reload};
}

export function useReplayIndicatorHistory(
  symbol: string, step: number, source: AccelerationMarketSource | undefined,
  full: KlineData[], active: KlineData[],
) {
  const key = getUserPrefix() + 'indicators';
  const subscribe = useCallback((refresh:()=>void)=>subscribePersistedStateHydration(key, refresh),[key]);
  const read = useCallback(()=>readPersistedStateRaw(key),[key]);
  const raw = useSyncExternalStore(subscribe, read);
  const interval = chartHistoryInterval(step);
  const requested = useMemo(()=>symbol && interval && active.length ? replayIndicatorBars(raw,step) : 0,
    [raw,step,symbol,interval,active.length]);
  // Bound corrupted or extreme preferences to eight additional public pages.
  const count = Math.min(requested,12000);
  const index = useMemo(()=>count ? full.indexOf(active[0]) : 0,[count,full,active]);
  const before = full[0]?.time ?? 0;
  const from = historyStart(before,Math.max(0,count-index),step);
  const need = index >= 0 && from < before;
  const prefix = useReplayKlines(need ? symbol : '',from,usesCampaignReader(source) ? before : before-1,interval,source);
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
