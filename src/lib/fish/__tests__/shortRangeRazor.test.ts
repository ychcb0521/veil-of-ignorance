import {it, expect, vi} from 'vitest';
import {createRazorCheck} from '../razorCheck';
import {flowPlan} from '../turingFlow';
import {makeRazors} from '../captureRazors';
import {newGate,parseGate,gateDraft} from '@/components/FishRazorRows';
import {validateGate,type RazorGate} from '../razorLimits';

const cut=Date.UTC(2026,11,24), step=300000;
const amplitude=parseGate(newGate('amplitude-ratio-15m-v1'));
const position=parseGate(newGate('price-position-30m-v1'));
function bars(width:number,close:number){
  return Array.from({length:6},(_,i)=>({
    openTime:cut+(i-6)*step,open:100,close:i===5?close:100,low:100,high:i<3?200:100+width,
    volume:1,takerBuyVolume:null
  }));
}
function run(gates:RazorGate[],data=bars(45,103)){
  const p=flowPlan(),load=vi.fn(async()=>data);
  const plan=makeRazors([{id:'0',name:'方案 0',rules:[],gates}],{}).plans[0];
  const check=createRazorCheck({...p,settings:{...p.settings,razor:{...plan,fingerprint:'x'}}},load,new AbortController().signal);
  return {load,result:check?.('binance',{symbol:'ABCUSDT',market:'perp',base:'ABC'} as never,cut+step*4,cut+5000,cut)};
}
it('两项独立保存，等于阈值放行，共用信号前六根收盘线', async()=>{
  for(const g of [amplitude,position])expect(parseGate(gateDraft(g))).toEqual(g);
  const {load,result}=run([amplitude,position]);
  expect(await result).toBeUndefined();
  expect(load).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledWith(expect.anything(),cut-step*6,cut,expect.objectContaining({step}),expect.anything());
  expect(await run([amplitude,position],bars(44,104)).result).toContain('短期振幅');
  expect(await run([amplitude,position],bars(60,102)).result).toContain('短期价格');
  expect(run([{...position,enabled:false}]).load).not.toHaveBeenCalled();
  expect(()=>validateGate({...position,limit:{mode:'<',lower:101}} as RazorGate)).toThrow();
});
it('横盘无定义时放行，断档报错',async()=>{
  expect(await run([amplitude,position],bars(0,100).map(b=>({...b,high:100}))).result).toBeUndefined();
  await expect(run([position],bars(45,101).slice(1)).result).rejects.toThrow();
});
