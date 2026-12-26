import {it,expect} from 'vitest';
import {abundanceValue} from '../directionalTwoAdx';
import {ABUNDANCE_DEF,PRICE_VADX_DEF,DIRECTIONAL_ADX_ATR_DEF} from '../deepDig/features';
import {compileFishPreference} from '../fish/scanPlan';
import {evaluateFishProgram} from '../fish/algorithm';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {displayAverage} from '../avgHighlight';
import {metricBarPeriod} from '../fish/qualityAdditionMetric';
it('量能充沛度四象限、零、分母下限和缺失',()=>{
 for(const [a,v,r] of [[10,30,4.5],[-10,30,-4.5],[10,-30,1.5],[-10,-30,-1.5],[30,0,0],[.01,30,45],[-.01,-30,-15],[0,30,0],[0,0,0]])expect(abundanceValue(a,v)).toBe(r);
 expect(abundanceValue(1,NaN)).toBeNaN();
 expect(abundanceValue(1,0,1,1,0)).toBeNaN();
 expect(metricBarPeriod(ABUNDANCE_DEF)).toMatchObject({bars:14,smoothBars:3,ratioFloor:1,returnWeight:1.5,volumeWeight:.5});
});
it.each([false,true])('捕捞逐根与两个原值一致 %s',custom=>{
 const bars=mbiBars(1600),time=custom?{adxBars:'7',smoothBars:'1',ratioFloor:'2',returnWeight:'2',volumeWeight:'0.25'}:{};
 function read(def:typeof PRICE_VADX_DEF,statistic=def.chartCore!){
  const plan=compileFishPreference(def,{statistic,direction:'>',threshold:'0',constraints:[],time});
  return evaluateFishProgram(bars,plan).value;
 }
 const a=read(DIRECTIONAL_ADX_ATR_DEF),v=read(PRICE_VADX_DEF);
 const expected=a.map((x,i)=>Math.sign(x)*Math.abs(v[i])/Math.max(Math.abs(x),custom?2:1)*(v[i]>0?(custom?2:1.5):v[i]<0?(custom ? .25 : .5):1));
 expect(expected.some(Number.isFinite)).toBe(true);
 expect(read(ABUNDANCE_DEF)).toEqual(expected);
 expect(read(ABUNDANCE_DEF,'avg_VOLUME_ABUNDANCE')).toEqual(displayAverage(expected,24,'avg',5));
 expect(read(ABUNDANCE_DEF,'avg_VOLUME_ABUNDANCE_2')).toEqual(displayAverage(expected,24,'avg2',5));
});
