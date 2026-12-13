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

export function FishIndicatorEntryVetoFields({rows, definitions, enabled, onChange, help, pinPreset}:{
  help?: ReactNode;
  pinPreset?: 'occamB';
  rows:IndicatorVetoDraft[]; definitions:readonly DeepDigFeatureDef[]; enabled:boolean; onChange:(rows:IndicatorVetoDraft[])=>void;
}) {
  const investigation=useContext(InvestigationEnabled);
  const choices=useMemo(()=>investigation ? inspectionMetricChoices(definitions) : qualityFilterMenuChoices(definitions),[investigation,definitions]);
  const options=useMemo(()=>[...new Set(choices.map(c=>c.group))].map(group=><optgroup key={group} label={group}>
    {choices.filter(c=>c.group===group).map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
  </optgroup>),[choices]);
  const newRow=(key:string):IndicatorVetoDraft=>{
    const below=investigation && defaultsToPinBelow(key);
    const {label,metric,snapshot}=makeQualityBuyFilter(key,below?'<':'>',0,true,definitions);
    return {base:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:below?'<':'>=',threshold:0},enabled:true,threshold:investigation ? (metric==='bg_decision'?'2':pinInitialThreshold(key,pinPreset)) : ''};
  };
  return <div className="space-y-2">
    <div className="flex items-center gap-1"><select className={field} aria-label="添加算法否决" disabled={!enabled} value="" onChange={e=>onChange([...rows,newRow(e.target.value)])}>
      <option value="" disabled>＋ 添加算法否决</option>{options}
    </select>{help}</div>
    {rows.map((row,i)=>{
      const label='算法否决 '+(i+1),key=qualityFilterChoiceKey(row.base),disabled=!enabled||!row.enabled;
      const compact = pinPreset === 'occamB' && BACKGROUND_ALGORITHMS.some(item=>item.id===row.base.snapshot.featureId);
      const patch=(change:Partial<IndicatorVetoDraft>)=>onChange(rows.map((v,n)=>n===i?{...v,...change}:v));
      return <div key={i} className={compact ? "flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 rounded-md border border-border/50 px-2 py-2 text-xs sm:gap-x-2 sm:px-3" : "flex flex-wrap items-center gap-2 rounded border border-border/50 p-2"}>
        <input type="checkbox" aria-label={'启用'+label} checked={row.enabled} disabled={!enabled} onChange={e=>patch({enabled:e.target.checked})}/>
        <select className={compact ? field+' w-[17rem] max-w-[calc(100%-2rem)]' : field} aria-label={label+' 指标'} value={key} disabled={disabled} onChange={e=>{
          const next=newRow(e.target.value);
          const switchSide=investigation && (defaultsToPinBelow(e.target.value)!==defaultsToPinBelow(key)
            || isFullWindowPinChoice(key) || isFullWindowPinChoice(e.target.value));
          patch({base:{...next.base,direction:switchSide?next.base.direction:row.base.direction},time:investigation && row.time?.background && next.base.snapshot.featureId===row.base.snapshot.featureId ? row.time : undefined,
            ...(switchSide ? {threshold:next.threshold} : investigation && next.base.metric==='bg_decision' && !row.threshold ? {threshold:'2'} : {})});
        }}>{!choices.some(c=>c.key===key)&&<option value={key}>{row.base.label}</option>}{options}</select>
        <select className={field} aria-label={label+' 比较方式'} value={row.base.direction} disabled={disabled}
          onChange={e=>patch({base:{...row.base,direction:e.target.value as QualityOperator}})}>
          {['>','>=','<','<='].map(op=><option value={op} key={op}>{op.replace('>=','≥').replace('<=','≤')}</option>)}
        </select>
        <input className={field+' font-mono text-right'} style={{width:`calc(${Math.max(5,row.threshold.length)}ch + 3rem)`}}
          {...(investigation && key===PIN_DIFFERENCE_CHOICE ? {type:'text'} : {type:'number',step:'any'})}
          aria-label={label+' 阈值'} placeholder="阈值" value={row.threshold} disabled={disabled} onChange={e=>patch({threshold:pinThresholdDraft(key,e.target.value)})}/>
        {compact ? <span className="min-w-4 text-muted-foreground">{row.base.snapshot.unit}</span> : row.base.snapshot.unit}
        <button type="button" className={compact ? 'order-2 grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-destructive' : undefined} aria-label={'移除'+label} disabled={!enabled} onClick={()=>onChange(rows.filter((_,n)=>n!==i))}>×</button>
        {!compact && investigation && (isFullWindowPinChoice(key) || defaultsToPinBelow(key)) && <span className="basis-full text-xs text-muted-foreground">
          {isFullWindowPinChoice(key) ? '同一窗口分别统计上针和下针。' : '上插针为做多正向观察。'}
          这里设置的是否决条件。「&lt;」表示低于门槛时否决，「≥」表示达到或超过门槛时否决。
        </span>}
        <FishMetricTimeFields compactVeto={compact} label={label} metric={row.base.metric} snapshot={row.base.snapshot} time={row.time}
          disabled={disabled} onChange={time=>patch({time})}/>
      </div>;
    })}
  </div>;
}
