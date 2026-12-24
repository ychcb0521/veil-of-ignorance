import type {ResearchBar} from '../deepRsa/window';
import {directionalTwoAdx,twoAdxReturn} from '../directionalTwoAdx';
import {priceVadx} from '../priceVadx';
import {signedAdxAtr} from '../signedAdxAtr';
import type {AdxStudyKind} from './razorLimits';

// One contiguous minute window ending at the hit. Keep the final partial candle.
function aggregate(rows:readonly ResearchBar[],minutes:number){
  const result:ResearchBar[]=[];
  for(const b of rows){
    const step=minutes*60000,openTime=Math.floor(b.openTime/step)*step,last=result.at(-1);
    if(last?.openTime!==openTime)result.push({...b,openTime});
    else {last.high=Math.max(last.high,b.high);last.low=Math.min(last.low,b.low);last.close=b.close;last.volume+=b.volume;}
  }
  return result;
}
function priceSum(rows:readonly ResearchBar[],n:number,count:number){
  let total=0;
  for(let i=rows.length-count;i<rows.length;i++)total+=Math.max(0,1000*(rows[i].close/rows[i-n].close-1));
  return total;
}
export function adxRazorScores(rows:readonly ResearchBar[]):Record<AdxStudyKind,number|null>{
  const h=rows.map(b=>b.high),l=rows.map(b=>b.low),c=rows.map(b=>b.close),v=rows.map(b=>b.volume);
  const custom=twoAdxReturn(h,l,c,v,28,1,10,0.1).slice(-720);
  const original=directionalTwoAdx(h,l,c,v,14,3).slice(-720);
  const positive=(a:Float64Array)=>a.reduce((s,x)=>s+Math.max(x,0),0);
  const negative=custom.reduce((s,x)=>s+Math.max(-x,0),0);
  const five=aggregate(rows,5);
  const direction=signedAdxAtr(five.map(b=>b.high),five.map(b=>b.low),five.map(b=>b.close),14).slice(-288);
  const weighted=direction.reduce((s,x,i)=>s+x*(1+Math.floor(i/72)),0)/720;
  return {
    'adx-price-3m-28-pos3-v1':priceSum(aggregate(rows,3),28,60),
    'adx-price-1m-14-pos24-v1':priceSum(rows,14,1440),
    'adx-custom-1m-28-ratio12-v1':negative===0?null:positive(custom)/negative,
    'adx-original-1m-14-pos12-v1':positive(original),
    'price-vadx-1m-14-v1':priceVadx(c,v,14,3).at(-1)!,
    'adx-direction-5m-gap24-v1':weighted-direction.reduce((s,x)=>s+x,0)/288,
  };
}
