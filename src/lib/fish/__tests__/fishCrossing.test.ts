import {crossingEvents,POINT_CROSSING_VERSION} from '../crossing';
import { freezeFishCaptureTemplate,validateFishCaptureTemplate,captureTemplateVersion } from '../captureTemplates';
import {DIRECTIONAL_ADX_DEF,TWO_ADX_RETURN_DEF} from '../../deepDig/features';
import {fishFeatureDefinitions} from '../features';
import {expect,it} from 'vitest';
import {CBI2_DEF} from '../../deepDig/features';
import {classifyFishProgram,evaluateFishProgram} from '../algorithm';
import {compileFishPreference} from '../scanPlan';
import {fishTightenable} from '../refilter';
import {limitFishLookback} from '../lookback';
import type {FishPreference} from '../preferences';

const def={...CBI2_DEF,id:'cross-price',short:'P',formula:'P = C - 100\nP',scale:1,interval:'5m' as const};
const pref={threshold:'10',statistic:'结果',direction:'>',constraints:[],
  crossing:{version:'fish-crossing-v1',start:'0',hours:'1'}} satisfies FishPreference;
const step=300000,cut=Date.UTC(2026,11,20,2);
function run(values:number[],p:FishPreference=pref,scale=1) {
  const plan=compileFishPreference({...def,scale},p);
  const bars=Array.from({length:plan.N},(_,i)=>{
    const t=plan.N-i,close=100+(values[values.length-t]??0);
    return {openTime:cut-t*step,open:close,close,low:close,high:close,volume:10,quoteVolume:1000,takerBuyQuoteVolume:500,takerBuyVolume:null};
  });
  const r=evaluateFishProgram(bars,plan);
  return classifyFishProgram('AAAUSDT',bars,r,cut,plan,cut-3600000);
}
it('允许波动、起点严格、触及终点即完成，只在完成当根出现，回到起点后重新计数',()=>{
  expect(run([-5,8,3,10]).signal?.timeMs).toBe(cut);
  for(const v of [[0,11],[3,11],[-1,11,12],[-2,11,4,12],[-3,NaN,11]])expect(run(v).signal).toBeUndefined();
  expect(run([-5,11,3,-1,10]).signal?.timeMs).toBe(cut);
  expect(run([-1,11,4,12],{...pref,count:'2'}).signal).toBeUndefined();
  expect(run([-1,11,4,-2,12],{...pref,count:'2'}).signal?.timeMs).toBe(cut);
});
it('按收盘时间含一小时端点，超出两分钟回看窗口不影响刚完成的新穿越',()=>{
  const middle=Array(11).fill(4);
  expect(limitFishLookback(run([-1,...middle,10]),cut,2/60).signal?.timeMs).toBe(cut);
  expect(run([-1,4,...middle,11]).signal).toBeUndefined();
  expect(run([-1,4,-2,...middle,11]).signal?.timeMs).toBe(cut);
});
it('下穿对称，按显示倍率处理，变更时间不能复用旧轮次',()=>{
  const p={...pref,threshold:'-10',direction:'<' as const};
  expect(run([2,-4,-1,-5],p,2).signal?.timeMs).toBe(cut);
  expect(run([-2,-11],p).signal).toBeUndefined();
  const plan=compileFishPreference(def,pref);
  const other=compileFishPreference(def,{...pref,crossing:{...pref.crossing!,hours:'2'}});
  expect(other.algorithmKey).not.toBe(plan.algorithmKey);
  expect(fishTightenable(plan,other)).toBe(false);
  expect(run([3,11],{...pref,crossing:undefined}).signal).toBeDefined();
  for(const patch of [{start:'10'},{start:''},{hours:'0'},{hours:'0.01'}])
    expect(()=>compileFishPreference(def,{...pref,crossing:{...pref.crossing!,...patch}})).toThrow();
});

const adx={...pref,statistic:'avg_DIRECTIONAL_ADX_2',time:{interval:'5m' as const,window:'1'}};
it('区间穿越 · 带方向的 ADX avg₂ 在回看两分钟时仍能使用过去一小时读数',()=>{
 const plan=compileFishPreference(DIRECTIONAL_ADX_DEF,adx);
 const bars=Array.from({length:plan.N+100},(_,i)=>{
   const close=100+Math.abs(i-plan.N)*0.01;
   return {openTime:cut+i*step,open:close,close,low:close-.01,high:close+.01,volume:10,quoteVolume:1000,takerBuyQuoteVolume:500,takerBuyVolume:null};
 });
 const r=evaluateFishProgram(bars,plan);
 const j=r.average.findIndex((v,i)=>i>plan.N&&v>=10);
 expect(j).toBeGreaterThan(plan.N);
 expect(Math.min(...r.average.slice(j-12,j))).toBeLessThan(0);
 for (const k of [j,j+1]) {
   const batch=bars.slice(k+1-plan.N,k+1),at=batch.at(-1)!.openTime+step;
   const row=classifyFishProgram('AAA',batch,evaluateFishProgram(batch,plan),at,plan,at-120000);
   expect(limitFishLookback(row,at,2/60).signal?.timeMs).toBe(k===j?at:undefined);
 }
});
it('区间穿越 · 模板保存并锁定起点、终点和时长',()=>{
 const defs=fishFeatureDefinitions([DIRECTIONAL_ADX_DEF]);
 const cards=[{id:'a',featureId:DIRECTIONAL_ADX_DEF.id,enabled:true,pref:adx}];
 const frozen=freezeFishCaptureTemplate({cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:1,followsInterval:false}},defs);
 const copy=JSON.parse(JSON.stringify(frozen));
 expect(captureTemplateVersion(copy)).toBe(20);
 validateFishCaptureTemplate(copy);
 expect(copy.cards[0].pref.crossing).toEqual(pref.crossing);
 copy.cards[0].pref.crossing.hours='2';
 expect(()=>validateFishCaptureTemplate(copy)).toThrow();
});

const single:FishPreference={...pref,crossing:{version:'fish-point-crossing-v1'}};
it('指南针单点只在相邻已收盘读数严格越过阈值时触发，独立计次',()=>{
 for(const sign of [1,-1]){
   const settings:FishPreference={...single,direction:sign===1?'>':'<',threshold:String(10*sign)};
   const check=(values:number[],count='1')=>run(values.map(v=>sign*v),{...settings,count},2);
   expect(check([5,6]).signal?.timeMs).toBe(cut);
   expect(check([4,5]).signal).toBeUndefined();
   expect(check([4,6,7]).signal).toBeUndefined();
   expect(check([4,NaN,7]).signal).toBeUndefined();
   expect(check([4,6,7,5,6],'2').signal?.timeMs).toBe(cut);
   expect(check([4,6,7,8],'2').signal).toBeUndefined();
   expect(limitFishLookback(check([5,6]),cut,2/60).signal?.timeMs).toBe(cut);
   const plan=compileFishPreference(def,settings);
   const plain=compileFishPreference(def,{...settings,crossing:undefined});
   expect(plan.algorithmKey).not.toBe(plain.algorithmKey);
   expect(plan.warm).toBe(plain.warm+1);
   expect(fishTightenable(plan,plain)).toBe(false);
 }
});
it('指南针单点冻结独立版本，拒绝缺值和混填区间参数',()=>{
 const cards=[{id:'a',featureId:def.id,enabled:true,pref:single}];
 const frozen=freezeFishCaptureTemplate({cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:1,followsInterval:false}},[def]);
 const copy=JSON.parse(JSON.stringify(frozen));
 expect(captureTemplateVersion(copy)).toBe(25);
 validateFishCaptureTemplate(copy);
 copy.cards[0].pref.direction='<';
 expect(()=>validateFishCaptureTemplate(copy)).toThrow();
 expect(()=>compileFishPreference(def,{...single,threshold:''})).toThrow();
 expect(()=>compileFishPreference(def,{...single,crossing:{...single.crossing!,start:'1'} as FishPreference['crossing']})).toThrow();
});

it('指南针单点不能跨过缺失的 K 线，断档后从新相邻收盘恢复',()=>{
 const bars=[0,2,3,4,5].map(i=>({openTime:i*step}));
 const events=crossingEvents(Float64Array.of(6,4,5,4,3),bars,step,1,'<',5,{version:POINT_CROSSING_VERSION});
 expect(Array.from(events)).toEqual([NaN,NaN,0,1,0]);
});

it('自制两因素 ADX avg_2 仅在下穿 5 的收盘入选',()=>{
 const plan=compileFishPreference(TWO_ADX_RETURN_DEF,{...single,statistic:'avg_TWO_ADX_RETURN_2',direction:'<',threshold:'5',time:{interval:'5m',window:'24'}});
 const bars=Array.from({length:plan.N+600},(_,i)=>{
   const close=200-Math.abs(i-plan.N)*0.04;
   return {openTime:cut+i*step,open:close,close,low:close-.01,high:close+.01,volume:10,quoteVolume:1000,takerBuyQuoteVolume:500,takerBuyVolume:null};
 });
 const {average}=evaluateFishProgram(bars,plan);
 const j=average.findIndex((v,i)=>i>plan.N && average[i-1]*plan.scale>=5 && v*plan.scale<5);
 expect(j).toBeGreaterThan(plan.N);
 for(const k of [j-1,j,j+1]){
   const batch=bars.slice(k+1-plan.N,k+1),at=batch.at(-1)!.openTime+step;
   const result=classifyFishProgram('AAA',batch,evaluateFishProgram(batch,plan),at,plan,at-120000);
   expect(result.signal?.timeMs).toBe(k===j?at:undefined);
 }
});

it('持续时间使用独立的连续收盘窗口，等于、缺数重算，超时当根才触发',()=>{
 for(const sign of [1,-1]){
   const p:FishPreference={...single,direction:sign>0?'>':'<',threshold:'0',crossing:{version:'fish-duration-v1',hours:'1'}};
   const values=Array(14).fill(sign);
   const event=(xs:number[],count='1')=>run(xs,{...p,count}).signal?.timeMs;
   expect(event(values.slice(1))).toBeUndefined();
   expect(event(values)).toBe(cut);
   expect(event([...values,sign])).toBeUndefined();
   expect(event([sign,0,...values.slice(1)])).toBeUndefined();
   expect(event([sign,NaN,...values.slice(1)])).toBeUndefined();
   expect(event([...values,0,...values],'2')).toBeUndefined(); // 第一次已在一小时计次窗口外
   const twice={...p,count:'2',crossing:{version:'fish-duration-v1',hours:'0.1'} as const};
   expect(run([sign,sign,sign,0,sign,sign,sign],twice).signal?.timeMs).toBe(cut);
   for(const hours of ['','0','-1','Infinity','8785'])expect(()=>compileFishPreference(def,{...p,crossing:{version:'fish-duration-v1',hours}})).toThrow();
 }
});
