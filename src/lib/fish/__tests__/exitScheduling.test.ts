import {afterEach,it,vi,expect} from 'vitest';
import {exitReads,watchExitChecks,watchMinuteBoundary} from '../instantMinuteStream';
afterEach(()=>{vi.useRealTimers()});

it('wakes at the current close grace when mounted during the first second',async()=>{
  vi.useFakeTimers({now:60500});
  const wake=vi.fn(),stop=watchMinuteBoundary(wake,1000);
  await vi.advanceTimersByTimeAsync(500);
  expect(wake).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60000);
  expect(wake).toHaveBeenCalledTimes(2);
  stop();
});

it('rechecks once after a blocked minute boundary and never after cancellation',async()=>{
  vi.useFakeTimers({now:59900});
  const c=new AbortController();
  let release!:()=>void;
  const check=vi.fn(async()=>{}).mockImplementationOnce(()=>new Promise<void>(done=>{release=done}));
  watchExitChecks(check,1000,c.signal);
  await vi.advanceTimersByTimeAsync(61100);
  expect(check).toHaveBeenCalledTimes(1);
  release();
  await vi.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(2);
  c.abort();
  await vi.advanceTimersByTimeAsync(60000);
  expect(check).toHaveBeenCalledTimes(2);
});

it('overlaps market reads, preserves acknowledgement order and isolates errors',async()=>{
  vi.useFakeTimers({now:0});
  const starts:number[]=[],acks:number[]=[];
  const run=async()=>{
    for await(const {result} of exitReads([1,2,3],new AbortController().signal,async n=>{
      starts.push(Date.now());
      await new Promise(r=>setTimeout(r,n===1?200:100));
      if(n===2)throw Error('market unavailable');
      return n;
    })){
      try{acks.push(result())}catch{acks.push(-1)}
    }
  };
  const done=run();
  await vi.advanceTimersByTimeAsync(300);await done;
  expect(starts).toEqual([0,0,200]);
  expect(acks).toEqual([1,-1,3]);
});

it('drops a prepared decision after switching accounts',async()=>{
  const c=new AbortController();
  const reads=exitReads([1,2,3],c.signal,async n=>n);
  const first=reads.next();
  c.abort();
  expect((await first).done).toBe(true);
});
