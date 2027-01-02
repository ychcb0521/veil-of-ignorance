import {expect,it} from 'vitest';
import {additionNet55Reader,additionNet55Reason} from '../paperDoubleVeto';
import {gapIdentity,a5Gap} from '../paperGap';
import type {TradeSignal} from '../../signalLibrary';

it('严格小于55%，不对缺值或刚好55%放行',()=>{
 for(const n of [null,undefined,NaN,Infinity,55,100])expect(additionNet55Reason(n)).toBeTruthy();
 for(const n of [0,54.999999])expect(additionNet55Reason(n)).toBeUndefined();
 expect(()=>gapIdentity({...a5Gap(),additionNet55:'addition-net-dd55-v1'})).toThrow();
});

it('同币闭合5m，建仓前历史照常参与，缺口与非正峰否决，忽略未收线',async()=>{
 const step=300000,cut=step*1000000;
 let gap=false,reverse=0,live=1;
 const reader=additionNet55Reader({symbol:'TESTUSDT'} as TradeSignal,async(row,from,to,plan)=>{
  expect(row.symbol).toBe('TESTUSDT');
  expect(to).toBe(cut);expect(plan.step).toBe(step);
  const size=(to-from)/step;
  return Array.from({length:size+1},(_,i)=>{
   const close=i===size?live:10000+i-2*Math.max(0,i-size+reverse);
   return {openTime:from+i*step,open:close,close,high:close+1,low:close-1,volume:100+i,takerBuyVolume:null};
  }).filter((_,i)=>!gap||i!==size-180);
 },new AbortController().signal);
 expect(await reader(cut)).toBeUndefined();
 live=100000;
 expect(await reader(cut+step-1)).toBeUndefined();
 gap=true;
 expect(await reader(cut)).toContain('缺读数');
 gap=false;reverse=120;
 expect(await reader(cut)).toContain('≥ 55%');
 reverse=3000;
 expect(await reader(cut)).toContain('峰值非正');
});
