import type {PreEntryRecord, PreEntryRound} from './preEntryMonitor';
import type {QualityResult} from './quality';
import {assertBinancePublicAllowed,noteBinanceRateLimit} from '../binanceRateLimit';

export const PAPER_RECOVERY_V3='paper-recovery-v3' as const;
// A receipt-level version. Existing template fingerprints and older order readers stay valid.
export const PAPER_FIXED_MIRROR_V1='paper-fixed-mirror-v1' as const;
const PAPER_RECORD_SUFFIX='~paper-v3';
export const PAPER_ENTRY_MAX_AGE_MS = 180_000;
export const PAPER_ENTRY_VERIFICATION_MS = 30_000;

export function paperAdmissionDeadline(capturedAt: number, startedAt: number): number {
  // The capture age is inclusive. The verification timer expires at 30 seconds.
  return Math.min(capturedAt + PAPER_ENTRY_MAX_AGE_MS + 1, startedAt + PAPER_ENTRY_VERIFICATION_MS);
}
export interface PaperTrade { at:number; price:number; tradeId:string; symbol:string }
export interface PaperAdmissionVerification {
  firstAttemptAt: number;
  lastAttemptAt: number;
  attempts: number;
  lastQuoteRequestAt?: number;
  preemption?: { at: number; phase: 'waiting' | 'reading' };
  retryUntil?: number;
  finishedAt?: number;
  outcome?: 'verified' | 'timeout' | 'cancelled' | 'expired' | 'unavailable' | 'seat-full';
}
// Only fresh paper admissions are stamped. Never infer this from a restored holding's template.
export const PAPER_ADD_AUTO = 'paper-add-auto-v1' as const;
export const PAPER_MEMORY_EXIT='paper-memory-dual-v1' as const;
export function newPaperAdditionPolicy(monitor?:import('./instantMonitorSettings').InstantMonitorSettings){
  return !monitor?.plan?.paperGap?.additionBudget && newPaperMemoryExit(monitor) ? PAPER_ADD_AUTO : undefined;
}
export function newPaperMemoryExit(monitor?:import('./instantMonitorSettings').InstantMonitorSettings){
  const gap=monitor?.plan?.paperGap, dual=gap?.doubleVeto;
  return monitor?.paperExecution===PAPER_RECOVERY_V3 && gap?.version==='paper-gap-v1' &&
    (dual?.version==='a5c-double-total3-v2'||dual?.version==='a5c-double-raw4-v3'||dual?.version==='a5c-net12-v4') &&
    dual.addition?.enabled && dual.addition.quantityMode==='calculator' && dual.addition.maxRounds===4
    ? PAPER_MEMORY_EXIT : undefined;
}
export interface PaperAdmissionEvidence {
  equityOrder?:import('./instantPositionSettings').InstantPositionSettings;
  roll60?:true;
  memoryExit?:typeof PAPER_MEMORY_EXIT;
  additionPolicy?:typeof PAPER_ADD_AUTO;
  version:typeof PAPER_RECOVERY_V3; capturedAt:number; confirmedAt:number; signalAt:number;
  verification?: PaperAdmissionVerification;
  through:number; state:'eligible'|'strategy-exited'|'entry-rejected'|'unverified'|'unavailable'; theoreticalExitAt?:number; reason?:string; trade?:PaperTrade;
}
export interface PaperMirrorOrder {
  version:typeof PAPER_RECOVERY_V3; id:string; symbol:string; effectiveAt:number;
  type:'TAKE_PROFIT_MARKET'; source:'CONTRACT_PRICE'; trigger:number; quantity:number; initial:number;
  sizing?:typeof PAPER_FIXED_MIRROR_V1;
}
export interface MissedPaperAddition {round:number;at:number;quantity?:number}
export function paperRecord(record:PreEntryRecord, evidence:PaperAdmissionEvidence):PreEntryRecord {
  return {...record,id:record.id+PAPER_RECORD_SUFFIX,status:'matched',matchedAt:evidence.trade?.at ?? evidence.signalAt,liveOnlyMatchedAt:undefined,
    paperParentId:record.id,paperAdmission:evidence,sample:{...record.sample,source:{...record.sample.source,seatBooks:['paper']}}};
}
export const paperParentRecordId=(recordId:string)=>recordId.endsWith(PAPER_RECORD_SUFFIX)
  ? recordId.slice(0,-PAPER_RECORD_SUFFIX.length) : undefined;
export function paperConfirmation(record:PreEntryRecord,round:PreEntryRound) {
  const capturedAt=record.sample.source.instantCapture?.at ?? record.sample.source.caughtAt ?? record.sample.source.timeMs;
  const confirmedAt=round.liveConfirmedAt ?? round.updatedAt, signalAt=record.matchedAt!;
  if(![signalAt,capturedAt,confirmedAt].every(t=>Number.isSafeInteger(t)&&t>0) || confirmedAt<signalAt)throw Error('模拟首仓确认时间无法核验');
  return {version:PAPER_RECOVERY_V3,capturedAt,confirmedAt,signalAt,through:Math.floor(confirmedAt/60000)*60000};
}
export async function assessPaperAdmission(record:PreEntryRecord,round:PreEntryRound,
  evaluate:(through:number,prior?:QualityResult)=>Promise<QualityResult>,
  firstTrade:(after:number)=>Promise<PaperTrade>):Promise<PaperAdmissionEvidence> {
  const times=paperConfirmation(record,round);
  if(times.confirmedAt===times.signalAt&&!round.instantMonitor?.plan?.paperGap)return {...times,state:'eligible'};
  let prior:QualityResult|undefined;
  while(times.through>Math.floor(times.signalAt/60000)*60000){
    const result=await evaluate(times.through,prior);
    const exitAt=result.pendingExit?.at ?? (result.status==='closed'?result.endTime:undefined);
    if(exitAt!=null && exitAt<=times.confirmedAt)return {...times,state:'strategy-exited',theoreticalExitAt:exitAt,reason:result.reason??'准入确认前冻结策略已退出'};
    if(result.entryRejected)return {...times,state:'entry-rejected',reason:result.reason};
    if(result.status!=='open'||!result.endTime || result.endTime>times.through || result.endTime<=(prior?.endTime??0))throw Error('迟准入策略复核等待完整的已收盘行情');
    if(result.endTime===times.through)break;
    prior=result;
  }
  const trade=await firstTrade(times.confirmedAt);
  if(trade.symbol!==((record.sample.source.exchange??'binance')==='binance'?(record.sample.source.binanceSymbol??record.sample.source.symbol):record.sample.source.symbol)||!Number.isSafeInteger(trade.at)||trade.at<times.confirmedAt || trade.at>Date.now() || !Number.isFinite(trade.price)||trade.price<=0||!trade.tradeId)throw Error('确认后的合约成交证据无效');
  return {...times,state:'eligible',trade};
}
export async function firstBinancePaperTrade(symbol:string,after:number,signal:AbortSignal,request=fetch):Promise<PaperTrade>{
  if(!/^[\p{L}\d_]+USDT$/u.test(symbol))throw Error('缺少可核验的合约成交报价');
  assertBinancePublicAllowed();
  for(;;){
  if(signal.aborted)throw signal.reason??new DOMException('已取消','AbortError');
  const end=Math.min(Date.now(),after+3599999);
  if(end<after)throw Error('等待合约成交时钟');
  const response=await request('https://fapi.binance.com/fapi/v1/aggTrades?'+new URLSearchParams({symbol,startTime:String(after),endTime:String(end),limit:'1'}),{signal,cache:'no-store'});
  if(!response.ok){if([418,429].includes(response.status))noteBinanceRateLimit(response);throw Error('确认后的合约成交报价尚不可用');}
  const rows=await response.json(), t=Array.isArray(rows)&&rows[0];
  if(Array.isArray(rows)&&rows.length===0 && end<after+3599999){
    await new Promise<void>((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);reject(signal.reason);};
      const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},750);
      signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
    });
    continue;
  }
  if(!t||!Number.isSafeInteger(t.T)||t.T<after||t.T>end||!Number.isSafeInteger(t.a)||!(Number(t.p)>0&&Number.isFinite(Number(t.p)))||!(Number(t.q)>0))throw Error('缺少确认后的首笔合约成交');
  return {symbol,at:t.T,price:Number(t.p),tradeId:String(t.a)};
  }
}

// A paper order is active only after its receipt has been written with the simulated opening.
export function preparePaperMirror(input:{id:string;symbol:string;effectiveAt:number;entry:number;initial:number;
  gainPct:number;sellPct:number;priceTick:number;quantityStep:number;min:number;max:number}):PaperMirrorOrder|undefined{
  const {id,symbol,effectiveAt,entry,initial,gainPct,sellPct,priceTick,quantityStep,min,max}=input;
  if(!id || !symbol || !Number.isSafeInteger(effectiveAt) || effectiveAt<=0 || ![entry,initial,gainPct,sellPct,priceTick,quantityStep,min,max].every(n=>Number.isFinite(n)&&n>0)||sellPct>100)return;
  const quantity=Math.floor(initial*sellPct/100/quantityStep+1e-10)*quantityStep;
  if(quantity<min || quantity>max || quantity>initial*(1+1e-12))return;
  return {version:PAPER_RECOVERY_V3,id,symbol,effectiveAt,type:'TAKE_PROFIT_MARKET',source:'CONTRACT_PRICE',
    trigger:Math.ceil(entry*(1+gainPct/100)/priceTick-1e-10)*priceTick,quantity,initial};
}

/** The live-fee option changes real Binance quantities only. Paper holds the frozen fractional order. */
export function prepareFixedPaperMirror(input:{id:string;symbol:string;effectiveAt:number;entry:number;initial:number;gainPct:number;sellPct:number}):PaperMirrorOrder|undefined{
  const {id,symbol,effectiveAt,entry,initial,gainPct,sellPct}=input;
  const trigger=entry*(1+gainPct/100),quantity=initial*(sellPct/100);
  if(!id||!symbol||!Number.isSafeInteger(effectiveAt)||effectiveAt<=0||sellPct>100
    ||![entry,initial,gainPct,sellPct,trigger,quantity].every(n=>Number.isFinite(n)&&n>0))return;
  return {version:PAPER_RECOVERY_V3,sizing:PAPER_FIXED_MIRROR_V1,id,symbol,effectiveAt,
    type:'TAKE_PROFIT_MARKET',source:'CONTRACT_PRICE',trigger,quantity,initial};
}
export function estimatePaperMirror(order:PaperMirrorOrder,minute:{openTime:number;open:number;high:number},openingOnly:boolean,remaining:number){
  if(order.version!==PAPER_RECOVERY_V3||!order.id||!order.symbol||!Number.isSafeInteger(order.effectiveAt)||![remaining,order.initial,order.quantity,order.trigger,minute.openTime,minute.open,...(openingOnly?[]:[minute.high])].every(Number.isFinite)||minute.open<=0||(!openingOnly&&minute.high<minute.open)||order.type!=='TAKE_PROFIT_MARKET'||order.source!=='CONTRACT_PRICE'||order.effectiveAt>minute.openTime ||
    !(remaining>0&&order.trigger>0&&order.initial>0&&order.quantity>0))return;
  if((openingOnly?minute.open:minute.high)<order.trigger)return;
  const atOpen=minute.open>=order.trigger, quantity=Math.min(order.quantity,remaining,order.initial);
  return {price:atOpen?minute.open:order.trigger,atOpen,fraction:quantity/order.initial,
    estimate:{version:PAPER_RECOVERY_V3,model:'contract-1m-no-slippage' as const,orderId:order.id,quantity,
      effectiveAt:order.effectiveAt,trigger:order.trigger,barAt:minute.openTime,open:minute.open,high:openingOnly?undefined:minute.high,
      note:'一分钟合约行情模拟估算，无滑点；缺逐笔成交、盘口深度和分钟内精确顺序'}};
}

// A partial activation candle cannot tell us whether a touch preceded the order.
// Verify the post-activation prefix using public contract trades. No private Binance API.
export async function paperActivationTrade(order:PaperMirrorOrder,signal:AbortSignal,request=fetch):Promise<PaperTrade|undefined>{
  const after=order.effectiveAt,end=Math.floor(after/60000)*60000+59999;
  if(Date.now()<end)throw Error('等待委托生效分钟收盘');
  let fromId:number|undefined;
  for(;;){
    if(signal.aborted)throw signal.reason;
    assertBinancePublicAllowed();
    const params=new URLSearchParams({symbol:order.symbol,limit:'1000'});
    if(fromId==null){params.set('startTime',String(after));params.set('endTime',String(end));}else params.set('fromId',String(fromId));
    const response=await request('https://fapi.binance.com/fapi/v1/aggTrades?'+params,{signal,cache:'no-store'});
    if(!response.ok){if([418,429].includes(response.status))noteBinanceRateLimit(response);throw Error('委托生效分钟的合约成交待核对');}
    const trades=await response.json();
    if(!Array.isArray(trades)||trades.length>1000)throw Error('合约成交列表无法核验');
    let id=fromId==null?undefined:fromId-1,lastTime=after;
    for(const t of trades){
      if(!Number.isSafeInteger(t.a)||id!=null&&t.a!==id+1||!Number.isSafeInteger(t.T)||t.T<lastTime)throw Error('合约成交时序无法核验');
      if(t.T>end)return;
      if(!(Number.isFinite(Number(t.p))&&Number(t.p)>0&&Number(t.q)>0))throw Error('合约成交价格或数量缺失');
      if(Number(t.p)>=order.trigger)return {symbol:order.symbol,tradeId:String(t.a),at:t.T,price:Number(t.p)};
      id=t.a;lastTime=t.T;
    }
    if(trades.length<1000)return;
    fromId=id!+1;
  }
}
export function activationEstimate(order:PaperMirrorOrder,trade:PaperTrade,remaining:number){
  const quantity=Math.min(order.quantity,remaining,order.initial);
  return {price:trade.price,atOpen:false,fraction:quantity/order.initial,
    estimate:{version:PAPER_RECOVERY_V3,model:'contract-trade-no-slippage' as const,orderId:order.id,quantity,
    effectiveAt:order.effectiveAt,trigger:order.trigger,barAt:Math.floor(trade.at/60000)*60000,open:trade.price,
    tradeId:trade.tradeId,observedAt:trade.at,note:'按委托生效后的合约成交报价估算，无滑点模型；模拟委托无交易所成交回报'}};
}
