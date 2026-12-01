import Decimal from 'decimal.js-light';
import type { UsdtFill } from './usdt-follow-store.ts';
import type { UsdtMarket, UsdtRequest } from './usdt-exchange.ts';

export async function readMirrorFees(request: UsdtRequest, fetcher: typeof fetch, symbol: string, fills: UsdtFill[]) {
  const response = await request('GET', '/fapi/v1/commissionRate', { symbol });
  const raw = response?.takerCommissionRate;
  if (response?.symbol !== symbol || typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw) || Number(raw) >= 1)
    throw Error('合约 taker 费率尚未确认');
  let openingFee = new Decimal(0);
  const bnbSeconds = new Map<number, Decimal>();
  for (const fill of fills) {
    if (!Number.isFinite(fill.commission)) throw Error('首仓逐笔手续费不完整');
    if (fill.commission === 0) continue;
    if (fill.commissionAsset === 'USDT') {
      openingFee = openingFee.plus(fill.commission);
      continue;
    }
    if (fill.commissionAsset !== 'BNB') throw Error('首仓手续费资产缺少 USDT 折算行情');
    const second = Math.floor(fill.at / 1000) * 1000;
    let rate = bnbSeconds.get(second);
    if (!rate) {
      // Value the actual BNB debit at its execution-second spot close.
      if (Date.now() <= second + 999) throw Error('正在等候首仓手续费成交秒的 BNB 折算价');
      const url = 'https://api.binance.com/api/v3/klines?symbol=BNBUSDT&interval=1s&startTime=' + second + '&limit=1';
      const reply = await fetcher(url, { redirect:'error', signal:AbortSignal.timeout(8000) });
      if (!reply.ok) throw Error('BNB 手续费折算行情暂不可用');
      const [bar] = await reply.json();
      if (bar?.[0] !== second || bar[6] !== second + 999 || !(Number(bar[4]) > 0)) throw Error('BNB 手续费折算行情未确认');
      rate = new Decimal(bar[4]);
      bnbSeconds.set(second, rate);
    }
    openingFee = openingFee.plus(rate.times(fill.commission));
  }
  return { openingFeeUsdt: openingFee.toNumber(), takerRate: Number(raw) };
}

export function sizeFeeMirror(fills: UsdtFill[], market: UsdtMarket, gainPct: number, drawdownPct: number,
  fees: { openingFeeUsdt: number; takerRate: number }) {
  const { openingFeeUsdt, takerRate } = fees;
  if (!(drawdownPct > 0 && drawdownPct < 100 && gainPct > 0 && takerRate >= 0 && takerRate < 1 && Number.isFinite(openingFeeUsdt)))
    throw Error('镜像保本参数无效');
  let quantity = new Decimal(0), cost = new Decimal(0);
  for (const fill of fills) {
    const coins = new Decimal(market.step).times(fill.quantity);
    quantity = quantity.plus(coins);
    cost = cost.plus(coins.times(fill.price));
  }
  const entry = cost.div(quantity);
  const exit = entry.times(new Decimal(1).minus(new Decimal(drawdownPct).div(100)));
  const mirror = entry.times(new Decimal(1).plus(new Decimal(gainPct).div(100)));
  const retained = new Decimal(1).minus(takerRate);
  const deficit = cost.plus(openingFeeUsdt).minus(quantity.times(exit).times(retained));
  const step = market.marketStep && Number(market.marketStep) > 0 ? market.marketStep : market.step;
  const required = deficit.div(mirror.minus(exit).times(retained));
  const minimum = new Decimal(market.step).times(market.min);
  const lots = (required.gt(minimum) ? required : minimum).div(step).toDecimalPlaces(0, Decimal.ROUND_CEIL);
  const sold = lots.times(step);
  if (sold.gte(quantity) || sold.gt(new Decimal(market.step).times(market.max)))
    throw Error('手续费保本量超出可用的部分减仓范围');
  return {quantity:sold.toFixed(step.split('.')[1]?.length ?? 0), percent:sold.div(quantity).times(100).toNumber(),
    openingFeeUsdt, takerRate, exitPrice:exit.toNumber()};
}
