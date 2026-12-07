import { usdtIssueText } from '@/lib/fish/usdtIssueText';
import { useId, useState, type ReactNode } from 'react';
import {useQualityTemplateNames} from '@/contexts/QualityTemplateNamesContext';
import { ChevronDown, ChevronRight, RefreshCw, Wallet } from 'lucide-react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import type { useUsdtLiveTrading } from '@/hooks/useUsdtLiveTrading';
import { manualPositionAnchor, type useBinanceManualMonitor } from '@/hooks/useBinanceManualMonitor';
import { formatUTC8 } from '@/lib/timeFormat';
import { usdtAmountText, usdtMirrorKey, usdtMirrorRevision, usdtPositionDecimal, usdtPositionQuantityUnit, usdtPositionValue, usdtSettlementAsset, type UsdtMirrorHistory, type UsdtMirrorPosition } from '@/lib/fish/usdtPositionMirror';
import { fishSubHeading } from './FishSection';
import { binanceManualId } from '@/lib/fish/binanceManualMonitor';
import type { InstantMonitorPlanChoice } from '@/lib/fish/instantMonitorSettings';
import { InstantMonitorSwitchDialog, type InstantMonitorSwitchTarget } from './InstantMonitorSwitchDialog';
import { confirmedUsdtPositionMirrorFills, findUsdtCampaignFollow, usdtLiveCampaignId } from '@/lib/fish/usdtLiveCampaign';
import type { UsdtFollowStatus } from '@/lib/fish/usdtFollow';
import { usdtPositionRiskPct, usdtPositionSummary } from '@/lib/fish/usdtPositionSummary';

const time = (at:number) => formatUTC8(at)+'.'+String(at%1000).padStart(3,'0');
const actionNames = {open:'开仓',add:'加仓',reduce:'减仓'} as const;
type Follow = ReturnType<typeof useUsdtFollow>;
type Live = ReturnType<typeof useUsdtLiveTrading> & { management?: ReturnType<typeof useBinanceManualMonitor> };

export function UsdtPositionRows({live, positions = live.snapshot?.positions ?? [], monitorTemplates, followStatuses = []}:{
  live: Live;
  positions?: readonly UsdtMirrorPosition[];
  monitorTemplates?: readonly InstantMonitorPlanChoice[];
  followStatuses?: readonly UsdtFollowStatus[];
}) {
  const { snapshot, issue, histories } = live;
  const names=useQualityTemplateNames();
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [selectionIssue, setSelectionIssue] = useState('');
  const [target, setTarget] = useState<InstantMonitorSwitchTarget>();
  return <div className="space-y-2 rounded-md border border-border/60 bg-card/60 px-2.5 pb-2.5 pt-1.5 text-[10px]">
    <div className="flex flex-wrap items-center justify-between gap-1.5 text-muted-foreground">
      <span>{snapshot ? '同步于 ' + formatUTC8(snapshot.observedAt) + '（北京）' : '北京时间'}</span>
      <button type="button" onClick={live.retryPositions}
        className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted focus-visible:outline focus-visible:outline-1"><RefreshCw aria-hidden className="h-3 w-3"/>重新同步</button>
    </div>
    {selectionIssue && <p role="alert" className="text-destructive">{selectionIssue}</p>}
    {issue&&<p role="alert" className="text-destructive">{issue}{snapshot?'。以下为上次成功同步的持仓。':''}</p>}
    {live.management?.issue && <p role="status" className="text-muted-foreground">{live.management.issue}</p>}
    {!snapshot&&!issue&&<p role="status">正在读取币安持仓…</p>}
    {snapshot&&!positions.length&&!issue&&<p role="status" className="py-1 text-muted-foreground">当前无实盘持仓</p>}
    {positions.map(position=>{
      const evidence=histories.get(usdtMirrorRevision(position));
      const opening = evidence?.fills[0];
      const managed=live.management?.positions.find(({ position: row }) => row.anchor.symbol === position.symbol &&
        row.anchor.positionSide === position.positionSide && row.anchor.openedAt === evidence?.openedAt);
      const asset = usdtSettlementAsset(position.symbol), unit = usdtPositionQuantityUnit(position.symbol);
      const pnl = Number(position.unrealizedPnl);
      const update = live.management?.switchMonitor;
      const updateFollow = live.management?.switchFollow;
      const linked = opening && position.direction === 'long' ? findUsdtCampaignFollow({ symbol: position.symbol, fills: [opening] }, followStatuses) : undefined;
      const followed = linked?.followMonitorTemplateId ? linked : undefined;
      const manualId = opening && usdtLiveCampaignId({ ...position, fills: [opening] });
      const mirrorFills = confirmedUsdtPositionMirrorFills(evidence, linked ?? managed?.status ?? followStatuses.find(status => status.id === manualId));
      const mirrorPnl = [...mirrorFills.values()].reduce((sum, realized) => sum + realized, 0);
      const templateId = followed?.followMonitorTemplateId;
      const followTemplate = monitorTemplates?.find(template => template.id === templateId);
      const side = position.positionSide;
      const followTarget: InstantMonitorSwitchTarget | undefined = updateFollow && followed && templateId && opening && evidence?.openedAt === opening.at &&
        (side === 'LONG' || side === 'BOTH') ? {
          symbol: position.symbol, current: managed?.position.monitor ?? { templateId, name: followTemplate?.name ?? '原跟单方案', plan: followTemplate?.plan },
          followed: true, allowCurrent: followed.state === 'blocked' && followed.canSwitchFollowMonitor,
          submit: monitor => updateFollow(followed.id, { symbol: position.symbol, positionSide: side, openedAt: opening.at,
            openingTradeId: opening.id, openingOrderId: opening.orderId }, managed?.position.planEpoch ?? 0, monitor),
        } : undefined;
      const riskPlan = managed?.position.monitor.plan ?? followTemplate?.plan;
      const summary = evidence?.fills.length ? usdtPositionSummary(evidence.fills, position.direction, pnl, usdtPositionRiskPct(riskPlan)) : undefined;
      const anchor = managed?.position.anchor ?? manualPositionAnchor(live, position, followStatuses);
      const select = live.management?.select;
      const detached = anchor && live.management?.mappingOnly?.find(row => row.id === binanceManualId(anchor));
      return <PositionDetails key={usdtMirrorKey(position)} evidence={evidence} mirrorFills={mirrorFills} asset={asset} unit={unit}>
        <summary className="cursor-pointer list-none rounded-md px-2 py-1.5 hover:bg-muted/50 focus-visible:outline focus-visible:outline-1 [&::-webkit-details-marker]:hidden">
          {/* 【用户要求】2026-12-07 一行只放关键读数，其余细节展开后查看。 */}
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <ChevronRight aria-hidden className="h-3 w-3 text-muted-foreground group-open:rotate-90"/>
              <span className="font-mono text-[11px] font-semibold">{position.symbol}</span>
              <span className={position.direction==='long'?'text-[var(--chart-profit)]':'text-[var(--chart-loss)]'}>{position.direction==='long'?'多':'空'}</span>
            </span>
            <Reading label="名义仓位" title="币安持仓数量 × 当前标记价">{usdtAmountText(Number(position.quantity)*Number(position.markPrice))}</Reading>
            <Reading label="浮动盈亏" title="余仓浮动盈亏（币安标记价，手续费前）">
              <span className={pnl > 0 ? 'text-[var(--chart-profit)]' : pnl < 0 ? 'text-[var(--chart-loss)]' : ''}>{pnl > 0 ? '+' : ''}{usdtAmountText(pnl)}</span>
            </Reading>
            <Reading label="镜像" title={mirrorFills.size ? '镜像减仓已成交' : '尚未镜像减仓'}>{mirrorFills.size ? '已镜像' : '未镜像'}</Reading>
            <Reading label="加仓" title="实际加仓次数（按委托计）">{summary ? summary.addCount + ' 次' : '—'}</Reading>
            <Reading label="几何仓位 M" title="（1 − αf）× ∏（1 + αₖ），与交易战役同口径">{summary?.geometric != null ? summary.geometric.toFixed(2) + '×' : '—'}</Reading>
            <Reading label="盈亏比 b" title="（已实现 + 余仓浮动盈亏）÷ 初始最大预期亏损 L₀，手续费前">
              <span className={summary?.payoffRatio != null ? summary.payoffRatio > 0 ? 'text-[var(--chart-profit)]' : summary.payoffRatio < 0 ? 'text-[var(--chart-loss)]' : '' : ''}>{summary?.payoffRatio != null ? (summary.payoffRatio > 0 ? '+' : '') + summary.payoffRatio.toFixed(2) : '—'}</span>
            </Reading>
            <Reading label="开仓" title={evidence?.issue}>{evidence?.openedAt ? formatUTC8(evidence.openedAt).slice(5, 16) : evidence ? '未核验' : '核对中…'}</Reading>
            {followed ? <span className="text-primary">系统跟单</span> : managed && <span className={managed.status.state === 'blocked' ? 'text-destructive' : 'text-primary'}>
              {managed.status.state === 'blocked' ? '托管待核对' : managed.position.pending ? '等待成交回报' : '策略托管'}
            </span>}
          </span>
        </summary>
        <div className="hidden flex-wrap gap-x-4 gap-y-0.5 border-t border-border/40 px-3 py-1.5 font-mono text-muted-foreground group-open:flex">
          <span>数量 {usdtPositionDecimal(position.quantity)} {unit}</span>
          <span>均价 {position.entryPrice}</span><span>标记价 {position.markPrice}</span>
          <span>名义仓位 {usdtPositionValue(position.quantity,position.markPrice)} {asset}</span>
          <span>剩余成本 {usdtPositionValue(position.quantity,position.entryPrice)} {asset}</span>
          <span>余仓浮动盈亏 {pnl > 0 ? '+' : ''}{pnl===0?'0':usdtPositionDecimal(position.unrealizedPnl)} {asset}</span>
          {mirrorFills.size > 0 && <span>镜像减仓已实现 {mirrorPnl > 0 ? '+' : ''}{usdtAmountText(mirrorPnl)} {asset}（手续费前）</span>}
          <span title={evidence?.issue}>开仓 {evidence?.openedAt?time(evidence.openedAt):evidence?'未核验':'核对中…'}</span>
          {managed && <span>持仓模板 {names?.forMonitor(managed.position.monitor.plan,managed.position.monitor.templateId)?.name??managed.position.monitor.name}</span>}
          {managed?.status.issue && <span className="text-destructive">{usdtIssueText(managed.status.issue)}</span>}
          {!managed && followed?.issue && <span>{usdtIssueText(followed.issue)}</span>}
        </div>
        {select && !followed && !managed?.position.followBasis && anchor && <div className="px-3 pb-2">
          <button type="button" disabled={selectionBusy || !!issue || (!managed && !live.management?.template)}
            className="rounded border px-2 py-1 text-primary hover:bg-muted disabled:opacity-50"
            title={managed ? '停止算法下单，已挂止盈止损单保留，继续同步币安成交' : '按真实余仓和均价开始监测'}
            onClick={async () => {
              setSelectionBusy(true); setSelectionIssue('');
              try { await select(anchor, !managed, managed ? managed.position.selectionRevision ?? 0 : detached?.revision); }
              catch (error) { setSelectionIssue(error instanceof Error ? error.message : '更新监测失败'); }
              finally { setSelectionBusy(false); }
            }}>{managed ? '解除监测' : '添加监测'}</button>
          {!managed && <span className="ml-2 text-muted-foreground">仅映射成交</span>}
        </div>}
        {monitorTemplates && followTarget && <div className="hidden group-open:block px-3 pb-2">
          <button type="button" disabled={!!issue || !followed?.canSwitchFollowMonitor}
            className="rounded border px-2 py-1 text-primary hover:bg-muted disabled:opacity-50"
            onClick={() => setTarget(followTarget)}>切换持仓监测方案</button>
        </div>}
        {monitorTemplates && managed && !managed.position.followBasis && update && <div className="hidden group-open:block px-3 pb-2">
          <button type="button" disabled={!!issue || managed.status.state !== 'tracking' || !!managed.position.pending}
            className="rounded border px-2 py-1 text-primary hover:bg-muted disabled:opacity-50"
            onClick={() => setTarget({ symbol: position.symbol, current: managed.position.monitor, live: true,
              submit: monitor => update(binanceManualId(managed.position.anchor), managed.position.planEpoch ?? 0, monitor) })}>切换持仓监测方案</button>
        </div>}
      </PositionDetails>;
    })}
    {target && monitorTemplates && <InstantMonitorSwitchDialog target={target} templates={monitorTemplates} close={() => setTarget(undefined)}/>}
  </div>;
}

function Reading({label,title,children}:{label:string;title?:string;children:ReactNode}) {
  return <span title={title} className="inline-flex items-baseline gap-1"><span className="text-muted-foreground">{label}</span><span className="font-mono text-[11px] font-semibold tabular-nums">{children}</span></span>;
}

type PositionFillProps = { evidence?: UsdtMirrorHistory; mirrorFills: ReadonlyMap<string, number>; asset: string; unit: string };

function PositionDetails({children,...fillProps}:PositionFillProps & {children:ReactNode}) {
  const [open,setOpen]=useState(false);
  return <details className="group rounded-md border border-border/60" onToggle={event=>setOpen(event.currentTarget.open)}>
    {children}
    {open&&<PositionFills {...fillProps}/>}
  </details>;
}

function PositionFills({evidence,mirrorFills,asset,unit}:PositionFillProps) {
  const [count,setCount]=useState(100);
  if(!evidence||!evidence.fills.length)return <p className="px-3 py-2 text-muted-foreground">{evidence?.issue??'正在核对实际成交…'}</p>;
  const openOrder = evidence.fills[0]?.orderId;
  return <div className="max-h-64 overflow-auto overscroll-contain">
    <table className="w-full whitespace-nowrap text-left text-[10px]">
      <thead className="sticky top-0 bg-muted"><tr>{['实际成交时间','动作','方向','成交价','仓位数量（'+unit+'）','成交金额（'+asset+'）'].map(label=><th scope="col" className="px-3 py-1" key={label}>{label}</th>)}</tr></thead>
      <tbody>{evidence.fills.slice(0,count).map(fill=><tr key={fill.id} className="border-t font-mono">
        <td className="px-3 py-1">{time(fill.at)}</td><td className="px-3 py-1">{mirrorFills.has(fill.id) ? '镜像减仓' : actionNames[fill.action==='add'&&fill.orderId===openOrder?'open':fill.action]}</td>
        <td className="px-3 py-1">{fill.side==='BUY'?'买':'卖'}</td><td className="px-3 py-1">{fill.price}</td>
        <td className="px-3 py-1">{usdtPositionDecimal(fill.positionQuantity)}</td>
        <td className="px-3 py-1">{usdtPositionValue(fill.positionQuantity,fill.price)}</td>
      </tr>)}</tbody>
    </table>
    {count<evidence.fills.length&&<button type="button" className="w-full p-2 text-center text-primary hover:bg-muted"
      onClick={()=>setCount(value=>value+100)}>显示后续成交（已显示 {count}/{evidence.fills.length}）</button>}
  </div>;
}
export function FishUsdtPositions({follow,live,monitorTemplates}:{follow:Follow;live?:Live;monitorTemplates?:readonly InstantMonitorPlanChoice[]}) {
  const count=follow.connected?live?.snapshot?.positions.length??0:0;
  const hasPosition=count>0;
  const [open, setOpen] = useState(true);
  const id = useId();
  return <section aria-label="币安实盘持仓">
    <h5><button type="button" aria-controls={id} aria-expanded={open} onClick={()=>setOpen(value=>!value)} className={fishSubHeading}>
      <Wallet aria-hidden className="h-3.5 w-3.5 text-muted-foreground"/>币安实盘持仓{hasPosition&&<span className="rounded bg-muted px-1.5 font-mono text-[10px]" aria-label={count+' 笔实盘持仓'}>{count}</span>}<ChevronDown aria-hidden className={'h-3 w-3 text-muted-foreground/70 '+(open?'rotate-180':'')}/>
    </button></h5>
    <div id={id} hidden={!open}>
      {open && (follow.connected && follow.positionMirror === 1 && live ?
        <>
          <UsdtPositionRows live={live} monitorTemplates={monitorTemplates} followStatuses={follow.statuses}/>
          {!follow.campaignMirror && <p className="px-2 pb-1 text-[10px] text-muted-foreground">更新本机执行端后可同步实盘战役。</p>}
        </> :
        <p role="status" className="px-2 pb-2 text-[10px] text-muted-foreground">{follow.connected?'请更新 Windows 本机执行端，再同步持仓。':follow.issue||'请先连接本机 U 本位执行端。'}</p>)}
    </div>
  </section>;
}
