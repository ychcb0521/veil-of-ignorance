import {isPhase} from '@/lib/fish/entryPhases';
import {SellDurationOptions,SellDownCrossFields,sellDirection} from './SellDownCrossFields';
import {FishMetricTimeFields} from './FishMetricTimeFields';
import {additionMetricTime,withMetricSnapshotTime,type AdditionMetricTime} from '@/lib/fish/qualityAdditionMetric';
import {useMemo} from 'react';
import {useFeatureDefinitions} from '@/hooks/useFeatureDefinitions';
import {NON_PROFIT_EXIT,eventStopLabels,type MirrorEvent} from '@/lib/fish/qualityMirror';
import {qualityFilterDefinitions,qualityFilterMenuChoices} from '@/lib/fish/qualityFilters';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {defaultBoxBreak} from '@/lib/fish/qualityBoxStop';
import {crossDraft,crossFields,type DownCrossDraft} from '@/lib/fish/qualityDownCross';
import type {DeepDigFeatureDef} from '@/lib/deepDig/features';

type Indicator=MirrorEvent['indicators'][number];
interface Row {time?:AdditionMetricTime; choice:string; threshold:string; direction:'<'|'>'; cross?:DownCrossDraft; saved?:Indicator}
export interface EventDraft {
  nonProfitExit?:boolean; stop:MirrorEvent['stop']; match:MirrorEvent['match']; fee:string; minGain:string;
  breakGuard:boolean; box?:MirrorEvent['box']; rows:Row[];
}
export function eventDraft(e?:MirrorEvent):EventDraft {
  return {nonProfitExit:!!e?.nonProfitExit,stop:e?.stop??'static',match:e?.match??'any',fee:String(e?.feePct??.05),minGain:e?.minGainPct?.toString()??'',
    breakGuard:e?!!e.breakGuard:true,box:e?.box,rows:e?.indicators.map(saved=>({
      choice:saved.snapshot.featureId+':'+saved.rule.metric,threshold:String(saved.rule.threshold),direction:saved.rule.direction==='>'?'>':'<',
      time:additionMetricTime(saved.snapshot),cross:crossDraft(saved.rule.downCross),saved,
    }))??[]};
}
export function parseEvent(d:EventDraft,defs:readonly DeepDigFeatureDef[]):MirrorEvent{
  return {...(d.nonProfitExit?{nonProfitExit:NON_PROFIT_EXIT}:{}),stop:d.stop,feePct:d.fee.trim()?Number(d.fee):NaN,match:d.match,
    ...(d.minGain.trim()?{minGainPct:Number(d.minGain)}:{}),
    ...(d.breakGuard?{breakGuard:true}:{}),
    ...(d.breakGuard||d.stop!=='static'?{box:d.box??defaultBoxBreak(defs)}:{}),
    indicators:d.rows.map(({choice,threshold:raw,direction,cross,saved,time})=>{
      const threshold=raw.trim()?Number(raw):NaN;
      if(!Number.isFinite(threshold))throw Error('请填写事件镜像的指标门槛');
      const source=saved&&choice===saved.snapshot.featureId+':'+saved.rule.metric?saved:makeQualitySellPlan(choice,direction,threshold,defs);
      const metric=source.rule!.metric;
      const {label,snapshot}=withMetricSnapshotTime({metric,label:source.label,snapshot:{...source.snapshot,direction,threshold}},time);
      return {label,snapshot,rule:{metric,direction,threshold,...crossFields(cross,threshold)}};
    })};
}
const field='h-7 min-w-0 max-w-full rounded-md bg-muted/60 px-1.5 text-foreground tabular-nums';
const num=field+' w-24 text-right';
export function MirrorEventEditor({draft:d,update}:{draft:EventDraft;update:(draft:EventDraft)=>void}){
  const defs=useFeatureDefinitions();
  const choices=useMemo(()=>qualityFilterMenuChoices(defs),[defs]);
  const definitions=useMemo(()=>qualityFilterDefinitions(defs),[defs]);
  const features=new Map(choices.map(c=>[c.featureId,c.group]));
  const set=(patch:Partial<EventDraft>)=>update({...d,...patch});
  const first=choices.find(c=>c.featureId==='directional-two-adx-v1')??choices[0];
  return <div className="w-full min-w-0 space-y-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <label>触发条件 <select aria-label="镜像事件组合" className={field} value={d.match} onChange={e=>set({match:e.target.value as EventDraft['match']})}>
        <option value="any">任一满足</option><option value="all">同一时刻全部满足</option>
      </select></label>
      <label><input type="checkbox" checked={d.breakGuard} onChange={e=>set({breakGuard:e.target.checked})}/> DBL-5 防守线断裂</label>
      <button type="button" className="text-primary" disabled={!first} onClick={()=>set({rows:[...d.rows,{choice:first.key,threshold:'',direction:'<'}]})}>＋ 添加镜像指标</button>
    </div>
    {d.rows.map((row,i)=>{
      const selected=choices.find(c=>c.key===row.choice);
      const feature=selected?.featureId??row.saved?.snapshot.featureId;
      const snapshot=row.saved&&row.choice===row.saved.snapshot.featureId+':'+row.saved.rule.metric?row.saved.snapshot:undefined;
      const change=(patch:Partial<Row>)=>set({rows:d.rows.map((item,j)=>j===i?{...item,...patch}:item)});
      return <div className="flex min-w-0 flex-wrap items-center gap-1.5" key={i}>
        <select aria-label={'镜像指标 '+(i+1)} className={field} value={feature} onChange={e=>change({choice:choices.find(c=>c.featureId===e.target.value)!.key,time:undefined,...(isPhase(e.target.value)?{direction:">",threshold:"0",cross:undefined}:{})})}>
          {!features.has(feature!)&&<option value={feature}>已存指标 {row.saved?.label}</option>}
          {[...features].map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label={'镜像读数 '+(i+1)} className={field} value={row.choice} onChange={e=>change({choice:e.target.value})}>
          {!choices.some(c=>c.key===row.choice)&&<option value={row.choice}>{row.saved?.rule.metric}</option>}
          {choices.filter(c=>c.featureId===feature).map(c=><option value={c.key} key={c.key}>{c.label.slice(c.group.length).trim()||c.metric}</option>)}
        </select>
        <select aria-label={'镜像判断 '+(i+1)} className={field} value={row.cross?.mode??row.direction} onChange={e=>{
          const {direction,downCross}=sellDirection(e.target.value);change({direction,cross:downCross});
        }}><option value="<">&lt;</option><option value=">">&gt;</option><SellDurationOptions/><option value="point">单点下穿</option><option value="range">区间下穿</option></select>
        {row.cross?.mode==='range'&&<><input aria-label={'镜像起点 '+(i+1)} type="number" step="any" placeholder="起点" className={num} value={row.cross.start??''} onChange={e=>change({cross:{...row.cross!,start:e.target.value}})}/>→</>}
        <input aria-label={'镜像门槛 '+(i+1)} placeholder={row.cross&&!row.cross.mode.startsWith('duration-')?'终点':'门槛'} className={num} type="number" step="any" value={row.threshold} onChange={e=>change({threshold:e.target.value})}/>
        {row.cross?.mode.startsWith('duration-')&&<SellDownCrossFields label={'镜像指标 '+(i+1)} value={row.cross} onChange={cross=>change({cross})}/>}
        {row.cross?.mode==='range'&&<label>时限 <input aria-label={'镜像时限 '+(i+1)} type="number" min="0" step="any" className={num} placeholder="不限" value={row.cross.hours??''} onChange={e=>change({cross:{...row.cross!,hours:e.target.value}})}/> 小时</label>}
        <button type="button" aria-label={'移除镜像指标 '+(i+1)} onClick={()=>set({rows:d.rows.filter((_,j)=>i!==j)})}>移除</button>
        <div className="min-w-0 basis-full">
          <FishMetricTimeFields compactVeto label={'镜像指标 '+(i+1)} metric={selected?.metric??row.saved?.rule.metric}
            definition={feature?definitions.get(feature):undefined} snapshot={snapshot}
            time={row.time} onChange={time=>change({time})}/>
        </div>
      </div>;
    })}
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1"><input type="checkbox" checked={!!d.nonProfitExit}
        onChange={e=>set(e.target.checked?{nonProfitExit:true,stop:'static',fee:'0',minGain:''}:{nonProfitExit:false})}/>
        亏损或平价全平，盈利按成本价和自由静态回撤线减仓（定量不计费）</label>
      <label>定量参考线 <select disabled={d.nonProfitExit} aria-label="镜像定量参考线" className={field} value={d.stop} onChange={e=>set({stop:e.target.value as EventDraft['stop']})}>
        {Object.entries(eventStopLabels).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>触发时涨幅 ≥ <input type="number" min="0" step="any" className={num} placeholder="不限" disabled={d.nonProfitExit} value={d.minGain} onChange={e=>set({minGain:e.target.value})}/> %</label>
      <label>模拟单边费率 <input type="number" min="0" step="any" className={num} disabled={d.nonProfitExit} value={d.fee} onChange={e=>set({fee:e.target.value})}/> %</label>
    </div>
    <p className="leading-relaxed text-muted-foreground">指标按本周期收盘确认。{d.nonProfitExit?'按下一分钟开盘价与成本价比较，盈利时按（成本价 − 止损价）÷（执行价 − 止损价）减仓一次。':'模拟按下一分钟开盘价、实盘按下单前报价计算含费保本减仓量，只减一次。'}首次加仓须等镜像成交后。参考线仅用于定量，不新增止损单。缺线、无法部分保本或同时全平时不减仓。</p>
    {d.breakGuard&&d.stop!=='static'&&<p className="text-amber-600">断裂时原防守线已失效，依赖该线的减仓不会执行。要在断裂时减仓，请选镜像后自由静态回撤线。</p>}
  </div>;
}
