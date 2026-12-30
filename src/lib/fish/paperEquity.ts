import type {PaperAdditionBudget} from './paperAdditionBudget';
import {sizeInstantEntry,type InstantPositionSettings} from './instantPositionSettings';

type Holding={net:number;pnl:number;margin:number;cost:number};
export function paperEquityOrder(initial:number,settled:number,held:Holding[],strict=false):InstantPositionSettings {
  if(strict){
    const {free,room,equity}=return373Balances(initial,settled,held);
    const order:InstantPositionSettings={version:1,availableUsdt:free,marginPct:3,leverage:20,paperEquity:{initial,equity,room}};
    sizeInstantEntry(order);
    return order;
  }
  let cash=initial+settled, floating=0, losses=0, margin=0, reserve=0;
  for(const h of held){
    if(![h.net,h.pnl,h.margin,h.cost].every(Number.isFinite)||h.margin<0||h.cost<0)throw Error('模拟持仓估值不可用');
    cash+=h.net;
    floating+=h.pnl;
    losses+=Math.min(0,h.pnl);
    margin+=h.margin;
    reserve+=h.cost*(.045+.955*.0005);
  }
  const availableUsdt=cash+losses-margin;
  const order:InstantPositionSettings={version:1,availableUsdt,marginPct:3,leverage:20,
    paperEquity:{initial,equity:cash+floating,room:availableUsdt-reserve}};
  sizeInstantEntry(order);
  return order;
}

import type {InstantCostFill} from './instantCosts';
export type Return373Reader=(at:number,mark:number,fills:InstantCostFill[],position:{held:number;cost:number;realized:number})=>Promise<{free:number;room:number}|null>;
export function return373Balances(initial:number,settled:number,held:Holding[]){
  let cash=initial+settled,floating=0,cost=0;
  for(const h of held){
    if(![h.net,h.pnl,h.margin,h.cost].every(Number.isFinite)||h.cost<0||Math.abs(h.margin-h.cost*.05)>1e-8*Math.max(1,h.cost))
      throw Error('Return373B 持仓成本或杠杆不符');
    cash+=h.net;floating+=h.pnl;cost+=h.cost;
  }
  return {equity:cash+floating,free:cash+floating-cost*.05,room:cash-cost*(.05+.045+.955*.0005)};
}
export function return373Quantity(spec:PaperAdditionBudget|null,balance:{free:number;room:number}|null,price:number,want:number){
  if(!balance||!spec||spec.leverage!==20||spec.takerRate!==.0005||spec.makerRate!==.0005)return 0;
  const {free,room}=balance,{stepSize,minQty,maxQty}=spec;
  if(![price,want,free,room,stepSize,minQty,maxQty].every(n=>Number.isFinite(n)&&n>0))return 0;
  const steps=Math.floor(Math.min(want,maxQty,free/.0505/price,room/.0959775/price)/stepSize+1e-10);
  if(!Number.isSafeInteger(steps))return 0;
  for(const n of [steps,steps-1]){
    const q=Number((n*stepSize).toPrecision(15));
    if(q>=minQty&&q<=want&&q<=maxQty&&q*price*.0505<=free&&q*price*.0959775<=room)return q;
  }
  return 0;
}
