import type { UsdtRequest } from './usdt-exchange.ts';
import type { UsdtOpenOrder, UsdtOpenOrderSnapshot } from '../src/lib/fish/usdtOpenOrders.ts';

function decode(rows: unknown, source: UsdtOpenOrder['source']): UsdtOpenOrder[] {
  if (!Array.isArray(rows)) throw Error('币安当前委托回报不完整');
  const algo = source === 'algo';
  const decimal = (value: unknown) => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? value : undefined;
  return rows.map(row => {
    const id = row && (algo ? row.algoId : row.orderId);
    const type = row && (algo ? row.orderType : row.type);
    const status = row && (algo ? row.algoStatus : row.status);
    if (!row?.symbol || !/^\d+$/.test(String(id)) || !type || !status || !['BUY','SELL'].includes(row.side))
      throw Error('币安当前委托缺少订单身份或状态');
    return { source, id: String(id), symbol: row.symbol, type, status, side: row.side, positionSide: row.positionSide,
      price: decimal(row.price), trigger: type === 'TRAILING_STOP_MARKET' ? decimal(row.activatePrice ?? row.activationPrice)
        : decimal(algo ? row.triggerPrice : row.stopPrice), workingType: row.workingType,
      callbackRate: decimal(row.callbackRate ?? row.priceRate), quantity: decimal(algo ? row.quantity : row.origQty),
      executed: decimal(row.executedQty), closePosition: row.closePosition === true, reduceOnly: row.reduceOnly === true,
      updatedAt: Number(row.updateTime || row.createTime || row.time) || 0 };
  });
}

export function createOpenOrderReader(request: UsdtRequest, clock = Date.now) {
  let nextRead = 0;
  let batch: Promise<UsdtOpenOrderSnapshot> | undefined;
  return () => {
    if (!batch || clock() >= nextRead) {
      nextRead = Infinity;
      batch = Promise.all([request('GET', '/fapi/v1/openOrders'), request('GET', '/fapi/v1/openAlgoOrders')])
        .then(([regular, algo]) => ({ observedAt: clock(), orders: [...decode(regular, 'regular'), ...decode(algo, 'algo')]
          .sort((a,b) => b.updatedAt - a.updatedAt || a.symbol.localeCompare(b.symbol) || a.id.localeCompare(b.id)) }))
        .finally(() => { nextRead = clock() + 15_000; });
    }
    return batch;
  };
}
