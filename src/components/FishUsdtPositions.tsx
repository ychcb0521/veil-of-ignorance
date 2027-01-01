import { FishStatusLine } from './FishStatusLine';
import { isUsdtTransientIssue, USDT_LIST_CACHED, USDT_LIST_RECHECK, USDT_RATE_LIMIT_TEXT, usdtIssueText } from '@/lib/fish/usdtIssueText';
import { paperLiveDiverged, paperLiveSummary } from '@/lib/fish/paperLiveConsistency';
import { Fragment, lazy, Suspense, useContext, useId, useMemo, useState, type ReactNode } from 'react';
import { PositionChartOpenerContext } from '@/contexts/PositionChartOpenerContext';
import {useQualityTemplateNames} from '@/contexts/QualityTemplateNamesContext';
import { ArrowDown, ArrowUp, CandlestickChart, ChartNetwork, ChevronDown, ChevronRight, RefreshCw, Wallet } from 'lucide-react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import type { useUsdtLiveTrading } from '@/hooks/useUsdtLiveTrading';
import { manualPositionAnchor, type useBinanceManualMonitor } from '@/hooks/useBinanceManualMonitor';
import { formatUTC8 } from '@/lib/timeFormat';
import { usdtAmountText, usdtMirrorKey, usdtMirrorRevision, usdtPositionDecimal, usdtPositionLeverage, usdtPositionQuantityUnit, usdtPositionValue, usdtSettlementAsset, type UsdtMirrorHistory, type UsdtMirrorPosition } from '@/lib/fish/usdtPositionMirror';
import { fishSubHeading } from './FishSection';
import { binanceManualId } from '@/lib/fish/binanceManualMonitor';
import type { InstantMonitorPlanChoice } from '@/lib/fish/instantMonitorSettings';
import { manualLabels } from '@/lib/fish/manualActions';
import { UsdtAdoptionDialog, type UsdtAdoptionConsent } from './UsdtAdoptionDialog';
import { InstantMonitorSwitchDialog, type InstantMonitorSwitchTarget } from './InstantMonitorSwitchDialog';
import { confirmedUsdtPositionMirrorFills, findUsdtCampaignFollow, usdtLiveCampaignId } from '@/lib/fish/usdtLiveCampaign';
import type { UsdtFollowStatus } from '@/lib/fish/usdtFollow';
import { positionOrderRows } from '@/lib/fish/usdtPositionOrders';
import { usdtPositionRiskPct, usdtPositionSummary } from '@/lib/fish/usdtPositionSummary';
import { evaluateTightestStopWithManual, isSystemUsdtOrder } from '@/lib/fish/usdtManualExchangeOrders';

const time = (at:number) => formatUTC8(at)+'.'+String(at%1000).padStart(3,'0');
// 【用户要求】2026-12-07 名义仓位、浮动盈亏只显示两位小数。
const money2 = (amount: number) => Number.isFinite(amount) ? (Math.abs(amount) < 0.005 ? 0 : amount).toFixed(2) : '—';
const signedMoney2 = (amount: number) => (Number.isFinite(amount) && amount >= 0.005 ? '+' : '') + money2(amount);
// 【用户要求】2026-12-07 持仓列表改成表头在上、各列竖向对齐，表头可点击排序。
const POSITION_COLUMNS = [
  { key: 'symbol', label: '合约' }, { key: 'algorithm', label: '算法类型', title: '首仓捕获时命中的捕捞算法' },
  { key: 'notional', label: '名义仓位', title: '币安持仓数量 × 当前标记价' },
  // 【用户要求】2026-12-07 币安实盘持仓还要显示杠杆倍数。
  { key: 'leverage', label: '杠杆', title: '币安实盘杠杆倍数（名义仓位 ÷ 起始保证金）' },
  { key: 'pnl', label: '浮动盈亏', title: '余仓浮动盈亏（币安标记价，手续费前）' }, { key: 'mirror', label: '镜像' },
  { key: 'adds', label: '加仓', title: '实际加仓次数（按委托计）' }, { key: 'geometric', label: '几何仓位 M', title: '最后一次加仓后市值 ÷ 首仓按该成交价折算的市值（USDT）' },
  { key: 'payoff', label: '盈亏比 b', title: '（已实现 + 余仓浮动盈亏）÷ 初始最大预期亏损 L₀，手续费前' },
  { key: 'openedAt', label: '开仓' },
] as const;
type PositionSortKey = typeof POSITION_COLUMNS[number]['key'];
type PositionSort = { key: PositionSortKey; dir: 'asc' | 'desc' };
// 【用户要求】2026-12-07 表格整行铺满，固定列宽靠左排列，右侧留白。
const PositionRadar=lazy(()=>import('./PositionRadar'));
const POSITION_GRID = 'grid w-full min-w-max justify-start grid-cols-[11rem_4rem_3.75rem_2.5rem_3.75rem_2.5rem_2.5rem_5.25rem_3.5rem_5rem_1.5rem_1.5rem] items-center gap-x-2 text-left';
const geometricCell = 'font-semibold text-foreground';
const positionAction = 'inline-flex h-6 w-6 items-center justify-start rounded text-muted-foreground/80 hover:text-foreground focus-visible:text-foreground focus-visible:outline focus-visible:outline-1';
function compactAlgorithm(label: string) {
  return label.split(' · ').map(name => name.replace(/ 原值$/, '')).join('/');
}
function comparePositionValues(a: string | number | undefined, b: string | number | undefined, dir: PositionSort['dir']) {
  // 空值（核对中、未核验）不论升降序都排在最后。
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1;
  const order = typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b), 'zh-CN') : a - b;
  return dir === 'asc' ? order : -order;
}
type Follow = ReturnType<typeof useUsdtFollow>;
type Live = ReturnType<typeof useUsdtLiveTrading> & { management?: ReturnType<typeof useBinanceManualMonitor> };

export function UsdtPositionRows({live, positions = live.snapshot?.positions ?? [], monitorTemplates, openingAlgorithms, radarCampaigns, followStatuses = []}:{
  live: Live;
  positions?: readonly UsdtMirrorPosition[];
  monitorTemplates?: readonly InstantMonitorPlanChoice[];
  openingAlgorithms?: ReadonlyMap<string, string>;
  radarCampaigns?: Follow['radarCampaigns'];
  followStatuses?: readonly UsdtFollowStatus[];
}) {
  const { snapshot, issue, histories } = live;
  const synced = snapshot && formatUTC8(snapshot.observedAt);
  const syncLabel = synced && '同步于 ' + synced + '（北京）';
  const transient = isUsdtTransientIssue(issue);
  const names=useQualityTemplateNames();
  const [binding,setBinding] = useState<UsdtAdoptionConsent>();
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [selectionIssue, setSelectionIssue] = useState('');
  const [target, setTarget] = useState<InstantMonitorSwitchTarget>();
  // 【用户要求】2026-12-07 默认按开仓时间排（新开的在上），点表头可改。
  const openChart = useContext(PositionChartOpenerContext);
  const [radar,setRadar]=useState<string>();
  const [sort, setSort] = useState<PositionSort>({ key: 'openedAt', dir: 'desc' });
  return <div data-compact={!positions.length || undefined} className="fish-positions__rows w-full min-w-0 space-y-1 rounded-md border border-border/60 bg-card/60 p-1.5 text-left text-[10px]">
    <div className="fish-position-sync">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          {synced && <time title={syncLabel} aria-label={syncLabel} className="tabular-nums">
            {synced.slice(0, 10) === formatUTC8(Date.now()).slice(0, 10) ? synced.slice(11) : synced}
          </time>}
          <button type="button" onClick={live.retryPositions} aria-label="重新同步" title="重新同步币安持仓"
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted focus-visible:outline focus-visible:outline-1"><RefreshCw aria-hidden className="h-3 w-3"/>同步</button>
      </div>
      <FishStatusLine label="查看持仓同步完整状态" details={transient && <p>{issue}</p>}>
        {selectionIssue && <p role="alert" className="text-destructive">{selectionIssue}</p>}
        {issue === USDT_LIST_CACHED && snapshot
          ? <p role="status" className="text-muted-foreground" title={issue}>
              {snapshot.positions.length ? '上次 ' + snapshot.positions.length + ' 笔' : '上次空仓'} · 核验中
            </p>
          : issue && (transient
          ? <p role="status" className="text-amber-700 dark:text-amber-400">
              {issue === USDT_RATE_LIMIT_TEXT ? '币安限频' : issue === USDT_LIST_RECHECK ? '持仓与止损核验中' : '核验中'}
              {snapshot && ' · 上次快照'}
            </p>
          : <p role="alert" className="text-destructive">{issue}{snapshot?'。以下为上次成功同步的持仓。':''}</p>)}
        {live.management?.issue && <p role="status" className="text-muted-foreground">{live.management.issue}</p>}
        {!snapshot&&!issue&&<p role="status">读取中</p>}
        {snapshot&&!positions.length&&!issue&&<p role="status" className="py-1 text-muted-foreground">空仓</p>}
      </FishStatusLine>
    </div>
    {positions.length > 0 && <div className="overflow-x-auto"><div className="w-min min-w-full space-y-0.5">
    <div role="row" className={POSITION_GRID + ' border-b border-border/50 px-[5px] pb-0.5 text-muted-foreground'}>
      {POSITION_COLUMNS.map(column => {
        const active = sort.key === column.key;
        return <span key={column.key} role="columnheader" className={column.key === 'symbol' ? 'pl-4' : column.key === 'geometric' ? geometricCell : undefined} aria-sort={active ? sort.dir === 'asc' ? 'ascending' : 'descending' : 'none'}>
          <button type="button" title={'title' in column ? column.title : undefined}
            className={'inline-flex items-center gap-0.5 whitespace-nowrap rounded hover:text-foreground focus-visible:outline focus-visible:outline-1 ' + (active ? 'text-foreground' : '')}
            onClick={() => setSort(current => current.key === column.key ? { key: column.key, dir: current.dir === 'desc' ? 'asc' : 'desc' } : { key: column.key, dir: column.key === 'symbol' || column.key === 'algorithm' ? 'asc' : 'desc' })}>
            {column.label}
            {active && (sort.dir === 'asc' ? <ArrowUp aria-hidden className="h-3 w-3"/> : <ArrowDown aria-hidden className="h-3 w-3"/>)}
          </button>
        </span>;
      })}
      <span role="columnheader">盘面</span>
      <span role="columnheader">战役</span>
    </div>
    {positions.map((position, index)=>{
      const evidence=histories.get(usdtMirrorRevision(position));
      const opening = evidence?.fills[0];
      const managed=live.management?.positions.find(({ position: row }) => row.anchor.symbol === position.symbol &&
        row.anchor.positionSide === position.positionSide && row.anchor.openedAt === evidence?.openedAt);
      const asset = usdtSettlementAsset(position.symbol), unit = usdtPositionQuantityUnit(position.symbol);
      const pnl = Number(position.unrealizedPnl);
      const update = live.management?.switchMonitor;
      const updateFollow = live.management?.switchFollow;
      const linked = opening && position.direction === 'long' ? findUsdtCampaignFollow({ symbol: position.symbol, fills: [opening] }, followStatuses) : undefined;
      const algorithm = linked && opening?.action === 'open' && evidence?.openedAt === opening.at
        ? openingAlgorithms?.get(linked.id) : undefined;
      const followed = linked?.followMonitorTemplateId ? linked : undefined;
      const positionIssue = managed ? managed.status.issue : linked?.issue;
      const alertIssue = !!managed?.status.issue || !!positionIssue?.includes('暂停加仓');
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
      const notional = Number(position.quantity)*Number(position.markPrice);
      const leverage = usdtPositionLeverage(position);
      const entryNum = Number(position.entryPrice);
      const posQtyNum = Number(position.quantity);
      const protectionList = position.protectionOrders ?? [];
      const manualProtections = protectionList.filter(o => o.origin === 'manual' || (o.origin == null && o.clientOrderId !== undefined && !isSystemUsdtOrder(o.clientOrderId)));
      const systemStops = protectionList.filter(o => o.kind === 'sl' && (o.origin === 'system' || isSystemUsdtOrder(o.clientOrderId)));
      const systemStopPrice = systemStops.length
        ? (position.direction === 'long' ? Math.max(...systemStops.map(s => Number(s.triggerPrice))) : Math.min(...systemStops.map(s => Number(s.triggerPrice))))
        : undefined;
      const stopPriority = manualProtections.length > 0 ? evaluateTightestStopWithManual({
        systemPrice: systemStopPrice,
        direction: position.direction,
        entryPrice: entryNum,
        manualStops: manualProtections.filter(o => o.kind === 'sl').map(o => ({
          id: o.id, symbol: position.symbol, origin: 'manual' as const,
          kind: o.orderType === 'TRAILING_STOP_MARKET' ? 'trailing-stop' as const : 'stop' as const,
          label: o.orderType === 'TRAILING_STOP_MARKET' ? '币安手动跟踪止损' : '币安手动止损',
          type: o.orderType ?? 'STOP_MARKET', side: position.direction === 'long' ? 'SELL' as const : 'BUY' as const,
          positionSide: position.positionSide, triggerPrice: Number(o.triggerPrice),
          quantity: o.quantity != null ? Number(o.quantity) : undefined, closePosition: !!o.closePosition,
          reduceOnly: true, workingType: o.workingType, clientOrderId: o.clientOrderId,
          coversFullPosition: !!o.closePosition || (posQtyNum > 0 && o.quantity != null && Number(o.quantity) >= posQtyNum * (1 - 1e-9)),
          distanceFromEntryPct: entryNum > 0 ? ((Number(o.triggerPrice) - entryNum) / entryNum) * 100 : undefined,
        })),
      }) : undefined;
      const manualTps = manualProtections.filter(o => o.kind === 'tp');
      const values: Record<PositionSortKey, string | number | undefined> = {
        symbol: position.symbol, algorithm, notional: Number.isFinite(notional) ? notional : undefined, leverage, pnl: Number.isFinite(pnl) ? pnl : undefined,
        mirror: mirrorFills.size ? 1 : 0, adds: summary?.addCount, geometric: summary?.geometric ?? undefined, payoff: summary?.payoffRatio ?? undefined,
        openedAt: evidence?.openedAt,
      };
      const radarKey=usdtMirrorKey(position)+':'+evidence?.openedAt;
      const show=radar===radarKey;
      const source=show&&linked?radarCampaigns?.find(c=>c.id===linked.id):undefined;
      const capture=source?.frozenMonitor?.admission?.round.instantMonitor?.plan.paperGap?.doubleVeto?.capture;
      return { index, values, node: <Fragment key={usdtMirrorKey(position)}><PositionDetails evidence={evidence} mirrorFills={mirrorFills} asset={asset} unit={unit}>
        <summary className="cursor-pointer list-none rounded-md px-1 py-1 hover:bg-muted/50 focus-visible:outline focus-visible:outline-1 [&::-webkit-details-marker]:hidden">
          {/* 【用户要求】2026-12-07 一行只放关键读数，其余细节展开后查看。 */}
          <span className={POSITION_GRID}>
            <span className="inline-flex min-w-0 items-center gap-1">
              <ChevronRight aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground group-open:rotate-90"/>
              <span title={position.symbol} className="truncate font-mono text-[11px] font-medium text-foreground/85">{position.symbol}</span>
              <button type="button" aria-expanded={show} aria-label={position.symbol+' 趋势雷达'}
                className="shrink-0 rounded border border-primary/40 px-1 text-[10px] text-primary hover:bg-primary/10"
                onClick={e=>{e.preventDefault();e.stopPropagation();setRadar(show?undefined:radarKey);}}>雷达 {show?'▴':'▾'}</button>
              <span className={position.direction==='long'?'text-[var(--chart-profit)] opacity-80':'text-[var(--chart-loss)] opacity-80'}>{position.direction==='long'?'多':'空'}</span>
              {stopPriority?.winner === 'manual' && <span className="rounded bg-amber-500/15 px-1 text-[9px] font-medium text-amber-700 dark:text-amber-300" title="币安手动止损紧于系统模板止损，手动优先生效">手动优先</span>}
              {managed?.status.state === 'blocked' && !followed && <span className="text-destructive/80" title="托管待核对">待核对</span>}
            </span>
            <Cell title={algorithm ?? '暂无可核实的首仓捕捞算法'}>{algorithm ? compactAlgorithm(algorithm) : '—'}</Cell>
            <Cell title={'名义仓位 ' + money2(notional) + ' ' + asset}>{money2(notional)}</Cell>
            <Cell title={leverage ? '杠杆 ' + leverage + ' 倍' : '币安未返回保证金，暂无法确定杠杆'}>{leverage ? leverage + 'x' : '—'}</Cell>
            <Cell title="余仓浮动盈亏（币安标记价，手续费前）">
              <span className={pnl >= 0.005 ? 'text-[var(--chart-profit)] opacity-80' : pnl <= -0.005 ? 'text-[var(--chart-loss)] opacity-80' : ''}>{signedMoney2(pnl)}</span>
            </Cell>
            <Cell title={mirrorFills.size ? '镜像减仓已成交' : '尚未镜像减仓'}>{mirrorFills.size ? '已镜像' : '未镜像'}</Cell>
            <Cell>{summary ? summary.addCount + ' 次' : '—'}</Cell>
            <strong className={geometricCell + ' whitespace-nowrap font-mono text-xs tabular-nums'}>{summary?.geometric != null ? summary.geometric.toFixed(2) + '×' : '—'}</strong>
            <Cell>
              <span className={summary?.payoffRatio != null ? summary.payoffRatio > 0 ? 'text-[var(--chart-profit)] opacity-80' : summary.payoffRatio < 0 ? 'text-[var(--chart-loss)] opacity-80' : '' : ''}>{summary?.payoffRatio != null ? (summary.payoffRatio > 0 ? '+' : '') + summary.payoffRatio.toFixed(2) : '—'}</span>
            </Cell>
            <Cell title={evidence?.issue ?? (evidence?.openedAt ? time(evidence.openedAt) : undefined)}>{evidence?.openedAt ? formatUTC8(evidence.openedAt).slice(5, 16) : evidence ? '未核验' : '核对中…'}</Cell>
            {/* 【用户要求】2026-12-07 每行可进入盘面、打开交易战役（新标签页，不打断本页监测）。 */}
            <span onClick={event => event.stopPropagation()}>
              {openChart && <button type="button" className={positionAction}
                title="打开盘面" aria-label={'打开 ' + position.symbol + ' 盘面'}
                onClick={event => { event.preventDefault(); openChart(position.symbol, undefined, usdtMirrorKey(position)); }}><CandlestickChart aria-hidden strokeWidth={1.6} className="size-4"/></button>}
            </span>
            <span onClick={event => event.stopPropagation()}>
              {manualId ? <a href={'/journal/campaigns/' + encodeURIComponent(manualId)} target="_blank" rel="noopener"
                className={positionAction} title="打开交易战役" aria-label={'打开 ' + position.symbol + ' 交易战役'}
                onClick={event => event.stopPropagation()}><ChartNetwork aria-hidden strokeWidth={1.6} className="size-4"/></a>
                : <span className="inline-flex h-6 items-center text-muted-foreground/40" title="开仓成交核对后可打开交易战役"><ChartNetwork aria-hidden strokeWidth={1.6} className="size-4"/><span className="sr-only">开仓成交核对后可打开交易战役</span></span>}
            </span>
          </span>
        </summary>
        <div className="hidden flex-wrap gap-x-4 gap-y-0.5 border-t border-border/40 px-3 py-1.5 font-mono text-muted-foreground group-open:flex">
          <span>数量 {usdtPositionDecimal(position.quantity)} {unit}</span>
          <span>均价 {position.entryPrice}</span><span>标记价 {position.markPrice}</span>
          <span>剩余成本 {usdtPositionValue(position.quantity,position.entryPrice)} {asset}</span>
          {mirrorFills.size > 0 && <span>镜像减仓已实现 {mirrorPnl > 0 ? '+' : ''}{usdtAmountText(mirrorPnl)} {asset}（手续费前）</span>}
        </div>
        <div className="hidden flex-wrap items-baseline gap-x-4 gap-y-0.5 px-3 pb-1 text-muted-foreground group-open:flex">
          {(followed || managed) && <span>来源 {followed ? '系统跟单' : managed!.status.state === 'blocked' ? '托管待核对' : managed!.position.pending ? '等待成交回报' : '策略托管'}</span>}
          {position.marginMode && <span>保证金模式 {position.marginMode === 'isolated' ? '逐仓' : '全仓'}</span>}
          {managed && <span>持仓模板 {names?.forMonitor(managed.position.monitor.plan,managed.position.monitor.templateId)?.name??managed.position.monitor.name}</span>}
          {positionIssue && <span className={alertIssue ? 'text-destructive' : undefined}>{usdtIssueText(positionIssue)}</span>}
          {/* paper-live-consistency-v1：与模拟盘逐项核对；模拟盘已退出时实盘立即平仓。 */}
          {followed?.paperCheck && <span className={paperLiveDiverged(followed.paperCheck) ? 'text-destructive' : ''}>模拟盘核对 {paperLiveSummary(followed.paperCheck)}</span>}
          {stopPriority && stopPriority.rankedStops.length > 0 && <span className="w-full text-foreground/85" data-testid="live-manual-stop-summary">
            就近止损：{stopPriority.rankedStops.map(s => `${s.effective ? '当前生效 ' : ''}${s.label} ${s.price}${s.distanceFromEntryPct != null ? `(${s.distanceFromEntryPct >= 0 ? '+' : ''}${s.distanceFromEntryPct.toFixed(2)}%)` : ''}`).join(' ｜ ')}
          </span>}
          {manualTps.length > 0 && <span className="w-full text-sky-700 dark:text-sky-300" data-testid="live-manual-tp-summary">
            币安手动止盈：{manualTps.map(tp => `${tp.triggerPrice}${entryNum > 0 ? `(${(((Number(tp.triggerPrice) - entryNum) / entryNum) * 100) >= 0 ? '+' : ''}${(((Number(tp.triggerPrice) - entryNum) / entryNum) * 100).toFixed(2)}%)` : ''} ${tp.closePosition ? '全仓' : tp.quantity ?? ''}`).join(' · ')}
          </span>}
        </div>
        {select && !followed && !managed?.position.followBasis && anchor && <div className="px-3 pb-2">
          <button type="button" disabled={selectionBusy || !!issue || (!managed && !live.management?.template)}
            className="rounded border px-2 py-1 text-primary hover:bg-muted disabled:opacity-50"
            title={managed ? '停止算法下单，已挂止盈止损单保留，继续同步币安成交' : '按真实余仓和均价开始监测'}
            onClick={async () => {
              if (!managed && live.management?.template) {
                if(live.management.controlRevision == null){setSelectionIssue('请重新连接执行器');return;}
                setSelectionIssue('');
                setBinding({anchor,legacyExecutor:live.management.manualActions!==1,template:live.management.template,campaignId:binanceManualId(anchor),
                  owner:live.management.owner,revision:live.management.controlRevision});
                return;
              }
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
        {managed && !managed.position.followBasis && update && <div className="hidden group-open:block px-3 pb-2">
          <button type="button" disabled={!!issue || managed.status.state !== 'tracking' || !!managed.position.pending}
            className="rounded border px-2 py-1 text-primary hover:bg-muted disabled:opacity-50"
            onClick={() => setTarget({ symbol: position.symbol, current: managed.position.monitor, live: true, manual:true, legacyExecutor:live.management?.manualActions!==1, allowCurrent:live.management?.manualActions===1,
              submit: monitor => update(binanceManualId(managed.position.anchor), managed.position.planEpoch ?? 0, monitor) })}>调整托管动作与方案</button>
          <span className="ml-2 text-muted-foreground">{managed.position.monitor.manualActions?.map(k=>manualLabels[k]).join(' · ') ?? '按完整模板'}</span>
        </div>}
      </PositionDetails>
      {show&&<Suspense fallback={<div className="p-3">正在载入趋势雷达…</div>}>
        <PositionRadar key={radarKey} symbol={position.symbol} opened={evidence?.openedAt} caught={source?.frozenMonitor?.admission?.record.sample.source.instantCapture?.at}
          frozen={JSON.stringify(capture??riskPlan?.paperGap?.doubleVeto?.capture)} origin={capture?'首仓冻结方案':'监测方案'}/>
      </Suspense>}</Fragment> };
    }).sort((a, b) => comparePositionValues(a.values[sort.key], b.values[sort.key], sort.dir) || a.index - b.index).map(row => row.node)}
    </div></div>}
    {binding && <UsdtAdoptionDialog consent={binding} busy={selectionBusy} issue={selectionIssue}
      current={live.management?.owner===binding.owner && live.management?.controlRevision===binding.revision &&
        !live.management?.positions.some(r=>binanceManualId(r.position.anchor)===binding.campaignId) &&
        live.management?.template?.templateId===binding.template.templateId && positions.some(p=>{
          const anchor=manualPositionAnchor(live,p,followStatuses);
          return anchor && binanceManualId(anchor)===binding.campaignId;
        })}
      onCancel={()=>{setBinding(undefined);setSelectionIssue('');}}
      onConfirm={async actions=>{
        if(selectionBusy || !live.management)return;
        setSelectionBusy(true);setSelectionIssue('');
        try{await live.management.adopt(binding.anchor,binding.legacyExecutor ? binding.template : {...binding.template,manualActions:actions},binding.revision);setBinding(undefined);}
        catch(e){setSelectionIssue(e instanceof Error?e.message:'绑定失败');}
        finally{setSelectionBusy(false);}
      }}/>}
    {target && <InstantMonitorSwitchDialog target={target} templates={monitorTemplates??[]} close={() => setTarget(undefined)}/>}
  </div>;
}

function Cell({title,children}:{title?:string;children:ReactNode}) {
  return <span title={title} className="truncate font-mono text-[11px] tabular-nums text-foreground/75">{children}</span>;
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
  const orders = useMemo(() => positionOrderRows(evidence?.fills ?? [], mirrorFills), [evidence?.fills, mirrorFills]);
  if (!orders.length) return <p className="px-3 py-2 text-muted-foreground">{evidence?.issue ?? '正在核对实际成交…'}</p>;
  return <div className="max-h-64 overflow-auto overscroll-contain">
    <table aria-label="实际成交（按币安订单汇总）" className="w-full whitespace-nowrap text-left text-[10px]">
      <thead className="sticky top-0 bg-muted"><tr>{['首次成交时间','动作','方向','成交均价','成交数量（'+unit+'）','成交金额（'+asset+'）','成交笔数'].map(label=><th scope="col" className="px-3 py-1" key={label}>{label}</th>)}</tr></thead>
      <tbody>{orders.slice(0,count).map(order=><tr key={order.key} className="border-t font-mono">
        <td className="px-3 py-1" title={`订单号 ${order.orderId || '—'} · 末次成交 ${time(order.lastAt)}`}>{time(order.firstAt)}</td>
        <td className="px-3 py-1">{order.action}</td><td className="px-3 py-1">{order.side==='BUY'?'买':'卖'}</td>
        <td className="px-3 py-1">{order.price}</td><td className="px-3 py-1">{order.quantity}</td>
        <td className="px-3 py-1">{order.value}</td><td className="px-3 py-1">{order.count}</td>
      </tr>)}</tbody>
    </table>
    {count<orders.length&&<button type="button" className="w-full p-2 text-center text-primary hover:bg-muted"
      onClick={()=>setCount(value=>value+100)}>显示后续订单（已显示 {count}/{orders.length}）</button>}
  </div>;
}
export function FishUsdtPositions({follow,live,monitorTemplates}:{follow:Follow;live?:Live;monitorTemplates?:readonly InstantMonitorPlanChoice[]}) {
  const count=follow.connected?live?.snapshot?.positions.length??0:0;
  const hasPosition=count>0;
  const [open, setOpen] = useState(true);
  const id = useId();
  return <section className="fish-positions" aria-label="币安实盘持仓">
    <h5><button type="button" aria-controls={id} aria-expanded={open} onClick={()=>setOpen(value=>!value)} className={fishSubHeading}>
      <Wallet aria-hidden className="h-3.5 w-3.5 text-muted-foreground"/>币安实盘持仓{hasPosition&&<span className="rounded bg-muted px-1.5 font-mono text-[10px]" aria-label={count+' 笔实盘持仓'}>{count}</span>}<ChevronDown aria-hidden className={'h-3 w-3 text-muted-foreground/70 '+(open?'rotate-180':'')}/>
    </button></h5>
    <div id={id} hidden={!open}>
      {open && (follow.connected && follow.positionMirror === 1 && live ?
        <>
          <UsdtPositionRows live={live} radarCampaigns={follow.radarCampaigns} monitorTemplates={monitorTemplates} followStatuses={follow.statuses} openingAlgorithms={follow.openingAlgorithms}/>
          {!follow.campaignMirror && <p className="px-2 pb-1 text-[10px] text-muted-foreground">更新本机执行端后可同步实盘战役。</p>}
          {follow.accountBreaker?.tripped && <p role="status" className="px-2 pb-1 text-[11px] text-destructive">账户已熔断（{follow.accountBreaker.tripped.reason}），请在「条件设置 → 实盘辅助」解除。</p>}
          {follow.exitTakeover?.active && <p role="status" className="px-2 pb-1 text-[11px] text-amber-600 dark:text-amber-400">执行端正在接管退出判定，可在「条件设置 → 实盘辅助」查看详情。</p>}
        </> :
        <p role="status" className="px-2 pb-2 text-[10px] text-muted-foreground">{follow.connected?'请更新 Windows 本机执行端，再同步持仓。':follow.issue||'请先连接本机 U 本位执行端。'}</p>)}
    </div>
  </section>;
}
