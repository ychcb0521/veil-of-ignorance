import { useState } from 'react';
import { intervalOf, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import type { FishPreference } from '@/lib/fish/preferences';
import { withFishDefinitionTime } from '@/lib/fish/qualityAdditionMetric';
import { captureLimitText } from '@/lib/fish/thresholdRange';

// Read-only signature of the verified D formula. The two sd windows are hours,
// so the 36-bar description is only valid at the original five-minute interval.
const trendD = ([cross, score, vr]: string[]) => `SCORE = signed_adx(H, L, C, 14, 10)
Y = signed_adx(H, L, C, 14, 5)
FONE = ln(C / prev(C, 1))
FTHREE = ln(C / prev(C, 3))
SONE = sd(FONE, 3)
STHREE = sd(FTHREE, 2.8333333333333335)
VR = if(SONE > 0, STHREE * STHREE * 33 * 36 / (34 * 3 * SONE * SONE * 35), 0)
SIGNAL = if(SCORE > ${cross} and prev(SCORE, 1) <= ${cross} and Y >= ${score} and VR >= ${vr}, 1, 0)
SCORE = SCORE
avg_SCORE = avg(SCORE, 24)
_chart_m6 = avg(SCORE, 6)
avg_SCORE_2 = (4 * _chart_m6 + 3 * ago(_chart_m6, 6) + 2 * ago(_chart_m6, 12) + ago(_chart_m6, 18)) / 10`;


const editedId = 'd-trend-thresholds-v1';
const defaults = ['81', '63', '0.78'];
const decimal = /^-?\d+(?:\.\d+)?$/;

function thresholds(def: DeepDigFeatureDef) {
  const formula = def.formula.trim().replace(/\r\n/g, '\n');
  if (formula === trendD(defaults)) return defaults;
  if (def.id !== editedId) return;
  const values = formula.match(/^SIGNAL = if\(SCORE > (\S+) and .* Y >= (\S+) and VR >= ([^,]+),/m)?.slice(1);
  if (values?.every(v => decimal.test(v) && Number.isFinite(Number(v))) && formula === trendD(values)) return values;
}

function Threshold({ label, value, locked, change }: {
  label: string; value: string; locked: boolean; change: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const text = draft ?? value;
  return <input aria-label={label} type="text" inputMode="decimal" value={text} disabled={locked}
    className="rounded bg-background px-2 py-1 font-mono text-foreground ring-1 ring-border focus:ring-primary disabled:opacity-60"
    style={{ width: Math.max(8, text.length + 3) + 'ch' }}
    aria-invalid={draft !== undefined && !decimal.test(text)}
    onChange={e => {
      const next = e.target.value.trim().replace(/^(-?)\./, (_, sign) => sign + '0.');
      if (!/^-?\d*\.?\d*$/.test(next)) return;
      if (!Number.isFinite(Number(next)) && decimal.test(next)) return;
      if (!decimal.test(next)) { setDraft(next); return; }
      setDraft(undefined);
      if (next !== value) change(next);
    }}
    onBlur={() => setDraft(undefined)}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}/>
}

export function FishTrendDConditions({ definition, pref, locked, onEdit }: {
  definition: DeepDigFeatureDef; pref: FishPreference; locked: boolean; onEdit: (next: DeepDigFeatureDef) => void;
}) {
  if (pref.statistic !== 'SIGNAL') return null;
  const values = thresholds(definition);
  if (!values) return null;
  try {
    const effective = withFishDefinitionTime(definition, pref.statistic, pref.time);
    if (intervalOf(effective) !== '5m' || effective.formula !== definition.formula) return null;
  } catch { return null; }
  const field = (i: number, label: string) => <Threshold label={label} value={values[i]} locked={locked} change={value => {
    const next = values.map((v, j) => i === j ? value : v);
    const [cross, score, vr] = next;
    onEdit({ ...definition, id: editedId, builtin: false, formula: trendD(next),
      name: `收益D · 14/${cross} · ${score}/${vr}`,
      definition: `5 分钟自制 ADX 14 根、权重 10 新越 ${cross}，权重 5 分数 ≥ ${score}，36 根方差比 ≥ ${vr}。三项同时满足时 SIGNAL = 1，否则为 0。` });
  }}/>;
  const limit = pref.threshold.trim() ? captureLimitText(pref.direction, pref.threshold) : '待填写';
  const row = 'flex flex-wrap items-center gap-x-2 gap-y-1 py-1';
  return <section aria-label="收益D 内部条件" className="mt-1 ml-8 rounded-md bg-muted/40 px-2 py-1.5 leading-5 tabular-nums">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span className="font-medium">三项同时满足时 SIGNAL = 1，否则为 0</span>
      <span className="text-muted-foreground">外层门槛 <strong className="font-medium text-foreground">SIGNAL {limit}</strong></span>
    </div>
    <ol className="mt-1 divide-y divide-border/60">
      <li className={row}><span className="w-44 text-muted-foreground">ADX-自制 · 14 根 · 权重 10</span>
        <label>新突破 {field(0, '收益D 突破阈值')}</label>
        <span className="text-muted-foreground">上一根 ≤ {values[0]}，本根 &gt; {values[0]}</span></li>
      <li className={row}><span className="w-44 text-muted-foreground">ADX-自制 · 14 根 · 权重 5</span>
        <label>本根 ≥ {field(1, '收益D 权重5下限')}</label></li>
      <li className={row}><span className="w-44 text-muted-foreground">方差比 VR · 36 根</span>
        <label>本根 ≥ {field(2, '收益D VR下限')}</label></li>
    </ol>
  </section>;
}
