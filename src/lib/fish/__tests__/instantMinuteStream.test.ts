import { expect, it, vi } from 'vitest';
import { closedMinute, instantMinuteOpening, instantStreamClock, watchInstantMinuteStreams } from '../instantMinuteStream';

it('wakes on the first trade or close and isolates the opening price by market and minute', () => {
  const at = 60_000, wake = vi.fn();
  let socket: { onmessage?: (event: { data: string }) => void; close: () => void };
  vi.stubGlobal('WebSocket', class { constructor() { socket = this; } close() {} });
  const stop = watchInstantMinuteStreams(['SEIUSDT'], wake);
  const send = (s: string, n: number, x = false) => socket.onmessage!({ data: JSON.stringify({
    data: { e: 'kline', s, k: { s, t: at, T: at + 59_999, i: '1m', n, o: '0.03791', x } },
  }) });
  try {
    send('BTCUSDT', 1); send('SEIUSDT', 0);
    expect(wake).not.toHaveBeenCalled();
    send('SEIUSDT', 1); send('SEIUSDT', 2); send('SEIUSDT', 3, true);
    expect(wake).toHaveBeenCalledTimes(2);
    expect(instantMinuteOpening('SEIUSDT', at)).toBe(0.03791);
    expect(instantMinuteOpening('SEIUSDT', at + 60_000)).toBeUndefined();
  } finally { stop(); vi.unstubAllGlobals(); }
  expect(instantMinuteOpening('SEIUSDT', at)).toBeUndefined();
});

it('accepts only a recent exchange clock for the watched symbol after the requested cutoff', () => {
  const t = 600_000, now = t + 1500;
  vi.useFakeTimers({now});
  let socket: { onmessage?: (event: {data:string}) => void };
  vi.stubGlobal('WebSocket', class { constructor() {socket=this as typeof socket;} close() {} });
  const stop = watchInstantMinuteStreams(['NIGHTUSDT'], () => {});
  const send = (s:string, E:number) => socket.onmessage!({data:JSON.stringify({
    data:{e:'kline',s,E,k:{s,i:'1m',t,T:t+59_999,o:'1',n:1}}})});
  try {
    send('BTCUSDT',now); send('NIGHTUSDT',t-1); send('NIGHTUSDT',t+70_000);
    expect(instantStreamClock('NIGHTUSDT',t)).toBeUndefined();
    send('NIGHTUSDT',now);
    expect(instantStreamClock('NIGHTUSDT',t)).toBe(now);
    expect(instantStreamClock('NIGHTUSDT',now+1)).toBeUndefined();
    vi.setSystemTime(now+5100);
    expect(instantStreamClock('NIGHTUSDT',t)).toBeUndefined();
  } finally { stop(); vi.useRealTimers(); vi.unstubAllGlobals(); }
});

it('accepts only a fresh final kline and retains its exact price strings',()=>{
 const t=600000,E=t+60000,s='SEIUSDT';
 vi.useFakeTimers({now:E});
 let socket:any;
 vi.stubGlobal('WebSocket',class{constructor(){socket=this}close(){}});
 const stop=watchInstantMinuteStreams([s],()=>{});
 const send=(x:boolean,h='4.00')=>socket.onmessage({data:JSON.stringify({data:{e:'kline',s,E,k:{
  s,t,T:E-1,i:'1m',o:'3.00',c:'3.50',l:'2.50',h,n:2,v:'10',q:'30',V:'1',Q:'3',x}}})});
 try {
  send(false);send(true,'0.1');expect(closedMinute(s,E)).toBeUndefined();
  send(true);expect(closedMinute(s,t)).toBeUndefined();
  expect(closedMinute(s,E)).toMatchObject({openTime:t,close:3.5,DBL5_prices:{high:'4.00'},takerBuyQuoteVolume:3});
  expect(closedMinute('OTHERUSDT',E)).toBeUndefined();
 } finally {stop();vi.useRealTimers();vi.unstubAllGlobals()}
 expect(closedMinute(s,E)).toBeUndefined();
});

it('shares a symbol across books and does not stop a live reader with a paper reader',()=>{
 const sockets:any[]=[];
 vi.stubGlobal('WebSocket',class {constructor(){sockets.push(this)} close=vi.fn()});
 const live=vi.fn(), paper=vi.fn(),s='AAAUSDT';
 const endPaper=watchInstantMinuteStreams([s],paper),endLive=watchInstantMinuteStreams([s],live);
 try{
   expect(sockets).toHaveLength(1);
   endPaper();
   expect(sockets[0].close).not.toHaveBeenCalled();
   sockets[0].onmessage({data:JSON.stringify({data:{e:'kline',s,k:{s,i:'1m',t:60000,T:119999,n:1,o:'5'}}})});
   expect(live).toHaveBeenCalledOnce();
   expect(paper).not.toHaveBeenCalled();
 }finally{endPaper();endLive();vi.unstubAllGlobals()}
 expect(sockets[0].close).toHaveBeenCalledOnce();
});
