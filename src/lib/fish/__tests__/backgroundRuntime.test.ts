import { SAPIEN_5M } from './fixtures/doubleDropSAPIEN';
import { expect, it, vi } from 'vitest';
import { definitionKey } from '../../deepDig/features';
import type { ResearchBar } from '../../deepRsa/window';
import { FishAdapter } from '../adapters';
import { evaluateFishProgram } from '../algorithm';
import { attachBackgroundFunding } from '../backgroundFunding';
import { backgroundChoices, backgroundSnapshot, defaultBackgroundConfig } from '../backgroundRegistry';
import { backgroundWarmBars, readBackgroundAt } from '../backgroundRuntime';
import { replayBackground } from '../backgroundSeries';
import { evaluateBackground } from '../backgroundRisk';
import { createCaptureExclusionCheck } from '../captureExclusionCheck';
import { LiveAdditionVetoCache } from '../liveAdditionVeto';
import { emptyPreEntryConditions } from '../preEntryConditions';
import { createPreEntryGate } from '../preEntryGate';
import { preEntryWindowLoader } from '../preEntryWindowLoader';
import { evaluateQualityFilter, evaluateQualitySample, newQualityStudy, qualityMetricPlan,
  type QualityGroup, type QualitySample } from '../quality';
import { defaultQualityAddition } from '../qualityAddition';
import { findQualityAddition, requiredConditionsReader } from '../qualityAdditionScan';
import { INDICATOR_ENTRY_VETO_VERSION } from '../qualityAdditionVeto';
import { readQualityMetricAt } from '../qualityEntry';
import { createIndicatorEntryVetoReader } from '../qualityIndicatorEntryVeto';
import { qualityPlanFromTemplate, saveQualityPlanTemplate } from '../qualityPlanTemplates';
import { freezeQualityPlan, planVersionChanges } from '../qualityPlanVersions';
import type { FishReconstructionLoader } from '../reconstruction';
import { createFishReconstructionLoader } from '../reconstructionLoader';
import { FishError } from '../shared';

const M=60_000, F=5*M, T=Date.UTC(2026,10,9,12);
const priceDef={id:'audit',name:'价格',short:'价格',definition:'',formula:'raw = C',scale:1,unit:'',positive:'1',control:'0',interval:'1m' as const};
const snapshot={featureId:priceDef.id,definitionKey:definitionKey(priceDef),statistic:'raw',interval:'1m',scale:1,
  threshold:90,direction:'>' as const,average:100,cbi2:100,startAverage:100,previousAverage:99,cutoffMs:T};
const source={id:'audit',symbol:'AAAUSDT',timeMs:T,timeLabel:'',fallbackZone:'',fish:snapshot};
const row:QualitySample={id:'audit',enteredAt:T,basis:'signal',importedAt:T,groups:[],source};
const config=defaultBackgroundConfig();
const abort = () => new AbortController().signal;
function candle(openTime:number, pin = false):ResearchBar {
  return {openTime,open:100,close:100,high:101,low:pin?50:99,volume:1,takerBuyVolume:.5,quoteVolume:100,takerBuyQuoteVolume:50};
}
const fixture:FishReconstructionLoader=async (r,from,cut,plan) => {
  const start=plan.background ? Math.max(T-110*F,from) : from;
  return Array.from({length:(cut-start)/plan.step},(_,i)=>{
    const at=start+i*plan.step;
    if (plan.step===M && at===T) return {...candle(at),high:106};
    if (plan.step===M && at>T) return {...candle(at),open:110,close:110,high:111,low:109};
    return candle(at, at===T-F && plan.step===F && r.symbol===source.symbol);
  });
};
const filter = (metric='bg_event_count', cfg=config) => {
  const choice=backgroundChoices.find(c=>c.metric===metric)!;
  return {id:metric,label:choice.label,metric,enabled:true,direction:'>' as const,threshold:0,
    snapshot:backgroundSnapshot(choice,cfg,0,'>')};
};
const veto = (metric='bg_event_count', cfg=config) => ({kind:'indicator' as const,enabled:true,
  indicator:{...filter(metric,cfg),version:INDICATOR_ENTRY_VETO_VERSION}});
const candidate = (cfg=config) => {
  const f=filter('bg_event_count',cfg);
  return {...f,...qualityMetricPlan(f.snapshot,f.metric)};
};

it('reads only closed bars, shares the five-minute cut and appends one bar across scanner polls', async()=>{
  const signal=abort(), live=new LiveAdditionVetoCache();
  const get=vi.fn(fixture);
  const load = (at:number) => preEntryWindowLoader(Object.assign(get,{liveAdditionVeto:live.poll('a',at,signal)}),T+12*F);
  const f=filter();
  const first=await readQualityMetricAt(source,f.snapshot,f.metric,T+3*M,'intrabar',load(T+3*M),T+3*M,signal);
  expect(first).toMatchObject({at:T,value:1,barOpenTime:T-F});
  const reader=createIndicatorEntryVetoReader([veto()],{row:source,load:load(T+4*M),signal});
  expect((await reader(T+4*M)).hit?.background).toMatchObject({asOf:T,symbol:source.symbol});
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0][1]).toBe(T-backgroundWarmBars(config.params)*F);
  expect(get.mock.calls[0][2]).toBe(T);
  const next=await readBackgroundAt(source,config,T+F,load(T+F),signal);
  expect(get.mock.calls[1].slice(1,3)).toEqual([T,T+F]);
  const prefix=Array.from({length:111},(_,i)=>candle(T+(i-110)*F,i===109));
  expect(next).toEqual(evaluateBackground(prefix,{asOf:T+F,stopAtr:config.stopAtr}));
  expect(()=>evaluateFishProgram(prefix,candidate().plan)).toThrow('专用');
  expect(()=>qualityMetricPlan({...f.snapshot,interval:'1m'},f.metric)).toThrow('5 分钟');
});

it('isolates symbols, settings and source data, never borrowing the captured symbol for a fixed investigation', async()=>{
  const signal=abort(), load=vi.fn(fixture);
  const foreign={...config,symbol:'BBBUSDT',peers:['CCCUSDT']};
  const capture= createCaptureExclusionCheck([veto('bg_event_count',foreign)],load,signal);
  const count=backgroundWarmBars(config.params);
  expect(await capture('binance',{symbol:source.symbol},T,
    {step:F,count,cut:T,bars:Array.from({length:count},(_,i)=>candle(T+(i-count)*F,i===count-1))})).toBeUndefined();
  expect(load.mock.calls.map(c=>c[0].symbol)).toEqual(['BBBUSDT']);
  const check = createCaptureExclusionCheck([veto()],load,signal);
  expect(await check('binance',{symbol:source.symbol},T)).toContain('已收盘读数 1');
  const adjusted={...config,params:{...config.params,pinThreshold:90}};
  expect((await readBackgroundAt(source,adjusted,T,load,signal)).audit.eventCount).toBe(0);
  expect((await readBackgroundAt(source,config,T,load,signal)).audit.eventCount).toBe(1);
  const f=filter();
  expect(await evaluateQualityFilter(row,f,T,load,signal)).toMatchObject({value:1,at:T});
  await expect(readQualityMetricAt(source,f.snapshot,f.metric,T+F,'closed',load,T,signal)).rejects.toThrow('提前');
});

const requireUpPin = () => {
  const rule=veto('bg_up_event_count');
  return {...rule,indicator:{...rule.indicator,direction:'<' as const,threshold:1,
    snapshot:{...rule.indicator.snapshot,direction:'<' as const,threshold:1}}};
};

it('只在用户要求上插针且读数不足时拦截，出现上插针时放行',async()=>{
  const upper:FishReconstructionLoader=async (...args)=>(await fixture(...args)).map(bar=>
    bar.openTime===T-F?{...bar,high:150,low:99}:bar);
  for(const load of [fixture,upper]){
    const check=createCaptureExclusionCheck([requireUpPin()],load,abort());
    expect(!!(await check('binance',{symbol:source.symbol},T))).toBe(load===fixture);
  }
});

const ratioConfig={...config,params:{...config.params,baseWindow:48}};
const ratioVeto=(threshold:number,cfg=ratioConfig)=>{
  const rule=veto('bg_up_down_pin_ratio',cfg);
  return {...rule,indicator:{...rule.indicator,direction:'<' as const,threshold,
    snapshot:{...rule.indicator.snapshot,direction:'<' as const,threshold}}};
};
const ratioLoad:FishReconstructionLoader=async (...args)=>(await fixture(...args)).map(bar=>
  bar.openTime===T-3*F?{...bar,high:150}:bar.openTime===T-2*F?{...bar,low:50}:bar);

it('上下插针比在排除与位置使用同一闭合读数，缺值只跳过该条否决',async()=>{
  const signal=abort(), market={symbol:source.symbol};
  const capture=(rules:Parameters<typeof createCaptureExclusionCheck>[0],load=ratioLoad)=>
    createCaptureExclusionCheck(rules,load,signal)('binance',market,T);
  expect(await capture([ratioVeto(.5)])).toBeUndefined();
  expect(await capture([ratioVeto(.5001)])).toContain('已收盘读数 0.5倍');
  expect(await capture([ratioVeto(1,config)])).toBeUndefined();
  expect(await capture([ratioVeto(1,config),veto()])).toContain('已收盘读数 2');
  const noDown:FishReconstructionLoader=async (...args)=>(await ratioLoad(...args)).map(bar=>({...bar,low:99}));
  expect(await capture([ratioVeto(1)],noDown)).toBeUndefined();
  expect(await capture([ratioVeto(1),veto('bg_up_event_count')],noDown)).toContain('已收盘读数 1');
  const p=filter('bg_up_down_pin_ratio',ratioConfig);
  const opts={row:source,entry:T,end:T+6*M,load:ratioLoad,signal,notional:110,
    candidates:[{...p,...qualityMetricPlan(p.snapshot,p.metric),threshold:.499}]};
  expect(await findQualityAddition(opts)).toMatchObject({reading:.5,at:T+F});
  expect(await findQualityAddition({...opts,load:noDown})).toBeUndefined();
});

const differenceVeto=(threshold:number,direction:'<'|'<='|'>'|'>='='<',cfg=ratioConfig)=>{
  const rule=veto('bg_up_down_pin_difference',cfg);
  return {...rule,indicator:{...rule.indicator,direction,threshold,
    snapshot:{...rule.indicator.snapshot,direction:direction.startsWith('<')?'<' as const:'>' as const,threshold}}};
};

it('上下插针差值按有符号阈值比较，零下针也有效，未满窗口只跳过本条',async()=>{
  const signal=abort(), market={symbol:source.symbol};
  const capture=(rules:Parameters<typeof createCaptureExclusionCheck>[0],load=ratioLoad)=>
    createCaptureExclusionCheck(rules,load,signal)('binance',market,T);
  expect(await capture([differenceVeto(-1)])).toBeUndefined();
  expect(await capture([differenceVeto(-1,'<=')])).toContain('已收盘读数 -1次');
  expect(await capture([differenceVeto(-.5)])).toContain('已收盘读数 -1次');
  expect(await capture([differenceVeto(0,'<',config)])).toBeUndefined();
  expect(await capture([differenceVeto(0,'<',config),veto()])).toContain('已收盘读数 2');
  const noDown:FishReconstructionLoader=async (...args)=>(await ratioLoad(...args)).map(bar=>({...bar,low:99}));
  expect(await capture([differenceVeto(0,'>')],noDown)).toContain('已收盘读数 1次');
  const flat:FishReconstructionLoader=async (...args)=>(await fixture(...args)).map(bar=>({...bar,low:99}));
  expect(await capture([differenceVeto(0)],flat)).toBeUndefined();
  expect(await capture([differenceVeto(0,'>=')],flat)).toContain('已收盘读数 0次');
  const p=filter('bg_up_down_pin_difference',ratioConfig);
  const opts={row:source,entry:T,end:T+6*M,load:ratioLoad,signal,notional:110};
  const cand={...p,...qualityMetricPlan(p.snapshot,p.metric),threshold:-1.01};
  expect(await findQualityAddition({...opts,candidates:[cand]})).toMatchObject({reading:-1,at:T+F});
  expect(await findQualityAddition({...opts,candidates:[{...cand,threshold:-1}]})).toBeUndefined();
  const cold=filter('bg_up_down_pin_difference',config);
  expect(await findQualityAddition({...opts,candidates:[{...cold,...qualityMetricPlan(cold.snapshot,cold.metric),threshold:-2}]})).toBeUndefined();
});

const fullCountVeto=(metric:string,threshold:number,direction:'<'|'>=',cfg=ratioConfig)=>{
  const rule=veto(metric,cfg);
  return {...rule,indicator:{...rule.indicator,direction,threshold,
    snapshot:{...rule.indicator.snapshot,direction:direction==='<'?'<' as const:'>' as const,threshold}}};
};
it.each([['bg_up_pin_count',1],['bg_down_pin_count',2],['bg_total_pin_count',3]] as const)(
  '完整窗口计数 %s 真实拦截、零与预热、位置触发',async(metric,count)=>{
    const signal=abort(), market={symbol:source.symbol};
    const capture=(rules:Parameters<typeof createCaptureExclusionCheck>[0],load=ratioLoad)=>
      createCaptureExclusionCheck(rules,load,signal)('binance',market,T);
    expect(await capture([fullCountVeto(metric,count,'<')])).toBeUndefined();
    expect(await capture([fullCountVeto(metric,count,'>=')])).toContain('已收盘读数 '+count+'次');
    expect(await capture([fullCountVeto(metric,100,'<',config)])).toBeUndefined();
    expect(await capture([fullCountVeto(metric,100,'<',config),veto()])).toContain('已收盘读数 2');
    const flat:FishReconstructionLoader=async (...args)=>(await fixture(...args)).map(bar=>({...bar,low:99}));
    expect(await capture([fullCountVeto(metric,1,'<')],flat)).toContain('已收盘读数 0次');
    const opts={row:source,entry:T,end:T+6*M,load:ratioLoad,signal,notional:110};
    const p=filter(metric,ratioConfig);
    const cand={...p,...qualityMetricPlan(p.snapshot,p.metric),threshold:count-.5};
    expect(await findQualityAddition({...opts,candidates:[cand]})).toMatchObject({reading:count,at:T+F});
    const cold=filter(metric,config);
    expect(await findQualityAddition({...opts,candidates:[{...cold,...qualityMetricPlan(cold.snapshot,cold.metric),threshold:-1}]})).toBeUndefined();
  });

it.each([[true,'count'],[false,'count'],[true,'upper'],[false,'upper'],[true,'ratio'],[false,'ratio'],[true,'difference'],[false,'difference'],
  [true,'bg_up_pin_count'],[false,'bg_up_pin_count'],[true,'bg_down_pin_count'],[false,'bg_down_pin_count'],[true,'bg_total_pin_count'],[false,'bg_total_pin_count']] as const)('frozen 5m rule blocks dynamic screening and only its own addition lane (primary=%s, metric=%s)',async (primaryVeto,kind)=>{
  const signal=abort(), load=vi.fn(fixture);
  const blocked=[kind.startsWith('bg_')?fullCountVeto(kind,kind==='bg_total_pin_count'?2:1,kind==='bg_down_pin_count'?'>=':'<'):
    kind==='difference'?differenceVeto(-.5):kind==='ratio'?ratioVeto(.5001):kind==='upper'?requireUpPin():veto()];
  const round={source:'custom' as const,stricterPct:0,condition:{id:'add',enabled:true,label:'价格',snapshot,metric:'raw',direction:'>' as const,threshold:90}};
  const g:QualityGroup={id:'race',label:'同刻加仓',metric:'raw',snapshot,execution:'intrabar-1m',rule:{metric:'raw',direction:'<',threshold:0},
    mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:50},addition:{...defaultQualityAddition(),enabled:true,maxRounds:1,...round,
    rounds:[{...round,entryVetoes:primaryVeto?blocked:[]}],alternativeRounds:[{...round,entryVetoes:primaryVeto?[]:blocked}]}};
  const saved=saveQualityPlanTemplate(newQualityStudy(T),freezeQualityPlan(g),'背景',T);
  const original=JSON.stringify(saved.planTemplates), copy=qualityPlanFromTemplate(JSON.parse(original)[0],'独立副本');
  expect(planVersionChanges(copy)).toEqual([]);
  expect(copy.frozenVersions?.some(v=>v.key==='background-risk')).toBe(true);
  const actual=await evaluateQualitySample(row,copy,0,T+4*M,load,signal);
  expect(actual.additionFill?.lane,actual.reason).toBe(primaryVeto?'attack':'structure');
  // A winning primary can short-circuit the alternative. Make the other lane
  // ineligible to prove the frozen rule actually vetoes each lane on its own.
  const denied=structuredClone(copy);
  const opposite=primaryVeto?denied.addition!.alternativeRounds![0]:denied.addition!.rounds![0];
  opposite.condition={...opposite.condition!, threshold:1000};
  const blockedResult=await evaluateQualitySample(row,freezeQualityPlan(denied),0,T+4*M,load,signal);
  expect(blockedResult.additionFill).toBeUndefined();
  expect(blockedResult.additionVetoes?.some(v=>v.kind==='indicator'),blockedResult.reason).toBe(true);
  const gate=createPreEntryGate({conditions:{...emptyPreEntryConditions(),entryVetoes:blocked},start:T,row:source,load,signal});
  expect((await gate(T+M)).blocked).toBeTruthy();
  expect(JSON.stringify(saved.planTemplates)).toBe(original);
});

it('uses native risk as position trigger and prerequisite, trading the source at the next minute open',async()=>{
  const load=vi.fn(fixture), signal=abort(), opts={row:source,entry:T,end:T+6*M,load,signal};
  expect(await requiredConditionsReader([candidate()],opts)(T+F)).toMatchObject([{reading:1,at:T+F}]);
  expect(await requiredConditionsReader([candidate({...config,symbol:'BBBUSDT'})],opts)(T+F)).toBeUndefined();
  const result=await findQualityAddition({...opts,candidates:[candidate()],notional:110});
  expect(result).toMatchObject({reading:1,at:T+F,price:110,quantity:1,background:{asOf:T+F,symbol:source.symbol}});
  expect(await findQualityAddition({...opts,candidates:[candidate()],entryVetoes:[veto()],notional:110})).toBeUndefined();
  expect(await findQualityAddition({...opts,candidates:[candidate()],entryVetoes:[veto('bg_analog_mae_aci_post')],notional:110})).toBeUndefined();
});

it('isolates one bad peer, uses the real same-close reference for cold start and respects a hard reject',async()=>{
  const load:FishReconstructionLoader=async(r,from,cut)=>{
    if(r.symbol==='GONEUSDT')throw new Error('offline');
    return Array.from({length:r.symbol===source.symbol?40:620},(_,i)=>{
      const openTime=cut-(r.symbol===source.symbol?40:620)*F;
      const price=100+Math.sin(i/4);
      return {...candle(openTime+i*F),open:price,close:price,low:price-1-(i%61)/20,high:price+1,volume:100+i%12};
    });
  };
  const signal=abort();
  const pooled={...config,peers:['GONEUSDT',source.symbol,'BBBUSDT']};
  const result=await readBackgroundAt(source,pooled,T,load,signal,true);
  expect(result.reason_codes).toContain('CROSS_SECTION_HARD_REJECT');
  expect(result.audit.prior?.asOf).toBe(T);
  expect(result.features.bg_eb_shrinkage_weight).toBe(0);
  expect(result.features.bg_analog_mae_aci_post).toBe(result.audit.prior?.mae);
  expect((await readBackgroundAt(source,config,T,load,signal)).audit.prior).toBeUndefined();
  const partial:FishReconstructionLoader=async (_r,from,cut)=>{
    if(from<T-40*F)throw new FishError('cannot read before listing','history');
    return Array.from({length:(cut-from)/F},(_,i)=>candle(from+i*F));
  };
  expect((await readBackgroundAt(source,config,T,partial,signal)).audit.asOf).toBe(T);
  const gap:FishReconstructionLoader=async()=>[candle(T-3*F),candle(T-F)];
  await expect(readBackgroundAt(source,config,T,gap,signal)).rejects.toMatchObject({kind:'gap'});
});

it('attaches only published funding, including the closing timestamp and never stale or future events', async()=>{
  const bars=[candle(T-2*F),candle(T-F),candle(T)];
  expect(attachBackgroundFunding(bars,[{fundingTime:T+1,rate:.9},{fundingTime:T,rate:.1},{fundingTime:T-2*86400_000,rate:.8}])
    .map(b=>b.fundingRate)).toEqual([undefined,.1,.9]);
  expect(bars[1].fundingRate).toBeUndefined();
  const request=vi.fn(async (path:string)=>{
    if(!path.startsWith('fundingRate?'))throw Error('unexpected');
    return [{symbol:source.symbol,fundingTime:T,fundingRate:'0.001'},
      {symbol:source.symbol,fundingTime:T+1,fundingRate:'100'},
      {symbol:'OTHERUSDT',fundingTime:T,fundingRate:'200'}];
  });
  const adapter=new FishAdapter('binance',request);
  vi.spyOn(adapter,'candles').mockResolvedValue(bars);
  const load=createFishReconstructionLoader(new Map([['binance',adapter]]),async()=>T+F);
  const signal=abort();
  for(let i=0;i<2;i++){
    const result=await load(source,T-100*F,T,candidate().plan,signal);
    expect(result.map(b=>b.fundingRate)).toEqual([undefined,.001]);
  }
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toContain('endTime='+T);
  expect(request.mock.calls[0][0]).toContain('startTime='+(T-100*F-86400_000));
  const controller=new AbortController();
  controller.abort();
  await expect(readBackgroundAt(source,config,T,load,controller.signal)).rejects.toMatchObject({name:'AbortError'});
});

it('keeps the original hard line ahead of background filters, even if a peer is unavailable',async()=>{
  const signal=abort();
  const legacy={kind:'indicator' as const,enabled:true,indicator:{label:'旧红线',snapshot,metric:'raw',
    direction:'>' as const,threshold:90,version:INDICATOR_ENTRY_VETO_VERSION}};
  const load=vi.fn(fixture);
  const result=await createIndicatorEntryVetoReader([veto(),legacy],{row:source,load,signal})(T+M);
  expect(result.hit?.label).toContain('旧红线');
  expect(load.mock.calls.some(c=>c[3].background)).toBe(false);
});

it('agrees with independent replay over multiple cuts, ignores future rows, and shares peers among capture candidates', async()=>{
  const symbol=source.symbol, signal=abort(), cfg={...config,symbol,peers:['BBBUSDT']};
  const history=(offset:number)=>Array.from({length:686},(_,i)=>{
    const openTime=T+(i-680)*F;
    const price=100+Math.sin(i+offset);
    return {...candle(openTime),open:price,close:price,high:price+1,low:price-1-(i%31)*.11,volume:90+i%13};
  });
  const histories:Record<string,ResearchBar[]>={[symbol]:history(0),BBBUSDT:history(3)};
  const mock:FishReconstructionLoader=async r=>histories[r.symbol];
  const load=vi.fn(mock);
  const expected=replayBackground({config:cfg,first:T,last:T+5*F,histories});
  for(let n=0;n<expected.length;n++){
    const actual=await readBackgroundAt(source,cfg,T+n*F,load,signal);
    expect(actual).toEqual(expected[n]);
  }
  expect(load).toHaveBeenCalledTimes(12);
  const check=createCaptureExclusionCheck([veto('bg_decision',cfg)],load,signal);
  await check('binance',{symbol:'FOREIGNUSDT'},T);
  await check('binance',{symbol:'ANOTHERUSDT'},T);
  expect(load).toHaveBeenCalledTimes(12);
});

it('routes the recorded SAPIEN 5m prices through Binance pagination with no post-cut OHLC',async()=>{
  const target={...source,symbol:'SAPIENUSDT',timeMs:SAPIEN_5M.at(-1)![0]};
  const cut=target.timeMs;
  // Existing fixture is OHLC only. A fixed synthetic volume exercises the parser, not volume analytics.
  const rows=SAPIEN_5M.map(r=>[...r,1]);
  const request=vi.fn(async(path:string)=>{
    if(path.startsWith('fundingRate?'))return [];
    const query=new URLSearchParams(path.split('?')[1]);
    expect(query.get('symbol')).toBe(target.symbol);
    expect(query.get('interval')).toBe('5m');
    expect(Number(query.get('endTime'))).toBeLessThan(cut);
    return rows;
  });
  const adapter=new FishAdapter('binance', request);
  const load=createFishReconstructionLoader(new Map([['binance',adapter]]),async()=>cut);
  const result=await readBackgroundAt(target,config,cut,load,abort());
  const expected=evaluateBackground(rows.slice(0,-1).map(([openTime,open,high,low,close,volume])=>
    ({openTime,open,high,low,close,volume})),{asOf:cut,stopAtr:config.stopAtr});
  expect(result).toEqual(expected);
  expect(request.mock.calls.filter(([path])=>path.startsWith('klines?'))).toHaveLength(5);
});
