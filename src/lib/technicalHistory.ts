import type { Chart, Indicator } from 'klinecharts';
import { withChartHistory } from './customIndicators';

// The native chart recalculates on each live tick. Install just one adapter per
// instance, keeping its original calc and trimming by the actual joined length.
const wrapped = new WeakSet<Indicator>();
export function applyTechnicalHistory(chart: Chart, pane: string | null | undefined, name: string, history: unknown) {
  if (!pane || !name) return;
  const instance = chart.getIndicatorByPaneId?.(pane,name);
  if (!instance || !('calc' in instance)) return;
  if (wrapped.has(instance)) {
    chart.overrideIndicator({name,extendData:history},pane);
    return;
  }
  if (!history && name !== 'OBV') return;
  const calc = instance.calc;
  chart.overrideIndicator({name,extendData:history,calc(visible,indicator) {
    const data = withChartHistory(visible,indicator.extendData);
    // klinecharts 9 reads result[i] before pushing it for a one-bar OBV
    // average. The one-bar average is exactly OBV, including on the first bar.
    if (name === 'OBV' && indicator.calcParams[0] === 1) {
      let obv = 0;
      return data.map((bar,i)=>{
        if (i) obv += Math.sign(bar.close-data[i-1].close)*(bar.volume ?? 0);
        return {obv,maObv:obv};
      }).slice(data.length-visible.length);
    }
    const rows = calc.call(indicator,data,indicator);
    const offset = data.length-visible.length;
    if (!offset) return rows;
    return Array.isArray(rows) ? rows.slice(offset) : rows.then(result=>result.slice(offset));
  }},pane);
  wrapped.add(instance);
}
