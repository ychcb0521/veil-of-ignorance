import {adxEvidence} from './adxEvidence';
import {isPhase,phaseDefinitions} from './entryPhases';
import {isStrength,marketDefinitions,strengthDefinition} from './strengthDefinition';
import { rollingReturn, ROLLING_RETURN_ID } from './rollingReturn';
import { dbl5CaptureLines,isDbl5CaptureLine } from './dbl5Capture';
import { CDA_HOURLY_ID } from '@/lib/cdaPeriods';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { researchIndicatorForFeature, researchChartFormula } from '@/lib/researchIndicators';

// 捕捞默认项独立调整；这些手动可选算法仍按图上的均值序列读「结果」。
const PREPARED = new Set(['cbi2', 'mbi', 'mbi-bear', 'ctba', 'ctba-bear', 'state', 'cba', 'drift-speed', 'drift-speed-z', 'bss', 'bss-100-v1', 'cda', CDA_HOURLY_ID]);

/** Match the chart's named averages when an untouched builtin lacks them.
 * Existing account series are preserved verbatim; no research definition is saved.
 */
export function fishFeatureDefinitions(defs: readonly DeepDigFeatureDef[]): DeepDigFeatureDef[] {
  return defs.filter(def=>!adxEvidence.some(x=>x.id===def.id) && !isDbl5CaptureLine(def.id) && def.id!==ROLLING_RETURN_ID && !isPhase(def.id) && !isStrength(def.id)).map(def => {
    if (!PREPARED.has(def.id) && def.builtin) return def;
    const indicator = researchIndicatorForFeature(def);
    try {
      const formula = researchChartFormula(indicator, def.formula);
      return formula === def.formula ? def : { ...def, formula };
    } catch { return def; } // Keep invalid account formulas editable in the panel.
  }).concat(rollingReturn,...adxEvidence, strengthDefinition,...marketDefinitions,...phaseDefinitions, dbl5CaptureLines());
}
