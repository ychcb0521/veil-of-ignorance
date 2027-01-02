import {expect,it} from 'vitest';
import {rollingNet} from '../../rollingNet';
import {NET_ROLLING_DEFS} from '../../deepDig/features';
import {compileEvidencePreference,compileFishPreference} from '../scanPlan';
import {withinCaptureLimit} from '../thresholdRange';
import {evaluateFishProgram} from '../algorithm';
import {freezeCaptureDefinition,captureCardDefinition} from '../captureDefinition';

const calc=(xs:number[],rank=false,window=3,times?:number[])=>Array.from(
  rollingNet(Float64Array.from(xs),times&&Float64Array.from(times),3600000,1,window,rank));

it('正峰含当前，峰值过期、非正峰、缺口和并列上界',()=>{
  expect(calc([100,90,45,45,45])).toEqual([NaN,NaN,55,50,0]);
  expect(calc([-1,-2,0])).toEqual([NaN,NaN,NaN]);
  expect(calc([2,1,-1])[2]).toBe(150);
  expect(calc([1,2,2,1],true)).toEqual([NaN,NaN,100,100/3]);
  expect(calc([1,NaN,1,1],true)).toEqual([NaN,NaN,NaN,NaN]);
  expect(calc([1,2,3,4],true,3,[0,1,3,4].map(t=>t*3600000))).toEqual([NaN,NaN,NaN,NaN]);
});

it('初捕和重捕共用严格小于55%，相等、缺失均不通过',()=>{
  const p=compileEvidencePreference(NET_ROLLING_DEFS[0],{direction:'<',threshold:'55',constraints:[]});
  expect([54.999,55,55.001,NaN].map(v=>withinCaptureLimit(v,p.settings,p.scale))).toEqual([true,false,false,false]);
  expect(p.unavailable).toBeFalsy();
});

it.each(NET_ROLLING_DEFS)('$id 对照独立窗口与冻结还原，最后一个窗口差一根时拒绝',def=>{
  const pref={direction:'<' as const,threshold:'55',constraints:[],time:{hl:'6',avgh:'8'}};
  const p=compileFishPreference(def,pref);
  expect(p.def).toMatchObject({halfLifeHours:6,avgHours:8});
  const frozen=JSON.parse(JSON.stringify(freezeCaptureDefinition(p.def)));
  expect(captureCardDefinition({featureId:def.id,frozen})).toEqual(p.def);
  const bars=Array.from({length:p.warm+4},(_,i)=>({openTime:i*300000,open:100+i,close:101+i,high:102+i,low:99+i,volume:1+i,quoteVolume:1,takerBuyVolume:null}));
  const values=evaluateFishProgram(bars,p).average;
  expect(Number.isFinite(values.at(-1))).toBe(true);
  expect(Number.isNaN(evaluateFishProgram(bars.filter((_,i)=>i!==bars.length-3),p).average.at(-1))).toBe(true);
});
