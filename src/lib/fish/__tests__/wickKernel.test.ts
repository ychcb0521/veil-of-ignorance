import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { installWickKernel } from '../wickKernel';
import { checkFishDownwardWick, findFishDownwardWick } from '../downwardWick';
import { fishTurnoverCheck, FISH_STEP } from '../shared';
import type { FishDataAdapter } from '../adapters';

const market = {instrument:'AAA',symbol:'AAA',base:'AAA',multiplier:1};
const signal = new AbortController().signal;
const candle = (i:number) => ({openTime:i*FISH_STEP,open:10,high:11,low:9,close:10,volume:1,takerBuyVolume:0,quoteVolume:i/7});
function install() {
  const bytes = readFileSync('src/lib/fish/wick.wasm');
  installWickKernel(new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))));
}
async function compare(rows:ReturnType<typeof candle>[], cut:number, hours:number, atrMultiple:number) {
  const adapter = { exchange:'binance',candles:async()=>rows } as unknown as FishDataAdapter;
  const rule = { enabled:true,hours,atrMultiple };
  const actual = checkFishDownwardWick(adapter,market,cut,rule,signal);
  let expected;
  try { expected = findFishDownwardWick(rows,cut,rule); }
  catch (e) { await expect(actual).rejects.toMatchObject({message:(e as Error).message}); return; }
  expect(await actual).toStrictEqual(expected);
}
it('b9e911e2 / 7277da26: sliding, corrected, reversed and resized histories preserve the first exact hit and evidence',async()=>{
  install();
  let seed = 489;
  const next=(n:number)=>((seed=Math.imul(seed,1664525)+1013904223>>>0)%n);
  const rows = Array.from({length:1200},(_,i)=>{
    const open=1+next(500)/100, close=1+next(500)/100;
    return {...candle(i),open,close,high:Math.max(open,close)+next(40)/37,low:Math.min(open,close)-next(37)/38};
  });
  for(const hours of [1/12,6,48,72,6.79]) {
    const n=15+Math.floor(hours*12);
    for(let j=0;j<120;j++){
      const offset = j%4===3 ? next(280) : j;
      const sample=rows.slice(offset,offset+n);
      const i=next(n);
      sample[i]={...sample[i],high:sample[i].high+next(100)/11};
      await compare(sample,(offset+n)*FISH_STEP,hours,j%10===0?1:1.5);
    }
  }
});
it('32b192a4: full grid and trailing invalid readings still matter after an earlier wick',async()=>{
  install();
  for(const low of [4,4-Number.EPSILON*4,4+Number.EPSILON*4,1]) {
    const rows=Array.from({length:87},(_,i)=>candle(i));
    rows[15].low=low;
    for(const j of [0,1,13,14,15,16,85,86]){
      for(const delta of [0,1,20,-1]){
        rows[j].high=11+delta;
        await compare(rows,87*FISH_STEP,6,3);
      }
      rows[j].high=11;
      for(const patch of [{openTime:0},{open:NaN},{close:Infinity},{low:0},{high:'11'}]){
        const bad=rows.slice(); bad[j]={...bad[j],...patch} as typeof bad[number];
        await compare(bad,87*FISH_STEP,6,3);
      }
    }
  }
});
it('71395e17: exact turnover at aligned cutoffs, invalid volume inside or outside each floor',()=>{
  const rows=Array.from({length:400},(_,i)=>candle(i));
  for(const end of [12,145,288,399,400,401])for(const i of [0,1,11,12,144,287,288,399]){
    for(const hours of [1,12,24,1/12,1.001]){
      const cut=end*FISH_STEP;
      const floor={hours,min:0};
      floor.min=fishTurnoverCheck(rows,cut,FISH_STEP,[floor])?.[0].value??0;
      for(const v of [NaN,Infinity,0,i/7]){
        rows[i].quoteVolume=v;
        expect(fishTurnoverCheck(rows,cut,FISH_STEP,[floor],true)).toStrictEqual(fishTurnoverCheck(rows,cut,FISH_STEP,[floor]));
      }
    }
  }
});
