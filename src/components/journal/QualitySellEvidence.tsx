import { reportFills } from '@/lib/fish/reportFills';
import {mirrorLabel} from '@/lib/fish/qualityMirror';
import {sellThresholdText} from '@/lib/fish/qualityDownCross';
import { additionStructureEvidenceLabel } from '@/lib/fish/qualityAdditionStructure';
import { HOLDING_LEDGER_ADDITION_VERSION } from '@/lib/fish/qualityHoldingLedger';
import {FishHoldingImpulse1115Evidence} from '../FishHoldingImpulse1115Evidence';
import { GuardPlusEvidence } from './deepDig/GuardPlusEvidence';
import {holdingVetoLabel, holdingVetoName} from '@/lib/fish/qualityVeto';
import {qualityAdditionFills,qualityAdditionRoundLimit} from '@/lib/fish/qualityAddition';
import type { TradeCampaign } from '@/types/journal';
import { chartFeatureDef } from '@/lib/featureSource';
import { definitionKey } from '@/lib/deepDig/features';
import { formatUTC8 } from '@/lib/timeFormat';
import { PRE_MIRROR_STATIC_SELL_VERSION, ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL, STATIC_DRAWDOWN_SELL_LABEL, STATIC_DRAWDOWN_SELL_VERSION } from '@/lib/fish/qualityStaticDrawdownSell';

type SellEvidence = NonNullable<TradeCampaign['comparison']>['sellEvidence'];
export function QualitySellTiming({ evidence }: { evidence: SellEvidence }) {
  if (!evidence || evidence.confirmedAt == null || !Number.isFinite(evidence.confirmedAt) || evidence.reading == null || !Number.isFinite(evidence.reading)) return null;
  if (evidence.triggerCause?.kind === 'sell-static-drawdown') {
    const cause = evidence.triggerCause;
    return <aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-sell-timing">
      <b className="font-medium">卖出算法 · {STATIC_DRAWDOWN_SELL_LABEL}</b>
      <p className="font-mono">{evidence.reading.toPrecision(9)}% ≥ {cause.threshold}% · {formatUTC8(evidence.executedAt ?? evidence.confirmedAt)}</p>
      <p>{evidence.triggerAtOpen ? '开盘跳空越过止损线，按开盘价模拟成交。' : '分钟内触及首仓止损线，按止损价模拟成交。'}</p>
    </aside>;
  }
  if(evidence.triggerCause?.kind==='mirror-take-profit' && evidence.mirrorFill) return <aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-sell-timing">
    <b className="font-medium">镜像止盈 · 全部卖出</b><p>涨幅 ≥ {evidence.mirrorFill.gainPct}% · 价格 {evidence.mirrorFill.price.toPrecision(9)} · {formatUTC8(evidence.mirrorFill.at)}</p>
    <p className="text-muted-foreground">{evidence.mirrorFill.estimate?.note??(evidence.mirrorFill.atOpen?'开盘已超过门槛，按开盘价成交。':'分钟内触及止盈限价，按止盈价模拟成交；分钟内的具体秒数不可确定。')}</p></aside>;
  if(evidence.triggerCause?.kind==='addition-geometric-profit'){const c=evidence.triggerCause,b=c.additionBasis;return <aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-addition-profit-evidence"><b>加仓止盈 · 全部余仓与加仓卖出</b><p>{holdingVetoLabel(c)}</p>{b&&<p>实际几何仓位 {b.geometricMultiple.toPrecision(8)}× · 均衡价 K {b.equilibriumPrice.toPrecision(8)} · 目标价 {b.targetPrice.toPrecision(8)}</p>}<p>{evidence.triggerAtOpen?'开盘已达标，按开盘价成交。':'盘中触及目标价成交；同分钟同时触及保护止损且先后不明时，优先止损。'}</p></aside>;}
  if(evidence.triggerCause?.kind==='addition-support'){
    const cause=evidence.triggerCause;
    const last=qualityAdditionFills(evidence).at(-1);
    const floor=cause.id==='addition-floor';
    const label=floor?'保本底线 F':cause.id==='geometric-lock'?'保住有效涨幅':last?.structureEvidence?.algorithm==='impulse5m'?'急拉线 K':cause.confirmCloses?'防守线 K':'加仓支撑线 K';
    return <aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-sell-timing">
      <b className="font-medium">{label} · 止损卖出剩余持仓</b>
      <p>{label} {cause.threshold.toPrecision(9)} · {formatUTC8(evidence.executedAt??evidence.confirmedAt)}</p>
      <p className="text-muted-foreground">{cause.confirmCloses?`5 分钟收盘连续 ${cause.confirmCloses} 根低于 K，按下一分钟开盘价成交。`:evidence.triggerAtOpen?`开盘跳空越过 ${floor?'F':cause.id==='geometric-lock'?'锁盈线':'K'}，按开盘价成交。`:'分钟内触线，按触发价成交。'}</p>
    </aside>;
  }
  const box=evidence.triggerCause?.kind==='box-stop'&&evidence.triggerCause.boxStopEvidence;
  if(box)return <aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-sell-timing"><b>{evidence.triggerCause?.id.startsWith('ordinary-box-sell-') ? evidence.triggerCause.label : '箱体硬止损'} · 冻结执行 K {Number(box.line.toPrecision(12))}</b><p>结构线确认 {formatUTC8(box.confirmedAt)} · {formatUTC8(evidence.confirmedAt)} {box.confirmation==='touch'?'触价分钟':'收盘确认'}</p><p>{box.confirmation==='touch'?(evidence.triggerAtOpen?'开盘已越过 K，按开盘价成交。':'分钟内触及 K，按止损价模拟成交；不等待 5 分钟收盘或防守线红叉。'):'按所选收盘条件确认，再按下一分钟开盘价模拟成交。'}盘面结构线与执行 K 不一定同价，执行 K 另含所设冗余与更新规则。</p></aside>;
  const shortDrop = evidence.triggerCause?.kind === 'drop-1m' || evidence.triggerCause?.kind === 'drop-5m';
  if (shortDrop) return <aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-sell-timing">
    <b className="font-medium">一票否决 · {evidence.triggerCause!.label} · 分钟收盘确认</b>
    <p className="font-mono">跌幅 {evidence.reading.toPrecision(9)}% ≥ {evidence.triggerCause!.threshold}% · 确认 {formatUTC8(evidence.confirmedAt)}</p>
    <p className="text-muted-foreground">以滚动窗口起点开盘价为基准，按已收盘分钟计算，每分钟检查一次；窗口不必与图上 5 分钟 K 线边界对齐。不足完整窗口时从买入时刻起算。{evidence.barOpenAt != null && `窗口起点 ${formatUTC8(evidence.barOpenAt)}。`}{evidence.executedAt != null ? `按 ${formatUTC8(evidence.executedAt)} 的分钟开盘价成交。` : '已触发，等待下一分钟开盘数据。'}图上整根 K 线可能含触发后的反弹，其实体跌幅不能代替滚动跌幅。</p>
  </aside>;
  const period = /^([1-9]\d*)(m|h|d)$/.exec(evidence.interval);
  if (!period) return null;
  const step = Number(period[1]) * (period[2] === 'm' ? 60_000 : period[2] === 'h' ? 3_600_000 : 86_400_000);
  if (evidence.execution === 'intrabar-1m') return <aside className="mx-2 mb-2 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px] space-y-1" data-testid="quality-sell-timing">
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <b className="font-medium">卖出方式：{evidence.triggerCause ? `一票否决 · ${holdingVetoName(evidence.triggerCause)}` : '盘中达标即卖'} · 1 分钟复原</b>
      <span>{evidence.triggerCause?.kind.endsWith('drawdown') ? '触发价格分钟起点' : `原指标周期：${evidence.interval} · K 线起点`} {formatUTC8(evidence.barOpenAt ?? Math.floor((evidence.confirmedAt - 1) / step) * step)}</span>
      {evidence.previousAt != null && evidence.previousReading != null && <span className="font-mono">前次：{formatUTC8(evidence.previousAt)} · {evidence.previousReading.toPrecision(9)}</span>}
      <span className="font-mono">首次达标：{formatUTC8(evidence.confirmedAt)} · {evidence.reading.toPrecision(9)} {evidence.triggerCause?.direction ?? evidence.direction} {evidence.triggerCause?.threshold ?? evidence.threshold}{evidence.triggerCause && !['indicator','box-stop'].includes(evidence.triggerCause.kind)?'%':''}</span>
    </div>
    <p className="text-muted-foreground">{evidence.triggerAtOpen ? '开盘价已越过持仓回撤阈值，当分钟开盘即触发，未使用该分钟后续高低价。' : evidence.triggerCause?.kind.endsWith('drawdown') ? '按已完成分钟的持仓价格路径检查回撤；同一分钟高低点顺序不明时不假定高点先发生，精度为 1 分钟。' : '用当时已完成的 1 分钟行情逐步复原原周期指标，精度为 1 分钟。'}{evidence.executedAt != null ? `按 ${formatUTC8(evidence.executedAt)} 起的 1 分钟 K 线开盘价成交。` : '已确认达标，等待分钟开盘数据，尚未记为成交。'}{evidence.triggerCause?.kind.endsWith('drawdown') ? '回撤依据持仓价格路径。' : '下方副图画的是原周期最终收盘值，可能与盘中触发读数不同。'}</p>
  </aside>;
  const open = evidence.confirmedAt - step;
  return <aside className="mx-2 mb-2 rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px] space-y-1" data-testid="quality-sell-timing">
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <b className="font-medium">卖出方式：{evidence.interval} 收盘确认</b>
      <span>触发 K 线：{formatUTC8(open)} → {formatUTC8(evidence.confirmedAt)}</span>
      <span className="font-mono">收盘读数 {evidence.reading.toPrecision(9)} {evidence.triggerCause?.direction ?? evidence.direction} {evidence.triggerCause?.threshold ?? evidence.threshold}{evidence.triggerCause && !['indicator','box-stop'].includes(evidence.triggerCause.kind)?'%':''}</span>
    </div>
    <p className="text-muted-foreground">图上指标点画在该根 K 线的开盘位置，最终读数到收盘才确定；指标连线不表示盘中首次达标。{evidence.executedAt != null ? `确认后按 ${formatUTC8(evidence.executedAt)} 起的 1 分钟 K 线开盘价成交。` : '已确认达标，等待分钟开盘数据，尚未记为成交。'}</p>
  </aside>;
}

function SellEvidenceBody({ evidence, repair }: { evidence: NonNullable<TradeCampaign['comparison']>['sellEvidence']; repair?: NonNullable<TradeCampaign['comparison']>['repair'] }) {
  if (!evidence) return null;
  const priceSeller = evidence.featureId === STATIC_DRAWDOWN_SELL_VERSION;
  const current = priceSeller ? undefined : chartFeatureDef(evidence.featureId);
  const differs = !!current && definitionKey({ ...current, interval: evidence.interval as '5m' }) !== evidence.definitionKey;
  return <section className="rounded border border-border bg-card px-3 py-2 text-[11px] space-y-1.5" data-testid="quality-sell-evidence">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <b className="font-medium">卖出依据</b>
      {repair?.status === 'verified' && <span>已核验纠错 · {repair.checkedAt ? formatUTC8(repair.checkedAt) : ''}</span>}
      <span>{priceSeller ? '首仓价格路径' : evidence.source === 'account' ? '运行时账号公式' : '历史公式快照'} · {evidence.version}</span>
      {priceSeller ? <span>1 分钟行情模拟触价成交</span> : <span>{evidence.interval} 指标 · {evidence.execution === 'intrabar-1m' ? '盘中达标 / 1m复原' : '收盘确认'} · hl {evidence.halfLifeHours}h · avgh {evidence.avgHours}h</span>}
      {priceSeller && evidence.version === PRE_MIRROR_STATIC_SELL_VERSION && <span>
        {evidence.mirrorFill ? '镜像已成交 · 首仓限制回撤已结束' : '仅在镜像平衡减仓成交前生效'}
      </span>}
      <span className="font-mono">{priceSeller ? STATIC_DRAWDOWN_SELL_LABEL : evidence.metric} {priceSeller ? '≥' : evidence.direction} {evidence.threshold}{priceSeller ? '%' : ''}</span>
      {evidence.triggerCause && <b className="font-medium text-destructive">实际触发：{['mirror-take-profit','addition-support','sell-static-drawdown'].includes(evidence.triggerCause.kind)?'':'一票否决 · '}{evidence.triggerCause.kind === 'sell-static-drawdown' ? STATIC_DRAWDOWN_SELL_LABEL : holdingVetoName(evidence.triggerCause)} {evidence.triggerCause.direction} {evidence.triggerCause.threshold}{['static-drawdown','dynamic-drawdown','drop-1m','drop-5m','sell-static-drawdown'].includes(evidence.triggerCause.kind)?'%':''}</b>}
      {evidence.reading != null && <span className="font-mono">触发读数 {evidence.reading.toPrecision(9)}</span>}
      {evidence.confirmedAt != null && <span>达标确认时刻 {formatUTC8(evidence.confirmedAt)}</span>}
      {evidence.executedAt != null && <span>成交时刻 {formatUTC8(evidence.executedAt)}</span>}
    </div>
    <p className="text-muted-foreground">{evidence.triggerCause?.kind === 'sell-static-drawdown' ? evidence.exitReason?.replace(ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL, STATIC_DRAWDOWN_SELL_LABEL) : evidence.triggerCause?.kind === 'addition-support' ? '本次按加仓支撑线 K 止损，触线按支撑价卖出剩余币数，跳空越线按开盘价成交。' : evidence.triggerCause?.kind === 'mirror-take-profit' ? '本次按镜像止盈全部卖出，按止盈限价模拟成交；高开超过门槛时按开盘价成交。' : evidence.triggerCause?.kind === 'drop-1m' || evidence.triggerCause?.kind === 'drop-5m' ? '本次按滚动短时跌幅触发：窗口起点开盘价至最新分钟收盘价，买入后逐分钟检查；达到阈值后按下一分钟开盘价模拟成交。普通指标副图不用于核对这一跌幅读数。' : evidence.triggerCause?.kind.endsWith('drawdown') ? (evidence.triggerAtOpen ? '本次开盘跳空已越过持仓回撤阈值，按该分钟开盘价触发并成交，未等待这一分钟收盘。' : '本次按持仓回撤一票否决卖出，以已完成分钟确认，按下一分钟开盘价成交；跳空可能使实际回撤超过阈值。') : priceSeller && !evidence.triggerCause ? '此处记录该笔战役冻结的首仓卖出条件。实际退出以触发与成交记录为准。' : evidence.execution === 'intrabar-1m' ? `按 1 分钟逐步复原 ${evidence.interval} 指标，首次达标后取紧接的分钟开盘价。下方副图显示原周期最终收盘读数，不能据此倒推盘中首次达标时间。` : `按 ${evidence.interval} K 线收盘确认卖出，成交价取确认时刻起的 1 分钟 K 线开盘价。图上指标点按 K 线开盘位置绘制，最终读数到收盘才确定。`}</p>
    {repair?.status === 'verified' && repair.beforeReturnPct != null && <p className="text-muted-foreground">纠错前收益 {repair.beforeReturnPct.toFixed(2)}%{repair.beforeEndTime ? ` · 原卖出 / 估值时间 ${formatUTC8(repair.beforeEndTime)}` : ''}。原值已保留在纠错记录中。</p>}
    {repair && repair.status !== 'verified' && <p role="alert" className="text-destructive">{repair.status === 'pending' ? '此战役正在等待纠错，原结果暂不计入比较统计。' : `此战役纠错未通过：${repair.error}。原记录保留，暂不计入比较统计。`}</p>}
    {differs && <p role="status" className="text-amber-700 dark:text-amber-400">本战役公式与当前账号公式不同。下方通用指标图使用当前账号设置，不能用其读数核对这份历史结果；请回鱼质量重新运行，生成当前公式的比较结果。</p>}
    {evidence.downCross&&<p className="break-words">{sellThresholdText({direction:'<',threshold:evidence.downCross.threshold,downCross:evidence.downCross.rule})} · 第 {evidence.downCross.hits} 次 · {formatUTC8(evidence.downCross.start.at)} 读数 {evidence.downCross.start.reading} → {formatUTC8(evidence.downCross.end.at)} 读数 {evidence.downCross.end.reading}</p>}
    {!!evidence.sellStageSwitches?.length&&<details><summary className="cursor-pointer text-muted-foreground">按加仓次数切换卖出算法 · {evidence.sellStageSwitches.length} 次</summary><ul className="mt-1 flex flex-col gap-1">{evidence.sellStageSwitches.map(stage=><li key={stage.afterAdditions}>第 {stage.afterAdditions} 次加仓后 · {formatUTC8(stage.at)} · {stage.label} {sellThresholdText(stage.rule)}</li>)}</ul></details>}
    {evidence.mirrorTakeProfit?.enabled && <div className="rounded border border-primary/20 bg-primary/5 px-2 py-1.5 text-[11px]" data-testid="quality-mirror-evidence"><b className="font-medium">{evidence.mirrorTakeProfit.event?mirrorLabel(evidence.mirrorTakeProfit):<>镜像止盈：涨幅 ≥ {evidence.mirrorTakeProfit.gainPct}% · 卖出初始币数 {evidence.mirrorTakeProfit.sellPct}%</>}</b>{evidence.mirrorFill?.event&&<p>{evidence.mirrorFill.event.label} · 参考价 {evidence.mirrorFill.event.referencePrice} · 保本参考线 {evidence.mirrorFill.event.stopLine} · 卖出 {+(100*evidence.mirrorFill.fraction).toPrecision(8)}%</p>}<p className="mt-1 text-muted-foreground">{evidence.mirrorFill?.estimate?`模拟估算 · ${formatUTC8(evidence.mirrorFill.at)} · 价格 ${evidence.mirrorFill.price} · ${evidence.mirrorFill.estimate.note}。`:evidence.mirrorFill?`已成交：${formatUTC8(evidence.mirrorFill.at)} · 价格 ${evidence.mirrorFill.price.toPrecision(9)} · ${evidence.mirrorFill.atOpen?'开盘价':'止盈限价'}；每笔持仓仅执行一次。`:'截至本次估值尚未触发。'}收益合并已兑现盈亏与剩余币数估值。</p></div>}
    {!!evidence.vetoStageSwitches?.length&&<details><summary className="cursor-pointer text-muted-foreground">按加仓次数切换一票条件 · {evidence.vetoStageSwitches.length} 次</summary><ul className="mt-1 flex flex-col gap-1">{evidence.vetoStageSwitches.map(stage=><li key={stage.afterAdditions}>第 {stage.afterAdditions} 次加仓后 · {formatUTC8(stage.at)} · {stage.mode==='replace'?'完整条件':'替换同类条件'} · {stage.peakBasis==='stage'?'本阶段峰值':'持仓峰值'}<ul>{stage.conditions.map(v=><li key={v.id}>{holdingVetoLabel(v)}{!v.enabled?'（停用）':''}</li>)}</ul></li>)}</ul></details>}
    {!!evidence.holdingVetoes?.length && <details><summary className="cursor-pointer text-muted-foreground">查看持仓一票否决条件</summary><ul className="mt-1 space-y-1">{evidence.holdingVetoes.map(v=><li key={v.id}>{holdingVetoLabel(v)}{v.formula&&<pre className="whitespace-pre-wrap rounded bg-muted/40 p-2">{v.formula}</pre>}</li>)}</ul></details>}
    <details><summary className="cursor-pointer text-muted-foreground">查看本次实际卖出公式</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-[11px]">{evidence.formula}</pre></details>
  </section>;
}

/**
 * 【用户要求】2026-11-03「未加仓理由」：放在「监测依据」的「条件加仓」下方，交代支撑线上移（新 C）却没有加仓的每一次——
 * 否决条件、冲高回落锁住、方向条件、涨幅门槛、没有旧 C / 防守线断开、K 下移、价格跌回新 C、落袋利润不够，
 * 再加上不逐次记录的整段原因（镜像止盈之前、已加满次数、探测算法缺失）。
 */
export function AdditionSkipEvidence({ evidence: e, children }: { evidence: NonNullable<SellEvidence>; children?: React.ReactNode }) {
  const a=e.addition;if(!a?.enabled)return null;
  const fills=qualityAdditionFills(e),limit=qualityAdditionRoundLimit(a),end=e.executedAt;
  const rows=[...(e.additionVetoes??[]).map(v=>({...v,support:undefined as number|undefined,veto:true})),...(e.additionSkips??[]).map(v=>({...v,veto:false}))].sort((x,y)=>x.at-y.at||x.round-y.round);
  const counts=new Map<string,number>();for(const r of rows){const k=r.veto?(r.kind==='pullback'&&r.label.includes('未收复')?'冲高回落锁住':'否决条件'):r.label;counts.set(k,(counts.get(k)??0)+1);}
  const notes:string[]=[];
  if(a.positionVersion!==HOLDING_LEDGER_ADDITION_VERSION&&a.quantityMode){
  if(!e.mirrorFill)notes.push('镜像止盈没有成交：首次加仓须在镜像止盈之后，整笔都不加仓。');
  else notes.push(`镜像止盈（${formatUTC8(e.mirrorFill.at)}）之前的支撑上移不加仓：首次加仓须在镜像止盈成交之后。`);
  }
  if(Number.isFinite(limit)&&fills.length>=limit)notes.push(`已加满 ${limit} 次（最多加仓次数），${formatUTC8(fills.at(-1)!.at)} 之后支撑线再上移也不加。`);
  if(end!=null)notes.push(`${formatUTC8(end)} 卖出全部持仓之后不再加仓。`);
  const waitingForMirror = a.positionVersion !== HOLDING_LEDGER_ADDITION_VERSION && !!a.quantityMode && !e.mirrorFill;
  const from=e.additionSkipsFrom,start=e.mirrorFill?.at??e.confirmedAt;
  if(from==null && !waitingForMirror)notes.push('这笔结果是旧版本算出来的，当时没有逐次记录「支撑上移却没加仓」的原因（下面只有被否决的几次）；在持仓监测里从头重算即可补全。');
  else if(from!=null&&start!=null&&from>start)notes.push(`${formatUTC8(from)} 之前的理由没有记录（旧结果续算）；从头重算可补全。`);
  return <aside className="mx-2 mb-2 space-y-1 rounded border border-border/70 bg-muted/20 px-2 py-2 text-[11px]" data-testid="quality-addition-skips">
    <b className="font-medium">未加仓理由 · {rows.length?`${rows.length} 次`:'没有逐次记录'}</b>
    {counts.size>0&&<p className="text-muted-foreground" data-testid="quality-addition-skip-counts">{[...counts].map(([k,n])=>`${k} ${n} 次`).join(' · ')}</p>}
    {rows.length>0&&<ul className="max-h-72 space-y-0.5 overflow-y-auto">{rows.map(r=><li key={JSON.stringify([r.at,r.round,r.kind,r.label,r.reading,r.support])} className="grid grid-cols-[8.5rem_4.5rem_minmax(0,1fr)] gap-x-2" data-testid="quality-addition-skip-row">
      <span className="font-mono text-[10px] text-muted-foreground">{formatUTC8(r.at)}</span><span className="text-muted-foreground">第 {r.round} 次</span>
      <span><b className={`font-medium ${r.veto?'text-destructive':''}`}>{r.veto?`否决：${r.label}`:r.label}</b><span className="text-muted-foreground">{r.support!=null?` · 新 C ${+r.support.toPrecision(8)}`:''} · {r.reading}{fills.some(fill=>fill.at===r.at)&&' · 同刻另有加仓成交，见上方成交明细'}</span></span></li>)}</ul>}
    <ul className="space-y-0.5 text-[10px] text-muted-foreground">{notes.map(n=><li key={n}>{n}</li>)}</ul>
    {children}
  </aside>;
}
export function QualitySellEvidence(props: { live?: boolean; evidence: SellEvidence; children?: React.ReactNode; repair?: NonNullable<TradeCampaign['comparison']>['repair'] }) {
 const e=props.evidence,fills=reportFills(qualityAdditionFills(e??{}));if(!e)return null;
 const outcome=e.triggerCause?.label??(e.executedAt!=null?'算法卖出':'持仓监测');
 const exitReason=e.exitReason??(e.triggerCause?`${e.triggerCause.label} ${e.triggerCause.direction} ${e.triggerCause.threshold}${['static-drawdown','dynamic-drawdown','drop-1m','drop-5m','sell-static-drawdown'].includes(e.triggerCause.kind)?'%':''}`:'历史记录未保存具体卖出原因');
 return <>{e.impulse1115Classification&&<FishHoldingImpulse1115Evidence value={e.impulse1115Classification}/>} {!props.live&&e.executedAt!=null&&<div data-testid="quality-sell-reason" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-border/70 bg-card px-3 py-2 text-[11px]"><span className="shrink-0 font-medium">卖出原因</span><span className="text-foreground/85">{exitReason}</span><span className="ml-auto font-mono text-[10px] text-muted-foreground">{formatUTC8(e.executedAt)}</span></div>}<details data-testid="quality-evidence-details" className="rounded border border-border/70 bg-card text-[11px]"><summary className="flex min-h-9 cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 text-muted-foreground hover:bg-muted/30"><span className="font-medium text-foreground">监测依据</span><span>{outcome}</span>{fills.length>0&&<span>加仓 {fills.length} 轮</span>}<span className="ml-auto text-[10px]">条件与成交明细 ▾</span></summary><div className="space-y-2 border-t border-border/50 p-2">{e?.addition?.enabled&&<aside className="mx-2 mb-2 space-y-1 rounded border border-primary/20 bg-primary/5 px-2 py-2 text-[11px]" data-testid="quality-addition-evidence"><b className="font-medium">条件加仓 · {fills.length?`已成交 ${fills.length} 轮`:'未触发'}</b>
  {e.additionGuardPlus&&<GuardPlusEvidence row={e.additionGuardPlus}/>}
  {fills.length?<><div className="space-y-2">{fills.map((fill,i)=><div key={fill.at}><p>第 {i+1} 轮 · {formatUTC8(fill.at)} · {fill.label} · 读数 {fill.reading.toPrecision(8)} {fill.direction} {fill.threshold}</p><p>加仓 {fill.quantity.toPrecision(8)} 枚 · 成交价 T {fill.price.toPrecision(8)} · 成交金额 {fill.notional.toPrecision(8)} USDT</p>{fill.sizing&&<p className="text-muted-foreground">计算基准余仓 Q {fill.sizing.coinsBefore.toPrecision(8)} 枚 · 成本线 S {fill.sizing.previousSupport.toPrecision(8)} → 卖出 K {(fill.sizing.positionK??fill.sizing.support).toPrecision(8)}{fill.sizing.profitFloor!=null&&<> · 按 K 定量，卖出底线 F {fill.sizing.profitFloor.toPrecision(8)}</>}{fill.sizing.positionK!=null&&<> · 定量 F {fill.sizing.support.toPrecision(8)}{fill.ledger&&<> · 加仓前整笔保本价 {fill.ledger.breakevenBefore.toPrecision(8)}</>}</>} · 5分钟 ATR(14) {fill.sizing.atr.toPrecision(8)}（截至 {formatUTC8(fill.sizing.atrAt)} 已收盘）· 本轮可用落袋利润 {(fill.sizing.mirrorAvailableBefore??fill.sizing.mirrorUsed).toPrecision(8)} USDT · 已计入 {fill.sizing.mirrorUsed.toPrecision(8)} USDT · 余仓安全垫贡献 {fill.sizing.baseCoins.toPrecision(8)} 枚 ＋ 落袋利润贡献 {fill.sizing.mirrorCoins.toPrecision(8)} 枚</p>}{fill.sizing?.requiredBufferAtr!=null&&<p>T−S＝{fill.sizing.costBufferAtr?.toFixed(4)} ATR ≥ {fill.sizing.requiredBufferAtr} ATR · {fill.structureEvidence?<>K＝{fill.structureEvidence.basePrice}−冗余 {fill.structureEvidence.bufferPrice?.toPrecision(8)}（{additionStructureEvidenceLabel(fill.structureEvidence)}）</>:<>K＝T−{fill.sizing.supportOffsetAtr??1.5}×ATR</>} · K 平衡差 {fill.sizing.coverageGap?.toPrecision(8)} USDT</p>}{fill.structureEvidence&&<details className="text-muted-foreground"><summary className="cursor-pointer">{fill.structureEvidence.algorithm==='impulse5m'?'加仓依据':'箱体加仓依据'} · {additionStructureEvidenceLabel(fill.structureEvidence)}</summary><p>{fill.structureEvidence.nativeAtr!=null&&<>K 冗余使用 1 小时 ATR(14) {fill.structureEvidence.nativeAtr.toPrecision(8)} · </>}事件 {fill.structureEvidence.event} · 收盘确认 {formatUTC8(fill.structureEvidence.at)} · 新 C {fill.structureEvidence.supportPrice} · 旧 C {fill.structureEvidence.previousSupportPrice??'—'} · 固定上轨 {fill.structureEvidence.upperPrice} · K 基准 {fill.structureEvidence.basePrice} · 冗余 {fill.structureEvidence.buffer}{fill.structureEvidence.bufferUnit==='atr'?'ATR':'%'} · 报价步长 {fill.structureEvidence.tickSize}</p><p className="break-all">箱体 {fill.structureEvidence.boxId} · 版本 {fill.structureEvidence.algorithmVersion} · 固定回放起点 {formatUTC8(fill.structureEvidence.initializationStart)}</p></details>}{fill.conditions&&<p>同时满足：{fill.conditions.map(c=>`${c.label} ${c.direction} ${c.threshold}（读数 ${c.reading.toPrecision(8)}）`).join('；')}</p>}{fill.prsEvidence?.PRS6H_event&&<p className="text-muted-foreground">PRS-6H 市场事件 {fill.prsEvidence.PRS6H_event.event_id} · 证据分 {fill.prsEvidence.PRS6H} · 固定支撑 {fill.prsEvidence.PRS6H_structure?.support} · 结构失效参考 {fill.prsEvidence.PRS6H_structure?.invalidation}（仓位与实际止损沿用本方案）</p>}{fill.indicatorIncrease?.map((metric,index)=><p key={index}>指标读数递增 · {metric.label} {metric.value} &gt; {metric.previousValue}（基准收盘 {formatUTC8(metric.previousAt)}）</p>)}{fill.priceGate&&<p>涨幅门槛 ≥ {fill.priceGate.thresholdPct}% · 基准价 {fill.priceGate.referencePrice.toPrecision(8)} → 确认收盘价 {fill.priceGate.observedPrice.toPrecision(8)}（+{fill.priceGate.gainPct.toFixed(2)}%）</p>}</div>)}</div><p>累计投入 {e.totalInvested} USDT · 实际持仓均价 {e.averageEntryPrice?.toPrecision(8)}；收益率按累计投入计算。</p></>:<p>从本笔买入时刻重新探测；没有满足条件且可覆盖风险的加仓成交。</p>}
 </aside>}<AdditionSkipEvidence evidence={e}>{props.children}</AdditionSkipEvidence><QualitySellTiming evidence={e}/><SellEvidenceBody {...props}/></div></details></>;
}
