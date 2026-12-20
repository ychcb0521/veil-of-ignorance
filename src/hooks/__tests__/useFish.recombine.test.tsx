// 【用户要求】2026-10-20「并集这里捕捉完之后，我希望当我点击交集的时候，可以灵活切换到交集的结果。另外，无论是交集和并集，只要有结果出现就在新鱼部分马上呈现出来」
import {beforeEach,it,expect,vi} from 'vitest';
import {act,renderHook,waitFor} from '@testing-library/react';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {compileFishProgram} from '@/lib/fish/algorithm';
import {intervalMs} from '@/lib/deepRsa/marketData';
import type {FishDataAdapter} from '@/lib/fish/adapters';
vi.mock('@/hooks/useFishAccountSettings', async original => ({
  ...await original<typeof import('@/hooks/useFishAccountSettings')>(),
  ensureCaptureExclusionsReady: async () => {},
  ensureCaptureBlacklistReady: async (owner: string) => {
    const key = 'sim_' + owner + '_fish-capture-blacklist.v1';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, '[]');
  },
}));
vi.mock('@/lib/simStateSync',()=>({queueSimStatePush:vi.fn()}));
const sessions=vi.hoisted(()=>new Map());
vi.mock('@/lib/fish/session',()=>({saveFishSession:vi.fn(async(owner,value)=>{if(value)sessions.set(owner,value);else sessions.delete(owner);}),loadFishSession:vi.fn(async(owner)=>sessions.get(owner)??null)}));
let liveTape:{now:number;close:(symbol:string,at:number)=>number}|undefined;
let candleRequests=0;
const cut=Date.UTC(2026,9,19,3);
const market=(s:string)=>({symbol:s,instrument:s,base:s.replace('USDT',''),multiplier:1});
// AAA：两个算法都命中；EEE：只有算法 1 命中（M 到不了 100.5）；ZZZ：都不命中
let gate:Promise<void>|null=null;
const level:Record<string,number>={AAAUSDT:101,EEEUSDT:100.4,ZZZUSDT:99};
function adapter():FishDataAdapter{return {exchange:'binance',list:vi.fn(async()=>Object.keys(level).map(market)),btc:()=>market('BTCUSDT'),taker:vi.fn(async(_m,x)=>x),candles:vi.fn(async(m,c,_s,q)=>{candleRequests++;if(m.symbol==='ZZZUSDT'&&gate)await gate;return Array.from({length:q.count},(_,i)=>{const t=c-(q.count-i)*intervalMs(q.interval),close=liveTape?liveTape.close(m.symbol,t+intervalMs(q.interval)):t<cut-5*300000?99:level[m.symbol];return {openTime:t,open:close,close,high:close+1,low:close-1,volume:10,quoteVolume:1000,takerBuyQuoteVolume:600,takerBuyVolume:null};});})};}
vi.mock('@/lib/fishScanner',async original=>{const real=await original<typeof import('@/lib/fishScanner')>();return {...real,FishScanner:class extends real.FishScanner {constructor(){super(async()=>new Response(JSON.stringify({serverTime:liveTape?.now??cut+600000})),undefined,undefined,{binance:adapter()});}}};});
const {useFish}=await import('@/hooks/useFish');
const {FISH_STORAGE_KEY}=await import('@/lib/fishSignals');
const def={...CBI2_DEF,id:'price',short:'P',formula:'P = C\nM = avg(C,0.25)\nC',scale:1,unit:''};
const a={statistic:'结果',direction:'>' as const,threshold:100,constraints:[]},b={...a,statistic:'M',threshold:100.5};
const keys=[compileFishProgram(def,a).algorithmKey,compileFishProgram(def,b).algorithmKey];
const old={id:'old',symbol:'OLDUSDT',timeMs:1,timeLabel:'',fallbackZone:'',quality:3,fish:{average:1,cbi2:1,startAverage:1,previousAverage:0,threshold:1,cutoffMs:1,algorithmKey:'old-key'}};
beforeEach(()=>{sessions.clear();candleRequests=0;localStorage.clear();localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify([old]));gate=null;});
it('a zero-hit one-hour scan cannot acquire a four-day-old fresh fish from late cloud/storage hydration',async()=>{
 const view=renderHook(()=>useFish(undefined));
 await act(async()=>{await view.result.current.start({feature:def,algorithm:{...a,threshold:1000},anchorMs:cut,lookbackHours:1,includeDuplicates:true});});
 expect(view.result.current.progress?.counts.hit).toBe(0);
 const stale={...old,id:'late-ICNT',symbol:'ICNTUSDT',timeMs:cut-4*24*3600000,freshCatch:true,caughtAt:cut-4*24*3600000,fish:{...old.fish,cutoffMs:cut-4*24*3600000}};
 act(()=>{localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify([stale]));window.dispatchEvent(new StorageEvent('storage',{key:FISH_STORAGE_KEY}));});
 expect(view.result.current.progress?.counts.hit).toBe(0);
 expect(view.result.current.signals.filter(s=>s.freshCatch)).toEqual([]);
 expect(view.result.current.signals.some(s=>s.symbol==='ICNTUSDT'&&!s.freshCatch)).toBe(true);
 expect(view.result.current.signals.some(s=>s.symbol==='OLDUSDT')).toBe(true);
});
it('恢复旧规则的结果时提示重捕，保留已有鱼，也不允许用旧结果重排新规则',async()=>{
 sessions.set(undefined,{needsRescan:'捕捞规则已更新，请重新捕捞',progress:null});
 const {result}=renderHook(()=>useFish(undefined));
 await waitFor(()=>expect(result.current.progress?.notice).toContain('请重新捕捞'));
 expect(result.current.hasRound).toBe(false);
 expect(result.current.progress?.status).toBe('complete');
 expect(result.current.signals).toHaveLength(1);
 expect(result.current.signals[0]).toMatchObject({symbol:'OLDUSDT',timeMs:1,quality:3,fish:{threshold:1,average:1}});
 let reused=true;act(()=>{reused=result.current.recombine('and',keys);});
 expect(reused).toBe(false);expect(candleRequests).toBe(0);
});
it('并集扫完点「交集」：新鱼直接换成交集结果（不重扫），再切回并集也一样；原有的鱼不受影响；切换下来的鱼留在「鱼」里不丢',async()=>{
 const {result}=renderHook(()=>useFish(undefined));
 await act(async()=>{await result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'or',anchorMs:cut,includeDuplicates:true});});
 const fresh=()=>result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort();
 expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);expect(result.current.progress?.counts.hit).toBe(2);
 let ok=false;act(()=>{ok=result.current.recombine('and',keys);});expect(ok).toBe(true);
 expect(fresh()).toEqual(['AAAUSDT']);expect(result.current.progress?.counts.hit).toBe(1);expect(result.current.progress?.rule).toContain(' 且 ');
 // 【用户要求】2026-10-21「鱼那里的数据只要没删除，就一直要保存」：并集口径的两条移进「鱼」，不再从列表拿掉
 const union=()=>result.current.signals.filter(s=>s.fish?.combination==='or');
 expect(union().map(s=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']);expect(union().every(s=>!s.freshCatch)).toBe(true);
 act(()=>{result.current.recombine('or',keys);});expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);expect(result.current.progress?.rule).toContain(' 或 ');
 expect(result.current.signals.find(s=>s.symbol==='OLDUSDT')).toMatchObject({quality:3});expect(result.current.signals.find(s=>s.symbol==='OLDUSDT')?.freshCatch).toBeUndefined();
 // 子集与空集都能切换；无法识别的设置保留当前结果。
 act(()=>{ok=result.current.recombine('and',[keys[0]]);});expect(ok).toBe(true);expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);
 expect(result.current.signals.find(s=>s.freshCatch)?.fish?.algorithmKey).toBe(keys[0]);
 act(()=>{result.current.recombine('or',[]);});expect(fresh()).toEqual([]);expect(result.current.progress?.counts.hit).toBe(0);
 // 切空了也不丢：AAA、EEE 都还在「鱼」里（显示完全相同的副本合并成一条，2026-10-21）
 for(const sym of ['AAAUSDT','EEEUSDT'])expect(result.current.signals.some(s=>s.symbol===sym&&!s.freshCatch)).toBe(true);
 act(()=>{result.current.recombine('and',keys);});expect(fresh()).toEqual(['AAAUSDT']);
 act(()=>{ok=result.current.recombine('and',['missing']);});expect(ok).toBe(false);expect(fresh()).toEqual(['AAAUSDT']);
});
it('交集 / 并集的结果边扫边进「新鱼」，不等全部扫完',async()=>{
 let release!:()=>void;gate=new Promise<void>(r=>{release=r;});
 const {result}=renderHook(()=>useFish(undefined));let run!:Promise<void>;
 act(()=>{run=result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'and',anchorMs:cut,includeDuplicates:true});});
 // ZZZ 还卡着没扫完，AAA 已经出现在新鱼里
 await waitFor(()=>expect(result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol)).toEqual(['AAAUSDT']));
 expect(result.current.progress?.status).toBe('running');
 await act(async()=>{release();await run;});expect(result.current.progress?.status).toBe('complete');
});

it('保留未勾选算法的结果；切换组合不取数，评分和删除跨组合保留',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'round-owner'}}));
 const {result}=renderHook(()=>useFish('round-owner'));
 await act(async()=>{await result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],retainMembers:true,displayAlgorithmKeys:[keys[1]],combination:'and',anchorMs:cut,includeDuplicates:true});});
 const fresh=()=>result.current.signals.filter(s=>s.freshCatch);
 expect(fresh().map(s=>s.symbol)).toEqual(['AAAUSDT']);
 await act(async()=>{result.current.recombine('and',[keys[0]]);});expect(fresh().map(s=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']);
 const fetched=candleRequests;
 const aaa=fresh().find(s=>s.symbol==='AAAUSDT')!;
 act(()=>{result.current.commit(result.current.signals.map(s=>s.id===aaa.id?{...s,quality:5}:s));});
 act(()=>{result.current.recombine('or',keys);});
 act(()=>{result.current.recombine('and',[keys[0]]);});expect(fresh().find(s=>s.symbol==='AAAUSDT')?.quality).toBe(5);
 act(()=>{result.current.commit(result.current.signals.filter(s=>s.symbol!=='EEEUSDT'));});
 act(()=>{result.current.recombine('and',[]);});act(()=>{result.current.recombine('and',[keys[0]]);});expect(fresh().map(s=>s.symbol)).toEqual(['AAAUSDT']);expect(candleRequests).toBe(fetched);
});

it('刷新恢复完整结果池，账号隔离；下轮开始替换结果池',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'alice'}}));
 const view=renderHook(({owner})=>useFish(owner),{initialProps:{owner:'alice'}});
 await act(async()=>{await view.result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],retainMembers:true,displayAlgorithmKeys:[keys[1]],combination:'and',anchorMs:cut,includeDuplicates:true});});
 const fetched=candleRequests;view.unmount();
 const restored=renderHook(({owner})=>useFish(owner),{initialProps:{owner:'alice'}});
 await waitFor(()=>expect(restored.result.current.hasRound).toBe(true));
 await act(async()=>{expect(restored.result.current.recombine('or',keys)).toBe(true);});
 expect(restored.result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']);expect(candleRequests).toBe(fetched);
 restored.rerender({owner:'bob'});await act(async()=>{});expect(restored.result.current.hasRound).toBe(false);expect(restored.result.current.recombine('and',keys)).toBe(false);
 restored.rerender({owner:'alice'});await waitFor(()=>expect(restored.result.current.hasRound).toBe(true));
 await act(async()=>{await restored.result.current.start({algorithms:[{feature:def,algorithm:b}],retainMembers:true,displayAlgorithmKeys:[],anchorMs:cut,includeDuplicates:true});});
 expect(restored.result.current.progress?.counts.hit).toBe(0);expect(restored.result.current.recombine('and',[keys[0]])).toBe(false);
 await act(async()=>{expect(restored.result.current.recombine('and',[keys[1]])).toBe(true);});expect(restored.result.current.progress?.counts.hit).toBe(1);
});

// 【用户要求】2026-10-20「捕捉运行完成之后，将区间值调大之后能更细致过滤，而不用再重新运行」
it('扫完把阈值调严：新鱼当场过滤（不取数）；调回原阈值复原；放宽做不到、保留当前结果',async()=>{
 const {result}=renderHook(()=>useFish(undefined));
 await act(async()=>{await result.current.start({feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true});});
 const fresh=()=>result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort();
 expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);expect(result.current.roundPlans?.[0].settings.threshold).toBe(100);
 const fetched=candleRequests,at=(threshold:number)=>compileFishProgram(def,{...a,threshold});
 let ok=false;act(()=>{ok=result.current.recombine('and',[at(100.6).algorithmKey],[at(100.6)]);});
 expect(ok).toBe(true);expect(fresh()).toEqual(['AAAUSDT']);expect(result.current.progress?.counts.hit).toBe(1);expect(result.current.progress?.rule).toContain('100.6');
 expect(result.current.signals.find(s=>s.freshCatch)?.fish?.threshold).toBe(100.6);
 act(()=>{ok=result.current.recombine('and',[at(102).algorithmKey],[at(102)]);});expect(ok).toBe(true);expect(fresh()).toEqual([]);
 act(()=>{ok=result.current.recombine('and',[at(99).algorithmKey],[at(99)]);});expect(ok).toBe(false);expect(fresh()).toEqual([]);
 act(()=>{ok=result.current.recombine('and',[at(100).algorithmKey],[at(100)]);});expect(ok).toBe(true);expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);
 expect(candleRequests).toBe(fetched);
});

// 【用户要求】2026-10-20「渔部分的鱼只要没删除，就一直保留」
it.each(['单条','批量含重复 ID'])('%s 手动删除记删除记号；其他写入不记',async mode=>{
 const {result}=renderHook(()=>useFish(undefined));
 const {loadFishTombstones}=await import('@/lib/fishSignals');
 act(()=>{result.current.commit(result.current.signals.map(s=>({...s,quality:2})));});
 expect(Object.keys(loadFishTombstones())).toEqual([]);
 const id=result.current.signals.find(s=>s.symbol==='OLDUSDT')!.id;
 act(()=>{if(mode==='单条')result.current.remove(id);else result.current.removeMany([id,id,'missing']);});
 const deleted=loadFishTombstones();
 act(()=>result.current.remove(id));
 expect(loadFishTombstones()).toEqual(deleted);
 expect(result.current.signals.find(s=>s.symbol==='OLDUSDT')).toBeUndefined();expect(Object.keys(loadFishTombstones())).toHaveLength(2); // 算法键 + 整行显示内容（v|）各一笔
});

it('在捕捞过程中立即交出真正的新鱼，复用同一轮和重复捕捞不会再提交',async()=>{
 let release!:()=>void;gate=new Promise<void>(resolve=>{release=resolve;});
 const onNewFish=vi.fn();const {result}=renderHook(()=>useFish(undefined,{onNewFish}));
 const settings={algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'or' as const,anchorMs:cut,includeDuplicates:true};
 let run!:Promise<void>;act(()=>{run=result.current.start(settings);});
 await waitFor(()=>expect(onNewFish.mock.calls.map(([s])=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']));
 expect(result.current.progress?.status).toBe('running');
 await act(async()=>{release();await run;});
 await act(async()=>{await result.current.start(settings);});
 expect(onNewFish).toHaveBeenCalledTimes(2);
 expect(onNewFish.mock.calls.every(([source,stamp])=>stamp===undefined && !source.instantCapture)).toBe(true);
});
it('uses the wall clock at first detection even when scanning has already taken several minutes',async()=>{
 const onNewFish=vi.fn(), clock=vi.spyOn(Date,'now').mockImplementation(()=>cut+(candleRequests?780000:600000));
 try {
   const {result}=renderHook(()=>useFish(undefined,{onNewFish}));
   await act(async()=>{await result.current.start({algorithms:[{feature:def,algorithm:a}],includeDuplicates:true},true);});
   expect(onNewFish.mock.calls.length).toBeGreaterThan(0);
   for(const [source,at] of onNewFish.mock.calls){
     expect(at).toBe(cut+780000);
     expect(source.instantCapture).toEqual({at,page:expect.any(String)});
   }
 } finally {clock.mockRestore();}
});
it('交集捕捞只提交当前实际入舱的新鱼',async()=>{
 const onNewFish=vi.fn();const {result}=renderHook(()=>useFish(undefined,{onNewFish}));
 await act(async()=>{await result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'and',anchorMs:cut,includeDuplicates:true});});
 expect(onNewFish.mock.calls.map(([s])=>s.symbol)).toEqual(['AAAUSDT']);
 expect((await result.current.unionFish()).map(s=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']);
});
// 【用户要求】2026-10-21「我希望捕捞运行的过程中，我也可以灵活切换到并集」
it('捕捞中切换交集 / 并集：已判完的当场重排，之后的按新组合出，扫完以最后选的为准；切下来的鱼留在「鱼」里',async()=>{
 let release!:()=>void;gate=new Promise<void>(r=>{release=r;});
 const {result}=renderHook(()=>useFish(undefined));let run!:Promise<void>;
 const keysNow=keys;
 act(()=>{run=result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'and',anchorMs:cut,includeDuplicates:true,retainMembers:true,displayAlgorithmKeys:keysNow});});
 const fresh=()=>result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort();
 await waitFor(()=>expect(fresh()).toEqual(['AAAUSDT']));expect(result.current.progress?.status).toBe('running');
 let ok=false;await act(async()=>{ok=result.current.switchLive('or');});expect(ok).toBe(true);
 expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);expect(result.current.progress?.rule).toContain(' 或 ');expect(result.current.progress?.counts.hit).toBe(2);
 act(()=>{result.current.switchLive('and');});expect(fresh()).toEqual(['AAAUSDT']);
 expect(result.current.signals.some(s=>s.symbol==='EEEUSDT'&&!s.freshCatch)).toBe(true);
 act(()=>{result.current.switchLive('or');});
 await act(async()=>{release();await run;});
 expect(result.current.progress?.status).toBe('complete');expect(fresh()).toEqual(['AAAUSDT','EEEUSDT']);expect(result.current.progress?.rule).toContain(' 或 ');
 // 没在捕捞时不处理（交给 recombine）
 expect(result.current.switchLive('and')).toBe(false);
});

it('每轮开始先把新鱼入舱；相邻命中只留首次，评级与记录刷新后仍保留',async()=>{
 const {loadFishSignals}=await import('@/lib/fishSignals');
 const view=renderHook(()=>useFish(undefined));
 const opts={feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true};
 await act(async()=>{await view.result.current.start(opts);});
 const first=view.result.current.signals.filter(s=>s.freshCatch);
 expect(first.map(s=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']);
 act(()=>{view.result.current.commit(view.result.current.signals.map(s=>s.symbol==='AAAUSDT'?{...s,quality:5}:s));});
 await act(async()=>{await view.result.current.start(opts);});
 for(const symbol of ['AAAUSDT','EEEUSDT']){
   expect(view.result.current.signals.filter(s=>s.symbol===symbol)).toHaveLength(1);
   expect(view.result.current.signals.filter(s=>s.symbol===symbol&&!s.freshCatch)).toHaveLength(1);
 }
 await act(async()=>{await view.result.current.start(opts);});
 for(const symbol of ['AAAUSDT','EEEUSDT']){
   const rows=view.result.current.signals.filter(s=>s.symbol===symbol);
   expect(rows).toHaveLength(1);expect(rows.filter(s=>s.fishArchive)).toHaveLength(1);
   expect(rows[0].id).toContain(first.find(f=>f.symbol===symbol)!.id);
   expect(rows.every(s=>s.fish?.average===first.find(f=>f.symbol===symbol)?.fish?.average)).toBe(true);
 }
 expect(view.result.current.signals.filter(s=>s.symbol==='AAAUSDT').every(s=>s.quality===5)).toBe(true);
 const saved=loadFishSignals();expect(saved).toHaveLength(view.result.current.signals.length);
 view.unmount();const restored=renderHook(()=>useFish(undefined));
 await waitFor(()=>expect(restored.result.current.hasRound).toBe(true));
 expect(restored.result.current.signals).toHaveLength(saved.length);
 expect(restored.result.current.signals.filter(s=>s.fishArchive)).toHaveLength(3);
});
it('新一轮失败或取消时，上一轮的新鱼已经在取数前入舱并持久化',async()=>{
 const {loadFishSignals}=await import('@/lib/fishSignals');
 const {result}=renderHook(()=>useFish(undefined));
 await act(async()=>{await result.current.start({feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true});});
 const previous=result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort();
 let release!:()=>void;gate=new Promise<void>(r=>{release=r;});
 let run!:Promise<void>;
 act(()=>{run=result.current.start({feature:def,algorithm:{...a,threshold:1000},anchorMs:cut,includeDuplicates:true});});
 await waitFor(()=>expect(result.current.progress?.status).toBe('running'));
 expect(loadFishSignals().filter(s=>s.fishArchive&&previous.includes(s.symbol)).map(s=>s.symbol).sort()).toEqual(previous);
 act(()=>result.current.cancel());await act(async()=>{release();await run;});
 expect(result.current.signals.filter(s=>s.freshCatch)).toHaveLength(0);
 expect(loadFishSignals().filter(s=>previous.includes(s.symbol)).map(s=>s.symbol).sort()).toEqual(previous);
 await act(async()=>{await result.current.start({feature:def,algorithm:{...a,threshold:NaN},anchorMs:cut});});
 expect(loadFishSignals().filter(s=>previous.includes(s.symbol))).toHaveLength(previous.length);
});
it('localStorage 写满时立即入舱，仍然发起并完成新一轮捕捞',async()=>{
 const storage=await import('@/lib/fishSignals');
 const persisted=await import('@/lib/persistedStateStorage');
 const {result}=renderHook(()=>useFish(undefined));
 await act(async()=>{await result.current.start({feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true});});
 const previous=result.current.signals.filter(s=>s.freshCatch),requests=candleRequests;
 const write=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('full','QuotaExceededError');});
 let release!:()=>void;gate=new Promise<void>(r=>{release=r;});let run!:Promise<void>;
 try {
  act(()=>{run=result.current.start({feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true});});
  // Before any market response, every previous fresh catch is already in the cabin.
  for(const fish of previous)expect(result.current.signals.some(s=>s.fishArchive&&s.symbol===fish.symbol&&!s.freshCatch)).toBe(true);
  await waitFor(()=>expect(candleRequests).toBeGreaterThan(requests));
  expect(result.current.progress?.status).toBe('running');expect(result.current.progress?.error).toBeFalsy();
  await act(async()=>{release();await run;});
  expect(result.current.progress?.status).toBe('complete');
  expect(result.current.signals.filter(s=>s.freshCatch)).toHaveLength(0);
  expect(result.current.progress?.counts.hit).toBe(previous.length);
  for(const fish of previous)expect(result.current.signals.some(s=>s.fishArchive&&s.symbol===fish.symbol)).toBe(true);
  expect(storage.loadFishSignals()).toEqual(result.current.signals);
 } finally {write.mockRestore();persisted.clearPersistedStateMemoryForTests();}
});
it('启动不等待旧鱼舱恢复；迟到的旧鱼入舱，正在捕捞的新鱼仍留在本轮',async()=>{
 const store=await import('@/lib/fish/libraryStore');
 let recover!:(value:import('@/lib/fish/libraryStore').FishLibraryBackup)=>void;
 const load=vi.spyOn(store,'loadFishLibraryBackup').mockImplementationOnce(()=>new Promise(r=>{recover=r;}));
 let release!:()=>void;gate=new Promise<void>(r=>{release=r;});
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'alice'}}));
 const {result}=renderHook(()=>useFish('alice'));let run!:Promise<void>;
 try {
  act(()=>{run=result.current.start({feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true});});
  await waitFor(()=>expect(result.current.signals.some(s=>s.freshCatch)).toBe(true));
  const fresh=result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort();
  await act(async()=>recover({signals:[{...old,freshCatch:true},{...old,id:'late',symbol:'LATEUSDT',freshCatch:true,caughtAt:100}],tombstones:{}}));
  expect(result.current.progress?.status).toBe('running');
  expect(result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol).sort()).toEqual(fresh);
  expect(result.current.signals.filter(s=>s.symbol==='OLDUSDT')).toHaveLength(1);
  expect(result.current.signals.find(s=>s.symbol==='LATEUSDT')).toMatchObject({fishArchive:{at:expect.any(Number)}});
  await act(async()=>{release();await run;});expect(result.current.progress?.status).toBe('complete');
 } finally {load.mockRestore();}
});
it('切换账号后忽略上个账号迟到的鱼舱恢复',async()=>{
 const store=await import('@/lib/fish/libraryStore');
 let recover!:(value:import('@/lib/fish/libraryStore').FishLibraryBackup)=>void;
 const load=vi.spyOn(store,'loadFishLibraryBackup').mockImplementationOnce(()=>new Promise(r=>{recover=r;}));
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'alice'}}));
 const view=renderHook(({owner})=>useFish(owner),{initialProps:{owner:'alice'}});
 try {
  view.rerender({owner:'bob'});await act(async()=>{});
  await act(async()=>recover({signals:[{...old,id:'alice-only',symbol:'ALICEUSDT'}],tombstones:{}}));
  expect(view.result.current.signals.some(s=>s.symbol==='ALICEUSDT')).toBe(false);
  expect(JSON.parse(localStorage.getItem(FISH_STORAGE_KEY)??'[]').some((s:any)=>s.symbol==='ALICEUSDT')).toBe(false);
 } finally {load.mockRestore();}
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

it.each([true,false])('先并集后按标的去重，换路、多路同中、空轮和重开均按有效轮次计算，实时 %s',async live=>{
  const {fishSelectionKey}=await import('@/lib/fishScanner');
  const {attemptKey}=await import('@/lib/fish/instantSeat');
  const {newFishCatchKey}=await import('@/lib/fish/newFishMail');
  const onNewFish=vi.fn();
  let view=renderHook(()=>useFish(undefined,{onNewFish}));
  async function scan(first:boolean,second:boolean) {
    const algorithms=[{feature:def,algorithm:{...a,threshold:first?100.8:200}},
      {feature:def,algorithm:{...b,threshold:second?100.5:200}}];
    const displayAlgorithmKeys=algorithms.map(x=>fishSelectionKey(compileFishProgram(x.feature,x.algorithm)));
    const options={algorithms,displayAlgorithmKeys,retainMembers:true,combination:'or' as const,includeDuplicates:true,...(live?{}:{anchorMs:cut})};
    await act(async()=>{await view.result.current.start(options,live);});
    expect(view.result.current.progress?.status).toBe('complete');
    expect(view.result.current.progress?.counts.hit).toBe(first||second?1:0);
    return displayAlgorithmKeys;
  }
  await scan(true,false);
  expect(onNewFish).toHaveBeenCalledOnce();
  const first=onNewFish.mock.calls[0][0];
  expect(first.fish.hitAlgorithms).toEqual([1]);
  await scan(false,true);
  const both=await scan(true,true);
  await act(async()=>{view.result.current.recombine('and',both);view.result.current.recombine('or',both);});
  expect(await view.result.current.unionFish()).toHaveLength(0);
  expect(view.result.current.signals.filter(s=>s.symbol==='AAAUSDT')).toHaveLength(1);
  expect(onNewFish).toHaveBeenCalledOnce();
  view.unmount();view=renderHook(()=>useFish(undefined,{onNewFish}));
  await scan(true,false);
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(false,false);
  view.unmount();view=renderHook(()=>useFish(undefined,{onNewFish}));
  // 空轮之后 192 小时内再命中，仍属同一段（192h-v1；12h-v1 时为 12 小时）。
  await scan(true,false);
  expect(onNewFish).toHaveBeenCalledOnce();
  await scan(false,false);
  await ageCaptureSeen(undefined,193);
  await scan(true,false);
  expect(onNewFish).toHaveBeenCalledTimes(2);
  const second=onNewFish.mock.calls[1][0];
  expect(second.timeMs).toBe(first.timeMs);
  expect(second.id).not.toBe(first.id);
  expect(attemptKey(second)).not.toBe(attemptKey(first));
  expect(newFishCatchKey(second)).not.toBe(newFishCatchKey(first));
  expect(!!second.instantCapture).toBe(live);
  expect((await view.result.current.unionFish()).map(attemptKey)).toEqual([attemptKey(second)]);
  await scan(false,true);
  const stored=view.result.current.signals.filter(s=>s.symbol==='AAAUSDT');
  expect(stored).toHaveLength(2);
  expect(stored.every(s=>s.fishArchive)).toBe(true);
  expect(onNewFish).toHaveBeenCalledTimes(2);
  view.unmount();
});

it('中间一轮只漏掉部分标的：192 小时内不重捕，漏过超过 192 小时的那一只才重新入舱',async()=>{
  const onNewFish=vi.fn(),v=renderHook(()=>useFish(undefined,{onNewFish}));
  for(const threshold of [100,100.8,100,100.8]){
    await act(async()=>{await v.result.current.start({feature:def,algorithm:{...a,threshold},includeDuplicates:true},true);});
  }
  expect(onNewFish.mock.calls.map(([s])=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT']);
  await ageCaptureSeen(undefined,193,'EEEUSDT');
  await act(async()=>{await v.result.current.start({feature:def,algorithm:{...a,threshold:100},includeDuplicates:true},true);});
  expect(onNewFish.mock.calls.map(([s])=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT','EEEUSDT']);
  expect(v.result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol)).toEqual(['EEEUSDT']);
  v.unmount();
});

it('运行中并集切回交集只按最终结果衔接，未勾选任何算法不计入有效轮次',async()=>{
  const onNewFish=vi.fn(), v=renderHook(()=>useFish(undefined,{onNewFish}));
  const options={algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'or' as const,anchorMs:cut,includeDuplicates:true,retainMembers:true,displayAlgorithmKeys:keys};
  await act(async()=>{await v.result.current.start(options);});
  await act(async()=>{await v.result.current.start({...options,displayAlgorithmKeys:[]});});
  await act(async()=>{await v.result.current.start(options);});
  expect(onNewFish).toHaveBeenCalledTimes(2);
  let release!:()=>void;gate=new Promise<void>(r=>{release=r;});
  let run!:Promise<void>;
  act(()=>{run=v.result.current.start(options);});
  await waitFor(()=>expect(v.result.current.progress?.counts.hit).toBe(2));
  await act(async()=>{expect(v.result.current.switchLive('and')).toBe(true);release();await run;});
  expect(v.result.current.progress?.counts.hit).toBe(1);
  // 交集那轮漏掉 EEE；距 EEE 上次命中超过 192 小时后再命中才重新入舱。
  await ageCaptureSeen(undefined,193,'EEEUSDT');
  await act(async()=>{await v.result.current.start(options);});
  expect(onNewFish.mock.calls.map(([s])=>s.symbol).sort()).toEqual(['AAAUSDT','EEEUSDT','EEEUSDT']);
  v.unmount();
});

it('指定顺序在已扫结果上调换两步会重新判定，不能沿用未调换时的新鱼',async()=>{
 const {result}=renderHook(()=>useFish(undefined));
 await act(async()=>{await result.current.start({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],combination:'or',anchorMs:cut,includeDuplicates:true});});
 const mode={roles:[{name:'顺序',mode:'ordered' as const,members:[0,1],windowHours:6}]};
 const fresh=()=>result.current.signals.filter(s=>s.freshCatch).map(s=>s.symbol);
 const count=candleRequests;
 act(()=>{result.current.recombine(mode,keys);});
 expect(fresh()).toEqual(['AAAUSDT']);
 expect(result.current.progress?.rule).toContain(' → ');
 act(()=>{result.current.recombine(mode,[...keys].reverse());});
 expect(fresh()).toEqual([]);
 act(()=>{result.current.recombine(mode,keys);});
 expect(fresh()).toEqual(['AAAUSDT']);
 expect(candleRequests).toBe(count);
});

it.each([true,false])('调整连续间隔从下一轮生效，零间隔跨空轮及重开不重复派发同根，实时 %s',async live=>{
  const {captureChainStorageKey,saveCaptureChainStore,captureStorageKey,saveTargets,CAPTURE_CONTINUITY_192H_VERSION}=await import('@/lib/fish/captureContinuity');
  const key='binance|crypto|AAAUSDT', at=(live?Date.now():cut)-13*3_600_000;
  const onNewFish=vi.fn();
  let hook=renderHook(()=>useFish(undefined,{onNewFish}));
  const seed=()=>{
    saveTargets(captureStorageKey(undefined,!live),[key]);
    saveCaptureChainStore(captureChainStorageKey(undefined,!live),{version:CAPTURE_CONTINUITY_192H_VERSION,seen:{[key]:at},breaks:{}});
  };
  async function scan(continuityGapHours:number,threshold=100.8) {
    await act(async()=>{await hook.result.current.start({feature:def,algorithm:{...a,threshold},includeDuplicates:true,
      ...(live?{}:{anchorMs:cut}),continuityGapHours},live);});
    expect(hook.result.current.progress?.status).toBe('complete');
  }
  seed();
  await scan(192);
  expect(onNewFish).not.toHaveBeenCalled();
  seed();
  await scan(12);
  expect(onNewFish).toHaveBeenCalledOnce();
  await ageCaptureSeen(undefined,1);
  await scan(0);
  expect(onNewFish).toHaveBeenCalledOnce();
  expect(await hook.result.current.unionFish()).toHaveLength(0);
  await ageCaptureSeen(undefined,1);
  await scan(0,200);
  hook.unmount();
  hook=renderHook(()=>useFish(undefined,{onNewFish}));
  await scan(0);
  expect(onNewFish).toHaveBeenCalledOnce();
  expect(await hook.result.current.unionFish()).toHaveLength(0);
  hook.unmount();
});

it('连续间隔越界会在取数前终止，不锁住下一次捕捞',async()=>{
  const {result}=renderHook(()=>useFish(undefined));
  const settings={feature:def,algorithm:a,anchorMs:cut,includeDuplicates:true};
  await act(async()=>{await result.current.start({...settings,continuityGapHours:-1});});
  expect(result.current.progress?.status).toBe('aborted');
  expect(candleRequests).toBe(0);
  await act(async()=>{await result.current.start({...settings,continuityGapHours:0});});
  expect(result.current.progress?.status).toBe('complete');
  expect(candleRequests).toBeGreaterThan(0);
});

it('扫描中改间隔不改变本轮保留的命中时间，下一轮读取新值',async()=>{
  const {captureChainStorageKey,readCaptureChainStore,saveCaptureChainStore,CAPTURE_CONTINUITY_192H_VERSION}=await import('@/lib/fish/captureContinuity');
  const {result}=renderHook(()=>useFish(undefined));
  const storage=captureChainStorageKey(undefined,true), seen={'binance|crypto|AAAUSDT':cut-220*3_600_000};
  saveCaptureChainStore(storage,{version:CAPTURE_CONTINUITY_192H_VERSION,seen,breaks:{}});
  const settings={feature:def,algorithm:{...a,threshold:200},anchorMs:cut,includeDuplicates:true,continuityGapHours:240};
  let release!:()=>void, run!:Promise<void>;
  gate=new Promise<void>(resolve=>{release=resolve;});
  act(()=>{run=result.current.start(settings);});
  await waitFor(()=>expect(candleRequests).toBeGreaterThan(0));
  settings.continuityGapHours=12;
  await act(async()=>{release();await run;});
  expect(readCaptureChainStore(storage)?.seen).toEqual(seen);
  await act(async()=>{await result.current.start(settings);});
  expect(readCaptureChainStore(storage)?.seen).toEqual({});
});

// Keep the exchange clock independent from the local scan time (especially on a retry).
const minute=60_000, ten=Date.UTC(2026,11,19,2);
const target='binance|crypto|AAAUSDT';
async function rollingFixture(lastClose:number, returnAt:number) {
  const {captureChainStorageKey,readCaptureChainStore}=await import('@/lib/fish/captureContinuity');
  const storage=captureChainStorageKey(undefined,false);
  const onNewFish=vi.fn(),clock=vi.spyOn(Date,'now');
  const open=()=>renderHook(()=>useFish(undefined,{onNewFish}));
  let view=open();
  liveTape={now:ten,close:(symbol,at)=>{
    if(symbol==='EEEUSDT')return at>=ten-30*minute?102:99; // already outside at first scan
    if(symbol!=='AAAUSDT')return 99;
    return at>=ten && at<=ten+lastClose*minute || at>=ten+returnAt*minute?101:99;
  }};
  const scan=async(offset:number,settings:import('@/lib/fishScanner').FishScanSettings={})=>{
    liveTape!.now=ten+offset*minute;
    clock.mockReturnValue(liveTape!.now);
    await act(async()=>{await view.result.current.start({
      feature:{...def,interval:'1m'},algorithm:a,lookbackHours:2/60,includeDuplicates:true,continuityGapHours:3,...settings
    },true);});
    expect(view.result.current.progress?.status).toBe('complete');
    return readCaptureChainStore(storage)?.seen[target];
  };
  return {scan,onNewFish,progress:()=>view.result.current.progress,rows:()=>view.result.current.signals.filter(s=>s.symbol==='AAAUSDT'),
    reopen:()=>{view.unmount();view=open();},
    close:()=>{view.unmount();clock.mockRestore();liveTape=undefined;}};
}

it.each([184,186])('每两分钟重验，10:04 之后空轮不续时，至第 %i 分钟再命中按实际间隔分段',async offset=>{
  const t=await rollingFixture(4,offset);
  try {
    expect(await t.scan(0)).toBe(ten);
    expect(await t.scan(2)).toBe(ten+2*minute);
    t.reopen();
    expect(await t.scan(4)).toBe(ten+4*minute);
    expect(await t.scan(6)).toBe(ten+4*minute);
    expect(await t.scan(offset-2)).toBe(ten+4*minute);
    expect(await t.scan(offset)).toBe(ten+offset*minute);
    const expected=offset===184?1:2;
    expect(t.onNewFish).toHaveBeenCalledTimes(expected);
    expect(t.rows()).toHaveLength(expected);
    expect(t.rows().find(s=>s.timeMs===ten)?.instantCapture?.at).toBe(ten);
  } finally {t.close();}
});

it('5m 同根重复命中可续时，按序组合缺一步不能只凭另一张达标续时',async()=>{
  const t=await rollingFixture(10,500);
  try {
    const {fishSelectionKey}=await import('@/lib/fishScanner');
    const role=(threshold:number)=>{
      const algorithms=[{feature:def,algorithm:a},{feature:def,algorithm:{...a,threshold}}];
      return {algorithms,retainMembers:true,displayAlgorithmKeys:algorithms.map(x=>fishSelectionKey(compileFishProgram(x.feature,x.algorithm))),
        combination:{roles:[{name:'嗅探',members:[0,1],mode:'ordered' as const}]}};
    };
    expect(await t.scan(0,role(100.5))).toBe(ten);
    expect(await t.scan(4,role(100.5))).toBe(ten+4*minute);
    expect(t.progress()?.continuity).toEqual({scanAt:ten+4*minute,renewed:[target]});
    expect(await t.scan(6,role(105))).toBe(ten+4*minute);
    expect(t.progress()?.continuity).toEqual({scanAt:ten+6*minute,renewed:[]});
    expect(t.onNewFish).toHaveBeenCalledOnce();
  } finally {t.close();}
});

it('限流后的自动重试保留行情锚点，命中按实际扫描时间续时，手动历史不写实时链',async()=>{
  const t=await rollingFixture(1,500);
  try {
    expect(await t.scan(0)).toBe(ten);
    expect(await t.scan(4,{anchorMs:ten,automaticRetry:true})).toBe(ten+4*minute);
    expect(await t.scan(6,{anchorMs:ten})).toBe(ten+4*minute);
    expect(t.onNewFish).toHaveBeenCalledOnce();
  } finally {t.close();}
});

it('交集先后两根都在首次覆盖内，较早的卡仍达标也应续时',async()=>{
  const t=await rollingFixture(12,500);
  try {
    const feature={...def,interval:'1m' as const};
    const pair={algorithms:[{feature,algorithm:a},{feature,algorithm:{...a,threshold:100.5}}],combination:'and' as const};
    liveTape!.close=(s,at)=>s!=='AAAUSDT'||at<ten-minute ? 99 : at<ten?100.2:101;
    expect(await t.scan(0,pair)).toBe(ten);
    expect(await t.scan(4,pair)).toBe(ten+4*minute);
    expect(t.onNewFish).toHaveBeenCalledOnce();
    expect(t.onNewFish.mock.calls[0][0].timeMs).toBe(ten);
  } finally {t.close();}
});

it.each([3,192])('间隔 %i 小时过期后，重看旧根不重派、不重启计时，随后新起点可以入舱',async gap=>{
  const t=await rollingFixture(0,188);
  try {
    const settings={continuityGapHours:gap,lookbackHours:4};
    liveTape!.close=(s,at)=>s==='AAAUSDT'&&at>=ten&&(at<=ten+186*minute||at>=ten+188*minute)?101:99;
    expect(await t.scan(0,settings)).toBe(ten);
    if (gap>3) await ageCaptureSeen(undefined,gap-3);
    // 同一根旧信号再次出现在回看里，已接手，不能挡住下一根新信号。
    expect(await t.scan(186,settings)).not.toBe(ten+186*minute);
    expect(t.onNewFish).toHaveBeenCalledOnce();
    expect(await t.scan(188,settings)).toBe(ten+188*minute);
    expect(t.onNewFish).toHaveBeenCalledTimes(2);
  } finally {t.close();}
});

it('区间穿越 · 两分钟扫描同一根 5m 收盘只派发一次，持续在终点上方不再触发',async()=>{
  const t=await rollingFixture(15,500);
  try {
    for(const offset of [0,2,4,6,8,10]){
      await t.scan(offset,{feature:{...def,interval:'5m'},continuityGapHours:0,
        algorithm:{...a,threshold:101,crossing:{version:'fish-crossing-v1',start:100,hours:1}}});
      expect(t.onNewFish).toHaveBeenCalledOnce();
    }
    expect(t.onNewFish.mock.calls[0][0].timeMs).toBe(ten);
  } finally {t.close();}
});
