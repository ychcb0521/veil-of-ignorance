import { useState, type ReactNode } from 'react';
import { formatBeijingTime } from '@/lib/timeFormat';
import { Info } from 'lucide-react';

const tabs = { all: '全部', regular: '基础单', algo: '条件委托' } as const;

interface Props<T> {
  rows?: readonly T[];
  category: (row: T) => 'regular' | 'algo';
  renderRow: (row: T) => ReactNode;
  cancelAll: (visible: T[]) => ReactNode;
  status?: string;
  message?: string;
}

export function OrderTime({ at }: { at?: number }) {
  const [date, time] = formatBeijingTime(at).split(' ');
  return <div className="space-y-0.5 font-mono tabular-nums">
    <div className="text-[10px] leading-[14px] text-muted-foreground">{date}</div>
    <div>{time}</div>
  </div>;
}

export function OrderContract({ symbol, onSelect }: { symbol: string; onSelect?: (value: string) => void }) {
  return <div className="space-y-0.5">
    {onSelect ? <button type="button" className="font-semibold hover:text-primary hover:underline"
      onClick={() => onSelect(symbol)}>{symbol}</button> : <span className="font-semibold">{symbol}</span>}
    <div><span className="rounded bg-muted px-1 py-px text-[10px] text-muted-foreground">{symbol.includes('_') ? '交割' : '永续'}</span></div>
  </div>;
}

const columns = ['时间', '合约', '类型', '方向', '价格', '数量', '成交数量', '只减仓', '只做 Maker', '触发条件', '止盈/止损', '生效时间'];

export function OpenOrdersTable<T>({ rows, category, renderRow, cancelAll, status, message }: Props<T>) {
  const [tab, setTab] = useState<keyof typeof tabs>('all');
  const visible = rows?.filter(row => tab === 'all' || category(row) === tab) ?? [];
  return <>
    <div className="flex shrink-0 items-center gap-1 border-b border-border/60 bg-background px-3 py-1" aria-label="委托分类">
      {Object.entries(tabs).map(([key, label]) => {
        const count = rows ? rows.filter(row => key === 'all' || category(row) === key).length : '—';
        return <button type="button" key={key} aria-label={`${label}(${count})`} aria-pressed={tab === key}
          onClick={() => setTab(key as keyof typeof tabs)} className={'inline-flex items-baseline gap-1 rounded-md px-2 py-1 text-xs font-medium ' +
            (tab === key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {label}<span className="text-[10px] tabular-nums text-muted-foreground">{count}</span>
        </button>;
      })}
      <span title="条件委托达到触发条件后才执行。" aria-label="条件委托说明"><Info size={13} className="text-muted-foreground"/></span>
    </div>
    {message && <p role="status" className="shrink-0 px-3 py-1 text-xs text-muted-foreground">{message}</p>}
    <div className="min-h-0 min-w-0 flex-1 overflow-auto scrollbar-pro" tabIndex={0} role="region" aria-label="当前委托表格">
      <table aria-label="当前委托" className="w-full min-w-max border-separate border-spacing-0 whitespace-nowrap text-left text-xs leading-4 tabular-nums">
        <thead className="sticky top-0 z-10 bg-background text-[11px] font-medium text-muted-foreground [&_th]:border-b [&_th]:border-border/60 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:font-medium">
          <tr>{columns.map(label => <th key={label} scope="col" className={['价格', '数量', '成交数量'].includes(label) ? 'text-right' : undefined}>{label}</th>)}
            <th scope="col" className="text-center">{cancelAll(visible)}</th></tr>
        </thead>
        <tbody className="[&_td]:h-12 [&_td]:border-b [&_td]:border-border/50 [&_td]:px-2.5 [&_td]:py-1.5 [&_td]:align-middle [&_td:last-child]:text-center">
          {visible.map(renderRow)}
        </tbody>
      </table>
      {!visible.length && <p className="sticky left-0 py-8 text-center text-xs text-muted-foreground">{status || '暂无委托'}</p>}
    </div>
  </>;
}
