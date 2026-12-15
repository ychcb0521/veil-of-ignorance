import { expect, it } from 'vitest';
import { ATR_PRICE_PCT_DEF, definitionKey } from '@/lib/deepDig/features';
import { additionIdentity, defaultQualityAddition, validateQualityAddition } from '../qualityAddition';
import {
  ADDITION_CONTINUATION_V2, additionContinuationBlock, additionContinuationIdentity, additionContinuationLabel,
  defaultAdditionContinuation, validateAdditionContinuation, type AdditionContinuationRule,
} from '../qualityAdditionContinuation';
import { qualityPlanDetailSheet } from '../qualityExportDetails';
import { INDICATOR_ENTRY_VETO_VERSION } from '../qualityAdditionVeto';
import { makeQualityBuyFilter } from '../qualityFilters';
import { evaluateQualitySample, newQualityStudy, qualityResultKey, type QualityGroup, type QualitySample } from '../quality';
import { comparePlanVersions, freezeQualityPlan, planVersionChanges } from '../qualityPlanVersions';
import { qualityPlanFromTemplate, saveQualityPlanTemplate } from '../qualityPlanTemplates';
import { evaluateInstantMonitor } from '../instantMonitorExecution';
import { INSTANT_TEMPLATE_MONITOR, instantMonitorTemplateIssue } from '../instantMonitorSettings';
import type { FishReconstructionLoader } from '../reconstruction';

const M = 60_000, STEP = 5 * M, T = Date.UTC(2026, 10, 19), signal = new AbortController().signal;
const definition = { id: 'continuation', name: '加仓', short: '加仓', definition: '', formula: 'raw = B',
  scale: 1, unit: '', positive: '1', control: '0', interval: '1m' as const };
const snapshot = { featureId: definition.id, featureName: definition.name, featureShort: definition.short,
  definitionKey: definitionKey(definition), statistic: 'raw', interval: '1m', scale: 1, threshold: .5,
  direction: '>' as const, average: 1, cbi2: 1, startAverage: 1, previousAverage: 0, cutoffMs: T };
const sample: QualitySample = { id: 'test', enteredAt: T, basis: 'capture', importedAt: T, groups: [],
  source: { id: 'test', symbol: 'TESTUSDT', timeMs: T, timeLabel: '', fallbackZone: '', fish: snapshot } };
const condition = { id: 'add', label: '加仓', metric: 'raw', direction: '>' as const, threshold: .5, enabled: true, snapshot };
const group = (): QualityGroup => ({
  id: 'test', label: '长趋势', metric: 'raw', snapshot, rule: { metric: 'raw', direction: '<', threshold: -1 },
  execution: 'intrabar-1m', mirrorTakeProfit: { enabled: true, gainPct: 2, sellPct: 30 },
  addition: { ...defaultQualityAddition(), enabled: true, source: 'custom', condition, continuation: defaultAdditionContinuation() },
});
const market = (delta: number, jump = 0): FishReconstructionLoader => async (_row, from, to, p) =>
  Array.from({ length: (to - from) / p.step }, (_, i) => {
    const openTime = from + i * p.step, minutes = (openTime - T) / M;
    const open = p.step === M ? 100 + Math.max(0, minutes) * 10 : 100 + minutes / 5 * delta + (openTime >= T ? jump : 0);
    const volume = minutes === 0 || minutes === 4 ? 1 : 0;
    return { openTime, open, close: open, low: open - 1, high: open + (minutes === 0 && p.step === M ? 4 : 1),
      volume, quoteVolume: 100, takerBuyVolume: 0, takerBuyQuoteVolume: volume };
  });
const candidate = (close: number[]) => ({
  at: T + M, price: 110, support: 106, quantity: 2,
  series: close.map((price, i) => ({ bar: { openTime: T - (close.length - i) * STEP, close: price, high: price + 1 } })),
});
const split = (): AdditionContinuationRule => ({
  ...defaultAdditionContinuation(), version: ADDITION_CONTINUATION_V2, firstRoundMinRR: 1.25,
});

it('overrides only the first strategy round, keeping both comparisons inclusive', () => {
  const rule = { ...split(), bars: 1, feeBps: 0 };
  const check = (roundNo: number, move: number) =>
    additionContinuationBlock(rule, { ...candidate([100, 100 + move]), roundNo });
  expect(check(1, 5)).toBeUndefined();
  expect(check(1, 4.999)?.reading).toContain(' < 1.25，');
  for (let roundNo = 2; roundNo <= 8; roundNo++) {
    expect(check(roundNo, 1)).toBeUndefined();
    expect(check(roundNo, .999)?.reading).toContain(' < 0.25，');
  }
  expect(additionContinuationBlock({ ...rule, rewardRiskEnabled:false }, { ...candidate([100, 101]), roundNo:1 })).toBeUndefined();
  expect(additionContinuationBlock({ ...rule, firstRoundMinRR:0 }, { ...candidate([100, 100]), roundNo:1 })).toBeUndefined();
  for (const roundNo of [undefined, NaN, 0, -1, 1.5])
    expect(() => additionContinuationBlock(rule, { ...candidate([100, 105]), roundNo })).toThrow('策略加仓轮次');
  for (const firstRoundMinRR of [undefined, NaN, Infinity, -1])
    expect(() => validateAdditionContinuation({ ...rule, firstRoundMinRR })).toThrow('首轮');
  expect(() => validateAdditionContinuation({ ...defaultAdditionContinuation(), firstRoundMinRR:1.25 })).toThrow('v2');
});

it('preserves v1 identity and fingerprints both v2 cutoffs through export, copy and edit detection', () => {
  const old = freezeQualityPlan(group()), cfg = old.addition!.continuation!;
  expect(additionContinuationIdentity(cfg)).toEqual(['addition-continuation-v1', 36, true, 0, true, .25, 5]);
  expect(additionContinuationLabel(cfg)).toEqual('全部轮次与分支 · 36 个 5 分钟间隔（180 分钟） · 对数斜率 ≥ 0% / 5分钟 · 延续收益风险比 ≥ 0.25，单侧 5 基点');
  const g = group();
  g.addition!.continuation = split();
  const frozen = freezeQualityPlan(g);
  const library = saveQualityPlanTemplate(newQualityStudy(T), frozen, '分轮', T);
  const copy = qualityPlanFromTemplate(JSON.parse(JSON.stringify(library.planTemplates))[0], 'copy');
  expect(copy.addition).toEqual(frozen.addition);
  expect(planVersionChanges(copy)).toEqual([]);
  expect(qualityPlanDetailSheet([copy]).rows).toContainEqual([
    copy.label, '加仓', '趋势与性价比', expect.stringContaining('第 1 轮 ≥ 1.25，第 2 轮起 ≥ 0.25'),
    expect.stringContaining('addition-continuation-v2 · 参数 #'),
  ]);
  for (const continuation of [cfg, { ...split(), firstRoundMinRR: 1.2 }, { ...split(), minRR: .3 }]) {
    const changed = { ...frozen, addition: { ...frozen.addition!, continuation } };
    expect(additionIdentity(changed.addition)).not.toEqual(additionIdentity(frozen.addition));
    expect(qualityResultKey(sample, changed, 0)).not.toEqual(qualityResultKey(sample, frozen, 0));
    expect(planVersionChanges(changed).map(x => x.key).sort()).toEqual(continuation === cfg
      ? ['addition', 'addition-continuation'] : ['addition-continuation']);
    expect(() => saveQualityPlanTemplate(library, changed, '改动', T)).toThrow('版本');
  }
  expect(planVersionChanges(old)).toEqual([]);
});

it.each(['structure', 'attack'] as const)('retains round 1 on %s retries and after an ordinary veto across resume', async lane => {
  const g = group(), active = { source: 'custom' as const, stricterPct: 0, condition };
  const inactive = { ...active, condition: { ...condition, threshold: 10000 } };
  g.addition = { ...g.addition!, maxRounds: 1, rounds: [lane === 'structure' ? active : inactive],
    alternativeRounds: [lane === 'attack' ? active : inactive] };
  const path = market(.1), until = T + 6 * M;
  const original = await evaluateQualitySample(sample, freezeQualityPlan(g), 0, until, path, signal);
  expect(original.additionFills).toMatchObject([{ at: T + M, lane }]);
  g.addition.continuation = split();
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 't', name: '分轮', plan: freezeQualityPlan(g) };
  const before = await evaluateInstantMonitor(sample, monitor, T + 3 * M, path, signal);
  const resumed = await evaluateInstantMonitor(sample, monitor, until, path, signal, before);
  const whole = await evaluateInstantMonitor(sample, monitor, until, path, signal);
  expect(whole.additionFills ?? []).toHaveLength(0);
  expect(whole.additionVetoes).toMatchObject([T + M, T + 5 * M].map(at => ({
    at, round: 1, kind: 'continuation-reward-risk', reading: expect.stringContaining(' < 1.25，'),
  })));
  expect(resumed.additionVetoes).toEqual(whole.additionVetoes);
  expect(resumed.additionFills).toEqual(whole.additionFills);
});

it('uses round 2 on the alternate lane after an ATRP rejection consumed round 1 without a fill', async () => {
  const g = group(), active = { source: 'custom' as const, stricterPct: 0, condition };
  const inactive = { ...active, condition: { ...condition, threshold: 10000 } };
  const metric = makeQualityBuyFilter('atr-price-pct-v1:ATRP', '>', 0, true, [ATR_PRICE_PCT_DEF]);
  g.addition = { ...g.addition!, maxRounds: 2, atrRejectExit: 'atr-price-reject-exit-v1', continuation: split(),
    rounds: [{ ...active, entryVetoes: [{ kind: 'indicator', enabled: true,
      indicator: { ...metric, version: INDICATOR_ENTRY_VETO_VERSION, direction: '>=' } }] }, inactive],
    alternativeRounds: [inactive, active] };
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 't', name: '分轮', plan: freezeQualityPlan(g) };
  const path = market(.1), until = T + 6 * M;
  const before = await evaluateInstantMonitor(sample, monitor, T + 3 * M, path, signal);
  const resumed = await evaluateInstantMonitor(sample, monitor, until, path, signal, before);
  const whole = await evaluateInstantMonitor(sample, monitor, until, path, signal);
  expect(whole.atrRejectedAdditions).toMatchObject([{ at:T + M, quantity:0, notional:0 }]);
  expect(whole.additionVetoes).toMatchObject([{ at:T + M, round:1, kind:'indicator' }]);
  expect(whole.additionFills).toMatchObject([{ at:T + 5 * M, lane:'attack' }]);
  expect(resumed.additionFills).toEqual(whole.additionFills);
  expect(resumed.atrRejectedAdditions).toEqual(whole.atrRejectedAdditions);
});

it('uses 37 consecutive closed samples for 36 intervals even if a competing branch prefetched later candles', () => {
  const cfg = defaultAdditionContinuation();
  const path = candidate(Array.from({ length: 37 }, (_, i) => 100 + i / 10));
  expect(additionContinuationBlock(cfg, path)).toBeUndefined();
  path.series.push({ bar: { openTime: T, close: 1, high: 1 } });
  expect(additionContinuationBlock(cfg, path)).toBeUndefined();
  for (const i of [0, 12, 36]) {
    const copy = structuredClone(path);
    copy.series.splice(i, 1);
    expect(additionContinuationBlock(cfg, copy)?.kind).toBe('continuation-history');
  }
  expect(additionContinuationBlock({ ...cfg, slopeEnabled: false, rewardRiskEnabled: false }, candidate([]))).toBeUndefined();
});

it('respects strict thresholds, independent toggles, log slope and fees on both sides of reward and risk', () => {
  const cfg = { ...defaultAdditionContinuation(), bars: 1 };
  const path = candidate([100, 101]);
  expect(additionContinuationBlock({ ...cfg, feeBps: 0 }, path)).toBeUndefined();
  const rr = (1 - .0005 * (220 + 1)) / (4 + .0005 * (110 + 106));
  expect(additionContinuationBlock({ ...cfg, minRR: rr }, path)).toBeUndefined();
  expect(additionContinuationBlock(cfg, path)?.kind).toBe('continuation-reward-risk');
  expect(additionContinuationBlock({ ...cfg, minRR: rr + 1e-9 }, path)?.kind).toBe('continuation-reward-risk');
  expect(additionContinuationBlock({ ...cfg, rewardRiskEnabled: false }, path)).toBeUndefined();
  const bent = candidate([100, 130, 90, 102]);
  expect(additionContinuationBlock({ ...cfg, bars: 3 }, bent)?.kind).toBe('continuation-slope');
  expect(additionContinuationBlock({ ...cfg, bars: 3, slopeEnabled: false }, bent)).toBeUndefined();
  expect(additionContinuationBlock({ ...cfg, bars: 3, minSlope: -10 }, bent)).toBeUndefined();
});

it('validates the algorithm and numeric domains without altering old calculator rules', () => {
  const cfg = defaultAdditionContinuation();
  for (const change of [{ version: 'bad' }, { bars: 0 }, { bars: 1.2 }, { bars: 281 }, { feeBps: -1 },
    { feeBps: 10000 }, { minRR: -1 }, { minSlope: Infinity }, { slopeEnabled: 1 }, { rewardRiskEnabled: null }]) {
    expect(() => validateAdditionContinuation({ ...cfg, ...change } as typeof cfg)).toThrow();
  }
  expect(() => validateQualityAddition({ ...group().addition!, quantityMode: 'entry' })).toThrow('计算器');
  const old = group();
  delete old.addition!.continuation;
  expect(() => validateQualityAddition(old.addition)).not.toThrow();
  expect(JSON.stringify(additionIdentity(old.addition))).not.toContain('addition-continuation');
  expect(freezeQualityPlan(old).frozenVersions!.some(x => x.key === 'addition-continuation')).toBe(false);
});

it('freezes all settings and blocks old readers or changed parameters from silently accepting a plan', async () => {
  const original = group(), cfg = original.addition!.continuation!;
  const frozen = freezeQualityPlan(original);
  const reordered = JSON.parse(JSON.stringify(frozen));
  reordered.addition.continuation = Object.fromEntries(Object.entries(cfg).reverse());
  expect(planVersionChanges(reordered)).toEqual([]);
  const prior = group();
  delete prior.addition!.continuation;
  expect(comparePlanVersions(frozen.frozenVersions!, freezeQualityPlan(prior).frozenVersions!).map(x => x.key))
    .toEqual(expect.arrayContaining(['addition-continuation', 'addition']));
  for (const change of [{ bars: 24 }, { minSlope: .01 }, { minRR: .3 }, { feeBps: 7 }, { slopeEnabled: false },
    { rewardRiskEnabled: false }, { slopeEnabled: false, rewardRiskEnabled: false }]) {
    const altered = { ...frozen, addition: { ...frozen.addition!, continuation: { ...cfg, ...change } } };
    expect(additionIdentity(altered.addition)).not.toEqual(additionIdentity(original.addition));
    expect(planVersionChanges(altered).map(x => x.key)).toContain('addition-continuation');
    expect(instantMonitorTemplateIssue({ id: 'id', name: '改动', plan: altered })).toBeDefined();
    expect(() => saveQualityPlanTemplate(newQualityStudy(T), altered, '改动', T)).toThrow('版本');
  }
  await expect(evaluateInstantMonitor(sample, { version: INSTANT_TEMPLATE_MONITOR, templateId: 't', name: '旧版本',
    plan: { ...frozen, addition: prior.addition } }, T + M, market(.1), signal)).rejects.toThrow('无法核验');
});

it.each(['structure', 'attack'] as const)('runs both gates on the %s lane after save, copy, instant execution and resume', async lane => {
  const g = group(), active = { source: 'custom' as const, stricterPct: 0, condition };
  const inactive = { ...active, condition: { ...condition, threshold: 10000 } };
  g.addition = { ...g.addition!, maxRounds: 1, rounds: [lane === 'structure' ? active : inactive],
    alternativeRounds: [lane === 'attack' ? active : inactive] };
  const saved = saveQualityPlanTemplate(newQualityStudy(T), freezeQualityPlan(g), '长趋势', T);
  const original = JSON.stringify(saved.planTemplates);
  const template = JSON.parse(original)[0], plan = qualityPlanFromTemplate(template, 'copy');
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: template.id, name: template.name, plan };
  expect(instantMonitorTemplateIssue(template)).toBeUndefined();
  const until = T + 6 * M;
  const blocked = await evaluateInstantMonitor(sample, monitor, until, market(-.02), signal);
  expect(blocked.additionFills ?? []).toHaveLength(0);
  expect(blocked.additionVetoes?.[0]).toMatchObject({ at: T + M, round: 1, kind: 'continuation-slope' });
  const accepted = await evaluateInstantMonitor(sample, monitor, until, market(.1), signal);
  expect(accepted.additionFills).toMatchObject([{ at: T + M, lane }]);
  const path = market(.001, 5);
  const before = await evaluateInstantMonitor(sample, monitor, T + 3 * M, path, signal);
  expect(before.additionVetoes).toMatchObject([{ at: T + M, round: 1, kind: 'continuation-reward-risk' }]);
  const resumed = await evaluateInstantMonitor(sample, monitor, until, path, signal, before);
  const whole = await evaluateInstantMonitor(sample, monitor, until, path, signal);
  expect(whole.additionFills).toMatchObject([{ at: T + 5 * M, lane }]);
  expect(resumed.additionFills).toEqual(whole.additionFills);
  expect(resumed.additionVetoes).toEqual(whole.additionVetoes);
  expect(JSON.stringify(saved.planTemplates)).toEqual(original);
});

it('reads the full 281 closed 5m candles at entry even for a first-minute addition', async () => {
  const g = group(), data = market(.1), windows: [number, number][] = [];
  g.addition!.continuation!.bars = 280;
  const load: FishReconstructionLoader = async (...args) => {
    if (args[3].step === STEP) windows.push([args[1], args[2]]);
    return data(...args);
  };
  const result = await evaluateQualitySample(sample, freezeQualityPlan(g), 0, T + 2 * M, load, signal);
  expect(windows).toContainEqual([T - 281 * STEP, T]);
  expect(result.additionFills).toMatchObject([{ at: T + M }]);
});

it('rechecks the continuation rule on the second round even after switching lanes', async () => {
  const g = group(), active = { source: 'custom' as const, stricterPct: 0, condition };
  const inactive = { ...active, condition: { ...condition, threshold: 10000 } };
  g.addition = { ...g.addition!, maxRounds: 2, rounds: [active, inactive], alternativeRounds: [inactive, active] };
  const run = () => evaluateInstantMonitor(sample, { version: INSTANT_TEMPLATE_MONITOR, templateId: 't', name: '长趋势',
    plan: freezeQualityPlan(g) }, T + 6 * M, market(.1, -6), signal);
  const blocked = await run();
  expect(blocked.additionFills).toMatchObject([{ at: T + M, lane: 'structure' }]);
  expect(blocked.additionVetoes).toMatchObject([{ at: T + 5 * M, round: 2, kind: 'continuation-reward-risk' }]);
  g.addition.continuation!.rewardRiskEnabled = false;
  expect((await run()).additionFills).toMatchObject([{ at: T + M, lane: 'structure' }, { at: T + 5 * M, lane: 'attack' }]);
});

it('keeps the original ATRP rejection stage ahead of the new conditions, without buying', async () => {
  const g = group();
  const metric = makeQualityBuyFilter('atr-price-pct-v1:ATRP', '>', 0, true, [ATR_PRICE_PCT_DEF]);
  g.addition = { ...g.addition!, maxRounds: 1, atrRejectExit: 'atr-price-reject-exit-v1',
    entryVetoes: [{ kind: 'indicator', enabled: true, indicator: { ...metric, version: INDICATOR_ENTRY_VETO_VERSION, direction: '>=' } }] };
  const open = await evaluateQualitySample(sample, freezeQualityPlan(g), 0, T + 2 * M, market(-.02), signal);
  expect(open.atrRejectedAdditions).toMatchObject([{ at: T + M, quantity: 0, notional: 0 }]);
  expect(open.additionFills ?? []).toHaveLength(0);
  expect(open.additionVetoes?.map(v => v.kind)).toEqual(['indicator']);
});

it('keeps first-fill CBA veto armed on the alternate lane after a rejected round, including resume',async()=>{
  const g=group(),active={source:'custom' as const,stricterPct:0,condition};
  const inactive={...active,condition:{...condition,threshold:10000}};
  const metric=makeQualityBuyFilter('atr-price-pct-v1:ATRP','>',0,true,[ATR_PRICE_PCT_DEF]);
  g.addition={...g.addition!,maxRounds:2,atrRejectExit:'atr-price-reject-exit-v1',continuation:split(),
    rounds:[{...active,entryVetoes:[{kind:'indicator',enabled:true,indicator:{...metric,version:INDICATOR_ENTRY_VETO_VERSION,direction:'>='}}]},inactive],
    alternativeRounds:[inactive,{...active,entryVetoes:[{kind:'cba-weak',enabled:true,flowVersion:'cba-weak-first-fill-5m-v1'}]}]};
  const monitor={version:INSTANT_TEMPLATE_MONITOR,templateId:'t',name:'分轮',plan:freezeQualityPlan(g)};
  const base=market(.1);
  const path:FishReconstructionLoader=async(row,from,to,p,s)=>{
    const bars=await base(row,from,to,p,s);
    return p.def.id==='turing-flow-5m-v1'?bars.map(b=>{
      const price=b.openTime===T?80:100+Math.sin(b.openTime/STEP);
      return {...b,close:price,volume:1,quoteVolume:price,takerBuyQuoteVolume:price/2};
    }):bars;
  };
  const before=await evaluateInstantMonitor(sample,monitor,T+3*M,path,signal);
  for(const prior of [undefined,before]){
    const result=await evaluateInstantMonitor(sample,monitor,T+6*M,path,signal,prior);
    expect(result.atrRejectedAdditions).toMatchObject([{at:T+M,quantity:0}]);
    expect(result.additionVetoes?.some(v=>v.at===T+5*M&&v.round===2&&v.kind==='cba-weak')).toBe(true);
    expect(result.additionFills??[]).toEqual([]);
  }
});
