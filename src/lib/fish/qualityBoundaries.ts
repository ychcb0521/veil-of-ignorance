import type {QualityGroup} from './quality';

export const BOUNDARY_VERSION = 'holding-boundaries-v2';
// Previously frozen plans keep their original comparison and fill timing.
export function revisedBoundaries(plan:QualityGroup) {
  return !plan.frozenVersions || plan.frozenVersions.some(v=>v.key==='holding-boundaries' && v.version===BOUNDARY_VERSION);
}
export function hasBoundaryRules(g:QualityGroup) {
  const drop = (v:{kind:string})=>v.kind==='drop-1m'||v.kind==='drop-5m';
  const addition=g.addition;
  const direction=addition?.enabled && [addition,...(addition.rounds??[]),...(addition.alternativeRounds??[])]
    .some(r=>r?.detectorPrerequisite?.enabled);
  return direction || g.mirrorTakeProfit?.enabled || g.holdingVetoes?.some(drop) || g.vetoStages?.some(s=>s.conditions.some(drop));
}
