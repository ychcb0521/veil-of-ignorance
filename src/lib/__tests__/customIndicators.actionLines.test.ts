import { describe, expect, it, vi } from 'vitest';
const registered = vi.hoisted(() => new Map<string, { calc?: (data: unknown[], indicator: unknown) => unknown; draw?: (args: unknown) => boolean; minValue?: number; maxValue?: number; figures?: {type?: string}[] }>());
vi.mock('klinecharts', () => ({ registerIndicator: (def: { name: string }) => { registered.set(def.name, def as never); } }));
import { AVG_HIGHLIGHT_SPECS } from '@/lib/avgHighlight';
import { researchKcName } from '@/lib/researchIndicators';
import { ACTION_LEVELS, ORANGE_DASH_LINE, registerCustomIndicators } from '@/lib/customIndicators';

/** 假画布：纵轴 v → (100000 − 1000·v) 像素（细到 0.001），记录每条横线对应的数值与颜色。 */
function lines(name: string, calcParams?: unknown[]) {
  const out: { v: number; color: string }[] = [];
  let color = '', y = 0;
  const ctx = { save() {}, restore() {}, beginPath() {}, lineTo() {}, fillRect() { throw new Error('Raw indicators must not draw boundary bands'); }, setLineDash() {}, set lineWidth(_w: number) {}, set strokeStyle(c: string) { color = c; }, moveTo(_x: number, py: number) { y = py; }, stroke() { out.push({ v: (100000 - Math.floor(y)) / 1000, color }); } };
  registered.get(name)!.draw!({ ctx, bounding: { width: 300, height: 200000 }, yAxis: { convertToPixel: (v: number) => 100000 - 1000 * v }, indicator: { calcParams } });
  return out;
}
const orange = (name: string, calcParams?: unknown[]) => lines(name, calcParams).filter(l => l.color === ORANGE_DASH_LINE.color).map(l => Math.round(l.v * 100) / 100);

describe('副图橘色线按指标区分方向参考与经验门槛', () => {
  it('全部十一项原值只画一条淡实线，无上下界短刻度、色带或重复零线', () => {
    registerCustomIndicators();
    for (const spec of AVG_HIGHLIGHT_SPECS) {
      const threshold = ['STATE', 'STATE2'].includes(spec.id) ? 0.6 : 0;
      expect(lines(researchKcName(spec.id))).toEqual([{ v: threshold, color: ORANGE_DASH_LINE.color }]);
    }
    expect(ORANGE_DASH_LINE.dash).toEqual([]);
  });
  it('图表参考线独立为 0，不借用捕捞门槛', () => { expect(ACTION_LEVELS).toEqual({ cbi2: 0, cba: 0, avgBss: 0 }); });
  it('CBI-2 与 CBA 的黄线为 0', () => {
    registerCustomIndicators();
    expect(orange('CBI2_CUSTOM')).toEqual([0]);
    expect(orange('CBA_CUSTOM')).toEqual([0]);
  });
  it('a / avg_a：普通版和归一化版的方向参考线均为 0', () => {
    registerCustomIndicators();
    expect(orange('DSP_V_CUSTOM', [6, 1])).toEqual([0]);expect(orange('DSP_V_CUSTOM', [6, 0])).toEqual([0]);
    expect(orange('DSP_V_AVG_CUSTOM', [6, 24, 1])).toEqual([0]);expect(orange('DSP_V_AVG_CUSTOM', [6, 24, 0])).toEqual([0]);
  });
  it('DSP az 的独立入口、原值和两种均值均为 0 方向线，不借用原始 a 的经验门槛', () => {
    registerCustomIndicators();
    for (const name of ['DSP_Z_V_CUSTOM', 'DSP_Z_V_AVG_CUSTOM', 'DSP_Z_V_AVG2_CUSTOM']) {
      expect(orange(name, [6, 1, 0, 0])).toEqual([0]);
    }
    expect(orange('DSP_V_AVG2_CUSTOM', [6, 1])).toEqual([0]);
  });
  it('BSS 原值及均值黄线均为 0，均值不重复画灰色 0 线', () => {
    registerCustomIndicators();
    const avg = lines('BSS_AVG_CUSTOM');
    expect(avg.map(l => Math.round(l.v * 100) / 100)).toEqual([0]);expect(orange('BSS_AVG_CUSTOM')).toEqual([0]);
    expect(orange('BSS_CUSTOM')).toEqual([0]);
  });
});

describe('副图自适应纵轴', () => {
  it('所有折线按可见数据定界，DSP 柱形图保留真实零基线', () => {
    registerCustomIndicators();
    for (const [name, template] of registered) {
      if (!template.figures?.some(figure => figure.type === 'line')) continue;
      expect([template.minValue, template.maxValue], name).toEqual([undefined, undefined]);
    }
    for (const name of ['DSP_A_CUSTOM', 'DSP_Z_A_CUSTOM']) {
      expect(registered.get(name), name).toMatchObject({ minValue: 0, maxValue: 0 });
    }
  });
  it('零线在视窗外时不贴边，进入视窗后仍按真实位置绘制', () => {
    registerCustomIndicators();
    for (const name of ['DSP_V_CUSTOM', 'CBI2_CUSTOM', 'BSS_CUSTOM', 'CBA_CUSTOM', 'DIRECTIONAL_ADX_ATR']) {
      const stroke = vi.fn();
      const ctx = { stroke, save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, fillText() {} };
      for (const offset of [150, -50, 50]) {
        registered.get(name)!.draw!({ ctx, bounding: { width: 300, height: 100 }, yAxis: { convertToPixel: (v: number) => offset - v } });
        expect(stroke, name).toHaveBeenCalledTimes(offset === 50 ? 1 : 0);
      }
    }
  });
  it('卖方原值与均值保留零方向线，计算结果不重新锁轴', () => {
    registerCustomIndicators();
    for (const id of ['CDI2', 'SELLER_CONTROL', 'DSS', 'CDA']) {
      for (const level of [0, 1, 2]) {
        const name = researchKcName(id, level);
        const reg = registered.get(name)!;
        const indicator = { calcParams: [6, 24], minValue: null, maxValue: null };
        reg.calc!([], indicator);
        expect([indicator.minValue, indicator.maxValue], name).toEqual([null, null]);
        expect(orange(name)).toEqual([0]);
      }
    }
  });
});
