import type {HoldingVetoDraft} from './qualityFilters';
import {mirrorHardStopStage} from './qualityMirrorHardStopStages';
import type {VetoStagesDraft} from '@/components/FishQualityVetoStagesEditor';

export type Scope = 'general' | 'before' | 'after';
export const scopeOf = (row: HoldingVetoDraft): Scope =>
  row.mirrorStage?.stage ?? (row.activation ? 'after' : 'general');

// Preserve interleaved conditions from the other periods, including their order and versions.
export function editPeriod(rows: HoldingVetoDraft[], scope: Scope, next: HoldingVetoDraft[]) {
  const changes = next.map(row => scope === 'general' || row.activation || row.mirrorStage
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
