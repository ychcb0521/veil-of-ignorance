import {isNetFeature} from '@/lib/rollingNet';
import {signedSums} from '@/lib/fish/cumulativeStrength';
import {isPhase} from '@/lib/fish/entryPhases';
import { rankingFields, readStrength, isStrength } from '@/lib/fish/strengthDefinition';
import { fishFeatureDefinitions } from '@/lib/fish/features';
import { fishStatistics } from '@/lib/fish/algorithm';
import { accountFeatureDefs } from '@/lib/featureSource';
import { algorithmMetricMenu } from '@/lib/fish/algorithmMetricMenu';
import type { StrengthDraft } from '@/lib/fish/qualityAdditionMetric';
import { ROLLING_RETURN_ID } from '@/lib/fish/rollingReturn';
import { InvestigationEnabled } from './InvestigationEnabled';
import { BackgroundConfigFields } from './BackgroundConfigFields';
import { BACKGROUND_ALGORITHMS, defaultBackgroundConfig, fullWindowPinHelp, PIN_RATIO_METRIC } from '@/lib/fish/backgroundRegistry';
import { CDA_HOURLY_TIME_SCALE, usesHourlyCda } from '@/lib/cdaPeriods';
import { useContext, useId, useMemo } from 'react';
import { DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF,AVG_HOURS_PRESETS, HALF_LIFE_PRESETS, avgHoursOf, halfLifeOf, intervalOf, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import { additionMetricBaseDefinition, additionMetricTime, additionMetricTimeFields, metricBarPeriod, metricIntervalOptions, type AdditionMetricTime } from '@/lib/fish/qualityAdditionMetric';
import type { FishSnapshot } from '@/lib/fish/algorithm';

const field = 'h-7 min-w-0 rounded border border-border/60 bg-background px-2 text-foreground';

export function FishMetricTimeFields({ label, metric, featureId, definition, snapshot, time: draftTime, onChange, disabled, compactVeto, className = '' }: {
  label: string;
  metric?: string;
  featureId?: string;
  definition?: DeepDigFeatureDef;
  snapshot?: FishSnapshot;
  time?: AdditionMetricTime;
  onChange: (time: AdditionMetricTime) => void;
  disabled?: boolean;
  compactVeto?: boolean;
  className?: string;
}) {
  const id = useId();
  const options = useMemo(() => {
    try {
      const base = snapshot ? additionMetricBaseDefinition(snapshot) : definition;
      if (!base || !metric) return;
      return { base, periods: metricIntervalOptions(base), hours: additionMetricTimeFields(base.formula, metric) };
    } catch {
      return;
    }
  }, [definition, snapshot, metric]);
  const method = useContext(InvestigationEnabled) && BACKGROUND_ALGORITHMS.find(item=>item.id===(snapshot?.featureId ?? featureId));
  if (method) {
    const config=draftTime?.background ?? (snapshot && additionMetricTime(snapshot).background) ?? defaultBackgroundConfig();
    const {baseWindow,atrPeriod}=config.params;
    const pinHelp=metric && fullWindowPinHelp(metric);
    const windowNote = pinHelp && <p className="basis-full text-xs text-muted-foreground">
        {pinHelp}
        计算与风险方向无关。窗口 {baseWindow} 根 5 分钟线（{baseWindow*5} 分钟），含 ATR 预热需 {baseWindow+atrPeriod-1} 根。
        {metric===PIN_RATIO_METRIC ? '未满窗或下针为零' : '未满窗'}时跳过本条否决，位置条件不触发。
      </p>;
    return <>
      {!compactVeto && windowNote}
      <BackgroundConfigFields label={label} inlineHelp={compactVeto ? <>
        <p>命中条件即排除。「＜」表示低于门槛，「≥」表示达到或超过门槛。</p>
        {pinHelp && <p>同一窗口分别统计上针和下针。</p>}
        {windowNote}
      </> : undefined} disabled={disabled} method={method.id} config={config}
        onChange={background=>onChange({background})}/>
    </>;
  }
  if (!options) return null;
  const { base, periods, hours } = options;
  const time = draftTime ?? (snapshot && additionMetricTime(snapshot));
  if (isPhase(base.id)) return <span className="text-xs text-muted-foreground">进场期信号库 · 符合为 1，不符为 0，缺记录不命中。选 &gt; 0 判断符合。</span>;
  if (isStrength(base.id)) {
    const saved = readStrength(base)!;
    const draft = time?.strength ?? {...saved,hours:String(saved.hours),compareHours:String(saved.compareHours)};
    return <StrengthFields label={label} draft={draft} change={strength=>onChange({strength})}
      disabled={disabled} className={className} metric={metric}/>;
  }
  const interval = time?.interval ?? intervalOf(base);
  const barPeriod = metricBarPeriod(base);
  const hourly = usesHourlyCda(base);
  const timeScale = hourly ? CDA_HOURLY_TIME_SCALE : 1;
  const fields = <div className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground ${className}`}>
    <label className="inline-flex items-center gap-1">
      K 线周期
      <select aria-label={`${label} K 线周期`} className={field} disabled={disabled || periods.length < 2} value={interval}
        onChange={event => {
          const next = periods.find(period => period === event.target.value);
          if (next) {
            const updated = { ...time, interval: next };
            if (next === intervalOf(base)) delete updated.interval;
            onChange(updated);
          }
        }}>
        {!periods.includes(interval) && <option value={interval}>{interval}</option>}
        {periods.map(period => <option key={period} value={period}>{period}</option>)}
      </select>
    </label>
    {barPeriod !== undefined && <label className="inline-flex items-center gap-1">
      {barPeriod.name} 周期
      <input aria-label={`${label} ${barPeriod.name} 周期（根）`} type="number" min="1" step="1" disabled={disabled}
        value={time?.[barPeriod.key] ?? ''} placeholder={String(barPeriod.bars)} title={`留空使用原公式的 ${barPeriod.bars} 根 K 线`}
        className={field + ' w-24 font-mono tabular-nums'} onChange={event => {
          const updated = { ...time };
          if (event.target.value) updated[barPeriod.key] = event.target.value;
          else delete updated[barPeriod.key];
          onChange(updated);
        }}/>
      根
    </label>}
    {barPeriod?.smooth && <label className="inline-flex items-center gap-1">
      平滑 S
      <input aria-label={label+' 平滑根数'} type="number" min="1" step="1" disabled={disabled}
        value={time?.smoothBars ?? ''} placeholder={String(barPeriod.smoothBars ?? time?.adxBars ?? barPeriod.bars)}
        className={field+' w-24 font-mono tabular-nums'} onChange={event=>{
          const next={...time};
          if (event.target.value) next.smoothBars=event.target.value;
          else delete next.smoothBars;
          onChange(next);
        }}/>
      根（留空{barPeriod.smoothBars?'沿用公式':'跟随周期'}）
    </label>}
    {barPeriod?.memoryBars!==undefined && <label className="inline-flex items-center gap-1">记忆周期
      <input aria-label={label+' 记忆周期'} type="number" min="1" step="1" disabled={disabled}
        value={time?.memoryBars??''} placeholder={String(barPeriod.memoryBars)} className={field+' w-20 font-mono'}
        onChange={e=>onChange({...time,memoryBars:e.target.value||undefined})}/>
    </label>}
    {barPeriod?.ratioFloor!==undefined && <label className="inline-flex items-center gap-1">最小分母
      <input aria-label={label+' 最小分母'} type="number" min="0" step="any" disabled={disabled}
        value={time?.ratioFloor??''} placeholder={String(barPeriod.ratioFloor)} className={field+' w-24 font-mono'}
        onChange={e=>onChange({...time,ratioFloor:e.target.value||undefined})}/>
    </label>}
    {barPeriod?.returnWeight !== undefined && <label className="inline-flex items-center gap-1">
      {barPeriod.ratioFloor!==undefined?'正量权重':'涨跌幅权重'}
      <input aria-label={label+(barPeriod.ratioFloor!==undefined?' 正量权重':' 涨跌幅权重')} type="number" min="0" step="any" disabled={disabled}
        value={time?.returnWeight ?? ''} placeholder={String(barPeriod.returnWeight)} className={field + ' w-24 font-mono tabular-nums'}
        onChange={event => {
          const updated = { ...time };
          if (event.target.value) updated.returnWeight = event.target.value;
          else delete updated.returnWeight;
          onChange(updated);
        }}/>
    </label>}
    {barPeriod?.volumeWeight !== undefined && <label className="inline-flex items-center gap-1">
      {barPeriod.ratioFloor!==undefined?'负量权重':'成交量权重'}
      <input aria-label={label+(barPeriod.ratioFloor!==undefined?' 负量权重':' 成交量权重')} type="number" min="0" step="any" disabled={disabled}
        value={time?.volumeWeight ?? ''} placeholder={String(barPeriod.volumeWeight)} className={field + ' w-24 font-mono tabular-nums'}
        onChange={event => {
          const updated = { ...time };
          if (event.target.value) updated.volumeWeight = event.target.value;
          else delete updated.volumeWeight;
          onChange(updated);
        }}/>
    </label>}
    {hours.map(key => {
      const name = isNetFeature(base.id) && key !== 'window' ? (key==='hl'?'累积时长':'滚动时长') : key === 'window' ? '均值窗口' : key === 'avgh' ? (base.id===ROLLING_RETURN_ID?'涨幅周期':'公式回看') : '半衰期';
      const value = time?.[key] ?? '';
      const set = (value: string) => {
        const next = { ...time };
        if (value === '') delete next[key];
        else next[key] = value;
        onChange(next);
      };
      const presetId = id + '-' + key;
      return <div key={key} className="inline-flex flex-wrap items-center gap-1">
        <label className="inline-flex items-center gap-1">
          {name}
          <input aria-label={`${label} ${name}（小时）`} type="number" inputMode="decimal" min="0" step="any" list={presetId}
            placeholder={key === 'window' ? '原公式' : String(key === 'hl' ? halfLifeOf(base) : avgHoursOf(base))}
            title="留空使用原公式参数" disabled={disabled} value={value} onChange={event => set(event.target.value)}
            className={field + ' w-24 font-mono tabular-nums'}/>
          小时
        </label>
        <datalist id={presetId}>{(key === 'hl' ? HALF_LIFE_PRESETS : AVG_HOURS_PRESETS).map(hours => <option key={hours} value={hours * timeScale}/>)}</datalist>
        {base.id===ROLLING_RETURN_ID && key==='avgh' && [1,6,12,24,48].map(h=><button key={h} type="button" disabled={disabled}
          aria-pressed={Number(value||avgHoursOf(base))===h} className="rounded border px-1 py-0.5 aria-pressed:border-primary/60 aria-pressed:text-primary"
          onClick={()=>set(String(h))}>{h}h</button>)}
        {key === 'window' && [1, 24].map(hours => String(hours * timeScale)).map(preset => <button key={preset} type="button" disabled={disabled}
          aria-label={`${label} ${name} ${preset} 小时`} aria-pressed={value !== '' && Number(value) === Number(preset)}
          onClick={() => set(preset)} className="h-6 rounded border border-border/60 px-1.5 hover:text-foreground aria-pressed:border-primary/50 aria-pressed:text-primary disabled:opacity-40">{preset}h</button>)}
      </div>;
    })}
  </div>;
  if (!compactVeto) return fields;
  const summary = [
    interval,
    barPeriod && (time?.[barPeriod.key] || barPeriod.bars) + ' 根',
    barPeriod?.smooth && '平滑 ' + (time?.smoothBars || barPeriod.smoothBars || '跟随周期'),
    barPeriod?.memoryBars!==undefined && '记忆周期 '+(time?.memoryBars||barPeriod.memoryBars),
    barPeriod?.ratioFloor!==undefined && '最小分母 '+(time?.ratioFloor||barPeriod.ratioFloor),
    barPeriod?.volumeWeight !== undefined && (barPeriod.ratioFloor!==undefined?'负量权重 ':'成交量权重 ') + (time?.volumeWeight || barPeriod.volumeWeight),
    barPeriod?.returnWeight !== undefined && (barPeriod.ratioFloor!==undefined?'正量权重 ':'权重 ') + (time?.returnWeight || barPeriod.returnWeight),
    ...hours.map(key => time?.[key] &&
      (key === 'window' ? '均值 ' : key === 'avgh' ? '回看 ' : '半衰期 ') + time[key] + 'h'),
  ].filter(Boolean).join(' · ');
  return <details className="min-w-0 open:order-3 open:basis-full">
    <summary aria-label={label+' 周期参数'} className="cursor-pointer rounded px-1 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground">
      {summary}
    </summary>
    {fields}
  </details>;
}

function sourceMetrics(def:DeepDigFeatureDef) {
  const stats = fishStatistics(def);
  const preferred = algorithmMetricMenu(def,stats);
  return preferred.length ? preferred : stats;
}

function StrengthFields({label,draft,change,disabled,className,metric}:{
  label:string; draft:StrengthDraft; change:(next:StrengthDraft)=>void;
  disabled?:boolean; className:string; metric?:string;
}) {
  const defs = useMemo(()=>fishFeatureDefinitions(accountFeatureDefs()).flatMap(source=>{
    if (isPhase(source.id)||isStrength(source.id)) return [];
    try {
      const metrics=sourceMetrics(source);
      return metrics.length ? [{source,metrics}] : [];
    } catch { return []; }
  }),[]);
  const {source,sourceTime}=draft;
  const stats=useMemo(()=>sourceMetrics(source),[source]);
  const update=(patch:Partial<StrengthDraft>)=>change({...draft,...patch});
  const input=field+' w-20 font-mono';
  if(draft.market){
    const market=draft.market;
    return <div className={'min-w-0 space-y-1 text-[11px] text-muted-foreground '+className}>
      <div className="flex flex-wrap items-center gap-1.5">
        <select aria-label={label+' 计算指标'} value={source.id} disabled={disabled} className={field+' max-w-full'}
          onChange={e=>{
            const next=e.target.value===TWO_ADX_RETURN_DEF.id?TWO_ADX_RETURN_DEF:DIRECTIONAL_TWO_ADX_DEF;
            update({source:next,metric:next.chartCore!,sourceTime:sourceTime?{interval:sourceTime.interval,
              adxBars:sourceTime.adxBars,smoothBars:sourceTime.smoothBars}:undefined});
          }}>
          <option value={DIRECTIONAL_TWO_ADX_DEF.id}>带方向的两因素 ADX</option>
          <option value={TWO_ADX_RETURN_DEF.id}>带方向的两因素 ADX－自制</option>
        </select>
        <select aria-label={label+' 大盘加权'} value={market.weight} disabled={disabled} className={field}
          onChange={e=>update({market:{...market,weight:e.target.value==='quote'?'quote':'equal'}})}>
          <option value="equal">等权</option><option value="quote">成交额加权</option>
        </select>
        {metric?.startsWith('avg_')&&<label>均值 <input type="number" min="0" step="any" disabled={disabled}
          aria-label={label+' 大盘均值小时'} className={input} value={draft.compareHours}
          onChange={e=>update({compareHours:e.target.value})}/> 小时</label>}
        {metric==='MKT_NET'&&<label>净累积 <input type="number" min="0" step="any" disabled={disabled}
          aria-label={label+' 净累积小时'} className={input} value={draft.hours}
          onChange={e=>update({hours:e.target.value})}/> 小时</label>}
      </div>
      <FishMetricTimeFields label={label+' 源指标'} metric={draft.metric} definition={source}
        time={sourceTime} onChange={sourceTime=>update({sourceTime})} disabled={disabled}/>
      <p>{market.relative?'个币读数减去同期大盘。':'正负占比按有效标的数计算，零值计入分母。'}同交易所同类标的，按收盘计算。成交额取当根。缺同期名单时留空。</p>
    </div>;
  }
  return <div className={'min-w-0 space-y-1 text-[11px] text-muted-foreground '+className}>
    <div className="flex flex-wrap items-center gap-1.5">
      <label className="inline-flex max-w-full items-center gap-1">累积指标
        <select aria-label={label+' 累积指标'} value={source.id} disabled={disabled} className={field+' max-w-56'}
          onChange={e=>{
            const selected=defs.find(x=>x.source.id===e.target.value);
            if (selected) update({source:selected.source,metric:selected.metrics[0].name,sourceTime:undefined});
          }}>
          {!defs.some(x=>x.source.id===source.id) && <option value={source.id}>{source.name}</option>}
          {defs.map(({source:s})=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <select aria-label={label+' 累积读数'} disabled={disabled} className={field+' max-w-40'} value={draft.metric}
        onChange={e=>update({metric:e.target.value})}>
        {!stats.some(x=>x.name===draft.metric) && <option value={draft.metric}>{draft.metric}</option>}
        {stats.map(m=><option key={m.name} value={m.name}>{m.label}</option>)}
      </select>
      <select aria-label={label+' 累积方式'} disabled={disabled} className={field} value={draft.mode}
        onChange={e=>update({mode:e.target.value as StrengthDraft['mode']})}>
        <option value="net">净累积</option><option value="positive">正向累积</option><option value="absolute">绝对值累积</option>
        {signedSums.map(x=><option key={x.mode} value={x.mode}>{x.label}</option>)}
      </select>
       {signedSums.some(x=>x.mode===draft.mode)&&<span className="text-muted-foreground">逐根求和，负值保留负号。正负比 = 正值总和 ÷ |负值总和|，无负值时留空。</span>}
      <label>过去 <input aria-label={label+' 累积时长（小时）'} type="number" min="0" step="any" className={input}
        value={draft.hours} disabled={disabled} onChange={e=>update({hours:e.target.value})}/> 小时</label>
      {!draft.ranking && metric==='STRENGTH_CHANGE' && <label>对比 <input aria-label={label+' 排名对比（小时前）'} type="number" min="0" step="any"
        className={input} disabled={disabled} value={draft.compareHours}
        onChange={e=>update({compareHours:e.target.value})}/> 小时前，正数表示上升</label>}
      {metric==='STRENGTH_PERCENTILE' && <span>前 5% 可设百分位 ≥ 95，含边界并列</span>}
    </div>
    {draft.ranking && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-2 py-1.5">
      {rankingFields.map(({key,name,op})=>{
        const ranking=draft.ranking!,rule=ranking[key];
        const patch=(value:Partial<typeof rule>)=>update({ranking:{...ranking,[key]:{...rule,...value}}});
        return <div key={key} className="inline-flex flex-wrap items-center gap-1">
          <label className="inline-flex items-center gap-1 text-foreground">
            <input type="checkbox" className="accent-primary" aria-label={label+' 启用'+name} checked={rule.enabled} disabled={disabled}
              onChange={e=>patch({enabled:e.target.checked})}/>{name}
          </label>
          {key==='change'&&<>对比<input type="number" className={input} disabled={disabled||!rule.enabled}
            aria-label={label+' 排名对比（小时前）'} min="0" step="any" value={draft.compareHours}
            onChange={e=>update({compareHours:e.target.value})}/>小时前</>}
          {op==='>='?'≥':'≤'}
          <input aria-label={label+' '+name} type="number" min={key==='rank'?1:key==='percentile'?0:undefined}
            max={key==='percentile'?100:undefined} step={key==='percentile'?'any':1} className={input}
            disabled={disabled||!rule.enabled} value={rule.value} onChange={e=>patch({value:e.target.value})}/>
          {key==='percentile'?'%':'名'}
        </div>;
      })}
    </div>}
    {draft.ranking?.change.enabled && <p>名次上升为正数。两个时点均须有排名，按对比时点最近已收盘值计算。</p>}
    {metric?.startsWith('STRENGTH_') && <p>
      同交易所、同类标的按已收盘数据排名。缺少同期名单时无排名{!draft.ranking&&metric==='STRENGTH_CHANGE'?'，需两个时点均有名次，按对比时点最近已收盘值计算':''}。
    </p>}
    <FishMetricTimeFields label={label+' 源指标'} metric={draft.metric} definition={source}
      time={sourceTime} onChange={sourceTime=>update({sourceTime})} disabled={disabled}/>
  </div>;
}
