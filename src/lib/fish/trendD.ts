import { B8_ID } from './b8Capture';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import type { TradeSignal } from '@/lib/signalLibrary';

export const TREND_D_EACH_BAR_ID = 'd-trend-closed-bar-v2';

export const isTrendDBarReading = (row?: TradeSignal['fish']) =>
  (row?.featureId === TREND_D_EACH_BAR_ID || row?.featureId === B8_ID) && row.statistic === 'SIGNAL';

export function isTrendDBarSignal(source: TradeSignal) {
  const fish = source.fish;
  return isTrendDBarReading(fish) || !!fish?.algorithms?.some((row,i) =>
    (fish.combination !== 'or' || fish.hitAlgorithms?.includes(i+1)) && isTrendDBarReading(row));
}

// Read-only signature of the verified D formula. The two sd windows are hours,
// so the 36-bar description is only valid at the original five-minute interval.
const trendD = ([cross, score, vr]: string[], each = false) => `SCORE = signed_adx(H, L, C, 14, 10)
Y = signed_adx(H, L, C, 14, 5)
FONE = ln(C / prev(C, 1))
FTHREE = ln(C / prev(C, 3))
SONE = sd(FONE, 3)
STHREE = sd(FTHREE, 2.8333333333333335)
VR = if(SONE > 0, STHREE * STHREE * 33 * 36 / (34 * 3 * SONE * SONE * 35), 0)
SIGNAL = if(SCORE > ${cross} ${each ? '' : `and prev(SCORE, 1) <= ${cross} `}and Y >= ${score} and VR >= ${vr}, 1, 0)
SCORE = SCORE
avg_SCORE = avg(SCORE, 24)
_chart_m6 = avg(SCORE, 6)
avg_SCORE_2 = (4 * _chart_m6 + 3 * ago(_chart_m6, 6) + 2 * ago(_chart_m6, 12) + ago(_chart_m6, 18)) / 10`;


const editedId = 'd-trend-thresholds-v1';
const defaults = ['81', '63', '0.78'];
export const decimal = /^-?\d+(?:\.\d+)?$/;

export function trendDThresholds(def: DeepDigFeatureDef) {
  const formula = def.formula.trim().replace(/\r\n/g, '\n');
  const each = def.id === TREND_D_EACH_BAR_ID;
  if (!each && formula === trendD(defaults)) return defaults;
  if (!each && def.id !== editedId) return;
  const values = formula.match(/^SIGNAL = if\(SCORE > (\S+) and (?:.* )?Y >= (\S+) and VR >= ([^,]+),/m)?.slice(1);
  if (values?.every(v => decimal.test(v) && Number.isFinite(Number(v))) && formula === trendD(values, each)) return values;
}

export function trendDDefinition(def: DeepDigFeatureDef, values: string[], each: boolean): DeepDigFeatureDef {
  const [cross, score, vr] = values;
  return { ...def, id: each ? TREND_D_EACH_BAR_ID : editedId, builtin: false, formula: trendD(values, each),
    name: `收益D · ${each ? '逐根复查 · ' : ''}14/${cross} · ${score}/${vr}`,
    definition: `5 分钟自制 ADX 14 根、权重 10 ${each ? '每根收盘严格大于' : '新越'} ${cross}，权重 5 分数 ≥ ${score}，36 根方差比 ≥ ${vr}。三项同时满足时 SIGNAL = 1，否则为 0。` };
}
