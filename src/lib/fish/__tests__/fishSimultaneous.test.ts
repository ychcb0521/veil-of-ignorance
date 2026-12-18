// 【用户要求】2026-12-18「我需要的是三卡同时满足」：simultaneous-v1。
import {expect,it} from 'vitest';
import {combineFishResults,fishCombinationKey,simultaneousFishResults,type FishMemberResult} from '../intersection';
import {limitFishLookback} from '../lookback';
import {combinationFields,storedCombination} from '../accountSettings';
import type {FishProgram} from '../algorithm';
const H=3_600_000,anchor=Date.UTC(2026,3,9,15,40),lookback=2/60;
const plans=['raw','avg','avg2'].map(k=>({algorithmKey:'adx|'+k,def:{id:'adx',name:'ADX',short:'ADX'},settings:{direction:'>',threshold:1},step:300000} as unknown as FishProgram));
const hit=(start:number,k:number):FishMemberResult=>({outcome:'hit',signal:{exchange:'binance',id:'m'+k,symbol:'RAVEUSDT',timeMs:start,timeLabel:'',fallbackZone:'',
  fish:{featureId:'adx',algorithmKey:plans[k].algorithmKey,average:k,threshold:1,cutoffMs:anchor-60_000,startIndex:5,cutoffIndex:5} as never}});
const bound=(rows:FishMemberResult[])=>rows.map(r=>limitFishLookback(r,anchor,lookback));
const run=(rows:FishMemberResult[])=>limitFishLookback(combineFishResults(bound(rows),plans,'all'),anchor,lookback);
const now=anchor-60_000;

it('最后补齐的那张卡新上穿即命中，其余卡早已满足也算；信号时间=最后补齐那一刻',()=>{
  const r=run([hit(now-30*H,0),hit(now,1),hit(now-5*H,2)]);
  expect(r.outcome).toBe('hit');
  expect(r.signal!.timeMs).toBe(now);
  expect(r.signal!.fish!.combination).toBe('all');
  expect(r.signal!.fish!.lastAlgorithms).toEqual([2]);
  expect(r.signal!.fish!.algorithmKey).toBe(fishCombinationKey(plans,'all'));
  expect(r.signal!.fish!.algorithms).toHaveLength(3);
  // 旧交集：只有一张卡在回看内新上穿，不出鱼
  expect(limitFishLookback(combineFishResults(bound([hit(now-30*H,0),hit(now,1),hit(now-5*H,2)]),plans,'and'),anchor,lookback).outcome).not.toBe('hit');
});
it('整段历史都满足（起点不明）的卡也算此刻满足；全部起点不明则不入库',()=>{
  expect(run([{outcome:'unknown'},hit(now,1),{outcome:'unknown'}]).signal?.timeMs).toBe(now);
  expect(run([{outcome:'unknown'},{outcome:'unknown'},{outcome:'unknown'}]).outcome).toBe('unknown');
});
it('同时满足始于回看之前：本轮不收录；任一卡此刻不满足、缺数据或被剃掉都不出鱼',()=>{
  expect(run([hit(now-3*H,0),hit(now-2*H,1),hit(now-H,2)]).outcome).toBe('outside');
  expect(run([hit(now,0),{outcome:'below'},hit(now,2)]).outcome).toBe('below');
  expect(run([hit(now,0),{outcome:'missing'},hit(now,2)]).outcome).toBe('missing');
  expect(run([hit(now,0),{outcome:'readings'},hit(now,2)]).outcome).toBe('readings');
  expect(run([hit(now,0),{outcome:'blocked',exclusion:'黑名单'},hit(now,2)])).toEqual({outcome:'blocked',exclusion:'黑名单'});
});
it('单卡时与单卡结论相同；交集与并集的键和结论不变',()=>{
  const one=hit(now,0);
  expect(simultaneousFishResults([one],[plans[0]])).toBe(one);
  expect(fishCombinationKey(plans,'and')).toBe(['adx|avg','adx|avg2','adx|raw'].join('&'));
  expect(fishCombinationKey(plans,'or')).toBe('any(adx|avg&adx|avg2&adx|raw)');
  expect(fishCombinationKey(plans,'all')).toBe('all(adx|avg&adx|avg2&adx|raw)');
});
it('账号存成 and + intersection：旧页面仍读到合法的交集，新页面读回同时满足',()=>{
  expect(combinationFields('all')).toEqual({combination:'and',intersection:'simultaneous-v1'});
  expect(combinationFields('and')).toEqual({combination:'and'});
  expect(combinationFields('or')).toEqual({combination:'or'});
  expect(storedCombination({combination:'and',intersection:'simultaneous-v1'})).toBe('all');
  expect(storedCombination({combination:'or',intersection:'simultaneous-v1'})).toBe('or');
  expect(storedCombination({combination:'and'})).toBe('and');
});
