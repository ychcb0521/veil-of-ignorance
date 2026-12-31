import {FishSettingsHelp} from './FishSettingsHelp';
import {isPhase} from '@/lib/fish/entryPhases';
import {SellDurationOptions,SellDownCrossFields,sellDirection} from './SellDownCrossFields';
import {FishMetricTimeFields} from './FishMetricTimeFields';
import {additionMetricTime,withMetricSnapshotTime,type AdditionMetricTime} from '@/lib/fish/qualityAdditionMetric';
import {useMemo} from 'react';
import {useFeatureDefinitions} from '@/hooks/useFeatureDefinitions';
import {DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF} from '@/lib/deepDig/features';
import {STRENGTH_ID} from '@/lib/fish/strengthDefinition';
import {MIRROR_I15,isMirrorI,MIRROR_I,NON_PROFIT_EXIT,eventStopLabels,type MirrorEvent} from '@/lib/fish/qualityMirror';
import {qualityFilterDefinitions,qualityFilterMenuChoices} from '@/lib/fish/qualityFilters';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {defaultBoxBreak} from '@/lib/fish/qualityBoxStop';
import {crossDraft,crossFields,type DownCrossDraft} from '@/lib/fish/qualityDownCross';
import type {DeepDigFeatureDef} from '@/lib/deepDig/features';

type Indicator=MirrorEvent['indicators'][number];
interface Row {time?:AdditionMetricTime; choice:string; threshold:string; direction:'<'|'>'; cross?:DownCrossDraft; saved?:Indicator}
export interface EventDraft {
  schemeI?:{loss:string;profit:string;rank:string;sizing15?:boolean;saved?:MirrorEvent};
  nonProfitExit?:boolean; stop:MirrorEvent['stop']; match:MirrorEvent['match']; fee:string; minGain:string;
  breakGuard:boolean; box?:MirrorEvent['box']; rows:Row[];
}
export function eventDraft(e?:MirrorEvent):EventDraft {
  if(e&&isMirrorI(e.nonProfitExit)){
    // Do not reinterpret these five price-scoped conditions as a generic OR when deselected.
    return {...eventDraft(),schemeI:{sizing15:e.nonProfitExit===MIRROR_I15,loss:String(e.indicators[0].rule.threshold),
      profit:String(e.indicators[2].rule.threshold),rank:String(e.indicators[4].rule.threshold),saved:e}};
  }
  return {nonProfitExit:!!e?.nonProfitExit,stop:e?.stop??'static',match:e?.match??'any',fee:String(e?.feePct??.05),minGain:e?.minGainPct?.toString()??'',
    breakGuard:e?!!e.breakGuard:true,box:e?.box,rows:e?.indicators.map(saved=>({
      choice:saved.snapshot.featureId+':'+saved.rule.metric,threshold:String(saved.rule.threshold),direction:saved.rule.direction==='>'?'>':'<',
      time:additionMetricTime(saved.snapshot),cross:crossDraft(saved.rule.downCross),saved,
    }))??[]};
}
export function parseEvent(d:EventDraft,defs:readonly DeepDigFeatureDef[]):MirrorEvent{
  if(d.schemeI){
    const {loss,profit,rank,saved}=d.schemeI;
    const nonProfitExit=d.schemeI.sizing15===false?MIRROR_I:MIRROR_I15;
    if(saved){
      // A threshold edit must not replace the frozen formulas with current library definitions.
      const thresholds=[loss,loss,profit,profit,rank].map(raw=>raw.trim()?Number(raw):NaN);
      if(!thresholds.every(Number.isFinite))throw Error('请填写 I 方案的三项门槛');
      return {...saved,nonProfitExit,indicators:saved.indicators.map((row,i)=>{
        const threshold=thresholds[i];
        return row.rule.threshold===threshold?row:{...row,rule:{...row.rule,threshold},snapshot:{...row.snapshot,threshold}};
      })};
    }
    const original=DIRECTIONAL_TWO_ADX_DEF,custom=TWO_ADX_RETURN_DEF;
    const rows:Row[]=[loss,profit].flatMap(threshold=>[original,custom].map(source=>({
      choice:source.id+':'+source.chartCore,threshold,direction:'<' as const,cross:{mode:'point' as const},time:{interval:'15m' as const}
    })));
    rows.push({choice:STRENGTH_ID+':STRENGTH_PERCENTILE',direction:'<',threshold:rank,cross:{mode:'point'},
      time:{strength:{source:original,metric:original.chartCore!,mode:'net',hours:'12',compareHours:'6'}}});
    const event=parseEvent({nonProfitExit:true,stop:'static',match:'any',fee:'0',minGain:'',breakGuard:false,rows},[original,custom]);
    return {...event,nonProfitExit};
  }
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
function mirrorAdxRow(indicator:Indicator|undefined,def:DeepDigFeatureDef){
  const snapshot=indicator?.snapshot;
  let formula=def.formula;
  if(snapshot){
    // Read the frozen expression, never substitute the current library's parameters.
    try{formula=JSON.parse(snapshot.definitionKey)[0];}catch{formula='';}
  }
  const expression=typeof formula==='string'?formula.split('\n')[0]:'';
  const args=expression.match(/=\s*(?:directional_two_adx|two_adx_return)\(H,\s*L,\s*C,\s*BASE_VOLUME,\s*([\d.,\s+-]+)\)/)?.[1].split(',').map(v=>v.trim());
  const params=args && (args.length===2||args.length===4)
    ? args[0]+' · 平滑 '+args[1]+(args.length===4?' · 价格权重 '+args[2]+' · 量权重 '+args[3]:'')
    : expression||'沿用冻结参数';
  return {name:snapshot?.featureName??def.name,params,expression};
}

export function MirrorEventEditor({draft:d,update,view}:{view?:"loss"|"profit";draft:EventDraft;update:(draft:EventDraft)=>void}){
  const defs=useFeatureDefinitions();
  const choices=useMemo(()=>qualityFilterMenuChoices(defs),[defs]);
  const definitions=useMemo(()=>qualityFilterDefinitions(defs),[defs]);
  const features=new Map(choices.map(c=>[c.featureId,c.group]));
  const set=(patch:Partial<EventDraft>)=>update({...d,...patch});
  const first=choices.find(c=>c.featureId==='directional-two-adx-v1')??choices[0];
  const preset=<label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={!!d.schemeI}
    onChange={e=>set({schemeI:e.target.checked?{loss:'5',profit:'-5',rank:'95'}:undefined})}/> I 方案 · 镜像前双 ADX</label>;
  if(d.schemeI){
    const current=d.schemeI;
    const offset=view==='profit'?2:0;
    const algorithms=[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF].map((def,i)=>mirrorAdxRow(current.saved?.indicators[offset+i],def));
    const threshold=(view==='profit'?current.profit:view==='loss'?current.loss:'').trim()||'门槛';
    const input=(key:'loss'|'profit'|'rank',label:string)=><input type="number" step="any" aria-label={'I 方案'+label}
      value={current[key]} className={num} onChange={e=>set({schemeI:{...current,[key]:e.target.value}})}/>;
    return <div className="w-full min-w-0 space-y-2 text-xs">{view!=='loss'&&preset}
      {view!=='loss'&&<><label className="flex items-center gap-2"><input type="checkbox" checked={current.sizing15!==false}
        onChange={e=>set({schemeI:{...current,sizing15:e.target.checked}})}/> 盈利减仓按建仓价下方 1.5% 定量</label>
      <p className="text-muted-foreground">{current.sizing15===false?'旧版按自由静态回撤线定量。':'减仓比例 = 1.5% ÷（价格涨幅 + 1.5%）。手续费另计，镜像前后实际止损不变。'}</p></>}
      <div className="grid max-w-fit grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
        {algorithms.map(({name,params},index)=><div key={index} className="contents">
          <span className="font-medium">{name}</span>
          <span className="tabular-nums text-muted-foreground">{params}</span>
        </div>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span>15m 原值 · 任一下穿</span>
        {view!=='profit'&&<>{input('loss','亏损或平价下穿')} 亏损或平价全平</>}
        {view!=='loss'&&<>{input('profit','盈利下穿')} 盈利时均衡减仓</>}
        <FishSettingsHelp label="镜像前触发说明">
          <p>同一条线前值 ≥ {threshold}，当前值 &lt; {threshold}。两条线共用门槛，任一满足即可。</p>
          <p>仅首次镜像前生效。15 分钟 K 线须在入场后开盘，收盘确认后按下一分钟开盘价比较成本。</p>
          {algorithms.map(({expression},index)=>expression&&<code key={index} className="block break-words">{expression}</code>)}
          {view!=='profit'&&<p>币安 USDT-M · 5 分钟原版（14，3）12 小时净累积排名百分位，含并列，缺失不视为掉榜。</p>}
        </FishSettingsHelp>
      </div>
      {view!=='profit'&&<div className="flex flex-wrap items-center gap-2">镜像前 · 12h 净累积排名百分位下穿 {input('rank','排名百分位下穿')} 仅亏损全平</div>}
    </div>;
  }
  return <div className="w-full min-w-0 space-y-2 text-xs">{preset}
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
