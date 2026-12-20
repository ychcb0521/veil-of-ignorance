import {expect,it} from 'vitest';
import {ADX_SIX_DEF, BUILTIN_FEATURES, compileFeatureFormula, evaluateOnBars} from '../features';
import {accountResearchIndicators, researchChartSeries} from '../../researchIndicators';
import {signedAdx} from '../../signedAdx';
import {mbiBars} from './fixtures/mbiBars';

it('matches six non-overlapping signed ADX means on every 5m bar in the feature and chart',()=>{
  const bars=mbiBars(600);
  const raw=signedAdx(bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),14,0);
  const result=evaluateOnBars(bars,compileFeatureFormula(ADX_SIX_DEF.formula),ADX_SIX_DEF).last as Float64Array;
  const item=accountResearchIndicators(BUILTIN_FEATURES).find(i=>i.featureId===ADX_SIX_DEF.id)!;
  expect(item.rawOnly).toBe(true);
  const data=bars.map(b=>({...b,timestamp:b.openTime}));
  const chart=researchChartSeries(data,item,14).core;
  expect(researchChartSeries(data.map(b=>({...b,timestamp:b.timestamp*3})),item,14).core.at(-1)).toBeNull();
  const gap=mbiBars(700);
  gap[350].high=NaN;
  const broken=evaluateOnBars(gap,compileFeatureFormula(ADX_SIX_DEF.formula),ADX_SIX_DEF).last as Float64Array;
  expect(broken[350]).toBeNaN();
  expect(broken[664]).toBeNaN();
  expect(Number.isFinite(broken[665])).toBe(true);
  expect(result[313]).toBeNaN();
  expect(chart[313]).toBeNull();
  for(let i=314;i<bars.length;i++){
    let end=i+1;
    const means=[9,9,18,36,72,144].map(n=>{
      const sample=raw.slice(end-n,end);
      end-=n;
      return sample.reduce((a,b)=>a+b,0)/n;
    });
    const expected=means.reduce((a,b)=>a+b,0)/6;
    expect(result[i]).toBeCloseTo(expected,9);
    expect(chart[i]).toBeCloseTo(expected,9);
  }
});
