import type { QualityGroup } from '../src/lib/fish/quality.ts';
import { isRaceRouter, type QualityRouteDecision } from '../src/lib/fish/qualityPlanRouter.ts';
import { MIRROR_HARD_STOP_STAGES_VERSION } from '../src/lib/fish/qualityMirrorHardStopStages.ts';
import { isLimitedStaticDrawdownVeto } from '../src/lib/fish/qualityVeto.ts';
import { stagedHoldingVetoes } from '../src/lib/fish/qualityVetoStages.ts';
import { wantsTemplateLineNativeStop } from '../src/lib/fish/usdtNativeStop.ts';

// Executor projection only. Frozen template versions and their simulation implementations stay intact.
export const FROZEN_PHASE_STOP = 'exchange-frozen-limited-stop-v1';

export function frozenLimitedStopPct(plan: QualityGroup | undefined, additions: number, mirrored: boolean,
  route?: QualityRouteDecision): number | undefined {
  if (!plan || !wantsTemplateLineNativeStop(plan)) return;
  if (plan.router) {
    const router = plan.router;
    if (!isRaceRouter(router)) {
      const branch = additions < router.afterAdditions ? 'structure' : route?.branch;
      if (branch === 'structure' || branch === 'attack') return frozenLimitedStopPct(router[branch], additions, mirrored);
    }
    const a = frozenLimitedStopPct(router.structure, additions, mirrored);
    return a === frozenLimitedStopPct(router.attack, additions, mirrored) ? a : undefined;
  }
  const thresholds = (stagedHoldingVetoes(plan, additions) ?? []).filter(v =>
    v.enabled && isLimitedStaticDrawdownVeto(v) && v.direction === '>=' &&
    (!v.mirrorStage || v.mirrorStage.version === MIRROR_HARD_STOP_STAGES_VERSION &&
      v.mirrorStage.stage === (mirrored ? 'after' : 'before')) && (!v.activation || mirrored) &&
    Number.isFinite(v.threshold) && v.threshold > 0 && v.threshold < 100).map(v => v.threshold);
  return thresholds.length ? Math.min(...thresholds) : undefined;
}
