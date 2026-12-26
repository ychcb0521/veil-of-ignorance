import {adxEvidence} from './adxEvidence';
import { makeStrengthDefinition, strengthLabel, readStrength, isStrength, type StrengthSettings } from './strengthDefinition';
import { backgroundDefinitionKey, readBackgroundConfig, type BackgroundConfig } from './backgroundRegistry';
import { usesHourlyCda } from '@/lib/cdaPeriods';
import { VOLUME_ADX, isSmoothAdx } from '../volumeAdx';
import { sixBlockOutput, ADX_DEF, SIGNED_ADX_ATR_DEF, SIGNED_ADX_DEF, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_ADX_DEF, ATR_PRICE_PCT_DEF, compileFeatureFormula, definitionKey, intervalOf, type CompiledFeature, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import { RESEARCH_INTERVALS } from '@/lib/deepRsa/marketData';
import type { ResearchInterval } from '@/lib/deepRsa/marketData';
import { shortFishHash, type FishSnapshot } from './algorithm';
import { qualityDefinition, qualityMetricPlan, type QualityBuyFilter } from './quality';

export const ADDITION_INDICATOR_TIME_VERSION = 'addition-indicator-time-v1';
export const INDICATOR_PERIOD_VERSION = 'indicator-period-v1';
export const INDICATOR_FORMULA_TIME_VERSION = 'indicator-formula-time-v1';
const TIME_FIELD = 'addition-time=';
const BASE_FIELD = 'addition-base=';
const BASE_LABEL_FIELD = 'addition-label=';
const BASE_INTERVAL_FIELD = 'base-interval=';
type TimeField = 'window' | 'avgh' | 'hl';
export type StrengthDraft = Omit<StrengthSettings,'hours'|'compareHours'> & {
  hours:string; compareHours:string; sourceTime?:AdditionMetricTime;
};
export type AdditionMetricTime = Partial<Record<TimeField, string>> & { strength?: StrengthDraft; background?: BackgroundConfig; interval?: ResearchInterval; atrBars?: string; adxBars?: string; returnWeight?: string; volumeWeight?: string; ratioFloor?:string; memoryBars?:string; smoothBars?: string };
const atrPriceCall = /^(\s*ATRP\s*=\s*atr\(\s*H\s*,\s*L\s*,\s*C\s*,\s*)(\d+)(?=\s*\))/m;

const effCall = /^(\s*VOLUME_(?:EFFICIENCY|ABUNDANCE|MEMORY)\s*=\s*volume_(?:efficiency|abundance|memory)\(\s*H\s*,\s*L\s*,\s*C\s*,\s*BASE_VOLUME\s*,\s*)(\d+)\s*,\s*(\d+)\s*,\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*,\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*,\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*,\s*(\d+))?(?=\s*\))/m;
const twoReturnCall = /^(\s*TWO_ADX_RETURN\s*=\s*two_adx_return\(\s*H\s*,\s*L\s*,\s*C\s*,\s*BASE_VOLUME\s*,\s*)(\d+)\s*,\s*(\d+)\s*,\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*,\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?=\s*\))/m;
const momentumCall = /^(\s*MOMENTUM_[A-Z]+\s*=\s*momentum_adx\(\s*H\s*,\s*L\s*,\s*C\s*,\s*BASE_VOLUME\s*,\s*)(\d+)\s*,\s*(\d+)(?=\s*,)/m;
const twoAdxCall = /^(\s*DIRECTIONAL_TWO_ADX\s*=\s*directional_two_adx\(\s*H\s*,\s*L\s*,\s*C\s*,\s*BASE_VOLUME\s*,\s*)(\d+)\s*,\s*(\d+)(?=\s*\))/m;
const vadxCall = /^(\s*PRICE_VADX\s*=\s*price_vadx\(\s*C\s*,\s*BASE_VOLUME\s*,\s*)(\d+)\s*,\s*(\d+)(?=\s*\))/m;
const smoothCall = /^(\s*DIRECTIONAL_ADX_ATR_VD(?:_A)?_SMOOTH\s*=\s*smooth_volume_adx3?\(\s*H\s*,\s*L\s*,\s*C\s*,\s*Q\s*,\s*(?:B\s*,\s*)?)(\d+)(?:\s*,\s*(\d+))?(?=\s*\))/m;
const adxCall = /^(\s*ADX\s*=\s*adx\(\s*H\s*,\s*L\s*,\s*C\s*,\s*)(\d+)(?=\s*\))/m;
const directionalAdxAtrCall = /^(\s*DIRECTIONAL_ADX_ATR\s*=\s*signed_adx_atr\(\s*H\s*,\s*L\s*,\s*C\s*,\s*)(\d+)(?=\s*\))/m;
const directionalAdxCall = /^(\s*DIRECTIONAL_ADX\s*=\s*signed_adx\(\s*H\s*,\s*L\s*,\s*C\s*,\s*)(\d+)(?=\s*,\s*0\s*\))/m;
const signedAdxCall = /^(\s*ADX_SIGNED_RETURN\s*=\s*signed_adx\(\s*H\s*,\s*L\s*,\s*C\s*,\s*)(\d+)(\s*,\s*)((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?=\s*\))/m;
const signedAdxAtrReturnCall = /^(\s*ADX_SIGNED_RETURN_ATR\s*=\s*signed_adx_atr_return\(\s*H\s*,\s*L\s*,\s*C\s*,\s*)(\d+)(\s*,\s*)((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?=\s*\))/m;
export function metricBarPeriod(def: DeepDigFeatureDef) {
  const spec = def.id === ADX_DEF.id ? { name:'ADX', key:'adxBars' as const, call:adxCall }
    : /^(six24-v1--)?volume-(efficiency|abundance|memory)-v1$/.test(def.id) ? {name:def.short,key:'adxBars' as const,call:effCall}
    : /^(six24-v1--)?momentum-adx-/.test(def.id) ? {name:def.short,key:'adxBars' as const,call:momentumCall}
    : def.id==='two-adx-return-v1'||def.id==='six24-v1--two-adx-return-v1' ? {name:def.short,key:'adxBars' as const,call:twoReturnCall}
    : def.id==='directional-two-adx-v1'||def.id==='six24-v1--directional-two-adx-v1' ? {name:def.short,key:'adxBars' as const,call:twoAdxCall}
    : def.id==='price-vadx-v1'||def.id==='six24-v1--price-vadx-v1' ? {name:def.short,key:'adxBars' as const,call:vadxCall}
    : VOLUME_ADX.some(s=>isSmoothAdx(s.core)&&(def.id===s.id||def.id==='six24-v1--'+s.id)) ? { name:def.short, key:'adxBars' as const, call:smoothCall }
    : VOLUME_ADX.some(s=>s.id===def.id) ? { name:def.short, key:'adxBars' as const, call:directionalAdxAtrCall }
    : def.id === DIRECTIONAL_ADX_ATR_DEF.id ? { name:DIRECTIONAL_ADX_ATR_DEF.short, key:'adxBars' as const, call:directionalAdxAtrCall }
    : def.id === DIRECTIONAL_ADX_DEF.id ? { name:'带方向的 ADX', key:'adxBars' as const, call:directionalAdxCall }
    : def.id === SIGNED_ADX_ATR_DEF.id ? { name:SIGNED_ADX_ATR_DEF.short, key:'adxBars' as const, call:signedAdxAtrReturnCall }
    : def.id === SIGNED_ADX_DEF.id ? { name:'ADX-自制', key:'adxBars' as const, call:signedAdxCall }
    : def.id === ATR_PRICE_PCT_DEF.id ? { name:'ATR', key:'atrBars' as const, call:atrPriceCall } : undefined;
  const match = spec?.call.exec(def.formula);
  const smooth=spec?.call===effCall || spec?.call===momentumCall || spec?.call===smoothCall || spec?.call===vadxCall || spec?.call===twoAdxCall || spec?.call===twoReturnCall;
  return spec && match ? {...spec, memoryBars:spec.call===effCall&&match[7]?Number(match[7]):undefined, ratioFloor:spec.call===effCall?Number(match[6]):undefined, volumeWeight:spec.call===twoReturnCall||spec.call===effCall?Number(match[5]):undefined, bars:Number(match[2]), smooth, smoothBars:smooth && match[3] ? Number(match[3]):undefined, returnWeight:match[4] === undefined ? undefined : Number(match[4])} : undefined;
}
type Expression = CompiledFeature['program']['statements'][number]['expr'];

function timedDefinitionFields(snapshot: FishSnapshot): string[] {
  if (!snapshot.definitionKey?.includes(ADDITION_INDICATOR_TIME_VERSION)) return [];
  try {
    const parts: unknown = JSON.parse(snapshot.definitionKey);
    return Array.isArray(parts) ? parts.slice(4).filter((value): value is string => typeof value === 'string') : [];
  } catch { return []; }
}
export const hasAdditionMetricTime = (snapshot: FishSnapshot) => timedDefinitionFields(snapshot).includes(ADDITION_INDICATOR_TIME_VERSION);
export const hasMetricPeriodOverride = (snapshot: FishSnapshot) => timedDefinitionFields(snapshot).includes(INDICATOR_PERIOD_VERSION);
export const hasMetricFormulaTimeOverride = (snapshot: FishSnapshot) => timedDefinitionFields(snapshot).includes(INDICATOR_FORMULA_TIME_VERSION);

export function additionMetricBaseDefinition(snapshot: FishSnapshot) {
  const fields = timedDefinitionFields(snapshot);
  const saved = fields.find(value => value.startsWith(BASE_FIELD));
  const interval = fields.find(value => value.startsWith(BASE_INTERVAL_FIELD))?.slice(BASE_INTERVAL_FIELD.length) as ResearchInterval | undefined;
  return qualityDefinition(saved ? { ...snapshot, definitionKey: saved.slice(BASE_FIELD.length), interval: interval ?? snapshot.interval } : snapshot);
}

export function additionMetricTime(snapshot: FishSnapshot): AdditionMetricTime {
  const background = readBackgroundConfig(snapshot);
  if (background) return {background};
  const encoded = timedDefinitionFields(snapshot).find(value => value.startsWith(TIME_FIELD));
  try { return encoded ? JSON.parse(encoded.slice(TIME_FIELD.length)) : {}; }
  catch { return {}; }
}

function averageSeries(metric: string, names: ReadonlySet<string>) {
  const weighted = metric.endsWith('_2');
  const core = metric.startsWith('avg_') ? metric.slice(4, weighted ? -2 : undefined) : '';
  return core && names.has(core) ? { core, weighted } : undefined;
}

function expressionInputs(expr: Expression, inputs: Set<string>): void {
  if (expr.k === 'var') inputs.add(expr.name);
  if (expr.k === 'un' || expr.k === 'bin') expressionInputs(expr.a, inputs);
  if (expr.k === 'bin') expressionInputs(expr.b, inputs);
  if (expr.k === 'call') for (const arg of expr.args) expressionInputs(arg, inputs);
}

export function additionMetricTimeFields(formula: string, metric: string): TimeField[] {
  const { statements } = compileFeatureFormula(formula).program;
  const selected = metric === '结果' ? statements.at(-1)?.name ?? metric : metric;
  const average = averageSeries(selected, new Set(statements.flatMap(s => s.name ? [s.name] : [])));
  const inputs = new Set([average?.core ?? selected]);
  for (let i = statements.length - 1; i >= 0; i--) {
    const statement = statements[i];
    if ((statement.name && inputs.delete(statement.name)) || (selected === '结果' && i === statements.length - 1)) {
      expressionInputs(statement.expr, inputs);
    }
  }
  return [
    ...(average ? ['window' as const] : []),
    ...(inputs.has('avgh') || inputs.has('平均时长') ? ['avgh' as const] : []),
    ...(inputs.has('hl') || inputs.has('半衰期') ? ['hl' as const] : []),
  ];
}

export function metricIntervalOptions(definition: DeepDigFeatureDef) {
  if(adxEvidence.some(x=>x.id===definition.id))return [intervalOf(definition)];
  if (usesHourlyCda(definition)) return ['1h' as const];
  const compiled = compileFeatureFormula(definition.formula);
  if (compiled.usesDbl5 || compiled.usesSbs5m) return ['5m' as const];
  const six=definition.sixSourceId || definition.id.startsWith('six24-v1--') || sixBlockOutput.test(definition.formula);
  const intervals = RESEARCH_INTERVALS.filter(interval => (!six||['1m','3m','5m','15m'].includes(interval)) && intervalOf({ ...definition, interval }) === interval);
  return intervals.length ? intervals : [intervalOf(definition)];
}

export function withFishDefinitionTime(definition: DeepDigFeatureDef, metric: string, time?: AdditionMetricTime): DeepDigFeatureDef {
  if (!time || !Object.keys(time).length) return definition;
  const { snapshot } = withMetricSnapshotTime({ label:definition.short, metric,
    snapshot:{ featureId:definition.id, definitionKey:definitionKey(definition), interval:intervalOf(definition),
      statistic:metric, threshold:0, cutoffMs:0, average:0, cbi2:0, startAverage:0, previousAverage:0 },
  },time);
  const { formula, interval, avgHours, halfLifeHours } = qualityDefinition(snapshot);
  return { ...definition, formula, interval, avgHours, halfLifeHours };
}

export function withMetricSnapshotTime<T extends Pick<QualityBuyFilter, 'label' | 'metric' | 'snapshot'>>(
  metric: T, time: AdditionMetricTime | undefined,
): T {
  if (time === undefined) return metric;
  const { label, snapshot } = withAdditionMetricTime({
    ...metric, id: '', enabled: true, direction: metric.snapshot.direction ?? '>', threshold: metric.snapshot.threshold,
  }, time);
  return snapshot === metric.snapshot ? metric : { ...metric, label, snapshot };
}

/** A local parameter choice freezes a new executable formula on this condition only. */
export function withAdditionMetricTime(base: QualityBuyFilter, time: AdditionMetricTime = {}): QualityBuyFilter {
  const snapshot = base.snapshot;
  const originalTime = additionMetricTime(snapshot);
  if (isStrength(snapshot.featureId)) {
    const draft = time.strength;
    if (!draft && !originalTime.strength) return base;
    const def = additionMetricBaseDefinition(snapshot);
    const initial = readStrength(def)!;
    const config = draft ? {
      source:withFishDefinitionTime(draft.source,draft.metric,draft.sourceTime),
      metric:draft.metric,hours:Number(draft.hours),compareHours:draft.ranking&&!draft.ranking.change.enabled?6:Number(draft.compareHours),mode:draft.mode,
      ...(draft.market?{market:draft.market}:{}),
      ...(draft.ranking?{ranking:draft.ranking}:{}),
    } : initial;
    const next = makeStrengthDefinition(config);
    if(next.id!==snapshot.featureId)throw Error('大盘指标与已选算法不一致');
    const originalKey = timedDefinitionFields(snapshot).find(v=>v.startsWith(BASE_FIELD))?.slice(BASE_FIELD.length) ?? snapshot.definitionKey!;
    const label = timedDefinitionFields(snapshot).find(v=>v.startsWith(BASE_LABEL_FIELD))?.slice(BASE_LABEL_FIELD.length) ?? base.label;
    const suffix = ' · '+strengthLabel(initial,base.metric);
    const prefix = label.endsWith(suffix) ? label.slice(0,-suffix.length) : label;
    const parts = JSON.parse(definitionKey(next));
    if (draft) parts.push(ADDITION_INDICATOR_TIME_VERSION, TIME_FIELD + JSON.stringify({strength:draft}),
      BASE_FIELD + originalKey, BASE_INTERVAL_FIELD + intervalOf(def), BASE_LABEL_FIELD + label);
    const key = draft ? JSON.stringify(parts) : originalKey;
    if (key === snapshot.definitionKey) return base;
    const id = 'buy-'+shortFishHash(JSON.stringify([snapshot.featureId+':'+base.metric,base.direction,base.threshold,key]));
    return {...base,id,label:draft ? prefix+' · '+strengthLabel(config,base.metric) : label,
      snapshot:{...snapshot,definitionKey:key,interval:intervalOf(next)}};
  }
  if (originalTime.background) {
    if (time.interval && time.interval!=='5m') throw Error('背景调查只支持 5 分钟 K 线');
    const definitionKey = backgroundDefinitionKey(time.background ?? originalTime.background);
    if (definitionKey===snapshot.definitionKey) return base;
    const id = 'buy-'+shortFishHash(JSON.stringify([snapshot.featureId+':'+base.metric,base.direction,base.threshold,definitionKey]));
    return {...base,id,snapshot:{...snapshot,definitionKey}};
  }
  if ((['interval','window','avgh','hl','atrBars','adxBars','returnWeight','volumeWeight','ratioFloor','memoryBars','smoothBars'] as const).every(field => time[field] === originalTime[field])) return base;
  const key = JSON.parse(snapshot.definitionKey!) as unknown[];
  // The original key lets future edits start from the same frozen account formula.
  const original = key.slice(4).find((item): item is string => typeof item === 'string' && item.startsWith(BASE_FIELD));
  const baseKey = original ? original.slice(BASE_FIELD.length) : snapshot.definitionKey!;
  const savedLabel = key.slice(4).find((item): item is string => typeof item === 'string' && item.startsWith(BASE_LABEL_FIELD));
  const baseLabel = savedLabel?.slice(BASE_LABEL_FIELD.length) ?? base.label;
  const definition = additionMetricBaseDefinition(snapshot);
  const baseInterval = definition.interval!;
  const interval = time.interval ?? baseInterval;
  if (time.interval && !metricIntervalOptions(definition).includes(time.interval)) throw Error('所选 K 线周期不适用于此指标');
  const periodChanged = interval !== baseInterval;
  const parts = JSON.parse(baseKey) as [string, ...unknown[]];
  const fields = additionMetricTimeFields(parts[0], base.metric);
  const labels: Record<TimeField, string> = {window:'均值窗口', avgh:'公式回看', hl:'半衰期'};
  const selected = fields.flatMap(field => {
    const raw = time[field]?.trim();
    if (!raw) return [];
    const hours = Number(raw);
    if (!Number.isFinite(hours) || hours <= 0) throw Error(`${labels[field]}须为大于 0 的有限小时数`);
    return [[field, hours] as const];
  });
  const barPeriod = metricBarPeriod(definition);
  const originalBars = barPeriod?.bars;
  const bars = barPeriod && time[barPeriod.key]?.trim() ? Number(time[barPeriod.key]) : originalBars;
  const barsChanged = bars !== undefined && bars !== originalBars;
  const originalVolumeWeight=barPeriod?.volumeWeight;
  const volumeWeight=originalVolumeWeight!==undefined && time.volumeWeight?.trim()?Number(time.volumeWeight):originalVolumeWeight;
  const volumeChanged=volumeWeight!==originalVolumeWeight;
  if(volumeChanged && (!Number.isFinite(volumeWeight)||volumeWeight<0)) throw Error('成交量权重须为非负有限数');
  const originalWeight = barPeriod?.returnWeight;
  const weight = originalWeight !== undefined && time.returnWeight?.trim() ? Number(time.returnWeight) : originalWeight;
  const weightChanged = weight !== originalWeight;
  if (weightChanged && (!Number.isFinite(weight) || weight < 0)) throw Error('涨跌幅权重须为非负有限数');
  const floor=barPeriod?.ratioFloor!==undefined && time.ratioFloor?.trim()?Number(time.ratioFloor):barPeriod?.ratioFloor;
  const memory=barPeriod?.memoryBars!==undefined && time.memoryBars?.trim()?Number(time.memoryBars):barPeriod?.memoryBars;
  const memoryChanged=memory!==barPeriod?.memoryBars;
  if(memory!==undefined&&(!Number.isSafeInteger(memory)||memory<1))throw Error('记忆周期须为正整数');
  const floorChanged=floor!==barPeriod?.ratioFloor;
  if (floor!==undefined && ![floor,weight,volumeWeight].every(x=>x!==undefined&&Number.isFinite(x)&&x>0)) throw Error('量价指标的两项权重和最小分母须大于零');
  const smoothBars=barPeriod?.smooth && time.smoothBars?.trim()?Number(time.smoothBars):barPeriod?.smoothBars;
  const smoothChanged=smoothBars!==barPeriod?.smoothBars;
  if (smoothChanged && (!Number.isSafeInteger(smoothBars) || smoothBars<1)) throw Error('平滑根数须为正整数');
  if ((barsChanged || weightChanged || volumeChanged || floorChanged || memoryChanged || smoothChanged) && barPeriod) {
    if (!Number.isSafeInteger(bars) || bars < 1) throw Error(barPeriod.name + ' 周期须为正整数根 K 线');
    parts[0] = parts[0].replace(barPeriod.call, (_, prefix: string, _period: string, separator: string) =>
      floor!==undefined ? prefix+[bars,smoothBars,weight,volumeWeight,floor,...(memory===undefined?[]:[memory])].join(', ') :
      originalVolumeWeight!==undefined ? prefix + [bars,smoothBars,weight,volumeWeight].join(', ') :
      prefix + bars + (smoothBars===undefined?'':', '+smoothBars) + (originalWeight === undefined ? '' : separator + weight));
  }
  const configured = periodChanged || barsChanged || weightChanged || volumeChanged || floorChanged || memoryChanged || smoothChanged || selected.length > 0;
  if (configured) {
    const statements = compileFeatureFormula(parts[0]).program.statements;
    const names = new Set(statements.flatMap(s => s.name ? [s.name] : []));
    const metric = base.metric === '结果' ? statements.at(-1)?.name ?? base.metric : base.metric;
    if (barsChanged || weightChanged || volumeChanged || floorChanged || memoryChanged || smoothChanged || selected.length && (base.metric === '结果' || averageSeries(metric,names) && selected.some(([field])=>field!=='window'))) {
      parts.push(INDICATOR_FORMULA_TIME_VERSION);
    }
    for (const [field, hours] of selected) {
      if (field === 'window') {
        const { core, weighted } = averageSeries(metric, names)!;
        // Keep the selected series name for result evidence and the existing rule readers.
        if (weighted) {
          let block = '_addition_mean';
          while (names.has(block)) block += '_';
          const quarter = hours / 4;
          parts[0] += `\n${block} = avg(${core}, ${quarter})\n${metric} = (4 * ${block} + 3 * ago(${block}, ${quarter}) + 2 * ago(${block}, ${hours / 2}) + ago(${block}, ${hours * 0.75})) / 10`;
        } else parts[0] += `\n${metric} = avg(${core}, ${hours})`;
      } else {
        const parameter = field + '=';
        const i = parts.findIndex((value, index) => index >= 4 && typeof value === 'string' && value.startsWith(parameter));
        if (i >= 0) parts[i] = parameter + hours;
        else parts.push(parameter + hours);
      }
    }
    const timeRecord: AdditionMetricTime = Object.fromEntries(selected.map(([field,hours]) => [field, String(hours)]));
    if (barsChanged && barPeriod) timeRecord[barPeriod.key] = String(bars);
    if (smoothChanged) timeRecord.smoothBars = String(smoothBars);
    if(memoryChanged) timeRecord.memoryBars=String(memory);
    if (floorChanged) timeRecord.ratioFloor=String(floor);
    if (volumeChanged) timeRecord.volumeWeight=String(volumeWeight);
    if (weightChanged) timeRecord.returnWeight = String(weight);
    if (periodChanged) {
      const index = parts.findIndex((value, i) => i >= 4 && typeof value === 'string' && /^\d+[mhdwM]$/.test(value));
      if (index !== -1) parts.splice(index, 1);
      if (interval !== '5m') parts.splice(4, 0, interval);
      timeRecord.interval = interval;
      parts.push(INDICATOR_PERIOD_VERSION, BASE_INTERVAL_FIELD + baseInterval);
    }
    parts.push(ADDITION_INDICATOR_TIME_VERSION, TIME_FIELD + JSON.stringify(timeRecord), BASE_FIELD + baseKey, BASE_LABEL_FIELD + baseLabel);
  }
  const finalKey = configured ? JSON.stringify(parts) : baseKey;
  const label = [baseLabel, ...(periodChanged ? [interval] : []), ...(barsChanged ? [`${barPeriod?.name} ${bars} 根`] : []), ...(smoothChanged ? ['平滑 '+smoothBars+' 根'] : []), ...(memoryChanged?['记忆 '+memory+' 根']:[]), ...(floorChanged?['最小分母 '+floor]:[]), ...(volumeChanged ? [(floor!==undefined?'负量权重 ':'成交量权重 ')+volumeWeight] : []), ...(weightChanged ? [(floor!==undefined?'正量权重 ':'涨跌幅权重 ')+weight] : []), ...selected.map(([field,hours]) => `${labels[field]} ${hours} 小时`)].join(' · ');
  const next = { ...snapshot, definitionKey:finalKey, ...(periodChanged || originalTime.interval ? { interval } : {}) };
  if (configured) qualityMetricPlan(next, base.metric);
  const choice = snapshot.featureId + ':' + base.metric;
  const id = 'buy-' + shortFishHash(JSON.stringify([choice, base.direction, base.threshold, ...(configured ? [finalKey] : [])]));
  return { ...base, id, label, snapshot: next };
}
