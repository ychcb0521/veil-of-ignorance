import {useState} from 'react';
import type {HoldingVetoDraft} from '@/lib/fish/qualityFilters';
import {type Scope,scopeOf,editPeriod,setRoundConditions} from '@/lib/fish/newWithdrawalDraft';
import type {VetoStagesDraft} from './FishQualityVetoStagesEditor';
import {FishQualityHoldingVetoEditor} from './FishQualityHoldingVetoEditor';

type Props = {
  rows: HoldingVetoDraft[];
  update: (rows: HoldingVetoDraft[]) => void;
  stages: VetoStagesDraft;
  updateStages: (stages: VetoStagesDraft) => void;
  maxRounds: string;
  enabled: boolean;
  mirrorEnabled: boolean;
};

export function PeriodRules({scope, rows, update, label}: Pick<Props,'rows'|'update'> & {scope: Scope; label:string}) {
  const selected = rows.filter(row => scopeOf(row) === scope);
  return <FishQualityHoldingVetoEditor compact hardStopPanel
    mirrorPhase={scope === 'general' ? undefined : scope} labelPrefix={label}
    onMoveToFull={scope==='after' ? index=>update(rows.map(row=>row===selected[index]
      ? {...row,activation:undefined,mirrorStage:undefined} : row)) : undefined}
    draft={selected} setDraft={next => update(editPeriod(rows,scope,next))}/>;
}

export function AfterMirrorRules({rows,update,stages,updateStages,maxRounds,enabled,mirrorEnabled}:Props) {
  const [picked,setPicked] = useState(0);
  const limit = enabled ? Math.min(100, Math.max(0, Math.floor(Number(maxRounds) || 0))) : 0;
  const count = Math.min(picked,limit);
  const rounds = Array.from({length:limit+1},(_,i)=>i);
  const conditions = (i:number) => i === 0 ? rows :
    stages.stages.find(stage => Number(stage.afterAdditions) === i)?.conditions ?? [];
  const label = (i:number) => i === 0 ? '未加仓' : '第 '+i+' 次加仓后';
  const configured = (i:number) => conditions(i).some(row => scopeOf(row)==='after');
  const outside = stages.stages.filter(s => Number(s.afterAdditions)>limit && s.conditions.some(r=>scopeOf(r)==='after'));
  return <div className="space-y-2 text-xs">
    <p className="text-muted-foreground">按镜像减仓成交时及之后的累计加仓次数设置。未加仓是基础条件，后续未另设的轮次沿用之前的条件。</p>
    {!mirrorEnabled && <p className="text-amber-700 dark:text-amber-400">镜像未启用，可先填写预案。未发生镜像成交时，镜像后条件不生效。</p>}
    {!enabled && <p className="text-muted-foreground">在「安检通道」启用条件加仓并设置最多次数后，可逐次设置预案。</p>}
    {outside.length>0 && <p className="text-muted-foreground">第 {outside.map(s=>s.afterAdditions).join('、')} 次的镜像后条件已保留，恢复对应加仓次数后可编辑。</p>}
    <div role="group" aria-label="镜像后加仓轮次" className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 font-medium">累计加仓次数</span>
      {limit<=8 ? rounds.map(i=><button type="button" key={i} aria-pressed={count===i}
        className="rounded-md border border-border px-2.5 py-1.5 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
        onClick={()=>setPicked(i)}>{label(i)}{configured(i)&&<span aria-hidden="true"> ·</span>}</button>)
        : <select aria-label="镜像后累计加仓次数" className="rounded border bg-background p-1.5"
          value={count} onChange={e=>setPicked(Number(e.target.value))}>
          {rounds.map(i=><option key={i} value={i}>{label(i)}{configured(i)?' · 已设置':''}</option>)}
        </select>}
    </div>
    {count>0 && !configured(count) && <p className="text-muted-foreground">本轮尚未单独设置镜像后条件。</p>}
    {count>0 && <p className="text-muted-foreground">与已有条件的关系按本方案的「{stages.mode==='replace'?'整组替换':'同类替换，其余并存'}」处理。{stages.mode==='replace' && '整组替换会同时替换其他阶段的条件，请检查通用预案。'}</p>}
    <PeriodRules key={count} scope="after" label={'镜像后 '+label(count)+' '} rows={conditions(count)}
      update={next=>count===0 ? update(next) : updateStages(setRoundConditions(stages,count,next))}/>
  </div>;
}
