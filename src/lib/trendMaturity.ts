import type {KLineData} from 'klinecharts';
import {trendCusumChart} from './trendCusum';

const STEP=300000;
const WINDOW=180*86400000;
export const MATURITY_BARS=187*288; // seven extra days to warm up the filters and find a reset
export type MaturityPoint={count?:number;age?:number;height?:number;value?:number;ageRank?:number;peakRank?:number};
type Round={end:number;age:number;height:number};

function bound(a:number[],x:number,right=false){
  let lo=0,hi=a.length;
  while(lo<hi){
    const m=(lo+hi)>>>1;
    if(a[m]<x||(right&&a[m]===x))lo=m+1;
    else hi=m;
  }
  return lo;
}
function rank(a:number[],x:number){
  return 50*(bound(a,x)+bound(a,x,true))/a.length;
}

// The first partial run after any break has no observed start. Wait for a zero.
// Count positive bars from lift-off. The closing zero only records the completed sample.
export function maturitySeries(rows:ReturnType<typeof trendCusumChart>,times:number[],minimum=30):MaturityPoint[]{
  const history:Round[]=[],ages:number[]=[],peaks:number[]=[];
  let seeded=false,age=0,height=0,first=0;
  return rows.map(({value},i)=>{
    const t=times[i];
    if(i&&t-times[i-1]!==STEP)seeded=false;
    if(value==null||!Number.isFinite(value)){seeded=false;return {};}
    while(first<history.length&&history[first].end<=t-WINDOW){
      const old=history[first++];
      ages.splice(bound(ages,old.age),1);
      peaks.splice(bound(peaks,old.height),1);
    }
    if(!seeded){age=height=0;seeded=value===0;return {count:ages.length};}
    if(value===0){
      if(height>=5){
        history.push({end:t,age,height});
        ages.splice(bound(ages,age),0,age);
        peaks.splice(bound(peaks,height),0,height);
      }
      age=height=0;
      return {count:ages.length};
    }
    age++;
    height=Math.max(height,value);
    const info={age,height,count:ages.length};
    if(height<5||ages.length<minimum)return info;
    const peakRank=rank(peaks,height),ageRank=rank(ages,age);
    return {...info,peakRank,ageRank,value:(peakRank+ageRank)/2};
  });
}

type Prefix={symbol:string;step:number;bars:KLineData[]};
type Cache={key:string;rows:MaturityPoint[]};
const previous=new WeakMap<Prefix,Cache>();

export function maturityPlot(bars:KLineData[],prefix:Prefix|null,k:number,now=Date.now()):MaturityPoint[]{
  if(!prefix||!bars.length||prefix.step!==STEP||prefix.symbol!==bars[0].researchSymbol)
    return bars.map(()=>({}));
  // Ignore tick changes in the still-open candle. Include corrections to all closed candles.
  const key=k+'|'+bars.map(b=>b.cba2Closed===false||b.timestamp+STEP>now
    ? b.timestamp : [b.timestamp,b.high,b.low,b.close,b.volume].join(',')).join('|');
  const hit=previous.get(prefix);
  if(hit?.key===key)return hit.rows;
  const all=prefix.bars.filter(b=>b.timestamp<bars[0].timestamp).concat(bars);
  const rows=maturitySeries(trendCusumChart(all,k,now),all.map(b=>b.timestamp)).slice(-bars.length);
  previous.set(prefix,{key,rows});
  return rows;
}
