import {expect,it} from 'vitest';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {FishScanner} from '@/lib/fishScanner';
import type {FishDataAdapter} from '../adapters';
import {makeRazors} from '../captureRazors';
import {buildFishScanSettings} from '../scanPlan';
import {buildConfiguredMiningScan,copyCaptureToMining,initialMiningSettings,readMiningSettings,saveMiningSettings} from '../miningSettings';
import {newMiningState} from '../miningState';
import {captureProfileKey,FISH_ACCOUNT_ADX_KEY} from '../accountSettings';
import {getUserPrefix} from '../../userStoragePrefix';
import {captureTemplateVersion,freezeFishCaptureTemplate,validateFishCaptureTemplate} from '../captureTemplates';
import {signedAdx} from '../../signedAdx';

const step=300000,anchor=Date.UTC(2026,3,15,15),hit=anchor-2*step;
const def={...CBI2_DEF,id:'fake-price',formula:'P = O',scale:1};
const strict={version:'fish-origin-crossing-v3' as const,start:'100',minHours:'',maxHours:'',priorHours:'',priorExtreme:'',retain:true,allowPullback:true,ageEnabled:true,ageHours:'10',requireTarget:true,strictTarget:true};
const selection={exchanges:['binance' as const],includeDuplicates:false};
const cards=['101','103'].map((threshold,i)=>({id:'a'+i,role:'r',enabled:true,featureId:def.id,pref:{threshold,direction:'>' as const,statistic:'结果',constraints:[],...(i?{}:{originCrossing:strict})}}));
const roles=[{id:'r',name:'主趋势',combination:'ordered' as const,razorId:'a'}];
const wick={enabled:false,hours:12,atrMultiple:2};
const turnover={enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]};
const profile=(lower:number)=>({version:1 as const,cards,roles,selection,combination:'and' as const,downwardWick:wick,lookbackHours:1,
 razors:makeRazors([{id:'a',name:'ADX-自制',rules:[],gates:[{kind:'adx-signed-return-5m-v1',enabled:true,limit:{mode:'<',lower}}]}],{})});
it('冻结和导入保留严格目标和独立剃刀，变更阈值不能冒用原指纹',()=>{
 const frozen=freezeFishCaptureTemplate({...profile(25),wick,turnover,lookback:{hours:1,followsInterval:false}},[def]);
 expect(captureTemplateVersion(frozen)).toBe(23);
 const imported=JSON.parse(JSON.stringify(frozen));
 validateFishCaptureTemplate(imported);
 expect(freezeFishCaptureTemplate(imported,[])).toEqual(frozen);
 imported.razors.plans[0].gates[0].limit.lower=24;
 expect(()=>validateFishCaptureTemplate(imported)).toThrow();
});
async function run(batch:boolean,price:number,lower=25,missing=false){
 const saved=profile(lower);
 let settings;
 if(batch){
   const key=captureProfileKey(getUserPrefix(),saved);
   expect(key).toBe(FISH_ACCOUNT_ADX_KEY);
   localStorage.setItem(getUserPrefix()+key,JSON.stringify(saved));
   const copied=copyCaptureToMining(initialMiningSettings(newMiningState(),selection),selection);
   copied.scan.turnover=turnover;
   saveMiningSettings(copied);
   const restored=readMiningSettings(undefined,true)!;
   expect(restored.scan.roles).toEqual(roles);
   settings=buildConfiguredMiningScan(restored,[def]);
 }else settings=buildFishScanSettings({...saved,defs:[def],time:'',turnoverFloors:[]}).settings!;
 const market={symbol:'ONEUSDT',base:'ONE',instrument:'ONEUSDT',multiplier:1};
 const adapter:FishDataAdapter={exchange:'binance',btc:()=>market,list:async()=>[market],taker:async(_m,x)=>x,
   candles:async(_m,cut,_signal,q)=>Array.from({length:q.count},(_,i)=>{
     const end=cut-(q.count-1-i)*step;
     const open=end<hit-step?99:end<hit?102:104;
     const close=end<hit?100:end===hit?price:110;
     return {openTime:end-step,open,high:120,low:80,close,volume:1,quoteVolume:1000,takerBuyVolume:null,takerBuyQuoteVolume:0};
   }).slice(missing&&cut===hit?1:0)};
 const scanner=new FishScanner(async()=>Response.json({serverTime:anchor+60000}),undefined,undefined,{binance:adapter});
 const found:number[]=[];
 const report=await scanner.scan({...settings,anchorMs:anchor,signal:new AbortController().signal,onProgress:()=>{},onSignal:s=>found.push(s.timeMs)});
 expect(report.status).toBe('complete');
 return found;
}
it.each([true,false])('批量=%s，补齐时刻读5分钟已收盘，后续涨过不能补买、缺数不放行',async batch=>{
 expect(await run(batch,101)).toEqual([]);
 expect(await run(batch,103)).toEqual([hit]);
 expect(await run(batch,103,25,true)).toEqual([]);
 const score=signedAdx(Array(628).fill(120),Array(628).fill(80),[...Array(627).fill(100),103],14,10).at(-1)!;
 expect(await run(batch,103,score)).toEqual([hit]);
 expect(await run(batch,103,score+.001)).toEqual([]);
});
