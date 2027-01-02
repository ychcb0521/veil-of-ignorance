import Decimal from 'decimal.js-light';
import type {ResearchBar} from '../deepRsa/window';

export const RAZOR_B = 'razor-b-5h-8-5-v1';
export const RAZOR_B_555 = 'razor-b-5h-5-5-v1';
const MINUTE=60_000;
export const RAZOR_B_BARS=300;

// Use exact decimal comparisons for both strict boundaries, even for low-priced pairs.
export function razorBHit(high:number,low:number,close:number,dropPct:5|8=8){
  if(!(high>low && low>0 && close>=low && close<=high && Number.isFinite(high)))return false;
  const h=new Decimal(high),l=new Decimal(low),c=new Decimal(close);
  return c.times(100).lt(h.times(100-dropPct)) && c.minus(l).times(100).lt(h.minus(l).times(5));
}

// after is exclusive and through is the last observable minute close.
export function firstRazorB(bars:readonly Pick<ResearchBar,'openTime'|'high'|'low'|'close'>[],after:number,through:number,dropPct:5|8=8){
  // Retain the latest extrema until one expires or a discontinuity resets the window.
  let run=0,peak=-1,trough=-1;
  for(let i=0;i<bars.length;i++){
    const {openTime,high,low,close}=bars[i],at=openTime+MINUTE;
    if(at>through)break;
    if(!Number.isFinite(openTime)||openTime%MINUTE||!(high>=close&&close>=low&&low>0&&Number.isFinite(high))){
      run=0;continue;
    }
    run=i&&bars[i-1].openTime+MINUTE===openTime?run+1:1;
    if(run<RAZOR_B_BARS || at<=after)continue;
    if(run===RAZOR_B_BARS || peak<0 || peak<=i-RAZOR_B_BARS || trough<=i-RAZOR_B_BARS){
      peak=trough=i;
      for(let j=i-1;j>i-RAZOR_B_BARS;j--){
        if(bars[j].high>bars[peak].high)peak=j;
        if(bars[j].low<bars[trough].low)trough=j;
      }
    }else{
      if(high>=bars[peak].high)peak=i;
      if(low<=bars[trough].low)trough=i;
    }
    const H=bars[peak].high,L=bars[trough].low;
    if(!razorBHit(H,L,close,dropPct))continue;
    return {at,close,high:H,low:L,drop:100*(H-close)/H,position:100*(close-L)/(H-L)};
  }
}
