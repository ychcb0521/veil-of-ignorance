import {expect,it} from 'vitest';
import {createRazorCheck} from '../razorCheck';
import {flowPlan,FLOW_STEP} from '../turingFlow';
import {CandidateHistory} from '../captureFlowCheck';
import type {RazorGate} from '../razorLimits';
import type {FishReconstructionLoader} from '../reconstruction';

const cut=Date.UTC(2026,9,19,3),step=FLOW_STEP;
const market={base:'AAA',symbol:'AAAUSDT',instrument:'AAAUSDT',multiplier:1};
function sample(offset=0, end=cut) {
  return Array.from({length:288},(_,j)=>{
    const i=j+offset;
    const close=100+(i%17)*.21+Math.sin(i*.63),volume=120+i%11;
    const quoteVolume=volume*(close+Math.cos(i)*.13);
    return {openTime:end-(288-j)*step,open:close,close,high:close+1,low:close-1,volume,
      quoteVolume,takerBuyVolume:null,takerBuyQuoteVolume:quoteVolume*(.4+.2*Math.sin(i*.29))};
  });
}

const check=(gates:RazorGate[],load:FishReconstructionLoader=async()=>sample(),key='k',history?:CandidateHistory)=>{
  const plan=flowPlan();
  return createRazorCheck({...plan,algorithmKey:key,settings:{...plan.settings,razor:{id:key,name:key,rules:[],fingerprint:'fixture',gates}}},
    load,new AbortController().signal,history)!;
};
it('短窗、联合和 CTBA 逐条按原条件判断，不联动其他规则',async()=>{
  for(const [kind,expected] of [['short',true],['joint',false],['ctba',false]] as const){
    const reason=await check([{kind,enabled:true}])('binance',market,cut,cut,cut);
    expect(!!reason).toBe(expected);
  }
  expect(await check([{kind:'joint',enabled:true}],async()=>sample(6))('binance',market,cut,cut,cut)).toContain('联合');
});
it('成交额检查两端，不把起点后的放量算到起点前',async()=>{
  const load:FishReconstructionLoader=async(_,from,to)=>sample(0,to).filter(b=>b.openTime>=from).map(b=>({...b,quoteVolume:to===cut?100:10}));
  const test=check([{kind:'turnover',enabled:true,window:1,limit:{mode:'outside',lower:1200,upper:1200}}],load);
  expect(await test('binance',market,cut,cut,cut)).toBeUndefined();
  expect(await test('binance',market,cut,cut-step,cut)).toContain('120 USDT');
});
it('按每根插针的 ATR 倍数判断，包含上下端点',async()=>{
  const load:FishReconstructionLoader=async(_,from,to)=>sample(0,to).filter(b=>b.openTime>=from).map(b=>({...b,open:100,close:100,high:101,low:b.openTime===cut-step?94:99}));
  const test=check([{kind:'wick',enabled:true,window:1,limit:{mode:'inside',lower:3,upper:3}}],load);
  expect(await test('binance',market,cut,cut,cut)).toContain('向下插针');
});
it('市场拥挤度历史只在同一路内跨轮累积，排除同刻和自身',async()=>{
  const history=new CandidateHistory();
  const route=(key:string)=>check([{kind:'crowd',enabled:true,window:15,limit:{mode:'>=',lower:1}}],undefined,key,history);
  const b={...market,base:'BBB',symbol:'BBBUSDT'};
  expect(await route('a')('binance',market,cut,cut,cut)).toBeUndefined();
  expect(await route('a')('binance',b,cut,cut,cut)).toBeUndefined();
  expect(await route('b')('binance',b,cut+step,cut+step,cut+step)).toBeUndefined();
  expect(await route('a')('binance',b,cut+step,cut+step,cut+step)).toContain('拥挤度');
});
