import { parseBinanceKlineRow } from '../deepRsa/window';
import { expect, it } from 'vitest';
import { BSS_COMPONENT_FEATURES, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_ADX_ATR_VD_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF,
  compileFeatureFormula, computeFeatureValues, evaluateOnBars, type DeepDigFeatureDef } from '../deepDig/features';
import { withSixBlockFeatures } from '../featureSource';
import { mbiBars } from '../deepDig/__tests__/fixtures/mbiBars';
import { compileFishPreference } from '../fish/scanPlan';
import { evaluateFishProgram } from '../fish/algorithm';
import { displayAverage } from '../avgHighlight';

it.each([false,true])('combines ATR direction and signed BSS inputs once, with taker data: %s',three=>{
  const bars=mbiBars(1600);
  const def=three?DIRECTIONAL_ADX_ATR_VD_A_DEF:DIRECTIONAL_ADX_ATR_VD_DEF;
  expect(def).toBeDefined();
  const raw=(d:DeepDigFeatureDef)=>evaluateOnBars(bars,compileFeatureFormula(d.formula),d).last as Float64Array;
  const atr=raw(DIRECTIONAL_ADX_ATR_DEF), vd=raw(BSS_COMPONENT_FEATURES[1]), a=raw(BSS_COMPONENT_FEATURES[2]);
  const expected=atr.map((v,i)=>0.5*v+(three?25*vd[i]+25*a[i]:50*vd[i]));
  expect(expected.some(x=>x>0)).toBe(true);
  expect(expected.some(x=>x<0)).toBe(true);
  const core=def.chartCore!;
  for (const [statistic,reference] of [[core,expected],['avg_'+core,displayAverage(expected,24,'avg')],['avg_'+core+'_2',displayAverage(expected,24,'avg2')]] as const) {
    const plan=compileFishPreference(def,{statistic,direction:'>',threshold:'0',constraints:[]});
    expect(plan.unavailable).toBeUndefined();
    expect(plan.usesTaker).toBe(three);
    const values=evaluateFishProgram(bars,plan).value;
    expect(values.every((v,i)=>Number.isNaN(reference[i])?Number.isNaN(v):Math.abs(v-reference[i])<1e-9&&Math.abs(v)<=100)).toBe(true);
  }
  const six=withSixBlockFeatures([def])[1];
  const cuts=[288,144,72,36,18,9,0];
  const avg=cuts.slice(1).reduce((s,to,i)=>s+expected.slice(expected.length-cuts[i],expected.length-to).reduce((a,v)=>a+v,0)/(cuts[i]-to),0)/6;
  expect(raw(six).at(-1)).toBeCloseTo(avg,9);
  const noBuy=bars.map(b=>({...b,takerBuyQuoteVolume:null}));
  const read=computeFeatureValues({bars:noBuy,aligned:true,coverage:1,anchorMs:bars.length*300000,missingBars:0,missingTakerBars:bars.length,expectedBars:bars.length},compileFeatureFormula(def.formula),def);
  if(three) expect(read.value).toBeNull();
  else expect(read.value).toBeCloseTo(expected.at(-1)!,10);
  const fromExchange=bars.map(b=>parseBinanceKlineRow([b.openTime,b.open,b.high,b.low,b.close,b.volume,0,b.quoteVolume])!);
  expect(fromExchange.at(-1)?.quoteVolume).toBeNull();
  const qPlan=compileFishPreference(def,{statistic:core,direction:'>',threshold:'0',constraints:[]});
  const captured=evaluateFishProgram(fromExchange,qPlan).value.at(-1)!;
  const research=computeFeatureValues({bars:fromExchange,aligned:true,coverage:1,anchorMs:bars.length*300000,missingBars:0,missingTakerBars:bars.length,expectedBars:bars.length},compileFeatureFormula(def.formula),def);
  if(three) {
    expect(captured).toBeNaN();
    expect(research.value).toBeNull();
  } else {
    expect(captured).toBeCloseTo(expected.at(-1)!,10);
    expect(research.value).toBeCloseTo(expected.at(-1)!,10);
  }
  bars[bars.length-1].takerBuyQuoteVolume=null;
  if(three)expect(raw(def).at(-1)).toBeNaN();
  else expect(raw(def).at(-1)).toBeCloseTo(expected.at(-1)!,10);
});
