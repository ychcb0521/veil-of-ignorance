import {it,expect} from 'vitest';
import {loadStrengthChart,strengthChartPlan} from '../strengthChartLoader';
import {strengthPlot,strengthThrough} from '../../strengthChart';
import {compileFishPreference} from '../scanPlan';
import {strengthDefinition,readStrength} from '../strengthDefinition';
import {FishError} from '../shared';
import type {FishReconstructionLoader} from '../reconstruction';
import {evaluateFishProgram} from '../algorithm';

const step=300000,cut=step*10000;
it('static analysis covers the loaded right tail but playback cannot see it',()=>{
  const last={time:cut-step};
  const focus=cut-100*step;
  expect(strengthThrough(last,step,focus,true,cut)).toBe(cut);
  expect(strengthThrough(last,step,focus,false,cut)).toBe(focus);
  expect(strengthThrough({...last,cba2Closed:false},step,focus,true,cut)).toBe(last.time);
  expect(strengthThrough(last,step,focus,true,cut-1)).toBe(cut-60000);
});
const row={id:'abc',timeLabel:'',fallbackZone:'',symbol:'AAAUSDT',timeMs:cut};
const signal=new AbortController().signal;
const time={strength:{...readStrength(strengthDefinition)!,source:{...strengthDefinition,id:'fixture',formula:'PX = C'},metric:'PX',hours:'2',compareHours:'1'}};
const series:FishReconstructionLoader=async(_,from,end,plan)=>{
  expect(end).toBe(cut);
  return Array.from({length:(end-from)/step},(_,i)=>{
    const openTime=from+i*step,close=20;
    const rank=openTime<end-step?17:5;
    return {openTime,open:close,high:close,low:close,close,volume:1,quoteVolume:20,takerBuyVolume:null,
      ...(plan.strength?.ranked?{strengthRank:{key:plan.strength!.key,rank,total:100,percentile:101-rank,value:40}}:{})};
  });
};
it('同一时间、源指标与捕捞读数一致，只读取一次市场横截面',async()=>{
  const plan=strengthChartPlan({time,lines:{change:true,value:true,rank:true}});
  let calls=0;
  const result=await loadStrengthChart((...args)=>{calls++;return series(...args);},row,cut-step*10,step,plan,true,signal);
  expect(calls).toBe(1);
  expect(result.data.points[cut]).toEqual({percentile:96,value:40,rank:5,change:12});
  const capture=compileFishPreference(strengthDefinition,{time,statistic:'STRENGTH_CHANGE',direction:'>',threshold:'5',constraints:[]});
  const data=await series(row,cut-step*capture.N,cut,capture,signal);
  expect(evaluateFishProgram(data,capture).average.at(-1)).toBe(result.data.points[cut].change);
});
it('缺名单时可以保留累积曲线，不能补出名次',async()=>{
  const plan=strengthChartPlan({time});
  const {data,notice}=await loadStrengthChart(async(...args)=>{
    if(args[3].strength?.ranked)throw new FishError('无名单','history');
    return series(...args);
  },row,cut-step*10,step,plan,true,signal);
  expect(notice).toBe('无名单');expect(data.points[cut]).toEqual({value:40});
  expect(strengthChartPlan({time,lines:{percentile:false,value:true}}).strength?.ranked).toBe(false);
});
it('跨周期取当时最近已收盘值，缺口和未来均留空',()=>{
  const data={step:5,chartStep:2,through:13,points:{5:{rank:2},15:{rank:1}}};
  expect(strengthPlot([0,2,4,6,8,10,12,14].map(timestamp=>({timestamp})),'rank',data))
    .toEqual([{},{},{value:2},{value:2},{},{},{},{}]);
  expect(strengthPlot([{timestamp:0}],'rank',{...data,chartStep:15})).toEqual([{}]);
});
