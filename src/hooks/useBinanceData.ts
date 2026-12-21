import { assertBinancePublicAllowed, noteBinanceRateLimit, BinanceRateLimitError } from '@/lib/binanceRateLimit';
import { useState, useCallback, useRef } from "react";
import { FETCH_HANG_TIMEOUT_MS, PREFETCH_BATCH_BARS } from "@/lib/streamingWindow";
import { fetchSignalMarketKlines } from '@/lib/turingCupMarketData';
import { turingReplayFields, type TuringReopen } from '@/lib/turingCupReplayArchive';
import { isTuringCupSymbol } from '@/lib/turingCupSymbol';

export interface KlineData {
  turingReopen?: TuringReopen;
  DBL5_prices?:{open:string;high:string;low:string;close:string};DBL5_initialization_start?:number;DBL5_data_version?:string;
  /** Market-evidence-only raw quote amounts; never alter existing indicators’ normalized fields. */
  ATI6H_quoteVolume?:number; ATI6H_takerBuyQuoteVolume?:number; ATI6H_tick_size?:number; PRS6H_tick_size?:number;
  /** CBA-2只读取已收盘K线；回放成形根显式标记false。 */
  cba2Closed?: boolean;
  time: number; // ms timestamp (open time)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** 成交额（USDT，币安 K 线第 8 列）。动态谢林点等指标只用金额，缺失时不拿币数凑。 */
  quoteVolume?: number;
  /** 主动买入成交额（USDT，币安 K 线第 11 列）。 */
  takerBuyQuoteVolume?: number;
}

/**
 * 推给 klinecharts 的金额字段（turnover = 成交额，takerBuyTurnover = 主动买入额），progress 是成形中那根的进度。
 * 图表的每一条喂数路径（整批 setData 的 toKLineData、回放逐根 updateData）都必须用它，
 * 否则逐根推进的 K 线没有金额，动态谢林点要等下一次整批刷新才算得出来（看上去「滞后出现」）。
 */
export function chartAmountFields(d: Pick<KlineData, 'quoteVolume' | 'takerBuyQuoteVolume' | 'ATI6H_quoteVolume' | 'ATI6H_takerBuyQuoteVolume'>, progress = 1, includeVolumeAdx = false): { volumeAdxQuote?:number; turnover?: number; takerBuyTurnover?: number; ATI6H_quoteVolume?:number; ATI6H_takerBuyQuoteVolume?:number } {
  const raw={...(d.ATI6H_quoteVolume!==undefined?{ATI6H_quoteVolume:d.ATI6H_quoteVolume*progress}:{}),...(d.ATI6H_takerBuyQuoteVolume!==undefined?{ATI6H_takerBuyQuoteVolume:d.ATI6H_takerBuyQuoteVolume*progress}:{})};
  const volumeAdx = includeVolumeAdx && d.quoteVolume!=null && d.takerBuyQuoteVolume==null ? {volumeAdxQuote:d.quoteVolume*progress} : {};
  return {...volumeAdx,...(d.quoteVolume!=null&&d.takerBuyQuoteVolume!=null?{turnover:d.quoteVolume*progress,takerBuyTurnover:d.takerBuyQuoteVolume*progress}:{}),...raw};
}

/** 币安 K 线数组的两列金额（第 8 列成交额、第 11 列主动买入额）；缺失或非法就不带这两个字段。 */
export function klineAmountFields(row: readonly unknown[]): Pick<KlineData, 'quoteVolume' | 'takerBuyQuoteVolume' | 'ATI6H_quoteVolume' | 'ATI6H_takerBuyQuoteVolume'> {
  const q = Number(row[7]);
  const b = Number(row[10]);
  const qOk=Number.isFinite(q)&&q>=0&&row[7]!=null&&String(row[7]).trim()!=='',bOk=Number.isFinite(b)&&b>=0&&row[10]!=null&&String(row[10]).trim()!=='';
  // The default PRS quote mode does not depend on a taker column. Legacy fields keep their paired contract.
  if(!qOk||!bOk)return qOk?{ATI6H_quoteVolume:q}:{};
  return {quoteVolume:q,takerBuyQuoteVolume:Math.min(b,q),...(b>q?{ATI6H_quoteVolume:q,ATI6H_takerBuyQuoteVolume:b}:{})};
}

// Interval string → milliseconds
export function intervalToMs(interval: string): number {
  const map: Record<string, number> = {
    "1m": 60_000,
    "3m": 180_000,
    "5m": 300_000,
    "15m": 900_000,
    "30m": 1_800_000,
    "1h": 3_600_000,
    "2h": 7_200_000,
    "4h": 14_400_000,
    "6h": 21_600_000,
    "8h": 28_800_000,
    "12h": 43_200_000,
    "1d": 86_400_000,
    "3d": 259_200_000,
    "1w": 604_800_000,
    // 月线按最大自然月长度估算覆盖范围；Binance 的下一根月线会在实际月初接管。
    "1M": 2_678_400_000,
  };
  return map[interval] || 60_000;
}

/** HTTP 状态码：短退避只用于网关与服务端抖动；429 / 418 统一遵守公开行情冷却。 */
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);
/** 单个批次取数的最大重试次数（不含首次）。 */
const MAX_FETCH_RETRIES = 2;
/** 重试退避基数（毫秒），按指数增长：250 → 500。 */
const RETRY_BASE_MS = 250;
/**
 * 单次取数的挂死断路器：只用来保证在途锁一定会释放，不是超时重试策略
 * （取值与理由见 streamingWindow.ts 的 FETCH_HANG_TIMEOUT_MS）。
 */
const FETCH_TIMEOUT_MS = FETCH_HANG_TIMEOUT_MS;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch a single batch of klines from Binance fapi.
 *
 * 对 Binance REST 的网关抖动（5xx）做有界指数退避重试；429 / 418 保存共享冷却并停止本批次：
 * 「信号库」批量跳转 + 「手动启动」可能在短时间内连续打多次 klines 请求，偶发 429
 * 不应直接冒泡成「数据获取失败」。重试用尽后仍失败才抛出 `API <status>`，交由上层处理。
 */
async function fetchBatch(
  symbol: string,
  interval: string,
  params: { startTime?: number; endTime?: number; limit?: number },
  attempt = 0,
): Promise<KlineData[]> {
  if (!isTuringCupSymbol(symbol)) assertBinancePublicAllowed();
  const qs = new URLSearchParams({
    symbol,
    interval,
    limit: String(params.limit ?? 1000),
  });
  if (params.startTime != null) qs.set("startTime", String(params.startTime));
  if (params.endTime != null) qs.set("endTime", String(params.endTime));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchSignalMarketKlines(`https://fapi.binance.com/fapi/v1/klines?${qs}`, fetch, controller.signal);
  } catch (e: any) {
    // 挂死（AbortError）与网络抖动同样按「瞬时错误」重试
    if (attempt < MAX_FETCH_RETRIES) {
      await sleep(RETRY_BASE_MS * 2 ** attempt);
      return fetchBatch(symbol, interval, params, attempt + 1);
    }
    throw e;
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    if(res.status===429 || res.status===418){
      noteBinanceRateLimit(res);let body:unknown;try{body=await res.json();}catch{/* Headers still enforce cooldown. */}
      throw new BinanceRateLimitError(noteBinanceRateLimit(res,body));
    }
    if (RETRYABLE_STATUS.has(res.status) && attempt < MAX_FETCH_RETRIES) {
      await sleep(RETRY_BASE_MS * 2 ** attempt);
      return fetchBatch(symbol, interval, params, attempt + 1);
    }
    throw new Error(`API ${res.status}`);
  }
  const raw: any[][] = await res.json();
  return raw.map((k) => ({
    time: k[0] as number,
    open: parseFloat(k[1]),
    high: parseFloat(k[2]),
    low: parseFloat(k[3]),
    close: parseFloat(k[4]),
    volume: parseFloat(k[5]),
    ...klineAmountFields(k),
    ...turingReplayFields(k),
    DBL5_prices:{open:String(k[1]),high:String(k[2]),low:String(k[3]),close:String(k[4])},
  }));
}

/**
 * useBinanceData — lazy-loading kline data manager with sub-candle interpolation.
 */
/**
 * 「这次取数被后一次操作取代了」的返回值——不是失败。按**身份**识别：`data === SUPERSEDED_INIT_LOAD`。
 * 调用方拿到它应当静默放弃（以后发的操作为准）：不提示「数据获取失败」，不诊断、不重试——
 * 重试会反过来取代那次更新的请求。它同时是空数组，只看 `data.length > 0` 的老调用方照样不会拿它开局。
 */
export const SUPERSEDED_INIT_LOAD: KlineData[] = Object.freeze([] as KlineData[]) as KlineData[];

export interface InitLoadOptions {
  reverse?: boolean;
  /**
   * 提交之前由调用方先验这批数据（信号跳转：必须覆盖信号时刻）。返回 false = 不提交：
   * 数据原样交回供诊断，数据层（allData、数据集身份、分页水位）一个字不动——
   * 否则一次失败的跳转会把别的标的的 K 线留在数据层里，当前标的的委托就拿它撮合。
   */
  accept?: (candles: KlineData[]) => boolean;
}

export function useBinanceData() {
  const [allData, setAllData] = useState<KlineData[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Committed dataset identity; streaming appends keep the same generation. */
  const dataContextRef = useRef({ symbol: "", interval: "", generation: 0 });
  const oldestRef = useRef<number>(Infinity);
  const noMoreRef = useRef(false);
  const newestRef = useRef<number>(0);
  const noMoreNewerRef = useRef(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  // setState 是异步的：RAF 每帧调用时，连续两帧可能都读到 loadingNewer === false
  // 而重复发请求。用 ref 做真正的在途锁——进入函数体即置位，同步生效。
  const inflightNewerRef = useRef(false);
  const inflightOlderRef = useRef(false);
  const initLoadRequestIdRef = useRef(0);
  const initLoadPendingRef = useRef(false);

  /** Direct ref access to allData — avoids stale closures in RAF loops */
  const allDataRef = useRef<KlineData[]>([]);

  // RAF consumers must see a committed dataset immediately, not only after React
  // eventually evaluates a state updater (which can otherwise run after reset).
  const setAllDataAndRef = useCallback((updater: KlineData[] | ((prev: KlineData[]) => KlineData[])) => {
    const next = typeof updater === "function" ? updater(allDataRef.current) : updater;
    allDataRef.current = next;
    setAllData(next);
  }, []);

  const initLoad = useCallback(
    async (symbol: string, interval: string, anchorTime: number, opts?: InitLoadOptions) => {
      const requestId = ++initLoadRequestIdRef.current;
      initLoadPendingRef.current = true;
      // Invalidate paging requests from the previous dataset immediately. Their
      // finally blocks must not release locks acquired for the replacement.
      inflightNewerRef.current = false;
      inflightOlderRef.current = false;
      setLoadingNewer(false);
      setLoadingOlder(false);
      setLoading(true);
      setError(null);

      try {
        // 正放：锚点前 1000 根作历史 + 1000 根前瞻缓冲。缓冲从 300 提到 1000——
        // 300 根在 3m 周期 180 倍速（恰为 1 根/秒）下只够 5 分钟，之后就得完全依赖
        // 流式补给按时到达。注意这 1000 根值多少真实时间取决于倍速：180x/3m 是 16 分钟，
        // 而最快的 3600x/1m 只有 16.7 秒——所以余量判定必须按秒算（见 streamingWindow）。
        // 倒放（镜像）：完全对称——锚点后 1000 根作「主观历史」（真实未来，铺在镜像图
        // 左侧）+ 锚点前 1000 根作倒走的流式缓冲。这一侧原来只有 300 根，比 3600x/1m
        // 下算出的倒放预取阈值（480 根）还小，等于开局第一帧就发请求、成败系于单次取数。
        const [historyData, futureData] = opts?.reverse
          ? await Promise.all([
              fetchBatch(symbol, interval, { startTime: anchorTime, limit: 1000 }),
              fetchBatch(symbol, interval, { endTime: anchorTime - 1, limit: PREFETCH_BATCH_BARS }).catch(() => []),
            ])
          : await Promise.all([
              fetchBatch(symbol, interval, { endTime: anchorTime, limit: 1000 }),
              fetchBatch(symbol, interval, { startTime: anchorTime + 1, limit: 1000 }).catch(() => []),
            ]);
        // 正放要求锚点前有历史；倒放的「历史」在锚点后，任一侧有数据即可开局。
        if (opts?.reverse ? historyData.length === 0 && futureData.length === 0 : historyData.length === 0) {
          throw new Error("No data returned");
        }

        const seen = new Set(historyData.map((k) => k.time));
        const extra = futureData.filter((k) => !seen.has(k.time));
        // 倒放的 futureData 在锚点之前（真实更早），必须排在前面才保持升序。
        const merged = opts?.reverse ? [...extra, ...historyData] : [...historyData, ...extra];

        if (requestId !== initLoadRequestIdRef.current) {
          // Callers must not start a simulation using superseded candle data.
          return SUPERSEDED_INIT_LOAD;
        }
        if (opts?.accept && !opts.accept(merged)) return merged;

        // 仅在「确实拿到数据、本次请求仍是最新、调用方也验过」时，才提交数据层上下文。
        // 这样一次失败 / 被取代 / 没验过的取数不会改动已提交上下文 / oldestRef / noMoreRef / allData——
        // 失败的「信号库」跳转对「手动启动」所依赖的数据层是彻底的 no-op。
        dataContextRef.current = { symbol, interval, generation: requestId };
        oldestRef.current = merged[0].time;
        noMoreRef.current = false;
        newestRef.current = merged[merged.length - 1].time;
        noMoreNewerRef.current = false;
        inflightNewerRef.current = false;
        inflightOlderRef.current = false;
        setAllDataAndRef(merged);
        return merged;
      } catch (e: any) {
        if (requestId === initLoadRequestIdRef.current) {
          setError(e.message);
          return [];
        }
        return SUPERSEDED_INIT_LOAD;
      } finally {
        if (requestId === initLoadRequestIdRef.current) {
          initLoadPendingRef.current = false;
          setLoading(false);
        }
      }
    },
    [setAllDataAndRef],
  );

  /**
   * 向后补更晚的 K 线（loadOlder 的镜像）。倒放时镜像图左沿 = 真实更晚的数据，
   * 向左拖动即需要它；追加在数组尾部，保持升序。
   */
  const loadNewer = useCallback(async (): Promise<number> => {
    if (initLoadPendingRef.current || inflightNewerRef.current || noMoreNewerRef.current) return 0;
    const requestId = initLoadRequestIdRef.current;
    const { symbol, interval } = dataContextRef.current;
    if (!symbol || newestRef.current <= 0) return 0;

    inflightNewerRef.current = true;
    setLoadingNewer(true);
    try {
      const startTime = newestRef.current + 1;
      const newer = await fetchBatch(symbol, interval, { startTime, limit: PREFETCH_BATCH_BARS });
      if (requestId !== initLoadRequestIdRef.current) return 0;

      if (newer.length === 0) {
        noMoreNewerRef.current = true;
        return 0;
      }
      if (newer.length < PREFETCH_BATCH_BARS) noMoreNewerRef.current = true;

      newestRef.current = newer[newer.length - 1].time;

      setAllDataAndRef((prev) => {
        const existingLast = prev.length > 0 ? prev[prev.length - 1].time : -Infinity;
        const unique = newer.filter((k) => k.time > existingLast);
        return [...prev, ...unique];
      });

      return newer.length;
    } catch (e: any) {
      if (requestId === initLoadRequestIdRef.current) console.error("Failed to load newer data:", e);
      return 0;
    } finally {
      if (requestId === initLoadRequestIdRef.current) {
        inflightNewerRef.current = false;
        setLoadingNewer(false);
      }
    }
  }, [setAllDataAndRef]);

  const loadOlder = useCallback(async (): Promise<number> => {
    if (initLoadPendingRef.current || inflightOlderRef.current || noMoreRef.current) return 0;
    const requestId = initLoadRequestIdRef.current;
    const { symbol, interval } = dataContextRef.current;
    if (!symbol) return 0;

    inflightOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const endTime = oldestRef.current - 1;
      const older = await fetchBatch(symbol, interval, { endTime, limit: PREFETCH_BATCH_BARS });
      if (requestId !== initLoadRequestIdRef.current) return 0;

      if (older.length === 0) {
        noMoreRef.current = true;
        return 0;
      }

      if (older.length < PREFETCH_BATCH_BARS) noMoreRef.current = true;

      oldestRef.current = older[0].time;

      setAllDataAndRef((prev) => {
        const existingFirst = prev.length > 0 ? prev[0].time : Infinity;
        const unique = older.filter((k) => k.time < existingFirst);
        return [...unique, ...prev];
      });

      return older.length;
    } catch (e: any) {
      if (requestId === initLoadRequestIdRef.current) console.error("Failed to load older data:", e);
      return 0;
    } finally {
      if (requestId === initLoadRequestIdRef.current) {
        inflightOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [setAllDataAndRef]);

  /**
   * Get visible data up to simulated time with sub-candle interpolation.
   *
   * When `intervalMs` is provided and the last visible candle is still "forming"
   * (sim time hasn't reached candle close), its OHLCV values are interpolated
   * to create a realistic live-candle animation effect.
   */
  const getVisibleData = useCallback(
    (currentSimTime: number, intervalMs?: number): KlineData[] => {
      const visible = allData.filter((k) => k.time <= currentSimTime);
      if (visible.length === 0 || !intervalMs || intervalMs <= 0) return visible;

      const last = visible[visible.length - 1];
      const candleEnd = last.time + intervalMs;

      // If sim time hasn't completed this candle, interpolate its forming state
      if (currentSimTime < candleEnd) {
        const isLiveCandle = candleEnd > Date.now() - 60000;
        const progress = Math.max(0, Math.min(1, (currentSimTime - last.time) / intervalMs));

        // Close interpolates linearly from open toward final close
        const close = isLiveCandle ? last.close : last.open + (last.close - last.open) * progress;

        // High/low gradually reveal with a slight lead so extremes appear naturally
        const hlReveal = Math.min(1, progress * 1.5);
        const rawHigh = isLiveCandle ? last.high : last.open + (last.high - last.open) * hlReveal;
        const rawLow = isLiveCandle ? last.low : last.open + (last.low - last.open) * hlReveal;

        // Enforce OHLC constraints
        const high = isLiveCandle ? last.high : Math.max(last.open, close, rawHigh);
        const low = isLiveCandle ? last.low : Math.min(last.open, close, rawLow);

        visible[visible.length - 1] = {
          time: last.time,
          open: last.open,
          high,
          low,
          close,
          volume: last.volume * progress,
          ...(last.quoteVolume != null && last.takerBuyQuoteVolume != null
            ? { quoteVolume: last.quoteVolume * progress, takerBuyQuoteVolume: last.takerBuyQuoteVolume * progress }
            : {}),
        };
      }

      return visible;
    },
    [allData],
  );

  /**
   * 在途查询。给 RAF 侧的预取节流用：节流戳只应在「真正发起请求」时写，
   * 否则在途期间条件一直为真，每 2 秒盲写一次会把失败后的重试推迟到下一个
   * 2 秒边界——等于把余量预算凭空多花 2 秒。
   */
  const isFetchingNewer = useCallback(() => inflightNewerRef.current, []);
  const isFetchingOlder = useCallback(() => inflightOlderRef.current, []);

  const reset = useCallback(() => {
    initLoadRequestIdRef.current += 1;
    initLoadPendingRef.current = false;
    dataContextRef.current = { symbol: "", interval: "", generation: initLoadRequestIdRef.current };
    inflightNewerRef.current = false;
    inflightOlderRef.current = false;
    setLoadingNewer(false);
    setLoadingOlder(false);
    setAllDataAndRef([]);
    oldestRef.current = Infinity;
    noMoreRef.current = false;
    newestRef.current = 0;
    noMoreNewerRef.current = false;
    setError(null);
    setLoading(false);
  }, [setAllDataAndRef]);

  return {
    allData,
    allDataRef,
    dataContextRef,
    loading,
    loadingOlder,
    loadingNewer,
    error,
    initLoad,
    loadOlder,
    loadNewer,
    isFetchingNewer,
    isFetchingOlder,
    getVisibleData,
    reset,
  };
}
