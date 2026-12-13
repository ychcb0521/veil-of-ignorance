import type { BackgroundAudit, BackgroundFeatures, BackgroundResult } from './backgroundRisk';

export type BackgroundKey = keyof BackgroundFeatures;
type Update = '热路径 · 5 分钟' | '冷路径 · 1 小时' | '异步校准';
const hot = '热路径 · 5 分钟', cold = '冷路径 · 1 小时';
const positive = '≥ 0', probability = '[0, 1]';

function field<K extends BackgroundKey>(key: K, label: string, unit: string, range: string, update: Update = hot) {
  return { id:key, key, label, name:label, short:label, unit, scale:1, range, update, interval:'5m', builtin:true,
    native:'closed-background-5m', type: key === 'bg_analog_is_novel' ? 'boolean' : 'float' } as const;
}

/** 运行时字段保留布尔值及缺失值，展示和导出均直接读取同一收盘快照。 */
export const BACKGROUND_FEATURES = [
  field('bg_hawkes_lambda','下一根条件插针强度','次/根',positive),
  field('bg_hawkes_htr','霍克斯相对毒性','倍',positive),
  field('bg_hawkes_pin_prob_1h','未来 1 小时插针概率','概率',probability),
  field('bg_evt_tail_xi','EVT 尾指数 ξ','无量纲','[−0.5, 0.85]',cold),
  field('bg_evt_wick_var99','极值插针 VaR99','ATR',positive,cold),
  field('bg_evt_wick_es99','极值插针 ES99','ATR',positive,cold),
  field('bg_evt_safety_ratio','止损与极值插针安全比','倍',positive),
  field('bg_analog_ess','历史类比有效样本量','个',positive),
  field('bg_analog_min_mdist','最近邻马氏距离','无量纲',positive),
  field('bg_analog_is_novel','未知孤立状态','布尔','是 / 否'),
  field('bg_analog_mae_q75','条件回撤 75% 分位','ATR',positive),
  field('bg_analog_mae_aci_post','自适应后验回撤边界','ATR',positive),
  field('bg_analog_mfe_q50','条件盈利中位数','ATR',positive),
  field('bg_analog_breach_prob_post','后验止损击穿率','概率',probability),
  field('bg_analog_whipsaw_prob_post','后验扫损反转率','概率',probability),
  field('bg_eb_shrinkage_weight','贝叶斯个体权重','权重','[0, 1)'),
  field('bg_aci_alpha','自适应失配率 α','概率','[0.02, 0.40]','异步校准'),
  field('bg_inspector_risk_scalar','安检建议仓位缩放系数','倍',probability),
] as const;

export type BackgroundField = typeof BACKGROUND_FEATURES[number];

export const BACKGROUND_AUDIT_FIELDS = {
  asOf:'评估收盘时间', atr:'短周期 ATR', atrLong:'24 小时 ATR', stopAtr:'止损距离（ATR）', maeSafety:'条件回撤安全比',
  evtValid:'EVT 样本有效', eventCount:'本底窗口插针次数', eta:'分支比 η', lambdaSlow:'长核条件强度', htrSlow:'长核相对毒性',
  pinProbHold:'持仓窗口插针概率', wickVar:'指定分位影线 VaR', wickES:'指定分位影线 ES',
  mae:'个体自适应回撤分位', breach:'个体止损击穿率', whipsaw:'个体扫损反转率',
  neighbors:'历史邻居', prior:'横截面先验', tr:'真实波幅', upperWick:'上影线', lowerWick:'下影线', wick:'影线强度（ATR）',
  wickRatio:'影线占比', mark:'插针标记', mu:'本底事件率', meanMark:'平均标记', alpha:'自激系数', rho:'衰减特征根',
  fullUpPinCount:'上插针次数（完整窗口）', fullDownPinCount:'下插针次数（完整窗口）', fullTotalPinCount:'上下插针合计次数（完整窗口）',
  downEventCount:'本底窗口下插针次数', upDownPinRatio:'上下插针比（上针次数 ÷ 下针次数）',
  upDownPinDifference:'上下插针差值（上针次数 − 下针次数）',
  upPin:'本根上插针（1 是、0 否）', upEventCount:'本底窗口上插针次数', upHtr:'上插针聚集度 HTR', upProbability1h:'未来 1 小时上插针概率',
  state:'短核递推状态', stateSlow:'长核递推状态', expectedPins:'预期累计插针次数',
  evtCount:'超阈值样本数', evtThreshold:'EVT 阈值', evtScale:'EVT 尺度', evtBar:'EVT 校准时间',
  stateVector:'当前状态向量', dimensions:'类比维数', covarianceBar:'协方差校准时间', meanVector:'历史均值向量',
  realizedError:'到期预测失误', wickVarPost:'后验影线 VaR', individualVar99:'个体影线 VaR99',
} satisfies Partial<Record<keyof BackgroundAudit,string>>;

export const backgroundFeatureValues = (result: BackgroundResult) => BACKGROUND_FEATURES.map(field => ({
  ...field, value:result.features[field.key],
}));

/** 深挖的标量接口按布尔 0/1 读取。只有观察窗最后一个已收盘时刻的快照可用于该点。 */
export function readBackgroundFeature(anchorMs:number|undefined, field:BackgroundField, result?:BackgroundResult) {
  const exact = anchorMs != null && result && Math.floor(anchorMs / 300000) * 300000 === result.audit.asOf ? result : undefined;
  const vars:Record<string,number|null> = {};
  for (const {key} of BACKGROUND_FEATURES) {
    const value=exact?.features[key];
    vars[key]=value==null ? null : Number(value);
  }
  for (const k of Object.keys(BACKGROUND_AUDIT_FIELDS) as (keyof typeof BACKGROUND_AUDIT_FIELDS)[]) {
    const value=exact?.audit[k];
    if (k==='neighbors'||k==='prior'||k==='stateVector'||k==='meanVector') continue;
    vars[k]=typeof value==='number'||typeof value==='boolean' ? Number(value) : null;
  }
  return {value:vars[field.key],vars};
}
