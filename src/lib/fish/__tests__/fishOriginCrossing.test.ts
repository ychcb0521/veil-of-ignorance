import {captureProfileKey, FISH_ACCOUNT_ORIGIN_KEY, FISH_ACCOUNT_CROSSING_KEY, type FishAccountSettings} from '../accountSettings';
import {miningCards} from '../mining';
import {originSeries} from '../crossing';
import { freezeFishCaptureTemplate,validateFishCaptureTemplate,captureTemplateVersion } from '../captureTemplates';
import {DIRECTIONAL_ADX_DEF} from '../../deepDig/features';
import {fishFeatureDefinitions} from '../features';
import {expect,it} from 'vitest';
import {CBI2_DEF} from '../../deepDig/features';
import {classifyFishProgram,evaluateFishProgram} from '../algorithm';
import {compileFishPreference} from '../scanPlan';
import {fishTightenable} from '../refilter';
import {roleCandidate} from '../intersection';
import {limitFishLookback} from '../lookback';
import type {FishPreference} from '../preferences';

const def={...CBI2_DEF,id:'cross-price',short:'P',formula:'P = C - 100\nP',scale:1,interval:'5m' as const};
const pref:FishPreference={threshold:'10',statistic:'结果',direction:'>',constraints:[],
  crossing:{version:'fish-crossing-v1',start:'0',hours:'1'}};
const step=300000,cut=Date.UTC(2026,11,20,2);
function run(values:number[],p=pref,scale=1) {
  const plan=compileFishPreference({...def,scale},p);
  const bars=Array.from({length:plan.N},(_,i)=>{
    const t=plan.N-i,close=100+(values[values.length-t]??0);
    return {openTime:cut-t*step,open:close,close,low:close,high:close,volume:10,quoteVolume:1000,takerBuyQuoteVolume:500,takerBuyVolume:null};
  });
  const r=evaluateFishProgram(bars,plan);
  return classifyFishProgram('AAAUSDT',bars,r,cut,plan,cut-3600000);
}

const origin={version:'fish-origin-crossing-v1' as const,start:'0',minHours:'',maxHours:'',priorHours:'',priorExtreme:'',retain:true,allowPullback:true};
const p={...pref,crossing:undefined,originCrossing:origin};
const opt=(a:Partial<typeof origin>)=>({...p,originCrossing:{...origin,...a}});
it('首次达标后20分钟回落仍保留，原本就在正区和回到负区都不算',()=>{
 const r=run([-3,-2,0,5,10,11,8,6,3],p);
 expect(r.signal?.timeMs).toBe(cut-4*step);
 expect(r.signal?.fish?.originTrace).toEqual({originMs:cut-6*step,reachedMs:cut-4*step,elapsedHours:1/6,priorHours:1/6,priorExtreme:-3,priorTruncated:false});
 for(const arr of [[1,6,11],[-1,11,-1],[-1,NaN,12],[-1,8,-1,3]])expect(run(arr,p).signal).toBeUndefined();
 expect(run([-1,10,11],opt({retain:false})).signal).toBeUndefined();
 expect(run([-1,10,11],{...p,count:'2'}).signal).toBeUndefined();
 expect(run([-1,10,11,-1,10],{...p,count:'2'}).signal?.timeMs).toBe(cut);
});
it('门槛、首次到达、下穿倍率',()=>{
 expect(run([-2,5,4,10],opt({allowPullback:false})).signal).toBeUndefined();
 expect(run([-2,5,4,10],p).signal).toBeDefined();
 expect(run([-2,10,10,10,10],opt({minHours:'0.1'})).signal).toBeUndefined();
 expect(run([-2,0,4,10],opt({maxHours:'0.1'})).signal).toBeUndefined();
 expect(run([-2,0,4,10],opt({priorHours:'0.1'})).signal).toBeUndefined();
 expect(run([-2,0,4,10],opt({priorExtreme:'-3'})).signal).toBeUndefined();
 expect(run([2,-1,-5],{...opt({priorExtreme:'4'}),direction:'<',threshold:'-10'},2).signal?.fish?.originTrace?.priorExtreme).toBe(4);
 expect(()=>compileFishPreference(def,{...p,crossing:pref.crossing})).toThrow();
 expect(fishTightenable(compileFishPreference(def,p),compileFishPreference(def,p))).toBe(false);
});
const adx={...p,statistic:'avg_DIRECTIONAL_ADX_2',time:{interval:'5m' as const,window:'1'}};
it('趋势起源 · 模板保存并锁定起点、终点和时长',()=>{
 const defs=fishFeatureDefinitions([DIRECTIONAL_ADX_DEF]);
 const cards=[{id:'a',featureId:DIRECTIONAL_ADX_DEF.id,enabled:true,pref:adx}];
 const frozen=freezeFishCaptureTemplate({cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:1,followsInterval:false}},defs);
 const copy=JSON.parse(JSON.stringify(frozen));
 expect(captureTemplateVersion(copy)).toBe(21);
 validateFishCaptureTemplate(copy);
 expect(copy.cards[0].pref.originCrossing).toEqual(origin);
 copy.cards[0].pref.originCrossing.retain=false;
 expect(()=>validateFishCaptureTemplate(copy)).toThrow();
});

it('按四步当前有效的首次达标时刻补齐，允许同根和回看之外的早期达标，不续期',()=>{
 const basic={...pref,crossing:undefined,threshold:'50'};
 const plans=[p,p,basic,pref].map(x=>compileFishPreference(def,x));
 const rows=[
   run([-2,1,10,...Array(148).fill(3)],p),run([-2,10,8,8,8,8],p),
   run([40,51,60],basic),run([-2,10],pref)
 ].map(r=>limitFishLookback(r,cut,2/60));
 const role={name:'A',mode:'ordered' as const,members:[0,1,2,3],windowHours:12};
 const hit=roleCandidate(rows,plans,role);
 expect(hit.signal?.timeMs).toBe(cut);
 expect(hit.signal?.fish?.algorithms?.[0].originTrace?.reachedMs).toBe(cut-148*step);
 expect(roleCandidate(rows,plans,{...role,windowHours:11}).signal).toBeUndefined();
 expect(roleCandidate(rows,plans,{...role,members:[1,0,2,3]}).signal).toBeUndefined();
 expect(roleCandidate([rows[1],...rows.slice(1)],plans,role).signal?.timeMs).toBe(cut);
});

it('账号隔离，批量还原，以及非连续数据不得借用旧起点',()=>{
 const card={id:'a',featureId:def.id,enabled:true,pref:p};
 const profile:FishAccountSettings={version:1,cards:[card],combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
  downwardWick:{enabled:false,hours:12,atrMultiple:5},lookbackHours:1};
 expect(captureProfileKey('isolated:',profile)).toBe(FISH_ACCOUNT_ORIGIN_KEY);
 expect(captureProfileKey('isolated:',{...profile,cards:[{...card,pref}]})).toBe(FISH_ACCOUNT_CROSSING_KEY);
 const [restored]=miningCards([{id:'a',featureId:def.id,statistic:'结果',threshold:'10',originCrossing:origin}]);
 const plan=compileFishPreference(def,p);
 expect(compileFishPreference(def,restored.pref).algorithmKey).toBe(plan.algorithmKey);
 expect(compileFishPreference(def,opt({maxHours:'1'})).algorithmKey).not.toBe(plan.algorithmKey);
 const series=originSeries(Float64Array.from([-1,10,-1,0,10,10,-1,10]),
  [1,2,3,5,6,7,8,9].map(k=>({openTime:k*step})),step,1,'>',10,plan.settings.originCrossing!,1);
 expect(Array.from(series.main)).toEqual([0,0,0,0,0,0,0,1]);
});
