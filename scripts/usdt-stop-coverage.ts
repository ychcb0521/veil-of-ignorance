import Decimal from 'decimal.js-light';
import type { UsdtMirrorPosition } from '../src/lib/fish/usdtPositionMirror.ts';

const Amount = Decimal.clone({ precision: 80 });
const decimal = (value: unknown) => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value);
const sourceLabel = (source: string) => source === 'MARK_PRICE' ? '标记价' : '合约价';

export function followStopCoverage(position: Pick<UsdtMirrorPosition,'symbol'|'positionSide'|'direction'|'quantity'>, orders: Record<string, unknown>[], target: number, source: string) {
  const size = new Amount(position.quantity);
  if (!size.gt(0) || !(target > 0) || !Number.isFinite(target) || !['MARK_PRICE','CONTRACT_PRICE'].includes(source))
    throw Error('止损目标或持仓数量待核，暂停加仓');

  const long = position.direction === 'long';
  const seen = new Map<string,string>();
  const groups = new Map<string,{ price: string; source: string; quantity: Decimal; atTarget: boolean }>();
  let targetOrders = 0;
  for (const order of orders) {
    if (order.symbol !== position.symbol || !['STOP_MARKET','STOP'].includes(String(order.orderType))) continue;
    const id = String(order.algoId);
    const signature = JSON.stringify([order.clientAlgoId,order.positionSide,order.side,order.algoStatus,order.orderType,
      order.triggerPrice,order.quantity,order.executedQty,order.workingType,order.closePosition,order.reduceOnly,order.actualOrderId]);
    if (seen.has(id)) {
      if (seen.get(id) !== signature) throw Error('同一止损单回报不一致，暂停加仓');
      continue;
    }
    seen.set(id, signature);
    if (order.positionSide !== position.positionSide || order.side !== (long ? 'SELL' : 'BUY') ||
        order.algoStatus !== 'NEW' || (order.actualOrderId && String(order.actualOrderId) !== '0') ||
        (order.closePosition !== true && position.positionSide === 'BOTH' && order.reduceOnly !== true)) continue;
    const workingType = String(order.workingType);
    if (!['MARK_PRICE','CONTRACT_PRICE'].includes(workingType) || !decimal(order.triggerPrice)) continue;
    const price = new Amount(String(order.triggerPrice));
    if (!price.gt(0)) continue;
    if (!/^\d{1,25}$/.test(id) || (order.closePosition !== true && !decimal(order.quantity)))
      throw Error('币安止损单编号或数量待核，暂停加仓');
    // A triggered child is reconciled through its actual fills. Only outstanding stop quantity counts here.
    let quantity = size;
    if (order.closePosition !== true) {
      const executed = String(order.executedQty ?? '0');
      if (!decimal(executed)) throw Error('止损单剩余数量待核，暂停加仓');
      quantity = new Amount(String(order.quantity)).minus(executed);
      if (quantity.lt(0)) throw Error('止损单成交数量待核，暂停加仓');
      if (quantity.isZero()) continue;
    }
    const atTarget = workingType === source && (long ? price.gte(target) : price.lte(target));
    if (atTarget) targetOrders++;
    const key = price.toFixed() + '|' + workingType;
    const group = groups.get(key);
    if (group) group.quantity = group.quantity.plus(quantity);
    else groups.set(key, {price: price.toFixed(), source: workingType, quantity, atTarget});
  }

  // Allocate overlap to qualifying stops first, then to the closest remaining stop.
  let remaining = size, atTarget = new Amount(0);
  const other: string[] = [];
  const sorted = [...groups.values()].sort((a,b) => Number(b.atTarget) - Number(a.atTarget) ||
    (long ? -1 : 1) * new Amount(a.price).cmp(b.price));
  for (const group of sorted) {
    const quantity = remaining.lt(group.quantity) ? remaining : group.quantity;
    if (quantity.isZero()) break;
    remaining = remaining.minus(quantity);
    if (group.atTarget) atTarget = atTarget.plus(quantity);
    else other.push(quantity.toFixed() + ' @ ' + group.price + (group.source !== source ? '（'+sourceLabel(group.source)+'）' : ''));
  }
  if (remaining.gt(0)) other.push(remaining.toFixed()+' 尚无已核实止损');
  const total = size.minus(remaining).toFixed(), quantity = size.toFixed();
  return {full: atTarget.eq(size), targetOrders, total, targetQuantity: atTarget.toFixed(), quantity,
    text: '止损 '+total+'/'+quantity+'，目标 '+target+'（'+sourceLabel(source)+'）覆盖 '+atTarget.toFixed()+'/'+quantity+
      (atTarget.lt(size) ? '，目标缺口 '+size.minus(atTarget).toFixed() : '') + (other.length ? '，其余 '+other.join('、') : '')};
}
