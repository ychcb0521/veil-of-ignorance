import { useState, type ReactNode } from 'react';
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

export function OpenOrdersTable<T>({ rows, category, renderRow, cancelAll, status, message }: Props<T>) {
  const [tab, setTab] = useState<keyof typeof tabs>('all');
  const visible = rows?.filter(row => tab === 'all' || category(row) === tab) ?? [];
  return <>
    <div className="sticky left-0 flex items-center gap-1 px-3 py-2" aria-label="委托分类">
      {Object.entries(tabs).map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key}
        onClick={() => setTab(key as keyof typeof tabs)} className={'rounded-md px-2 py-1 text-xs font-medium ' +
          (tab === key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}>
        {label}({rows ? rows.filter(row => key === 'all' || category(row) === key).length : '—'})</button>)}
      <span title="条件委托达到触发条件后才执行。" aria-label="条件委托说明"><Info size={14} className="text-muted-foreground"/></span>
    </div>
    {message && <p role="status" className="px-4 py-1 text-xs">{message}</p>}
    <table className="w-full min-w-[1120px] text-left text-xs tabular-nums whitespace-nowrap [&_td]:px-3 [&_td]:py-2">
      <thead className="sticky top-0 bg-white text-muted-foreground dark:bg-[#1e2329]"><tr>
        {['时间','合约','类型','方向','价格','数量','成交数量','只减仓','只做Maker','触发条件','止盈/止损','生效时间'].map(label =>
          <th key={label} className="px-3 py-2 font-normal">{label}</th>)}
        <th className="px-3 py-2 font-normal">{cancelAll(visible)}</th>
      </tr></thead>
      <tbody>{visible.map(renderRow)}</tbody>
    </table>
    {!visible.length && <p className="sticky left-0 py-16 text-center text-xs text-muted-foreground">{status || '暂无委托'}</p>}
  </>;
}
