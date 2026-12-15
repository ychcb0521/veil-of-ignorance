import { A45_MARGIN_VERSION, A45_VERSION, type A45Admission } from './captureFlowSettings';
import type { InstantPositionSettings } from './instantPositionSettings';
import type { InstantCostFill, InstantCostModel, InstantFundingRecord } from './instantCosts';
import { instantCosts } from './instantCosts';

export interface A45Budget extends A45Admission {
  sizing: typeof A45_MARGIN_VERSION;
  peak: number;
  equity: number;
}

export function a45Percent(ordinary: number, evidence: A45Budget, available: number) {
  const { peak, equity, otherCoins, supplemental, signalAt } = evidence;
  if (evidence.version!==A45_VERSION || evidence.sizing!==A45_MARGIN_VERSION ||
      !Number.isSafeInteger(signalAt) || signalAt<=0 || !Number.isSafeInteger(otherCoins) || otherCoins<0 ||
      typeof supplemental!=='boolean' || (supplemental && otherCoins<3) ||
      !Number.isFinite(peak) || !(peak>=equity && equity>0) || available!==equity)
    throw Error('方案 A 的首仓或回撤凭证无效');
  const reduced=equity<=peak*.8;
  const pct=reduced && ordinary===5.5 ? .55 : reduced && ordinary===1 ? .10 : ordinary;
  return supplemental ? pct/2 : pct;
}

export function assertA45Settings(p:InstantPositionSettings) {
  const m=p.adaptiveMargin;
  if (p.balanceObservedAt || m?.version!=='instant-settled-mirror-v5' || m.winPct!==5.5 ||
      m.lossPct!==1 || (p.marginDecision?.basePct ?? p.marginPct)!==5 || p.leverage!==20)
    throw Error('方案 A 需要独立模拟账本和 20 倍 V5 仓位（5% / 5.5% / 1%）');
}

// Use only complete minute closes and actual fill prices. Funding at a boundary
// excludes the sale at that boundary, just like the settled campaign ledger.
export function campaignPeak(start:A45Budget, fills:readonly InstantCostFill[],
  bars:readonly {openTime:number;close:number}[], model:InstantCostModel|undefined,
  funding:InstantFundingRecord|undefined, end:number) {
  const entry=fills[0]?.at, from=Math.floor(entry/60000)*60000;
  if (!Number.isFinite(from) || !Number.isFinite(end) || end<entry || bars.length!==Math.floor((end-from)/60000))
    throw Error('方案 A 的分钟权益数据不完整');
  const events=bars.map((b,i)=>{
    if (b.openTime!==from+i*60000 || !Number.isFinite(b.close) || b.close<=0)
      throw Error('方案 A 的分钟行情不连续');
    return {at:b.openTime+60000,order:0,price:b.close,delta:0,fee:0};
  });
  for (const f of fills) {
    if (f.at<entry || f.at>end || !(f.price>0 && f.quantity>0)) throw Error('方案 A 成交时间或数量无效');
    events.push({at:f.at,order:2,price:f.price,delta:f.side==='buy'?f.quantity:-f.quantity,
      fee:model ? f.price*f.quantity*(f.maker?model.makerRate:model.takerRate) : 0});
  }
  if (model && funding) for (const e of funding.events) {
    if(e.at<=entry||e.at>end) continue;
    const fee=instantCosts(model,fills,{...funding,events:[e]},end).funding;
    events.push({at:e.at,order:1,price:0,delta:0,fee});
  }
  let cash=start.equity,held=0,peak=start.peak,mark=0;
  for(const e of events.sort((x,y)=>x.at-y.at||x.order-y.order)){
    if(e.price) mark=e.price;
    held+=e.delta;
    cash-=e.delta*e.price+e.fee;
    peak=Math.max(peak,cash+held*mark);
  }
  if(!Number.isFinite(peak))throw Error('方案 A 权益高点无效');
  return peak;
}
