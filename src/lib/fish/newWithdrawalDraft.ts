import type {HoldingVetoDraft} from './qualityFilters';
import {mirrorHardStopStage} from './qualityMirrorHardStopStages';
import type {VetoStagesDraft} from '@/components/FishQualityVetoStagesEditor';

import {MIRROR_LOSS_REVIEW_KIND} from './qualityMirrorLossReview';
import {MIRROR_DEADLINE_KIND} from './qualityMirrorDeadline';

export type Scope = 'general' | 'before' | 'after';
const requiresNoMirror = (row:HoldingVetoDraft) =>
  row.choice===MIRROR_DEADLINE_KIND || row.choice===MIRROR_LOSS_REVIEW_KIND;
export const scopeOf = (row: HoldingVetoDraft): Scope =>
  row.mirrorStage?.stage ?? (row.activation ? 'after' : requiresNoMirror(row) ? 'before' : 'general');

// Preserve interleaved conditions from the other periods, including their order and versions.
export function editPeriod(rows: HoldingVetoDraft[], scope: Scope, next: HoldingVetoDraft[]) {
  const changes = next.map(row => scope === 'general' || row.activation || row.mirrorStage || requiresNoMirror(row)
    ? row : {...row, mirrorStage: mirrorHardStopStage(scope)});
  let index = 0;
  const merged = rows.flatMap(row => scopeOf(row) !== scope ? [row]
    : index < changes.length ? [changes[index++]] : []);
  return [...merged, ...changes.slice(index)];
}

export function setRoundConditions(value: VetoStagesDraft, count: number, conditions: HoldingVetoDraft[]) {
  const stages = value.stages.filter(stage => Number(stage.afterAdditions) !== count);
  if (conditions.length) stages.push({afterAdditions:String(count),conditions});
  stages.sort((a,b) => Number(a.afterAdditions) - Number(b.afterAdditions));
  return {...value, stages, enabled:stages.length > 0};
}


// 只处理用户主动创建的新版草稿。首仓各阶段仍保留各自的范围；加仓以后不再等镜像。
export function additionFirstDraft(value:VetoStagesDraft, base:HoldingVetoDraft[]):VetoStagesDraft {
  const stages:VetoStagesDraft['stages']=[];
  // 同类可能配置多条；整组相同才允许省略，不能把两条不同阈值的规则合为一条。
  const key=(r:HoldingVetoDraft)=>r.choice+':'+(r.boxStop?.structure.algorithm??'');
  const groups=(rows:HoldingVetoDraft[])=>{
    const byKind=new Map<string,string[]>();
    for(const row of rows){
      const id=key(row);
      const items=byKind.get(id)??[];
      items.push(JSON.stringify(row));
      byKind.set(id,items);
    }
    return byKind;
  };
  const prior=groups(base.filter(row=>scopeOf(row)==='general'));
  for (const stage of [...value.stages].sort((a,b)=>Number(a.afterAdditions)-Number(b.afterAdditions))) {
    const conditions=stage.conditions.map(row=>{
      if(requiresNoMirror(row))throw Error('第 '+stage.afterAdditions+' 次加仓后含未镜像定时条件，请先移除该轮定时条件再启用。');
      const {activation,mirrorStage,...rest}=row;
      return rest;
    });
    const next=groups(conditions);
    const differences=conditions.filter(row=>JSON.stringify(prior.get(key(row)))!==JSON.stringify(next.get(key(row))));
    if(differences.length)stages.push({afterAdditions:stage.afterAdditions,conditions:differences});
    for(const [id,items] of next)prior.set(id,items);
  }
  return {...value,mode:'addition-first-v2',enabled:stages.length>0,stages};
}
