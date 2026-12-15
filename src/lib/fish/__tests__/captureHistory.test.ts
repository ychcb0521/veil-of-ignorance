// @vitest-environment node
import type {TradeSignal} from '@/lib/signalLibrary';
import {demoteSupersededFreshFish, archiveFishForNextRound, withoutArchivedFreshCopies, mergeFishSignals} from '../records';

import {expect,it,vi} from 'vitest';
import {roundBarInputs} from '@/lib/deepDig/features';
import {fishTransport,PROXY_MISSING,type FishDataAdapter} from '../adapters';
import {CaptureBarCache} from '../captureBarCache';
import {FishWeightBudget,FishRequestPool,FISH_TIMEOUT_RETRIES} from '../shared';
import {resolveFishCaptureLookback} from '../lookback';
import {fishAutoAccountSchedule,fishAutoNextAt,FISH_AUTO_INTERVALS} from '../autoScan';

const step=300000, market={symbol:'XUSDT',instrument:'XUSDT',base:'X',multiplier:1};
const data=(end:number,n:number)=>Array.from({length:n},(_,i)=>({
  openTime:end-(n-i)*step,open:1,close:i+1,high:i+1,low:1,volume:0,takerBuyVolume:null,
  DBL5_prices:{open:'1.000',high:String(i+1),low:'1',close:String(i+1)}
}));

it('50f2a579 / b57bacaf: reject every possible interior hole and never cache partial evidence',async()=>{
  for(let i=0;i<100;i++){
    const bars=data(200*step,100), gap=bars.filter((_,j)=>j!==i);
    const candles=vi.fn<FishDataAdapter['candles']>().mockResolvedValueOnce(gap).mockResolvedValue(bars);
    const adapter:FishDataAdapter={exchange:'binance',list:async()=>[market],btc:()=>market,candles,taker:async(_,b)=>b};
    const read=new CaptureBarCache().wrap(adapter).candles, signal=new AbortController().signal;
    const q={count:100,interval:'5m' as const};
    expect(await read(market,200*step,signal,{...q,allowPartial:true})).toBe(gap);
    expect(await read(market,200*step,signal,q)).toEqual(bars);
    expect(candles).toHaveBeenCalledTimes(2);
  }
});

it('shared bars: prefix collisions, slice length, eviction and changed interior rows preserve every input',()=>{
  const inputs=roundBarInputs(), bars=data(512*step,512);
  const first=inputs(bars);
  expect(inputs(bars.slice())).toBe(first);
  for(let i=0;i<bars.length;i+=7){
    const copy=bars.slice();
    copy[i]={...copy[i],close:-1};
    expect(inputs(copy).C[i]).toBe(-1);
    expect(inputs(bars.slice(0,i)).C).toHaveLength(i);
    expect(inputs(bars).C[i]).toBe(i+1);
    inputs(bars.slice(i));
  }
  expect(first.C).toEqual(Float64Array.from(bars,b=>b.close));
  for(let i=1;i<=12;i++)inputs(bars.slice(i));
  expect(inputs(bars)).not.toBe(first);
});

it('aae679fe / 60fd874c: timeout attempts use fresh controllers, browser receiver and a hard retry bound',async()=>{
  vi.useFakeTimers();
  try{
    for(let failures=0;failures<=4;failures++){
      const signals:AbortSignal[]=[], parent=new AbortController();
      const mock:typeof fetch=async function(this:unknown,_url,init){
        expect(this).toBe(globalThis);
        signals.push(init!.signal!);
        if(signals.length<=failures)return new Promise<Response>(()=>{});
        return Response.json({ok:true});
      };
      const read=fishTransport('binance',mock,new FishWeightBudget());
      const result=read('time',1,parent.signal).catch(e=>e);
      await vi.runAllTimersAsync();
      const n=Math.min(failures+1,FISH_TIMEOUT_RETRIES+1);
      expect(new Set(signals).size).toBe(n);
      expect(signals.map(s=>s.aborted)).toEqual(signals.map((_,i)=>i<failures));
      expect(parent.signal.aborted).toBe(false);
      if(failures<n)expect(await result).toEqual({ok:true});
      else expect(await result).toMatchObject({kind:'failed'});
    }
  }finally{vi.useRealTimers();}
});

it('23f346b8: a missing proxy always returns the next read to the direct endpoint',async()=>{
  for(const venue of ['gate','bitget','okx'] as const){
    const calls:string[]=[];
    const read=fishTransport(venue,async url=>{
      calls.push(String(url));
      if(calls.length===1)throw new TypeError('offline');
      return calls.length===2?Response.json({code:'NOT_FOUND',message:'Function was not found'},{status:404}):Response.json([]);
    },new FishWeightBudget());
    const signal=new AbortController().signal;
    await expect(read('test',1,signal)).rejects.toThrow(PROXY_MISSING);
    await read('test',1,signal).catch(()=>undefined);
    expect(calls[2]).toBe(calls[0]);
    expect(calls[1]).not.toBe(calls[0]);
  }
});

it('27035657 / 39132cb5: cancelling any subset of prioritized readers leaves remaining requests alive',async()=>{
  for(let mask=0;mask<16;mask++){
    const pool=new FishRequestPool(), parents=Array.from({length:4},()=>new AbortController());
    const release=parents.map(c=>pool.prioritize(c.signal));
    let resolve!:(response:Response)=>void;
    const fetcher=vi.fn<typeof fetch>(()=>new Promise<Response>(r=>{resolve=r;}));
    const read=fishTransport('binance',fetcher,new FishWeightBudget(),pool);
    const result=Promise.allSettled(parents.map(c=>read('time',1,c.signal)));
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1));
    parents.forEach((c,i)=>{if(mask & (1<<i))c.abort();});
    expect(fetcher.mock.calls[0][1]!.signal!.aborted).toBe(mask===15);
    resolve(Response.json({serverTime:1}));
    expect((await result).map(v=>v.status)).toEqual(parents.map(c=>c.signal.aborted?'rejected':'fulfilled'));
    release.forEach(f=>f());
  }
});

it('2927ddff / 9d03db06 / 1a3b0621: coverage, old-page intervals and retry deadlines stay independent',()=>{
  for(const hours of FISH_AUTO_INTERVALS)for(const fixed of FISH_AUTO_INTERVALS)
    for(const mode of ['manual','auto'] as const)for(const followsInterval of [true,false]){
      const schedule={hours,mode}, prev={mode,hours:fixed};
      expect(resolveFishCaptureLookback({hours:fixed,followsInterval},schedule)).toBe(followsInterval&&mode==='auto'?hours:fixed);
      const saved=fishAutoAccountSchedule(schedule,prev);
      expect(saved.intervalMinutes===undefined?saved.hours:saved.intervalMinutes/60).toBe(hours);
      if(saved.intervalMinutes!==undefined)expect(saved.hours).toBe(fixed);
      expect(fishAutoNextAt({...schedule,lastRunAt:1,retry:{anchorMs:5,until:77}})).toBe(mode==='manual'?null:77);
    }
});
it('cf66cdfc / daff2e7b / 8acd086c: archive precedence requires both clocks, restores are idempotent',()=>{
  const fresh={id:'live',symbol:'ABCUSDT',timeMs:1,caughtAt:20,freshCatch:true,fish:{cutoffMs:10,algorithmKey:'x'}} as TradeSignal;
  for(const caughtAt of [19,20,21])for(const cutoffMs of [9,10,11])for(const symbol of ['ABCUSDT','XYZUSDT']){
    const [archive]=archiveFishForNextRound([{...fresh,symbol,caughtAt,fish:{...fresh.fish!,cutoffMs}}],50);
    for(const list of [[archive,fresh],[fresh,archive]]){
      const next=demoteSupersededFreshFish(list);
      expect(next.some(s=>s.freshCatch)).toBe(!(symbol===fresh.symbol&&caughtAt>20&&cutoffMs>10));
      expect(demoteSupersededFreshFish(next)).toEqual(next);
      expect(withoutArchivedFreshCopies(list).length).toBe(symbol===fresh.symbol&&caughtAt===20?1:2);
      const restored=mergeFishSignals([],list);
      expect(mergeFishSignals(restored,list)).toEqual(restored);
      expect(fresh.freshCatch).toBe(true);
    }
  }
});
