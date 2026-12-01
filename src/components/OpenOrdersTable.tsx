import type { UsdtOpenOrder } from '@/lib/fish/usdtOpenOrders';
import type { PaperCondition } from '@/lib/fish/instantPendingConditions';
import { formatAmount, formatPrice } from '@/lib/formatters';
import { formatBeijingTime } from '@/lib/timeFormat';
import { usdtPositionDecimal } from '@/lib/fish/usdtPositionMirror';
import type { ReactNode } from 'react';

const types: Record<string,string> = { LIMIT:'限价', MARKET:'市价', STOP:'限价止损', STOP_MARKET:'市价止损',
  TAKE_PROFIT:'限价止盈', TAKE_PROFIT_MARKET:'市价止盈', TRAILING_STOP_MARKET:'跟踪止损' };
const statuses: Record<string,string> = { NEW:'已挂单', PARTIALLY_FILLED:'部分成交', TRIGGERING:'触发中', TRIGGERED:'已触发' };
function Table({headers, children}: {headers: string[]; children: ReactNode}) {
  return <table className="w-full text-left text-xs tabular-nums whitespace-nowrap [&_td]:px-3 [&_td]:py-2">
    <thead className="sticky top-0 bg-background text-muted-foreground"><tr>{headers.map(h =>
      <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead><tbody className="divide-y">{children}</tbody></table>;
}
const price = (v?: string) => v && Number(v) > 0 ? usdtPositionDecimal(v) : '—';
export function LiveOpenOrdersTable({orders}: {orders: UsdtOpenOrder[]}) {
  return <Table headers={['合约','委托类型','方向','委托价','触发价','委托数量','已成交','状态','更新时间','币安订单号']}>
    {orders.map(o => <tr key={[o.source,o.symbol,o.id].join(':')}>
      <td>{o.symbol}</td><td>{types[o.type] ?? o.type}{o.reduceOnly && ' · 只减仓'}</td>
      <td>{o.side === 'BUY' ? '买入' : '卖出'}{o.positionSide === 'LONG' ? ' · 多仓' : o.positionSide === 'SHORT' ? ' · 空仓' : ''}</td>
      <td>{price(o.price)}</td><td>{price(o.trigger)}{o.workingType && Number(o.trigger) > 0 && (o.workingType === 'MARK_PRICE' ? ' · 标记价格' : ' · 合约价格')}{o.callbackRate && ' · 回调 ' + o.callbackRate + '%'}</td>
      <td>{o.closePosition ? '全部平仓' : o.quantity == null ? '—' : usdtPositionDecimal(o.quantity)}</td>
      <td>{o.executed == null ? '—' : usdtPositionDecimal(o.executed)}</td><td>{statuses[o.status] ?? o.status}</td>
      <td>{o.updatedAt ? formatBeijingTime(o.updatedAt) : '—'}</td><td>{o.id}</td>
    </tr>)}</Table>;
}
export function PaperConditionsTable({rows}: {rows: PaperCondition[]}) {
  return <Table headers={['合约','持仓算法条件','方向','触发价','数量']}>
    {rows.map(r => <tr key={r.key}><td>{r.symbol}</td><td>{r.label}</td><td>{r.side === 'buy' ? '买入' : '卖出'}</td>
      <td>{r.price == null ? '按策略判定' : formatPrice(r.price,r.symbol)}</td><td>{formatAmount(r.quantity)}</td></tr>)}
  </Table>;
}
