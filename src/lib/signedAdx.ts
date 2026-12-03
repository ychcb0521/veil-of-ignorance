/** Signed Wilder direction plus the weighted period return in percentage points. */
export function signedAdx(high: ArrayLike<number>, low: ArrayLike<number>, close: ArrayLike<number>, period: number, weight: number): Float64Array {
  const values = new Float64Array(close.length).fill(NaN);
  const firstScore = 2 * period - 1;
  let start = 0, positive = 0, negative = 0, direction = 0;
  for (let i = 0; i < close.length; i++) {
    if (!Number.isFinite(high[i]) || !Number.isFinite(low[i]) || !Number.isFinite(close[i])) {
      start = i + 1;
      positive = negative = direction = 0;
      continue;
    }
    const offset = i - start;
    if (offset === 0) continue;
    const up = high[i] - high[i - 1];
    const down = low[i - 1] - low[i];
    if (offset > period) {
      positive -= positive / period;
      negative -= negative / period;
    }
    if (up > 0 && up > down) positive += up;
    if (down > 0 && down > up) negative += down;
    if (offset < period) continue;
    // The common true-range divisor cancels from the directional ratio.
    const total = positive + negative;
    const dx = total > 0 ? 100 * (positive - negative) / total : 0;
    if (offset <= firstScore) direction += dx / period;
    else direction += (dx - direction) / period;
    const base = close[i - period];
    if (offset >= firstScore && base > 0) values[i] = direction + weight * 100 * (close[i] / base - 1);
  }
  return values;
}
