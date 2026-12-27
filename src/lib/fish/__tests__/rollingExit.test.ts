import {expect,it,vi} from 'vitest';
import {rollingExit} from '../rollingExit';
vi.mock('../../binanceRateLimit',()=>({assertBinancePublicAllowed:()=>{},noteBinanceRateLimit:()=>{}}));
const t=1700000040000;
const run=(events:number[][],other=0,entry=t-60000)=>rollingExit('TESTUSDT',t,entry,other,new AbortController().signal,async()=>Response.json(events.map(([dt,p],a)=>({a,T:t+dt,p}))));
it('strict 14%, cross boundary and expiration',async()=>{
 expect(await run([[-60000,100],[0,86]])).toBeUndefined();
 expect(await run([[-59999,100],[1,85.99]])).toMatchObject({fillPrice:85.99,fillPeak:100});
 expect(await run([[-59999,100],[2,85]])).toBeUndefined();
 expect(await run([[0,80],[1,100]])).toBeUndefined();
 expect(await run([[0,100],[1,85],[1,80]],82)).toBeUndefined();
 expect(await run([[0,100],[1,85],[2,80]],82)).toMatchObject({fillPrice:85});
 expect(await run([[-10,100],[0,85]],90)).toBeUndefined();
});
it('first break before later high',async()=>{
 expect(await run([[0,100],[1,85],[2,120],[3,80]])).toMatchObject({fillPrice:85});
});
