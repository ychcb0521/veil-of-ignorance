import { selectFishRound } from '@/lib/fishScanner';
import { FISH_STABLECOINS, selectFishMarkets } from '../exchanges';
import { withinCaptureLimit, captureLimitSubset, type CaptureLimit } from '../thresholdRange';
import { FISH_AUTO_INTERVALS, fishAutoNextAt } from '../autoScan';
import { captureAdmission } from '../captureAdmission';
import { withFishRequestDeadline } from '../shared';
import { expect, it, vi } from 'vitest';
import { WickProgress } from '../wickProgress';
import { combineFishResults, fishCombinationKey, type FishMemberResult } from '../intersection';
import { captureSymbolAllowed } from '../captureBlacklist';
import { limitFishLookback } from '../lookback';
import { captureMarketOrder } from '../captureMarketOrder';
import { fishTurnoverCheck, fishTurnoverWithin, validateFishBars } from '../shared';
import type { FishProgram } from '../algorithm';
import type { ResearchBar } from '@/lib/deepRsa/window';

function random(seed:number) {
  return (limit:number) => ((seed = (Math.imul(1664525,seed) + 1013904223) >>> 0) % limit);
}
type Results=Map<string, Map<number,FishMemberResult>>;
function baseline(results:Results,single:boolean) {
  const count=[...results.values()].filter(m=>[...m.values()].some(r=>r.outcome==='wick')).length;
  const details=single?[...results.values()].flatMap(m=>m.get(0)?.wick?[m.get(0)!.wick!]:[]):
    [...results.values()].flatMap(m=>{
      const evidence=[...m.values()].find(r=>r.outcome==='wick'&&r.wick)?.wick;
      return evidence?[evidence]:[];
    });
  return {count,details};
}

it.each([true,false])('27452a53: every prefix preserves evidence, retries and order (single=%s)',single=>{
  const next=random(1215),results:Results=new Map(),progress=new WickProgress();
  for(let i=0;i<1500;i++){
    const key=String(next(37)),members=results.get(key)??new Map<number,FishMemberResult>();
    members.set(single?0:next(5),{outcome:next(3)?'below':'wick',wick:next(7)?{symbol:String(i)} as never:undefined});
    results.set(key,members);
    progress.update(key,members,single);
    const expected=baseline(results,single);
    expect({count:progress.count,details:progress.details},String(i)).toEqual(expected);
    progress.details.reverse();
    expect(progress.details).toEqual(expected.details);
  }
});

const hit=(timeMs:number):FishMemberResult=>({outcome:'hit',signal:{timeMs,symbol:'XUSDT',fish:{cutoffMs:7200000}} as never});
it('37595629 / 0826fcc0: exhaust combinations, missing and unknown never create hits',()=>{
  const cases=[undefined, {outcome:'unknown'}, {outcome:'below'},hit(1),hit(2)] as const;
  const plans=['a','b','c'].map(algorithmKey=>({algorithmKey,def:{id:algorithmKey,formula:'1',positive:'',control:''},settings:{}})) as unknown as FishProgram[];
  for(const a of cases)for(const b of cases)for(const c of cases){
    const rows=[a,b,c], times=rows.flatMap(r=>r&&'signal' in r&&r.signal?[r.signal.timeMs]:[]);
    for(const mode of ['and','or'] as const){
      const result=combineFishResults(rows,plans,mode);
      const time=mode==='or'?(times.length?Math.min(...times):undefined):(times.length===3?Math.max(...times):undefined);
      expect(result.signal?.timeMs).toBe(time);
      expect(result.outcome==='hit').toBe(time!==undefined);
      expect(fishCombinationKey(plans,mode)).toBe(fishCombinationKey([...plans].reverse(),mode));
    }
  }
});
it('e748b8ec: inclusive lookback, no future or inconsistent evidence',()=>{
  const next=random(145);
  for(const at of [3599999,3600000,7200000,7200001,...Array.from({length:500},()=>1+next(9000000))]){
    expect(limitFishLookback(hit(at),7200000,1,7200000).outcome).toBe(at>=3600000&&at<=7200000?'hit':'outside');
    expect(limitFishLookback(hit(at),7200000,1,7200001).signal).toBeUndefined();
  }
});
it('4f61e814: aliases block crypto but never US stocks',()=>{
  for(let i=0;i<100;i++)for(const suffix of ['USDT','/USDT','-USDT-SWAP','_usdt']){
    const base='COIN'+i,symbol=base.toLowerCase()+suffix;
    expect(captureSymbolAllowed({symbol},[base])).toBe(false);
    expect(captureSymbolAllowed({symbol,market:'us_stock'},[base])).toBe(true);
  }
});
it('market priority preserves multiplicity and order inside both partitions',()=>{
  const next=random(44);
  for(let i=0;i<200;i++){
    const markets=Array.from({length:next(80)},(_,id)=>({instrument:String(next(17)),id}));
    const filtered=new Set(markets.filter(()=>next(4)===0).map(m=>m.instrument));
    const ordered=captureMarketOrder(markets as never,filtered);
    for(const value of [true,false]){
      const match=(m:{instrument:string})=>filtered.has(m.instrument)===value;
      expect(ordered.filter(match)).toEqual(markets.filter(match));
    }
  }
});
it('43fffb9d: coverage requires validation before turnover, including interior gaps',()=>{
  const step=300000,bars=Array.from({length:12},(_,i)=>({openTime:i*step,quoteVolume:1})) as ResearchBar[];
  for(let i=0;i<12;i++){
    const gap=bars.filter((_,index)=>index!==i);
    expect(()=>validateFishBars(gap,3600000,12,step)).toThrow();
    expect(fishTurnoverWithin(gap,3600000,1,step)).toBeNull();
    expect(fishTurnoverWithin([...bars,bars[i]],3600000,1,step)).toBeNull();
  }
});

it('a8d3da49 / 8ae1411b: blocked candidates do not load exclusions, concurrent eligible candidates share a read',async()=>{
  for(let n=1;n<=20;n++){
    const abort=new AbortController(),read=vi.fn(async()=>[]);
    const gate=captureAdmission({blockedBases:['BLOCK'],loadExclusions:read},vi.fn() as never,abort.signal);
    expect(await gate.check({base:'BLOCK',symbol:'BLOCKUSDT',exchange:'binance'},1,abort.signal)).toBe('币种黑名单');
    expect(read).not.toHaveBeenCalled();
    const candidate={base:'OK',symbol:'OKUSDT',exchange:'binance' as const};
    await Promise.all(Array.from({length:n},()=>gate.check(candidate,1,abort.signal)));
    expect(read).toHaveBeenCalledTimes(1);
    abort.abort();
    await expect(gate.check(candidate,1,new AbortController().signal)).rejects.toMatchObject({name:'AbortError'});
  }
});
it('6faf4144: a timeout aborts just the slow request and never the next symbol',async()=>{
  vi.useFakeTimers();
  try {
    for(const ms of [1,19,100,1999,30000]){
      const root=new AbortController(),child:AbortSignal[]=[];
      const promise=withFishRequestDeadline(s=>{child.push(s);return new Promise<void>(()=>{});},root.signal,ms);
      const rejected=expect(promise).rejects.toMatchObject({kind:'failed'});
      await vi.advanceTimersByTimeAsync(ms);
      await rejected;
      expect(child[0].aborted).toBe(true);
      expect(root.signal.aborted).toBe(false);
      await expect(withFishRequestDeadline(async()=>ms,root.signal,ms)).resolves.toBe(ms);
    }
  } finally {vi.useRealTimers();}
});
it('b57bacaf / de454ad5: retry takes precedence, manual never wakes',()=>{
  for(const hours of FISH_AUTO_INTERVALS)for(const lastRunAt of [null,0,1000]){
    const nextCandle={at:999,intervalHours:hours};
    const s={hours,lastRunAt,mode:'auto' as const,nextCandle};
    expect(fishAutoNextAt(s)).toBe(lastRunAt===null?0:999);
    const retry={until:123,anchorMs:1};
    expect(fishAutoNextAt({...s,retry})).toBe(123);
    expect(fishAutoNextAt({...s,retry,mode:'manual'})).toBeNull();
  }
});

it('8f050953: all open and closed interval pairs on a finite half-step lattice',()=>{
  const limits: CaptureLimit[]=[];
  for(let i=-3;i<=3;i++){
    for(const direction of ['>','<'] as const) limits.push({direction,threshold:i});
    for(let j=i;j<=3;j++)limits.push({direction:'>',threshold:i,range:{min:i,max:j}});
  }
  for(const x of limits)for(const y of limits){
    const witness=Array.from({length:17},(_,i)=>(i-8)/2).some(v=>withinCaptureLimit(v,y,1)&&!withinCaptureLimit(v,x,1));
    expect(captureLimitSubset(x,y)).toBe(!witness);
  }
});
it('numerical counterexample: dividing distinct cutoffs can collapse a strict boundary',()=>{
  const base:CaptureLimit={direction:'>',threshold:0};
  const target:CaptureLimit={direction:'>',threshold:Number.MIN_VALUE,range:{min:Number.MIN_VALUE}};
  expect(captureLimitSubset(base,target)).toBe(true);
  expect(captureLimitSubset(base,target,10)).toBe(false);
  expect(withinCaptureLimit(0,target,10)).toBe(true);
  expect(withinCaptureLimit(0,base,10)).toBe(false);
});
it('063db88e / 923cc0a1: stablecoin exclusion and distinct US stock identity',()=>{
  for(const base of FISH_STABLECOINS){
    const coin={base,symbol:base+'USDT',instrument:base+'USDT',multiplier:1};
    const stock={...coin,market:'us_stock' as const,underlying:base};
    for(const duplicates of [true,false]){
      expect(selectFishMarkets('binance',{binance:[coin,stock]},duplicates)).toEqual([stock]);
    }
  }
});
it('1a7b3f0a: subsetting consumes repeated keys once and preserves the chosen order',()=>{
  const plans=['a','b','a'].map(algorithmKey=>({algorithmKey,def:{formula:'1',positive:'',control:''},step:300000})) as unknown as FishProgram[];
  const results:Results=new Map([['key',new Map<number,FishMemberResult>([[0,hit(1)],[1,{outcome:'unknown'}],[2,hit(2)]])]]);
  const round={plans,results,anchorMs:7200000,complete:true,memberHits:[1,0,1]};
  for(let mask=0;mask<32;mask++){
    const keys=Array.from({length:mask%5},(_,i)=>mask&(1<<i)?'a':'b');
    const original=plans.map((_,i)=>i);
    const picked=keys.map(key=>{const pos=original.findIndex(i=>plans[i].algorithmKey===key);return pos<0?-1:original.splice(pos,1)[0];});
    const actual=selectFishRound(round,keys);
    if(picked.includes(-1)){expect(actual).toBeNull();continue;}
    expect(actual?.memberHits).toEqual(picked.map(i=>round.memberHits[i]));
    expect([...actual!.results.get('key')!.values()]).toEqual(picked.map(i=>results.get('key')!.get(i)));
  }
});

it('14537409 / 6faf4144: overlapping cooldown time is excluded only once from active deadlines',async()=>{
  vi.useFakeTimers();
  try {
    for(const elapsed of [0,1,400,999]){
      const task=new AbortController(),begin=Date.now();
      const work=withFishRequestDeadline(()=>new Promise(()=>{}),task.signal,1000,
        ()=>Math.min(64000,Math.max(0,Date.now()-begin-elapsed)));
      let finished=false;
      const settled=work.catch(error=>{finished=true;expect(error.kind).toBe('failed');});
      await vi.advanceTimersByTimeAsync(64999);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await settled;
      expect(finished).toBe(true);
    }
  } finally {vi.useRealTimers();}
});
it('71395e17: validated and full turnover windows agree with partial bars and cutoffs',()=>{
  const next=random(412);
  for(const step of [60000,300000,3600000,14400000]){
    const bars=Array.from({length:2000},(_,i)=>({openTime:i*step,quoteVolume:next(100000)/7})) as ResearchBar[];
    for(let n=0;n<100;n++){
      const at=1+next(2000*step);
      const floors=[1,12,24].map(hours=>({hours,min:next(10000000)}));
      expect(fishTurnoverCheck(bars,at,step,floors,true)).toEqual(fishTurnoverCheck(bars,at,step,floors));
    }
  }
});
it('stress: 5000 markets × 50 algorithms, retry replacement and snapshot isolation',()=>{
  const progress=new WickProgress(),results:Results=new Map();
  for(let j=0;j<50;j++)for(let i=0;i<5000;i++){
    const key=String((i*37+j)%5000),members=results.get(key)??new Map<number,FishMemberResult>();
    members.set(j,(i+j)%103===0?{outcome:'wick',wick:{symbol:key} as never}:{outcome:'below'});
    results.set(key,members);progress.update(key,members);
  }
  const before=progress.details;
  expect({count:progress.count,details:before}).toEqual(baseline(results,false));
  for(const [key,members] of results){
    members.clear();members.set(0,{outcome:'below'});progress.update(key,members);
  }
  expect(progress.count).toBe(0);expect(progress.details).toEqual([]);expect(before.length).toBeGreaterThan(0);
},30000);

it.skipIf(!process.env.FISH_BENCH)('paired progress cost, includes writes and publishing',()=>{
  for(const rate of [0,20,1]){
    const run=(incremental:boolean,n:number)=>{
      const start=performance.now(),results:Results=new Map(),progress=new WickProgress();
      let sum=0;
      for(let j=0;j<3;j++)for(let i=0;i<n;i++){
        const key=String(i),members=results.get(key)??new Map<number,FishMemberResult>();
        const row:FishMemberResult=rate&&i%rate===0?{outcome:'wick',wick:{symbol:key} as never}:{outcome:'below'};
        members.set(j,row);results.set(key,members);
        if(incremental)progress.update(key,members);
        const snap=incremental?progress:baseline(results,false);
        sum+=snap.count+snap.details.length;
      }
      return {ms:performance.now()-start,sum};
    };
    run(false,100);run(true,100);
    const samples=Array.from({length:5},(_,i)=>{
      const first=run(i%2===0,1000),second=run(i%2!==0,1000);
      expect(first.sum).toBe(second.sum);
      return i%2===0?[second.ms,first.ms]:[first.ms,second.ms];
    });
    const median=(k:number)=>samples.map(s=>s[k]).sort((a,b)=>a-b)[2];
    console.log(JSON.stringify({rate,samples,speed:median(0)/median(1)}));
  }
},120000);
