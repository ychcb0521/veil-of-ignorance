import { fishRolesText } from '@/lib/fish/sniffRoles';
import { isTrendDBarReading } from '@/lib/fish/trendD';
import { CROSSING_VERSION, DURATION_VERSION, POINT_CROSSING_VERSION, crossingText, originCrossingText } from '@/lib/fish/crossing';
import { captureLimitText, rangeLabel } from '@/lib/fish/thresholdRange';
/**
 * 「捕捞过程」：点开一条鱼，看它凭什么被击中、这一轮其它币为什么没进来。
 * 【用户要求】2026-10-20「在捕捉到的信号后面加一列（捕捞过程），点开之后要能够看到凭什么击中到了信号、以及为什么能避开其他噪音」。
 * 命中依据来自鱼自己的读数快照（越线前一根、起点、截止、这一轮的极值与轨迹）；
 * 避开噪音来自本轮摘要（只存本机）：其余币分别卡在哪一步、本币读数在本轮排第几、本币此前越线过几次。
 */
import { useState } from 'react';
import { ScrollText } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { TradeSignal } from '@/lib/signalLibrary';
import type { FishSnapshot } from '@/lib/fish/algorithm';
import { fishRoundIdentity, readFishRound, type FishRoundSummary } from '@/lib/fish/roundSummary';
import { fishCaughtBy, fishSourceLabel, fishMetricLabel } from '@/lib/fish/records';
import { formatUTC8 } from '@/lib/timeFormat';
import { fishCaptureTime } from '@/lib/fish/qualitySources';
import { intervalMs } from '@/lib/deepRsa/marketData';

/** 快照记录的周期（缺省 5 分钟）对应的毫秒数。 */
const stepOf = (fish: FishSnapshot) => { try { return intervalMs((fish.interval ?? '5m') as Parameters<typeof intervalMs>[0]); } catch { return 300000; } };

const num = (v: number | undefined | null) => v == null || !Number.isFinite(v) ? '—' : Number(v.toPrecision(5)).toString();
const t = (ms: number | undefined) => ms == null || !Number.isFinite(ms) ? '—' : formatUTC8(ms).slice(5, 16);
const pct = (a: number, b: number) => b > 0 ? `${((a / b) * 100).toFixed(a / b < 0.01 ? 2 : 1)}%` : '—';
const OUTCOME: Record<string, string> = { outside: '信号起点超出本轮覆盖时间', hit: '命中', wick: '出现向下大插针，已过滤', below: '截止时没达到门槛', unknown: '早已在门槛之上、找不到这一轮的起点（不入库）', blocked: '主条件满足但被附加约束挡下', readings: '截止读数不全', gap: 'K 线有缺口', history: '当时未上市 / 历史不足', failed: '请求失败', skipped: '交易所整家跳过' };
const ORDER = ['outside', 'wick', 'below', 'unknown', 'blocked', 'readings', 'gap', 'history', 'failed', 'skipped'];

/** 读数轨迹：门槛虚线、起点竖线、截止点。 */
function Trace({ fish }: { fish: FishSnapshot }) {
  const tr = fish.trace;
  if (!tr || tr.values.length < 2) return null;
  const scale = fish.scale ?? 1, raw = fish.thresholdRaw ?? (fish.threshold / scale);
  const values = tr.values.map(v => v * scale), thr = raw * scale;
  const bounds = fish.originCrossing ? [fish.originCrossing.start,thr] : fish.crossing?.version===CROSSING_VERSION ? [fish.crossing.start,thr] : fish.range ? [fish.range.min,fish.range.max].filter((n):n is number=>n!==undefined) : [thr];
  const finite = [...values.filter(Number.isFinite), ...bounds];
  const lo = Math.min(...finite), hi = Math.max(...finite), span = hi - lo || 1;
  const W = 520, H = 72, x = (i: number) => (i / (values.length - 1)) * W, y = (v: number) => H - 4 - ((v - lo) / span) * (H - 8);
  const path = values.map((v, i) => Number.isFinite(v) ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : null).filter(Boolean).join(' ');
  // 第 j 个点对应截止往前 (len − 1 − j) × every 根；起点往前 (截止 − 起点) 根
  const every = Math.max(1, Math.round(tr.dt / stepOf(fish)));
  const startI = fish.startIndex != null && fish.cutoffIndex != null ? Math.round(values.length - 1 - (fish.cutoffIndex - fish.startIndex) / every) : -1;
  return <figure className="space-y-0.5">
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[72px] w-full overflow-visible" role="img" aria-label="读数轨迹">
      {Array.from(new Set(bounds)).map(bound=><line key={bound} x1={0} x2={W} y1={y(bound)} y2={y(bound)} className="stroke-muted-foreground/60" strokeDasharray="3 3" strokeWidth={1} />)}
      {startI >= 0 && startI < values.length && <line x1={x(startI)} x2={x(startI)} y1={0} y2={H} className="stroke-primary/50" strokeWidth={1} />}
      <polyline points={path} fill="none" className="stroke-primary" strokeWidth={1.5} />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.5} className="fill-primary" />
    </svg>
    <figcaption className="flex justify-between text-[9.5px] text-muted-foreground"><span>{t(tr.t0)}</span><span>虚线 = 门槛 {fish.range?rangeLabel(fish.range):num(thr)} · 竖线 = {fish.originCrossing?'首次达标':'起点'}</span><span>{t(tr.t0 + tr.dt * (tr.values.length - 1))}</span></figcaption>
  </figure>;
}

function OriginEvidence({ fish, signalTime }: {fish:FishSnapshot;signalTime?:number}) {
  const rule=fish.originCrossing, trace=fish.originTrace;
  if(!rule || !trace) return <li>缺少起源记录，无法还原积累过程。</li>;
  const up=fish.direction==='>';
  const minutes=(hours:number)=>Math.round(hours*60);
  const wait=signalTime==null?null:Math.round((signalTime-trace.reachedMs)/60000);
  return <>
    <li>此前连续{up?'低于':'高于'} {rule.start}，持续{trace.priorTruncated?'至少 ':''}{minutes(trace.priorHours)} 分钟，
      {trace.priorTruncated?'可见区间内':''}{up?'最低':'最高'} {trace.priorExtreme}。</li>
    <li>{t(trace.originMs)} {up?'上穿':'下穿'}起点，{t(trace.reachedMs)} 首次达标，积累 <b>{minutes(trace.elapsedHours)} 分钟</b>。</li>
    {rule.version!=='fish-origin-crossing-v1' && signalTime!=null && signalTime>=trace.reachedMs &&
      <li>{t(signalTime)} 核心条件补齐，趋势年龄 <b>{Math.round((signalTime-trace.originMs)/60000)} 分钟</b>
        {rule.ageEnabled && <>（上限 {rule.ageHours} 小时）</>}。{rule.requireTarget && '补齐时仍满足目标。'}</li>}
    <li>{rule.retain?'达标状态保留至'+(up?'跌回起点以下':'升回起点以上'):'仅达标当根有效'}。
      {rule.version==='fish-origin-crossing-v1' && wait!=null && wait>0 && <>达标后等待 {wait} 分钟形成组合信号。</>}</li>
  </>;
}

/** 一个算法的命中依据。 */
function HitEvidence({ fish, signalTime, combinedAt }: { fish: FishSnapshot; signalTime?: number; combinedAt?:number }) {
  const scale = fish.scale ?? 1, dir = fish.direction ?? '>', thr = fish.threshold;
  const step = stepOf(fish);
  const start = signalTime ?? (fish.trace && fish.startIndex != null && fish.cutoffIndex != null ? fish.cutoffMs - (fish.cutoffIndex - fish.startIndex) * step : undefined);
  const bars = fish.aboveBars ?? (fish.startIndex != null && fish.cutoffIndex != null ? fish.cutoffIndex - fish.startIndex + 1 : undefined);
  const margin = !fish.originCrossing && !fish.range && Number.isFinite(fish.average) ? (fish.average * scale - thr) * (dir === '<' ? -1 : 1) : NaN;
  if ((fish as { outcome?: string }).outcome === 'unknown') return <p className="text-muted-foreground">这一算法在截止时满足（{captureLimitText(dir,thr,fish.range)}），但从可用区间开头起就一直满足，找不到这一轮的起点。</p>;
  return <div className="space-y-1">
    <ol className="list-decimal space-y-0.5 pl-4">
      {fish.strengthEvidence?.map(x=><li key={x.at}>
        {t(x.at)} 累积强度 <b>{num(x.value)}</b>，全市场第 <b>{x.rank}</b> 名（共 {x.total} 个有效标的），百分位 {num(x.percentile)}%
        {x.change!=null && x.previousAt!=null && <>，对比 {t(x.previousAt)} 第 {x.previousRank} 名，{x.change===0?'持平':(x.change>0?'上升 ':'下降 ')+Math.abs(x.change)+' 名'}</>}
      </li>)}
      {fish.originCrossing ? <OriginEvidence fish={fish} signalTime={combinedAt??(fish.originCrossing.version!=='fish-origin-crossing-v1'?signalTime:undefined)}/> : fish.crossing?.version===DURATION_VERSION ?
        <li>{crossingText(dir,thr,fish.crossing)}，{start!=null?t(start):'—'} 收盘读数 <b>{num(fish.startAverage*scale)}</b>，本段首次超过持续时间。</li>
        : fish.crossing?.version===POINT_CROSSING_VERSION ?
        <li>{crossingText(dir,thr,fish.crossing)}，前一根读数 <b>{num(fish.previousAverage*scale)}</b>，{start!=null?t(start):'—'} 收盘读数 <b>{num(fish.startAverage*scale)}</b>，仅本根触发。</li>
        : isTrendDBarReading(fish) ? <li>逐根复查按这根 5 分钟线的收盘时间判定，上一根达标时也可再次入选。</li> : <>
      {fish.crossing ? <li>区间穿越 · {crossingText(dir,thr,fish.crossing)}，{start!=null?t(start):'—'} 完成，读数 <b>{num(fish.startAverage*scale)}</b>。</li> : <li>越线：{start != null ? <>前一根（{t(start - step)}）读数 <b>{num(fish.previousAverage * scale)}</b>，{fish.stateHold?'尚未同时满足当前门槛与持续时间条件':fish.range?'在区间外':`还${dir === '>' ? '不到' : '不低于'}门槛`}；{t(start)} 这一根读数 <b>{num(fish.startAverage * scale)}</b>，{fish.stateHold?'开始同时满足两项条件':<>{fish.range?'进入区间':'越过门槛'} {captureLimitText(dir,thr,fish.range)}</>}。</> : '—'}</li>}
      <li>保持：{bars != null ? <>此后连续 {bars} 根（约 {((bars * step) / 3600000).toFixed(1)} 小时）一直满足，这一轮里{dir === '>' ? '最低' : '最高'} {num((fish.runExtreme ?? NaN) * scale)}，没有回落到门槛另一侧。</> : '—'}</li>
      </>}
      <li>截止：{t(fish.cutoffMs)} 读数 <b>{num(fish.average * scale)}</b>{Number.isFinite(margin) && <>，比门槛{dir === '>' ? '高' : '低'} {num(margin)}</>}。</li>
      {fish.stateHold&&<li>持续核验：{t(fish.stateHold.fromMs)} 至截止，S 连续高于 <b>{num(fish.stateHold.threshold)}</b> 已覆盖 <b>{num(fish.stateHold.verifiedHours)} 小时</b>，期间最低 <b>{num(fish.stateHold.minimum)}</b>；要求至少 {num(fish.stateHold.requiredHours)} 小时。</li>}
      {!!fish.constraints?.length && <li>附加约束：{fish.constraints.map((c, i) => `${c}（起点 ${fish.startConstraints?.[i] ? '满足' : '—'} / 截止 ${fish.cutoffConstraints?.[i] ? '满足' : '—'}）`).join('；')}</li>}
    </ol>
    <Trace fish={fish} />
  </div>;
}

/** 本轮为什么只进来这几个：其余币卡在哪一步、本币排第几、本币此前越线次数。 */
function NoiseEvidence({ fish, round, identity, label }: { fish: FishSnapshot; round: FishRoundSummary | null; identity: string; label?: string }) {
  const scale = fish.scale ?? 1;
  const crossings = fish.originCrossing || isTrendDBarReading(fish) ? undefined : fish.crossings;
  return <div className="space-y-1">
    {round ? <>
      <p>{label ?? '本轮'}共判定 <b>{round.total}</b> 个币，只有 <b>{round.counts.hit ?? 0}</b> 个命中（{pct(round.counts.hit ?? 0, round.total)}）{round.partial && '（这一轮中途取消，只覆盖了一部分币）'}。其余：</p>
      <ul className="list-disc space-y-0.5 pl-4">{ORDER.filter(k => round.counts[k]).map(k => <li key={k}>{OUTCOME[k]}：{round.counts[k]} 个</li>)}</ul>
      {round.quantiles && Number.isFinite(round.threshold) && <p>本轮截止读数（{round.valid} 个可读）：中位数 {num(round.quantiles.p50 * scale)}、P90 {num(round.quantiles.p90 * scale)}、P99 {num(round.quantiles.p99 * scale)}、{round.direction === '>' ? '最高' : '最低'} {num((round.direction === '>' ? round.quantiles.max : round.quantiles.min) * scale)}；捕捞条件 {fish.originCrossing?originCrossingText(fish.direction,fish.threshold,fish.originCrossing):captureLimitText(round.direction,round.threshold,round.range)}。</p>}
      {round.ranks[identity] != null && <p>本币截止读数在 {round.valid} 个可读的币里排第 <b>{round.ranks[identity]}</b>（前 {pct(round.ranks[identity], round.valid)}）。</p>}
      {!!round.top.length && Number.isFinite(round.threshold) && <details><summary className="cursor-pointer text-muted-foreground">本轮读数最靠前的 {round.top.length} 个币</summary>
        <table className="mt-1 w-full text-left font-mono text-[10px] tabular-nums"><tbody>{round.top.map(r => <tr key={fishRoundIdentity(r)} className={fishRoundIdentity(r) === identity ? 'text-primary' : ''}><td className="pr-2">{r.symbol}{r.exchange && r.exchange !== 'binance' ? ` · ${r.exchange}` : ''}</td><td className="pr-2">{num(r.reading * scale)}</td><td className="font-sans">{OUTCOME[r.outcome] ?? r.outcome}</td></tr>)}</tbody></table>
        {isTrendDBarReading(fish) ? <p className="mt-1 text-muted-foreground">读数达标后还要通过本轮排除检查。</p> :
        <p className="mt-1 text-muted-foreground">读数更靠前却没进来的币，多半是「早已在门槛之上、找不到起点」——它们不是这一轮刚越线的。</p>}
      </details>}
    </> : <p className="text-muted-foreground">没有找到这一轮的记录（本机只保存最近 40 轮；更早的捕捞或换了浏览器时看不到）。</p>}
    {fish.crossing?.version===DURATION_VERSION ? <p>可用区间内满足持续时间 {crossings} 次。</p> : fish.crossing?.version===POINT_CROSSING_VERSION ? <p>可用区间内同方向穿越 {crossings} 次。</p> : crossings != null && <p>本币在可用区间里越线 {crossings} 次：{crossings <= 1 ? '只有这一次，不是在门槛附近来回穿越。' : `此前还越线过 ${crossings - 1} 次又回落，记的是最近、并且一直保持到截止的这一次。`}</p>}
  </div>;
}

export function FishProcessDetail({ signal, hideTitle = false }: { signal: TradeSignal; hideTitle?: boolean }) {
  const fish = signal.fish;
  if (!fish) return <p>旧记录，没有读数快照。</p>;
  const identity = fishRoundIdentity({ exchange: signal.exchange, market: signal.market, symbol: signal.symbol });
  const members = fish.algorithms ?? [];
  const multi = members.length > 0;
  const round = readFishRound(fish.algorithmKey, fish.cutoffMs);
  const old = !multi && !fish.trace;
  return <div className="space-y-3 text-[11px] leading-relaxed" data-testid="fish-process-detail">
    {!hideTitle && <p className="font-medium">{signal.symbol} · 信号时间 {formatUTC8(signal.timeMs)}</p>}
    {signal.fishArchive && <p className="text-muted-foreground">入舱时间 {formatUTC8(signal.fishArchive.at)} · 保留该轮捕获快照；以后重新命中也不会覆盖。</p>}
    {old && <p className="text-muted-foreground">这条是较早捕到的，当时没有记下过程数据；下面只列快照里有的读数。重新捕捞后会有完整过程。</p>}
    {!multi ? <>
      <section className="space-y-1.5 border-t border-border/50 pt-3 first:border-t-0 first:pt-0"><h4 className="text-xs font-medium">凭什么击中</h4>
        <p className="text-muted-foreground">规则：{fishSourceLabel({ ...fish, featureShort: fish.featureShort ?? 'CBI-2' })} 的「{fishMetricLabel(fish)}」{fish.originCrossing?originCrossingText(fish.direction,fish.threshold,fish.originCrossing):captureLimitText(fish.direction??'>',fish.threshold,fish.range)}{fish.unit ? ` ${fish.unit}` : ''}{fish.originCrossing?'。':isTrendDBarReading(fish) ? '。每根收盘重新判定，已持仓跳过。' : '；截止时满足，并且是在可用区间里刚越线、一直保持到截止的这一轮。'}</p>
        <HitEvidence fish={fish} signalTime={signal.timeMs} />
      </section>
      <section className="space-y-1.5 border-t border-border/50 pt-3 first:border-t-0 first:pt-0"><h4 className="text-xs font-medium">为什么避开了其他噪音</h4><NoiseEvidence fish={fish} round={round} identity={identity} /></section>
    </> : <>
      <section className="space-y-1.5 border-t border-border/50 pt-3 first:border-t-0 first:pt-0"><h4 className="text-xs font-medium">凭什么击中（{fish.roles?.length ? '嗅探角色：同一个币只算 1 条' : fish.combination === 'or' ? '并集：满足任一' : fish.combination === 'all' ? '先后补齐：哪个算法最后补齐都算' : '交集：同时满足'}）</h4>
        {fish.roles?.length ? <p className="text-muted-foreground" data-testid="fish-roles-evidence">{fishRolesText(fish, formatUTC8)}</p> : null}
        <p className="text-muted-foreground">{fish.roles?.some(r=>r.combination==='ordered') ? '指定顺序的角色以最后一步补齐为准，允许同根触发，前面的步骤必须持续满足。' : fish.roles?.length ? `命中的是算法 ${(fish.hitAlgorithms ?? []).join('、')}。` : fish.combination === 'or' ? `命中的是算法 ${(fish.hitAlgorithms ?? []).join('、')}；信号时间取命中算法里最早的起点。` : fish.combination === 'all' ? `各算法在截止时都满足；信号时间是全部补齐的那一刻，由算法 ${(fish.lastAlgorithms ?? []).join('、')} 最后补齐。其余算法在此之前已连续满足，起点可早于回看。` : '每个算法都在截止时满足；信号时间取各算法起点里最晚的那个（从那一刻起全部同时成立）。'}</p>
        {members.map((m, i) => <div key={i} className="space-y-1 border-l border-border/60 pl-2">
          <p className="font-medium">算法 {i + 1} · {fishSourceLabel(m)} · {fishMetricLabel(m)} {m.originCrossing?originCrossingText(m.direction,m.threshold,m.originCrossing):captureLimitText(m.direction??'>',num(m.threshold),m.range)}{(fish.roles?.length || fish.combination === 'or') && !(fish.hitAlgorithms ?? []).includes(i + 1) ? <span className="ml-1 font-normal text-muted-foreground">（这一算法没命中：{OUTCOME[(m as { outcome?: string }).outcome ?? ''] ?? '—'}）</span> : null}</p>
          {(fish.combination !== 'or' || (fish.hitAlgorithms ?? []).includes(i + 1)) && <HitEvidence fish={m} combinedAt={signal.timeMs} />}
        </div>)}
      </section>
      <section className="space-y-1.5 border-t border-border/50 pt-3 first:border-t-0 first:pt-0"><h4 className="text-xs font-medium">为什么避开了其他噪音</h4>
        {round ? <p>本轮组合判定 <b>{round.total}</b> 个币，命中 <b>{round.counts.hit ?? 0}</b> 个；各算法单独命中：{(round.members ?? []).map((x, i) => `算法 ${i + 1} ${x.hits} 个`).join('、')}。{fish.roles?.length ? '各角色先独立判定，同一个币只计一次。' : fish.combination === 'or' ? '并集只是把各算法单独命中的币合在一起，每个币留一条。' : '交集要求每个算法都命中，所以比任何一个算法单独命中的都少。'}</p> : <p className="text-muted-foreground">没有找到这一轮的组合记录（本机只保存最近 40 轮）。</p>}
        {members.map((m, i) => <details key={i}><summary className="cursor-pointer text-muted-foreground">算法 {i + 1} · {fishMetricLabel(m)} 本轮的筛选</summary><NoiseEvidence fish={m} round={readFishRound(m.algorithmKey, m.cutoffMs)} identity={identity} label={`算法 ${i + 1} 本轮`} /></details>)}
      </section>
    </>}
  </div>;
}

/** 列表里的「捕捞过程」入口：点开才读本轮记录。 */
/**
 * 列表里的「捕捞过程」入口：点开是屏幕正中的对话框（不贴着按钮弹出），点开才读本轮记录。
 * 【用户要求】2026-10-20「捕捞过程点开之后的卡片，位置有问题、不美观、不和谐。要保证美观、居中对齐」。
 */
export function FishProcessButton({ signal, captures }: { signal: TradeSignal; captures?: readonly TradeSignal[] }) {
  const [open, setOpen] = useState(false);
  const [captureId, setCaptureId] = useState<string>();
  const capture = captures?.find(item => item.id === captureId) ?? captures?.[0] ?? signal;
  return <>
    {/* 【用户要求】2026-10-28 精简：列头已写「捕捞过程」，每行只放一个淡色图标，不再逐行重复文字 */}
    <button type="button" aria-label="捕捞过程" title={`查看 ${signal.symbol} 的捕捞过程`} className="-my-1 -ml-1 inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground/50 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" data-testid="fish-process-open" onClick={() => setOpen(true)}><ScrollText aria-hidden className="h-3.5 w-3.5"/></button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[85vh] w-[calc(100vw-2rem)] max-w-xl flex-col gap-3 overflow-hidden p-0" data-testid="fish-process-dialog">
        <DialogHeader className="border-b border-border/60 px-5 pb-3 pt-5 text-left">
          <DialogTitle className="font-mono text-sm">{signal.symbol}<span className="ml-2 font-sans text-xs font-normal text-muted-foreground">捕捞过程</span></DialogTitle>
          <DialogDescription className="text-[11px]">信号时间 {formatUTC8(signal.timeMs)}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">{open && <>
          {captures && captures.length > 1 && <label className="mb-3 flex flex-wrap items-center gap-2 text-xs">
            捕捞记录
            <select aria-label="捕捞记录" value={capture.id} onChange={event => setCaptureId(event.target.value)} className="min-w-0 max-w-full rounded-md border bg-background px-2 py-1">
              {captures.map((item, index) => {
                const at = fishCaptureTime(item);
                return <option value={item.id} key={item.id}>{index + 1} · {at ? formatUTC8(at) : '时间未记录'} · {fishCaughtBy(item).join(' / ')}</option>;
              })}
            </select>
          </label>}
          <FishProcessDetail signal={capture} hideTitle />
        </>}</div>
      </DialogContent>
    </Dialog>
  </>;
}
