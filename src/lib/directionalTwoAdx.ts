import {priceVadx, priceVadxHistory, PRICE_VADX} from './priceVadx';
import {signedAdxAtr} from './signedAdxAtr';

export const DIRECTIONAL_TWO_ADX = {id:'directional-two-adx-v1',core:'DIRECTIONAL_TWO_ADX',name:'带方向的两因素ADX'} as const;
export const hasVadxComponent = (core?:string) => core===PRICE_VADX.core || core===DIRECTIONAL_TWO_ADX.core;

// Both branches run in parallel. The ATR direction has two Wilder stages.
export function directionalTwoAdxHistory(n:number,s:number) {
  const warm=n+(n>1?Math.ceil(-32*Math.LN2/Math.log1p(-1/n)):0);
  return Math.max(2*warm-1,priceVadxHistory(n,s));
}

export function directionalTwoAdx(high:ArrayLike<number>,low:ArrayLike<number>,close:ArrayLike<number>,volume:ArrayLike<number>,
  n=14,s=3,times?:ArrayLike<number>,step?:number) {
  const direction=signedAdxAtr(high,low,close,n);
  const coins=priceVadx(close,volume,n,s,times,step);
  return direction.map((score,i)=>0.5*score+0.5*coins[i]);
}
