import type { PaperCondition } from '@/lib/fish/instantPendingConditions';
import { formatAmount, formatPrice } from '@/lib/formatters';
import type { ReactNode } from 'react';

function Table({headers, children}: {headers: string[]; children: ReactNode}) {
  return <table className="w-full text-left text-xs tabular-nums whitespace-nowrap [&_td]:px-3 [&_td]:py-2">
    <thead className="sticky top-0 bg-background text-muted-foreground"><tr>{headers.map(h =>
      <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead><tbody className="divide-y">{children}</tbody></table>;
}
export function PaperConditionsTable({rows}: {rows: PaperCondition[]}) {
  return <Table headers={['合约','持仓算法条件','方向','触发价','数量']}>
    {rows.map(r => <tr key={r.key}><td>{r.symbol}</td><td>{r.label}</td><td>{r.side === 'buy' ? '买入' : '卖出'}</td>
      <td>{r.price == null ? '按策略判定' : formatPrice(r.price,r.symbol)}</td><td>{formatAmount(r.quantity)}</td></tr>)}
  </Table>;
}
