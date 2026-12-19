import { expect, it, vi } from 'vitest';
import type { Chart, Indicator, KLineData } from 'klinecharts';
import { applyTechnicalHistory } from '../technicalHistory';
import { chartHistoryInterval, historyStart } from '../chartHistoryInterval';
import { CAMPAIGN_CHART_INTERVALS } from '../campaignChartContentSpan';
import { intervalToMs } from '@/hooks/useBinanceData';

const step = 300000;
const bars = [1,2,3,2,1,2].map((close,i)=>({
  researchSymbol:'STARUSDT',timestamp:i*step,open:close,close,high:close,low:close,volume:10,
}));
it('recognizes every selectable interval and calendar months across leap February',()=>{
  for (const interval of CAMPAIGN_CHART_INTERVALS)
    expect(chartHistoryInterval(intervalToMs(interval))).toBe(interval);
  for (const days of [28,29,30,31]) expect(chartHistoryInterval(days*86400000)).toBe('1M');
  expect(historyStart(Date.UTC(2024,2,1),1,29*86400000)).toBe(Date.UTC(2024,1,1));
});

it.each(['MA','OBV'])('adapts %s once and keeps rows aligned across prepends and symbol changes',async name=>{
  const calc = vi.fn((data:KLineData[])=>data.map((bar,i)=>i ? {mean:(bar.close+data[i-1].close)/2}:{}));
  const instance = {calc,calcParams:[1]} as unknown as Indicator;
  const chart = { getIndicatorByPaneId:()=>instance, overrideIndicator:(options:object)=>Object.assign(instance,options) } as unknown as Chart;
  for (const start of [4,2]) {
    const visible = bars.slice(start);
    const history = {bars:bars.slice(0,start),step,symbol:'STARUSDT'};
    applyTechnicalHistory(chart,'pane',name,history);
    const result = await instance.calc(visible,instance);
    expect(result).toHaveLength(visible.length);
    expect(result[0]).toEqual(name==='OBV' ? {obv:start===4?0:20,maObv:start===4?0:20} : {mean:start===4?1.5:2.5});
    if(name==='MA') expect(calc.mock.lastCall?.[0]).toHaveLength(bars.length);
    applyTechnicalHistory(chart,'pane',name,null);
    expect((await instance.calc(visible,instance))[0]).toEqual(name==='OBV'?{obv:0,maObv:0}:{});
  }
});
