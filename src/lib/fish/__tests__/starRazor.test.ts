import {expect,it,vi} from 'vitest';
import {createRazorCheck} from '../razorCheck';
import {flowPlan} from '../turingFlow';
import type {FishReconstructionLoader} from '../reconstruction';
import type {CaptureWindow} from '../captureExclusionCheck';
import {type RazorGate, type StarGateKind, validateGate, gateNames} from '../razorLimits';
import {makeRazors,validateRazors} from '../captureRazors';

const minute=60000, cut=Date.UTC(2026,3,15,14,32),hit=cut+23456,anchor=cut+10*minute;
const market={base:'ORDI',symbol:'ORDIUSDT',instrument:'ORDIUSDT',multiplier:1};
const mdd='day-mdd-1m-v1',gap='day-gap-1m-v1',rise='day-rise-1m-v1',vol='day-vol-1m-v1';
const gate=(kind:StarGateKind,lower:number,enabled=true):RazorGate=>({kind,enabled,limit:{mode:'>',lower}});
function candles(price=100) {
  return Array.from({length:1440},(_,i)=>({
    openTime:cut-(1440-i)*minute,open:price,close:price,low:price,high:price,volume:1,takerBuyVolume:null,
  }));
}
function run(gates:RazorGate[],load:FishReconstructionLoader,window?:CaptureWindow) {
  const plan=flowPlan();
  const check=createRazorCheck({...plan,settings:{...plan.settings,razor:{id:'star',name:'星标',rules:[],fingerprint:'test',gates}}},
    load,new AbortController().signal);
  return check?.('binance',market,anchor,hit,anchor,window);
}

it('按主信号末根已收盘分钟线取一次 1440 根，严格大于，不能使用扫描时刻',async()=>{
  const bars=candles();
  bars[0].low=bars[0].close=88;
  bars[1439].low=bars[1439].close=95;
  const load=vi.fn<FishReconstructionLoader>(async()=>bars);
  const gates=[gate(mdd,12),gate(gap,5),gate(rise,40,false),gate(vol,20,false)];
  expect(await run(gates,load)).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
  const [row,from,to,plan]=load.mock.calls[0];
  expect(row.timeMs).toBe(hit);
  expect([from,to]).toEqual([cut-1440*minute,cut]);
  expect(plan).toMatchObject({N:1440,step:minute,def:{interval:'1m'},usesTaker:false,compiled:{usesAmounts:false,usesBtc:false}});
  bars[0].low=bars[0].close=87.999999;
  expect(await run(gates,load)).toContain('最大回撤');
  bars[0].low=bars[0].close=88;
  bars[1439].low=bars[1439].close=94.999999;
  expect(await run(gates,load)).toContain('最高价');
});
it('回撤更新峰值仅用首开与分钟收盘，距高按整段最高价和末收',async()=>{
  const bars=candles();
  bars[2].high=140;
  bars[3].low=5;
  bars[6].high=bars[6].close=110;
  expect(await run([gate(mdd,12)],async()=>bars)).toBeUndefined();
  expect(await run([gate(gap,5)],async()=>bars)).toContain('最高价');
  bars[7].low=bars[7].close=96;
  expect(await run([gate(mdd,12)],async()=>bars)).toContain('最大回撤');
});
it('复用本角色证据取到的同一时间窗口，并拒绝读取时点不同或缺根的缓存',async()=>{
  const bars=candles();
  bars[1439].low=bars[1439].close=91;
  const window={step:minute,cut,count:1440,bars:Promise.resolve(bars)};
  const load=vi.fn<FishReconstructionLoader>(async()=>candles());
  expect(await run([gate(gap,5)],load,window)).toContain('最高价');
  expect(load).not.toHaveBeenCalled();
  expect(await run([gate(gap,5)],load,{...window,cut:anchor})).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
  await expect(run([gate(gap,5)],load,{...window,bars:bars.slice(1)})).rejects.toThrow();
});
it('微小币价的等值边界不因浮点误差拦截，明确高于边界才触发',async()=>{
  const bars=candles(.0001);
  bars[5].low=bars[5].close=.000088;
  bars[1439].low=bars[1439].close=.000095;
  expect(await run([gate(mdd,12),gate(gap,5)],async()=>bars)).toBeUndefined();
  expect(await run([gate(mdd,11.99999999)],async()=>bars)).toContain('最大回撤');
  expect(await run([gate(gap,4.99999999)],async()=>bars)).toContain('最高价');
});
it('24h涨幅取首开到末收，波动率用首开接每第五根收盘算288段对数收益',async()=>{
  const bars=candles();
  bars[10].high=bars[10].close=180;
  bars[1439].high=bars[1439].close=140;
  expect(await run([gate(rise,40)],async()=>bars)).toBeUndefined();
  expect(await run([gate(rise,39.99)],async()=>bars)).toContain('涨幅');
  const sigma=Math.log(1.4)*100;
  expect(await run([gate(vol,sigma+.00001)],async()=>bars)).toBeUndefined();
  expect(await run([gate(vol,sigma-.00001)],async()=>bars)).toContain('波动率');
  bars[4].high=bars[4].close=120;
  const multi=100*Math.hypot(Math.log(1.2),Math.log(1/1.2),Math.log(1.4));
  expect(await run([gate(vol,multi+.00001)],async()=>bars)).toBeUndefined();
  expect(await run([gate(vol,multi-.00001)],async()=>bars)).toContain('波动率');
});
it('不完整、有缺口、越界或有无效价格的分钟数据不能放行',async()=>{
  const bars=candles();
  for(const invalid of [bars.slice(1),bars.slice(0,-1),bars.map((v,i)=>i===6?bars[5]:v),
     [...bars,bars[0]],bars.map(v=>({...v,openTime:v.openTime+minute})),
     bars.map((v,i)=>i===12?{...v,high:NaN}:v),bars.map((v,i)=>i===3?{...v,close:0}:v)]){
    await expect(run([gate(mdd,12)],async()=>invalid)).rejects.toThrow();
  }
});
it('两项可独立关闭，全部停用不取数。冻结后不接受意外窗口、无效门槛或变更',async()=>{
  const gates=[gate(mdd,12,false),gate(gap,5,false),gate(rise,40,false),gate(vol,20,false)];
  const load=vi.fn<FishReconstructionLoader>(async()=>candles());
  expect(await run(gates,load)).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  const saved=makeRazors([{id:'r',name:'星标',rules:[],gates}],{});
  const copy=JSON.parse(JSON.stringify(saved));
  expect(validateRazors(copy)).toEqual(saved);
  copy.plans[0].gates[0].limit.lower=10;
  expect(()=>validateRazors(copy)).toThrow(/指纹/);
  expect(()=>validateGate({...gates[0],window:3} as RazorGate)).toThrow();
  expect(()=>validateGate(gate(gap,Infinity,false))).toThrow();
  expect(()=>validateGate(gate(mdd,-2))).toThrow();
});

const drawdown=(window:number,lower=3,enabled=true):RazorGate=>({
  kind:'window-mdd-1m-v1',window,enabled,limit:{mode:'>',lower},
});
it.each([1,3,6,12,24])('按信号时点只请求 %i 小时所需的已收盘分钟线，首开计入、影线不计入',async hours=>{
  const bars=candles().slice(-hours*60);
  bars[0].close=bars[0].low=97;
  bars[1].high=200;bars[1].low=10;
  const load=vi.fn<FishReconstructionLoader>(async()=>bars);
  const g=drawdown(hours);
  expect(()=>validateGate(g)).not.toThrow();
  expect(await run([g],load)).toBeUndefined();
  const [row,from,to,plan]=load.mock.calls[0];
  expect([row.timeMs,from,to]).toEqual([hit,cut-hours*60*minute,cut]);
  expect(plan).toMatchObject({N:hours*60,step:minute,def:{interval:'1m'}});
  bars[0].close=bars[0].low=96.999999;
  expect(await run([g],load)).toContain(hours+' 小时最大回撤');
});
it('多条回撤只取最长的已启用窗口一次，独立重置较短窗口首峰',async()=>{
  const bars=candles().slice(-360);
  bars[179].close=bars[179].high=120;
  const load=vi.fn<FishReconstructionLoader>(async()=>bars);
  const gates=[drawdown(3), drawdown(1), drawdown(6), drawdown(24,1,false)];
  expect(await run(gates,load)).toContain('6 小时最大回撤');
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][3].N).toBe(360);
  const day=candles();
  day[1].low=day[1].close=80;
  expect(await run([drawdown(3),gate(mdd,12)],async()=>day)).toContain('24 小时最大回撤');
  expect(await run([gate(mdd,12),drawdown(3)],async()=>day)).toContain('24 小时最大回撤');
});
it('回撤复用量比的同刻长窗口，拒绝截取不同时间、缺根或无效价格',async()=>{
  const bars=candles();
  bars[1259].high=bars[1259].close=130;
  bars[1439].low=bars[1439].close=96;
  const load=vi.fn<FishReconstructionLoader>(async()=>candles().slice(-180));
  const window={step:minute,cut,count:1440,bars:Promise.resolve(bars)};
  const g=drawdown(3);
  expect(await run([g],load,window)).toContain('3 小时最大回撤 · 4%');
  expect(load).not.toHaveBeenCalled();
  expect(await run([g],load,{...window,cut:anchor})).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
  const short=bars.slice(-180);
  for(const broken of [short.slice(1),short.slice(0,-1),[...short,short[0]],
     short.map((b,i)=>i===12?short[11]:b),short.map((b,i)=>i===12?{...b,high:NaN}:b)]){
    await expect(run([g],async()=>broken)).rejects.toThrow();
  }
});
it('独立版本保护小时选择与门槛，旧版24小时回撤仍然没有窗口字段',()=>{
  expect(gateNames).not.toContain('window-mdd-1m-v1');
  expect(gateNames).toContain(mdd);
  for(const h of [0,2,4,24.5,NaN,Infinity,undefined,'3']){
    expect(()=>validateGate(drawdown(h as number,3,false))).toThrow(/回撤/);
  }
  for(const threshold of [-1,NaN])expect(()=>validateGate(drawdown(3,threshold))).toThrow();
  const saved=makeRazors([{id:'fixed',name:'原',rules:[],gates:[gate(mdd,12)]},
    {id:'window',name:'短',rules:[],gates:[drawdown(3)]}],{});
  const copy=JSON.parse(JSON.stringify(saved));
  expect(validateRazors(copy)).toEqual(saved);
  expect(copy.plans[0].gates[0]).not.toHaveProperty('window');
  copy.plans[1].gates[0].window=6;
  expect(()=>validateRazors(copy)).toThrow(/指纹/);
});
