import {TWO_ADX_RETURN_DEF} from '../../deepDig/features';
import {captureProfileKey, FISH_ACCOUNT_ORIGIN_KEY, FISH_ACCOUNT_CROSSING_KEY, type FishAccountSettings} from '../accountSettings';
import {miningCards} from '../mining';
import {originSeries} from '../crossing';
import { freezeFishCaptureTemplate,validateFishCaptureTemplate,captureTemplateVersion } from '../captureTemplates';
import {DIRECTIONAL_TWO_ADX_DEF,PRICE_VADX_DEF,SIGNED_ADX_ATR_DEF,DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF,DIRECTIONAL_ADX_ATR_VD_DEF,DIRECTIONAL_ADX_ATR_DEF,DIRECTIONAL_ADX_DEF} from '../../deepDig/features';
import {fishFeatureDefinitions} from '../features';
import {expect,it} from 'vitest';
import {CBI2_DEF} from '../../deepDig/features';
import {classifyFishProgram,evaluateFishProgram} from '../algorithm';
import {compileFishPreference} from '../scanPlan';
import {fishTightenable} from '../refilter';
import {roleCandidate,roleFishResults} from '../intersection';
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
it.each([TWO_ADX_RETURN_DEF,DIRECTIONAL_TWO_ADX_DEF,PRICE_VADX_DEF,SIGNED_ADX_ATR_DEF,DIRECTIONAL_ADX_DEF,DIRECTIONAL_ADX_ATR_DEF,DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF,DIRECTIONAL_ADX_ATR_VD_DEF])('趋势起源 · $short 模板保存并锁定起点、终点和时长',feature=>{
 const adx={...p,statistic:'avg_'+feature.chartCore+'_2',time:{interval:'5m' as const,window:'1',...(feature===TWO_ADX_RETURN_DEF?{volumeWeight:'0.27',returnWeight:'7'}:{}),...((feature===PRICE_VADX_DEF||feature===DIRECTIONAL_TWO_ADX_DEF||feature===TWO_ADX_RETURN_DEF)?{adxBars:'12',smoothBars:'5'}:{})}};
 const defs=fishFeatureDefinitions([feature]);
 const cards=[{id:'a',featureId:feature.id,enabled:true,pref:adx}];
 const frozen=freezeFishCaptureTemplate({cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:1,followsInterval:false}},defs);
 const copy=JSON.parse(JSON.stringify(frozen));
 expect(captureTemplateVersion(copy)).toBe(21);
 const v2=freezeFishCaptureTemplate({cards:[{...cards[0],pref:{...adx,originCrossing:ageRule}}],combination:'or',
   selection:frozen.selection,wick:frozen.wick,turnover:frozen.turnover,lookback:frozen.lookback},defs);
 const restored=JSON.parse(JSON.stringify(v2));
 expect(captureTemplateVersion(restored)).toBe(22);
 validateFishCaptureTemplate(restored);
 restored.cards[0].pref.originCrossing.ageHours='4';
 expect(()=>validateFishCaptureTemplate(restored)).toThrow();
 validateFishCaptureTemplate(copy);
 if((feature===PRICE_VADX_DEF||feature===DIRECTIONAL_TWO_ADX_DEF||feature===TWO_ADX_RETURN_DEF)){
   expect(copy.cards[0].pref.time).toMatchObject({adxBars:'12',smoothBars:'5'});
   const tampered=JSON.parse(JSON.stringify(copy));
   if(feature===TWO_ADX_RETURN_DEF)tampered.cards[0].pref.time.volumeWeight='0.1';
   else tampered.cards[0].pref.time.smoothBars='6';
   expect(()=>validateFishCaptureTemplate(tampered)).toThrow();
 }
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

const ageRule={...origin,version:'fish-origin-crossing-v2' as const,ageEnabled:true,ageHours:'3',requireTarget:true};
const agePref={...p,originCrossing:ageRule};
const lastPref={...pref,crossing:undefined,threshold:'50'};
function completion(ageMinutes:number,atTarget=true,lag=0,rule=ageRule) {
 const a={...p,originCrossing:rule};
 const values=[-3,0,...Array(11).fill(5),10,...Array(ageMinutes/5-12).fill(10)];
 if(!atTarget)values[values.length-1]=5;
 const rows=[run([...values,...Array(lag).fill(atTarget?5:10)],a),run([0,...Array(1+lag).fill(60)],lastPref)];
 return roleCandidate(rows,[a,lastPref].map(x=>compileFishPreference(def,x)),{name:'A',mode:'ordered',members:[0,1]});
}
it('按补齐时刻判龄，迟扫不追溯否决，也不借用事后重新达标',()=>{
 expect(completion(300).signal).toBeUndefined();
 expect(completion(180,true,1).signal?.timeMs).toBe(cut-step);
 expect(completion(180,false,1).signal).toBeUndefined();
 expect(completion(185).signal).toBeUndefined();
 expect(completion(180,false,1,{...ageRule,requireTarget:false}).signal).toBeDefined();
 expect(completion(300,true,0,{...ageRule,ageEnabled:false}).signal).toBeDefined();
 expect(completion(95,true,0,{...ageRule,ageHours:'1.5'}).signal).toBeUndefined();
 expect(completion(90,true,0,{...ageRule,ageHours:'1.5'}).signal).toBeDefined();
});
it('角色交集重验并集中的有效路线，排除已过期或尚未触发的替代路线',()=>{
 const rows=[run([-1,0,...Array(11).fill(4),...Array(49).fill(10)],agePref),
   run([0,...Array(37).fill(60)],lastPref),run([0,60],lastPref)];
 const plans=[agePref,lastPref,lastPref].map(x=>compileFishPreference(def,x));
 const check=(mode:'or'|'ordered')=>roleFishResults(rows,plans,{roleJoin:'and',roles:[
   {mode,name:'A',members:[0,1]},{mode:'or',name:'B',members:[2]}]});
 expect(check('or').signal?.fish?.hitAlgorithms).toEqual([2,3]);
 expect(check('ordered').signal).toBeUndefined();
 rows[1]=run([0,60],lastPref);
 rows[2]=run([0,60,60],lastPref);
 expect(check('or').signal).toBeUndefined();
});
it('趋势年龄与当前目标各自独立，重过目标不续期，跌回起点外才重启',()=>{
 const a=run([-1,0,10,4,10],agePref);
 expect(a.signal?.timeMs).toBe(cut-2*step);
 expect(a.signal?.fish?.originTrace?.originMs).toBe(cut-3*step);
 expect(run([-1,0,10,4,-1,0,10],agePref).signal?.fish?.originTrace?.originMs).toBe(cut-step);
 expect(run([2,0,-5,-10],{...agePref,threshold:'-10',direction:'<'}).signal).toBeDefined();
 for(const ageHours of ['','0','-1','NaN','Infinity']){
   expect(()=>compileFishPreference(def,{...agePref,originCrossing:{...ageRule,ageHours}})).toThrow();
 }
 expect(compileFishPreference(def,agePref).algorithmKey).not.toBe(compileFishPreference(def,p).algorithmKey);
});
it('真实扫描路径与指定历史锚点一致，15分钟起源卡按5分钟补齐时刻核验',async()=>{
 const {FishScanner}=await import('../../fishScanner');
 const start=cut-3*3600000;
 let serverTime=cut+60000;
 const request:typeof fetch=async input=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith('/time'))return Response.json({serverTime});
   if(url.pathname.endsWith('/exchangeInfo'))return Response.json({symbols:[{symbol:'AAAUSDT',baseAsset:'AAA',contractType:'PERPETUAL',quoteAsset:'USDT',status:'TRADING',filters:[{filterType:'PRICE_FILTER',tickSize:'0.01'}]}]});
   if(!url.pathname.endsWith('/klines'))throw Error('unexpected '+url.pathname);
   const rows=[],dt=url.searchParams.get('interval')==='15m'?3*step:step;
   for(let t=Number(url.searchParams.get('startTime'));t<=Number(url.searchParams.get('endTime'));t+=dt){
     const at=t+dt;
     const price=dt===step?(at>=serverTime-60000?160:100):at<start?95:at<start+3600000?101:110;
     rows.push([t,price,price,price,price,100,t+dt-1,10000,12,60,6000,0]);
   }
   return Response.json(rows);
 };
 const slow={...def,interval:'15m' as const};
 const algorithms=[{feature:slow,algorithm:compileFishPreference(slow,agePref).settings},
   {feature:def,algorithm:compileFishPreference(def,lastPref).settings}];
 for(const after of [0,step])for(const replay of [false,true]){
   serverTime=cut+after+60000;
   const found:number[]=[];
   const report=await new FishScanner(request).scan({algorithms,combination:{roles:[{mode:'ordered',name:'A',members:[0,1]}]},
     signal:new AbortController().signal,lookbackHours:1,...(replay?{anchorMs:serverTime}:{}),
     onProgress:()=>{},onSignal:s=>{found.push(s.timeMs);}});
   expect(report.status).toBe('complete');
   expect(found,JSON.stringify(report).slice(0,600)).toEqual(after?[]:[cut]);
 }
},30000);
it('严格目标原值等于门槛不能触发或保留，旧版仍含等号',()=>{
 const strict={...agePref,originCrossing:{...ageRule,version:'fish-origin-crossing-v3' as const,strictTarget:true}};
 expect(run([-1,0,10],agePref).signal).toBeDefined();
 expect(run([-1,0,10],strict).signal).toBeUndefined();
 expect(run([-1,0,10,11],strict).signal?.timeMs).toBe(cut);
 expect(run([1,0,-10],{...strict,threshold:'-10',direction:'<'}).signal).toBeUndefined();
 const plans=[strict,lastPref].map(x=>compileFishPreference(def,x));
 const role={name:'严格',mode:'ordered' as const,members:[0,1]};
 expect(roleCandidate([run([-1,11,10],strict),run([0,60],lastPref)],plans,role).signal).toBeUndefined();
 expect(roleCandidate([run([-1,11,10,12],strict),run([0,60],lastPref)],plans,role).signal).toBeDefined();
 expect(()=>compileFishPreference(def,{...strict,originCrossing:{...strict.originCrossing,strictTarget:false}})).toThrow();
});
