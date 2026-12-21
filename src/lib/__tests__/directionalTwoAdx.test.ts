import {expect,it} from 'vitest';
import {PRICE_VADX_DEF, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_TWO_ADX_DEF, compileFeatureFormula, evaluateOnBars, computeFeatureValues} from '../deepDig/features';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {withSixBlockFeatures} from '../featureSource';
import {compileFishPreference} from '../fish/scanPlan';
import {evaluateFishProgram} from '../fish/algorithm';
import {displayAverage} from '../avgHighlight';

it.each([[14,3],[7,1],[5,17],[1,1]])('weights both existing raw scores equally, N=%i S=%i', (n,s)=>{
  const bars=mbiBars(1600).map(b=>({...b,quoteVolume:null,takerBuyQuoteVolume:null}));
  const time={adxBars:String(n),smoothBars:String(s)};
  const combo=DIRECTIONAL_TWO_ADX_DEF;
  expect(combo?.id).toBe('directional-two-adx-v1');
  function read(def:typeof combo,statistic=def.chartCore!){
    const plan=compileFishPreference(def,{statistic,direction:'>',threshold:'0',constraints:[],time});
    expect(plan.usesTaker).toBe(false);
    expect(plan.compiled.usesAmounts).toBe(false);
    return evaluateFishProgram(bars,plan).value;
  }
  const atr=read(DIRECTIONAL_ADX_ATR_DEF),volume=read(PRICE_VADX_DEF);
  const expected=atr.map((v,i)=>0.5*v+0.5*volume[i]);
  expect(expected.findIndex(Number.isFinite)).toBe(2*n+s-2);
  expect(read(combo)).toEqual(expected);
  expect(read(combo,'avg_DIRECTIONAL_TWO_ADX')).toEqual(displayAverage(expected,24,'avg',5));
  expect(read(combo,'avg_DIRECTIONAL_TWO_ADX_2')).toEqual(displayAverage(expected,24,'avg2',5));
  const cuts=[288,144,72,36,18,9,0];
  const six=cuts.slice(1).reduce((sum,to,i)=>sum+expected.slice(expected.length-cuts[i],expected.length-to).reduce((a,v)=>a+v,0)/(cuts[i]-to),0)/6;
  expect(read(withSixBlockFeatures([combo])[1],'结果').at(-1)).toBeCloseTo(six,9);
  if(n===14){
    const compiled=compileFeatureFormula(combo.formula);
    const result=computeFeatureValues({bars,aligned:true,coverage:1,anchorMs:bars.length*300000,missingBars:0,missingTakerBars:bars.length,expectedBars:bars.length},compiled,combo);
    expect(result.value).toBeCloseTo(expected.at(-1)!,10);
    for(const key of ['high','low','close','volume']){
      const gap=bars.map((b,i)=>i===900?{...b,[key]:NaN}:b);
      expect((evaluateOnBars(gap,compiled,combo).last as Float64Array)[900]).toBeNaN();
    }
  }
});
