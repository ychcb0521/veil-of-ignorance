import { CAMPAIGN_CHART_INTERVALS } from './campaignChartContentSpan';

import type { InstantCampaignInput } from './fish/instantCampaign';

// Other venues use the campaign reader's exclusive closed-candle boundary.
export function usesCampaignReader(source?: InstantCampaignInput['source']) {
  return !!source && (source.market==='us_stock' || !!source.exchange && source.exchange!=='binance');
}

const DAY = 86400000;
export const isMonthStep = (ms: number) => ms >= 28*DAY && ms <= 31*DAY && ms%DAY === 0;
export function chartHistoryInterval(step: number) {
  if (isMonthStep(step)) return '1M';
  return CAMPAIGN_CHART_INTERVALS.find(interval=>{
    const unit = interval.at(-1);
    const scale = unit === 'm' ? 60000 : unit === 'h' ? 3600000 : unit === 'd' ? DAY : unit === 'w' ? 7*DAY : 0;
    return parseInt(interval,10)*scale === step && step>0;
  });
}
export function historyStart(before: number, count: number, step: number) {
  if (!isMonthStep(step)) return Math.max(0,before-count*step);
  const date = new Date(before);
  return Math.max(0,date.setUTCMonth(date.getUTCMonth()-count,1));
}
