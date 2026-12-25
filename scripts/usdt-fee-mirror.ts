import {MIRROR_I15,I_SIZING_RATE} from '../src/lib/fish/mirrorISizing.ts';
import type { MirrorEvent, QualityMirrorFill } from '../src/lib/fish/qualityMirror.ts';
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

/** No fixed-size fallback. Use the verified opening lots and the bid read after reconciliation. */
export function sizeEventMirror(
  market:UsdtMarket, fills:UsdtFill[], fees:{openingFeeUsdt:number;takerRate:number}, bid:number,
  rule:MirrorEvent, evidence:NonNullable<QualityMirrorFill['event']>, drawdown?:number,
) {
  const {openingFeeUsdt,takerRate}=fees;
  if (!Number.isFinite(openingFeeUsdt) || !(takerRate>=0 && takerRate<1) || !Number.isFinite(bid) || bid<=0 ||
      !fills.length || !['static','dbl5','higher'].includes(rule.stop) || !Number.isFinite(rule.minGainPct??0) || (rule.minGainPct??0)<0)
    throw Error('事件镜像缺少有效价格、费率或定量参数');
  const step=new Decimal(market.step);
  let cost=new Decimal(0), held=new Decimal(0);
  for(const fill of fills) {
    if(!Number.isSafeInteger(fill.quantity)||fill.quantity<=0||!Number.isFinite(fill.price)||fill.price<=0)throw Error('事件镜像首仓成交不完整');
    const amount=step.times(fill.quantity);
    held=held.plus(amount);
    cost=cost.plus(amount.times(fill.price));
  }
  const entry=cost.div(held);
  const fixed=drawdown!=null && drawdown>0 && drawdown<100 ? entry.times(new Decimal(1).minus(new Decimal(drawdown).div(100))) : undefined;
  const guard=Number.isFinite(evidence.guard) && evidence.guard!>0 ? new Decimal(evidence.guard!) : undefined;
  if(rule.stop!=='static' && !guard)throw Error('事件镜像缺少有效的 DBL-5 防守线');
  if(rule.stop!=='dbl5' && !fixed)throw Error('事件镜像缺少镜像后自由静态回撤线');
  const independent=rule.nonProfitExit===MIRROR_I15;
  if(independent&&(rule.stop!=='static'||rule.feePct!==0||evidence.sizing!==MIRROR_I15))
    throw Error('I 方案减仓定量版本或参数不一致');
  const line=independent?entry.times(new Decimal(1).minus(I_SIZING_RATE)):rule.stop==='static'?fixed!:rule.stop==='dbl5'?guard!:fixed!.gt(guard!)?fixed!:guard!;
  const retained=new Decimal(1).minus(independent?0:takerRate);
  const deficit=cost.plus(independent?0:openingFeeUsdt).minus(held.times(line).times(retained));
  const spread=new Decimal(bid).minus(line).times(retained);
  if(deficit.lte(0)||spread.lte(0)||spread.times(held).lte(deficit)||
      entry.times(new Decimal(rule.minGainPct??0).div(100).plus(1)).gt(bid))
    throw Error('当前买一价与参考线无法满足事件镜像的部分保本减仓条件');
  const lot=market.marketStep && Number(market.marketStep)>0 ? market.marketStep : market.step;
  let required=deficit.div(spread);
  for(const min of [step.times(market.min),new Decimal(market.minNotional).div(bid)])
    if(required.lt(min))required=min;
  const sold=required.div(lot).toDecimalPlaces(0,Decimal.ROUND_CEIL).times(lot);
  if(sold.gte(held) || sold.gt(step.times(market.max)) || !sold.div(step).isInteger() || sold.times(spread).lt(deficit))
    throw Error('事件镜像保本量不符合部分减仓或合约数量限制');
  return {quantity:sold.toFixed(lot.split('.')[1]?.length??0),percent:sold.div(held).times(100).toNumber(),
    openingFeeUsdt,takerRate,exitPrice:line.toNumber(),
    event:{label:evidence.label,...(independent?{sizing:MIRROR_I15} as const:{}),referencePrice:bid,stopLine:line.toNumber(),
      ...(guard?{guard:guard.toNumber()}:{}),...(fixed?{staticLine:fixed.toNumber()}:{})}};
}
