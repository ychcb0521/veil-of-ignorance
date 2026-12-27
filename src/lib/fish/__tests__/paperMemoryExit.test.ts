import {expect,it} from 'vitest';
import {memorySide, memoryNet, firstMemoryExit, closedMemory} from '../paperMemoryExit';
import {instantCostModel} from '../instantCosts';
import {paperFollowId} from '../paperLiveConsistency';
import {paperRecord} from '../paperRecoveryPolicy';

it('strict signs and thresholds, zero excluded',()=>{
 expect([-1,-1.001,-10,-10.001,-11].map((v,i)=>memorySide(v,[-1,-1,1,1,0][i]))).toEqual([undefined,'净亏',undefined,'净盈',undefined]);
});
it('charges entry, reduction, addition and closing fees and excludes boundary fills and funding',()=>{
 const net=memoryNet({entryAt:1,entryPrice:10,notional:100,costs:instantCostModel({makerRate:.001,takerRate:.002}),
   additions:[{at:4,quantity:2,price:12,notional:24},{at:10,quantity:100,price:99,notional:9900}],mirror:{at:2,price:11,fraction:.5},
   funding:{through:10,events:[{at:5,markPrice:10,rate:.01},{at:10,markPrice:20,rate:.1}]}} as never,10,12);
 expect(net).toBeCloseTo(55+84-124-.002*(124+84)-.055-.7,10);
});
it('first valid close wins before additions, original exit wins ties',()=>{
 const a=[{at:5,value:-2,close:10},{at:10,value:-11,close:11}];
 expect(firstMemoryExit(a,5,10,10,()=>1)).toBeUndefined();
 expect(firstMemoryExit(a,5,10,11,()=>1)?.at).toBe(10);
 expect(firstMemoryExit(a,4,10,11,()=>-1)?.at).toBe(5);
});
it('future and unfinished candles cannot change a closed value',()=>{
 const bars=Array.from({length:181},(_,i)=>({openTime:i*300000,open:300-i,high:302-i,low:298-i,close:300-i,volume:100+i,takerBuyVolume:null}));
 const cut=180*300000;
 const x=closedMemory(bars,cut);
 expect(x.at(-1)?.at).toBe(cut);
 bars[180].close=1e9;
 expect(closedMemory(bars,cut)).toEqual(x);
});
it('v3 child cannot address the parent paper-follow ledger',()=>{
 const r=paperRecord({id:'parent',sample:{source:{}}} as never,{} as never);
 expect(r.sample.source.seatBooks).toEqual(['paper']);
 expect(paperFollowId(r.id)).not.toBe(paperFollowId('parent'));
});
