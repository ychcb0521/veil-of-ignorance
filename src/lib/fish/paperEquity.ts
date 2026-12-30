import {sizeInstantEntry,type InstantPositionSettings} from './instantPositionSettings';

type Holding={net:number;pnl:number;margin:number;cost:number};
export function paperEquityOrder(initial:number,settled:number,held:Holding[]):InstantPositionSettings {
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
