import type { QualityAdditionFill } from './qualityAddition';

/** Imported simulations may scale executed lots but leave calculator snapshots in model units.
 * Only convert repeated, consistent unit mismatches. Never rewrite an execution or its source. */
export function reportFills(fills:readonly QualityAdditionFill[]):readonly QualityAdditionFill[]{
  if(fills.length<2)return fills;
  const scales=fills.map(f=>{
    const z=f.sizing;
    if(!z||f.executedAt!=null||!(z.coinsBefore>0))return NaN;
    return f.quantity/(z.baseCoins+z.mirrorCoins);
  });
  const k=scales[0];
  if(Math.abs(k-1)<1e-8||!scales.every(v=>Number.isFinite(v)&&v>0&&Math.abs(v/k-1)<1e-7))return fills;
  return fills.map(f=>{
    const s=f.sizing!,l=f.ledger;
    return {...f,sizing:{...s,coinsBefore:s.coinsBefore*k,baseCoins:s.baseCoins*k,mirrorCoins:s.mirrorCoins*k,
      mirrorUsed:s.mirrorUsed*k,mirrorAvailableBefore:s.mirrorAvailableBefore==null?undefined:s.mirrorAvailableBefore*k,
      coverageGap:s.coverageGap==null?undefined:s.coverageGap*k},
      ...(l?{ledger:{...l,costBefore:l.costBefore*k,realizedBefore:l.realizedBefore*k,mirrorQuantityBefore:l.mirrorQuantityBefore*k}}:{})};
  });
}
