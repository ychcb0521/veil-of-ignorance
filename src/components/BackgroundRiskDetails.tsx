import { useState } from 'react';
import { downloadTextFile, safeExportFileName } from '@/lib/downloadTextFile';
import { formatUTC8 } from '@/lib/timeFormat';
import { BACKGROUND_FEATURES, BACKGROUND_AUDIT_FIELDS, backgroundFeatureValues } from '@/lib/fish/backgroundFeatures';
import { BACKGROUND_INDICATORS, backgroundChartSeries, type BackgroundIndicator } from '@/lib/fish/backgroundIndicators';
import { BACKGROUND_DEFAULTS, BACKGROUND_VERSION, type BackgroundParams, type BackgroundResult } from '@/lib/fish/backgroundRisk';

type Value = number | null;
const tones = ['#0284c7', '#d97706', '#0d9488'];
const reasons:Record<string,string> = {
  CROSS_SECTION_HARD_REJECT:'横截面硬红线', HAWKES_PIN_STORM:'短期连续插针', ANALOG_MAE_BREACH:'历史同类止损击穿率高',
  ANALOG_MAE_UNSAFE:'回撤安全比不足', ANALOG_WHIPSAW:'扫损后反转率高', MISSING_PRIOR:'缺少同一时刻横截面先验',
  NOVEL_REGIME_DISCORD:'未找到相似历史状态', EVT_UNSAFE:'极值插针可能穿透止损', EVT_FAT_TAIL:'影线尾部过厚',
  ANALOG_MAE_CAUTION:'回撤安全比接近阈值', HAWKES_ELEVATED:'插针概率升高',
};
const statusText = { REJECT:'否决', REDUCE:'降低仓位', PASS:'放行' };
const format = (v:Value) => v == null || !Number.isFinite(v) ? '—' : Number(v.toPrecision(6)).toString();
const percent = (v?:Value) => v==null ? '—' : (100*v).toFixed(2)+'%';
const display = (v:unknown) => v == null ? '—' : typeof v === 'boolean' ? v ? '是' : '否' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const button = 'rounded border border-border/70 px-2 py-1 hover:bg-muted disabled:opacity-40';

export function BackgroundFeatureTable({result}:{result?:BackgroundResult}) {
  const fields = result ? backgroundFeatureValues(result) : BACKGROUND_FEATURES;
  return <div className="overflow-x-auto">
    <table aria-label="背景调查特征值" className="w-full whitespace-nowrap text-left text-[11px] tabular-nums">
      <thead className="text-muted-foreground"><tr>
        {['字段',...(result ? ['读数'] : []),'单位','类型 / 范围','更新'].map(name=><th key={name} className="px-2 py-1 font-normal">{name}</th>)}
      </tr></thead>
      <tbody className="divide-y divide-border/50">{fields.map(field => <tr key={field.key}>
        <th scope="row" className="px-2 py-1 font-normal">{field.label}<code className="block text-[10px] text-muted-foreground">{field.key}</code></th>
        {'value' in field && <td className="px-2 font-mono">{display(field.value)}</td>}
        <td className="px-2">{field.unit}</td><td className="px-2">{field.type} · {field.range}</td><td className="px-2">{field.update}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

interface Line { label:string; values:Value[]; color:string; dashed?:boolean }
/** 每种单位独立纵轴。缺失读数、缺 K 和未收盘 K 均不连线。 */
function Plot({lines, unit, times}:{lines:Line[]; unit:string; times:number[]}) {
  const values = lines.flatMap(line => line.values.filter((v):v is number => v != null));
  const low = Math.min(0,...values), high = Math.max(0,...values) || 1;
  const x = (i:number) => 4 + 392 * (times.length === 1 ? 0.5 : (times[i]-times[0]) / (times.at(-1)!-times[0] || 1));
  const y = (v:number) => 5 + 66 * (high-v)/(high-low);
  return <div className="min-w-0 space-y-1">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[11px]">
      <span className="text-muted-foreground">{unit}</span>
      {lines.map(({label,values,color})=><span key={label} className="inline-flex items-center gap-1">
        <span className="h-2 w-2 rounded-full" style={{backgroundColor:color}}/>{label}
        <b className="font-mono font-medium" title={display(values.at(-1))}>{format(values.at(-1) ?? null)}</b>
      </span>)}
    </div>
    {!values.length ? <p className="py-1 text-muted-foreground">此时段暂无有效读数</p> :
    <div className="flex gap-1">
      <div className="flex min-w-9 flex-col justify-between text-right font-mono text-[10px] text-muted-foreground">
        <span>{format(high)}</span><span>{format(low)}</span>
      </div>
      <svg role="img" aria-label={lines.map(l=>l.label).join('、')+'趋势'} viewBox="0 0 400 76" preserveAspectRatio="none" className="h-20 min-w-0 flex-1 overflow-visible">
        {[high,(high+low)/2,low].map((tick,i)=><line key={i} x1={0} x2={400} y1={y(tick)} y2={y(tick)} stroke="currentColor" opacity=".12"/>)}
        {lines.map(({label,values,color,dashed})=>{
          const path = values.map((v,i)=>v == null ? '' :
            (i && values[i-1]!=null && times[i]-times[i-1]===300000 ? 'L':'M') + x(i)+' '+y(v)).join(' ');
          return <g key={label} stroke={color} fill={color}>
            <path d={path} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeDasharray={dashed?'4 3':undefined} fill="none"/>
            {values.map((v,i)=>v != null && (values[i+1]==null || times[i+1]-times[i]!==300000) ?
              <circle key={i} cx={x(i)} cy={y(v)} r={2}><title>{formatUTC8(times[i])} · {label} {v}</title></circle> : null)}
          </g>;
        })}
      </svg>
    </div>}
  </div>;
}

function IndicatorPlot({item,rows,long}:{long:boolean;item:BackgroundIndicator;rows:readonly BackgroundResult[]}) {
  const {core,components} = backgroundChartSeries(item,rows);
  const a = components[item.components[0]], b = components[item.components[1]];
  const times = rows.map(r=>r.audit.asOf);
  const line = (label:string,values:Value[],index:number,dashed=false) => ({label,values,color:tones[index],dashed});
  const plot = (unit:string,...lines:Line[]) => <Plot unit={unit} lines={lines} times={times}/>;
  const charts = () => {
    switch (item.id) {
      case 'IND_HAWKES_TOXICITY':
        return long ? <>
          {plot('倍',line('下插针毒性',core,0),line('下插针警戒线',a,1,true),line('上插针聚集度',rows.map(r=>r.audit.upHtr??null),2))}
          {plot('未来 1 小时',line('下插针概率',b,0),line('上插针概率',rows.map(r=>r.audit.upProbability1h??null),2))}
        </> : <>{plot('倍',line('相对毒性',core,0),line('警戒线',a,1,true))}{plot('概率',line('1 小时插针概率',b,2))}</>;
      case 'IND_EVT_WICK_ENVELOPE':
        return plot('价格距离',line(long?'下影 VaR99':'VaR99',core,0),line(long?'下影 ES99':'ES99',a,1),line('预设止损距离',b,2,true));
      case 'IND_ANALOG_MAE_BAND':
        return <>{plot('ATR',line('回撤边界',core.map(v=>v==null ? null : -v),0),line('盈利中位数',a,1))}
          {plot('个',line('有效样本量',b,2))}</>;
      case 'IND_EB_SAFETY_SCORE':
        return <>{plot('倍',line('回撤安全比',core,0),line('建议仓位系数',b,2))}{plot('概率',line('后验止损击穿率',a,1))}</>;
    }
  };
  return <section aria-label={item.name} className="space-y-2 rounded-md border border-border/60 p-3">
    <h4 className="font-medium">{item.name}</h4>
    {charts()}
    <div className="flex flex-wrap justify-between gap-1 text-[10px] tabular-nums text-muted-foreground">
      <span>{formatUTC8(times[0])}</span>{times.length>1 && <span>{formatUTC8(times.at(-1)!)}</span>}
    </div>
  </section>;
}

interface Props {
  results:readonly BackgroundResult[]; symbol:string; params?:Partial<BackgroundParams>;
  method?:string; peers?:readonly string[]; skipped?:readonly string[]; initialIndicator?:string;
}
export function BackgroundRiskDetails({results,symbol,params,method,peers,skipped,initialIndicator}:Props) {
  const [time,setTime] = useState<number>();
  const [chart,setChart] = useState<BackgroundIndicator>(()=>BACKGROUND_INDICATORS.find(x=>x.id===initialIndicator) ?? BACKGROUND_INDICATORS[0]);
  if (!results.length) return <p role="status">暂无已收盘的 5 分钟调查结果</p>;
  const found = time == null ? -1 : results.findIndex(row=>row.audit.asOf===time);
  const index = found<0 ? results.length-1 : found;
  const row = results[index], {audit,decision,reason_codes} = row;
  const long=(params?.direction??BACKGROUND_DEFAULTS.direction)==='long';
  const select = (i:number)=>setTime(i===results.length-1?undefined:results[i].audit.asOf);
  const exportAudit = () => {
    const report = {version:BACKGROUND_VERSION,symbol,interval:'5m',method,params,peers,skipped,indicator:chart.id,asOf:audit.asOf,
      fields:BACKGROUND_FEATURES,auditFields:BACKGROUND_AUDIT_FIELDS,results:results.slice(0,index+1)};
    downloadTextFile(safeExportFileName(symbol+'-背景调查-5m-'+audit.asOf+'.json'), JSON.stringify(report), 'application/json', false);
  };
  return <section aria-label="背景调查详情" className="min-w-0 space-y-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{symbol} · {statusText[decision]}</strong>
      <span className="tabular-nums">{formatUTC8(audit.asOf)} UTC+8</span>
      {!long && <span>本底窗口插针 {audit.eventCount} 次</span>}
      <button type="button" className={button+' ml-auto'} onClick={exportAudit}>导出调查记录</button>
    </div>
    <div aria-label="完整窗口插针次数" className="flex flex-wrap gap-2 rounded-md bg-muted/40 p-2 tabular-nums">
      <strong>完整窗口插针次数</strong>
      {audit.fullTotalPinCount==null ? <span>无读数（未满窗口）</span> :
        <span>上针 {audit.fullUpPinCount} 次 + 下针 {audit.fullDownPinCount} 次 = 合计 {audit.fullTotalPinCount} 次</span>}
    </div>
    <div aria-label="上下插针比" className="flex flex-wrap gap-2 rounded-md bg-muted/40 p-2 tabular-nums">
      <strong>上下插针比</strong>
      <span>上针 {format(audit.upEventCount??null)} 次 ÷ 下针 {format(audit.downEventCount??null)} 次</span>
      <span>{audit.upDownPinRatio!=null ? '= '+audit.upDownPinRatio+' 倍'
        : audit.downEventCount===0 ? '无读数（下针为零）' : '无读数（未满窗口）'}</span>
    </div>
    <div aria-label="上下插针差值" className="flex flex-wrap gap-2 rounded-md bg-muted/40 p-2 tabular-nums">
      <strong>上下插针差值</strong>
      <span>上针 {format(audit.upEventCount??null)} 次 − 下针 {format(audit.downEventCount??null)} 次</span>
      <span>{audit.upDownPinDifference!=null ? '= '+audit.upDownPinDifference+' 次' : '无读数（未满窗口）'}</span>
    </div>
    {long && <div className="grid gap-2 sm:grid-cols-2" aria-label="做多插针分向统计">
      <div className="rounded-md bg-orange-500/10 p-2">
        <strong>↓ 下插针 · 风险</strong>{' '}{audit.atr==null?'预热中':audit.mark>0?'本根触发':'本根未触发'}
        <div>窗口内 {audit.atr==null?'—':audit.eventCount} 次 · HTR {audit.atr==null?'—':format(row.features.bg_hawkes_htr)}
          · 未来 1 小时 {percent(audit.atr==null?null:row.features.bg_hawkes_pin_prob_1h)}</div>
      </div>
      <div className="rounded-md bg-emerald-500/10 p-2">
        <strong>↑ 上插针 · 正向观察</strong>{' '}{audit.upPin==null?'暂无读数':audit.upPin?'本根触发':'本根未触发'}
        <div>窗口内 {format(audit.upEventCount??null)} 次 · HTR {format(audit.upHtr??null)}
          · 未来 1 小时 {percent(audit.upProbability1h)}</div>
      </div>
      <p className="text-muted-foreground sm:col-span-2">窗口为 {params?.baseWindow??BACKGROUND_DEFAULTS.baseWindow} 根 5 分钟线。上插针不触发或抵消风险裁决。插针概率不代表涨跌概率。</p>
    </div>}
    {reason_codes.length>0 && <p className="break-words font-mono text-[11px]">{reason_codes.map(code=><span className="mr-3 inline-block" key={code}>{reasons[code]} <code className="text-muted-foreground">{code}</code></span>)}</p>}
    {!audit.evtValid && <p className="text-muted-foreground">EVT 样本不足，个体尾部估计不可用。</p>}
    {results.length>1 && <div className="flex items-center gap-2">
      <button type="button" className={button} onClick={()=>select(index-1)} disabled={!index}>上一根</button>
      <input type="range" min="0" max={results.length-1} value={index} aria-label="调查收盘时刻" aria-valuetext={formatUTC8(audit.asOf)}
        onChange={e=>select(Number(e.target.value))} className="min-w-0 flex-1"/>
      <button type="button" className={button} onClick={()=>select(index+1)} disabled={index===results.length-1}>下一根</button>
    </div>}
    <select aria-label="背景调查指标" value={chart.id} className="h-8 max-w-full rounded border bg-background px-2"
      onChange={e=>setChart(BACKGROUND_INDICATORS.find(item=>item.id===e.target.value)!)}>
      {BACKGROUND_INDICATORS.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <IndicatorPlot long={long} item={chart} rows={results.slice(Math.max(0,index-287),index+1)}/>
    <details><summary className="cursor-pointer py-1">背景调查特征值 · {BACKGROUND_FEATURES.length} 项</summary>
      <BackgroundFeatureTable result={row}/>
    </details>
    <details><summary className="cursor-pointer py-1">调查依据 · {audit.neighbors.length} 个历史邻居</summary>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px]">
        {Object.entries(audit).filter(([k])=>k!=='neighbors').map(([key,value])=><div key={key} className="contents">
          <dt className="text-muted-foreground">{BACKGROUND_AUDIT_FIELDS[key as keyof typeof BACKGROUND_AUDIT_FIELDS] ?? key}</dt>
          <dd className="break-all font-mono">{display(value)}</dd>
        </div>)}
      </dl>
      {!!audit.neighbors.length && <div className="mt-2 overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-[11px] tabular-nums" aria-label="历史类比邻居">
        <thead><tr>{['开盘时间 UTC+8','距离','权重','MAE','MFE','击穿','反转'].map(v=><th key={v} className="pr-2">{v}</th>)}</tr></thead>
        <tbody>{audit.neighbors.map(n=><tr key={n.openTime}>
          <td className="pr-2">{formatUTC8(n.openTime)}</td>
          {[n.distance,n.weight,n.mae,n.mfe].map((v,i)=><td key={i} className="pr-2" title={String(v)}>{format(v)}</td>)}
          <td>{display(n.breach)}</td><td>{display(n.whipsaw)}</td>
        </tr>)}</tbody>
      </table></div>}
    </details>
  </section>;
}
