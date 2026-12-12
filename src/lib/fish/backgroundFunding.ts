import type { BackgroundBar } from './backgroundRisk';

const MAX_AGE = 24 * 3600_000;
const STEP = 300_000;
interface Funding { fundingTime:number; rate:number }

/** Each candle sees only funding already published by its close. Unavailable history remains absent. */
export function attachBackgroundFunding<T extends BackgroundBar>(bars:readonly T[], events:readonly Funding[]):T[] {
  const ordered = events.filter(e => Number.isFinite(e.rate) && Number.isFinite(e.fundingTime))
    .sort((a,b) => a.fundingTime - b.fundingTime);
  let i = 0;
  return bars.map(bar => {
    const close = bar.openTime + STEP;
    while (i < ordered.length && ordered[i].fundingTime <= close) i++;
    const last = ordered[i - 1];
    if (!last || close - last.fundingTime > MAX_AGE || Number.isFinite(bar.fundingRate)) return bar;
    return {...bar, fundingRate:last.rate};
  });
}
