import {it,expect,vi} from 'vitest';
import {paperMinuteExit,findQualityIntrabarExit} from '../qualityIntrabar';
import {a5Gap,gapIdentity} from '../paperGap';
const bar={openTime:1800000000000,open:100,high:100,low:85,close:90};
it('严格超过阈值，单分钟重置，不假定高低先后',()=>{
 expect(paperMinuteExit(bar,15)).toBeUndefined();
 expect(paperMinuteExit({...bar,low:84,close:100},15)).toMatchObject({fillPrice:85});
 expect(paperMinuteExit({...bar,high:120,low:90,close:99},15)?.fillPrice).toBeCloseTo(102);
 expect(paperMinuteExit({...bar,high:120,low:90,close:105},15)).toBeUndefined();
 expect(paperMinuteExit(bar,10)?.fillPrice).toBe(90);
 expect(()=>gapIdentity({...a5Gap(),minuteExitPct:100})).toThrow();
});
it('模拟开仓分钟触发，关闭或交易所持仓不触发',async()=>{
 const entry=bar.openTime,minute={...bar,low:84,volume:10,quoteVolume:1000,takerBuyVolume:null};
 for(const [pct,live,hit] of [[15,false,true],[undefined,false,false],[15,true,false]] as const){
  const r=await findQualityIntrabarExit({entry,since:entry,end:entry+60000,scale:1,resumed:false,signal:new AbortController().signal,
   row:{symbol:'ABCUSDT'},plan:{step:60000,compiled:{}},load:async()=>[minute],
   holding:{entry:100,peak:100,minimum:100,dynamic:0},paperMinuteExitPct:pct,actualMirrorFillOnly:live} as Parameters<typeof findQualityIntrabarExit>[0]);
  expect(r.trigger?.fillPrice).toBe(hit?85:undefined);
 }
});
it('同一分钟更高的静态止损优先于急跌全平',async()=>{
 const minute={openTime:1781498520000,open:.12507,high:.12536,low:.10349,close:.10888,volume:10,quoteVolume:1000,takerBuyVolume:null};
 const r=await findQualityIntrabarExit({entry:minute.openTime-60000,since:minute.openTime,end:minute.openTime+60000,scale:1,resumed:true,signal:new AbortController().signal,
  row:{symbol:'RIFUSDT'},plan:{step:60000,compiled:{}},load:async()=>[minute],
  holding:{entry:.12658,peak:.12658,minimum:.12507,dynamic:0},paperMinuteExitPct:15,
  vetoes:[{id:'static',label:'静态止损',enabled:true,kind:'static-drawdown',direction:'>=',threshold:5}]} as Parameters<typeof findQualityIntrabarExit>[0]);
 expect(r.trigger?.fillPrice).toBeCloseTo(.120251,9);
});

it('实盘急跌只看入场后数据，区分自定义、滚动和关闭',async()=>{
 const entry=1700000040000;
 const minute={...bar,openTime:entry,volume:10,quoteVolume:1000,takerBuyVolume:null};
 const run=async(pct?:number,delay=0)=>findQualityIntrabarExit({entry,since:entry,end:entry+60000,scale:1,resumed:false,signal:new AbortController().signal,
   row:{symbol:'ABCUSDT'},plan:{step:60000,compiled:{}},load:async()=>[minute],
   holding:{entry:100,peak:100,minimum:100,dynamic:0},actualMirrorFillOnly:true,liveDrop:pct?{entry:entry+delay,pct}:undefined} as Parameters<typeof findQualityIntrabarExit>[0]);
 const request=vi.fn(async()=>Response.json([{T:entry+1,a:1,p:100},{T:entry+2,a:2,p:85}]));
 vi.stubGlobal('fetch',request);
 try{
  expect((await run()).trigger).toBeUndefined();
  expect((await run(10,1)).trigger).toBeUndefined();
  expect((await run(10)).trigger?.cause?.id).toBe('live-minute-exit-v1');
  expect(request).not.toHaveBeenCalled();
  expect((await run(15)).trigger?.cause?.id).toBe('live-roll60-14-v1');
  expect(request).toHaveBeenCalledTimes(1);
 }finally{vi.unstubAllGlobals();}
});
