import {afterEach,expect,it,vi} from 'vitest';
import {strengthUniverse} from '../strengthUniverse';
import type {FishDataAdapter} from '../adapters';

const market=(base:string)=>({symbol:base+'USDT',instrument:base+'USDT',base,multiplier:1});
const a=market('A'), b=market('B'), c=market('C');
const signal=new AbortController().signal;
afterEach(()=>vi.useRealTimers());
it('上市和退市按当时清单，禁止读取未来市场',async()=>{
  const list=vi.fn();
  const adapter={exchange:'binance',list,strengthHistory:async()=>[
    {at:100,markets:[a,b]},{at:200,markets:[b]},{at:301,markets:[a,c]}
  ]} as unknown as FishDataAdapter;
  const screen=await strengthUniverse(adapter,80,300,signal,10);
  expect(screen.markets).toEqual([a,b]);
  expect(screen.includes(a,99)).toBe(false);
  expect(screen.includes(a,100)).toBe(true);
  expect(screen.includes(a,199)).toBe(true);
  expect(screen.includes(a,200)).toBe(false);
  expect(screen.includes(b,300)).toBe(true);
  expect(screen.includes(b,301)).toBe(false);
  expect(list).not.toHaveBeenCalled();
});
it('只有在线当根可读当前名单，无历史不推算以前的排名',async()=>{
  vi.useFakeTimers();vi.setSystemTime(1001);
  const list=vi.fn(async()=>[a]);
  const adapter={exchange:'binance',list,strengthLive:true} as unknown as FishDataAdapter;
  expect((await strengthUniverse(adapter,800,900,signal,100)).markets).toEqual([]);
  expect((await strengthUniverse({...adapter,strengthLive:false},800,1000,signal,100)).markets).toEqual([]);
  const screen=await strengthUniverse(adapter,800,1000,signal,100);
  expect(list).toHaveBeenCalledOnce();
  expect(screen.includes(a,900)).toBe(false);
  expect(screen.includes(a,1000)).toBe(true);
  const cancelled=new AbortController();cancelled.abort();
  await expect(strengthUniverse(adapter,800,1000,cancelled.signal,100)).rejects.toMatchObject({name:'AbortError'});
});
