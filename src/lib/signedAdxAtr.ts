/** v1: Wilder-smoothed signed DI spread. Independent of signedAdx and its return term. */
export function signedAdxAtr(high: ArrayLike<number>, low: ArrayLike<number>, close: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(close.length).fill(NaN);
  if (!Number.isSafeInteger(period) || period < 1) return out;
  const first = 2 * period - 1;
  let start = 0, positive = 0, negative = 0, range = 0, score = 0;
  for (let i = 0; i < close.length; i++) {
    if (!Number.isFinite(high[i]) || !Number.isFinite(low[i]) || !Number.isFinite(close[i])) {
      start = i + 1;
      positive = negative = range = score = 0;
      continue;
    }
    const offset = i - start;
    if (!offset) continue;
    const up = high[i] - high[i - 1], down = low[i - 1] - low[i];
    const tr = Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]));
    // The common factor 1/n in the Wilder averages cancels in the DI spread.
    if (offset > period) {
      positive -= positive / period;
      negative -= negative / period;
      range -= range / period;
    }
    if (up > 0 && up > down) positive += up;
    if (down > 0 && down > up) negative += down;
    range += tr;
    if (offset < period) continue;
    const spread = range > 0 ? 100 * (positive - negative) / range : 0;
    if (offset <= first) {
      score += spread;
      if (offset === first) score /= period;
    } else score += (spread - score) / period;
    if (offset >= first) out[i] = score;
  }
  return out;
}
