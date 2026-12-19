import { useReplayIndicatorHistory } from '@/hooks/useReplayIndicatorHistory';
import { Component, useMemo, type ReactNode } from 'react';
import { CandlestickChart, type AnalysisChartAnnotations, type AnalysisDraggablePriceLine, type AnalysisDraggableVerticalLine } from '@/components/CandlestickChart';
import type {AccelerationMarketSource} from '@/hooks/useCleanAccelerationMinutes';
import type { KlineData } from '@/hooks/useBinanceData';
import {
  normalizeReplayKlines,
  sliceReplayKlines,
  sliceReplayKlinesForAnalysis,
} from '@/lib/replayKlineWindow';
import type { ChartMarker, PriceLine, TimeBoundPriceLine, VerticalLine } from './ReplayCandleChart';

interface Props {
  klines: KlineData[];
  currentTime: number;
  intervalMs: number;
  symbol: string;
  marketSource?: AccelerationMarketSource;
  markers?: ChartMarker[];
  priceLines?: PriceLine[];
  timeBoundPriceLines?: TimeBoundPriceLine[];
  verticalLines?: VerticalLine[];
  historyCandles?: number;
  /** Optional viewport anchor. `currentTime` still controls which future annotations are hidden. */
  viewportCenterTime?: number | null;
  /** 透传给主图的时区；不传则沿用 CandlestickChart 默认（Asia/Shanghai）。 */
  timezone?: string;
  /** 战役详情：保留全部 K 线，并把指定的初始时间范围缩放到铺满视口。 */
  fitAll?: boolean;
  /** Keep all prefetched bars available when the initial view shows a shorter range. */
  retainFullHistory?: boolean;
  /** fitAll 时首次铺满的时间范围；完整 klines 仍保留，缩小后可查看范围外数据。 */
  initialVisibleStartTime?: number | null;
  initialVisibleEndTime?: number | null;
  /** 是否显示最新价水平线；战役截取盘面默认关闭，避免干扰复盘标注。 */
  showLastPriceLine?: boolean;
  /** 可拖动的横向价格线（What-if 对冲/止盈触发价）。 */
  draggablePriceLines?: AnalysisDraggablePriceLine[];
  /** 拖动结束回调：返回线 id 和新价格。 */
  onDragPriceLine?: (id: string, price: number) => void;
  /** 可拖动的竖向时间线（What-if leg 开/平时间）。 */
  draggableVerticalLines?: AnalysisDraggableVerticalLine[];
  /** 拖动结束回调：返回线 id 和新时间戳。 */
  onDragVerticalLine?: (id: string, time: number) => void;
  /** 点击或拖动盘面竖线时，返回线 id。 */
  onSelectVerticalLine?: (id: string) => void;
  /** 点击可点选的限时价格线（委托线）时，返回它的 selectId。 */
  onSelectTimeBoundPriceLine?: (id: string) => void;
  /** 原生蜡烛、视窗与标注都已提交并画完时回调（批量导出据此截图）。 */
  onRenderReady?: () => void;
  onRenderError?: (error: Error) => void;
}

class ReplayChartRenderBoundary extends Component<{ children: ReactNode; onError: (error: Error) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { this.props.onError(error); }
  render() { return this.state.failed ? null : this.props.children; }
}

function inferReplayPricePrecision(
  data: KlineData[],
  markers: ChartMarker[],
  priceLines: PriceLine[],
  timeBoundPriceLines: TimeBoundPriceLine[],
) {
  let sum = 0;
  let count = 0;
  const append = (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return;
    sum += value;
    count += 1;
  };
  for (const item of data) {
    append(item.open);
    append(item.high);
    append(item.low);
    append(item.close);
  }
  for (const marker of markers) append(marker.price);
  for (const line of priceLines) append(line.price);
  for (const line of timeBoundPriceLines) append(line.price);

  if (count === 0) return 2;
  const reference = sum / count;
  if (reference >= 1000) return 2;
  if (reference >= 100) return 3;
  if (reference >= 1) return 4;
  if (reference >= 0.1) return 6;
  if (reference >= 0.01) return 7;
  return 8;
}

export function ReplayKlineChart({
  klines,
  currentTime,
  intervalMs,
  symbol,
  marketSource,
  markers = [],
  priceLines = [],
  timeBoundPriceLines = [],
  verticalLines = [],
  historyCandles = 720,
  viewportCenterTime = null,
  timezone,
  fitAll = false,
  retainFullHistory = false,
  initialVisibleStartTime = null,
  initialVisibleEndTime = null,
  showLastPriceLine = true,
  draggablePriceLines,
  onDragPriceLine,
  draggableVerticalLines,
  onDragVerticalLine,
  onSelectVerticalLine,
  onSelectTimeBoundPriceLine,
  onRenderReady,
  onRenderError,
}: Props) {
  const normalizedKlines = useMemo(() => normalizeReplayKlines(klines), [klines]);

  const replayData = useMemo(() => {
    // Campaign pages prefetch up to 51x context, but the chart only commits the
    // active viewport plus overscan. This keeps 1m drag/zoom responsive while
    // range presets can still expand instantly from the prefetched snapshot.
    if (
      fitAll
      && !retainFullHistory
      && typeof initialVisibleStartTime === 'number'
      && typeof initialVisibleEndTime === 'number'
    ) {
      return sliceReplayKlinesForAnalysis(
        normalizedKlines,
        initialVisibleStartTime,
        initialVisibleEndTime,
        intervalMs,
      );
    }
    if (fitAll) return normalizedKlines;
    return sliceReplayKlines(normalizedKlines, currentTime, historyCandles, viewportCenterTime);
  }, [
    currentTime,
    fitAll,
    historyCandles,
    initialVisibleEndTime,
    initialVisibleStartTime,
    intervalMs,
    normalizedKlines,
    retainFullHistory,
    viewportCenterTime,
  ]);

  const history = useReplayIndicatorHistory(
    fitAll ? symbol : '', intervalMs, marketSource, normalizedKlines, replayData,
  );

  const pricePrecision = useMemo(
    () => inferReplayPricePrecision(replayData, markers, priceLines, timeBoundPriceLines),
    [replayData, markers, priceLines, timeBoundPriceLines],
  );

  const annotations = useMemo<AnalysisChartAnnotations>(() => {
    if (replayData.length === 0) return {};
    const latestCandleTime = replayData[replayData.length - 1].time;
    const dataEndTime = latestCandleTime + intervalMs;
    const cursorLine: VerticalLine = {
      time: Math.min(currentTime, latestCandleTime),
      color: 'rgba(240, 185, 11, 0.72)',
      width: 0.8,
    };

    return {
      markers: markers.filter(marker => marker.time <= currentTime),
      priceLines: priceLines.filter(line => !line.dim),
      timeBoundPriceLines: timeBoundPriceLines
        .filter(line => line.startTime <= currentTime)
        .map(line => ({
          ...line,
          endTime: Math.min(line.endTime, dataEndTime, currentTime),
          dim: line.dim,
        })),
      verticalLines: [
        ...verticalLines.filter(line => line.alwaysVisible || line.time <= currentTime),
        // A static campaign viewport is not a playback clock. Its reference
        // cursor can fall after the actual sale and look like another exit.
        ...(!fitAll ? [cursorLine] : []),
      ],
    };
  }, [currentTime, fitAll, intervalMs, markers, priceLines, replayData, timeBoundPriceLines, verticalLines]);

  if (replayData.length === 0) {
    return (
      <div className="h-full w-full flex items-center justify-center text-muted-foreground text-xs">
        无 K 线数据
      </div>
    );
  }

  const chart = (
    <CandlestickChart
      data={history.data}
      symbol={symbol}
      rawSymbol={symbol}
      accelerationClock={Math.floor(currentTime/60_000)*60_000}
      accelerationSource={marketSource}
      pricePrecision={pricePrecision}
      quantityPrecision={3}
      analysisMode
      analysisAnnotations={annotations}
      analysisFocusTime={viewportCenterTime ?? currentTime}
      analysisFitAll={fitAll}
      analysisVisibleStartTime={initialVisibleStartTime}
      analysisVisibleEndTime={initialVisibleEndTime}
      showLastPriceLine={showLastPriceLine}
      draggablePriceLines={draggablePriceLines}
      onDragPriceLine={onDragPriceLine}
      draggableVerticalLines={draggableVerticalLines}
      onDragVerticalLine={onDragVerticalLine}
      onSelectVerticalLine={onSelectVerticalLine}
      onSelectTimeBoundPriceLine={onSelectTimeBoundPriceLine}
      onAnalysisRenderReady={history.loading ? undefined : onRenderReady}
      timezone={timezone}
    />
  );
  const pane = onRenderError ? <ReplayChartRenderBoundary onError={onRenderError}>{chart}</ReplayChartRenderBoundary> : chart;
  if (!history.error && !history.limited) return pane;
  return <div className="relative h-full w-full">
    {pane}
    <div className="absolute right-2 top-10 z-10 rounded bg-background/95 px-2 py-1 text-xs text-muted-foreground" role="status">
      {history.error ? <>指标历史加载失败 <button type="button" className="underline" onClick={history.retry}>重试</button></>
        : '指标预加载已达 12,000 根，较长窗口可能不完整'}
    </div>
  </div>;
}
