import {priceVadx, priceVadxHistory, PRICE_VADX} from './priceVadx';
import {signedAdxAtr} from './signedAdxAtr';

export const DIRECTIONAL_TWO_ADX = {id:'directional-two-adx-v1',core:'DIRECTIONAL_TWO_ADX',name:'带方向的两因素ADX'} as const;
export const TWO_ADX_RETURN = {id:'two-adx-return-v1',core:'TWO_ADX_RETURN',name:'带方向的两因素ADX-自制'} as const;
export const hasVadxComponent = (core?:string) => core===PRICE_VADX.core || core===DIRECTIONAL_TWO_ADX.core || core===TWO_ADX_RETURN.core;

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

/** Both percentage changes use the individual bar N steps back. Only the volume return is price-directed. */
export function twoAdxReturn(high:ArrayLike<number>,low:ArrayLike<number>,close:ArrayLike<number>,volume:ArrayLike<number>,
  n=14,s=3,priceWeight=10,volumeWeight=0.1,times?:ArrayLike<number>,step?:number) {
  const out=directionalTwoAdx(high,low,close,volume,n,s,times,step);
  if (![priceWeight,volumeWeight].every(w=>Number.isFinite(w)&&w>=0)) return out.fill(NaN);
  if (!priceWeight && !volumeWeight) return out;
  for(let i=0;i<out.length;i++){
    if(!Number.isFinite(out[i])) continue;
    const previous=close[i-n],base=volume[i-n];
    if((priceWeight && previous<=0)||(volumeWeight && base<=0)){out[i]=NaN;continue;}
    const price=priceWeight?100*(close[i]/previous-1):0;
    const change=volumeWeight?100*(volume[i]/base-1):0;
    const directed=close[i]>previous?change:close[i]<previous?Math.min(-change,0):0;
    const score=out[i]+0.5*(priceWeight*price+volumeWeight*directed);
    out[i]=Number.isFinite(score)?score:NaN;
  }
  return out;
}
