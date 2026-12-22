import {it,expect} from 'vitest';
import {fishFeatureDefinitions} from '../features';
import {compileFishPreference} from '../scanPlan';
import {evaluateFishProgram,classifyFishProgram} from '../algorithm';
import {definitionKey} from '../../deepDig/features';

const def=fishFeatureDefinitions([]).find(d=>d.id==='fish-rolling-return-v1');
const planFor=(avgh?:string,interval:'5m'|'1h'='5m')=>compileFishPreference(def!,{threshold:'5',direction:'>',constraints:[],time:{interval,avgh}});
it('可调涨幅默认 24 小时并按已收盘价格计算有符号百分数',()=>{
 expect(def?.name).toContain('24小时涨幅');
 for(const [hours,interval,lag] of [[undefined,'5m',288],['6','1h',6],['0.5','5m',6]] as const){
   const plan=planFor(hours,interval);
   const cut=Date.UTC(2026,11,22);
   const bars=Array.from({length:plan.N},(_,i)=>{
     const n=plan.N-i,close=n===1?110:n===lag+1?100:n===lag+2?125:100;
     return {openTime:cut-n*plan.step,close,open:100,low:90,high:130,volume:1,quoteVolume:100,takerBuyQuoteVolume:50,takerBuyVolume:null};
   });
   const r=evaluateFishProgram(bars,plan);
   expect(r.average.at(-2)).toBeCloseTo(-20);
   expect(r.average.at(-1)).toBeCloseTo(10);
   expect(plan.unit).toBe('%');
   expect(classifyFishProgram('AAA',bars,r,cut,plan).signal?.timeMs).toBe(cut);
   expect(plan.def.short).toContain((hours??'24')+'小时涨幅');
 }
 expect(definitionKey(planFor('6').def)).not.toBe(definitionKey(planFor('24').def));
 for(const bad of ['0','-2','0.1','NaN'])expect(()=>planFor(bad)).toThrow();
});
