import { compileFeatureFormula } from '../deepDig/features';
import type { FishSnapshot } from './algorithm';
import { qualityDefinition, type QualityGroup } from './quality';
import { TURING_SCREENING_INITIALIZATION_VERSION } from './qualityInitialization';
import { expressionConditions } from './preEntryThreeStage';

type ScreeningMetric = { label: string; metric: string; snapshot: FishSnapshot };

export function validateTuringScreeningMetrics(metrics: readonly ScreeningMetric[]) {
  for (const metric of metrics) {
    if (compileFeatureFormula(qualityDefinition(metric.snapshot).formula).usesBtc) {
      throw Error(`「${metric.label}」依赖 BTC，请选用独立无 BTC 版本`);
    }
  }
}

export function validateTuringPreEntryPlan(plan: QualityGroup) {
  if (plan.initialization !== TURING_SCREENING_INITIALIZATION_VERSION || !plan.preEntryThreeStage) return;
  const config = plan.preEntryThreeStage;
  validateTuringScreeningMetrics([
    ...config.required, ...(config.admission?.algorithms ?? []),
    ...config.sellRules.flatMap(rule => expressionConditions(rule.expression)),
    ...config.hardVetoes.flatMap(veto => veto.snapshot && veto.metric ? [{ ...veto, snapshot: veto.snapshot, metric: veto.metric }] : []),
  ]);
}
