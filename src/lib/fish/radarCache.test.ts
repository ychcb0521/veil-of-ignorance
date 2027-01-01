import {it,expect,vi} from 'vitest';
import {rememberRank,cachedRank,withRadarTimeout} from './radarCache';
it('isolates closed market readings',()=>{
 const t=Date.now();
 rememberRank('DOGEUSDT','adx',t,89);
 expect(cachedRank('DOGEUSDT','adx',t)).toBe(89);
 expect(cachedRank('DOGEUSDT','adx',t-300000)).toBeUndefined();
 expect(cachedRank('DOGEUSDT','other',t)).toBeUndefined();
 expect(cachedRank('BTCUSDT','adx',t)).toBeUndefined();
});
it('bounds stalled requests even if transport ignores abort',async()=>{
 vi.useFakeTimers();
 try{
 const c=new AbortController();
 const result=expect(withRadarTimeout(c,()=>new Promise(()=>{}))).rejects.toThrow('超时');
 await vi.advanceTimersByTimeAsync(61000);
 await result;
 expect(c.signal.aborted).toBe(true);
 }finally{vi.useRealTimers();}
});
