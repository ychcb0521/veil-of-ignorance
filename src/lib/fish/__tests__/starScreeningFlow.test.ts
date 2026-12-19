import {expect, it} from 'vitest';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {FishScanner} from '@/lib/fishScanner';
import type {TradeSignal} from '@/lib/signalLibrary';
import type {FishCard} from '@/components/FishAlgorithmCard';
import type {FishDataAdapter} from '@/lib/fish/adapters';
import {makeRazors} from '../captureRazors';
import {buildFishScanSettings} from '../scanPlan';
import {intervalMs} from '../../deepRsa/marketData';

const anchor=Date.UTC(2026,3,15,15), hit=anchor-600000;
const price={...CBI2_DEF,id:'close',formula:'P = C\nC',scale:1};
const state={...price,id:'state',formula:'state = Q / 100\nstate'};
const card=(id:string,featureId:string,threshold:string,enabled=true):FishCard=>({
  id,featureId,role:'r',enabled,pref:{direction:'>',threshold,statistic:featureId==='state'?'state':'结果',constraints:[]}
});
const ratio=card('v','star-volume-1h-1m-v1','1');

async function run({dip=0,top=100,s=61,volume=2,noEvidence=false,missing=false,mddHours=0}={}){
  const res=buildFishScanSettings({
    selection:{exchanges:['binance'],includeDuplicates:true},combination:'and',time:'',defs:[price,state],
    cards:[card('p','close','100'),card('q','close','102')],roles:[{id:'r',name:'甲',combination:'ordered',razorId:'a',
      ...(!noEvidence?{evidence:{mode:'and' as const,cards:[card('s','state','0.60'),ratio,card('off','star-rise-6h-1m-v1','0',false)]}}:{})}],
    lookbackHours:1,turnoverFloors:[],downwardWick:{enabled:false,hours:24,atrMultiple:3},
    razors:makeRazors([{id:'a',name:'星标筛选 A',rules:[],gates:mddHours?[
      {kind:'window-mdd-1m-v1',enabled:true,window:mddHours,limit:{mode:'>',lower:3}},
    ]:[
      {kind:'day-mdd-1m-v1',enabled:true,limit:{mode:'>',lower:12}},
      {kind:'day-gap-1m-v1',enabled:true,limit:{mode:'>',lower:5}},
    ]}],{})
  });
  if(!res.settings) throw Error(res.error);
  const windows:number[][]=[];
  const market={symbol:'ONEUSDT',base:'ONE',instrument:'ONEUSDT',multiplier:1};
  const adapter:FishDataAdapter={exchange:'binance',btc:()=>market,list:async()=>[market],taker:async(_m,x)=>x,
    candles:async(_m,cut,_signal,q)=>{
      const step=intervalMs(q.interval),one=step===60000;
      if(one)windows.push([cut,q.count]);
      return Array.from({length:q.count},(_,i)=>{
        const end=cut-(q.count-1-i)*step;
        const close=one?(end===hit-60000?100-dip:i===q.count-1&&!mddHours?95:100):end<hit-300000?99:end<hit?101:103;
        return {openTime:end-step,open:close,high:one?Math.max(close,top):close,low:close,close,volume:1,
          quoteVolume:one?(end>hit-3600000?volume:1):s,takerBuyVolume:null,takerBuyQuoteVolume:0};
      }).slice(missing&&one?1:0);
    }};
  const scanner=new FishScanner(async()=>new Response(JSON.stringify({serverTime:anchor+60000})),undefined,undefined,{binance:adapter});
  const found:TradeSignal[]=[];
  const result=await scanner.scan({...res.settings,anchorMs:anchor,signal:new AbortController().signal,onProgress:()=>{},onSignal:x=>found.push(x)});
  expect(result.status).toBe('complete');
  return {windows,times:found.map(r=>r.timeMs)};
}
it('最后一步当刻已满足的两条证据通过，量比与两把剃刀共用同一窗口，恰好 12% 和 5% 均不排除',async()=>{
  expect(await run({dip:12})).toEqual({windows:[[hit,1440]],times:[hit]});
});
it('任一证据恰好等于门槛、行情不足或任一剃刀超限均不入选',async()=>{
  for(const opt of [{s:60},{volume:1},{dip:12.01},{top:100.01},{missing:true}])expect((await run(opt)).times).toEqual([]);
});
it('只开星标剃刀也按补齐时刻检查一次，不能用第一步的时刻',async()=>{
  expect(await run({noEvidence:true})).toEqual({windows:[[hit,1440]],times:[hit]});
  expect((await run({noEvidence:true,dip:13})).times).toEqual([]);
});
it('分钟量比不能移到主卡上产生独立信号',()=>{
  const cfg=buildFishScanSettings({cards:[ratio],selection:{exchanges:['binance'],includeDuplicates:true},time:'',lookbackHours:1,
    combination:'or',defs:[{...price,id:ratio.featureId}]});
  expect(cfg.error).toContain('趋势证据');
});

it('角色补齐后单查 3 小时回撤，开启量比时复用长窗口，超限或缺行情不放行',async()=>{
  for(const noEvidence of [true,false]){
    const opt={mddHours:3,noEvidence};
    expect(await run({...opt,dip:3})).toEqual({windows:[[hit,noEvidence?180:1440]],times:[hit]});
    expect((await run({...opt,dip:3.01})).times).toEqual([]);
    expect((await run({...opt,missing:true})).times).toEqual([]);
  }
});
