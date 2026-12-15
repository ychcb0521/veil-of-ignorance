import { useState } from 'react';
import { intervalOf, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import type { FishPreference } from '@/lib/fish/preferences';
import { withFishDefinitionTime } from '@/lib/fish/qualityAdditionMetric';
import { captureLimitText } from '@/lib/fish/thresholdRange';
import { decimal, TREND_D_EACH_BAR_ID, trendDDefinition, trendDThresholds } from '@/lib/fish/trendD';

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
  const each = definition.id === TREND_D_EACH_BAR_ID;
  const values = trendDThresholds(definition);
  if (!values) return null;
  try {
    const effective = withFishDefinitionTime(definition, pref.statistic, pref.time);
    if (intervalOf(effective) !== '5m' || effective.formula !== definition.formula) return null;
  } catch { return null; }
  const field = (i: number, label: string) => <Threshold label={label} value={values[i]} locked={locked} change={value => {
    const next = values.map((v, j) => i === j ? value : v);
    onEdit(trendDDefinition(definition, next, each));
  }}/>;
  const limit = pref.threshold.trim() ? captureLimitText(pref.direction, pref.threshold) : '待填写';
  const row = 'flex flex-wrap items-center gap-x-2 gap-y-1 py-1';
  return <section aria-label="收益D 内部条件" className="mt-1 ml-8 rounded-md bg-muted/40 px-2 py-1.5 leading-5 tabular-nums">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span className="font-medium">三项同时满足时 SIGNAL = 1，否则为 0</span>
      <span className="text-muted-foreground">外层门槛 <strong className="font-medium text-foreground">SIGNAL {limit}</strong></span>
    </div>
    <div role="group" aria-label="收益D 触发方式" className="mt-1 inline-flex gap-1 rounded-md bg-muted p-0.5">
      {[true, false].map(mode => <button type="button" key={String(mode)} disabled={locked} aria-pressed={each === mode}
        className="rounded px-2 py-1 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm disabled:opacity-60"
        onClick={() => { if (mode !== each) onEdit(trendDDefinition(definition, values, mode)); }}>
        {mode ? '逐根复查' : '仅新突破'}
      </button>)}
    </div>
    <ol className="mt-1 divide-y divide-border/60">
      <li className={row}><span className="w-44 text-muted-foreground">ADX-自制 · 14 根 · 权重 10</span>
        {each ? <><label>本根 &gt; {field(0, '收益D 逐根阈值')}</label>
          <span className="text-muted-foreground">每根 5 分钟线收盘后重新检查排除项，已持仓跳过</span></> :
          <><label>新突破 {field(0, '收益D 突破阈值')}</label>
          <span className="text-muted-foreground">上一根 ≤ {values[0]}，本根 &gt; {values[0]}</span></>}</li>
      <li className={row}><span className="w-44 text-muted-foreground">ADX-自制 · 14 根 · 权重 5</span>
        <label>本根 ≥ {field(1, '收益D 权重5下限')}</label></li>
      <li className={row}><span className="w-44 text-muted-foreground">方差比 VR · 36 根</span>
        <label>本根 ≥ {field(2, '收益D VR下限')}</label></li>
    </ol>
  </section>;
}
