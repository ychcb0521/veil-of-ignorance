import type { ResearchBar } from '../deepRsa/window';
import { compileFishProgram, type FishProgram } from './algorithm';

export type FlowMetric = 'cba' | 'ctba';
export const FLOW_STEP = 300_000;
export const FLOW_BARS = 288;
export const FLOW_VERSION = 'turing-flow-5m-v1' as const;

// The program describes the data transport only. Neither the user's indicator
// library nor its current parameter defaults are part of the frozen equations.
let transport: FishProgram | undefined;
export function flowPlan(): FishProgram {
  if (!transport) {
    const price = compileFishProgram({id:FLOW_VERSION, name:'图灵杯 5 分钟', short:'CBA/CTBA',
      interval:'5m', definition:'', formula:'C', scale:1, unit:'', positive:'1', control:'0'},
      {statistic:'结果',direction:'>',threshold:0,constraints:[]});
    transport = {...price, N:FLOW_BARS, usesTaker:true, compiled:{...price.compiled,usesAmounts:true}};
  }
  return transport;
}

interface Window5m {
  bars: readonly ResearchBar[];
  log: number[];
  quote: number[];
  buy: number[];
}

function window5m(input: readonly ResearchBar[], cut: number): Window5m | undefined {
  if (input.length < FLOW_BARS || !Number.isSafeInteger(cut) || cut % FLOW_STEP) return;
  // A loader may cache a longer prefix. Never evaluate a forming candle.
  let lo = 0, hi = input.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (input[mid].openTime < cut) lo = mid + 1;
    else hi = mid;
  }
  if (lo < FLOW_BARS) return;
  const bars = input.slice(lo - FLOW_BARS, lo);
  const log: number[] = [], quote: number[] = [], buy: number[] = [];
  for (let i=0; i<FLOW_BARS; ++i) {
    const bar = bars[i], q = bar.quoteVolume, b = bar.takerBuyQuoteVolume;
    if (bar.openTime !== cut - (FLOW_BARS-i)*FLOW_STEP || q == null || b == null ||
        ![bar.close,bar.volume,q,b].every(Number.isFinite) || bar.close<=0 || bar.volume<0 ||
        q<0 || b<0 || b>q+1e-7) return;
    log.push(q>0 && bar.volume>0 ? Math.log(q/bar.volume) : NaN);
    quote.push(q);
    buy.push(b);
  }
  return {bars,log,quote,buy};
}

// Sample standard deviation. CBA excludes the current return, CTBA includes it.
function deviation(log: number[], end: number, n: number, requireAll = false) {
  let count=0, mean=0, squares=0;
  for (let i=end-n; i<end; ++i) {
    const x = log[i]-log[i-1];
    if (!Number.isFinite(x)) {
      if (requireAll) return NaN;
      continue;
    }
    const delta = x-mean;
    mean += delta / ++count;
    squares += delta * (x-mean);
  }
  return count>=2 ? Math.sqrt(squares/(count-1)) : NaN;
}

function compare(values: number[], h: number, float32: boolean) {
  let sum=0;
  for (let group=0; group<4; ++group) {
    let subtotal=0, count=0;
    for (let i=group*h; i<(group+1)*h; ++i) {
      if (Number.isFinite(values[i])) { subtotal+=values[i]; ++count; }
    }
    if (!count) return;
    sum += (group+1)*(subtotal/count);
  }
  const round = float32 ? Math.fround : (n:number) => n;
  const raw = round(values[values.length-1]), avg2 = round(sum/10);
  if (Number.isFinite(raw) && Number.isFinite(avg2)) return {raw,avg2,weak:raw<=avg2};
}

// entry_check.py: 4h preceding turnover, 8h retention, four h-bar means.
// The research classifier compares float32 outputs, including ties.
function cba({bars,log,quote,buy}: Window5m, h: 6|12|18) {
  const n=4*h, w=8*h;
  const weights=Array.from({length:w},(_,j)=>2**(-j/h));
  const total=weights.reduce((a,b)=>a+b,0);
  const kernel=weights.map((v,j)=>v/(j+1)/total);
  const support:number[]=[];
  for(let i=FLOW_BARS-n-w+1;i<FLOW_BARS;++i) {
    let prior=0;
    for(let j=i-n;j<i;++j) prior+=quote[j];
    const q=quote[i], d=2*buy[i]-q;
    const g=Math.log1p((Math.abs(d)+q)/(2*(prior/n)))*(1+Math.max(d/q,0));
    support[i]=Number.isFinite(g) && Number.isFinite(log[i-1]) ? g : 0;
  }
  const values:number[]=[];
  for(let i=FLOW_BARS-n;i<FLOW_BARS;++i) {
    const sd=deviation(log,i,n);
    let a=0,z=0;
    for(let j=0;j<w;++j) {
      const g=support[i-j];
      if (!g) continue;
      a+=kernel[j]*g;
      z+=kernel[j]*(g*log[i-j-1]);
    }
    values.push(sd>1e-9 ? Math.tanh((a*Math.min(log[i],Math.log(bars[i].close))-z)/sd) : NaN);
  }
  return compare(values,h,true);
}

// market_ctba.py 5m, N=48, fast=4, slow=12, m=16, half-life=12, group=6.
function ctba({bars,log,quote,buy}: Window5m) {
  const values:number[]=[];
  let fast=0, slow=0, count=0;
  for(let i=0;i<FLOW_BARS;++i) {
    if (Number.isFinite(log[i])) {
      fast=count ? fast+2/5*(log[i]-fast) : log[i];
      slow=count ? slow+2/13*(log[i]-slow) : log[i];
      ++count;
    } else count=0;
    if (i<FLOW_BARS-24) continue;
    if (count<60) { values.push(NaN); continue; }
    let high=-Infinity,low=Infinity,u=0,v=0;
    for(let j=0;j<48;++j) {
      const prev=bars[i-j-1];
      if (!Number.isFinite(prev.high) || !Number.isFinite(prev.low) || prev.low<=0 || prev.high<prev.low) return;
      high=Math.max(high,prev.high);
      low=Math.min(low,prev.low);
      const weight=2**(-j/12);
      u+=weight*buy[i-j];
      v+=weight*(quote[i-j]-buy[i-j]);
    }
    const t=high===low ? 0 : 2*(bars[i].close-low)/(high-low)-1;
    const m=(fast-slow)/(deviation(log,i+1,16,true)+1e-12);
    const f=(u-v)/(u+v+1e-12);
    values.push(Math.tanh(.35*Math.tanh(t)+.4*Math.tanh(m)+.25*f));
  }
  return compare(values,6,false);
}

export function flowWeak(bars: readonly ResearchBar[], cut:number, metric:FlowMetric):boolean|undefined {
  return flowReading(bars,cut,metric)?.weak;
}

export function flowReading(bars:readonly ResearchBar[],cut:number,metric:FlowMetric) {
  const data=window5m(bars,cut);
  if (data) return metric==='cba' ? cba(data,12) : ctba(data);
}

export function flowTurnedWeak(bars:readonly ResearchBar[], cut:number, metric:FlowMetric):boolean {
  return flowWeak(bars,cut,metric)===true && flowWeak(bars,cut-FLOW_STEP,metric)===false;
}

export function captureFlowReadings(bars:readonly ResearchBar[], cut:number, mode?:'protect'|'h6', trend=false) {
  const data=window5m(bars,cut);
  if (!data) return;
  const short=mode && cba(data,6);
  const mid=mode==='protect' ? cba(data,12) : undefined;
  const long=mode==='protect' ? cba(data,18) : undefined;
  const reject=mode==='protect' ? (short && mid && long && mid.weak && (short.weak || long.weak)) : short?.weak;
  return {short,mid,long,reject,trend:trend ? ctba(data) : undefined};
}
