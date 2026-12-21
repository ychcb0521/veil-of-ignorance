/** Price-directed volume change, v1. Inputs are traded base units, including real zeros. */
export const PRICE_VADX = {id:'price-vadx-v1',core:'PRICE_VADX',name:'带价格方向的VADX'} as const;

export function priceVadxHistory(n:number,s:number) {
  return 2*n+s-2+(s>1?Math.ceil(-32*Math.LN2/Math.log1p(-1/s)):0);
}

export function priceVadx(close:ArrayLike<number>, volume:ArrayLike<number>, n=14, s=3,
  times?:ArrayLike<number>, step?:number) {
  const out=new Float64Array(close.length).fill(NaN);
  if (!Number.isSafeInteger(n)||!Number.isSafeInteger(s)||n<1||s<1||n>=close.length) return out;
  let start=0, sum=0, seed=0, mean=NaN;
  const pairs=new Float64Array(n);
  for (let i=0;i<close.length;i++) {
    if (!Number.isFinite(close[i]) || !Number.isFinite(volume[i]) || volume[i]<0 || (times&&!Number.isFinite(times[i]))) {
      start=i+1;
      continue;
    }
    if (times && step && i>start && times[i]-times[i-1]!==step) start=i;
    const index=i-start-n;
    if (index<0) continue;
    if (index===0) { sum=0; seed=0; mean=NaN; }
    const a=volume[i], b=volume[i-n], r=a+b===0?0:100*((a-b)/(a+b));
    const pair=close[i]>close[i-n]?r:close[i]<close[i-n]?Math.min(-r,0):0;
    const slot=index%n;
    if (index>=n) sum-=pairs[slot];
    sum+=pair;
    pairs[slot]=pair;
    const count=index-n+2;
    if (count<1) continue;
    const sma=sum/n;
    if (s===1) mean=sma;
    else if (count<=s) {
      seed+=sma;
      if (count===s) mean=seed/s;
    } else mean+=(sma-mean)/s;
    out[i]=mean;
  }
  return out;
}
