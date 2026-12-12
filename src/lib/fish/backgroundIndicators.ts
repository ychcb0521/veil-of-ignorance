import type { ResearchIndicator } from '../researchIndicators';
import type { BackgroundResult } from './backgroundRisk';

const base = { period:5, parameter:'K 线周期', parameterUnit:'分钟', min:0, max:0, neutral:0, seller:false, rawOnly:true };
export const BACKGROUND_INDICATORS = [
  { ...base,id:'IND_HAWKES_TOXICITY',featureId:'bg_hawkes_htr',core:'bg_hawkes_htr',short:'霍克斯插针毒性',
    name:'霍克斯插针毒性指标',neutral:2.5,neutralLabel:'警戒线',components:['alert','bg_hawkes_pin_prob_1h'] },
  { ...base,id:'IND_EVT_WICK_ENVELOPE',featureId:'bg_evt_wick_var99',core:'wickVarDistance',short:'EVT 极端插针',
    name:'EVT 极端插针包络',components:['wickEsDistance','stopDistance'] },
  { ...base,id:'IND_ANALOG_MAE_BAND',featureId:'bg_analog_mae_aci_post',core:'bg_analog_mae_aci_post',short:'条件 MAE / MFE',
    name:'历史类比条件 MAE / MFE 预期带',components:['bg_analog_mfe_q50','bg_analog_ess'] },
  { ...base,id:'IND_EB_SAFETY_SCORE',featureId:'bg_analog_breach_prob_post',core:'maeSafety',short:'贝叶斯综合安检',
    name:'经验贝叶斯综合安检安全分',components:['bg_analog_breach_prob_post','bg_inspector_risk_scalar'] },
] as const satisfies readonly ResearchIndicator[];

export type BackgroundIndicator = typeof BACKGROUND_INDICATORS[number];
export const isBackgroundIndicator = (item: ResearchIndicator): item is BackgroundIndicator =>
  BACKGROUND_INDICATORS.some(spec => spec.id === item.id);

const finite = (value:number|null) => value != null && Number.isFinite(value) ? value : null;
const distance = (value:number|null, atr:number|null) => value == null || atr == null ? null : finite(value * atr);

/** 同一组调查结果供安检详情和研究图表读取。按开盘时间关联，禁止向前或向后补值。 */
export function backgroundChartSeries(item: BackgroundIndicator, results: readonly BackgroundResult[], timestamps?: readonly number[]) {
  const byTime = new Map(results.map(row => [Math.floor(row.audit.asOf / 300000) * 300000 - 300000, row]));
  const rows = timestamps ? timestamps.map(t => byTime.get(t)) : results;
  const core: (number|null)[] = [], a: (number|null)[] = [], b: (number|null)[] = [];
  for (const row of rows) {
    if (!row) { core.push(null); a.push(null); b.push(null); continue; }
    const { features:f, audit } = row;
    switch (item.id) {
      case 'IND_HAWKES_TOXICITY':
        core.push(finite(f.bg_hawkes_htr)); a.push(item.neutral); b.push(finite(f.bg_hawkes_pin_prob_1h));
        break;
      case 'IND_EVT_WICK_ENVELOPE':
        core.push(distance(f.bg_evt_wick_var99, audit.atr));
        a.push(distance(f.bg_evt_wick_es99, audit.atr)); b.push(distance(audit.stopAtr, audit.atr));
        break;
      case 'IND_ANALOG_MAE_BAND':
        core.push(finite(f.bg_analog_mae_aci_post)); a.push(finite(f.bg_analog_mfe_q50)); b.push(finite(f.bg_analog_ess));
        break;
      case 'IND_EB_SAFETY_SCORE':
        core.push(finite(audit.maeSafety)); a.push(finite(f.bg_analog_breach_prob_post)); b.push(finite(f.bg_inspector_risk_scalar));
        break;
    }
  }
  return {core,avg:core.map(()=>null),avg2:core.map(()=>null),components:{[item.components[0]]:a,[item.components[1]]:b}};
}
