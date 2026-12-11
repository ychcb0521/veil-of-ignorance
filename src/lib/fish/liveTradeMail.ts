import { isUsdtMirrorAction } from './usdtLiveCampaign';
import type { UsdtFollowStatus } from './usdtFollow';
import type { TradeNotice } from './tradeMailEvents';

type Execution = NonNullable<UsdtFollowStatus['executions']>[number];
export type LiveMailFill = Pick<Execution['fills'][number], 'id' | 'at' | 'price' | 'quantity'>;
const positive = (value: number) => Number.isFinite(value) && value > 0;
const validFill = (f: LiveMailFill) => typeof f.id === 'string' && !!f.id.trim() && Number.isSafeInteger(f.at) &&
  f.at > 0 && positive(f.price) && positive(f.quantity) && positive(f.price * f.quantity);
const byFill = (a: LiveMailFill,b: LiveMailFill) => a.at - b.at || a.id.length - b.id.length || a.id.localeCompare(b.id);
const byAction = (a: string,b: string) => Number(isUsdtMirrorAction(b)) - Number(isUsdtMirrorAction(a)) ||
  Number(a.startsWith('binance:')) - Number(b.startsWith('binance:')) || a.localeCompare(b);
const sameFill = (a: LiveMailFill,b: LiveMailFill) => a.at === b.at && a.price === b.price && a.quantity === b.quantity;

function uniqueFills(fills: readonly LiveMailFill[]) {
  const seen = new Map<string,LiveMailFill>();
  for (const fill of fills) {
    if (!validFill(fill)) continue;
    const prior = seen.get(fill.id);
    if (prior && !sameFill(prior,fill)) return;
    seen.set(fill.id,{id:fill.id,at:fill.at,price:fill.price,quantity:fill.quantity});
  }
  return [...seen.values()].sort(byFill);
}

function amountFromFills(fills: readonly LiveMailFill[]) {
  const first = fills[0];
  if (!first) return;
  const amount=fills.reduce((sum,f)=>sum+f.quantity*f.price,0);
  const quantity=fills.reduce((sum,f)=>sum+f.quantity,0);
  return positive(amount) && positive(quantity) ? {at:first.at,price:amount/quantity,amount} : undefined;
}

export function isLiveTradeMail(n: TradeNotice) {
  return n.route === 'liveBuy' || n.route === 'liveSell';
}

function sellReason(action: string) {
  if (isUsdtMirrorAction(action)) return '镜像止盈';
  if (action === 'exchange-stop-close') return '保护单未能生效，执行器市价平仓';
  if (action.startsWith('pre-buy-stop:')) return '买入前预保护止损触发';
  if (action.startsWith('support-')) return '加仓支撑下移减仓';
  if (action.startsWith('manual-')) return '手动卖出';
  if (/^close(?::\d+)?$/.test(action)) return '策略信号平仓';
  return '币安已成交，委托来源待核实';
}

/** The executor's order and fill identifiers are the source for live mail and its existing receipt key. */
export function liveTradeMailEvents(rows: readonly UsdtFollowStatus[]) {
  type Group = {campaignId:string; market:string; symbol:string; orderId:string; side:Execution['side']; actions:Set<string>; fills:LiveMailFill[]};
  const orders = new Map<string,Group>();
  const balances = new Map<string,{closed:boolean;ignoredZero:boolean;open:boolean}>();
  for (const row of rows) {
    if (!row.id || !row.symbol) continue;
    const market = (row.market ?? row.symbol).replace(/\//g,'').toUpperCase();
    if (!/^[A-Z0-9_]{1,40}$/.test(market)) continue;
    const balanceKey = JSON.stringify([row.id,market]);
    const balance = balances.get(balanceKey) ?? {closed:false,ignoredZero:false,open:false};
    balance.closed ||= row.state === 'closed' && row.quantity === 0;
    balance.ignoredZero ||= row.state === 'ignored' && row.quantity === 0;
    balance.open ||= typeof row.quantity === 'number' && row.quantity > 0;
    balances.set(balanceKey,balance);
    for (const order of row.executions ?? []) {
      if (typeof order.orderId !== 'string' || !order.orderId.trim() ||
          (order.side !== 'BUY' && order.side !== 'SELL')) continue;
      const id=JSON.stringify([row.id,order.orderId,order.side]);
      const group=orders.get(id) ?? {campaignId:row.id,market,symbol:row.symbol,orderId:order.orderId,side:order.side,actions:new Set(),fills:[]};
      if (group.market !== market) continue;
      if (order.actionId) group.actions.add(order.actionId);
      if (order.side === 'SELL' && row.mirrorTransitions?.some(t=>t.orderId===order.orderId)) group.actions.add('mirror');
      group.fills.push(...order.fills);
      orders.set(id,group);
    }
  }
  const filled = [...orders].flatMap(([id,order])=>{
    const fills=uniqueFills(order.fills);
    const exchange=fills && amountFromFills(fills);
    return !fills || !exchange ? [] : [{id,order,fills,exchange}];
  });
  const last = new Map<string,typeof filled[number]>();
  const net = new Map<string,{buy:number;sell:number;lastBuy?:LiveMailFill}>();
  for (const item of filled) {
    const key=JSON.stringify([item.order.campaignId,item.order.market]);
    const totals=net.get(key) ?? {buy:0,sell:0};
    const qty=item.fills.reduce((sum,fill)=>sum+fill.quantity,0);
    if (item.order.side === 'BUY' && [...item.order.actions].some(a=>!a.startsWith('binance:'))) {
      totals.buy+=qty;
      const lastBuy=item.fills.at(-1)!;
      if (!totals.lastBuy || byFill(lastBuy,totals.lastBuy)>0) totals.lastBuy=lastBuy;
    }
    if (item.order.side === 'SELL') totals.sell+=qty;
    net.set(key,totals);
    const previous=last.get(key);
    if (!previous || byFill(item.fills.at(-1)!,previous.fills.at(-1)!)>0) last.set(key,item);
  }
  return filled.flatMap(({id,order,fills,exchange}): TradeNotice[]=>{
    const action=[...order.actions].sort(byAction)[0] ?? '';
    // Account reconciliation can attach unrelated acquisitions to an active campaign.
    if (order.side === 'BUY' && (!action || action.startsWith('binance:'))) return [];
    const key=JSON.stringify([order.campaignId,order.market]);
    const balance=balances.get(key);
    const sell=order.side==='SELL';
    const totals=net.get(key);
    // An older executor can report ignored after a native exit if no paper campaign was admitted.
    const verifiedZero=balance?.ignoredZero && totals?.lastBuy && totals.buy > 0 &&
      Math.abs(totals.buy-totals.sell) <= Math.max(totals.buy,totals.sell)*Number.EPSILON*8 &&
      byFill(fills.at(-1)!,totals.lastBuy)>0;
    const fullExit=sell && (balance?.closed || verifiedZero) && !balance?.open && last.get(key)?.id===id ? true
      : sell && (balance?.open || last.get(key)?.id!==id) ? false : undefined;
    return [{id,route:sell?'liveSell':'liveBuy',symbol:order.symbol,at:exchange.at,campaignId:order.campaignId,
      market:order.market,orderId:order.orderId,fillId:fills[0].id,exchange,exchangeFills:fills,
      ...(sell && {sellReason:sellReason(action),fullExit,...(isUsdtMirrorAction(action) && !fullExit && {mirrorReduction:true as const})})}];
  });
}

/** Preserve confirmed fills when an incomplete or older view arrives before delivery. */
export function mergeLiveTradeMail(previous: TradeNotice,incoming: TradeNotice): TradeNotice {
  if (!incoming.exchangeFills || !isLiveTradeMail(incoming)) return incoming;
  if (!previous.exchangeFills) {
    const knownMirror=previous.mirrorReduction || (previous.fullExit === false && previous.sellReason === '镜像止盈');
    return knownMirror && !incoming.fullExit ? {...incoming,mirrorReduction:true,sellReason:'镜像止盈'} : incoming;
  }
  const fills=uniqueFills([...previous.exchangeFills,...incoming.exchangeFills]);
  const exchange=fills && amountFromFills(fills);
  if (!fills || !exchange) return previous;
  const fullExit=previous.fullExit || incoming.fullExit || (previous.fullExit ?? incoming.fullExit);
  const mirror=!fullExit && (previous.mirrorReduction || incoming.mirrorReduction);
  const reason=mirror ? '镜像止盈' : previous.sellReason && incoming.sellReason === '币安已成交，委托来源待核实'
    ? previous.sellReason : incoming.sellReason;
  if (fills.length === previous.exchangeFills.length && fullExit === previous.fullExit &&
      mirror === previous.mirrorReduction && reason === previous.sellReason) return previous;
  return {...incoming,at:exchange.at,exchange,exchangeFills:fills,fillId:fills[0].id,
    ...(isLiveTradeMail(incoming) && incoming.route==='liveSell' && {fullExit,mirrorReduction:mirror ? true : undefined,sellReason:reason})};
}
