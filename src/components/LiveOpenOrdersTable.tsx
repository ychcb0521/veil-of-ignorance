import { useRef, useState } from 'react';
import { Info, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { UsdtOpenOrder, UsdtOpenOrderChange } from '@/lib/fish/usdtOpenOrders';
import type { UsdtPositionTarget } from '@/lib/fish/usdtPositionControls';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { formatBeijingTime } from '@/lib/timeFormat';
import { usdtPositionDecimal } from '@/lib/fish/usdtPositionMirror';

const tabs = { all: '全部', regular: '基础单', algo: '条件委托' } as const;
const types: Record<string, string> = { LIMIT: '限价', MARKET: '市价', STOP: '限价止盈止损', TAKE_PROFIT: '限价止盈止损',
  STOP_MARKET: '市价止盈止损', TAKE_PROFIT_MARKET: '市价止盈止损', TRAILING_STOP_MARKET: '跟踪止损' };
const orderKey = (o: UsdtOpenOrder) => [o.source, o.symbol, o.id].join(':');
const marketPrice = (type: string) => type === 'MARKET' || type.endsWith('_MARKET');
const positive = (value: string) => /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0;
const exchangeUrl = (symbol: string) => 'https://www.binance.com/zh-CN/futures/' + encodeURIComponent(symbol);

function direction(o: UsdtOpenOrder) {
  if (o.positionSide === 'LONG') return o.side === 'BUY' ? '开多' : '平多';
  if (o.positionSide === 'SHORT') return o.side === 'SELL' ? '开空' : '平空';
  if (o.reduceOnly || o.closePosition) return o.side === 'BUY' ? '平空' : '平多';
  return o.side === 'BUY' ? '买入' : '卖出';
}

function triggerCondition(o: UsdtOpenOrder) {
  const basis = o.workingType === 'MARK_PRICE' ? '标记价格' : o.workingType === 'CONTRACT_PRICE' ? '最新价格' : '';
  if (o.type === 'TRAILING_STOP_MARKET') {
    return [o.trigger && '激活价 ' + o.trigger, o.callbackRate && '回调 ' + o.callbackRate + '%'].filter(Boolean).join(' · ') || '--';
  }
  if (!o.trigger || !positive(o.trigger)) return '--';
  const rises = o.type.startsWith('TAKE_PROFIT') ? o.side === 'SELL' : o.side === 'BUY';
  return [basis, rises ? '>=' : '<=', o.trigger].filter(Boolean).join(' ');
}

type Follow = ReturnType<typeof useUsdtFollow>;
type Selection = { orders: UsdtOpenOrder[]; kind: 'cancel' | 'limit' | 'trigger'; price: string; quantity: string };
interface Props {
  orders?: UsdtOpenOrder[];
  status: string;
  stale: boolean;
  follow?: Follow;
  targetFor: (order: UsdtOpenOrder) => UsdtPositionTarget | undefined;
  refresh: () => void;
  onSelectSymbol?: (symbol: string) => void;
}

export function LiveOpenOrdersTable({ orders, status, stale, follow, targetFor, refresh, onSelectSymbol }: Props) {
  const [tab, setTab] = useState<keyof typeof tabs>('all');
  const [selection, setSelection] = useState<Selection>();
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const rows = orders?.filter(o => tab === 'all' || o.source === tab) ?? [];
  const native = follow?.openOrderControls === 1;
  const disabled = busy || stale;
  const canCancel = (o: UsdtOpenOrder) => native || (follow?.positionControls === 1 && !!targetFor(o));
  const editType = (o: UsdtOpenOrder) => o.source === 'regular' && o.type === 'LIMIT' ? 'limit' :
    o.source === 'algo' && ['STOP_MARKET','TAKE_PROFIT_MARKET'].includes(o.type) ? 'trigger' : undefined;
  const open = (list: UsdtOpenOrder[], kind: Selection['kind']) => {
    setMessage('');
    setSelection({ orders: list, kind, price: (kind === 'trigger' ? list[0].trigger : list[0].price) ?? '', quantity: list[0].quantity ?? '' });
  };
  const sameOrder = (o: UsdtOpenOrder) => orders?.some(current => orderKey(current) === orderKey(o) && current.updatedAt === o.updatedAt);
  async function submit() {
    if (inFlight.current || stale || !selection || !follow || !selection.orders.every(sameOrder)) return;
    inFlight.current = true;
    setBusy(true);
    let completed = 0;
    try {
      for (const order of selection.orders) {
        if (selection.kind === 'trigger' || !native) {
          const target = targetFor(order);
          if (!target) throw Error('仓位已变化，请重新同步');
          const action = selection.kind === 'trigger' ? { kind: 'edit-trigger' as const, orderId: order.id,
            previousPrice: order.trigger!, triggerPrice: selection.price, updatedAt: order.updatedAt } : { kind: 'cancel' as const, orderId: order.id };
          const result = await follow.controlPosition({ id: crypto.randomUUID(), target, action }, new AbortController().signal);
          if (result.pending || result.issue) throw Error(result.issue || '等待币安回报，请同步委托');
        } else {
          const action: UsdtOpenOrderChange['action'] = selection.kind === 'limit' ?
            { kind: 'limit', price: selection.price, quantity: selection.quantity } : { kind: 'cancel' };
          await follow.changeOpenOrder({ order, action }, new AbortController().signal);
        }
        completed++;
      }
      setMessage(selection.kind === 'cancel' ? '币安已确认撤销 ' + completed + ' 笔委托' : '币安已确认修改委托');
    } catch (error) {
      setMessage((completed ? '已撤 ' + completed + ' 笔。' : '') + (error instanceof Error ? error.message : '回报待核实，请同步委托'));
    } finally {
      setBusy(false);
      inFlight.current = false;
      setSelection(undefined);
      refresh();
    }
  }
  const edit = (o: UsdtOpenOrder, labelPrefix = '修改订单') => {
    const kind = editType(o);
    if (!kind && o.source !== 'algo') return null;
    const label = labelPrefix + ' ' + o.symbol;
    const icon = <Pencil size={13}/>;
    const cls = 'ml-1 inline-flex align-middle text-muted-foreground hover:text-foreground disabled:opacity-40';
    return kind && native && (kind === 'limit' || targetFor(o))
      ? <button type="button" className={cls} title={label} aria-label={label} disabled={disabled} onClick={() => open([o], kind)}>{icon}</button>
      : <a className={cls} href={exchangeUrl(o.symbol)} target="_blank" rel="noopener noreferrer" title="在币安修改订单" aria-label={label + '（在币安打开）'}>{icon}</a>;
  };
  return <>
    <div className="sticky left-0 flex items-center gap-1 px-3 py-2" aria-label="委托分类">
      {Object.entries(tabs).map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key}
        onClick={() => setTab(key as keyof typeof tabs)} className={'rounded-md px-2 py-1 text-xs font-medium ' +
          (tab === key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}>
        {label}({orders ? orders.filter(o => key === 'all' || o.source === key).length : '—'})</button>)}
      <span title="条件委托达到触发条件后才进入撮合。" aria-label="条件委托说明"><Info size={14} className="text-muted-foreground"/></span>
    </div>
    {message && <p role="status" className="px-4 py-1 text-xs">{message}</p>}
    <table className="w-full min-w-[1120px] text-left text-xs tabular-nums whitespace-nowrap [&_td]:px-3 [&_td]:py-2">
      <thead className="sticky top-0 bg-white text-muted-foreground dark:bg-[#1e2329]"><tr>
        {['时间','合约','类型','方向','价格','数量','成交数量','只减仓','只做Maker','触发条件','止盈/止损','生效时间'].map(label =>
          <th key={label} className="px-3 py-2 font-normal">{label}</th>)}
        <th className="px-3 py-2 font-normal">
          {rows.length > 0 && !rows.every(canCancel) ? <a href={exchangeUrl(rows[0].symbol)} target="_blank" rel="noopener noreferrer" title="在币安全撤">全撤 ↗</a> :
            <button type="button" disabled={stale || busy || !rows.length} onClick={() => open(rows, 'cancel')} className="rounded bg-muted px-2 py-1 text-foreground disabled:opacity-40">全撤</button>}
        </th>
      </tr></thead>
      <tbody>{rows.map(o => {
        const [date,time] = formatBeijingTime(o.createdAt ?? o.updatedAt).split(' ');
        const market = marketPrice(o.type);
        const tif = market ? '-' : o.timeInForce || '--';
        return <tr key={orderKey(o)} className="hover:bg-muted/40" title={'币安订单号 ' + o.id}>
          <td>{date}<br/>{time}</td>
          <td>{onSelectSymbol ? <button type="button" className="hover:underline" onClick={() => onSelectSymbol(o.symbol)}>{o.symbol}</button> : o.symbol}
            <br/><span className="rounded-sm bg-muted px-1">{o.symbol.includes('_') ? '交割' : '永续'}</span></td>
          <td>{types[o.type] ?? o.type}</td><td className={o.side === 'BUY' ? 'text-trading-green' : 'text-trading-red'}>{direction(o)}</td>
          <td>{market ? '市价' : o.price || '--'}{editType(o) === 'limit' && edit(o)}</td>
          <td>{o.closePosition ? '全部平仓' : o.quantity ? usdtPositionDecimal(o.quantity) : '--'}{editType(o) === 'limit' && edit(o, '修改数量')}</td>
          <td>{o.executed == null ? '--' : usdtPositionDecimal(o.executed)}</td>
          <td>{o.reduceOnly || o.closePosition ? '是' : '否'}</td><td>{market ? '否' : o.timeInForce ? (['GTX','RPI'].includes(o.timeInForce) ? '是' : '否') : '--'}</td>
          <td>{triggerCondition(o)}{o.source === 'algo' && edit(o)}</td><td>{o.takeProfit || o.stopLoss ? (o.takeProfit || '--') + ' / ' + (o.stopLoss || '--') : '--'}</td><td>{tif}</td>
          <td>{canCancel(o) ? <button type="button" disabled={disabled} title="撤销挂单" aria-label={'撤销挂单 ' + o.symbol}
            className="text-muted-foreground hover:text-foreground disabled:opacity-40" onClick={() => open([o], 'cancel')}><X size={15}/></button>
            : <a href={exchangeUrl(o.symbol)} target="_blank" rel="noopener noreferrer" title="在币安撤销挂单" aria-label={'在币安撤销挂单 ' + o.symbol}><X size={15}/></a>}</td>
        </tr>;
      })}</tbody>
    </table>
    {!rows.length && <p className="sticky left-0 py-16 text-center text-xs text-muted-foreground">{status || '暂无委托'}</p>}
    {selection && <Dialog open onOpenChange={value => { if (!value && !inFlight.current) setSelection(undefined); }}>
      <DialogContent><DialogHeader><DialogTitle>{selection.kind === 'cancel' ? '撤销实盘委托' : '修改实盘委托'}</DialogTitle>
        <DialogDescription>{selection.orders.length === 1 ? selection.orders[0].symbol + ' · ' + selection.orders[0].id :
          '撤销当前筛选中的 ' + selection.orders.length + ' 笔委托（' + [...new Set(selection.orders.map(o => o.symbol))].join('、') + '）'}</DialogDescription></DialogHeader>
        {selection.kind !== 'cancel' && <label className="grid gap-1 text-sm">{selection.kind === 'trigger' ? '触发价' : '委托价格'}
          <input className="rounded border bg-background p-2" inputMode="decimal" value={selection.price} disabled={busy}
            onChange={e => setSelection({...selection, price:e.target.value})}/></label>}
        {selection.kind === 'limit' && <label className="grid gap-1 text-sm">委托总数量<input className="rounded border bg-background p-2"
          inputMode="decimal" disabled={busy} value={selection.quantity} onChange={e => setSelection({...selection, quantity:e.target.value})}/></label>}
        {selection.kind === 'cancel' && selection.orders.some(o => o.closePosition || o.reduceOnly) && <p className="text-sm">撤单后，这张委托将停止保护仓位。持仓监测仍会按策略执行。</p>}
        {(stale || !selection.orders.every(sameOrder)) && <p role="status">委托状态已变化，请重新同步后确认。</p>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setSelection(undefined)}>返回</Button>
          <Button onClick={() => void submit()} disabled={busy || stale || !selection.orders.every(sameOrder) ||
            (selection.kind !== 'cancel' && !positive(selection.price)) || (selection.kind === 'limit' && !positive(selection.quantity))}>
            {busy ? '等待币安回报' : selection.kind === 'cancel' ? '确认撤单' : '确认修改'}</Button></DialogFooter>
      </DialogContent></Dialog>}
  </>;
}
