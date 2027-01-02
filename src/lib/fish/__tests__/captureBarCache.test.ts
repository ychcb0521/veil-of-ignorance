// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {captureMarketOrder} from '../captureMarketOrder';
import {CaptureBarCache} from '../captureBarCache';
import type {FishDataAdapter} from '../adapters';

it('prioritizes previous gate passes, interleaves prior rejections and keeps the full universe',()=>{
  const markets=['a','b','c','d','e','f','g','h'].map(instrument=>({base:instrument,symbol:instrument,instrument,multiplier:1}));
  const order=captureMarketOrder(markets,new Set(['a','b','c','d'])).map(m=>m.instrument);
  expect(order).toEqual(['e','f','g','a','h','b','c','d']);
});

it('reuses only overlapping closed Binance bars and fetches every missing candle exactly',async()=>{
  const step=300000, market={symbol:'XUSDT',base:'X',instrument:'XUSDT',multiplier:1};
  const data=(cut:number,count:number)=>Array.from({length:count},(_,i)=>({openTime:cut-(count-i)*step,open:1,high:1,low:1,close:1,volume:2,takerBuyVolume:null,DBL5_prices:{open:'1.000',high:'1.0000',low:'1.00',close:'1.0'}}));
  const candles=vi.fn<FishDataAdapter['candles']>(async(_,cut,_s,q)=>data(cut,q!.count));
  const original:FishDataAdapter={exchange:'binance',list:async()=>[market],btc:()=>market,candles,taker:async(_,b)=>b};
  const cache=new CaptureBarCache(), read=cache.wrap(original).candles, q={interval:'5m' as const,count:200},sig=new AbortController().signal;
  const start=1000*step;
  expect(await read(market,start,sig,q)).toEqual(data(start,200));
  expect(await read(market,start,sig,q)).toEqual(data(start,200));expect(candles).toHaveBeenCalledTimes(1);
  const paper:FishDataAdapter['candles']=(m,t,s,query)=>cache.wrap(original,true).candles(m,t,s,{...query!,beforeCutoff:true});
  const past=start-4*step;
  expect(await paper(market,past,sig,{...q,count:120})).toEqual(data(past,120));
  expect(candles).toHaveBeenCalledTimes(1);
  expect(await paper(market,start+2*step,sig,{...q,count:207})).toEqual(data(start+2*step,207));
  expect(candles.mock.calls.slice(1).map(c=>c[3]?.count)).toEqual([5,2]);
  expect(await paper(market,start,sig,q)).toEqual(data(start,200));
  expect(candles).toHaveBeenCalledTimes(3);
  await paper(market,start,sig,{...q,marketEvidence:true});
  expect(candles.mock.calls.at(-1)![3]?.marketEvidence).toBe(true);
  expect(await read(market,start+2*step,sig,q)).toEqual(data(start+2*step,200));
  expect(candles.mock.calls.at(-1)![3]?.count).toBe(2);
  await read(market,start-3*step,sig,q);expect(candles.mock.calls.at(-1)![3]?.count).toBe(200);
  await read(market,start+step,sig,{...q,marketEvidence:true}); expect(candles.mock.calls.at(-1)![3]?.count).toBe(200);
});

it('waits for both pages and rejects a gap or cancellation without returning partial evidence',async()=>{
  const market={symbol:'XUSDT',base:'X',instrument:'XUSDT',multiplier:1};
  const cache=new CaptureBarCache(), q={interval:'5m' as const,count:1060,beforeCutoff:true};
  const controller=new AbortController();
  const candles=vi.fn<FishDataAdapter['candles']>(async()=>[]);
  const read=cache.wrap({exchange:'binance',list:async()=>[],btc:()=>market,candles,taker:async(_,b)=>b},true).candles;
  await expect(read(market,1060*300000,controller.signal,q)).rejects.toThrow();
  expect(candles.mock.calls.map(c=>c[3]?.count)).toEqual([1000,60]);
  controller.abort(new DOMException('deadline','TimeoutError'));
  await expect(read(market,1060*300000,controller.signal,q)).rejects.toMatchObject({name:'TimeoutError'});
  expect(candles).toHaveBeenCalledTimes(2);
});
