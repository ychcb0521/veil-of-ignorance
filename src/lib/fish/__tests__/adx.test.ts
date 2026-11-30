import { expect, it } from 'vitest';
import { ADX } from 'technicalindicators';
import { ADX_DEF, mergeFeatureDefs } from '@/lib/deepDig/features';
import { compileFishProgram, evaluateFishProgram } from '../algorithm';
import { qualityMetricPlan } from '../quality';
import { additionMetricTime, withMetricSnapshotTime } from '../qualityAdditionMetric';
import { makeQualityBuyFilter, makeQualitySignalMetrics, parseHoldingVetoDraft, qualityFilterMenuChoices } from '../qualityFilters';
import { makeQualitySellPlan } from '../qualitySellPlans';

it.each([['5m', 14, 300000], ['1h', 7, 3600000]] as const)('restores and executes ADX at %s', (interval, period, step) => {
  const defs = mergeFeatureDefs([]), key = 'adx-v1:ADX';
  for (const original of [false,true]) {
    expect(qualityFilterMenuChoices([ADX_DEF],original).filter(c=>c.featureId===ADX_DEF.id).map(c=>c.key)).toEqual([key,'adx-v1:avg_ADX','adx-v1:avg_ADX_2']);
  }
  const time = interval === '5m' ? {} : {interval, adxBars:String(period)};
  const buy = makeQualityBuyFilter(key,'>',25,true,defs);
  const bars = Array.from({length:130}, (_,i) => {
    const close = 90 + 4*Math.sin(i/6) + i/5;
    return {openTime:i*step, open:close, high:close+1, low:close-1, close, volume:1, quoteVolume:close,
      takerBuyVolume:null, takerBuyQuoteVolume:null, refClose:null};
  });
  const reference = ADX.calculate({period, high:bars.map(b=>b.high), low:bars.map(b=>b.low), close:bars.map(b=>b.close)}).map(v=>v.adx);
  expect(reference.length).toBe(bars.length-2*period+1);
  const expected = [...Array(2*period-1).fill(NaN),...reference];
  const filters = [buy, makeQualitySellPlan(key,'<',20,defs), makeQualitySignalMetrics([key],defs)[0]];
  const snapshots = filters.map(f=>withMetricSnapshotTime(f,time).snapshot);
  snapshots.push(parseHoldingVetoDraft([{choice:key,direction:'<',threshold:'20',enabled:true,time}],defs)[0].snapshot!);
  for (const snapshot of snapshots) {
    const restored = JSON.parse(JSON.stringify(snapshot));
    expect(additionMetricTime(restored)).toEqual(time);
    const {plan} = qualityMetricPlan(restored,'ADX');
    expect(plan.step).toBe(step);
    expect(Array.from(evaluateFishProgram(bars,plan).value)).toEqual(expected);
  }
  if (interval === '5m') {
    const plan = compileFishProgram(ADX_DEF,{statistic:'ADX',direction:'>',threshold:25,constraints:[]});
    expect(Array.from(evaluateFishProgram(bars,plan).value)).toEqual(expected);
    const gap = bars.map((bar,i)=>i===60?{...bar,close:NaN}:bar);
    const values = evaluateFishProgram(gap,plan).value;
    expect(values.slice(60,60+2*period).every(Number.isNaN)).toBe(true);
    expect(Number.isFinite(values[60+2*period])).toBe(true);
  }
});
