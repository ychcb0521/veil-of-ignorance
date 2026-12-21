import { expect, it } from 'vitest';
import { signedAdxAtr } from '../signedAdxAtr';
import { replayIndicatorBars } from '@/hooks/useReplayIndicatorHistory';
import { mergeFeatureDefs, BUILTIN_FEATURES, compileFeatureFormula, evaluateOnBars, DIRECTIONAL_ADX_ATR_DEF } from '../deepDig/features';
import { withSixBlockFeatures } from '../featureSource';
import { mbiBars } from '../deepDig/__tests__/fixtures/mbiBars';

it('exposes the new feature to old accounts and reserves full chart history for raw and average panes', () => {
  const previous = BUILTIN_FEATURES.filter(d=>d.id!==DIRECTIONAL_ADX_ATR_DEF.id);
  const merged = mergeFeatureDefs(JSON.parse(JSON.stringify(previous)));
  expect(merged.find(d=>d.id===DIRECTIONAL_ADX_ATR_DEF.id)).toMatchObject({formula:DIRECTIONAL_ADX_ATR_DEF.formula});
  for (const minutes of [1,5,15,60]) {
    const history=(type:string)=>replayIndicatorBars(JSON.stringify([{type,enabled:true,period:14,avgHours:24}]),minutes*60000);
    expect(history('DIRECTIONAL_ADX_ATR')).toBe(history('DIRECTIONAL_ADX'));
    expect(history('DIRECTIONAL_ADX_ATR')).toBeGreaterThan(1440/minutes+27);
  }
});

it('uses the previous close, exclusive directional extensions, zero TR and restarts after gaps', () => {
  // n=2: TR 6,2,4,2. +DM 4,0,0,0. −DM 0,1,0,1. Outside tie on bar 3.
  const h=[10,14,14,15,12], l=[8,13,12,11,10], c=[8,14,13,12,10];
  // TR for bars 2..4 is 2,4,2, smoothed totals 8,8,6.
  const out=signedAdxAtr(h,l,c,2);
  expect(Array.from(out.slice(0,3)).every(Number.isNaN)).toBe(true);
  expect(out[3]).toBeCloseTo((100*3/8+100*1.5/8)/2,12);
  expect(out[4]).toBeCloseTo((out[3]-100*0.25/6)/2,12);
  const twice=(a:number[])=>[...a,NaN,...a];
  expect(signedAdxAtr(twice(h),twice(l),twice(c),2).slice(6)).toEqual(out);
  expect(signedAdxAtr(c.map(()=>1),c.map(()=>1),c.map(()=>1),2)[4]).toBe(0);
  expect(signedAdxAtr(h,l,c,1)[1]).toBeCloseTo(100*4/6,12);
});

it('matches independently smoothed arrays on every bar, six-block derivative has separate identity', () => {
  const bars=mbiBars(720);
  function rma(a:number[]) {
    const out=[a.slice(0,14).reduce((s,v)=>s+v,0)/14];
    for(const x of a.slice(14))out.push((13*out.at(-1)!+x)/14);
    return out;
  }
  const moves=bars.slice(1).map((b,i)=>{
    const p=bars[i], u=b.high-p.high, d=p.low-b.low;
    return {m:u>d?Math.max(u,0):d>u?-Math.max(d,0):0,tr:Math.max(b.high,p.close)-Math.min(b.low,p.close)};
  });
  const tr=rma(moves.map(x=>x.tr));
  const ref=rma(rma(moves.map(x=>x.m)).map((m,i)=>tr[i]?100*m/tr[i]:0));
  const def=DIRECTIONAL_ADX_ATR_DEF;
  const read=(d:typeof def)=>evaluateOnBars(bars,compileFeatureFormula(d.formula),d).last as Float64Array;
  const raw=read(def);
  expect(raw.slice(0,27).every(Number.isNaN)).toBe(true);
  ref.forEach((x,i)=>{expect(raw[i+27]).toBeCloseTo(x,10);expect(Math.abs(raw[i+27])).toBeLessThanOrEqual(100)});
  const six=withSixBlockFeatures([def])[1];
  expect(six.sixSourceId).toBe(def.id);
  const cuts=[288,144,72,36,18,9,0];
  const mean=cuts.slice(1).reduce((s,to,i)=>s+raw.slice(raw.length-cuts[i],raw.length-to).reduce((a,x)=>a+x,0)/(cuts[i]-to),0)/6;
  expect(read(six).at(-1)).toBeCloseTo(mean,9);
});
