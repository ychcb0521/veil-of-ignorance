import { BACKGROUND_FEATURES, BACKGROUND_AUDIT_FIELDS } from './backgroundFeatures';
import {
  BACKGROUND_DEFAULTS, BACKGROUND_VERSION, validateBackgroundParams, evaluateBackground,
  type BackgroundParams, type BackgroundResult, type BackgroundBar, type BackgroundContext,
} from './backgroundRisk';
import type { FishSnapshot } from './algorithm';
import type { QualityFilterChoice } from './qualityFilters';

export interface BackgroundConfig {
  version: typeof BACKGROUND_VERSION;
  /** 空串表示使用当前信号的标的。 */
  symbol: string;
  peers: string[];
  stopAtr: number;
  params: BackgroundParams;
}
export function defaultBackgroundConfig(): BackgroundConfig {
  return {version: BACKGROUND_VERSION, symbol:'', peers:[], stopAtr:2, params:{...BACKGROUND_DEFAULTS}};
}
export function normalizeBackgroundConfig(config: BackgroundConfig): BackgroundConfig {
  if (config.version !== BACKGROUND_VERSION) throw Error('不支持的背景调查版本，请保留原方案。');
  if (!Number.isFinite(config.stopAtr) || config.stopAtr <= 0) throw Error('止损距离必须大于 0 ATR');
  const normalized = (raw:string) => {
    const symbol = raw.trim().toUpperCase();
    if (!/^[\p{L}\p{N}_-]{2,64}$/u.test(symbol)) throw Error('请填写完整合约代码，如 BTCUSDT');
    return symbol;
  };
  return {version:BACKGROUND_VERSION, symbol:config.symbol.trim() ? normalized(config.symbol) : '',
    peers:[...new Set(config.peers.filter(s=>s.trim()).map(normalized))].sort(), stopAtr:config.stopAtr,
    params:validateBackgroundParams(config.params)};
}
const PREFIX = '@' + BACKGROUND_VERSION;
export function backgroundDefinitionKey(config: BackgroundConfig) {
  return JSON.stringify([PREFIX,'1','0','5m',normalizeBackgroundConfig(config)]);
}
export function readBackgroundConfig(snapshot: Pick<FishSnapshot,'definitionKey'>): BackgroundConfig | undefined {
  const key = snapshot.definitionKey;
  if (!key?.startsWith('["@background-risk-')) return;
  const parts = JSON.parse(key);
  if (parts[0] !== PREFIX || parts[3] !== '5m' || parts[4]?.version !== BACKGROUND_VERSION)
    throw Error('无法执行该背景调查版本或周期');
  const config=parts[4];
  if (!config.params || Object.keys(BACKGROUND_DEFAULTS).some(field=>!(field in config.params)))
    throw Error('缺少已冻结的背景调查参数');
  return normalizeBackgroundConfig(config);
}

export const BACKGROUND_PARAMETERS = [
  ['atrPeriod','ATR 周期','基础'], ['baseWindow','本底窗口','插针'], ['pinThreshold','影线门槛（ATR）','插针'],
  ['minWickRatio','最小影线占比','插针'], ['halfLife','短核半衰期','插针'], ['slowHalfLife','长核半衰期','插针'],
  ['eta','目标分支比','插针'], ['etaMax','分支比上限','插针'], ['holdBars','持仓窗口','插针'],
  ['evtWindow','极值样本窗口','极值'], ['evtThreshold','超额起始分位','极值'], ['evtQuantile','目标置信水平','极值'],
  ['libraryBars','类比库长度','类比'], ['evalBars','前瞻评估窗口','类比'], ['embargoBars','邻居最小间隔','类比'],
  ['neighbors','最多邻居数','类比'], ['decayBars','权重半衰期','类比'], ['shrinkage','对角收缩系数','类比'],
  ['aciAlpha','初始失配率','类比'], ['aciStep','校准步长','类比'], ['tau','先验等效样本量','收缩'],
  ['stormProb','插针红线概率','裁决'], ['stormHtr','毒性红线倍数','裁决'], ['breachLimit','击穿率红线','裁决'],
  ['maeReject','回撤安全比红线','裁决'], ['whipsawLimit','扫损反转率红线','裁决'],
  ['evtReduce','极值安全比黄线','裁决'], ['tailLimit','尾指数黄线','裁决'], ['maeReduce','回撤安全比黄线','裁决'],
  ['pinReduce','插针黄线概率','裁决'], ['scalarMin','缩放下限','裁决'], ['scalarMax','缩放上限','裁决'],
] as const;
export const BAR_PARAMETERS = new Set<string>(['atrPeriod','baseWindow','halfLife','slowHalfLife','holdBars','evtWindow','libraryBars','evalBars','embargoBars','decayBars']);
export const PIN_RATIO_METRIC = 'bg_up_down_pin_ratio';
export const PIN_DIFFERENCE_METRIC = 'bg_up_down_pin_difference';
export const PIN_DIFFERENCE_CHOICE = 'sec_hawkes_pin_toxicity:'+PIN_DIFFERENCE_METRIC;
// Keep an intermediate minus sign editable; validation happens when the draft is saved.
export const pinThresholdDraft = (key:string,value:string) =>
  key===PIN_DIFFERENCE_CHOICE ? value.replace(/[−－]/g,'-') : value;
const pinWindowHelp = {
  bg_up_pin_count:'仅统计上插针。',
  bg_down_pin_count:'仅统计下插针。',
  bg_total_pin_count:'上针次数 + 下针次数，两侧同时达标计两次。',
  [PIN_DIFFERENCE_METRIC]:'上针次数 − 下针次数，可为负数或零。',
  [PIN_RATIO_METRIC]:'上针次数 ÷ 下针次数。',
} as const;
export const isFullWindowPinMetric=(metric:string):metric is keyof typeof pinWindowHelp =>
  Object.prototype.hasOwnProperty.call(pinWindowHelp,metric);
export const fullWindowPinHelp=(metric:string) =>
  isFullWindowPinMetric(metric) ? pinWindowHelp[metric] : undefined;
// Only seed newly selected conditions. Frozen rules retain their own values, including zero.
const pinThresholds: Record<keyof typeof pinWindowHelp,number> = {
  bg_up_pin_count:5, bg_down_pin_count:18, bg_total_pin_count:11,
  [PIN_DIFFERENCE_METRIC]:-4, [PIN_RATIO_METRIC]:0.55,
};
// The Occam preset only seeds newly selected capture conditions. Inspection retains its own defaults.
const occamBThresholds: typeof pinThresholds = {
  ...pinThresholds, bg_up_pin_count:8, bg_down_pin_count:16, bg_total_pin_count:19,
  [PIN_DIFFERENCE_METRIC]:-5,
};
export function pinInitialThreshold(key:string, preset:'inspection'|'occamB'='inspection') {
  const metric=key.split(':')[1];
  return isFullWindowPinChoice(key) && isFullWindowPinMetric(metric) ? String((preset==='occamB'?occamBThresholds:pinThresholds)[metric]) : '';
}
const fullWindowChoices=new Set(Object.keys(pinWindowHelp).map(metric=>'sec_hawkes_pin_toxicity:'+metric));
export const isFullWindowPinChoice=(key:string) => fullWindowChoices.has(key);
const pinKeys = {
  bg_up_pin_count:'fullUpPinCount', bg_down_pin_count:'fullDownPinCount', bg_total_pin_count:'fullTotalPinCount',
  [PIN_DIFFERENCE_METRIC]:'upDownPinDifference',
  [PIN_RATIO_METRIC]:'upDownPinRatio',
  bg_up_pin:'upPin', bg_up_event_count:'upEventCount', bg_up_htr:'upHtr', bg_up_probability_1h:'upProbability1h',
} as const;
const pinUnits:Record<keyof typeof pinKeys,string> = {
  bg_up_pin_count:'次',bg_down_pin_count:'次',bg_total_pin_count:'次',
  [PIN_DIFFERENCE_METRIC]:'次',[PIN_RATIO_METRIC]:'倍',bg_up_pin:'0/1',bg_up_event_count:'次',bg_up_htr:'倍',bg_up_probability_1h:'概率'};
const auditKeys = {
  ...pinKeys,
  bg_event_count:'eventCount', bg_mae_safety:'maeSafety', bg_hawkes_htr_slow:'htrSlow', bg_hawkes_pin_prob_hold:'pinProbHold',
  bg_evt_wick_var:'wickVar', bg_evt_wick_es:'wickES', bg_analog_mae:'mae', bg_analog_breach:'breach',
  bg_analog_whipsaw:'whipsaw', bg_evt_wick_var_post:'wickVarPost', bg_evt_valid:'evtValid',
  bg_hawkes_expected:'expectedPins', bg_atr:'atr', bg_atr_long:'atrLong', bg_wick_strength:'wick', bg_wick_ratio:'wickRatio',
} as const;
export const BACKGROUND_METRICS = [
  ...BACKGROUND_FEATURES,
  ...Object.entries(auditKeys).map(([key,field])=>({key,label:BACKGROUND_AUDIT_FIELDS[field],unit:pinUnits[key as keyof typeof pinKeys]??''})),
  {key:'bg_decision',label:'综合裁决（通过 0、降仓建议 1、否决 2）',unit:''},
];
export function backgroundMetricValue(result: BackgroundResult, key: string): number | null {
  if (key === 'bg_decision') return {PASS:0,REDUCE:1,REJECT:2}[result.decision];
  const value = Object.prototype.hasOwnProperty.call(auditKeys,key)
    ? result.audit[auditKeys[key as keyof typeof auditKeys]]
    : result.features[key as keyof typeof result.features];
  return typeof value === 'boolean' ? Number(value) : typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const weights = ['bg_eb_shrinkage_weight','bg_analog_mae_aci_post','bg_analog_breach_prob_post','bg_analog_whipsaw_prob_post','bg_evt_wick_var_post','bg_mae_safety'];
function method(id:string, name:string, groups:string[], metrics:string[]) {
  const paramsSchema = BACKGROUND_PARAMETERS.filter(([, ,group])=>group==='基础'||groups.includes(group))
    .map(([key,label,group])=>({key,label,group,defaultValue:BACKGROUND_DEFAULTS[key],bars:BAR_PARAMETERS.has(key)}));
  return {id,name,category:'纵向背景调查 · 5m',paramsSchema,metrics,
    execute(bars:readonly BackgroundBar[], context:BackgroundContext, params?:Partial<BackgroundParams>) {
      const result = evaluateBackground(bars, context, params);
      return {result, values:Object.fromEntries(metrics.map(key=>[key,backgroundMetricValue(result,key)]))};
    }};
}
export const BACKGROUND_ALGORITHMS = [
  method('sec_hawkes_pin_toxicity','霍克斯插针毒性排查（5m 纵向）',['插针'],
    ['bg_hawkes_htr','bg_event_count','bg_hawkes_lambda','bg_hawkes_pin_prob_1h','bg_hawkes_htr_slow','bg_hawkes_pin_prob_hold','bg_hawkes_expected','bg_wick_strength','bg_wick_ratio','bg_atr','bg_atr_long',...Object.keys(pinKeys)]),
  method('sec_evt_tail_fingerprint','EVT 极值尾险指纹排查（5m 纵向）',['极值'],
    ['bg_evt_tail_xi','bg_evt_wick_var99','bg_evt_wick_es99','bg_evt_safety_ratio','bg_evt_wick_var','bg_evt_wick_es','bg_evt_valid']),
  method('sec_analog_mae_forecast','马氏距离历史类比与条件 MAE 排查（5m 纵向）',['插针','类比'],
    ['bg_analog_mae','bg_analog_mae_q75','bg_analog_mfe_q50','bg_analog_breach','bg_analog_whipsaw','bg_analog_ess','bg_analog_min_mdist','bg_analog_is_novel','bg_aci_alpha']),
  method('sec_eb_shrinkage','经验贝叶斯分层收缩（5m 纵向）',['插针','极值','类比','收缩'],weights),
  method('sec_eb_hybrid_inspector','【推荐】纵向背景 + 横截面经验贝叶斯综合安检（全套融合）',['插针','极值','类比','收缩','裁决'],
    ['bg_decision','bg_inspector_risk_scalar',...weights]),
];
export const backgroundChoices:QualityFilterChoice[] = BACKGROUND_ALGORITHMS.flatMap(method=>method.metrics.map(metric=>{
  const field=BACKGROUND_METRICS.find(f=>f.key===metric)!;
  return {key:method.id+':'+metric,featureId:method.id,metric,label:field.label,group:method.name};
}));
const belowChoices = new Set(backgroundChoices.filter(c=>c.metric!=='bg_down_pin_count' && Object.prototype.hasOwnProperty.call(pinKeys,c.metric)).map(c=>c.key));
export const defaultsToPinBelow=(key:string)=>belowChoices.has(key);
export function backgroundSnapshot(choice:QualityFilterChoice,config:BackgroundConfig,threshold:number,direction:'>'|'<'):FishSnapshot {
  return {featureId:choice.featureId,featureName:choice.group,featureShort:choice.group,statistic:choice.metric,
    definitionKey:backgroundDefinitionKey(config),interval:'5m',scale:1,unit:BACKGROUND_METRICS.find(f=>f.key===choice.metric)?.unit,
    threshold,direction,cutoffMs:0,average:0,cbi2:0,startAverage:0,previousAverage:0};
}

export const backgroundWarmBars = (p: BackgroundParams) =>
  Math.max(p.libraryBars, p.baseWindow, p.evtWindow) + Math.max(p.atrPeriod, 288);
