import {isPhase} from '@/lib/fish/entryPhases';
import { TriggerCountField } from './TriggerCountField';
import { gateNames,gateLabels,bandMode,type RazorGate } from '@/lib/fish/razorLimits';
import { RazorLimitFields } from './FishRazorRows';
import { BACKGROUND_ALGORITHMS, pinInitialThreshold, defaultsToPinBelow, PIN_DIFFERENCE_CHOICE, isFullWindowPinChoice, pinThresholdDraft } from '@/lib/fish/backgroundRegistry';
import { InvestigationEnabled } from './InvestigationEnabled';
import { useContext, useMemo, type ReactNode } from 'react';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { qualityFilterMenuChoices, inspectionMetricChoices, qualityFilterChoiceKey, makeQualityBuyFilter } from '@/lib/fish/qualityFilters';
import { INDICATOR_ENTRY_VETO_VERSION } from '@/lib/fish/qualityAdditionVeto';
import type { IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import type { QualityOperator } from '@/lib/fish/qualityVeto';
import { FishMetricTimeFields } from './FishMetricTimeFields';

const field = 'min-w-0 rounded border border-border/60 bg-background p-1.5 text-xs';

export function FishIndicatorEntryVetoFields({rows, definitions, enabled, onChange, help, inspection=false, pinPreset,unified}:{
  unified?:{add:(kind:RazorGate['kind'])=>void; rows:ReactNode};
  help?: ReactNode; inspection?: boolean;
  pinPreset?: 'occamB';
  rows:IndicatorVetoDraft[]; definitions:readonly DeepDigFeatureDef[]; enabled:boolean; onChange:(rows:IndicatorVetoDraft[])=>void;
}) {
  const investigation=useContext(InvestigationEnabled);
  const razor = pinPreset === 'occamB';
  const choices=useMemo(()=>investigation ? inspectionMetricChoices(definitions) : qualityFilterMenuChoices(definitions),[investigation,definitions]);
  const options=useMemo(()=>[...new Set(choices.map(c=>c.group))].map(group=><optgroup key={group} label={group}>
    {choices.filter(c=>c.group===group).map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
  </optgroup>),[choices]);
  const newRow=(key:string):IndicatorVetoDraft=>{
    const below=investigation && defaultsToPinBelow(key);
    const {label,metric,snapshot}=makeQualityBuyFilter(key,below?'<':'>',0,true,definitions);
    return {base:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:below?'<':'>=',threshold:0},enabled:true,threshold:investigation ? (metric==='bg_decision'?'2':pinInitialThreshold(key,pinPreset)) : ''};
  };
  const add=<div className={razor ? "flex flex-wrap items-center gap-1.5" : "flex items-center gap-1"}><select className={razor ? field+' w-40' : field} aria-label="添加算法否决" disabled={!enabled} value="" onChange={e=>{
      const kind=gateNames.find(k=>e.target.value==='gate:'+k);
      if(unified&&kind)unified.add(kind);
      else onChange([...rows,newRow(e.target.value)]);
    }}>
      <option value="" disabled>{unified?'＋ 添加剃刀':'＋ 添加算法否决'}</option>
      {unified && gateNames.map(k=><option key={k} value={'gate:'+k}>{gateLabels[k]}</option>)}{options}
    </select>{help}</div>;
  const renderRow=(row:IndicatorVetoDraft,i:number)=>{
      const label='算法否决 '+(i+1),key=qualityFilterChoiceKey(row.base),disabled=!enabled||!row.enabled;
      const compact = razor && BACKGROUND_ALGORITHMS.some(item=>item.id===row.base.snapshot.featureId);
      const patch=(change:Partial<IndicatorVetoDraft>)=>onChange(rows.map((v,n)=>n===i?{...v,...change}:v));
      return <div key={i} className={inspection ? "flex flex-wrap items-center gap-1.5" : razor ? "fish-razor-rule" : "flex flex-wrap items-center gap-2 rounded border border-border/50 p-2"}>
        <input type="checkbox" aria-label={'启用'+label} checked={row.enabled} disabled={!enabled} onChange={e=>patch({enabled:e.target.checked})}/>
        <select className={inspection || razor ? field+' w-[17rem] max-w-[calc(100%-2rem)]' : field} aria-label={label+' 指标'} value={key} disabled={disabled} onChange={e=>{
          const next=newRow(e.target.value);
          if(isPhase(next.base.snapshot.featureId)){
            patch({base:{...next.base,direction:'>'},threshold:'0',time:undefined,band:undefined});
            return;
          }
          const switchSide=investigation && (defaultsToPinBelow(e.target.value)!==defaultsToPinBelow(key)
            || isFullWindowPinChoice(key) || isFullWindowPinChoice(e.target.value));
          patch({base:{...next.base,direction:switchSide?next.base.direction:row.base.direction},time:investigation && row.time?.background && next.base.snapshot.featureId===row.base.snapshot.featureId ? row.time : undefined,
            ...(switchSide ? {threshold:next.threshold} : investigation && next.base.metric==='bg_decision' && !row.threshold ? {threshold:'2'} : {})});
        }}>{!choices.some(c=>c.key===key)&&<option value={key}>{row.base.label}</option>}{options}</select>
        {unified?<RazorLimitFields disabled={disabled} label={label}
          value={{mode:row.band?.mode??row.base.direction,lower:row.threshold,upper:row.band?.upper??''}}
          onChange={v=>patch({threshold:v.lower,band:bandMode(v.mode)?{mode:v.mode,upper:v.upper}:undefined,
            base:bandMode(v.mode)?row.base:{...row.base,direction:v.mode}})}/>:<>
        <select className={field} aria-label={label+' 比较方式'} value={row.base.direction} disabled={disabled}
          onChange={e=>patch({base:{...row.base,direction:e.target.value as QualityOperator}})}>
          {['>','>=','<','<='].map(op=><option value={op} key={op}>{op.replace('>=','≥').replace('<=','≤')}</option>)}
        </select>
        <input className={field+' font-mono text-right'} style={{width:`calc(${Math.max(5,row.threshold.length)}ch + 3rem)`}}
          {...(investigation && key===PIN_DIFFERENCE_CHOICE ? {type:'text'} : {type:'number',step:'any'})}
          aria-label={label+' 阈值'} placeholder="阈值" value={row.threshold} disabled={disabled} onChange={e=>patch({threshold:pinThresholdDraft(key,e.target.value)})}/></>}
        <TriggerCountField label={label} value={row.count} disabled={disabled} onChange={count=>patch({count})}/>
        {compact ? <span className="min-w-4 text-muted-foreground">{row.base.snapshot.unit}</span> : row.base.snapshot.unit}
        <button type="button" className={razor ? 'order-2 grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-destructive' : undefined} aria-label={'移除'+label} disabled={!enabled} onClick={()=>onChange(rows.filter((_,n)=>n!==i))}>×</button>
        {!compact && investigation && (isFullWindowPinChoice(key) || defaultsToPinBelow(key)) && <span className="basis-full text-xs text-muted-foreground">
          {isFullWindowPinChoice(key) ? '同一窗口分别统计上针和下针。' : '上插针为做多正向观察。'}
          这里设置的是否决条件。「&lt;」表示低于门槛时否决，「≥」表示达到或超过门槛时否决。
        </span>}
        <FishMetricTimeFields compactVeto={razor || inspection} label={label} metric={row.base.metric} snapshot={row.base.snapshot} time={row.time}
          disabled={disabled} onChange={time=>patch({time})}/>
      </div>;
  };
  if(!inspection) return <div className="space-y-2">{add}{unified?.rows}{rows.map(renderRow)}</div>;
  const inactive=rows.filter(row=>!row.enabled).length;
  return <div className="space-y-2">
    {rows.map((row,i)=>row.enabled && renderRow(row,i))}
    {add}
    {inactive>0 && <details className="space-y-2">
      <summary className="cursor-pointer text-muted-foreground">未启用的算法 · {inactive}</summary>
      {rows.map((row,i)=>!row.enabled && renderRow(row,i))}
    </details>}
  </div>;
}
