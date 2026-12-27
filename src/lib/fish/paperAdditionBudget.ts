import type { replayQualityHoldingLedger } from './qualityHoldingLedger';

export interface PaperAdditionBudget {
  availableUsdt:number;
  leverage:number;
  makerRate:number;
  takerRate:number;
  stepSize:number;
  minQty:number;
  maxQty:number;
}

export interface PaperReserve { at:number; availableUsdt:number; reserved:number }
export type PaperReserveReader=(at:number)=>Promise<PaperReserve[]|null>;

export function sharedPaperBudget(b:PaperAdditionBudget|null,at:number,peers:PaperReserve[]|null){
  if(!b || !peers || !Number.isSafeInteger(at)) return null;
  let availableUsdt=b.availableUsdt;
  for(const row of peers){
    if(row.at!==at || row.availableUsdt!==b.availableUsdt || !Number.isFinite(row.reserved) || row.reserved<0) return null;
    availableUsdt-=row.reserved;
  }
  return availableUsdt>0 ? {...b,availableUsdt} : null;
}

// The paper book reserves remaining cost / leverage. Only realized sales release cash.
export function affordablePaperQuantity(b:PaperAdditionBudget|null, ledger:ReturnType<typeof replayQualityHoldingLedger>,
  price:number, requested:number):number {
  if (!b) return 0;
  const {availableUsdt,leverage,makerRate,takerRate,stepSize,minQty,maxQty}=b;
  if (![availableUsdt,leverage,price,requested,stepSize,minQty,maxQty].every(x=>Number.isFinite(x)&&x>0)
    || ![makerRate,takerRate].every(x=>Number.isFinite(x)&&x>=0)) return 0;
  const fees=ledger.sales.reduce((sum,s)=>sum+s.quantity*s.price*(s.kind==='mirror'?makerRate:takerRate),
    ledger.totalInvested*takerRate);
  const free=availableUsdt+ledger.realized-ledger.cost/leverage-fees;
  const cost=(quantity:number)=>quantity*price/leverage+quantity*price*takerRate;
  if (!Number.isFinite(free) || !(free>0)) return 0;
  if (requested<minQty) return 0;
  if (requested<=maxQty && cost(requested)<=free) return requested;
  const steps=Math.floor(Math.min(maxQty,requested,free/cost(1))/stepSize+1e-10);
  if (!Number.isSafeInteger(steps)||steps<1) return 0;
  const quantity=(n:number)=>Number((n*stepSize).toPrecision(15));
  let q=quantity(steps);
  if (cost(q)>free || q>maxQty || q>requested) q=quantity(steps-1);
  return q>=minQty && q<=maxQty && q<=requested && cost(q)<=free ? q : 0;
}
