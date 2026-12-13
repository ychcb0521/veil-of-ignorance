import { describe, expect, it, vi } from 'vitest';
interface ChartTemplate {
  name: string;
  figures: { key: string; styles: (args: unknown) => { color: string } }[];
  calc: (data: unknown[], indicator: unknown) => unknown;
  draw: (args: unknown) => unknown;
}
const templates = vi.hoisted(() => new Map<string, ChartTemplate>());
vi.mock('klinecharts', () => ({ registerIndicator: (template: ChartTemplate) => templates.set(template.name, template) }));
vi.mock('@/lib/avgHighlightClient', () => ({ avgCalibrationContext: (featureId: string) => {
  const center = ['state', 'state2'].includes(featureId) ? .5 : 0;
  return { status: '已缓存', limits: { lower: center - .1, upper: center + .1, d: .1, count: 100, above: .2, below: .2 } };
}, avgCalibrationVersion: () => 0 }));
import { registerCustomIndicators, calibratedAverageForName, indicatorCalcParams, ORANGE_DASH_LINE } from '../customIndicators';
import { AVG_HIGHLIGHT_SPECS } from '../avgHighlight';
import { averageAreaColor } from '../drawAverageArea';
import { CUSTOM_RESEARCH_INDICATORS, researchKcName } from '../researchIndicators';

registerCustomIndicators();
describe('calibrated custom average panes', () => {
  it('calibrates both panes only for the supported charts, never plain averages or raw-only overlays', () => {
    // The original eleven plus native hourly CDA. MBI and later box overlays have
    // independent axes, even when the registry has a corresponding research ID.
    const calibrated = new Set([
      'DSP_VA', 'DSP_Z', 'CBI2', 'CDI2', 'SELLER_CONTROL', 'STATE', 'STATE2', 'BSS', 'DSS', 'CBA', 'CDA', 'CDA_1H',
    ]);
    expect(AVG_HIGHLIGHT_SPECS.map(spec => spec.id).sort()).toEqual([...calibrated].sort());
    for (const item of CUSTOM_RESEARCH_INDICATORS) for (const level of [1, 2]) {
      const name = researchKcName(item.id, level);
      const match = calibratedAverageForName(name);
      if (calibrated.has(item.id)) {
        expect(match, name).toMatchObject({spec: {id: item.id, featureId: item.featureId}, kind: level === 1 ? 'avg' : 'avg2'});
      } else {
        expect(match, name).toBeUndefined();
      }
      expect(templates.has(name), name).toBe(!('rawOnly' in item && item.rawOnly));
    }
  });
  it.each(AVG_HIGHLIGHT_SPECS)('$id has independent avg/avg2 and preserves raw registration', spec => {
    const raw = researchKcName(spec.id);
    expect(calibratedAverageForName(raw)).toBeUndefined();
    for (const level of [1, 2]) {
      const name = researchKcName(spec.id, level), template = templates.get(name);
      expect(calibratedAverageForName(name)?.kind).toBe(level === 1 ? 'avg' : 'avg2');
      const figure = template.figures[0];
      const style = (value: number) => figure.styles({ current: { indicatorData: { [figure.key]: value, _avgLower: spec.center - .1, _avgUpper: spec.center + .1 } } });
      expect(style(spec.center).color).toBe(averageAreaColor(spec.center,{center:spec.center}));
      expect(style(spec.center + .05).color).toBe(averageAreaColor(spec.center+.05,{center:spec.center,lower:spec.center-.1,upper:spec.center+.1}));
      expect(style(spec.center - .05).color).toBe(averageAreaColor(spec.center-.05,{center:spec.center,lower:spec.center-.1,upper:spec.center+.1}));
      expect(indicatorCalcParams(name, { period: 6, avgHours: 48 }).slice(0, 2)).toEqual([6, 48]);
      const indicator = { calcParams: [6, 24], minValue: undefined as number | undefined, maxValue: undefined as number | undefined };
      template.calc([], indicator);
      expect(indicator.minValue).toBe(spec.center - .1);
      expect(indicator.maxValue).toBe(spec.center + .1);
      const lines: { value: number; color: string }[] = [];
      let color = '';
      const ctx = { save() {}, restore() {}, beginPath() {}, lineTo() {}, fillRect() {}, stroke() {}, setLineDash() {}, set lineWidth(_width: number) {}, set strokeStyle(value: string) { color = value; }, moveTo(_x: number, y: number) { lines.push({ value: (1000 - Math.floor(y)) / 100, color }); } };
      template.draw({ ctx, bounding: { width: 300, height: 2000 }, yAxis: { convertToPixel: (v: number) => 1000 - 100 * v }, indicator: { ...indicator, result: [{ _avgLower: indicator.minValue, _avgUpper: indicator.maxValue }] } });
      expect(lines.map(line => line.color)).toEqual(['rgba(14,203,129,0.5)', 'rgba(246,70,93,0.5)', ORANGE_DASH_LINE.color]);
      expect(lines[0].value).toBeCloseTo(spec.center + .1);
      expect(lines[1].value).toBeCloseTo(spec.center - .1);
    }
    expect(indicatorCalcParams(raw, { period: 6, avgHours: 6 })).toEqual(indicatorCalcParams(raw, { period: 6, avgHours: 48 }));
  });
});
