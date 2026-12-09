import type { UsdtRequest } from './usdt-exchange.ts';
import type { UsdtOpenOrder, UsdtOpenOrderChange, UsdtOpenOrderSnapshot } from '../src/lib/fish/usdtOpenOrders.ts';
import { plainDecimal } from '../src/lib/fish/plainDecimal.ts';

function decode(rows: unknown, source: UsdtOpenOrder['source']): UsdtOpenOrder[] {
  if (!Array.isArray(rows)) throw Error('币安当前委托回报不完整');
  const algo = source === 'algo';
  // 低价合约的条件委托价格可能是科学计数法（如 4.87E-4），统一转成普通小数。
  const decimal = (value: unknown) => typeof value === 'string' ? plainDecimal(value) : undefined;
  return rows.map(row => {
    const id = row && (algo ? row.algoId : row.orderId);
    const type = row && (algo ? row.orderType : row.type);
    const status = row && (algo ? row.algoStatus : row.status);
    if (!row?.symbol || !/^\d+$/.test(String(id)) || !type || !status || !['BUY','SELL'].includes(row.side))
      throw Error('币安当前委托缺少订单身份或状态');
    const clientOrderId = algo ? row.clientAlgoId : row.clientOrderId;
    return { source, id: String(id), ...(typeof clientOrderId === 'string' && clientOrderId ? { clientOrderId } : {}), symbol: row.symbol, type, status, side: row.side, positionSide: row.positionSide,
      price: decimal(row.price), trigger: type === 'TRAILING_STOP_MARKET' ? decimal(row.activatePrice ?? row.activationPrice)
        : decimal(algo ? row.triggerPrice : row.stopPrice), workingType: row.workingType,
      callbackRate: decimal(row.callbackRate ?? row.priceRate), quantity: decimal(algo ? row.quantity : row.origQty),
      executed: decimal(row.executedQty), closePosition: row.closePosition === true, reduceOnly: row.reduceOnly === true,
      takeProfit: decimal(row.takeProfitPrice), stopLoss: decimal(row.stopLossPrice),
      createdAt: Number(row.createTime || row.time) || undefined, timeInForce: row.timeInForce,
      updatedAt: Number(row.updateTime || row.createTime || row.time) || 0 };
  });
}

export function createOpenOrderReader(request: UsdtRequest, clock = Date.now) {
  let nextRead = 0;
  let batch: Promise<UsdtOpenOrderSnapshot> | undefined;
  const read = () => {
    if (!batch || clock() >= nextRead) {
      nextRead = Infinity;
      const current = Promise.all([request('GET', '/fapi/v1/openOrders'), request('GET', '/fapi/v1/openAlgoOrders')])
        .then(([regular, algo]) => ({ observedAt: clock(), orders: [...decode(regular, 'regular'), ...decode(algo, 'algo')]
          .sort((a,b) => (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt) || a.symbol.localeCompare(b.symbol) || a.id.localeCompare(b.id)) }))
        .finally(() => { if (batch === current) nextRead = clock() + 15_000; });
      batch = current;
    }
    return batch;
  };
  return Object.assign(read, { invalidate: () => { batch = undefined; } });
}

/** Resolve the exact order again under the executor's write lock before acting on the displayed revision. */
export async function changeOpenOrder(request: UsdtRequest, change: UsdtOpenOrderChange) {
  const { order, action } = change ?? {};
  if (!order || !['algo', 'regular'].includes(order.source) || !/^[A-Z0-9_]{1,40}$/.test(order.symbol) ||
      typeof order.id !== 'string' || !/^\d{1,25}$/.test(order.id) || !Number.isSafeInteger(order.updatedAt) ||
      !action || !['cancel', 'limit'].includes(action.kind)) throw Error('委托参数无效');
  const algo = order.source === 'algo';
  const path = algo ? '/fapi/v1/algoOrder' : '/fapi/v1/order';
  const identity: Record<string, string> = algo ? { algoId: order.id } : { symbol: order.symbol, orderId: order.id };
  const [current] = decode([await request('GET', path, identity)], order.source);
  if (current.id !== order.id || current.symbol !== order.symbol || current.updatedAt !== order.updatedAt ||
      current.type !== order.type || current.side !== order.side || !['PARTIALLY_FILLED','NEW'].includes(current.status))
    throw Error('币安委托已变化，请同步后重新确认');
  if (action.kind === 'cancel') {
    const result = await request('DELETE', path, identity);
    const confirmed = algo ? String(result?.algoId) === order.id && String(result.code) === '200'
      : String(result?.orderId) === order.id && result.symbol === order.symbol && result.status === 'CANCELED';
    if (!confirmed) throw Error('撤单回报待核实，请同步当前委托');
    return;
  }
  const decimal = (value: unknown) => typeof value === 'string' && /^\d{1,20}(?:\.\d{1,18})?$/.test(value) && Number(value) > 0;
  if (algo || current.type !== 'LIMIT' || !decimal(action.price) || !decimal(action.quantity) ||
      Number(action.quantity) <= Number(current.executed || 0)) throw Error('限价改单的价格或总数量无效');
  const result = await request('PUT', path, { ...identity, side: current.side, quantity: action.quantity, price: action.price });
  if (String(result?.orderId) !== order.id || result.symbol !== order.symbol || !['NEW','PARTIALLY_FILLED','FILLED'].includes(result.status))
    throw Error('改单回报待核实，请同步当前委托');
}
