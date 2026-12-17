import { ATR_PRICE_PCT_DEF } from '@/lib/deepDig/features';
import { makeQualityBuyFilter } from '../qualityFilters';
import { createIndicatorEntryVetoReader } from '../qualityIndicatorEntryVeto';
import { findQualityAddition } from '../qualityAdditionScan';
import { compileFishProgram } from '../algorithm';
import { CBA_WEAK_VETO_VERSION, INDICATOR_ENTRY_VETO_VERSION } from '../qualityAdditionVeto';
import {it,expect} from 'vitest';
import {ADDITION_VETO_DEFAULTS,ADDITION_VETO_KINDS,guardDistanceConfig,type AdditionEntryVetoKind} from '@/lib/fish/qualityAdditionVeto';
import {collectFishQuality,evaluateQualitySample,qualityResultKey,HISTORICAL_FIRST_ENTRY_V1,type QualityGroup,type QualitySample,type QualityResult} from '@/lib/fish/quality';
import {defaultQualityAddition} from '@/lib/fish/qualityAddition';
import {definitionKey} from '@/lib/deepDig/features';
import {sample as dblBars} from '@/lib/__tests__/fixtures/dblBars';
import {computeDbl5} from '@/lib/dbl5m';
import {createPreEntryGate} from '@/lib/fish/preEntryGate';
import {emptyPreEntryConditions} from '@/lib/fish/preEntryConditions';
import {freezeQualityPlan,planVersionChanges} from '@/lib/fish/qualityPlanVersions';
import {saveQualityPlanTemplate,qualityPlanFromTemplate} from '@/lib/fish/qualityPlanTemplates';
import {newQualityStudy} from '@/lib/fish/quality';
import {beginQualityMonitorRound} from '../qualityMonitorLibrary';
import type {FishReconstructionLoader} from '@/lib/fish/reconstruction';
const M=60000,F=5*M,T=Date.UTC(2026,10,9,12);
const def={id:'shared-audit',name:'审计价格',short:'价格',definition:'',formula:'raw = C',scale:1,unit:'',positive:'1',control:'0',interval:'1m' as const};
const snapshot={featureId:def.id,definitionKey:definitionKey(def),statistic:'raw',interval:'1m',scale:1,threshold:90,direction:'>' as const,average:100,cbi2:100,startAverage:100,previousAverage:99,cutoffMs:T};
const signal={id:'audit',symbol:'AUDITUSDT',timeMs:T,timeLabel:'',fallbackZone:'',fish:snapshot};
const row:QualitySample={id:'audit',enteredAt:T,basis:'signal',importedAt:T,groups:[],source:signal};
const structureAt=(step:number)=>new Map(dblBars().map((bar,i)=>[T+(i-14)*step,{...bar,openTime:T+(i-14)*step,volume:1}]));
const structureBars=structureAt(F),hourlyStructure=structureAt(60*M);
function fixture(kind:AdditionEntryVetoKind):FishReconstructionLoader{return async(_r,from,to,p)=>Array.from({length:(to-from)/p.step},(_,i)=>{
 const at=from+i*p.step;let open=100,close=100,high=101,low=99;
 if(p.step===60*M&&kind==='guard-distance')return hourlyStructure.get(at)??{openTime:at,open,close,high,low,volume:1,takerBuyVolume:.5,DBL5_tick_size:1};
 if(kind==='cba-weak'&&p.step===F){
   const price=at===T-F?90:100+Math.sin(at/F);
   return {openTime:at,open:price,close:price,high:price+1,low:price-1,volume:1,quoteVolume:price,takerBuyVolume:.5,takerBuyQuoteVolume:price/2};
 }
 if(p.step===F){
  if(kind==='guard-distance')return structureBars.get(at)??{openTime:at,open,close,high,low,volume:1,takerBuyVolume:.5,DBL5_tick_size:1};
  if(kind==='volatility'){open=close=100+(Math.abs(at/F)%2);high=close+1;low=close-1;}
  if(kind==='upper-wick'&&at===T-F)high=150;
  if((kind==='lower-wick'||kind==='lower-spike')&&at===T-F)low=50;
  if((kind==='pullback'||kind==='pullback-atr')&&at===T-24*F)high=150;
  if(kind==='double-drop'){close=at<T-6*F?120:at<T-4*F?100:at<T-2*F?119:100;open=close;high=close+1;low=close-1;}
  if(kind==='stall-turn'){
   const seq=[101,102,103,104,105,106,107,108,109,110,111,112,112,112,112,111,110],k=(at-T)/F;
   const price=(n:number)=>n< -17?100:n<0?seq[n+17]:110;
   open=price(k-1);close=price(k);high=Math.max(open,close);low=Math.min(open,close);
  }
  if(kind==='pullback-new-high'&&at>=T-F){open=100;high=100;close=96;low=96;}
 }
 if(p.step===M&&at===T){
  high=106;
  if(kind==='guard-distance'){close=110;high=111;}
 }
 if(p.step===M&&at>=T+M){open=110;close=110;high=111;low=109;}
 if(kind==='fast-drop'&&p.step===M&&at===T-10*M){open=120;high=120;close=100;}
 return {openTime:at,open,close,high,low,volume:1,quoteVolume:100,takerBuyVolume:.5,takerBuyQuoteVolume:50};
});}
// Box-break counts only events AFTER entry, so it has its own post-entry native-event fixtures.
const cases=[...ADDITION_VETO_KINDS.filter(kind=>kind!=='box-break').map(kind=>({kind,timeframe:'5m' as const})),{kind:'guard-distance' as const,timeframe:'1h' as const}];
for(const lane of ['primary','attack'] as const)for(const {kind,timeframe} of cases)it(lane+' '+kind+' '+timeframe+' vetoes the real holding addition and screening gate while preserving the saved template',async()=>{
 const atr=makeQualityBuyFilter('atr-price-pct-v1:ATRP','>',2,true,[ATR_PRICE_PCT_DEF]);
 const rule={...ADDITION_VETO_DEFAULTS[kind],enabled:true,...(kind==='cba-weak'?{flowVersion:CBA_WEAK_VETO_VERSION}:kind==='indicator'?{indicator:{...atr,version:INDICATOR_ENTRY_VETO_VERSION,direction:'>=' as const}}:kind==='guard-distance'?{atr:.5,guardDistance:guardDistanceConfig(undefined,undefined,timeframe)}:{historyHours:6})};
 const base:QualityGroup={id:'g',label:'原始资产',metric:'raw',snapshot,execution:'intrabar-1m',mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:50},rule:{metric:'raw',direction:'<',threshold:0},addition:{...defaultQualityAddition(),maxRounds:1,enabled:true,source:'custom',condition:{id:'add',label:'价格',metric:'raw',direction:'>',threshold:90,enabled:true,snapshot},entryVetoes:[rule]}};
 if(lane==='attack'){const attack={source:'custom' as const,stricterPct:10,condition:base.addition!.condition,entryVetoes:[rule]};base.addition={...base.addition!,entryVetoes:[],rounds:[{...attack,condition:{...attack.condition!,threshold:1000},entryVetoes:[]}],alternativeRounds:[attack],attackFromRound:1};}
 const plan=freezeQualityPlan(base),saved=saveQualityPlanTemplate(newQualityStudy(T),plan,'资产-'+kind,T),original=JSON.stringify(saved.planTemplates),copy=qualityPlanFromTemplate({...saved.planTemplates![0],plan:saved.planTemplates![0].plan!},'独立副本');
 expect(planVersionChanges(copy)).toEqual([]);
 const load=fixture(kind),calculate=(g:QualityGroup)=>evaluateQualitySample(row,g,0,T+4*M,load,new AbortController().signal);
 const baseline=await calculate({...base,addition:{...base.addition!,entryVetoes:[],rounds:base.addition!.rounds?.map(r=>({...r,entryVetoes:[]})),alternativeRounds:base.addition!.alternativeRounds?.map(r=>({...r,entryVetoes:[]}))}});
 expect(baseline.additionFills?.length??(baseline.additionFill?1:0)).toBeGreaterThan(0);
 const actual=await calculate(copy);
 expect(actual.additionFills?.length??(actual.additionFill?1:0)).toBe(0);
 expect(actual.additionVetoes?.some(v=>v.kind===kind)).toBe(true);
 const gate=createPreEntryGate({conditions:{...emptyPreEntryConditions(),entryVetoes:[rule]},start:T,row:signal,load,signal:new AbortController().signal});
 expect((await gate(T+M)).blocked).toBeTruthy();
 expect(JSON.stringify(saved.planTemplates)).toBe(original);
});

it.each([true,false])('keeps the other lane eligible at the same minute (primary veto=%s)',async primaryVeto=>{
 const indicator={version:INDICATOR_ENTRY_VETO_VERSION,label:'价格',metric:'raw',snapshot,direction:'>=' as const,threshold:90};
 const blocked=[{kind:'indicator' as const,enabled:true,indicator}];
 const round={source:'custom' as const,stricterPct:0,condition:{id:'add',enabled:true,label:'价格',snapshot,metric:'raw',direction:'>' as const,threshold:90}};
 const g:QualityGroup={id:'race',label:'同刻加仓',metric:'raw',snapshot,execution:'intrabar-1m',rule:{metric:'raw',direction:'<',threshold:0},
  mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:50},addition:{...defaultQualityAddition(),enabled:true,maxRounds:1,...round,
   rounds:[{...round,entryVetoes:primaryVeto?blocked:[]}],alternativeRounds:[{...round,entryVetoes:primaryVeto?[]:blocked}]}};
 const result=await evaluateQualitySample(row,g,0,T+4*M,fixture('indicator'),new AbortController().signal);
 expect(result.additionFill?.lane).toBe(primaryVeto?'attack':'structure');
 const plan=freezeQualityPlan(g);
 expect(plan.frozenVersions?.find(v=>v.key==='shared-indicator-veto')?.version).toContain(INDICATOR_ENTRY_VETO_VERSION);
 const reordered=JSON.parse(JSON.stringify(plan,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).reverse()):v));
 expect(planVersionChanges(reordered)).toEqual([]);
});

it('waits for a later candidate after a veto and uses only the latest closed bar',async()=>{
 const controller=new AbortController();
 const base={label:'候选收盘价',snapshot,metric:'raw',direction:'>' as const,threshold:105,version:INDICATOR_ENTRY_VETO_VERSION};
 const rule={kind:'indicator' as const,enabled:true,indicator:base};
 const load:FishReconstructionLoader=async(_row,from,to,p)=>Array.from({length:(to-from)/p.step},(_,i)=>{
   const openTime=from+i*p.step,close=openTime===T?110:100;
   return {openTime,open:close,close,low:close-1,high:close+1,volume:1,quoteVolume:close,takerBuyVolume:.5,takerBuyQuoteVolume:close/2};
 });
 const reader=createIndicatorEntryVetoReader([rule],{row:signal,load,signal:controller.signal});
 expect((await reader(T)).hit).toBeUndefined();
 expect((await reader(T+M)).hit?.kind).toBe('indicator');
 expect((await reader(T+2*M)).hit).toBeUndefined();
 const plan=compileFishProgram(def,{statistic:'raw',threshold:90,direction:'>',constraints:[]});
 const fill=await findQualityAddition({row:signal,entry:T,end:T+4*M,candidates:[{plan,label:'价格',scale:1,metric:'raw',direction:'>',threshold:90}],
   entryVetoes:[rule],notional:100,load,signal:controller.signal});
 expect(fill?.at).toBe(T+2*M);
});

it('uses the native closed guard and ATR with a strict one-sided threshold', async () => {
 const guardDistance=guardDistanceConfig(),rule={...ADDITION_VETO_DEFAULTS['guard-distance'],enabled:true,guardDistance};
 const load=fixture('guard-distance'),signalController=new AbortController();
 const gate=createPreEntryGate({conditions:{...emptyPreEntryConditions(),entryVetoes:[rule]},start:T,row:signal,load,signal:signalController.signal});
 const nativeBars=Array.from({length:288},(_,i)=>T-24*60*M+i*F).map(openTime=>structureBars.get(openTime)??{
  openTime,open:100,high:101,low:99,close:100,volume:1,takerBuyVolume:.5,DBL5_tick_size:1
 });
 const native=computeDbl5(nativeBars,{symbol:signal.symbol,config:guardDistance.parameters}).rows.at(-1)!;
 expect(native.darvas_5m_guard).toBeGreaterThan(0);
 expect(native.darvas_5m_guard_atr).toBeGreaterThan(0);
 const exact=native.darvas_5m_guard!+3*native.darvas_5m_guard_atr!;
 const minute=(at:number,close:number)=>({openTime:at-M,open:close,high:close,low:close,close,volume:1,takerBuyVolume:.5});
 expect((await gate(T+M,minute(T+M,exact))).blocked).toBeUndefined();
 expect((await gate(T+2*M,minute(T+2*M,exact+.01))).blocked).toMatch(/1 分钟收盘价.*防守线 v1.*ATR\(14\).*超过阈值 3 ATR/);
 expect((await gate(T+3*M,minute(T+3*M,10))).blocked).toBeUndefined();
 const unformed=createPreEntryGate({conditions:{...emptyPreEntryConditions(),entryVetoes:[rule]},start:T,row:signal,load,signal:signalController.signal,availableStart:T});
 expect(await unformed(T+M,minute(T+M,200))).toMatchObject({pending:expect.stringContaining('等待有效防守线')});
});

it('keeps v1 rejections reproducible but never applies or reuses them in a new holding run', async()=>{
 const indicator={version:INDICATOR_ENTRY_VETO_VERSION,label:'价格',metric:'raw',snapshot,direction:'>=' as const,threshold:100};
 const rule={kind:'indicator' as const,enabled:true,indicator};
 const plain:QualityGroup={id:'first',label:'首仓',metric:'raw',snapshot,rule:{metric:'raw',direction:'<',threshold:0}};
 const plan=freezeQualityPlan({...plain,firstEntryVetoes:[rule]});
 const saved=saveQualityPlanTemplate(newQualityStudy(T),plan,'首仓算法',T);
 const copy=qualityPlanFromTemplate({...saved.planTemplates![0],plan:saved.planTemplates![0].plan!},'副本');
 expect(planVersionChanges(copy)).toEqual([]);
 expect(planVersionChanges({...copy,firstEntryVetoes:[{...rule,indicator:{...indicator,threshold:101}}]})).not.toEqual([]);
 const run=(g:QualityGroup)=>evaluateQualitySample(row,g,0,T+4*M,fixture('indicator'),new AbortController().signal);
 const original=JSON.stringify(copy);
 const replayV1=(g:QualityGroup,prior?:QualityResult,exitAudit=false)=>evaluateQualitySample(
   {...row,exitAudit:exitAudit || undefined},g,0,T+4*M,fixture('indicator'),new AbortController().signal,prior,undefined,undefined,false,HISTORICAL_FIRST_ENTRY_V1);
 const rejected=await replayV1(copy);
 expect(rejected).toMatchObject({entryRejected:true,complete:true,reason:expect.stringContaining('已收盘读数 100')});
 expect(rejected.entryPrice).toBeUndefined();
 const baseline=await run(plain);
 expect(baseline.entryPrice).toBe(100);
 expect(rejected.key).toBe(qualityResultKey(row,copy,0,undefined,HISTORICAL_FIRST_ENTRY_V1));
 const current=await run(copy);
 expect(current.key).not.toBe(rejected.key);
 expect(current.entryPrice).toBe(baseline.entryPrice);
 expect(current.entryRejected).toBeUndefined();
 const results:QualityResult[]=[];
 const study={...newQualityStudy(T),groups:[copy],samples:[{...row,groups:[copy.id]}],results:[rejected]};
 await collectFishQuality({
   study,
   task:'monitor',signal:new AbortController().signal,onProgress:()=>{},onResult:r=>results.push(r),
 },fixture('indicator'),T+4*M);
 expect(results).toHaveLength(1);
 expect(results[0]).toMatchObject({key:current.key,entryPrice:100});
 const rekeyed={...study,results:[{...rejected,key:current.key}]};
 const {capture}=beginQualityMonitorRound(rekeyed,rekeyed,T);
 expect(capture.results.has(current.key)).toBe(false);
 await collectFishQuality({study:rekeyed,task:'monitor',signal:new AbortController().signal,onProgress:()=>{},onResult:r=>results.push(r)},fixture('indicator'),T+4*M);
 expect(results).toHaveLength(2);
 expect(results[1]).toEqual(current);
 expect(JSON.stringify(copy)).toBe(original);
 const checkpoint={...baseline,status:'open' as const,key:rejected.key,groupId:copy.id,entryTime:T,endTime:T,entryPrice:100,endPrice:100};
 const audit=(prior?:typeof checkpoint)=>replayV1(copy,prior,true);
 expect((await audit(checkpoint)).status).toBe('open');
 expect((await audit()).entryRejected).toBe(true);
 expect((await audit({...checkpoint,key:'other-template'})).entryRejected).toBe(true);
 expect((await audit({...checkpoint,entryTime:T-M})).entryRejected).toBe(true);
 for(const firstEntryVetoes of [[{...rule,enabled:false}],[{...rule,indicator:{...indicator,threshold:101}}]]){
   expect((await replayV1({...plain,firstEntryVetoes})).entryPrice).toBe(baseline.entryPrice);
 }
});
