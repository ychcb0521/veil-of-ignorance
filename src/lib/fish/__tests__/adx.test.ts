import {twoAdxReturn} from '../../directionalTwoAdx';
import {TWO_ADX_RETURN_DEF} from '../../deepDig/features';
import {directionalTwoAdx} from '../../directionalTwoAdx';
import {priceVadx} from '../../priceVadx';
import { VOLUME_ADX, volumeAdxValues } from '../../volumeAdx';
import { signedAdxAtrReturn } from '../../signedAdxAtrReturn';
import { signedAdxAtr } from '@/lib/signedAdxAtr';
import { signedAdx } from '@/lib/signedAdx';
import { displayAverage } from '@/lib/avgHighlight';
import { expect, it } from 'vitest';
import { ADX } from 'technicalindicators';
import { DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, ADX_DEF, SIGNED_ADX_ATR_DEF, SIGNED_ADX_DEF, DIRECTIONAL_ADX_DEF, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_ADX_ATR_VD_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF, DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, mergeFeatureDefs } from '@/lib/deepDig/features';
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

it.each([
  {feature:TWO_ADX_RETURN_DEF,weight:2.5},
  {feature: DIRECTIONAL_TWO_ADX_DEF, weight:0},
  {feature: PRICE_VADX_DEF, weight:0},
  {feature: SIGNED_ADX_DEF, weight: 2.5},
  {feature: SIGNED_ADX_ATR_DEF, weight: 2.5},
  {feature: DIRECTIONAL_ADX_DEF, weight: 0},
  {feature: DIRECTIONAL_ADX_ATR_DEF, weight: 0},
  {feature: DIRECTIONAL_ADX_ATR_VD_DEF, weight: 0},
  {feature: DIRECTIONAL_ADX_ATR_VD_A_DEF, weight: 0},
  {feature: DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, weight: 0},
  {feature: DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, weight: 0},
])('restores all three $feature.short series across algorithm selectors', ({feature, weight}) => {
  const defs = mergeFeatureDefs([]).filter(d => d.id === ADX_DEF.id || d.id === feature.id);
  const core = feature.chartCore!;
  const metrics = [core, 'avg_' + core, 'avg_' + core + '_2'];
  expect(defs.map(d => d.id)).toEqual([ADX_DEF.id, feature.id]);
  for (const original of [true,false]) {
    const choices = qualityFilterMenuChoices(defs, original).filter(c => c.featureId === feature.id);
    expect(choices.map(c => c.metric)).toEqual(metrics);
  }
  const bars = Array.from({length:100}, (_, i) => {
    const close = 110 + 7 * Math.cos(i / 4);
    return {openTime:i * 3600000, open:close, high:close+1, low:close-1, close, volume:(feature===PRICE_VADX_DEF||feature===DIRECTIONAL_TWO_ADX_DEF||feature===TWO_ADX_RETURN_DEF)?220-close:1, quoteVolume:close,
      takerBuyVolume:null, takerBuyQuoteVolume:(feature === DIRECTIONAL_ADX_ATR_VD_A_DEF || feature === DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF)?close*0.53:null, refClose:null};
  });
  const volume=VOLUME_ADX.find(s=>s.id===feature.id);
  const raw = feature===TWO_ADX_RETURN_DEF ? twoAdxReturn(bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),bars.map(b=>b.volume),3,5,weight,0.3)
    : feature===DIRECTIONAL_TWO_ADX_DEF ? directionalTwoAdx(bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),bars.map(b=>b.volume),3,5)
    : feature===PRICE_VADX_DEF ? priceVadx(bars.map(b=>b.close),bars.map(b=>b.volume),3,5) : volume?volumeAdxValues(volume,3,60,bars):(feature === SIGNED_ADX_ATR_DEF ? signedAdxAtrReturn : feature === DIRECTIONAL_ADX_ATR_DEF ? signedAdxAtr : signedAdx)(bars.map(b=>b.high), bars.map(b=>b.low), bars.map(b=>b.close), 3, weight);
  for (const [i, metric] of metrics.entries()) {
    const key = feature.id + ':' + metric;
    const time = {interval:'1h' as const, adxBars:'3', ...((feature===PRICE_VADX_DEF||feature===DIRECTIONAL_TWO_ADX_DEF||feature===TWO_ADX_RETURN_DEF)?{smoothBars:'5'}:{}), ...(feature===TWO_ADX_RETURN_DEF?{volumeWeight:'0.3'}:{}), ...(weight ? {returnWeight:String(weight)} : {}), ...(i ? {window:'8'} : {})};
    const buy = makeQualityBuyFilter(key,'>',0,true,defs);
    const frozenBase = JSON.stringify(buy.snapshot);
    const snapshots = [buy, makeQualitySellPlan(key,'<',0,defs), makeQualitySignalMetrics([key],defs)[0]]
      .map(f => withMetricSnapshotTime(f,time).snapshot);
    snapshots.push(parseHoldingVetoDraft([{choice:key,direction:'<',threshold:'0',enabled:true,time}],defs)[0].snapshot!);
    const expected = i === 0 ? raw : displayAverage(raw, 8, i === 1 ? 'avg' : 'avg2', 60);
    for (const snapshot of snapshots) {
      const restored = JSON.parse(JSON.stringify(snapshot));
      expect(additionMetricTime(restored)).toEqual(time);
      const {plan} = qualityMetricPlan(restored, metric);
      expect(plan.step).toBe(3600000);
      const values = evaluateFishProgram(bars,plan).value;
      expect(Array.from(values)).toEqual(Array.from(expected));
    }
    expect(JSON.stringify(buy.snapshot)).toBe(frozenBase);
    if (!weight) {
      expect(withMetricSnapshotTime(buy, {returnWeight:'10'}).snapshot.definitionKey).toBe(buy.snapshot.definitionKey);
      continue;
    }
    const zero = withMetricSnapshotTime(buy, {returnWeight:'0'});
    expect(additionMetricTime(zero.snapshot)).toEqual({returnWeight:'0'});
    expect(withMetricSnapshotTime(zero, {}).snapshot.definitionKey).toBe(buy.snapshot.definitionKey);
  }
});

it.each([DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF,DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF])('freezes explicit S=N and restores follow mode ($short)',def=>{
  const base = makeQualityBuyFilter(def.id+':'+def.chartCore,'>',0,true,[def]);
  const locked = withMetricSnapshotTime(base,{smoothBars:'14'});
  expect(locked.snapshot.definitionKey).not.toBe(base.snapshot.definitionKey);
  expect(additionMetricTime(locked.snapshot)).toEqual({smoothBars:'14'});
  const changed = withMetricSnapshotTime(locked,{adxBars:'7',smoothBars:'14'});
  expect(qualityMetricPlan(changed.snapshot,base.metric).plan.def.formula).toContain(', 7, 14)');
  expect(withMetricSnapshotTime(locked,{}).snapshot.definitionKey).toBe(base.snapshot.definitionKey);
  for(const smoothBars of ['0','-1','1.5','bad'])
    expect(()=>withMetricSnapshotTime(base,{smoothBars})).toThrow();
});
