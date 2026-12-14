import { intervalOf, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import type { FishPreference } from '@/lib/fish/preferences';
import { withFishDefinitionTime } from '@/lib/fish/qualityAdditionMetric';
import { captureLimitText } from '@/lib/fish/thresholdRange';

// Read-only signature of the verified D formula. The two sd windows are hours,
// so the 36-bar description is only valid at the original five-minute interval.
const trendD = `SCORE = signed_adx(H, L, C, 14, 10)
Y = signed_adx(H, L, C, 14, 5)
FONE = ln(C / prev(C, 1))
FTHREE = ln(C / prev(C, 3))
SONE = sd(FONE, 3)
STHREE = sd(FTHREE, 2.8333333333333335)
VR = if(SONE > 0, STHREE * STHREE * 33 * 36 / (34 * 3 * SONE * SONE * 35), 0)
SIGNAL = if(SCORE > 81 and prev(SCORE, 1) <= 81 and Y >= 63 and VR >= 0.78, 1, 0)
SCORE = SCORE
avg_SCORE = avg(SCORE, 24)
_chart_m6 = avg(SCORE, 6)
avg_SCORE_2 = (4 * _chart_m6 + 3 * ago(_chart_m6, 6) + 2 * ago(_chart_m6, 12) + ago(_chart_m6, 18)) / 10`;

export function FishTrendDConditions({ definition, pref }: { definition: DeepDigFeatureDef; pref: FishPreference }) {
  if (pref.statistic !== 'SIGNAL') return null;
  try {
    const effective = withFishDefinitionTime(definition, pref.statistic, pref.time);
    if (intervalOf(effective) !== '5m' || effective.formula.trim().replace(/\r\n/g, '\n') !== trendD) return null;
  } catch { return null; } // The card reports unavailable settings separately.
  const limit = pref.threshold.trim() ? captureLimitText(pref.direction, pref.threshold) : '待填写';
  return <section aria-label="收益D 内部条件" className="mt-1 ml-8 rounded-md bg-muted/40 px-2 py-1.5 leading-5 tabular-nums">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span className="font-medium">三项同时满足时 SIGNAL = 1，否则为 0</span>
      <span className="text-muted-foreground">外层门槛 <strong className="font-medium text-foreground">SIGNAL {limit}</strong></span>
    </div>
    <ol className="grid gap-x-3 text-muted-foreground">
      <li>ADX-自制 · 14 根 · 权重 10　<span className="text-foreground">上一根 ≤ 81，本根 &gt; 81</span></li>
      <li>ADX-自制 · 14 根 · 权重 5　<span className="text-foreground">本根 ≥ 63</span></li>
      <li>方差比 VR · 36 根　<span className="text-foreground">本根 ≥ 0.78</span></li>
    </ol>
  </section>;
}
