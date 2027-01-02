import type {ResearchBar} from '../deepRsa/window';
import {directionalTwoAdx} from '../directionalTwoAdx';
import {cumulativeStrength} from './cumulativeStrength';

export const STEP = 300_000;
export type NetPeak = {entry:number; through:number; peak:number};

// The first fill seeds the peak with the last closed reading. A partial sale
// or a new addition never starts a new observation window.
export function scanNetPeak(rows:readonly {at:number;value:number|null;close:number}[],
  entry:number, after:number, through:number, previous?:NetPeak) {
  const seed = Math.floor(entry/STEP)*STEP;
  const saved = previous?.entry===entry && previous.through<=after ? previous : undefined;
  let peak = saved?.peak ?? 0;
  for (const {at,value,close} of rows) {
    if (at<seed || at<=(saved?.through??-Infinity) || at>through || value==null || !Number.isFinite(value)) continue;
    peak=Math.max(peak,value);
    if (at>entry && at>after && peak>0 && value<=peak/10) {
      return {state:{entry,through:at,peak},hit:{at,value,peak,close}};
    }
  }
  return {state:{entry,through,peak}};
}

export function holdingNetRows(bars:readonly ResearchBar[],cut:number) {
  const b=bars.filter(k=>k.openTime%STEP===0 && k.openTime+STEP<=cut);
  const times=b.map(k=>k.openTime);
  const raw=directionalTwoAdx(b.map(k=>k.high),b.map(k=>k.low),b.map(k=>k.close),b.map(k=>k.volume),14,3,times,STEP);
  const net=cumulativeStrength(Array.from(raw),STEP,12,'net',times);
  return b.map((k,i)=>({at:k.openTime+STEP,value:net[i],close:k.close}));
}
