import {isNetPane, NET_DD} from '@/lib/rollingNet';
import {IMPULSE_1115_CLASSIFICATION_CHART_ID} from '@/lib/impulse1115Classification';
import {IMPULSE_1115_CLASS_COLORS,IMPULSE_1115_CLASSIFICATION_DESCRIPTION} from '@/lib/impulse1115ClassificationDisplay';
import { CDA_HOURLY_CHART_ID, CDA_HOURLY_AVERAGE_HOURS } from '@/lib/cdaPeriods';
import { chartFeaturePeriod } from '@/lib/featureSource';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { isBackgroundIndicator } from '@/lib/fish/backgroundIndicators';
import { accountResearchIndicators, IMPULSE_1115_CLASSIFICATION_CHART, GUARD_1115_CHART, GUARD_1115_CHART_ID, GUARD_PLUS_0_CHART, GUARD_PLUS_0_CHART_ID, IMPULSE_1115_CHART, IMPULSE_1115_CHART_DESCRIPTION, IMPULSE_1115_CHART_ID, supportsDbl5GuardVersion, supportsAverageWindow } from '@/lib/researchIndicators';
import { DBL5_GUARD_VERSION, DBL5_RETEST_GUARD_VERSION, type Dbl5GuardVersion } from '@/lib/dbl5m';
import { boxAlgorithmVersion } from '@/lib/fish/boxAlgorithmVersions';
import { CTBA_DEFAULTS, CTBA_DESCRIPTION } from '@/lib/ctba';
import {marketLines,STRENGTH_CHART,strengthLines,selectedStrengthLines,type StrengthChartConfig} from '@/lib/strengthChart';
import {isMarketAdx,marketChoices} from '@/lib/fish/marketAdx';
import {marketDefinitions,strengthDefinition} from '@/lib/fish/strengthDefinition';
import {FishMetricTimeFields} from './FishMetricTimeFields';
import { CUSTOM_INDICATOR_GROUPS } from '@/lib/customIndicatorGroups';
import { CBA2_DEFINITION, CBA2_STEPS } from '@/lib/cba2';
/**
 * IndicatorMenu — Searchable indicator panel with 80+ indicators.
 * Works with klinecharts native indicator system + custom registered indicators.
 */

import { useState, useRef, useEffect, useLayoutEffect, useMemo, forwardRef, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp, Search, X, Plus, Check } from 'lucide-react';
import type { IndicatorConfig } from './CandlestickChart';
import {signedSumsFor} from '@/lib/customIndicators';
import { hasSignedSums, paneVisible, AVG_DEFAULT_HOURS, CUSTOM_INDICATOR_MAP, type CustomPaneVisibility } from '@/lib/customIndicators';
import { DSP_V_DEFINITION, DSP_V_STEPS, DSP_VZ_DEFINITION } from '@/lib/dynamicSchellingPoint';
import { BSS_DEFINITION, BSS_STEPS } from '@/lib/bss';
import { CBA_DEFINITION, CBA_STEPS } from '@/lib/cba';
import { CBI_DEFINITION, CBI_STEPS } from '@/lib/cbi';
import { CBI2_DEFINITION, CBI2_STEPS } from '@/lib/cbi2';
import { MBI_N, MBI_TOOLTIP } from '@/lib/mbi';
import { RESEARCH_INDICATORS, CUSTOM_RESEARCH_INDICATORS, researchDefaultPeriod } from '@/lib/researchIndicators';
import { AVG_HIGHLIGHT_SPECS } from '@/lib/avgHighlight';
import { isSmoothAdx } from '@/lib/volumeAdx';
import { hasVadxComponent } from '@/lib/directionalTwoAdx';
import { EFFICIENCY_DEF,ABUNDANCE_DEF,MEMORY_DEF,MOMENTUM_ADX_DEFS,TWO_ADX_RETURN_DEF, DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, SELLER_CONTROL_DEF, SIGNED_ADX_ATR_DEF, DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF, DIRECTIONAL_ADX_ATR_VD_DEF, DIRECTIONAL_ADX_ATR_DEF, ADX_SIX_DEF, BUILTIN_FEATURES } from '@/lib/deepDig/features';
import { BUILD_STAMP } from '@/lib/buildStamp';
import {CLEAN_ACCELERATION_1116_COLOR,CLEAN_ACCELERATION_1116_DESCRIPTION,CLEAN_ACCELERATION_1116_ID,CLEAN_ACCELERATION_1116_NAME} from '@/lib/cleanAcceleration1116Chart';
import { IMPULSE_5M_DISPLAY_NAME, IMPULSE_5M_ID, IMPULSE_5M_VERSION } from '@/lib/impulse5mChart';

export interface IndicatorCatalogItem {
  id: string;
  nameZh: string;
  /** Full Chinese name, shown only in the custom item explanation. */
  fullName?: string;
  nameEn: string;
  isOverlay: boolean;
  defaultPeriod: number;
  color: string;
  classificationColors?:boolean;
  /** Category for grouping */
  category: 'trend' | 'momentum' | 'volatility' | 'volume' | 'oscillator' | 'other' | 'custom';
  /** 参数框的含义（悬停提示）与单位（框后小字）；不写就是普通的「周期」。 */
  periodHint?: string;
  periodUnit?: string;
  /** 名称下面的一句说明；detail 是悬停时的完整说明（计算步骤）。 */
  description?: string;
  detail?: string;
  /** 【用户要求】副图均线 avg(·, N)：有这一项就多一个均线时长框（小时），默认值在这里。 */
  rawOnly?:boolean;
  fixedPeriod?:boolean;
  fixedInterval?:'1h';
  guardVersionSelect?:boolean;
  avgDefault?: number;
  avgHint?: string;
  /** 【用户要求】有「Z」开关（Z 分数版）：开关的说明。 */
  zHint?: string;
}

// Determine support status dynamically: if we have a mapping, it's supported
function isSupported(id: string): boolean {
  return id in CUSTOM_INDICATOR_MAP || accountResearchIndicators().some(item => item.id === id);
}

/** 二选一的菜单项：动态谢林点「主图线 + 副图」与「只要副图」。 */
const EXCLUSIVE_PAIRS: Record<string, string> = { DSP: 'DSP_VA', DSP_VA: 'DSP' };
const GUARD_VERSION_CHOICES = ([DBL5_GUARD_VERSION, DBL5_RETEST_GUARD_VERSION] as const)
  .map(id=>({id,label:boxAlgorithmVersion(id)!.label}));

function shortCustomNames(items: IndicatorCatalogItem[]): IndicatorCatalogItem[] {
  return items.map(item => item.category === 'custom' ? {
    ...item, fullName:item.nameZh,
    nameZh:CUSTOM_RESEARCH_INDICATORS.find(def => def.id === item.id)?.short ?? item.nameZh,
  } : item);
}

export const INDICATOR_CATALOG: IndicatorCatalogItem[] = shortCustomNames([
  ...marketLines.map(l=>({id:l.id,nameZh:l.title,nameEn:'Market ADX · '+l.title,category:'custom' as const,
    color:l.color,isOverlay:false,fixedPeriod:true,rawOnly:true,defaultPeriod:14,
    description:marketDefinitions.find(d=>d.id===l.id)!.definition})),
  {id:STRENGTH_CHART,nameZh:'累积强度',nameEn:'累积强度排名 · 百分位 · 绝对排名 · 排名变化',category:'custom',
    color:'#0d9488',isOverlay:false,fixedPeriod:true,rawOnly:true,defaultPeriod:24,
    description:'选择累积指标和时间，每个读数独立显示副图。绝对排名越小越靠前，排名变化为正表示上升。'},
  { id: CLEAN_ACCELERATION_1116_ID, nameZh: CLEAN_ACCELERATION_1116_NAME, nameEn: 'Clean Acceleration 1116',
    isOverlay: true, defaultPeriod: 5, color: CLEAN_ACCELERATION_1116_COLOR, category: 'custom', fixedPeriod: true, rawOnly: true,
    description: CLEAN_ACCELERATION_1116_DESCRIPTION },
  { id: IMPULSE_5M_ID, nameZh: IMPULSE_5M_DISPLAY_NAME, nameEn: '5m Impulse Support', isOverlay: true, defaultPeriod: 5,
    color: '#a855f7', category: 'custom', fixedPeriod: true, rawOnly: true,
    description: '5 分钟收盘确认放量突破后，在主图标出起涨低点。再次触及低点或满 60 分钟后结束。' },
  { id: IMPULSE_1115_CHART_ID, nameZh: IMPULSE_1115_CHART.short, nameEn: IMPULSE_1115_CHART.name, isOverlay: true,
    defaultPeriod: IMPULSE_1115_CHART.period, color: '#a21caf', category: 'custom', fixedPeriod: true, rawOnly: true,
    description: IMPULSE_1115_CHART_DESCRIPTION },
  {id:IMPULSE_1115_CLASSIFICATION_CHART_ID,nameZh:IMPULSE_1115_CLASSIFICATION_CHART.short,nameEn:IMPULSE_1115_CLASSIFICATION_CHART.name,
    isOverlay:true,defaultPeriod:3,color:IMPULSE_1115_CLASS_COLORS[1],classificationColors:true,category:'custom',fixedPeriod:true,rawOnly:true,
    description:IMPULSE_1115_CLASSIFICATION_DESCRIPTION},
  { id: GUARD_PLUS_0_CHART_ID, nameZh: GUARD_PLUS_0_CHART.short, nameEn: GUARD_PLUS_0_CHART.name, isOverlay: true,
    defaultPeriod: GUARD_PLUS_0_CHART.period, color: '#2563eb', category: 'custom', fixedPeriod: true, rawOnly: true, guardVersionSelect: true,
    description: '在同一张图叠加原版防守线和原版 5 分钟急拉线。' },
  { id: GUARD_1115_CHART_ID, nameZh: GUARD_1115_CHART.short, nameEn: GUARD_1115_CHART.name, isOverlay: true,
    defaultPeriod: GUARD_1115_CHART.period, color: '#229173', category: 'custom', fixedPeriod: true, rawOnly: true,
    description: '显示与 1115 组合指标完全相同的防守线成分。使用已收盘的 5 分钟 K 线。' },
  // ═══════════════════════════════════════════
  // OVERLAYS (主图叠加)
  // ═══════════════════════════════════════════
  // --- Moving Averages ---
  { id: 'MA',     nameZh: '移动平均线',             nameEn: 'Moving Average (MA)',        isOverlay: true,  defaultPeriod: 7,  color: '#F0B90B', category: 'trend' },
  { id: 'EMA',    nameZh: '指数移动平均线',          nameEn: 'EMA',                        isOverlay: true,  defaultPeriod: 21, color: '#3B82F6', category: 'trend' },
  { id: 'SMA',    nameZh: '简单移动平均线',          nameEn: 'SMA',                        isOverlay: true,  defaultPeriod: 20, color: '#10B981', category: 'trend' },
  { id: 'WMA',    nameZh: '加权移动平均线',          nameEn: 'WMA',                        isOverlay: true,  defaultPeriod: 20, color: '#FDBA74', category: 'trend' },
  { id: 'DEMA',   nameZh: '双指数移动平均线',        nameEn: 'Double EMA (DEMA)',           isOverlay: true,  defaultPeriod: 21, color: '#22D3EE', category: 'trend' },
  { id: 'TEMA',   nameZh: '三重指数平滑平均线',      nameEn: 'Triple EMA (TEMA)',           isOverlay: true,  defaultPeriod: 21, color: '#A78BFA', category: 'trend' },
  { id: 'SMMA',   nameZh: '平滑移动平均线',          nameEn: 'Smoothed MA (SMMA)',          isOverlay: true,  defaultPeriod: 20, color: '#FCA5A5', category: 'trend' },
  { id: 'HMA',    nameZh: '船体移动平均线',          nameEn: 'Hull MA (HMA)',               isOverlay: true,  defaultPeriod: 20, color: '#34D399', category: 'trend' },
  { id: 'ALMA',   nameZh: '阿诺勒古移动平均线',     nameEn: 'Arnaud Legoux MA (ALMA)',     isOverlay: true,  defaultPeriod: 9,  color: '#F472B6', category: 'trend' },
  { id: 'LSMA',   nameZh: '最小二乘移动平均线',      nameEn: 'Least Squares MA (LSMA)',     isOverlay: true,  defaultPeriod: 25, color: '#FB923C', category: 'trend' },
  { id: 'KAMA',   nameZh: '自适应移动均线',          nameEn: 'Kaufman AMA (KAMA)',          isOverlay: true,  defaultPeriod: 10, color: '#818CF8', category: 'trend' },
  { id: 'HAMA',   nameZh: '海明移动平均',            nameEn: 'Hamming MA',                  isOverlay: true,  defaultPeriod: 20, color: '#6EE7B7', category: 'trend' },
  { id: 'MCGD',   nameZh: '麦吉利动态指标',          nameEn: 'McGinley Dynamic',            isOverlay: true,  defaultPeriod: 14, color: '#FBBF24', category: 'trend' },
  { id: 'DMA',    nameZh: '双移动平均线',            nameEn: 'Double MA',                   isOverlay: true,  defaultPeriod: 10, color: '#C084FC', category: 'trend' },
  { id: 'TMA',    nameZh: '三重移动平均',            nameEn: 'Triple MA',                   isOverlay: true,  defaultPeriod: 20, color: '#5EEAD4', category: 'trend' },
  { id: 'MMA',    nameZh: '多重移动平均线',          nameEn: 'Multiple MA',                 isOverlay: true,  defaultPeriod: 20, color: '#D946EF', category: 'trend' },
  { id: 'GMMA',   nameZh: '顾比复合移动平均线',      nameEn: 'Guppy MMA (GMMA)',            isOverlay: true,  defaultPeriod: 3,  color: '#2DD4BF', category: 'trend' },
  { id: 'MACHAN', nameZh: '移动平均线通道',          nameEn: 'MA Channel',                  isOverlay: true,  defaultPeriod: 20, color: '#93C5FD', category: 'trend' },
  { id: 'EMA_CROSS', nameZh: 'EMA交叉',             nameEn: 'EMA Cross',                   isOverlay: true,  defaultPeriod: 12, color: '#4ADE80', category: 'trend' },
  { id: 'MA_EMA_CROSS', nameZh: 'MA与EMA交叉',      nameEn: 'MA/EMA Cross',                isOverlay: true,  defaultPeriod: 20, color: '#FDE047', category: 'trend' },

  // --- Bands & Channels ---
  { id: 'BOLL',   nameZh: '布林带',                  nameEn: 'Bollinger Bands',             isOverlay: true,  defaultPeriod: 20, color: '#8B5CF6', category: 'volatility' },
  { id: 'BOLL_B', nameZh: '布林带 %B',              nameEn: 'Bollinger %B',                isOverlay: false, defaultPeriod: 20, color: '#A78BFA', category: 'volatility' },
  { id: 'BBW',    nameZh: '布林带宽度',              nameEn: 'Bollinger Bandwidth',         isOverlay: false, defaultPeriod: 20, color: '#C4B5FD', category: 'volatility' },
  { id: 'KC',     nameZh: '肯特纳通道',              nameEn: 'Keltner Channel',             isOverlay: true,  defaultPeriod: 20, color: '#F97316', category: 'volatility' },
  { id: 'DC',     nameZh: '唐奇安通道',              nameEn: 'Donchian Channel',            isOverlay: true,  defaultPeriod: 20, color: '#0EA5E9', category: 'volatility' },
  { id: 'PC',     nameZh: '价格通道',                nameEn: 'Price Channel',               isOverlay: true,  defaultPeriod: 20, color: '#14B8A6', category: 'volatility' },
  { id: 'ENV',    nameZh: '包络线指标',              nameEn: 'Envelope',                    isOverlay: true,  defaultPeriod: 20, color: '#E879F9', category: 'volatility' },
  { id: 'SEB',    nameZh: '标准误差带',              nameEn: 'Standard Error Bands',        isOverlay: true,  defaultPeriod: 20, color: '#7DD3FC', category: 'volatility' },

  // --- Trend Overlays ---
  { id: 'SAR',    nameZh: '抛物线转向指标',          nameEn: 'Parabolic SAR',               isOverlay: true,  defaultPeriod: 2,  color: '#FACC15', category: 'trend' },
  { id: 'ICH',    nameZh: '一目均衡表',              nameEn: 'Ichimoku Cloud',              isOverlay: true,  defaultPeriod: 9,  color: '#0EA5E9', category: 'trend' },
  { id: 'ST',     nameZh: '超级趋势',                nameEn: 'SuperTrend',                  isOverlay: true,  defaultPeriod: 10, color: '#22C55E', category: 'trend' },
  { id: 'ZIGZAG', nameZh: '之字转向',                nameEn: 'Zig Zag',                     isOverlay: true,  defaultPeriod: 5,  color: '#F43F5E', category: 'trend' },
  { id: 'CRSI_STOP', nameZh: '钱德克罗止损',         nameEn: 'Chande Kroll Stop',           isOverlay: true,  defaultPeriod: 10, color: '#FB7185', category: 'trend' },
  { id: 'PIVOT',  nameZh: '枢轴点 - 标准',          nameEn: 'Pivot Points Standard',       isOverlay: true,  defaultPeriod: 1,  color: '#94A3B8', category: 'trend' },
  { id: 'W52HL',  nameZh: '52周最高最低',            nameEn: '52 Week High/Low',            isOverlay: true,  defaultPeriod: 252,color: '#D4D4D8', category: 'trend' },
  { id: 'FRAC',   nameZh: '威廉姆斯分形指标',        nameEn: 'Williams Fractal',            isOverlay: true,  defaultPeriod: 2,  color: '#E11D48', category: 'trend' },
  { id: 'ALLIGATOR', nameZh: '威廉姆斯鳄鱼线',      nameEn: 'Williams Alligator',          isOverlay: true,  defaultPeriod: 13, color: '#16A34A', category: 'trend' },
  { id: 'LRC',    nameZh: '线性回归曲线',            nameEn: 'Linear Regression Curve',     isOverlay: true,  defaultPeriod: 20, color: '#2563EB', category: 'trend' },

  // --- Price ---
  { id: 'MEDP',   nameZh: '中位数价格',              nameEn: 'Median Price',                isOverlay: true,  defaultPeriod: 1,  color: '#A1A1AA', category: 'other' },
  { id: 'TYPP',   nameZh: '典型价格',                nameEn: 'Typical Price',               isOverlay: true,  defaultPeriod: 1,  color: '#9CA3AF', category: 'other' },
  { id: 'AVGP',   nameZh: '平均价',                  nameEn: 'Average Price',               isOverlay: true,  defaultPeriod: 1,  color: '#D4D4D8', category: 'other' },
  { id: 'VWAP',   nameZh: '成交量加权平均价',        nameEn: 'VWAP',                        isOverlay: true,  defaultPeriod: 1,  color: '#7C3AED', category: 'volume' },

  // ═══════════════════════════════════════════
  // OSCILLATORS / SUB-PANE (副图指标)
  // ═══════════════════════════════════════════
  // --- Core Oscillators ---
  { id: 'VOL',    nameZh: '成交量',                  nameEn: 'Volume',                      isOverlay: false, defaultPeriod: 1,  color: '#6366F1', category: 'volume' },
  { id: 'MACD',   nameZh: 'MACD',                   nameEn: 'MACD',                        isOverlay: false, defaultPeriod: 12, color: '#10B981', category: 'momentum' },
  { id: 'RSI',    nameZh: '相对强弱指标',            nameEn: 'RSI',                         isOverlay: false, defaultPeriod: 14, color: '#F59E0B', category: 'momentum' },
  { id: 'KDJ',    nameZh: '随机指数',                nameEn: 'KDJ / Stochastic',            isOverlay: false, defaultPeriod: 14, color: '#A855F7', category: 'momentum' },
  { id: 'ATR',    nameZh: '真实波动幅度均值',        nameEn: 'Average True Range (ATR)',     isOverlay: false, defaultPeriod: 14, color: '#EF4444', category: 'volatility' },
  { id: 'CCI',    nameZh: '顺势指标',                nameEn: 'CCI',                         isOverlay: false, defaultPeriod: 20, color: '#94A3B8', category: 'momentum' },
  { id: 'OBV',    nameZh: '能量潮指标',              nameEn: 'OBV',                         isOverlay: false, defaultPeriod: 1,  color: '#A855F7', category: 'volume' },
  { id: 'ROC',    nameZh: '变化速率',                nameEn: 'Rate of Change (ROC)',         isOverlay: false, defaultPeriod: 12, color: '#FCD34D', category: 'momentum' },
  { id: 'DMI',    nameZh: '动向指标',                nameEn: 'DMI',                         isOverlay: false, defaultPeriod: 14, color: '#FB923C', category: 'trend' },
  { id: 'WR',     nameZh: '威廉姆斯指标',            nameEn: 'Williams %R',                 isOverlay: false, defaultPeriod: 14, color: '#FDA4AF', category: 'momentum' },
  { id: 'TRIX',   nameZh: 'TRIX',                   nameEn: 'TRIX',                        isOverlay: false, defaultPeriod: 15, color: '#2DD4BF', category: 'momentum' },

  // --- Momentum ---
  { id: 'MOM',    nameZh: '动量指标',                nameEn: 'Momentum',                    isOverlay: false, defaultPeriod: 10, color: '#6366F1', category: 'momentum' },
  { id: 'AO',     nameZh: '动量震荡指标',            nameEn: 'Awesome Oscillator',          isOverlay: false, defaultPeriod: 5,  color: '#22C55E', category: 'momentum' },
  { id: 'AC',     nameZh: 'Accelerator Oscillator', nameEn: 'Accelerator Oscillator',      isOverlay: false, defaultPeriod: 5,  color: '#F97316', category: 'momentum' },
  { id: 'PO',     nameZh: '价格摆动指标',            nameEn: 'Price Oscillator',            isOverlay: false, defaultPeriod: 12, color: '#14B8A6', category: 'momentum' },
  { id: 'KST',    nameZh: 'Know Sure Thing',        nameEn: 'KST',                        isOverlay: false, defaultPeriod: 10, color: '#E879F9', category: 'momentum' },
  { id: 'SMI',    nameZh: 'SMI遍历性指标',           nameEn: 'SMI Ergodic',                 isOverlay: false, defaultPeriod: 5,  color: '#38BDF8', category: 'momentum' },
  { id: 'CMO',    nameZh: '钱德动量摆动指标',        nameEn: 'Chande Momentum Oscillator',  isOverlay: false, defaultPeriod: 14, color: '#F472B6', category: 'momentum' },
  { id: 'TSI',    nameZh: '真实强弱指数',            nameEn: 'True Strength Index',         isOverlay: false, defaultPeriod: 25, color: '#4ADE80', category: 'momentum' },
  { id: 'RCI',    nameZh: 'Rank Correlation Index', nameEn: 'RCI',                         isOverlay: false, defaultPeriod: 9,  color: '#FBBF24', category: 'momentum' },
  { id: 'CRSI',   nameZh: '康纳相对强弱指数',        nameEn: 'Connors RSI (CRSI)',          isOverlay: false, defaultPeriod: 3,  color: '#F87171', category: 'momentum' },
  { id: 'STOCH_RSI', nameZh: '随机相对强弱指数',     nameEn: 'Stoch RSI',                   isOverlay: false, defaultPeriod: 14, color: '#C084FC', category: 'momentum' },
  { id: 'UO',     nameZh: '终极波动指标',            nameEn: 'Ultimate Oscillator',         isOverlay: false, defaultPeriod: 7,  color: '#FB923C', category: 'momentum' },
  { id: 'DPO',    nameZh: '非趋势价格摆动指标',      nameEn: 'Detrended Price Oscillator',  isOverlay: false, defaultPeriod: 20, color: '#A3E635', category: 'momentum' },
  { id: 'FISHER', nameZh: '费舍尔转换',              nameEn: 'Fisher Transform',            isOverlay: false, defaultPeriod: 10, color: '#F43F5E', category: 'momentum' },
  { id: 'REI',    nameZh: '相对能量指数',            nameEn: 'Relative Energy Index',       isOverlay: false, defaultPeriod: 14, color: '#7DD3FC', category: 'momentum' },
  { id: 'RDI',    nameZh: '相对离散指数',            nameEn: 'Relative Disparity Index',    isOverlay: false, defaultPeriod: 14, color: '#86EFAC', category: 'momentum' },
  { id: 'MJ',     nameZh: '多数决原则',              nameEn: 'Majority Rule',               isOverlay: false, defaultPeriod: 10, color: '#FDBA74', category: 'momentum' },
  { id: 'MOVRUB', nameZh: '移动揉搓线',              nameEn: 'Moving Rubbing Lines',        isOverlay: false, defaultPeriod: 6,  color: '#CBD5E1', category: 'momentum' },

  // --- Trend Strength ---
  { id: 'ADX', nameZh: 'ADX 平均趋向指数', nameEn: 'ADX', isOverlay: false, defaultPeriod: 14, periodUnit: '根', color: '#7C3AED', category: 'custom', avgDefault: AVG_DEFAULT_HOURS, avgHint: '普通均值和分段加权均值的总回看时长（小时）' },
  { id: 'ADX_SIGNED_RETURN', nameZh: 'ADX-自制', nameEn: 'Signed ADX with Return', isOverlay: false,
    defaultPeriod: 14, periodUnit: '根', color: '#0ECB81', category: 'custom',
    avgDefault: AVG_DEFAULT_HOURS, avgHint: '普通均值和分段加权均值的总回看时长（小时）',
    periodHint: '方向平滑与收盘涨跌幅共用的 K 线根数', description: '带符号的 Wilder 方向分 + 涨跌幅权重 × 最近 N 根收盘涨跌幅（按百分数）。' },
  { id: 'ADX_SIGNED_RETURN_ATR', nameZh: SIGNED_ADX_ATR_DEF.short, nameEn: 'Signed ADX (ATR) with Return', isOverlay: false,
    defaultPeriod: 14, periodUnit: '根', color: '#0ECB81', category: 'custom',
    avgDefault: AVG_DEFAULT_HOURS, avgHint: '普通均值和分段加权均值的总回看时长（小时）',
    periodHint: 'ATR 方向平滑与收盘涨跌幅共用的 K 线根数', description: SIGNED_ADX_ATR_DEF.definition },
  { id: 'DIRECTIONAL_ADX', nameZh: '带方向的 ADX', nameEn: 'Directional ADX', isOverlay: false,
    defaultPeriod: 14, periodUnit: '根', color: '#0ECB81', category: 'custom',
    avgDefault: AVG_DEFAULT_HOURS, avgHint: '普通均值和分段加权均值的总回看时长（小时）',
    periodHint: '方向扩展量和方向分的 Wilder 平滑周期（根）', description: '向上扩展占优为正，向下占优为负。取值 −100 至 +100，零轴上绿下红。' },
  { id: 'DIRECTIONAL_ADX_ATR', nameZh: DIRECTIONAL_ADX_ATR_DEF.short, nameEn: 'Directional ADX (ATR)', isOverlay: false,
    defaultPeriod: 14, periodUnit: '根', color: '#0ECB81', category: 'custom',
    avgDefault: AVG_DEFAULT_HOURS, avgHint: '普通均值和分段加权均值的总回看时长（小时）',
    periodHint: '方向扩展量、TR 和 DI 差值的 Wilder 平滑周期（根）', description: DIRECTIONAL_ADX_ATR_DEF.definition },
  ...[DIRECTIONAL_ADX_ATR_VD_A_DEF,DIRECTIONAL_ADX_ATR_VD_DEF,DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF,DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF].map((def):IndicatorCatalogItem=>({
    id:def.chartCore, nameZh:def.short, nameEn:def.chartCore, isOverlay:false,
    defaultPeriod:14, periodUnit:'根', color:'#0ECB81', category:'custom', avgDefault:AVG_DEFAULT_HOURS,
    avgHint:'合成后普通均值和四段加权均值的总回看时长（小时）', periodHint:isSmoothAdx(def.chartCore)?'方向、涨跌与近期成交额共用的周期 N（根）':'ATR版 ADX 的 Wilder 平滑周期（根）', description:def.definition,
  })),
  { id:'PRICE_VADX', nameZh:PRICE_VADX_DEF.short, nameEn:'Price-directed VADX', isOverlay:false,
    defaultPeriod:14, periodUnit:'根', color:'#0ECB81', category:'custom', avgDefault:AVG_DEFAULT_HOURS,
    avgHint:'普通均值和四段加权均值的总时长（小时）', periodHint:'比较间隔与最近配对数 N（根）', description:PRICE_VADX_DEF.definition },
  ...[EFFICIENCY_DEF,ABUNDANCE_DEF,MEMORY_DEF,...MOMENTUM_ADX_DEFS].map(def=>({id:def.chartCore!, nameZh:def.short, nameEn:def.chartCore!, isOverlay:false,
    defaultPeriod:14, periodUnit:'根', color:'#0ECB81', category:'custom' as const, avgDefault:AVG_DEFAULT_HOURS,
    avgHint:'逐根计算后取均值或累积值（小时）',periodHint:'动能与量能共用周期 N（根）',description:def.definition})),
  { id:'TREND_MATURITY',nameZh:'趋势成熟度 ADX',nameEn:'Trend Maturity ADX',isOverlay:false,
    defaultPeriod:14,color:'#0d9488',category:'custom',fixedPeriod:true,rawOnly:true,
    description:'5m 两因素方向 ADX（14,3）做 CUSUM，峰值达 5 强度小时确认。对比近 180 天已结束的同币趋势，峰值和持续时间百分位各占一半。少于 30 轮不评分。高分不代表即将反转。'},
  { id:'TREND_CUSUM',nameZh:'趋势累积 CUSUM',nameEn:'Directional ADX CUSUM',isOverlay:false,
    defaultPeriod:14,color:'#0d9488',category:'custom',fixedPeriod:true,rawOnly:true,
    description:'仅 5m 已收盘。两因素方向 ADX（14,3）每根扣 K 后按小时累加，下限 0。紫线为本轮峰值，橙线为回撤，25% 仅供参考。自加载历史起算，补载历史可改变初值，缺口后重算。'},
  { id:'DIRECTIONAL_TWO_ADX', nameZh:DIRECTIONAL_TWO_ADX_DEF.short, nameEn:'Directional ADX + VADX', isOverlay:false,
    defaultPeriod:14, periodUnit:'根', color:'#0ECB81', category:'custom', avgDefault:AVG_DEFAULT_HOURS,
    avgHint:'合成后普通均值和四段加权均值的总时长（小时）', periodHint:'ATR 方向分和 VADX 共用的周期 N（根）', description:DIRECTIONAL_TWO_ADX_DEF.definition },
  { id:'TWO_ADX_RETURN', nameZh:TWO_ADX_RETURN_DEF.short, nameEn:'Directional ADX + VADX with returns', isOverlay:false,
    defaultPeriod:14, periodUnit:'根', color:'#0ECB81', category:'custom', avgDefault:AVG_DEFAULT_HOURS,
    avgHint:'合成后普通均值和四段加权均值的总时长（小时）', periodHint:'ATR 方向分和 VADX 共用的周期 N（根）', description:TWO_ADX_RETURN_DEF.definition },
  { id: 'AROON',  nameZh: '阿隆指标',                nameEn: 'Aroon',                       isOverlay: false, defaultPeriod: 25, color: '#06B6D4', category: 'trend' },
  { id: 'VORTEX', nameZh: '旋涡指标',                nameEn: 'Vortex Indicator',            isOverlay: false, defaultPeriod: 14, color: '#D946EF', category: 'trend' },
  { id: 'TII',    nameZh: '趋势强度指数',            nameEn: 'Trend Intensity Index',       isOverlay: false, defaultPeriod: 30, color: '#34D399', category: 'trend' },
  { id: 'ELDER',  nameZh: "Elder's Force Index",    nameEn: "Elder's Force Index",         isOverlay: false, defaultPeriod: 13, color: '#EAB308', category: 'trend' },
  { id: 'BOP',    nameZh: '均势指标',                nameEn: 'Balance of Power',            isOverlay: false, defaultPeriod: 14, color: '#A3A3A3', category: 'trend' },
  { id: 'LRS',    nameZh: '线性回归斜率',            nameEn: 'Linear Regression Slope',     isOverlay: false, defaultPeriod: 20, color: '#60A5FA', category: 'trend' },
  { id: 'COPP',   nameZh: '估波曲线',                nameEn: 'Coppock Curve',               isOverlay: false, defaultPeriod: 14, color: '#C084FC', category: 'trend' },

  // --- Volatility ---
  { id: 'CHOP',   nameZh: '波动指数',                nameEn: 'Choppiness Index',            isOverlay: false, defaultPeriod: 14, color: '#F97316', category: 'volatility' },
  { id: 'CHOPZ',  nameZh: '波动区间',                nameEn: 'Chop Zone',                   isOverlay: false, defaultPeriod: 14, color: '#FB923C', category: 'volatility' },
  { id: 'HV',     nameZh: '历史波动率(方差)',        nameEn: 'Historical Volatility',       isOverlay: false, defaultPeriod: 20, color: '#EF4444', category: 'volatility' },
  { id: 'STDEV',  nameZh: '标准偏差',                nameEn: 'Standard Deviation',          isOverlay: false, defaultPeriod: 20, color: '#F87171', category: 'volatility' },
  { id: 'SE',     nameZh: '标准误差',                nameEn: 'Standard Error',              isOverlay: false, defaultPeriod: 20, color: '#FCA5A5', category: 'volatility' },
  { id: 'MASI',   nameZh: '梅斯波动率指数',          nameEn: 'Mass Index',                  isOverlay: false, defaultPeriod: 25, color: '#FECDD3', category: 'volatility' },
  { id: 'VOLZT',  nameZh: '波动率零趋势',            nameEn: 'Volatility Zero Trend',       isOverlay: false, defaultPeriod: 14, color: '#FEF08A', category: 'volatility' },
  { id: 'VOHLC',  nameZh: '波动率 O-H-L-C',         nameEn: 'Volatility OHLC',             isOverlay: false, defaultPeriod: 14, color: '#FDE68A', category: 'volatility' },
  { id: 'VCC',    nameZh: '波动率 Close-to-Close',  nameEn: 'Volatility Close-to-Close',   isOverlay: false, defaultPeriod: 14, color: '#FCD34D', category: 'volatility' },
  { id: 'CHAIKV', nameZh: '蔡金波动率',              nameEn: 'Chaikin Volatility',          isOverlay: false, defaultPeriod: 10, color: '#BEF264', category: 'volatility' },
  { id: 'ASI',    nameZh: '振动升降指标',            nameEn: 'Accumulation Swing Index',    isOverlay: false, defaultPeriod: 1,  color: '#84CC16', category: 'volatility' },
  { id: 'EMV',    nameZh: '简易波动指标',            nameEn: 'Ease of Movement',            isOverlay: false, defaultPeriod: 14, color: '#A3E635', category: 'volatility' },
  { id: 'CORR',   nameZh: '相关系数',                nameEn: 'Correlation Coefficient',     isOverlay: false, defaultPeriod: 20, color: '#67E8F9', category: 'volatility' },

  // --- Volume ---
  // 【用户要求】动态谢林点：主图 DSP 线 + 副图 买方推力漂移速度 DSP·a、主动买方优势 A；参数 = 5 分钟图上的时间半衰期（小时，其他周期等比例缩放），成交量一律用金额
  { id: 'DSP',    nameZh: '动态谢林点 DSP（含 a / A 副图）', nameEn: 'Dynamic Schelling Point',    isOverlay: true,  defaultPeriod: 6,  color: '#F0B90B', category: 'volume', periodHint: '半衰期 h（小时，按 5 分钟图计）：越早的 K 线权重越小。其他周期的记忆时间等比例放大 / 缩小——15 分钟图 ×3、1 小时图 ×12、1 分钟图 ÷5，每根 K 线的权重都一样', periodUnit: 'h', description: DSP_V_DEFINITION, detail: DSP_V_STEPS, avgDefault: AVG_DEFAULT_HOURS, avgHint: 'avg_a = avg(a, N)：a 副图正下方单独一个副图，过去 N 小时 a 的平均（N 按 5 分钟图计，其他周期等比例缩放）', zHint: DSP_VZ_DEFINITION },
  // 自制普通 DSP·a：原值、同名均值、同名分段加权均值。
  { id: 'DSP_VA', nameZh: '买方推力漂移速度 DSP·a',   nameEn: 'DSP · a · avg_a · avg_a_2',          isOverlay: false, defaultPeriod: 6,  color: '#F0B90B', category: 'custom', periodHint: '半衰期 h（小时，按 5 分钟图计）：越早的 K 线权重越小。其他周期的记忆时间等比例放大 / 缩小——15 分钟图 ×3、1 小时图 ×12、1 分钟图 ÷5，每根 K 线的权重都一样', periodUnit: 'h', description: DSP_V_DEFINITION, detail: DSP_V_STEPS },
  // 【用户要求】2026-10-18 BSS 买卖强度综合分（副图）：参数 = 5 分钟图上的近期窗口 n（小时），其他周期等比例缩放（与 DSP 同一约定）
  { id: 'BSS',    nameZh: '买卖强度综合分 BSS',        nameEn: 'Buy/Sell Strength (BSS)',   isOverlay: false, defaultPeriod: 12,  color: '#0ECB81', category: 'custom', periodHint: '近期窗口 n（小时，按 5 分钟图计）：M 涨跌幅、V 相对成交量、A 成交攻击性都取最近 n。标准化窗口取 Deep dig 的 avgh（默认 24 小时）。其他周期等比例放大 / 缩小，每根 K 线的窗口根数一样', periodUnit: 'h', description: BSS_DEFINITION, detail: BSS_STEPS },
  // 【用户要求】2026-10-18 CBA 买方定价优势指数（副图）：参数 = 5 分钟图上的时间权重半衰期 h（小时），其他周期等比例缩放（与 DSP 同一约定）
  { id: 'CBA',    nameZh: '买方定价优势指数 CBA',      nameEn: 'Buyer Pricing Advantage (CBA)', isOverlay: false, defaultPeriod: 6, color: '#0ECB81', category: 'custom', periodHint: '时间权重半衰期 h（小时，按 5 分钟图计）：48 小时窗口里越早的 K 线权重越小。η = 0.5、α = 1，常态成交额与波动率回看 24 小时（Deep dig 公式里可改）。其他周期等比例放大 / 缩小，每根 K 线的窗口根数一样', periodUnit: 'h', description: CBA_DEFINITION, detail: CBA_STEPS },
  // 【用户要求】2026-10-18 CBI 买方优势指数（副图）：参数 = 时间衰减半衰期 h（根），N = 48、m = 12、ATR 14 根，基线 24 小时按 5 分钟图计
  { id: 'CBA-2', nameZh: '成交支持下的价格重心迁移 CBA-2', nameEn: 'Volume-supported Price Center Migration', isOverlay: false, defaultPeriod: 6, color: '#0ECB81', category: 'volume', periodHint: '仅5分钟已收盘K线；时间权重半衰期h（小时）。48小时完整窗口，历史基线24小时；α=1、ε=0.000001、m=12、失效阈值3均为研究默认值，Deep dig公式可改。其他周期留空。红点1表示独立失效，不清零主值。', periodUnit: 'h', description: CBA2_DEFINITION, detail: CBA2_STEPS },
  { id: 'CBI',    nameZh: '买方优势指数 CBI',          nameEn: 'Buyer Advantage Index (CBI)', isOverlay: false, defaultPeriod: 12, color: '#0ECB81', category: 'volume', periodHint: '时间衰减半衰期 h（根）：w = 2^(−(t − i) ÷ h)，求和在最近 48 根内；均价斜率回看 12 根、ATR 14 根、κ = 1、k = 2（Deep dig 公式里可改）。基线（中位数、MAD）= 截至上一根过去 24 小时，按 5 分钟图计', periodUnit: '根', description: CBI_DEFINITION, detail: CBI_STEPS },
  { id: 'DSP_Z', nameZh: '买方推力漂移速度 DSP·az（波动率归一化）', nameEn: 'DSP · az · volatility normalized', isOverlay: false, defaultPeriod: 6, color: '#F0B90B', category: 'custom', periodHint: '半衰期 h（小时，按 5 分钟图计）；使用 Deep dig 的 DSP·a（Z 分数）定义。', periodUnit: 'h', description: DSP_VZ_DEFINITION },
  // 【用户要求】2026-10-18 CBI-2 买方优势指数第 2 版（副图）：参数 = 基线回看小时（按 5 分钟图计）；窗口按笔记默认值、按根计；动量剔除 BTC（另取 BTCUSDT）
  { id: 'CBI2',   nameZh: '买方优势指数 CBI-2',        nameEn: 'Buyer Advantage Index v2 (CBI-2)', isOverlay: false, defaultPeriod: 24, color: '#0ECB81', category: 'custom', periodHint: '基线回看小时（按 5 分钟图计）：V̄、MAD、λ₀、s_e、ATR̄ 都取截至上一根的过去这么多小时（原文 20 天 / 14 天拿不到）。其余窗口按笔记默认值、按根计；动量剔除 BTC，另取同时段的 BTCUSDT', periodUnit: 'h', description: CBI2_DEFINITION, detail: CBI2_STEPS },
  { id: 'MBI', nameZh: 'MBI 迈克尔买方优势', nameEn: 'Michael Buyer Advantage · MBI · avg_MBI · avg_MBI_2', isOverlay: false, defaultPeriod: MBI_N, color: '#0ECB81', category: 'custom', periodUnit: '根', periodHint: 'MBI_N：衰减周期（K 线根数），α = 1/n。MBI_Z0 在 Deep Dig 参数区设置，默认 1.25。前 5n 根为空；仅使用已收盘价格。', description: MBI_TOOLTIP, detail: MBI_TOOLTIP },
  { id:'CTBA',nameZh:'CTBA｜趋势买方优势',nameEn:'Covel Trend-Based Buyer Advantage',isOverlay:false,defaultPeriod:CTBA_DEFAULTS.N,color:'#0ECB81',category:'custom',periodUnit:'根',periodHint:'固定5m；N、f、s、m、λ、ε、α、β、γ 在 Deep Dig 公式开头集中配置',description:CTBA_DESCRIPTION },
  ...RESEARCH_INDICATORS.map(item => ({
    id: item.id, nameZh: item.name, nameEn: 'rawOnly' in item&&item.rawOnly===true?`${item.short} · ${item.name}`:`${item.short} · avg_${item.core} · avg_${item.core}_2`,
    ...((item.id.startsWith('DBL5_1H') || item.id === CDA_HOURLY_CHART_ID)?{fixedInterval:'1h' as const}:{}),fixedPeriod:(item.id === 'ADX_SIX' || item.id.startsWith('SBS5M')||item.id.startsWith('DBL5')),rawOnly:'rawOnly' in item&&item.rawOnly===true,avgDefault:item.id === CDA_HOURLY_CHART_ID ? CDA_HOURLY_AVERAGE_HOURS : 'rawOnly' in item&&item.rawOnly?undefined:supportsAverageWindow(item)?24:undefined,avgHint:supportsAverageWindow(item)?'普通 avg 与分段加权 avg₂ 的总窗口 N；均值仅用于盘面展示。':undefined, isOverlay:'priceOverlay' in item&&item.priceOverlay===true, defaultPeriod: item.period, color: item.seller ? '#F6465D' : '#0ECB81', category: 'custom' as const,
    periodHint: item.id === 'ADX_SIX' ? ADX_SIX_DEF.definition : item.id === CDA_HOURLY_CHART_ID ? '半衰期（小时），在 1 小时图使用原生 1 小时 K 线计算。' : 'marketEvidence' in item?'证据半衰期（小时）；原值、avg、avg₂独立副图，均值仅用于盘面展示。':`${item.parameter}（单位见参数框）。原值、均值和分段加权均值均读 Deep dig 当前公式。`, periodUnit: item.id === 'ADX_SIX' ? '根' : 'parameterUnit' in item ? item.parameterUnit : ['MBI_BEAR', 'CTBA_BEAR', 'CTBA_12H', 'CTBA_12H_BEAR'].includes(item.id) ? '根' : 'h',
    description:item.id === 'ADX_SIX' ? ADX_SIX_DEF.definition : (item.id.startsWith('SBS5M')||item.id.startsWith('DBL5'))?item.id.startsWith('DBL5')?`仅${item.id.startsWith('DBL5_1H')?'1h':'5m'}已收盘；确认后冻结上下轨，破坏、到期或缺口时断线。参数在Deep Dig定义中设置。`:'仅5m已收盘；参数在 Deep Dig 定义中设置。主值为价格；证据分、距离与台阶幅度独立显示。':item.id === 'SELLER_CONTROL' ? SELLER_CONTROL_DEF.definition : '原值、均值、近端加权均值，各一个副图。',
  })),
  { id: 'MFI',    nameZh: '资金流量指数',            nameEn: 'Money Flow Index (MFI)',       isOverlay: false, defaultPeriod: 14, color: '#22D3EE', category: 'volume' },
  { id: 'NV',     nameZh: '净成交量',                nameEn: 'Net Volume',                  isOverlay: false, defaultPeriod: 1,  color: '#2DD4BF', category: 'volume' },
  { id: 'PVT',    nameZh: '价量趋势指标',            nameEn: 'Price Volume Trend',          isOverlay: false, defaultPeriod: 1,  color: '#5EEAD4', category: 'volume' },
  { id: 'VOLOSC', nameZh: '成交量震荡指标',          nameEn: 'Volume Oscillator',           isOverlay: false, defaultPeriod: 14, color: '#99F6E4', category: 'volume' },
  { id: 'AD',     nameZh: '累积/派发线',             nameEn: 'Accumulation/Distribution',   isOverlay: false, defaultPeriod: 1,  color: '#6EE7B7', category: 'volume' },
  { id: 'CMF',    nameZh: '蔡金资金流量',            nameEn: 'Chaikin Money Flow',          isOverlay: false, defaultPeriod: 20, color: '#4ADE80', category: 'volume' },
  { id: 'CO',     nameZh: '蔡金震荡指标',            nameEn: 'Chaikin Oscillator',          isOverlay: false, defaultPeriod: 3,  color: '#86EFAC', category: 'volume' },
  { id: 'KVO',    nameZh: '克林格成交量摆动指标',    nameEn: 'Klinger Volume Oscillator',   isOverlay: false, defaultPeriod: 34, color: '#BBF7D0', category: 'volume' },
  { id: 'VWMA',   nameZh: '成交量加权移动平均值',    nameEn: 'VWMA',                        isOverlay: false, defaultPeriod: 20, color: '#D9F99D', category: 'volume' },
  { id: 'ADR',    nameZh: '涨跌比',                  nameEn: 'Advance/Decline Ratio',       isOverlay: false, defaultPeriod: 14, color: '#FEF08A', category: 'volume' },
  { id: 'VPFR',   nameZh: 'Volume Profile Fixed Range', nameEn: 'VP Fixed Range',          isOverlay: false, defaultPeriod: 1,  color: '#818CF8', category: 'volume' },
  { id: 'VPVR',   nameZh: 'Volume Profile Visible Range', nameEn: 'VP Visible Range',      isOverlay: false, defaultPeriod: 1,  color: '#A78BFA', category: 'volume' },

  // --- Other ---
  { id: 'SPREAD', nameZh: 'Spread',                 nameEn: 'Spread',                      isOverlay: false, defaultPeriod: 1,  color: '#E5E7EB', category: 'other' },
  { id: 'RATIO',  nameZh: 'Ratio',                  nameEn: 'Ratio',                       isOverlay: false, defaultPeriod: 1,  color: '#D1D5DB', category: 'other' },
]);

// Category labels
const CATEGORY_LABELS: Record<string, string> = {
  trend: '趋势 · Trend',
  momentum: '动量 · Momentum',
  volatility: '波动率 · Volatility',
  volume: '成交量 · Volume',
  oscillator: '摆动指标 · Oscillator',
  other: '其他 · Other',
  custom: '自制区',
};

export { CUSTOM_INDICATOR_GROUPS } from '@/lib/customIndicatorGroups';

interface Props {
  mbi2ChartMinutes?:number;
  open: boolean;
  onClose: () => void;
  indicators: IndicatorConfig[];
  onIndicatorsChange: (indicators: IndicatorConfig[]) => void;
}

export function IndicatorMenu({ open, onClose, indicators, onIndicatorsChange, mbi2ChartMinutes=5 }: Props) {
  const definitions = useFeatureDefinitions();
  const researchItems = useMemo(() => accountResearchIndicators(definitions), [definitions]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | null>('custom');
  const panelRef = useRef<HTMLDivElement>(null);
  /** 原位置的定位点：菜单本体浮在页面最外层，按它对齐「指标」按钮。 */
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [floating, setFloating] = useState(false);
  const positionRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef<{ pointerId: number; x: number; y: number; left: number; top: number; width: number; height: number; offsetX: number; offsetY: number } | null>(null);
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const panel = panelRef.current;
    if (!panel) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = panel.getBoundingClientRect();
    dragRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height, offsetX: positionRef.current.x, offsetY: positionRef.current.y };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.cursor = 'grabbing';
  };
  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !panelRef.current) return;
    const left = Math.max(8, Math.min(window.innerWidth - drag.width - 8, drag.left + e.clientX - drag.x));
    const top = Math.max(8, Math.min(window.innerHeight - drag.height - 8, drag.top + e.clientY - drag.y));
    positionRef.current = { x: drag.offsetX + left - drag.left, y: drag.offsetY + top - drag.top };
    panelRef.current.style.transform = `translate(${positionRef.current.x}px, ${positionRef.current.y}px)`;
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    e.currentTarget.style.cursor = '';
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) return;
    setCategoryFilter('custom');
    setSearch('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const handler = (e: MouseEvent) => {
        if (anchorRef.current?.closest('[data-chart-indicator-host]')?.querySelector('[data-chart-indicator-trigger]')?.contains(e.target as Node)) return;
        if (panelRef.current && !panelRef.current.contains(e.target as Node)) onClose();
      };
      document.addEventListener('mousedown', handler);
      cleanupRef.current = () => document.removeEventListener('mousedown', handler);
    }, 50);

    return () => {
      window.clearTimeout(timer);
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, [open, onClose]);

  /**
   * 【用户要求】2026-11-01「指标表卡上端可以叉掉的部位被挡住了」：菜单原先放在图表容器里（overflow-hidden），
   * 只按视口夹位置——页面往下滚时菜单被往上推出图表边界，标题栏和关闭按钮被裁掉、再被页面固定标题栏盖住。
   * 现在图表里的菜单挂到 body（fixed、最上层），按原位置的定位点对齐，并整张夹在视口内：标题栏始终可见，
   * 太高时只让列表滚动。页面滚动、缩放时跟着定位点重新摆放；拖动偏移保留并重新夹在视口内。
   */
  useLayoutEffect(() => {
    if (!open) { setFloating(false); return; }
    setFloating(!!anchorRef.current?.closest('[data-chart-indicator-host]'));
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !floating || !panelRef.current || !anchorRef.current) return;
    const panel = panelRef.current, anchor = anchorRef.current;
    const host = anchor.closest<HTMLElement>('[data-chart-indicator-host]');
    if (!host) return;
    const fit = () => {
      panel.style.transform = 'none';
      const boundary = host.querySelector<HTMLElement>('[data-chart-indicator-boundary]') ?? host;
      const at = anchor.getBoundingClientRect(), boundaryLeft = Math.max(8, boundary.getBoundingClientRect().left + 8);
      panel.style.maxWidth = `${Math.max(0, Math.min(384, at.right - boundaryLeft))}px`;
      panel.style.maxHeight = `${Math.max(0, window.innerHeight - 16)}px`;
      const width = panel.getBoundingClientRect().width;
      panel.style.left = `${at.right - width}px`;
      panel.style.top = `${at.top}px`;
      const fitted = panel.getBoundingClientRect();
      const left = Math.max(8, Math.min(window.innerWidth - fitted.width - 8, fitted.left + positionRef.current.x));
      const top = Math.max(8, Math.min(window.innerHeight - fitted.height - 8, fitted.top + positionRef.current.y));
      positionRef.current = { x: left - fitted.left, y: top - fitted.top };
      panel.style.transform = `translate(${positionRef.current.x}px, ${positionRef.current.y}px)`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    observer.observe(panel);
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { capture: true, passive: true });
    return () => { observer.disconnect(); window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit, { capture: true }); };
  }, [open, floating]);


  const availableCatalog = useMemo(() => [
    ...INDICATOR_CATALOG.map(item => {
      if (item.id===IMPULSE_1115_CHART_ID||item.id===GUARD_1115_CHART_ID||item.id===GUARD_PLUS_0_CHART_ID) return item;
      const spec = researchItems.find(spec => spec.id === item.id);
      const entry = supportsDbl5GuardVersion(spec) ? { ...item, guardVersionSelect:true } : item;
      const legacyId = item.id === 'CBI' ? 'cbi' : item.id === 'CBA-2' ? 'cba-2' : undefined;
      const def = definitions.find(def => def.id === (spec?.featureId ?? legacyId));
      const builtin = def && BUILTIN_FEATURES.find(d => d.id === def.id);
      return def ? { ...entry, nameZh: def.short !== builtin?.short ? def.short : item.nameZh, fullName: def.name !== builtin?.name ? def.name : item.fullName, description: spec?.core==='DBL5C'?IMPULSE_1115_CLASSIFICATION_DESCRIPTION:def.definition, detail: spec?.core==='DBL5C'?IMPULSE_1115_CLASSIFICATION_DESCRIPTION:def.formula !== builtin?.formula ? def.definition : item.detail ?? def.definition } : entry;
    }),
    ...researchItems.filter(item => item.id.startsWith('FEATURE_')).map(item => ({
      id: item.id, nameZh: item.short, fullName: item.name, nameEn: item.name, isOverlay:item.priceOverlay??false, ...(item.templateId?.startsWith('DBL5_1H')?{fixedInterval:'1h' as const}:{}),fixedPeriod:item.rawOnly&&(item.featureId.startsWith('six24-v1--')||item.featureId.startsWith('sbs_5m')||item.templateId?.startsWith('DBL5')), defaultPeriod: researchDefaultPeriod(item),
      rawOnly:item.rawOnly,avgDefault:item.rawOnly?undefined:supportsAverageWindow(item)?24:undefined,avgHint:supportsAverageWindow(item)?'普通 avg 与分段加权 avg₂ 的总窗口 N；均值仅用于盘面展示。':undefined,color: item.seller ? '#F6465D' : '#0ECB81', category: 'custom' as const, periodHint: '使用 Deep Dig 保存的公式和参数；保存后同步更新', periodUnit:item.parameterUnit??(['MBI','MBI_BEAR','CTBA','CTBA_BEAR','CTBA_12H','CTBA_12H_BEAR'].includes(item.templateId??'')?'根':'h'),
      description: item.core==='DBL5C'?IMPULSE_1115_CLASSIFICATION_DESCRIPTION:definitions.find(def => def.id === item.featureId)?.definition,classificationColors:item.core==='DBL5C',
      guardVersionSelect:supportsDbl5GuardVersion(item),
    })),
  ], [definitions, researchItems]);
  const filtered = useMemo(() => {
    let items = availableCatalog;
    if (categoryFilter === "selected") {
      items = items.filter(item => indicators.some(indicator => indicator.type === item.id));
    } else if (categoryFilter) {
      items = items.filter(i => i.category === categoryFilter);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      items = items.filter(
        item => (item.fullName?.toLowerCase().includes(q) ?? false) || item.nameZh.toLowerCase().includes(q) || item.nameEn.toLowerCase().includes(q) || item.id.toLowerCase().includes(q) ||
          (item.guardVersionSelect && GUARD_VERSION_CHOICES.some(choice=>choice.label.toLowerCase().includes(q)))
      );
    }
    return items;
  }, [search, categoryFilter, availableCatalog, indicators]);

  const toggleIndicator = (item: IndicatorCatalogItem, guardVersion?: Dbl5GuardVersion) => {
    const existing = indicators.find(i => i.type === item.id);
    if (existing) {
      onIndicatorsChange(indicators.filter(i => i.type !== item.id));
      return;
    }
    // 互斥的一组（DSP 与「只要副图」）：打开一项就关掉另一项，半衰期、均线时长与 Z 开关沿用原来的设置
    const rival = EXCLUSIVE_PAIRS[item.id];
    const replaced = rival ? indicators.find(i => i.type === rival) : undefined;
    const kept = replaced ? indicators.filter(i => i.type !== rival) : indicators;
    const research = researchItems.find(r => r.id === item.id);
    const avgHours = isNetPane(item.id) ? (replaced?.avgHours ?? definitions.find(d=>d.id===research?.featureId)?.avgHours ?? 12) : item.avgDefault == null ? undefined : (replaced?.avgHours ?? item.avgDefault);
    const zscore = item.id === 'DSP_Z' || (item.zHint != null && replaced?.zscore) ? true : undefined;
    const legacyDef = definitions.find(def => def.id === (item.id === 'CBI' ? 'cbi' : item.id === 'CBA-2' ? 'cba-2' : ''));
    const mbi2Feature=item.id==='MBI2'?'mbi2':item.id==='MBI2_BEAR'?'mbi2-bear':null;
    const mbi2Auto=!!mbi2Feature&&definitions.find(d=>d.id===mbi2Feature)?.MBI2_T_HOURS==null;
    const defaultPeriod = mbi2Auto?25*mbi2ChartMinutes/60:research ? researchDefaultPeriod(research) : legacyDef ? chartFeaturePeriod(legacyDef, item.defaultPeriod) : item.defaultPeriod;
    onIndicatorsChange([...kept, { type: item.id, ...(hasVadxComponent(item.id)?{smoothBars:3}:{}), ...(item.id==='TWO_ADX_RETURN'?{volumeWeight:0.1}:{}), ...(['ADX_SIGNED_RETURN','ADX_SIGNED_RETURN_ATR','TWO_ADX_RETURN'].includes(item.id) ? {returnWeight: replaced?.returnWeight ?? 10} : {}), period: replaced?.period ?? defaultPeriod, ...(['MBI2','MBI2_BEAR'].includes(item.id)?{mbi2AutoHours:mbi2Auto}:{}), ...(avgHours == null ? {} : { avgHours }), ...(zscore ? { zscore } : {}), ...(guardVersion ? {guardVersion} : {}), color: item.color, enabled: true }]);
  };

  const updateStrength=(strength:StrengthChartConfig)=>onIndicatorsChange(indicators.map(i=>i.type===(strength.marketId??STRENGTH_CHART)?{...i,strength}:i));
  const updateGuardVersion = (item: IndicatorCatalogItem, guardVersion?: Dbl5GuardVersion) => {
    if (!indicators.some(i => i.type === item.id)) {
      toggleIndicator(item,guardVersion);
      return;
    }
    onIndicatorsChange(indicators.map(i=>{
      if(i.type!==item.id)return i;
      const next={...i,enabled:true};
      if(guardVersion)next.guardVersion=guardVersion;
      else delete next.guardVersion;
      return next;
    }));
  };

  const updatePeriod = (id: string, period: number) => {
    onIndicatorsChange(indicators.map(i => i.type === id ? { ...i, period, ...(['MBI2','MBI2_BEAR'].includes(id)?{mbi2AutoHours:false}:{}) } : i));
  };
  const updateSmoothBars = (id:string, smoothBars?:number) => {
    onIndicatorsChange(indicators.map(i=>{
      if (i.type!==id) return i;
      const next={...i};
      if (smoothBars===undefined) delete next.smoothBars;
      else next.smoothBars=smoothBars;
      return next;
    }));
  };
  const updateReturnWeight = (id: string, returnWeight: number, field:'returnWeight'|'volumeWeight'|'ratioFloor'|'memoryBars'|'cusumK'|'netReferencePct'='returnWeight') => {
    onIndicatorsChange(indicators.map(i => i.type === id ? { ...i, [field]:returnWeight } : i));
  };
  const updateAvgHours = (id: string, avgHours: number) => {
    onIndicatorsChange(indicators.map(i => i.type === id ? { ...i, avgHours } : i));
  };
  const toggleZ = (id: string) => {
    onIndicatorsChange(indicators.map(i => i.type === id ? { ...i, zscore: !i.zscore } : i));
  };

  const togglePane = (id: string, visibility: CustomPaneVisibility) => {
    onIndicatorsChange(indicators.map(i => i.type === id ? { ...i, [visibility]: !paneVisible(i,visibility) } : i));
  };

  if (!open) return null;

  const investigation = categoryFilter === 'custom' || !categoryFilter
    ? researchItems.filter(isBackgroundIndicator).filter(item =>
      ('背景调查 安检 5m ' + item.name + ' ' + item.id + ' ' + item.core).toLowerCase().includes(search.trim().toLowerCase()))
    : [];
  const missingSelections = categoryFilter === 'selected'
    ? indicators.filter(ind => !availableCatalog.some(item => item.id === ind.type) && ind.type.toLowerCase().includes(search.trim().toLowerCase()))
    : [];
  const overlays = categoryFilter==='custom'?[]:filtered.filter(i => i.isOverlay);
  const oscillators = filtered.filter(i => !i.isOverlay);
  const customGroups = categoryFilter === 'custom' ? [
    ...CUSTOM_INDICATOR_GROUPS.map(group => ({ ...group, items: group.ids.flatMap(id => filtered.filter(item => item.id === id)) })),
    { key: 'six24', title:'24小时六段等权', note:'每段占 1/6。需完整 24 小时，适用 1、3、5、15 分钟图，原指标限 5 分钟的仍限 5 分钟。', items:filtered.filter(item=>item.id.startsWith('FEATURE_six24-v1--')) },
    { key: 'account', title: '自定义与副本', note: '独立保存的特征值，公式和参数与 Deep Dig 同步。', items: filtered.filter(item => item.id.startsWith('FEATURE_')&&!item.id.startsWith('FEATURE_six24-v1--')&&!CUSTOM_INDICATOR_GROUPS.some(group=>(group.ids as readonly string[]).includes(item.id))) },
  ].filter(group => group.items.length > 0) : null;
  const categories = ['custom', 'trend', 'momentum', 'volatility', 'volume', 'other'];
  const supportedCount = availableCatalog.filter(i => isSupported(i.id)).length;

  const panel = (
    <div
      ref={panelRef}
      data-indicator-menu-panel
      className={`${floating ? 'fixed' : 'absolute right-0 top-10'} z-[120] flex flex-col w-96 max-w-[min(24rem,calc(100vw-2rem))] rounded-lg border border-border bg-card shadow-2xl overflow-hidden origin-top`}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex shrink-0 items-center justify-between px-3 py-2.5 border-b border-border bg-card cursor-grab select-none touch-none"
        title="拖动标题栏移动卡片"
        onPointerDown={startDrag} onPointerMove={moveDrag}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      >
        <span className="text-sm font-semibold text-foreground">技术指标</span>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">{supportedCount}/{availableCatalog.length} 已支持</span>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors duration-100 ease-out active:scale-[0.9]">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="shrink-0 px-3 py-2 border-b border-border bg-card">
        <div className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-secondary/50 border border-border">
          <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            autoFocus
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索指标 (MACD / RSI / BOLL ...)"
            className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="text-muted-foreground hover:text-foreground">
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 px-3 py-1.5 border-b border-border overflow-x-auto bg-card">
        <button
          type="button"
          onClick={() => setCategoryFilter(null)}
          aria-pressed={!categoryFilter}
          className={`px-2 py-0.5 rounded text-[10px] font-medium transition-all duration-100 ease-out active:scale-[0.95] whitespace-nowrap ${
            !categoryFilter ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          全部
        </button>
        <button type="button" onClick={() => setCategoryFilter("selected")} aria-pressed={categoryFilter === "selected"}
          className="shrink-0 rounded px-2 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground">
          已选 {indicators.length}
        </button>
        {categories.map(cat => (
          <button
            type="button"
            key={cat}
            onClick={() => setCategoryFilter(cat)}
            aria-pressed={categoryFilter === cat}
            className={`px-2 py-0.5 rounded text-[10px] font-medium transition-all duration-100 ease-out active:scale-[0.95] whitespace-nowrap ${
              categoryFilter === cat ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {CATEGORY_LABELS[cat]?.split(' · ')[0] || cat}
          </button>
        ))}
      </div>

      <div className="max-h-[60vh] min-h-0 flex-auto overflow-y-auto bg-card">
        {missingSelections.map(ind => <button key={ind.type} type="button" className="flex w-full items-center justify-between px-3 py-2 text-xs hover:bg-muted"
          aria-label={`移除 ${ind.type}`} onClick={() => onIndicatorsChange(indicators.filter(item => item.type !== ind.type))}>
          {ind.type}<X aria-hidden className="h-3.5 w-3.5" />
        </button>)}
        {filtered.length === 0 && !investigation.length && missingSelections.length === 0 && (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">未找到匹配的指标</div>
        )}

        {INDICATOR_CATALOG?.length > 0 && overlays.length > 0 && (
          <>
            <div className="px-3 py-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider bg-secondary border-b border-border sticky top-0 z-10">
              主图叠加 · Overlays ({overlays.length})
            </div>
            {overlays.map(item => (
              <IndicatorRow key={item.id} item={item} indicators={indicators} onToggle={toggleIndicator} onUpdatePeriod={updatePeriod} onUpdateAvgHours={updateAvgHours} onUpdateSmoothBars={updateSmoothBars} onUpdateReturnWeight={updateReturnWeight} onToggleZ={toggleZ} onTogglePane={togglePane} onUpdateGuardVersion={updateGuardVersion} onStrength={updateStrength} />
            ))}
          </>
        )}

        {customGroups?.map(group => (
          <section key={group.title} aria-label={group.title}>
            <div className="sticky top-0 z-10 border-y border-border bg-secondary px-3 py-2">
              <div className="text-[11px] font-semibold text-foreground">{group.title} <span className="text-muted-foreground">({group.items.length})</span></div>
              <p className="mt-0.5 text-[10px] leading-4 text-muted-foreground" title={'detail' in group ? group.detail : group.note}>{group.note}</p>
            </div>
            {group.items.map(item => <IndicatorRow key={item.id} item={item} indicators={indicators} onToggle={toggleIndicator} onUpdatePeriod={updatePeriod} onUpdateAvgHours={updateAvgHours} onUpdateSmoothBars={updateSmoothBars} onUpdateReturnWeight={updateReturnWeight} onToggleZ={toggleZ} onTogglePane={togglePane} onUpdateGuardVersion={updateGuardVersion} onStrength={updateStrength} />)}
          </section>
        ))}
        {!customGroups && INDICATOR_CATALOG?.length > 0 && oscillators.length > 0 && (
          <>
            <div className="px-3 py-1.5 text-[10px] font-medium text-muted-foreground uppercase tracking-wider bg-secondary border-b border-border sticky top-0 z-10">
              副图指标 · Sub-pane ({oscillators.length})
            </div>
            {oscillators.map(item => (
              <IndicatorRow key={item.id} item={item} indicators={indicators} onToggle={toggleIndicator} onUpdatePeriod={updatePeriod} onUpdateAvgHours={updateAvgHours} onUpdateSmoothBars={updateSmoothBars} onUpdateReturnWeight={updateReturnWeight} onToggleZ={toggleZ} onTogglePane={togglePane} onUpdateGuardVersion={updateGuardVersion} onStrength={updateStrength} />
            ))}
          </>
        )}
        {investigation.length>0 && <section aria-label="安检背景调查指标" className="border-t border-border">
          <div className="bg-secondary px-3 py-2 text-[11px] font-medium">背景调查 · 5 分钟</div>
          <p className="px-3 pt-2 text-[10px] text-muted-foreground">在新页面设置标的、止损和对照池，运行调查后查看指标。</p>
          {investigation.map(item=><a key={item.id} href={'/journal/deep-dig?background='+item.id} target="_blank" rel="noopener noreferrer"
            className="block px-3 py-2 text-xs hover:bg-muted hover:underline">{item.name}<span aria-hidden> ↗</span></a>)}
        </section>}
      </div>

      <div className="shrink-0 px-3 py-2 border-t border-border flex items-center justify-between bg-card">
        <span className="text-[10px] text-muted-foreground">
          已启用 {indicators.length} 个指标
          {/* 线上跑的是哪一版：对照提交说明里的版本戳，就知道 Lovable 发布了没有 */}
          <span className="ml-2 font-mono text-muted-foreground/70" data-testid="indicator-menu-build" title="当前页面的版本戳">{BUILD_STAMP.replace('veil-build:', '版本 ')}</span>
        </span>
        <span className="text-[10px] text-muted-foreground">显示 {filtered.length} / {availableCatalog.length}</span>
      </div>
    </div>
  );
  return <>
    <span ref={anchorRef} aria-hidden data-indicator-menu-anchor className="pointer-events-none absolute right-0 top-full h-0 w-0"/>
    {floating && typeof document !== 'undefined' ? createPortal(panel, document.body) : panel}
  </>;
}

const IndicatorRow = forwardRef<HTMLDivElement, {
  item: IndicatorCatalogItem;
  indicators: IndicatorConfig[];
  onToggle: (item: IndicatorCatalogItem) => void;
  onUpdatePeriod: (id: string, period: number) => void;
  onUpdateSmoothBars: (id:string, smoothBars?:number) => void;
  onUpdateReturnWeight: (id: string, weight: number, field?:'returnWeight'|'volumeWeight'|'ratioFloor'|'memoryBars'|'cusumK'|'netReferencePct') => void;
  onUpdateAvgHours: (id: string, avgHours: number) => void;
  onToggleZ: (id: string) => void;
  onTogglePane: (id: string, visibility: CustomPaneVisibility) => void;
  onStrength:(config:StrengthChartConfig)=>void;
  onUpdateGuardVersion: (item: IndicatorCatalogItem, version?: Dbl5GuardVersion) => void;
}>(function IndicatorRow({ item, onStrength, indicators, onToggle, onUpdatePeriod, onUpdateAvgHours, onUpdateSmoothBars, onUpdateReturnWeight, onToggleZ, onTogglePane, onUpdateGuardVersion }, ref) {
  const active = indicators.find(i => i.type === item.id);
  const supported = isSupported(item.id);
  const custom = item.category === 'custom';
  const [descriptionOpen, setDescriptionOpen] = useState(false);

  const plainFiveMinute = ['TREND_MATURITY','TREND_CUSUM','ADX_SIX', CLEAN_ACCELERATION_1116_ID, IMPULSE_5M_ID, IMPULSE_1115_CHART_ID, IMPULSE_1115_CLASSIFICATION_CHART_ID, GUARD_1115_CHART_ID, GUARD_PLUS_0_CHART_ID].includes(item.id);
  return (
    <div
      ref={ref}
      className="flex flex-wrap items-center justify-between gap-y-1 px-3 py-2 hover:bg-accent/30 transition-colors duration-100 ease-out cursor-pointer group"
      onClick={() => onToggle(item)}
    >
      <div className="flex items-center gap-2.5 flex-1 basis-48 min-w-0">
        {item.classificationColors?<span aria-label="一类绿色线，二类橙色线" className="flex w-4 shrink-0 flex-col gap-1"><span className="h-0.5 w-full" style={{background:IMPULSE_1115_CLASS_COLORS[1]}}/><span className="h-0.5 w-full" style={{background:IMPULSE_1115_CLASS_COLORS[2]}}/></span>:<span className="w-2 h-2 rounded-full shrink-0" style={{ background: item.color }} />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <button type="button" aria-pressed={!!active}
              onClick={e => { e.stopPropagation(); onToggle(item); }}
              className="text-left text-xs font-medium leading-4 text-foreground">{item.nameZh}</button>
            {custom && (
              <button
                type="button"
                aria-label={`${item.nameZh} 说明`}
                aria-expanded={descriptionOpen}
                onClick={e => { e.stopPropagation(); setDescriptionOpen(open => !open); }}
                title={descriptionOpen ? '收起说明' : '查看说明'}
                className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/35 transition-colors hover:text-muted-foreground focus-visible:outline-none focus-visible:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              >
                <CircleHelp aria-hidden className="h-3 w-3" strokeWidth={1.5}/>
              </button>
            )}
            {!supported && (
              <span className="text-[8px] px-1 py-0 rounded bg-muted text-muted-foreground leading-tight">优化中</span>
            )}
          </div>
          {!custom && <span className="text-[10px] text-muted-foreground">{item.nameEn}</span>}
          {!custom && item.description && (
            // 【用户要求】在旁边注明定义；悬停给出完整计算步骤
            <span className="mt-0.5 block whitespace-normal text-[10px] leading-4 text-muted-foreground/90" title={item.detail}>{item.description}</span>
          )}
        </div>
      </div>

      <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 shrink-0 max-w-full">
        {item.guardVersionSelect&&<select
          aria-label={`${item.nameZh} 防守线版本`}
          title="盘面防守线版本"
          className="max-w-full rounded border border-border bg-secondary px-1 py-0.5 text-[11px] text-foreground"
          value={active?.guardVersion??''}
          onClick={e=>e.stopPropagation()}
          onChange={e=>onUpdateGuardVersion(item,GUARD_VERSION_CHOICES.find(choice=>choice.id===e.target.value)?.id)}
        >
          <option value="">防守线 · 跟随研究定义</option>
          {GUARD_VERSION_CHOICES.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select>}
        {active ? (
          <>
            {isNetPane(item.id)&&<span className="text-[10px]">5m 累积</span>}
            {item.id===STRENGTH_CHART||isMarketAdx(item.id)?null:item.fixedPeriod?<span className="text-[10px] text-muted-foreground"
              title={item.id===IMPULSE_5M_ID?IMPULSE_5M_VERSION:plainFiveMinute?item.description:'在 Deep Dig 的定义参数中设置'}>
              {item.id.startsWith('FEATURE_six24-v1--')?'24h · 六段':plainFiveMinute?'5m':`${item.fixedInterval??'5m'} · 定义参数`}
            </span>:<ParamInput
              value={active.period}
              parse={v => { if(hasVadxComponent(item.id)||isSmoothAdx(item.id)) return positiveBars(v); const n = accountResearchIndicators().some(r => r.id === item.id) ? Number(v) : parseInt(v); return Number.isFinite(n) && n > 0 && (!['MBI','MBI_BEAR','CTBA','CTBA_BEAR','CTBA_12H', 'CTBA_12H_BEAR'].includes(item.id) || Number.isSafeInteger(n)) ? n : null; }}
              onCommit={n => onUpdatePeriod(item.id, n)}
              title={item.periodHint}
              label={`${item.nameZh} 参数`}
            />}
            {!item.fixedPeriod&&item.periodUnit && <span className="-ml-1 text-[10px] text-muted-foreground">{item.periodUnit}</span>}
            {isNetPane(item.id)&&<>
              <label className="inline-flex items-center gap-1 text-[10px]">滚动
                <ParamInput value={active.avgHours??12} label={item.nameZh+' 滚动小时'} title="含当前的同币历史窗口（小时）"
                  parse={v=>Number.isFinite(+v)&&+v>0?+v:null} onCommit={v=>onUpdateAvgHours(item.id,v)}/>h
              </label>
              <label className="inline-flex items-center gap-1 text-[10px]">参考
                <ParamInput value={active.netReferencePct??(item.id===NET_DD?55:95)} label={item.nameZh+' 参考百分比'} title="独立参考线，不改变捕捞阈值"
                  parse={v=>v.trim()&&Number.isFinite(+v)&&+v>=0&&(item.id===NET_DD||+v<=100)?+v:null}
                  onCommit={v=>onUpdateReturnWeight(item.id,v,'netReferencePct')}/>%
              </label>
            </>}
            {(item.id==='TREND_CUSUM'||item.id==='TREND_MATURITY') && <label className="inline-flex items-center gap-1 text-[10px]">偏移 K
              <ParamInput value={active.cusumK??(item.id==='TREND_MATURITY'?5:0)} label={item.id==='TREND_MATURITY'?'成熟度偏移 K':'CUSUM 偏移 K'} title="每根扣除的方向分，0 ≤ K < 100"
                parse={raw=>raw.trim() && Number(raw)>=0 && Number(raw)<100 ? Number(raw) : null}
                onCommit={k=>onUpdateReturnWeight(item.id,k,'cusumK')}/>
            </label>}
            {hasVadxComponent(item.id) && <>
              <span className="text-[10px] text-muted-foreground">{item.id!=='PRICE_VADX'?'VADX 平滑 S':'平滑 S'}</span>
              <ParamInput value={active.smoothBars??3} label={item.nameZh+' 平滑根数'}
                parse={positiveBars} onCommit={s=>onUpdateSmoothBars(item.id,s)} title="独立的 Wilder 平滑根数，默认 3，1 表示直通"/>
            </>}
            {isSmoothAdx(item.id) && <>
              <label className="inline-flex items-center gap-1 text-[10px]">
                <input type="checkbox" aria-label={item.nameZh+' 平滑跟随周期'} checked={active.smoothBars==null}
                  onChange={e=>onUpdateSmoothBars(item.id,e.target.checked?undefined:active.period)}/>
                平滑跟随周期
              </label>
              {active.smoothBars!=null && <ParamInput value={active.smoothBars} label={item.nameZh+' 平滑根数'}
                parse={positiveBars} onCommit={s=>onUpdateSmoothBars(item.id,s)} title="成交量分项的 Wilder 平滑根数 S，1 表示直通"/>}
            </>}
            {item.id==='VOLUME_MEMORY' && <label className="flex items-center gap-1 text-[10px]">记忆周期
              <ParamInput value={active.memoryBars??14} label={item.nameZh+' 记忆周期'} title="记忆周期须为正整数" parse={positiveBars}
                onCommit={w=>onUpdateReturnWeight(item.id,w,'memoryBars')}/>
            </label>}
            {(item.id==='VOLUME_EFFICIENCY'||item.id==='VOLUME_ABUNDANCE'||item.id==='VOLUME_MEMORY') && ([['returnWeight','正量权重',1.5],['volumeWeight','负量权重',0.5],['ratioFloor','最小分母',1]] as const).map(([field,title,fallback])=>
              <label key={field} className="flex items-center gap-1 text-[10px]">{title}
                <ParamInput value={active[field]??fallback} label={item.nameZh+' '+title} title={title+'须大于零'}
                  parse={raw=>Number.isFinite(Number(raw))&&Number(raw)>0?Number(raw):null}
                  onCommit={w=>onUpdateReturnWeight(item.id,w,field)}/>
              </label>)}
            {item.id==='TWO_ADX_RETURN' && <>
              <span className="text-[10px] text-muted-foreground">成交量权重</span>
              <ParamInput value={active.volumeWeight ?? 0.1} label={item.nameZh+' 成交量权重'}
                title="单根成交量相对 N 根前的百分比变化，按价格赋方向后乘权重，可设为 0"
                parse={raw => raw.trim() && Number.isFinite(Number(raw)) && Number(raw) >= 0 ? Number(raw) : null}
                onCommit={weight => onUpdateReturnWeight(item.id, weight,'volumeWeight')} />
            </>}
            {['ADX_SIGNED_RETURN','ADX_SIGNED_RETURN_ATR','TWO_ADX_RETURN'].includes(item.id) && <>
              <span className="text-[10px] text-muted-foreground">{item.id==='TWO_ADX_RETURN'?'价格涨跌幅权重':'涨跌幅权重'}</span>
              <ParamInput value={active.returnWeight ?? 10} label={item.nameZh+' 涨跌幅权重'}
                title="区间每涨跌 1% 对应的加减分，可设为 0"
                parse={raw => raw.trim() && Number.isFinite(Number(raw)) && Number(raw) >= 0 ? Number(raw) : null}
                onCommit={weight => onUpdateReturnWeight(item.id, weight)} />
            </>}
            {(item.avgDefault != null || AVG_HIGHLIGHT_SPECS.some(spec => spec.id === item.id)) && (
              <>
                <span className="ml-0.5 text-[10px] text-muted-foreground" title={item.avgHint}>{hasSignedSums(item.id)?'均值及累积':'avg'}</span>
                <ParamInput
                  value={active.avgHours ?? item.avgDefault ?? 24}
                  parse={v => { const n = Number(v); return v.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null; }}
                  onCommit={n => onUpdateAvgHours(item.id, n)}
                  title={item.avgHint ?? '普通 avg 与分段加权 avg2 的总窗口 N；高亮界限按评分前30标的全历史分别校准并缓存'}
                  label={`${item.nameZh} 均线时长 N（小时）`}
                />
                <span className="-ml-1 text-[10px] text-muted-foreground">h</span>
              </>
            )}
            {item.zHint != null && (
              <button
                type="button"
                aria-pressed={!!active.zscore}
                aria-label={`${item.nameZh} 用波动率归一化版`}
                title={item.zHint}
                onClick={e => { e.stopPropagation(); onToggleZ(item.id); }}
                className={`h-[18px] rounded px-1.5 font-mono text-[10px] leading-none border transition-colors ${active.zscore ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
              >
                Z
              </button>
            )}
            {item.category === 'custom' && !item.rawOnly && ([
              ['showRaw', '原值', '原值'], ['showAverage', 'avg', 'avg_x'], ['showAverage2', 'avg₂', 'avg_x_2'],
              ...(hasSignedSums(item.id)?signedSumsFor(item.id).map(x=>[x.visibility,x.label,x.label] as const):[]),
            ] as const).map(([visibility, label, accessibleLabel]) => {
              const visible = paneVisible(active,visibility);
              return <button key={visibility}
                type="button" aria-pressed={visible} aria-label={`${item.nameZh} 显示 ${accessibleLabel}`}
                title={visibility==='showPositiveRatio'?'累积纯正值 ÷ |累积纯负值|，无负值时留空':`${visible ? '隐藏' : '恢复'}${label}副图`}
                onClick={e => { e.stopPropagation(); onTogglePane(item.id, visibility); }}
                className={`h-[18px] rounded border px-1.5 font-mono text-[10px] leading-none transition-colors ${visible ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
              >{label}</button>;
            })}
            <Check className="w-3.5 h-3.5 text-primary" />
          </>
        ) : (
          <Plus className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
        )}
      </div>
      {active && item.id==='BSS' && <div className="basis-full text-[10px] text-muted-foreground">
        查看排名请在「累积强度」中选择 BSS，可显示百分位、绝对排名和排名变化。
      </div>}
      {active && isMarketAdx(item.id)&&<div className="basis-full min-w-0 space-y-2 cursor-default py-1" onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
        <label className="flex items-center gap-2 text-xs">副图读数
          <select aria-label={item.nameZh+' 副图读数'} className="rounded border bg-background px-2 py-1"
            value={active.strength?.marketMetric??'MKT_ADX'}
            onChange={e=>onStrength({...active.strength,marketId:item.id,marketMetric:e.target.value})}>
            {marketChoices(item.id).map(m=><option key={m.name} value={m.name}>{m.label}</option>)}
          </select>
        </label>
        <FishMetricTimeFields label={item.nameZh} definition={marketDefinitions.find(d=>d.id===item.id)}
          metric={active.strength?.marketMetric??'MKT_ADX'} time={active.strength?.time}
          onChange={time=>onStrength({...active.strength,marketId:item.id,time})}/>
      </div>}
      {active && item.id===STRENGTH_CHART && <div className="basis-full min-w-0 cursor-default py-1 space-y-2"
        onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
        <div className="flex flex-wrap gap-2 text-xs">
          {strengthLines.map(line=>{
            const checked=selectedStrengthLines(active.strength).includes(line);
            return <label key={line.key} className="inline-flex items-center gap-1">
              <input type="checkbox" aria-label={'累积强度 '+line.title} checked={checked} style={{accentColor:line.color}}
                onChange={()=>onStrength({...active.strength,lines:{...active.strength?.lines,[line.key]:!checked}})}/>
              {line.title}
            </label>;
          })}
        </div>
        {!selectedStrengthLines(active.strength).length&&<p className="text-xs text-muted-foreground">请选择要显示的副图</p>}
        <FishMetricTimeFields label="累积强度" definition={strengthDefinition}
          metric={active.strength?.lines?.change?'STRENGTH_CHANGE':selectedStrengthLines(active.strength).some(l=>l.key!=='value')?'STRENGTH_PERCENTILE':'STRENGTH'}
          time={active.strength?.time} onChange={time=>onStrength({...active.strength,time})}/>
      </div>}
      {custom && descriptionOpen && (
        <div
          className="basis-full pl-[18px] pr-1 pt-1 text-[10px] leading-4 text-muted-foreground cursor-text"
          onClick={e => e.stopPropagation()}
        >
          {(!item.classificationColors||item.fullName&&item.fullName!==item.nameZh)&&<p className="font-medium text-foreground/85">{item.fullName ?? item.nameZh}</p>}
          {!item.classificationColors&&<p className="mt-0.5">{item.nameEn}</p>}
          {item.description && <p className="mt-1 whitespace-normal" title={item.detail}>{item.description}</p>}
        </div>
      )}
    </div>
  );
});

IndicatorRow.displayName = 'IndicatorRow';

function positiveBars(v:string) { const n=Number(v); return Number.isSafeInteger(n)&&n>0?n:null; }

/**
 * 参数框：输入过程中保留草稿（清空、打到一半不会被弹回默认值），是有效数字才生效；失焦时复原为当前生效的值。
 */
function ParamInput({ value, parse, onCommit, title, label }: {
  value: number;
  parse: (raw: string) => number | null;
  onCommit: (n: number) => void;
  title?: string;
  label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      aria-label={label}
      value={draft ?? String(value)}
      onChange={e => {
        e.stopPropagation();
        setDraft(e.target.value);
        const n = parse(e.target.value);
        if (n != null && n !== value) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
      onClick={e => e.stopPropagation()}
      title={title}
      className="w-12 px-1 py-0.5 rounded text-[10px] font-mono text-right bg-secondary border border-border text-foreground"
    />
  );
}
