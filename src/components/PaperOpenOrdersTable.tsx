import { useRef, useState, type ReactNode } from 'react';
import { Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { OpenOrdersTable, OrderContract, OrderTime } from './OpenOrdersTable';
import { formatPrice } from '@/lib/formatters';
import { restingOrderSize } from '@/lib/restingOrderSize';
import { isCoinSettled } from '@/lib/tradingSettlement';
import type { PaperCondition } from '@/lib/fish/instantPendingConditions';
import { plainDecimal } from '@/lib/fish/plainDecimal';
import type { PendingOrder } from '@/types/trading';

export type PaperOrder = {
  symbol: string; order: PendingOrder; badges: ReactNode; quantityDetail: ReactNode;
  cancel: () => void | Promise<void>;
  amend?: (price: number, quantity: number) => void | Promise<void>;
};

type Row = { symbol: string; at: number; key: string } & ({ ticket: PaperOrder; condition?: undefined } | { condition: PaperCondition; ticket?: undefined });
const basic = (o: PendingOrder) => ['LIMIT','POST_ONLY','MARKET','SCALED'].includes(o.type);
const orderType = (o: PendingOrder) => o.reduceKind || o.type === 'MARKET_TP_SL' ? '市价止盈止损' :
  o.type === 'CONDITIONAL' ? (o.conditionalExecType === 'LIMIT' ? '限价条件单' : '市价条件单') :
  ({ LIMIT: '限价', POST_ONLY: '限价', LIMIT_TP_SL: '限价止盈止损', TRAILING_STOP: '跟踪止损', TWAP: 'TWAP', SCALED: '分段限价', MARKET: '市价' } as Record<string,string>)[o.type] ?? o.type;
const triggerText = (o: PendingOrder, symbol: string) => {
  if (o.type === 'TRAILING_STOP') return [o.stopPrice > 0 && '激活价 ' + formatPrice(o.stopPrice,symbol), o.callbackRate && '回调 ' + o.callbackRate + '%'].filter(Boolean).join(' · ') || '--';
  return o.stopPrice > 0 ? ['最新价格', o.operator ?? (o.triggerDirection === 'UP' ? '>=' : o.triggerDirection === 'DOWN' ? '<=' : ''), formatPrice(o.stopPrice,symbol)].join(' ') : '--';
};
const paperTriggerPrice = (condition: PaperCondition) => condition.kind === 'mirror'
  ? plainDecimal(condition.price) ?? '--' : formatPrice(condition.price,condition.symbol);
function sameOrder(a: PendingOrder, b: PendingOrder) {
  return a.id === b.id && a.status === b.status && a.createdAt === b.createdAt && a.price === b.price &&
    a.stopPrice === b.stopPrice && a.quantity === b.quantity && a.twapFilledQty === b.twapFilledQty;
}

export function PaperOpenOrdersTable({ tickets, conditions, onSelectSymbol }: {
  tickets: PaperOrder[]; conditions: PaperCondition[]; onSelectSymbol?: (symbol: string) => void;
}) {
  const [detailsKey,setDetailsKey] = useState<string>();
  const details = detailsKey ? conditions.find(c => c.key === detailsKey) : undefined;
  const [selection,setSelection] = useState<{items: PaperOrder[]; edit: boolean}>();
  const [price,setPrice] = useState('');
  const [quantity,setQuantity] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const locked = useRef(false);
  const latestTickets = useRef(tickets);
  latestTickets.current = tickets;
  const rows: Row[] = [
    ...tickets.map(ticket => ({key: JSON.stringify([ticket.symbol,ticket.order.id]), at:ticket.order.createdAt, symbol:ticket.symbol, ticket})),
    ...conditions.map(condition => ({key:'rule-'+condition.key, at:condition.at, symbol:condition.symbol, condition})),
  ];
  rows.sort((a,b) => b.at-a.at);
  function select(items: PaperOrder[], edit = false) {
    const o = items[0].order;
    setPrice(String(basic(o) ? o.price : o.stopPrice));
    setQuantity(String(o.quantity));
    setMessage('');
    setSelection({items,edit});
  }
  const current = (item: PaperOrder) => latestTickets.current.find(t => t.symbol === item.symbol && sameOrder(t.order,item.order));
  const stale = selection?.items.some(item => !current(item));
  async function submit() {
    if (!selection || locked.current || stale) return;
    locked.current = true;
    setBusy(true);
    let done = 0;
    try {
      for (const item of selection.items) {
        const t = current(item);
        if (!t) throw Error('委托已变化，请重新选择');
        if (selection.edit) {
          if (!t.amend) throw Error('此委托已无法修改');
          await t.amend(Number(price),Number(quantity));
        } else await t.cancel();
        done++;
      }
      setMessage(selection.edit ? '模拟委托已修改' : '已撤销 ' + done + ' 笔模拟委托');
    } catch (e) {
      setMessage((done ? '已撤销 ' + done + ' 笔。' : '') + (e instanceof Error ? e.message : '操作失败，请重试'));
    } finally {
      locked.current = false;
      setBusy(false);
      setSelection(undefined);
    }
  }
  const editButton = (t: PaperOrder, label: string) => t.amend && <button type="button" disabled={busy} title={label}
    aria-label={label+' '+t.symbol} onClick={()=>select([t],true)} className="ml-1 inline-flex align-middle text-muted-foreground hover:text-foreground"><Pencil size={13}/></button>;
  const numeric = (s: string) => /^\d+(?:\.\d+)?$/.test(s) && Number.isFinite(Number(s)) && Number(s)>0;
  const editingLimit = selection?.edit && basic(selection.items[0].order);
  return <>
    <OpenOrdersTable rows={rows} category={r => r.ticket && basic(r.ticket.order) ? 'regular' : 'algo'} message={message}
      cancelAll={visible => {
        const items = visible.flatMap(r => r.ticket ? [r.ticket] : []);
        return <button type="button" disabled={busy || !items.length} onClick={()=>select(items)}
          className="rounded bg-muted px-2 py-1 text-foreground disabled:opacity-40">全撤</button>;
      }}
      renderRow={({key,symbol,at,ticket,condition}) => {
        const o = ticket?.order;
        const buy = o?.side === 'LONG';
        const reduce = o ? !!o.reduceOnly : true;
        const limitPrice = o && (o.type === 'CONDITIONAL' ? o.conditionalExecType === 'LIMIT' && o.conditionalLimitPrice
          : o.type === 'TRAILING_STOP' ? o.trailingExecType === 'LIMIT' && o.trailingLimitPrice
          : ['LIMIT','LIMIT_TP_SL','POST_ONLY','SCALED'].includes(o.type) && o.price);
        const unit = symbol.replace(/\/?(?:USDT|USDC|USD)$/,'');
        const units = o ? restingOrderSize(o).units : condition?.quantity;
        const quantityText = units == null || (o && isCoinSettled(o)) ? null
          : units.toLocaleString('en-US', { maximumFractionDigits: 12 }) + ' ' + unit;
        const conditionText = condition && (condition.kind === 'stop' ? '≤ ' : '≥ ') + paperTriggerPrice(condition);
        return <tr key={key} className="bg-muted/25 hover:bg-muted/50">
          <td><OrderTime at={at}/></td>
          <td><OrderContract symbol={symbol} onSelect={onSelectSymbol}/></td>
          <td>{o ? orderType(o) : condition?.kind === 'stop' ? '模拟止损' : '模拟镜像止盈'}
            {condition?.kind==='mirror' && <span className="ml-1 text-xs text-muted-foreground">{condition.mirrorSource==='pre-armed'?'已模拟预挂':'监测条件'}</span>}{ticket?.badges}</td>
          <td className={buy ? 'text-trading-green' : 'text-trading-red'}>{reduce ? buy ? '平空' : '平多' : buy ? '开多' : '开空'}</td>
          <td className="text-right">{typeof limitPrice === 'number' && limitPrice > 0 ? formatPrice(limitPrice,symbol) : '市价'}{ticket && basic(ticket.order) && editButton(ticket,'修改价格')}</td>
          <td className="text-right">{o?.reducePercentage === 100 ? '全部平仓' : quantityText}
            {ticket && basic(ticket.order) && editButton(ticket,'修改数量')}{ticket?.quantityDetail}</td>
          <td className="text-right">{o && basic(o) ? '0' : o?.twapFilledQty ?? '--'}</td><td>{reduce ? '是' : '否'}</td><td>{o?.type === 'POST_ONLY' ? '是' : '否'}</td>
          <td><span className="inline-block max-w-72 truncate align-middle" title={condition?.label}>{o ? triggerText(o,symbol) : conditionText}</span>
            {ticket && !basic(ticket.order) && editButton(ticket,'修改触发价')}</td>
          <td>{o?.attachedTpPrice || o?.attachedSlPrice ? (o.attachedTpPrice || '--') + ' / ' + (o.attachedSlPrice || '--') : '--'}</td>
          <td>{o?.type === 'POST_ONLY' ? 'GTX' : limitPrice ? 'GTC' : '--'}</td>
          <td>{ticket ? <button disabled={busy} aria-label={'撤销挂单 '+symbol} title="撤销挂单" className="text-muted-foreground hover:text-foreground" onClick={()=>select([ticket])}><X size={15}/></button> :
            <button onClick={()=>setDetailsKey(condition?.key)} className="text-muted-foreground hover:text-foreground">查看保护</button>}</td>
        </tr>;
      }}/>
    {details && <Dialog open onOpenChange={v=>{if (!v) setDetailsKey(undefined);}}><DialogContent>
      <DialogHeader><DialogTitle>{details.symbol} · {details.kind === 'stop' ? '模拟止损' : '模拟镜像止盈'}</DialogTitle><DialogDescription>{details.label}</DialogDescription></DialogHeader>
      <div className="grid gap-2 text-sm"><p>{details.mirrorSource==='monitor'?'监测参考价':'当前生效触发价'}　<span className="font-mono">{paperTriggerPrice(details)}</span></p>
      <p>方向　平多</p><p>数量　{details.quantity.toLocaleString('en-US',{maximumFractionDigits:12})}</p>
      {details.kind === 'stop' && details.candidates && details.candidates.length > 1 && <div className="mt-1 space-y-1 border-t border-border/60 pt-2 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">在效触价止损线（取最高价先触发）</p>
        <ul className="space-y-1">
          {details.candidates.map((item, idx) => <li key={`${idx}-${item.label}`} className="flex items-start justify-between gap-2">
            <span className={idx === 0 ? 'font-medium text-foreground' : ''}>{idx === 0 ? '★ ' : ''}{item.label}</span>
            <span className="shrink-0 font-mono">{formatPrice(item.price, details.symbol)}</span>
          </li>)}
        </ul>
      </div>}
      </div>
    </DialogContent></Dialog>}
    {selection && <Dialog open onOpenChange={v=>{if (!v && !locked.current) setSelection(undefined);}}><DialogContent>
      <DialogHeader><DialogTitle>{selection.edit ? '修改模拟委托' : '撤销模拟委托'}</DialogTitle>
        <DialogDescription>{selection.items.length} 笔 · {[...new Set(selection.items.map(t=>t.symbol))].join('、')}</DialogDescription></DialogHeader>
      {selection.edit && <label className="grid gap-1 text-sm">{editingLimit ? '委托价格' : '触发价'}
        <input className="rounded border bg-background p-2" inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/></label>}
      {editingLimit && <label className="grid gap-1 text-sm">委托总数量<input className="rounded border bg-background p-2" inputMode="decimal" value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>}
      {stale && <p role="status">委托状态已变化，请重新选择。</p>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setSelection(undefined)}>返回</Button>
        <Button disabled={busy || stale || (selection.edit && (!numeric(price) || (editingLimit && !numeric(quantity))))}
          onClick={()=>void submit()}>{selection.edit ? '确认修改' : '确认撤单'}</Button></DialogFooter>
    </DialogContent></Dialog>}
  </>;
}
