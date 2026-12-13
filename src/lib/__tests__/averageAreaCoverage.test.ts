import { expect, it, vi } from 'vitest';
interface ChartTemplate {
  name: string;
  figures: { key: string }[];
  draw?: (params: ReturnType<typeof args>) => boolean;
}
const templates = vi.hoisted(() => new Map<string, ChartTemplate>());
vi.mock('klinecharts', () => ({ registerIndicator: (template: ChartTemplate) => templates.set(template.name, template) }));
vi.mock('../drawAverageArea', () => ({ drawAverageArea: vi.fn(() => true) }));
import { AVG_HIGHLIGHT_SPECS } from '../avgHighlight';
import { drawAverageArea } from '../drawAverageArea';
import { registerCustomIndicators } from '../customIndicators';
import { CUSTOM_RESEARCH_INDICATORS, researchKcName } from '../researchIndicators';

registerCustomIndicators();
function args() {
  const result = [0.03, 0.08].map(value => ({
    value, _avgLower: -.1, _avgUpper: .1,
    DBL5_upper: 1, _DBL5_box: 1, _DBL5_episode: 1, _DBL5_guard: .5, _DBL5_guard_segment: 1,
    _DBL5_guard_trend: 1, DBL5P_base: .5, SBS5M_episode_token: 1,
  }));
  return {
    ctx: { save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillRect() {}, setLineDash() {},
      fillText() {}, measureText: () => ({ width: 50 }) },
    bounding: { width: 300, height: 100 },
    visibleRange: { from: 0, to: result.length },
    xAxis: { convertToPixel: (i: number) => i * 40 },
    yAxis: { convertToPixel: (value: number) => 50 - value * 10 },
    defaultStyles: { lines: [{ style: 'solid', color: '#000', size: 1 }], tooltip: { text: { color: '#000' } } },
    kLineDataList: result.map((_, i) => ({ timestamp: i * 300_000 })),
    indicator: { result, calcParams: [6, 24] },
  };
}

it('routes both calibrated averages through the shared area renderer and keeps independent panes separate', () => {
  const calibrated = new Set<string>(AVG_HIGHLIGHT_SPECS.map(spec => spec.id));
  const rendered: string[] = [];
  for (const item of CUSTOM_RESEARCH_INDICATORS) for (const level of [1, 2]) {
    vi.mocked(drawAverageArea).mockClear();
    const name = researchKcName(item.id, level);
    const template = templates.get(name), input = args();
    if ('rawOnly' in item && item.rawOnly) {
      expect(template, name).toBeUndefined();
      continue;
    }
    expect(template, name).toBeDefined();
    const handled = template!.draw?.(input);
    if (!calibrated.has(item.id)) {
      expect(drawAverageArea, name).not.toHaveBeenCalled();
      continue;
    }
    expect(handled, name).toBe(true);
    expect(drawAverageArea).toHaveBeenCalledExactlyOnceWith(input, template!.figures[0].key, expect.objectContaining({ lower: -.1, upper: .1 }));
    rendered.push(name);
  }
  expect(rendered.sort()).toEqual([...calibrated].flatMap(id => [researchKcName(id, 1), researchKcName(id, 2)]).sort());
});
it('also covers the legacy DSP average while leaving original-value panes unchanged', () => {
  vi.mocked(drawAverageArea).mockClear();
  expect(templates.get('DSP_OVERLAY_AVG_CUSTOM')!.draw!(args())).toBe(true);
  expect(drawAverageArea).toHaveBeenCalledOnce();
  vi.mocked(drawAverageArea).mockClear();
  for (const item of CUSTOM_RESEARCH_INDICATORS) {
    const raw = templates.get(researchKcName(item.id));
    expect(raw, item.id).toBeDefined();
    raw!.draw?.(args());
    expect(drawAverageArea, item.id).not.toHaveBeenCalled();
  }
});
