import {expect, it} from 'vitest';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {FishScanner} from '@/lib/fishScanner';
import type {FishDataAdapter} from '../adapters';
import {fishAutoNextAt, FISH_AUTO_INTERVALS, readFishAuto, saveFishAuto, takeFishAutoLease, releaseFishAutoLease} from '../autoScan';

const cut=Date.UTC(2026,9,19,3);
const feature={...CBI2_DEF,id:'close-test',short:'C',formula:'C',scale:1,unit:''};
const thresholds=[100,100.5];
const inputs=thresholds.map(threshold=>({feature,algorithm:{direction:'>' as const,threshold,constraints:[]}}));
const markets=['AAA','BBB','CCC','DDD'].map(base=>({symbol:base+'USDT',instrument:base+'USDT',base,multiplier:1}));
const clock:typeof fetch=async()=>Response.json({serverTime:cut+600000});

function barrier() {
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  return {wait,release};
}
function orders(ids:number[]):number[][] {
  return ids.length?ids.flatMap(i=>orders(ids.filter(j=>j!==i)).map(tail=>[i,...tail])):[[]];
}

it('37595629 / 66770bb1 / 0203d190 / c8b7a296: all 24 completion orders preserve event order, starts and the outer lock',async()=>{
  for(const combination of ['and','or'] as const)for(const order of orders([0,1,2,3])){
    const gates=markets.map(barrier),ready=barrier(),accepted=markets.map(barrier);
    let requests=0;
    const adapter:FishDataAdapter={
      exchange:'binance',btc:()=>markets[0],list:async()=>markets,taker:async(_,bars)=>bars,
      candles:async(m,end,_signal,q)=>{
        const index=markets.findIndex(x=>x.symbol===m.symbol);
        if(++requests===markets.length)ready.release();
        await gates[index].wait;
        return Array.from({length:q!.count},(_,i)=>{
          const age=q!.count-i, close=age>5?99:age>2?100.25:101;
          return {openTime:end-age*300000,open:close,close,high:close+1,low:close-1,volume:1,takerBuyVolume:null};
        });
      },
    };
    const scanner=new FishScanner(clock,undefined,undefined,{binance:adapter});
    const seen:string[]=[],starts:number[]=[];
    const options={anchorMs:cut,signal:new AbortController().signal,algorithms:inputs,combination,saveSummary:false,
      onProgress:()=>{},onSignal:(s:{symbol:string;timeMs:number})=>{
        seen.push(s.symbol);starts.push(s.timeMs);
        accepted[markets.findIndex(x=>x.symbol===s.symbol)].release();
      }};
    const scan=scanner.scan(options);
    await ready.wait;
    await expect(scanner.scan(options)).rejects.toThrow('扫描正在进行');
    for(const i of order){
      expect(scanner.isBusy()).toBe(true);
      gates[i].release();
      await accepted[i].wait;
    }
    const out=await scan;
    expect(scanner.isBusy()).toBe(false);
    expect(out.status).toBe('complete');
    expect(out.counts.hit).toBe(markets.length);
    expect(requests).toBe(markets.length);
    expect(seen).toEqual(order.map(i=>markets[i].symbol));
    expect(starts).toEqual(order.map(()=>cut-(combination==='and'?1:4)*300000));
  }
},30000);

it('bfc4a5b3: sequential lease claims succeed at expiry, never a millisecond before, and stale releases cannot steal it',()=>{
  for(const ttl of [1,10,120000,3600000]){
    const now=10000000;
    expect(takeFishAutoLease('a',now,ttl)).toBe(true);
    expect(takeFishAutoLease('b',now+ttl-1,ttl)).toBe(false);
    expect(takeFishAutoLease('b',now+ttl,ttl)).toBe(true);
    releaseFishAutoLease('a');
    expect(takeFishAutoLease('a',now+ttl,ttl)).toBe(false);
    releaseFishAutoLease('b');
  }
});

it('de15d307 / 1a3b0621: preserve explicit modes, deadline and retry identity across local save and restore',()=>{
  const previous=readFishAuto();
  try{
    for(const mode of ['auto','manual'] as const)for(const hours of FISH_AUTO_INTERVALS){
      const retry={anchorMs:cut,until:cut+64000};
      const saved={mode,hours,lastRunAt:cut,retry};
      saveFishAuto(saved);
      const restored=readFishAuto();
      expect(restored).toEqual(saved);
      expect(fishAutoNextAt(restored)).toBe(mode==='manual'?null:retry.until);
    }
  }finally{saveFishAuto(previous);}
});
