import type {FishMarket} from './exchanges';

/** Recently eligible and newly listed contracts come first. Periodically check the other
 * contracts as well: turnover can rise and a previous wick can leave the lookback window. */
export function captureMarketOrder(markets:FishMarket[], filtered:ReadonlySet<string>) {
  if (!filtered.size) return markets;
  const first:FishMarket[]=[], rest:FishMarket[]=[];
  for (const m of markets) (filtered.has(m.instrument) ? rest : first).push(m);
  const ordered:FishMarket[]=[];
  let j=0;
  for (const m of first) {
    ordered.push(m);
    if (ordered.length % 4 === 3 && j < rest.length) ordered.push(rest[j++]);
  }
  return ordered.concat(rest.slice(j));
}
