import { cumulativeStrength } from './fish/cumulativeStrength';

export const NET_DD = 'NET_DRAWDOWN';
export const NET_RANK = 'NET_PERCENTILE';
export const isNetPane = (id?: string) => id === NET_DD || id === NET_RANK;
export const isNetFeature = (id?: string) => id === 'net-drawdown-v1' || id === 'net-percentile-v1';

// A trailing window over *complete net readings*. Equal observations share the upper rank.
export function rollingNet(raw: Float64Array, times: Float64Array | undefined, step: number,
  integralHours: number, windowHours: number, percentile: boolean) {
  const out = new Float64Array(raw.length).fill(NaN);
  const size = Math.ceil(Math.round(windowHours * 3600000) / step);
  if (!Number.isSafeInteger(size) || size < 1 || size > raw.length) return out;
  const net = cumulativeStrength(Array.from(raw), step, integralHours, 'net', times && Array.from(times));
  const sorted: number[] = [];
  function upper(x: number) {
    let lo = 0, hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  for (let i = 0; i < net.length; i++) {
    const v = net[i];
    if (times && i && times[i] - times[i-1] !== step) sorted.length = 0;
    if (v == null) { sorted.length = 0; continue; }
    if (sorted.length === size) sorted.splice(upper(net[i-size]!) - 1, 1);
    const pos = upper(v);
    sorted.splice(pos, 0, v);
    if (sorted.length < size) continue;
    const peak = sorted[size-1];
    if (percentile) out[i] = 100 * (pos+1) / size;
    else if (peak > 0) out[i] = 100 * (peak-v) / peak;
  }
  return out;
}
