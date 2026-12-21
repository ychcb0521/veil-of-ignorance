import {expect,it} from 'vitest';
import {signedAdxAtr} from '../signedAdxAtr';
import {SIGNED_ADX_ATR_DEF,compileFeatureFormula,evaluateOnBars} from '../deepDig/features';
import {withSixBlockFeatures} from '../featureSource';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {replayIndicatorBars} from '@/hooks/useReplayIndicatorHistory';

it('ATR return series preserves zero weight, gaps and unbounded output',()=>{
  const bars=mbiBars(970);
  const def=SIGNED_ADX_ATR_DEF;
  expect(def).toBeDefined();
  const read=(formula:string)=>evaluateOnBars(bars,compileFeatureFormula(formula),def).last as Float64Array;
  const six=withSixBlockFeatures([def])[1];
  const raw=read(def.formula);
  const cuts=[288,144,72,36,18,9,0];
  const mean=cuts.slice(1).reduce((s,to,i)=>s+raw.slice(raw.length-cuts[i],raw.length-to).reduce((a,v)=>a+v,0)/(cuts[i]-to),0)/6;
  expect(read(six.formula).at(-1)).toBeCloseTo(mean,9);
  bars[200].high=NaN;
  bars[500].close*=1.3;bars[500].high=bars[500].close;
  bars[700].close*=0.7;bars[700].low=bars[700].close;
  for(const n of [1,3,14,30]){
    const atr=signedAdxAtr(bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),n);
    expect(read('signed_adx_atr_return(H,L,C,'+n+',0)')).toEqual(atr);
    const scores=read('signed_adx_atr_return(H,L,C,'+n+',10)');
    expect(scores[500]).toBeGreaterThan(100);expect(scores[700]).toBeLessThan(-100);
    expect(scores[200+2*n-1]).toBeNaN();
    expect(Number.isFinite(scores[200+2*n])).toBe(true);
    atr.forEach((v,i)=>Number.isFinite(v)?expect(scores[i]).toBeCloseTo(v+1000*(bars[i].close/bars[i-n].close-1),10):expect(scores[i]).toBeNaN());
  }
  expect(()=>read('signed_adx_atr_return(H,L,C,14,-1)')).toThrow();
  expect(()=>read('signed_adx_atr_return(H,L,C,1.5,10)')).toThrow();
  for(const minutes of [1,5,60]){
    const history=(type:string)=>replayIndicatorBars(JSON.stringify([{type,enabled:true,period:14,avgHours:24}]),minutes*60000);
    expect(history('ADX_SIGNED_RETURN_ATR')).toBe(history('ADX_SIGNED_RETURN'));
  }
});
