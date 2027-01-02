import type {KLineData} from 'klinecharts';
import {directionalTwoAdx} from './directionalTwoAdx';

type Point={value?:number;peak?:number;dd?:number;level?:number};
const step=300_000;

// Retain the terminal peak on the reset bar so its 100% drop remains observable.
export function cusumSeries(scores:ArrayLike<number>,k:number):Point[]{
  let sum=0,peak=0;
  return Array.from(scores,d=>{
    if(!Number.isFinite(d)||!Number.isFinite(k)||k<0||k>=100){
      sum=peak=0;
      return {};
    }
    sum=Math.max(0,sum+(d-k));
    peak=Math.max(peak,sum);
    const row:Point={value:sum/12,peak:peak/12};
    if(peak>0){
      row.dd=(peak-sum)/peak*100;
      row.level=25;
    }
    if(!sum)peak=0;
    return row;
  });
}

// Restart both Wilder filters and CUSUM after a gap. No inference across missing bars.
export function trendCusumChart(bars:readonly KLineData[],k:number,now=Date.now()):Point[]{
  const rows:Point[]=Array.from({length:bars.length},()=>({}));
  let start=0;
  function flush(end:number){
    if(end-start<2)return;
    const part=bars.slice(start,end);
    const scores=directionalTwoAdx(part.map(b=>b.high),part.map(b=>b.low),part.map(b=>b.close),
      part.map(b=>b.volume!),14,3,part.map(b=>b.timestamp),step);
    cusumSeries(scores,k).forEach((row,i)=>{rows[start+i]=row;});
  }
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(![b.high,b.low,b.close,b.volume,b.timestamp].every(Number.isFinite)||b.volume!<0||
      b.high<b.close||b.low>b.close||b.low<=0||b.cba2Closed===false||b.timestamp+step>now){
      flush(i);
      start=i+1;
    }else if(i>start&&b.timestamp-bars[i-1].timestamp!==step){
      flush(i);
      start=i;
    }
  }
  flush(bars.length);
  return rows;
}
