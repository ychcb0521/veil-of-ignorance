import {chartMomentum} from './directionalTwoAdx';
import { CDA_HOURLY_CHART_ID, CDA_HOURLY_ID } from '@/lib/cdaPeriods';
import { SELLER_RETENTION_SPECS } from '@/lib/sellerRetention';
import {SELLER_FOCUS_FEATURES,type DeepDigFeatureDef} from '@/lib/deepDig/features';
import {CLEAN_ACCELERATION_1116_ID} from '@/lib/cleanAcceleration1116Chart';
import {IMPULSE_5M_ID} from '@/lib/impulse5mChart';
import {GUARD_1115_CHART_ID,GUARD_PLUS_0_CHART_ID,IMPULSE_1115_CHART_ID} from '@/lib/researchIndicators';

/** Shared presentation groups for the custom indicator menu and Deep dig directory. */
export const CUSTOM_INDICATOR_GROUPS = [
  { key: 'balance', featureIds: ['cbi2', 'mbi', 'mbi2', 'mbi2-bear', 'mbi-bear', 'ctba', 'ctba_12h', 'ctba_12h-bear', 'ctba-bear', 'cdi2', 'drift-speed', 'drift-speed-z', 'seller-control', 'state', 'state2'], title: '当下的多空平衡', ids: ['CBI2', 'MBI', 'MBI2', 'MBI2_BEAR', 'MBI_BEAR', 'CTBA', 'CTBA_12H', 'CTBA_12H_BEAR', 'CTBA_BEAR', 'CDI2', 'DSP_VA', 'DSP_Z', 'SELLER_CONTROL', 'STATE', 'STATE2'], note: '0：模型多空方向分界；状态 S / S2 使用 0–1 刻度。' },
  { key: 'history', featureIds: ['bss', 'bss-100-v1', 'bss-mz-v1', 'bss-vd-v1', 'bss-a-v1', 'dss'], title: '与过去24 小时相比', ids: ['BSS', 'BSS100', 'BSS_MZ', 'BSS_VD', 'BSS_A', 'DSS'], note: '0：相对历史与主动性的综合中性点。', detail: '动量与相对量分量以过去 24 小时为基线标准化，并叠加主动买卖分量；0 不等于各分量都与过去完全相同。' },
  {key:'trend-strength', featureIds:['net-drawdown-v1','net-percentile-v1',...chartMomentum.map(s=>s.id),'adx-v1','adx-signed-return-v1','adx-signed-return-atr-v1','directional-adx-v1','directional-adx-atr-v1','directional-adx-atr-vd-a-v1','directional-adx-atr-vd-v1','directional-adx-atr-vd-a-smooth-v1','directional-adx-atr-vd-smooth-v1','price-vadx-v1','directional-two-adx-v1','two-adx-return-v1','directional-adx-six-24h-v1'], ids:['NET_DRAWDOWN','NET_PERCENTILE',...chartMomentum.map(s=>s.core),'TREND_MATURITY','TREND_CUSUM','fish-market-adx-v1','fish-relative-adx-v1','CUMULATIVE_STRENGTH','ADX', 'ADX_SIGNED_RETURN', 'ADX_SIGNED_RETURN_ATR', 'DIRECTIONAL_ADX','DIRECTIONAL_ADX_ATR','DIRECTIONAL_ADX_ATR_VD_A','DIRECTIONAL_ADX_ATR_VD','DIRECTIONAL_ADX_ATR_VD_A_SMOOTH','DIRECTIONAL_ADX_ATR_VD_SMOOTH','PRICE_VADX','DIRECTIONAL_TWO_ADX','TWO_ADX_RETURN','ADX_SIX'], title:'趋势强度', note:'ADX 衡量趋势强度。带方向的 ADX、ATR版、两因素、三因素和各类 ADX-自制以零区分正负方向。带价格方向的VADX 按涨跌为成交币数变化打分。带方向的两因素ADX 由 ATR 方向分和 VADX 等权合成。自制版分别叠加价格和成交币数涨跌幅。'},
  {key:'price-action',featureIds:[],ids:[CLEAN_ACCELERATION_1116_ID],title:'上涨形态',note:'请切换到 5 分钟周期查看。'},
  {key:'darvas-box-hourly',featureIds:['darvas_1h_lower','darvas_1h_distance_bps','darvas_1h_width_bps','darvas_1h_age_minutes'],ids:['DBL5_1H','DBL5_1H_DISTANCE','DBL5_1H_WIDTH','DBL5_1H_AGE'],title:'达瓦斯箱体 · 1h',note:'按已收盘的 1 小时 K 线计算，可在 1 小时图上查看。'},
  {key:'darvas-box',featureIds:['darvas_5m_lower','dbl5-guard-impulse-1115-v1','impulse-1115-holding-classification-v1','darvas_5m_distance_bps','darvas_5m_width_bps','darvas_5m_age_minutes'],ids:['DBL5',IMPULSE_5M_ID,GUARD_PLUS_0_CHART_ID,GUARD_1115_CHART_ID,IMPULSE_1115_CHART_ID,'DBL5_IMPULSE_1115_STATES','DBL5_GUARD_PLUS','DBL5_DISTANCE','DBL5_WIDTH','DBL5_AGE'],title:'达瓦斯箱体 · 5m',note:'原版和 1115 各自提供防守线、急拉线与组合。距离和箱宽用基点，年龄用分钟。'},
  {key:'sbs-structure',featureIds:['sbs_5m','sbs_5m_quality','sbs_5m_distance','sbs_5m_step'],ids:['SBS5M','SBS5M_QUALITY','SBS5M_DISTANCE','SBS5M_STEP'],title:'台阶箱体支撑',note:'5m已收盘 · 主图价格台阶；证据分、标准化距离与台阶幅度为独立输出。研究初值。'},
  {key:'addition-evidence',featureIds:['ati6h','prs_intraday_add_evidence_6h'],ids:['ATI6H','PRS6H'],title:'多头追加支持证据',note:'最近6小时已收盘市场证据；ATI-6H 为0–1，PRS-6H 为0–100。均不是加仓指令或胜率。'},
  { key: 'advantage', featureIds: ['cba', 'cda', CDA_HOURLY_ID], title: '是否保住单边优势', ids: ['CBA', 'CDA', CDA_HOURLY_CHART_ID], note: '0：净保留的单边优势为零。' },
  {key:'seller-retention',featureIds:SELLER_RETENTION_SPECS.map(s=>s.id),ids:SELLER_RETENTION_SPECS.map(s=>s.chartId),title:'卖方成果保留（独立副本）',note:'0：综合均衡参考；负值表示卖方倾向。原算法与新增位移分量共同决定。'},
  {key:'seller-focus-v2',featureIds:SELLER_FOCUS_FEATURES.map(d=>d.id),ids:SELLER_FOCUS_FEATURES.map(d=>'FEATURE_'+d.id),title:'空方特征 · 版本2（近2小时加权）',note:'保留原窗口，最近2小时的相对权重为更早数据的3倍；独立公式，可分别研究与选择。状态S保持0–1刻度。'},
] as const;

export function groupDeepDigFeatures(defs: readonly DeepDigFeatureDef[]) {
  const visible = defs.filter(d => !d.removed), assigned = new Set<string>();
  const groups: {key:string;title:string;items:DeepDigFeatureDef[]}[] = CUSTOM_INDICATOR_GROUPS.map(g => ({ key:g.key, title:g.title, items:g.featureIds.flatMap(id => {
    const def = visible.find(d => d.id === id);
    if (!def) return [];
    assigned.add(id); return [def];
  }) })).filter(g => g.items.length);
  const six=visible.filter(d=>d.sixSourceId&&!assigned.has(d.id));
  if(six.length){
    groups.push({key:'six24',title:'24小时六段等权',items:six});
    six.forEach(d=>assigned.add(d.id));
  }
  const focus=groups.find(g=>g.key==='seller-focus-v2');
  const extraFocus=visible.filter(d=>d.focusVersion===2&&!assigned.has(d.id));
  if(extraFocus.length){if(focus)focus.items.push(...extraFocus);else groups.push({key:'seller-focus-v2',title:'空方特征 · 版本2（近2小时加权）',items:extraFocus});extraFocus.forEach(d=>assigned.add(d.id));}
  const other = visible.filter(d => !assigned.has(d.id));
  return other.length ? [...groups,{key:'other',title:'其他特征值',items:other}] : groups;
}
