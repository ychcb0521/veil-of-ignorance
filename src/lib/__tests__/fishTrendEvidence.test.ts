import {it,expect,vi} from 'vitest';
import {FishScanner, combineFishRound, selectFishRound, type FishCombinationRound} from '@/lib/fishScanner';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {intervalMs} from '@/lib/deepRsa/marketData';
import type {FishDataAdapter} from '@/lib/fish/adapters';
import {makeRazors} from '@/lib/fish/captureRazors';
import {buildFishScanSettings} from '@/lib/fish/scanPlan';
import type {FishCard} from '@/components/FishAlgorithmCard';
import type {FishSniffRole, FishTrendEvidence} from '@/lib/fish/sniffRoles';
import type {TradeSignal} from '@/lib/signalLibrary';

const step=300000, cut=Date.UTC(2026,9,19,3), at=cut-2*step;
const price={...CBI2_DEF,id:'price',short:'P',formula:'P = C\nC',scale:1,unit:''};
const volume={...price,id:'evidence-volume',short:'V',formula:'vol = Q\nQ'};
const state={...price,id:'state',formula:'state = Q / 100\nstate'};
const card=(id:string,featureId:string,threshold:string,role='a',enabled=true):FishCard=>({
 id,featureId,role,enabled,pref:{direction:'>',threshold,statistic:featureId==='state'?'state':'结果',constraints:[]}
});
const main=card('p','price','100');
const v=(n:number)=>card('v'+n,volume.id,String(n));
const role=(cards:FishCard[],mode:FishTrendEvidence['mode']='or',minimum?:number,id='a'):FishSniffRole=>({
 id,name:id,combination:'and',evidence:{mode,minimum,cards}
});
const settings=(roles:FishSniffRole[],cards=[main],roleJoin?:'and')=>buildFishScanSettings({
 roles,cards,roleJoin,...(roles.some(r=>r.razorId)?{razors:makeRazors([
   {id:'turn',name:'成交额',rules:[],gates:[{kind:'turnover',enabled:true,window:1,limit:{mode:'<',lower:1}}]},
   {id:'block',name:'排除',rules:[],gates:[{kind:'blacklist',enabled:true,bases:['AAA']}]}
 ],{})}:{}),defs:[price,volume,state],combination:'and',selection:{exchanges:['binance'],includeDuplicates:true},time:'',
 lookbackHours:1,turnoverFloors:[],downwardWick:{enabled:false,hours:12,atrMultiple:2}
});
async function scan(roles:FishSniffRole[],vol:(t:number)=>number,cards=[main],roleJoin?:'and'){
 const {settings:cfg,error}=settings(roles,cards,roleJoin);
 if(!cfg)throw Error(error);
 const market={symbol:'AAAUSDT',instrument:'AAAUSDT',base:'AAA',multiplier:1};
 const adapter:FishDataAdapter={exchange:'binance',btc:()=>market,list:async()=>[market],taker:async(_m,x)=>x,
  candles:async(_m,c,_s,q)=>Array.from({length:q.count},(_,i)=>{
   const dt=intervalMs(q.interval),t=c-(q.count-i-1)*dt,close=dt===3*step&&t===cut-3*step?101:t<at?99:t<at+step?101:103;
   return {openTime:t-dt,open:close,close,high:close+1,low:close-1,volume:vol(t),quoteVolume:vol(t),takerBuyQuoteVolume:1,takerBuyVolume:null};
  })};
 const clock=vi.fn(async()=>new Response(JSON.stringify({serverTime:cut+600000}))) as unknown as typeof fetch;
 const scanner=new FishScanner(clock,undefined,undefined,{binance:adapter});
 const signals:TradeSignal[]=[];let round:FishCombinationRound|undefined;
 const summary=await scanner.scan({...cfg,anchorMs:cut,signal:new AbortController().signal,onProgress:()=>{},onRound:r=>round=r,onSignal:s=>signals.push(s)});
 expect(summary.status).toBe('complete');
 expect(summary.counts.hit).toBe(signals.length);
 expect(combineFishRound(selectFishRound(round!,cfg.displayAlgorithmKeys!)!,cfg.combination!).signals.map(s=>s.timeMs)).toEqual(signals.map(s=>s.timeMs));
 return {signals,cfg,scanner};
}
it('只查主信号成立那一刻，提前满足可用，后来才满足不能补票',async()=>{
 const roles=[role([v(60)])];
 expect((await scan(roles,t=>t<=at?80:20)).signals[0].timeMs).toBe(at);
 expect((await scan(roles,t=>t<=at?20:80)).signals).toHaveLength(0);
 expect((await scan(roles,()=>60)).signals).toHaveLength(0);
});
it('任意N项按至少N项，停用项不参与，0项不限制，S不要求主卡的持续时间',async()=>{
 const cards=[v(40),v(65),v(90),{...v(1),enabled:false}];
 expect((await scan([role(cards,'at-least',2)],()=>70)).signals).toHaveLength(1);
 expect((await scan([role(cards,'at-least',2)],()=>95)).signals).toHaveLength(1);
 expect((await scan([role(cards,'at-least',2)],()=>50)).signals).toHaveLength(0);
 expect((await scan([role(cards,'and')],()=>70)).signals).toHaveLength(0);
 expect((await scan([role(cards,'or')],()=>50)).signals).toHaveLength(1);
 expect((await scan([role([{...v(90),enabled:false}])],()=>20)).signals).toHaveLength(1);
 expect((await scan([role([card('s','state','0.7')])],t=>t===at?80:10)).signals).toHaveLength(1);
 expect(settings([role(cards,'at-least',4)]).error).toContain('趋势证据');
});
it('按角色最终补齐时间判断，前序卡触发时证据可以不满足',async()=>{
 const cards=[main,card('p2','price','102')],roles=[{...role([v(65)]),combination:'ordered' as const}];
 expect((await scan(roles,t=>t===at+step?80:10,cards)).signals[0].timeMs).toBe(at+step);
 expect((await scan(roles,t=>t===at+step?10:80,cards)).signals).toHaveLength(0);
});
it('同指标不同角色独立核验，单个角色证据不足不影响另一角色，交集不能绕过',async()=>{
 const cards=[main,card('p2','price','102','b')],roles=[role([v(80)]),role([v(30)],'or',undefined,'b')];
 const {signals}=await scan(roles,()=>50,cards);
 expect(signals[0]).toMatchObject({timeMs:at+step,fish:{firstRole:'b',hitAlgorithms:[2]}});
 expect((await scan(roles,()=>50,cards,'and')).signals).toHaveLength(0);
 expect((await scan(roles,t=>t===at?90:40,cards,'and')).signals[0].timeMs).toBe(at+step);
});

it('角色内部并集只认最早主信号，未通过不能改用后续另一张卡的时间',async()=>{
 const cards=[main,card('p2','price','102')],roles=[{...role([v(65)]),combination:'or' as const}];
 expect((await scan(roles,t=>t===at+step?80:10,cards)).signals).toHaveLength(0);
});
it('证据的周期独立，只读触发前已收盘的 15 分钟 K 线，不读含触发时刻的未完成 K 线',async()=>{
 const slow=v(60);slow.pref.time={interval:'15m'};
 const lastClosed=cut-3*step;
 const {signals}=await scan([role([slow])],t=>t===lastClosed?80:20);
 expect(signals[0].fish?.trendEvidence).toMatchObject({at,passed:1,items:[{cut:lastClosed,value:80}]});
 expect((await scan([role([slow])],t=>t===cut?80:20)).signals).toHaveLength(0);
});
it('诊断使用补齐时刻，单卡与多卡都不能绕过证据，改变证据须更换缓存键',async()=>{
 const {scanner,cfg}=await scan([role([v(70)])],()=>60);
 const opts={...cfg,anchorMs:cut,symbol:'AAAUSDT',signal:new AbortController().signal};
 expect((await scanner.diagnose(opts)).outcome).toBe('blocked');
 const next=settings([role([v(40)])]).settings!;
 expect(next.displayAlgorithmKeys).not.toEqual(cfg.displayAlgorithmKeys);
 expect((await scanner.diagnose({...opts,...next})).outcome).toBe('hit');
 const ordered=[{...role([v(40)]),combination:'ordered' as const}];
 const both=settings(ordered,[main,card('p2','price','102')]).settings!;
 expect((await scanner.diagnose({...opts,...both})).member?.signal?.timeMs).toBe(at+step);
});
it('无效读数不算通过，其他有效条目已满足 N 时可以独立通过',async()=>{
 expect((await scan([role([v(10)])],()=>NaN)).signals).toHaveLength(0);
 expect((await scan([role([v(10),card('b','price','100')],'at-least',1)],()=>NaN)).signals[0].timeMs).toBe(at);
});

it('不同周期的主卡补齐，证据检查通过后才用各自已经收盘的剃刀读数',async()=>{
 const first=card('p','price','100');first.pref.time={interval:'15m'};
 const second=card('p2','price','102');
 const r={...role([v(50)]),razorId:'turn',combination:'all' as const};
 const fast=await scan([r],()=>60,[first,second]);
 expect(fast.signals[0].timeMs).toBe(at+step);
 const blocked=await scan([{...r,razorId:'block'}],()=>60,[main]);
 expect(blocked.signals).toHaveLength(0);
});
it('停用首卡时诊断使用启用卡和该角色的证据，不能拿错主卡',async()=>{
 const {scanner,cfg}=await scan([role([v(40)])],()=>50,[{...main,enabled:false,pref:{...main.pref,threshold:'200'}},card('p2','price','102')]);
 expect((await scanner.diagnose({...cfg,anchorMs:cut,symbol:'AAAUSDT',signal:new AbortController().signal})).member?.signal?.timeMs).toBe(at+step);
});

it('窗口外续时仍核对首信号的趋势证据、当前准入和持仓，不重派',async()=>{
 const renew=async(volumeAtStart:number,held=false,blocked=false)=>{
   const {cfg,scanner}=await scan([role([v(60)])],t=>t<=at?volumeAtStart:80);
   const onHit=vi.fn(),onHeld=vi.fn(),onSignal=vi.fn();
   const summary=await scanner.scan({...cfg,lookbackHours:2/60,signal:new AbortController().signal,
     renewal:{from:new Map([['binance|crypto|AAAUSDT',at]]),onHit},
     heldSymbol:async()=>held,onHeld,allowHit:async()=>!blocked,onProgress:()=>{},onSignal});
   expect(summary.status).toBe('complete');
   expect(onSignal).not.toHaveBeenCalled();
   expect(onHeld).toHaveBeenCalledTimes(held?1:0);
   return onHit.mock.calls.length;
 };
 expect(await renew(80)).toBe(1);
 expect(await renew(30)).toBe(0);
 expect(await renew(80,true)).toBe(0);
 expect(await renew(80,false,true)).toBe(0);
});
