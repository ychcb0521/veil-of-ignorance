import {Dbl5ChartTimeline} from '@/lib/dbl5ChartTimeline';
import {classifiedImpulseReplacesReference} from '@/lib/impulse1115ClassificationDisplay';
import { ACCELERATION_DISPLAY_STEP, ACCELERATION_MINUTE, ACCELERATION_WARMUP_MINUTES, CLEAN_ACCELERATION_1116_ID, CLEAN_ACCELERATION_1116_INDICATOR, CLEAN_ACCELERATION_1116_NAME } from '@/lib/cleanAcceleration1116Chart';
import { IMPULSE_5M_DISPLAY_NAME, IMPULSE_5M_ID } from '@/lib/impulse5mChart';
import {subscribeAti6hMarketData} from '@/lib/ati6hMarketData';
import { mbi2MinutesOf } from '@/lib/mbi2';
import {shareMarketChartLoads} from '@/lib/fish/strengthChartLoader';
import {useStrengthChart} from '@/hooks/useStrengthChart';
import {strengthThrough,marketLines,STRENGTH_CHART,selectedStrengthLines,strengthLines,type StrengthChartConfig} from '@/lib/strengthChart';
import { useCleanAccelerationMinutes, type AccelerationMarketSource } from '@/hooks/useCleanAccelerationMinutes';
import { useFeatureDefinitions } from "@/hooks/useFeatureDefinitions";
import { registerAccountFeatureIndicators } from "@/lib/customIndicators";
import { syncResearchIndicatorConfigs, syncMbi2ChartHours, accountResearchIndicators } from "@/lib/researchIndicators";
/**
 * KlineCharts v9 based candlestick chart with native drawing tools and indicators.
 * Uses applyNewData / updateData / applyMoreData for data feeding.
 */

import React, { useEffect, useLayoutEffect, useRef, useCallback, useMemo, useState, memo } from "react";
import {
  init,
  dispose,
  utils as klinechartsUtils,
  CandleType,
  LineType,
  ActionType,
  DomPosition,
  TooltipShowRule,
  TooltipShowType,
  type Chart,
  type KLineData,
  type CandleTooltipCustomCallbackData,
  type OverlayCreate,
} from "klinecharts";
import { chartAmountFields, type KlineData } from "@/hooks/useBinanceData";
import { ChartReadout, routeOverlayReadout, type ChartReadoutHandle } from "./ChartReadout";
import type { PendingOrder } from "@/types/trading";
import { useTheme } from "@/contexts/ThemeContext";
import { DrawingToolbar } from "./DrawingToolbar";
import { IndicatorMenu } from "./IndicatorMenu";
import type { Dbl5GuardVersion } from '@/lib/dbl5m';
import { BarChart3, ListOrdered, Eye, EyeOff } from "lucide-react";
import { usePersistedState } from "@/hooks/usePersistedState";
import type { TradeRecord } from "@/types/trading";
import {signedSums} from '@/lib/fish/cumulativeStrength';
import { registerCustomIndicators, CUSTOM_INDICATOR_MAP, INDICATOR_COMPANIONS, visibleIndicatorCompanions, customIndicatorPane, indicatorCalcParams } from "@/lib/customIndicators";
import { researchIndicatorForKc, migrateResearchIndicators, invalidateResearchChartData, inheritForwardResearchChartData } from "@/lib/researchIndicators";
import { configureResearchPaneAxis } from "@/lib/researchIndicatorAxes";
import { fitCandleAxisToPrice } from "@/lib/candleAxisFit";
import { usesCampaignReader } from '@/lib/chartHistoryInterval';
import { applyTechnicalHistory } from '@/lib/technicalHistory';
import { isChartAdx, useTechnicalHistory } from '@/hooks/useReplayIndicatorHistory';
import { subscribeResearchHistory } from "@/lib/researchChartHistory";
import { subscribeBtcReference } from "@/lib/btcReference";
import { cacheChartDateFormatter } from "@/lib/chartDateCache";
import { enableChartComputation, subscribeChartComputation } from "@/lib/chartComputeClient";
import { subscribeAvgCalibration } from "@/lib/avgHighlightClient";
import { liveChartCoversSnapshot } from "@/lib/chartReplaySnapshot";
import {
  type AnalysisFloatingLabelCandidate,
} from "@/lib/analysisFloatingLabels";
import {
  ANALYSIS_BAND_LABEL_OVERLAY,
  registerAnalysisBandLabelOverlay,
  type AnalysisBandLabelOverlayData,
} from "@/lib/analysisBandLabelOverlay";
import { klineChartLayoutIsStale } from "@/lib/klineChartLayoutHeal";
import { createChartPaneLayout, synchronizeChartPaneCanvases } from "@/lib/chartPaneLayout";
import {
  installKlineChartPointerInteraction,
  type InteractionController,
} from "@/lib/klineChartInteraction";
import { buildAnalysisOrderPriceBounds } from "@/lib/analysisAutoFitPriceRange";
import {
  ANALYSIS_AUTO_FIT_BOUNDS_INDICATOR,
  registerAnalysisAutoFitBoundsIndicator,
} from "@/lib/analysisAutoFitBoundsIndicator";

// Mapping from our indicator IDs to klinecharts indicator names (built-in + custom)
const KLINE_INDICATOR_MAP: Record<string, string> = CUSTOM_INDICATOR_MAP;

// Keep right-axis prices readable. KlineCharts otherwise folds consecutive
// decimal zeros into notation such as `0.0{3}8`, which resembles corrupted text.
const DECIMAL_FOLD_THRESHOLD = 12;

// IDs that render on the main (candle) pane as overlays
const OVERLAY_INDICATOR_IDS = new Set([
  "MA",
  "EMA",
  "SMA",
  "WMA",
  "BOLL",
  "SAR",
  "DEMA",
  "TEMA",
  "SMMA",
  "HMA",
  "ALMA",
  "LSMA",
  "KAMA",
  "HAMA",
  "MCGD",
  "DMA",
  "TMA",
  "MMA",
  "GMMA",
  "MACHAN",
  "EMA_CROSS",
  "MA_EMA_CROSS",
  "KC",
  "DC",
  "PC",
  "ENV",
  "SEB",
  "ICH",
  "ST",
  "ZIGZAG",
  "CRSI_STOP",
  "PIVOT",
  "W52HL",
  "FRAC",
  "ALLIGATOR",
  "LRC",
  "MEDP",
  "TYPP",
  "AVGP",
  "VWAP",
  "DSP",
  IMPULSE_5M_ID,
  CLEAN_ACCELERATION_1116_ID,
]);

/** 右上角小标签上的名字（默认用指标 id）。 */
const INDICATOR_CHIP_LABEL: Record<string, string> = { TREND_MATURITY:"成熟度 ADX", TREND_CUSUM:"CUSUM", DSP_VA: "DSP·a", DSP_Z: "DSP·az", STATE: "状态 S", STATE2: "状态 S2", SELLER_CONTROL: "DSP·bc", [IMPULSE_5M_ID]: IMPULSE_5M_DISPLAY_NAME, [CLEAN_ACCELERATION_1116_ID]: CLEAN_ACCELERATION_1116_NAME };
/** 只有附属副图、没有主指标的菜单项。 */
const COMPANION_ONLY = new Set(["DSP_VA", "DSP_Z"]);
const COMPANION_KC_NAME: Record<string, string> = Object.fromEntries(
  Object.values(INDICATOR_COMPANIONS).flat().map(c => [c.key, c.kcName]),
);

const MAIN_ADD_MARKER_PATTERN = /^A\d+$/;
const ANALYSIS_ANNOTATION_GROUP_ID = "analysis_annotations";

const isMainAddLabel = (label?: string) => MAIN_ADD_MARKER_PATTERN.test(label?.trim() ?? "");

const strengthenAnalysisColor = (color: string) => {
  const normalized = color.trim();
  if (normalized.toUpperCase() === "#0ECB81") return "#008F5A";
  if (normalized.toUpperCase() === "#2B80FF") return "#005BD6";
  const rgba = normalized.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*[\d.]+\)$/i);
  if (rgba) return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, 0.92)`;
  return color;
};

// Overlay tool name mapping for klinecharts built-in overlays
const OVERLAY_MAP: Record<string, string> = {
  TrendLine: "segment",
  Ray: "rayLine",
  ExtendedLine: "straightLine",
  HorizontalLine: "horizontalStraightLine",
  VerticalLine: "verticalStraightLine",
  ParallelChannel: "parallelStraightLine",
  FibRetracement: "fibonacciLine",
  Rectangle: "rect",
  Circle: "circle",
  Brush: "segment",
  Text: "simpleAnnotation",
  Marker: "simpleTag",
  Measure: "priceLine",
  LongPosition: "priceLine",
  ShortPosition: "priceLine",
  PriceLine: "priceLine",
};

export interface IndicatorConfig {
  strength?:StrengthChartConfig;
  mbi2AutoHours?:boolean;
  type: string;
  period: number;
  featureDefinitionVersion?: number;
  /** Last saved definition period; a seller-response-only formula upgrade preserves chart window overrides. */
  featureWindowPeriod?: number;
  guardVersion?: Dbl5GuardVersion;
  /** 【用户要求】副图均线 avg(·, N) 的时长 N（小时）：BSS、DSP 的 a 副图用；没写 = 24。 */
  avgHours?: number;
  cusumK?: number;
  netReferencePct?: number;
  returnWeight?: number;
  volumeWeight?: number;
  ratioFloor?: number;
  memoryBars?: number;
  smoothBars?: number;
  /** 自制区副图独立可见性：原值与 avg2 默认显示，普通 avg 默认隐藏。 */
  showRaw?: boolean;
  showAverage?: boolean;
  showAverage2?: boolean;
  showPositiveSum?: boolean;
  showNegativeSum?: boolean;
  showPositiveRatio?: boolean;
  /** 【用户要求】动态谢林点的 a / avg_a 副图用 Z 分数版（涨跌先除以过去 24 小时的标准差）；没写 = 否。 */
  zscore?: boolean;
  color?: string;
  enabled: boolean;
}

/** Imperative API exposed to parent for direct chart manipulation (bypasses React). */
export interface ChartImperativeApi {
  updateData: (candle: KLineData) => void;
  refreshIndicators?: () => void;
}

export interface AnalysisChartMarker {
  time: number;
  price: number;
  color: string;
  label?: string;
  shape?: "triangle-up" | "triangle-down" | "circle" | "square";
}

export interface AnalysisPriceLine {
  price: number;
  color: string;
  title?: string;
  dim?: boolean;
}

export interface AnalysisTimeBoundPriceLine extends AnalysisPriceLine {
  startTime: number;
  endTime: number;
  dashed?: boolean;
  endMarker?: "x" | null;
  /** 这条线画的是哪几张委托。带了它，两端吸到同一根 K 线时仍至少画一根 K 线宽（盘面以 Legs 为准）。 */
  orderIds?: string[];
  /** 设了才可点选：点中这条线时把 selectId 回传给 onSelectTimeBoundPriceLine。 */
  selectId?: string;
  /** 被选中：加粗并加一道同色光晕，与外部列表的高亮同步。 */
  selected?: boolean;
}

export interface AnalysisVerticalLine {
  time: number;
  color: string;
  width?: number;
  /** Solid when false, dashed otherwise. Defaults to dashed for backward compat. */
  dashed?: boolean;
  label?: string;
  labelColor?: string;
  /** Keep important campaign anchors visible by clamping them to the rendered data edge. */
  alwaysVisible?: boolean;
}

export interface AnalysisChartAnnotations {
  markers?: AnalysisChartMarker[];
  priceLines?: AnalysisPriceLine[];
  timeBoundPriceLines?: AnalysisTimeBoundPriceLine[];
  verticalLines?: AnalysisVerticalLine[];
}

/** A horizontal price line the user can drag up/down (campaign What-if hedge/TP triggers). */
export interface AnalysisDraggablePriceLine {
  id: string;
  price: number;
  color: string;
  label?: string;
}

/** A vertical time line the user can drag left/right (campaign What-if leg timing). */
export interface AnalysisDraggableVerticalLine {
  id: string;
  time: number;
  color: string;
  width?: number;
  dashed?: boolean;
  label?: string;
  labelColor?: string;
  selected?: boolean;
}

interface Props {
  layoutControls?: React.ReactNode;
  data: KlineData[];
  symbol: string;
  /** Changes when the host switches viewport/layout so native panes can reflow after CSS settles. */
  viewportRevision?: string | number;
  /** Clock that bounds closed 1m data on the 5m acceleration overlay. */
  accelerationClock?: number;
  accelerationSource?: AccelerationMarketSource;
  onLoadOlder?: () => void;
  loadingOlder?: boolean;
  tradeHistory?: TradeRecord[];
  /**
   * 倒叙播放（镜像视图）：内部时间轴用镜像时间（严格递增，图表引擎照常工作），
   * 该函数把镜像时间换算回真实时间，用于坐标轴刻度、十字线与悬浮提示的显示。
   */
  displayTimestampTransform?: ((ts: number) => number) | null;
  rawSymbol?: string;
  pricePrecision?: number;
  quantityPrecision?: number;
  pendingOrders?: PendingOrder[];
  onCancelOrder?: (orderId: string) => void;
  /** Ref assigned with imperative chart API for direct candle pushing. */
  chartApiRef?: React.MutableRefObject<ChartImperativeApi | null>;
  /** Called when crosshair moves over chart — provides Y-axis price */
  onCrosshairPriceChange?: (price: number | null) => void;
  /** When true, clicking on chart picks the crosshair price */
  pickMode?: boolean;
  /** Called when user clicks chart in pick mode */
  onPricePicked?: (price: number) => void;
  /** Use the main chart engine in read-only analysis surfaces such as replay/campaign review. */
  analysisMode?: boolean;
  /** 只读导出用：原生时间轴、视窗与标注都画完（连过两帧）后回调一次，截图才不会截到半成品。 */
  onAnalysisRenderReady?: () => void;
  /** Non-trading overlays rendered by replay and campaign review pages. */
  analysisAnnotations?: AnalysisChartAnnotations;
  /** Optional analysis anchor used to center short replay/campaign windows instead of snapping to the latest candle. */
  analysisFocusTime?: number | null;
  /** Analysis surfaces only: fit the requested initial range, or the entire dataset when no range is supplied. */
  analysisFitAll?: boolean;
  /** Optional initial range fitted by analysisFitAll while retaining data outside it for later zoom-out/panning. */
  analysisVisibleStartTime?: number | null;
  analysisVisibleEndTime?: number | null;
  /** Whether to show the chart engine's latest-price horizontal mark. Campaign review turns this off to keep the extracted board clean. */
  showLastPriceLine?: boolean;
  /** Draggable horizontal price lines (campaign What-if hedge/TP triggers). Drag up/down to change the trigger price. */
  draggablePriceLines?: AnalysisDraggablePriceLine[];
  /** Fired on drag release with the line id and its new price. */
  onDragPriceLine?: (id: string, price: number) => void;
  /** Draggable vertical time lines (campaign What-if leg open/close timing). */
  draggableVerticalLines?: AnalysisDraggableVerticalLine[];
  /** Fired on drag release with the line id and its new timestamp. */
  onDragVerticalLine?: (id: string, time: number) => void;
  /** Fired when a draggable vertical line is selected on the chart. */
  onSelectVerticalLine?: (id: string) => void;
  /** 点击带 selectId 的限时价格线（委托线）时，返回它的 selectId。 */
  onSelectTimeBoundPriceLine?: (id: string) => void;
  /** K 线时间轴的显示时区（IANA 名）。默认 Asia/Shanghai，与主交易页一致；战役页用 UTC。 */
  timezone?: string;
}

// Convert our KlineData to klinecharts KLineData
function toKLineData(d: KlineData): KLineData {
  return {
    timestamp: d.time,
    ...(d.DBL5_prices?{DBL5_prices:d.DBL5_prices}:{}),
    cba2Closed: d.cba2Closed,
    open: d.open,
    high: d.high,
    low: d.low,
    close: d.close,
    volume: d.volume,
    // 金额两列（USDT）：动态谢林点只用金额；没有就不写，指标按缺失处理
    ...(d.ATI6H_tick_size!=null?{ATI6H_tick_size:d.ATI6H_tick_size}:{}),...(d.PRS6H_tick_size!=null?{PRS6H_tick_size:d.PRS6H_tick_size}:{}),
    ...chartAmountFields(d, 1, true),
  };
}

// Dark theme styles
const DARK_STYLES = {
  grid: {
    show: false,
    horizontal: { show: false, color: "#2B3139" },
    vertical: { show: false, color: "#2B3139" },
  },
  candle: {
    type: CandleType.CandleSolid,
    bar: {
      upColor: "#0ECB81",
      downColor: "#F6465D",
      upBorderColor: "#0ECB81",
      downBorderColor: "#F6465D",
      upWickColor: "#0ECB81",
      downWickColor: "#F6465D",
    },
    priceMark: {
      show: true,
      last: {
        show: true,
        upColor: "#0ECB81",
        downColor: "#F6465D",
        line: { show: true, style: LineType.Dashed, dashedValue: [4, 4] },
      },
    },
    tooltip: {
      showRule: TooltipShowRule.FollowCross,
      showType: TooltipShowType.Standard,
    },
  },
  xAxis: { show: true, tickText: { color: "#848E9C" } },
  yAxis: { show: true, tickText: { color: "#848E9C" } },
  crosshair: {
    show: true,
    horizontal: {
      show: true,
      line: { show: true, color: "#F0B90B33", style: LineType.Dashed },
      text: { show: true, color: "#FFFFFF", borderColor: "#F0B90B", backgroundColor: "#363A45" },
    },
    vertical: {
      show: true,
      line: { show: true, color: "#F0B90B33", style: LineType.Dashed },
      text: { show: true, color: "#FFFFFF", borderColor: "#F0B90B", backgroundColor: "#363A45" },
    },
  },
  indicator: {
    lastValueMark: {
      show: true,
      text: {
        show: true,
        color: "#FFFFFF",
        borderColor: "inherit",
        borderRadius: 2,
        size: 10,
        paddingLeft: 4,
        paddingRight: 4,
        paddingTop: 2,
        paddingBottom: 2,
      },
    },
    tooltip: {
      showRule: TooltipShowRule.FollowCross,
      showType: TooltipShowType.Standard,
    },
  },
  separator: { size: 4, color: "#0B0E11", fill: true, activeBackgroundColor: "rgba(132, 142, 156, 0.20)" },
};

// Light theme styles
const LIGHT_STYLES = {
  grid: {
    show: false,
    horizontal: { show: false, color: "#EAECEF" },
    vertical: { show: false, color: "#EAECEF" },
  },
  candle: {
    type: CandleType.CandleSolid,
    bar: {
      upColor: "#0ECB81",
      downColor: "#F6465D",
      upBorderColor: "#0ECB81",
      downBorderColor: "#F6465D",
      upWickColor: "#0ECB81",
      downWickColor: "#F6465D",
    },
    priceMark: {
      show: true,
      last: {
        show: true,
        upColor: "#0ECB81",
        downColor: "#F6465D",
        line: { show: true, style: LineType.Dashed, dashedValue: [4, 4] },
      },
    },
    tooltip: {
      showRule: TooltipShowRule.FollowCross,
      showType: TooltipShowType.Standard,
    },
  },
  xAxis: { show: true, tickText: { color: "#474D57" } },
  yAxis: { show: true, tickText: { color: "#474D57" } },
  crosshair: {
    show: true,
    horizontal: {
      show: true,
      line: { show: true, color: "#B7BDC6", style: LineType.Dashed },
      text: { show: true, color: "#1E2329", borderColor: "#B7BDC6", backgroundColor: "#F0F1F2" },
    },
    vertical: {
      show: true,
      line: { show: true, color: "#B7BDC6", style: LineType.Dashed },
      text: { show: true, color: "#1E2329", borderColor: "#B7BDC6", backgroundColor: "#F0F1F2" },
    },
  },
  indicator: {
    lastValueMark: {
      show: true,
      text: {
        show: true,
        color: "#1E2329",
        borderColor: "inherit",
        borderRadius: 2,
        size: 10,
        paddingLeft: 4,
        paddingRight: 4,
        paddingTop: 2,
        paddingBottom: 2,
      },
    },
    tooltip: {
      showRule: TooltipShowRule.FollowCross,
      showType: TooltipShowType.Standard,
    },
  },
  separator: { size: 4, color: "#EBEBEB", fill: true, activeBackgroundColor: "rgba(132, 142, 156, 0.16)" },
};

function chartStylesForMode(theme: string | undefined, showLastPriceLine: boolean) {
  const baseStyle = theme === "light" ? LIGHT_STYLES : DARK_STYLES;
  return {
    ...baseStyle,
    candle: {
      ...baseStyle.candle,
      priceMark: {
        ...baseStyle.candle.priceMark,
        last: {
          ...baseStyle.candle.priceMark.last,
          show: showLastPriceLine,
          line: {
            ...baseStyle.candle.priceMark.last.line,
            show: showLastPriceLine,
          },
        },
      },
    },
  };
}

/**
 * Cheap, order-sensitive signature of a candle time axis. An integer FNV-1a
 * rolling hash over every timestamp detects any inserted / removed / shifted
 * candle (middle corrections included) without allocating a large array or a
 * ~180KB comma-joined string. This matters because the analysis-overlay effect
 * compares the prop axis against KlineCharts' async-committed native axis and
 * can retry up to 120× while a large legacy snapshot commits — building join
 * strings there cost ~4ms each at 15k candles (~1s of jank per historical
 * campaign); the hash keeps each pass sub-millisecond so historical charts are
 * as smooth as the newest ones.
 */
export function hashTimeAxis(count: number, timeAt: (index: number) => number): string {
  let hash = 2166136261 >>> 0;
  for (let index = 0; index < count; index += 1) {
    const time = timeAt(index);
    hash = (hash ^ (time & 0xffffffff)) >>> 0;
    hash = Math.imul(hash, 16777619) >>> 0;
    const high = Math.floor(time / 0x100000000);
    hash = (hash ^ high) >>> 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `${count}:${hash}`;
}

function CandlestickChartComponent({
  layoutControls,
  data,
  symbol,
  viewportRevision,
  accelerationClock,
  accelerationSource,
  onLoadOlder,
  loadingOlder,
  tradeHistory,
  displayTimestampTransform = null,
  rawSymbol,
  pricePrecision = 2,
  quantityPrecision = 3,
  pendingOrders,
  onCancelOrder,
  chartApiRef,
  onCrosshairPriceChange,
  pickMode,
  onPricePicked,
  analysisMode = false,
  onAnalysisRenderReady,
  analysisAnnotations,
  analysisFocusTime = null,
  analysisFitAll = false,
  analysisVisibleStartTime = null,
  analysisVisibleEndTime = null,
  showLastPriceLine = true,
  draggablePriceLines,
  onDragPriceLine,
  draggableVerticalLines,
  onDragVerticalLine,
  onSelectVerticalLine,
  onSelectTimeBoundPriceLine,
  timezone = "Asia/Shanghai",
}: Props) {
  const expectsAnalysisRenderRef = useRef(Boolean(analysisMode && onAnalysisRenderReady));
  expectsAnalysisRenderRef.current = Boolean(analysisMode && onAnalysisRenderReady);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const dbl5TimelineRef=useRef(new Dbl5ChartTimeline());
  const prevDataLenRef = useRef(0);
  const prevOldestRef = useRef<number>(0);
  const prevNewestRef = useRef<number>(0);
  const prevLastSigRef = useRef("");
  const prevTimeAxisSigRef = useRef("");
  const prevSymbolRef = useRef<string>(symbol);
  const liveUpdateQueueRef = useRef<KLineData[]>([]);
  const liveUpdateInFlightRef = useRef(false);
  const computationRefreshTimerRef = useRef<number | null>(null);
  const liveUpdateGenerationRef = useRef(0);
  const analysisOverlayIdsRef = useRef<string[]>([]);
  const dragOverlayIdsRef = useRef<string[]>([]);
  const analysisAutoFitIndicatorPaneRef = useRef<string | null>(null);
  const analysisAutoFitIndicatorSignatureRef = useRef<string | null>(null);
  const onDragPriceLineRef = useRef(onDragPriceLine);
  onDragPriceLineRef.current = onDragPriceLine;
  const onDragVerticalLineRef = useRef(onDragVerticalLine);
  onDragVerticalLineRef.current = onDragVerticalLine;
  const onSelectVerticalLineRef = useRef(onSelectVerticalLine);
  onSelectVerticalLineRef.current = onSelectVerticalLine;
  // 走 ref：选中态变化不必因为回调身份变了而重建整层标注。
  const onSelectTimeBoundPriceLineRef = useRef(onSelectTimeBoundPriceLine);
  onSelectTimeBoundPriceLineRef.current = onSelectTimeBoundPriceLine;
  const analysisOverlayRunRef = useRef(0);
  const pointerInteractionRef = useRef<InteractionController | null>(null);
  const viewportReflowFrameRef = useRef<number | null>(null);
  const viewportPostResizeFrameRef = useRef<number | null>(null);
  const viewportPrimeFrameRef = useRef<number | null>(null);
  const viewportReflowForceRef = useRef(false);
  const lastViewportSizeRef = useRef({ width: 0, height: 0 });
  const analysisCommitFinalizerRef = useRef<() => boolean>(() => false);
  const analysisLifecycleRef = useRef({
    requestedAxisSignature: "",
    requestedSnapshotKey: "",
    scheduledSnapshotKey: "",
    settledSnapshotKey: "",
    needsViewport: false,
    finalizeFrame: null as number | null,
    primeFrame: null as number | null,
  });

  const [savedIndicators, setIndicators] = usePersistedState<IndicatorConfig[]>("indicators", []);
  const featureDefinitions = useFeatureDefinitions();
  const mbi2ChartMinutes=mbi2MinutesOf(data.slice(-65).map(b=>b.time));
  const indicators = useMemo(() => syncMbi2ChartHours(syncResearchIndicatorConfigs(migrateResearchIndicators(savedIndicators), featureDefinitions),featureDefinitions,mbi2ChartMinutes), [savedIndicators, featureDefinitions,mbi2ChartMinutes]);
  const technicalIndicators = useMemo(() => {
    const independent = new Set(accountResearchIndicators(featureDefinitions).map(item=>item.id));
    independent.add(CLEAN_ACCELERATION_1116_ID);
    independent.add(STRENGTH_CHART);
    independent.add('TREND_MATURITY');
    for(const line of marketLines)independent.add(line.id);
    return indicators.filter(item=>item.enabled && !independent.has(item.type));
  }, [indicators, featureDefinitions]);
  const technicalHistory = useTechnicalHistory(displayTimestampTransform || data.length < 2 ? '' : rawSymbol ?? symbol,
    data[0]?.time ?? 0, mbi2ChartMinutes*60000, technicalIndicators, accelerationSource);
  const maturityEnabled=indicators.some(i=>i.enabled&&i.type==='TREND_MATURITY');
  const maturityActive=maturityEnabled&&mbi2ChartMinutes===5&&!displayTimestampTransform&&data.length>=2;
  const maturityHistory=useTechnicalHistory(maturityActive?(rawSymbol??symbol):'',data[0]?.time??0,
    mbi2ChartMinutes*60000,[],accelerationSource,true);
  const fiveMinuteAcceleration = mbi2ChartMinutes===5 && !displayTimestampTransform
    && indicators.some(item=>item.type===CLEAN_ACCELERATION_1116_ID && item.enabled);
  const lastSampleCandle = data.at(-1);
  const chartEnd = (lastSampleCandle?.time??0) + ACCELERATION_DISPLAY_STEP;
  const clock = accelerationClock ?? (lastSampleCandle?.cba2Closed===false ? lastSampleCandle.time : chartEnd);
  const strengthIndicator=indicators.find(i=>i.enabled&&i.type===STRENGTH_CHART);
  const chartStep=mbi2ChartMinutes*60000;
  const strengthEnd=(lastSampleCandle?.time??0)+chartStep;
  const strengthClock=accelerationClock??(lastSampleCandle?.cba2Closed===false?lastSampleCandle.time:strengthEnd);
  const chartArgs=[displayTimestampTransform||data.length<2?'':rawSymbol??symbol,data[0]?.time??0,
    Math.floor(Math.min(strengthClock,strengthEnd,Date.now())/60000)*60000,chartStep,accelerationSource] as const;
  const strengthChart=useStrengthChart(strengthIndicator?(strengthIndicator.strength??{}):undefined,
    chartArgs[0],chartArgs[1],strengthThrough(lastSampleCandle,chartStep,accelerationClock,analysisFitAll),chartStep,accelerationSource);
  const marketConfig=(marketId:string)=>{
    const saved=indicators.find(i=>i.enabled&&i.type===marketId);
    return saved?{...saved.strength,marketId}:undefined;
  };
  const sharedMarket=useMemo(()=>shareMarketChartLoads(),[]);
  const broadChart=useStrengthChart(marketConfig(marketLines[0].id),...chartArgs,sharedMarket);
  const relativeChart=useStrengthChart(marketConfig(marketLines[1].id),...chartArgs,sharedMarket);
  const marketCharts=[broadChart,relativeChart];
  const accelerationThrough = Math.floor(Math.min(clock,chartEnd,Date.now())/ACCELERATION_MINUTE)*ACCELERATION_MINUTE;
  const accelerationFrom = Math.max(0,(data[0]?.time??0)-ACCELERATION_WARMUP_MINUTES*ACCELERATION_MINUTE);
  const accelerationInput = useCleanAccelerationMinutes(
    fiveMinuteAcceleration&&data.length ? rawSymbol??symbol : '',
    accelerationFrom,accelerationThrough,timezone,accelerationSource,
  );
  const accelerationInputRef = useRef(accelerationInput);
  accelerationInputRef.current = accelerationInput;
  useEffect(() => {
    registerAccountFeatureIndicators(featureDefinitions);
    Object.assign(COMPANION_KC_NAME, Object.fromEntries(Object.values(INDICATOR_COMPANIONS).flat().map(c => [c.key, c.kcName])));
  }, [featureDefinitions]);
  useEffect(() => { if (JSON.stringify(indicators) !== JSON.stringify(savedIndicators)) setIndicators(indicators); }, [indicators, savedIndicators, setIndicators]);
  const readoutRef = useRef<ChartReadoutHandle>(null);
  const [readoutOpen, setReadoutOpen] = useState(false);
  const readoutOpenRef = useRef(false);
  const toggleReadout = () => {
    readoutOpenRef.current = !readoutOpenRef.current;
    setReadoutOpen(readoutOpenRef.current);
  };
  const [showIndicatorPanel, setShowIndicatorPanel] = useState(false);
  const [showOrderLines, setShowOrderLines] = usePersistedState("show_order_lines", true);
  const [showTradeMarkers, setShowTradeMarkers] = usePersistedState("show_trade_markers", false);
  const [drawingsVisible, setDrawingsVisible] = useState(true);
  const [activeDrawingTool, setActiveDrawingTool] = useState<string | null>(null);
  const { theme } = useTheme();
  const [analysisDataReadyRevision, setAnalysisDataReadyRevision] = useState(0);
  const crosshairPriceRef = useRef<number | null>(null);
  // init 只执行一次；坐标轴/悬浮提示的时间换算函数经 ref 保持最新。
  const displayTimestampTransformRef = useRef(displayTimestampTransform);
  displayTimestampTransformRef.current = displayTimestampTransform;
  const onCrosshairPriceChangeRef = useRef(onCrosshairPriceChange);
  onCrosshairPriceChangeRef.current = onCrosshairPriceChange;
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const pricePrecisionRef = useRef(pricePrecision);
  pricePrecisionRef.current = pricePrecision;

  const activeIndicatorPanes = useRef<Map<string, string | null>>(new Map());
  const paneLayoutRef = useRef(createChartPaneLayout());

  const scheduleViewportReflow = useCallback((force = false) => {
    viewportReflowForceRef.current = viewportReflowForceRef.current || force;
    if (
      viewportReflowFrameRef.current != null
      || viewportPostResizeFrameRef.current != null
    ) return;

    let measuredWidth = 0;
    let measuredHeight = 0;
    let stableFrameCount = 0;
    let emptyFrameCount = 0;
    const maxEmptyFrameCount = 8;

    const readViewportSize = (host: HTMLDivElement) => {
      const bounds = host.getBoundingClientRect();
      return {
        width: Math.round(bounds.width || host.clientWidth || 0),
        height: Math.round(bounds.height || host.clientHeight || 0),
      };
    };

    const settleViewport = () => {
      viewportReflowFrameRef.current = null;
      const chart = chartRef.current;
      const host = containerRef.current;
      if (!chart || !host) return;

      const { width, height } = readViewportSize(host);
      if (width <= 0 || height <= 0) {
        emptyFrameCount += 1;
        if (emptyFrameCount <= maxEmptyFrameCount) {
          viewportReflowFrameRef.current = window.requestAnimationFrame(settleViewport);
        }
        return;
      }
      emptyFrameCount = 0;

      if (measuredWidth === width && measuredHeight === height) {
        stableFrameCount += 1;
      } else {
        measuredWidth = width;
        measuredHeight = height;
        stableFrameCount = 0;
      }

      // Fullscreen CSS, browser fullscreen and split-pane transitions may
      // publish an intermediate width first. Wait until the host reports the
      // same geometry in two consecutive paints before resizing native panes.
      if (stableFrameCount < 1) {
        viewportReflowFrameRef.current = window.requestAnimationFrame(settleViewport);
        return;
      }

      const previous = lastViewportSizeRef.current;
      const shouldResize = viewportReflowForceRef.current
        || previous.width !== width
        || previous.height !== height;
      viewportReflowForceRef.current = false;
      if (!shouldResize) return;
      lastViewportSizeRef.current = { width, height };

      paneLayoutRef.current.apply(chart, height, activeIndicatorPanes.current.values());
      chart.resize();
      pointerInteractionRef.current?.invalidate();

      // KLineCharts computes the candle pane and the right price axis in
      // separate native layout passes. Recheck after the first paint and
      // resize once more so both canvases use the same final host geometry.
      viewportPostResizeFrameRef.current = window.requestAnimationFrame(() => {
        viewportPostResizeFrameRef.current = null;
        if (chartRef.current !== chart) return;
        const currentHost = containerRef.current;
        if (!currentHost) return;

        const finalSize = readViewportSize(currentHost);
        if (
          viewportReflowForceRef.current
          || finalSize.width <= 0
          || finalSize.height <= 0
          || finalSize.width !== width
          || finalSize.height !== height
        ) {
          measuredWidth = finalSize.width;
          measuredHeight = finalSize.height;
          stableFrameCount = 0;
          viewportReflowForceRef.current = true;
          viewportReflowFrameRef.current = window.requestAnimationFrame(settleViewport);
          return;
        }

        chart.resize();
        pointerInteractionRef.current?.invalidate();

        if (viewportPrimeFrameRef.current != null) {
          window.cancelAnimationFrame(viewportPrimeFrameRef.current);
        }
        viewportPrimeFrameRef.current = window.requestAnimationFrame(() => {
          viewportPrimeFrameRef.current = null;
          if (chartRef.current !== chart) return;
          synchronizeChartPaneCanvases(chart);
          pointerInteractionRef.current?.prime();
        });
      });
    };

    viewportReflowFrameRef.current = window.requestAnimationFrame(settleViewport);
  }, []);

  const hasAnalysisVisibleRange = typeof analysisVisibleStartTime === "number"
    && Number.isFinite(analysisVisibleStartTime)
    && typeof analysisVisibleEndTime === "number"
    && Number.isFinite(analysisVisibleEndTime)
    && analysisVisibleEndTime > analysisVisibleStartTime;
  const analysisVisibleCandleCount = useMemo(
    () => (
      hasAnalysisVisibleRange
        ? data.reduce((count, item) => (
            item.time >= analysisVisibleStartTime && item.time <= analysisVisibleEndTime
              ? count + 1
              : count
          ), 0)
        : data.length
    ),
    [
      analysisVisibleEndTime,
      analysisVisibleStartTime,
      data,
      hasAnalysisVisibleRange,
    ],
  );
  const analysisAutoFitOrderBounds = useMemo(
    () => (
      analysisMode && analysisFitAll
        ? buildAnalysisOrderPriceBounds({
            lines: analysisAnnotations?.timeBoundPriceLines,
            visibleStartTime: analysisVisibleStartTime,
            visibleEndTime: analysisVisibleEndTime,
          })
        : null
    ),
    [
      analysisAnnotations?.timeBoundPriceLines,
      analysisFitAll,
      analysisMode,
      analysisVisibleEndTime,
      analysisVisibleStartTime,
    ],
  );

  // Prop-axis signature is stable across the async-commit retry loop (data is
  // unchanged while the native index catches up), so memoize it once instead of
  // rehashing every retry.
  const propTimeAxisSignature = useMemo(
    () => hashTimeAxis(data.length, index => data[index].time),
    [data],
  );

  const centerAnalysisWindow = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || typeof analysisFocusTime !== "number" || !Number.isFinite(analysisFocusTime)) return false;

    chart.scrollToTimestamp(analysisFocusTime, 0);

    const size = chart.getSize();
    const chartWidth = size?.width ?? 0;
    const dataWidth = data.length * chart.getBarSpace();
    const centeredRightOffset = (chartWidth - dataWidth) / 2;
    if (Number.isFinite(centeredRightOffset) && centeredRightOffset > 0) {
      chart.setOffsetRightDistance(centeredRightOffset);
    }
    return true;
  }, [analysisFocusTime, data.length]);

  // Campaign review fits the requested range inside an overscanned active
  // snapshot. Larger presets swap in wider slices from the prefetched context.
  const fitAnalysisWindow = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return false;
    const size = chart.getSize("candle_pane", DomPosition.Main) ?? chart.getSize();
    const chartWidth = size?.width ?? 0;
    if (chartWidth <= 0 || data.length === 0) return false;

    const fittedCount = analysisVisibleCandleCount > 0 ? analysisVisibleCandleCount : data.length;
    // Bar space that makes the initial range span the viewport (klinecharts clamps to [1, 50]).
    const target = chartWidth / fittedCount;
    const barSpace = Number.isFinite(target) && target > 0 ? Math.min(Math.max(target, 1), 50) : 50;
    chart.setBarSpace(barSpace);

    if (hasAnalysisVisibleRange) {
      chart.setOffsetRightDistance(0);
      const visibleCenterTime = (analysisVisibleStartTime + analysisVisibleEndTime) / 2;
      chart.scrollToTimestamp(visibleCenterTime, 0);

      // KlineCharts aligns scrollToTimestamp with the right edge. Correct that native
      // position in pixels so the campaign (the middle third of the default window)
      // sits at the exact center while candles and annotations keep one time scale.
      const centerPixel = chart.convertToPixel(
        { timestamp: visibleCenterTime },
        { paneId: "candle_pane" },
      );
      const centerX = Array.isArray(centerPixel) ? centerPixel[0]?.x : centerPixel?.x;
      if (typeof centerX === "number" && Number.isFinite(centerX)) {
        const centerCorrection = chartWidth / 2 - centerX;
        if (Math.abs(centerCorrection) > 0.5) {
          chart.scrollByDistance(centerCorrection, 0);
        }
      }
      return true;
    }

    // No explicit range: retain the previous fit-all behavior.
    const dataWidth = data.length * chart.getBarSpace();
    const rightOffset = dataWidth < chartWidth ? (chartWidth - dataWidth) / 2 : 0;
    chart.setOffsetRightDistance(rightOffset);
    return true;
  }, [
    analysisVisibleCandleCount,
    analysisVisibleEndTime,
    analysisVisibleStartTime,
    data.length,
    hasAnalysisVisibleRange,
  ]);

  const applyAnalysisViewport = useCallback(
    () => (analysisFitAll ? fitAnalysisWindow() : centerAnalysisWindow()),
    [analysisFitAll, fitAnalysisWindow, centerAnalysisWindow],
  );

  /**
   * Complete an analysis snapshot only after KlineCharts exposes the exact
   * native time axis requested by React. This is the single lifecycle owner for
   * viewport fitting, annotation revision and pointer re-activation.
   */
  const finalizeAnalysisSnapshot = useCallback(() => {
    const chart = chartRef.current;
    const host = containerRef.current;
    const lifecycle = analysisLifecycleRef.current;
    if (!analysisMode || !chart || !host || !lifecycle.requestedSnapshotKey) return false;

    const nativeData = chart.getDataList();
    const nativeAxisSignature = hashTimeAxis(
      nativeData.length,
      index => nativeData[index].timestamp as number,
    );
    if (nativeAxisSignature !== lifecycle.requestedAxisSignature) return false;

    const snapshotKey = lifecycle.requestedSnapshotKey;
    if (lifecycle.scheduledSnapshotKey === snapshotKey) return true;
    if (lifecycle.settledSnapshotKey === snapshotKey && !lifecycle.needsViewport) return true;

    if (lifecycle.finalizeFrame != null) window.cancelAnimationFrame(lifecycle.finalizeFrame);
    if (lifecycle.primeFrame != null) window.cancelAnimationFrame(lifecycle.primeFrame);
    lifecycle.scheduledSnapshotKey = snapshotKey;
    pointerInteractionRef.current?.invalidate();

    lifecycle.finalizeFrame = window.requestAnimationFrame(() => {
      lifecycle.finalizeFrame = null;
      if (
        chartRef.current !== chart
        || analysisLifecycleRef.current.requestedSnapshotKey !== snapshotKey
      ) return;

      chart.resize();
      if (lifecycle.needsViewport) {
        if (!applyAnalysisViewport()) chart.scrollToRealTime();
        lifecycle.needsViewport = false;
      }
      chart.scrollByDistance(0, 0);
      lifecycle.settledSnapshotKey = snapshotKey;
      lifecycle.scheduledSnapshotKey = "";

      // React rebuilds the timestamp-bound native overlays from this revision.
      setAnalysisDataReadyRevision(revision => revision + 1);

      // Wait one more paint so overlays, pane bounds and hit-test canvases all
      // share the final geometry before restoring first-hover interaction.
      lifecycle.primeFrame = window.requestAnimationFrame(() => {
        lifecycle.primeFrame = null;
        if (
          chartRef.current !== chart
          || analysisLifecycleRef.current.requestedSnapshotKey !== snapshotKey
        ) return;
        pointerInteractionRef.current?.invalidate();
        pointerInteractionRef.current?.prime();
      });
    });
    return true;
  }, [analysisMode, applyAnalysisViewport]);
  analysisCommitFinalizerRef.current = finalizeAnalysisSnapshot;

  // ============================================================
  // Clear overlays on symbol change to prevent cross-symbol pollution
  // ============================================================
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (prevSymbolRef.current !== symbol) {
      if (computationRefreshTimerRef.current != null) { window.clearTimeout(computationRefreshTimerRef.current); computationRefreshTimerRef.current = null; }
      liveUpdateGenerationRef.current += 1;
      liveUpdateQueueRef.current = [];
      liveUpdateInFlightRef.current = false;
      // Wipe all user-drawn overlays from the canvas
      chart.removeOverlay();
      // Reset data tracking refs so applyNewData fires cleanly for the new symbol
      prevDataLenRef.current = 0;
      prevOldestRef.current = 0;
      prevNewestRef.current = 0;
      prevLastSigRef.current = "";
      prevTimeAxisSigRef.current = "";
      prevSymbolRef.current = symbol;
      const lifecycle = analysisLifecycleRef.current;
      lifecycle.requestedAxisSignature = "";
      lifecycle.requestedSnapshotKey = "";
      lifecycle.scheduledSnapshotKey = "";
      lifecycle.settledSnapshotKey = "";
      lifecycle.needsViewport = false;
      pointerInteractionRef.current?.invalidate();
    }
  }, [symbol]);

  // ============================================================
  // Chart creation (once)
  // ============================================================
  useEffect(() => {
    if (!containerRef.current) return;

    // Register custom indicators before chart init to ensure klinecharts knows them
    registerCustomIndicators();
    registerAnalysisBandLabelOverlay();
    registerAnalysisAutoFitBoundsIndicator();

    const formatChartDate = cacheChartDateFormatter(klinechartsUtils.formatDate);
    const chart = init(containerRef.current, {
      styles: chartStylesForMode(theme, showLastPriceLine),
      timezone,
      decimalFoldThreshold: DECIMAL_FOLD_THRESHOLD,
      customApi: {
        // 倒叙播放（镜像视图）：坐标轴/十字线显示前把镜像时间换回真实时间。
        // init 只执行一次，经 ref 读取当前换算函数；正序时为 null，原样直通。
        formatDate: (dateTimeFormat, timestamp, format) => {
          const transform = displayTimestampTransformRef.current;
          return formatChartDate(dateTimeFormat, transform ? transform(timestamp) : timestamp, format);
        },
      },
    });

    if (!chart) {
      // 导出场景直接抛给错误边界，当场记为失败，不必干等超时；普通交互图表仍走原来的静默兜底。
      if (expectsAnalysisRenderRef.current) throw new Error('K 线绘图引擎初始化失败');
      return;
    }

    chartRef.current = chart;
    // 主图价格轴只按 K 线自适应：远离价格的指标线（防守线、固定上轨等）不再把 K 线压扁。
    fitCandleAxisToPrice(chart);

    // KlineCharts v9 attaches pointer listeners lazily. Synchronize its pane
    // bounds before the first real hit and repair the stationary-pointer case.
    const pointerInteraction = installKlineChartPointerInteraction(
      containerRef.current,
      () => {
        if (chartRef.current !== chart) return;
        chart.resize();
        chart.scrollByDistance(0, 0);
      },
    );
    pointerInteractionRef.current = pointerInteraction;
    pointerInteraction.prime();
    const interactionFrame = window.requestAnimationFrame(() => {
      if (chartRef.current !== chart || !containerRef.current) return;
      chart.resize();
      pointerInteraction.prime();
    });

    // KLineCharts recalculates indicators asynchronously after updateData. At
    // high replay speeds, concurrent calls can therefore finish out of order
    // and leave the right-axis last-price mark on an older candle. Serialize
    // different timestamps and coalesce repeated updates of the active candle.
    let formingUpdateTimer: number | null = null;
    if (chartApiRef) {
      const formingUpdateMs = 50;
      let refreshRequested = false, lastLiveUpdateAt = -Infinity;
      let lastFormingTimestamp: number | undefined;
      let lastFormingUpdateAt = -Infinity;
      const drainLiveUpdates = () => {
        if (chartRef.current !== chart || liveUpdateInFlightRef.current) return;
        const queue = liveUpdateQueueRef.current;
        const pending = queue[0];
        const wait = formingUpdateMs - (performance.now() - lastFormingUpdateAt);
        if (queue.length === 1 && pending.cba2Closed === false && pending.timestamp === lastFormingTimestamp && wait > 0) {
          // Intermediate paints can wait. The latest partial still reaches the chart after a pause.
          if (formingUpdateTimer == null) formingUpdateTimer = window.setTimeout(() => {
            formingUpdateTimer = null;
            drainLiveUpdates();
          }, wait);
          return;
        }
        if (formingUpdateTimer != null) {
          window.clearTimeout(formingUpdateTimer);
          formingUpdateTimer = null;
        }
        let nextCandle = queue.shift();
        const refreshOnly = !nextCandle;
        if (nextCandle) {
          refreshRequested = false;
          if (computationRefreshTimerRef.current != null) { window.clearTimeout(computationRefreshTimerRef.current); computationRefreshTimerRef.current = null; }
        }
        if (!nextCandle && refreshRequested) { refreshRequested = false; nextCandle = chart.getDataList().at(-1); }
        if (!nextCandle) return;
        if (!refreshOnly && nextCandle.cba2Closed === false) {
          lastFormingTimestamp = nextCandle.timestamp;
          lastFormingUpdateAt = performance.now();
        }

        liveUpdateInFlightRef.current = true;
        const generation = liveUpdateGenerationRef.current;
        if (!refreshOnly) invalidateResearchChartData(chart.getDataList(), Math.max(0, chart.getDataList().length - 1));
        if (!analysisMode) enableChartComputation(chart.getDataList());
        chart.updateData(nextCandle, () => {
          if (
            chartRef.current !== chart
            || generation !== liveUpdateGenerationRef.current
          ) return;
          liveUpdateInFlightRef.current = false;
          drainLiveUpdates();
        });
      };

      chartApiRef.current = {
        refreshIndicators: () => {
          refreshRequested = true;
          const wait = 100 - (performance.now() - lastLiveUpdateAt);
          // The next replay tick already reads completed worker results. Avoid a second viewport layout.
          if (wait > 0) {
            if (computationRefreshTimerRef.current == null) computationRefreshTimerRef.current = window.setTimeout(() => {
              computationRefreshTimerRef.current = null;
              if (refreshRequested) drainLiveUpdates();
            }, wait);
          } else drainLiveUpdates();
        },
        updateData: (candle: KLineData) => {
          lastLiveUpdateAt = performance.now();
          const queue = liveUpdateQueueRef.current;
          const lastPending = queue[queue.length - 1];
          if (lastPending?.timestamp === candle.timestamp) {
            queue[queue.length - 1] = candle;
          } else {
            queue.push(candle);
          }
          drainLiveUpdates();
        },
      };
    }

    // ResizeObserver for responsive container sizing
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          scheduleViewportReflow();
        }
      }
    });
    ro.observe(containerRef.current);

    // 【用户反馈】个别战役盘面：鼠标在主图上、十字线却画在下方副图里，缩放失效；盘面尺寸一变就好。
    // 即 KlineCharts 内部的窗格布局过时了。指针进入 / 按下盘面时核对一次，对不上就让图表重新量（见 klineChartLayoutHeal）。
    const layoutHost = containerRef.current;
    const healStaleLayout = () => {
      if (chartRef.current !== chart) return;
      if (!klineChartLayoutIsStale(chart)) return;
      chart.resize();
      pointerInteractionRef.current?.invalidate();
    };
    layoutHost.addEventListener("pointerenter", healStaleLayout);
    layoutHost.addEventListener("pointerdown", healStaleLayout, true);

    // Subscribe to crosshair for price sync — use pixel-to-value conversion, NOT kline data
    const crosshairCb = (data: any) => {
      const priceChangeHandler = onCrosshairPriceChangeRef.current;
      // Read-only replay/campaign charts do not consume the crosshair price.
      // Avoid a convertFromPixel pass on every mousemove; this is especially
      // costly while KlineCharts holds a large historical index.
      if (!priceChangeHandler && !pickModeRef.current) return;
      try {
        // Only process when mouse is over the main candle pane
        const paneId = data?.paneId;
        if (paneId && paneId !== "candle_pane") {
          // Mouse is over a sub-pane (Volume, MACD etc.) — ignore
          crosshairPriceRef.current = null;
          priceChangeHandler?.(null);
          return;
        }

        // Use convertFromPixel to get precise Y-axis price from pixel coordinate
        if (chart && typeof data?.y === "number") {
          const converted = chart.convertFromPixel([{ y: data.y }], { paneId: "candle_pane" }) as any;
          const result = Array.isArray(converted) ? converted[0] : converted;
          if (result && typeof result.value === "number" && isFinite(result.value)) {
            const rawPrice = result.value;
            // Format to symbol's tick size precision
            const formatted = parseFloat(rawPrice.toFixed(pricePrecisionRef.current));
            crosshairPriceRef.current = formatted;
            priceChangeHandler?.(formatted);
            return;
          }
        }
      } catch {
        // convertFromPixel may not be available in all versions — fallback silently
      }
      crosshairPriceRef.current = null;
      priceChangeHandler?.(null);
    };
    chart.subscribeAction("onCrosshairChange" as any, crosshairCb);
    const dataReadyCb = () => analysisCommitFinalizerRef.current();
    chart.subscribeAction(ActionType.OnDataReady, dataReadyCb);
    let paneDragFrame: number | null = null;
    const paneDragCb = () => {
      paneLayoutRef.current.remember(chart, activeIndicatorPanes.current.values());
      if (paneDragFrame != null) window.cancelAnimationFrame(paneDragFrame);
      paneDragFrame = window.requestAnimationFrame(() => {
        paneDragFrame = window.requestAnimationFrame(() => {
          paneDragFrame = null;
          if (chartRef.current === chart) synchronizeChartPaneCanvases(chart);
        });
      });
    };
    chart.subscribeAction(ActionType.OnPaneDrag, paneDragCb);
    const analysisLifecycle = analysisLifecycleRef.current;

    return () => {
      if (paneDragFrame != null) window.cancelAnimationFrame(paneDragFrame);
      window.cancelAnimationFrame(interactionFrame);
      if (viewportReflowFrameRef.current != null) {
        window.cancelAnimationFrame(viewportReflowFrameRef.current);
        viewportReflowFrameRef.current = null;
      }
      if (viewportPostResizeFrameRef.current != null) {
        window.cancelAnimationFrame(viewportPostResizeFrameRef.current);
        viewportPostResizeFrameRef.current = null;
      }
      if (viewportPrimeFrameRef.current != null) {
        window.cancelAnimationFrame(viewportPrimeFrameRef.current);
        viewportPrimeFrameRef.current = null;
      }
      viewportReflowForceRef.current = false;
      if (analysisLifecycle.finalizeFrame != null) {
        window.cancelAnimationFrame(analysisLifecycle.finalizeFrame);
      }
      if (analysisLifecycle.primeFrame != null) {
        window.cancelAnimationFrame(analysisLifecycle.primeFrame);
      }
      pointerInteraction.destroy();
      pointerInteractionRef.current = null;
      ro.disconnect();
      layoutHost.removeEventListener("pointerenter", healStaleLayout);
      layoutHost.removeEventListener("pointerdown", healStaleLayout, true);
      if (formingUpdateTimer != null) window.clearTimeout(formingUpdateTimer);
      if (computationRefreshTimerRef.current != null) { window.clearTimeout(computationRefreshTimerRef.current); computationRefreshTimerRef.current = null; }
      liveUpdateGenerationRef.current += 1;
      liveUpdateQueueRef.current = [];
      liveUpdateInFlightRef.current = false;
      if (chartApiRef) chartApiRef.current = null;
      try {
        chart.unsubscribeAction("onCrosshairChange" as any, crosshairCb);
      } catch {}
      try {
        chart.unsubscribeAction(ActionType.OnPaneDrag, paneDragCb);
        chart.unsubscribeAction(ActionType.OnDataReady, dataReadyCb);
      } catch {
        // The chart may already have disposed its action store.
      }
      dispose(containerRef.current!);
      chartRef.current = null;
      analysisAutoFitIndicatorPaneRef.current = null;
      analysisAutoFitIndicatorSignatureRef.current = null;
    };
  }, [scheduleViewportReflow]);

  // Start observing the new host geometry before paint. The scheduler then
  // waits for it to settle and synchronizes both the candle canvas and axis.
  useLayoutEffect(() => {
    if (viewportRevision == null) return;
    scheduleViewportReflow(true);
  }, [scheduleViewportReflow, viewportRevision]);


  // ============================================================
  // The main pane's legends live in the header; subpanes keep their own legends.
  useEffect(() => {
    const base = chartStylesForMode(theme, showLastPriceLine);
    chartRef.current?.setStyles({
      ...base,
      candle: { ...base.candle, tooltip: { ...base.candle.tooltip, showRule: TooltipShowRule.Always,
        custom: ({ current, prev }: CandleTooltipCustomCallbackData) => {
          readoutRef.current?.quote(current, prev?.close);
          return [];
        },
      } },
      indicator: { ...base.indicator, tooltip: { ...base.indicator.tooltip, text: { size: 10 },
        showRule: readoutOpen ? TooltipShowRule.Always : TooltipShowRule.FollowCross,
      } },
    });
  }, [theme, showLastPriceLine, readoutOpen]);

  // ============================================================
  // Price/Volume precision
  // ============================================================
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setPriceVolumePrecision(pricePrecision, quantityPrecision);
  }, [pricePrecision, quantityPrecision]);

  // ============================================================
  // Feed data to chart when props change (v9 API)
  // ============================================================
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || data.length === 0) return;

    const dblTimeline=!displayTimestampTransform?dbl5TimelineRef.current.update(data,`${rawSymbol??symbol}|${mbi2ChartMinutes}`,Date.now(),mbi2ChartMinutes===60?3_600_000:300_000):null;
    const explicitStart=data.find(d=>d.DBL5_initialization_start!==undefined)?.DBL5_initialization_start;
    const venue = usesCampaignReader(accelerationSource) ? {researchMarketSource:accelerationSource} : {};
    const klineData = data.map(d => ({ ...toKLineData(d), ...(!displayTimestampTransform ? { researchSymbol: rawSymbol ?? symbol,...venue,DBL5_initialization_start:explicitStart??dblTimeline?.initializationStart,DBL5_data_version:d.DBL5_data_version??dblTimeline?.dataVersion } : {}) }));

    const currentOldest = data[0].time;
    const lastCandle = klineData[klineData.length - 1];
    const lastSig = `${lastCandle.timestamp}|${lastCandle.open}|${lastCandle.high}|${lastCandle.low}|${lastCandle.close}|${lastCandle.volume}|${data[data.length - 1].cba2Closed}`;
    // Analysis windows are static snapshots and can be replaced with corrected
    // historical candles while retaining the same first/last candle. Hash every
    // timestamp so that replacement cannot be mistaken for a last-bar update,
    // without paying an O(n) string join on large historical snapshots.
    const dblEnabled=indicators.some(i=>i.enabled&&(i.type.startsWith('DBL5')||accountResearchIndicators(featureDefinitions).find(item=>item.id===i.type)?.templateId?.startsWith('DBL5')));
    const timeAxisSig = (analysisMode ? propTimeAxisSignature : '')+(dblEnabled?`|dbl-revision:${dblTimeline?.revision??0}`:'');
    const sameTimeAxis = (!analysisMode&&!dblEnabled) || timeAxisSig === prevTimeAxisSigRef.current;

    const wasPrepend =
      prevDataLenRef.current > 0 &&
      data.length > prevDataLenRef.current &&
      currentOldest < prevOldestRef.current &&
      lastCandle.timestamp === prevNewestRef.current && (!dblEnabled||sameTimeAxis);
    const isSmallAppend =
      data.length > prevDataLenRef.current &&
      data.length - prevDataLenRef.current <= 2 &&
      currentOldest === prevOldestRef.current && (!dblEnabled||sameTimeAxis);
    const isSameBarUpdate =
      data.length === prevDataLenRef.current &&
      currentOldest === prevOldestRef.current &&
      lastCandle.timestamp === prevNewestRef.current &&
      sameTimeAxis;

    const unchangedSnapshot =
      data.length === prevDataLenRef.current &&
      currentOldest === prevOldestRef.current &&
      lastSig === prevLastSigRef.current &&
      sameTimeAxis;

    const nativeEmpty = chart.getDataList().length === 0;
    if (unchangedSnapshot && !nativeEmpty) return;

    // At 900x / 1m, four candles can arrive between React flushes. They are
    // already streamed by the imperative loop; replacing the native array
    // restarts the worker channels and repeatedly clears all indicator curves.
    const forwardSnapshot = !!chartApiRef && !analysisMode
      && prevDataLenRef.current > 0 && data.length > prevDataLenRef.current
      && currentOldest === prevOldestRef.current && lastCandle.timestamp >= prevNewestRef.current && (!dblEnabled||sameTimeAxis);
    const streamedSnapshot = forwardSnapshot && liveChartCoversSnapshot(klineData, chart.getDataList(), liveUpdateQueueRef.current);
    const needsFit = nativeEmpty || prevDataLenRef.current === 0 || (!wasPrepend && !isSmallAppend && !isSameBarUpdate && !streamedSnapshot);
    if (analysisMode) {
      const lifecycle = analysisLifecycleRef.current;
      lifecycle.requestedAxisSignature = timeAxisSig;
      lifecycle.requestedSnapshotKey = `${timeAxisSig}|${lastSig}`;
      lifecycle.needsViewport = lifecycle.needsViewport || needsFit;
      lifecycle.scheduledSnapshotKey = "";
      pointerInteractionRef.current?.invalidate();
    }

    if (nativeEmpty) {
      invalidateResearchChartData(chart.getDataList());
      if (chartApiRef && !analysisMode) enableChartComputation(klineData);
      chart.applyNewData(klineData, true);
    } else if (streamedSnapshot) {
      // Keep the native candles, viewport and completed indicator calculations.
    } else if (wasPrepend) {
      // Older data prepended — feed older portion via applyMoreData
      const newCount = data.length - prevDataLenRef.current;
      const olderData = klineData.slice(0, newCount);
      invalidateResearchChartData(chart.getDataList());
      if (chartApiRef && !analysisMode) enableChartComputation(olderData);
      chart.applyMoreData(olderData, true);
    } else if (prevDataLenRef.current === 0) {
      // Initial load
      invalidateResearchChartData(chart.getDataList());
      if (chartApiRef && !analysisMode) enableChartComputation(klineData);
      chart.applyNewData(klineData, true);
    } else if (isSmallAppend) {
      // The main replay chart is already updated by its imperative loop. A
      // second prop-driven update would race the async indicator calculation
      // and can restore a stale right-axis price.
      if (!chartApiRef) { invalidateResearchChartData(chart.getDataList()); chart.updateData(lastCandle); }
    } else if (isSameBarUpdate) {
      // Same bar evolving: only update last candle to keep crosshair/interaction state stable
      if (!chartApiRef) { invalidateResearchChartData(chart.getDataList()); chart.updateData(lastCandle); }
    } else {
      // Data replaced (symbol/interval/window replacement)
      if (forwardSnapshot) inheritForwardResearchChartData(chart.getDataList(), klineData);
      // A full repair supersedes the queued partial candles. Old callbacks
      // must not drain an obsolete queue back into the repaired timeline.
      liveUpdateGenerationRef.current += 1;
      liveUpdateQueueRef.current = [];
      liveUpdateInFlightRef.current = false;
      if (computationRefreshTimerRef.current != null) { window.clearTimeout(computationRefreshTimerRef.current); computationRefreshTimerRef.current = null; }
      invalidateResearchChartData(chart.getDataList());
      if (chartApiRef && !analysisMode) enableChartComputation(klineData);
      chart.applyNewData(klineData, true);
    }

    prevDataLenRef.current = data.length;
    prevOldestRef.current = currentOldest;
    prevNewestRef.current = lastCandle.timestamp as number;
    prevLastSigRef.current = lastSig;
    prevTimeAxisSigRef.current = timeAxisSig;
    if (analysisMode) analysisCommitFinalizerRef.current();
  }, [analysisMode, data, propTimeAxisSignature, viewportRevision]);

  // A range-only update can reuse the same active slice near dataset edges.
  // Request a viewport pass explicitly in that case; when the active slice does
  // change, the data-ready lifecycle safely coalesces this extra request.
  useEffect(() => {
    if (!analysisMode || !analysisFitAll || !hasAnalysisVisibleRange) return;
    const lifecycle = analysisLifecycleRef.current;
    if (!chartRef.current || !lifecycle.requestedSnapshotKey) return;

    lifecycle.needsViewport = true;
    lifecycle.scheduledSnapshotKey = "";
    pointerInteractionRef.current?.invalidate();
    analysisCommitFinalizerRef.current();
  }, [
    analysisFitAll,
    analysisMode,
    analysisVisibleEndTime,
    analysisVisibleStartTime,
    hasAnalysisVisibleRange,
  ]);

  // Pending-order prices expand only the native candle-pane Y range. This
  // indicator has no per-candle values or figures, so candles and annotations
  // continue to share the same native time axis during pan and zoom.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const removeBoundsIndicator = () => {
      const paneId = analysisAutoFitIndicatorPaneRef.current;
      if (!paneId) return;
      try {
        chart.removeIndicator(paneId, ANALYSIS_AUTO_FIT_BOUNDS_INDICATOR);
      } catch {
        // It may already be gone after a native data reset.
      }
      analysisAutoFitIndicatorPaneRef.current = null;
      analysisAutoFitIndicatorSignatureRef.current = null;
    };

    if (
      !analysisMode
      || !analysisFitAll
      || !analysisAutoFitOrderBounds
      || data.length === 0
    ) {
      removeBoundsIndicator();
      return;
    }

    const signature = `${analysisAutoFitOrderBounds.min}:${analysisAutoFitOrderBounds.max}`;
    if (
      analysisAutoFitIndicatorPaneRef.current
      && analysisAutoFitIndicatorSignatureRef.current === signature
    ) return;

    removeBoundsIndicator();

    try {
      const paneId = chart.createIndicator(
        {
          name: ANALYSIS_AUTO_FIT_BOUNDS_INDICATOR,
          minValue: analysisAutoFitOrderBounds.min,
          maxValue: analysisAutoFitOrderBounds.max,
          visible: false,
        },
        true,
        { id: "candle_pane" },
      );
      if (typeof paneId === "string") {
        analysisAutoFitIndicatorPaneRef.current = paneId;
        analysisAutoFitIndicatorSignatureRef.current = signature;
      }
    } catch {
      // A later prop pass retries after native data is ready.
    }
  }, [
    analysisAutoFitOrderBounds,
    analysisFitAll,
    analysisMode,
    data.length,
  ]);

  // ============================================================
  // TRADE MARKERS — data-driven: clear all then redraw from tradeHistory
  // ============================================================
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // Step 1: Atomic clear — always remove old markers first
    try {
      chart.removeOverlay("trade_markers");
    } catch {}

    // Step 2: If hidden or no data, stop after clearing
    if (!showTradeMarkers || !tradeHistory || !rawSymbol || data.length === 0) return;

    // Step 3: Redraw from single source of truth (tradeHistory)
    const symbolTrades = tradeHistory.filter((t) => t.symbol === rawSymbol);
    for (const trade of symbolTrades) {
      const ts = trade.action === "OPEN" ? trade.openTime : trade.closeTime;
      if (ts <= 0) continue;
      const isBuy =
        (trade.action === "OPEN" && trade.side === "LONG") || (trade.action === "CLOSE" && trade.side === "SHORT");
      const price = trade.action === "OPEN" ? trade.entryPrice : trade.exitPrice;

      // Financial semantics: Buy=green below candle, Sell=red above candle
      const color = isBuy ? "#0ECB81" : "#F6465D";
      const label = isBuy ? "▲ B" : "▼ S";
      // Offset: buy markers below price, sell markers above price
      const offset = isBuy ? -8 : 8;

      chart.createOverlay({
        name: "simpleAnnotation",
        id: "trade_markers",
        points: [{ timestamp: ts, value: price }],
        lock: true,
        extendData: label,
        styles: {
          text: {
            color: "#FFFFFF",
            size: 10,
            borderColor: color,
            backgroundColor: color,
            borderRadius: 2,
            paddingLeft: 3,
            paddingRight: 3,
            paddingTop: 1,
            paddingBottom: 1,
          },
          point: {
            color: color,
          },
        },
      } as OverlayCreate);
    }
  }, [tradeHistory, rawSymbol, data, showTradeMarkers]);

  // ============================================================
  // PENDING ORDER LINES on chart
  // ============================================================
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // Always clear previous order line overlays
    try {
      chart.removeOverlay("order_lines");
    } catch {}

    if (!showOrderLines || !pendingOrders || pendingOrders.length === 0 || data.length === 0) return;

    const lastTime = data[data.length - 1].time;

    for (const order of pendingOrders) {
      const displayPrice = order.price > 0 ? order.price : order.stopPrice;
      if (displayPrice <= 0) continue;

      const isLong = order.side === "LONG";
      const typeLabel =
        order.type === "LIMIT" || order.type === "POST_ONLY"
          ? isLong
            ? "Limit Buy"
            : "Limit Sell"
          : order.type === "MARKET_TP_SL" || order.type === "LIMIT_TP_SL"
            ? isLong
              ? "TP/SL Buy"
              : "TP/SL Sell"
            : order.type === "CONDITIONAL"
              ? isLong
                ? "Cond Buy"
                : "Cond Sell"
              : order.type === "TRAILING_STOP"
                ? isLong
                  ? "Trail Buy"
                  : "Trail Sell"
                : isLong
                  ? "Buy"
                  : "Sell";

      chart.createOverlay({
        name: "horizontalStraightLine",
        id: "order_lines",
        points: [{ timestamp: lastTime, value: displayPrice }],
        lock: true,
        styles: {
          line: {
            style: "dashed" as any,
            dashedValue: [6, 4],
            size: 1,
            color: isLong ? "#0ECB8180" : "#F6465D80",
          },
          text: {
            color: isLong ? "#0ECB81" : "#F6465D",
            size: 10,
            borderColor: isLong ? "#0ECB8140" : "#F6465D40",
            backgroundColor: isLong ? "#0ECB8118" : "#F6465D18",
          },
        },
        extendData: `${typeLabel} ${order.quantity.toFixed(4)} @ ${displayPrice.toFixed(pricePrecision)}`,
      } as OverlayCreate);

      // If there's also a stopPrice different from price (e.g. TP/SL orders), draw trigger line
      if (order.stopPrice > 0 && order.price > 0 && order.stopPrice !== order.price) {
        chart.createOverlay({
          name: "horizontalStraightLine",
          id: "order_lines",
          points: [{ timestamp: lastTime, value: order.stopPrice }],
          lock: true,
          styles: {
            line: {
              style: "dashed" as any,
              dashedValue: [3, 3],
              size: 1,
              color: "#F0B90B60",
            },
            text: {
              color: "#F0B90B",
              size: 9,
              borderColor: "#F0B90B40",
              backgroundColor: "#F0B90B18",
            },
          },
          extendData: `Trigger @ ${order.stopPrice.toFixed(pricePrecision)}`,
        } as OverlayCreate);
      }
    }
  }, [pendingOrders, showOrderLines, data, pricePrecision]);

  // ============================================================
  // ANALYSIS / REPLAY ANNOTATIONS — read-only overlays for review surfaces
  // ============================================================
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // Invalidate pending native-axis retries before clearing the old layer.
    const runId = ++analysisOverlayRunRef.current;

    for (const overlayId of analysisOverlayIdsRef.current) {
      try {
        chart.removeOverlay(overlayId);
      } catch {
        // It may already have been removed by a chart reset.
      }
    }
    analysisOverlayIdsRef.current = [];
    try {
      // IDs returned by KlineCharts are not guaranteed to match caller-supplied IDs in
      // every reset path. Group removal is the authoritative, atomic cleanup and removes
      // markers, vertical lines and bounded price lines together.
      chart.removeOverlay({ groupId: ANALYSIS_ANNOTATION_GROUP_ID });
    } catch {}
    if (!analysisAnnotations || data.length === 0) return;

    const nextOverlayIds: string[] = [];
    const floatingLabelCandidates: AnalysisFloatingLabelCandidate[] = [];
    const createAnalysisOverlay = (key: string, overlay: OverlayCreate) => {
      const id = `analysis_annotations_${runId}_${nextOverlayIds.length}_${key}`;
      const createdId = chart.createOverlay({
        ...overlay,
        id,
        groupId: ANALYSIS_ANNOTATION_GROUP_ID,
        paneId: "candle_pane",
      } as OverlayCreate);
      const overlayId = typeof createdId === "string" ? createdId : id;
      nextOverlayIds.push(overlayId);
      return overlayId;
    };

    // Use the chart engine's committed data list as the single time-coordinate
    // authority. Every line, marker and label binds to these exact timestamps.
    const nativeData = chart.getDataList();
    const propTimeAxisSig = propTimeAxisSignature;
    const nativeTimeAxisSig = hashTimeAxis(nativeData.length, index => nativeData[index].timestamp as number);
    if (
      nativeData.length === 0
      || nativeData.length !== data.length
      || nativeTimeAxisSig !== propTimeAxisSig
    ) {
      // Large legacy snapshots are committed asynchronously by KlineCharts. Never
      // create timestamp overlays against an empty or stale native index: doing so
      // makes the engine cache a screen position and is the reason some historical
      // campaigns could move their labels independently from their candles.
      // The authoritative OnDataReady lifecycle will rerun this effect after
      // the native axis matches. Frame-by-frame polling made large legacy
      // campaigns contend with pointer and canvas work for up to two seconds.
      return;
    }
    const newestNative = nativeData[nativeData.length - 1];
    const newest = { time: newestNative.timestamp, close: newestNative.close };
    const inferredInterval = nativeData.length > 1
      ? Math.max(0, newest.time - nativeData[nativeData.length - 2].timestamp)
      : 0;
    const minTime = nativeData[0].timestamp;
    const maxTime = newest.time + inferredInterval;
    const lastValue = newest.close;
    const formatPrice = (value: number) => value.toFixed(pricePrecision);
    const clampTime = (time: number) => Math.min(Math.max(time, minTime), maxTime);
    const bindIndexToCandle = (time: number) => {
      const target = clampTime(time);
      let low = 0;
      let high = nativeData.length - 1;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (nativeData[middle].timestamp < target) low = middle + 1;
        else high = middle;
      }
      const rightIndex = low;
      const leftIndex = Math.max(0, rightIndex - 1);
      return Math.abs(nativeData[leftIndex].timestamp - target) <= Math.abs(nativeData[rightIndex].timestamp - target)
        ? leftIndex
        : rightIndex;
    };
    const bindTimeToCandle = (time: number) => nativeData[bindIndexToCandle(time)].timestamp;
    const visibleMarkerCandidates = (analysisAnnotations.markers ?? []).filter(
      (m) => Number.isFinite(m.price) && m.time >= minTime && m.time <= maxTime,
    ).map(marker => ({ ...marker, time: bindTimeToCandle(marker.time) }));
    const visibleMarkerLabelTimes = new Set(
      visibleMarkerCandidates
        .filter((marker) => !!marker.label)
        .map((marker) => marker.time),
    );
    const floatingLabelKeys = new Set<string>();
    const addFloatingLabel = (
      id: string,
      time: number,
      text: string | undefined,
      color: string,
      emphasis?: AnalysisFloatingLabelCandidate["emphasis"],
    ) => {
      if (!text || !Number.isFinite(time)) return;
      const labelTime = bindTimeToCandle(time);
      const normalizedText = text.trim();
      const labelKey = `${Math.round(labelTime / 1000)}:${normalizedText}:${emphasis ?? ""}`;
      if (floatingLabelKeys.has(labelKey)) return;
      floatingLabelKeys.add(labelKey);
      floatingLabelCandidates.push({
        id: `${floatingLabelCandidates.length}-${id}`,
        time: labelTime,
        text: normalizedText,
        color,
        emphasis,
      });
    };
    const timePriceEventVerticalKeys = new Set<string>();
    for (const line of analysisAnnotations.priceLines ?? []) {
      if (!Number.isFinite(line.price)) continue;
      createAnalysisOverlay("price", {
        name: "horizontalStraightLine",
        points: [{ timestamp: newest.time, value: line.price }],
        lock: true,
        styles: {
          line: {
            style: LineType.Dashed,
            dashedValue: [6, 4],
            size: 1,
            color: line.dim ? `${line.color}55` : line.color,
          },
          text: {
            color: line.dim ? `${line.color}88` : line.color,
            size: 10,
            borderColor: `${line.color}40`,
            backgroundColor: `${line.color}18`,
          },
        },
        extendData: line.title ? `${line.title} ${formatPrice(line.price)}` : formatPrice(line.price),
      } as OverlayCreate);
    }

    for (const line of analysisAnnotations.timeBoundPriceLines ?? []) {
      if (!Number.isFinite(line.price)) continue;
      // 原始时长 ≤ 0 的线照旧不画：已平的对冲腿故意给 endTime = openTime（只留竖线与标记，不要横线），
      // 同时刻的反事实线也是如此。委托线在 campaignReverseOrderLines 里已保证至少 +1ms，不受影响。
      if (!Number.isFinite(line.startTime) || !Number.isFinite(line.endTime) || line.endTime <= line.startTime) continue;
      // 整段落在已提交的 K 线之外：不画。否则下面的「至少一根 K 线宽」会把它钉在图的边缘。
      if (line.endTime < minTime || line.startTime > maxTime) continue;
      let startIndex = bindIndexToCandle(line.startTime);
      let endIndex = bindIndexToCandle(line.endTime);
      if (endIndex <= startIndex) {
        // 同一根 K 线里挂出又撤掉的委托（5m 图上 委 18:34 撤 18:35）两端吸到同一根上。
        // 以前直接跳过——Legs 与管理区列着它、盘面上却找不到。盘面以 Legs 为准：
        // 至少画一根 K 线宽，终点推到下一根；起点已是最后一根时改为起点往前挪一根。
        // 只对委托线（带 orderIds）这样做：别的线沿用旧口径，免得凭空多出一截短线和重复的标题。
        if (!line.orderIds?.length || nativeData.length < 2) continue;
        if (startIndex < nativeData.length - 1) {
          endIndex = startIndex + 1;
        } else {
          startIndex -= 1;
          endIndex = startIndex + 1;
        }
      }
      const startTime = nativeData[startIndex].timestamp;
      const endTime = nativeData[endIndex].timestamp;
      const color = line.dim && !line.selected ? `${line.color}55` : line.color;
      const selectId = line.selectId;
      // lock 只禁拖动，点击照常派发；klinecharts 线段的命中容差是 2px。
      const selectHandlers = selectId
        ? {
          onClick: () => {
            onSelectTimeBoundPriceLineRef.current?.(selectId);
            return false;
          },
        }
        : {};
      const segmentPoints = [
        { timestamp: startTime, value: line.price },
        { timestamp: endTime, value: line.price },
      ];

      if (line.selected) {
        // 光晕垫在线下面：选中的委托一眼能从一排黄线里认出来，也给了更宽的点击面。
        createAnalysisOverlay("time-price-selected", {
          name: "segment",
          points: segmentPoints,
          lock: true,
          styles: {
            line: {
              style: LineType.Solid,
              size: 7,
              color: `${line.color}38`,
            },
          },
          ...selectHandlers,
        } as OverlayCreate);
      }

      createAnalysisOverlay("time-price", {
        name: "segment",
        points: segmentPoints,
        lock: true,
        styles: {
          line: {
            style: line.dashed ? LineType.Dashed : LineType.Solid,
            dashedValue: [5, 4],
            size: line.selected ? 2.5 : 1,
            color,
          },
        },
        ...selectHandlers,
      } as OverlayCreate);

      if (line.title === "委托空") {
        const startVerticalKey = `${line.title}:${Math.round(startTime / 1000)}`;
        if (!timePriceEventVerticalKeys.has(startVerticalKey)) {
          timePriceEventVerticalKeys.add(startVerticalKey);
          createAnalysisOverlay("time-price-start", {
            name: "verticalStraightLine",
            points: [{ timestamp: startTime, value: line.price }],
            lock: true,
            styles: {
              line: {
                style: LineType.Dashed,
                dashedValue: [2, 3],
                size: 0.75,
                color: `${line.color}66`,
              },
            },
          } as OverlayCreate);
        }

        if (line.endMarker === "x") {
          const cancelVerticalKey = `${line.title}:cancel:${Math.round(endTime / 1000)}`;
          if (!timePriceEventVerticalKeys.has(cancelVerticalKey)) {
            timePriceEventVerticalKeys.add(cancelVerticalKey);
            createAnalysisOverlay("time-price-cancel", {
              name: "verticalStraightLine",
              points: [{ timestamp: endTime, value: line.price }],
              lock: true,
              styles: {
                line: {
                  style: LineType.Dashed,
                  dashedValue: [2, 3],
                  size: 0.75,
                  color: `${line.color}88`,
                },
              },
            } as OverlayCreate);
          }
          addFloatingLabel(`time-price-cancel-${endTime}-${line.price}`, endTime, "×", line.color);
        }
      }

      if (line.title) {
        addFloatingLabel(`time-price-${startTime}-${line.price}-${line.title}`, startTime, line.title, line.color);
      }

    }

    for (const vertical of analysisAnnotations.verticalLines ?? []) {
      if (!Number.isFinite(vertical.time)) continue;
      if (!vertical.alwaysVisible && (vertical.time < minTime || vertical.time > maxTime)) continue;
      const verticalTime = bindTimeToCandle(vertical.time);
      createAnalysisOverlay("vertical", {
        name: "verticalStraightLine",
        points: [{ timestamp: verticalTime, value: lastValue }],
        lock: true,
        styles: {
          line: {
            style: (vertical.dashed ?? true) ? LineType.Dashed : LineType.Solid,
            dashedValue: [3, 3],
            size: vertical.width ?? 1,
            color: vertical.color,
          },
        },
      } as OverlayCreate);

      if (vertical.label && !visibleMarkerLabelTimes.has(verticalTime)) {
        addFloatingLabel(
          `vertical-${verticalTime}-${vertical.label}`,
          verticalTime,
          vertical.label,
          vertical.labelColor ?? vertical.color,
          vertical.label.includes("加仓") ? "main-add" : undefined,
        );
      }
    }

    // Same-time event labels are laid out in a fixed pixel band below; keep the
    // tiny glyphs anchored to their exact prices. Do not nudge marker values for
    // overlap avoidance, because these anchors are used to audit fill prices.
    const visibleMarkers = visibleMarkerCandidates;
    for (const marker of visibleMarkers) {
      const glyph =
        marker.shape === "triangle-up" ? "▲" :
        marker.shape === "triangle-down" ? "▼" :
        marker.shape === "square" ? "■" :
        "●";
      const isMainAddMarker = isMainAddLabel(marker.label);
      const markerColor = isMainAddMarker ? strengthenAnalysisColor(marker.color) : marker.color;

      addFloatingLabel(
        `marker-${marker.time}-${marker.price}-${marker.label ?? glyph}`,
        marker.time,
        marker.label ? `${glyph} ${marker.label}` : glyph,
        markerColor,
        isMainAddMarker ? "main-add" : undefined,
      );

      createAnalysisOverlay("marker", {
        name: "simpleAnnotation",
        points: [{ timestamp: marker.time, value: marker.price }],
        lock: true,
        extendData: glyph,
        styles: {
          text: {
            color: "#FFFFFF",
            size: isMainAddMarker ? 10 : 8,
            borderColor: `${markerColor}70`,
            backgroundColor: markerColor,
            borderRadius: 2,
            paddingLeft: 2,
            paddingRight: 2,
            paddingTop: 1,
            paddingBottom: 1,
          },
          point: { color: markerColor },
        },
      } as OverlayCreate);
    }
    if (floatingLabelCandidates.length > 0) {
      createAnalysisOverlay("band-labels", {
        name: ANALYSIS_BAND_LABEL_OVERLAY,
        points: floatingLabelCandidates.map(label => ({
          timestamp: label.time,
          value: lastValue,
        })),
        lock: true,
        zLevel: 20,
        extendData: {
          labels: floatingLabelCandidates,
          theme,
        } satisfies AnalysisBandLabelOverlayData,
      } as OverlayCreate);
    }
    analysisOverlayIdsRef.current = nextOverlayIds;

    return () => {
      if (analysisOverlayRunRef.current === runId) {
        try {
          chart.removeOverlay({ groupId: ANALYSIS_ANNOTATION_GROUP_ID });
        } catch {}
        analysisOverlayIdsRef.current = [];
      }
    };
  }, [analysisAnnotations, data, pricePrecision, analysisDataReadyRevision, theme, propTimeAxisSignature]);

  useEffect(() => {
    if (!analysisMode || !onAnalysisRenderReady || technicalHistory.loading || !analysisDataReadyRevision || !data.length) return;
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        const lifecycle = analysisLifecycleRef.current;
        const chart = chartRef.current;
        if (!chart || lifecycle.settledSnapshotKey !== lifecycle.requestedSnapshotKey || lifecycle.needsViewport) return;
        const nativeData = chart.getDataList();
        if (hashTimeAxis(nativeData.length, index => nativeData[index].timestamp as number) !== propTimeAxisSignature) return;
        onAnalysisRenderReady();
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [analysisMode, onAnalysisRenderReady, technicalHistory.loading, analysisDataReadyRevision, analysisAnnotations, data, propTimeAxisSignature, theme]);

  // Campaign What-if: draggable horizontal price lines and vertical timing lines.
  // Drag a price line up/down or a time line left/right, then report the new value on release.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const id of dragOverlayIdsRef.current) {
      try { chart.removeOverlay(id); } catch {}
    }
    dragOverlayIdsRef.current = [];
    const priceLines = draggablePriceLines ?? [];
    const verticalLines = draggableVerticalLines ?? [];
    if ((priceLines.length === 0 && verticalLines.length === 0) || data.length === 0) return;

    const newest = data[data.length - 1];
    const lastValue = newest.close;
    const minTime = data[0].time;
    const inferredInterval = data.length > 1 ? Math.max(0, newest.time - data[data.length - 2].time) : 0;
    const maxTime = newest.time + inferredInterval;
    // Loop, not Math.min(...data.map()): spreading a large historical window as
    // function args is both slow and can overflow the argument-count limit.
    let visibleLow = Infinity;
    let visibleHigh = -Infinity;
    for (let index = 0; index < data.length; index += 1) {
      const item = data[index];
      if (item.low < visibleLow) visibleLow = item.low;
      if (item.high > visibleHigh) visibleHigh = item.high;
    }
    const visibleRange = Math.max(visibleHigh - visibleLow, Math.abs(visibleHigh) * 0.0001, 1);
    const verticalLabelValue = visibleLow + visibleRange * 0.025;
    const ids: string[] = [];
    for (const line of priceLines) {
      if (!Number.isFinite(line.price)) continue;
      const id = `whatif_drag_${line.id}`;
      chart.createOverlay({
        id,
        name: "horizontalStraightLine",
        paneId: "candle_pane",
        points: [{ timestamp: newest.time, value: line.price }],
        lock: false,
        styles: {
          line: { style: LineType.Dashed, dashedValue: [4, 4], size: 1.5, color: line.color },
          text: {
            color: "#FFFFFF",
            size: 10,
            borderColor: `${line.color}60`,
            backgroundColor: line.color,
            borderRadius: 2,
            paddingLeft: 3,
            paddingRight: 3,
            paddingTop: 1,
            paddingBottom: 1,
          },
        },
        extendData: line.label ?? "",
        onPressedMoveEnd: (event: { overlay?: { points?: Array<{ value?: number }> } }) => {
          const next = event?.overlay?.points?.[0]?.value;
          if (typeof next === "number" && Number.isFinite(next)) {
            onDragPriceLineRef.current?.(line.id, next);
          }
          return false;
        },
      } as OverlayCreate);
      ids.push(id);
    }
    for (const line of verticalLines) {
      if (!Number.isFinite(line.time)) continue;
      if (line.time < minTime || line.time > maxTime) continue;
      const id = `whatif_drag_time_${line.id}`;
      const isSelected = line.selected === true;
      const lineSize = (line.width ?? 0.85) + (isSelected ? 0.75 : 0);
      chart.createOverlay({
        id,
        name: "verticalStraightLine",
        paneId: "candle_pane",
        points: [{ timestamp: line.time, value: lastValue }],
        lock: false,
        styles: {
          line: {
            style: line.dashed ? LineType.Dashed : LineType.Solid,
            dashedValue: isSelected ? [4, 3] : [3, 3],
            size: lineSize,
            color: line.color,
          },
        },
        extendData: "",
        onClick: () => {
          onSelectVerticalLineRef.current?.(line.id);
          return false;
        },
        onPressedMoveStart: () => {
          onSelectVerticalLineRef.current?.(line.id);
          return false;
        },
        onSelected: () => {
          onSelectVerticalLineRef.current?.(line.id);
          return false;
        },
        onPressedMoveEnd: (event: { overlay?: { points?: Array<{ timestamp?: number }> } }) => {
          onSelectVerticalLineRef.current?.(line.id);
          const next = event?.overlay?.points?.[0]?.timestamp;
          if (typeof next === "number" && Number.isFinite(next)) {
            onDragVerticalLineRef.current?.(line.id, next);
          }
          return false;
        },
      } as OverlayCreate);
      ids.push(id);

      if (line.label) {
        const labelId = `whatif_drag_label_${line.id}`;
        chart.createOverlay({
          id: labelId,
          name: "simpleAnnotation",
          paneId: "candle_pane",
          points: [{ timestamp: line.time, value: verticalLabelValue }],
          lock: true,
          extendData: line.label,
          styles: {
            text: {
              color: line.labelColor ?? line.color,
              size: isSelected ? 8 : 7,
              borderColor: isSelected ? `${line.color}66` : "rgba(132, 142, 156, 0.14)",
              backgroundColor: isSelected ? `${line.color}1F` : "rgba(11, 14, 17, 0.26)",
              borderRadius: 2,
              paddingLeft: 2,
              paddingRight: 2,
              paddingTop: 1,
              paddingBottom: 1,
            },
            point: { color: "rgba(0,0,0,0)" },
          },
        } as OverlayCreate);
        ids.push(labelId);
      }
    }
    dragOverlayIdsRef.current = ids;
  }, [draggablePriceLines, draggableVerticalLines, data]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const subpaneIds = () => new Set([...activeIndicatorPanes.current.values()].filter(id => !!id && id !== 'candle_pane'));
    const previousPaneIds = subpaneIds();
    const currentActive = new Set<string>();
    const researchItems=accountResearchIndicators(featureDefinitions);

    for (const ind of indicators) {
      if (!ind.enabled || (ind.type === CLEAN_ACCELERATION_1116_ID && !fiveMinuteAcceleration)) continue;
      if (ind.type.startsWith('FEATURE_') && !accountResearchIndicators(featureDefinitions).some(item => item.id === ind.type)) continue;
      const marketIndex=marketLines.findIndex(l=>l.id===ind.type);
      if(marketIndex!==-1){
        const line=marketLines[marketIndex];
        currentActive.add(ind.type);
        if(!activeIndicatorPanes.current.has(ind.type))
          activeIndicatorPanes.current.set(ind.type,chart.createIndicator({name:line.name,
            extendData:marketCharts[marketIndex].data??null},false,{height:85}));
        continue;
      }
      if(ind.type===STRENGTH_CHART){
        for(const line of selectedStrengthLines(ind.strength)){
          currentActive.add(line.name);
          if(!activeIndicatorPanes.current.has(line.name)){
            const pane=chart.createIndicator({name:line.name,extendData:strengthChart.data??null},false,{height:85});
            activeIndicatorPanes.current.set(line.name,pane);
          }
        }
        continue;
      }
      const rawVisible = !classifiedImpulseReplacesReference(ind.type,indicators,researchItems)&&(!customIndicatorPane(KLINE_INDICATOR_MAP[ind.type]) || ind.showRaw !== false);
      if (rawVisible && !COMPANION_ONLY.has(ind.type)) currentActive.add(ind.type);

      const isOverlay = OVERLAY_INDICATOR_IDS.has(ind.type)||accountResearchIndicators(featureDefinitions).some(item=>item.id===ind.type&&item.priceOverlay);
      // Determine the klinecharts indicator name: mapped, or fallback
      let kcName = KLINE_INDICATOR_MAP[ind.type];
      if (!kcName) {
        kcName = isOverlay ? "FALLBACK_OVERLAY" : "FALLBACK_OSCILLATOR";
      }

      if (COMPANION_ONLY.has(ind.type) || !rawVisible) {
        // 不建主指标，只建下面的附属副图
      } else if (!activeIndicatorPanes.current.has(ind.type)) {
        try {
          const paneId = chart.createIndicator(
            {
              name: kcName, calcParams: indicatorCalcParams(kcName, ind),
              ...(ind.type===CLEAN_ACCELERATION_1116_ID ? {extendData:accelerationInputRef.current} : {}),
            },
            isOverlay,
            isOverlay ? { id: "candle_pane" } : { height: 80 },
          );
          if (isOverlay && paneId === "candle_pane") {
            const classified = researchItems.some(item => item.id === ind.type && item.core === "DBL5C");
            routeOverlayReadout(chart, kcName, ind.type, classified, () => readoutOpenRef.current ? readoutRef.current : null);
          }
          configureResearchPaneAxis(chart, paneId, kcName);
          activeIndicatorPanes.current.set(ind.type, paneId);
        } catch (e) {
          console.warn(`Failed to create indicator ${ind.type}:`, e);
        }
      } else {
        try {
          chart.overrideIndicator({ name: kcName, calcParams: indicatorCalcParams(kcName, ind) });
        } catch {}
      }

      for (const companion of visibleIndicatorCompanions(ind)) {
        currentActive.add(companion.key);
        if (!activeIndicatorPanes.current.has(companion.key)) {
          try {
            const paneId = chart.createIndicator({ name: companion.kcName, calcParams: indicatorCalcParams(companion.kcName, ind) }, false, { height: 80 });
            configureResearchPaneAxis(chart, paneId, companion.kcName);
            activeIndicatorPanes.current.set(companion.key, paneId);
          } catch (e) {
            console.warn(`Failed to create indicator ${companion.key}:`, e);
          }
        } else {
          try { chart.overrideIndicator({ name: companion.kcName, calcParams: indicatorCalcParams(companion.kcName, ind) }); } catch {}
        }
      }
    }

    // Remove indicators that are no longer active
    for (const [type, paneId] of activeIndicatorPanes.current.entries()) {
      if (!currentActive.has(type)) {
        try {
          const isOverlay = OVERLAY_INDICATOR_IDS.has(type)||accountResearchIndicators(featureDefinitions).some(item=>item.id===type&&item.priceOverlay);
          let kcName = strengthLines.find(l=>l.name===type)?.name ?? COMPANION_KC_NAME[type] ?? KLINE_INDICATOR_MAP[type];
          if (!kcName) kcName = isOverlay ? "FALLBACK_OVERLAY" : "FALLBACK_OSCILLATOR";
          if (paneId) {
            chart.removeIndicator(paneId, kcName);
          }
        } catch {}
        readoutRef.current?.remove(type);
        activeIndicatorPanes.current.delete(type);
      }
    }
    const nextPaneIds = subpaneIds();
    if (nextPaneIds.size !== previousPaneIds.size || [...nextPaneIds].some(id => !previousPaneIds.has(id))) {
      const host = containerRef.current;
      if (host) paneLayoutRef.current.apply(chart, host.getBoundingClientRect().height || host.clientHeight, nextPaneIds);
      scheduleViewportReflow(true);
    }
    // Use DOM buttons above the native canvas so replay redraws cannot move or
    // invalidate the close hit area. Pane roots move with native resize/layout.
    const closeButtons: HTMLButtonElement[] = [];
    for (const [key, paneId] of activeIndicatorPanes.current) {
      const name = COMPANION_KC_NAME[key] ?? KLINE_INDICATOR_MAP[key];
      const strengthLine=strengthLines.find(l=>l.name===key);
      const marketLine=marketLines.find(l=>l.id===key);
      const pane = marketLine?{type:key,visibility:'showRaw' as const}:strengthLine?{type:STRENGTH_CHART,visibility:'showRaw' as const}:customIndicatorPane(name);
      const root = paneId ? chart.getDom?.(paneId, DomPosition.Main) : null;
      if (!pane || !root) continue;
      if (pane.visibility === "showRaw" && researchItems.some(item => item.id === pane.type && item.priceOverlay)) continue;
      const label = marketLine?marketLine.title:strengthLine?'累积强度 · '+strengthLine.title:`${accountResearchIndicators(featureDefinitions).find(item => item.id === pane.type)?.short ?? INDICATOR_CHIP_LABEL[pane.type] ?? pane.type} · ${pane.visibility === 'showRaw' ? '原值' : pane.visibility === 'showAverage' ? 'avg' : signedSums.find(x=>x.visibility===pane.visibility)?.label ?? 'avg₂'}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '×';
      const location=accountResearchIndicators(featureDefinitions).find(item=>item.id===pane.type)?.priceOverlay?'主图叠加':'副图';
      button.title = `关闭 ${label} ${location}，可从指标菜单恢复`;
      button.setAttribute('aria-label', `关闭 ${label} ${location}`);
      button.className = 'absolute right-2 top-1 z-20 flex h-5 w-5 items-center justify-center rounded text-sm text-muted-foreground hover:bg-accent hover:text-destructive';
      button.addEventListener('pointerdown', event => event.stopPropagation());
      button.addEventListener('mousedown', event => event.stopPropagation());
      button.addEventListener('click', event => {
        event.stopPropagation();
        if(marketLine){setIndicators(previous=>previous.filter(i=>i.type!==key));return;}
        setIndicators(previous => migrateResearchIndicators(previous).map(ind => ind.type !== pane.type ? ind : strengthLine ? {...ind,strength:{...ind.strength,lines:{...ind.strength?.lines,[strengthLine.key]:false}}} : { ...ind, [pane.visibility]: false }));
      });
      root.appendChild(button);
      closeButtons.push(button);
    }
    return () => { closeButtons.forEach(button => button.remove()); };
  }, [indicators, featureDefinitions, setIndicators, scheduleViewportReflow, fiveMinuteAcceleration]);

  useEffect(()=>{
    for(const line of strengthLines)if(activeIndicatorPanes.current.has(line.name))
      chartRef.current?.overrideIndicator({name:line.name,extendData:strengthChart.data??null});
  },[strengthChart.data]);
  useEffect(()=>{
    marketLines.forEach((l,i)=>{
      if(activeIndicatorPanes.current.has(l.id))chartRef.current?.overrideIndicator({name:l.name,extendData:marketCharts[i].data??null});
    });
  },[broadChart.data,relativeChart.data]);

  useEffect(()=>{
    if (!activeIndicatorPanes.current.has(CLEAN_ACCELERATION_1116_ID)) return;
    chartRef.current?.overrideIndicator({name:CLEAN_ACCELERATION_1116_INDICATOR,extendData:accelerationInput});
  },[accelerationInput]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const ind of technicalIndicators) {
      const name = KLINE_INDICATOR_MAP[ind.type];
      if (isChartAdx(ind)) {
        const names = visibleIndicatorCompanions(ind).map(c => c.kcName);
        if (ind.showRaw !== false) names.push(name);
        for (const kcName of names) chart.overrideIndicator({name:kcName, extendData:technicalHistory.history});
      } else {
        applyTechnicalHistory(chart,activeIndicatorPanes.current.get(ind.type),name,technicalHistory.history);
        if (ind.type === 'DSP') applyTechnicalHistory(chart,activeIndicatorPanes.current.get('DSP#A'),'DSP_A_CUSTOM',technicalHistory.history);
      }
    }
  }, [technicalIndicators, technicalHistory.history]);
  useEffect(()=>{
    if(maturityEnabled)chartRef.current?.overrideIndicator({name:'TREND_MATURITY',extendData:maturityHistory.history});
  },[indicators,maturityEnabled,maturityHistory.history]);

  // Pane colors sampled from the supplied Binance light/dark references.
  // Neutral surfaces and clear gutters carry the hierarchy; charts keep their colors.
  // Read DOM order because restoring a hidden pane appends it in the native chart.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const surfaces = theme === 'light'
      ? ['linear-gradient(180deg, #FFFFFF 0%, #FAFDFF 100%)', 'linear-gradient(180deg, #F5FAFE 0%, #F5FAFE 100%)']
      : ['linear-gradient(180deg, #181A1F 0%, #181D25 100%)', 'linear-gradient(180deg, #19202A 0%, #19202A 100%)'];
    const roots = [...new Set([...activeIndicatorPanes.current.values()])]
      .filter((id): id is string => !!id && id !== 'candle_pane')
      .map(id => chart.getDom?.(id, DomPosition.Root))
      .filter((root): root is HTMLElement => !!root)
      .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    const previous = roots.map(root => root.style.backgroundImage);
    roots.forEach((root, index) => { root.style.backgroundImage = surfaces[index % surfaces.length]; });
    return () => { roots.forEach((root, index) => { root.style.backgroundImage = previous[index]; }); };
  }, [indicators, theme]);

  // 【用户要求】CBI-2 的动量要剔除 BTC：BTC 对照 K 线取到后重算（参数第二位是数据版本号，变了 klinecharts 才会重算）
  const indicatorsForBtcRef = useRef(indicators);
  indicatorsForBtcRef.current = indicators;
  useEffect(() => {
    const refresh = () => {
      const chart = chartRef.current;
      if (!chart) return;
      for (const ind of indicatorsForBtcRef.current) {
        if (!ind.enabled) continue;
        const names = [...(ind.showRaw === false || COMPANION_ONLY.has(ind.type) ? [] : [KLINE_INDICATOR_MAP[ind.type]]), ...visibleIndicatorCompanions(ind).map(c => c.kcName)];
        for (const name of names) {
          if (name !== "CBI2_CUSTOM" && name !== "DSP_OVERLAY_AVG_CUSTOM" && !researchIndicatorForKc(name)) continue;
          try { chart.overrideIndicator({ name, calcParams: indicatorCalcParams(name, ind) }); } catch {}
        }
      }
    };
    const btc = subscribeBtcReference(refresh);
    const history = subscribeResearchHistory(refresh);
    const atiMetadata=subscribeAti6hMarketData(refresh);
    const calibration = subscribeAvgCalibration(refresh);
    const computation = chartApiRef && !analysisMode ? subscribeChartComputation(() => chartApiRef.current?.refreshIndicators?.()) : () => {};
    return () => { btc(); history(); atiMetadata(); calibration(); computation(); };
  }, []);

  // ============================================================
  // Drawing tool activation — binds to klinecharts overlay API
  // ============================================================
  const stayInDrawingRef = useRef(false);

  const handleToolChange = useCallback((tool: string | null, opts?: { stayInDrawing?: boolean }) => {
    setActiveDrawingTool(tool);
    if (opts?.stayInDrawing !== undefined) stayInDrawingRef.current = opts.stayInDrawing;
    const chart = chartRef.current;
    if (!chart) return;

    if (!tool) {
      // Exiting drawing mode — remove any in-progress (unfinished) overlay
      // klinecharts auto-cleans unfinished overlays when we don't create a new one
      return;
    }

    const overlayName = OVERLAY_MAP[tool];
    if (overlayName) {
      chart.createOverlay({
        name: overlayName,
        mode: "weak_magnet",
        onDrawEnd: () => {
          // Auto-reset tool after drawing completes (unless stay-in-drawing mode)
          if (!stayInDrawingRef.current) {
            setActiveDrawingTool(null);
          } else {
            // In stay mode, immediately start a new overlay of the same type
            setTimeout(() => {
              const c = chartRef.current;
              if (c && overlayName) {
                c.createOverlay({
                  name: overlayName,
                  mode: "weak_magnet",
                  onDrawEnd: () => {
                    if (!stayInDrawingRef.current) setActiveDrawingTool(null);
                  },
                } as any);
              }
            }, 50);
          }
        },
      } as any);
    }
  }, []);

  const handleClearDrawings = useCallback(() => {
    const chart = chartRef.current;
    if (chart) {
      chart.removeOverlay();
      setActiveDrawingTool(null);
    }
  }, []);

  const handleToggleDrawingsVisible = useCallback(() => {
    setDrawingsVisible((prev) => {
      const newVal = !prev;
      const chart = chartRef.current;
      if (chart) {
        chart.overrideOverlay({ visible: newVal });
      }
      return newVal;
    });
  }, []);

  // ============================================================
  // ESC key & right-click to cancel drawing mode
  // ============================================================
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeDrawingTool) {
        const chart = chartRef.current;
        if (chart) {
          // Remove any in-progress overlay by creating nothing
          chart.removeOverlay();
          // Re-add completed trade markers / order lines will re-render via effects
        }
        setActiveDrawingTool(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeDrawingTool]);

  // Right-click on chart cancels drawing
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handler = (e: MouseEvent) => {
      if (activeDrawingTool) {
        e.preventDefault();
        setActiveDrawingTool(null);
      }
    };
    el.addEventListener("contextmenu", handler);
    return () => el.removeEventListener("contextmenu", handler);
  }, [activeDrawingTool]);

  // Pick mode: click on chart to pick crosshair price
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !pickMode) return;
    const handler = () => {
      if (crosshairPriceRef.current != null && onPricePicked) {
        onPricePicked(crosshairPriceRef.current);
      }
    };
    el.addEventListener("click", handler);
    return () => el.removeEventListener("click", handler);
  }, [pickMode, onPricePicked]);

  // ============================================================
  // Price info — header moved to global TickerBar
  // ============================================================

  return (
    <div data-chart-indicator-host className="relative flex h-full min-h-0 min-w-0 flex-col bg-card">
      {marketCharts.map((chart,i)=>chart.notice?<button key={i} type="button" style={{bottom:52+i*24}}
        className="absolute left-2 z-20 max-w-[85%] truncate rounded bg-card/95 px-2 py-1 text-[11px] text-muted-foreground"
        title={chart.notice} disabled={chart.notice==='计算中…'} onClick={chart.retry}>
        {marketLines[i].title} · {chart.notice}{chart.notice!=='计算中…'?' · 重试':''}
      </button>:null)}
      {strengthIndicator&&strengthChart.notice&&<button type="button"
        className="absolute bottom-6 left-2 z-20 max-w-[85%] truncate rounded bg-card/95 px-2 py-1 text-[11px] text-muted-foreground"
        title={strengthChart.notice} disabled={['计算中…','历史样本排名'].includes(strengthChart.notice)} onClick={strengthChart.retry}>
        累积强度 · {strengthChart.notice}{!['计算中…','历史样本排名'].includes(strengthChart.notice)?' · 重试':''}
      </button>}
      {maturityEnabled&&(!maturityActive||maturityHistory.loading||maturityHistory.error)&&
        <button type="button" className="absolute top-8 left-2 z-20 rounded bg-card/95 px-2 py-1 text-xs text-muted-foreground"
          disabled={!maturityHistory.error} title={maturityHistory.error??undefined} onClick={maturityHistory.retry}>
          趋势成熟度 ADX · {!maturityActive?'请使用原始 5m 盘面':maturityHistory.error?'历史加载失败，点击重试':'加载 180 天对照样本…'}
        </button>}
      {technicalHistory.error && !loadingOlder && (
        <button type="button" className="absolute top-1 left-1/2 -translate-x-1/2 z-30 rounded bg-card px-2 text-xs text-primary"
          title={technicalHistory.error} onClick={technicalHistory.retry}>指标历史加载失败，点击重试</button>
      )}
      {loadingOlder && (
        <div className="absolute top-1 left-1/2 -translate-x-1/2 z-30 text-[10px] text-primary animate-pulse font-mono px-2 py-0.5 rounded bg-card/80 border border-border/50">
          加载更早数据...
        </div>
      )}

      <ChartReadout ref={readoutRef} expanded={readoutOpen} onToggle={toggleReadout} hasData={data.length > 0}
        precision={pricePrecision} timezone={timezone} transform={displayTimestampTransform}>
        <div className="relative flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="指标"
            aria-expanded={showIndicatorPanel}
            data-chart-indicator-trigger
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setShowIndicatorPanel((prev) => !prev);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium transition-all duration-150 ease-out origin-top active:scale-[0.98] ${
              showIndicatorPanel
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span className="chart-action-label">指标</span>
            {indicators.length > 0 && <span aria-hidden className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">{indicators.length}</span>}
          </button>

          {!analysisMode && (
            <>
              {/* Show order lines toggle */}
              <button
                type="button"
                onClick={() => setShowOrderLines((prev) => !prev)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium transition-colors duration-150 ease-out active:scale-[0.98] ${
                  showOrderLines
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
                }`}
                aria-label="挂单" aria-pressed={showOrderLines}
                title={showOrderLines ? "隐藏挂单线" : "显示挂单线"}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                <span className="chart-action-label">挂单</span>
              </button>

              {/* Show/hide trade markers toggle */}
              <button
                type="button"
                onClick={() => setShowTradeMarkers((prev) => !prev)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium transition-colors duration-150 ease-out active:scale-[0.98] ${
                  showTradeMarkers
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
                }`}
                aria-label="标记" aria-pressed={showTradeMarkers}
                title={showTradeMarkers ? "隐藏交易标记" : "显示交易标记"}
              >
                {showTradeMarkers ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span className="chart-action-label">标记</span>
              </button>
            </>
          )}

          <IndicatorMenu
            open={showIndicatorPanel}
            mbi2ChartMinutes={mbi2ChartMinutes}
            onClose={() => setShowIndicatorPanel(false)}
            indicators={indicators}
            onIndicatorsChange={setIndicators}
          />
        </div>
        {layoutControls}
      </ChartReadout>
      {/* Chart area with toolbar */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        <div
          ref={containerRef}
          data-chart-indicator-boundary
          className="absolute inset-0"
          style={{
            left: analysisMode ? 0 : 34,
            backgroundColor: theme === "light" ? "#FFFFFF" : "#181A1F",
            cursor: activeDrawingTool || pickMode ? "crosshair" : "default",
          }}
        />

        {!analysisMode && (
          <DrawingToolbar
            activeTool={activeDrawingTool}
            onToolChange={handleToolChange}
            onClearDrawings={handleClearDrawings}
            drawingsVisible={drawingsVisible}
            onToggleDrawingsVisible={handleToggleDrawingsVisible}
          />
        )}


      </div>
    </div>
  );
}

function areChartPropsEqual(prev: Props, next: Props) {
  const prevLen = prev.data.length;
  const nextLen = next.data.length;

  const prevFirst = prevLen > 0 ? prev.data[0].time : 0;
  const nextFirst = nextLen > 0 ? next.data[0].time : 0;
  const prevLast = prevLen > 0 ? prev.data[prevLen - 1] : null;
  const nextLast = nextLen > 0 ? next.data[nextLen - 1] : null;

  const sameDataShape = (prev.analysisMode || next.analysisMode)
    ? prev.data === next.data
    : prevLen === nextLen &&
      prevFirst === nextFirst &&
      (prevLast?.time ?? 0) === (nextLast?.time ?? 0) &&
      (prevLast?.open ?? 0) === (nextLast?.open ?? 0) &&
      (prevLast?.high ?? 0) === (nextLast?.high ?? 0) &&
      (prevLast?.low ?? 0) === (nextLast?.low ?? 0) &&
      (prevLast?.close ?? 0) === (nextLast?.close ?? 0) &&
      (prevLast?.volume ?? 0) === (nextLast?.volume ?? 0) &&
      prevLast?.cba2Closed === nextLast?.cba2Closed;

  return (
    sameDataShape &&
    prev.layoutControls === next.layoutControls &&
    prev.symbol === next.symbol &&
    prev.viewportRevision === next.viewportRevision &&
    prev.accelerationClock === next.accelerationClock &&
    prev.accelerationSource === next.accelerationSource &&
    prev.loadingOlder === next.loadingOlder &&
    prev.rawSymbol === next.rawSymbol &&
    prev.pricePrecision === next.pricePrecision &&
    prev.quantityPrecision === next.quantityPrecision &&
    prev.tradeHistory === next.tradeHistory &&
    prev.displayTimestampTransform === next.displayTimestampTransform &&
    prev.onLoadOlder === next.onLoadOlder &&
    prev.pendingOrders === next.pendingOrders &&
    prev.onCancelOrder === next.onCancelOrder &&
    prev.onCrosshairPriceChange === next.onCrosshairPriceChange &&
    prev.pickMode === next.pickMode &&
    prev.onPricePicked === next.onPricePicked &&
    prev.analysisMode === next.analysisMode &&
    prev.onAnalysisRenderReady === next.onAnalysisRenderReady &&
    prev.analysisAnnotations === next.analysisAnnotations &&
    prev.analysisFocusTime === next.analysisFocusTime &&
    prev.analysisFitAll === next.analysisFitAll &&
    prev.analysisVisibleStartTime === next.analysisVisibleStartTime &&
    prev.analysisVisibleEndTime === next.analysisVisibleEndTime &&
    prev.draggablePriceLines === next.draggablePriceLines &&
    prev.onDragPriceLine === next.onDragPriceLine &&
    prev.draggableVerticalLines === next.draggableVerticalLines &&
    prev.onDragVerticalLine === next.onDragVerticalLine &&
    prev.onSelectVerticalLine === next.onSelectVerticalLine &&
    prev.timezone === next.timezone
  );
}

export const CandlestickChart = memo(CandlestickChartComponent, areChartPropsEqual);
export default CandlestickChart;
