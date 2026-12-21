import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { formatUTC8 } from "@/lib/timeFormat";
import { useTradingContext, type PlaceOrderParams, type CoinTimelineState } from "@/contexts/TradingContext";
import { useAuth } from "@/contexts/AuthContext";
import { SUPERSEDED_INIT_LOAD, useBinanceData, intervalToMs, chartAmountFields, type KlineData } from "@/hooks/useBinanceData";
import { isTuringCupSymbol } from '@/lib/turingCupSymbol';
import { useBackgroundPrices } from "@/hooks/useBackgroundPrices";
import { useReplayChartRestore } from "@/hooks/useReplayChartRestore";
import { usePersistedState, clearSimState } from "@/hooks/usePersistedState";
import { useIsMobile } from "@/hooks/use-mobile";
import { TimeControl } from "@/components/TimeControl";
import { SessionModeControls } from "@/components/SessionModeControls";
import { CandlestickChart, type ChartImperativeApi } from "@/components/CandlestickChart";
import { MultiChartLayout } from "@/components/MultiChartLayout";
import { MarketDataPanel, type MarketDataTab } from "@/components/MarketDataPanel";
import { PGapPanel } from "@/components/PGapPanel";
import { useCampaignWinRate } from "@/hooks/useCampaignWinRate";
import { TickerBar } from "@/components/TickerBar";
import { ReplayDeskPanels, useReplayDeskVisibility } from "@/components/ReplayDeskPanels";
import { OrderPanel } from "@/components/OrderPanel";
import { PositionPanel } from "@/components/PositionPanel";
import { TradingDeskActionPanel, type DeskMode } from "@/components/TradingDeskActionPanel";
import { createPositionChartPreview, PositionMarketPreview, usePositionMarketPreview, type PositionChartPreview } from "@/components/PositionMarketPreview";
import { SymbolSelector } from "@/components/SymbolSelector";
import { AccountInfo } from "@/components/AccountInfo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { MobileLayout } from "@/components/mobile/MobileLayout";
import { AssetOverview } from "@/components/AssetOverview";
import { LiquidationModal } from "@/components/LiquidationModal";
import { TradeInsightsPanel } from "@/components/TradeInsightsPanel";
import { CoolingOffModal, useCoolingOff } from "@/components/CoolingOffModal";
import { getConditionalTriggerDecisionFromRange } from "@/lib/conditionalOrders";
import { fetchCanonicalTimePriceAt } from "@/lib/canonicalTimePrice";
import { applyCurrentPriceToVisibleData } from "@/lib/visibleDataPrice";
import { matchDatasetKey, planMatchBatch, type MatchCursor } from "@/lib/matchingWindow";
import { earliestLongStopPrice } from "@/lib/longRiskAnchor";
import { formatPrice, getPriceDecimals } from "@/lib/formatters";
import {
  getReverseVisibleData,
  mirrorSettledBar,
  mirrorTime,
  reverseFormingBar,
  snapToBarStart,
} from "@/lib/reversePlayback";
import {
  forwardPreloadBars,
  isForwardExhausted,
  needsForwardPreload,
  needsReversePreload,
  reversePreloadBars,
  PREFETCH_DEBOUNCE_MS,
} from "@/lib/streamingWindow";
import { stepTrailingStop } from "@/lib/trailingStop";
import { upsertOrderSnapshot } from "@/lib/orderSnapshotHistory";
import { replayTimelineScope } from "@/lib/replayTimeline";
import { planForwardReplayStep, type ForwardReplayCursor } from "@/lib/replayExecution";
import {
  diagnoseSignalJump,
  hasKlineCoveringSignalTime,
  type SignalJumpOptions,
  type SignalJumpResult,
} from "@/lib/signalJumpDiagnostics";
import { buildOperationAssetHistory, buildOperationDailyPnl, buildOperationDailyPnlDetails, pnlForOperationDate } from "@/lib/assetReport";
import { toast } from '@/lib/notificationCenter';
import { Wallet, Crosshair, BookOpen, Tag } from "lucide-react";
import { Link } from "react-router-dom";
import { JournalNavMenu } from "@/components/journal/JournalNavMenu";
import type { PendingOrder, Position, TradeRecord } from "@/types/trading";
import { clearAddSizingPlan } from "@/lib/addSizingPlan";
import { calcUnrealizedPnl } from "@/types/trading";
import type { ExecutionTradeSnapshot } from "@/lib/executionAssets";
import type { AssetState } from "@/types/assets";
import {
  executeSettlementFill,
  formatSettlementQuantity,
  getPositionNotionalUsd,
  getPositionUnits,
  isCoinSettled,
  isPositionOpen,
  mergeFilledPosition,
  type PositionMergeResult,
} from "@/lib/tradingSettlement";
import { recheckedAtFill, twapSliceTrigger } from "@/lib/positionLimit";
import { twapSlicePlan } from "@/lib/marketLotSize";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";

// Price protection threshold: reject conditional triggers if |last - mark| / mark > 2%
const PRICE_PROTECTION_THRESHOLD = 0.02;
// 倒放（镜像视图）下传给图表的空成交列表——标记按真实时间戳定位会在镜像轴上错位。
const EMPTY_TRADE_HISTORY: TradeRecord[] = [];

const Index = () => {
  const { user, profile, signOut } = useAuth();
  const ctx = useTradingContext();
  const {
    sim,
    activeSymbol,
    setActiveSymbol,
    setDefaultActiveSymbol,
    interval,
    setInterval: setIntervalVal,
    positionsMap,
    setPositionsMap,
    ordersMap,
    setOrdersMap,
    filledOrders,
    setFilledOrders,
    priceMap,
    setPriceMap,
    markPriceAsOf,
    publishMatchRange,
    balance,
    spotBalance,
    fundingBalance,
    isolatedBalances,
    tradeHistory,
    activeSymbolPositions,
    activeSymbolOrders,
    allPositions,
    allOrders,
    currentPrice,
    activeSymbols,
    pricePrecision,
    quantityPrecision,
    setPricePrecision,
    setQuantityPrecision,
    handlePlaceOrder,
    handleClosePosition,
    handleCancelOrder,
    handlePlaceTpSl,
    applyAttachedTpSl,
    applyMergeSideEffects,
    judgePlannedAddFill,
    liquidateIsolatedOnCandle,
    applySymbolLeverage,
    settleFillDebit,
    getPositionLimitMode,
    executeReduceOnlyTrigger,
    handleAdjustMargin,
    handleClearSymbolData,
    liquidationOpen,
    liquidationDetails,
    closeLiquidationModal,
    timeMode,
    setTimeMode,
    timeDirection,
    setTimeDirection,
    reverseCapTime,
    setReverseCapTime,
    tradingMode,
    recordExecutionTrade,
    coinTimelines,
    setCoinTimelines,
    totalPositionCount,
    getEffectiveTime,
    getLiveSimTime,
    getTimelineId,
    canExecuteReplayOrder,
    stampClock,
    forkReplayTimeline,
    endReplayTimeline,
    getCoinState,
    getEffectiveBalance,
    getEffectiveAvailable,
  } = ctx;

  const { allData, allDataRef, dataContextRef, loading, loadingOlder, error, initLoad, loadOlder, loadNewer, isFetchingNewer, isFetchingOlder, getVisibleData, reset } =
    useBinanceData();

  // Background price polling for non-active symbols
  useBackgroundPrices();

  const [bottomTab, setBottomTab] = useState("positions");
  const [crosshairPrice, setCrosshairPrice] = useState<number | null>(null);
  const [pickMode, setPickMode] = useState(false);
  const [pickedPrice, setPickedPrice] = useState<number | null>(null);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [perfSymbol, setPerfSymbol] = useState<string | null>(null);
  const [coolingOffModalOpen, setCoolingOffModalOpen] = useState(false);
  const [priceProtection, setPriceProtection] = usePersistedState("price_protection", true);
  // 盘口开合走持久化：这是「界面设置 → 模块显隐」的真值来源，
  // 页内的关闭按钮和抽屉里的开关改的是同一个状态，刷新后也保留。
  const [isOrderBookOpen, setIsOrderBookOpen] = usePersistedState<boolean>('panel_orderbook_open_v1', true);
  // 盘口（订单簿/最新成交/市场异动）默认折叠、位于下方；P_gap 在上且默认完整显示。
  const [isMarketDataCollapsed, setIsMarketDataCollapsed] = useState(true);
  const [isPGapCollapsed, setIsPGapCollapsed] = usePersistedState<boolean>('panel_pgap_collapsed_v1', false);
  const campaignWinRate = useCampaignWinRate();
  // 当前标的多单的加权平均开仓价，供 P_gap 的「可落袋 R」使用。
  // 按数量加权正是让「总未实现盈亏 ÷ 总预期最大亏损」成立的那个均价。
  const activeLongEntry = useMemo(() => {
    let qty = 0;
    let notional = 0;
    for (const position of activeSymbolPositions) {
      if (position.side !== "LONG") continue;
      const q = Number(position.quantity);
      const e = Number(position.entryPrice);
      if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(e) || e <= 0) continue;
      qty += q;
      notional += q * e;
      }
    return qty > 0
      ? { price: notional / qty, count: activeSymbolPositions.filter(p => p.side === "LONG").length }
      : { price: null as number | null, count: 0 };
  }, [activeSymbolPositions]);
  // b_可落袋 的风险锚：该多单最早设定的止损（在挂 + 已触发里 createdAt 最早）。
  const activeLongRiskAnchor = useMemo(
    () => earliestLongStopPrice(activeSymbol, activeSymbolPositions, activeSymbolOrders, filledOrders),
    [activeSymbol, activeSymbolPositions, activeSymbolOrders, filledOrders],
  );
  const [marketDataTab, setMarketDataTab] = useState<MarketDataTab>("orderBook");

  const coolingOff = useCoolingOff();

  const iMs = useMemo(() => intervalToMs(interval), [interval]);

  // Track the original start time for synced mode
  const [syncedOriginTime, setSyncedOriginTime] = usePersistedState<number | null>("synced_origin_time", null);

  // ===== ACTIVE COIN STATE (isolation-aware) =====
  // This is the single source of truth for UI: status, time, speed
  const activeCoinState = useMemo(() => {
    if (timeMode === "synced") {
      return { status: sim.status, time: sim.currentSimulatedTime, speed: sim.speed, originTime: syncedOriginTime };
    }
    const ct = coinTimelines[activeSymbol];
    if (!ct || ct.status === "stopped")
      return { status: "stopped" as const, time: 0, speed: 1, originTime: null as number | null };
    return { status: ct.status, time: ct.time, speed: ct.speed, originTime: ct.originTime };
  }, [timeMode, sim.status, sim.currentSimulatedTime, sim.speed, coinTimelines, activeSymbol, syncedOriginTime]);

  const [deskMode, setDeskMode] = useState<DeskMode>("live");
  const [positionPreview,setPositionPreview] = useState<PositionChartPreview|null>(null);
  const [managedLivePositionKey, setManagedLivePositionKey] = useState<string>();
  const [instantCloseOpen, setInstantCloseOpen] = useState(false);
  const [instantClosePositionId, selectInstantClosePosition] = useState<string>();
  const positionMarket = usePositionMarketPreview(positionPreview, interval);
  const activeReplaySymbol = positionPreview?.symbol ??
    (activeCoinState.status !== "stopped" && activeCoinState.time > 0 ? activeSymbol : null);
  const [replayDeskExpanded, setReplayDeskExpanded] = useReplayDeskVisibility(activeReplaySymbol);

  // Effective time for data filtering
  const effectiveSimTime = useMemo(() => {
    if (timeMode === "synced") return sim.currentSimulatedTime;
    const ct = coinTimelines[activeSymbol];
    return ct?.time ?? 0;
  }, [timeMode, sim.currentSimulatedTime, coinTimelines, activeSymbol]);

  useReplayChartRestore({
    status: activeCoinState.status, symbol: activeSymbol, interval,
    clockReady: effectiveSimTime > 0,
    reverse: timeDirection === -1, getTime: getLiveSimTime,
    dataRef: allDataRef, contextRef: dataContextRef, initLoad,
    onRestored: () => toast.info("已恢复模拟会话"),
  });

  // 倒放镜面：本次倒放的起点（对齐 K 线开盘）。同步模式用全局值，隔离模式各币种自带。
  const activeReverseCap = useMemo(() => {
    if (timeDirection !== -1) return null;
    if (timeMode === 'isolated') return coinTimelines[activeSymbol]?.reverseCapTime ?? null;
    return reverseCapTime;
  }, [timeDirection, timeMode, coinTimelines, activeSymbol, reverseCapTime]);

  const visibleData = useMemo(() => {
    if (timeDirection === -1) {
      // 镜像视图：真实时间更晚的作为主观历史铺在图上，更早的逐帧从右侧出现。
      if (activeReverseCap == null) return [];
      return getReverseVisibleData(allData, effectiveSimTime, activeReverseCap, iMs);
    }
    return getVisibleData(effectiveSimTime, iMs);
  }, [timeDirection, activeReverseCap, allData, getVisibleData, effectiveSimTime, iMs]);

  const [activeDisplayPrice, setActiveDisplayPrice] = useState(() => currentPrice || 0);
  const displayCurrentPrice = activeDisplayPrice > 0 ? activeDisplayPrice : currentPrice;
  const displayPriceMap = useMemo(() => {
    if (!displayCurrentPrice || displayCurrentPrice <= 0) return priceMap;
    if (priceMap[activeSymbol] === displayCurrentPrice) return priceMap;
    return { ...priceMap, [activeSymbol]: displayCurrentPrice };
  }, [activeSymbol, displayCurrentPrice, priceMap]);

  const displayData = useMemo(
    () => applyCurrentPriceToVisibleData(visibleData, displayCurrentPrice).map((bar, i) => {
      if (i !== visibleData.length - 1) return bar;
      const closed = timeDirection === -1 && activeReverseCap != null
        ? effectiveSimTime <= mirrorTime(activeReverseCap, bar.time)
        : effectiveSimTime >= bar.time + iMs;
      return { ...bar, cba2Closed: closed };
    }),
    [visibleData, displayCurrentPrice, effectiveSimTime, iMs, timeDirection, activeReverseCap],
  );

  // 倒放坐标轴换算：镜像时间 → 真实时间（对合函数，正反同式）。
  // 图表内部时间轴用镜像时间（严格递增），标签与十字线显示真实时间——从左到右递减。
  const reverseAxisTransform = useMemo(
    () => (timeDirection === -1 && activeReverseCap != null
      ? (ts: number) => mirrorTime(activeReverseCap, ts)
      : null),
    [timeDirection, activeReverseCap],
  );

  const latestVisiblePrice = useMemo(() => {
    const latest = visibleData[visibleData.length - 1];
    return Number(latest?.close ?? 0);
  }, [visibleData]);

  // 价格精度的数据回退：换币时会清掉 priceMap 里的旧价防串价，此时 context 的
  // pricePrecision 退回 2 位——klinecharts 的刻度步长受精度限制，0.0128 的币按
  // 0.01 画刻度会把 Y 轴撑爆、蜡烛挤成一条。实时价缺位时改用最新可见 K 线的
  // 收盘价推导精度，保证新币种一进来盘面就自适应。
  const chartPricePrecision = useMemo(() => {
    if (currentPrice > 0) return pricePrecision;
    const vis = Number(latestVisiblePrice || 0);
    return vis > 0 ? getPriceDecimals(vis) : pricePrecision;
  }, [currentPrice, latestVisiblePrice, pricePrecision]);

  // Should the RAF engine be running?
  const shouldRunEngine = useMemo(() => {
    if (timeMode === "synced") return sim.status === "playing";
    return Object.values(coinTimelines).some((ct) => ct.status === "playing");
  }, [timeMode, sim.status, coinTimelines]);

  // ===== REFS =====
  const chartApiRef = useRef<{ updateData: (candle: any) => void } | null>(null);
  const cursorRef = useRef(0);
  const forwardReplayCursorRef = useRef<ForwardReplayCursor | null>(null);
  /** 正放游标连续处于「时钟落在水位之前」的起始真实时刻；见 runForwardChartTick 里的自愈。 */
  const forwardRegressedSinceRef = useRef<number | null>(null);
  /** 倒放帧上一次看到的数据集身份（标的|周期|数据集代次|时间线）：换了就只播种、不算越过。 */
  const reverseReplayKeyRef = useRef<string | null>(null);
  const gameLoopInitRef = useRef(false);
  const clockRef = useRef<HTMLSpanElement>(null);

  const lastReactFlushRef = useRef(0);
  const lastDisplayPriceFrameRef = useRef(0);
  const lastDisplayPriceFlushRef = useRef(0);
  const lastPersistRef = useRef(0);
  const timeModeRef = useRef(timeMode);
  const timeDirectionRef = useRef(timeDirection);
  // 逐 K 强平走 ref：RAF 循环不因这个回调换身份而重建。
  const liquidateOnCandleRef = useRef(liquidateIsolatedOnCandle);
  liquidateOnCandleRef.current = liquidateIsolatedOnCandle;
  const activeReverseCapRef = useRef(activeReverseCap);
  // 倒放追踪上一帧的模拟时刻（按时间而非下标——loadOlder 前插会移动下标）。
  const lastReverseSimTimeRef = useRef<number | null>(null);
  const activeSymbolRef = useRef(activeSymbol);
  const coinTimelinesRef = useRef(coinTimelines);
  // 正放触顶自动补更晚的 K 线：节流 + 由 loadNewer 自身的 noMore/inflight 守卫兜底。
  const loadNewerRef = useRef(loadNewer);
  const forwardLoadNewerAtRef = useRef(0);
  // 只在「喂完最后一根」的那一刻提示一次，避免暂停后每帧重复弹 toast。
  const forwardExhaustedRef = useRef(false);
  // 倒放触底自动补更早的 K 线：节流 + 由 loadOlder 自身的 noMore/inflight 守卫兜底。
  const reverseLoadOlderAtRef = useRef(0);
  // 倒放触底同样只提示一次（与 forwardExhaustedRef 对称）。
  const reverseExhaustedRef = useRef(false);
  const loadOlderRef = useRef(loadOlder);
  const isFetchingNewerRef = useRef(isFetchingNewer);
  const isFetchingOlderRef = useRef(isFetchingOlder);
  const handlePauseRef = useRef<() => void>(() => {});
  const latestChartPriceRef = useRef(currentPrice || 0);
  const activeDisplayPriceRef = useRef(activeDisplayPrice || currentPrice || 0);
  const renderedDisplayPriceRef = useRef(activeDisplayPrice || currentPrice || 0);
  const canonicalPriceSampleRef = useRef<{ symbol: string; simTime: number; wallTime: number } | null>(null);
  // Keep ref synced with currentPrice from context as a fallback
  useEffect(() => {
    if (currentPrice > 0 && latestChartPriceRef.current <= 0) {
      latestChartPriceRef.current = currentPrice;
    }
  }, [currentPrice]);
  useEffect(() => {
    activeDisplayPriceRef.current = activeDisplayPrice;
    renderedDisplayPriceRef.current = activeDisplayPrice;
  }, [activeDisplayPrice]);
  const effectiveSimTimeRef = useRef(effectiveSimTime);
  const priceProtectionRef = useRef(priceProtection);
  const ordersMapRef = useRef(ordersMap);
  const priceMapRef = useRef(priceMap);
  const currentPriceRef = useRef(currentPrice);
  const latestVisiblePriceRef = useRef(latestVisiblePrice);
  const canonicalPriceRequestRef = useRef(0);
  const conditionalTriggerLocksRef = useRef<Set<string>>(new Set());
  const conditionalTriggerRetryAtRef = useRef(new Map<string, number>());

  useEffect(() => {
    timeModeRef.current = timeMode;
  }, [timeMode]);
  useEffect(() => {
    timeDirectionRef.current = timeDirection;
    // 方向切换 = 图表视图整体重建（正常↔镜像），游标与倒放追踪都重新初始化。
    gameLoopInitRef.current = false;
    lastReverseSimTimeRef.current = null;
  }, [timeDirection]);
  useEffect(() => {
    activeReverseCapRef.current = activeReverseCap;
  }, [activeReverseCap]);
  useEffect(() => {
    loadOlderRef.current = loadOlder;
  }, [loadOlder]);
  useEffect(() => {
    loadNewerRef.current = loadNewer;
  }, [loadNewer]);
  useEffect(() => {
    isFetchingNewerRef.current = isFetchingNewer;
    isFetchingOlderRef.current = isFetchingOlder;
  }, [isFetchingNewer, isFetchingOlder]);
  useEffect(() => {
    activeSymbolRef.current = activeSymbol;
  }, [activeSymbol]);
  useEffect(() => {
    coinTimelinesRef.current = coinTimelines;
  }, [coinTimelines]);
  useEffect(() => {
    effectiveSimTimeRef.current = effectiveSimTime;
  }, [effectiveSimTime]);
  useEffect(() => {
    priceProtectionRef.current = priceProtection;
  }, [priceProtection]);
  useEffect(() => {
    ordersMapRef.current = ordersMap;
  }, [ordersMap]);
  useEffect(() => {
    priceMapRef.current = priceMap;
  }, [priceMap]);
  useEffect(() => {
    currentPriceRef.current = currentPrice;
  }, [currentPrice]);
  useEffect(() => {
    latestVisiblePriceRef.current = latestVisiblePrice;
  }, [latestVisiblePrice]);

  const refreshCanonicalPrice = useCallback(
    async (symbol: string, time: number) => {
      if (!symbol || !Number.isFinite(time) || time <= 0) return;
      const requestId = ++canonicalPriceRequestRef.current;
      const price = await fetchCanonicalTimePriceAt(symbol, time).catch(() => null);
      if (requestId !== canonicalPriceRequestRef.current || !price || price.close <= 0) return;

      canonicalPriceSampleRef.current = { symbol, simTime: time, wallTime: Date.now() };
      latestChartPriceRef.current = price.close;
      setPriceMap((prev) => {
        if (prev[symbol] === price.close) return prev;
        return { ...prev, [symbol]: price.close };
      });
      // 登记这个价属于哪一刻。用 time（发起请求时用的模拟时刻），不是此刻 ——
      // 高倍速下一次异步往返本身就跨掉不少模拟时间，用落地时刻会把滞后算成 0。
      // 注意要写在 setPriceMap 的**外面**：上面那个 early-return 在价格没变时
      // 不更新 map，但「这一刻我确实拿到了这个标的的价」仍然成立。
      markPriceAsOf(symbol, time, price.close);
    },
    [setPriceMap, markPriceAsOf],
  );

  const canonicalPriceRefreshTime = useMemo(() => {
    if (activeCoinState.status === "playing") {
      return Math.floor(effectiveSimTime / 1000) * 1000;
    }
    return effectiveSimTime;
  }, [activeCoinState.status, effectiveSimTime]);

  useEffect(() => {
    if (activeCoinState.status === "stopped" || canonicalPriceRefreshTime <= 0) return;
    void refreshCanonicalPrice(activeSymbol, canonicalPriceRefreshTime);
  }, [activeSymbol, interval, activeCoinState.status, canonicalPriceRefreshTime, refreshCanonicalPrice]);

  /**
   * 数据层里装的不是当前标的 / 周期的数据集，又没有取数在途——云端恢复晚到、直接改掉了标的或周期，
   * 或某次切换的取数失败了。撮合循环此时整帧不执行（不拿别人的 K 线成交），但也就一直停着、没有任何提示。
   * 等一小会儿仍对不上，就按当前撮合时钟把这个标的的数据集取回来；同一组「标的|周期」最多自动取 DATASET_REHOME_MAX_ATTEMPTS 次，
   * 取不回来（断网、该时刻没有行情）就停手，不反复请求。取回来的是新一代数据集，游标从时钟播种，旧 K 线一根都不执行。
   */
  const datasetRehomeRef = useRef({ key: "", attempts: 0 });
  useEffect(() => {
    if (activeCoinState.status === "stopped" || loading) return;
    const mismatched = () => {
      const context = dataContextRef.current;
      const bars = allDataRef.current, clock = getLiveSimTime(activeSymbol);
      return !context || context.symbol !== activeSymbol || context.interval !== interval
        || !bars.length || (clock > 0 && clock < bars[0].time);
    };
    if (!mismatched()) {
      datasetRehomeRef.current = { key: "", attempts: 0 };
      return;
    }
    const key = `${activeSymbol}|${interval}`;
    if (datasetRehomeRef.current.key !== key) datasetRehomeRef.current = { key, attempts: 0 };
    if (datasetRehomeRef.current.attempts >= DATASET_REHOME_MAX_ATTEMPTS) return;
    const timer = setTimeout(() => {
      if (!mismatched()) return;
      const clock = getLiveSimTime(activeSymbol);
      if (!(clock > 0)) return;
      datasetRehomeRef.current.attempts += 1;
      void initLoad(activeSymbol, interval, clock, { reverse: timeDirection === -1 });
    }, DATASET_REHOME_DELAY_MS);
    return () => clearTimeout(timer);
  }, [activeSymbol, interval, activeCoinState.status, loading, allData, initLoad, timeDirection, getLiveSimTime, dataContextRef]);

  useEffect(() => {
    const activeOrderIds = new Set(
      Object.values(ordersMap).flatMap((symbolOrders) => symbolOrders.map((order) => order.id)),
    );
    conditionalTriggerLocksRef.current.forEach((orderId) => {
      if (!activeOrderIds.has(orderId)) {
        conditionalTriggerLocksRef.current.delete(orderId);
      }
    });
    conditionalTriggerRetryAtRef.current.forEach((_retryAt, orderId) => {
      if (!activeOrderIds.has(orderId)) {
        conditionalTriggerRetryAtRef.current.delete(orderId);
      }
    });
  }, [ordersMap]);

  const DISPLAY_PRICE_FLUSH_MS = 66;
  const DISPLAY_PRICE_SMOOTHING_MS = 42;
  const DISPLAY_PRICE_SNAP_RATIO = 0.08;
  const REACT_FLUSH_MS = 250;
  // 预取阈值不再是固定根数，而是按「还剩几秒真实时间」算（forwardPreloadBars /
  // reversePreloadBars）。原因是根数速度盲：240 根在 1x/1m 下是 4 小时，在 3600x/1m 下
  // 只有 4 秒——比一次失败取数 + 2s 节流还短。按秒算之后，所有既有倍速×周期上
  // 仍旧逐根返回原来的 240 / 120（今天的 240 正是「旧最快组合 900x/1m 下的 16 秒」）。
  // 倒放（镜像视图）：图表左沿 = 主观深处历史 = 真实更晚的数据，向左拖动补 loadNewer。
  const loadNewerVoid = useCallback(() => { void loadNewer(); }, [loadNewer]);
  const PERSIST_MS = 500;
  const CANONICAL_PRICE_MAX_SIM_AGE_MS = 90_000;
  /** 数据集与当前标的 / 周期对不上时，等这么久（真实时间）仍没有取数在途才自动重取；见 datasetRehomeRef。 */
  const DATASET_REHOME_DELAY_MS = 1_500;
  const DATASET_REHOME_MAX_ATTEMPTS = 2;
  /** 正放游标「时钟落在水位之前」持续这么久（真实时间）就重新播种，见 runForwardChartTick。 */
  const FORWARD_REGRESSION_RESEED_MS = 1_000;

  const flushDisplayPrice = useCallback((price: number, now: number) => {
    if (!Number.isFinite(price) || price <= 0) return price;
    const previous = activeDisplayPriceRef.current;
    const base = Number.isFinite(previous) && previous > 0 ? previous : price;
    const minStep = Math.max(1e-10, price * 1e-7);
    const elapsed =
      lastDisplayPriceFrameRef.current > 0
        ? Math.max(0, Math.min(120, now - lastDisplayPriceFrameRef.current))
        : DISPLAY_PRICE_FLUSH_MS;
    lastDisplayPriceFrameRef.current = now;

    const ratioGap = Math.abs(price - base) / price;
    const alpha = 1 - Math.exp(-elapsed / DISPLAY_PRICE_SMOOTHING_MS);
    let next =
      base <= 0 || ratioGap >= DISPLAY_PRICE_SNAP_RATIO
        ? price
        : base + (price - base) * Math.max(0.18, Math.min(0.72, alpha));
    if (Math.abs(price - next) < minStep) next = price;

    activeDisplayPriceRef.current = next;
    const rendered = renderedDisplayPriceRef.current;
    // Keep the live price current for order placement without rerendering the page on every frame.
    if (now - lastDisplayPriceFlushRef.current < DISPLAY_PRICE_FLUSH_MS || Math.abs(next - rendered) < minStep) {
      return next;
    }
    lastDisplayPriceFlushRef.current = now;
    renderedDisplayPriceRef.current = next;
    setActiveDisplayPrice((prev) => (Math.abs(prev - next) < minStep ? prev : next));
    return next;
  }, []);

  const createTriggeredConditionalPosition = useCallback(
    (symbol: string, order: PendingOrder, triggerPrice: number, openTime: number) => {
      const entryPrice = Number(triggerPrice);
      if (!Number.isFinite(entryPrice) || entryPrice <= 0) return false;

      if (order.reduceOnly && order.linkedPositionId) {
        return executeReduceOnlyTrigger(symbol, order, entryPrice, openTime).ok;
      }

      const liveOrder = (ordersMapRef.current[symbol] || []).find((candidate) => candidate.id === order.id);
      if (!liveOrder) return false;

      const filledTimelineId = stampClock(symbol);
      // 仓位的维持保证金模型按成交这一刻的持仓限制模式定（无限制 → 'unlimited-v1'，按 0.4%）
      const { fee, margin, position } = executeSettlementFill(symbol, entryPrice, order, false, openTime, Date.now(), filledTimelineId, 'order', getPositionLimitMode?.());

      // 付不起、或触发这一刻超过杠杆分层上限，就当场撤单。**返回 true**:调用方把 false 读成「没执行」，
      // 会解掉触发锁并挂上 500ms 重试——那会变成每半秒一次的无限重试加提示。
      // 带上刚造出的仓位：闸门按这一刻的判定给它定来源（只靠对冲旧仓位的豁免 → 豁免标记、旧模型；否则分层）。
      if (!settleFillDebit(symbol, order, margin, fee, openTime, { price: entryPrice, position })) {
        const pruned = {
          ...ordersMapRef.current,
          [symbol]: (ordersMapRef.current[symbol] || []).filter((candidate) => candidate.id !== order.id),
        };
        ordersMapRef.current = pruned;
        setOrdersMap(pruned);
        return true;
      }

      setFilledOrders(prev => upsertOrderSnapshot(prev, {
          id: order.id,
          symbol,
          side: order.side,
          type: order.type,
          reduceOnly: order.reduceOnly ?? false,
          reduceKind: order.reduceKind ?? null,
          linkedPositionId: order.linkedPositionId ?? null,
          price: entryPrice,
          triggerPrice,
          quantity: order.quantity,
          contracts: order.contracts,
          leverage: order.leverage,
          settlementMode: order.settlementMode,
          settlementAsset: order.settlementAsset,
          contractSizeUsd: order.contractSizeUsd,
          createdAt: order.createdAt,
          createdRealAt: order.createdRealAt,
          filledAt: openTime,
          filledRealAt: Date.now(),
          createdTimelineId: order.createdTimelineId,
          filledTimelineId,
          positionId: position.id,
          // 挂单时带着的加仓计划原样带到成交快照上；没有的与改动前逐字节相同。
          ...(order.addSizingSnapshot ? { addSizingSnapshot: order.addSizingSnapshot } : {}),
        }));
      /**
       * 合并结果要**带出来**：后面两件事都依赖「到底并没并、并进了谁」。
       * 原来这里把 mergeFilledPosition 写在 updater 里、结果就地丢掉，于是
       * 既没做合并善后，随单止损又挂到了 position.id 上——而合并后活下来的是
       * 被吞并方的 id，这张止损从诞生起就指向一个不存在的仓位，永不触发。
       */
      const mergeOut: { current: PositionMergeResult | null } = { current: null };
      const heldBeforeOut: { current: Position[] } = { current: [] };
      setPositionsMap((prev) => {
        const existing = (prev[symbol] || []).filter(isPositionOpen);
        heldBeforeOut.current = existing;
        const result = mergeFilledPosition(symbol, existing, position);
        mergeOut.current = result;
        return { ...prev, [symbol]: result.positions };
      });
      // setPositionsMap 是即时包装（updater 同步跑在最新的 ref 上），所以这里拿得到结果。
      const merged = mergeOut.current;
      if (merged) applyMergeSideEffects(symbol, merged);
      /**
       * 条件委托触发后在触发价上按 Taker 滑点成交：带着计算器计划的加仓照样按实际成交价复判（参考价 = 触发价），
       * 与市价单同一个入口。按「限价 @S₂」定的量挂成突破条件单，超限就在这里说出来，而不是等到 Legs 才见红叉。
       * 状态取合并之前的持仓（上面 updater 里拿到的那一份）。
       */
      judgePlannedAddFill(symbol, heldBeforeOut.current, position, entryPrice, order.addSizingSnapshot);
      const nextOrdersMap = {
        ...ordersMapRef.current,
        [symbol]: (ordersMapRef.current[symbol] || []).filter((candidate) => candidate.id !== order.id),
      };
      ordersMapRef.current = nextOrdersMap;
      setOrdersMap(nextOrdersMap);
      /**
       * 这张单随身带着的止盈止损，成交这一刻才兑现——但**并入现有仓位时不挂**，
       * 与 TradingContext 的市价/最优价路径同一口径：applyAttachedTpSl 按
       * linkedPositionId 先删后建，对存活仓位调用等于让这笔加仓悄悄抹掉主力现有的
       * 止损，而且它按成数算量，「100%」会变成平掉合并后的全部。说出来，让用户自己定。
       */
      if (merged?.absorbedFillId) {
        if (Number(order.attachedTpPrice) > 0 || Number(order.attachedSlPrice) > 0) {
          toast.warning('随单止盈/止损未挂出', {
            description: '本次成交已并入现有同向仓位；请在仓位上重新设置止盈止损，避免覆盖已有保护。',
          });
        }
      } else if (merged) {
        applyAttachedTpSl(symbol, merged.survivor, order);
      }
      toast.success(`条件单已触发：${symbol} ${order.side} ${formatSettlementQuantity(position, symbol)} @ ${formatPrice(entryPrice, symbol)}`);
      return true;
    },
    [applyAttachedTpSl, applyMergeSideEffects, executeReduceOnlyTrigger, getPositionLimitMode, judgePlannedAddFill, settleFillDebit, setFilledOrders, setOrdersMap, setPositionsMap, stampClock],
  );

  const runConditionalMatchingForSymbol = useCallback(
    (symbol: string, candle: Pick<KlineData, "high" | "low">, openTime: number) => {
      const symbolOrders = (ordersMapRef.current[symbol] || [])
        .filter(order => canExecuteReplayOrder(symbol, order, openTime));

      // ===== 跟踪委托：逐根 K 线推进极值，回调触及即按市价成交 =====
      // 状态映射：SHORT 追最高价存 peakPrice，LONG 追最低价存 troughPrice。
      if (symbolOrders.some(o => o.type === 'TRAILING_STOP' && o.status === 'PENDING')) {
        for (const order of symbolOrders) {
          if (order.type !== 'TRAILING_STOP' || order.status !== 'PENDING') continue;
          if (conditionalTriggerLocksRef.current.has(order.id)) continue;
          const extreme = order.side === 'SHORT' ? (order.peakPrice ?? null) : (order.troughPrice ?? null);
          const result = stepTrailingStop({
            side: order.side,
            callbackRate: order.callbackRate ?? 0,
            activationPrice: order.stopPrice > 0 ? order.stopPrice : null,
            state: { activated: order.trailingActivated ?? false, extreme },
            high: candle.high,
            low: candle.low,
          });
          const nextPeak = order.side === 'SHORT' ? result.state.extreme ?? undefined : order.peakPrice;
          const nextTrough = order.side === 'LONG' ? result.state.extreme ?? undefined : order.troughPrice;
          const stateChanged = result.state.activated !== (order.trailingActivated ?? false)
            || nextPeak !== order.peakPrice
            || nextTrough !== order.troughPrice;

          if (result.triggered && result.triggerPrice != null) {
            conditionalTriggerLocksRef.current.add(order.id);
            const executed = createTriggeredConditionalPosition(symbol, order, result.triggerPrice, openTime);
            if (!executed) {
              conditionalTriggerLocksRef.current.delete(order.id);
            }
            continue;
          }
          if (stateChanged) {
            setOrdersMap(prev => {
              const list = prev[symbol] || [];
              return {
                ...prev,
                [symbol]: list.map(item => item.id === order.id
                  ? { ...item, trailingActivated: result.state.activated, peakPrice: nextPeak, troughPrice: nextTrough }
                  : item),
              };
            });
          }
        }
      }

      if (
        !symbolOrders.some(
          (order) =>
            order.type === "CONDITIONAL" &&
            order.status === "PENDING" &&
            !conditionalTriggerLocksRef.current.has(order.id),
        )
      ) {
        return;
      }

      for (const order of symbolOrders) {
        try {
          if (order.type !== "CONDITIONAL" || order.status !== "PENDING") continue;
          if (conditionalTriggerLocksRef.current.has(order.id)) continue;
          if ((conditionalTriggerRetryAtRef.current.get(order.id) || 0) > Date.now()) continue;

          const decision = getConditionalTriggerDecisionFromRange(order, candle);
          if (!decision?.triggered) continue;

          conditionalTriggerLocksRef.current.add(order.id);
          const executed = createTriggeredConditionalPosition(symbol, order, decision.triggerPriceNum, openTime);
          if (!executed) {
            conditionalTriggerLocksRef.current.delete(order.id);
            conditionalTriggerRetryAtRef.current.set(order.id, Date.now() + 500);
          } else {
            conditionalTriggerRetryAtRef.current.delete(order.id);
          }
        } catch (err) {
          console.error("[TP/SL Execute Error]", { orderId: order?.id, err });
          conditionalTriggerLocksRef.current.delete(order.id);
          conditionalTriggerRetryAtRef.current.set(order.id, Date.now() + 500);
        }
      }
    },
    [createTriggeredConditionalPosition, canExecuteReplayOrder],
  );

  // ===== UNIFIED GAME LOOP =====
  useEffect(() => {
    if (!shouldRunEngine) {
      gameLoopInitRef.current = false;
      return;
    }

    let raf: number;

    // 数据里 time <= t 的最大下标（二分；找不到返回 -1）。
    const findBarIndexAtOrBefore = (data: KlineData[], t: number): number => {
      let lo = 0;
      let hi = data.length - 1;
      let ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (data[mid].time <= t) {
          ans = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      return ans;
    };

    // ===== 正放的每帧图表推进 =====
    // 与 runReverseChartTick 对称。此前这段逻辑在 isolated / synced 两个分支里
    // 各抄了一份且逐字节相同——正是「倒放补了流式加载、正放漏了」这个缺口能
    // 长期存在的原因。现在只此一份，两个分支共用。
    const runForwardChartTick = (
      api: { updateData: (candle: unknown) => void },
      data: KlineData[],
      sym: string,
      simTime: number,
      now: number,
      speed: number,
    ) => {
      const context = dataContextRef.current;
      if (!context || context.symbol !== sym || intervalToMs(context.interval) !== iMs) return;
      const key = `${sym}|${iMs}|${context.generation}|${getTimelineId(sym)}`;
      const step = planForwardReplayStep({
        cursor: forwardReplayCursorRef.current, key, data, simTime, intervalMs: iMs,
      });
      forwardReplayCursorRef.current = step.cursor;
      // An unexpected clock regression is not a user-authorized replay fork.
      if (step.regressed) {
        /**
         * 这一帧不执行。但水位只增不减、游标身份又没变时，时钟要是一直在水位之前，循环就永久停摆——
         * 撮合、强平、显示价、预取统统不动，暂停再恢复也救不回。持续超过 1 秒真实时间就放弃这枚水位，
         * 下一帧按当时的时钟重新播种：播种只认之后才收线的 K 线，委托与强平又各有时序闸，旧行情放不进来。
         */
        if (forwardRegressedSinceRef.current == null) forwardRegressedSinceRef.current = now;
        else if (now - forwardRegressedSinceRef.current > FORWARD_REGRESSION_RESEED_MS) {
          forwardReplayCursorRef.current = null;
          forwardRegressedSinceRef.current = null;
        }
        return;
      }
      forwardRegressedSinceRef.current = null;
      cursorRef.current = step.settledEnd;
      const newCandles = step.settledEnd - step.settledStart;
      if (newCandles > 0) {
        const settledStart = step.settledStart;
        for (let i = settledStart; i < cursorRef.current; i++) {
          const settledCandle = {
            high: data[i].high, low: data[i].low, close: data[i].close,
            startTime: data[i].time, endTime: Math.min(simTime, data[i].time + iMs),
            settled: true,
          };
          // 挂着止损、但止损都在强平价之外的仓位：价格到不了止损就先爆了，强平排在撮合之前。
          liquidateOnCandleRef.current?.(sym, settledCandle, 'beforeMatching');
          runConditionalMatchingForSymbol(sym, data[i], Math.min(simTime, data[i].time + iMs));
          // 其余仓位：止盈止损先撮合（止损在强平价之内，先被触及），再按同一根 K 线判强平——
          // 同一个时钟、同一个区间，多单看最低、空单看最高，影线穿过强平价就算。
          liquidateOnCandleRef.current?.(sym, settledCandle, 'afterMatching');
        }

        const batchStart = Math.max(0, cursorRef.current - Math.min(newCandles, 3));
        for (let i = batchStart; i < cursorRef.current; i++) {
          const c = data[i];
          api.updateData({
            timestamp: c.time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume,
            ...chartAmountFields(c, 1, true),
          });
        }
        // 一帧越过多根（高倍速）时让 React 立即补齐其余，与倒放策略一致
        if (newCandles > 3) lastReactFlushRef.current = 0;
        // 已经喂完全部数据、没有成形中的那根时，闸门也得有个区间可看（最后落定的那根）。
        const settledBar = data[cursorRef.current - 1];
        if (settledBar && cursorRef.current >= data.length) {
          publishMatchRange(sym, { high: settledBar.high, low: settledBar.low });
        }
        const settledClose = Number(data[cursorRef.current - 1]?.close);
        if (Number.isFinite(settledClose) && settledClose > 0) {
          latestChartPriceRef.current = settledClose;
          flushDisplayPrice(settledClose, now);
        }
      }
      if (step.formingIndex >= 0) {
        const candle = data[cursorRef.current];
        if (candle.time <= simTime) {
          const isLiveCandle = candle.time + iMs > Date.now() - 60000;
          const progress = Math.max(0, Math.min(1, (simTime - candle.time) / iMs));
          const interpClose = isLiveCandle ? candle.close : candle.open + (candle.close - candle.open) * progress;
          const hlReveal = Math.min(1, progress * 1.5);
          const rawHigh = isLiveCandle ? candle.high : candle.open + (candle.high - candle.open) * hlReveal;
          const rawLow = isLiveCandle ? candle.low : candle.open + (candle.low - candle.open) * hlReveal;
          // 撮合仍用「周期插值」的 high/low（行为完全不变）
          const matchHigh = isLiveCandle ? candle.high : Math.max(candle.open, interpClose, rawHigh);
          const matchLow = isLiveCandle ? candle.low : Math.min(candle.open, interpClose, rawLow);
          // 显示价统一用「该时刻 1m 价」（priceMap，useBackgroundPrices 每秒更新），使各周期一致；
          // 偏差过大（疑似切标的残留）或冷启动拉不到时，退回周期插值，不会更糟。
          const livePx = priceMapRef.current[sym];
          const canonicalSample = canonicalPriceSampleRef.current;
          const canonicalFresh =
            canonicalSample?.symbol === sym &&
            Math.abs(simTime - canonicalSample.simTime) <= CANONICAL_PRICE_MAX_SIM_AGE_MS;
          const r = canonicalFresh && livePx > 0 && interpClose > 0 ? livePx / interpClose : 0;
          const close = r >= 0.2 && r <= 5 ? livePx : interpClose;
          const displayClose = flushDisplayPrice(close, now);
          api.updateData({
            timestamp: candle.time,
            open: candle.open,
            high: Math.max(matchHigh, displayClose),
            low: Math.min(matchLow, displayClose),
            close: displayClose,
            volume: candle.volume * progress,
            ...chartAmountFields(candle, progress, true),
            cba2Closed: progress >= 1,
          });
          // 闸门与撮合必须同源，而「同源」的口径是**这根收线时撮合会用的区间**，
          // 即整根 high/low：这根一旦收线，落定分支就拿 data[i] 的完整 high/low 去撮合。
          // 若闸门只看到按进度揭示的那一段，就会放行一笔下一帧必成的条件单
          // ——以触发价成交而市价在别处，正是这道闸门要堵的凭空收益。
          // 低倍速下两者本来就基本一致（进度过 2/3 后揭示比例即封顶为整根），
          // 但每帧推进越过 1/3 根时（1m 周期 1200 倍速以上）就再也采不到那个饱和点，
          // 3600x/1m 下每根只采一个样本，三分之二的蜡烛会漏。
          publishMatchRange(sym, { high: candle.high, low: candle.low });
          // 成形中的这根同样判强平，高低点与撮合同源（不用网络取回的显示价——
          // 之前让强平用上过期价格的正是那条路）。插值收盘是合成价：成交就在这根里时
          // 这根不判，等收线用真实收盘（见 evaluateIsolatedLiquidationOnCandle）。
          const formingCandle = {
            high: matchHigh, low: matchLow, close: interpClose,
            startTime: candle.time, endTime: simTime,
            settled: false,
          };
          liquidateOnCandleRef.current?.(sym, formingCandle, 'beforeMatching');
          runConditionalMatchingForSymbol(sym, { high: matchHigh, low: matchLow }, simTime);
          liquidateOnCandleRef.current?.(sym, formingCandle, 'afterMatching');
          latestChartPriceRef.current = close;
        }
      }

      // ③ 触顶：按余量预取更晚的 K 线；喂完已加载最后一根时自动暂停。
      //    这一段此前完全缺失——初始只有 300 根前瞻缓冲，3m 周期 180x 下
      //    恰好 1 根/秒，5 分钟就把缓冲吃光，此后时钟照跑、蜡烛不动。
      if (data.length > 0) {
        const lastLoaded = data[data.length - 1].time;
        if (
          !isFetchingNewerRef.current() &&
          needsForwardPreload(simTime, lastLoaded, iMs, forwardPreloadBars(speed, iMs)) &&
          now - forwardLoadNewerAtRef.current > PREFETCH_DEBOUNCE_MS
        ) {
          // 节流戳只在真正发起请求时写：在途期间条件一直为真，盲写会把失败后的
          // 重试推迟到下一个 2 秒边界，等于凭空多花 2 秒余量。
          forwardLoadNewerAtRef.current = now;
          void loadNewerRef.current();
        }
        if (isForwardExhausted(simTime, lastLoaded, iMs)) {
          // 只在跨过边界的那一刻暂停并提示一次
          if (!forwardExhaustedRef.current) {
            forwardExhaustedRef.current = true;
            handlePauseRef.current();
            toast.warning("已播放到当前可取的最新 K 线，已自动暂停");
          }
        } else {
          // 补到了新数据 / 用户回退了时间 → 恢复常态，下次触顶仍会提示
          forwardExhaustedRef.current = false;
        }
      }
    };

    // ===== 倒叙播放（镜像视图）的每帧图表推进 =====
    // 时钟向真实过去走；每越过一根蜡烛的开盘，它便以「开收互换」的镜像整根
    // 落定；正在穿越的那根按主观进度从真实收盘价向开盘价回走。追踪按时间而非
    // 下标（loadOlder 前插会移动下标）；一帧越过多根时补画最近 3 根并让 React
    // flush 立即补齐其余（与正放的批量策略镜像对称）。
    const runReverseChartTick = (
      api: { updateData: (candle: unknown) => void },
      data: KlineData[],
      sym: string,
      simTime: number,
      now: number,
      speed: number,
    ) => {
      const cap = activeReverseCapRef.current;
      if (cap == null) return;
      // 与正放同一条规则：数据层里装的不是这一帧要撮合的标的 / 周期（切换、跳转还没落定）时整帧不执行；
      // 换了标的、数据集或时间线的第一帧只播种、不算「越过」——否则会把新标的早已走过的 K 线整批再撮合一遍。
      const context = dataContextRef.current;
      if (!context || context.symbol !== sym || intervalToMs(context.interval) !== iMs) return;
      const reverseKey = `${sym}|${iMs}|${context.generation}|${getTimelineId(sym)}`;
      if (reverseReplayKeyRef.current !== reverseKey) {
        reverseReplayKeyRef.current = reverseKey;
        lastReverseSimTimeRef.current = null;
      }
      const prevSim = lastReverseSimTimeRef.current;
      lastReverseSimTimeRef.current = simTime;

      // ① 本帧被完整揭示的蜡烛（时钟越过其开盘）：撮合全区间，补画主观最近的 3 根
      if (prevSim != null && prevSim > simTime) {
        const hiIdx = findBarIndexAtOrBefore(data, prevSim - 1);
        const loIdx = findBarIndexAtOrBefore(data, simTime) + 1;
        let crossed = 0;
        for (let i = hiIdx; i >= loIdx && i >= 0; i--) {
          const c = data[i];
          if (c.time < simTime) break;
          crossed++;
          runConditionalMatchingForSymbol(sym, c, Math.max(simTime, c.time));
          if (i <= loIdx + 2) {
            const m = mirrorSettledBar(c, cap);
            api.updateData({ timestamp: m.time, open: m.open, high: m.high, low: m.low, close: m.close, volume: m.volume, ...chartAmountFields(m, 1, true) });
          }
        }
        if (crossed > 3) lastReactFlushRef.current = 0;
      }

      // ② 正在成形的镜像蜡烛：从真实收盘价向开盘价回走；显示价沿用正放的 canonical 合并
      const k = findBarIndexAtOrBefore(data, simTime);
      if (k >= 0) {
        const bar = data[k];
        if (simTime < bar.time + iMs) {
          const partial = reverseFormingBar(bar, simTime, iMs, cap);
          const interpClose = partial.close;
          const livePx = priceMapRef.current[sym];
          const canonicalSample = canonicalPriceSampleRef.current;
          const canonicalFresh =
            canonicalSample?.symbol === sym &&
            Math.abs(simTime - canonicalSample.simTime) <= CANONICAL_PRICE_MAX_SIM_AGE_MS;
          const r = canonicalFresh && livePx > 0 && interpClose > 0 ? livePx / interpClose : 0;
          const close = r >= 0.2 && r <= 5 ? livePx : interpClose;
          const displayClose = flushDisplayPrice(close, now);
          api.updateData({
            timestamp: partial.time,
            open: partial.open,
            high: Math.max(partial.high, displayClose),
            low: Math.min(partial.low, displayClose),
            close: displayClose,
            volume: partial.volume,
            ...chartAmountFields(partial, 1, true),
            cba2Closed: false,
          });
          // 与正放同源：倒放越过这根时撮合用的是整根 high/low，闸门必须看到同一个区间。
          // 倒放此前根本没有发布过区间，闸门读到的是上一次正放留下的、属于另一根的陈旧值。
          publishMatchRange(sym, { high: bar.high, low: bar.low });
          runConditionalMatchingForSymbol(sym, { high: partial.high, low: partial.low }, simTime);
          latestChartPriceRef.current = close;
        }
      }

      // ③ 触底：按余量预取更早的 K 线；到达已加载最早一根时自动暂停
      if (data.length > 0) {
        if (
          !isFetchingOlderRef.current() &&
          needsReversePreload(simTime, data[0].time, iMs, reversePreloadBars(speed, iMs)) &&
          now - reverseLoadOlderAtRef.current > PREFETCH_DEBOUNCE_MS
        ) {
          reverseLoadOlderAtRef.current = now;
          void loadOlderRef.current();
        }
        if (simTime <= data[0].time) {
          // 与正放同样只在跨过边界的那一刻提示一次：这里原先没有闩，
          // 会一直到 shouldRunEngine 翻转为止每帧弹一次 toast。
          if (!reverseExhaustedRef.current) {
            reverseExhaustedRef.current = true;
            handlePauseRef.current();
            toast.warning("倒放已到达当前已加载的最早 K 线，已自动暂停");
          }
        } else {
          reverseExhaustedRef.current = false;
        }
      }
    };

    const tick = () => {
      const now = Date.now();

      if (timeModeRef.current === "isolated") {
        // === ISOLATED MODE: advance ALL playing coins ===
        const activeSym = activeSymbolRef.current;
        const cts = coinTimelinesRef.current;
        const updates: Record<string, CoinTimelineState> = {};
        let activeSimTime = cts[activeSym]?.time ?? 0;
        let activeIsPlaying = false;

        for (const [sym, ct] of Object.entries(cts)) {
          if (ct.status !== "playing" || !ct.realStartTime || ct.historicalAnchorTime == null) continue;
          const simTime = ct.historicalAnchorTime + (now - ct.realStartTime) * ct.speed * timeDirectionRef.current;
          updates[sym] = { ...ct, time: simTime };
          if (sym === activeSym) {
            activeSimTime = simTime;
            activeIsPlaying = true;
          }
        }

        // Update DOM clock for active coin
        if (activeIsPlaying) {
          const timeStr = formatUTC8(activeSimTime);
          if (clockRef.current) clockRef.current.textContent = timeStr;
        }

        // Chart cursor for active coin only
        if (activeIsPlaying) {
          const api = chartApiRef.current;
          const data = allDataRef.current;
          if (api && data.length > 0) {
            if (!gameLoopInitRef.current) {
              let idx = 0;
              for (let i = 0; i < data.length; i++) {
                if (data[i].time <= activeSimTime) idx = i + 1;
                else break;
              }
              cursorRef.current = idx;
              gameLoopInitRef.current = true;
            }
            // 独立时间轴模式下速度不在 coreRef 里，读该币自己的时间轴。
            const activeSpeed = cts[activeSym]?.speed ?? 1;
            if (timeDirectionRef.current === -1) {
              runReverseChartTick(api, data, activeSym, activeSimTime, now, activeSpeed);
            } else {
              runForwardChartTick(api, data, activeSym, activeSimTime, now, activeSpeed);
            }
          }
        }

        // Throttled React flush
        if (now - lastReactFlushRef.current >= REACT_FLUSH_MS && Object.keys(updates).length > 0) {
          lastReactFlushRef.current = now;
          setCoinTimelines((prev) => {
            const next = { ...prev };
            for (const [sym, ct] of Object.entries(updates)) {
              const latest = prev[sym];
              if (
                latest &&
                (latest.status !== ct.status ||
                  latest.speed !== ct.speed ||
                  latest.realStartTime !== ct.realStartTime ||
                  latest.historicalAnchorTime !== ct.historicalAnchorTime)
              ) {
                next[sym] = latest;
                continue;
              }
              next[sym] = ct;
            }
            coinTimelinesRef.current = next;
            return next;
          });
          // Sync sim React state for matching/liquidation engines (using active coin's time)
          if (activeIsPlaying) {
            sim.syncReactState(activeSimTime);
          }
        }
      } else {
        // === SYNCED MODE (original logic) ===
        const api = chartApiRef.current;
        const data = allDataRef.current;
        const simTime = sim.getSimTime();
        sim.currentTimeRef.current = simTime;

        const timeStr = formatUTC8(simTime);
        if (clockRef.current) clockRef.current.textContent = timeStr;

        if (api && data.length > 0) {
          if (!gameLoopInitRef.current) {
            let idx = 0;
            for (let i = 0; i < data.length; i++) {
              if (data[i].time <= simTime) idx = i + 1;
              else break;
            }
            cursorRef.current = idx;
            gameLoopInitRef.current = true;
          }
          // 必须读实时倍速：本 effect 的依赖里没有 speed，闭包里的 sim.speed 会过期。
          const liveSpeed = sim.getSpeed();
          if (timeDirectionRef.current === -1) {
            runReverseChartTick(api, data, activeSymbolRef.current, simTime, now, liveSpeed);
          } else {
            runForwardChartTick(api, data, activeSymbolRef.current, simTime, now, liveSpeed);
          }
        }

        if (now - lastReactFlushRef.current >= REACT_FLUSH_MS) {
          lastReactFlushRef.current = now;
          sim.syncReactState(simTime);
        }

        if (now - lastPersistRef.current >= PERSIST_MS) {
          lastPersistRef.current = now;
          sim.persistTime(simTime);
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [shouldRunEngine, iMs, runConditionalMatchingForSymbol, flushDisplayPrice]);

  // Build asset state for AssetOverview
  const assetState = useMemo<AssetState>(() => {
    const initialCapital = profile?.initial_capital ?? 1_000_000;
    let unrealizedPnl = 0;
    for (const [sym, positions] of Object.entries(positionsMap)) {
      const price = displayPriceMap[sym] || 0;
      for (const pos of positions) {
        unrealizedPnl += calcUnrealizedPnl(pos, price || pos.entryPrice);
      }
    }
    // 合约钱包权益 = 可用现金 + 未实现盈亏；账户总资产还要加上现货与资金钱包。
    // 划转只在钱包之间搬钱，因此 totalBalance 在划转前后严格不变。
    const futuresEquity = balance + unrealizedPnl;
    const totalBalance = futuresEquity + spotBalance + fundingBalance;
    const dailyPnl = buildOperationDailyPnl(tradeHistory);
    const todayRealizedPnl = pnlForOperationDate(dailyPnl);
    const todayPnl = todayRealizedPnl + unrealizedPnl;
    const todayPnlPct = initialCapital > 0 ? (todayPnl / initialCapital) * 100 : 0;

    const history = buildOperationAssetHistory(tradeHistory, initialCapital);
    const latestOperationTime = history[history.length - 1]?.timestamp ?? null;
    const lastHistoryBalance = history[history.length - 1]?.totalBalance ?? null;
    if (history.length === 0 || lastHistoryBalance == null || Math.abs(totalBalance - lastHistoryBalance) > 1e-8) {
      history.push({ timestamp: latestOperationTime ?? Date.now(), totalBalance });
    }

    const dailyPnlDetails = buildOperationDailyPnlDetails(tradeHistory);

    return {
      totalBalance,
      todayPnl,
      todayPnlPct,
      accounts: [
        {
          label: "合约",
          labelEn: "Futures",
          balance: futuresEquity,
          available: balance,
          // 冻结 = 被持仓占用的保证金 + 未实现盈亏，这部分划不走
          frozen: futuresEquity - balance,
        },
        { label: "资金", labelEn: "Funding", balance: fundingBalance, available: fundingBalance, frozen: 0 },
        { label: "现货", labelEn: "Spot", balance: spotBalance, available: spotBalance, frozen: 0 },
      ],
      history,
      dailyPnl,
      dailyPnlDetails,
    };
  }, [balance, spotBalance, fundingBalance, positionsMap, displayPriceMap, tradeHistory, profile]);

  useEffect(() => {
    const canonicalPrice = Number(currentPrice || 0);
    if (Number.isFinite(canonicalPrice) && canonicalPrice > 0) {
      latestChartPriceRef.current = canonicalPrice;
      if (activeCoinState.status !== "playing") {
        activeDisplayPriceRef.current = canonicalPrice;
        renderedDisplayPriceRef.current = canonicalPrice;
        lastDisplayPriceFrameRef.current = 0;
        setActiveDisplayPrice(canonicalPrice);
      }
      return;
    }

    const visPrice = Number(latestVisiblePrice || 0);
    if (Number.isFinite(visPrice) && visPrice > 0) {
      // Local fallback only. Do not write interval-derived prices into priceMap,
      // otherwise each timeframe overwrites the shared "latest price".
      latestChartPriceRef.current = visPrice;
      if (activeCoinState.status !== "playing") {
        activeDisplayPriceRef.current = visPrice;
        renderedDisplayPriceRef.current = visPrice;
        lastDisplayPriceFrameRef.current = 0;
        setActiveDisplayPrice(visPrice);
      }
    }
  }, [activeCoinState.status, latestVisiblePrice, currentPrice]);

  useEffect(() => {
    const resetPrice = currentPriceRef.current || latestVisiblePriceRef.current || 0;
    if (resetPrice > 0) {
      activeDisplayPriceRef.current = resetPrice;
      renderedDisplayPriceRef.current = resetPrice;
      lastDisplayPriceFrameRef.current = 0;
      setActiveDisplayPrice(resetPrice);
    }
  }, [activeSymbol, interval]);

  const matchCursorRef = useRef<MatchCursor | null>(null);

  // ===== MATCHING ENGINE for active symbol =====
  useEffect(() => {
    /**
     * 「哪几根算新」交给 planMatchBatch 判定，不再用数组长度差。
     * 长度差在首批数据到位时会把整个已加载历史当成刚收盘的新 K 线，
     * 于是刷新一次页面，躺在 localStorage 里的限价单就会被历史行情撮合成交——
     * 一笔用户从未下过的成交，带着过去的时间戳写进 trade_history。
     * 详见 lib/matchingWindow.ts 的长注释。
     */
    // 数据层里装的不是当前标的 / 周期的 K 线（切换、跳转还没落定，或云端恢复改了标的）：一根都不撮合，水位也不动。
    const matchContext = dataContextRef.current;
    if (!matchContext || matchContext.symbol !== activeSymbol || intervalToMs(matchContext.interval) !== iMs) return;
    const plan = planMatchBatch({
      cursor: matchCursorRef.current,
      // 数据集代次并进身份：整批换过的数据集重新播种水位，历史不会被当成新 K 线
      key: `${matchDatasetKey(activeSymbol, iMs, timeDirection === -1 ? -1 : 1)}|${matchContext.generation}`,
      candles: visibleData,
      // 倒放的 visibleData 走**镜像时间**（getReverseVisibleData 返回 mirrorTime(cap, t)）：
      // 真实时间越早 → 镜像时间越大，新露头的那根仍在数组末尾、时间仍是**变大**的。
      // 所以这里恒为 1；传 -1 会让水位停在镜面另一端，倒放将永远撮合不到任何一根
      // （挂单、止盈止损全部哑火），而 loadNewer 补来的主观历史反倒会被当成新 K 线撮合。
      // 方向只作为数据集身份的一部分（换方向 = 整批镜像时间重算 = 必须重新播种）。
      direction: 1,
    });
    matchCursorRef.current = plan.nextCursor;
    const newKlines = plan.match;
    if (newKlines.length === 0) return;

    const symbolOrders = ordersMap[activeSymbol];
    if (!symbolOrders || symbolOrders.length === 0) return;

    const filledIds: string[] = [];
    /**
     * 成交后要挂的止盈止损**不能在 updater 里挂**。
     *
     * setOrdersMap 不是 React 的 updater,而是一个**即时**的推进 ref 的包装
     * （TradingContext.tsx:355-359）:它当场跑一遍回调、把结果写进 ordersMapRef、
     * 再交给 React。于是嵌套写入的顺序是:
     *   外层 updater 开始（捕获 prev） → 内层 applyAttachedTpSl 把 TP/SL 写进 ref
     *   → 外层返回由 prev 算出的 next → ref 被 next **覆盖**。
     * 保护单当场就被抹掉了,而且抹掉的版本还会被持久化。
     * 攒起来,等外层写完再挂——非当前标的那条轮询本来就是这个顺序,所以它没事。
     */
    const attachAfterFill: { position: Position; order: PendingOrder; merged: PositionMergeResult | null }[] = [];

    for (const kline of newKlines) {
      /**
       * 【时序校验 · 委托】这根 K 线在真实时间轴上的位置（倒放的 visibleData 是镜像时间，先映回去），
       * 再夹到撮合时钟上：正放取「时钟与收线时刻里较早的」，倒放取「时钟与开线时刻里较晚的」。
       * 水位（planMatchBatch）只管「这根见没见过」，不管「它是哪一天的」——刷新恢复后先到的是 4 月的旧窗口，
       * 之后补进来的每一根对水位都是「新」的，6 月挂的限价单就会被 4 月的行情撮合。时刻早于委托生效的，不撮合。
       */
      const klineRealStart = timeDirection === -1 && activeReverseCap != null ? mirrorTime(activeReverseCap, kline.time) : kline.time;
      const matchClock = getLiveSimTime(activeSymbol);
      const klineEventTime = timeDirection === -1
        ? Math.max(matchClock, klineRealStart)
        : Math.min(matchClock, klineRealStart + iMs);
      setOrdersMap((prev) => {
        const orders = prev[activeSymbol] || [];
        if (orders.length === 0) return prev;
        const remaining: PendingOrder[] = [];

        for (const order of orders) {
          if (filledIds.includes(order.id)) continue;
          if (order.type === "CONDITIONAL") {
            remaining.push(order);
            continue;
          }
          if (!canExecuteReplayOrder(activeSymbol, order, klineEventTime)) {
            remaining.push(order);
            continue;
          }

          let triggered = false;
          let fillPrice = 0;
          let isMaker = true;
          let convertToLimit = false;
          let updatedOrder = { ...order } as PendingOrder;

          switch (order.type) {
            case "LIMIT":
            case "POST_ONLY": {
              if (order.side === "LONG" && kline.low <= order.price) {
                triggered = true;
                fillPrice = order.price;
              } else if (order.side === "SHORT" && kline.high >= order.price) {
                triggered = true;
                fillPrice = order.price;
              }
              break;
            }
            case "MARKET_TP_SL": {
              // Use triggerDirection instead of order.side for trigger check
              const dir = order.triggerDirection || (order.side === "LONG" ? "UP" : "DOWN");
              if (dir === "UP" && kline.high >= order.stopPrice) {
                triggered = true;
                fillPrice = order.stopPrice;
                isMaker = false;
              } else if (dir === "DOWN" && kline.low <= order.stopPrice) {
                triggered = true;
                fillPrice = order.stopPrice;
                isMaker = false;
              }
              break;
            }
            case "LIMIT_TP_SL": {
              const dir = order.triggerDirection || (order.side === "LONG" ? "UP" : "DOWN");
              const triggerHit =
                (dir === "UP" && kline.high >= order.stopPrice) || (dir === "DOWN" && kline.low <= order.stopPrice);
              if (triggerHit) {
                if (order.side === "LONG" && kline.low <= order.price) {
                  triggered = true;
                  fillPrice = order.price;
                } else if (order.side === "SHORT" && kline.high >= order.price) {
                  triggered = true;
                  fillPrice = order.price;
                } else {
                  convertToLimit = true;
                  updatedOrder = { ...order, type: "LIMIT", status: "ACTIVE" } as PendingOrder;
                }
              }
              break;
            }
            case "TRAILING_STOP": {
              const rate = order.callbackRate || 0.01;
              if (!order.trailingActivated) {
                if (order.stopPrice > 0) {
                  const activateHit =
                    (order.side === "LONG" && kline.high >= order.stopPrice) ||
                    (order.side === "SHORT" && kline.low <= order.stopPrice);
                  if (activateHit) {
                    updatedOrder = {
                      ...order,
                      trailingActivated: true,
                      peakPrice: order.side === "LONG" ? kline.high : undefined,
                      troughPrice: order.side === "SHORT" ? kline.low : undefined,
                    };
                    convertToLimit = true;
                  } else {
                    remaining.push(order);
                    continue;
                  }
                } else {
                  updatedOrder = {
                    ...order,
                    trailingActivated: true,
                    peakPrice: order.side === "LONG" ? kline.high : undefined,
                    troughPrice: order.side === "SHORT" ? kline.low : undefined,
                  };
                }
              }
              if (updatedOrder.trailingActivated || order.trailingActivated) {
                const src = updatedOrder.trailingActivated ? updatedOrder : order;
                if (src.side === "LONG") {
                  const peak = Math.max(src.peakPrice || 0, kline.high);
                  const triggerLevel = peak * (1 - rate);
                  // Fix: fill at triggerLevel, not kline.close
                  if (kline.low <= triggerLevel) {
                    triggered = true;
                    fillPrice =
                      src.trailingExecType === "LIMIT" ? src.trailingLimitPrice || triggerLevel : triggerLevel;
                    isMaker = src.trailingExecType === "LIMIT";
                  } else {
                    convertToLimit = true;
                    updatedOrder = { ...src, peakPrice: peak, trailingActivated: true };
                  }
                } else {
                  const trough = Math.min(src.troughPrice || Infinity, kline.low);
                  const triggerLevel = trough * (1 + rate);
                  // Fix: fill at triggerLevel, not kline.close
                  if (kline.high >= triggerLevel) {
                    triggered = true;
                    fillPrice =
                      src.trailingExecType === "LIMIT" ? src.trailingLimitPrice || triggerLevel : triggerLevel;
                    isMaker = src.trailingExecType === "LIMIT";
                  } else {
                    convertToLimit = true;
                    updatedOrder = { ...src, troughPrice: trough, trailingActivated: true };
                  }
                }
              }
              break;
            }
            default:
              break;
          }

          if (triggered) {
            const matchedOrder = order;

            // === PRICE PROTECTION: anti-scam-wick check for conditional orders ===
            const isConditionalType = ["MARKET_TP_SL", "LIMIT_TP_SL", "CONDITIONAL", "TRAILING_STOP"].includes(
              matchedOrder.type,
            );
            if (isConditionalType && priceProtectionRef.current) {
              const markPrice = (kline.open + kline.high + kline.low + kline.close) / 4;
              const deviation = Math.abs(kline.close - markPrice) / markPrice;
              if (deviation > PRICE_PROTECTION_THRESHOLD) {
                toast.warning(`⚠️ 价格保护已触发`, {
                  description: `条件单 ${matchedOrder.id.slice(0, 8)} 由于最新价与标记价格偏差 ${(deviation * 100).toFixed(2)}% > 2%，未被执行`,
                  duration: 6000,
                });
                remaining.push(order);
                continue;
              }
            }

            filledIds.push(matchedOrder.id);
            const simulatedTime = getEffectiveTime(activeSymbol);
            const filledTimelineId = stampClock(activeSymbol);
            // 最后一个参数是成交这一刻的持仓限制模式：挂在盘口的限价单成交时只有这里能定仓位的维持保证金模型
            const { fee, margin, position } = executeSettlementFill(
              activeSymbol,
              fillPrice,
              matchedOrder,
              isMaker,
              simulatedTime,
              // 第 6 位曾误传 K 线区间对象（函数从未消费它，只是个基线类型错误）；
              // 现在这一位是真实开仓时刻，供战役按真实时间归属委托单。
              Date.now(),
              filledTimelineId,
              'order',
              getPositionLimitMode?.(),
            );
            const actualFillPrice = position.entryPrice;
            // 付不起 → 不 push 回 remaining（等于撤单）。id 在上面已经进了 filledIds，
            // 所以 updater 被 React 重跑时不会重复扣款或重复撤单。
            // 触发类（条件 / 跟踪 / 旧止盈止损开仓单）在触发这一刻再判一次杠杆分层上限，
            // 只靠对冲豁免挂出的限价单在成交这一刻再判豁免是否仍成立（recheckedAtFill）；
            // 同一批已成交的单还在列表里，按 filledIds 排除，免得与刚记进持仓的那笔重复计算。
            if (!settleFillDebit(
              activeSymbol, matchedOrder, margin, fee, simulatedTime,
              isConditionalType || recheckedAtFill(matchedOrder)
                ? { price: fillPrice, settledOrderIds: filledIds, position }
                : undefined,
            )) {
              continue;
            }
            setFilledOrders(prev => upsertOrderSnapshot(prev, {
                id: matchedOrder.id,
                symbol: activeSymbol,
                side: matchedOrder.side,
                type: matchedOrder.type,
                reduceOnly: matchedOrder.reduceOnly ?? false,
                reduceKind: matchedOrder.reduceKind ?? null,
                linkedPositionId: matchedOrder.linkedPositionId ?? null,
                price: actualFillPrice,
                triggerPrice: fillPrice,
                quantity: matchedOrder.quantity,
                contracts: matchedOrder.contracts,
                leverage: matchedOrder.leverage,
                settlementMode: matchedOrder.settlementMode,
                settlementAsset: matchedOrder.settlementAsset,
                contractSizeUsd: matchedOrder.contractSizeUsd,
                createdAt: matchedOrder.createdAt,
                createdRealAt: matchedOrder.createdRealAt,
                filledAt: simulatedTime,
                filledRealAt: Date.now(),
                createdTimelineId: matchedOrder.createdTimelineId,
                filledTimelineId,
                positionId: position.id,
                ...(matchedOrder.addSizingSnapshot ? { addSizingSnapshot: matchedOrder.addSizingSnapshot } : {}),
              }));
            // 同标的同方向并成一个仓位（币安单向持仓）。合并后必须改指减仓单，
            // 否则挂在被吞并那笔上的止损会变成永不触发的孤儿。
            const mergeOut: { current: PositionMergeResult | null } = { current: null };
            setPositionsMap((prev) => {
              const existing = (prev[activeSymbol] || []).filter(isPositionOpen);
              const result = mergeFilledPosition(activeSymbol, existing, position);
              mergeOut.current = result;
              return { ...prev, [activeSymbol]: result.positions };
            });
            // 执行力资产只奖励做多开仓；做空都是辅助对冲单，不计分。
            if (matchedOrder.side === 'LONG') {
              const trade: ExecutionTradeSnapshot = {
                symbol: activeSymbol,
                side: matchedOrder.side,
                orderType: matchedOrder.type,
                entryPrice: actualFillPrice,
                quantity: getPositionUnits(position),
                leverage: matchedOrder.leverage,
                marginMode: matchedOrder.marginMode,
                settlementMode: position.settlementMode,
                settlementAsset: position.settlementAsset,
                contractSizeUsd: position.contractSizeUsd,
                contracts: position.contracts,
                marginCoin: position.marginCoin,
                margin,
                notional: getPositionNotionalUsd(activeSymbol, position, actualFillPrice),
                notionalUsd: getPositionNotionalUsd(activeSymbol, position, actualFillPrice),
                simulatedTime,
                positionId: position.id,
              };
              recordExecutionTrade(matchedOrder.tradingMode ?? tradingMode, trade);
            }
            attachAfterFill.push({ position, order: matchedOrder, merged: mergeOut.current });
            toast.success(
              `委托成交: ${matchedOrder.side === "LONG" ? "开多" : "开空"} ${formatSettlementQuantity(position, activeSymbol)} @ ${formatPrice(actualFillPrice, activeSymbol)}`,
            );
          } else if (convertToLimit) {
            remaining.push(updatedOrder);
          } else {
            remaining.push(order);
          }
        }

        return { ...prev, [activeSymbol]: remaining };
      });
    }

    // 外层写完之后再挂保护单：此刻 ordersMapRef 已经是成交后的样子。
    // 合并善后同样要等到这里——applyMergeSideEffects 也写 ordersMap，
    // 放在外层 updater 里会被外层用 prev 算出的 next 覆盖掉（同上面那段注释）。
    for (const { position, order, merged } of attachAfterFill) {
      if (merged) applyMergeSideEffects(activeSymbol, merged);
      /**
       * 随单止盈止损**并入现有仓位时不挂**，与条件单、后台成交、市价/最优价四条
       * 路径同一口径。这里原来无条件传 `position`——也就是**被吞并的那一笔**：
       * 合并后活下来的是主力的 id，这张止损从诞生起就指向一个不存在的仓位，
       * planReduceOnlyTrigger 返回 linked_position_missing 后**原样保留**它，
       * 不撤、不改指、不报错，用户看得见一张永不触发的止损。
       * 传存活仓位同样不行：applyAttachedTpSl 按 linkedPositionId 先删后建，
       * 会抹掉主力现有的保护，且按成数算量，「100%」等于平掉合并后的全部。
       */
      if (merged?.absorbedFillId) {
        if (Number(order.attachedTpPrice) > 0 || Number(order.attachedSlPrice) > 0) {
          toast.warning('随单止盈/止损未挂出', {
            description: `${activeSymbol} 本次成交已并入现有同向仓位；请在仓位上重新设置止盈止损，避免覆盖已有保护。`,
          });
        }
      } else {
        applyAttachedTpSl(activeSymbol, merged?.survivor ?? position, order);
      }
    }
  }, [visibleData, iMs, timeDirection, activeSymbol, recordExecutionTrade, tradingMode, getEffectiveTime, setFilledOrders, applyAttachedTpSl, applyMergeSideEffects, stampClock, getPositionLimitMode]);

  // ===== TWAP ENGINE =====
  useEffect(() => {
    if (activeCoinState.status !== "playing" || currentPrice <= 0) return;

    // 合并善后攒在这里，等下面所有 setOrdersMap 都写完再统一执行——与随单止盈止损
    // 同一条规矩：在 updater 里改 ordersMap，会被外层用旧 prev 算出的结果覆盖掉。
    const twapMerges: { symbol: string; merged: PositionMergeResult }[] = [];

    for (const [symbol, orders] of Object.entries(ordersMap)) {
      const price = priceMap[symbol] || 0;
      if (price <= 0) continue;
      const twapOrders = orders.filter((o) => o.type === "TWAP");
      if (twapOrders.length === 0) continue;
      /**
       * 【时序校验 · TWAP】每张 TWAP 按**它自己标的**的钟走。独立时间轴下这只钟没在播放（暂停 / 没启动）就整组跳过：
       * 不切片，也不因为图上那只币的时钟越过了它的结束时刻而把它删掉。原来一律拿当前图表标的的时钟去比——
       * BEL 暂停着、ETH 的钟走到 40 分钟之后，BEL 的七片会按冻结的旧价一口气成交。
       */
      if (timeMode === "isolated" && coinTimelines[symbol]?.status !== "playing") continue;
      const symbolNow = timeMode === "isolated" ? getEffectiveTime(symbol) : effectiveSimTime;

      setOrdersMap((prev) => {
        let changed = false;
        const symOrders = prev[symbol] || [];
        /**
         * 这一轮里排在前面、已经处理过的 TWAP：切过一片的新版本、以及被停掉 / 走完的 id。
         * 持仓的写入是同步的，挂单列表却要等这个 updater 返回才写回——后面的 TWAP 做分层判定时
         * 要拿这两份替换 / 排除，否则前面刚成交的那一片会按持仓与挂单各算一遍（见 twapSliceTrigger）。
         * 放在 updater 里：React 重跑 updater 时从空开始。
         */
        const slicedThisPass: PendingOrder[] = [];
        const removedThisPass: string[] = [];
        const updated = symOrders
          .map((order) => {
            if (order.type !== "TWAP") return order;
            const now = symbolNow;
            // 这一刻早于这张单的生效时刻（迟到的旧时钟、另一段日期）：原样留着，不切片也不删
            if (!canExecuteReplayOrder(symbol, order, now)) return order;
            if (
              order.twapFilledQty !== undefined &&
              order.twapTotalQty !== undefined &&
              order.twapFilledQty >= order.twapTotalQty
            ) {
              changed = true;
              removedThisPass.push(order.id);
              return null;
            }
            if (order.twapNextExecTime && now >= order.twapNextExecTime) {
              const totalQty = order.twapTotalQty || order.quantity;
              const intervalMs = order.twapInterval || 300000;
              const endTime = order.twapEndTime || order.createdAt + 3600000;
              // 切片式子与下单时的单笔上限判定共用（lib/marketLotSize.twapSlicePlan）：下单时判的那一片就是这里执行的这一片
              const { sliceQty } = twapSlicePlan({
                totalQty, durationMs: endTime - order.createdAt, intervalMs, coin: isCoinSettled(order),
              });
              const filledSoFar = order.twapFilledQty || 0;

              if (filledSoFar + sliceQty <= totalQty + (isCoinSettled(order) ? 0 : 0.0001) && now < endTime) {
                const sliceOrder: PendingOrder = {
                  ...order,
                  quantity: sliceQty,
                  contracts: isCoinSettled(order) ? sliceQty : order.contracts,
                };
                const { fee, margin, position } = executeSettlementFill(
                  symbol,
                  price,
                  sliceOrder,
                  false,
                  getEffectiveTime(symbol),
                  Date.now(),
                  stampClock(symbol),
                  'order',
                  getPositionLimitMode?.(),
                );
                // 付不起就**停掉整张 TWAP**,而不是跳过一片继续跑:
                // 后面每一片只会更贵(仓位在涨、可用在降)。
                // 每一片都是一笔新市价单：按「持仓 + 其余委托 + 这一片」再判杠杆分层上限，过不去同样停掉。
                if (!settleFillDebit(
                  symbol, order, margin, fee, getEffectiveTime(symbol),
                  { ...twapSliceTrigger(order, sliceOrder, price, { updated: slicedThisPass, removedIds: removedThisPass }), position },
                )) {
                  changed = true;
                  removedThisPass.push(order.id);
                  return null;
                }
                {
                  // TWAP 的每一片也并入同一个仓位，否则一张 TWAP 会铺出十几个各自可爆的小仓。
                  // 每一片合并后同样要改指减仓单——分片越多，孤儿止损的机会越多。
                  const mergeOut: { current: PositionMergeResult | null } = { current: null };
                  setPositionsMap((p) => {
                    const existing = (p[symbol] || []).filter(isPositionOpen);
                    const result = mergeFilledPosition(symbol, existing, position);
                    mergeOut.current = result;
                    return { ...p, [symbol]: result.positions };
                  });
                  // 攒起来，等外层 setOrdersMap 写完再执行：applyMergeSideEffects 也写
                  // ordersMap，在 updater 里调会被外层用旧 prev 算出的结果覆盖掉。
                  if (mergeOut.current) twapMerges.push({ symbol, merged: mergeOut.current });
                }
                changed = true;
                const next: PendingOrder = {
                  ...order,
                  twapFilledQty: filledSoFar + sliceQty,
                  twapNextExecTime: order.twapNextExecTime! + intervalMs,
                };
                slicedThisPass.push(next);
                return next;
              } else {
                changed = true;
                removedThisPass.push(order.id);
                return null;
              }
            }
            return order;
          })
          .filter(Boolean) as PendingOrder[];

        return changed ? { ...prev, [symbol]: updated } : prev;
      });
    }

    for (const { symbol, merged } of twapMerges) applyMergeSideEffects(symbol, merged);
  }, [effectiveSimTime, activeCoinState.status, ordersMap, priceMap, getEffectiveTime, settleFillDebit, applyMergeSideEffects, stampClock, getPositionLimitMode, timeMode, coinTimelines, canExecuteReplayOrder]);

  const replayDefaultBlocked = useRef(false);

  // ===== ISOLATED-MODE HANDLERS =====
  const handlePause = useCallback(() => {
    if (timeMode === "isolated") {
      const now = Date.now();
      setCoinTimelines((prev) => {
        const ct = prev[activeSymbol];
        if (!ct || ct.status !== "playing") return prev;
        const frozenTime =
          ct.historicalAnchorTime != null && ct.realStartTime
            ? ct.historicalAnchorTime + (now - ct.realStartTime) * ct.speed * timeDirection
            : ct.time;
        return {
          ...prev,
          [activeSymbol]: { ...ct, status: "paused", time: frozenTime, realStartTime: null },
        };
      });
    } else {
      sim.pauseSimulation();
    }
  }, [timeMode, activeSymbol, sim, timeDirection]);

  const handleResume = useCallback(() => {
    replayDefaultBlocked.current = true;
    if (timeMode === "isolated") {
      const now = Date.now();
      setCoinTimelines((prev) => {
        const ct = prev[activeSymbol];
        if (!ct || ct.status !== "paused") return prev;
        return {
          ...prev,
          [activeSymbol]: { ...ct, status: "playing", historicalAnchorTime: ct.time, realStartTime: now },
        };
      });
    } else {
      sim.resumeSimulation();
    }
  }, [timeMode, activeSymbol, sim]);

  const handleSetSpeed = useCallback(
    (speed: number) => {
      if (timeMode === "isolated") {
        const now = Date.now();
        setCoinTimelines((prev) => {
          const ct = prev[activeSymbol];
          if (!ct || ct.status !== "playing") {
            const next = {
              ...prev,
              [activeSymbol]: {
                ...(ct || {
                  status: "paused",
                  time: 0,
                  historicalAnchorTime: null,
                  realStartTime: null,
                  originTime: null,
                }),
                speed,
              },
            };
            coinTimelinesRef.current = next;
            return next;
          }
          const currentTime =
            ct.historicalAnchorTime != null && ct.realStartTime
              ? ct.historicalAnchorTime + (now - ct.realStartTime) * ct.speed * timeDirection
              : ct.time;
          const next = {
            ...prev,
            [activeSymbol]: { ...ct, speed, time: currentTime, historicalAnchorTime: currentTime, realStartTime: now },
          };
          coinTimelinesRef.current = next;
          return next;
        });
      } else {
        sim.setSpeed(speed);
      }
    },
    [timeMode, activeSymbol, sim, timeDirection],
  );

  // 倒放触底自动暂停要在 RAF 里调用；handlePause 依赖会变，走 ref 保持最新。
  useEffect(() => {
    handlePauseRef.current = handlePause;
  }, [handlePause]);

  // ===== Symbol switch: reload chart data =====
  const changeSymbol = useCallback(
    async (newSymbol: string, selectSymbol: (symbol: string) => void) => {
      selectSymbol(newSymbol);
      if (newSymbol === activeSymbol) return;

      // Clear stale price to prevent cross-symbol pollution on chart
      latestChartPriceRef.current = 0;
      activeDisplayPriceRef.current = 0;
      renderedDisplayPriceRef.current = 0;
      setActiveDisplayPrice(0);
      setPriceMap((prev) => {
        if (!prev[newSymbol]) return prev;
        const next = { ...prev };
        delete next[newSymbol];
        return next;
      });
      reset();
      matchCursorRef.current = null;
      cursorRef.current = 0;
      gameLoopInitRef.current = false;

      if (timeMode === "isolated") {
        const targetState = coinTimelines[newSymbol];
        if (targetState && targetState.status !== "stopped" && targetState.time > 0) {
          const data = await initLoad(newSymbol, interval, targetState.time, { reverse: timeDirection === -1 });
          if (data.length > 0) {
            toast.info(`已切换到 ${newSymbol}`, { description: `加载 ${data.length} 根K线` });
          }
          // Sync sim React state to the new coin's time for engines
          sim.syncReactState(targetState.time);
        }
        // If coin not started yet, show empty state - user needs to click Start
      } else {
        // Synced mode
        if (sim.status !== "stopped") {
          const targetTime = sim.currentSimulatedTime;
          const data = await initLoad(newSymbol, interval, targetTime, { reverse: timeDirection === -1 });
          if (data.length > 0) {
            toast.info(`已切换到 ${newSymbol}`, { description: `加载 ${data.length} 根K线` });
          }
        }
      }
    },
    [activeSymbol, sim.status, sim.currentSimulatedTime, interval, initLoad, reset, timeMode, coinTimelines],
  );
  const handleSymbolChange = useCallback((symbol: string) => {
    replayDefaultBlocked.current = true;
    setPositionPreview(null);
    return changeSymbol(symbol, setActiveSymbol);
  }, [changeSymbol, setActiveSymbol]);

  const handleOpenPositionChart = useCallback((symbol: string, source?: PositionChartPreview['source'], livePositionKey?: string, instantPositionId?: string) => {
    replayDefaultBlocked.current = true;
    const target = timeMode === 'isolated' ? coinTimelines[symbol] : activeCoinState;
    const targetTime = target && target.status !== 'stopped' && target.time > 0 ? target.time : 0;
    const replayTime = targetTime || (activeCoinState.status !== 'stopped' ? effectiveSimTime : 0);
    setReplayDeskExpanded(true);
    if (instantPositionId) {
      selectInstantClosePosition(instantPositionId);
      setInstantCloseOpen(true);
    }
    setDeskMode(livePositionKey ? "live" : "simulation");
    setPositionPreview(createPositionChartPreview({ symbol, source, livePositionKey, instantPositionId }, replayTime));
  }, [timeMode, coinTimelines, activeCoinState, effectiveSimTime, setReplayDeskExpanded]);
  const selectDefaultReplaySymbol = useCallback((symbol: string) => {
    if (replayDefaultBlocked.current) return;
    if (symbol !== activeSymbol) void changeSymbol(symbol, setDefaultActiveSymbol);
  }, [activeSymbol, changeSymbol, setDefaultActiveSymbol]);

  const handleIntervalChange = useCallback(
    async (newInterval: string) => {
      if (newInterval === interval) return;
      setIntervalVal(newInterval);
      reset();
      matchCursorRef.current = null;
      cursorRef.current = 0;
      gameLoopInitRef.current = false;
      lastReverseSimTimeRef.current = null;
      latestChartPriceRef.current = 0;

      if (activeCoinState.status !== "stopped") {
        await initLoad(activeSymbol, newInterval, effectiveSimTime, { reverse: timeDirection === -1 });
      }
    },
    [activeSymbol, interval, activeCoinState.status, effectiveSimTime, initLoad, reset],
  );

  const handleStart = useCallback(
    async (timestamp: number) => {
      replayDefaultBlocked.current = true;
      setPositionPreview(null);
      const data = await initLoad(activeSymbol, interval, timestamp, { reverse: timeDirection === -1 });
      // 取数期间用户又切了标的 / 周期：以后一次操作为准，这次静默放弃，不报「数据获取失败」。
      if (data === SUPERSEDED_INIT_LOAD) return;
      if (data.length > 0) {
        setActiveSymbol(activeSymbol);
        matchCursorRef.current = null;
        gameLoopInitRef.current = false;
        lastReverseSimTimeRef.current = null;

        // 倒叙播放下启动：起点吸附到 K 线开盘并记为本次倒放的镜面 cap。
        const startTs = timeDirection === -1 ? snapToBarStart(timestamp, iMs) : timestamp;
        if (timeDirection === -1) setReverseCapTime(startTs);
        // 新的回放时间线：同一段行情从这里重新走，哪怕与上一次完全重合。
        // 必须在改钟之前——在跑的钟上重新开始挂在当前时间线下面，从停着的钟起步另起一个根。
        forkReplayTimeline(activeSymbol, "start", startTs, timeDirection);
        // 新的一场从这里开始：上一场算出的加仓计划（价、S₁、G 都是那一场的）不带过来。同步模式分的是全局那只钟，一并清掉。
        clearAddSizingPlan(timeMode === "isolated" ? activeSymbol : undefined);

        if (timeMode === "isolated") {
          const now = Date.now();
          const started: CoinTimelineState = {
            status: "playing",
            time: startTs,
            speed: 1,
            historicalAnchorTime: startTs,
            realStartTime: now,
            originTime: startTs,
            reverseCapTime: timeDirection === -1 ? startTs : null,
          };
          // 与分叉同一段同步代码里就把新钟写进 ref：撮合循环读的是 ref，等 React 提交再同步的话，
          // 中间那一帧看到的是「新时间线 + 旧时钟」，游标会被旧时钟播种。
          coinTimelinesRef.current = { ...coinTimelinesRef.current, [activeSymbol]: started };
          setCoinTimelines((prev) => ({ ...prev, [activeSymbol]: started }));
          if (sim.status === "stopped") {
            sim.startSimulation(startTs);
          }
        } else {
          setSyncedOriginTime(startTs);
          sim.startSimulation(startTs);
        }
        toast.success("时间机器已启动", {
          description: timeDirection === -1
            ? `已加载 ${data.length} 根K线 · 倒叙播放：更早的 K 线将逐帧出现`
            : `已加载 ${data.length} 根K线 · 向左拖动可加载更多历史数据`,
        });
      } else {
        toast.error("数据获取失败", { description: "请检查时间范围和交易对" });
      }
    },
    [activeSymbol, interval, iMs, initLoad, sim, timeMode, timeDirection, setActiveSymbol, setReverseCapTime, profile, forkReplayTimeline],
  );

  // ===== Signal-library jump: switch symbol + start time machine atomically =====
  // 从「信号库」下拉点开某标的时调用，越过手动输入标的/时间，直接定位盘面。
  const signalJumpSequence = useRef(0);
  const handleJumpToSignal = useCallback(
    async (symbol: string, timeMs: number, options?: SignalJumpOptions): Promise<SignalJumpResult> => {
      replayDefaultBlocked.current = true;
      const request = ++signalJumpSequence.current;
      const offline = isTuringCupSymbol(symbol);
      const normalized = offline ? symbol : symbol.toUpperCase().replace(/[\s/]+/g, "");
      const fromFirstCandle = offline && options?.fromFirstCandle;
      const jumpInterval = fromFirstCandle ? "1m" : interval;
      const jumpIntervalMs = intervalToMs(jumpInterval);
      const direction = fromFirstCandle ? 1 : timeDirection;

      // 关键：先取数，确认拿到数据后，才改任何共享状态。
      // 「信号库」（按信号自动启动）与「手动启动」必须相互独立——一次失败的跳转
      // 绝不能污染手动模式。因此在 initLoad 成功前，不切换 activeSymbol、不清空行情、
      // 不重置数据层；失败时直接返回，手动模式所见状态原封不动。
      // 「取到了但不覆盖信号时刻」同样算失败：先验后提交（accept），验不过的那批 K 线不进数据层——
      // 否则数据层里留着另一个标的的行情，当前标的的委托会拿它撮合。
      const loadOptions = {
        reverse: direction === -1,
        accept: (candles: KlineData[]) => hasKlineCoveringSignalTime(candles, timeMs, jumpIntervalMs),
      };
      // 取数期间用户又做了别的操作（切周期 / 切标的 / 再启动）：以后一次为准，这次跳转静默放弃——不诊断、不重试、不给信号打标记。
      const superseded: SignalJumpResult = { ok: false, reason: "已被后一次操作取代" };
      let data = await initLoad(normalized, jumpInterval, timeMs, loadOptions);
      if (data === SUPERSEDED_INIT_LOAD) return superseded;
      if (request !== signalJumpSequence.current) return superseded;
      let coversSignalTime = hasKlineCoveringSignalTime(data, timeMs, jumpIntervalMs);

      if (!coversSignalTime) {
        const diagnostic = await diagnoseSignalJump(normalized, timeMs, jumpInterval, jumpIntervalMs);
        if (request !== signalJumpSequence.current) return superseded;

        // 首次取数可能刚好碰上短暂请求抖动；诊断确认行情存在时只重试一次，
        // 不把可恢复问题错误写成信号库的永久标记。
        if (diagnostic.status === "available") {
          data = await initLoad(normalized, jumpInterval, timeMs, loadOptions);
          if (data === SUPERSEDED_INIT_LOAD) return superseded;
          if (request !== signalJumpSequence.current) return superseded;
          coversSignalTime = hasKlineCoveringSignalTime(data, timeMs, jumpIntervalMs);
        }

        if (!coversSignalTime) {
          if (diagnostic.status === "fatal") {
            toast.error("该信号无法跳转", { description: diagnostic.issue.reason });
            return { ok: false, fatalIssue: diagnostic.issue, reason: diagnostic.issue.reason };
          }
          const reason = diagnostic.status === "retryable"
            ? diagnostic.reason
            : `无法加载 ${normalized} 在该信号时刻的 K 线`;
          toast.error("行情暂时不可用", {
            description: `${reason}。本次不会把信号标记为永久失效。`,
          });
          return { ok: false, reason };
        }
      }

      // 取数成功后才切换标的、周期和方向，并打开盘面。
      setReplayDeskExpanded(true);
      setPositionPreview(null);
      if (jumpInterval !== interval) setIntervalVal(jumpInterval);
      if (direction !== timeDirection) {
        setTimeDirection(direction);
        timeDirectionRef.current = direction;
      }
      setActiveSymbol(normalized);
      if (normalized !== activeSymbol) {
        latestChartPriceRef.current = 0;
        activeDisplayPriceRef.current = 0;
        renderedDisplayPriceRef.current = 0;
        setActiveDisplayPrice(0);
        setPriceMap((prev) => {
          if (!prev[normalized]) return prev;
          const next = { ...prev };
          delete next[normalized];
          return next;
        });
      }
      matchCursorRef.current = null;
      cursorRef.current = 0;
      gameLoopInitRef.current = false;
      lastReverseSimTimeRef.current = null;

      // 倒叙播放下跳转：同 handleStart，起点吸附并记镜面 cap。
      const startTs = direction === -1 ? snapToBarStart(timeMs, jumpIntervalMs) : timeMs;
      if (direction === -1) setReverseCapTime(startTs);
      // 行情覆盖检查都过了才分叉（失败的跳转不留任何痕迹）。同步模式分全局那只钟，隔离模式只分这个币的。
      forkReplayTimeline(normalized, "jump", startTs, direction);
      // 跳到信号时刻就是新的一场：上一场的加仓计划不带过来（隔离模式只清这个币的）
      clearAddSizingPlan(timeMode === "isolated" ? normalized : undefined);

      if (timeMode === "isolated") {
        const now = Date.now();
        const jumped: CoinTimelineState = {
          status: "playing",
          time: startTs,
          speed: 1,
          historicalAnchorTime: startTs,
          realStartTime: now,
          originTime: startTs,
          reverseCapTime: direction === -1 ? startTs : null,
        };
        // 同 handleStart：新钟与分叉同步写进 ref，撮合循环看不到「新时间线 + 旧时钟」的那一帧。
        coinTimelinesRef.current = { ...coinTimelinesRef.current, [normalized]: jumped };
        setCoinTimelines((prev) => ({ ...prev, [normalized]: jumped }));
        if (sim.status === "stopped") sim.startSimulation(startTs);
      } else {
        setSyncedOriginTime(startTs);
        sim.startSimulation(startTs);
      }
      toast.success(`已跳转到 ${normalized}`, {
        description: `${fromFirstCandle ? "从第一根 1 分钟 K 线开始播放" : "时间机器已定位到信号时间"} · 加载 ${data.length} 根 K 线`,
      });
      return { ok: true };
    },
    [
      activeSymbol, interval, initLoad, sim, timeMode, timeDirection, setTimeDirection, setIntervalVal, setReverseCapTime,
      setActiveSymbol, setPriceMap, setCoinTimelines, setSyncedOriginTime, forkReplayTimeline, setReplayDeskExpanded,
    ],
  );

  // ===== STATE GUARD: time mode switch =====
  const handleSetTimeMode = useCallback(
    (newMode: "synced" | "isolated") => {
      if (newMode === timeMode) return;

      if (totalPositionCount > 0) {
        toast.error(`无法切换模式`, {
          description: `有 ${totalPositionCount} 笔持仓，需全部平仓后才能切换模式。`,
          duration: 5000,
        });
        return;
      }

      // Defensive guard only; primary interception happens in explicit click handlers.
      if (newMode === "synced" && timeMode === "isolated") {
        const hasRunningCoins = Object.values(coinTimelines).some(
          (ct) => ct.status === "playing" || ct.status === "paused",
        );
        if (hasRunningCoins) return;
      }

      // 换模式换的是钟：旧模式下的时间线到此为止。
      endReplayTimeline("all");
      /**
       * 离开同步模式时全局那只钟要真的停下。这里只拦持仓，不拦在播的钟：不停的话它在隔离模式下
       * 继续在原地跑（没有任何界面能看见它），切回同步模式时登记表看见一只在跑、却没有时间线的钟，
       * 会补一个 bootstrap 根——那是「上线前就开着的会话」的语义，会把仍挂着的旧单当成本场的。
       * 与 handleStop 的同步分支同一套收尾（仓位已经为零，挂单留着，等各币自己的钟）。
       */
      if (newMode === "isolated" && sim.status !== "stopped") {
        clearSimState();
        setSyncedOriginTime(null);
        sim.stopSimulation();
      }
      setTimeMode(newMode);
      if (newMode === "synced") {
        setCoinTimelines({});
      }
    },
    [timeMode, coinTimelines, totalPositionCount, setTimeMode, setCoinTimelines, endReplayTimeline, sim, setSyncedOriginTime],
  );

  // State for mode switch confirmation dialog
  const [modeSwitchDialogOpen, setModeSwitchDialogOpen] = useState(false);

  const handleStopAllAndSwitchToSynced = useCallback(() => {
    if (timeMode !== "isolated") {
      handleSetTimeMode("synced");
      return;
    }
    // Show confirmation dialog
    setModeSwitchDialogOpen(true);
  }, [timeMode, handleSetTimeMode]);

  const confirmStopAllAndSwitch = useCallback(() => {
    setModeSwitchDialogOpen(false);

    // Close all positions across all symbols
    for (const [sym, positions] of Object.entries(positionsMap)) {
      const price = priceMap[sym] || 0;
      if (price <= 0) continue;
      for (let i = positions.length - 1; i >= 0; i--) {
        handleClosePosition(sym, i);
      }
    }

    // Cancel all orders
    for (const [sym, orders] of Object.entries(ordersMap)) {
      for (const order of orders) {
        handleCancelOrder(sym, order.id);
      }
    }
    // 收尾的平仓 / 撤单还盖着旧时间线的章，之后才结束。
    endReplayTimeline("all");
    // 仓位与挂单都清了：加仓计算器没下出去的计划一并清掉，不漏到下一场（下一场打开计算器会种回它的 S₁ / G）
    clearAddSizingPlan();

    // Full state cleanup — garbage collection
    reset();
    matchCursorRef.current = null;
    cursorRef.current = 0;
    gameLoopInitRef.current = false;
    clearSimState();
    setSyncedOriginTime(null);
    sim.stopSimulation();
    setCoinTimelines({});
    // isolatedBalances removed — single global pool
    setTimeMode("synced");

    toast.success("已合并所有币种时间轴并切换到同步模式");
  }, [
    positionsMap,
    priceMap,
    handleClosePosition,
    ordersMap,
    handleCancelOrder,
    reset,
    sim,
    setCoinTimelines,
    setTimeMode,
    endReplayTimeline,
  ]);

  const handleStop = useCallback(() => {
    setPositionPreview(null);
    if (timeMode === "isolated") {
      // Stop only the active coin
      const positions = positionsMap[activeSymbol] || [];
      const price = priceMap[activeSymbol] || 0;
      if (price > 0) {
        for (let i = positions.length - 1; i >= 0; i--) {
          handleClosePosition(activeSymbol, i);
        }
      }
      const orders = ordersMap[activeSymbol] || [];
      for (const order of orders) {
        handleCancelOrder(activeSymbol, order.id);
      }
      // 收尾的平仓 / 撤单还盖着旧时间线的章，之后才结束这个币的时间线。
      endReplayTimeline(replayTimelineScope("isolated", activeSymbol));
      // 这个币这一场结束了：加仓计算器没下出去的计划不留给下一场
      clearAddSizingPlan(activeSymbol);
      setCoinTimelines((prev) => ({
        ...prev,
        [activeSymbol]: {
          ...(prev[activeSymbol] || { speed: 1, historicalAnchorTime: null, realStartTime: null, originTime: null }),
          status: "stopped",
          time: 0,
        },
      }));
      reset();
      matchCursorRef.current = null;
      // If no other coins are playing, also stop global sim
      const anyOtherPlaying = Object.entries(coinTimelines).some(
        ([sym, ct]) => sym !== activeSymbol && ct.status === "playing",
      );
      if (!anyOtherPlaying) {
        clearSimState();
        sim.stopSimulation();
      }
      toast.info(`⏹ ${activeSymbol} 模拟已停止`);
    } else {
      // Synced: stop everything
      for (const [sym, positions] of Object.entries(positionsMap)) {
        const price = priceMap[sym] || 0;
        if (price <= 0) continue;
        for (let i = positions.length - 1; i >= 0; i--) {
          handleClosePosition(sym, i);
        }
      }
      for (const [sym, orders] of Object.entries(ordersMap)) {
        for (const order of orders) {
          handleCancelOrder(sym, order.id);
        }
      }
      // 收尾的平仓 / 撤单还盖着旧时间线的章，之后才结束。
      endReplayTimeline("synced");
      // 所有币这一场都结束了：加仓计算器没下出去的计划一并清掉，不漏到下一场
      clearAddSizingPlan();
      reset();
      matchCursorRef.current = null;
      clearSimState();
      setSyncedOriginTime(null);
      sim.stopSimulation();
      toast.info("⏹ 模拟已停止，所有仓位已结算");
    }
  }, [
    positionsMap,
    ordersMap,
    priceMap,
    handleClosePosition,
    handleCancelOrder,
    reset,
    sim,
    timeMode,
    activeSymbol,
    coinTimelines,
    endReplayTimeline,
  ]);

  // Wrapper for OrderPanel
  const handlePlaceOrderForActiveSymbol = useCallback(
    (order: PlaceOrderParams) => {
      const freshPrice = latestChartPriceRef.current || priceMap[activeSymbol] || currentPrice;
      console.log("[下单按钮]", {
        latestChartPriceRef: latestChartPriceRef.current,
        priceMap: priceMap[activeSymbol],
        currentPrice,
        最终传递: freshPrice,
      });
      return handlePlaceOrder(activeSymbol, {
        ...order,
        latestPrice: freshPrice,
      });
    },
    [activeSymbol, currentPrice, priceMap, handlePlaceOrder],
  );

  // Pause the active timeline when the pre-trade snapshot dialog opens
  const handleAutoPauseTimeMachine = useCallback(() => {
    const playing = timeMode === "synced"
      ? sim.status === "playing"
      : coinTimelines[activeSymbol]?.status === "playing";
    if (playing) handlePause();
  }, [timeMode, sim.status, coinTimelines, activeSymbol, handlePause]);

  const handleClosePositionForSymbol = useCallback(
    (symbol: string, index: number, percentage?: number) => {
      handleClosePosition(symbol, index, percentage);
    },
    [handleClosePosition],
  );

  const handleCancelOrderForSymbol = useCallback(
    (symbol: string, orderId: string) => {
      handleCancelOrder(symbol, orderId);
    },
    [handleCancelOrder],
  );

  const handleCloseAllPositions = useCallback(
    (items: { symbol: string; index: number }[]) => {
      // Close in reverse index order to avoid index shifting
      const sorted = [...items].sort((a, b) => b.index - a.index);
      for (const { symbol, index } of sorted) {
        handleClosePosition(symbol, index);
      }
    },
    [handleClosePosition],
  );

  const handleCrosshairPriceChange = useCallback((price: number | null) => {
    setCrosshairPrice(price);
  }, []);

  const handlePricePicked = useCallback((price: number) => {
    setPickedPrice(price);
  }, []);

  const isMobile = useIsMobile();

  // Mobile layout
  if (isMobile) {
    return (
      <MobileLayout
        onSelectDefaultReplaySymbol={selectDefaultReplaySymbol}
        symbol={activeSymbol}
        interval={interval}
        onSymbolChange={handleSymbolChange}
        onIntervalChange={handleIntervalChange}
        status={activeCoinState.status}
        currentSimulatedTime={activeCoinState.time}
        speed={activeCoinState.speed}
        onStart={handleStart}
        onPause={handlePause}
        onResume={handleResume}
        onStop={handleStop}
        onSetSpeed={handleSetSpeed}
        visibleData={displayData}
        displayTimestampTransform={reverseAxisTransform}
        onLoadOlder={loadOlder}
        loadingOlder={loadingOlder}
        currentPrice={displayCurrentPrice}
        disabled={activeCoinState.status === "stopped" || displayCurrentPrice === 0}
        onPlaceOrder={handlePlaceOrderForActiveSymbol}
        balance={balance}
        positionsMap={positionsMap}
        ordersMap={ordersMap}
        priceMap={displayPriceMap}
        tradeHistory={tradeHistory}
        activeSymbol={activeSymbol}
        onClosePosition={handleClosePositionForSymbol}
        onCancelOrder={handleCancelOrderForSymbol}
        onAutoPauseTimeMachine={handleAutoPauseTimeMachine}
      />
    );
  }

  // Desktop layout
  return (
    <div className="trading-desktop h-screen flex flex-col overflow-hidden bg-gray-50 dark:bg-[#0b0e11]">
      {/* 【用户要求】非全屏（窗口变窄）时顶栏不能被截掉：三组放不下一行就折到下一行，而不是溢出窗口右边。 */}
      <header className="border-b border-gray-200 dark:border-[#2b3139] px-4 py-1.5 flex flex-wrap items-center justify-between shrink-0 bg-white dark:bg-[#1e2329] gap-x-2 gap-y-1 min-h-[36px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
          <ThemeToggle />
          <h1 className="text-xs font-bold text-primary tracking-widest uppercase whitespace-nowrap shrink-0">
            ⚡ 无知之幕
          </h1>
          <Link
            to="/guide"
            className="ml-3 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors shrink-0"
          >
            <BookOpen className="h-3 w-3" />
            <span>使用说明</span>
          </Link>
          <SymbolSelector
            symbol={activeSymbol}
            interval={interval}
            onSymbolChange={handleSymbolChange}
            onIntervalChange={handleIntervalChange}
            onPrecisionChange={(pp, qp) => {
              setPricePrecision(pp);
              setQuantityPrecision(qp);
            }}
          />
        </div>
        {/* 顶栏放不下时先让邮箱让位，复盘中心与登出不被挤出屏幕。
            邮箱在 1280px 以下整个藏起来（1,120–1,260px 之间它只剩几个像素的残影），1280px 起完整显示、需要时再截短 */}
        <div className="ml-auto flex items-center gap-3 min-w-0">
          {loading && <span className="text-[10px] text-primary animate-pulse font-mono whitespace-nowrap shrink-0">加载历史数据...</span>}
          {/* 【用户要求】顶栏一行：加仓 + 「模式」菜单紧挨在复盘中心左边 */}
          <div className="shrink-0">
            <SessionModeControls
              timeMode={timeMode}
              onSetTimeMode={handleSetTimeMode}
              onStopAllAndSwitchToSynced={handleStopAllAndSwitchToSynced}
              totalPositionCount={totalPositionCount}
              coinTimelines={coinTimelines}
              onSymbolChange={handleSymbolChange}
              activeSymbol={activeSymbol}
              activePrice={displayCurrentPrice}
              // 加仓计算器的 S₂ 要种在引擎成交的基准价上——与 handlePlaceOrderForActiveSymbol 的 freshPrice 同一个式子，
              // 不是平滑后的 displayCurrentPrice。每次显示价刷新都会重渲染，这个值随之跟上。
              activeFillBasePrice={latestChartPriceRef.current || priceMap[activeSymbol] || currentPrice}
              activePricePrecision={chartPricePrecision}
              activeQuantityPrecision={quantityPrecision}
            />
          </div>
          <div className="shrink-0">
            <JournalNavMenu
              onOpenAssets={() => setAssetsOpen(true)}
            />
          </div>
          <span className="hidden min-[1280px]:block text-[10px] text-gray-500 dark:text-[#848e9c] font-mono truncate min-w-0 max-w-[120px]">
            {user?.email}
          </span>
          <button
            onClick={signOut}
            className="shrink-0 whitespace-nowrap text-[10px] text-gray-600 dark:text-[#B7BDC6] hover:text-destructive font-medium transition-colors"
          >
            登出
          </button>
        </div>
      </header>

      <div className="shrink-0 bg-white dark:bg-[#1e2329] border-b border-gray-200 dark:border-[#2b3139]">
        <TimeControl
          defaultFishOpen
          status={activeCoinState.status}
          currentSimulatedTime={activeCoinState.time}
          speed={activeCoinState.speed}
          onStart={handleStart}
          onPause={handlePause}
          onResume={handleResume}
          onStop={handleStop}
          onSetSpeed={handleSetSpeed}
          clockRef={clockRef}
          timeMode={timeMode}
          onSymbolChange={handleSymbolChange}
          onSelectDefaultReplaySymbol={selectDefaultReplaySymbol}
          onJumpToSignal={handleJumpToSignal}
          signalJumpInterval={interval}
          signalJumpIntervalMs={iMs}
          originTime={activeCoinState.originTime}
          activeSymbol={activeSymbol}
          previewClock={positionPreview ? { live: positionPreview.live, at: positionPreview.at } : null}
          onOpenPositionChart={handleOpenPositionChart}
        />
      </div>

      <div className="shrink-0">
        <AccountInfo
          balance={balance}
          positionsMap={positionsMap}
          priceMap={displayPriceMap}
          timeMode={timeMode}
          activeSymbol={activeSymbol}
        />
      </div>

      {/* ===== Resizable Pro Grid (Binance/TradingView-style) =====
          Viewport lock: enforce min width so layout never wraps/squishes;
          allow horizontal scroll on small viewports. */}
      {/* 高度取顶栏以下剩余的空间：顶栏折成两行时盘面跟着让出高度，底部不被挤出窗口。 */}
      <div className="flex-1 min-h-0 w-full min-w-[1200px] overflow-x-auto overflow-y-hidden bg-gray-50 dark:bg-[#0b0e11]">
        <ResizablePanelGroup direction="horizontal" className="h-full min-h-0 w-full">
          {/* Left main area (chart + orderbook + positions) */}
          <ResizablePanel defaultSize={75} minSize={60}>
            <ReplayDeskPanels
              expanded={replayDeskExpanded}
              onToggle={() => setReplayDeskExpanded(value => !value)}
              ticker={
                <TickerBar
                  symbol={positionPreview?.symbol ?? activeSymbol}
                  currentPrice={positionPreview ? positionMarket.currentPrice : displayCurrentPrice}
                  visibleData={positionPreview ? positionMarket.data : displayData}
                  pricePrecision={positionPreview ? positionMarket.pricePrecision : chartPricePrecision}
                  effectiveSimTime={positionPreview ? positionMarket.through : effectiveSimTime}
                  positionTicker={positionPreview ? positionMarket.ticker : undefined}
                />
              }
              desk={
                <ResizablePanelGroup
                  key={isOrderBookOpen ? "ob-open" : "ob-closed"}
                  direction="horizontal"
                  className="h-full w-full"
                >
                  <ResizablePanel defaultSize={isOrderBookOpen ? 75 : 100} minSize={50}>
                    <div className="h-full w-full relative overflow-hidden bg-gray-50 dark:bg-[#0b0e11]">
                      {!isOrderBookOpen && (
                        <button
                          type="button"
                          onClick={() => setIsOrderBookOpen(true)}
                          title="显示订单簿"
                          className="absolute top-2 right-2 z-20 flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-white/90 dark:bg-[#1e2329]/90 border border-gray-200 dark:border-[#2b3139] text-gray-600 dark:text-[#848e9c] hover:text-gray-900 dark:hover:text-white shadow-sm cursor-pointer transition-colors"
                        >
                          <svg
                            className="w-3 h-3"
                            viewBox="0 0 12 12"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                          >
                            <path d="M2 3h8M2 6h8M2 9h8" strokeLinecap="round" />
                          </svg>
                          订单簿
                        </button>
                      )}
                      {positionPreview && (
                        <PositionMarketPreview preview={positionPreview} market={positionMarket} onClose={() => setPositionPreview(null)} />
                      )}
                      {activeCoinState.status === "stopped" && visibleData.length === 0 ? (
                        <div className="h-full flex items-center justify-center bg-gray-50 dark:bg-[#0b0e11]">
                          <div className="text-center space-y-3">
                            <div className="text-5xl">⏰</div>
                            <p className="text-sm text-gray-600 dark:text-[#B7BDC6]">
                              输入历史时间并点击「启动」开始复盘模拟
                            </p>
                            <p className="text-xs text-gray-500 dark:text-[#848e9c]">
                              K线按真实时间 1:1 流速推进 · 绝不暴露未来数据
                            </p>
                          </div>
                        </div>
                      ) : (
                        <MultiChartLayout
                          mainData={displayData}
                          mainDataLoading={loading}
                          mainDataError={error}
                          onReloadMainData={() => {
                            const clock = getLiveSimTime(activeSymbol);
                            if (clock > 0) void initLoad(activeSymbol, interval, clock, { reverse: timeDirection === -1 });
                          }}
                          mainSymbol={activeSymbol.replace("USDT", "/USDT")}
                          rawSymbol={activeSymbol}
                          onLoadOlder={timeDirection === -1 ? loadNewerVoid : loadOlder}
                          loadingOlder={loadingOlder}
                          tradeHistory={timeDirection === -1 ? EMPTY_TRADE_HISTORY : tradeHistory}
                          displayTimestampTransform={reverseAxisTransform}
                          isRunning={activeCoinState.status !== "stopped"}
                          currentSimulatedTime={effectiveSimTime}
                          mainInterval={interval}
                          onMainIntervalChange={handleIntervalChange}
                          speed={activeCoinState.speed}
                          onSetSpeed={handleSetSpeed}
                          pricePrecision={chartPricePrecision}
                          quantityPrecision={quantityPrecision}
                          pendingOrders={activeSymbolOrders}
                          onCancelOrder={(orderId) => handleCancelOrder(activeSymbol, orderId)}
                          chartApiRef={chartApiRef}
                          onCrosshairPriceChange={pickMode ? handleCrosshairPriceChange : undefined}
                          pickMode={pickMode}
                          onPricePicked={handlePricePicked}
                        />
                      )}
                    </div>
                  </ResizablePanel>

                  {isOrderBookOpen && (
                    <>
                      <ResizableHandle withHandle />
                      <ResizablePanel defaultSize={25} minSize={15} maxSize={35}>
                        <div className="h-full w-full min-w-0 flex flex-col bg-white dark:bg-[#1e2329] min-h-0 overflow-hidden">
                          {/* P_gap 在上、盘口在下。两者都展开时才需要可拖拽分隔；
                              其余情形下折叠的一方缩成表头，空间全给展开的一方。 */}
                          {positionPreview ? (
                            <PGapPanel
                              symbol={positionPreview.symbol}
                              currentPrice={positionMarket.currentPrice}
                              pricePrecision={positionMarket.pricePrecision}
                              collapsed={isPGapCollapsed}
                              onToggleCollapsed={() => setIsPGapCollapsed(value => !value)}
                              defaultWinRatePct={campaignWinRate.winRate == null ? null : campaignWinRate.winRate * 100}
                              winRateSampleCount={campaignWinRate.resolvedCount}
                            />
                          ) : !isPGapCollapsed && !isMarketDataCollapsed ? (
                            <ResizablePanelGroup direction="vertical" className="h-full w-full">
                              <ResizablePanel defaultSize={50} minSize={25}>
                                <PGapPanel
                                  currentPrice={displayCurrentPrice}
                                  pricePrecision={chartPricePrecision}
                                  collapsed={false}
                                  onToggleCollapsed={() => setIsPGapCollapsed(true)}
                                  defaultWinRatePct={campaignWinRate.winRate == null ? null : campaignWinRate.winRate * 100}
                                  winRateSampleCount={campaignWinRate.resolvedCount}
                                  longEntryPrice={activeLongEntry.price}
                                  longPositionCount={activeLongEntry.count}
                                  longRiskAnchorPrice={activeLongRiskAnchor}
                                  symbol={activeSymbol}
                                />
                              </ResizablePanel>
                              <ResizableHandle
                                withHandle
                                className="!h-[2px] bg-gray-200 dark:bg-[#2b3139] hover:bg-gray-300 dark:hover:bg-[#474d57] transition-colors cursor-row-resize"
                              />
                              <ResizablePanel defaultSize={50} minSize={22}>
                                <MarketDataPanel
                                  symbol={activeSymbol}
                                  currentPrice={displayCurrentPrice}
                                  pricePrecision={chartPricePrecision}
                                  tab={marketDataTab}
                                  onTabChange={setMarketDataTab}
                                  collapsed={false}
                                  onToggleCollapsed={() => setIsMarketDataCollapsed(true)}
                                  onClose={() => setIsOrderBookOpen(false)}
                                />
                              </ResizablePanel>
                            </ResizablePanelGroup>
                          ) : (
                            <>
                              <div className={isPGapCollapsed ? "flex-none" : "flex-1 min-h-0"}>
                                <PGapPanel
                                  currentPrice={displayCurrentPrice}
                                  pricePrecision={chartPricePrecision}
                                  collapsed={isPGapCollapsed}
                                  onToggleCollapsed={() => setIsPGapCollapsed((v) => !v)}
                                  defaultWinRatePct={campaignWinRate.winRate == null ? null : campaignWinRate.winRate * 100}
                                  winRateSampleCount={campaignWinRate.resolvedCount}
                                  longEntryPrice={activeLongEntry.price}
                                  longPositionCount={activeLongEntry.count}
                                  longRiskAnchorPrice={activeLongRiskAnchor}
                                  symbol={activeSymbol}
                                />
                              </div>
                              <div
                                className={`border-t border-gray-200 dark:border-[#2b3139] ${
                                  isMarketDataCollapsed ? "flex-none" : "flex-1 min-h-0"
                                }`}
                              >
                                <MarketDataPanel
                                  symbol={activeSymbol}
                                  currentPrice={displayCurrentPrice}
                                  pricePrecision={chartPricePrecision}
                                  tab={marketDataTab}
                                  onTabChange={setMarketDataTab}
                                  collapsed={isMarketDataCollapsed}
                                  onToggleCollapsed={() => setIsMarketDataCollapsed((v) => !v)}
                                  onClose={() => setIsOrderBookOpen(false)}
                                />
                              </div>
                            </>
                          )}
                        </div>
                      </ResizablePanel>
                    </>
                  )}
                </ResizablePanelGroup>
              }
              positions={
                <div className="h-full w-full bg-gray-50 dark:bg-[#0b0e11] flex flex-col overflow-hidden min-h-0">
                  <PositionPanel
                    deskMode={deskMode}
                    positionsMap={positionsMap}
                    ordersMap={ordersMap}
                    tradeHistory={tradeHistory}
                    priceMap={displayPriceMap}
                    activeSymbol={activeSymbol}
                    onSelectOrderSymbol={handleSymbolChange}
                    liveOrderSymbol={positionPreview?.symbol ?? activeSymbol}
                    onOpenPositionChart={handleOpenPositionChart}
                    sidebarPositionKey={managedLivePositionKey}
                    onClosePosition={handleClosePositionForSymbol}
                    onCancelOrder={handleCancelOrderForSymbol}
                    onAdjustMargin={handleAdjustMargin}
                    onApplySymbolLeverage={applySymbolLeverage}
                    availableBalance={getEffectiveAvailable(activeSymbol)}
                    balance={balance}
                    initialCapital={profile?.initial_capital ?? 1_000_000}
                    onClearSymbolData={handleClearSymbolData}
                    onPlaceTpSl={handlePlaceTpSl}
                    pricePrecision={chartPricePrecision}
                    activeTab={bottomTab}
                    onTabChange={setBottomTab}
                    onCloseAllPositions={handleCloseAllPositions}
                  />
                </div>
              }
            />
          </ResizablePanel>

          <ResizableHandle withHandle />

          {/* Right order panel */}
          <ResizablePanel defaultSize={25} minSize={20} maxSize={30} className="flex flex-col h-full min-h-0">
            <div className="flex flex-col flex-1 h-full min-h-0 w-full min-w-[300px] overflow-hidden bg-white dark:bg-[#1e2329] border-l border-gray-200 dark:border-[#2b3139]">
              <TradingDeskActionPanel
                preview={positionPreview}
                activeSymbol={activeSymbol}
                mode={deskMode}
                onModeChange={setDeskMode}
                onManagePosition={setManagedLivePositionKey}
                onOpenChart={(symbol, key) => handleOpenPositionChart(symbol, undefined, key)}
                onClosePreview={() => setPositionPreview(null)}
              >
                <OrderPanel
                  symbol={activeSymbol}
                  currentPrice={displayCurrentPrice}
                  disabled={positionPreview !== null || activeCoinState.status === "stopped" || displayCurrentPrice === 0}
                  onPlaceOrder={handlePlaceOrderForActiveSymbol}
                  instantClose={{ open: instantCloseOpen, setOpen: setInstantCloseOpen,
                    positionId: instantClosePositionId, selectPosition: selectInstantClosePosition }}
                  pricePrecision={chartPricePrecision}
                  quantityPrecision={quantityPrecision}
                  coolingOff={coolingOff.isActive}
                  coolingOffLabel={coolingOff.isActive ? coolingOff.formatRemaining() : undefined}
                  onOpenCoolingOff={() => setCoolingOffModalOpen(true)}
                  panels={{ orderBook: isOrderBookOpen, pGap: !isPGapCollapsed }}
                  onPanelChange={(key, visible) => {
                    if (key === 'orderBook') setIsOrderBookOpen(visible);
                    // P_gap 是「收起为标题栏」而非彻底隐藏，故取反
                    else setIsPGapCollapsed(!visible);
                  }}
                  priceProtection={priceProtection}
                  onTogglePriceProtection={() => setPriceProtection((prev) => !prev)}
                  crosshairPrice={crosshairPrice}
                  pickMode={pickMode}
                  onPickModeChange={setPickMode}
                  pickedPrice={pickedPrice}
                  onAutoPauseTimeMachine={handleAutoPauseTimeMachine}
                />
              </TradingDeskActionPanel>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      <Dialog open={assetsOpen} onOpenChange={setAssetsOpen}>
        <DialogContent className="max-w-2xl p-0 bg-card">
          <AssetOverview assets={assetState} />
        </DialogContent>
      </Dialog>

      {perfSymbol && (
        <TradeInsightsPanel
          open={!!perfSymbol}
          onClose={() => setPerfSymbol(null)}
          initialSymbol={perfSymbol}
          tradeHistory={tradeHistory}
        />
      )}

      <LiquidationModal open={liquidationOpen} onClose={closeLiquidationModal} details={liquidationDetails} />

      <CoolingOffModal
        open={coolingOffModalOpen}
        onClose={() => setCoolingOffModalOpen(false)}
        onConfirm={(durationMs) => {
          coolingOff.activate(durationMs);
          setCoolingOffModalOpen(false);
        }}
      />

      {/* Mode Switch Confirmation Dialog */}
      <Dialog open={modeSwitchDialogOpen} onOpenChange={setModeSwitchDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>⚠️ 合并所有平行时间轴</DialogTitle>
            <DialogDescription>
              隔离模式下每个币种各有一条独立时钟，此刻停在各自不同的时刻。切回同步模式要把它们并成一条时间线，
              跨在不同时刻上的持仓与挂单无法一并搬过去，因此会先结清。此操作不可撤销。
            </DialogDescription>
          </DialogHeader>
          {/* 这段文案曾经写「各币种的独立资金 / 独立沙盒账户将被销毁」——
              而 isolatedBalances 早已改成空对象 + 空操作 setter，资金一直是单一全局池。
              在一个不可撤销的确认框上夸大后果，会让人误以为切换要没收钱。逐条对着
              confirmStopAllAndSwitch 的实际行为重写，并补上「不受影响」那一半。 */}
          <div className="rounded-lg border border-border bg-card/60 p-3 text-xs text-muted-foreground space-y-1">
            <div>• 各币种的独立时钟清空，全部并到一条时间线</div>
            <div>• 所有未平仓位按当前价强制结算——是真平仓，会产生成交记录、盈亏计入余额</div>
            <div>• 所有挂单将被撤销</div>
            <div>• 时间机器停止，回放进度归零</div>
            <div className="pt-1 text-foreground/70">
              不受影响：账户余额、成交与仓位历史、交易战役、复盘记录、信号库
            </div>
          </div>
          <DialogFooter>
            <button
              onClick={() => setModeSwitchDialogOpen(false)}
              className="inline-flex items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-all duration-100 ease-out hover:bg-accent active:scale-[0.97]"
            >
              取消
            </button>
            <button
              onClick={confirmStopAllAndSwitch}
              className="inline-flex items-center justify-center rounded-md bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground transition-all duration-100 ease-out hover:opacity-90 active:scale-[0.97]"
            >
              确认清除并切换
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Index;
