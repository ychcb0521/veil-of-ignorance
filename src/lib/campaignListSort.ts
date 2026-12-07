import { computeEntryEffectiveRisePct, computeGeometricGrowth, geometricGrowthBinValue, unitRiseBinValue, unitUsdBinValue } from '@/lib/campaignUnitProfit';
import { isMirrorStaticBreakevenCampaign } from './campaignBreakeven';
import { compactExecutionWearR } from '@/lib/campaignExecutionWear';
import type { CampaignCardData } from '@/lib/campaignListCache';
import { campaignMainAddCount, computeAddEfficiency, computeMainPriceEfficiency } from '@/lib/campaignMainPriceChange';
import { computeUnrealizedPriceChangePct } from '@/lib/campaignPnlOverview';
import { campaignAchievedMirrorTp, mirrorTpRank } from '@/lib/mirrorTpSummary';
import { campaignOperationTime } from '@/lib/objectiveOperationTime';
import { computeCampaignPositionAmplification } from '@/lib/campaignPositionAmplification';
import { computeCampaignGeometricMetrics, computeEffectivePriceChangeMultiple, computeMagicB, type CampaignGeometricMetrics } from '@/lib/campaignGeometricMetrics';
import type { TradeCampaign, TradeJournal } from '@/types/journal';
import { resolveUnifiedMagicB } from '@/lib/campaignB';
import { beijingDayKey } from '@/lib/campaignOperationRange';

/**
 * 交易战役列表的排序：每个排序项是一个独立的比较器，排序链按次序依次比较。
 *
 * 【用户要求】「排序方式那里的功能更全面一些，比如可以同时选用两个（及以上）……先让镜像止盈的排序固定下来，
 * 然后在此基础上再排序『加仓效用』」。规则：
 *   · 进不进列表只由第一级决定（与原来单级排序的过滤完全一致）；
 *   · 第一级打平时按第二级比较，再打平看第三级……各级都打平后，退回第一级原有的那串并列裁决；
 *   · 第二级起算不出的战役留在本档、排到本档末尾（不论这一级是升序还是降序）；
 *   · 只有一级时，结果与原来的单级排序逐位相同（见 campaignListSort.parity 测试）。
 *
 * 【用户反馈】「多级排序从第二级开始，排序似乎不起作用了」——线上约 300 场逐位核对过，排序本身没有错：
 * 第一级是连续数值指标（盈亏比、涨跌幅……）时几乎没有并列（274 场 273 档），第二级根本没有可排的余地；
 * 第一级是镜像止盈 / 重要性 / 杠杆时第二级在档内起作用，但加仓效用这类只有四成战役算得出的项，其余六成都在档尾显示「—」。
 * 【用户已定】连续指标作第一级、链上不止一级时先按四分位分成四档（resolveSortBinning），同档内再按后面各级排；
 * 分档按封面显示精度取整（sortBinValue），档界就是那一档里最小的读数（quartileThresholds）——封面读数相同的战役必在同一档，
 * 档界显示出来对每张封面都字面成立。
 * 排序链上每一级标出「本级排了 N 场」（describeSortLevelEffects），一眼看得出第二级有没有起作用：
 * 只数真分出了先后的组，并列的一组读数全相同（镜像止盈某档里全是 5 星、全是 10x）不算排了，记进 tied。
 */
export type CampaignSortMode =
  | 'importance'
  | 'time'
  | 'captureRate'
  | 'expectedDrawdownPct'
  | 'arithmeticExpectancy'
  | 'geometricExpectancy'
  | 'mirrorTp'
  | 'leverage'
  | 'mainPriceChange'
  | 'mainPriceEfficiency'
  | 'unrealizedPriceChangePct'
  | 'addEfficiency'
  | 'addCount'
  | 'positionAmplification'
  | 'positionGeometricMultiple'
  | 'positionGeometricMultipleTheoretical'
  | 'effectivePriceChangePct'
  | 'effectivePriceChangeMultiple'
  | 'magicB'
  | 'unitRise'
  | 'unitProfit'
  | 'executionWear'
  | 'positionProfit'
  | 'initialExpectedMaxLoss'
  | 'realizedPnl'
  | 'peakPriceChange'
  | 'dynamicMaxDrawdownPct'
  | 'staticMaxDrawdownPct'
  | 'alpha';
export type CampaignSortDirection = 'asc' | 'desc';

/** 排序链的一级：按哪一项、哪个方向。 */
export type CampaignSortLevel = {
  mode: CampaignSortMode;
  /** 本级显示的方向；follow（界面称“双向”）恒等于上一级方向（由 normalizeSortChain 维持）。 */
  direction: CampaignSortDirection;
  /** 第二级起可选“双向”：不以本级指标打乱上一级，而按上一级原始读数继续排。 */
  follow?: true;
};

/** 排序链：至少一级，各级的排序项互不重复；第一级就是原来单级排序的 mode / direction。 */
export type CampaignSortChain = readonly CampaignSortLevel[];

export const CAMPAIGN_SORT_MODES: readonly CampaignSortMode[] = [
  'time',
  'expectedDrawdownPct',
  'effectivePriceChangePct',
  'addCount',
  'positionGeometricMultiple',
  'magicB',
  'captureRate',
  'executionWear',
  'geometricExpectancy',
  'initialExpectedMaxLoss',
  'realizedPnl',
  'positionAmplification',
  'addEfficiency',
  'arithmeticExpectancy',
  'unitRise',
  'unitProfit',
  'positionProfit',
  'mainPriceChange',
  'mainPriceEfficiency',
  'peakPriceChange',
  'unrealizedPriceChangePct',
  'dynamicMaxDrawdownPct',
  // 【用户要求】2026-10-26 静态最大回撤放在动态最大回撤后面
  'staticMaxDrawdownPct',
  'mirrorTp',
  'leverage',
  'importance',
  'alpha',
];

export function isCampaignSortMode(value: unknown): value is CampaignSortMode {
  return value === 'captureRate' || (typeof value === 'string' && (CAMPAIGN_SORT_MODES as readonly string[]).includes(value));
}

/**
 * 连续数值指标：作第一级且链上不止一级时先按四分位分档（见 resolveSortBinning）。
 * 镜像止盈 / 重要性 / 杠杆倍数 / 字母本来就是分档的；操作时间按【用户已定】的清单不在其列。
 */
export const CONTINUOUS_SORT_MODES: ReadonlySet<CampaignSortMode> = new Set<CampaignSortMode>([
  'initialExpectedMaxLoss', 'realizedPnl', 'peakPriceChange', 'dynamicMaxDrawdownPct', 'staticMaxDrawdownPct',
  'expectedDrawdownPct',
  'mainPriceChange',
  'mainPriceEfficiency',
  'unrealizedPriceChangePct',
  'captureRate',
  'addEfficiency',
  'positionAmplification',
  'positionGeometricMultiple',
  'positionGeometricMultipleTheoretical',
  'effectivePriceChangePct',
  'effectivePriceChangeMultiple',
  'magicB',
  'unitRise',
  'unitProfit',
  'positionProfit',
  'executionWear',
  'geometricExpectancy',
  'arithmeticExpectancy',
]);

export function isContinuousSortMode(mode: CampaignSortMode): boolean {
  return CONTINUOUS_SORT_MODES.has(mode);
}

/** 这条链要不要给第一级分档：链上不止一级，且第一级是连续数值指标。只有一级时永远不分档。 */
export function sortChainBinsFirstLevel(chain: CampaignSortChain): boolean {
  return chain.length > 1 && isContinuousSortMode(chain[0].mode);
}

/** 新选中一项时的默认方向：字母 A→Z，其余从大到小。 */
export function defaultSortDirection(mode: CampaignSortMode): CampaignSortDirection {
  return mode === 'alpha' ? 'asc' : 'desc';
}

export const DEFAULT_CAMPAIGN_SORT_CHAIN: CampaignSortChain = [{ mode: 'time', direction: 'desc' }];

/** 列表页排序依赖的行：封面数据 + 依赖全表统计的两个期望。 */
export type CampaignSortRow = CampaignCardData & {
  arithmeticExpectancy: number | null;
  geometricExpectancy: number | null;
};

// ─── 单场读数（卡片、散点图与排序共用） ─────────────────────────────────────────

/** 自评（importance_weight）的五点量表：1 非常差 … 5 非常好；0 = 未评。 */
export const SELF_RATING_LABELS = ['非常差', '很差', '一般', '很好', '非常好'] as const;

/** 自评分值的文字；0 或越界时 null（未评）。 */
export function selfRatingLabel(score: number): string | null {
  return SELF_RATING_LABELS[score - 1] ?? null;
}

export function importanceValue(campaign: Pick<TradeCampaign, 'importance_weight'>): number {
  const value = Number(campaign.importance_weight);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(5, Math.round(value)));
}

function campaignSortTime(row: CampaignCardData): number {
  return campaignOperationTime(row.legs, row.tradeRecords, row.campaign) ?? 0;
}

function pnlSortValue(campaign: Pick<TradeCampaign, 'final_realized_pnl'>): number {
  const value = Number(campaign.final_realized_pnl);
  return Number.isFinite(value) ? value : Number.NaN;
}

/** Original signed net-PnL / initial-risk ratio, stored in percentage units. */
export function rowPayoffRatio(row: Pick<CampaignCardData, 'profitCaptureRatio'>): number | null {
  return row.profitCaptureRatio != null && Number.isFinite(row.profitCaptureRatio) ? row.profitCaptureRatio / 100 : null;
}

/** 每场战役的镜像止盈排序权重（成交判定 + 盈亏比 → mirrorTpRank）。 */
export function rowMirrorTpRank(row: CampaignCardData): number {
  return mirrorTpRank(
    campaignAchievedMirrorTp(row.legs, row.tradeRecords),
    rowPayoffRatio(row),
    row.campaign.final_realized_pnl ?? null,
  );
}

/**
 * 战役的杠杆倍数：以主力开仓那一刻记下的初始杠杆为准。
 * 老战役没记这个字段时退回各腿里最大的那个——持仓期内提过杠杆的，按它真正承担过的风险排。
 */
export function campaignLeverage(campaign: TradeCampaign, legs: TradeJournal[]): number {
  const initial = Number(campaign.initial_leverage);
  if (Number.isFinite(initial) && initial > 0) return initial;
  let max = 0;
  for (const leg of legs) {
    const value = Number(leg.leverage);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max;
}

/** 涨跌幅倍数 = 主力涨跌幅 ÷ 预期回撤（公式与说明见 computeMainPriceEfficiency，盈亏概览同一个函数）。 */
export function rowMainPriceEfficiency(row: Pick<CampaignCardData, 'mainPriceChangePct' | 'initialExpectedMaxDrawdownPct'>): number | null {
  return computeMainPriceEfficiency(row.mainPriceChangePct, row.initialExpectedMaxDrawdownPct);
}

/** 涨幅未兑现 = 峰值涨幅 − 涨跌幅。 */
export function rowUnrealizedPriceChangePct(row: Pick<CampaignCardData, 'mainPriceChangePct' | 'peakPriceChangePct' | 'initialExpectedMaxDrawdownPct'>): number | null {
  return computeUnrealizedPriceChangePct(row.mainPriceChangePct, row.peakPriceChangePct);
}

/** 加仓效用 = 盈亏比 ÷ 涨跌幅倍数（见 computeAddEfficiency）。 */
export function rowAddEfficiency(row: Pick<CampaignCardData, 'profitCaptureRatio' | 'liveAddCount' | 'legs' | 'mainPriceChangePct' | 'initialExpectedMaxDrawdownPct'>): number | null {
  // 【用户要求】没有加仓的战役不算加仓效用（campaignHasMainAdd，与盈亏概览同一个判断）
  if (rowAddCount(row) === 0) return null;
  return computeAddEfficiency(rowPayoffRatio(row), rowMainPriceEfficiency(row));
}

/** 加仓次数（成交过的加仓腿条数，见 campaignMainAddCount）：卡片、散点图与排序共用。 */
export function rowAddCount(row: Pick<CampaignCardData, 'legs' | 'liveAddCount'>): number {
  return row.liveAddCount ?? campaignMainAddCount(row.legs);
}

/** 没带现成读数的行（旧缓存、手工拼的行）按腿现算一次，按行对象缓存：行对象不变读数就不变。 */
const positionAmplificationCache = new WeakMap<object, number | null>();
const geometricMetricsCache = new WeakMap<object, CampaignGeometricMetrics>();
function rowGeometricMetrics(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords'>): CampaignGeometricMetrics {
  const cached = geometricMetricsCache.get(row);
  if (cached) return cached;
  let metrics: CampaignGeometricMetrics;
  try { metrics = computeCampaignGeometricMetrics(row.campaign, row.legs, row.tradeRecords); }
  catch { metrics = { effectivePriceChangePct: null, effectivePriceChangeMultiple: null, positionGeometricMultiple: null, geometricMetricBasis: { initialCoins: null, earlyReductionFraction: null, addRatios: null, finalExitPrice: null, lastSupport: null } }; }
  geometricMetricsCache.set(row, metrics);
  return metrics;
}
export function rowPositionGeometricMultiple(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'positionGeometricMultiple'>): number | null {
  return row.positionGeometricMultiple !== undefined ? row.positionGeometricMultiple : rowGeometricMetrics(row).positionGeometricMultiple;
}
export function rowPositionGeometricMultipleTheoretical(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'positionGeometricMultipleTheoretical'>): number | null {
  return row.positionGeometricMultipleTheoretical !== undefined ? row.positionGeometricMultipleTheoretical : rowGeometricMetrics(row).positionGeometricMultipleTheoretical ?? null;
}
export function rowEffectivePriceChangePct(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'effectivePriceChangePct'>): number | null {
  return row.effectivePriceChangePct !== undefined ? row.effectivePriceChangePct : rowGeometricMetrics(row).effectivePriceChangePct;
}

/** Relative rise is displayed/sorted as a multiple; the legacy cache field remains percentage points. */
export function rowRelativePriceChange(row: Parameters<typeof rowEffectivePriceChangePct>[0]): number | null {
  const percentage = rowEffectivePriceChangePct(row);
  return percentage == null || !Number.isFinite(percentage) ? null : percentage / 100;
}

export function rowEffectivePriceChangeMultiple(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'effectivePriceChangePct' | 'effectivePriceChangeMultiple' | 'initialExpectedMaxDrawdownPct'>): number | null {
  return row.effectivePriceChangeMultiple !== undefined ? row.effectivePriceChangeMultiple
    : computeEffectivePriceChangeMultiple(rowEffectivePriceChangePct(row), row.initialExpectedMaxDrawdownPct);
}

/** ΔP（单位涨幅）= F − Kₘ；建卡时算好，没有这个字段的行（旧缓存）现算。 */
export function rowUnitRise(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'unitRise'>): number | null {
  return row.unitRise !== undefined ? row.unitRise : rowGeometricMetrics(row).unitRise ?? null;
}
export function rowEntryEffectiveRisePct(row: Parameters<typeof rowUnitRise>[0]): number | null {
  return computeEntryEffectiveRisePct(rowUnitRise(row), rowGeometricMetrics(row).geometricMetricBasis.initialEntryPrice);
}

/** U（单位利润）= Q × ΔP。 */
/**
 * L_磨损（R，与盈亏比同一单位：÷ L₀）及其两部分：中途对冲的损益 + 最终对冲磨损（多空平仓价差、对冲委托/成交差、对冲数量差）。
 * 建卡时算好的字段优先；旧缓存 / 测试夹具没有时按腿现算（与几何指标同一份）。
 */
export function rowExecutionWear(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'executionWearR' | 'hedgeWearR'>): { total: number | null; hedge: number | null; other: number | null } {
  const cached = row.executionWearR !== undefined;
  const total = cached ? row.executionWearR ?? null : rowGeometricMetrics(row).executionWearR ?? null;
  const hedge = cached ? row.hedgeWearR ?? null : rowGeometricMetrics(row).hedgeWearR ?? null;
  if (total == null || !Number.isFinite(total)) return { total: null, hedge: null, other: null };
  const hedgePart = hedge != null && Number.isFinite(hedge) ? hedge : null;
  return { total, hedge: hedgePart, other: total - (hedgePart ?? 0) };
}
export function rowExecutionWearR(row: Parameters<typeof rowExecutionWear>[0]): number | null {
  return rowExecutionWear(row).total;
}
export function rowUnitProfit(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'unitProfit'>): number | null {
  return row.unitProfit !== undefined ? row.unitProfit : rowGeometricMetrics(row).unitProfit ?? null;
}
/** W（仓位利润）= U × 几何仓位。 */
export function rowPositionProfit(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'positionProfit'>): number | null {
  return row.positionProfit !== undefined ? row.positionProfit : rowGeometricMetrics(row).positionProfit ?? null;
}
/** W（理论）= U × 几何仓位（理论）。 */
export function rowPositionProfitTheoretical(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'positionProfitTheoretical'>): number | null {
  return row.positionProfitTheoretical !== undefined ? row.positionProfitTheoretical : rowGeometricMetrics(row).positionProfitTheoretical ?? null;
}

/** 几何期望方法一（排序、分档、散点图、统计概览用）= 1 + 0.1 × 盈亏比（与封面同一个盈亏比）。 */
export function rowGeometricGrowth(row: Pick<CampaignCardData, 'profitCaptureRatio'>): number | null {
  return computeGeometricGrowth(rowPayoffRatio(row));
}
/** 几何期望方法二 = 1 + 0.1 × 神奇的 b = 1 + 0.1 × 相对涨幅 × 几何仓位。 */
export function rowGeometricGrowthMagic(row: Parameters<typeof rowMagicB>[0]): number | null {
  return computeGeometricGrowth(rowMagicB(row));
}
/** 几何期望方法三 = 1 + 0.1 × 神奇的 b（理论）= 1 + 0.1 × 相对涨幅 × 几何仓位（理论）。 */
export function rowGeometricGrowthTheoretical(row: Parameters<typeof rowEffectivePriceChangePct>[0] & Parameters<typeof rowPositionGeometricMultipleTheoretical>[0]): number | null {
  return computeGeometricGrowth(computeMagicB(rowEffectivePriceChangePct(row), rowPositionGeometricMultipleTheoretical(row)));
}

export function rowMagicB(row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'magicB'> & {profitCaptureRatio?: number | null}): number | null {
  return resolveUnifiedMagicB(row.magicB !== undefined ? row.magicB : rowGeometricMetrics(row).magicB);
}

/**
 * 仓位放大 = 主方向总名义仓位 ÷ 主力开仓名义仓位（倍）：与盈亏概览同名项同一个算式（computePositionAmplification）。
 * 没有加仓时就是 1.00；读不出主力开仓名义仓位、或主方向一条成交的腿都没有时为 null。卡片、散点图、排序与导出共用。
 * 建卡时已经按详情页同一份挂单凭据算好（row.positionAmplification）；没有这个字段的行才在这里现算。
 */
export function rowPositionAmplification(
  row: Pick<CampaignCardData, 'campaign' | 'legs' | 'tradeRecords' | 'positionAmplification'>,
): number | null {
  if (row.positionAmplification !== undefined) return row.positionAmplification;
  if (positionAmplificationCache.has(row)) return positionAmplificationCache.get(row) ?? null;
  let value: number | null = null;
  // 只是一格展示读数：腿数据怪到算不下去时写「—」，不能让排序或整张列表跟着出错
  try {
    value = computeCampaignPositionAmplification(row.campaign, row.legs, row.tradeRecords);
  } catch { /* 算不出 */ }
  positionAmplificationCache.set(row, value);
  return value;
}

// ─── 比较的基本件 ─────────────────────────────────────────────────────────────

const CAMPAIGN_TITLE_COLLATOR = new Intl.Collator(['zh-Hans-CN', 'en'], {
  numeric: true,
  sensitivity: 'base',
});

function compareNumber(a: number, b: number, direction: CampaignSortDirection): number {
  return direction === 'asc' ? a - b : b - a;
}

function compareAlpha(
  a: Pick<TradeCampaign, 'title' | 'symbol'>,
  b: Pick<TradeCampaign, 'title' | 'symbol'>,
  direction: CampaignSortDirection,
): number {
  const aValue = (a.title || a.symbol || '').trim();
  const bValue = (b.title || b.symbol || '').trim();
  const result = CAMPAIGN_TITLE_COLLATOR.compare(aValue, bValue);
  return direction === 'asc' ? result : -result;
}

/** 两侧都有读数才按方向比；缺值（NaN / ±∞）不论方向都排在后面。 */
function compareFiniteMetric(
  aValue: number,
  bValue: number,
  direction: CampaignSortDirection,
): number {
  const aFinite = Number.isFinite(aValue);
  const bFinite = Number.isFinite(bValue);
  if (!aFinite && !bFinite) return 0;
  if (!aFinite) return 1;
  if (!bFinite) return -1;
  return compareNumber(aValue, bValue, direction);
}

function comparePnl(
  a: Pick<TradeCampaign, 'final_realized_pnl'>,
  b: Pick<TradeCampaign, 'final_realized_pnl'>,
  direction: CampaignSortDirection,
): number {
  return compareFiniteMetric(pnlSortValue(a), pnlSortValue(b), direction);
}

// ─── 每个排序项的独立比较器 ───────────────────────────────────────────────────

type RowCompare<T> = (a: T, b: T, direction: CampaignSortDirection) => number;

export type CampaignSortKey<T extends CampaignSortRow = CampaignSortRow> = {
  /** 作为第一级时这场战役进不进列表（与原来单级排序的过滤一致）。 */
  include: (row: T) => boolean;
  /** 这一项算不出：作为第二级及以后时排到本档末尾（不论方向）。 */
  missing: (row: T) => boolean;
  /** 这一项本身的比较（带方向）。 */
  compare: RowCompare<T>;
  /** 这一项作为第一级时原有的并列裁决（链上各级都打平后才用，方向取第一级的）。 */
  tieBreak: RowCompare<T>;
  /** 连续数值指标的读数（分档用）；算不出时 null。分档指标（镜像止盈 / 重要性 / 杠杆 / 字母 / 操作时间）没有。 */
  value?: (row: T) => number | null;
  /** 操作时间在多级排序中的北京时间自然日。 */
  day?: (row: T) => string | null;
};

function finite(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

export type OverviewExtraSortMode = 'initialExpectedMaxLoss' | 'realizedPnl' | 'peakPriceChange' | 'dynamicMaxDrawdownPct' | 'staticMaxDrawdownPct';
export const OVERVIEW_EXTRA_SORT_MODES: readonly OverviewExtraSortMode[] = ['initialExpectedMaxLoss', 'realizedPnl', 'peakPriceChange', 'dynamicMaxDrawdownPct', 'staticMaxDrawdownPct'];

/** 新增概览排序项直接复用已有概览/行情读数，不另算一套口径。 */
export function rowOverviewSortMetric(row: CampaignSortRow, mode: OverviewExtraSortMode): number | null {
  const value = mode === 'initialExpectedMaxLoss' ? (row.initialExpectedMaxLoss > 0 ? row.initialExpectedMaxLoss : null)
    : mode === 'realizedPnl' ? row.campaign.final_realized_pnl
    : mode === 'peakPriceChange' ? row.peakPriceChangePct
    : mode === 'dynamicMaxDrawdownPct' ? row.dynamicMaxDrawdownPct
    : row.staticMaxDrawdownPct;
  return finite(value) ? value : null;
}

/** 一次排序内按行缓存读数：比较器会对同一行反复取值（镜像止盈档位、加仓效用都要扫一遍腿）。 */
function memoizeByRow<T extends object, V>(read: (row: T) => V): (row: T) => V {
  const cache = new Map<T, V>();
  return row => {
    if (cache.has(row)) return cache.get(row) as V;
    const value = read(row);
    cache.set(row, value);
    return value;
  };
}

/**
 * 十二个排序项的比较器。每次排序新建一份：读数缓存只活在这一次排序里，行对象换了不会读到旧值。
 * compare + tieBreak 连起来，就是原来单级排序里这一项的那一整串比较，一个字不差。
 */
export function buildCampaignSortKeys<T extends CampaignSortRow>(): Record<CampaignSortMode, CampaignSortKey<T>> {
  const operationTime = memoizeByRow<T, number | null>(row => campaignOperationTime(row.legs, row.tradeRecords, row.campaign));
  const operationDay = memoizeByRow<T, string | null>(row => {
    const time = operationTime(row);
    return time == null ? null : beijingDayKey(time);
  });
  // 第一级沿用原口径：没有客观操作时间的战役记作 0（最早）
  const sortTime = (row: T) => operationTime(row) ?? 0;
  const importance = memoizeByRow<T, number>(row => importanceValue(row.campaign));
  const mirrorRank = memoizeByRow<T, number>(rowMirrorTpRank);
  const leverage = memoizeByRow<T, number>(row => campaignLeverage(row.campaign, row.legs));
  const mainPriceEfficiency = memoizeByRow<T, number | null>(rowMainPriceEfficiency);
  const unrealizedPriceChangePct = memoizeByRow<T, number | null>(rowUnrealizedPriceChangePct);
  const addEfficiency = memoizeByRow<T, number | null>(rowAddEfficiency);
  const addCount = memoizeByRow<T, number>(rowAddCount);
  const positionAmplification = memoizeByRow<T, number | null>(rowPositionAmplification);

  const importanceDesc = (a: T, b: T) => compareNumber(importance(a), importance(b), 'desc');
  const timeDesc = (a: T, b: T) => compareNumber(sortTime(a), sortTime(b), 'desc');
  const pnlDesc = (a: T, b: T) => comparePnl(a.campaign, b.campaign, 'desc');
  const alphaAsc = (a: T, b: T) => compareAlpha(a.campaign, b.campaign, 'asc');
  /** 大多数项的收尾：重要性 → 操作时间 → 字母。 */
  const importanceTimeAlpha = (a: T, b: T) => importanceDesc(a, b) || timeDesc(a, b) || alphaAsc(a, b);

  /** 数值项：缺值 = 读不出有限数；进列表 = 有读数。 */
  const metric = (
    read: (row: T) => number | null | undefined,
    tieBreak: RowCompare<T>,
  ): CampaignSortKey<T> => ({
    include: row => finite(read(row)),
    missing: row => !finite(read(row)),
    compare: (a, b, direction) => compareFiniteMetric(read(a) ?? Number.NaN, read(b) ?? Number.NaN, direction),
    tieBreak,
    value: row => {
      const value = read(row);
      return finite(value) ? value : null;
    },
  });

  const never = () => false;
  const always = () => true;
  const overviewMetric = (mode: OverviewExtraSortMode): CampaignSortKey<T> => ({
    ...metric(row => rowOverviewSortMetric(row, mode), importanceTimeAlpha), include: always,
  });

  return {
    initialExpectedMaxLoss: overviewMetric('initialExpectedMaxLoss'),
    realizedPnl: overviewMetric('realizedPnl'),
    peakPriceChange: overviewMetric('peakPriceChange'),
    dynamicMaxDrawdownPct: overviewMetric('dynamicMaxDrawdownPct'),
    staticMaxDrawdownPct: overviewMetric('staticMaxDrawdownPct'),
    time: {
      include: always,
      missing: row => operationTime(row) == null,
      compare: (a, b, direction) => compareNumber(sortTime(a), sortTime(b), direction),
      tieBreak: (a, b) => importanceDesc(a, b) || pnlDesc(a, b) || alphaAsc(a, b),
      day: operationDay,
    },
    captureRate: {
      ...metric(row => row.profitCaptureRatio,
        (a, b, direction) => comparePnl(a.campaign, b.campaign, direction) || importanceTimeAlpha(a, b)),
      include: row => row.campaign.comparison?.section === 'instant' || finite(row.profitCaptureRatio),
    },
    expectedDrawdownPct: {
      include: row => Number.isFinite(row.initialExpectedMaxDrawdownPct) && row.initialExpectedMaxDrawdownPct > 0,
      missing: row => !(Number.isFinite(row.initialExpectedMaxDrawdownPct) && row.initialExpectedMaxDrawdownPct > 0),
      compare: (a, b, direction) => compareNumber(a.initialExpectedMaxDrawdownPct, b.initialExpectedMaxDrawdownPct, direction),
      tieBreak: importanceTimeAlpha,
      value: row => (Number.isFinite(row.initialExpectedMaxDrawdownPct) && row.initialExpectedMaxDrawdownPct > 0
        ? row.initialExpectedMaxDrawdownPct
        : null),
    },
    arithmeticExpectancy: metric(
      row => row.arithmeticExpectancy,
      (a, b, direction) => compareFiniteMetric(a.geometricExpectancy ?? Number.NaN, b.geometricExpectancy ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
    ),
    geometricExpectancy: metric(
      row => row.geometricExpectancy,
      (a, b, direction) => compareFiniteMetric(a.arithmeticExpectancy ?? Number.NaN, b.arithmeticExpectancy ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
    ),
    mirrorTp: {
      // 六档每一场都有：没有「算不出」
      include: always,
      missing: never,
      compare: (a, b, direction) => compareNumber(mirrorRank(a), mirrorRank(b), direction),
      tieBreak: (a, b) => pnlDesc(a, b) || importanceTimeAlpha(a, b),
    },
    leverage: {
      include: row => leverage(row) > 0,
      missing: row => !(leverage(row) > 0),
      compare: (a, b, direction) => compareNumber(leverage(a), leverage(b), direction),
      tieBreak: importanceTimeAlpha,
    },
    mainPriceChange: metric(
      row => row.mainPriceChangePct,
      (a, b, direction) => comparePnl(a.campaign, b.campaign, direction) || importanceTimeAlpha(a, b),
    ),
    mainPriceEfficiency: metric(
      mainPriceEfficiency,
      (a, b, direction) => compareFiniteMetric(a.mainPriceChangePct ?? Number.NaN, b.mainPriceChangePct ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
    ),
    unrealizedPriceChangePct: {
      // 【用户要求】涨幅未兑现算不出的战役也保留在列表里、统一排在末尾显示「—」；
      // 不能因为峰值尚未越过预期回撤，或历史 K 线缺失，就让整场战役从列表消失。
      include: always,
      missing: row => !finite(unrealizedPriceChangePct(row)),
      compare: (a, b, direction) => compareFiniteMetric(
        unrealizedPriceChangePct(a) ?? Number.NaN,
        unrealizedPriceChangePct(b) ?? Number.NaN,
        direction,
      ),
      tieBreak: (a, b, direction) => compareFiniteMetric(a.mainPriceChangePct ?? Number.NaN, b.mainPriceChangePct ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
      value: row => unrealizedPriceChangePct(row),
    },
    addEfficiency: metric(
      addEfficiency,
      (a, b, direction) => compareFiniteMetric(rowPayoffRatio(a) ?? Number.NaN, rowPayoffRatio(b) ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
    ),
    // 每一场都有读数（没加仓 = 0），同次数按盈亏比、再按自评 → 操作时间 → 字母
    addCount: {
      include: always,
      missing: never,
      compare: (a, b, direction) => compareNumber(addCount(a), addCount(b), direction),
      tieBreak: (a, b, direction) => compareFiniteMetric(rowPayoffRatio(a) ?? Number.NaN, rowPayoffRatio(b) ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
      value: addCount,
    },
    // 【用户要求】仓位放大：紧跟加仓次数；同倍数按盈亏比、再按自评 → 操作时间 → 字母（与加仓效用、加仓次数同一串收尾）
    // 【复核】按封面读数（两位小数）比：没有加仓的战役原值带着成交滑点的尾差（0.9998、1.0002……），封面都写 1.00x，
    // 而这样的战役常常过半——按原值比，这一大摞会被尾差排出先后，「同倍数按盈亏比」与多级排序后面各级都轮不到它们。
    positionAmplification: metric(
      row => {
        const value = positionAmplification(row);
        return value == null ? null : sortBinValue('positionAmplification', value);
      },
      (a, b, direction) => compareFiniteMetric(rowPayoffRatio(a) ?? Number.NaN, rowPayoffRatio(b) ?? Number.NaN, direction)
        || importanceTimeAlpha(a, b),
    ),
    positionGeometricMultiple: metric(row => {
      const value = rowPositionGeometricMultiple(row);
      return value == null ? null : sortBinValue('positionGeometricMultiple', value);
    }, importanceTimeAlpha),
    positionGeometricMultipleTheoretical: metric(row => {
      const value = rowPositionGeometricMultipleTheoretical(row);
      return value == null ? null : sortBinValue('positionGeometricMultipleTheoretical', value);
    }, importanceTimeAlpha),
    effectivePriceChangePct: metric(row => {
      const value = rowRelativePriceChange(row);
      return value == null ? null : sortBinValue('effectivePriceChangePct', value);
    }, importanceTimeAlpha),
    effectivePriceChangeMultiple: metric(row => {
      const value = rowEffectivePriceChangeMultiple(row);
      return value == null ? null : sortBinValue('effectivePriceChangeMultiple', value);
    }, importanceTimeAlpha),
    magicB: metric(row => {
      const value = rowMagicB(row);
      return value == null ? null : sortBinValue('magicB', value);
    }, importanceTimeAlpha),
    unitRise: metric(row => {
      const value = rowUnitRise(row);
      return value == null ? null : sortBinValue('unitRise', value);
    }, importanceTimeAlpha),
    executionWear: metric(row => {
      const value = rowExecutionWearR(row);
      return value == null ? null : sortBinValue('executionWear', value);
    }, importanceTimeAlpha),
    unitProfit: metric(row => {
      const value = rowUnitProfit(row);
      return value == null ? null : sortBinValue('unitProfit', value);
    }, importanceTimeAlpha),
    positionProfit: metric(row => {
      const value = rowPositionProfit(row);
      return value == null ? null : sortBinValue('positionProfit', value);
    }, importanceTimeAlpha),
    alpha: {
      include: always,
      missing: never,
      compare: (a, b, direction) => compareAlpha(a.campaign, b.campaign, direction),
      tieBreak: (a, b) => timeDesc(a, b) || importanceDesc(a, b) || pnlDesc(a, b),
    },
    importance: {
      include: always,
      missing: never,
      compare: (a, b, direction) => compareNumber(importance(a), importance(b), direction),
      tieBreak: (a, b) => timeDesc(a, b) || pnlDesc(a, b) || alphaAsc(a, b),
    },
  };
}

// ─── 连续指标作第一级时的四分位分档 ──────────────────────────────────────────

/** 四分位档：1 = Q1（最低四分之一）… 4 = Q4（最高四分之一）。 */
export type SortQuartile = 1 | 2 | 3 | 4;

/** 第一级的分档结果：档界按进入列表的战役算，同一个值一定落在同一档。 */
export type CampaignSortBinning = {
  mode: CampaignSortMode;
  /** 档界 [q₁, q₂, q₃]：值 ≥ q₃ 为 Q4，≥ q₂ 为 Q3，≥ q₁ 为 Q2，其余 Q1。 */
  thresholds: readonly [number, number, number];
  /** 各档场数，下标 0..3 对应 Q1..Q4。 */
  counts: readonly [number, number, number, number];
  total: number;
};

/**
 * 分档用的读数：按封面显示精度取整，取整表达式与各自的封面格式化函数逐字相同——
 *   · 盈亏比封面写 b = pct ÷ 100 保留两位（campaignPayoffRatioMultiple）→ pct 取整到 1；
 *   · 涨跌幅（roundedPct）、涨跌幅倍数 / 加仓效用（formatEfficiency）、仓位放大、预期回撤、算术期望两位小数；
 *   · 几何期望封面写因子 1 + v 两位小数、≥ 10 一位（formatGeometricExpectancy）→ 取整后再减回 1；
 * 于是封面显示相同的读数必然取整成同一个数、必然同档；档界显示出来对每张封面都字面成立。
 * 分档指标（镜像止盈 / 重要性 / 杠杆 / 字母 / 操作时间）原样返回。
 */
export function sortBinValue(mode: CampaignSortMode, value: number): number {
  switch (mode) {
    case 'captureRate': return Math.round(Number((value / 100).toFixed(2)) * 100);
    // 几何期望读的是因子 − 1（0 = 1.00 不增不减）；取整与封面方法一一致（|因子| ≥ 10 时一位小数）
    case 'geometricExpectancy': return geometricGrowthBinValue(1 + value) - 1;
    case 'arithmeticExpectancy': {
      const normalized = Math.abs(value) < 0.0005 ? 0 : value;
      const rounded = Number(normalized.toFixed(2));
      // (−0.005, −0.0005] 在封面上写成「-0.00R」：取整到 −0 会变成「+0.00R」，给它一个仍显示「-0.00R」的固定代表值
      return Object.is(rounded, -0) ? -0.001 : rounded;
    }
    case 'expectedDrawdownPct':
    case 'mainPriceChange':
    case 'mainPriceEfficiency':
    case 'unrealizedPriceChangePct':
    case 'addEfficiency':
    case 'positionGeometricMultipleTheoretical':
    case 'positionGeometricMultiple':
    case 'effectivePriceChangePct':
    case 'effectivePriceChangeMultiple':
    case 'magicB':
    // 两种最大回撤按封面的两位小数分档
    case 'dynamicMaxDrawdownPct':
    case 'staticMaxDrawdownPct':
    case 'positionAmplification': return Number(value.toFixed(2));
    case 'unitRise': return unitRiseBinValue(value);
    case 'unitProfit':
    case 'positionProfit': return unitUsdBinValue(value);
    // L_磨损与盈亏比同一单位（R），按封面的紧凑读数分档（< 10 两位、10–100 一位、100 起取整）
    case 'executionWear': return compactExecutionWearR(value);
    default: return value;
  }
}

/**
 * 四分位档界（R 的默认 type 7 / Excel 的 PERCENTILE.INC：位置 (n−1)·p，落在两个值之间时线性插值），
 * 再把每条档界抬到「≥ 它的最小读数」上：归档一场不变（值 ≥ 档界的集合完全相同），档界却成了那一档里最小的读数，
 * 显示出来与封面对得上（「Q4 ≥ 2.32」= Q4 里最小的一场就是 2.32），不会出现谁也不是的 2.315。
 * 一个值也没有时为 null；只有一个值时三条档界都等于它（全部落在 Q4）。
 *
 * 【用户要求】档界要落在有意义的分界线上（sortBinAnchors）：先是「负值不能与正值在同一档位」，
 * 后来补充「加仓效用 1、盈亏比 −1、涨跌幅 / 涨跌幅倍数正负、几何期望 0.9 有意义」。
 * 四分位切完后，按优先顺序逐个处理分界线：若有一档跨过它（档内既有 < 它的读数、也有 ≥ 它的读数），
 * 把这一档靠它的那条档界挪到它上面：
 *   · 这一档在它下面的读数多（或持平）→ 挪上界，否则挪下界；那条已被别的分界线占用、或这一档是 Q1 / Q4 没有那条档界时，挪另一条；
 *   · 两条都用不了（四档装不下这么多分界线）就跳过这一条，优先顺序靠前的先占。
 * 恰好落在分界线上的读数归上面那一档。挪过的档界显示为分界线本身（0.00、-1.00、1.00、0.90），是「最小读数」规则的例外。
 */
export function quartileThresholds(
  values: readonly number[],
  anchors: readonly number[] = [],
): readonly [number, number, number] | null {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const at = (p: number) => {
    const position = (sorted.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.min(sorted.length - 1, lower + 1);
    return sorted[lower] + (position - lower) * (sorted[upper] - sorted[lower]);
  };
  // 插值点夹在 sorted[lower] 与 sorted[upper] 之间，≥ 它的最小读数一定存在
  const snap = (threshold: number) => sorted.find(value => value >= threshold) ?? sorted[sorted.length - 1];
  return splitAtAnchors(sorted, [snap(at(0.25)), snap(at(0.5)), snap(at(0.75))], anchors);
}

/** 让分界线成为档界（按优先顺序；已挪到分界线上的档界不再动）。sorted 已升序。 */
function splitAtAnchors(
  sorted: readonly number[],
  initial: [number, number, number],
  anchors: readonly number[],
): readonly [number, number, number] {
  const thresholds: [number, number, number] = [...initial];
  const pinned = new Set<number>();
  for (const anchor of anchors) {
    // 已经隔开（没有哪一档跨过它），但档界停在它上方的第一个读数上（「Q3 ≥ 0.20」）：
    // 归档不变，只把档界写成分界线本身（「Q3 ≥ 0.00」），不然 Q2 看上去像跨过了 0
    const aligned = thresholds.findIndex((threshold, index) => {
      if (pinned.has(index) || threshold < anchor) return false;
      const below = sorted.filter(value => value < threshold);
      return below.length > 0 && below[below.length - 1] < anchor
        && (index === 0 || thresholds[index - 1] <= anchor);
    });
    if (aligned >= 0 && !sorted.some(value => value >= anchor && value < thresholds[aligned])) {
      thresholds[aligned] = anchor;
      pinned.add(aligned);
      continue;
    }
    const edges = [Number.NEGATIVE_INFINITY, ...thresholds, Number.POSITIVE_INFINITY];
    for (let bin = 0; bin < 4; bin += 1) {
      const members = sorted.filter(value => value >= edges[bin] && value < edges[bin + 1]);
      const below = members.filter(value => value < anchor).length;
      const above = members.length - below;
      if (below === 0 || above === 0) continue;
      // bin 是 0..3；它的下界是 thresholds[bin − 1]，上界是 thresholds[bin]
      const upper = bin < 3 && !pinned.has(bin) ? bin : null;
      const lower = bin > 0 && !pinned.has(bin - 1) ? bin - 1 : null;
      const preferred = below >= above ? upper ?? lower : lower ?? upper;
      if (preferred != null) {
        thresholds[preferred] = anchor;
        pinned.add(preferred);
      }
      break;
    }
  }
  return thresholds;
}

/**
 * 【用户要求】「0 的分界线保留，正的那部分均分，负的那部分均分」（2026-09-28）：
 * 以 0 为正负分界的指标（盈亏比、涨跌幅、涨跌幅倍数、加仓效用、算术期望、几何期望——几何期望存 G − 1，0 = 1.00 不增不减）
 * 不再按整体四分位切：0 是中间那条档界，负值一侧按场数对半分、非负一侧按场数对半分，档界 = [负侧中位数, 0, 非负侧中位数]。
 * 此前的其它分界线（盈亏比 −1R、加仓效用 1、几何期望 0.90）随之不再是档界。预期回撤恒为正，照旧整体四分位。
 */
const SIGN_SPLIT_SORT_MODES: ReadonlySet<CampaignSortMode> = new Set<CampaignSortMode>([
  'realizedPnl', 'peakPriceChange',
  'captureRate', 'mainPriceChange', 'mainPriceEfficiency', 'unrealizedPriceChangePct', 'addEfficiency', 'arithmeticExpectancy', 'geometricExpectancy', 'effectivePriceChangePct', 'effectivePriceChangeMultiple', 'magicB',
  'unitRise', 'unitProfit', 'positionProfit', 'executionWear',
]);

/** 这一项分档时是否以 0 为界、正负两侧各自对半分。 */
export function isSignSplitSortMode(mode: CampaignSortMode): boolean {
  return SIGN_SPLIT_SORT_MODES.has(mode);
}

/** 一侧的中位数档界：位置 (n−1)·0.5 线性插值，再抬到「≥ 它的最小读数」上（与四分位档界同一个取法，档界就是档内最小的读数）。 */
function sideMedianThreshold(side: readonly number[]): number {
  const position = (side.length - 1) * 0.5;
  const lower = Math.floor(position);
  const upper = Math.min(side.length - 1, lower + 1);
  const median = side[lower] + (position - lower) * (side[upper] - side[lower]);
  return side.find(value => value >= median) ?? side[side.length - 1];
}

/**
 * 以 0 为界的档界：[负侧中位数, 0, 非负侧中位数]（恰好为 0 的读数归非负一侧）。
 * 某一侧一场都没有时，0 分不出东西，另一侧照常整体四分位。
 */
export function signSplitThresholds(values: readonly number[]): readonly [number, number, number] | null {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const negatives = sorted.filter(value => value < 0);
  const nonNegatives = sorted.filter(value => value >= 0);
  if (negatives.length === 0 || nonNegatives.length === 0) return quartileThresholds(sorted);
  return [sideMedianThreshold(negatives), 0, sideMedianThreshold(nonNegatives)];
}

/** 仓位放大的分界线：1.00x = 没有放大（没有加仓）。 */
export const POSITION_AMPLIFICATION_UNIT = 1;

/** 这一项分档时是否以 1.00x 为界（未放大的自成一档）。 */
export function isUnitSplitSortMode(mode: CampaignSortMode): boolean {
  return mode === 'positionAmplification' || mode === 'positionGeometricMultiple' || mode === 'positionGeometricMultipleTheoretical';
}

/**
 * 【复核】仓位放大在 1.00 上有一个大质点（没有加仓的战役，常常过半）：整体四分位会让档界叠在 1.00 上——
 * 「没加仓」与「加了一点仓」并进同一档，没加仓的过四分之三时整张表只剩一档，第一级形同虚设。
 * 与以 0 为界的指标同一个思路，有意义的分界线保留：未放大（封面读数 ≤ 1.00x）自成一档，放大了的按场数三等分。
 * 档界 = [放大了的最小读数, 三等分第一刀, 三等分第二刀]，都是真实出现的读数（相等的值必同档）。
 * 一场放大的都没有、或全都放大了时，1.00 分不出东西，照常整体四分位。
 */
export function unitSplitThresholds(values: readonly number[]): readonly [number, number, number] | null {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const amplified = sorted.filter(value => value > POSITION_AMPLIFICATION_UNIT);
  if (amplified.length === 0 || amplified.length === sorted.length) return quartileThresholds(sorted);
  const cut = (share: number) => amplified[Math.min(amplified.length - 1, Math.ceil(amplified.length * share))];
  return [amplified[0], cut(1 / 3), cut(2 / 3)];
}

/** 分档用的档界：以 0 为界的指标正负两侧各对半分；仓位放大以 1.00x 为界；其余（预期回撤）整体四分位。 */
export function sortBinThresholds(mode: CampaignSortMode, values: readonly number[]): readonly [number, number, number] | null {
  if (isUnitSplitSortMode(mode)) return unitSplitThresholds(values);
  return isSignSplitSortMode(mode) ? signSplitThresholds(values) : quartileThresholds(values);
}

/** 一个值落在哪一档：≥ q₃ → Q4，≥ q₂ → Q3，≥ q₁ → Q2，否则 Q1。相等的值必然同档。 */
export function quartileOf(value: number, thresholds: readonly [number, number, number]): SortQuartile {
  if (value >= thresholds[2]) return 4;
  if (value >= thresholds[1]) return 3;
  if (value >= thresholds[0]) return 2;
  return 1;
}

/**
 * 这条链要给第一级分档时（链上不止一级且第一级是连续指标），按进入列表的战役算出档界；否则 null。
 * 只有一级时永远 null——单级排序与原来逐位相同。
 */
export function resolveSortBinning<T extends CampaignSortRow>(
  rows: readonly T[],
  chain: CampaignSortChain,
  keys: Record<CampaignSortMode, CampaignSortKey<T>> = buildCampaignSortKeys<T>(),
): CampaignSortBinning | null {
  if (!sortChainBinsFirstLevel(chain)) return null;
  const first = chain[0];
  const key = keys[first.mode];
  if (!key.value) return null;
  const values: number[] = [];
  for (const row of rows) {
    if (!key.include(row)) continue;
    const value = key.value(row);
    // 档界与归档都按封面精度取整后的读数算（sortBinValue）
    if (value != null) values.push(sortBinValue(first.mode, value));
  }
  const thresholds = sortBinThresholds(first.mode, values);
  if (!thresholds) return null;
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  for (const value of values) counts[quartileOf(value, thresholds) - 1] += 1;
  return { mode: first.mode, thresholds, counts, total: values.length };
}

/** 第一级带分档时的比较：先比档（方向取第一级的），同档算打平。归档按封面精度取整后的读数（与档界同一口径）。 */
function binnedCompare<T extends CampaignSortRow>(
  key: CampaignSortKey<T>,
  binning: CampaignSortBinning,
  direction: CampaignSortDirection,
): RowCompare<T> {
  const read = key.value as (row: T) => number | null;
  const bin = memoizeByRow<T, SortQuartile>(row => {
    const value = read(row);
    return quartileOf(value == null ? Number.NaN : sortBinValue(binning.mode, value), binning.thresholds);
  });
  return (a, b) => compareNumber(bin(a), bin(b), direction);
}

function compareByDay<T extends CampaignSortRow>(key: CampaignSortKey<T>): CampaignSortKey<T> {
  const day = key.day;
  if (!day) return key;
  return {
    ...key,
    compare: (a, b, direction) => {
      const left = day(a) ?? '', right = day(b) ?? '';
      if (left === right) return 0;
      return (left < right ? -1 : 1) * (direction === 'asc' ? 1 : -1);
    },
  };
}

function laterSortKeys<T extends CampaignSortRow>(levels: CampaignSortChain, keys: Record<CampaignSortMode, CampaignSortKey<T>>) {
  return levels.slice(1).map((level, index) => {
    if (level.follow) {
      const previous = levels[index];
      return { key: keys[previous.mode], direction: previous.direction };
    }
    return { key: compareByDay(keys[level.mode]), direction: level.direction };
  });
}

/**
 * 按排序链排：第一级决定进不进列表；之后各级依次比较（算不出的排到本档末尾）；全部打平再用第一级原有的并列裁决。
 * 链为空时按默认（操作时间从新到旧）。
 * 第一级是连续指标且链上不止一级时，第一级改为按四分位档比较（resolveSortBinning）：同档内按后面各级排，
 * 各级都打平再按第一级本身的数值、最后才是它原有的并列裁决。
 */
export function sortCampaignRows<T extends CampaignSortRow>(rows: readonly T[], chain: CampaignSortChain): T[] {
  const levels = chain.length > 0 ? chain : DEFAULT_CAMPAIGN_SORT_CHAIN;
  const keys = buildCampaignSortKeys<T>();
  const [first] = levels;
  const firstKey = keys[first.mode];
  const thenKeys = laterSortKeys(levels, keys);
  const primaryKey = levels.length > 1 ? compareByDay(firstKey) : firstKey;
  const included = rows.filter(row => firstKey.include(row));
  const binning = resolveSortBinning(included, levels, keys);
  const primaryCompare: RowCompare<T> = binning
    ? binnedCompare(firstKey, binning, first.direction)
    : primaryKey.compare;
  return included.sort((a, b) => {
    // 即时交易的旧记录可能没有初始风险，分档排序时也留在有读数的记录之后。
    if (first.mode === 'captureRate' && binning) {
      const aMissing = firstKey.missing(a), bMissing = firstKey.missing(b);
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
    }
    const primary = primaryCompare(a, b, first.direction);
    if (primary) return primary;
    for (const { key, direction } of thenKeys) {
      const aMissing = key.missing(a);
      const bMissing = key.missing(b);
      if (aMissing || bMissing) {
        if (aMissing && bMissing) continue;
        return aMissing ? 1 : -1;
      }
      const result = key.compare(a, b, direction);
      if (result) return result;
    }
    // 分档时各级都打平：再按第一级本身的数值（保持原有并列裁决在最后）
    if (binning || primaryKey !== firstKey) {
      const own = firstKey.compare(a, b, first.direction);
      if (own) return own;
    }
    return firstKey.tieBreak(a, b, first.direction);
  });
}

// ─── 排序链每一级的作用（排序链芯片上的反馈） ────────────────────────────────

/**
 * 第二级起某一级的作用：前面各级都打平的那些组（≥ 2 场）里，这一级按读数排了几场、几场读数全相同没排、几场算不出。
 * 一组算「本级排了」= 这一组里本级真分出了先后：有读数的行读数不全相同，或有读数的行被排到了算不出的前面。
 *   · groups = 0：前一级没有并列，本级未起作用；
 *   · sorted = 0：并列的各组读数全相同（tied）、或都算不出（missing），一场的先后都没改，本级未起作用。
 */
export type SortLevelEffect = {
  /** 进入本级比较的并列组数（前面各级都打平、且至少两场的组）。 */
  groups: number;
  /** 这些组里的战役总数。 */
  rows: number;
  /** 其中有读数、所在组由本级排出了先后的战役数。 */
  sorted: number;
  /** 其中有读数、但所在组读数全相同（本级没改一场先后）的战役数。 */
  tied: number;
  /** 其中算不出本项、留在组尾的战役数。 */
  missing: number;
};

/**
 * 逐级统计排序链的作用。入参是 sortCampaignRows 排好的行（同一条链）；第一级没有「作用」可言，记 null。
 * 相邻两行前面各级都打平就属于同一组，扫一遍即可。
 */
export function describeSortLevelEffects<T extends CampaignSortRow>(
  sortedRows: readonly T[],
  chain: CampaignSortChain,
): (SortLevelEffect | null)[] {
  const levels = chain.length > 0 ? chain : DEFAULT_CAMPAIGN_SORT_CHAIN;
  if (levels.length <= 1) return levels.map(() => null);
  const keys = buildCampaignSortKeys<T>();
  const [first] = levels;
  const firstKey = keys[first.mode];
  const binning = resolveSortBinning(sortedRows, levels, keys);
  const primaryCompare: RowCompare<T> = binning
    ? binnedCompare(firstKey, binning, first.direction)
    : compareByDay(firstKey).compare;
  const thenKeys = laterSortKeys(levels, keys);
  /** 第 level 级（0 = 第一级）上两行是否打平。 */
  const tiedAt = (a: T, b: T, level: number): boolean => {
    if (level === 0) return primaryCompare(a, b, first.direction) === 0;
    const { key, direction } = thenKeys[level - 1];
    const aMissing = key.missing(a);
    const bMissing = key.missing(b);
    if (aMissing || bMissing) return aMissing && bMissing;
    return key.compare(a, b, direction) === 0;
  };
  const effects: (SortLevelEffect | null)[] = [null];
  for (let level = 1; level < levels.length; level += 1) {
    const { key, direction } = thenKeys[level - 1];
    const effect: SortLevelEffect = { groups: 0, rows: 0, sorted: 0, tied: 0, missing: 0 };
    let start = 0;
    for (let index = 1; index <= sortedRows.length; index += 1) {
      let boundary = index === sortedRows.length;
      if (!boundary) {
        for (let before = 0; before < level; before += 1) {
          if (!tiedAt(sortedRows[index - 1], sortedRows[index], before)) { boundary = true; break; }
        }
      }
      if (!boundary) continue;
      const size = index - start;
      if (size >= 2) {
        effect.groups += 1;
        effect.rows += size;
        // 这一组本级有没有分出先后：有读数的行（已按本级排好，相邻比较即可）读数不全相同，或有读数的行排到了算不出的前面
        let present = 0;
        let missing = 0;
        let distinct = false;
        let previous: T | null = null;
        for (let at = start; at < index; at += 1) {
          const row = sortedRows[at];
          if (key.missing(row)) { missing += 1; continue; }
          present += 1;
          if (previous && key.compare(previous, row, direction) !== 0) distinct = true;
          previous = row;
        }
        if (distinct || (present > 0 && missing > 0)) effect.sorted += present; else effect.tied += present;
        effect.missing += missing;
      }
      start = index;
    }
    effects.push(effect);
  }
  return effects;
}

// ─── 排序后的分组统计（排序链芯片双击 / 右键打开） ─────────────────────────────

/**
 * 【用户要求】多级排序之后显示统计数据：按第一级把列表切成组，每组报场数、胜率、平均 b，
 * 以及后面各级在这一组里的读数概况——看得出「第一级的每一档里，第二级大致是什么水平」。
 *   · 第一级分档时（连续指标）：一档一组（Q4…Q1，按列表顺序）；
 *   · 第一级是镜像止盈 / 重要性 / 杠杆：一个读数一组；
 *   · 第一级是操作时间：多级排序按北京时间自然日分组；字母只给一行「全部」。
 * 组的先后与列表相同（按排好的行第一次出现的顺序）。胜率与统计概览同一口径：b > 0 记赢，只数算得出 b 的战役。
 */
export type SortGroupKey =
  | { kind: 'quartile'; quartile: SortQuartile; lower: number | null }
  | { kind: 'missing' }
  | { kind: 'value'; value: number }
  | { kind: 'day'; day: string | null }
  | { kind: 'all' };

export type SortGroupLevelStat =
  /** 【用户要求】连续指标与杠杆：本组算得出这一项的平均值（中位数意义不大）。 */
  | { kind: 'average'; value: number; count: number }
  /** 镜像止盈：本组已实现（生效）的场数。 */
  | { kind: 'achieved'; hits: number; count: number }
  /** 自评：本组平均分。 */
  | { kind: 'mean'; value: number; count: number }
  /** 本组一场都算不出，或这一项（字母 / 操作时间）不做统计。 */
  | { kind: 'none' };

export type SortGroupSummary = {
  key: SortGroupKey;
  count: number;
  /** 算得出 b 的场数（平均 b 的分母）。 */
  payoffCount: number;
  /** 胜率的分母：算得出 b、且不是持平（b = 0 或镜像后自由静态最大回撤退出）的场数。 */
  outcomeCount: number;
  wins: number;
  meanPayoff: number | null;
  /** 与排序链逐级对应；第一级也给（分档时是本档读数的平均值）。 */
  levels: SortGroupLevelStat[];
};

function levelStat<T extends CampaignSortRow>(
  mode: CampaignSortMode,
  key: CampaignSortKey<T>,
  rows: readonly T[],
): SortGroupLevelStat {
  if (mode === 'mirrorTp') {
    // 六档 0..5：3 起是已实现（镜像止盈生效）
    const hits = rows.filter(row => rowMirrorTpRank(row) >= 3).length;
    return { kind: 'achieved', hits, count: rows.length };
  }
  if (mode === 'importance') {
    const values = rows.map(row => importanceValue(row.campaign));
    return values.length === 0 ? { kind: 'none' } : { kind: 'mean', value: values.reduce((sum, value) => sum + value, 0) / values.length, count: values.length };
  }
  const read: ((row: T) => number | null) | undefined = mode === 'leverage'
    ? row => { const value = campaignLeverage(row.campaign, row.legs); return value > 0 ? value : null; }
    : key.value;
  if (!read) return { kind: 'none' };
  const values = rows.map(read).filter(finite);
  return values.length === 0
    ? { kind: 'none' }
    : { kind: 'average', value: values.reduce((sum, value) => sum + value, 0) / values.length, count: values.length };
}

/** 按第一级把排好的行切成组（口径见 summarizeSortGroups），组的先后同列表。 */
function groupSortedRows<T extends CampaignSortRow>(
  sortedRows: readonly T[],
  levels: CampaignSortChain,
  keys: Record<CampaignSortMode, CampaignSortKey<T>>,
): { key: SortGroupKey; rows: T[] }[] {
  const first = levels[0];
  const firstKey = keys[first.mode];
  const binning = resolveSortBinning(sortedRows, levels, keys);

  let groupOf: (row: T) => string;
  let keyOf: (row: T) => SortGroupKey;
  if (binning && firstKey.value) {
    const read = firstKey.value;
    const quartile = (row: T): SortQuartile => {
      const value = read(row);
      return quartileOf(value == null ? Number.NaN : sortBinValue(binning.mode, value), binning.thresholds);
    };
    const missingPayoff = (row:T) => first.mode === 'captureRate' && firstKey.missing(row);
    groupOf = row => missingPayoff(row) ? 'missing' : `q${quartile(row)}`;
    keyOf = row => {
      if (missingPayoff(row)) return { kind:'missing' };
      const q = quartile(row);
      return { kind: 'quartile', quartile: q, lower: q === 1 ? null : binning.thresholds[q - 2] };
    };
  } else if (levels.length > 1 && firstKey.day) {
    const day = firstKey.day;
    groupOf = row => day(row) ?? 'undated';
    keyOf = row => ({ kind: 'day', day: day(row) });
  } else if (DISCRETE_GROUP_MODES.has(first.mode)) {
    const read = discreteReader<T>(first.mode);
    groupOf = row => `v${read(row)}`;
    keyOf = row => ({ kind: 'value', value: read(row) });
  } else {
    groupOf = () => 'all';
    keyOf = () => ({ kind: 'all' });
  }

  const order: string[] = [];
  const buckets = new Map<string, { key: SortGroupKey; rows: T[] }>();
  for (const row of sortedRows) {
    const id = groupOf(row);
    let bucket = buckets.get(id);
    if (!bucket) {
      bucket = { key: keyOf(row), rows: [] };
      buckets.set(id, bucket);
      order.push(id);
    }
    bucket.rows.push(row);
  }
  return order.map(id => buckets.get(id)!);
}

/** 按读数本身分组的排序项（不分档）：镜像止盈六档、自评分、杠杆倍数、加仓次数。 */
const DISCRETE_GROUP_MODES: ReadonlySet<CampaignSortMode> = new Set<CampaignSortMode>(['mirrorTp', 'importance', 'leverage', 'addCount']);

function discreteReader<T extends CampaignSortRow>(mode: CampaignSortMode): (row: T) => number {
  if (mode === 'mirrorTp') return rowMirrorTpRank;
  if (mode === 'importance') return row => importanceValue(row.campaign);
  if (mode === 'addCount') return rowAddCount;
  return row => campaignLeverage(row.campaign, row.legs);
}

export function summarizeSortGroups<T extends CampaignSortRow>(
  sortedRows: readonly T[],
  chain: CampaignSortChain,
): SortGroupSummary[] {
  const levels = chain.length > 0 ? chain : DEFAULT_CAMPAIGN_SORT_CHAIN;
  if (sortedRows.length === 0) return [];
  const keys = buildCampaignSortKeys<T>();
  return groupSortedRows(sortedRows, levels, keys).map(({ key, rows }) => {
    const payoffs = rows.map(rowPayoffRatio).filter(finite);
    const outcomes = rows.filter(row => !isMirrorStaticBreakevenCampaign(row.campaign)).map(rowPayoffRatio).filter(finite).filter(value => value !== 0);
    return {
      key,
      count: rows.length,
      payoffCount: payoffs.length,
      outcomeCount: outcomes.length,
      wins: outcomes.filter(value => value > 0).length,
      meanPayoff: payoffs.length ? payoffs.reduce((sum, value) => sum + value, 0) / payoffs.length : null,
      levels: levels.map(level => levelStat(level.mode, keys[level.mode], rows)),
    };
  });
}

/**
 * 【用户要求】「在第一级的每个档位中，第二级是如何分布的，需要进一步分档，以及对应的数量」：
 * 第一级（行，与 summarizeSortGroups 同一套组）× 后面某一级（列）的交叉表，格子是场数。
 * 列的分档对整张列表统一算，每一行才读得出「这一档里第二级偏高还是偏低」：
 *   · 连续指标：按列表里算得出这一项的全部战役算四分位（与第一级分档同一口径：封面精度取整、档界是那一档最小的读数）；
 *   · 镜像止盈 / 重要性 / 杠杆：一个读数一列；
 *   · 操作时间按北京时间自然日分列；字母返回 null。
 * 列的先后按这一级的方向（从大到小就是 Q4 在左）；算不出这一项的战役另起一列「算不出」，没有就不出这一列。
 * 整张表一场都没有的列不画（读数成团时四分位档界会重合）。
 */
export type SortCrossTabColumn = SortGroupKey | { kind: 'missing' };

export type SortCrossTab = {
  mode: CampaignSortMode;
  /** 连续指标的四分位档界 [q₁, q₂, q₃]；按读数分列时为 null。 */
  thresholds: readonly [number, number, number] | null;
  columns: SortCrossTabColumn[];
  rows: { key: SortGroupKey; count: number; counts: number[] }[];
  totals: number[];
};

export function summarizeSortCrossTab<T extends CampaignSortRow>(
  sortedRows: readonly T[],
  chain: CampaignSortChain,
  levelIndex: number,
): SortCrossTab | null {
  const levels = chain.length > 0 ? chain : DEFAULT_CAMPAIGN_SORT_CHAIN;
  const level = levels[levelIndex];
  if (!level || levelIndex === 0 || sortedRows.length === 0) return null;
  const keys = buildCampaignSortKeys<T>();
  const key = keys[level.mode];

  let columnOf: (row: T) => string;
  let candidates: { id: string; column: SortCrossTabColumn; order: number }[];
  let thresholds: readonly [number, number, number] | null = null;
  if (isContinuousSortMode(level.mode) && key.value) {
    const read = key.value;
    const binned = (row: T) => {
      const value = key.missing(row) ? null : read(row);
      return value == null ? null : sortBinValue(level.mode, value);
    };
    thresholds = sortBinThresholds(level.mode, sortedRows.map(binned).filter(finite));
    if (!thresholds) return null;
    const bounds = thresholds;
    columnOf = row => {
      const value = binned(row);
      return value == null ? 'missing' : `q${quartileOf(value, bounds)}`;
    };
    candidates = ([1, 2, 3, 4] as const).map(quartile => ({
      id: `q${quartile}`,
      column: { kind: 'quartile', quartile, lower: quartile === 1 ? null : bounds[quartile - 2] },
      order: quartile,
    }));
  } else if (key.day) {
    const day = key.day;
    columnOf = row => day(row) ?? 'missing';
    const dates = [...new Set(sortedRows.map(day).filter((value): value is string => value != null))].sort();
    candidates = dates.map((date, order) => ({ id: date, column: { kind: 'day', day: date }, order }));
  } else if (DISCRETE_GROUP_MODES.has(level.mode)) {
    const read = discreteReader<T>(level.mode);
    columnOf = row => (key.missing(row) ? 'missing' : `v${read(row)}`);
    const values = [...new Set(sortedRows.filter(row => !key.missing(row)).map(read))];
    candidates = values.map(value => ({ id: `v${value}`, column: { kind: 'value', value }, order: value }));
  } else {
    return null;
  }
  candidates.sort((a, b) => (level.direction === 'desc' ? b.order - a.order : a.order - b.order));
  candidates.push({ id: 'missing', column: { kind: 'missing' }, order: Number.POSITIVE_INFINITY });

  const groups = groupSortedRows(sortedRows, levels, keys);
  const tally = groups.map(({ rows }) => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const id = columnOf(row);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  });
  const kept = candidates.filter(candidate => tally.some(counts => (counts.get(candidate.id) ?? 0) > 0));
  const rows = groups.map(({ key: groupKey, rows: groupRows }, index) => ({
    key: groupKey,
    count: groupRows.length,
    counts: kept.map(candidate => tally[index].get(candidate.id) ?? 0),
  }));
  return {
    mode: level.mode,
    thresholds,
    columns: kept.map(candidate => candidate.column),
    rows,
    totals: kept.map((_, column) => rows.reduce((sum, row) => sum + row.counts[column], 0)),
  };
}

// ─── 排序链的操作 ─────────────────────────────────────────────────────────────

function flipDirection(direction: CampaignSortDirection): CampaignSortDirection {
  return direction === 'desc' ? 'asc' : 'desc';
}

/**
 * 单击排序项：只按这一项排。
 *   · 已经只按这一项排：再单击切换方向（与原来的单级排序完全一样）；
 *   · 这一项已在多级链里：收成只按它排，保留它当前的方向（再单击才切方向）；
 *   · 其它项：换成它，方向取默认。
 */
/**
 * 让跟随上一级的级别与上一级同向（逐级传递：第三级跟第二级、第二级跟第一级）；第一级去掉 follow。
 * 链没变时原样返回同一个数组。
 */
export function normalizeSortChain(chain: CampaignSortChain): CampaignSortChain {
  let previous: CampaignSortDirection | null = null;
  let changed = false;
  const next = chain.map((level, index) => {
    let resolved: CampaignSortLevel = level;
    if (index === 0 && level.follow) resolved = { mode: level.mode, direction: level.direction };
    else if (level.follow && previous && level.direction !== previous) resolved = { ...level, direction: previous };
    if (resolved !== level) changed = true;
    previous = resolved.direction;
    return resolved;
  });
  return changed ? next : chain;
}

/** 第二级起的方向选项：双向（完整沿用上一级排序）/ 降序 / 升序。 */
export type CampaignSortLevelOrder = 'follow' | 'desc' | 'asc';

export function sortLevelOrder(level: CampaignSortLevel): CampaignSortLevelOrder {
  return level.follow ? 'follow' : level.direction;
}

/** 把第二级起的某一级设成某个方向选项（第一级只认倒序 / 顺序）。 */
export function setSortLevelOrder(chain: CampaignSortChain, index: number, order: CampaignSortLevelOrder): CampaignSortChain {
  if (index < 0 || index >= chain.length || (index === 0 && order === 'follow')) return chain;
  const next = chain.map((level, at) => {
    if (at !== index) return level;
    return order === 'follow'
      ? { mode: level.mode, direction: level.direction, follow: true as const }
      : { mode: level.mode, direction: order };
  });
  return normalizeSortChain(next);
}

export function selectSortMode(chain: CampaignSortChain, mode: CampaignSortMode): CampaignSortChain {
  const existing = chain.find(level => level.mode === mode);
  if (existing && chain.length === 1) return [{ mode, direction: flipDirection(existing.direction) }];
  if (existing) return [{ mode, direction: existing.direction }];
  return [{ mode, direction: defaultSortDirection(mode) }];
}

/** 「+」：把这一项追加为下一级，默认“双向”完整沿用上一级排序；已在链里的不重复加。 */
export function appendSortLevel(chain: CampaignSortChain, mode: CampaignSortMode): CampaignSortChain {
  if (chain.some(level => level.mode === mode)) return chain;
  const previous = chain[chain.length - 1];
  if (!previous) return [{ mode, direction: defaultSortDirection(mode) }];
  return [...chain, { mode, direction: previous.direction, follow: true }];
}

/** 第二级起单击依次切换：双向 → 降序 → 升序 → 双向。 */
const LEVEL_ORDER_CYCLE: readonly CampaignSortLevelOrder[] = ['follow', 'desc', 'asc'];

/**
 * 排序链上单独切换某一级：第一级在倒序 / 顺序间切换（跟随它的各级随之切）；
 * 第二级起在「跟随上一级 → 倒序 → 顺序」三者间轮换，step = -1 倒着走一步（双击时撤回第一击）。
 */
export function toggleSortLevel(chain: CampaignSortChain, index: number, step: 1 | -1 = 1): CampaignSortChain {
  if (index < 0 || index >= chain.length) return chain;
  if (index === 0) return setSortLevelOrder(chain, 0, flipDirection(chain[0].direction));
  const at = LEVEL_ORDER_CYCLE.indexOf(sortLevelOrder(chain[index]));
  const order = LEVEL_ORDER_CYCLE[(at + step + LEVEL_ORDER_CYCLE.length) % LEVEL_ORDER_CYCLE.length];
  return setSortLevelOrder(chain, index, order);
}

/** 排序链上单独移除某一级；只剩一级时不再移除（总得按某一项排）。 */
export function removeSortLevel(chain: CampaignSortChain, index: number): CampaignSortChain {
  if (chain.length <= 1 || index < 0 || index >= chain.length) return chain;
  return normalizeSortChain(chain.filter((_, at) => at !== index));
}

/** 「清除」：回到单级，保留第一级（连同它的方向）。 */
export function clearSortChain(chain: CampaignSortChain): CampaignSortChain {
  return chain.length <= 1 ? chain : [chain[0]];
}

/** 排序链的签名：比较两条链是否相同。 */
export function sortChainKey(chain: CampaignSortChain): string {
  return chain.map(level => `${level.mode}.${level.direction}${level.follow ? '.follow' : ''}`).join(',');
}

// ─── URL 参数 ─────────────────────────────────────────────────────────────────

/**
 * URL 里的排序链：第一级沿用原来的 sort / direction 两个参数（旧链接照样能读，只有一级时写出来与原来逐字相同），
 * 第二级起每级一个 then 参数，写成「项.方向」，例如
 *   ?sort=mirrorTp&direction=desc&then=addEfficiency.desc&then=captureRate.asc
 * 跟随上一级的写成「项.follow」（方向由上一级推出）；
 * then 缺方向时取默认方向；认不出的项、与前面重复的项一律忽略。
 */
export function parseCampaignSortChain(search: string | URLSearchParams): CampaignSortChain {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const legacyMode = params.get('sort');
  const requestedMode = legacyMode === 'effectivePriceChangeMultiple' ? 'effectivePriceChangePct'
    : legacyMode === 'positionGeometricMultipleTheoretical' ? 'positionGeometricMultiple' : legacyMode;
  // 认不出的 sort（含已删除的 dsiContribution / usiContribution 旧链接）整条退回默认：操作时间从新到旧，不沿用它的方向与 then
  if (requestedMode != null && !isCampaignSortMode(requestedMode)) return DEFAULT_CAMPAIGN_SORT_CHAIN;
  const mode: CampaignSortMode = isCampaignSortMode(requestedMode) ? requestedMode : DEFAULT_CAMPAIGN_SORT_CHAIN[0].mode;
  const requestedDirection = params.get('direction');
  const direction: CampaignSortDirection = requestedDirection === 'asc' || requestedDirection === 'desc'
    ? requestedDirection
    : defaultSortDirection(mode);
  const chain: CampaignSortLevel[] = [{ mode, direction }];
  for (const raw of params.getAll('then')) {
    const [legacyMode, thenDirection] = raw.split('.');
    const thenMode = legacyMode === 'effectivePriceChangeMultiple' ? 'effectivePriceChangePct'
      : legacyMode === 'positionGeometricMultipleTheoretical' ? 'positionGeometricMultiple' : legacyMode;
    if (!isCampaignSortMode(thenMode) || chain.some(level => level.mode === thenMode)) continue;
    if (thenDirection === 'follow') {
      chain.push({ mode: thenMode, direction: chain[chain.length - 1].direction, follow: true });
      continue;
    }
    chain.push({
      mode: thenMode,
      direction: thenDirection === 'asc' || thenDirection === 'desc' ? thenDirection : defaultSortDirection(thenMode),
    });
  }
  return chain;
}

/** 把排序链写回 URL 参数（原地修改）：sort / direction 是第一级，then 是之后各级。 */
export function writeCampaignSortParams(params: URLSearchParams, chain: CampaignSortChain): void {
  const [first, ...rest] = chain.length > 0 ? chain : DEFAULT_CAMPAIGN_SORT_CHAIN;
  params.set('sort', first.mode);
  params.set('direction', first.direction);
  params.delete('then');
  for (const level of rest) params.append('then', `${level.mode}.${level.follow ? 'follow' : level.direction}`);
}
