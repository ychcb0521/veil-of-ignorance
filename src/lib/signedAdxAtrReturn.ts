import { signedAdxAtr } from './signedAdxAtr';

/** v1. Add the n-bar close return in percentage points, without clipping. */
export function signedAdxAtrReturn(high:ArrayLike<number>, low:ArrayLike<number>, close:ArrayLike<number>, period:number, weight:number) {
  const values=signedAdxAtr(high,low,close,period);
  if (weight===0) return values;
  if (!Number.isFinite(weight) || weight<0 || !Number.isSafeInteger(period) || period<1) return values.fill(NaN);
  for (let i=2*period-1;i<values.length;i++) {
    const base=close[i-period];
    values[i]=base>0 ? values[i]+weight*100*(close[i]/base-1) : NaN;
  }
  return values;
}
