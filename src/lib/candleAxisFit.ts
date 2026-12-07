import type { Chart } from 'klinecharts';

/**
 * 主图价格轴只按 K 线自适应，远离价格的指标线不再把 K 线压扁。
 *
 * 【用户要求】2026-12-07 从持仓点进盘面时，K 线突然被压成一条线（AKEUSDT：价格约 0.00052，
 * 坐标却拉到 0.0001–0.0009）。KlineCharts 9.8 计算主图坐标时会把主图上所有指标的全部数值都算进去，
 * 防守线、固定上轨这类价格叠加线一旦离现价很远，坐标就被撑大。
 *
 * 规则：可见 K 线的高低点决定坐标；指标数值只有落在「K 线区间上下各再一个区间高度」以内才参与，
 * 更远的线照常绘制但不撑大坐标（超出部分画在图外）。明确指定的 minValue / maxValue（全部纳入时的挂单边界）照常纳入。
 * 只改主图这一根轴，不动副图；面积图、对数和百分比坐标保持原生算法。
 */
type Range = { from: number; to: number; range: number; realFrom: number; realTo: number; realRange: number };
type AxisLike = {
  calcRange: () => Range;
  getType?: () => string;
  getParent?: () => { getOptions?: () => { gap?: { top?: number; bottom?: number } }; getYAxisWidget?: () => { getBounding?: () => { height: number } } | null };
  __veilCandleFit?: true;
};
type IndicatorLike = { figures?: { key: string }[]; result?: Record<string, unknown>[]; minValue?: number | null; maxValue?: number | null };
type ChartInternals = { getDrawPaneById?: (id: string) => { getAxisComponent?: () => AxisLike } | null };

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** 可见 K 线区间 + 附近的指标数值；没有可见 K 线时返回 undefined（用原生算法）。 */
export function candleFitBounds(
  candles: readonly { low: number; high: number }[],
  indicators: readonly { values: readonly number[]; specifyMin?: number | null; specifyMax?: number | null }[],
): { min: number; max: number } | undefined {
  let low = Infinity, high = -Infinity;
  for (const bar of candles) {
    if (finite(bar.low)) low = Math.min(low, bar.low);
    if (finite(bar.high)) high = Math.max(high, bar.high);
  }
  if (!(low <= high)) return;
  const span = Math.max(high - low, Math.abs(high) * 0.01);
  const floor = low - span, ceiling = high + span;
  let min = low, max = high;
  for (const indicator of indicators) {
    for (const value of indicator.values) {
      if (value >= floor && value <= ceiling) { min = Math.min(min, value); max = Math.max(max, value); }
    }
    if (finite(indicator.specifyMin)) min = Math.min(min, indicator.specifyMin);
    if (finite(indicator.specifyMax)) max = Math.max(max, indicator.specifyMax);
  }
  return { min, max };
}

export function fitCandleAxisToPrice(chart: Chart): void {
  const axis = (chart as unknown as ChartInternals).getDrawPaneById?.('candle_pane')?.getAxisComponent?.();
  if (!axis || typeof axis.calcRange !== 'function' || axis.__veilCandleFit) return;
  const native = axis.calcRange.bind(axis);
  axis.__veilCandleFit = true;
  axis.calcRange = () => {
    const original = native();
    try {
      if ((axis.getType?.() ?? 'normal') !== 'normal' || chart.getStyles().candle.type === 'area') return original;
      const list = chart.getDataList();
      const { from, to } = chart.getVisibleRange();
      const start = Math.max(0, from), end = Math.min(list.length, to);
      if (end <= start) return original;
      const map = chart.getIndicatorByPaneId('candle_pane') as Map<string, IndicatorLike> | null;
      const indicators = [...(map?.values() ?? [])].map(indicator => {
        const values: number[] = [];
        const keys = (indicator.figures ?? []).map(figure => figure.key);
        for (let index = start; index < end; index++) {
          const row = indicator.result?.[index];
          if (row) for (const key of keys) { const value = row[key]; if (finite(value)) values.push(value); }
        }
        return { values, specifyMin: indicator.minValue, specifyMax: indicator.maxValue };
      });
      const bounds = candleFitBounds(list.slice(start, end), indicators);
      if (!bounds) return original;
      const options = axis.getParent?.()?.getOptions?.();
      const height = axis.getParent?.()?.getYAxisWidget?.()?.getBounding?.()?.height ?? 0;
      const rate = (value: number | undefined, fallback: number) => {
        const raw = value ?? fallback;
        return raw >= 1 ? (height > 0 ? raw / height : fallback) : raw;
      };
      const top = rate(options?.gap?.top, 0.2), bottom = rate(options?.gap?.bottom, 0.1);
      let { min, max } = bounds;
      if (max - min <= 0) { const pad = Math.abs(max) * 0.001 || 1e-8; min -= pad; max += pad; }
      const range = max - min;
      const next = { from: min - range * bottom, to: max + range * top };
      // 原生范围本来就不比按 K 线算的大（没有远处的指标线）时保持原样，避免任何细微改变。
      if (next.from <= original.from + 1e-12 * Math.abs(original.from) && next.to >= original.to - 1e-12 * Math.abs(original.to)) return original;
      const span = next.to - next.from;
      return { from: next.from, to: next.to, range: span, realFrom: next.from, realTo: next.to, realRange: span };
    } catch {
      return original;
    }
  };
}
