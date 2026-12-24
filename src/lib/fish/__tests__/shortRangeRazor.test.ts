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
it('连续两次收低即可剔除，不要求接近区间底部，平价或反弹中断',async()=>{
  const gate=parseGate(newGate('falling-streak-5m-v1'));
  expect(parseGate(gateDraft(gate))).toEqual(gate);
  const data=bars(80,160);
  data[3].close=170;
  data[4].close=165;
  expect(await run([position],data).result).toBeUndefined();
  expect(await run([gate],data).result).toContain('连续下跌');
  const three=parseGate({...gateDraft(gate),lower:'3'});
  expect(await run([three],data).result).toBeUndefined();
  data[2].close=175;
  expect(await run([three],data).result).toContain('连续下跌');
  for(const close of [165,166]) {
    data[5].close=close;
    expect(await run([gate],data).result).toBeUndefined();
  }
  data[3].close=165;
  data[5].close=102;
  expect(await run([gate],data).result).toBeUndefined();
  expect(await run([position],data).result).toContain('短期价格');
  expect(run([{...gate,enabled:false}]).load).not.toHaveBeenCalled();
  for(const lower of ['1','2.5','6'])expect(()=>validateGate(parseGate({...gateDraft(gate),lower}))).toThrow();
});
it('横盘无定义时放行，断档报错',async()=>{
  expect(await run([amplitude,position],bars(0,100).map(b=>({...b,high:100}))).result).toBeUndefined();
  await expect(run([position],bars(45,101).slice(1)).result).rejects.toThrow();
});

it('上三分之一含边界且连续收低才剔除，旧条件不限制位置',async()=>{
  const gate=parseGate(newGate('upper-third-streak-5m-v1'));
  expect(parseGate(gateDraft(gate))).toEqual(gate);
  const data=bars(85,160);
  for(const b of data.slice(0,3))b.high=190;
  data[3].close=180;
  data[4].close=175;
  expect(await run([gate],data).result).toContain('上 1/3');
  data[5].close=159.99;
  expect(await run([gate],data).result).toBeUndefined();
  expect(await run([parseGate(newGate('falling-streak-5m-v1'))],data).result).toBeTruthy();
  data[5].close=170;
  expect(await run([gate],data).result).toBeTruthy();
  expect(await run([parseGate({...gateDraft(gate),lower:'3'})],data).result).toBeUndefined();
  data[4].close=170;
  expect(await run([gate],data).result).toBeUndefined();
  data[4].close=165;
  expect(await run([gate],data).result).toBeUndefined();
});

it('150分钟只扩展高低区间，保留30分钟版、短窗振幅与连续收低次数',async()=>{
  const gate=parseGate(newGate('upper-third-streak-150m-v1'));
  expect(parseGate(gateDraft(gate))).toEqual(gate);
  const old=parseGate(newGate('upper-third-streak-5m-v1'));
  const last=bars(90,160);
  for(const b of last)b.high=190;
  last[3].close=180;
  last[4].close=170;
  const data=[...Array.from({length:24},(_,i)=>({...last[0],openTime:cut+(i-30)*step})),...last];
  data[0].high=250;
  expect(await run([old],last).result).toBeTruthy();
  const {load,result}=run([amplitude,gate],data);
  expect(await result).toBeUndefined();
  expect(load).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledWith(expect.anything(),cut-30*step,cut,expect.objectContaining({step}),expect.anything());
  data[0].high=190;
  expect(await run([gate],data).result).toContain('150 分钟');
  last[5].close=159;
  expect(await run([gate],data).result).toBeUndefined();
  data[0].low=97;
  expect(await run([gate],data).result).toBeTruthy();
  last[4].close=159;
  expect(await run([gate],data).result).toBeUndefined();
  await expect(run([gate],data.slice(1)).result).rejects.toThrow();
});
