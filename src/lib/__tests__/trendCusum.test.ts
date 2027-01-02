import {describe,expect,it} from 'vitest';
import {cusumSeries,trendCusumChart} from '../trendCusum';
const run=(xs:number[],k=0)=>cusumSeries(xs,k);
describe('5m ADX CUSUM',()=>{
  it('integrates indicator hours, shows terminal drawdown once and restarts',()=>{
    const r=run([48,-12,12,-60,-5,24]);
    expect(r.map(x=>x.value)).toEqual([4,3,4,0,0,2]);
    expect(r.map(x=>x.peak)).toEqual([4,4,4,4,0,2]);
    expect(r.map(x=>x.dd)).toEqual([0,25,0,100,undefined,0]);
  });
  it('applies K per bar and clears missing inputs',()=>{
    expect(run([17,5,-1,NaN,17],5).map(x=>x.value)).toEqual([1,1,0.5,undefined,1]);
    expect(run([12,0,12]).map(x=>x.value)).toEqual([1,1,2]);
  });
  it('never uses later data',()=>{
    const x=[10,11,-5,18];
    expect(run([...x,100,-100]).slice(0,4)).toEqual(run(x));
  });
  it('isolates gaps, rejects forming candles and other intervals',()=>{
    const bars=Array.from({length:160},(_,i)=>({timestamp:i*300000,open:100+i,high:102+i,low:99+i,close:101+i,volume:100+i,cba2Closed:true}));
    const rows=trendCusumChart(bars,0);
    expect(rows.at(-1)?.value).toBeGreaterThan(0);
    expect(trendCusumChart(bars.map(b=>({...b,timestamp:b.timestamp*3})),0).every(x=>x.value==null)).toBe(true);
    expect(trendCusumChart([...bars.slice(0,-2),bars.at(-1)!],0).at(-1)).toEqual({});
    bars[159].cba2Closed=false;
    expect(trendCusumChart(bars,0).at(-1)).toEqual({});
  });
});
it('matches the distance from the running minimum of the unconstrained partial sums',()=>{
  for(const k of [0,5,2.5]){
    const xs=Array.from({length:1200},(_,i)=>((i*43)%101)-50+Math.round(Math.sin(i/24)*18));
    let total=0,floor=0,peak=0;
    const rows=cusumSeries(xs,k);
    xs.forEach((d,i)=>{
      total+=d-k;
      floor=Math.min(floor,total);
      const u=(total-floor)/12;
      peak=Math.max(peak,u);
      expect(rows[i].value).toBeCloseTo(u,9);
      expect(rows[i].peak).toBeCloseTo(peak,9);
      if(peak)expect(rows[i].dd).toBeCloseTo(100*(1-u/peak),9);
      else expect(rows[i].dd).toBeUndefined();
      if(!u)peak=0;
    });
  }
});
