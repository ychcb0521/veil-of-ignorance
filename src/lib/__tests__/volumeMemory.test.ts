import {it,expect} from 'vitest';
import {memorySeries} from '../directionalTwoAdx';
import {MEMORY_DEF,PRICE_VADX_DEF,DIRECTIONAL_ADX_ATR_DEF} from '../deepDig/features';
import {compileFishPreference} from '../fish/scanPlan';
import {evaluateFishProgram} from '../fish/algorithm';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {displayAverage} from '../avgHighlight';
import {metricBarPeriod} from '../fish/qualityAdditionMetric';
it('记忆初始化、反转、断档和四象限',()=>{
 expect(Array.from(memorySeries([10,-10,10,-10],[30,30,-30,-30],1))).toEqual([4.5,-4.5,1.5,-1.5]);
 expect(Array.from(memorySeries([10,10,-10,-10,NaN,10,10],[20,20,20,20,20,20,20],2))).toEqual([NaN,3,0,-1.5,NaN,NaN,3]);
 expect(Array.from(memorySeries([10,10,10],[20,20,20],2,1.5,.5,1,[0,1,3],1))).toEqual([NaN,3,NaN]);
 expect(metricBarPeriod(MEMORY_DEF)).toMatchObject({memoryBars:14});
});
it.each([false,true])('捕捞逐根与两个原值一致 %s',custom=>{
 const bars=mbiBars(1600),time=custom?{memoryBars:'5',adxBars:'7',smoothBars:'1',ratioFloor:'2',returnWeight:'2',volumeWeight:'0.25'}:{};
 function read(def:typeof PRICE_VADX_DEF,statistic=def.chartCore!){
  const plan=compileFishPreference(def,{statistic,direction:'>',threshold:'0',constraints:[],time});
  return evaluateFishProgram(bars,plan).value;
 }
 const a=read(DIRECTIONAL_ADX_ATR_DEF),v=read(PRICE_VADX_DEF);
 const expected=memorySeries(a,v,custom?5:14,custom?2:1.5,custom?.25:.5,custom?2:1);
 expect(expected.some(Number.isFinite)).toBe(true);
 expect(read(MEMORY_DEF)).toEqual(expected);
 expect(read(MEMORY_DEF,'avg_VOLUME_MEMORY')).toEqual(displayAverage(expected,24,'avg',5));
 expect(read(MEMORY_DEF,'avg_VOLUME_MEMORY_2')).toEqual(displayAverage(expected,24,'avg2',5));
});
