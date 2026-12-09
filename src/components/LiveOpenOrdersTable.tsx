import { useRef, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { UsdtOpenOrder, UsdtOpenOrderChange } from '@/lib/fish/usdtOpenOrders';
import type { UsdtMirrorPosition } from '@/lib/fish/usdtPositionMirror';
import type { UsdtPositionTarget } from '@/lib/fish/usdtPositionControls';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { usdtPositionDecimal } from '@/lib/fish/usdtPositionMirror';
import { classifyUsdtExitOrder, evaluateTightestStopWithManual, isSystemUsdtOrder } from '@/lib/fish/usdtManualExchangeOrders';

import { OpenOrdersTable, OrderContract, OrderTime } from './OpenOrdersTable';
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
  positions?: readonly UsdtMirrorPosition[];
  status: string;
  stale: boolean;
  follow?: Follow;
  targetFor: (order: UsdtOpenOrder) => UsdtPositionTarget | undefined;
  refresh: () => void;
  onSelectSymbol?: (symbol: string) => void;
}

export function LiveOpenOrdersTable({ orders, positions, status, stale, follow, targetFor, refresh, onSelectSymbol }: Props) {
  const [selection, setSelection] = useState<Selection>();
  const [inspectKey, setInspectKey] = useState<string>();
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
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
  const matchPosition = (o: UsdtOpenOrder) => positions?.find(p => p.symbol === o.symbol
    && (p.positionSide === o.positionSide || o.positionSide === 'BOTH' || p.positionSide === 'BOTH'));
  const classifyRow = (o: UsdtOpenOrder) => {
    const pos = matchPosition(o);
    return classifyUsdtExitOrder(o, pos
      ? { symbol: pos.symbol, direction: pos.direction, positionSide: pos.positionSide, quantity: Number(pos.quantity), entryPrice: Number(pos.entryPrice) }
      : { symbol: o.symbol, direction: o.side === 'SELL' ? 'long' : 'short', positionSide: o.positionSide });
  };
  const priorityForOrder = (o: UsdtOpenOrder) => {
    const pos = matchPosition(o);
    const direction = pos?.direction ?? (o.side === 'SELL' ? 'long' : 'short');
    const sameSymbolOrders = (orders ?? []).filter(item => item.symbol === o.symbol);
    const classified = sameSymbolOrders.map(item => classifyRow(item)).filter((item): item is NonNullable<typeof item> => !!item);
    const manualStops = classified.filter(item => item.origin === 'manual' && (item.kind === 'stop' || item.kind === 'trailing-stop'));
    const systemStops = classified.filter(item => item.origin === 'system' && item.kind === 'stop' && item.triggerPrice != null);
    const systemPrice = systemStops.length
      ? (direction === 'long' ? Math.max(...systemStops.map(s => s.triggerPrice!)) : Math.min(...systemStops.map(s => s.triggerPrice!)))
      : undefined;
    return evaluateTightestStopWithManual({
      systemPrice,
      manualStops,
      direction,
      entryPrice: pos ? Number(pos.entryPrice) : undefined,
    });
  };
  const inspectedOrder = inspectKey ? orders?.find(o => orderKey(o) === inspectKey) : undefined;
  const inspectedClass = inspectedOrder ? classifyRow(inspectedOrder) : undefined;
  const inspectedPriority = inspectedOrder ? priorityForOrder(inspectedOrder) : undefined;
  const inspectedPos = inspectedOrder ? matchPosition(inspectedOrder) : undefined;

  return <>
    <OpenOrdersTable rows={orders} category={order => order.source} status={status} message={message}
      cancelAll={rows => rows.length > 0 && !rows.every(canCancel) ? <a href={exchangeUrl(rows[0].symbol)} target="_blank" rel="noopener noreferrer" title="在币安全撤">全撤 ↗</a> :
            <button type="button" disabled={stale || busy || !rows.length} onClick={() => open(rows, 'cancel')} className="rounded bg-muted px-2 py-1 text-foreground disabled:opacity-40">全撤</button>}
      renderRow={o => {
        const market = marketPrice(o.type);
        const tif = market ? '-' : o.timeInForce || '--';
        const classified = classifyRow(o);
        const priority = classified && (classified.kind === 'stop' || classified.kind === 'trailing-stop') ? priorityForOrder(o) : undefined;
        const isTopManual = priority?.winner === 'manual' && priority.activeManualStop?.id === o.id;
        return <tr key={orderKey(o)} className="bg-muted/25 hover:bg-muted/50" title={'币安订单号 ' + o.id}>
          <td><OrderTime at={o.createdAt ?? o.updatedAt}/></td>
          <td><OrderContract symbol={o.symbol} onSelect={onSelectSymbol}/></td>
          <td>
            <span>{types[o.type] ?? o.type}</span>
            {classified && <span className={`ml-1.5 inline-block rounded px-1 py-0.5 text-[10px] font-medium ${
              classified.origin === 'manual'
                ? isTopManual ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300' : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : 'bg-muted text-muted-foreground'
            }`}>
              {isTopManual ? '手动优先 · 当前生效' : classified.origin === 'manual' ? classified.label : '系统托管'}
            </span>}
          </td><td className={o.side === 'BUY' ? 'text-trading-green' : 'text-trading-red'}>{direction(o)}</td>
          <td className="text-right">{market ? '市价' : o.price || '--'}{editType(o) === 'limit' && edit(o)}</td>
          <td className="text-right">{o.closePosition ? '全部平仓' : o.quantity ? usdtPositionDecimal(o.quantity) : '--'}{editType(o) === 'limit' && edit(o, '修改数量')}</td>
          <td className="text-right">{o.executed == null ? '--' : usdtPositionDecimal(o.executed)}</td>
          <td>{o.reduceOnly || o.closePosition ? '是' : '否'}</td><td>{market ? '否' : o.timeInForce ? (['GTX','RPI'].includes(o.timeInForce) ? '是' : '否') : '--'}</td>
          <td>{triggerCondition(o)}{o.source === 'algo' && edit(o)}</td><td>{o.takeProfit || o.stopLoss ? (o.takeProfit || '--') + ' / ' + (o.stopLoss || '--') : '--'}</td><td>{tif}</td>
          <td className="whitespace-nowrap">
            {classified && <button type="button" onClick={() => setInspectKey(orderKey(o))} className="mr-2 text-muted-foreground hover:text-foreground">查看保护</button>}
            {canCancel(o) ? <button type="button" disabled={disabled} title="撤销挂单" aria-label={'撤销挂单 ' + o.symbol}
            className="text-muted-foreground hover:text-foreground disabled:opacity-40" onClick={() => open([o], 'cancel')}><X size={15}/></button>
            : <a href={exchangeUrl(o.symbol)} target="_blank" rel="noopener noreferrer" title="在币安撤销挂单" aria-label={'在币安撤销挂单 ' + o.symbol}><X size={15}/></a>}</td>
        </tr>;
      }}/>
    {inspectedOrder && inspectedClass && <Dialog open onOpenChange={v => { if (!v) setInspectKey(undefined); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{inspectedOrder.symbol} · {inspectedClass.label}</DialogTitle>
          <DialogDescription>
            {isSystemUsdtOrder(inspectedOrder.clientOrderId) ? '系统托管委托（veil-）' : '币安手动委托 · 纳入就近止损保护体系（系统严禁自动撤改）'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 text-sm">
          <p>触发价　<span className="font-mono">{inspectedOrder.trigger ?? inspectedOrder.price ?? '--'}</span>
            {inspectedClass.distanceFromEntryPct != null && <span className="ml-2 text-xs text-muted-foreground">（距开仓均价 {inspectedClass.distanceFromEntryPct >= 0 ? '+' : ''}{inspectedClass.distanceFromEntryPct.toFixed(2)}%）</span>}
          </p>
          <p>数量　{inspectedOrder.closePosition ? '全部平仓（closePosition）' : inspectedOrder.quantity ? usdtPositionDecimal(inspectedOrder.quantity) : '--'}</p>
          {inspectedPos && <p>当前持仓　{inspectedPos.direction === 'long' ? '多' : '空'} {usdtPositionDecimal(inspectedPos.quantity)} · 开仓均价 {inspectedPos.entryPrice}</p>}
          {inspectedPriority && inspectedPriority.rankedStops.length > 0 && <div className="mt-1 space-y-1 border-t border-border/60 pt-2 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">就近止损保护排序（手动优先 · {inspectedPriority.version}）</p>
            <ul className="space-y-1">
              {inspectedPriority.rankedStops.map((item, idx) => (
                <li key={`${idx}-${item.origin}-${item.price}`} className="flex items-start justify-between gap-2">
                  <span className={item.effective ? 'font-medium text-foreground' : ''}>
                    {item.effective ? (item.origin === 'manual' ? '★ 手动优先 · 当前生效 · ' : '★ 当前生效 · ') : ''}
                    {item.label}
                    {item.closePosition ? '（全仓）' : item.quantity != null ? `（${item.quantity}）` : ''}
                  </span>
                  <span className="shrink-0 font-mono">
                    {item.price}
                    {item.distanceFromEntryPct != null ? ` (${item.distanceFromEntryPct >= 0 ? '+' : ''}${item.distanceFromEntryPct.toFixed(2)}%)` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>}
        </div>
      </DialogContent>
    </Dialog>}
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
