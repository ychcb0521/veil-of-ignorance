import type {ResearchBar} from '../deepRsa/window';
import {directionalTwoAdx,directionalTwoAdxHistory} from '../directionalTwoAdx';
import {FishError,validateFishBars} from './shared';

export const HOUR_MS=3600000;
export const HOURLY_ADX_BARS=directionalTwoAdxHistory(14,3);

// Shorter contiguous histories can still have a valid reading for a newly listed market.
export function hourlyAdxRaw(bars:readonly ResearchBar[],signalTime:number):number|null {
  const cut=Math.floor(signalTime/HOUR_MS)*HOUR_MS;
  const rows=bars.filter(b=>b.openTime>=cut-HOURLY_ADX_BARS*HOUR_MS && b.openTime<cut);
  validateFishBars(rows,cut,rows.length,HOUR_MS);
  if(rows.some(b=>![b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)
    || b.low>b.close || b.high<b.close || !Number.isFinite(b.volume)||b.volume<0))
    throw new FishError('1 小时原版 ADX 行情不完整','readings');
  const score=directionalTwoAdx(rows.map(b=>b.high),rows.map(b=>b.low),
    rows.map(b=>b.close),rows.map(b=>b.volume),14,3).at(-1);
  return score!==undefined && Number.isFinite(score)?score:null;
}
