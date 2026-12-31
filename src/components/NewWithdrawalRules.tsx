import {FishSettingsHelp} from './FishSettingsHelp';
import {useState} from 'react';
import type {HoldingVetoDraft} from '@/lib/fish/qualityFilters';
import {type Scope,scopeOf,setRoundConditions} from '@/lib/fish/newWithdrawalDraft';
import type {VetoStagesDraft} from './FishQualityVetoStagesEditor';
import {NewWithdrawalRows,type ExitFilter} from './NewWithdrawalRows';

type Props = {
  rows: HoldingVetoDraft[];
  update: (rows: HoldingVetoDraft[]) => void;
  stages: VetoStagesDraft;
  updateStages: (stages: VetoStagesDraft) => void;
  maxRounds: string;
  enabled: boolean;
  mirrorEnabled: boolean;
  compact?: boolean;
};

export function PeriodRules({compact,scope, rows, update, label,exitView,onViewChange}: ExitFilter & Pick<Props,'rows'|'update'|'compact'> & {scope: Scope | "all"; label:string}) {

  return <NewWithdrawalRows exitView={exitView} onViewChange={onViewChange} compact={compact} scope={scope} rows={rows} update={update} labelPrefix={label}/>;
}

export function RoundPicker({label,limit,value,onChange,compact}:{
  compact?:boolean;
  label:string; limit:number; value:number; onChange:(round:number)=>void;
}) {
  if(compact && limit<=8) return <div className="cook-rounds" role="group" aria-label={label}>
    {Array.from({length:limit+1},(_,i)=><button type="button" key={i} aria-pressed={i===value}
      onClick={()=>onChange(i)}>{i===0?'首仓':'第 '+i+' 次加仓后'}</button>)}
  </div>;
  return <select aria-label={label} className="h-7 rounded-md bg-muted/60 px-2 text-xs"
    value={value} onChange={e=>onChange(Number(e.target.value))}>
    <option value={0}>基础条件</option>
    {Array.from({length:limit},(_,i)=><option key={i} value={i+1}>第 {i+1} 次加仓后</option>)}
  </select>;
}

export function BeforeMirrorRules({rows,update,stages,updateStages,maxRounds,enabled,compact}:Omit<Props,'mirrorEnabled'>) {
  const [picked,setPicked]=useState(0);
  // Existing rounds may contain pre-mirror timers saved via the old shared add menu.
  const limit=enabled ? Math.min(100,Math.floor(Number(maxRounds)||0)) : 0;
  const round=picked<=limit ? picked : 0;
  const selected=stages.stages.find(stage=>Number(stage.afterAdditions)===round);
  const hasTimers=stages.stages.some(stage=>Number(stage.afterAdditions)<=limit && stage.conditions.some(row=>scopeOf(row)==='before'));
  return <>
    {limit>0 && (compact || round>0 || hasTimers) && <RoundPicker compact={compact} label="镜像前预案轮次" limit={limit} value={round} onChange={setPicked}/>}
    <PeriodRules compact={compact} key={round} scope="before" label={round ? '镜像前 第 '+round+' 次加仓后 ' : '镜像前 '}
      rows={round ? selected?.conditions??[] : rows}
      update={next=>round ? updateStages(setRoundConditions(stages,round,next)) : update(next)}/>
  </>;
}
export function AfterMirrorRules({rows,update,stages,updateStages,maxRounds,enabled,mirrorEnabled,compact}:Props) {
  const [picked,setPicked] = useState(0);
  const limit = enabled ? Math.min(100, Math.max(0, Math.floor(Number(maxRounds) || 0))) : 0;
  const count = Math.min(picked,limit);
  const rounds = Array.from({length:limit+1},(_,i)=>i);
  const conditions = (i:number) => i === 0 ? rows :
    stages.stages.find(stage => Number(stage.afterAdditions) === i)?.conditions ?? [];
  const label = (i:number) => i === 0 ? '未加仓' : '第 '+i+' 次加仓后';
  const configured = (i:number) => conditions(i).some(row => scopeOf(row)==='after');
  const replacement=<p className="text-muted-foreground">与已有条件的关系按本方案的「{stages.mode==='replace'?'整组替换':'同类替换，其余并存'}」处理。{stages.mode==='replace' && '整组替换会同时替换其他阶段的条件，请检查通用预案。'}</p>;
  const outside = stages.stages.filter(s => Number(s.afterAdditions)>limit && s.conditions.some(r=>scopeOf(r)==='after'));
  return <div className="space-y-2 text-xs">
    {!mirrorEnabled && <p className="text-amber-700 dark:text-amber-400">镜像未启用，以下条件仅在镜像成交后生效。</p>}
    {!enabled && <p className="text-muted-foreground">在安检通道开启加仓后，可逐次设置。</p>}
    {outside.length>0 && <p className="text-muted-foreground">第 {outside.map(s=>s.afterAdditions).join('、')} 次的镜像后条件已保留，恢复对应加仓次数后可编辑。</p>}
    <div role="group" aria-label="镜像后加仓轮次" className={compact?"cook-rounds":"flex flex-wrap items-center gap-1.5"}>
      {!compact && <span className="mr-1 font-medium">累计加仓次数</span>}
      {limit<=8 ? rounds.map(i=><button type="button" key={i} aria-pressed={count===i}
        className="rounded-md border border-border px-2.5 py-1.5 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
        onClick={()=>setPicked(i)}>{compact && i===0?'首仓':label(i)}{configured(i)&&<span aria-hidden="true"> ·</span>}</button>)
        : <select aria-label="镜像后累计加仓次数" className="rounded border bg-background p-1.5"
          value={count} onChange={e=>setPicked(Number(e.target.value))}>
          {rounds.map(i=><option key={i} value={i}>{label(i)}{configured(i)?' · 已设置':''}</option>)}
        </select>}
      {compact && count>0 && <FishSettingsHelp label="镜像后条件替换说明">{replacement}</FishSettingsHelp>}
    </div>
    {count>0 && !configured(count) && <p className="text-muted-foreground">本轮未单独设置。请核对上一轮条件与替换范围。</p>}
    {count>0 && !compact && replacement}
    <PeriodRules compact={compact} key={count} scope="after" label={'镜像后 '+label(count)+' '} rows={conditions(count)}
      update={next=>count===0 ? update(next) : updateStages(setRoundConditions(stages,count,next))}/>
  </div>;
}
