import {it, expect} from 'vitest';
import {priceVadx} from '../priceVadx';
import {PRICE_VADX_DEF,compileFeatureFormula,computeFeatureValues,evaluateOnBars} from '../deepDig/features';
import {parseBinanceKlineRow} from '../deepRsa/window';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {withSixBlockFeatures} from '../featureSource';
import {compileFishPreference} from '../fish/scanPlan';
import {evaluateFishProgram} from '../fish/algorithm';

it('assigns price direction before averaging, including zero and shrinking volumes',()=>{
  expect(Array.from(priceVadx([1,2,3,2,1,2,2,3],[0,0,2,0,6,2,7,0],1,1))).toEqual([NaN,0,100,0,-100,-50,0,-100]);
  const data=priceVadx([1,1,2,0.5,4,0.4],[1,3,3,1,9,3],2,2);
  // Pair scores +50, 0, +50, -50. SMA 25, 25, 0. Wilder 25, 12.5.
  expect(Array.from(data)).toEqual([NaN,NaN,NaN,NaN,25,12.5]);
});
it('starts at 2N+S-2, restarts after missing data and ignores Q/B',()=>{
  const bars=mbiBars(900).map(b=>parseBinanceKlineRow([b.openTime,b.open,b.high,b.low,b.close,b.volume])!);
  const def=PRICE_VADX_DEF,compiled=compileFeatureFormula(def.formula);
  expect(compiled.usesAmounts).toBe(false);
  const raw=(sample:typeof bars)=>evaluateOnBars(sample,compiled,def).last as Float64Array;
  const values=raw(bars);
  expect(values.findIndex(Number.isFinite)).toBe(29);
  expect(raw(bars.map((b,i)=>({...b,quoteVolume:100+i,takerBuyQuoteVolume:42})))).toEqual(values);
  const research=computeFeatureValues({bars,aligned:true,coverage:1,anchorMs:bars.length*300000,missingBars:0,missingTakerBars:bars.length,expectedBars:bars.length},compiled,def);
  expect(research.value).toBeCloseTo(values.at(-1)!,10);
  for(const key of ['volume','close']) {
    const gap=raw(bars.map((b,i)=>i===400?{...b,[key]:NaN}:b));
    expect(gap.slice(400,430).every(Number.isNaN)).toBe(true);
    expect(Number.isFinite(gap[430])).toBe(true);
  }
  const missingTime=raw(bars.filter((_,i)=>i!==400));
  expect(missingTime.slice(400,429).every(Number.isNaN)).toBe(true);
  expect(Number.isFinite(missingTime[429])).toBe(true);
  const six=withSixBlockFeatures([def])[1];
  const plan=compileFishPreference(six,{direction:'>',threshold:'0',constraints:[],statistic:'结果',time:{adxBars:'7',smoothBars:'4'}});
  const ref=priceVadx(bars.map(b=>b.close),bars.map(b=>b.volume),7,4);
  const cuts=[288,144,72,36,18,9,0];
  const expected=cuts.slice(1).reduce((sum,to,i)=>sum+ref.slice(ref.length-cuts[i],ref.length-to).reduce((a,v)=>a+v,0)/(cuts[i]-to),0)/6;
  expect(evaluateFishProgram(bars,plan).value.at(-1)).toBeCloseTo(expected,8);
});
