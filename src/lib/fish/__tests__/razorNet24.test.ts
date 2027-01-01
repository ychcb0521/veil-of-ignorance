import {expect,it} from 'vitest';
import {makeRazors,validateRazors} from '../captureRazors';
import {withNet24,hasNet24} from '../razorNet24';
import {qualityMetricPlan} from '../quality';
import {createCaptureExclusionCheck} from '../captureExclusionCheck';
import {qualityConditionMet} from '../qualityVeto';
import {editRazors,parseRazors} from '../../../components/FishRazorPlans';
const zero={id:'z',name:'方案 0',rules:[]};
const book=makeRazors([zero,{...zero,id:'b',name:'其他'}],{});
it('isolates zero and preserves a round trip without duplicate gates',()=>{
 const next=withNet24(book,true);
 expect(validateRazors(next)).toEqual(next);
 expect(next.plans[1]).toEqual(book.plans[1]);
 expect(hasNet24(next)).toBe(true);
 expect(withNet24(next,true)).toEqual(next);
 expect(withNet24(next,false)).toEqual(book);
 expect(parseRazors(editRazors(next))).toEqual(next);
 expect(book.plans[0].rules).toHaveLength(0);
});
it.each([-1,1])('uses closed five minute raw 24h signed ADX at the capture cut %i',async sign=>{
 const rules=withNet24(book,true).plans[0].rules;
 const {metric,snapshot,direction,threshold}=rules[0].indicator!;
 const {plan}=qualityMetricPlan(snapshot,metric);
 expect(plan.strength).toMatchObject({hours:24,mode:'net',ranked:false,source:{step:300000}});
 expect(qualityConditionMet(0,direction,threshold)).toBe(false);
 const cut=300000*2000;
 const read=createCaptureExclusionCheck(rules,async(_,from,to)=>{
   expect(to).toBe(cut);
   return Array.from({length:(to-from)/300000},(_,i)=>{
     const close=10000+sign*i+2*Math.sin(i);
     return {openTime:from+i*300000,open:close,high:close+1,low:close-1,close,volume:10+i%7,quoteVolume:close*10,takerBuyVolume:null};
   });
 },new AbortController().signal);
 const reason=await read('binance',{market:'crypto',symbol:'TESTUSDT'},cut+12345);
 expect(Boolean(reason)).toBe(sign<0);
});
