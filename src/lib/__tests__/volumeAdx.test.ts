import { VOLUME_ADX,volumeAdxValues } from '../volumeAdx';
import { DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF,DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF } from '../deepDig/features';
import { signedAdxAtr } from '../signedAdxAtr';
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

it.each([DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF,DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF])('smooths signed BSS independently for $short',def=>{
  const spec=VOLUME_ADX.find(v=>v.id===def.id)!;
  const bars=mbiBars(2000);
  const direction=signedAdxAtr(bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),12);
  const input=(index:number)=>{
    const d=BSS_COMPONENT_FEATURES[index];
    return evaluateOnBars(bars,compileFeatureFormula(d.formula),d).last as Float64Array;
  };
  const vd=input(1),attack=input(2).slice();
  // The combined series, unlike the standalone BSS_A pane, requires all N amounts.
  attack.fill(NaN,0,11);
  // At 5m only N=12 matches the original BSS one-hour window.
  for(const s of [1,12,23]){
    const rma=(input:Float64Array)=>{
      const out=new Float64Array(input.length).fill(NaN);
      for(let i=s-1;i<input.length;i++){
        out[i]=Number.isFinite(out[i-1])?((s-1)*out[i-1]+100*input[i])/s:
          input.slice(i+1-s,i+1).reduce((a,x)=>a+100*x,0)/s;
      }
      return out;
    };
    const v=rma(vd),a=rma(attack);
    const ref=direction.map((d,i)=>0.5*d+(spec.three?0.25*(v[i]+a[i]):0.5*v[i]));
    const actual=volumeAdxValues(spec,12,5,bars,s);
    expect(actual.every((x,i)=>Number.isNaN(ref[i])?Number.isNaN(x):Math.abs(x-ref[i])<1e-8)).toBe(true);
    if(s===12) expect(actual).toEqual(volumeAdxValues(spec,12,5,bars));
    const six=withSixBlockFeatures([def])[1];
    const plan=compileFishPreference(six,{direction:'>',threshold:'0',constraints:[],statistic:'结果',time:{adxBars:'12',smoothBars:String(s)}});
    const cuts=[288,144,72,36,18,9,0];
    const expected=cuts.slice(1).reduce((sum,to,i)=>sum+ref.slice(ref.length-cuts[i],ref.length-to).reduce((a,v)=>a+v,0)/(cuts[i]-to),0)/6;
    expect(evaluateFishProgram(bars,plan).value.at(-1)).toBeCloseTo(expected,8);
  }
  const missing=bars.map((b,i)=>i===1500?{...b,takerBuyQuoteVolume:null}:b);
  const result=volumeAdxValues(spec,7,5,missing,9);
  if(spec.three){
    expect(result.slice(1500,1515).every(Number.isNaN)).toBe(true);
    expect(Number.isFinite(result[1515])).toBe(true);
  }else expect(result).toEqual(volumeAdxValues(spec,7,5,bars,9));
  const fromExchange=bars.map(b=>parseBinanceKlineRow([b.openTime,b.open,b.high,b.low,b.close,b.volume,0,b.quoteVolume])!);
  const read=computeFeatureValues({bars:fromExchange,aligned:true,coverage:1,anchorMs:bars.length*300000,missingBars:0,missingTakerBars:bars.length,expectedBars:bars.length},compileFeatureFormula(def.formula),def);
  if(spec.three)expect(read.value).toBeNull();
  else expect(read.value).toBeCloseTo(volumeAdxValues(spec,14,5,bars).at(-1)!,9);
});
