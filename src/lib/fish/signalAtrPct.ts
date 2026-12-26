import type {ResearchBar} from '../deepRsa/window';
const STEP=300000;
/** Wilder ATR(14) on up to 500 complete bars. Both timeframes use the 5m signal close. */
export function signalAtrPct(input:readonly ResearchBar[],hit:number,group:1|3){
  const end=Math.floor(hit/STEP)*STEP,cut=Math.floor(end/(STEP*group))*STEP*group;
  const bars=input.filter(b=>b.openTime<end);
  const last=bars.at(-1);
  if(!last||last.openTime!==end-STEP||!(last.close>0))return null;
  let i=bars.length-(end-cut)/STEP;
  if(i<15*group)return null;
  let start=i;
  while(start>0&&i-start<500*group&&bars[start-1].openTime===cut-(i-start+1)*STEP)start--;
  start+=(i-start)%group;
  if(i-start<15*group)return null;
  let previous=bars[start+group-1].close,atr=0,n=0;
  for(let j=start+group;j<i;j+=group){
    let high=previous,low=previous;
    for(let k=j;k<j+group;k++){
      high=Math.max(high,bars[k].high);low=Math.min(low,bars[k].low);
    }
    previous=bars[j+group-1].close;
    const tr=high-low;
    if(++n<=14){atr+=tr;if(n===14)atr/=14;}
    else atr=(13*atr+tr)/14;
  }
  const pct=100*atr/last.close;
  return Number.isFinite(pct)?pct:null;
}
