import { makeQualityBuyFilter } from '@/lib/fish/qualityFilters';
import { INDICATOR_ENTRY_VETO_VERSION } from '@/lib/fish/qualityAdditionVeto';
import { makeRazors,boundRazor,razorRoute } from '@/lib/fish/captureRazors';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ADX_DEF } from '@/lib/deepDig/features';
import { trendDDefinition } from '@/lib/fish/trendD';
import { compileFishProgram } from '@/lib/fish/algorithm';
import { fishSelectionKey } from '@/lib/fishScanner';
import { acceptMinedAnchor,newMiningState } from '@/lib/fish/mining';

let networkDown=false;
const held=vi.hoisted(()=>vi.fn(async()=>true));
vi.mock('@/lib/fish/instantAdmission',()=>({trendDSymbolHeld:held}));
vi.mock('@/lib/fish/accountFishSync',()=>({watchAccountFish:()=>()=>{}}));
vi.mock('@/lib/fish/instantSeatCloud',()=>({SEAT_EVENT:'test-seat',readFullReceipts:async()=>[]}));
vi.mock('@/hooks/useFishAccountSettings',async original=>({...await original<any>(),ensureCaptureExclusionsReady:async()=>{},ensureCaptureBlacklistReady:async()=>{}}));
vi.mock('@/lib/simStateSync',()=>({queueSimStatePush:vi.fn(),hydrateSimState:async()=>({status:'empty',applied:0})}));
vi.mock('@/lib/fish/session',()=>({saveFishSession:vi.fn(async()=>{}),loadFishSession:vi.fn(async()=>null)}));
vi.mock('@/lib/fishScanner',async original=>{
 const real=await original<any>();
 return {...real,FishScanner:class extends real.FishScanner{
  constructor(){super(async()=>new Response(JSON.stringify({serverTime:cut+1000})),undefined,undefined,{binance:{exchange:'binance',list:async()=>[m],btc:()=>({...m,symbol:'BTCUSDT'}),taker:async(_m:any,b:any)=>b,candles:async(_m:any,end:number,_s:any,q:any)=>{if(networkDown)throw Error('controlled disconnect');return series(q.count,end)}}})}
 }};
});
const {useFish}=await import('@/hooks/useFish');
const feature=trendDDefinition({...ADX_DEF,chartCore:'SCORE'},['81','63','0.78'],true);
const algorithm={statistic:'SIGNAL',direction:'>' as const,threshold:0.5,constraints:[]};
const owner='audit-only';
const cut = Date.UTC(2026,9,19,3), step=300000, m={symbol:'AAAUSDT',base:'AAA',instrument:'AAAUSDT',multiplier:1};
const series = (n:number,end:number) => Array.from({length:n},(_,i) => {
  const openTime = end - (n-i)*step, j = (openTime-cut)/step;
  const close = 100*Math.exp(j*.003 + .004*Math.sin(j*.18));
  return {openTime,open:close*.999,high:close*1.001,low:close*.998,close,volume:10,quoteVolume:10*close,
    takerBuyQuoteVolume:5*close,takerBuyVolume:null};
});

const a={feature,algorithm},b={feature,algorithm:{...algorithm,threshold:1.5}};
const key=({feature,algorithm}:any)=>fishSelectionKey(compileFishProgram(feature,algorithm));
const options={algorithms:[a,b],retainMembers:true,displayAlgorithmKeys:[key(a),key(b)],combination:'and' as const,lookbackHours:2/60,exchanges:['binance' as const]};
beforeEach(()=>{localStorage.clear();sessionStorage.clear();held.mockReset();held.mockResolvedValue(true);
 vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('audit fixture: external requests disabled')}));
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:owner}}));
 localStorage.setItem('sim_'+owner+'_fish-capture-blacklist.v1','[]');
});
afterEach(()=>{vi.unstubAllGlobals()});
it('a mined archive cannot consume a real catch for the same close',async()=>{
 held.mockResolvedValue(false);
 const results:unknown[]=[];
 for(const prior of [false,true]){
  const user='audit-hist-'+prior;localStorage.clear();localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:user}}));localStorage.setItem('sim_'+user+'_fish-capture-blacklist.v1','[]');
  const onNewFish=vi.fn(), h=renderHook(()=>useFish(user,{onNewFish}));
  const opts={...options,algorithms:[a],displayAlgorithmKeys:[key(a)]};
  if(prior){
   await act(async()=>{
    const signals=await h.result.current.mine({...opts,anchorMs:cut});
    const mined=acceptMinedAnchor(newMiningState(),signals,cut,cut+100).added;
    expect(mined.length).toBe(1);expect(mined[0].fishLiveCaughtAt).toBeUndefined();
    h.result.current.commit(mined);
   });
  }
  let r:any;
  await act(async()=>{r=await h.result.current.startWithProgress(opts,true)});
  await act(async()=>{await h.result.current.startWithProgress(opts,true)});
  results.push([prior,r.counts.hit,onNewFish.mock.calls.length,h.result.current.signals.filter(s=>s.fishLiveCaughtAt).length]);
  h.unmount();
 }

 expect(results).toEqual([[false,1,1,1],[true,1,1,1]]);
});

it('mining rejects incomplete network results and can retry the same anchor',async()=>{
 const h=renderHook(()=>useFish(owner));
 const opts={...options,algorithms:[a],displayAlgorithmKeys:[key(a)],anchorMs:cut};
 const progress:any[]=[];
 let ok:any;
 await act(async()=>{
   networkDown=true;try{await expect(h.result.current.mine(opts,p=>progress.push(p))).rejects.toThrow('取数失败')}finally{networkDown=false}
   ok=await h.result.current.mine(opts);
 });
 const end=progress.at(-1);
 expect(end.counts.failed).toBe(1);expect(ok).toHaveLength(1);
 h.unmount();
});

it('live recombination checks positions just like a direct OR scan',async()=>{
 const onNewFish=vi.fn();
 const h=renderHook(()=>useFish(owner,{onNewFish}));
 let result:any;
 await act(async()=>{result=await h.result.current.startWithProgress(options,true)});
 expect(result.status).toBe('complete');expect(h.result.current.signals.length).toBe(0);
 await act(async()=>{expect(h.result.current.recombine('or',options.displayAlgorithmKeys)).toBe(true)});
 await waitFor(()=>expect(held).toHaveBeenCalled());
 expect(h.result.current.signals.some(s=>s.freshCatch)).toBe(false);
 expect(held).toHaveBeenCalledTimes(1);expect(onNewFish).not.toHaveBeenCalled();
 await act(async()=>{result=await h.result.current.startWithProgress({...options,combination:'or'},true)});
 expect(held).toHaveBeenCalled();expect(result.counts.hit).toBe(0);expect(h.result.current.signals.filter(s=>s.freshCatch)).toHaveLength(0);
 h.unmount();
});

// capture-continuity-12h-v1：把已记录的命中时间往前推，模拟距上次命中已过若干小时（不改系统时钟，扫描取数照常）。
async function ageCaptureSeen(owner:string|undefined,hours:number,symbol?:string){
  const {captureSeenStorageKey,captureChainStorageKey,readCaptureChainStore,readCaptureSeen,saveCaptureChainStore,saveCaptureSeen}=await import('@/lib/fish/captureContinuity');
  const age=(seen:Record<string,number>)=>Object.fromEntries(Object.entries(seen).map(([key,at])=>[key,!symbol||key.endsWith('|'+symbol)?at-hours*60*60_000:at]));
  for(const historical of [true,false]){
    const k=captureSeenStorageKey(owner,historical),seen=readCaptureSeen(k);
    if(seen) saveCaptureSeen(k,age(seen));
    // capture-continuity-192h-v1 的实时链（v3 键）同样往前推。
    const c=captureChainStorageKey(owner,historical),store=readCaptureChainStore(c);
    if(store) saveCaptureChainStore(c,{...store,seen:age(store.seen)});
  }
}

it('实时逐根复查：请求失败不当作空轮，真实空轮让同一根重新入舱且只回调一次',async()=>{
  held.mockResolvedValue(false);
  const onNewFish=vi.fn();
  const h=renderHook(()=>useFish(owner,{onNewFish}));
  const scan=async (hit=true,offline=false)=>{
    const opts={...options,algorithms:[a,b],combination:'or' as const,displayAlgorithmKeys:hit?[key(a),key(b)]:[key(b)]};
    networkDown=offline;
    try {await act(async()=>{await h.result.current.startWithProgress(opts,true);});}
    finally {networkDown=false;}
  };
  await scan();
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(true,true);
  expect(h.result.current.progress?.counts.failed).toBe(1);
  await scan();
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(false);
  expect(h.result.current.progress?.counts.hit).toBe(0);
  await scan();
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(false);
  // 192h-v1：间断超过 192 小时才重新入舱（12h-v1 时为 13 小时）。
  await ageCaptureSeen(owner,191);
  await scan();
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(false);
  await ageCaptureSeen(owner,193);
  await scan();
  await scan();
  expect(onNewFish).toHaveBeenCalledTimes(2);
  const records=h.result.current.signals.filter(s=>s.symbol===m.symbol);
  expect(records).toHaveLength(2);
  expect(records.every(s=>s.fishLiveCaughtAt)).toBe(true);
  expect(new Set(records.map(s=>s.id)).size).toBe(2);
  expect(new Set(records.map(s=>s.timeMs)).size).toBe(1);
  h.unmount();
});

// All four ordinary cards cross on this close. A position is an account
// decision on the final instrument, independent of how many routes hit.
const ordinary=[1,2,3,4].map(i=>({
  feature:{...ADX_DEF,id:'ordinary-'+i,formula:'VALUE = C',scale:1,unit:''},
  algorithm:{...algorithm,statistic:'VALUE',threshold:99.5}
}));
const four={...options,combination:'or' as const,algorithms:ordinary,displayAlgorithmKeys:ordinary.map(key)};

it.each([['收益 D',options],['普通四路并集',four],['普通单路',{...four,algorithms:ordinary.slice(0,1),displayAlgorithmKeys:ordinary.slice(0,1).map(key)}]] as const)(
  '%s：已持仓跳过，同根平仓后重新命中一次，跨轮和重开不重复',async (_name,settings)=>{
    const onNewFish=vi.fn();
    let h=renderHook(()=>useFish(owner,{onNewFish}));
    const scan=async (occupied:boolean)=>{
      held.mockResolvedValue(occupied);
      await act(async()=>{await h.result.current.startWithProgress({...settings,combination:'or'},true);});
      const progress=h.result.current.progress!;
      expect(progress.status).toBe('complete');
      expect(progress.counts.hit).toBe(occupied?0:1);
      if(occupied){
        expect(progress.exclusionDetails).toContainEqual({symbol:m.symbol,exchange:'binance',reason:'已有持仓，跳过'});
        expect(h.result.current.signals.filter(s=>s.freshCatch)).toHaveLength(0);
      }
    };
    await scan(false);
    await scan(false);
    expect(onNewFish).toHaveBeenCalledTimes(1);
    await scan(true);
    await scan(true);
    expect(onNewFish).toHaveBeenCalledTimes(1);
    expect(await h.result.current.unionFish()).toHaveLength(0);
    h.unmount();h=renderHook(()=>useFish(owner,{onNewFish}));
    await scan(false);
    await scan(false);
    expect(onNewFish).toHaveBeenCalledTimes(2);
    await scan(true);
    await scan(false);
    expect(onNewFish).toHaveBeenCalledTimes(3);
    const records=h.result.current.signals.filter(s=>s.symbol===m.symbol);
    expect(records).toHaveLength(3);
    expect(new Set(records.map(s=>s.timeMs)).size).toBe(1);
    expect(new Set(records.map(s=>s.id)).size).toBe(3);
    expect(held).toHaveBeenCalledTimes(8);
    h.unmount();
  }
);
it('旧页面留下的实时回执能阻止零间隔重复派发，同根确有持仓打断后只重新派发一次',async()=>{
  const {captureChainStorageKey,readCaptureChainStore,saveCaptureChainStore}=await import('@/lib/fish/captureContinuity');
  const onNewFish=vi.fn(),h=renderHook(()=>useFish(owner,{onNewFish}));
  const scan=async (occupied:boolean,continuityGapHours:number)=>{
    held.mockResolvedValue(occupied);
    await act(async()=>{await h.result.current.startWithProgress({...four,continuityGapHours},true);});
    expect(h.result.current.progress?.status).toBe('complete');
  };
  await scan(false,192);
  expect(onNewFish).toHaveBeenCalledOnce();
  const storage=captureChainStorageKey(owner,false);
  const {version,seen,breaks}=readCaptureChainStore(storage)!;
  saveCaptureChainStore(storage,{version,seen,breaks});
  await ageCaptureSeen(owner,1);
  await scan(false,0);
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(true,0);
  await scan(false,0);
  await scan(false,0);
  expect(onNewFish).toHaveBeenCalledTimes(2);
  h.unmount();
});

it('零间隔同币 A → B → A，已有实时回执的 A 不因最后命中为 B 再次派发',async()=>{
  const {captureChainStorageKey,readCaptureChainStore,saveCaptureChainStore}=await import('@/lib/fish/captureContinuity');
  const onNewFish=vi.fn(),h=renderHook(()=>useFish(owner,{onNewFish}));
  const scan=async()=>{
    held.mockResolvedValue(false);
    await act(async()=>{await h.result.current.startWithProgress({...four,continuityGapHours:0},true);});
  };
  await scan();
  expect(onNewFish).toHaveBeenCalledOnce();
  const storage=captureChainStorageKey(owner,false);
  const store=readCaptureChainStore(storage)!;
  // 同一币最后的命中记录已换成 B，先前的 A 仍有实时回执。
  const [target,previous]=Object.entries(store.lastSignals!)[0];
  saveCaptureChainStore(storage,{...store,lastSignals:{[target]:{...previous,timeMs:previous.timeMs+step}}});
  await ageCaptureSeen(owner,1);
  await scan();
  expect(onNewFish).toHaveBeenCalledOnce();
  h.unmount();
});

it('自动重试仍查持仓，手动历史锚点和批量回放不读取今天持仓',async()=>{
  const onNewFish=vi.fn(),h=renderHook(()=>useFish(owner,{onNewFish}));
  const fixed={...four,anchorMs:cut};
  await act(async()=>{await h.result.current.startWithProgress({...fixed,automaticRetry:true},true);});
  expect(held).toHaveBeenCalledTimes(1);
  expect(h.result.current.progress?.counts.hit).toBe(0);
  expect(onNewFish).not.toHaveBeenCalled();
  await act(async()=>{await h.result.current.startWithProgress(fixed,true);});
  expect(h.result.current.progress?.counts.hit).toBe(1);
  await act(async()=>{expect(await h.result.current.mine(fixed)).toHaveLength(1);});
  expect(held).toHaveBeenCalledTimes(1);
  h.unmount();
});

it('持仓读取失败不放行，也不冒充持仓中断，确认持仓再平仓才重新计数',async()=>{
  const onNewFish=vi.fn(),h=renderHook(()=>useFish(owner,{onNewFish}));
  const scan=async()=>{await act(async()=>{await h.result.current.startWithProgress(four,true);});};
  held.mockResolvedValue(false);
  await scan();
  held.mockRejectedValueOnce(Error('持仓未同步'));
  await scan();
  expect(h.result.current.progress?.counts.hit).toBe(0);
  expect(h.result.current.progress?.failedRequests).toBe(1);
  await scan();
  expect(onNewFish).toHaveBeenCalledTimes(1);
  held.mockResolvedValueOnce(true);
  await scan();
  await scan();
  expect(onNewFish).toHaveBeenCalledTimes(2);
  h.unmount();
});

it('分路剃刀先分别判定再合并，被剃掉的成员不能通过切换模式恢复',async()=>{
  held.mockResolvedValue(false);
  const plans=[-1,101].map((threshold,i)=>({
    id:String(i),name:'方案'+i,rules:[{kind:'indicator' as const,enabled:true,
      indicator:{...makeQualityBuyFilter('adx-v1:ADX','>',threshold,true,[ADX_DEF]),version:INDICATOR_ENTRY_VETO_VERSION}}]
  }));
  const book=makeRazors(plans,Object.fromEntries(ordinary.slice(0,2).map((r,i)=>[razorRoute(r.feature.id,'VALUE'),String(i)])));
  const routes=ordinary.slice(0,3).map(({feature,algorithm})=>({feature,algorithm:{...algorithm,razor:boundRazor(book,feature.id,'VALUE')}}));
  const h=renderHook(()=>useFish(owner));
  const run=async(n:number,combination:'and'|'or')=>{
    const algorithms=routes.slice(0,n);
    let result:Awaited<ReturnType<typeof h.result.current.mine>>;
    await act(async()=>{result=await h.result.current.mine({...four,algorithms,combination,displayAlgorithmKeys:algorithms.map(key),anchorMs:cut});});
    return result!;
  };
  expect((await run(3,'or'))[0]?.fish?.hitAlgorithms).toEqual([2,3]);
  expect((await run(2,'or'))[0]?.fish?.hitAlgorithms).toEqual([2]);
  expect(await run(2,'and')).toHaveLength(0);
  expect(await run(1,'or')).toHaveLength(0);
  h.unmount();
});

it('区间内和区间外互补，黑名单只淘汰绑定成员，未绑定成员不受影响',async()=>{
  held.mockResolvedValue(false);
  const entries=ordinary.map(({feature},i)=>[razorRoute(feature.id,'VALUE'),String(i)]);
  const rules=[{kind:'indicator' as const,enabled:true,indicator:{
    ...makeQualityBuyFilter('adx-v1:ADX','>',0,true,[ADX_DEF]),version:INDICATOR_ENTRY_VETO_VERSION}}];
  const book=makeRazors([
    {id:'0',name:'内',rules,bands:[{mode:'inside',lower:0,upper:100}]},
    {id:'1',name:'外',rules,bands:[{mode:'outside',lower:0,upper:100}]},
    {id:'2',name:'名单',rules:[],gates:[{kind:'blacklist',enabled:true,bases:['AAA']}]},
  ],Object.fromEntries(entries.slice(0,3)));
  const algorithms=ordinary.map(({feature,algorithm})=>({feature,algorithm:{...algorithm,razor:boundRazor(book,feature.id,'VALUE')}}));
  const h=renderHook(()=>useFish(owner));
  await act(async()=>{
    const signals=await h.result.current.mine({...four,algorithms,displayAlgorithmKeys:algorithms.map(key),anchorMs:cut});
    expect(signals[0]?.fish?.hitAlgorithms).toEqual([2,4]);
  });
  h.unmount();
});
