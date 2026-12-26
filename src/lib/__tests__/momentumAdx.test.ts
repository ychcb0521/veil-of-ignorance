import {it,expect} from 'vitest';
import {momentumValue} from '../directionalTwoAdx';
import {MOMENTUM_ADX_DEFS,PRICE_VADX_DEF,DIRECTIONAL_ADX_ATR_DEF} from '../deepDig/features';
import {compileFishPreference} from '../fish/scanPlan';
import {evaluateFishProgram} from '../fish/algorithm';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {displayAverage} from '../avgHighlight';
import {makeStrengthDefinition,readStrength,strengthDefinition} from '../fish/strengthDefinition';

it('共振有方向，四分项互斥，缺失不归零',()=>{
 for(const [a,v,expected] of [[20,30,[600,600,0,0,0,0]],[-20,-30,[-600,0,600,0,0,0]],
   [20,-30,[0,0,0,600,0,600]],[-20,30,[0,0,0,0,600,600]],[0,-30,[0,0,0,0,0,0]]] as const)
   expect(MOMENTUM_ADX_DEFS.map((_,i)=>momentumValue(a,v,i))).toEqual(expected);
 expect(momentumValue(NaN,0,0)).toBeNaN();
});
it.each([[14,3],[7,1]])('逐根先相乘后均值与排名源 %s %s',(n,s)=>{
 const bars=mbiBars(1600),time={adxBars:String(n),smoothBars:String(s)};
 function read(def:typeof PRICE_VADX_DEF,statistic=def.chartCore!){
  const plan=compileFishPreference(def,{statistic,direction:'>',threshold:'0',constraints:[],time});
  return evaluateFishProgram(bars,plan).value;
 }
 const a=read(DIRECTIONAL_ADX_ATR_DEF),v=read(PRICE_VADX_DEF);
 MOMENTUM_ADX_DEFS.forEach((def,i)=>{
  const expected=a.map((x,j)=>momentumValue(x,v[j],i));
  expect(read(def)).toEqual(expected);
  expect(read(def,'avg_'+def.chartCore)).toEqual(displayAverage(expected,24,'avg',5));
  expect(read(def,'avg_'+def.chartCore+'_2')).toEqual(displayAverage(expected,24,'avg2',5));
  const sum=makeStrengthDefinition({...readStrength(strengthDefinition)!,source:def,metric:def.chartCore!,hours:1,compareHours:1});
  expect(readStrength(sum)?.source.id).toBe(def.id);
  for(const key of ['STRENGTH','STRENGTH_RANK','STRENGTH_PERCENTILE','STRENGTH_CHANGE'])
    expect(()=>compileFishPreference(sum,{statistic:key,direction:'>',threshold:'0',constraints:[]})).not.toThrow();
 });
});
