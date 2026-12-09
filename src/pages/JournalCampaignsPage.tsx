import { CampaignCardWindow } from '@/components/journal/CampaignCardWindow';
import { isMirrorStaticBreakevenCampaign } from '@/lib/campaignBreakeven';
import { CampaignSectionControls } from '@/components/journal/CampaignSectionControls';
import {QualityCampaignCardTitle} from '@/components/journal/QualityCampaignCardTitle';
import { Component, lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  CalendarRange,
  ChartScatter,
  ChevronDown,
  ChevronRight,
  Download,
  FolderPlus,
  Info,
  Layers,
  ListChecks,
  ListOrdered,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Sigma,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
  FileSpreadsheet,
  Table2,
} from 'lucide-react';
import { MetricLetterTable } from '@/components/journal/MetricLetterTable';
import { CAMPAIGN_METRIC_LETTERS, campaignLetterValues, letterRanges } from '@/lib/campaignMetricLetters';
import { XmgReference } from '@/components/journal/XmgReference';
import { toast } from '@/lib/notificationCenter';
import { buildXlsx } from '@/lib/xlsxWorkbook';
import { classifyInstantCampaignExit } from '@/lib/fish/instantCampaignClassification';
import { buildCampaignSummarySheets } from '@/lib/campaignSummaryExport';
import { BackButton } from '@/components/journal/BackButton';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  CampaignMetricScatterPlot,
  type CampaignMetricChartView,
  type CampaignMetricColorMode,
  type CampaignMetricDistributionSpec,
  type CampaignMetricScatterGuide,
} from '@/components/journal/CampaignOddsScatterPlot';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAuth } from '@/contexts/AuthContext';
import { useTradingContext } from '@/contexts/TradingContext';
import { useCampaignList } from '@/hooks/useCampaignList';
import { useQualityCampaignList } from '@/hooks/useQualityCampaignList';
import { DetectCategoryStats } from '@/components/DetectCategoryStats';
import { campaignSection, campaignSectionLabel, type InstantCampaignMode } from '@/lib/campaignSections';
import { useCampaignPricePaths } from '@/hooks/useCampaignPricePaths';
import { useUnrealizedChartSnapshot } from '@/hooks/useUnrealizedChartSnapshot';
import { chartBoxHeightToFitViewport } from '@/lib/chartViewportFit';
import { buildCampaignCardData, waitForCampaignListHeal, type CampaignCardData } from '@/lib/campaignListCache';
import { formatLegPriceChangePct, legPriceChangeDirection, type LegPriceChangeDirection } from '@/lib/legPriceChange';
import { PRICE_CHANGE_EXIT_RULE_TEXT, computeAddEfficiency, formatEfficiency } from '@/lib/campaignMainPriceChange';
import { computeCurrentAccountEquity } from '@/lib/accountEquity';
import { formatCampaignDisplayCode, resolveCampaignAccountName } from '@/lib/campaignCode';
import {
  appendCampaignEvent,
  closeCampaign,
  deleteCampaign,
  getCampaignFullData,
  listDeletedCampaigns,
  permanentlyDeleteCampaign,
  restoreCampaign,
  updateCampaignImportance,
} from '@/lib/journalApi';
import {
  campaignPayoffRatioMultiple,
  formatCampaignPayoffRatio,
  resolveCampaignInitialRiskFraction,
} from '@/lib/campaignAnalysis';
import { fetchLegExitPriceCorrections } from '@/lib/campaignLegExecution';
import type { CampaignInitialRiskSource } from '@/lib/campaignAnalysis';
import { LEG_THEORETICAL_FACTOR_HINT } from '@/lib/campaignLegGeometricFactor';
import { EXECUTION_WEAR_COMPONENT_LABEL, EXECUTION_WEAR_COMPONENT_RULES, EXECUTION_WEAR_COMPONENTS, EXECUTION_WEAR_FORMULA, EXECUTION_WEAR_RULE, formatCompactExecutionWearR, formatExecutionWearParts, formatExecutionWearR, PAYOFF_RATIO_WEAR_FORMULA } from '@/lib/campaignExecutionWear';
import { computeMagicB, payoffRatioHedgeWear, EFFECTIVE_PRICE_CHANGE_FORMULA, EFFECTIVE_PRICE_CHANGE_RULE, formatActualTheoreticalMetric, MAGIC_B_METHODS_DESCRIPTION, MAGIC_B_RULE, POSITION_GEOMETRIC_ALPHA_RULE, POSITION_GEOMETRIC_FORMULA, POSITION_THEORETICAL_FORMULA } from '@/lib/campaignGeometricMetrics';
import { MagicBMethodFormulas } from '@/components/journal/MagicBMethodFormulas';
import { PAYOFF_RATIO_FORMULA } from '@/lib/campaignB';
import {
  BULK_CLOSE_STATUS_LABELS,
  CLOSE_TIME_SOURCE_LABELS,
  planBulkCampaignClose,
  type BulkClosePlanItem,
} from '@/lib/campaignBulkClose';
import {
  ARITHMETIC_EXPECTANCY_WIN_RATE,
  computeCampaignExpectanciesFromMagicB,
  formatArithmeticExpectancy,
} from '@/lib/campaignMetrics';
import { summarizeAsymmetricRiskMetrics } from '@/lib/asymmetricRiskMetrics';
import { isResolvedCampaign, summarizeCampaignPerformance } from '@/lib/kellySizing';
import {
  ALL_CAMPAIGN_OPERATION_RANGE,
  CAMPAIGN_RANGE_PRESETS,
  beijingDayKey,
  describeOperationRange,
  isAllRange,
  isValidDayKey,
  isWithinOperationRange,
  matchPreset,
  presetOperationRange,
  type CampaignOperationRange,
} from '@/lib/campaignOperationRange';
import { FIXED_DRAWDOWN_FRACTION } from '@/lib/geometricExpectancy';
import {
  campaignAchievedMirrorTp,
  mirrorTpOutcome,
  summarizeMirrorTp,
  type MirrorTpOutcome,
} from '@/lib/mirrorTpSummary';
import { LEG_ROLE_LABELS } from '@/lib/strategyTemplates';
import { campaignOperationTime } from '@/lib/objectiveOperationTime';
import {
  buildCampaignMetricSeries,
  type CampaignMetricSeries,
} from '@/lib/campaignMetricSeries';
import { formatBeijingTime } from '@/lib/timeFormat';
import { MINOR_METRIC_KEYS, MINOR_METRICS_NAMES, MINOR_TOGGLE_CLASS } from '@/lib/campaignMinorMetrics';
import { useShowMinorMetrics } from '@/hooks/useShowMinorMetrics';
import { cardMetricGridTemplate, cardMetricItemWidths } from '@/lib/campaignCardMetricWidths';
import {
  formatGeometricGrowth, formatGeometricGrowthMethods, geometricGrowthBinValue, summarizeGeometricExpectancy, GEOMETRIC_GROWTH_FORMULA, GEOMETRIC_GROWTH_METHOD_ONE, GEOMETRIC_GROWTH_METHOD_THREE, GEOMETRIC_GROWTH_METHOD_TWO, GEOMETRIC_GROWTH_MISSING_RULE, GEOMETRIC_GROWTH_RULE,
  formatCompactUnitRise, formatCompactUsd, formatUnitRise, formatUnitUsd, POSITION_PROFIT_FORMULA, POSITION_PROFIT_METHOD_ONE, POSITION_PROFIT_METHOD_TWO, POSITION_PROFIT_RULE, UNIT_METRICS_MISSING_RULE,
  UNIT_PROFIT_FORMULA, UNIT_PROFIT_RULE, UNIT_RISE_FORMULA, UNIT_RISE_RULE,
} from '@/lib/campaignUnitProfit';
import type { CampaignStatus, LegRole, TradeCampaign, TradeJournal } from '@/types/journal';
import { orderedCampaignExportTargets, toggleCampaignSelection, type CampaignExportTarget } from '@/lib/campaignBatchSelection';
import {
  appendSortLevel,
  campaignLeverage,
  clearSortChain,
  describeSortLevelEffects,
  importanceValue,
  SELF_RATING_LABELS,
  selfRatingLabel,
  isContinuousSortMode,
  isSignSplitSortMode,
  isUnitSplitSortMode,
  POSITION_AMPLIFICATION_UNIT,
  parseCampaignSortChain,
  removeSortLevel,
  resolveSortBinning,
  rowAddEfficiency,
  rowOverviewSortMetric,
  OVERVIEW_EXTRA_SORT_MODES,
  type OverviewExtraSortMode,
  rowAddCount,
  rowPositionAmplification,
  rowPositionGeometricMultiple,
  rowPositionGeometricMultipleTheoretical,
  rowRelativePriceChange,
  rowEffectivePriceChangePct,
  rowEffectivePriceChangeMultiple,
  rowMagicB,
  rowUnitRise,
  rowGeometricGrowth,
  rowGeometricGrowthMagic,
  rowGeometricGrowthTheoretical,
  rowUnitProfit,
  rowExecutionWear,
  rowExecutionWearR,
  rowPositionProfit,
  rowPositionProfitTheoretical,
  rowMainPriceEfficiency,
  rowUnrealizedPriceChangePct,
  rowMirrorTpRank,
  rowPayoffRatio,
  selectSortMode,
  sortBinValue,
  sortCampaignRows,
  sortChainKey,
  summarizeSortCrossTab,
  summarizeSortGroups,
  toggleSortLevel,
  writeCampaignSortParams,
  type CampaignSortBinning,
  type SortCrossTab,
  type SortQuartile,
  type SortCrossTabColumn,
  type SortGroupKey,
  type SortGroupLevelStat,
  type CampaignSortChain,
  type CampaignSortDirection,
  type CampaignSortMode,
  type SortLevelEffect,
} from '@/lib/campaignListSort';
const MemoCampaignMetricScatterPlot = memo(CampaignMetricScatterPlot);

/** 页眉高度（h-14 + 1px 下边框）：统计 / 排序吸顶区的 top-[57px] 与它对齐。 */
const CAMPAIGN_PAGE_HEADER_HEIGHT = 57;
/** 散点图绘图区的高度占「窗口高 − 吸顶区」的比例。 */
const CHART_BOX_SCREEN_RATIO = 0.9;
/** 滚到绘图区时，绘图盒顶边与吸顶区之间留的空。 */
const CHART_SCROLL_GAP = 6;

/** 散点图还画不出来时的等高占位：一句话 + 进度条 + 「已完成 / 总数」。读战役目录与算涨幅未兑现共用。 */
function ChartPreparingPlaceholder({ testId, title, loaded, total, emptyLabel, hint }: {
  testId: string;
  title: string;
  loaded: number;
  total: number;
  /** total 还是 0 时写在进度条下面的话 */
  emptyLabel: string;
  hint?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="mx-auto flex min-h-[22rem] w-full max-w-[58rem] flex-col items-center justify-center gap-3 px-6 text-center"
      role="status"
      aria-live="polite"
    >
      <div className="text-[12px] font-medium text-foreground">{title}</div>
      <div className="h-1.5 w-full max-w-72 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
          style={{ width: `${total > 0 ? Math.round((loaded / total) * 100) : 0}%` }}
        />
      </div>
      <div className="font-mono text-[10px] tabular-nums text-muted-foreground">
        {total > 0 ? `${loaded} / ${total} 场` : emptyLabel}
      </div>
      {hint ? <div className="text-[10px] text-muted-foreground/70">{hint}</div> : null}
    </div>
  );
}
const LazyCampaignBatchExportDialog = lazy(() => import('@/components/journal/CampaignBatchExportDialog')
  .then(module => ({ default: module.CampaignBatchExportDialog })));

/**
 * 批量下载弹窗是按需加载的一块代码：加载失败（断网、发版后旧页面拿不到新分块）只关掉弹窗并提示，
 * 不能让错误一路冒上去把整张战役列表卸掉成白屏。
 */
class BatchExportLoadBoundary extends Component<{ children: ReactNode; onError: (error: Error) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { this.props.onError(error); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** 列表行加上依赖全表统计的两个期望。 */
type CampaignMetricData = CampaignCardData & {
  arithmeticExpectancy: number | null;
  geometricExpectancy: number | null;
};

type CampaignDisplayData = CampaignMetricData & {
  initialRiskFraction: number | null;
  initialRiskSource: CampaignInitialRiskSource | null;
  riskAccountEquity: number | null;
};

type CampaignMetricChartKey =
  | OverviewExtraSortMode
  | 'odds'
  | 'oddsDistribution'
  | 'expectedDrawdownPct'
  | 'expectedDrawdownPctBars'
  | 'arithmeticExpectancy'
  | 'geometricExpectancy'
  | 'geometricExpectancyDistribution'
  | 'importance'
  | 'importanceBars'
  | 'mirrorTp'
  | 'mirrorTpBars'
  | 'mainPriceChange'
  | 'mainPriceChangeDistribution'
  | 'mainPriceEfficiency'
  | 'mainPriceEfficiencyDistribution'
  | 'unrealizedPriceChangePct'
  | 'unrealizedPriceChangePctDistribution'
  | 'addEfficiency'
  | 'addEfficiencyDistribution'
  | 'addCount'
  | 'addCountBars'
  | 'positionAmplification'
  | 'positionAmplificationDistribution'
  | 'positionGeometricMultiple'
  | 'positionGeometricMultipleTheoretical'
  | 'positionGeometricMultipleTheoreticalDistribution'
  | 'positionGeometricMultipleDistribution'
  | 'effectivePriceChangePct'
  | 'effectivePriceChangePctDistribution'
  | 'effectivePriceChangeMultiple'
  | 'effectivePriceChangeMultipleDistribution'
  | 'magicB'
  | 'magicBDistribution'
  | 'unitRise'
  | 'unitRiseDistribution'
  | 'unitProfit'
  | 'unitProfitDistribution'
  | 'executionWear'
  | 'executionWearDistribution'
  | 'positionProfit'
  | 'positionProfitDistribution'
  | 'arithmeticExpectancyDistribution';

type CampaignMetricChartConfig = {
  key: CampaignMetricChartKey;
  /** 喂图的数据序列来自哪个键；缺省就是自己。分布图与时序图共用同一份神奇的 b序列。 */
  sourceKey?: CampaignMetricChartKey;
  /** 缺省 'time'。 */
  view?: CampaignMetricChartView;
  /** 同一指标有多种看法时，面板右上角切换键上的短标签（时序 / 分布 / 柱状）。 */
  viewLabel?: string;
  viewTestId?: string;
  label: string;
  chartLabel: string;
  seriesLabel: string;
  guide: CampaignMetricScatterGuide;
  missingValueLabel: string;
  colorMode: CampaignMetricColorMode;
  formatValue: (value: number) => string;
  /** 通用分布图（首仓涨跌幅、首仓涨跌幅倍数、加仓效用、算术期望）的读法：单位、0 线、正值占比、额外参照线。 */
  distribution?: CampaignMetricDistributionSpec;
};

type CampaignListNavigationState = {
  fromCampaignList: true;
};

type CampaignFormulaPopover =
  | `${OverviewExtraSortMode}Sort`
  | 'captureRate'
  | 'expectedDrawdownPct'
  | 'arithmeticExpectancy'
  | 'geometricExpectancy'
  | 'importanceSort'
  | 'mirrorTpSort'
  | 'validCampaigns'
  | 'operationRange'
  | 'mirrorTp'
  | 'winRate'
  | 'averagePayoffRatio'
  | 'expectedValue'
  | 'geometricEdge'
  | 'asymmetricRisk'
  | 'mainPriceChangeSort'
  | 'mainPriceEfficiencySort'
  | 'unrealizedPriceChangePctSort'
  | 'addEfficiencySort'
  | 'addCountSort'
  | 'positionAmplificationSort'
  | 'positionGeometricMultipleSort'
  | 'positionGeometricMultipleTheoreticalSort'
  | 'effectivePriceChangePctSort'
  | 'effectivePriceChangeMultipleSort'
  | 'magicBSort'
  | 'unitRiseSort'
  | 'unitProfitSort'
  | 'executionWearSort'
  | 'executionWearStat'
  | 'positionProfitSort'
  | 'sortChain';

/**
 * 【用户要求】排序行依次是：操作时间、镜像止盈 ┆ 预期回撤、首仓涨跌幅、首仓涨跌幅倍数、神奇的 b、加仓效用、几何期望、算术期望 ┆
 * 杠杆倍数、自评、字母（默认仍按操作时间排序）。
 * 【用户要求】删掉「DSI 贡献」「USI 贡献」两个排序项（几乎跟神奇的 b重复）；详情页盈亏概览的 DSI/USI 贡献与统计概览的「不对称风险」保留。
 * 【用户要求】封面指标格的先后与这里一致：镜像止盈之后就是中间那一组七项（见 CampaignCard 的指标格）。
 * 排序行左对齐依次排开。
 */
const ALL_SORT_OPTIONS: { value: CampaignSortMode; label: string }[] = [
  { value: 'time', label: '操作时间' },
  { value: 'expectedDrawdownPct', label: '预期回撤' },
  { value: 'effectivePriceChangePct', label: '相对涨幅' },
  { value: 'addCount', label: '加仓次数' },
  { value: 'positionGeometricMultiple', label: '几何仓位' },
  { value: 'magicB', label: '神奇的 b' },
  { value: 'captureRate', label: '盈亏比' },
  // 【用户要求】L_磨损放在盈亏比后面
  { value: 'executionWear', label: 'L_磨损' },
  // 【用户要求】几何期望放在盈亏比后面（原「几何增长」与「几何期望」合并，统一叫几何期望）
  { value: 'geometricExpectancy', label: '几何期望' },
  { value: 'initialExpectedMaxLoss', label: '最大预期亏损' },
  { value: 'realizedPnl', label: '已实现 P&L' },
  { value: 'positionAmplification', label: '仓位放大' },
  { value: 'addEfficiency', label: '加仓效用' },
  { value: 'arithmeticExpectancy', label: '算术期望' },
  // 【用户要求】单位涨幅 ΔP、单位利润 U、仓位利润 W 放在算术期望后面
  { value: 'unitRise', label: '单位涨幅' },
  { value: 'unitProfit', label: '单位利润' },
  { value: 'positionProfit', label: '仓位利润' },
  { value: 'mainPriceChange', label: '首仓涨跌幅' },
  { value: 'mainPriceEfficiency', label: '首仓涨跌幅倍数' },
  { value: 'peakPriceChange', label: '峰值涨幅' },
  { value: 'unrealizedPriceChangePct', label: '涨幅未兑现' },
  { value: 'dynamicMaxDrawdownPct', label: '动态最大回撤' },
  // 【用户要求】2026-10-26 静态最大回撤紧跟动态最大回撤
  { value: 'staticMaxDrawdownPct', label: '静态最大回撤' },
  { value: 'mirrorTp', label: '镜像止盈' },
  { value: 'leverage', label: '杠杆倍数' },
  { value: 'importance', label: '自评' },
  { value: 'alpha', label: '字母' },
];
/**
 * 【用户要求】排序行只放交易战役封面上有的指标（指标格十四项，加标题行的操作时间、杠杆倍数，再加「自评」「字母」），次序沿用上面这张表；
 * 封面指标格的先后与这里一致。最大预期亏损、已实现 P&L、峰值涨幅不在封面上，从排序行拿掉；它们的排序能力仍在（统计概览等入口照常可用），标签取 ALL_SORT_OPTIONS。
 * 【用户要求】2026-10-26 动态最大回撤、静态最大回撤放进排序行与封面（涨幅未兑现之后）。
 */
const SORT_ROW_MODES: ReadonlySet<CampaignSortMode> = new Set<CampaignSortMode>([
  'time', 'expectedDrawdownPct', 'effectivePriceChangePct', 'addCount', 'positionGeometricMultiple', 'magicB', 'captureRate', 'executionWear', 'geometricExpectancy',
  'positionAmplification', 'addEfficiency', 'arithmeticExpectancy', 'unitRise', 'unitProfit', 'positionProfit',
  'mainPriceChange', 'mainPriceEfficiency', 'unrealizedPriceChangePct', 'dynamicMaxDrawdownPct', 'staticMaxDrawdownPct', 'mirrorTp', 'leverage', 'importance', 'alpha',
]);
const SORT_OPTIONS = ALL_SORT_OPTIONS.filter(option => SORT_ROW_MODES.has(option.value));

/**
 * 【用户要求】排序行「还是用左对齐吧」：按钮按 SORT_OPTIONS 的次序从左依次排开、间距均匀，不再为了对齐封面的列线而拉开空隙。
 * 两条短分隔线把它分成三组，中间一组正是封面上镜像止盈之后的七项指标：
 *   操作时间 · 镜像止盈 ┆ 预期回撤 · 首仓涨跌幅 · 首仓涨跌幅倍数 · 神奇的 b · 加仓效用 · 加仓次数 · 几何期望 · 算术期望 ┆ 杠杆倍数 · 自评 · 字母
 */
const SORT_DIVIDERS_BEFORE: ReadonlySet<CampaignSortMode> = new Set<CampaignSortMode>(['expectedDrawdownPct', 'mainPriceChange', 'mirrorTp']);
/** 读数来自按需加载的持仓 K 线（排序或开图时才算）：图表按钮在 0 个点时也能点，按钮上写已处理 / 总数。 */
const PRICE_PATH_MODES: ReadonlySet<string> = new Set(['unrealizedPriceChangePct', 'peakPriceChange', 'dynamicMaxDrawdownPct', 'staticMaxDrawdownPct']);
const SORT_LABEL_BY_MODE = Object.fromEntries(ALL_SORT_OPTIONS.map(option => [option.value, option.label])) as Record<CampaignSortMode, string>;

const OVERVIEW_SORT_DETAILS: Record<OverviewExtraSortMode, { label: string; unit: string; formula: string }> = {
  initialExpectedMaxLoss: { label: '最大预期亏损', unit: 'USDT', formula: '沿用初始开仓的最大预期亏损 L₀，与盈亏概览一致。' },
  realizedPnl: { label: '已实现 P&L', unit: 'USDT', formula: '沿用本场已实现净盈亏，包含现有平仓价校正及结算口径。' },
  peakPriceChange: { label: '峰值涨幅', unit: '%', formula: '主力有效持仓期间，按主力方向计算的最大有利价格涨幅。' },
  dynamicMaxDrawdownPct: { label: '动态最大回撤', unit: '%', formula: '主力有效持仓期间，从此前峰值到后续谷值的最大价格回撤。' },
  staticMaxDrawdownPct: { label: '静态最大回撤', unit: '%', formula: '主力有效持仓期间，最不利价格离买入价的跌幅占买入价的百分比：主多 = (买入价 − 最低价) ÷ 买入价，主空看最高价；从未跌破买入价记 0%。' },
};

/**
 * 【用户要求】多级排序（「先让镜像止盈的排序固定下来，然后在此基础上再排序加仓效用」）：
 * 单击排序项 = 只按这一项排（与原来一样）；排序项右上角的「+」= 把它追加为下一级；排序行下方的排序链逐级切方向、移除、清除。
 * 只有一级时，排序行、封面与原来逐像素相同：「+」只在悬停 / 键盘聚焦时显形，级数角标与排序链都不出现。
 */
/** 第二级及以后在排序行里的样子：淡琥珀描边与底色，比第一级（实底 + 阴影）轻一档。 */
const SORT_THEN_BUTTON = 'border-[#F0B90B]/35 text-foreground/85 hover:border-[#F0B90B]/55 hover:bg-foreground/[0.03]';
const SORT_THEN_ARROW = 'text-[#C98500]/75 dark:text-[#F0B90B]/70';
/**
 * 「+」：挂在排序按钮右上角（14px 小圆钮，与多级时的级数角标同一个位置——加层后这个角上就换成 ②），不占尺寸，
 * 不压在按钮本体上：按钮连同 Σ 的单击、双击、右键都与原来一样。
 * 只在能悬停的设备上出现（悬停这一项、或键盘聚焦到它时显形）；没显形时 pointer-events-none，不会被看不见地点中。
 * 触屏没有悬停，改用长按排序项加层（见 sortLongPressHandlers）。
 */
const SORT_ADD_BUTTON = 'pointer-events-none absolute -right-1 -top-1 hidden h-3.5 w-3.5 items-center justify-center rounded-full bg-background text-[#B7860B] opacity-0 shadow-[0_1px_2px_rgba(15,23,42,0.12)] ring-1 ring-inset ring-[#F0B90B]/60 transition-[opacity,background-color,color] duration-150 hover:bg-[#F0B90B] hover:text-black focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 group-hover/sort:pointer-events-auto group-hover/sort:opacity-100 dark:text-[#F0B90B] dark:hover:text-black [@media(hover:hover)]:inline-flex';
/** 级数：排序行右上角的角标与排序链里每一级前面的序号共用。 */
const SORT_LEVEL_BADGE = 'inline-flex h-3 min-w-3 items-center justify-center rounded-full px-[3px] font-mono text-[8px] font-semibold leading-none tabular-nums';
const SORT_LEVEL_BADGE_FIRST = 'bg-[#F0B90B] text-black';
const SORT_LEVEL_BADGE_THEN = 'bg-background text-[#8F6B00] ring-1 ring-inset ring-[#F0B90B]/60 dark:text-[#F0B90B]';
/** 排序链上的一级：第一级实一档，之后各级轻一档（与封面高亮同一个主次）。 */
const SORT_CHAIN_CHIP_FIRST = 'border-[#F0B90B]/45 bg-[#F0B90B]/[0.08] font-medium text-foreground';
const SORT_CHAIN_CHIP_THEN = 'border-[#F0B90B]/25 bg-[#F0B90B]/[0.03] text-foreground/85';
/** 排序链上的小按钮（切方向 / 移除 / 清除 / ⓘ）：手机上 28px 高好点按，≥ 640px 收成 24px。 */
const SORT_CHAIN_CONTROL = 'inline-flex h-7 items-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/70 sm:h-6';
/**
 * 排序链芯片上的附注，夹在名称与 × 之间；细节放悬停提示，点它（手机没有悬停）或回车打开 ⓘ，ⓘ 末尾的「当前」段逐级写出同一串明细：
 *   · 第一级的「分档」（连续指标作第一级、链上不止一级时按四分位分档，见 resolveSortBinning）；
 *   · 第二级起的「N 场」（本级在前面各级并列的战役里真分出先后的几场）或「未起作用」（前面各级没有并列 / 并列的读数全相同 / 并列的都算不出）。
 * 【用户反馈】「多级排序从第二级开始，排序似乎不起作用了」——有了这一格，第二级有没有起作用一眼能看出来。
 */
const SORT_CHAIN_NOTE = `${SORT_CHAIN_CONTROL} select-none border-l border-[#F0B90B]/20 px-1 text-[9px] leading-none`;
const SORT_CHAIN_NOTE_BINNED = 'font-medium text-[#8F6B00] dark:text-[#F0B90B]/85';
const SORT_CHAIN_NOTE_EFFECT = 'font-mono tabular-nums text-muted-foreground/70';
const SORT_CHAIN_NOTE_IDLE = 'text-[#B7860B]/75 dark:text-[#F0B90B]/55';

/**
 * 分布交叉表的琥珀热力色阶。原来的 6% + 占比 × 40% 在常见的 10%～40% 区间只差约 12 个百分点，
 * 肉眼几乎分不出。现在放大常用区间、在 50% 后封顶：12% / 25% / 37% 分别约为 14% / 25% / 34%，
 * 同时避免极端单元格变成实心黄块而压住文字。
 */
export function sortCrossTabHeatOpacity(share: number): number {
  if (!Number.isFinite(share) || share <= 0) return 0;
  return Math.min(0.445, 0.045 + Math.min(share, 0.5) * 0.8);
}
/** 触屏长按排序项多久算「加为下一级」。 */
const SORT_LONG_PRESS_MS = 450;

/**
 * 战役封面指标行：从左排起，上一行淡色指标名、下一行等宽数字；上下各张卡的同名项落在同一条竖线上。
 * 【用户要求】「交易战役上的指标分成两排吧，战役的封面可以适当增高，这样每个指标数值的字体大小就可以设置成一致的了」：
 * 不再按读数估宽、不再按格宽缩字号——数值一律 11px、指标名一律 10px。
 */
// 【用户要求】封面指标分成两排、字号一致：≥ 1280px 每排九格（十八项正好两排），640–1279px 每排六格，手机两列。
// 【用户要求】「统一向左对齐，不必完全占满右边的空间，我喜欢留白；能够完整显示即可，不要有太大间隙」：
// 每列只取这一列实际最宽的读数（列表容器上的 --cm-cols-6 / --cm-cols-9，见 cardMetricGridStyle），从左排起，右边留白
const CARD_METRIC_STRIP = 'grid grid-flow-col grid-rows-1 justify-start gap-0.5 overflow-x-auto overscroll-x-contain whitespace-nowrap [grid-template-columns:var(--cm-cols)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
/** 指标行外框的内边距：再加上每项自己的 10px，首项文字与卡片标题行（CAMPAIGN_COLUMNS_INSET）同一起点。 */
const CARD_METRIC_STRIP_INSET = 'px-1.5 py-1 sm:px-2.5';
/** 排序行补一条透明的 1px 边框、与卡片同样的内边距：行首与封面左缘对齐。 */
const CAMPAIGN_COLUMNS_FRAME = 'border-x border-transparent';
/** 排序行、统计概览与卡片展开详情的左右内边距（封面指标行的首格文字也落在这条线上，见 CARD_METRIC_STRIP_INSET）。 */
const CAMPAIGN_COLUMNS_INSET = 'px-4 sm:px-5';

/**
 * 公式 / 统计浮层与视口边缘至少留 12px：靠左的按钮（如排序行的「首仓涨跌幅」、概览的「有效战役」）用 align="end" 打开时，
 * 浮层被推回视口内也不会贴着屏幕左缘；很窄的屏幕上宽度同样让出两侧这 12px（POPOVER_VIEWPORT_MAX_W）。
 */
const POPOVER_COLLISION_PADDING = 12;
const POPOVER_VIEWPORT_MAX_W = 'max-w-[calc(100vw_-_24px)]';

/**
 * 会**过滤掉**缺少该指标的战役的排序档：空列表时要说清是「没有战役」还是「有战役但都算不出这个指标」。
 * 此前杠杆这一档同样在过滤，却只显示「尚无战役」，看上去像战役丢了。
 */
const SORT_EMPTY_HINTS: Partial<Record<CampaignSortMode, { noun: string; hint: string }>> = {
  captureRate: { noun: '可计算盈亏比', hint: '已实现净盈亏除以初始最大预期亏损；缺少有效初始风险时不计算' },
  expectedDrawdownPct: { noun: '可计算预期回撤', hint: '缺少主力开仓价或初始对冲 A/B 价格的战役不会进入当前排序' },
  arithmeticExpectancy: { noun: '可计算算术期望', hint: '缺少有效盈亏比时不计算' },
  geometricExpectancy: { noun: '可计算几何期望', hint: `${GEOMETRIC_GROWTH_FORMULA}；${GEOMETRIC_GROWTH_MISSING_RULE}` },
  leverage: { noun: '记录了杠杆倍数', hint: '没有记录杠杆倍数、各腿也没有杠杆的战役不会进入当前排序' },
  mainPriceChange: { noun: '主力已平仓', hint: '首仓涨跌幅按战役算（开仓价取主力最有利的一笔，主力平仓时有对冲锁住行情就按对冲开仓价），主力都还没平仓的战役不会进入当前排序' },
  mainPriceEfficiency: {
    noun: '可计算首仓涨跌幅倍数',
    hint: '首仓涨跌幅倍数 = 主力首仓涨跌幅 ÷ 预期回撤；主力还没平仓、或缺少主力开仓价 / 初始对冲 A/B 价格的战役不会进入当前排序',
  },
  unrealizedPriceChangePct: {
    noun: '可计算涨幅未兑现',
    hint: '需要主力首仓涨跌幅与历史 K 线峰值；暂时缺少读数的战役保留在末尾',
  },
  addEfficiency: {
    noun: '可计算加仓效用',
    hint: '加仓效用 = 盈亏比 ÷ |首仓涨跌幅倍数|，只算做过加仓、且首仓涨跌幅倍数不为 0.00 的战役；其余战役不会进入当前排序',
  },
  unitRise: { noun: '可计算单位涨幅', hint: `${UNIT_RISE_FORMULA}；${UNIT_METRICS_MISSING_RULE}` },
  executionWear: { noun: '可计算 L_磨损', hint: `${EXECUTION_WEAR_FORMULA}；只算主多战役，四项都读不到依据时不计算` },
  unitProfit: { noun: '可计算单位利润', hint: `${UNIT_PROFIT_FORMULA}；${UNIT_METRICS_MISSING_RULE}` },
  positionProfit: { noun: '可计算仓位利润', hint: `${POSITION_PROFIT_FORMULA}；${UNIT_METRICS_MISSING_RULE}` },
  positionAmplification: {
    noun: '可计算仓位放大',
    hint: '仓位放大 = 主方向总名义仓位 ÷ 主力开仓名义仓位；读不出主力开仓名义仓位的战役不会进入当前排序（没有加仓的是 1.00x，照样进入）',
  },
};

const CAMPAIGN_LIST_SCROLL_KEY_PREFIX = 'journal-campaign-list-scroll:';

function formatSignedMetric(value: number, suffix = '', digits = 2): string {
  const normalized = Math.abs(value) < 10 ** -(digits + 1) ? 0 : value;
  return `${normalized > 0 ? '+' : ''}${normalized.toFixed(digits)}${suffix}`;
}

/** 原盈亏比的分组均值，按初始风险单位 R 显示。 */
function formatGroupPayoffRatio(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}R`;
}

/**
 * 镜像止盈四档的文案。右边三档一律带「已实现」前缀：它们与「未实现」不是并列的四种结果，
 * 而是「镜像止盈有没有成交」这一层之下、成交之后的三种收场。
 * 只写「亏损 / 持平 / 盈利」会被读成另一个维度。
 */
/**
 * 六档的轴标签。中间那一档同时收「持平（|b| ≤ 0.1）」与「尚未结束」两种战役，
 * 标签必须把「进行中」写出来——卡片上那一场显示的是「已实现·进行中」，
 * 图上若只写「持平」，同一场战役在同一页上就有了两个说法。
 */
const MIRROR_TP_RANK_LABELS = [
  '未实现·亏损',
  '未实现·持平/进行中',
  '未实现·盈利',
  '已实现·亏损',
  '已实现·持平/进行中',
  '已实现·盈利',
] as const;

function formatMirrorTpMetric(value: number): string {
  const rounded = Math.round(value);
  if (Math.abs(value - rounded) > 0.001) return value.toFixed(1);
  return MIRROR_TP_RANK_LABELS[Math.min(MIRROR_TP_RANK_LABELS.length - 1, Math.max(0, rounded))];
}

/**
 * 【用户要求】首仓涨跌幅、首仓涨跌幅倍数、加仓效用、算术期望也配「分布」看法并默认打开（同神奇的 b）。
 * 四张分布图共用的两句参考线说明：密度曲线与越界三角的读法四张图一字不差，写一份免得各自漂移。
 */
const METRIC_DISTRIBUTION_DENSITY_NOTE = '灰色曲线：高斯核密度估计（Silverman 带宽）换算成每档期望场数，与点列共用同一条场数轴；带宽约两档宽，尖峰处会低于实际堆高，是趋势轮廓而不是包络。';
const METRIC_DISTRIBUTION_CLAMP_NOTE = '显示区间留给主体（p2–p98 之内再按四分位距裁掉长尾，每一侧最多约一成），超出的极端值贴边画成三角并在图下计数；提示框、摘要统计与点击跳转仍用原值。';
/** 单场算术期望的胜率是常数（见 ARITHMETIC_EXPECTANCY_WIN_RATE）：说明里的式子与「E = 0 ↔ b」的换算都从它推，不手写数字。 */
const ARITHMETIC_WIN_RATE_PCT = Math.round(ARITHMETIC_EXPECTANCY_WIN_RATE * 100);
/** Eᵢ = 0 ⇔ bᵢ = (1 − P) ÷ P；P = 50% 时是无量纲的 +1。 */
const ARITHMETIC_BREAK_EVEN_PAYOFF = `+${Number(((1 - ARITHMETIC_EXPECTANCY_WIN_RATE) / ARITHMETIC_EXPECTANCY_WIN_RATE).toFixed(2))}`;

/**
 * 散点颜色一律按这一场的原盈亏比正负分（镜像止盈图另按 |b| ≤ 0.1 记持平，与它的柱子分档一致）：
 * 纵 / 横轴是什么指标都一样，颜色只报「这一场最后是赚是亏」。与 CampaignMetricScatterPlot 的 signed / risk / importance 配色同序。
 */
const PAYOFF_SIGN_COLORS: CampaignMetricChartConfig['guide']['colors'] = [
  { token: 'profit', label: '绿色圆点：这一场盈亏比 > 0。' },
  { token: 'loss', label: '红色菱形：这一场盈亏比 < 0。' },
  { token: 'neutral', label: '灰色空心圈：盈亏比 = 0，或缺少有效初始风险依据。' },
];

const CAMPAIGN_METRIC_CHART_CONFIGS: readonly CampaignMetricChartConfig[] = [
  ...(['positionGeometricMultiple', 'positionGeometricMultipleTheoretical', 'effectivePriceChangePct', 'magicB'] as const).flatMap((key): CampaignMetricChartConfig[] => {
    const quantity = key === 'positionGeometricMultiple' || key === 'positionGeometricMultipleTheoretical';
    const theoretical = key === 'positionGeometricMultipleTheoretical';
    const magic = key === 'magicB';
    const label = quantity ? theoretical ? '几何仓位（理论）' : '几何仓位' : magic ? '神奇的 b' : '相对涨幅';
    const definition = quantity
      ? `${theoretical ? POSITION_THEORETICAL_FORMULA : POSITION_GEOMETRIC_FORMULA}。${theoretical ? LEG_THEORETICAL_FACTOR_HINT : POSITION_GEOMETRIC_ALPHA_RULE}最初的 1 对应初始主力与镜像币数之和；αf 为首次实际减仓比例。`
      : magic ? `${MAGIC_B_METHODS_DESCRIPTION} ${MAGIC_B_RULE}`
      : `${EFFECTIVE_PRICE_CHANGE_FORMULA}。${EFFECTIVE_PRICE_CHANGE_RULE}`;
    const formatValue = (value: number) => magic ? formatSignedMetric(value) : `${value.toFixed(2)}${quantity ? 'x' : '×'}`;
    return [{
      key, label, chartLabel: `${label}图`, seriesLabel: `${label}时序`, viewLabel: '时序',
      viewTestId: `campaign-${key}-view-time`, missingValueLabel: label, colorMode: 'signed', formatValue,
      guide: { yAxis: magic ? definition : `${label} = ${definition}`, point: '每个点是一场战役，按客观操作时间排列；点位表示本指标，颜色按该战役原盈亏比的正负。缺少依据的战役不进图。', colors: PAYOFF_SIGN_COLORS,
        ...(magic ? { referenceLines: ['b = 0 表示相对涨幅为零（F = Kₘ），不是整场净盈亏持平；b = −1 仅为几何指标参照值。'] } : {}) },
    }, {
      key: `${key}Distribution`, sourceKey: key,
      view: 'distribution', viewLabel: '分布', viewTestId: `campaign-${key}-view-distribution`,
      label: `${label}分布`, chartLabel: '分布图', seriesLabel: `${label}分布`, missingValueLabel: label,
      colorMode: 'signed', formatValue,
      guide: { yAxis: '同一读数附近的战役数量，点位向上堆叠。', point: `${magic ? definition : `${label} = ${definition}`} 横轴按封面两位小数读数，点的颜色按原盈亏比正负。`, colors: PAYOFF_SIGN_COLORS,
        referenceLines: [METRIC_DISTRIBUTION_DENSITY_NOTE, METRIC_DISTRIBUTION_CLAMP_NOTE] },
      distribution: quantity ? { unit: '倍', zeroLine: false, references: [{ value: 1, label: '1.00 初始主力与镜像总币量基准', shareLabel: '加仓累积放大（> 1）' }] }
        : magic ? { unit: '倍', zeroLine: true, zeroLabel: 'b = 0', zeroMeaning: '相对涨幅为零（F = Kₘ），不代表净结算持平', positiveShareLabel: '神奇的 b 为正' }
        : { unit: '倍', zeroLine: true, zeroLabel: 'F = Kₘ', zeroMeaning: '最终平仓价等于末次加仓支撑线', positiveShareLabel: '相对涨幅为正' },
    }];
  }),
  // 【用户要求】几何期望（原「几何增长」与「几何期望」合并）：时序 + 分布（默认分布），图上按方法一（盈亏比）
  ...(['geometricExpectancy'] as const).flatMap((key): CampaignMetricChartConfig[] => {
    const label = '几何期望';
    const definition = `${GEOMETRIC_GROWTH_METHOD_ONE}；${GEOMETRIC_GROWTH_METHOD_TWO}；${GEOMETRIC_GROWTH_METHOD_THREE}。${GEOMETRIC_GROWTH_RULE}`;
    const formatValue = (value: number) => formatGeometricGrowth(value);
    return [{
      key, label, chartLabel: `${label}图`, seriesLabel: `${label}时序`, viewLabel: '时序',
      viewTestId: `campaign-${key}-view-time`, missingValueLabel: label, colorMode: 'signed', formatValue,
      guide: { yAxis: definition, point: '每个点是一场战役，按客观操作时间排列；点位表示方法一的读数，颜色按该战役原盈亏比的正负。缺少依据的战役不进图。', colors: PAYOFF_SIGN_COLORS,
        referenceLines: ['1.00 表示不增不减（盈亏比 = 0）；0 表示这一注把本金输光（盈亏比 = −10）。'] },
    }, {
      key: `${key}Distribution`, sourceKey: key,
      view: 'distribution', viewLabel: '分布', viewTestId: `campaign-${key}-view-distribution`,
      label: `${label}分布`, chartLabel: '分布图', seriesLabel: `${label}分布`, missingValueLabel: label,
      colorMode: 'signed', formatValue,
      guide: { yAxis: '同一读数附近的战役数量，点位向上堆叠。', point: `${definition} 横轴按封面两位小数读数（方法一），点的颜色按原盈亏比正负。`, colors: PAYOFF_SIGN_COLORS,
        referenceLines: [METRIC_DISTRIBUTION_DENSITY_NOTE, METRIC_DISTRIBUTION_CLAMP_NOTE] },
      distribution: { unit: '倍', zeroLine: true, zeroLabel: '0 本金归零', zeroMeaning: '这一注把本金输光（盈亏比 = −10）', positiveShareLabel: '几何期望为正',
        references: [{ value: 1, label: '1.00 不增不减', shareLabel: '增长（> 1）' }] },
    }];
  }),
  // 【用户要求】L_磨损：时序 + 分布（默认分布），读总的 L_磨损（与盈亏比同一单位 R），颜色按原盈亏比正负
  ...(['executionWear'] as const).flatMap((key): CampaignMetricChartConfig[] => {
    const label = 'L_磨损';
    const definition = `${EXECUTION_WEAR_FORMULA}。${EXECUTION_WEAR_RULE}`;
    const formatValue = (value: number) => formatExecutionWearR(value);
    return [{
      key, label, chartLabel: `${label}图`, seriesLabel: `${label}时序`, viewLabel: '时序',
      viewTestId: `campaign-${key}-view-time`, missingValueLabel: label, colorMode: 'signed', formatValue,
      guide: { yAxis: definition, point: '每个点是一场战役，按客观操作时间排列；点位是总的 L_磨损（含中途对冲的损益），颜色按该战役原盈亏比的正负。缺少依据的战役不进图。', colors: PAYOFF_SIGN_COLORS,
        referenceLines: ['0 表示执行与模型一致；负数是磨损、正数是红利。L_磨损与盈亏比同一单位（÷ 初始最大预期亏损 L₀），可以跨标的比较。'] },
    }, {
      key: `${key}Distribution`, sourceKey: key,
      view: 'distribution', viewLabel: '分布', viewTestId: `campaign-${key}-view-distribution`,
      label: `${label}分布`, chartLabel: '分布图', seriesLabel: `${label}分布`, missingValueLabel: label,
      colorMode: 'signed', formatValue,
      guide: { yAxis: '同一读数附近的战役数量，点位向上堆叠。', point: `${definition} 横轴按封面读数，点的颜色按原盈亏比正负。`, colors: PAYOFF_SIGN_COLORS,
        referenceLines: [METRIC_DISTRIBUTION_DENSITY_NOTE, METRIC_DISTRIBUTION_CLAMP_NOTE] },
      distribution: { unit: 'R', zeroLine: true, zeroLabel: '0 无磨损', zeroMeaning: '执行与模型一致', positiveShareLabel: '红利（> 0）' },
    }];
  }),
  // 【用户要求】单位涨幅 ΔP、单位利润 U、仓位利润 W：与神奇的 b 同一套时序 + 分布，颜色按原盈亏比正负
  ...(['unitRise', 'unitProfit', 'positionProfit'] as const).flatMap((key): CampaignMetricChartConfig[] => {
    const label = key === 'unitRise' ? '单位涨幅' : key === 'unitProfit' ? '单位利润' : '仓位利润';
    const definition = key === 'unitRise' ? `${UNIT_RISE_FORMULA}。${UNIT_RISE_RULE}`
      : key === 'unitProfit' ? `${UNIT_PROFIT_FORMULA}。${UNIT_PROFIT_RULE}`
      : `${POSITION_PROFIT_FORMULA}。${POSITION_PROFIT_RULE}`;
    const formatValue = (value: number) => (key === 'unitRise' ? formatUnitRise(value) : `${formatUnitUsd(value)} USDT`);
    const zeroMeaning = key === 'unitRise' ? '最终卖出价等于末次加仓成本线（F = Kₘ）' : '首仓按 G 计的利润为零（F = Kₘ）';
    return [{
      key, label, chartLabel: `${label}图`, seriesLabel: `${label}时序`, viewLabel: '时序',
      viewTestId: `campaign-${key}-view-time`, missingValueLabel: label, colorMode: 'signed', formatValue,
      guide: { yAxis: definition, point: '每个点是一场战役，按客观操作时间排列；点位表示本指标，颜色按该战役原盈亏比的正负。缺少依据的战役不进图。', colors: PAYOFF_SIGN_COLORS,
        referenceLines: [key === 'unitRise' ? 'ΔP 是价格差，不同标的之间不可直接比较高低。' : 'U、W 的单位是 USDT，可以跨标的比较。'] },
    }, {
      key: `${key}Distribution`, sourceKey: key,
      view: 'distribution', viewLabel: '分布', viewTestId: `campaign-${key}-view-distribution`,
      label: `${label}分布`, chartLabel: '分布图', seriesLabel: `${label}分布`, missingValueLabel: label,
      colorMode: 'signed', formatValue,
      guide: { yAxis: '同一读数附近的战役数量，点位向上堆叠。', point: `${definition} 横轴按封面读数，点的颜色按原盈亏比正负。`, colors: PAYOFF_SIGN_COLORS,
        referenceLines: [METRIC_DISTRIBUTION_DENSITY_NOTE, METRIC_DISTRIBUTION_CLAMP_NOTE] },
      distribution: { unit: key === 'unitRise' ? 'U/币' : 'USDT', zeroLine: true, zeroLabel: key === 'unitRise' ? 'F = Kₘ' : '0 USDT', zeroMeaning, positiveShareLabel: `${label}为正` },
    }];
  }),
  {
    key: 'odds',
    label: '盈亏比',
    chartLabel: '赔率图',
    viewLabel: '时序',
    viewTestId: 'campaign-odds-view-time',
    seriesLabel: '盈亏比时序',
    guide: {
      yAxis: PAYOFF_RATIO_FORMULA,
      point: '点越高，实际净盈亏相对于初始风险的倍数越大；每个点代表一场盈亏比可计算的战役。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '灰色零线：已实现净盈亏为零。',
        '黄色 −1R 线：亏损达到初始最大预期亏损。',
      ],
    },
    missingValueLabel: '有效盈亏比',
    colorMode: 'signed',
    formatValue: value => formatSignedMetric(value, 'R'),
  },
  {
    key: 'oddsDistribution',
    sourceKey: 'odds',
    view: 'distribution',
    label: '盈亏比分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-odds-view-distribution',
    seriesLabel: '盈亏比分布',
    guide: {
      yAxis: '落在该盈亏比附近的战役数量：点从底线向上堆叠，堆得越高，这一档 b 出现得越多。刻度随图高变化，读柱高时对照左侧场数刻度。',
      point: '每个点仍是一场战役，横向位置就是它的实际盈亏比，不考虑时间先后；同一档内的点按 b 从小到大自下而上排。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '琥珀色 −1R 线：亏损达到初始最大预期亏损。',
        '存在 b ≤ −10 时，1 + 0.1b ≤ 0，按既有规则将几何模型因子记零；这不是实际账户的资金归零或强平判定。',
        '灰色 0 线：净结算盈亏平衡。',
        '灰色曲线：高斯核密度估计（Silverman 带宽）换算成每档期望场数，与柱共用同一条场数轴；带宽约两档宽，尖峰处会低于实际堆高，是趋势轮廓而不是包络。',
        '超出显示区间的极端值贴边画成三角并在脚注计数。存在模型因子归零样本时左界为 −12，极端负值仍保留黄色描边、原始数值和统计。',
      ],
    },
    missingValueLabel: '有效盈亏比',
    colorMode: 'signed',
    formatValue: value => formatSignedMetric(value, 'R'),
  },
  {
    key: 'expectedDrawdownPct',
    label: '预期回撤',
    chartLabel: '回撤图',
    viewLabel: '时序',
    viewTestId: 'campaign-expectedDrawdownPct-view-time',
    seriesLabel: '预期回撤时序',
    guide: {
      yAxis: '以主力开仓价为 0%，向下显示到初始对冲 A/B 中有效风险边界的负回撤，占主力开仓价的百分比。数值越负，预设价格回撤空间越大。',
      point: '点越靠近顶部 0%，初始风险边界离开仓价越近；点越低，负回撤绝对值越大。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: ['0% 顶线：无预期回撤；纵轴向下表示回撤加深。'],
    },
    missingValueLabel: '预期回撤',
    colorMode: 'risk',
    formatValue: value => `${(Math.abs(value) < 0.005 ? 0 : value).toFixed(2)}%`,
  },
  // 【用户要求】预期回撤也配一张镜像止盈那样的柱状散点图；柱子按预期回撤百分比的倒数等间距分档。
  {
    key: 'expectedDrawdownPctBars',
    sourceKey: 'expectedDrawdownPct',
    view: 'bars',
    viewLabel: '柱状',
    viewTestId: 'campaign-expectedDrawdownPct-view-bars',
    label: '预期回撤分布',
    chartLabel: '柱状图',
    seriesLabel: '预期回撤分布',
    guide: {
      yAxis: '纵轴是场数：落在同一倒数区间的战役码成一根柱，柱越高这一段止损距离出现得越多。场数多时一行会并排放几个点，'
        + '左侧刻度已按每行点数折算，照着刻度读柱高即可；每根柱的精确场数写在柱脚下，图例右侧另有一份含合计的汇总。',
      point: '每个点仍是一场战役；柱内按 |b| 从小到大自底向上码放，越往上这一档的战役盈亏越极端。'
        + '颜色报的是该战役最终盈亏，所以每根柱都读得出「这么紧 / 这么宽的止损，最后赚没赚到钱」。'
        + '悬停读预期回撤、它的倒数与 b，点击进入对应战役。',
      colors: PAYOFF_SIGN_COLORS,
    },
    missingValueLabel: '预期回撤',
    colorMode: 'risk',
    formatValue: value => `${(Math.abs(value) < 0.005 ? 0 : value).toFixed(2)}%`,
  },
  {
    key: 'arithmeticExpectancy',
    label: '算术期望',
    chartLabel: '算术图',
    viewLabel: '时序',
    viewTestId: 'campaign-arithmeticExpectancy-view-time',
    seriesLabel: '算术期望时序',
    guide: {
      yAxis: '将该场盈亏比 代入固定 50% 权重的模型：Eᵢ = 50% × bᵢ − 50%；结果是R，盈亏比使用净结算口径，不代表实际净收益。',
      point: '点越高，模型读数越高；低于零表示模型算术期望为负。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: ['灰色零线：正、负算术期望的分界。'],
    },
    missingValueLabel: '算术期望',
    colorMode: 'signed',
    formatValue: formatArithmeticExpectancy,
  },
  {
    key: 'arithmeticExpectancyDistribution',
    sourceKey: 'arithmeticExpectancy',
    view: 'distribution',
    label: '算术期望分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-arithmeticExpectancy-view-distribution',
    seriesLabel: '算术期望分布',
    guide: {
      yAxis: '落在该算术期望附近的战役数量：点从底线向上堆叠，堆得越高，这一档 Eᵢ 出现得越多。刻度随图高变化，读柱高时对照左侧场数刻度。',
      point: `每个点仍是一场战役，横向位置就是它的单场算术期望 Eᵢ = ${ARITHMETIC_WIN_RATE_PCT}% × bᵢ − ${100 - ARITHMETIC_WIN_RATE_PCT}%（R，盈亏比使用净结算口径，胜率统一取 ${ARITHMETIC_WIN_RATE_PCT}%），不考虑时间先后；同一档内的点按 Eᵢ 从小到大自下而上排。`
        + `胜率固定之后 Eᵢ 只是 bᵢ 的线性变换，分布形状与盈亏比分布一致、只是刻度不同：Eᵢ = 0 对应 bᵢ = ${ARITHMETIC_BREAK_EVEN_PAYOFF}，Eᵢ = −1 对应 bᵢ = −1。`,
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        `灰色 0 竖线：正、负模型算术期望的分界（对应 bᵢ = ${ARITHMETIC_BREAK_EVEN_PAYOFF}），不是净结算盈亏平衡线；摘要条的「正期望」是 Eᵢ > 0 的场数占比。`,
        METRIC_DISTRIBUTION_DENSITY_NOTE,
        METRIC_DISTRIBUTION_CLAMP_NOTE,
      ],
    },
    missingValueLabel: '算术期望',
    colorMode: 'signed',
    formatValue: formatArithmeticExpectancy,
    distribution: {
      unit: 'R',
      zeroLabel: '0 模型零点',
      zeroMeaning: '模型算术期望正负分界',
      positiveShareLabel: '正期望',
    },
  },
  {
    key: 'importance',
    label: '自评',
    chartLabel: '自评图',
    viewLabel: '时序',
    viewTestId: 'campaign-importance-view-time',
    seriesLabel: '自评时序',
    guide: {
      yAxis: '战役自评，五点量表：1 非常差、2 很差、3 一般、4 很好、5 非常好；未评为 0。纵坐标数值就是自评分。',
      point: '点越高，代表这场战役自评越好；点位只反映人工自评，颜色表示盈亏比 的正负。',
      colors: PAYOFF_SIGN_COLORS,
    },
    missingValueLabel: '自评',
    colorMode: 'importance',
    formatValue: value => `${Math.round(value)} ${selfRatingLabel(Math.round(value)) ?? '未评'}`,
  },
  {
    key: 'importanceBars',
    sourceKey: 'importance',
    view: 'bars',
    viewLabel: '柱状',
    viewTestId: 'campaign-importance-view-bars',
    label: '自评分布',
    chartLabel: '柱状图',
    seriesLabel: '自评分布',
    guide: {
      yAxis: '纵轴是场数：相同自评的战役码成一根柱，柱越高，该评分出现得越多。每根柱的精确场数写在柱脚下；未填写自评的战役不进入柱状图。',
      point: '横轴按 1 非常差、2 很差、3 一般、4 很好、5 非常好分为五档，不按时间排列。每个点仍是一场战役，颜色表示该战役最终盈亏；悬停查看战役与 b，点击进入对应战役。已评分但没有战役的档位仍保留空柱。',
      colors: PAYOFF_SIGN_COLORS,
    },
    missingValueLabel: '自评',
    colorMode: 'importance',
    formatValue: value => `${Math.round(value)} ${selfRatingLabel(Math.round(value)) ?? '未评'}`,
  },
  {
    key: 'mirrorTp',
    label: '镜像止盈',
    chartLabel: '镜像图',
    viewLabel: '时序',
    viewTestId: 'campaign-mirrorTp-view-time',
    seriesLabel: '镜像止盈结果时序',
    guide: {
      yAxis: '镜像止盈结果沿用六档标签：0–2 = 未实现·亏损 / 持平 / 盈利，3–5 = 已实现·亏损 / 持平 / 盈利；优先按盈亏比 分档，|b| ≤ 0.1 记中性，b 缺失时沿用实际净盈亏正负。这些分档不补算 b，也不代表连续金额差。',
      point: '点越高，镜像止盈结果等级越好；同一水平线上的点属于同一种结果，点与点的垂直距离不代表实际盈亏差额。',
      colors: [
        { token: 'profit', label: '绿色圆点：该战役最终盈利（b > 0.1）。' },
        { token: 'loss', label: '红色菱形：该战役最终亏损（b < −0.1）。' },
        { token: 'neutral', label: '灰色空心圈：持平（|b| ≤ 0.1）或尚未结束。' },
      ],
    },
    missingValueLabel: '镜像止盈结果',
    colorMode: 'pnlBand',
    formatValue: formatMirrorTpMetric,
  },
  {
    key: 'mirrorTpBars',
    sourceKey: 'mirrorTp',
    view: 'bars',
    viewLabel: '柱状',
    viewTestId: 'campaign-mirrorTp-view-bars',
    label: '镜像止盈分布',
    chartLabel: '柱状图',
    seriesLabel: '镜像止盈结果分布',
    guide: {
      yAxis: '纵轴是场数：同一档的战役码成一根柱，柱越高这种结果出现得越多。场数多时一行会并排放几个点，'
        + '左侧刻度已按每行点数折算，照着刻度读柱高即可；每根柱的精确场数写在柱脚下，图例右侧另有一份含合计的汇总。',
      point: '横轴是四个结果档位（未实现与已实现各分亏损 / 持平 / 盈利，共六档；|b| ≤ 0.1 记持平），不按时间排列。柱由点组成，每个点仍是一场战役，'
        + '颜色与所在柱说的是同一件事（绿=盈利、红=亏损、灰=持平或进行中），只是为了扫一眼就能分出左右两半；'
        + '真正的新信息在横轴上：同一种盈亏结果，镜像止盈到底有没有生效。'
        + '悬停读数值与 b、点击进入对应战役。一场都没有的档位保留空柱——某一档 0 场本身就是结论。',
      colors: [
        { token: 'profit', label: '绿色圆点：该战役最终盈利（b > 0.1）。' },
        { token: 'loss', label: '红色菱形：该战役最终亏损（b < −0.1）。' },
        { token: 'neutral', label: '灰色空心圈：持平（|b| ≤ 0.1）或尚未结束。' },
      ],
    },
    missingValueLabel: '镜像止盈结果',
    colorMode: 'pnlBand',
    formatValue: formatMirrorTpMetric,
  },
  // 【用户要求】首仓涨跌幅、首仓涨跌幅倍数、加仓效用与已有指标一样各配一张散点图；三者都带方向，按正绿负红着色（同盈亏比）。
  {
    key: 'mainPriceChange',
    label: '首仓涨跌幅',
    chartLabel: '首仓涨跌幅图',
    viewLabel: '时序',
    viewTestId: 'campaign-mainPriceChange-view-time',
    seriesLabel: '首仓涨跌幅时序',
    guide: {
      yAxis: '每场战役的首仓涨跌幅，单位 %：（平仓价 − 开仓价）÷ 开仓价，按主力方向计——空单价格跌了为正，与盈亏同号。开仓价取主力最有利的一笔；主力平仓时有对冲锁住行情就按对冲的开仓价，否则按主力的平仓价（开平价与详情页 Legs 表「涨跌幅」列同源）。',
      point: '点越高，主力吃到的价格行情越大；低于 0% 表示价格朝主力的反方向走。每个点代表一场主力已平仓的战役。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: ['灰色零线：价格不涨不跌的分界。'],
    },
    missingValueLabel: '主力首仓涨跌幅',
    colorMode: 'signed',
    formatValue: value => formatLegPriceChangePct(value),
  },
  {
    key: 'mainPriceChangeDistribution',
    sourceKey: 'mainPriceChange',
    view: 'distribution',
    label: '首仓涨跌幅分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-mainPriceChange-view-distribution',
    seriesLabel: '首仓涨跌幅分布',
    guide: {
      yAxis: '落在该首仓涨跌幅附近的战役数量：点从底线向上堆叠，堆得越高，这一档首仓涨跌幅出现得越多。刻度随图高变化，读柱高时对照左侧场数刻度。',
      point: '每个点仍是一场主力已平仓的战役，横向位置就是这场战役的首仓涨跌幅（%，按主力方向计，空单价格跌了为正；开仓价取主力最有利的一笔，主力平仓时有对冲锁住行情就按对冲开仓价；开平价与 Legs 表「涨跌幅」列同源），不考虑时间先后；同一档内的点按首仓涨跌幅从小到大自下而上排。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '灰色 0% 竖线：价格不涨不跌的分界，线右是价格朝主力方向走、线左是朝反方向走；摘要条的「顺向」是首仓涨跌幅 > 0 的场数占比。',
        METRIC_DISTRIBUTION_DENSITY_NOTE,
        METRIC_DISTRIBUTION_CLAMP_NOTE,
      ],
    },
    missingValueLabel: '主力首仓涨跌幅',
    colorMode: 'signed',
    formatValue: value => formatLegPriceChangePct(value),
    distribution: {
      unit: '%',
      zeroLabel: '0% 不涨不跌',
      zeroMeaning: '涨跌分界',
      positiveShareLabel: '顺向',
    },
  },
  {
    key: 'mainPriceEfficiency',
    label: '首仓涨跌幅倍数',
    chartLabel: '首仓涨跌幅倍数图',
    viewLabel: '时序',
    viewTestId: 'campaign-mainPriceEfficiency-view-time',
    seriesLabel: '首仓涨跌幅倍数时序',
    guide: {
      yAxis: '首仓涨跌幅倍数 = 主力首仓涨跌幅 ÷ 预期回撤，单位为倍：价格走出了几个「预期回撤」。+3.00 表示主力吃到的行情是入场到对冲边界距离的 3 倍。',
      point: '点越高，同样的风险距离换来的价格行情越大；低于 0 表示价格朝主力反方向走。每个点代表一场主力已平仓、且算得出预期回撤的战役。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: ['灰色零线：正、负首仓涨跌幅倍数的分界。'],
    },
    missingValueLabel: '首仓涨跌幅倍数',
    colorMode: 'signed',
    formatValue: value => formatEfficiency(value),
  },
  {
    key: 'mainPriceEfficiencyDistribution',
    sourceKey: 'mainPriceEfficiency',
    view: 'distribution',
    label: '首仓涨跌幅倍数分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-mainPriceEfficiency-view-distribution',
    seriesLabel: '首仓涨跌幅倍数分布',
    guide: {
      yAxis: '落在该首仓涨跌幅倍数附近的战役数量：点从底线向上堆叠，堆得越高，这一档首仓涨跌幅倍数出现得越多。刻度随图高变化，读柱高时对照左侧场数刻度。',
      point: '每个点仍是一场战役，横向位置就是它的首仓涨跌幅倍数（= 主力首仓涨跌幅 ÷ 预期回撤：价格走出了几个「预期回撤」），不考虑时间先后；同一档内的点按首仓涨跌幅倍数从小到大自下而上排。只画主力已平仓、且算得出预期回撤的战役。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '灰色 0.00 竖线：正、负首仓涨跌幅倍数的分界，线右是价格朝主力方向走、线左是朝反方向走；摘要条的「顺向」是首仓涨跌幅倍数 > 0 的场数占比。',
        METRIC_DISTRIBUTION_DENSITY_NOTE,
        METRIC_DISTRIBUTION_CLAMP_NOTE,
      ],
    },
    missingValueLabel: '首仓涨跌幅倍数',
    colorMode: 'signed',
    formatValue: value => formatEfficiency(value),
    distribution: {
      unit: '倍',
      zeroLabel: '0.00 不涨不跌',
      zeroMeaning: '涨跌分界',
      positiveShareLabel: '顺向',
    },
  },
  {
    key: 'unrealizedPriceChangePct',
    label: '涨幅未兑现',
    chartLabel: '涨幅未兑现图',
    viewLabel: '时序',
    viewTestId: 'campaign-unrealizedPriceChangePct-view-time',
    seriesLabel: '涨幅未兑现时序',
    guide: {
      yAxis: '涨幅未兑现 = 峰值涨幅 − 首仓涨跌幅，单位为百分点。',
      point: '数值越高，代表主力曾经走出的有利行情最终兑现得越少；0% 表示全部兑现。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: ['灰色 0% 线：峰值涨幅全部兑现。'],
    },
    missingValueLabel: '涨幅未兑现',
    colorMode: 'signed',
    formatValue: value => `${value.toFixed(2)}%`,
  },
  {
    key: 'unrealizedPriceChangePctDistribution',
    sourceKey: 'unrealizedPriceChangePct',
    view: 'distribution',
    label: '涨幅未兑现分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-unrealizedPriceChangePct-view-distribution',
    seriesLabel: '涨幅未兑现分布',
    guide: {
      yAxis: '落在该涨幅未兑现区间的战役数量：点从底线向上堆叠，堆得越高，这一档出现得越多。',
      point: '每个点是一场可计算峰值涨幅与最终首仓涨跌幅的战役；横向按涨幅未兑现百分点排列，不考虑时间先后。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '灰色 0% 竖线：峰值行情全部兑现；线右仍有涨幅未兑现。',
        METRIC_DISTRIBUTION_DENSITY_NOTE,
        METRIC_DISTRIBUTION_CLAMP_NOTE,
      ],
    },
    missingValueLabel: '涨幅未兑现',
    colorMode: 'signed',
    formatValue: value => `${value.toFixed(2)}%`,
    distribution: {
      unit: '%',
      zeroLabel: '0% 全部兑现',
      zeroMeaning: '兑现分界',
      positiveShareLabel: '未完全兑现',
    },
  },
  {
    key: 'addEfficiency',
    label: '加仓效用',
    chartLabel: '加仓效用图',
    viewLabel: '时序',
    viewTestId: 'campaign-addEfficiency-view-time',
    seriesLabel: '加仓效用时序',
    guide: {
      yAxis: '加仓效用 = 盈亏比 ÷ |首仓涨跌幅倍数|，按实际结算风险倍数与行情风险倍数比较。',
      point: '点越高，盈亏比 相对首仓涨跌幅倍数绝对值的比值越大。只画实际加仓且 b 可计算的战役；正负跟随 b。首仓涨跌幅倍数显示为 0.00 的不进图。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: ['灰色零线：正、负加仓效用的分界；读数 1 表示 b 等于首仓涨跌幅倍数的绝对值。'],
    },
    missingValueLabel: '加仓效用',
    colorMode: 'signed',
    formatValue: value => formatEfficiency(value),
  },
  {
    key: 'addEfficiencyDistribution',
    sourceKey: 'addEfficiency',
    view: 'distribution',
    label: '加仓效用分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-addEfficiency-view-distribution',
    seriesLabel: '加仓效用分布',
    guide: {
      yAxis: '落在该加仓效用附近的战役数量，上下镜像：首仓涨跌幅倍数为正的战役从 0 线往上堆，为负的从 0 线往下堆，堆得越远，这一档出现得越多。刻度随图高变化，读柱高时对照左侧场数刻度（下半边的刻度也是场数）。',
      point: '每个点是一场做过加仓的战役，横向位置就是它的加仓效用（倍，= 盈亏比 ÷ |首仓涨跌幅倍数|），不考虑时间先后；分母取绝对值，因此指标正负随原盈亏比，表示实际净盈亏的方向，而非价格方向。同一档内的点按加仓效用从小到大、由 0 线往外排。没有加仓、或首仓涨跌幅倍数显示为 0.00 的战役不进图。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '琥珀色 1.00 虚线：b 等于首仓涨跌幅倍数的绝对值；线右表示比值大于 1。1.00 也是档边界，恰好等于 1.00 的点归线右。',
        '灰色 0.00 竖线：加仓效用为 0，即原盈亏比 b = 0。因为分母取绝对值，线右表示实际净盈利、线左表示实际净亏损；颜色同样按原盈亏比的正负区分。',
        METRIC_DISTRIBUTION_DENSITY_NOTE,
        METRIC_DISTRIBUTION_CLAMP_NOTE,
      ],
    },
    missingValueLabel: '加仓效用',
    colorMode: 'signed',
    formatValue: value => formatEfficiency(value),
    distribution: {
      unit: '倍',
      zeroLabel: '0.00 模型零点',
      zeroMeaning: '盈亏比 正负分界',
      positiveShareLabel: 'b 为正',
      references: [{ value: 1, label: '1.00 两项等值', shareLabel: '比值 > 1' }],
    },
  },
  // 【用户要求】加仓次数的散点图：模式与预期回撤一致——默认柱状（一次一根柱），柱内盈亏泾渭分明
  {
    key: 'addCount',
    label: '加仓次数',
    chartLabel: '加仓次数图',
    viewLabel: '时序',
    viewTestId: 'campaign-addCount-view-time',
    seriesLabel: '加仓次数时序',
    guide: {
      yAxis: '每场战役真的成交过的加仓腿有几条（只挂了单、没成交的不算）；没有加仓为 0。纵坐标数值就是次数。',
      point: '点越高，这场加仓越多；点位表示次数，颜色表示实际盈亏比的正负。',
      colors: PAYOFF_SIGN_COLORS,
    },
    missingValueLabel: '加仓次数',
    colorMode: 'signed',
    formatValue: value => `${Math.round(value)} 次`,
  },
  {
    key: 'addCountBars',
    sourceKey: 'addCount',
    view: 'bars',
    viewLabel: '柱状',
    viewTestId: 'campaign-addCount-view-bars',
    label: '加仓次数分布',
    chartLabel: '柱状图',
    seriesLabel: '加仓次数分布',
    guide: {
      yAxis: '纵轴是场数：加仓次数相同的战役码成一根柱，柱越高，这个次数出现得越多。每根柱的精确场数写在柱脚下。',
      point: '横轴从 0 次（没有加仓）到最多的那一档逐次分柱，不按时间排列；一场都没有的次数也保留空柱。柱内亏损在下、盈利在上，换组另起一行。每个点仍是一场战役，悬停查看战役与 b，点击进入对应战役。',
      colors: PAYOFF_SIGN_COLORS,
    },
    missingValueLabel: '加仓次数',
    colorMode: 'signed',
    formatValue: value => `${Math.round(value)} 次`,
  },
  // 【用户要求】仓位放大的散点图：与其它连续指标同一套——默认分布，「时序 | 分布」随时切回。
  // 它恒为正（没有加仓 = 1.00），分界不在 0 而在 1.00：分布图不画 0 线，参照线是 1.00「没有加仓」。
  {
    key: 'positionAmplification',
    label: '仓位放大',
    chartLabel: '仓位放大图',
    viewLabel: '时序',
    viewTestId: 'campaign-positionAmplification-view-time',
    seriesLabel: '仓位放大时序',
    guide: {
      yAxis: '仓位放大 =（主方向总名义仓位 − 镜像止盈名义仓位）÷ 初始开仓名义仓位，单位为倍（各项都是名义仓位，USDT）。分母保留最初主力与镜像总敞口；镜像减仓后即使没有加仓，也可能小于 1。',
      point: '点越高，这场在主方向上累计投入的名义越多。点位只说仓位放大了几倍，颜色才报这一场的盈亏（按 b 的正负）。读不出主力开仓名义仓位的战役不进图。',
      colors: PAYOFF_SIGN_COLORS,
    },
    missingValueLabel: '仓位放大',
    colorMode: 'signed',
    formatValue: value => `${value.toFixed(2)}x`,
  },
  {
    key: 'positionAmplificationDistribution',
    sourceKey: 'positionAmplification',
    view: 'distribution',
    label: '仓位放大分布',
    chartLabel: '分布图',
    viewLabel: '分布',
    viewTestId: 'campaign-positionAmplification-view-distribution',
    seriesLabel: '仓位放大分布',
    guide: {
      yAxis: '落在该仓位放大倍数附近的战役数量：点从底线向上堆叠，堆得越高，这一档出现得越多。',
      point: '每个点是一场战役，横向位置就是它的仓位放大（倍，取封面的两位小数），不考虑时间先后。',
      colors: PAYOFF_SIGN_COLORS,
      referenceLines: [
        '琥珀色 1.00 虚线：扣除镜像后的累计名义等于初始总名义仓位。摘要条的「放大（> 1）」是超过初始名义基准的场数占比。',
        METRIC_DISTRIBUTION_DENSITY_NOTE,
        METRIC_DISTRIBUTION_CLAMP_NOTE,
      ],
    },
    missingValueLabel: '仓位放大',
    colorMode: 'signed',
    formatValue: value => `${value.toFixed(2)}x`,
    distribution: {
      unit: '倍',
      zeroLine: false,
      references: [{ value: 1, label: '1.00 初始名义基准', shareLabel: '放大（> 1）' }],
    },
  },
  ...OVERVIEW_EXTRA_SORT_MODES.map(key => {
    const detail = OVERVIEW_SORT_DETAILS[key];
    return {
      key, label: detail.label, chartLabel: `${detail.label}图`, seriesLabel: `${detail.label}时序`,
      guide: {
        yAxis: `${detail.formula} 单位：${detail.unit}。`,
        point: '每个点对应一场战役，读数与盈亏概览和排序使用同一来源。',
        colors: PAYOFF_SIGN_COLORS,
        referenceLines: ['横轴为操作时间；缺少有效读数的战役不绘制。'],
      },
      missingValueLabel: detail.label, colorMode: 'signed' as const,
      formatValue: (value: number) => `${value.toFixed(2)}${detail.unit === '倍' ? 'x' : detail.unit === '%' ? '%' : ' USDT'}`,
    };
  }),
] as const;

const SORT_FORMULA_BY_MODE: Partial<Record<CampaignSortMode, CampaignFormulaPopover>> = {
  ...Object.fromEntries(OVERVIEW_EXTRA_SORT_MODES.map(mode => [mode, `${mode}Sort`])) as Record<OverviewExtraSortMode, CampaignFormulaPopover>,
  importance: 'importanceSort',
  captureRate: 'captureRate',
  expectedDrawdownPct: 'expectedDrawdownPct',
  arithmeticExpectancy: 'arithmeticExpectancy',
  geometricExpectancy: 'geometricExpectancy',
  mirrorTp: 'mirrorTpSort',
  mainPriceChange: 'mainPriceChangeSort',
  mainPriceEfficiency: 'mainPriceEfficiencySort',
  unrealizedPriceChangePct: 'unrealizedPriceChangePctSort',
  addEfficiency: 'addEfficiencySort',
  addCount: 'addCountSort',
  positionAmplification: 'positionAmplificationSort',
  positionGeometricMultiple: 'positionGeometricMultipleSort',
  positionGeometricMultipleTheoretical: 'positionGeometricMultipleTheoreticalSort',
  effectivePriceChangePct: 'effectivePriceChangePctSort',
  effectivePriceChangeMultiple: 'effectivePriceChangePctSort',
  magicB: 'magicBSort',
  unitRise: 'unitRiseSort',
  unitProfit: 'unitProfitSort',
  positionProfit: 'positionProfitSort',
  executionWear: 'executionWearSort',
};

const SORT_CHART_BY_MODE: Partial<Record<CampaignSortMode, CampaignMetricChartKey>> = {
  ...Object.fromEntries(OVERVIEW_EXTRA_SORT_MODES.map(mode => [mode, mode])) as Record<OverviewExtraSortMode, CampaignMetricChartKey>,
  importance: 'importance',
  captureRate: 'odds',
  expectedDrawdownPct: 'expectedDrawdownPct',
  arithmeticExpectancy: 'arithmeticExpectancy',
  geometricExpectancy: 'geometricExpectancy',
  mirrorTp: 'mirrorTp',
  mainPriceChange: 'mainPriceChange',
  mainPriceEfficiency: 'mainPriceEfficiency',
  unrealizedPriceChangePct: 'unrealizedPriceChangePct',
  addEfficiency: 'addEfficiency',
  addCount: 'addCount',
  positionAmplification: 'positionAmplification',
  positionGeometricMultiple: 'positionGeometricMultiple',
  positionGeometricMultipleTheoretical: 'positionGeometricMultipleTheoretical',
  effectivePriceChangePct: 'effectivePriceChangePct',
  effectivePriceChangeMultiple: 'effectivePriceChangePct',
  magicB: 'magicB',
  unitRise: 'unitRise',
  unitProfit: 'unitProfit',
  positionProfit: 'positionProfit',
  executionWear: 'executionWear',
};

/**
 * 某个指标族**默认打开哪一张视图**。
 *
 * 神奇的 b默认看分布而不是时序：要判断的是「这套打法的形状对不对」——右尾够不够长、
 * 亏损有没有被 -1R 止损墙挡住——而形状与战役先后无关。时序回答的是「b 怎么变化」，
 * 是第二个问题。面板右上角的「时序 | 分布」随时切回，选择记进 URL。
 *
 * 这里映射的是**族键**（排序行按钮传进来的那个），族键本身仍用于判定「当前开的是不是这一族」
 * 与按钮的 testid，所以不能反过来把 SORT_CHART_BY_MODE 直接改成分布键。
 */
const DEFAULT_CHART_VIEW_BY_SOURCE: Partial<Record<CampaignMetricChartKey, CampaignMetricChartKey>> = {
  odds: 'oddsDistribution',
  // 镜像止盈同理：要问的是「四档各多少场」，时序把 200 个点摊成四条横线，什么也读不出来。
  mirrorTp: 'mirrorTpBars',
  // 自评是六档离散量表，按档位聚合比把战役沿时间摊开更容易看清评分分布。
  importance: 'importanceBars',
  // 【用户要求】预期回撤同镜像止盈：默认看柱状，「时序 | 柱状」随时切回。
  expectedDrawdownPct: 'expectedDrawdownPctBars',
  // 几何期望也一样：要判断的是这套打法的资本增长偏不偏、右尾够不够长——那是形状问题。
  geometricExpectancy: 'geometricExpectancyDistribution',
  // 【用户要求】首仓涨跌幅、首仓涨跌幅倍数、加仓效用、算术期望同神奇的 b：默认看分布，「时序 | 分布」随时切回。
  mainPriceChange: 'mainPriceChangeDistribution',
  mainPriceEfficiency: 'mainPriceEfficiencyDistribution',
  unrealizedPriceChangePct: 'unrealizedPriceChangePctDistribution',
  addEfficiency: 'addEfficiencyDistribution',
  arithmeticExpectancy: 'arithmeticExpectancyDistribution',
  // 【用户要求】加仓次数同预期回撤：默认看柱状，「时序 | 柱状」随时切回
  addCount: 'addCountBars',
  // 【用户要求】仓位放大同其它连续指标：默认看分布
  positionAmplification: 'positionAmplificationDistribution',
  positionGeometricMultiple: 'positionGeometricMultipleDistribution',
  positionGeometricMultipleTheoretical: 'positionGeometricMultipleTheoreticalDistribution',
  effectivePriceChangePct: 'effectivePriceChangePctDistribution',
  effectivePriceChangeMultiple: 'effectivePriceChangePctDistribution',
  magicB: 'magicBDistribution',
  // 【用户要求】三个新指标同神奇的 b：默认看分布
  unitRise: 'unitRiseDistribution',
  unitProfit: 'unitProfitDistribution',
  positionProfit: 'positionProfitDistribution',
  executionWear: 'executionWearDistribution',
};

export type CampaignMetricChartViewState = {
  open: boolean;
  key: CampaignMetricChartKey;
};

/**
 * 散点图的开关与选中指标存进 URL，而不是只放组件 state：
 * 从散点图点进战役详情时 URL 会被一并带上，详情页返回（nav(-1)）落回同一条
 * history 记录，列表页据此重新打开同一张散点图，而不是掉回卡片列表。
 */
function parseCampaignChartParams(search: string): CampaignMetricChartViewState {
  const legacy = new URLSearchParams(search).get('chart');
  const requested = legacy === 'effectivePriceChangeMultiple' ? 'effectivePriceChangePct'
    : legacy === 'effectivePriceChangeMultipleDistribution' ? 'effectivePriceChangePctDistribution'
    : legacy === 'positionGeometricMultipleTheoretical' ? 'positionGeometricMultiple'
    : legacy === 'positionGeometricMultipleTheoreticalDistribution' ? 'positionGeometricMultipleDistribution' : legacy;
  const matched = CAMPAIGN_METRIC_CHART_CONFIGS.find(config => config.key === requested);
  return matched
    ? { open: true, key: matched.key }
    : { open: false, key: DEFAULT_CHART_VIEW_BY_SOURCE.magicB ?? 'magicB' };
}

/**
 * 操作时间段也存进 URL：与排序、散点图同一套做法——从卡片点进详情再返回时
 * 落回同一条 history 记录，筛选范围要跟着回来，否则统计会在眼皮底下跳回全部。
 */
function parseCampaignRangeParams(search: string): CampaignOperationRange {
  const params = new URLSearchParams(search);
  const from = params.get('from');
  const to = params.get('to');
  return {
    from: isValidDayKey(from) ? from : null,
    to: isValidDayKey(to) ? to : null,
  };
}

/**
 * 回收站视图的开关也在 URL 里（?bin=1）：与排序、时间段、散点图并存，刷新、分享链接、从详情返回都回到回收站。
 * 回收站 = 同一个页面、同一套统计 / 排序 / 封面 / 批量下载，只是数据源换成回收站里的战役（useCampaignList 的作用域）。
 */
const CAMPAIGN_BIN_PARAM = 'bin';
function parseCampaignBinParam(search: string): boolean {
  return new URLSearchParams(search).get(CAMPAIGN_BIN_PARAM) === '1';
}

/**
 * 带方向的数字用的正 / 负色。深色主题沿用币安绿 / 红；浅色主题换成与散点图 --chart-profit / --chart-loss
 * 同一对更深的绿 / 红——#0ECB81 压在浅底上对比度只有 2:1 左右，数字发虚。
 */
const TONE_UP = 'text-[#00875A] dark:text-[#0ECB81]';
const TONE_DOWN = 'text-[#DE350B] dark:text-[#F6465D]';

/** 按正负取色；缺值与 0 用给定的中性色。 */
function signTone(value: number | null | undefined, neutral: string): string {
  if (value == null || !Number.isFinite(value) || value === 0) return neutral;
  return value > 0 ? TONE_UP : TONE_DOWN;
}

/** 状态胶囊：浅色主题字色加深一档（同 TONE_UP / TONE_DOWN），底色仍是同色系的淡底。 */
const STATUS_STYLES: Record<string, string> = {
  active: 'bg-[#F0B90B]/15 text-[#8F6B00] dark:text-[#F0B90B]',
  closed_profit: `bg-[#0ECB81]/15 ${TONE_UP}`,
  closed_loss: `bg-[#F6465D]/15 ${TONE_DOWN}`,
  closed_breakeven: 'bg-muted text-muted-foreground',
  planned: 'bg-muted text-muted-foreground',
  abandoned: 'bg-[#848E9C]/15 text-[#848E9C]',
};

const STATUS_ACCENT_STYLES: Record<string, string> = {
  active: 'bg-[#F0B90B]',
  closed_profit: 'bg-[#0ECB81]',
  closed_loss: 'bg-[#F6465D]',
  closed_breakeven: 'bg-[#848E9C]',
  planned: 'bg-[#848E9C]',
  abandoned: 'bg-[#848E9C]',
};

/** 颜色就能表明的状态（绿 = 盈利结束、红 = 亏损结束、黄 = 进行中）：封面上不再另写状态字。 */
const STATUS_SHOWN_BY_COLOR: ReadonlySet<string> = new Set(['closed_profit', 'closed_loss', 'active']);

const DIRECTION_STYLES: Record<string, string> = {
  main_long: `bg-[#0ECB81]/10 ${TONE_UP}`,
  main_short: `bg-[#F6465D]/10 ${TONE_DOWN}`,
};

const LEG_ABBR: Record<LegRole, string> = {
  main_open: 'M',
  main_add_1: 'A1',
  main_add_2: 'A2',
  main_add_3: 'A3',
  main_add_4: 'A4',
  main_add_5: 'A5',
  main_add_6: 'A6',
  hedge_initial_a: 'Ha',
  hedge_initial_b: 'Hb',
  hedge_rolling: 'R',
  mirror_tp: 'TP',
  reentry_main: 'RM',
  reentry_hedge: 'RH',
  standalone: 'S',
};

/** Legs 小标签：浅色主题字色加深一档（绿 / 红同 TONE_UP / TONE_DOWN），深色主题不变。 */
const LEG_CHIP_UP = `bg-[#0ECB81]/10 ${TONE_UP}`;
const LEG_CHIP_DOWN = `bg-[#F6465D]/10 ${TONE_DOWN}`;
const LEG_CHIP_ROLL = 'bg-[#B080FF]/10 text-[#7A4FD6] dark:text-[#B080FF]';
const LEG_CHIP_CLASS: Record<LegRole, string> = {
  main_open: LEG_CHIP_UP,
  main_add_1: LEG_CHIP_UP,
  main_add_2: LEG_CHIP_UP,
  main_add_3: LEG_CHIP_UP,
  main_add_4: LEG_CHIP_UP,
  main_add_5: LEG_CHIP_UP,
  main_add_6: LEG_CHIP_UP,
  hedge_initial_a: LEG_CHIP_DOWN,
  hedge_initial_b: LEG_CHIP_DOWN,
  hedge_rolling: LEG_CHIP_ROLL,
  mirror_tp: 'bg-[#F0B90B]/10 text-[#8F6B00] dark:text-[#F0B90B]',
  reentry_main: LEG_CHIP_UP,
  reentry_hedge: LEG_CHIP_ROLL,
  standalone: 'bg-muted text-muted-foreground',
};

const fmtTime = (iso: string | null) => (iso ? iso.replace('T', ' ').slice(0, 16) : '进行中');
const fmtOperationTime = (time: number | null) => (
  time == null ? '—' : formatBeijingTime(time).slice(0, 16)
);
const fmtDeletedTime = (iso: string | null | undefined) => (
  iso ? formatBeijingTime(new Date(iso).getTime()).slice(0, 16) : '—'
);

function formatAsymmetricMetric(value: number | null, digits = 2): string {
  return value == null ? '—' : value.toFixed(digits);
}

function dsiTone(value: number | null): string {
  if (value == null) return 'text-muted-foreground';
  if (value <= 1.05) return 'text-[#0ECB81]';
  if (value <= 1.15) return 'text-[#B8860B]';
  return 'text-[#F6465D]';
}

function usiTone(value: number | null): string {
  if (value == null) return 'text-muted-foreground';
  if (value >= 1.8) return 'text-[#0ECB81]';
  if (value >= 1.5) return 'text-[#B8860B]';
  return 'text-[#F6465D]';
}

/** 分档档界的读数：与封面上这一项的读数同一种写法（神奇的 b写倍数 b、首仓涨跌幅带正负号与 %……）。 */
function formatSortBinValue(mode: CampaignSortMode, value: number): string {
  switch (mode) {
    case 'initialExpectedMaxLoss':
    case 'realizedPnl': return `${value.toFixed(2)} USDT`;
    case 'peakPriceChange': return formatLegPriceChangePct(value);
    case 'dynamicMaxDrawdownPct':
    case 'staticMaxDrawdownPct': return `${value.toFixed(2)}%`;
    case 'captureRate': return formatCampaignPayoffRatio(value);
    case 'expectedDrawdownPct': return `${value.toFixed(2)}%`;
    case 'mainPriceChange': return formatLegPriceChangePct(value);
    case 'unrealizedPriceChangePct': return `${value.toFixed(2)}%`;
    case 'mainPriceEfficiency':
    case 'addEfficiency': return formatEfficiency(value);
    // 几何期望读的是因子 − 1：与封面方法一同一个写法
    case 'geometricExpectancy': return formatGeometricGrowth(1 + value);
    case 'arithmeticExpectancy': return formatArithmeticExpectancy(value);
    case 'effectivePriceChangePct': return `${value.toFixed(2)}×`;
    case 'effectivePriceChangeMultiple': return `${value.toFixed(2)}x`;
    case 'magicB': return value.toFixed(2);
    case 'unitRise': return formatCompactUnitRise(value);
    case 'unitProfit':
    case 'positionProfit': return formatCompactUsd(value);
    case 'executionWear': return formatCompactExecutionWearR(value);
    case 'positionGeometricMultipleTheoretical':
    case 'positionGeometricMultiple':
    case 'positionAmplification': return formatPositionAmplification(value);
    default: return value.toFixed(2);
  }
}

/**
 * 【用户要求】「分档里把 Q 换成对应的实际数值」：一档写成它的读数区间，不写 Q1–Q4——
 * 最高一档「≥ x」、最低一档「< x」、中间「a ~ b」（含 a、不含 b）。档界按封面精度写，就是那一档里最小的读数
 * （以 0 为界的那条档界就是 0.00）。分区标题、分组统计、交叉表、「分档」提示都用这一个写法。
 */
function formatQuartileRange(mode: CampaignSortMode, quartile: SortQuartile, thresholds: readonly number[] | null): string {
  if (!thresholds) return '—';
  const value = (index: number) => formatSortBinValue(mode, thresholds[index]);
  if (quartile === 4) return `≥ ${value(2)}`;
  if (quartile === 1) {
    // 仓位放大以 1.00x 为界：最低一档就是没有放大的，档名直接写「≤ 1.00x」，不写成「< 放大了的最小读数」
    return isUnitSplitSortMode(mode) && thresholds[0] > POSITION_AMPLIFICATION_UNIT
      ? `≤ ${formatSortBinValue(mode, POSITION_AMPLIFICATION_UNIT)}`
      : `< ${value(0)}`;
  }
  return `${value(quartile - 2)} ~ ${value(quartile - 1)}`;
}

/** 「≥ 2.50（3 场）· 0.00 ~ 2.50（4 场）· -1.00 ~ 0.00（3 场）· < -1.00（1 场）」 */
function describeSortBinning(binning: CampaignSortBinning): string {
  // 读数成团时相邻档界会重合、中间档是 0 场：只列有战役的档
  return ([4, 3, 2, 1] as const)
    .map(quartile => ({ text: formatQuartileRange(binning.mode, quartile, binning.thresholds), count: binning.counts[quartile - 1] }))
    .filter(bin => bin.count > 0)
    .map(bin => `${bin.text}（${bin.count} 场）`)
    .join('· ');
}

/**
 * 分档方式的说法：【用户要求】与 0 相关的指标「0 的分界线保留，正负两侧各自均分」，预期回撤照旧四分位。
 * phrase 用在整句里（「神奇的 b以 0 为界、正负两侧各对半分成四档」），short 用在排序项提示的附注里。
 */
function sortBinningPhrase(mode: CampaignSortMode): { phrase: string; short: string } {
  // 仓位放大：没有加仓的常常过半，按四分位切会把它们和加了仓的并进同一档
  if (isUnitSplitSortMode(mode)) return { phrase: '以 1.00x 为界分成四档（没有放大的一档，放大了的按场数三等分）', short: '以 1.00x 为界分档' };
  return isSignSplitSortMode(mode)
    ? { phrase: '以 0 为界、正负两侧各按场数对半分成四档', short: '以 0 为界分档' }
    : { phrase: '按四分位分成四档', short: '四分位分档' };
}

/** 排序链第一级「分档」的说明（悬停提示与 ⓘ「当前」共用；三行）。 */
function describeSortBinningTitle(label: string, directionText: string, binning: CampaignSortBinning): string {
  return `第 1 级「${label}」${sortBinningPhrase(binning.mode).phrase}（档界按当前列表 ${binning.total} 场算）：\n${describeSortBinning(binning)}\n同档内按后面各级排；各级都打平再按${label}本身${directionText}`;
}

/**
 * 排序链第二级起某一级的作用说明（悬停提示与 ⓘ「当前」共用）。
 * 「排了 N 场」只数真分出了先后的组；并列的一组读数全相同（tied）一场先后都没改，写明「未起作用」。
 */
function describeSortLevelEffect(level: number, label: string, effect: SortLevelEffect): string {
  const head = `第 ${level} 级「${label}」`;
  if (effect.groups === 0) return `${head}未起作用：前面各级没有并列，每一场的先后都已由前面各级决定`;
  const scope = `前面各级并列的 ${effect.groups} 组、${effect.rows} 场`;
  if (effect.sorted === 0) {
    if (effect.tied > 0 && effect.missing > 0) return `${head}未起作用：${scope}里，${effect.tied} 场读数与同组其它场相同、${effect.missing} 场算不出${label}，先后未变`;
    if (effect.tied > 0) return `${head}未起作用：${scope}里，每一组的${label}读数都相同，先后未变`;
    return `${head}未起作用：${scope}都算不出${label}`;
  }
  return `${head}：${scope}里，按${label}排了 ${effect.sorted} 场`
    + (effect.tied > 0 ? `；${effect.tied} 场与同组其它场读数相同，先后未变` : '')
    + (effect.missing > 0 ? `；${effect.missing} 场算不出${label}，留在各组末尾` : '');
}

/** 分组统计表的组名：分档写档界（与「分档」提示同一写法），镜像止盈写档位名，自评写分值与量表文字，杠杆写倍数。 */
function formatSortGroupKey(mode: CampaignSortMode, key: SortGroupKey, thresholds: readonly number[] | null): string {
  if (key.kind === 'all') return '全部';
  if (key.kind === 'missing') return '缺少盈亏比';
  if (key.kind === 'day') return key.day ?? '未记录日期';
  if (key.kind === 'quartile') return formatQuartileRange(mode, key.quartile, thresholds);
  if (mode === 'mirrorTp') return formatMirrorTpMetric(key.value);
  if (mode === 'importance') return `${key.value} ${selfRatingLabel(Number(key.value)) ?? '未评'}`;
  if (mode === 'leverage') return `${key.value}x`;
  if (mode === 'addCount') return `${key.value} 次`;
  return String(key.value);
}

/** 分组统计表里后面各级的格子：连续指标与杠杆写平均值，镜像止盈写生效场数，自评写平均分。 */
function formatSortGroupLevelStat(mode: CampaignSortMode, stat: SortGroupLevelStat): string {
  switch (stat.kind) {
    case 'average': return mode === 'leverage' ? `${Number(stat.value.toFixed(1))}x`
      : mode === 'addCount' ? `${stat.value.toFixed(1)} 次`
      : formatSortBinValue(mode, stat.value);
    case 'achieved': return `生效 ${stat.hits}/${stat.count}`;
    case 'mean': return `${stat.value.toFixed(1)} 分`;
    default: return '—';
  }
}

/** 表头下那一行小字：这一列报的是什么。 */
function sortGroupLevelStatCaption(mode: CampaignSortMode): string {
  if (mode === 'mirrorTp') return '生效场数';
  if (mode === 'importance') return '平均';
  if (mode === 'alpha' || mode === 'time') return '';
  return '平均值';
}

function formatMeanPayoff(value: number | null): string {
  if (value == null) return '—';
  const rounded = Number(value.toFixed(2)) + 0;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}R`;
}

function sortDirectionLabel(direction: CampaignSortDirection, mode?: CampaignSortMode): string {
  if (mode === 'alpha') return direction === 'asc' ? 'A 到 Z' : 'Z 到 A';
  if (mode === 'mirrorTp') return direction === 'desc' ? '生效在前' : '未实现在前';
  return direction === 'desc' ? '从大到小' : '从小到大';
}

/** 卡片上的镜像止盈状态文案；与统计、排序共用 mirrorTpOutcome，三处不会各判各的。 */
const MIRROR_TP_STATUS_LABEL: Record<MirrorTpOutcome, string> = {
  win: '已实现·盈利',
  loss: '已实现·亏损',
  flat: '已实现·持平',
  open: '已实现·进行中',
};

const formatMainPriceEfficiency = formatEfficiency;

/** 卡片上主力首仓涨跌幅的字色：与 Legs 表「涨跌幅」列同一套判定（按显示到两位小数后的值，正绿负红，0 中性）。 */
const MAIN_PRICE_CHANGE_TONE: Record<LegPriceChangeDirection, string> = {
  up: TONE_UP,
  down: TONE_DOWN,
  flat: 'text-muted-foreground/80',
};

/** 按显示到两位小数后的值定正负色，读数为 0.00 时不上色。 */
function signedTone(value: number): LegPriceChangeDirection {
  const rounded = Number(value.toFixed(2));
  return rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
}

/** 最大回撤（动态 / 静态）是否已算出来；行情未加载时为 null。 */
function drawdownKnown(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

/** 回撤越大越不利：大于 0 记跌色，0.00 不上色，未算出时淡灰。 */
function drawdownTone(value: number | null | undefined): string {
  return drawdownKnown(value) ? MAIN_PRICE_CHANGE_TONE[signedTone(-value)] : 'text-muted-foreground/70';
}

/** 仓位放大的读数：两位小数加「x」（1.00x = 没有加仓），与盈亏概览同名项同一个写法。 */
function formatPositionAmplification(value: number): string {
  return `${value.toFixed(2)}x`;
}

/** 10 → 「10x」；7.5 → 「7.5x」。 */
function formatLeverage(value: number): string {
  return `${Number.isInteger(value) ? value : Number(value.toFixed(1))}x`;
}

function durationLabel(openedAt: string, closedAt: string | null) {
  const end = closedAt ? new Date(closedAt).getTime() : Date.now();
  const start = new Date(openedAt).getTime();
  const mins = Math.max(0, Math.floor((end - start) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const restMins = mins % 60;
  if (hours < 24) return `${hours}h ${restMins}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

/** 几何期望统一按这个固定下注比例读，卡片与汇总区共用。 */
const fixedFractionLabel = `${(FIXED_DRAWDOWN_FRACTION * 100).toFixed(0)}%`;

/**
 * 封面指标项：上标签、下数值，左右各 10px 内边距、圆角。每一项都预留同样的内边距，
 * 高亮（当前排序项）只换底色与描边，切换排序时文字一个像素都不动。
 */
// 【用户要求】封面适当增高：上下内边距加大一档
const CARD_METRIC_CELL = 'flex min-w-0 flex-col gap-1 rounded-md px-2.5 py-2 sm:px-2 transition-[background-color,box-shadow] duration-150';
/** 封面二十项的指标名，次序与排序行、卡片上的格子一致。字母释义统一放在指标表中。 */
const CARD_METRIC_LABEL = {
  expectedDrawdownPct: '预期回撤',
  effectivePriceChangePct: '相对涨幅',
  addCount: '加仓次数',
  positionGeometricMultiple: '几何仓位',
  magicB: '神奇的 b',
  captureRate: '盈亏比',
  executionWear: 'L_磨损',
  geometricExpectancy: '几何期望',
  positionAmplification: '仓位放大',
  addEfficiency: '加仓效用',
  arithmeticExpectancy: '算术期望',
  unitRise: '单位涨幅',
  unitProfit: '单位利润',
  positionProfit: '仓位利润',
  mainPriceChange: '首仓涨跌幅',
  mainPriceEfficiency: '首仓涨跌幅倍数',
  unrealizedPriceChangePct: '涨幅未兑现',
  dynamicMaxDrawdownPct: '动态最大回撤',
  staticMaxDrawdownPct: '静态最大回撤',
  mirrorTp: '镜像止盈',
} as const satisfies Partial<Record<CampaignSortMode, string>>;
type CardMetricMode = keyof typeof CARD_METRIC_LABEL;
/** 字母释义统一保留在指标表中。 */
type CardMetricReadings = Record<CardMetricMode, string>;


/** 神奇的 b（理论）= 几何仓位（理论）× 相对涨幅：加仓效用、算术期望括号里的读数都从它算。 */
function rowTheoreticalMagicB(row: CampaignDisplayData): number | null {
  return computeMagicB(rowEffectivePriceChangePct(row), rowPositionGeometricMultipleTheoretical(row));
}

/** 【用户要求】盈亏比括号里的磨损 = L_磨损 ÷ L₀（已含中途对冲磨损）；旧缓存行没有时退回只计中途对冲。 */
function rowWearR(row: Pick<CampaignDisplayData, 'executionWearR' | 'hedgeWearR'>): number | null | undefined {
  return row.executionWearR !== undefined ? row.executionWearR : row.hedgeWearR;
}

/** 每行的封面读数按行对象缓存：行对象不变，读数就不变（行情 tick 不会换掉没变的行）。 */
const cardMetricReadingsCache = new WeakMap<CampaignDisplayData, CardMetricReadings>();
/**
 * 封面八项的读数，与卡片上显示的字符串逐字相同：卡片渲染与列宽估算都读这一份，估出来的宽度就是卡片上的字。
 */
function cardMetricReadings(row: CampaignDisplayData): CardMetricReadings {
  const cached = cardMetricReadingsCache.get(row);
  if (cached) return cached;
  const { initialExpectedMaxDrawdownPct } = row;
  const mainPriceEfficiency = rowMainPriceEfficiency(row);
  const addEfficiency = rowAddEfficiency(row);
  const unrealizedPriceChangePct = rowUnrealizedPriceChangePct(row);
  const positionAmplification = rowPositionAmplification(row);
  const readings: CardMetricReadings = {
    mirrorTp: !campaignAchievedMirrorTp(row.legs, row.tradeRecords)
      ? '未实现'
      : MIRROR_TP_STATUS_LABEL[mirrorTpOutcome(
        rowPayoffRatio(row),
        row.campaign.final_realized_pnl ?? null,
      )],
    expectedDrawdownPct: initialExpectedMaxDrawdownPct > 0 ? `${initialExpectedMaxDrawdownPct.toFixed(2)}%` : '—',
    mainPriceChange: formatLegPriceChangePct(row.mainPriceChangePct),
    mainPriceEfficiency: mainPriceEfficiency == null ? '—' : formatMainPriceEfficiency(mainPriceEfficiency),
    // 列宽要算上括号里的磨损值（神奇的 b 磨损值）
    captureRate: (rowPayoffRatio(row) == null ? '—' : formatCampaignPayoffRatio(rowPayoffRatio(row)! * 100))
      // 封面上神奇的 b 就在左边一格，括号里只写磨损值
      + (payoffRatioHedgeWear(null, rowWearR(row))?.text ?? ''),
    // 【用户要求】神奇的 b只保留倍数 b，不写百分数
    // 【用户要求】括号外基于盈亏比，括号里基于神奇的 b（理论）
    addEfficiency: addEfficiency == null ? '—'
      : formatActualTheoreticalMetric(addEfficiency, computeAddEfficiency(rowTheoreticalMagicB(row), mainPriceEfficiency), formatMainPriceEfficiency),
    addCount: String(rowAddCount(row)),
    positionAmplification: positionAmplification == null ? '—' : formatPositionAmplification(positionAmplification),
    positionGeometricMultiple: formatActualTheoreticalMetric(rowPositionGeometricMultiple(row), rowPositionGeometricMultipleTheoretical(row), formatPositionAmplification),
    magicB: formatActualTheoreticalMetric(rowMagicB(row), computeMagicB(rowEffectivePriceChangePct(row), rowPositionGeometricMultipleTheoretical(row)), value => formatCampaignPayoffRatio(value * 100)),
    // 【用户要求】几何期望（原「几何增长」与「几何期望」合并）三种算法：括号外基于盈亏比，括号里依次基于几何仓位、几何仓位（理论）
    geometricExpectancy: formatGeometricGrowthMethods(rowGeometricGrowth(row), rowGeometricGrowthMagic(row), rowGeometricGrowthTheoretical(row)),
    // 【用户要求】封面数字不能太长：≥ 1 万写「w」，G 统一约 4 位有效数字（详情页盈亏概览仍写完整精度）
    unitRise: formatCompactUnitRise(rowUnitRise(row)),
    unitProfit: formatCompactUsd(rowUnitProfit(row)),
    // 【用户要求】L_磨损：与盈亏比同一单位（R）；数值写总的，括号里是中途对冲的损益 + 最终对冲磨损
    executionWear: (() => {
      const wear = rowExecutionWear(row);
      // 封面用紧凑写法（< 10 两位小数、10–100 一位、100 起取整），不让个别大读数撑宽整列
      return formatExecutionWearParts(wear.total, wear.hedge, wear.other, formatCompactExecutionWearR);
    })(),
    // 与几何仓位、神奇的 b 同一写法：括号外实际，括号里理论（U × 几何仓位（理论））
    positionProfit: formatActualTheoreticalMetric(rowPositionProfit(row), rowPositionProfitTheoretical(row), formatCompactUsd),
    unrealizedPriceChangePct: unrealizedPriceChangePct == null ? '—' : `${unrealizedPriceChangePct.toFixed(2)}%`,
    dynamicMaxDrawdownPct: row.dynamicMaxDrawdownPct == null || !Number.isFinite(row.dynamicMaxDrawdownPct) ? '—' : `${row.dynamicMaxDrawdownPct.toFixed(2)}%`,
    staticMaxDrawdownPct: row.staticMaxDrawdownPct == null || !Number.isFinite(row.staticMaxDrawdownPct) ? '—' : `${row.staticMaxDrawdownPct.toFixed(2)}%`,
    effectivePriceChangePct: rowRelativePriceChange(row) == null ? '—' : `${rowRelativePriceChange(row)!.toFixed(2)}×`,
    arithmeticExpectancy: formatActualTheoreticalMetric(row.arithmeticExpectancy,
      computeCampaignExpectanciesFromMagicB(rowTheoreticalMagicB(row)).arithmeticExpectancy, value => formatArithmeticExpectancy(value)),
  };
  cardMetricReadingsCache.set(row, readings);
  return readings;
}

/**
 * 【用户要求】「选中排序功能的时候，交易战役封面上对应的模块高亮显示」：淡琥珀底 + 细描边，
 * 指标名换成琥珀色（浅色主题用深一档的琥珀，白底上才看得清）。封面上的其它对应模块（操作时间、杠杆、自评、标题）同一套颜色。
 */
const SORT_HIGHLIGHT_BOX = 'bg-[#F0B90B]/[0.08] ring-1 ring-inset ring-[#F0B90B]/40 dark:bg-[#F0B90B]/[0.10]';
const SORT_HIGHLIGHT_TEXT = 'text-[#B7860B] dark:text-[#F0B90B]';
/**
 * 多级排序时，第二级及以后对应的模块用更轻一档的同色系：底色与描边都减半、指标名换成淡琥珀、不加粗——
 * 第一级仍是上面那一套，扫一眼分得出主次；与第一级一样只换底色与描边，文字不挪。
 */
const SORT_THEN_HIGHLIGHT_BOX = 'bg-[#F0B90B]/[0.035] ring-1 ring-inset ring-[#F0B90B]/20 dark:bg-[#F0B90B]/[0.045]';
const SORT_THEN_HIGHLIGHT_TEXT = 'text-[#B7860B]/80 dark:text-[#F0B90B]/70';
/** 指标名：10px 淡色，一格一行，放不下时省略。 */
const CARD_METRIC_NAME = 'truncate text-[11px] leading-[14px]';
/** 数值一行：只放读数（「仓位击穿」徽标在标题行、杠杆标签之后）。 */
const CARD_METRIC_VALUE_ROW = 'flex h-4 min-w-0 items-center';
/** 展开详情里的名称（「名称：值」写在一行里）。 */
const CARD_DETAIL_LABEL = 'shrink-0 text-[10px] leading-4 text-muted-foreground/80';
/** 展开详情里的一项：不按列排、不画分隔线，项与项之间只靠 gap-x-6 分开。 */
const CARD_DETAIL_ITEM = 'inline-flex h-7 min-w-0 shrink-0 items-center gap-1 whitespace-nowrap';
/**
 * 统计概览的一项：标签淡、数值实（11px 等宽），点击展开公式；浮层打开时保持按下态。
 * border 预留 1px：悬停 / 打开时出现的描边不会把后面的项挤动。
 */
const STAT_TRIGGER = 'inline-flex h-7 shrink-0 select-none items-center gap-1.5 whitespace-nowrap rounded border px-2 transition-[color,background-color,border-color] duration-150 hover:border-border/70 hover:bg-background/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 data-[state=open]:border-border data-[state=open]:bg-background';
const STAT_LABEL = 'text-muted-foreground';
/** 数值的字形；颜色另给（中性用 text-foreground/90，带方向的走 statSignTone），免得两条颜色类互相覆盖。 */
const STAT_VALUE = 'font-mono text-[11px] font-medium tabular-nums';

/** 带方向的汇总数（期望值、几何期望）：正绿负红，与封面同一套颜色；缺值与 0 不上色。 */
function statSignTone(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || Number(value.toFixed(4)) === 0) return 'text-foreground/90';
  return value > 0 ? TONE_UP : TONE_DOWN;
}

/** 封面标题旁的标签（方向 / 标的 / 杠杆 / 仓位击穿 / 编号）统一高度与圆角。 */
const CARD_CHIP = 'inline-flex h-[18px] items-center rounded-[3px] px-1.5 leading-none';
const rowOperationTime = (row: CampaignCardData) => campaignOperationTime(row.legs, row.tradeRecords, row.campaign);
/** 批量下载选择条里的次级按钮：与排序按钮同高同字号，平时只有淡边框。 */
const BATCH_BAR_BUTTON = 'inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border/60 bg-background/60 px-2 text-foreground/80 transition-[color,background-color,border-color] duration-150 hover:border-border hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-40';
/**
 * 数值：11px 等宽。格宽按列表里最宽的读数估算（只会偏宽），正常不会截断；省略号只是兜底，
 * 万一装不下也在本格内收住、不压到隔壁一格。行高给足 16px。
 */
const CARD_METRIC_VALUE = 'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[11px] font-normal leading-4 tabular-nums';
/**
 * 【用户要求】「镜像止盈的字号不和谐」：中文读数（已实现·盈利 / 未实现）不走等宽字体——等宽字体里的汉字回落到系统黑体，
 * 11px 加粗比旁边的数字大一圈。改用正文字体、与指标名同一个 10px、常规字重，视觉高度与 11px 等宽数字齐平。
 */
const CARD_METRIC_TEXT_VALUE = 'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-sans text-[10px] font-normal leading-4';
/** 展开详情里的数值：比指标行轻一档（常规字重），层级上退后。 */
const CARD_DETAIL_VALUE = 'whitespace-nowrap font-mono text-[11px] leading-4 tabular-nums';

type CampaignCardProps = {
  row: CampaignDisplayData;
  /**
   * 排序链上各级的排序项（第一级在前）：封面上对应的模块高亮——第一级用 SORT_HIGHLIGHT_*，之后各级轻一档（SORT_THEN_*）。
   * 页面按排序链 memo 住这个数组，卡片的 memo 才不会白白失效。
   */
  sortHighlight: readonly CampaignSortMode[];
  /** 折起来的不常用指标（见 campaignMinorMetrics）：这几格不显示。页面 memo 住，卡片的 memo 不会白白失效。 */
  hiddenMetrics: ReadonlySet<string>;
  expanded: boolean;
  busy: boolean;
  isOwnCampaign: boolean;
  campaignAccountName: string;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelection?: (campaignId: string) => void;
  onOpen: (campaignId: string) => void;
  onToggleDetails: (event: MouseEvent<HTMLButtonElement>, campaignId: string) => void;
  onImportanceChange: (event: MouseEvent<HTMLButtonElement>, campaign: TradeCampaign, weight: number) => void;
  onDelete: (event: MouseEvent<HTMLButtonElement>, campaign: TradeCampaign) => void;
  /** 回收站视图：右侧的删除按钮换成「恢复」与「彻底删除」，其余一切与正常列表相同。 */
  binView?: boolean;
  onRestore?: (event: MouseEvent<HTMLButtonElement>, campaign: TradeCampaign) => void;
  onPermanentDelete?: (event: MouseEvent<HTMLButtonElement>, campaign: TradeCampaign) => void;
};

/**
 * 单张战役卡片。按引用 memo：行情每个 tick 都会让整页重渲染，
 * 行对象与回调没变的卡片一张都不重画（237 张卡片就是每个 tick 上万个节点的对账）。
 */
/**
 * 改自评时冻结的「改之前的分」，跨页面往返保留（列表 → 详情 → 返回，列表顺序不变）；排序链变了就作废。
 * 与列表的内存缓存同一个生命周期：刷新页面即清空。
 */
type FrozenImportance = { chainKey: string; map: ReadonlyMap<string, number> };
let frozenImportanceMemory: FrozenImportance = { chainKey: '', map: new Map() };

const CampaignCard = memo(function CampaignCard({
  row,
  sortHighlight,
  hiddenMetrics,
  expanded,
  busy,
  isOwnCampaign,
  campaignAccountName,
  selectionMode = false,
  selected = false,
  onToggleSelection,
  onOpen,
  onToggleDetails,
  onImportanceChange,
  onDelete,
  binView = false,
  onRestore,
  onPermanentDelete,
}: CampaignCardProps) {
  const {
    campaign,
    legs,
    tradeRecords,
    initialExpectedMaxDrawdownPct,
    initialRiskFraction,
    riskAccountEquity,
    arithmeticExpectancy,
    geometricExpectancy,
  } = row;
  const cardLeverage = campaignLeverage(campaign, legs);
  const mainPriceChangePct = row.mainPriceChangePct;
  const mainPriceEfficiency = rowMainPriceEfficiency(row);
  const addEfficiency = rowAddEfficiency(row);
  const unrealizedPriceChangePct = rowUnrealizedPriceChangePct(row);
  const positionAmplification = rowPositionAmplification(row);
  const importance = importanceValue(campaign);
  /** 自评量表上悬停 / 聚焦的那一档（预览文字用）；null = 显示已选的那一档。 */
  const [ratingPreview, setRatingPreview] = useState<number | null>(null);
  const operationTime = rowOperationTime(row);
  const campaignDisplayCode = formatCampaignDisplayCode(
    campaign.campaign_code,
    campaignAccountName,
    campaign.id,
  );
  /** 封面八项的读数：与列表容器上的列宽估算同一份（cardMetricReadings）。 */
  const readings = cardMetricReadings(row);
  const hedgeWear = payoffRatioHedgeWear(rowMagicB(row), rowWearR(row));
  const theoreticalB = rowTheoreticalMagicB(row);
  const payoffReading = rowPayoffRatio(row) == null ? '—' : formatCampaignPayoffRatio(rowPayoffRatio(row)! * 100);
  const mirrorTpStatus = readings.mirrorTp;
  const statusLabel = campaign.status === 'active'
    ? '进行中'
    : campaign.status === 'closed_profit'
      ? '盈利结束'
      : campaign.status === 'closed_loss'
        ? '亏损结束'
        : campaign.status === 'closed_breakeven'
          // 与批量结束对话框同一个叫法（BULK_CLOSE_STATUS_LABELS）
          ? '打平结束'
          : campaign.status === 'abandoned'
            ? '已放弃'
            : campaign.status === 'planned'
              ? '计划中'
              : campaign.status;
  const realizedPnl = campaign.final_realized_pnl;
  const realizedPnlTone = signTone(realizedPnl, 'text-foreground/80');
  // 红绿跟着读数上的 b（两位小数）走：只亏一点手续费、读作「0.00」的战役用中性色，不出现红色的 0.00
  const b = rowMagicB(row);
  const payoffRatioTone = signTone(campaignPayoffRatioMultiple(b == null ? null : b * 100), 'text-foreground/85');
  const arithmeticTone = signTone(arithmeticExpectancy, 'text-foreground/80');
  // 本场真实下注比例（最大预期亏损 ÷ 账户总资产）≥ 100%：这一注押上了全部本金。
  // 这是仓位大小的结论，不进几何期望公式，也不是本场盈亏，所以会和正的算术期望同时出现。
  const ruinousSizing = initialRiskFraction != null && initialRiskFraction >= 1;
  /** 下注比例的算式，分子分母都代入：标题行「仓位击穿」与几何期望格的悬停说明共用。 */
  const riskFractionFormula = `最大预期亏损 ÷ 账户总资产 = ${row.initialExpectedMaxLoss.toFixed(2)} ÷ ${riskAccountEquity?.toFixed(2) ?? '—'}`
    + ` = ${((initialRiskFraction ?? 0) * 100).toFixed(2)}%`;
  const geometricTone = signTone(geometricExpectancy == null ? null : sortBinValue('geometricExpectancy', geometricExpectancy), 'text-foreground/80');
  const detailsExpanded = expanded;
  /** 这一项在排序链上的第几级（0 = 第一级；-1 = 不在链上）。 */
  const sortLevel = (mode: CampaignSortMode) => sortHighlight.indexOf(mode);
  /** 按这一项在排序链上的级别取类名：第一级 / 之后各级 / 不在链上。 */
  const byLevel = (mode: CampaignSortMode, first: string, then: string, idle: string) => {
    const level = sortLevel(mode);
    return level === 0 ? first : level > 0 ? then : idle;
  };
  /** 指标项的类名：宽度（列表容器上的 CSS 变量）+ 排序链上的高亮。 */
  const metricCell = (mode: CardMetricMode) => `${CARD_METRIC_CELL} ${byLevel(mode, SORT_HIGHLIGHT_BOX, SORT_THEN_HIGHLIGHT_BOX, '')}`;
  /** 封面只显示指标名称；字母释义保留在指标表。 */
  const letteredCell = (mode: CardMetricMode) => `${metricCell(mode)}${hiddenMetrics.has(mode) ? ' hidden' : ''}`;
  const metricName = (mode: CardMetricMode) => `${CARD_METRIC_NAME} ${byLevel(mode, `${SORT_HIGHLIGHT_TEXT} font-medium`, SORT_THEN_HIGHLIGHT_TEXT, 'text-foreground/75')}`;
  /** data-sort-highlight：第一级 'true'，之后各级 'then'。 */
  const litAttr = (mode: CampaignSortMode) => byLevel(mode, 'true', 'then', '') || undefined;
  return (
    <div
      data-testid="campaign-card"
      data-selected={selectionMode ? selected : undefined}
      onClick={() => selectionMode ? onToggleSelection?.(campaign.id) : onOpen(campaign.id)}
      className={`group relative mb-3.5 cursor-pointer overflow-hidden rounded-md border shadow-[0_2px_7px_rgba(15,23,42,0.055)] transition-[border-color,box-shadow,background-color] last:mb-0 hover:shadow-[0_7px_22px_rgba(15,23,42,0.08)] ${
        selectionMode && selected
          // 选中：琥珀描边 + 极淡琥珀底，与选择模式按钮同一种强调色；左侧状态色条照旧，盈亏一眼仍读得出。
          // 琥珀底叠在卡片底色上（背景图层），不是替掉卡片底色：深色主题里只剩 3.5% 琥珀叠在页面底色上，选中的卡反而比没选中的更暗、像陷下去一块。
          ? 'border-[#F0B90B]/60 bg-card bg-[linear-gradient(rgba(240,185,11,0.05),rgba(240,185,11,0.05))] ring-1 ring-[#F0B90B]/25 hover:border-[#F0B90B]/80'
          : 'border-border bg-card hover:border-foreground/20 hover:bg-accent/20'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-[3px] opacity-65 ${STATUS_ACCENT_STYLES[campaign.status] || 'bg-muted-foreground'}`}
      />
      <div className="flex flex-col gap-2 px-4 py-2.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {/* 批量下载的选择模式：标题前一枚勾选框（点整张卡也能切换）；平时不占位。封面指标行在下一行，勾选框不挪动逐列对齐。
              勾选框与状态圆点都对齐标题那一行（行高 20px 的中线）：手机上标签折成几行时，它们不会跑到中间那行（杠杆 / 编号）旁边。 */}
          {selectionMode && (
            <input
              type="checkbox"
              checked={selected}
              aria-label={`选择战役：${campaign.title}`}
              data-testid="campaign-select-checkbox"
              className="mt-[3px] h-3.5 w-3.5 shrink-0 cursor-pointer self-start accent-[#F0B90B] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 dark:[color-scheme:dark]"
              onClick={event => event.stopPropagation()}
              onChange={() => onToggleSelection?.(campaign.id)}
            />
          )}
          {/* 状态圆点用实色（与左侧色条同一套），淡底色的圆点在浅色主题里几乎看不见 */}
          <span role="img" aria-label={statusLabel} aria-description={statusLabel} data-testid="campaign-status-dot" className={`mt-[7px] inline-flex h-1.5 w-1.5 shrink-0 self-start rounded-full opacity-80 ${STATUS_ACCENT_STYLES[campaign.status] || 'bg-muted-foreground'}`} />
          {/* overflow-hidden 配合「操作时间」的 -ml-px：它换到行首时那条分隔线正好落在容器外被裁掉，不会顶着一条孤线。 */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 overflow-hidden">
            {/* 按「字母」排序时标题下面一道琥珀下划线：字母排序比的就是标题。 */}
            <QualityCampaignCardTitle campaign={campaign} highlight={litAttr('alpha')} className={`mr-0.5 text-[13px] font-semibold leading-5 text-foreground ${byLevel('alpha', 'underline decoration-[#F0B90B]/70 decoration-2 underline-offset-[5px]', 'underline decoration-[#F0B90B]/35 decoration-2 underline-offset-[5px]', '')}`}/>
            {campaign.comparison?.section === 'instant' && <span className={`${CARD_CHIP} text-[10px] font-medium ${campaign.comparison.liveUsdt
              ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
              {campaign.comparison.liveUsdt ? '币安实盘' : '模拟'}
            </span>}
            <span className={`${CARD_CHIP} text-[10px] font-medium ${DIRECTION_STYLES[campaign.direction] || 'bg-muted text-muted-foreground'}`}>
              {campaign.direction === 'main_short' ? '主空' : '主多'}
            </span>
            <span className={`${CARD_CHIP} bg-muted text-[10px] font-medium text-muted-foreground`}>{campaign.symbol}</span>
            {campaign.comparison?.category && campaign.comparison.section !== 'instant' && (
              <span data-testid="campaign-detect-category" title="探测信号类别：这条信号命中的探测算法组合" className={`${CARD_CHIP} border border-sky-500/30 bg-sky-500/10 text-[10px] text-sky-700 dark:text-sky-300`}>{campaign.comparison.category}</span>
            )}
            {/* 杠杆紧跟标的，与交易所的写法一致；取值与「杠杆倍数」排序同一个口径。 */}
            {cardLeverage > 0 && (
              <span
                data-testid="campaign-leverage"
                aria-description={Number(campaign.initial_leverage) > 0
                  ? '杠杆倍数：主力开仓那一刻记录的初始杠杆'
                  : '杠杆倍数：这场战役没记初始杠杆，取各腿里最大的一档'}
                data-sort-highlight={litAttr('leverage')}
                className={`${CARD_CHIP} border font-mono text-[10px] tabular-nums ${byLevel('leverage', `border-[#F0B90B]/55 bg-[#F0B90B]/10 ${SORT_HIGHLIGHT_TEXT}`, `border-[#F0B90B]/30 bg-[#F0B90B]/[0.05] ${SORT_THEN_HIGHLIGHT_TEXT}`, 'border-border/70 text-muted-foreground')}`}
              >
                {formatLeverage(cardLeverage)}
              </span>
            )}
            {/* 「仓位击穿」紧跟杠杆：它说的是当时的仓位大小（与杠杆同一类信息），不进几何期望公式，
                放在几何期望格里会被读成那个数的一部分，还要为它把那一格撑宽。 */}
            {ruinousSizing && (
              <span
                data-testid="campaign-ruinous-sizing"
                aria-description={`仓位击穿：本场下注比例 = ${riskFractionFormula} ≥ 100%，`
                  + '这一注押上了全部本金。它评判的是当时的仓位大小，不进几何期望公式，也与本场实际盈亏无关。'}
                className={`${CARD_CHIP} bg-[#F6465D]/15 text-[10px] font-medium ${TONE_DOWN}`}
              >
                仓位击穿
              </span>
            )}
            <span
              className={`${CARD_CHIP} border border-border/60 font-mono text-[9px] text-muted-foreground/70`}
              aria-description={`战役编号 ${campaignDisplayCode}`}
            >
              {campaignDisplayCode}
            </span>
            {/* 分隔线之后的内容带 6px 内边距与圆角：按「操作时间」排序时只换底色，文字位置不变。 */}
            <span
              data-testid="campaign-operation-time"
              className="-ml-px inline-flex h-[18px] items-center border-l border-border/70 pl-0.5 text-[10px] leading-none"
            >
              <span
                data-sort-highlight={litAttr('time')}
                className={`inline-flex h-[18px] items-center gap-1 rounded-[3px] px-1.5 ${byLevel('time', `${SORT_HIGHLIGHT_BOX} ${SORT_HIGHLIGHT_TEXT}`, `${SORT_THEN_HIGHLIGHT_BOX} ${SORT_THEN_HIGHLIGHT_TEXT}`, 'text-muted-foreground/75')}`}
              >
                操作时间：
                <span className={`whitespace-nowrap font-mono text-[10px] tabular-nums ${byLevel('time', 'text-foreground/90', 'text-foreground/85', 'text-foreground/75')}`}>
                  {fmtOperationTime(operationTime)}
                </span>
              </span>
            </span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 self-end lg:self-auto" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            data-testid="campaign-details-toggle"
            aria-expanded={detailsExpanded}
            aria-label={detailsExpanded ? '收起战役详情' : '展开战役详情'}
            aria-description={detailsExpanded ? '收起战役详情' : '展开战役详情'}
            onClick={(event) => onToggleDetails(event, campaign.id)}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-muted-foreground/50 transition-colors hover:border-border/80 hover:bg-background/65 hover:text-foreground"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${detailsExpanded ? 'rotate-180' : ''}`} />
          </button>
          {isOwnCampaign && !campaign.comparison && (
            <div
              role="radiogroup"
              aria-label="自评"
              data-sort-highlight={litAttr('importance')}
              className={`flex h-7 items-center gap-1 rounded border px-1.5 transition-colors ${byLevel('importance', 'border-[#F0B90B]/55 bg-[#F0B90B]/[0.08]', 'border-[#F0B90B]/30 bg-[#F0B90B]/[0.04]', 'border-border/80 bg-background/50')}`}
            >
              <span className={`mr-1 text-[9px] ${byLevel('importance', `${SORT_HIGHLIGHT_TEXT} font-medium`, SORT_THEN_HIGHLIGHT_TEXT, 'text-muted-foreground/80')}`}>自评</span>
              {SELF_RATING_LABELS.map((label, index) => {
                const score = index + 1;
                const checked = score === importance;
                return (
                  <button
                    key={score}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-label={`${score} ${label}`}
                    disabled={busy}
                    data-testid="campaign-self-rating-option"
                    onClick={(event) => onImportanceChange(event, campaign, score)}
                    onPointerEnter={() => setRatingPreview(score)}
                    onPointerLeave={() => setRatingPreview(null)}
                    onFocus={() => setRatingPreview(score)}
                    onBlur={() => setRatingPreview(null)}
                    className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border font-mono text-[9px] leading-none tabular-nums transition-colors disabled:opacity-50 ${checked
                      ? 'border-[#F0B90B] bg-[#F0B90B] font-semibold text-[#1E2026]'
                      : 'border-border text-muted-foreground/80 hover:border-[#F0B90B]/70 hover:bg-[#F0B90B]/10 hover:text-[#8F6B00] dark:hover:text-[#F0B90B]'}`}
                  >
                    {score}
                  </button>
                );
              })}
              {/* 量表文字：悬停 / 聚焦时预览那一档，平时写已选的那一档；定宽（三个字）免得换档时右侧按钮挪动 */}
              <span
                data-testid="campaign-self-rating-label"
                className={`ml-1 w-[3.4em] whitespace-nowrap text-[10px] leading-none ${ratingPreview != null
                  ? 'text-[#8F6B00] dark:text-[#F0B90B]'
                  : importance > 0 ? 'text-foreground/85' : 'text-muted-foreground/60'}`}
              >
                {selfRatingLabel(ratingPreview ?? importance) ?? '未评'}
              </span>
            </div>
          )}
          {!isOwnCampaign && importance > 0 && (
            <span
              data-sort-highlight={litAttr('importance')}
              className={`rounded border px-2 py-1 text-[10px] ${byLevel('importance', `border-[#F0B90B]/55 bg-[#F0B90B]/[0.08] ${SORT_HIGHLIGHT_TEXT}`, `border-[#F0B90B]/30 bg-[#F0B90B]/[0.04] ${SORT_THEN_HIGHLIGHT_TEXT}`, 'border-border bg-background/60 text-muted-foreground')}`}
            >
              自评 {importance} · {selfRatingLabel(importance)}
            </span>
          )}
          {/* 回收站视图：删除换成「恢复」与「彻底删除」（彻底删除要二次确认，与已删除战役弹窗里的一致）；正常列表照旧是删除 */}
          {isOwnCampaign && binView ? (
            <>
              <button
                type="button"
                disabled={busy}
                aria-description="恢复：回到正常的战役列表"
                data-testid="campaign-bin-restore"
                onClick={(event) => onRestore?.(event, campaign)}
                className="inline-flex h-7 items-center gap-1 rounded border border-border/80 bg-background/50 px-2 text-[10px] text-foreground/80 transition-colors hover:border-[#F0B90B]/50 hover:bg-[#F0B90B]/10 hover:text-[#8F6B00] disabled:opacity-50 dark:hover:text-[#F0B90B]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                恢复
              </button>
              <button
                type="button"
                disabled={busy}
                aria-description="彻底删除：无法恢复"
                aria-label={`彻底删除 ${campaign.title}`}
                data-testid="campaign-bin-purge"
                onClick={(event) => onPermanentDelete?.(event, campaign)}
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-border/80 bg-background/50 text-muted-foreground transition-colors hover:border-[#F6465D]/40 hover:bg-[#F6465D]/10 hover:text-[#F6465D] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          ) : null}
          {campaign.comparison?.instant?.settlementPending && <span className="text-[10px] text-muted-foreground">待归档</span>}
          {/* 【用户要求】「盈利结束」「亏损结束」不再写出来：左侧色条与圆点的颜色已经表明（绿 / 红，进行中是黄）。
              打平结束、已放弃、计划中三种都是灰色，颜色分不出，仍写字。 */}
          {!STATUS_SHOWN_BY_COLOR.has(campaign.status) && (
            <div data-testid="campaign-status-label" className={`inline-flex h-7 items-center rounded px-2.5 text-[10px] font-medium ${STATUS_STYLES[campaign.status] || 'bg-muted text-muted-foreground'}`}>
              {statusLabel}
            </div>
          )}
        </div>
      </div>

      {/* 封面指标：单排、靠左，各卡片共用按最长读数计算的列宽（CARD_METRIC_STRIP + cardMetricGridStyle），上标签、下数值；【用户要求】顺序与排序行一致，当前排序项高亮。 */}
      <div className={`relative border-t border-border/60 bg-muted/[0.12] dark:bg-muted/[0.16] ${CARD_METRIC_STRIP_INSET}`}>
        <dl
          data-testid="campaign-card-metrics"
          className={CARD_METRIC_STRIP}
        >
          <div className={letteredCell('expectedDrawdownPct')} data-testid="campaign-expected-drawdown-pct" data-sort-highlight={litAttr('expectedDrawdownPct')}>
            <dt className={metricName('expectedDrawdownPct')}>{CARD_METRIC_LABEL.expectedDrawdownPct}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span className={`${CARD_METRIC_VALUE} text-foreground/85`}>
                {readings.expectedDrawdownPct}
              </span>
            </dd>
          </div>
          <div data-testid="campaign-effective-price-change" className={letteredCell('effectivePriceChangePct')} data-sort-highlight={litAttr('effectivePriceChangePct')}
            aria-description={`${EFFECTIVE_PRICE_CHANGE_FORMULA}。${EFFECTIVE_PRICE_CHANGE_RULE}`}>
            <dt className={metricName('effectivePriceChangePct')}>{CARD_METRIC_LABEL.effectivePriceChangePct}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span className={`${CARD_METRIC_VALUE} ${signTone(rowRelativePriceChange(row), 'text-foreground/80')}`}>{readings.effectivePriceChangePct}</span></dd>
          </div>
          <div
            data-testid="campaign-add-count"
            aria-description={`加仓次数：这场战役里真的成交过的加仓腿有 ${readings.addCount} 条（只挂了单、没成交的不算）`}
            className={letteredCell('addCount')}
            data-sort-highlight={litAttr('addCount')}
          >
            <dt className={metricName('addCount')}>{CARD_METRIC_LABEL.addCount}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-add-count-value" className={`${CARD_METRIC_VALUE} ${readings.addCount === '0' ? 'text-muted-foreground/70' : 'text-foreground/85'}`}>
                {readings.addCount}
              </span>
            </dd>
          </div>
          <div data-testid="campaign-position-geometric-multiple" className={letteredCell('positionGeometricMultiple')} data-sort-highlight={litAttr('positionGeometricMultiple')}
            aria-description={`几何仓位，即仓位几何累积倍数。几何仓位 = ${POSITION_GEOMETRIC_FORMULA}，初始主力与镜像币量为 1；αf 为首次实际减仓比例。几何仓位（理论）：${rowPositionGeometricMultipleTheoretical(row) == null ? '—' : formatPositionAmplification(rowPositionGeometricMultipleTheoretical(row)!)}。${LEG_THEORETICAL_FACTOR_HINT}`}>
            <dt className={metricName('positionGeometricMultiple')}>{CARD_METRIC_LABEL.positionGeometricMultiple}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span className={`${CARD_METRIC_VALUE} text-foreground/85`}>{readings.positionGeometricMultiple}</span></dd>
          </div>
          <div data-testid="campaign-magic-b" className={letteredCell('magicB')} data-sort-highlight={litAttr('magicB')}
            aria-description={MAGIC_B_METHODS_DESCRIPTION}>
            <dt className={metricName('magicB')}>{CARD_METRIC_LABEL.magicB}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span data-testid="campaign-magic-b-value" className={`${CARD_METRIC_VALUE} ${payoffRatioTone}`}>{readings.magicB}</span></dd>
          </div>
          <div data-testid="campaign-capture-rate" className={letteredCell('captureRate')} data-sort-highlight={litAttr('captureRate')} aria-description={PAYOFF_RATIO_FORMULA}>
            <dt className={metricName('captureRate')}>{CARD_METRIC_LABEL.captureRate}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span data-testid="campaign-capture-rate-value" className={`${CARD_METRIC_VALUE} ${signTone(rowPayoffRatio(row), 'text-foreground/85')}`}>{payoffReading}{hedgeWear && <span data-testid="campaign-capture-rate-hedge-wear" className="ml-0.5 text-muted-foreground" aria-description={`${PAYOFF_RATIO_WEAR_FORMULA}；神奇的 b ${hedgeWear.b ?? '—'}，磨损（L_磨损 ÷ L₀）${hedgeWear.wear}`}>(<span className={hedgeWear.negative ? 'text-[#F6465D]' : 'text-[#0ECB81]'}>{hedgeWear.wear}</span>)</span>}</span></dd>
          </div>
          <div data-testid="campaign-execution-wear" className={letteredCell('executionWear')} data-sort-highlight={litAttr('executionWear')}
            aria-description={`${EXECUTION_WEAR_FORMULA}。读数写总的，括号里是中途对冲的损益 + 最终对冲磨损（多空平仓价差、对冲委托/成交差、对冲数量差）。${EXECUTION_WEAR_RULE}`}>
            <dt className={metricName('executionWear')}>{CARD_METRIC_LABEL.executionWear}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span data-testid="campaign-execution-wear-value" className={`${CARD_METRIC_VALUE} ${signTone(rowExecutionWearR(row) == null ? null : sortBinValue('executionWear', rowExecutionWearR(row)!), 'text-foreground/80')}`}>{readings.executionWear}</span></dd>
          </div>
          {/* 【用户要求】「几何增长」与「几何期望」合并为几何期望，放在盈亏比后面：方法一（方法二/方法三） */}
          <div
            data-testid="campaign-geometric-expectancy"
            data-ruinous-sizing={ruinousSizing ? 'true' : undefined}
            aria-description={`${GEOMETRIC_GROWTH_METHOD_ONE}；${GEOMETRIC_GROWTH_METHOD_TWO}；${GEOMETRIC_GROWTH_METHOD_THREE}。${GEOMETRIC_GROWTH_RULE}${GEOMETRIC_GROWTH_MISSING_RULE}`
              + (ruinousSizing
                ? `另：本场真实下注比例 = ${riskFractionFormula} ≥ 100%，`
                  + '这一注押上了全部本金（标题行的「仓位击穿」）。它评判的是当时的仓位大小，不进上面这个公式，也与本场实际盈亏无关。'
                  + `注意卡片左侧的「预期回撤 ${initialExpectedMaxDrawdownPct.toFixed(2)}%」是价格层面的口径（主力入场到对冲边界的距离），与账户层面的下注比例不是同一个量。`
                : '')}
            className={letteredCell('geometricExpectancy')}
            data-sort-highlight={litAttr('geometricExpectancy')}
          >
            <dt className={metricName('geometricExpectancy')}>{CARD_METRIC_LABEL.geometricExpectancy}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-geometric-expectancy-value" className={`${CARD_METRIC_VALUE} ${geometricTone}`}>{readings.geometricExpectancy}</span>
            </dd>
          </div>
          <div
            data-testid="campaign-position-amplification"
            aria-description={positionAmplification == null
              ? '仓位放大 = 主方向总名义仓位 ÷ 主力开仓名义仓位：这场读不出主力开仓名义仓位，不计算'
              : `仓位放大 =（主方向总名义仓位 − 镜像止盈名义仓位）÷ 初始开仓名义仓位 = ${readings.positionAmplification}（各项都是名义仓位，单位 USDT；分母保留最初主力与镜像总敞口）`}
            className={letteredCell('positionAmplification')}
            data-sort-highlight={litAttr('positionAmplification')}
          >
            <dt className={metricName('positionAmplification')}>{CARD_METRIC_LABEL.positionAmplification}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-position-amplification-value" className={`${CARD_METRIC_VALUE} ${positionAmplification == null || sortBinValue('positionAmplification', positionAmplification) <= POSITION_AMPLIFICATION_UNIT ? 'text-muted-foreground/70' : 'text-foreground/85'}`}>
                {readings.positionAmplification}
              </span>
            </dd>
          </div>
          <div
            data-testid="campaign-add-efficiency"
            aria-description={addEfficiency == null || mainPriceEfficiency == null
              ? (rowAddCount(row) > 0
                ? '加仓效用 = 盈亏比 ÷ |首仓涨跌幅倍数|：这场首仓涨跌幅倍数显示为 0.00 或算不出（或算不出盈亏比），不计算'
                : '加仓效用：这场战役没有加仓，不计算')
                : `方法一（括号外）：加仓效用 = 盈亏比 ${payoffReading} ÷ |首仓涨跌幅倍数 ${formatMainPriceEfficiency(mainPriceEfficiency)}| = ${formatMainPriceEfficiency(addEfficiency)}。`
                  + `方法二（括号内）：神奇的 b（理论）${theoreticalB == null ? '—' : formatCampaignPayoffRatio(theoreticalB * 100)} ÷ |首仓涨跌幅倍数| = ${formatMainPriceEfficiency(computeAddEfficiency(theoreticalB, mainPriceEfficiency))}。`
                  + '这是两个模型读数的相对比例，1 表示两项等值，正负随 b，不直接衡量实际加仓盈利'}
            className={letteredCell('addEfficiency')}
            data-sort-highlight={litAttr('addEfficiency')}
          >
            <dt className={metricName('addEfficiency')}>{CARD_METRIC_LABEL.addEfficiency}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-add-efficiency-value" className={`${CARD_METRIC_VALUE} ${MAIN_PRICE_CHANGE_TONE[addEfficiency == null ? 'flat' : signedTone(rowPayoffRatio(row) ?? 0)]}`}>
                {readings.addEfficiency}
              </span>
            </dd>
          </div>
          <div
            data-testid="campaign-arithmetic-expectancy"
            aria-description={`Eᵢ = 50% × b − 50%（胜率统一取 50%）。方法一（括号外）b = 盈亏比；方法二（括号内）b = 神奇的 b（理论）${theoreticalB == null ? '—' : formatCampaignPayoffRatio(theoreticalB * 100)}`}
            className={letteredCell('arithmeticExpectancy')}
            data-sort-highlight={litAttr('arithmeticExpectancy')}
          >
            <dt className={metricName('arithmeticExpectancy')}>{CARD_METRIC_LABEL.arithmeticExpectancy}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span className={`${CARD_METRIC_VALUE} ${arithmeticTone}`}>{readings.arithmeticExpectancy}</span>
            </dd>
          </div>
          <div data-testid="campaign-unit-rise" className={letteredCell('unitRise')} data-sort-highlight={litAttr('unitRise')}
            aria-description={`${UNIT_RISE_FORMULA}。${UNIT_RISE_RULE}${UNIT_METRICS_MISSING_RULE}`}>
            <dt className={metricName('unitRise')}>{CARD_METRIC_LABEL.unitRise}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span data-testid="campaign-unit-rise-value" className={`${CARD_METRIC_VALUE} ${signTone(rowUnitRise(row), 'text-foreground/80')}`}>{readings.unitRise}</span></dd>
          </div>
          <div data-testid="campaign-unit-profit" className={letteredCell('unitProfit')} data-sort-highlight={litAttr('unitProfit')}
            aria-description={`${UNIT_PROFIT_FORMULA}。${UNIT_PROFIT_RULE}${UNIT_METRICS_MISSING_RULE}`}>
            <dt className={metricName('unitProfit')}>{CARD_METRIC_LABEL.unitProfit}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span data-testid="campaign-unit-profit-value" className={`${CARD_METRIC_VALUE} ${signTone(rowUnitProfit(row), 'text-foreground/80')}`}>{readings.unitProfit}</span></dd>
          </div>
          <div data-testid="campaign-position-profit" className={letteredCell('positionProfit')} data-sort-highlight={litAttr('positionProfit')}
            aria-description={`${POSITION_PROFIT_FORMULA}。${POSITION_PROFIT_RULE}${UNIT_METRICS_MISSING_RULE}`}>
            <dt className={metricName('positionProfit')}>{CARD_METRIC_LABEL.positionProfit}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}><span data-testid="campaign-position-profit-value" className={`${CARD_METRIC_VALUE} ${signTone(rowPositionProfit(row), 'text-foreground/80')}`}>{readings.positionProfit}</span></dd>
          </div>
          <div
            data-testid="campaign-main-price-change"
            aria-description={mainPriceChangePct == null
              ? '首仓涨跌幅：主力都还没平仓（没有平仓价），显示「—」'
              : '首仓涨跌幅：按主力方向计（空单价格跌了为正）。开仓价取主力最有利的一笔；主力平仓时有对冲锁住行情就按对冲的开仓价，否则按主力的平仓价。公式见排序栏「首仓涨跌幅」的说明'}
            className={letteredCell('mainPriceChange')}
            data-sort-highlight={litAttr('mainPriceChange')}
          >
            <dt className={metricName('mainPriceChange')}>{CARD_METRIC_LABEL.mainPriceChange}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-main-price-change-value" className={`${CARD_METRIC_VALUE} ${MAIN_PRICE_CHANGE_TONE[mainPriceChangePct == null ? 'flat' : signedTone(mainPriceChangePct)]}`}>
                {readings.mainPriceChange}
              </span>
            </dd>
          </div>
          <div
            data-testid="campaign-main-price-efficiency"
            aria-description={mainPriceEfficiency == null
              ? '首仓涨跌幅倍数 = 主力首仓涨跌幅 ÷ 预期回撤：主力未平仓或算不出预期回撤时不算'
              : `首仓涨跌幅倍数 = 主力首仓涨跌幅 ${formatLegPriceChangePct(mainPriceChangePct)} ÷ 预期回撤 ${initialExpectedMaxDrawdownPct.toFixed(2)}% = ${formatMainPriceEfficiency(mainPriceEfficiency)}：价格走出了几个「预期回撤」`}
            className={letteredCell('mainPriceEfficiency')}
            data-sort-highlight={litAttr('mainPriceEfficiency')}
          >
            <dt className={metricName('mainPriceEfficiency')}>{CARD_METRIC_LABEL.mainPriceEfficiency}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-main-price-efficiency-value" className={`${CARD_METRIC_VALUE} ${MAIN_PRICE_CHANGE_TONE[mainPriceEfficiency == null ? 'flat' : signedTone(mainPriceEfficiency)]}`}>
                {readings.mainPriceEfficiency}
              </span>
            </dd>
          </div>
          <div
            data-testid="campaign-unrealized-price-change"
            aria-description={unrealizedPriceChangePct == null
              ? '涨幅未兑现会在主力首仓涨跌幅与峰值涨幅都可计算时显示'
              : `涨幅未兑现 = 峰值涨幅 − 首仓涨跌幅 = ${readings.unrealizedPriceChangePct}`}
            className={letteredCell('unrealizedPriceChangePct')}
            data-sort-highlight={litAttr('unrealizedPriceChangePct')}
          >
            <dt className={metricName('unrealizedPriceChangePct')}>{CARD_METRIC_LABEL.unrealizedPriceChangePct}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span data-testid="campaign-unrealized-price-change-value" className={`${CARD_METRIC_VALUE} ${unrealizedPriceChangePct == null ? 'text-muted-foreground/70' : MAIN_PRICE_CHANGE_TONE[signedTone(-unrealizedPriceChangePct)]}`}>
                {readings.unrealizedPriceChangePct}
              </span>
            </dd>
          </div>
          <div
            data-testid="campaign-dynamic-max-drawdown"
            aria-description={!drawdownKnown(row.dynamicMaxDrawdownPct)
              ? `${CARD_METRIC_LABEL.dynamicMaxDrawdownPct}要等交易战役列表按需加载持仓期间的 K 线后显示（按它排序时自动加载）`
              : `动态最大回撤 = 持仓期间此前峰值到此后谷值的最大跌幅 = ${readings.dynamicMaxDrawdownPct}`}
            className={letteredCell('dynamicMaxDrawdownPct')}
            data-sort-highlight={litAttr('dynamicMaxDrawdownPct')}
          >
            <dt className={metricName('dynamicMaxDrawdownPct')}>{CARD_METRIC_LABEL.dynamicMaxDrawdownPct}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span className={`${CARD_METRIC_VALUE} ${drawdownTone(row.dynamicMaxDrawdownPct)}`}>{readings.dynamicMaxDrawdownPct}</span>
            </dd>
          </div>
          <div
            data-testid="campaign-static-max-drawdown"
            aria-description={!drawdownKnown(row.staticMaxDrawdownPct)
              ? `${CARD_METRIC_LABEL.staticMaxDrawdownPct}要等交易战役列表按需加载持仓期间的 K 线后显示（按它排序时自动加载）`
              : `静态最大回撤 = 持仓期间最不利价格离买入价的跌幅 ÷ 买入价 = ${readings.staticMaxDrawdownPct}`}
            className={letteredCell('staticMaxDrawdownPct')}
            data-sort-highlight={litAttr('staticMaxDrawdownPct')}
          >
            <dt className={metricName('staticMaxDrawdownPct')}>{CARD_METRIC_LABEL.staticMaxDrawdownPct}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span className={`${CARD_METRIC_VALUE} ${drawdownTone(row.staticMaxDrawdownPct)}`}>{readings.staticMaxDrawdownPct}</span>
            </dd>
          </div>
          <div className={letteredCell('mirrorTp')} data-testid="campaign-mirror-tp-status" data-sort-highlight={litAttr('mirrorTp')}>
            <dt className={metricName('mirrorTp')}>{CARD_METRIC_LABEL.mirrorTp}</dt>
            <dd className={CARD_METRIC_VALUE_ROW}>
              <span className={`${CARD_METRIC_TEXT_VALUE} ${mirrorTpStatus === MIRROR_TP_STATUS_LABEL.win ? TONE_UP : mirrorTpStatus === MIRROR_TP_STATUS_LABEL.loss ? TONE_DOWN : 'text-foreground/85'}`}>{mirrorTpStatus}</span>
            </dd>
          </div>
        </dl>
        {/* 【用户要求】删除按钮放在封面右下角、小一点：无边框的小图标，平时淡、悬停变红；回收站视图里仍是标题行的「恢复 / 彻底删除」 */}
        {isOwnCampaign && !binView && (
          <button
            type="button"
            disabled={busy}
            aria-description="删除战役"
            aria-label={`删除 ${campaign.title}`}
            data-testid="campaign-delete"
            onClick={(event) => onDelete(event, campaign)}
            className="absolute bottom-1.5 right-4 inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground/45 transition-colors hover:bg-[#F6465D]/10 hover:text-[#F6465D] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F6465D]/40 disabled:opacity-50"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>

      {detailsExpanded && (
        // 展开的详情只是一串「名称：值」，不按列排：画分隔线会与上方指标行的列线错开，所以只用间距分组。
        <dl
          data-testid="campaign-card-details"
          className={`flex flex-wrap items-center gap-x-6 gap-y-0.5 border-t border-border/50 bg-background/40 py-1 ${CAMPAIGN_COLUMNS_INSET}`}
        >
          <div className={CARD_DETAIL_ITEM}>
            <dt className={CARD_DETAIL_LABEL}>战役时间：</dt>
            <dd className={`${CARD_DETAIL_VALUE} text-foreground/80`}>
              {fmtTime(campaign.opened_at)} → {fmtTime(campaign.closed_at)}
            </dd>
          </div>
          <div className={CARD_DETAIL_ITEM}>
            <dt className={CARD_DETAIL_LABEL}>结构与时长：</dt>
            <dd className={`${CARD_DETAIL_VALUE} text-foreground/80`}>
              {legs.length} legs · {durationLabel(campaign.opened_at, campaign.closed_at)}
            </dd>
          </div>
          <div className={CARD_DETAIL_ITEM}>
            <dt className={CARD_DETAIL_LABEL}>已实现 P&amp;L：</dt>
            <dd className={`${CARD_DETAIL_VALUE} ${realizedPnlTone}`}>
              {realizedPnl == null ? '—' : realizedPnl.toFixed(2)}
            </dd>
          </div>
          <div className="flex min-h-7 min-w-0 items-center gap-1.5">
            <dt className={`inline-flex items-center gap-1 ${CARD_DETAIL_LABEL}`}>
              <Layers className="h-3 w-3" />
              Legs：
            </dt>
            <dd className="flex min-h-5 flex-wrap items-center gap-1">
              {legs.length === 0 ? (
                <span className="text-[10px] text-muted-foreground">暂无 legs</span>
              ) : (
                legs.map((leg: TradeJournal) => (
                  <span
                    key={leg.id}
                    aria-description={leg.leg_role ? LEG_ROLE_LABELS[leg.leg_role] : '未归类'}
                    className={`rounded px-1.5 py-0.5 text-[9px] ${leg.leg_role ? LEG_CHIP_CLASS[leg.leg_role] : 'bg-muted text-muted-foreground'}`}
                  >
                    {leg.leg_role ? LEG_ABBR[leg.leg_role] : '?'}
                  </span>
                ))
              )}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
});

export default function JournalCampaignsPage() {
  const nav = useNavigate();
  const location = useLocation();
  const initialSortChain = useMemo(() => parseCampaignSortChain(location.search), [location.search]);
  /** 回收站视图（?bin=1）：同一个页面、同一套一切，只是列表缓存换成回收站那一份（见 useCampaignList 的作用域）。 */
  const section = campaignSection(location.search), comparing = section !== 'personal';
  const comparisonParams = new URLSearchParams(location.search);
  const instantMode = section === 'instant' && comparisonParams.get('instantMode') === 'sim' ? 'sim' : 'live';
  const [comparisonStatsOpen, setComparisonStatsOpen] = useState(false);
  useEffect(() => setComparisonStatsOpen(false), [section]);
  const binView = parseCampaignBinParam(location.search);
  const sectionLabel = campaignSectionLabel(section);
  const binTitle = sectionLabel + '回收站';
  const { user, profile } = useAuth();
  // 只认 id：auth 每次刷新 token 都会换一个 user 对象，不能让它牵动取数与回调。
  const userId = user?.id;
  const campaignAccountName = useMemo(
    () => resolveCampaignAccountName({
      displayName: profile?.display_name,
      email: user?.email,
      userId: user?.id,
    }),
    [profile?.display_name, user?.email, user?.id],
  );
  const { balance, positionsMap, priceMap, getEffectiveTime, tradeHistory, ordersMap, filledOrders } = useTradingContext();
  const currentAccountEquity = useMemo(
    () => computeCurrentAccountEquity(balance, positionsMap, priceMap),
    [balance, positionsMap, priceMap],
  );
  const personalList = useCampaignList(comparing ? undefined : userId, { tradeHistory, ordersMap, filledOrders, positionsMap }, binView ? 'deleted' : 'active');
  const comparisonList = useQualityCampaignList(userId, section, binView, instantMode);
  const {
    rows: sourceRows, setRows, complete: campaignRowsComplete, refreshing, loaded, total, cached: campaignRowsCached,
    error: campaignLoadError, failedCount, retry: retryCampaignLoad, beginMutation,
  } = comparing ? comparisonList : personalList;
  const sellFilter = comparisonParams.get('sell') ?? '', detectorFilter = comparisonParams.get('detector') ?? '', categoryFilter = comparing ? comparisonParams.get('category') ?? '' : '';
  const baseRows = useMemo(() => !comparing ? sourceRows : sourceRows.filter(row => (!sellFilter || row.campaign.comparison?.sellKey === sellFilter) && (!detectorFilter || row.campaign.comparison?.detectors.some(d => d.id === detectorFilter))), [sourceRows, comparing, sellFilter, detectorFilter]);
  // 探测信号类别：统计表看全部类别，卡片列表按选中的类别再筛
  const rows = useMemo(() => !categoryFilter ? baseRows : baseRows.filter(row => (row.campaign.comparison?.category ?? '未分类') === categoryFilter), [baseRows, categoryFilter]);
  const comparisonCategories = useMemo(() => [...new Set(baseRows.map(row => row.campaign.comparison?.category ?? '未分类'))].sort(), [baseRows]);
  const comparisonPlans = useMemo(() => [...new Map(sourceRows.filter(row => row.campaign.comparison).map(row => [row.campaign.comparison!.sellKey, row.campaign.comparison!.sellLabel])).entries()], [sourceRows]);
  const comparisonDetectors = useMemo(() => [...new Map(sourceRows.flatMap(row => row.campaign.comparison?.detectors.map(d => [d.id, d.label] as const) ?? [])).entries()], [sourceRows]);
  const changeComparisonFilter = (key: string, value: string) => { const params = new URLSearchParams(location.search); params.set(key, value); nav({ pathname: location.pathname, search: params.toString() }); };
  const changeInstantMode = (mode: InstantCampaignMode) => {
    const params = new URLSearchParams(location.search);
    params.set('instantMode', mode);
    for (const key of ['sell', 'detector', 'category']) params.delete(key);
    nav({ pathname: location.pathname, search: params.toString() });
  };

  const loading = !campaignRowsComplete && !campaignLoadError && rows.length === 0;
  const accountRecoveryPending=comparing&&sourceRows.length===0&&(!campaignRowsComplete||!!campaignLoadError);
  const campaignLoadProgress = { loaded, total };
  const [busyCampaignId, setBusyCampaignIdState] = useState<string | null>(null);
  // 回调只从 ref 读「正在忙的那一场」：不把它列进依赖，点一次自评不会换掉 237 张卡片的回调引用
  const busyCampaignIdRef = useRef<string | null>(null);
  const setBusyCampaignId = useCallback((id: string | null) => {
    busyCampaignIdRef.current = id;
    setBusyCampaignIdState(id);
  }, []);
  /** 排序链（第一级就是原来的 mode / direction）；只有一级时一切与原来的单级排序相同。 */
  const [sortChain, setSortChain] = useState<CampaignSortChain>(initialSortChain);
  /** 第一级：决定哪些战役进列表、空列表提示按它说。 */
  const primarySort = sortChain[0];
  /** 卡片按引用 memo：链不变，数组引用就不变。 */
  const sortHighlight = useMemo(() => sortChain.map(level => level.mode), [sortChain]);
  // 【用户要求】不常用的指标折起来（campaignMinorMetrics）：排序行末尾很淡的「›」展开。
  // 封面格只跟这个开关走（切换排序时封面列宽不变）；排序行里正在用的那一项照常显示，看得到当前按什么排
  const [showMinorMetrics, toggleMinorMetrics] = useShowMinorMetrics();
  const hiddenMinorMetrics = useMemo<ReadonlySet<string>>(() => new Set(showMinorMetrics ? [] : MINOR_METRIC_KEYS), [showMinorMetrics]);
  const hiddenMinorSortModes = useMemo<ReadonlySet<string>>(
    () => new Set([...hiddenMinorMetrics].filter(key => !sortHighlight.includes(key as CampaignSortMode))),
    [hiddenMinorMetrics, sortHighlight],
  );
  // 默认全选：进页面先看全部战役，要比较某一段日子再自己框。
  const [operationRange, setOperationRange] = useState<CampaignOperationRange>(
    () => parseCampaignRangeParams(location.search),
  );
  const [formulaPopover, setFormulaPopover] = useState<CampaignFormulaPopover | null>(null);
  /** 分布交叉表默认只显百分比；用户点某格后，原位临时切换为对应场数。 */
  const [revealedSortCountCell, setRevealedSortCountCell] = useState<string | null>(null);
  useEffect(() => {
    if (formulaPopover !== 'sortChain') setRevealedSortCountCell(null);
  }, [formulaPopover]);
  const initialChartState = useMemo(
    () => parseCampaignChartParams(location.search),
    // 只取首帧快照：后续 URL 变化由下方 effect 同步，避免每次 search 变动都重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [metricChartOpen, setMetricChartOpen] = useState(initialChartState.open);
  const [metricChartKey, setMetricChartKey] = useState<CampaignMetricChartKey>(initialChartState.key);
  const [summaryExportPending, setSummaryExportPending] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const metricChartPanelRef = useRef<HTMLDivElement | null>(null);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [personalDeletedLoading, setDeletedLoading] = useState(false);
  const [personalDeletedCampaigns, setDeletedCampaigns] = useState<TradeCampaign[]>([]);
  const deletedCampaigns = comparing ? (comparisonList.deletedCampaigns ?? []) : personalDeletedCampaigns.filter(campaign => campaign.user_id === userId);
  const deletedLoading = comparing ? !campaignRowsComplete && !campaignLoadError : personalDeletedLoading;
  const [deletedBusyId, setDeletedBusyId] = useState<string | null>(null);
  useEffect(() => setDeletedOpen(false), [section, userId]);
  const [expandedCampaignIds, setExpandedCampaignIds] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  // 每个账号、板块和回收站独立选择。未手动选择时始终全选，异步加载的新行也自动纳入。
  const selectionScope = JSON.stringify([userId, section, binView, instantMode]);
  const [campaignSelections, setCampaignSelections] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map());
  const selectedCampaignIds = useMemo<ReadonlySet<string>>(() => campaignSelections.get(selectionScope)
    ?? new Set(sourceRows.map(row => row.campaign.id)), [campaignSelections, selectionScope, sourceRows]);
  const selectionContext = useRef({ scope: selectionScope, ids: selectedCampaignIds });
  selectionContext.current = { scope: selectionScope, ids: selectedCampaignIds };
  const setSelectedCampaignIds = useCallback((next: ReadonlySet<string> | ((current: ReadonlySet<string>) => ReadonlySet<string>)) => {
    const { scope, ids } = selectionContext.current;
    setCampaignSelections(previous => new Map(previous).set(scope,
      typeof next === 'function' ? next(previous.get(scope) ?? ids) : next));
  }, []);
  const restoreAllCampaigns = useCallback(() => {
    const { scope } = selectionContext.current;
    setCampaignSelections(previous => { const next = new Map(previous); next.delete(scope); return next; });
  }, []);
  const [selectFirstCount, setSelectFirstCount] = useState('10');
  const [exportTargets, setExportTargets] = useState<CampaignExportTarget[] | null>(null);
  const toggleExportSelection = useCallback((id: string) => setSelectedCampaignIds(current => toggleCampaignSelection(current, id)), []);
  useEffect(() => {
    setSelectionMode(false); setExportTargets(null); setActionsOpen(false); setSummaryExportPending(false);
  }, [userId, section, binView, instantMode]);
  const batchToggleRef = useRef<HTMLButtonElement | null>(null);
  const selectionBarRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  /** 退出选择模式后要聚焦的元素（在列表按退出后的状态重渲染之后取）。 */
  const exitFocusRef = useRef<(() => HTMLElement | null | undefined) | null>(null);
  /**
   * 退出选择模式（Esc、底部浮条上的「退出选择」）。焦点原先在选择条或浮条里时，它们随即卸载，焦点会掉到 <body>：
   * 改交给「批量下载」开关；焦点原先在卡片勾选框上时，交给同一张卡片的「展开详情」，键盘位置不跳走。
   * preventScroll：从很下面的浮条退出时，焦点回到页顶的开关不该把页面拽回去。
   */
  const exitSelectionMode = useCallback(() => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const fromToolbar = Boolean(active && (selectionBarRef.current?.contains(active) || dockRef.current?.contains(active)));
    const card = !fromToolbar && active?.matches('[data-testid="campaign-select-checkbox"]')
      ? active.closest('[data-testid="campaign-card"]')
      : null;
    exitFocusRef.current = fromToolbar
      ? () => batchToggleRef.current
      : card
        ? () => card.querySelector<HTMLElement>('[data-testid="campaign-details-toggle"]')
        : null;
    setSelectionMode(false);
  }, []);
  useEffect(() => {
    if (selectionMode) return;
    const pick = exitFocusRef.current;
    exitFocusRef.current = null;
    const target = pick?.();
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [selectionMode]);
  // 选择模式下按 Esc 退出（已选保留）；弹窗、浮层或正在打字的输入框自己要用 Esc 时不抢。
  // 勾选框、单选框不算「打字」：刚勾完一张卡片焦点就停在勾选框上，这时 Esc 也要能退出。
  useEffect(() => {
    if (!selectionMode || exportTargets) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable) return;
      if (target?.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [role="dialog"], [data-radix-popper-content-wrapper]')) return;
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return;
      exitSelectionMode();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectionMode, exportTargets, exitSelectionMode]);
  const barExportButtonRef = useRef<HTMLButtonElement | null>(null);
  const dockExportButtonRef = useRef<HTMLButtonElement | null>(null);
  /** 打开批量下载弹窗的是哪一个「下载选中」（选择条上的 / 底部浮条上的）：关弹窗后焦点还给它。 */
  const exportOpenerRef = useRef<'bar' | 'dock'>('bar');
  /** 这次关弹窗时整批都已下载、退出了选择模式：焦点交给「批量下载」开关。 */
  const exportFinishedRef = useRef(false);
  const handleExportDialogClose = useCallback(({ allDownloaded }: { allDownloaded: boolean }) => {
    exportFinishedRef.current = allDownloaded;
    setExportTargets(null);
    // 整批都已下载：任务完成，退回普通浏览（已选保留，再次进入可以接着用）；还有失败或没下载的就留在选择模式。
    if (allDownloaded) setSelectionMode(false);
  }, []);
  /**
   * 弹窗卸载后（Radix 的 onCloseAutoFocus，此时列表已按关窗后的状态重渲染）把键盘焦点还回来：
   * 整批下载完、退出了选择模式 → 「批量下载」开关；否则 → 打开它的那个「下载选中」，浮条收起了就退到选择条上的那个。
   * preventScroll：从底部浮条打开时页面可能翻在很下面，焦点回到页顶的开关不该把页面拽回去。
   */
  const returnFocusAfterExport = useCallback(() => {
    const order = exportFinishedRef.current
      ? [batchToggleRef, barExportButtonRef]
      : exportOpenerRef.current === 'dock'
        ? [dockExportButtonRef, barExportButtonRef, batchToggleRef]
        : [barExportButtonRef, dockExportButtonRef, batchToggleRef];
    order.map(ref => ref.current).find(node => node?.isConnected && !node.disabled)?.focus({ preventScroll: true });
  }, []);
  /** 窄屏：选择条不进吸顶区（见 renderBatchSelectionBar）。 */
  const narrowViewport = useIsMobile();
  const stickyControlsRef = useRef<HTMLDivElement | null>(null);
  const [stickyControlsHeight, setStickyControlsHeight] = useState(0);
  useEffect(() => {
    const node = stickyControlsRef.current;
    if (!node) {
      setStickyControlsHeight(0);
      return;
    }
    const update = () => setStickyControlsHeight(Math.round(node.getBoundingClientRect().height));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // 宽屏上选择条在吸顶区里，吸顶区只在列表上半段（统计与散点图那一节）吸顶；往下翻卡片时它会滚出视野。
  // 窄屏上它本来就跟着页面滚。滚出视野后在屏幕底部浮出一条精简的「已选 N 场 · 下载选中」，勾到哪都能直接下载，不必翻回顶部。
  const [selectionBarInView, setSelectionBarInView] = useState(true);
  useEffect(() => {
    const node = selectionBarRef.current;
    if (!selectionMode || !node || typeof IntersectionObserver === 'undefined') {
      setSelectionBarInView(true);
      return;
    }
    // 顶部让出吸顶页眉的 57px（窄屏上再让出吸顶的统计与排序区：选择条滚到它底下也算看不见）。
    // 选择条要几乎整条露着才算「在视野里」：只看是否相交（露 1px 也算）时，窄屏上它滑到吸顶区底下的那一段，
    // 「下载选中」已被盖掉一截、浮条却还没出来；这里只要被盖住一点，浮条就接手。
    const top = 57 + (narrowViewport ? stickyControlsHeight : 0);
    const observer = new IntersectionObserver(
      ([entry]) => setSelectionBarInView(entry.isIntersecting && entry.intersectionRatio >= 0.99),
      { rootMargin: `-${top}px 0px 0px 0px`, threshold: [0, 0.99, 1] },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [selectionMode, narrowViewport, stickyControlsHeight]);
  const handleExportDialogLoadError = useCallback((error: Error) => {
    setExportTargets(null);
    toast.error('批量下载没能打开，请刷新页面后重试', { description: error.message });
  }, []);
  const [bulkCloseOpen, setBulkCloseOpen] = useState(false);
  const [bulkClosing, setBulkClosing] = useState(false);
  const [includeUnsettled, setIncludeUnsettled] = useState(false);
  // 失败常驻在对话框里，不是右上角停两秒半的 toast。
  // 一次批量操作失败时用户的视线正落在对话框上——把原因摆在他正在看的地方，
  // 而且是**每一场**的原因，不是只报第一条。
  const [bulkFailures, setBulkFailures] = useState<string[]>([]);
  const [bulkWarnings, setBulkWarnings] = useState<string[]>([]);

  useEffect(() => {
    const next = parseCampaignSortChain(location.search);
    setSortChain(current => (sortChainKey(current) === sortChainKey(next) ? current : next));
    const nextRange = parseCampaignRangeParams(location.search);
    setOperationRange(current => (
      current.from === nextRange.from && current.to === nextRange.to ? current : nextRange
    ));
    // 浏览器前进 / 后退（含详情页返回）时，让散点图跟随 URL 恢复。
    const nextChart = parseCampaignChartParams(location.search);
    setMetricChartOpen(nextChart.open);
    if (nextChart.open) setMetricChartKey(nextChart.key);
    const params = new URLSearchParams(location.search);
    if (!params.has('scope')) return;
    params.delete('scope');
    const search = params.toString();
    nav({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  }, [location.pathname, location.search, nav]);


  useEffect(() => {
    if (!userId || comparing) return;
    let cancelled = false;
    listDeletedCampaigns(userId)
      .then(campaigns => {
        if (!cancelled) setDeletedCampaigns(campaigns);
      })
      .catch(() => {
        if (!cancelled) setDeletedCampaigns([]);
      });
    return () => { cancelled = true; };
  }, [userId, comparing]);

  const listScrollRestoreCancelled = useRef(false);
  useLayoutEffect(() => {
    listScrollRestoreCancelled.current = false;
    const cancel = () => {
      if (listScrollRestoreCancelled.current) return;
      listScrollRestoreCancelled.current = true;
      try { sessionStorage.removeItem(`${CAMPAIGN_LIST_SCROLL_KEY_PREFIX}${userId}:${location.key}`); } catch { /* Optional view state. */ }
    };
    const onKey = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) cancel();
    };
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('wheel', cancel);
      window.removeEventListener('touchstart', cancel);
      window.removeEventListener('keydown', onKey);
    };
  }, [location.key, userId]);

  useLayoutEffect(() => {
    if (!campaignRowsComplete || listScrollRestoreCancelled.current) return;
    const storageKey = `${CAMPAIGN_LIST_SCROLL_KEY_PREFIX}${userId}:${location.key}`;
    let raw: string | null;
    try { raw = sessionStorage.getItem(storageKey); } catch { return; }
    if (raw == null) return;
    const savedScroll = Number(raw);
    if (!Number.isFinite(savedScroll) || savedScroll < 0) return;
    // Cached points render immediately; restore before paint and again after chart measurement.
    // Consume only after restoration so StrictMode's setup/cleanup replay cannot discard it.
    window.scrollTo({ top: savedScroll, behavior: 'auto' });
    const frame = window.requestAnimationFrame(() => {
      if (!listScrollRestoreCancelled.current) window.scrollTo({ top: savedScroll, behavior: 'auto' });
      try { sessionStorage.removeItem(storageKey); } catch { /* Optional view state. */ }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [campaignRowsComplete, location.key, userId]);

  /**
   * 所选操作时间段内的战役。卡片、散点图读它，统计再取其中已选样本，**只有**批量操作读原始 rows——
   * 一次「结束全部进行中战役」若被日期筛选悄悄漏掉几场，那是会写进库的错。
   *
   * 全选时返回同一个数组引用，不产生新对象：默认路径下所有下游 memo 一次都不会白算。
   */
  const scopedRowsRef = useRef<CampaignCardData[]>([]);
  const scopedRows = useMemo(() => {
    if (isAllRange(operationRange)) return rows;
    const next = rows.filter(row => isWithinOperationRange(
      rowOperationTime(row),
      operationRange,
    ));
    // 时间段外的行变了（rows 换了数组）而段内的行一个没变：沿用上一个数组，下游的统计、排序、散点序列都不白算。
    const previous = scopedRowsRef.current;
    if (next.length === previous.length && next.every((row, index) => row === previous[index])) return previous;
    scopedRowsRef.current = next;
    return next;
  }, [rows, operationRange]);
  const unrealizedMetricNeeded = sortChain.some(level => ['unrealizedPriceChangePct', 'peakPriceChange', 'dynamicMaxDrawdownPct', 'staticMaxDrawdownPct'].includes(level.mode))
    || summaryExportPending
    || (metricChartOpen && ['unrealizedPriceChangePct', 'unrealizedPriceChangePctDistribution', 'peakPriceChange', 'dynamicMaxDrawdownPct', 'staticMaxDrawdownPct'].includes(metricChartKey));
  const pricePaths = useCampaignPricePaths(scopedRows, userId ?? '', unrealizedMetricNeeded && campaignRowsComplete, campaignRowsComplete);
  const peakPriceChangeByCampaign = pricePaths.peaks;
  const dynamicDrawdownByCampaign = pricePaths.drawdowns;
  const staticDrawdownByCampaign = pricePaths.staticDrawdowns;
  const unrealizedMetricLoading = pricePaths.loading;
  const unrealizedMetricProgress = pricePaths;
  const [excludeOfflineOrManual, setExcludeOfflineOrManual] = useState(false);
  // 统计与导出取当前板块 × 筛选 × 时间段 × 已选样本。卡片和散点保留全范围，取消勾选后仍可重新选择。
  const statisticsRows = useMemo(() => {
    const selected = scopedRows.filter(row => selectedCampaignIds.has(row.campaign.id));
    return selected.length === scopedRows.length ? scopedRows : selected;
  }, [scopedRows, selectedCampaignIds]);
  const cleanStatisticsRows = useMemo(() => (
    excludeOfflineOrManual
      ? statisticsRows.filter(row => !classifyInstantCampaignExit(row.campaign, row.tradeRecords).isOfflineLateOrManual)
      : statisticsRows
  ), [statisticsRows, excludeOfflineOrManual]);
  const excludedOfflineOrManualCount = statisticsRows.length - cleanStatisticsRows.length;
  const monitoringCategoryRows = useMemo(() => baseRows.filter(row => selectedCampaignIds.has(row.campaign.id)
    && (isAllRange(operationRange) || isWithinOperationRange(rowOperationTime(row), operationRange))
    && (!excludeOfflineOrManual || !classifyInstantCampaignExit(row.campaign, row.tradeRecords).isOfflineLateOrManual)),
  [baseRows, selectedCampaignIds, operationRange, excludeOfflineOrManual]);
  const comparisonReturns = useMemo(() => {
    const closed = cleanStatisticsRows.filter(row => isResolvedCampaign(row.campaign));
    const values = closed.flatMap(({ campaign }) => {
      // Instant return % uses opening margin. A live net amount in USDT cannot be pooled into this average.
      const pct = campaign.comparison?.section === 'instant'
        ? campaign.comparison.holdingMetrics?.returnPct : campaign.final_realized_pnl;
      return pct != null && Number.isFinite(pct) ? [pct] : [];
    });
    const pnls = closed.flatMap(({ campaign }) => campaign.final_realized_pnl == null || isMirrorStaticBreakevenCampaign(campaign) ? [] : [campaign.final_realized_pnl]);
    return { closed: closed.length, total: cleanStatisticsRows.length, rateSamples: values.length,
      wins: pnls.filter(v => v > 0).length, losses: pnls.filter(v => v < 0).length,
      mean: values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null, worst: values.length ? Math.min(...values) : null };
  }, [cleanStatisticsRows]);
  /** 因为没有客观操作时间而被时间段挡在外面的场数——不声不响地少几场是不能接受的。 */
  const undatedExcludedCount = useMemo(() => {
    if (isAllRange(operationRange)) return 0;
    return rows.filter(row => rowOperationTime(row) == null).length;
  }, [rows, operationRange]);

  const activeCount = useMemo(
    () => rows.filter((row: CampaignCardData) => row.campaign.status === 'active').length,
    [rows],
  );

  /**
   * 「如果现在把进行中的战役全部结束，会发生什么」——确认框读它，写库也读它。
   * 只收自己的战役：别人分享过来的行同样会显示在列表里，但不该被这里写掉。
   */
  const bulkClosePlan = useMemo(() => {
    const candidates = rows
      .filter(row => row.campaign.status === 'active' && row.campaign.user_id === user?.id)
      .map(row => ({ campaign: row.campaign, legs: row.legs, settlement: row.settlement }));
    // 兜底时钟：模拟时间尚未启动过时是 0，直接拿去当时间戳会盖出 1970 年。
    const clock = getEffectiveTime();
    return planBulkCampaignClose(candidates, clock > 0 ? clock : Date.now());
  }, [rows, user?.id, getEffectiveTime]);

  const settledPlan = useMemo(
    () => bulkClosePlan.filter(item => item.verdict.kind === 'settled'),
    [bulkClosePlan],
  );
  const unsettledPlan = useMemo(
    () => bulkClosePlan.filter(item => item.verdict.kind === 'unsettled'),
    [bulkClosePlan],
  );
  const bulkCloseTargets = includeUnsettled ? bulkClosePlan : settledPlan;

  // 卡片按引用 memo：回调不依赖 rows / 正在忙的那一场（都走函数式更新与 ref），整个会话里引用不换。
  /** 改自评时冻结的「改之前的分」（排序口径）：见下方 sortBasisRows 的说明。 */
  // 冻结表带着记下时的排序链：链一变就整张作废（不靠事后清空，点排序那一帧就按新分排，不闪旧顺序）
  const [frozenImportance, setFrozenImportance] = useState<FrozenImportance>(() => frozenImportanceMemory);
  const sortChainKeyRef = useRef('');
  sortChainKeyRef.current = sortChainKey(sortChain);
  const handleImportanceChange = useCallback(async (
    event: MouseEvent<HTMLButtonElement>,
    campaign: TradeCampaign,
    weight: number,
  ) => {
    event.stopPropagation();
    if (!userId || campaign.user_id !== userId || busyCampaignIdRef.current === campaign.id) return;

    const previousWeight = importanceValue(campaign);
    const nextWeight = previousWeight === weight ? 0 : weight;
    // 记下改之前的分：列表按它排、不跳位，直到用户点排序（见 frozenImportance）
    setFrozenImportance(prev => {
      const chainKey = sortChainKeyRef.current;
      const map = prev.chainKey === chainKey ? prev.map : new Map<string, number>();
      return map.has(campaign.id) ? prev : { chainKey, map: new Map(map).set(campaign.id, previousWeight) };
    });
    const setWeight = (value: number) => setRows(prev => prev.map(row => (
      row.campaign.id === campaign.id
        ? { ...row, campaign: { ...row.campaign, importance_weight: value } }
        : row
    )));
    const finishMutation = beginMutation();
    setBusyCampaignId(campaign.id);
    setWeight(nextWeight);

    try {
      // 等后台正在跑的那一场自愈落地再写（见 waitForCampaignListHeal，最多等 2 s）；乐观更新已经画上了
      await waitForCampaignListHeal();
      await updateCampaignImportance(campaign.id, nextWeight);
      toast.success(nextWeight > 0 ? `自评已设为 ${nextWeight} ${selfRatingLabel(nextWeight)}` : '已清除自评');
    } catch (error) {
      // 只把这一场的评分退回去，不整表回滚：期间别的行可能已经被后台核对更新过
      setWeight(previousWeight);
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyCampaignId(null);
      finishMutation();
    }
  }, [userId, beginMutation, setRows, setBusyCampaignId]);

  const performanceSamples = useMemo(
    () => statisticsRows.map(row => ({
      campaign: row.campaign,
      payoffRatio: rowPayoffRatio(row),
    })),
    [statisticsRows],
  );
  const performance = useMemo(
    () => summarizeCampaignPerformance(performanceSamples),
    [performanceSamples],
  );
  const asymmetricRisk = useMemo(
    () => summarizeAsymmetricRiskMetrics(performanceSamples),
    [performanceSamples],
  );
  /**
   * 【用户要求】统计概览的几何期望基于新的数据和逻辑：与封面同一个单场几何期望（三种算法），
   * 对这批已结束的战役逐场连乘、取几何平均——平均每场把本金乘上几倍。取样与「有效战役」同一批（已结束）。
   */
  const geometricSummary = useMemo(() => {
    const resolved = statisticsRows.filter(row => isResolvedCampaign(row.campaign));
    return {
      one: summarizeGeometricExpectancy(resolved.map(row => rowGeometricGrowth(row))),
      two: summarizeGeometricExpectancy(resolved.map(row => rowGeometricGrowthMagic(row))),
      three: summarizeGeometricExpectancy(resolved.map(row => rowGeometricGrowthTheoretical(row))),
    };
  }, [statisticsRows]);
  /**
   * 【用户要求】统计概览的 L_磨损（与盈亏比同一单位 R）：当前列表里已结束战役的 L_磨损加总（总磨损），括号里两部分相加——
   * 中途对冲的损益 + 最终对冲磨损；概览突出每场均值，浮层保留累计值与样本数。
   */
  const executionWearSummary = useMemo(() => {
    let count = 0, total = 0, hedge = 0, other = 0;
    for (const row of statisticsRows) {
      if (!isResolvedCampaign(row.campaign)) continue;
      const wear = rowExecutionWear(row);
      if (wear.total == null) continue;
      count += 1;
      total += wear.total;
      hedge += wear.hedge ?? 0;
      other += wear.other ?? 0;
    }
    return count === 0 ? null : { count, total, hedge, other, mean: total / count };
  }, [statisticsRows]);
  // 镜像止盈达成统计（战役维度，全表口径）。
  const mirrorTp = useMemo(
    () => summarizeMirrorTp(statisticsRows.map(row => ({
      achieved: campaignAchievedMirrorTp(row.legs, row.tradeRecords),
      payoffRatio: rowPayoffRatio(row),
      realizedPnl: row.campaign.final_realized_pnl ?? null,
    }))),
    [statisticsRows],
  );
  const mirrorTpRateLabel = mirrorTp.achievedRatePct == null ? '—' : `${mirrorTp.achievedRatePct.toFixed(0)}%`;
  const mirrorTpNotAchievedRateLabel = mirrorTp.notAchievedRatePct == null ? '—' : `${mirrorTp.notAchievedRatePct.toFixed(0)}%`;
  const mirrorTpWinRateLabel = mirrorTp.achievedWinRatePct == null ? '—' : `${mirrorTp.achievedWinRatePct.toFixed(0)}%`;
  /**
   * 两个期望按每场自己的神奇的 b算，但行对象随列表整体重建——
   * 重算出的两个数与上次相同的行沿用上一个对象（整表都没变就沿用同一个数组）：
   * 卡片与散点图的 memo 按引用判，一场成交变化只重画那一张卡片、一次散点图。
   */
  const metricRowsRef = useRef<{ byRow: Map<CampaignCardData, CampaignMetricData>; rows: CampaignMetricData[] }>({
    byRow: new Map(), rows: [],
  });
  const metricRows = useMemo<CampaignMetricData[]>(() => {
    const previous = metricRowsRef.current;
    const byRow = new Map<CampaignCardData, CampaignMetricData>();
    const rows = scopedRows.map(row => {
      const next: CampaignMetricData = {
        ...row,
        peakPriceChangePct: peakPriceChangeByCampaign.get(row.campaign.id) ?? null,
        dynamicMaxDrawdownPct: dynamicDrawdownByCampaign.get(row.campaign.id) ?? null,
        staticMaxDrawdownPct: staticDrawdownByCampaign.get(row.campaign.id) ?? null,
        // 单场算术期望的胜率统一取 50%（与详情页同一个函数），不随账户实时胜率变动
        ...computeCampaignExpectanciesFromMagicB(rowPayoffRatio(row)),
      };
      const before = previous.byRow.get(row);
      const kept = before
        && Object.is(before.arithmeticExpectancy, next.arithmeticExpectancy)
        && Object.is(before.geometricExpectancy, next.geometricExpectancy)
        && Object.is(before.peakPriceChangePct, next.peakPriceChangePct)
        && Object.is(before.dynamicMaxDrawdownPct, next.dynamicMaxDrawdownPct)
        && Object.is(before.staticMaxDrawdownPct, next.staticMaxDrawdownPct)
        ? before
        : next;
      byRow.set(row, kept);
      return kept;
    });
    const unchanged = rows.length === previous.rows.length && rows.every((row, index) => row === previous.rows[index]);
    metricRowsRef.current = { byRow, rows: unchanged ? previous.rows : rows };
    return metricRowsRef.current.rows;
  }, [dynamicDrawdownByCampaign, staticDrawdownByCampaign, peakPriceChangeByCampaign, scopedRows]);
  // 【用户要求】指标表补每个字母的本机范围：所选时间段内的战役（含算过的峰值涨幅 / 动态最大回撤），回收站不算
  const metricLetterRanges = useMemo(
    () => letterRanges(
      metricRows.filter(row => !row.campaign.deleted_at).map(campaignLetterValues),
      CAMPAIGN_METRIC_LETTERS.filter(m => m.source === 'campaign').map(m => m.letter),
    ),
    [metricRows],
  );
  const unrealizedReadableCount = useMemo(
    () => metricRows.filter(row => rowUnrealizedPriceChangePct(row) != null).length,
    [metricRows],
  );
  const unrealizedMissingFinalCount = useMemo(
    () => scopedRows.filter(row => row.mainPriceChangePct == null || !Number.isFinite(row.mainPriceChangePct)).length,
    [scopedRows],
  );
  /**
   * 账户权益随行情每个 tick 变，但只有没记开仓权益快照的场次才拿它兜底。
   * 解析出的三个数与上次相同就沿用上一个行对象（整表都没变就沿用同一个数组）：
   * 卡片按引用 memo，行情 tick 一张都不重画。
   */
  const displayRowsRef = useRef<{ byRow: Map<CampaignMetricData, CampaignDisplayData>; rows: CampaignDisplayData[] }>({
    byRow: new Map(), rows: [],
  });
  const displayRows = useMemo<CampaignDisplayData[]>(() => {
    const previous = displayRowsRef.current;
    const byRow = new Map<CampaignMetricData, CampaignDisplayData>();
    const rows = metricRows.map(row => {
      const initialRisk = resolveCampaignInitialRiskFraction(
        row.initialExpectedMaxLoss,
        row.legs,
        row.campaign.user_id === userId ? currentAccountEquity : null,
      );
      const display: CampaignDisplayData = {
        ...row,
        initialRiskFraction: initialRisk?.drawdownFraction ?? null,
        initialRiskSource: initialRisk?.source ?? null,
        riskAccountEquity: initialRisk?.accountEquityAtMainOpen ?? null,
      };
      const before = previous.byRow.get(row);
      const kept = before
        && Object.is(before.initialRiskFraction, display.initialRiskFraction)
        && before.initialRiskSource === display.initialRiskSource
        && Object.is(before.riskAccountEquity, display.riskAccountEquity)
        ? before
        : display;
      byRow.set(row, kept);
      return kept;
    });
    const unchanged = rows.length === previous.rows.length && rows.every((row, index) => row === previous.rows[index]);
    displayRowsRef.current = { byRow, rows: unchanged ? previous.rows : rows };
    return displayRowsRef.current.rows;
  }, [metricRows, currentAccountEquity, userId]);
  const sortChainKeyForSections = sortChainKey(sortChain);
  /**
   * 【用户要求】改了自评不重排：「重评之后，被重评的那个战役一下子消失找不着了」。
   * 改自评时记下这一场改之前的分（每场只记第一次），排序、分档、分组统计都按记下的分算，卡片上照常显示新分；
   * 用户点排序（换排序项、切方向、加 / 减一级，即排序链变了）时清空，按新分重排。
   */
  // 跨页面往返保留：从详情页返回重新挂载时排序链没变，冻结照旧生效，列表回到原样
  useEffect(() => { frozenImportanceMemory = frozenImportance; }, [frozenImportance]);
  // 链变了就把冻结表清掉：否则切到升序再切回降序，链又回到记下时那条，旧冻结会「复活」
  useEffect(() => {
    if (frozenImportance.chainKey !== sortChainKeyForSections && frozenImportance.map.size > 0) {
      setFrozenImportance({ chainKey: sortChainKeyForSections, map: new Map() });
    }
  }, [frozenImportance, sortChainKeyForSections]);
  /** 当前生效的冻结：只认记下时与当前同一条排序链的（用户点了排序，链变了，冻结即作废）。 */
  const activeFrozenImportance = frozenImportance.chainKey === sortChainKeyForSections ? frozenImportance.map : null;
  /** 排序口径的行：被冻结的场换成改之前的自评，其余原样（同一对象）。 */
  const sortBasisInput = useMemo(() => (!activeFrozenImportance?.size ? displayRows : displayRows.map(row => {
    const frozen = activeFrozenImportance.get(row.campaign.id);
    return frozen == null || frozen === importanceValue(row.campaign)
      ? row
      : { ...row, campaign: { ...row.campaign, importance_weight: frozen } };
  })), [displayRows, activeFrozenImportance]);
  /** 按排序口径排好的行（分档、分组统计、交叉表都读它，组与列表顺序才对得上）。 */
  const sortBasisRows = useMemo(
    () => sortCampaignRows(sortBasisInput, sortChain),
    [sortBasisInput, sortChain],
  );
  /** 同一个顺序、换回真实的行：卡片、选择、批量下载读它，显示的是新自评。 */
  const sortedRows = useMemo(() => {
    // 涨幅未兑现会按小批次提交读数；每批更新一次排序，未算出的战役始终留在末尾。
    // 任何派生指标失败都不能遮掉完整战役列表。
    if (sortBasisInput === displayRows) return sortBasisRows;
    const real = new Map(displayRows.map(row => [row.campaign.id, row]));
    return sortBasisRows.map(row => real.get(row.campaign.id) ?? row);
  }, [displayRows, sortBasisInput, sortBasisRows]);
  /** 第一级的四分位分档（连续指标作第一级、链上不止一级时才有）：排序链芯片上标「分档」，悬停看档界。 */
  const sortBinning = useMemo(() => resolveSortBinning(sortBasisRows, sortChain), [sortBasisRows, sortChain]);
  /** 第二级起每一级的作用（本级排了几场）：排序链芯片上的反馈。 */
  const sortLevelEffects = useMemo(() => describeSortLevelEffects(sortBasisRows, sortChain), [sortBasisRows, sortChain]);
  /** 【用户要求】多级排序之后的分组统计：排序链芯片双击 / 右键打开，表在 ⓘ 浮层顶部。 */
  const sortGroupStats = useMemo(
    () => (sortChain.length > 1 ? summarizeSortGroups(sortBasisRows, sortChain) : []),
    [sortBasisRows, sortChain],
  );
  /**
   * 【用户要求】「分级分区之后，在众多战役之间开一个分区模块——现在看不出分级和模块化的界限」：
   * 多级排序时卡片列表按第一级的档切成几段（与分组统计同一套组、同一个顺序；组在排好的列表里本来就是连续的），
   * 每段有独立标题；操作时间作第一级时用北京时间的自然日作为分区。
   * 各组场数加起来必须正好是列表长度，否则（理论上不会）退回不分区的列表，不冒险切错。
   */
  const cardSections = useMemo(() => {
    const firstGroup = sortGroupStats[0];
    if (!firstGroup || firstGroup.key.kind === 'all' || (sortGroupStats.length < 2 && firstGroup.key.kind !== 'day')) return null;
    if (sortGroupStats.reduce((sum, group) => sum + group.count, 0) !== sortedRows.length) return null;
    let offset = 0;
    return sortGroupStats.map((group, index) => {
      const rows = sortedRows.slice(offset, offset + group.count);
      offset += group.count;
      return { id: `${index}:${JSON.stringify(group.key)}`, index, group, rows };
    });
  }, [sortGroupStats, sortedRows]);
  const cardListRef = useRef<HTMLDivElement>(null);
  const listScope = JSON.stringify([section, instantMode, binView, operationRange, sortChainKeyForSections, sellFilter, detectorFilter, categoryFilter]);
  const previousListScope = useRef(listScope);
  useLayoutEffect(() => {
    if (previousListScope.current === listScope) return;
    previousListScope.current = listScope;
    const list = cardListRef.current;
    const topInset = CAMPAIGN_PAGE_HEADER_HEIGHT + stickyControlsHeight;
    if (list && list.getBoundingClientRect().top < topInset && window.scrollY > 0) {
      window.scrollTo({ top: Math.max(0, window.scrollY + list.getBoundingClientRect().top - topInset), behavior: 'auto' });
    }
  }, [listScope, stickyControlsHeight]);
  /** 收起的分区：换了排序链就全部展开（组都变了）。 */
  const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => { setCollapsedSections(new Set()); }, [sortChainKeyForSections]);
  const toggleSection = useCallback((id: string) => {
    setCollapsedSections(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  /** 一张战役卡片：分区里与不分区时同一份属性。 */
  const renderCampaignCard = (row: CampaignDisplayData) => (
    <CampaignCard
      key={row.campaign.id}
      row={row}
      sortHighlight={sortHighlight}
      hiddenMetrics={hiddenMinorMetrics}
      expanded={expandedCampaignIds.has(row.campaign.id)}
      busy={busyCampaignId === row.campaign.id}
      isOwnCampaign={row.campaign.user_id === userId}
      campaignAccountName={campaignAccountName}
      selectionMode={selectionMode}
      selected={selectedCampaignIds.has(row.campaign.id)}
      onToggleSelection={toggleExportSelection}
      onOpen={handleCampaignOpen}
      onToggleDetails={handleCampaignDetailsToggle}
      onImportanceChange={handleImportanceChange}
      onDelete={handleDeleteCampaign}
      binView={binView}
      onRestore={handleBinRestoreCampaign}
      onPermanentDelete={handleBinPurgeCampaign}
    />
  );
  /** 【用户要求】第一级每一档里，后面每一级怎么分布：一级一张交叉表（字母 / 操作时间没法分档，为 null）。 */
  const sortCrossTabs = useMemo<(SortCrossTab | null)[]>(
    () => sortChain.slice(1).map((_, index) => summarizeSortCrossTab(sortBasisRows, sortChain, index + 1)),
    [sortBasisRows, sortChain],
  );
  /**
   * 分组统计浮层按最宽交叉表的列数紧凑自适应：百分比格本身很短，每列只需约 3.4rem；
   * 20rem 留给行名、内边距与合计列，整体最少 30rem、最多 52rem，最终仍受视口宽度约束。
   * 这样镜像止盈 / 自评的 6 列表能完整显示，又不会为了少量短读数把卡片撑到接近整页宽。
   */
  // 封面两排指标的列宽：按当前时间段里全部战役的读数定（不随排序变），每列只取实际需要的宽度，从左排起
  const cardMetricGridStyle = useMemo(() => {
    const widths = cardMetricItemWidths(CARD_METRIC_LABEL, displayRows.map(cardMetricReadings));
    // 折起来的格子不占列：列宽按显示出来的那几格依次排
    const order = (Object.keys(CARD_METRIC_LABEL) as CardMetricMode[]).filter(mode => !hiddenMinorMetrics.has(mode));
    return {
      '--cm-cols': cardMetricGridTemplate(order, Object.fromEntries(order.map(mode => [mode, Math.max(widths[mode], [...CARD_METRIC_LABEL[mode]].length * 11 + 20)])) as Record<CardMetricMode, number>, order.length),
    } as CSSProperties;
  }, [displayRows, hiddenMinorMetrics]);
  const sortStatsPopoverWidthRem = useMemo(() => {
    const columns = sortCrossTabs.reduce((max, crossTab) => Math.max(max, crossTab?.columns.length ?? 0), 0);
    return Math.min(52, Math.max(30, 20 + columns * 3.4));
  }, [sortCrossTabs]);
  const selectedDisplayRows = useMemo(() => displayRows.filter(row => selectedCampaignIds.has(row.campaign.id)), [displayRows, selectedCampaignIds]);
  /**
   * 【用户要求】导出 Excel 汇总表（统计分析、找相关性）：当前时间段（含回收站视图）里的已选战役，
   * 按当前排序的次序排，被当前排序口径筛掉的战役接在最后（样本不缺）；列见 campaignSummaryColumns。
   */
  const handleExportSummaryXlsx = useCallback((availableOnly = false) => {
    try {
      if (!availableOnly && selectedDisplayRows.some(row => !peakPriceChangeByCampaign.has(row.campaign.id) || !dynamicDrawdownByCampaign.has(row.campaign.id))) {
        setSummaryExportPending(true);
        return;
      }
      setSummaryExportPending(false);
      const listed = new Set(sortedRows.map(row => row.campaign.id));
      const rowsForExport = [...sortedRows, ...selectedDisplayRows.filter(row => !listed.has(row.campaign.id))].filter(row => selectedCampaignIds.has(row.campaign.id));
      const blob = buildXlsx(buildCampaignSummarySheets(rowsForExport, {
        mirrorTpLabel: row => cardMetricReadings(row as CampaignDisplayData).mirrorTp,
        asymmetricSummary: asymmetricRisk,
      }));
      const stamp = formatBeijingTime(Date.now()).replace(/[^\d]/g, '').slice(0, 12);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `交易战役汇总-${stamp}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`已导出 ${rowsForExport.length} 场战役`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出失败');
    }
  }, [asymmetricRisk, selectedCampaignIds, selectedDisplayRows, dynamicDrawdownByCampaign, peakPriceChangeByCampaign, sortedRows]);
  useEffect(() => {
    if (!summaryExportPending) return;
    if (selectedDisplayRows.some(row => !peakPriceChangeByCampaign.has(row.campaign.id) || !dynamicDrawdownByCampaign.has(row.campaign.id))) return;
    setSummaryExportPending(false);
    handleExportSummaryXlsx();
  }, [selectedDisplayRows, dynamicDrawdownByCampaign, handleExportSummaryXlsx, peakPriceChangeByCampaign, summaryExportPending]);
  // 行情分批算出涨幅未兑现时，别的散点序列不跟着重建：它们只依赖战役行本身。
  const baseMetricSeriesByKey = useMemo(() => {
    const samples = scopedRows.map(source => {
      const row = { ...source, ...computeCampaignExpectanciesFromMagicB(rowPayoffRatio(source)) };
      return {
        row,
        campaignId: row.campaign.id,
        title: row.campaign.title,
        symbol: row.campaign.symbol,
        operationTime: rowOperationTime(row),
        pnl: row.campaign.final_realized_pnl ?? null,
        payoffRatio: rowPayoffRatio(row),
      };
    });
    const buildSeries = (valueForRow: (row: typeof samples[number]['row']) => number | null) => (
      buildCampaignMetricSeries(samples.map(({ row, ...sample }) => ({
        ...sample,
        value: valueForRow(row),
      })))
    );

    // 分布图与时序图是同一份序列的两种读法，只建一次、共用同一个对象。
    const odds = buildSeries(rowPayoffRatio);
    const mirrorTp = buildSeries(row => rowMirrorTpRank(row));
    const expectedDrawdown = buildSeries(row => (
      Number.isFinite(row.initialExpectedMaxDrawdownPct) && row.initialExpectedMaxDrawdownPct > 0
        ? row.initialExpectedMaxDrawdownPct
        : null
    ));
    const positionGeometricMultiple = buildSeries(row => {
      const value = rowPositionGeometricMultiple(row);
      return value == null ? null : sortBinValue('positionGeometricMultiple', value);
    });
    const positionGeometricMultipleTheoretical = buildSeries(row => {
      const value = rowPositionGeometricMultipleTheoretical(row);
      return value == null ? null : sortBinValue('positionGeometricMultipleTheoretical', value);
    });
    const effectivePriceChangePct = buildSeries(row => {
      const value = rowRelativePriceChange(row);
      return value == null ? null : sortBinValue('effectivePriceChangePct', value);
    });
    const effectivePriceChangeMultiple = buildSeries(row => {
      const value = rowEffectivePriceChangeMultiple(row);
      return value == null ? null : sortBinValue('effectivePriceChangeMultiple', value);
    });
    const arithmetic = buildSeries(row => row.arithmeticExpectancy);
    const magicB = buildSeries(row => {
      const value = rowMagicB(row);
      return value == null ? null : sortBinValue('magicB', value);
    });
    // 几何期望图读因子本身（方法一，与封面同一个取整）：1.00 不增不减、0 本金归零
    const geometric = buildSeries(row => {
      const value = rowGeometricGrowth(row);
      return value == null ? null : 1 + sortBinValue('geometricExpectancy', value - 1);
    });
    const unitRise = buildSeries(row => {
      const value = rowUnitRise(row);
      return value == null ? null : sortBinValue('unitRise', value);
    });
    const executionWear = buildSeries(row => {
      const value = rowExecutionWearR(row);
      return value == null ? null : sortBinValue('executionWear', value);
    });
    const unitProfit = buildSeries(row => {
      const value = rowUnitProfit(row);
      return value == null ? null : sortBinValue('unitProfit', value);
    });
    const positionProfit = buildSeries(row => {
      const value = rowPositionProfit(row);
      return value == null ? null : sortBinValue('positionProfit', value);
    });
    const importance = buildSeries(row => importanceValue(row.campaign));
    const importanceBars = buildSeries(row => {
      const value = importanceValue(row.campaign);
      return value > 0 ? value : null;
    });
    // 与卡片、排序同一组函数：算不出的战役（主力未平仓、没有预期回撤、没有加仓）不进图
    const mainPriceChange = buildSeries(row => (
      row.mainPriceChangePct != null && Number.isFinite(row.mainPriceChangePct) ? row.mainPriceChangePct : null
    ));
    const mainPriceEfficiency = buildSeries(row => rowMainPriceEfficiency(row));
    // 加仓次数：每一场都有读数（没加仓 = 0）
    const addCount = buildSeries(row => rowAddCount(row));
    // 仓位放大：读不出主力开仓名义仓位的战役不进图。图上取封面读数（两位小数）：没有加仓的战役原值带着成交滑点的尾差
    //（0.9998、1.0002……），按原值画会被 1.00 参照线劈成左右两摞、还把尾差算进「放大（> 1）」。
    const positionAmplification = buildSeries(row => {
      const value = rowPositionAmplification(row);
      return value == null ? null : sortBinValue('positionAmplification', value);
    });
    // 【用户要求】首仓涨跌幅倍数为负的战役也算加仓效用（b ÷ |η|，正负跟随 b）；分布图里它们从 0 线往下镜像堆
    const addEfficiency = buildCampaignMetricSeries(samples.map(({ row, ...sample }) => ({
      ...sample,
      value: rowAddEfficiency(row),
      stackBelow: (rowMainPriceEfficiency(row) ?? 0) < 0,
    })));
    return {
      odds,
      oddsDistribution: odds,
      expectedDrawdownPct: expectedDrawdown,
      // 柱状图与时序图读的是同一份预期回撤序列，只是横轴换成了倒数区间。
      expectedDrawdownPctBars: expectedDrawdown,
      arithmeticExpectancy: arithmetic,
      arithmeticExpectancyDistribution: arithmetic,
      geometricExpectancy: geometric,
      // 分布图与时序图是同一份序列的两种读法，只建一次、共用同一个对象。
      geometricExpectancyDistribution: geometric,
      importance,
      importanceBars,
      mirrorTp: mirrorTp,
      // 柱状图与时序图读的是同一份镜像止盈序列，只是横轴换成了结果档位。
      mirrorTpBars: mirrorTp,
      // 首仓涨跌幅三项与算术期望同理：分布图与时序图共用同一份序列。
      mainPriceChange,
      mainPriceChangeDistribution: mainPriceChange,
      mainPriceEfficiency,
      mainPriceEfficiencyDistribution: mainPriceEfficiency,
      addEfficiency,
      addEfficiencyDistribution: addEfficiency,
      addCount,
      addCountBars: addCount,
      positionAmplification,
      positionAmplificationDistribution: positionAmplification,
      positionGeometricMultiple,
      positionGeometricMultipleDistribution: positionGeometricMultiple,
      positionGeometricMultipleTheoretical,
      positionGeometricMultipleTheoreticalDistribution: positionGeometricMultipleTheoretical,
      effectivePriceChangePct,
      effectivePriceChangePctDistribution: effectivePriceChangePct,
      effectivePriceChangeMultiple,
      effectivePriceChangeMultipleDistribution: effectivePriceChangeMultiple,
      magicB,
      magicBDistribution: magicB,
      unitRise,
      unitRiseDistribution: unitRise,
      unitProfit,
      unitProfitDistribution: unitProfit,
      executionWear,
      executionWearDistribution: executionWear,
      positionProfit,
      positionProfitDistribution: positionProfit,
    };
  }, [scopedRows]);
  const unrealizedChartSamples = useMemo(() => metricRows.map(row => ({
    campaignId: row.campaign.id,
    title: row.campaign.title,
    symbol: row.campaign.symbol,
    operationTime: rowOperationTime(row),
    pnl: row.campaign.final_realized_pnl ?? null,
    payoffRatio: rowPayoffRatio(row),
    value: rowUnrealizedPriceChangePct(row),
  })), [metricRows]);
  const unrealizedChartPendingIds = useMemo(() => new Set(scopedRows
    .filter(row => row.mainPriceChangePct != null && Number.isFinite(row.mainPriceChangePct)
      && !peakPriceChangeByCampaign.has(row.campaign.id))
    .map(row => row.campaign.id)), [scopedRows, peakPriceChangeByCampaign]);
  /**
   * 行情队列此刻走不动（断网、在冷却期，或剩下没算出的全在等自动重试，见 useCampaignPricePathTasks 的 stalled）：
   * 不再整图等它——已经重算出来的场次显示新值，只有还在等的那几场沿用上次的点（见 useUnrealizedChartSnapshot 的 stalled）。
   */
  const unrealizedQueueStalled = pricePaths.stalled;
  const unrealizedChart = useUnrealizedChartSnapshot({
    owner: userId ?? '', scope: binView ? 'deleted' : 'active',
    samples: unrealizedChartSamples, pendingIds: unrealizedChartPendingIds, ready: campaignRowsComplete,
    stalled: unrealizedQueueStalled,
  });
  /** 当前时间段里还有会进图、但行情没算出来的场次（主力未平仓、已判定资料不完整的不算）。 */
  const unrealizedChartPending = unrealizedChartPendingIds.size > 0;
  // 【用户要求】沿用的旧读数只是图上的展示层：卡片、排序、统计、「已计算 x / y 场」与导出一律用当前值。
  const extraOverviewSeries = useMemo(() => Object.fromEntries(OVERVIEW_EXTRA_SORT_MODES.map(mode => [mode,
    buildCampaignMetricSeries(metricRows.map(row => ({
      campaignId: row.campaign.id, title: row.campaign.title, symbol: row.campaign.symbol,
      operationTime: rowOperationTime(row), pnl: row.campaign.final_realized_pnl ?? null,
      payoffRatio: rowPayoffRatio(row), value: rowOverviewSortMetric(row, mode),
    }))),
  ])) as Record<OverviewExtraSortMode, CampaignMetricSeries>, [metricRows]);
  const metricSeriesByKey = useMemo<Record<CampaignMetricChartKey, CampaignMetricSeries>>(() => ({
    ...baseMetricSeriesByKey,
    ...extraOverviewSeries,
    unrealizedPriceChangePct: unrealizedChart.series,
    unrealizedPriceChangePctDistribution: unrealizedChart.series,
  }), [baseMetricSeriesByKey, extraOverviewSeries, unrealizedChart.series]);
  const selectedMetricConfig = CAMPAIGN_METRIC_CHART_CONFIGS.find(
    config => config.key === metricChartKey,
  ) ?? CAMPAIGN_METRIC_CHART_CONFIGS[0];
  const selectedMetricSeries = metricSeriesByKey[metricChartKey];
  const selectedExportTargets = useMemo(() => orderedCampaignExportTargets(
    selectedCampaignIds, sortedRows.map(row => row.campaign), scopedRows.map(row => row.campaign),
  ), [selectedCampaignIds, sortedRows, scopedRows]);
  const selectedOutsideList = selectedExportTargets.length - sortedRows.filter(row => selectedCampaignIds.has(row.campaign.id)).length;
  const openExportDialog = (opener: 'bar' | 'dock') => {
    exportOpenerRef.current = opener;
    exportFinishedRef.current = false;
    setExportTargets(selectedExportTargets);
  };
  const selectFirstNumber = Number(selectFirstCount);
  const selectFirstValid = Number.isInteger(selectFirstNumber) && selectFirstNumber >= 1;
  // 「当前打开的是哪份数据」：分布图打开时，神奇的 b的排序行按钮也要读成「收起」。
  const openSourceKey: CampaignMetricChartKey = selectedMetricConfig.sourceKey ?? selectedMetricConfig.key;
  /**
   * 【用户要求】涨幅未兑现的图点开就完整：行情还在重算时先画上次的读数。这一行写明图上有几场是上次的读数；
   * 全部是当前值时不写（新结束的场次算出来会自己加进来，进度见图下那一行）。
   */
  const unrealizedChartStatus = openSourceKey === 'unrealizedPriceChangePct' && unrealizedChart.cachedCount > 0
    ? `沿用上次读数 ${unrealizedChart.cachedCount} 场 · ${pricePaths.offline ? '离线，联网后继续' : unrealizedQueueStalled ? '等待自动重试' : '后台更新中'}`
    : null;
  /** 一个点都还画不出来、而行情正在算（第一次用、或这个时间段的战役都没算过）：给等高的进度占位，不写「暂无…」。 */
  const unrealizedChartComputing = PRICE_PATH_MODES.has(openSourceKey)
    && unrealizedMetricLoading
    && (openSourceKey !== 'unrealizedPriceChangePct' || unrealizedChartPending)
    && selectedMetricSeries.points.length === 0;
  /**
   * 【用户要求】散点图要在一屏里看全：绘图盒的高度上限 = 视口高 − 面板顶边的位置 − 面板里绘图盒以外的部分
   * （视图切换、标题、图例、脚注，量出来原样扣掉）。面板顶边按「吸顶区下沿」与「页面没滚动时面板自己的位置」
   * 取靠下的那个算，两种情况下整张图都在视口里。量不到（没开图、空态、jsdom）= 不设上限。
   */
  const [chartMaxBoxHeight, setChartMaxBoxHeight] = useState<number | null>(null);
  const chartHasPlot = selectedMetricSeries.points.length > 0;
  useLayoutEffect(() => {
    const panel = metricChartPanelRef.current;
    if (!metricChartOpen || !panel) {
      setChartMaxBoxHeight(null);
      return;
    }
    const update = () => {
      const box = panel.querySelector<HTMLElement>('[data-layout="campaign-scatter-landscape"]');
      // 【用户要求】绘图区本身和这一屏一样高：窗口高 − 吸顶区（页眉 + 统计 / 排序）。标题、图例、脚注不再挤在同一屏里，
      // 上下稍微滚一下就能看到；所以这里不扣它们的高度（传 panelHeight = boxHeight）。
      const boxHeight = box?.getBoundingClientRect().height ?? 0;
      const full = box ? chartBoxHeightToFitViewport({
        viewportHeight: window.innerHeight,
        panelTop: CAMPAIGN_PAGE_HEADER_HEIGHT + stickyControlsHeight,
        panelHeight: boxHeight,
        boxHeight,
      }) : null;
      // 【用户要求】比占满一屏稍低一点：取它的 0.9 倍
      const next = full == null ? null : Math.floor(full * CHART_BOX_SCREEN_RATIO);
      setChartMaxBoxHeight(current => (current === next ? current : next));
    };
    update();
    window.addEventListener('resize', update);
    // 面板高度变了（图例换行、说明展开、脚注多一行）就重量一次：盒子以外的部分变了，上限跟着变
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(panel);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
    // 面板上方的内容增减（窄屏的批量选择条、时间段筛选改了行数）会挪动面板而不改它的尺寸，也要重量
  }, [metricChartOpen, stickyControlsHeight, selectedMetricConfig.key, campaignRowsComplete, unrealizedChartComputing, chartHasPlot, selectionMode, narrowViewport, scopedRows.length]);
  /** 同一指标的几种看法（时序 / 分布 / 柱状）；只有一种时不画切换键。 */
  const familyViewOptions = useMemo(
    () => CAMPAIGN_METRIC_CHART_CONFIGS.filter(
      config => (config.sourceKey ?? config.key) === openSourceKey && config.viewLabel,
    ),
    [openSourceKey],
  );
  const familySourceLabel = CAMPAIGN_METRIC_CHART_CONFIGS
    .find(config => config.key === openSourceKey)?.label ?? selectedMetricConfig.label;
  const updateChartParam = useCallback((nextKey: CampaignMetricChartKey | null) => {
    const params = new URLSearchParams(location.search);
    params.delete('scope');
    if (nextKey) params.set('chart', nextKey);
    else params.delete('chart');
    const search = params.toString();
    nav({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  }, [location.pathname, location.search, nav]);
  const handleChartBack = useCallback(() => {
    setMetricChartOpen(false);
    updateChartParam(null);
  }, [updateChartParam]);

  const handleMetricChartToggle = (key: CampaignMetricChartKey) => {
    if (metricSeriesByKey[key].points.length === 0 && !PRICE_PATH_MODES.has(key)) return;
    if (metricChartOpen && openSourceKey === key) {
      setMetricChartOpen(false);
      updateChartParam(null);
      return;
    }
    // 排序行按钮传的是族键；真正打开的是这一族的默认视图（神奇的 b → 分布，镜像止盈 → 柱状）。
    const openKey = DEFAULT_CHART_VIEW_BY_SOURCE[key] ?? key;
    setMetricChartKey(openKey);
    setMetricChartOpen(true);
    updateChartParam(openKey);
    scrollMetricChartIntoView();
  };
  const winRateLabel = performance.winRate == null ? '—' : `${(performance.winRate * 100).toFixed(2)}%`;
  const payoffRatioLabel = performance.payoffRatio == null ? '—' : performance.payoffRatio.toFixed(2);
  // 概览里那一项只报盈利侧：「赢的时候平均赢多少 R」。混合均值仍在浮层与期望值里。
  const winPayoffRatioLabel = formatGroupPayoffRatio(performance.winPayoffRatio);
  const lossPayoffRatioLabel = formatGroupPayoffRatio(performance.lossPayoffRatio);
  // 期望值浮层里的分组项：某一组没有样本时该项为 0（n = 0），不是「—」。
  const validCampaignCount = performance.payoffRatioSampleCount;
  const breakevenCampaignCount = Math.max(
    0,
    validCampaignCount - performance.winCount - performance.lossCount,
  );
  const payoffRatioSum = performance.payoffRatio == null
    ? null
    : performance.payoffRatio * performance.payoffRatioSampleCount;
  const expectedRLabel = performance.expectedR == null
    ? '—'
    : `${performance.expectedR >= 0 ? '+' : ''}${performance.expectedR.toFixed(2)}R`;
  const geometricEdgeLabel = formatGeometricGrowthMethods(geometricSummary.one.mean, geometricSummary.two.mean, geometricSummary.three.mean);
  const geometricEdgeTone = geometricSummary.one.mean == null ? null : geometricGrowthBinValue(geometricSummary.one.mean) - 1;
  // 连乘倍数：几百场复利动辄上亿倍，超过 4 位数就换科学计数，别让一串零占满一行。
  const formatGrowthFactor = (factor: number | null) => {
    if (factor == null) return '—';
    if (factor === 0) return '×0（归零）';
    if (!Number.isFinite(factor)) return '×超出可表示范围';
    if (factor >= 10000 || factor < 0.0001) return `×${factor.toExponential(2)}`;
    return `×${factor.toFixed(2)}`;
  };

  const updateListParams = (
    nextSort: CampaignSortChain,
    nextChartKey: CampaignMetricChartKey | null | undefined = undefined,
  ) => {
    const params = new URLSearchParams(location.search);
    params.delete('scope');
    // 第一级写 sort / direction（只有一级时与原来逐字相同），之后各级写 then=项.方向
    writeCampaignSortParams(params, nextSort);
    if (nextChartKey !== undefined) {
      if (nextChartKey) params.set('chart', nextChartKey);
      else params.delete('chart');
    }
    const search = params.toString();
    nav({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  };

  const scrollMetricChartIntoView = () => {
    const schedule = window.requestAnimationFrame ?? ((callback: FrameRequestCallback) => window.setTimeout(callback, 0));
    schedule(() => {
      const panel = metricChartPanelRef.current;
      // 【用户要求】点开图直接到绘图区：跳过上方的视图切换、标题、图例，绘图盒的顶边停在吸顶区正下方
      const box = panel?.querySelector<HTMLElement>('[data-layout="campaign-scatter-landscape"]');
      const rect = box?.getBoundingClientRect();
      if (rect && rect.height > 0) {
        const top = rect.top + window.scrollY - (CAMPAIGN_PAGE_HEADER_HEIGHT + stickyControlsHeight) - CHART_SCROLL_GAP;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        return;
      }
      // 还没有绘图盒（空态、占位）或量不到尺寸：退回滚到面板顶边
      panel?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
  };

  /** 今天（UTC+8 自然日）：预设区间与日期选择器的上限都以它为准。 */
  const today = beijingDayKey(Date.now());
  const activePreset = matchPreset(operationRange, today);
  const updateRangeParams = (nextRange: CampaignOperationRange) => {
    const params = new URLSearchParams(location.search);
    params.delete('scope');
    if (nextRange.from) params.set('from', nextRange.from); else params.delete('from');
    if (nextRange.to) params.set('to', nextRange.to); else params.delete('to');
    const search = params.toString();
    nav({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  };
  const applyOperationRange = (nextRange: CampaignOperationRange) => {
    setOperationRange(nextRange);
    updateRangeParams(nextRange);
  };

  /** 单击排序项：只按这一项排（已经只按它排时切换方向；它在多级链里时收成单级、保留方向），见 selectSortMode。 */
  const handleSortChange = (mode: CampaignSortMode) => {
    const nextSort = selectSortMode(sortChain, mode);
    const sortChartKey = SORT_CHART_BY_MODE[mode] ?? null;
    const nextChartKey = metricChartOpen && sortChartKey != null
      && (PRICE_PATH_MODES.has(mode) || metricSeriesByKey[sortChartKey].points.length > 0)
      ? DEFAULT_CHART_VIEW_BY_SOURCE[sortChartKey] ?? sortChartKey
      : undefined;
    setSortChain(nextSort);
    if (nextChartKey) {
      setMetricChartKey(nextChartKey);
      setMetricChartOpen(true);
      scrollMetricChartIntoView();
    }
    updateListParams(nextSort, nextChartKey);
  };

  /**
   * 键盘操作「+」、链上的 ×、「清除」之后，被按的那个按钮随即卸载，焦点会掉回 <body>（下一次 Tab 从页面开头走）。
   * 这里记下接替它的按钮（data-testid），排序链一更新就把焦点交过去；只在键盘触发时（单击的 detail = 0）这样做。
   */
  const pendingSortFocusRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const testId = pendingSortFocusRef.current;
    if (!testId) return;
    pendingSortFocusRef.current = null;
    document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus({ preventScroll: true });
  }, [sortChain]);

  /**
   * 排序链的其余改动（「+」加层、链上切方向 / 移除 / 清除）：只改排序，不切换散点图——
   * 散点图仍按被点开的那一项，排序行按钮的单击才会让它跟着换。
   * focusTestId：键盘触发时，改完把焦点交给这个按钮（见 pendingSortFocusRef）。
   */
  const applySortChain = (nextSort: CampaignSortChain, focusTestId: string | null = null) => {
    if (sortChainKey(nextSort) === sortChainKey(sortChain)) return;
    pendingSortFocusRef.current = focusTestId;
    setSortChain(nextSort);
    updateListParams(nextSort);
  };
  /** 「+」加层：焦点留在同一项的排序按钮上（「+」换成级数角标），接着 Tab 仍从这一项往后走。 */
  const handleSortAppend = (mode: CampaignSortMode, fromKeyboard = false) => applySortChain(
    appendSortLevel(sortChain, mode),
    fromKeyboard ? `campaign-sort-${mode}` : null,
  );
  const handleSortLevelToggle = (index: number, step: 1 | -1 = 1) => applySortChain(toggleSortLevel(sortChain, index, step));
  /**
   * × / 清除之后排序链变短或整条消失，双击（手机双点）的第二下会落到挪过来的下一级 ×、或挪上来的卡片上
   * （点开详情 / 选择模式里被勾掉）。吞掉紧跟着的那一下连击（detail > 1），600ms 后自动撤掉。
   */
  const swallowFollowUpClick = () => {
    const cleanup = () => {
      document.removeEventListener('click', swallow, true);
      window.clearTimeout(timer);
    };
    const swallow = (event: globalThis.MouseEvent) => {
      if (event.detail > 1) {
        event.stopPropagation();
        event.preventDefault();
      }
      cleanup();
    };
    document.addEventListener('click', swallow, true);
    const timer = window.setTimeout(cleanup, 600);
  };
  /** 移除一级：还剩多级时焦点落到前一级（移除的是第一级时落到新的第一级），只剩一级时落到它在排序行上的按钮。 */
  const handleSortLevelRemove = (index: number, fromKeyboard = false) => {
    const nextSort = removeSortLevel(sortChain, index);
    const focusTestId = !fromKeyboard
      ? null
      : nextSort.length > 1
        ? `sort-chain-toggle-${Math.max(1, index)}`
        : `campaign-sort-${nextSort[0].mode}`;
    if (!fromKeyboard) swallowFollowUpClick();
    applySortChain(nextSort, focusTestId);
  };
  /** 清除：排序链消失，焦点落到第一级在排序行上的按钮。 */
  const handleSortChainClear = (fromKeyboard = false) => {
    if (!fromKeyboard) swallowFollowUpClick();
    applySortChain(clearSortChain(sortChain), fromKeyboard ? `campaign-sort-${sortChain[0].mode}` : null);
  };
  /**
   * 多级时双击排序项看说明：第一击已经把链收成了单级，双击时把单击前的链还原——看说明不该改排序，
   * 而 URL 是 replace 导航、后退也找不回来。单级时行为不变（单击换排序，双击只多弹说明）。
   */
  const sortChainBeforeClickRef = useRef<{ mode: CampaignSortMode; chain: CampaignSortChain } | null>(null);
  /**
   * 双击「+」：第一击已经加了层、「+」随即卸载，第二击落到下面的排序按钮上——
   * 那一下的 dblclick 不再顺带打开说明（双击「+」只算加一级）。
   */
  const sortJustAppendedRef = useRef<{ mode: CampaignSortMode; at: number } | null>(null);
  const markSortJustAppended = (mode: CampaignSortMode) => {
    sortJustAppendedRef.current = { mode, at: Date.now() };
  };
  const sortDoubleClickFollowsAppend = (mode: CampaignSortMode) => {
    const recent = sortJustAppendedRef.current;
    return recent != null && recent.mode === mode && Date.now() - recent.at < 800;
  };

  /**
   * 触屏：长按排序项 = 把它加为下一级（触屏没有悬停，「+」不出现）。
   * 【为什么不在手机上常驻「+」】十二个排序项各带一个够点按的「+」，窄屏上排序行要多折两行、吸顶区占掉更多屏幕，
   * 只有一级时也不再与原来一样；长按是手机上「更多操作」的通行手势，排序行保持原样，加层后下方出现的排序链就是反馈，
   * 链上的切方向 / 移除 / 清除都是 28px 高的按钮。
   * 450ms 内松手或手指滑动超过 10px 不算；长按后松手的那次单击、安卓顺带弹出的 contextmenu 都吞掉。
   */
  const sortLongPressRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const sortLongPressFiredRef = useRef(false);
  const sortAppendRef = useRef(handleSortAppend);
  sortAppendRef.current = handleSortAppend;
  const cancelSortLongPress = () => {
    const pending = sortLongPressRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    sortLongPressRef.current = null;
  };
  useEffect(() => () => {
    if (sortLongPressRef.current) window.clearTimeout(sortLongPressRef.current.timer);
  }, []);
  const sortLongPressActive = () => sortLongPressRef.current != null || sortLongPressFiredRef.current;
  /** 长按之后紧跟的那次单击吞掉；键盘触发的单击（detail = 0）不是手指松开，从不吞。 */
  const consumeSortLongPress = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0 || !sortLongPressFiredRef.current) return false;
    sortLongPressFiredRef.current = false;
    return true;
  };
  /** 手指离开（松开或被浏览器取消，如滑动去滚页面）：长按已生效的，稍后自己复位，不误吞之后的键盘操作。 */
  const releaseSortLongPress = () => {
    cancelSortLongPress();
    if (sortLongPressFiredRef.current) window.setTimeout(() => { sortLongPressFiredRef.current = false; }, 400);
  };
  const sortLongPressHandlers = (mode: CampaignSortMode, canAppend: boolean) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      sortLongPressFiredRef.current = false;
      cancelSortLongPress();
      if (event.pointerType !== 'touch') return;
      const timer = window.setTimeout(() => {
        sortLongPressRef.current = null;
        sortLongPressFiredRef.current = true;
        // 已在排序链上的项长按不做任何事（松手也不会改成只按它排）
        if (!canAppend) return;
        setFormulaPopover(null);
        sortAppendRef.current(mode);
        try {
          navigator.vibrate?.(8);
        } catch {
          // 不支持震动的设备忽略
        }
      }, SORT_LONG_PRESS_MS);
      sortLongPressRef.current = { timer, x: event.clientX, y: event.clientY };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
      const pending = sortLongPressRef.current;
      if (pending && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 10) cancelSortLongPress();
    },
    // 松手后紧跟着的那次单击由 consumeSortLongPress 吞掉；万一没有单击（或手指滑走、浏览器发的是 pointercancel），稍后自己复位
    onPointerUp: releaseSortLongPress,
    onPointerCancel: releaseSortLongPress,
    onPointerLeave: cancelSortLongPress,
  });

  const handleCampaignOpen = useCallback((campaignId: string) => {
    const storageKey = `${CAMPAIGN_LIST_SCROLL_KEY_PREFIX}${userId}:${location.key}`;
    try { sessionStorage.setItem(storageKey, String(window.scrollY)); } catch { /* Navigation still works without storage. */ }
    const state: CampaignListNavigationState = { fromCampaignList: true };
    nav(`/journal/campaigns/${campaignId}${location.search}`, { state });
  }, [location.key, location.search, nav, userId]);

  const openFormulaPopover = (
    event: MouseEvent<HTMLButtonElement>,
    formula: CampaignFormulaPopover,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setFormulaPopover(formula);
  };

  const toggleFormulaPopover = (
    event: MouseEvent<HTMLButtonElement>,
    formula: CampaignFormulaPopover,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setFormulaPopover(current => current === formula ? null : formula);
  };

  const handleFormulaPopoverChange = (
    formula: CampaignFormulaPopover,
    open: boolean,
  ) => {
    setFormulaPopover(current => {
      if (open) return formula;
      return current === formula ? null : current;
    });
  };

  /**
   * 一键结束。写的字段与单场「结束战役」对话框完全一致——两条路径必须产出同一种
   * 数据形状，否则复盘导出、事件流、指标页能分辨出「这场是批量结的」。
   *
   * 串行而不是 Promise.all：appendCampaignEvent 是「读 actual_evolution → 整段写回」，
   * 并发写同一行会互相覆盖；场数是个位数，串行的代价可以忽略。
   * 单场失败不终止整批：已成功的照样落地，失败的原样留在列表里等下一次。
   */
  const handleBulkClose = async () => {
    if (bulkClosing || bulkCloseTargets.length === 0) return;
    const finishMutation = beginMutation();
    setBulkClosing(true);
    setBulkFailures([]);
    setBulkWarnings([]);
    const closed = new Map<string, BulkClosePlanItem>();
    const failures: string[] = [];
    const warnings: string[] = [];
    const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
    try {
      await waitForCampaignListHeal();
      for (const item of bulkCloseTargets) {
        // 主操作：结束战役。只有它失败，这一场才算失败。
        let saved: TradeCampaign;
        try {
          saved = await closeCampaign(item.campaign.id, {
            status: item.verdict.status,
            final_realized_pnl: item.realizedPnl,
            final_r_multiple: item.finalRMultiple,
            closed_at: item.closedAt,
            // peak_unrealized_pnl / peak_drawdown 有意不写：批量路径手上没有逐笔权益曲线，
            // 补 null 会把单场对话框此前算出的峰值抹掉。缺字段就让它保持原样。
          });
        } catch (error) {
          failures.push(`${item.campaign.title} · ${reason(error)}`);
          continue;
        }

        // 回读确认：拿写回来的那一行核对 closed_at 真的落下去了。
        // 「点了没反应」之所以难判，就是因为整条链路上没有任何一步会说
        // 「我写了但没写进去」——这一句把模糊的症状变成确定的结论。
        if (!saved?.closed_at) {
          failures.push(`${item.campaign.title} · 写入后回读不到结束时间，状态可能没有真正保存`);
          continue;
        }

        closed.set(item.campaign.id, item);

        // 副操作：写事件流。它是审计副产物——写不上不改变「这场已经结束」这个事实，
        // 所以只降级成提示，绝不把一次已经落库的结束报告成失败。
        try {
          await appendCampaignEvent(item.campaign.id, {
            timestamp: item.closedAt,
            event_type: 'campaign_closed',
            leg_role: null,
            journal_id: null,
            trade_record_id: null,
            pending_order_id: null,
            price: null,
            size_usdt: null,
            notes: item.verdict.kind === 'unsettled'
              ? '在战役列表一键结束；结束时仍有未结算的腿，按放弃处理'
              : '在战役列表一键结束；状态由已实现盈亏推出',
          });
        } catch (error) {
          warnings.push(`${item.campaign.title} · 状态已保存，但事件流没写上：${reason(error)}`);
        }
      }
    } finally {
      setBulkClosing(false);
    }

    if (closed.size > 0) {
      setRows(prev => prev.map(row => {
        const item = closed.get(row.campaign.id);
        if (!item) return row;
        return {
          ...row,
          campaign: {
            ...row.campaign,
            status: item.verdict.status,
            closed_at: item.closedAt,
            final_realized_pnl: item.realizedPnl ?? row.campaign.final_realized_pnl,
            final_r_multiple: item.finalRMultiple,
          },
        };
      }));
    }

    finishMutation();
    setBulkWarnings(warnings);
    if (failures.length === 0) {
      setBulkCloseOpen(false);
      setIncludeUnsettled(false);
      setBulkFailures([]);
      toast.success(
        warnings.length > 0
          ? `已结束 ${closed.size} 场战役（${warnings.length} 场的事件流未写入）`
          : `已结束 ${closed.size} 场战役`,
      );
      return;
    }
    // 有失败就**不关对话框**，把每一场的原因留在原地让用户看清楚。
    setBulkFailures(failures);
  };

  const handleDeleteCampaign = useCallback(async (
    event: MouseEvent<HTMLButtonElement>,
    campaign: TradeCampaign,
  ) => {
    event.stopPropagation();
    if (!userId || campaign.user_id !== userId || busyCampaignIdRef.current === campaign.id) return;
    const confirmed = window.confirm(`将战役「${campaign.title}」移入${binTitle}？\n\n之后可在该回收站恢复。`);
    if (!confirmed) return;

    // 记下拿掉的那一行与它的位置：失败时只把它放回原处，不整表回滚
    let removed: { row: CampaignCardData; index: number } | null = null;
    const finishMutation = beginMutation();
    setBusyCampaignId(campaign.id);
    if (!comparing) setRows(prev => {
      const index = prev.findIndex(row => row.campaign.id === campaign.id);
      if (index < 0) return prev;
      removed = { row: prev[index], index };
      return prev.filter(row => row.campaign.id !== campaign.id);
    });
    try {
      // 先等后台正在跑的那一场自愈落地再删（最多等 2 s）
      if (!comparing) await waitForCampaignListHeal();
      await deleteCampaign(campaign.id, campaign.user_id);
      if (!comparing) setDeletedCampaigns(current => [
        { ...campaign, deleted_at: new Date().toISOString() },
        ...current.filter(item => item.id !== campaign.id),
      ]);
      toast.success(`战役已移入${binTitle}`);
    } catch (error) {
      const restore = removed as { row: CampaignCardData; index: number } | null;
      if (restore) {
        setRows(prev => {
          if (prev.some(row => row.campaign.id === campaign.id)) return prev;
          const next = [...prev];
          next.splice(Math.min(restore.index, next.length), 0, restore.row);
          return next;
        });
      }
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyCampaignId(null);
      finishMutation();
    }
  }, [userId, beginMutation, setRows, setBusyCampaignId, comparing, binTitle]);

  const handleDeletedOpenChange = async (open: boolean) => {
    setDeletedOpen(open);
    if (!open || !user || comparing) return;
    setDeletedLoading(true);
    try {
      setDeletedCampaigns(await listDeletedCampaigns(user.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setDeletedLoading(false);
    }
  };

  /**
   * 进入 / 离开回收站视图：只改 URL 上的 bin 开关，排序、时间段、散点图等参数原样保留（回收站与正常列表共用它们）。
   * 与排序不同，这里 push 一条 history 记录：浏览器后退就回到进入前的那个视图。
   */
  const setBinView = (next: boolean) => {
    const params = new URLSearchParams(location.search);
    params.delete('scope');
    if (next) params.set(CAMPAIGN_BIN_PARAM, '1');
    else params.delete(CAMPAIGN_BIN_PARAM);
    const search = params.toString();
    nav({ pathname: location.pathname, search: search ? `?${search}` : '' });
  };
  const enterBin = () => {
    setDeletedOpen(false);
    setBinView(true);
  };
  const leaveBin = () => setBinView(false);

  /**
   * 乐观地把一行从当前列表拿掉，返回「放回原处」：失败时只把这一行放回去，不整表回滚
   * （期间别的行可能已经被后台核对更新过）。回收站里的恢复 / 彻底删除共用。
   */
  const removeRowOptimistically = useCallback((campaignId: string) => {
    let removed: { row: CampaignCardData; index: number } | null = null;
    setRows(prev => {
      const index = prev.findIndex(row => row.campaign.id === campaignId);
      if (index < 0) return prev;
      removed = { row: prev[index], index };
      return prev.filter(row => row.campaign.id !== campaignId);
    });
    return () => {
      const restore = removed as { row: CampaignCardData; index: number } | null;
      if (!restore) return;
      setRows(prev => {
        if (prev.some(row => row.campaign.id === campaignId)) return prev;
        const next = [...prev];
        next.splice(Math.min(restore.index, next.length), 0, restore.row);
        return next;
      });
    };
  }, [setRows]);

  /**
   * 回收站卡片上的「恢复」：这一行从回收站消失；正常列表那一份缓存下次进入时按增量读回它（updated_at 变了）。
   * 与卡片上的其他回调一样按引用 memo，不依赖 rows / 正在忙的那一场。
   */
  const handleBinRestoreCampaign = useCallback(async (
    event: MouseEvent<HTMLButtonElement>,
    campaign: TradeCampaign,
  ) => {
    event.stopPropagation();
    if (!userId || campaign.user_id !== userId || busyCampaignIdRef.current === campaign.id) return;
    const finishMutation = beginMutation();
    setBusyCampaignId(campaign.id);
    const putBack = comparing ? null : removeRowOptimistically(campaign.id);
    try {
      // 先等后台正在跑的那一场自愈落地再写（最多等 2 s）；乐观更新已经画上了
      if (!comparing) await waitForCampaignListHeal();
      await restoreCampaign(campaign.id, campaign.user_id);
      if (!comparing) setDeletedCampaigns(current => current.filter(item => item.id !== campaign.id));
      toast.success('战役已恢复，回到正常列表可以看到');
    } catch (error) {
      putBack?.();
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyCampaignId(null);
      finishMutation();
    }
  }, [userId, beginMutation, removeRowOptimistically, setBusyCampaignId, comparing]);

  /** 回收站卡片上的「彻底删除」：二次确认的措辞与已删除战役弹窗里的一致。 */
  const handleBinPurgeCampaign = useCallback(async (
    event: MouseEvent<HTMLButtonElement>,
    campaign: TradeCampaign,
  ) => {
    event.stopPropagation();
    if (!userId || campaign.user_id !== userId || busyCampaignIdRef.current === campaign.id) return;
    const confirmed = window.confirm(
      comparing
        ? `永久移除${sectionLabel}战役「${campaign.title}」？\n\n这场战役将无法恢复，${section === 'instant' ? '筛选鱼中的卖出记录' : '监测库中的原始结果'}仍保留。`
        : `永久删除战役「${campaign.title}」？\n\n此操作无法恢复；原始交易记录不会被删除。`,
    );
    if (!confirmed) return;
    const finishMutation = beginMutation();
    setBusyCampaignId(campaign.id);
    const putBack = comparing ? null : removeRowOptimistically(campaign.id);
    try {
      if (!comparing) await waitForCampaignListHeal();
      await permanentlyDeleteCampaign(campaign.id, campaign.user_id);
      if (!comparing) setDeletedCampaigns(current => current.filter(item => item.id !== campaign.id));
      toast.success('战役已永久删除');
    } catch (error) {
      putBack?.();
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyCampaignId(null);
      finishMutation();
    }
  }, [userId, beginMutation, removeRowOptimistically, setBusyCampaignId, comparing, section, sectionLabel]);

  const handleCampaignDetailsToggle = useCallback((
    event: MouseEvent<HTMLButtonElement>,
    campaignId: string,
  ) => {
    event.stopPropagation();
    setExpandedCampaignIds(current => {
      const next = new Set(current);
      if (next.has(campaignId)) next.delete(campaignId);
      else next.add(campaignId);
      return next;
    });
  }, []);

  const handleRestoreCampaign = async (campaign: TradeCampaign) => {
    if (!user || campaign.user_id !== user.id || deletedBusyId) return;
    const finishMutation = beginMutation();
    setDeletedBusyId(campaign.id);
    // 回收站视图里这一行就在列表上：恢复后它从回收站消失，不把恢复的行插进当前（回收站的）列表
    const putBack = binView && !comparing ? removeRowOptimistically(campaign.id) : null;
    try {
      if (!comparing) await waitForCampaignListHeal();
      await restoreCampaign(campaign.id, campaign.user_id);
      if (!comparing) setDeletedCampaigns(current => current.filter(item => item.id !== campaign.id));
      if (!binView && !comparing) {
        const details = await getCampaignFullData(campaign.id);
        const exitPriceCorrections = await fetchLegExitPriceCorrections(
          details.campaign.symbol,
          details.legs,
          details.tradeRecords,
        );
        const restoredRow = buildCampaignCardData(details, exitPriceCorrections);
        setRows(current => [restoredRow, ...current.filter(item => item.campaign.id !== campaign.id)]);
      }
      toast.success('战役已恢复');
    } catch (error) {
      putBack?.();
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setDeletedBusyId(null);
      finishMutation();
    }
  };

  const handlePermanentDeleteCampaign = async (campaign: TradeCampaign) => {
    if (!user || campaign.user_id !== user.id || deletedBusyId) return;
    const confirmed = window.confirm(
      comparing
        ? `永久移除${sectionLabel}战役「${campaign.title}」？\n\n这场战役将无法恢复，${section === 'instant' ? '筛选鱼中的卖出记录' : '监测库中的原始结果'}仍保留。`
        : `永久删除战役「${campaign.title}」？\n\n此操作无法恢复；原始交易记录不会被删除。`,
    );
    if (!confirmed) return;
    setDeletedBusyId(campaign.id);
    // 回收站视图里这一行就在列表上：先拿掉，写入结束后以远端为准核对一次
    const finishMutation = binView ? beginMutation() : null;
    const putBack = binView && !comparing ? removeRowOptimistically(campaign.id) : null;
    try {
      if (!comparing) await waitForCampaignListHeal();
      await permanentlyDeleteCampaign(campaign.id, campaign.user_id);
      if (!comparing) setDeletedCampaigns(current => current.filter(item => item.id !== campaign.id));
      toast.success('战役已永久删除');
    } catch (error) {
      putBack?.();
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setDeletedBusyId(null);
      finishMutation?.();
    }
  };

  /**
   * 排序行：「排序方式」标签之后按 SORT_OPTIONS 的次序左对齐依次排开，两条短分隔线分出三组（见 SORT_DIVIDERS_BEFORE）。
   * 按钮以 option.value 作 key，这里按 key 取。
   */
  const renderSortRow = (buttons: ReactElement[]) => [
    <span key="__label" className="mr-1 inline-flex h-7 shrink-0 select-none items-center gap-1.5 pr-1 font-medium text-foreground/70">
      <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 opacity-80" />
      排序方式
    </span>,
    ...buttons.flatMap(button => {
      const mode = button.key as CampaignSortMode;
      return SORT_DIVIDERS_BEFORE.has(mode)
        ? [<span key={`__divider-${mode}`} aria-hidden="true" data-testid={`campaign-sort-divider-${mode}`} className="mx-1 hidden h-4 w-px shrink-0 bg-border sm:block" />, button]
        : [button];
    }),
  ];

  /**
   * 排序链：多级时出现在排序行下方，「① 镜像止盈 ↓ › ② 加仓效用 ↓ ×  ⓘ 清除」。
   * 点某一级的名称或箭头切换它的方向，× 移除这一级，「清除」只保留第一级；只有一级时不出现（界面与原来相同）。
   * 行首与排序行同样是图标 + 四个字的标签，各级从排序行第一个按钮的位置开始排。
   * 窄屏放不下一行时：标签只留图标、图标后与「清除」前各收 4px（390 宽的手机上两级连同 ⓘ、清除正好一行排下）；
   * 各级连同前面的「›」、ⓘ 连同「清除」各自成组折行，
   * 折下去的那行与 ① 对齐（标签右边整块是一个折行区），「›」不会孤零零挂在行尾。
   */
  /**
   * 分组统计表：一组一行（分档时一档一行），列是场数、胜率、平均 b，再加后面各级在本组的读数概况。
   * 第一级不分档时组名本身就是它的读数，第一级那一列不再重复。
   * 神奇的 b的平均值就是「平均 b」那一列（b 即神奇的 b），链上有神奇的 b时不再另起一列（【用户要求】不重复）。
   */
  const renderSortGroupStats = () => {
    const firstMode = sortChain[0].mode;
    const levelColumns = sortChain
      .map((level, index) => ({ level, index }))
      .filter(({ level, index }) => (index > 0 || sortBinning != null) && level.mode !== 'alpha' && level.mode !== 'time' && level.mode !== 'captureRate' && level.mode !== 'magicB');
    const total = sortGroupStats.reduce(
      (sum, group) => ({
        count: sum.count + group.count,
        payoffCount: sum.payoffCount + group.payoffCount,
        outcomeCount: sum.outcomeCount + group.outcomeCount,
        wins: sum.wins + group.wins,
        payoffSum: sum.payoffSum + (group.meanPayoff ?? 0) * group.payoffCount,
      }),
      { count: 0, payoffCount: 0, outcomeCount: 0, wins: 0, payoffSum: 0 },
    );
    const winRate = (wins: number, count: number) => (count > 0 ? `${Math.round((wins / count) * 100)}%` : '—');
    const cell = 'px-1.5 py-1 text-right font-mono tabular-nums whitespace-nowrap';
    return (
      <div data-testid="sort-chain-stats" className="mt-2 border-b border-border/50 pb-2">
        <div className="mb-1 font-medium text-foreground/80">排序后的分组统计</div>
        <div className="overflow-x-auto">
          <table className="w-max min-w-full border-collapse text-[10px] text-muted-foreground">
            <thead>
              <tr className="border-b border-border/50 text-foreground/70">
                <th className="px-1.5 py-1 text-left font-medium">
                  <span className={`${SORT_LEVEL_BADGE} ${SORT_LEVEL_BADGE_FIRST} mr-1`}>1</span>{SORT_LABEL_BY_MODE[firstMode]}
                </th>
                <th className={`${cell} font-medium`}>场数</th>
                <th className={`${cell} font-medium`}>胜率</th>
                <th className={`${cell} font-medium`}>平均 b</th>
                {levelColumns.map(({ level, index }) => (
                  <th key={level.mode} className={`${cell} font-medium`}>
                    <span className={`${SORT_LEVEL_BADGE} ${index === 0 ? SORT_LEVEL_BADGE_FIRST : SORT_LEVEL_BADGE_THEN} mr-1`}>{index + 1}</span>
                    {SORT_LABEL_BY_MODE[level.mode]}
                    <div className="font-normal text-muted-foreground/70">{sortGroupLevelStatCaption(level.mode)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortGroupStats.map((group, groupIndex) => (
                <tr key={groupIndex} data-testid={`sort-chain-stats-row-${groupIndex + 1}`} className="border-b border-border/30">
                  <td className="px-1.5 py-1 text-left whitespace-nowrap text-foreground/80">
                    {formatSortGroupKey(firstMode, group.key, sortBinning?.thresholds ?? null)}
                  </td>
                  <td className={cell}>{group.count}</td>
                  <td className={cell}>{winRate(group.wins, group.outcomeCount)}</td>
                  <td className={cell}>{formatMeanPayoff(group.meanPayoff)}</td>
                  {levelColumns.map(({ level, index }) => (
                    <td key={level.mode} className={cell}>{formatSortGroupLevelStat(level.mode, group.levels[index])}</td>
                  ))}
                </tr>
              ))}
              {sortGroupStats.length > 1 && (
                <tr data-testid="sort-chain-stats-total" className="text-foreground/80">
                  <td className="px-1.5 py-1 text-left font-medium">合计</td>
                  <td className={cell}>{total.count}</td>
                  <td className={cell}>{winRate(total.wins, total.outcomeCount)}</td>
                  <td className={cell}>{formatMeanPayoff(total.payoffCount ? total.payoffSum / total.payoffCount : null)}</td>
                  {levelColumns.map(({ level }) => <td key={level.mode} className={cell} />)}
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-1 text-[10px] text-muted-foreground/70">
          组的先后与列表相同。胜率 = b &gt; 0 的场数 ÷（b &gt; 0 与 b &lt; 0 的场数），持平单（镜像后自由静态最大回撤退出）不计；平均值只数本组算得出这一项的战役。
        </div>
        {sortCrossTabs.map((crossTab, offset) => crossTab && renderSortCrossTab(crossTab, offset + 1))}
        {/* 区间怎么读（含不含端点、档界从哪来）：一行很小的脚注 */}
        {(sortBinning || sortCrossTabs.some(crossTab => crossTab?.thresholds)) && (
          <div data-testid="sort-chain-quartile-note" className="mt-2 text-[9px] leading-snug text-muted-foreground/60">
            注：与 0 相关的指标（神奇的 b、首仓涨跌幅、首仓涨跌幅倍数、加仓效用、算术期望、几何期望）以 0 为界，负的一侧与正的一侧各按场数对半分，负值永不与正值同档；预期回撤按四分位分；仓位放大以 1.00x 为界，没有放大的（≤ 1.00x）自成一档，放大了的按场数三等分。档界按当前列表算，就是那一档里最小的读数（0 除外）。「≥ x」含 x；「a ~ b」含 a、不含 b；「&lt; x」不含 x。
          </div>
        )}
      </div>
    );
  };

  /**
   * 交叉表：行是第一级的档（与上面分组统计同一套、同一顺序），列是这一级按整张列表分出的档。
   * 格子默认只显示占本行的比例、底色也按该比例深浅；点击百分比时原位切换为对应场数。
   */
  const renderSortCrossTab = (crossTab: SortCrossTab, levelIndex: number) => {
    const firstMode = sortChain[0].mode;
    const label = SORT_LABEL_BY_MODE[crossTab.mode];
    const columnLabel = (column: SortCrossTabColumn) => (column.kind === 'missing'
      ? '算不出'
      : formatSortGroupKey(crossTab.mode, column, crossTab.thresholds));
    const cell = 'px-1.5 py-1 text-right font-mono tabular-nums whitespace-nowrap';
    const grandTotal = crossTab.totals.reduce((sum, count) => sum + count, 0);
    const missingIndex = crossTab.columns.findIndex(column => column.kind === 'missing');
    const presentTotal = grandTotal - (missingIndex >= 0 ? crossTab.totals[missingIndex] : 0);
    return (
      <div key={crossTab.mode} data-testid={`sort-chain-crosstab-${levelIndex + 1}`} className="mt-3">
        <div className="mb-1 font-medium text-foreground/80">
          <span className={`${SORT_LEVEL_BADGE} ${SORT_LEVEL_BADGE_FIRST} mr-1`}>1</span>{SORT_LABEL_BY_MODE[firstMode]}
          <span className="mx-1 text-muted-foreground/60">×</span>
          <span className={`${SORT_LEVEL_BADGE} ${SORT_LEVEL_BADGE_THEN} mr-1`}>{levelIndex + 1}</span>{label}
          <span className="ml-1 font-normal text-muted-foreground">的分布（占本档）</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-max min-w-full border-collapse text-[10px] text-muted-foreground">
            <thead>
              <tr className="border-b border-border/50 text-foreground/70">
                <th className="px-1.5 py-1 text-left font-medium">{SORT_LABEL_BY_MODE[firstMode]} ＼ {label}</th>
                {crossTab.columns.map((column, index) => (
                  <th key={index} className={`${cell} font-medium`}>{columnLabel(column)}</th>
                ))}
                <th className={`${cell} font-medium`}>合计</th>
              </tr>
            </thead>
            <tbody>
              {crossTab.rows.map((row, rowIndex) => (
                <tr key={rowIndex} data-testid={`sort-chain-crosstab-${levelIndex + 1}-row-${rowIndex + 1}`} className="border-b border-border/30">
                  <td className="px-1.5 py-1 text-left whitespace-nowrap text-foreground/80">
                    {formatSortGroupKey(firstMode, row.key, sortBinning?.thresholds ?? null)}
                  </td>
                  {row.counts.map((count, index) => {
                    const share = row.count > 0 ? count / row.count : 0;
                    const cellId = `${levelIndex}-${rowIndex}-${index}`;
                    const countRevealed = revealedSortCountCell === cellId;
                    return (
                      <td
                        key={index}
                        className={cell}
                        data-distribution-share={count > 0 ? share.toFixed(4) : undefined}
                        style={count > 0 ? { backgroundColor: `rgba(240, 185, 11, ${sortCrossTabHeatOpacity(share).toFixed(3)})` } : undefined}
                      >
                        {count > 0 ? (
                          <button
                            type="button"
                            data-testid={`sort-chain-crosstab-${levelIndex + 1}-cell-${rowIndex + 1}-${index + 1}`}
                            aria-label={countRevealed
                              ? `${Math.round(share * 100)}%，对应 ${count} 场；点击恢复百分比`
                              : `${Math.round(share * 100)}%，点击查看对应数量`}
                            title={countRevealed ? '点击恢复百分比' : '点击查看对应数量'}
                            onClick={() => setRevealedSortCountCell(current => current === cellId ? null : cellId)}
                            className="inline-flex min-h-5 min-w-8 items-center justify-end rounded px-1 font-mono text-[10px] tabular-nums text-foreground/85 transition-colors hover:bg-background/35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70"
                          >
                            {countRevealed ? `${count} 场` : `${Math.round(share * 100)}%`}
                          </button>
                        ) : <span aria-hidden="true">—</span>}
                      </td>
                    );
                  })}
                  <td className={`${cell} text-foreground/80`}>{row.count}</td>
                </tr>
              ))}
              <tr data-testid={`sort-chain-crosstab-${levelIndex + 1}-total`} className="text-foreground/80">
                <td className="px-1.5 py-1 text-left font-medium">合计</td>
                {crossTab.totals.map((count, index) => <td key={index} className={cell}>{count}</td>)}
                <td className={cell}>{grandTotal}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="mt-1 text-[10px] text-muted-foreground/70">
          {crossTab.thresholds
            ? `${label}的四档按整张列表里算得出的 ${presentTotal} 场统一分（档界是那一档里最小的读数；与 0 相关的指标以 0 为界、正负两侧各对半），各行才能直接比较；`
            : `${label}按读数分列；`}
          底色越深，这一格占本行的比例越大；「算不出」是这一项算不出的战役。
        </div>
      </div>
    );
  };

  const renderSortChainBar = () => (
    <div
      data-testid="sort-chain"
      role="group"
      aria-label="多级排序"
      className={`order-2 flex items-start gap-x-1 border-t border-border/40 py-1.5 text-[10px] text-muted-foreground ${CAMPAIGN_COLUMNS_FRAME} ${CAMPAIGN_COLUMNS_INSET}`}
    >
      <span aria-hidden="true" data-testid="sort-chain-label" className="mr-1 inline-flex h-7 shrink-0 select-none items-center gap-1.5 pr-1 font-medium text-foreground/70 max-sm:pr-0 sm:h-6">
        <ListOrdered className="h-3.5 w-3.5 opacity-80" />
        <span className="max-sm:hidden">多级排序</span>
      </span>
      <div data-testid="sort-chain-levels" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1">
      {sortChain.map((level, index) => {
        const label = SORT_LABEL_BY_MODE[level.mode];
        const first = index === 0;
        const following = !first && level.follow === true;
        const directionText = following
          ? `双向：完整沿用第 ${index} 级排序（${sortDirectionLabel(level.direction, level.mode)}）`
          : sortDirectionLabel(level.direction, level.mode);
        const toggleHint = first ? '点击切换方向' : '点击依次切换：双向 → 降序 → 升序';
        const arrowTone = first ? 'text-[#C98500] dark:text-[#F0B90B]' : SORT_THEN_ARROW;
        const effect = sortLevelEffects[index];
        const effective = !following && effect != null && effect.sorted > 0;
        const effectText = following ? '沿用上级' : effective ? `${effect.sorted} 场` : '未起作用';
        const effectTitle = following
          ? `第 ${index + 1} 级「${label}」使用双向：完整沿用第 ${index} 级的排序，不以${label}打乱上一级同档内的先后`
          : effect ? describeSortLevelEffect(index + 1, label, effect) : '';
        return (
          <span key={level.mode} className="inline-flex shrink-0 items-center gap-1">
            {index > 0 && <span aria-hidden="true" className="select-none px-0.5 text-[12px] leading-none text-muted-foreground/45 max-sm:hidden">›</span>}
            <span
              data-testid={`sort-chain-level-${index + 1}`}
              data-sort-mode={level.mode}
              data-sort-direction={level.direction}
              className={`inline-flex shrink-0 items-stretch overflow-hidden rounded border ${first ? SORT_CHAIN_CHIP_FIRST : SORT_CHAIN_CHIP_THEN}`}
            >
              <button
                type="button"
                data-testid={`sort-chain-toggle-${index + 1}`}
                data-sort-follow={following ? 'true' : undefined}
                aria-label={`第 ${index + 1} 级：${label}，${directionText}；${toggleHint}`}
                title={`第 ${index + 1} 级：按${label}${directionText}；${toggleHint}，双击或右键看分组统计`}
                onClick={event => { if (event.detail > 1) return; handleSortLevelToggle(index); }}
                // 双击看统计：第一击已切了一步，这里倒退一步再打开，排序不变
                onDoubleClick={event => { handleSortLevelToggle(index, -1); openFormulaPopover(event, 'sortChain'); }}
                onContextMenu={event => openFormulaPopover(event, 'sortChain')}
                className={`${SORT_CHAIN_CONTROL} gap-1 pl-1 pr-1.5 hover:bg-[#F0B90B]/10`}
              >
                <span aria-hidden="true" className={`${SORT_LEVEL_BADGE} ${first ? SORT_LEVEL_BADGE_FIRST : SORT_LEVEL_BADGE_THEN}`}>{index + 1}</span>
                <span>{label}</span>
                {level.direction === 'desc'
                  ? <ArrowDown aria-hidden="true" className={`h-3 w-3 ${arrowTone}`} />
                  : <ArrowUp aria-hidden="true" className={`h-3 w-3 ${arrowTone}`} />}
                {following && <span aria-hidden="true" data-testid={`sort-chain-follow-${index + 1}`} className="-ml-0.5 text-[9px] text-muted-foreground/60">双向</span>}
              </button>
              {/* 附注是可聚焦的按钮：悬停看提示，点它（手机上没有悬停）或回车打开 ⓘ，明细在 ⓘ 的「当前」段里 */}
              {first && sortBinning && (
                <button
                  type="button"
                  data-testid="sort-chain-binned"
                  aria-label={describeSortBinningTitle(label, directionText, sortBinning)}
                  title={describeSortBinningTitle(label, directionText, sortBinning)}
                  onClick={event => { if (event.detail > 1) return; openFormulaPopover(event, 'sortChain'); }}
                  className={`${SORT_CHAIN_NOTE} ${SORT_CHAIN_NOTE_BINNED} hover:bg-[#F0B90B]/10`}
                >
                  分档
                </button>
              )}
              {!following && level.mode === 'time' && (
                <button
                  type="button"
                  title="按北京时间自然日分组"
                  onClick={event => openFormulaPopover(event, 'sortChain')}
                  className={`${SORT_CHAIN_NOTE} ${SORT_CHAIN_NOTE_BINNED} hover:bg-[#F0B90B]/10`}
                >
                  按天
                </button>
              )}
              {!first && effect && (
                <button
                  type="button"
                  data-testid={`sort-chain-effect-${index + 1}`}
                  aria-label={effectTitle}
                  title={effectTitle}
                  onClick={event => { if (event.detail > 1) return; openFormulaPopover(event, 'sortChain'); }}
                  className={`${SORT_CHAIN_NOTE} ${effective ? SORT_CHAIN_NOTE_EFFECT : SORT_CHAIN_NOTE_IDLE} hover:bg-[#F0B90B]/10`}
                >
                  {effectText}
                </button>
              )}
              <button
                type="button"
                data-testid={`sort-chain-remove-${index + 1}`}
                aria-label={`移除第 ${index + 1} 级「${label}」`}
                title={first
                  ? `移除第 1 级「${label}」：第 2 级升为第一级，进不进列表改由它决定`
                  : `移除第 ${index + 1} 级「${label}」`}
                onClick={event => { if (event.detail > 1) return; handleSortLevelRemove(index, event.detail === 0); }}
                className={`${SORT_CHAIN_CONTROL} w-6 justify-center border-l border-[#F0B90B]/20 text-muted-foreground/60 hover:bg-foreground/[0.06] hover:text-foreground sm:w-5`}
              >
                <X aria-hidden="true" className="h-2.5 w-2.5" />
              </button>
            </span>
          </span>
        );
      })}
      <span className="inline-flex shrink-0 items-center">
      <Popover
        open={formulaPopover === 'sortChain'}
        onOpenChange={open => handleFormulaPopoverChange('sortChain', open)}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="sort-chain-info"
            aria-label="多级排序的规则"
            title="多级排序的规则"
            onClick={event => toggleFormulaPopover(event, 'sortChain')}
            className={`${SORT_CHAIN_CONTROL} ml-0.5 w-6 justify-center rounded text-muted-foreground/50 hover:bg-foreground/[0.04] hover:text-foreground/80`}
          >
            <Info aria-hidden="true" className="h-3 w-3" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={POPOVER_COLLISION_PADDING}
          data-testid="sort-chain-popover"
          style={sortGroupStats.length ? { width: `${sortStatsPopoverWidthRem}rem` } : undefined}
          className={`${sortGroupStats.length ? '' : 'w-80'} border-border bg-card p-3 text-[11px] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto ${POPOVER_VIEWPORT_MAX_W}`}
        >
          <div className="font-medium text-foreground">多级排序</div>
          {sortGroupStats.length > 0 && renderSortGroupStats()}
          <div data-testid="sort-chain-rules" className="mt-2 space-y-1 text-muted-foreground">
            <div>第一级决定哪些战役进列表，与只按它排时同一口径。</div>
            <div>第一级打平时按第二级比较，再打平看第三级……各级都打平后，按第一级原有的并列规则收尾。</div>
            <div>第二级起算不出的战役留在本档、排到本档末尾（不论升序还是降序），封面照常显示「—」。</div>
            <div>多级排序中的操作时间按北京时间的自然日比较。同一天内再看下一级。只有操作时间一级时，按具体时间排序。</div>
            <div>第一级是连续数值指标且链上不止一级时，先把列表分成四档，同档内按后面各级排：与 0 相关的指标（神奇的 b、首仓涨跌幅、首仓涨跌幅倍数、加仓效用、算术期望、几何期望）以 0 为界，负的一侧与正的一侧各按场数对半分（恰好为 0 的归正的一侧），负值永不与正值同档；预期回撤按四分位分；仓位放大以 1.00x 为界，没有放大的（≤ 1.00x）自成一档，放大了的按场数三等分。档界按当前列表算、按封面精度取整，就是那一档里最小的读数（0 除外）。各级都打平再按第一级本身的数值。镜像止盈 / 自评 / 杠杆倍数 / 字母不分数值档。</div>
            <div>第二级起每一级标出本级排了几场：前面各级并列的战役里按这一项分出先后的几场，算不出的留在组尾；「未起作用」= 前面各级没有并列、并列的读数全相同，或并列的都算不出这一项。</div>
            <div>档界与各级的作用见下方「当前」；点排序链上的「分档」「N 场」，或双击、右键任一级，也能打开这里。</div>
            <div>点第一级的名称或箭头切换方向；第二级起点击依次切换「双向 → 降序 → 升序」。新加一级默认“双向”：在上一级同一档内继续严格按上一级原始读数及其升降序排列，不用本级指标打乱；选降序或升序才按本级指标重排。× 移除这一级；「清除」只保留第一级。</div>
            <div>加一级：悬停排序项，点右上角的「+」；手机上长按排序项。单击排序项仍是只按这一项排。</div>
          </div>
          {/* 【复核】档界与「本级排了 N 场」的明细不只放在悬停提示里：手机与键盘也要读得到——一级一行 */}
          {sortChain.length > 1 && (
            <div data-testid="sort-chain-current" className="mt-2 space-y-1 border-t border-border/50 pt-2 text-muted-foreground">
              <div className="font-medium text-foreground/80">当前</div>
              {sortChain.map((level, index) => {
                const label = SORT_LABEL_BY_MODE[level.mode];
                const effect = sortLevelEffects[index];
                const text = index === 0
                  ? (sortBinning ? describeSortBinningTitle(label, sortDirectionLabel(level.direction, level.mode), sortBinning) : null)
                  : (effect ? describeSortLevelEffect(index + 1, label, effect) : null);
                if (!text) return null;
                return (
                  <div key={level.mode} data-testid={`sort-chain-current-level-${index + 1}`} className="flex items-start gap-1.5">
                    <span aria-hidden="true" className={`${SORT_LEVEL_BADGE} mt-[3px] shrink-0 ${index === 0 ? SORT_LEVEL_BADGE_FIRST : SORT_LEVEL_BADGE_THEN}`}>{index + 1}</span>
                    <span className="min-w-0 flex-1 break-words">
                      {text.split('\n').map((line, lineIndex) => <div key={lineIndex}>{line}</div>)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </PopoverContent>
      </Popover>
      <button
        type="button"
        data-testid="sort-chain-clear"
        title="清除后面各级，只保留第一级"
        onClick={event => { if (event.detail > 1) return; handleSortChainClear(event.detail === 0); }}
        className={`${SORT_CHAIN_CONTROL} ml-1 rounded px-1.5 text-muted-foreground/70 hover:bg-foreground/[0.04] hover:text-foreground max-sm:ml-0`}
      >
        清除
      </button>
      </span>
      </div>
    </div>
  );

  /**
   * 批量下载的选择条。宽屏上放在吸顶区里（排序行下方），跟着统计与排序一起吸顶；
   * 窄屏（< 768px）上排序行本身就折成好几行，再叠一条会让吸顶区占掉小半屏，所以放到吸顶区下面、跟着页面滚走，
   * 滚出视野后由底部浮条（已选 N 场 · 退出选择 · 下载选中）接手。两处只挂一份。
   */
  const renderBatchSelectionBar = (detached: boolean) => (
    <div
      ref={selectionBarRef}
      data-testid="campaign-batch-selection-bar"
      role="toolbar"
      aria-label="批量选择战役"
      data-placement={detached ? 'flow' : 'sticky'}
      className={`flex min-h-10 flex-wrap items-center gap-x-1 gap-y-1 bg-[#F0B90B]/[0.045] py-1.5 text-[10px] text-muted-foreground dark:bg-[#F0B90B]/[0.035] ${CAMPAIGN_COLUMNS_FRAME} ${CAMPAIGN_COLUMNS_INSET} ${
        detached
          // 跟着页面滚走的一条：上面贴着吸顶区的下边框；散点图收起时这一节没有下边框，由它自己收口
          ? `order-2 ${metricChartOpen ? '' : 'border-b border-border/80'}`
          : 'order-3 border-t border-[#F0B90B]/20'
      }`}
    >
      <span className="mr-1 inline-flex h-7 shrink-0 select-none items-center gap-1.5 pr-1 font-medium text-foreground/70" role="status" aria-live="polite">
        <ListChecks aria-hidden="true" className="h-3.5 w-3.5 text-[#C98500] dark:text-[#F0B90B]" />
        已选
        <span data-testid="campaign-batch-selected-count" className="font-mono text-[11px] tabular-nums text-foreground">{selectedExportTargets.length}</span>
        场
      </span>
      <span className="mr-1 text-muted-foreground/60">统计与导出同步</span>
      <button type="button" className={BATCH_BAR_BUTTON} onClick={restoreAllCampaigns} title="恢复当前板块全选；统计仍遵循当前筛选与时间段">恢复全选</button>
      <span aria-hidden="true" className="mx-1 hidden h-4 w-px shrink-0 bg-border sm:block" />
      <button
        type="button"
        className={BATCH_BAR_BUTTON}
        onClick={() => setSelectedCampaignIds(new Set(sortedRows.map(row => row.campaign.id)))}
        aria-label={`全选列表（${sortedRows.length}）`}
        title="选中当前完整列表的全部战役，包含其他页（替换现有选择）"
      >
        全选列表<span className="font-mono tabular-nums text-muted-foreground/60">{sortedRows.length}</span>
      </button>
      {metricChartOpen && (
        <button
          type="button"
          className={BATCH_BAR_BUTTON}
          onClick={() => setSelectedCampaignIds(new Set(selectedMetricSeries.points.map(point => point.campaignId)))}
          aria-label={`全选当前图（${selectedMetricSeries.points.length}）`}
          title={`选中「${selectedMetricConfig.label}」图上的全部战役（替换现有选择）`}
        >
          全选当前图<span className="font-mono tabular-nums text-muted-foreground/60">{selectedMetricSeries.points.length}</span>
        </button>
      )}
      <form
        noValidate
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-border/60 bg-background/60 pl-1.5 pr-0.5"
        onSubmit={event => {
          event.preventDefault();
          // 超过列表场数就按全部算（不弹浏览器自带的「值必须小于或等于…」提示）
          if (selectFirstValid) setSelectedCampaignIds(new Set(sortedRows.slice(0, selectFirstNumber).map(row => row.campaign.id)));
        }}
      >
        <label htmlFor="campaign-batch-first-n">前</label>
        <input
          id="campaign-batch-first-n"
          aria-label="选择前几场"
          type="number"
          inputMode="numeric"
          min={1}
          max={Math.max(1, sortedRows.length)}
          value={selectFirstCount}
          onChange={event => setSelectFirstCount(event.target.value)}
          className="h-5 w-10 rounded-sm border border-border/70 bg-background px-1 text-center font-mono text-[10px] tabular-nums text-foreground [appearance:textfield] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span>场</span>
        <button
          type="submit"
          disabled={!selectFirstValid}
          className="ml-0.5 inline-flex h-5 items-center rounded-sm px-1.5 text-foreground/80 transition-colors hover:bg-foreground/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
          title="按列表当前的排序选中前 N 场（替换现有选择）"
        >
          按当前排序选择
        </button>
      </form>
      <button
        type="button"
        disabled={statisticsRows.length === 0}
        className={`${BATCH_BAR_BUTTON} border-transparent`}
        onClick={() => setSelectedCampaignIds(new Set())}
      >
        清空
      </button>
      {selectedOutsideList > 0 && (
        <span
          data-testid="campaign-batch-outside-note"
          title={`进不进列表由排序的第一级「${SORT_LABEL_BY_MODE[primarySort.mode]}」决定：算不出这一项的战役不在列表里`}
          className="inline-flex h-7 items-center text-[#8F6B00] dark:text-[#E8B21C]"
        >
          另有 {selectedOutsideList} 场因当前排序口径未显示，仍保留并排在下载队列末尾
        </span>
      )}
      <span className="ml-auto hidden select-none pr-1.5 text-muted-foreground/55 xl:inline">点卡片或散点增减 · Esc 退出</span>
      <button
        type="button"
        disabled={!selectedExportTargets.length || !campaignRowsComplete}
        onClick={() => openExportDialog('bar')}
        data-testid="campaign-batch-export-open"
        ref={barExportButtonRef}
        className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[#F0B90B] px-2.5 text-[11px] font-medium text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-40 max-xl:ml-auto"
      >
        <Download aria-hidden="true" className="h-3.5 w-3.5" />
        下载选中
        <span className="font-mono tabular-nums">{selectedExportTargets.length}</span>
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* 页眉恰好 57px（h-14 + 1px 下边框）：下方统计 / 排序的吸顶 top-[57px] 与它严丝合缝，吸住时不会被压掉一截。 */}
      <header className="sticky top-0 z-20 bg-background/95 backdrop-blur-sm border-b border-border">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-6">
          <BackButton to="/" />
          <div>
            <h1 className="flex items-center gap-2 text-[14px] font-medium">
              交易战役
              {/* 回收站视图的标识：琥珀色小标签，说明放在悬停提示里 */}
              {binView && (
                <span
                  data-testid="campaign-bin-badge"
                  title="回收站视图：只显示回收站里的战役；统计、时间段、排序、封面与批量下载都与正常列表相同"
                  className="inline-flex h-[18px] items-center gap-1 rounded border border-[#F0B90B]/50 bg-[#F0B90B]/10 px-1.5 text-[10px] font-medium text-[#8F6B00] dark:text-[#F0B90B]"
                >
                  <ArchiveRestore aria-hidden="true" className="h-3 w-3" />
                  {binTitle}
                </span>
              )}
            </h1>
            <p className="text-[11px] text-muted-foreground">{section === 'instant' ? sectionLabel + ' · ' + (instantMode === 'live' ? '实盘' : '模拟') : binView ? '可恢复或彻底移除' : comparing ? sectionLabel + '结果' : '复盘的高层单位'}</p>
          </div>
          <div className="flex-1" />
          {/* 回收站视图下没有「归类历史交易」（新战役不会归类进回收站），换成「返回战役」 */}
          {binView ? (
            <button
              type="button"
              onClick={leaveBin}
              data-testid="campaign-bin-leave"
              className="inline-flex h-8 items-center gap-1 rounded border border-border bg-card px-3 text-[12px] hover:bg-accent"
            >
              <Undo2 className="h-3.5 w-3.5" />
              返回战役
            </button>
          ) : !comparing && (
            <button
              type="button"
              onClick={() => nav('/journal/campaigns/classify')}
              data-testid="campaign-classify-entry"
              className="inline-flex h-8 items-center gap-1 rounded border border-border bg-card px-3 text-[12px] hover:bg-accent"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              归类历史交易
            </button>
          )}
          {/* 回收站图标照旧打开「已删除战役」弹窗；回收站视图下点亮（琥珀）表示当前就在回收站 */}
          <button
            type="button"
            onClick={() => void handleDeletedOpenChange(true)}
            title={binTitle}
            aria-label={`${binTitle}，共 ${deletedCampaigns.length} 场`}
            aria-pressed={binView}
            data-testid="deleted-campaigns-entry"
            className={`inline-flex h-8 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors ${
              binView
                ? 'border-[#F0B90B]/50 bg-[#F0B90B]/10 text-[#8F6B00] hover:bg-[#F0B90B]/20 dark:text-[#F0B90B]'
                : 'border-transparent text-muted-foreground/45 hover:border-border/60 hover:bg-accent hover:text-muted-foreground'
            }`}
          >
            <ArchiveRestore className="h-3.5 w-3.5" />
            {deletedCampaigns.length > 0 && <span>{deletedCampaigns.length}</span>}
          </button>
        </div>
      </header>

      {/* 选择模式下底部留出浮条（bottom-4 + h-10）的高度：翻到列表最末，最后一张卡片的指标行不被浮条压住 */}
      <main className={`mx-auto max-w-[1600px] px-4 py-5 sm:px-6${selectionMode ? ' pb-20' : ''}`}>
        <CampaignSectionControls
          section={section}
          instantMode={instantMode}
          onInstantModeChange={changeInstantMode}
          onSectionChange={next => {
            if (next === section) return;
            const params = new URLSearchParams(location.search);
            params.delete('instantMode');
            params.delete('sell'); params.delete('detector'); params.delete('category');
            params.set('section', next);
            nav({ pathname: '/journal/campaigns', search: params.toString() });
          }}
          monitoring={{ sellFilter, detectorFilter, categoryFilter, plans: comparisonPlans, detectors: comparisonDetectors,
            categories: comparisonCategories, buyFilterLabel: comparisonList.buyFilterLabel, statsOpen: comparisonStatsOpen,
            onFilterChange: changeComparisonFilter, onStatsToggle: () => setComparisonStatsOpen(value => !value) }}
        />
        {comparing && comparisonStatsOpen && <section id="comparison-campaign-overview" aria-label="比较统计"><div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-border/60 bg-card px-3 py-2 font-mono text-[11px]" data-testid="comparison-campaign-results"><span>已卖出 {comparisonReturns.closed} / {comparisonReturns.total}</span><span>盈利 {comparisonReturns.wins} · 亏损 {comparisonReturns.losses}</span>{comparisonReturns.rateSamples < comparisonReturns.closed && <span>收益率样本 {comparisonReturns.rateSamples} 场</span>}<span>平均收益 {comparisonReturns.mean == null ? '—' : `${comparisonReturns.mean > 0 ? '+' : ''}${comparisonReturns.mean.toFixed(2)}%`}</span><span>最差收益 {comparisonReturns.worst == null ? '—' : `${comparisonReturns.worst > 0 ? '+' : ''}${comparisonReturns.worst.toFixed(2)}%`}</span><label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 font-sans text-[11px] text-foreground"><input type="checkbox" checked={excludeOfflineOrManual} onChange={e => setExcludeOfflineOrManual(e.target.checked)} data-testid="toggle-exclude-offline-manual"/><span>剔除离线迟退 / 手动接管单</span>{excludeOfflineOrManual && excludedOfflineOrManualCount > 0 && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-300">已剔除 {excludedOfflineOrManualCount} 场</span>}</label></div><DetectCategoryStats rows={monitoringCategoryRows} active={categoryFilter} onSelect={c => changeComparisonFilter('category', c)}/></section>}
        {!comparing && activeCount > 0 && (
          <button
            type="button"
            data-testid="active-campaigns-banner"
            onClick={() => setBulkCloseOpen(true)}
            title="一键结束进行中的战役"
            className="mb-4 flex w-full items-center gap-2 rounded border border-[#F0B90B]/30 bg-[#F0B90B]/10 px-3 py-2 text-left text-[11px] text-[#F0B90B] transition-colors hover:border-[#F0B90B]/60 hover:bg-[#F0B90B]/20"
          >
            <span className="min-w-0 flex-1">
              你有 {activeCount} 个进行中的战役。每个战役都应该有明确的退出条件——不要让它无限期 active。
            </span>
            <span className="shrink-0 rounded border border-[#F0B90B]/45 px-1.5 py-0.5 text-[10px] font-medium">
              一键结束
            </span>
          </button>
        )}

        {/* 一键结束的确认框：先把「每一场会变成什么」摊开，再动手写库。
            这是一批不可撤销的写入，界面上读到的那一份就是随后落库的那一份。 */}
        <Dialog
          open={bulkCloseOpen}
          onOpenChange={(open) => {
            if (bulkClosing) return; // 写库过程中不许关掉，避免只结了一半却看不见进度
            setBulkCloseOpen(open);
            if (!open) { setIncludeUnsettled(false); setBulkFailures([]); setBulkWarnings([]); }
          }}
        >
          <DialogContent className="max-w-[560px]" data-testid="bulk-close-dialog">
            <DialogHeader>
              <DialogTitle className="text-[14px]">结束进行中的战役</DialogTitle>
              <DialogDescription className="text-[11px] leading-[1.7]">
                状态由本场已实现盈亏推出，不用手选；结束时间取该场最后一笔成交，不是此刻。
              </DialogDescription>
            </DialogHeader>

            <div className="max-h-[46vh] space-y-1 overflow-y-auto pr-0.5">
              {bulkClosePlan.length === 0 && (
                <div className="rounded border border-border bg-muted/25 px-3 py-6 text-center text-[12px] text-muted-foreground">
                  没有属于你的进行中战役
                </div>
              )}
              {bulkClosePlan.map((item) => {
                // 取成局部常量再判别：TS 只对 const 引用做别名收窄，
                // 直接写 item.verdict.kind 会让下面读 unsettledLegCount 时丢掉类型。
                const verdict = item.verdict;
                const unsettled = verdict.kind === 'unsettled';
                const included = !unsettled || includeUnsettled;
                const pnl = item.realizedPnl;
                const pnlTone = pnl == null || pnl === 0
                  ? 'text-foreground/70'
                  : pnl > 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]';
                return (
                  <div
                    key={item.campaign.id}
                    data-testid="bulk-close-row"
                    data-campaign-id={item.campaign.id}
                    data-included={included}
                    className={`rounded border px-2.5 py-1.5 ${included ? 'border-border bg-card' : 'border-dashed border-border/70 bg-muted/20 opacity-60'}`}
                  >
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="min-w-0 flex-1 truncate text-foreground/90">{item.campaign.title}</span>
                      <span className={`shrink-0 font-mono tabular-nums ${pnlTone}`}>
                        {pnl == null ? '—' : `${pnl > 0 ? '+' : ''}${pnl.toFixed(2)}`}
                      </span>
                      <span className="shrink-0 text-muted-foreground/50">→</span>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_STYLES[verdict.status] || 'bg-muted text-muted-foreground'}`}>
                        {BULK_CLOSE_STATUS_LABELS[verdict.status]}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[9px] text-muted-foreground/65">
                      <span className="font-mono tabular-nums">
                        {formatBeijingTime(Date.parse(item.closedAt)).slice(0, 16)}
                      </span>
                      <span className="text-muted-foreground/45">·</span>
                      <span>{CLOSE_TIME_SOURCE_LABELS[item.closedAtSource]}</span>
                      {verdict.kind === 'unsettled' && (
                        <>
                          <span className="text-muted-foreground/45">·</span>
                          <span className="text-[#F0B90B]/85">
                            {verdict.unsettledLegCount > 0
                              ? `还有 ${verdict.unsettledLegCount} 条腿未结算`
                              : '没有已结算的腿'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {unsettledPlan.length > 0 && (
              <label
                data-testid="bulk-close-include-unsettled"
                className="flex cursor-pointer items-start gap-2 rounded border border-border/70 bg-muted/20 px-2.5 py-2 text-[11px] text-muted-foreground"
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-3 w-3 shrink-0 accent-[#F0B90B]"
                  checked={includeUnsettled}
                  onChange={(event) => setIncludeUnsettled(event.target.checked)}
                />
                <span>
                  连同 {unsettledPlan.length} 场未结算的一并标记为「放弃」。
                  <span className="text-muted-foreground/70">它们还有没结算完的腿，给不出盈利或亏损的定性。</span>
                </span>
              </label>
            )}

            {bulkFailures.length > 0 && (
              <div
                data-testid="bulk-close-failures"
                className="space-y-1 rounded border border-[#F6465D]/40 bg-[#F6465D]/10 px-2.5 py-2 text-[11px] text-[#F6465D]"
              >
                <div className="font-medium">{bulkFailures.length} 场没能结束</div>
                {bulkFailures.map(msg => (
                  <div key={msg} className="leading-[1.6] opacity-90">{msg}</div>
                ))}
              </div>
            )}

            {bulkWarnings.length > 0 && (
              <div
                data-testid="bulk-close-warnings"
                className="space-y-1 rounded border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-2.5 py-2 text-[11px] text-[#F0B90B]"
              >
                <div className="font-medium">{bulkWarnings.length} 场的状态已保存，但事件流没写上</div>
                {bulkWarnings.map(msg => (
                  <div key={msg} className="leading-[1.6] opacity-90">{msg}</div>
                ))}
              </div>
            )}

            <DialogFooter>
              <button
                type="button"
                disabled={bulkClosing}
                onClick={() => { setBulkCloseOpen(false); setIncludeUnsettled(false); setBulkFailures([]); setBulkWarnings([]); }}
                className="inline-flex h-8 items-center rounded border border-border bg-card px-3 text-[12px] hover:bg-accent disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="bulk-close-confirm"
                disabled={bulkClosing || bulkCloseTargets.length === 0}
                onClick={() => void handleBulkClose()}
                className="inline-flex h-8 items-center rounded bg-[#F0B90B] px-3 text-[12px] font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {bulkClosing
                  ? '结束中…'
                  : bulkFailures.length > 0
                    ? `重试这 ${bulkCloseTargets.length} 场`
                    : `结束这 ${bulkCloseTargets.length} 场`}
              </button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {campaignRowsCached && !campaignLoadError && (
          <div role="status" className="mb-2 px-1 text-[11px] text-muted-foreground">
            已显示上次缓存的战役，正在后台核对云端数据…
          </div>
        )}
        {(campaignLoadError || failedCount > 0) && (
          <div role="status" className="mb-2 flex items-center gap-3 rounded border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">
            <span>
              {campaignLoadError
                ? `${campaignRowsComplete && sourceRows.length>0 ? '更新失败，保留上次结果。' : '战役读取失败。'}${campaignLoadError}`
                : `${failedCount} 场战役未能更新，统计可能不完整；已有结果已保留。`}
            </span>
            <button type="button" onClick={retryCampaignLoad} disabled={refreshing} className="shrink-0 underline disabled:opacity-50">
              {refreshing ? '重试中…' : '重试'}
            </button>
          </div>
        )}
        {/*
          【用户要求】翻战役时「排序方式」冻结在顶上：吸顶区只在父容器范围内生效，原来它和散点图一起包在 section 里、卡片列表在外面，
          一翻过散点图就跟着滚走。现在吸顶区、散点图、卡片列表同在这一个容器里，整张列表翻到底都吸顶。
        */}
        <div data-testid="campaign-sticky-scope">
            <div
              ref={stickyControlsRef}
              data-testid="campaign-sticky-controls"
              className="sticky top-[57px] z-10 flex w-full flex-col border-y border-border/80 bg-background/95 shadow-[0_8px_16px_-14px_rgba(15,23,42,0.45)] backdrop-blur-md"
            >
            {/* 【用户要求】排序行左对齐：按钮依次排开、间距均匀，两条短分隔线分出「操作时间 · 镜像止盈 ┆ 与封面指标同序的七项 ┆ 其余」三组。
                左右内边距与封面相同（CAMPAIGN_COLUMNS_FRAME / INSET），行首与封面左缘对齐。 */}
            <div data-testid="campaign-list-toolbar" className={`order-2 flex min-w-0 items-center gap-1 border-t border-border/60 py-1.5 ${CAMPAIGN_COLUMNS_FRAME} ${CAMPAIGN_COLUMNS_INSET}`}>
            <div data-testid="campaign-sort-controls"
              className="flex min-h-7 min-w-0 flex-1 flex-nowrap items-center gap-x-0.5 overflow-x-auto whitespace-nowrap text-[10px] text-muted-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">

              {renderSortRow(SORT_OPTIONS.map(option => {
                /** 这一项在排序链上的第几级（0 = 第一级，-1 = 不在链上）。 */
                const level = sortChain.findIndex(item => item.mode === option.value);
                const active = level === 0;
                const inChain = level >= 0;
                const thenLevel = level > 0;
                const direction = inChain ? sortChain[level].direction : 'desc';
                const formula = SORT_FORMULA_BY_MODE[option.value] ?? null;
                const sortChartKey = SORT_CHART_BY_MODE[option.value] ?? null;
                const sortChartConfig = sortChartKey == null
                  ? null
                  : CAMPAIGN_METRIC_CHART_CONFIGS.find(config => config.key === sortChartKey) ?? null;
                const sortChartPointCount = sortChartKey == null
                  ? 0
                  : metricSeriesByKey[sortChartKey].points.length;
                // 「查看散点图」后面的数是图上画得出的点数（涨幅未兑现沿用旧读数时也算在内，与图一致）；计算进度在 aria-label 的「已处理」与图下那一行
                const sortChartCountLabel = PRICE_PATH_MODES.has(option.value)
                  ? `${sortChartPointCount} / ${unrealizedMetricProgress.total}`
                  : String(sortChartPointCount);
                const sortChartActive = sortChartKey != null
                  && metricChartOpen
                  && openSourceKey === sortChartKey;
                const sortChartTestId = sortChartKey === 'odds'
                  ? 'campaign-odds-chart-toggle'
                  : sortChartKey == null
                    ? undefined
                    : `campaign-${sortChartKey}-chart-toggle`;
                /** 多级时链上的每一级（含第一级）都标出级数；单击它会收成只按这一项排、方向不变（见 selectSortMode）。 */
                const chainLevel = inChain && sortChain.length > 1;
                const sortButton = (
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-label={`${option.label}，${sortDirectionLabel(direction, option.value)}排序${chainLevel ? `（第 ${level + 1} 级）` : ''}`}
                    title={chainLevel
                      ? `第 ${level + 1} 级：按${option.label}${sortDirectionLabel(direction, option.value)}${active && sortBinning ? `，${sortBinningPhrase(option.value).short}` : ''}；单击改为只按这一项排（方向不变）${formula ? '；双击或右键查看说明与散点图' : ''}`
                      : `按${option.label}${sortDirectionLabel(direction, option.value)}排序${active ? '；再次单击切换方向' : ''}${formula ? '；双击或右键查看说明与散点图' : ''}`}
                    data-sort-direction={inChain ? direction : undefined}
                    data-sort-level={inChain ? level + 1 : undefined}
                    data-testid={`campaign-sort-${option.value}`}
                    onClick={(event) => {
                      if (event.detail > 1) return;
                      // 触屏长按刚把它加成了下一级：松手时的这次单击不再当作「只按这一项排」
                      if (consumeSortLongPress(event)) return;
                      // 键盘在「+」上连按两下：第一下加层后焦点交给本项排序按钮，第二下不能把刚建好的链收成单级
                      if (event.detail === 0 && sortDoubleClickFollowsAppend(option.value)) return;
                      sortChainBeforeClickRef.current = sortChain.length > 1 ? { mode: option.value, chain: sortChain } : null;
                      setFormulaPopover(null);
                      handleSortChange(option.value);
                    }}
                    onDoubleClick={(event) => {
                      // 双击的是右上角的「+」（第一击已加层）：只算加一级，不顺带打开说明
                      if (sortDoubleClickFollowsAppend(option.value)) {
                        event.preventDefault();
                        return;
                      }
                      // 多级时双击看说明：把第一击收掉的排序链还原
                      const before = sortChainBeforeClickRef.current;
                      sortChainBeforeClickRef.current = null;
                      if (before && before.mode === option.value) applySortChain(before.chain);
                      if (formula) openFormulaPopover(event, formula);
                    }}
                    onContextMenu={(event) => {
                      // 触屏长按（安卓会顺带弹出 contextmenu）是加层，不是看说明
                      if (sortLongPressActive()) {
                        event.preventDefault();
                        return;
                      }
                      if (formula) openFormulaPopover(event, formula);
                    }}
                    {...sortLongPressHandlers(option.value, !inChain)}
                    className={`inline-flex h-7 shrink-0 select-none items-center gap-0.5 whitespace-nowrap rounded border px-0.5 transition-[color,background-color,border-color,box-shadow] duration-150 [-webkit-touch-callout:none] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 ${
                      active
                        ? 'border-border bg-card font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.08)] dark:border-foreground/15 dark:bg-accent'
                        : thenLevel
                          ? SORT_THEN_BUTTON
                          : 'border-transparent text-muted-foreground/75 hover:border-border/60 hover:bg-foreground/[0.04] hover:text-foreground/85'
                    }`}
                  >
                    <span>{option.label}</span>
                    {/* 图标位宽度固定：有公式的档平时显示 Σ，选中后同一个位置换成方向箭头；
                        没有公式的档（操作时间 / 杠杆倍数 / 字母）平时也留一个同宽的空位——切换排序时按钮宽度不变，整行不会重排、双击不会落到隔壁。 */}
                    {(formula || inChain) ? (
                      <span aria-hidden="true" data-testid={`campaign-sort-${option.value}-icon`} className="inline-flex w-3 shrink-0 justify-center">
                        {!inChain
                          ? <Sigma className="h-2.5 w-2.5 opacity-30" />
                          : direction === 'desc'
                            ? <ArrowDown className={`h-3 w-3 ${active ? 'text-[#C98500] dark:text-[#F0B90B]' : SORT_THEN_ARROW}`} />
                            : <ArrowUp className={`h-3 w-3 ${active ? 'text-[#C98500] dark:text-[#F0B90B]' : SORT_THEN_ARROW}`} />}
                      </span>
                    ) : (
                      <span aria-hidden="true" data-testid={`campaign-sort-${option.value}-icon`} className="inline-flex w-3 shrink-0" />
                    )}
                  </button>
                );
                /**
                 * 每一项外面包一层（不占尺寸）：右上角挂一个悬停才出现的「+」（加为下一级），多级时同一个角上标出第几级。
                 * 只有一级时这一层什么也不画，排序行与原来逐像素相同。
                 */
                const wrapSortItem = (content: ReactElement) => (
                  <span key={option.value} data-sort-item={option.value} className={`group/sort relative inline-flex shrink-0${hiddenMinorSortModes.has(option.value) ? ' hidden' : ''}`}>
                    {content}
                    {!inChain && (
                      <button
                        type="button"
                        data-testid={`sort-chain-add-${option.value}`}
                        aria-label={`把「${option.label}」加为第 ${sortChain.length + 1} 级排序`}
                        // 单级且第一级是连续指标：加层后第一级会分档，提示里说清怎么分
                        title={sortChain.length === 1 && isContinuousSortMode(sortChain[0].mode)
                          ? `加为第 2 级：${SORT_LABEL_BY_MODE[sortChain[0].mode]}${sortBinningPhrase(sortChain[0].mode).phrase}后，同档内再按${option.label}排`
                          : `加为第 ${sortChain.length + 1} 级：前面各级打平时，再按${option.label}排`}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (event.detail > 1) return;
                          setFormulaPopover(null);
                          markSortJustAppended(option.value);
                          handleSortAppend(option.value, event.detail === 0);
                        }}
                        // 「+」是这一项的一部分：右键同样看说明与散点图（不弹浏览器菜单、不加层）
                        onContextMenu={formula ? event => openFormulaPopover(event, formula) : undefined}
                        className={SORT_ADD_BUTTON}
                      >
                        <Plus aria-hidden="true" strokeWidth={3} className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {inChain && sortChain.length > 1 && (
                      <span
                        aria-hidden="true"
                        data-testid={`sort-chain-rank-${option.value}`}
                        className={`pointer-events-none absolute -right-1 -top-1 ${SORT_LEVEL_BADGE} ${active ? SORT_LEVEL_BADGE_FIRST : SORT_LEVEL_BADGE_THEN}`}
                      >
                        {level + 1}
                      </span>
                    )}
                  </span>
                );
                if (!formula) {
                  return wrapSortItem(sortButton);
                }
                return wrapSortItem(
                <Popover
                  open={formulaPopover === formula}
                  onOpenChange={open => handleFormulaPopoverChange(formula, open)}
                >
                  <PopoverAnchor asChild>{sortButton}</PopoverAnchor>
                  <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-80 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                    {OVERVIEW_EXTRA_SORT_MODES.includes(option.value as OverviewExtraSortMode) && (
                      <div className="space-y-2">
                        <div className="font-medium text-foreground">{option.label}计算说明</div>
                        <div>{OVERVIEW_SORT_DETAILS[option.value as OverviewExtraSortMode].formula}</div>
                        <div className="text-muted-foreground">与盈亏概览使用同一读数；缺值排在末尾，不使用 0 代替缺失数据。</div>
                      </div>
                    )}
                    {formula === 'captureRate' ? (
                      <>
                        <div className="font-medium text-foreground">盈亏比计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">{PAYOFF_RATIO_FORMULA}</div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>初始最大预期亏损：</div>
                          <div className="rounded border border-border/60 px-2 py-1.5 font-mono leading-relaxed text-foreground/85">
                            Lᵢ = 主力开仓名义仓位 × max（|开仓价 − 对冲 A 价|，|开仓价 − 对冲 B 价|）÷ 开仓价
                          </div>
                          <div>主力开仓名义仓位为入场时 M 加镜像的真实全暴露；后续加仓、重入和反向对冲不计入。</div>
                          <div>使用与本场已实现 P&L 同源的结算净盈亏；盈利为正，亏损保留负号。没有加仓同样计算。</div>
                        </div>
                      </>
                    ) : formula === 'expectedDrawdownPct' ? (
                      <>
                        <div className="font-medium text-foreground">预期回撤计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          dᵢ = max（|主力开仓价 − 初始对冲 A 价|，|主力开仓价 − 初始对冲 B 价|）÷ 主力开仓价 × 100%
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>取初始对冲 A/B 中离主力开仓价更远的风险边界；只有一个有效价格时使用该价格。</div>
                          <div>历史战役优先使用保存的原始委托快照，缺失时才回退到角色记录。</div>
                          <div>缺少主力开仓价或所有初始对冲价格的战役不参与排序。</div>
                        </div>
                      </>
                    ) : formula === 'arithmeticExpectancy' ? (
                      <>
                        <div className="font-medium text-foreground">单场算术期望计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          Eᵢ = P(赢) × bᵢ −（1 − P(赢)）
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div className="rounded border border-border/60 px-2 py-1.5 leading-relaxed text-foreground/85">
                            <div><span className="font-medium">方法一（读数括号外）</span>：bᵢ = 盈亏比 = 已实现净盈亏 ÷ 初始最大预期亏损 L₀。</div>
                            <div><span className="font-medium">方法二（读数括号内）</span>：bᵢ = 神奇的 b（理论）= 几何仓位（理论）× 相对涨幅。</div>
                            <div>排序、分档与散点图按方法一；方法二只作理论对照，算不出时不写括号。</div>
                          </div>
                          <div>P(赢) 统一取 50%，不随账户实时胜率变动。</div>
                          <div>读数只由 bᵢ 决定，是无量纲模型值，不是实际净收益。</div>
                          <div>没有实际加仓或公式依据不完整、无法计算 b 的战役不参与排序。</div>
                        </div>
                      </>
                    ) : formula === 'geometricExpectancy' ? (
                      <>
                        <div className="font-medium text-foreground">几何期望计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">{GEOMETRIC_GROWTH_FORMULA}</div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div className="rounded border border-border/60 px-2 py-1.5 leading-relaxed text-foreground/85">
                            <div>{GEOMETRIC_GROWTH_METHOD_ONE}</div>
                            <div>{GEOMETRIC_GROWTH_METHOD_TWO}</div>
                            <div>{GEOMETRIC_GROWTH_METHOD_THREE}</div>
                          </div>
                          <div>{GEOMETRIC_GROWTH_RULE}</div>
                          <div>{GEOMETRIC_GROWTH_MISSING_RULE}</div>
                          <div>例：盈亏比 25.00 → 方法一 = 1 + 0.1 × 25.00 = <span className="text-foreground">3.50</span>；相对涨幅 8.00×、几何仓位 3.00x → b = 24.00，方法二 = 3.40；几何仓位（理论）2.50x → b = 20.00，方法三 = 3.00。读数写成「3.50（3.40/3.00）」。亏损的战役照常算：盈亏比 −0.80 → 0.92。</div>
                          <div>原「几何增长」与「几何期望」本质一样，已合并为几何期望（不再取 max(0, …)，亏光以上的亏损也照实算）。统计概览的几何期望是这些单场读数的几何平均。</div>
                          <div>详情、封面、排序、散点图与导出共用同一份计算；按两位小数排序、分档，以 1.00 为界。</div>
                        </div>
                      </>
                    ) : formula === 'mainPriceChangeSort' ? (
                      <>
                        <div className="font-medium text-foreground">主力首仓涨跌幅计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          首仓涨跌幅ᵢ = s ×（平仓价 − 开仓价）÷ 开仓价 × 100%
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div className="rounded border border-border/60 px-2 py-1.5 font-mono leading-relaxed text-foreground/85">
                            s = +1（主多）/ −1（主空）；开仓价 = 主力最有利的一笔；平仓价 = 主力平仓时有对冲锁住行情则取最早那张对冲的开仓价，否则取主力平仓价
                          </div>
                          <div>开仓价取主力（main_open，没有才取 reentry_main）各笔里最有利的那个：主多最低、主空最高。{PRICE_CHANGE_EXIT_RULE_TEXT}开平价与详情页 Legs 表同源（含 1 分钟 K 线平仓价校正）。</div>
                          <div>按主力方向计：空单价格跌了为正，与盈亏同号。</div>
                          <div>
                            例：主多 100 → 112，首仓涨跌幅 = (112 − 100) ÷ 100 = <span className="text-foreground">+12.00%</span>；
                            主空 50 → 47，首仓涨跌幅 = −1 × (47 − 50) ÷ 50 = <span className="text-foreground">+6.00%</span>。
                          </div>
                          <div>主力都还没平仓（没有平仓价）的战役显示「—」，不参与排序与散点图。</div>
                        </div>
                      </>
                    ) : formula === 'mainPriceEfficiencySort' ? (
                      <>
                        <div className="font-medium text-foreground">首仓涨跌幅倍数计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          ηᵢ = 首仓涨跌幅ᵢ ÷ 预期回撤ᵢ
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>预期回撤：</div>
                          <div className="rounded border border-border/60 px-2 py-1.5 font-mono leading-relaxed text-foreground/85">
                            dᵢ = max（|主力开仓价 − 初始对冲 A 价|，|主力开仓价 − 初始对冲 B 价|）÷ 主力开仓价 × 100%
                          </div>
                          <div>首仓涨跌幅与预期回撤都是价格层面的百分数，相除得到倍数：价格走出了几个「预期回撤」。</div>
                          <div>
                            例：主力涨了 12%、入场到对冲边界 4%，ηᵢ = 12 ÷ 4 = <span className="text-foreground">+3.00</span>；
                            价格朝反方向走 −2%，ηᵢ = −2 ÷ 4 = <span className="text-foreground">−0.50</span>。
                          </div>
                          <div>主力未平仓，或缺少主力开仓价 / 初始对冲 A/B 价格（算不出预期回撤）的战役不参与排序与散点图。</div>
                        </div>
                      </>
                    ) : formula === 'unrealizedPriceChangePctSort' ? (
                      <>
                        <div className="font-medium text-foreground">涨幅未兑现计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          涨幅未兑现ᵢ = 峰值涨幅ᵢ − 首仓涨跌幅ᵢ
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>峰值涨幅按主力方向取持有窗口内最有利的 K 线极值：主多取最高价，主空取最低价。</div>
                          <div>主力未平仓或历史 K 线暂未加载时显示「—」。</div>
                          <div>0% 表示峰值行情全部兑现；数值越高，代表最终没有兑现的有利涨幅越多。</div>
                        </div>
                      </>
                    ) : formula === 'addEfficiencySort' ? (
                      <>
                        <div className="font-medium text-foreground">加仓效用计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          加仓效用ᵢ = bᵢ ÷ |ηᵢ|
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          {/* 两个式子各自不断行，只在「；」之后换行：不会把「首仓涨跌幅ᵢ」拆成「首仓涨跌幅」和另起一行的「ᵢ」 */}
                          <div className="rounded border border-border/60 px-2 py-1.5 font-mono leading-relaxed text-foreground/85">
                            <span className="whitespace-nowrap">ηᵢ = 首仓涨跌幅ᵢ ÷ 预期回撤ᵢ</span>
                          </div>
                          <div className="rounded border border-border/60 px-2 py-1.5 leading-relaxed text-foreground/85">
                            <div><span className="font-medium">方法一（读数括号外）</span>：bᵢ = 盈亏比 = 已实现净盈亏 ÷ 初始最大预期亏损 L₀。</div>
                            <div><span className="font-medium">方法二（读数括号内）</span>：bᵢ = 神奇的 b（理论）= 几何仓位（理论）× 相对涨幅。</div>
                            <div>排序、分档与散点图按方法一；方法二只作理论对照，算不出时不写括号。</div>
                          </div>
                          <div>这是几何指标与原始行情风险倍数的比较，不是实际净盈利的放大倍数。</div>
                          <div>
                            例：bᵢ = +6.00、ηᵢ = +3.00，加仓效用 = 6 ÷ 3 = <span className="text-foreground">+2.00</span>。
                          </div>
                          <div>只算做过加仓且 b 有完整依据的战役。<span className="text-foreground">分母取绝对值、正负跟随 b</span>：例 −3 ÷ |−2| = −1.50。首仓涨跌幅倍数显示为 0.00 时分母过小不算；缺失项不参与排序与散点图，封面显示「—」。</div>
                        </div>
                      </>
                    ) : formula === 'addCountSort' ? (
                      <>
                        <div className="font-medium text-foreground">加仓次数排序口径</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          加仓次数 = 这场战役里真的成交过的加仓腿条数
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>与「加仓效用」判断有没有加仓同一个口径：带成交记录、或腿上已有结算结果的加仓腿才算，只挂了单、没成交的不算。</div>
                          <div>没有加仓的战役记 0，照样进入排序；同次数再按盈亏比、自评、操作时间排。</div>
                        </div>
                      </>
                    ) : formula === 'magicBSort' ? (
                      <>
                        <div className="font-medium text-foreground">神奇的 b 计算公式</div>
                        <div className="mt-2"><MagicBMethodFormulas /></div>
                        <div className="mt-2 space-y-1 text-muted-foreground"><div>{MAGIC_B_RULE}</div><div>详情、封面、排序、散点图与导出共用完整精度的 b。没有实际加仓，或任一公式依据缺失时显示「—」，不以净结算值补齐。</div></div>
                      </>
                    ) : formula === 'executionWearSort' ? (
                      <>
                        <div className="font-medium text-foreground">L_磨损计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">{EXECUTION_WEAR_FORMULA}</div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div className="rounded border border-border/60 px-2 py-1.5 leading-relaxed text-foreground/85">
                            {EXECUTION_WEAR_COMPONENTS.map(part => <div key={part}>{EXECUTION_WEAR_COMPONENT_RULES[part]}</div>)}
                          </div>
                          <div>读数写总的 L_磨损（与盈亏比同一单位：÷ L₀），括号里是两部分相加：中途对冲的损益 + 最终对冲磨损（{EXECUTION_WEAR_COMPONENTS.slice(1).map(part => EXECUTION_WEAR_COMPONENT_LABEL[part]).join('、')}），例如「-0.35（-0.30-0.05）」；任一部分为 0 时括号不写。</div>
                          <div>{EXECUTION_WEAR_RULE}</div>
                          <div>排序、分档按封面读数，以 0 为界：负的一侧与正的一侧各按场数对半分。</div>
                        </div>
                      </>
                    ) : formula === 'unitRiseSort' || formula === 'unitProfitSort' || formula === 'positionProfitSort' ? (
                      <>
                        <div className="font-medium text-foreground">{formula === 'unitRiseSort' ? '单位涨幅' : formula === 'unitProfitSort' ? '单位利润' : '仓位利润'}计算公式</div>
                        <div className="mt-2 space-y-1 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          <div className={formula === 'unitRiseSort' ? '' : 'text-muted-foreground'}>{UNIT_RISE_FORMULA}</div>
                          <div className={formula === 'unitProfitSort' ? '' : 'text-muted-foreground'}>{UNIT_PROFIT_FORMULA}</div>
                          <div className={formula === 'positionProfitSort' ? '' : 'text-muted-foreground'}>{POSITION_PROFIT_FORMULA}</div>
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>{UNIT_RISE_RULE}</div>
                          <div>{UNIT_PROFIT_RULE}</div>
                          {formula === 'positionProfitSort' && (
                            <div className="rounded border border-border/60 px-2 py-1.5 leading-relaxed text-foreground/85">
                              <div>{POSITION_PROFIT_METHOD_ONE}</div>
                              <div>{POSITION_PROFIT_METHOD_TWO}</div>
                            </div>
                          )}
                          <div>{POSITION_PROFIT_RULE}</div>
                          <div>{UNIT_METRICS_MISSING_RULE}</div>
                          <div>详情、封面、排序、散点图与导出共用同一份计算；排序、分档按封面读数（G 按价格精度，U、W 两位小数）。</div>
                        </div>
                      </>
                    ) : formula === 'positionGeometricMultipleTheoreticalSort' ? (
                      <><div className="font-medium text-foreground">几何仓位（理论）计算公式</div><div className="mt-2 font-mono">{POSITION_THEORETICAL_FORMULA}</div><p className="mt-2">{LEG_THEORETICAL_FACTOR_HINT}</p><p>αf 为首次减仓币数 ÷ 初始主力与镜像总币数；无减仓取 0。详情、排序与散点图共用同一读数。</p></>
                    ) : formula === 'positionGeometricMultipleSort' || formula === 'effectivePriceChangePctSort' ? (
                      <>
                        <div className="font-medium text-foreground">{formula === 'positionGeometricMultipleSort' ? '几何仓位' : '相对涨幅'}计算公式</div>
                        {formula === 'positionGeometricMultipleSort' && <p className="mt-2">几何仓位，即仓位几何累积倍数。</p>}
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          {formula === 'positionGeometricMultipleSort' ? POSITION_GEOMETRIC_FORMULA : EFFECTIVE_PRICE_CHANGE_FORMULA}
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          {formula === 'positionGeometricMultipleSort'
                            ? <><div>{POSITION_GEOMETRIC_ALPHA_RULE}</div><div>最初的 1 对应初始主力与镜像总币量；先乘首次减仓保留比例，再乘实际加仓因子。若另有减仓或重新入场，不等同于最终持仓倍数。</div><div className="border-t border-border/60 pt-2"><span className="font-medium text-foreground">几何仓位（理论）</span><p className="font-mono">{POSITION_THEORETICAL_FORMULA}</p><p>{LEG_THEORETICAL_FACTOR_HINT}</p></div></>
                            : <><div>{EFFECTIVE_PRICE_CHANGE_RULE}</div><div>{PRICE_CHANGE_EXIT_RULE_TEXT}</div><div>没有加仓、主力尚未平仓、缺少 F / Kₘ / E / K初 或 E − K初 不大于 0 时不计算。按倍数显示公式比值，b 直接使用该比值。</div></>}
                          <div>详情、封面、排序与散点图共用同一份计算；按两位小数排序、分档。缺少有效依据时显示「—」。</div>
                        </div>
                      </>
                    ) : formula === 'positionAmplificationSort' ? (
                      <>
                        <div className="font-medium text-foreground">仓位放大计算公式</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          仓位放大ᵢ =（主方向总名义仓位ᵢ − 镜像止盈名义仓位ᵢ）÷ 初始开仓名义仓位ᵢ
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>两项都是<span className="text-foreground">名义仓位（开仓价 × 币量），单位 USDT</span>，不是币量，也不是保证金；结果是倍数。</div>
                          <div>分子从主方向已成交腿的名义合计中扣除镜像止盈仓位；分母保留最初主力与镜像总敞口。挂单与反向对冲不计；它是累计名义，不是某一刻同时持有的最大仓位。</div>
                          <div>
                            例：主力开仓 100,000 USDT，之后加仓两次共 250,000 USDT，仓位放大 = 350,000 ÷ 100,000 = <span className="text-foreground">3.50x</span>。
                          </div>
                          <div>扣除镜像后可以低于 1.00x，照样进入排序；读不出初始开仓名义仓位或镜像扣除依据时不进入这一档排序。同倍数再按盈亏比、自评、操作时间排。</div>
                          <div>排序、分档与散点图都按封面的两位小数读；1.00x 表示扣除镜像后的累计名义等于初始总敞口。</div>
                        </div>
                      </>
                    ) : formula === 'importanceSort' ? (
                      <>
                        <div className="font-medium text-foreground">自评排序口径</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          自评 = 手动选择的五点评分（1 非常差 · 2 很差 · 3 一般 · 4 很好 · 5 非常好）
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>排序直接使用每场战役当前保存的自评分。</div>
                          <div>未评的战役按 0 处理；同分再按客观操作时间排序。再点一次已选的那一档即清除自评。</div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-medium text-foreground">镜像止盈排序口径</div>
                        <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                          已实现·盈利 ＞ 已实现·持平 ＞ 已实现·亏损 ＞ 未实现·盈利 ＞ 未实现·持平 ＞ 未实现·亏损
                        </div>
                        <div className="mt-2 space-y-1 text-muted-foreground">
                          <div>先判断镜像止盈委托是否真正成交，再按实际盈亏比分档（|b| ≤ 0.1 记中性）；盈亏比缺失时沿用实际净盈亏正负，共六档。</div>
                          <div>成交与否是第一层：这套动作首先要考核的是「镜像止盈到底有没有生效」，赚亏是在那之后的事。</div>
                          <div>相同结果再按客观操作时间排序。</div>
                        </div>
                      </>
                    )}
                    {sortChartKey != null && sortChartConfig != null ? (
                      <div className="mt-3 border-t border-border/55 pt-2">
                        <button
                          type="button"
                          data-testid={sortChartTestId}
                          aria-expanded={sortChartActive}
                          aria-controls="campaign-odds-scatter-panel"
                          aria-label={PRICE_PATH_MODES.has(option.value)
                            ? `${sortChartActive ? '收起' : '查看'}${sortChartConfig.label}散点图，已处理 ${unrealizedMetricProgress.processed} / ${unrealizedMetricProgress.total} 场，可绘制 ${sortChartPointCount} 场`
                            : `${sortChartActive ? '收起' : '查看'}${sortChartConfig.label}散点图，共 ${sortChartPointCount} 场`}
                          title={`${sortChartActive ? '收起' : '查看'}${sortChartConfig.label}散点图`}
                          disabled={sortChartPointCount === 0 && !PRICE_PATH_MODES.has(option.value)}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleMetricChartToggle(sortChartKey);
                            setFormulaPopover(null);
                          }}
                          className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[9px] transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                            sortChartActive
                              ? 'border-[#F0B90B]/25 bg-[#F0B90B]/5 text-foreground/70'
                              : 'border-transparent text-muted-foreground/45 hover:border-border/70 hover:bg-muted/45 hover:text-foreground/70'
                          }`}
                        >
                          <ChartScatter aria-hidden="true" className="h-3 w-3" />
                          <span>{sortChartActive ? '收起散点图' : '查看散点图'}</span>
                          <span className="text-muted-foreground/45">{sortChartCountLabel}</span>
                        </button>
                      </div>
                    ) : null}
                  </PopoverContent>
                </Popover>,
              );
              }))}
            </div>
            <div data-testid="campaign-list-toolbar-actions" className="flex shrink-0 items-center gap-1 border-l border-border/40 pl-1">
              {/* 【用户要求】不常用的指标折在这里：很小、很淡的「›」，点开排序行与封面多出这几项，「‹」收起 */}
              <button
                type="button"
                data-testid="campaign-minor-metrics-toggle"
                role="switch"
                aria-checked={showMinorMetrics}
                aria-label={showMinorMetrics ? '收起不常用指标' : '展开不常用指标'}
                aria-expanded={showMinorMetrics}
                title={`${showMinorMetrics ? '收起' : '展开'}不常用指标：${MINOR_METRICS_NAMES}`}
                onClick={toggleMinorMetrics}
                className={`${MINOR_TOGGLE_CLASS} h-7 w-6 shrink-0`}
              >
                {showMinorMetrics ? '‹' : '›'}
              </button>
              {/* 次要操作默认折叠：只保留淡色更多符号，键盘仍可聚焦。 */}
              <Popover open={actionsOpen} onOpenChange={setActionsOpen}>
                <PopoverTrigger asChild>
                  <button
                    ref={batchToggleRef}
                    type="button"
                    data-testid="campaign-actions-toggle"
                    aria-label="选择与导出"
                    data-selection-mode={selectionMode}
                    title={summaryExportPending ? '导出正在准备数据，点击查看操作' : '更多操作：批量选择、统计样本与导出'}
                    className={`ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-transparent transition-colors hover:border-border/60 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 ${selectionMode || summaryExportPending ? 'text-[#B7860B]' : 'text-muted-foreground/40 hover:text-foreground/80 focus-visible:text-foreground/80'}`}
                  >
                    <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={6} collisionPadding={POPOVER_COLLISION_PADDING} aria-label="导出与下载操作" className={`w-44 p-1.5 ${POPOVER_VIEWPORT_MAX_W}`}>
              <button
                type="button"
                data-testid="campaign-export-xlsx"
                disabled={!campaignRowsComplete || selectedDisplayRows.length === 0 || summaryExportPending}
                title={summaryExportPending
                  ? '正在补齐峰值涨幅、涨幅未兑现与动态最大回撤，完成后自动下载'
                  : campaignRowsComplete
                  ? `导出 Excel 汇总表：当前时间段里的已选 ${selectedDisplayRows.length} 场战役，一场一行，排序方式与盈亏概览的全部参数（数值不带单位，便于做相关性分析）`
                  : '战役还在加载，全部读完后才能导出'}
                onClick={() => { setActionsOpen(false); void handleExportSummaryXlsx(); }}
                className="flex h-8 w-full items-center gap-2 rounded px-2 text-xs text-foreground/80 hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FileSpreadsheet aria-hidden="true" className="h-3 w-3" />
                {summaryExportPending ? '准备数据…' : '导出 Excel'}
              </button>
              {summaryExportPending ? (
                <>
                  <button type="button" data-testid="campaign-export-xlsx-available" className="flex h-8 w-full items-center rounded px-2 text-xs text-muted-foreground hover:bg-muted/70" title="立即导出已选战役，尚未加载的新指标留空" onClick={() => { setActionsOpen(false); void handleExportSummaryXlsx(true); }}>导出现有数据</button>
                  <button type="button" className="flex h-8 w-full items-center rounded px-2 text-xs text-muted-foreground hover:bg-muted/70" onClick={() => { setActionsOpen(false); setSummaryExportPending(false); }}>取消等待</button>
                </>
              ) : null}
              <button
                type="button"
                aria-pressed={selectionMode}
                data-testid="campaign-batch-select-toggle"
                disabled={!campaignRowsComplete}
                title={campaignRowsComplete
                  ? selectionMode ? '退出选择模式（Esc）；已选的战役保留' : '默认全选；勾选卡片或点击散点调整统计样本，也可批量导出 PNG'
                  : '战役还在加载，全部读完后才能调整选择'}
                onClick={() => { setActionsOpen(false); setSelectionMode(current => !current); }}
                className={`flex h-8 w-full items-center gap-2 rounded border border-transparent px-2 text-xs transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-40 ${
                  selectionMode
                    ? 'border-[#F0B90B]/45 bg-[#F0B90B]/10 font-medium text-[#8F6B00] dark:text-[#E8B21C]'
                    : 'text-foreground/80 hover:bg-muted/70'
                }`}
              >
                {selectionMode ? <X aria-hidden="true" className="h-3 w-3" /> : <ListChecks aria-hidden="true" className="h-3 w-3" />}
                {selectionMode ? '退出选择' : '批量选择'}
              </button>
                </PopoverContent>
              </Popover>
            </div>
            </div>
            {sortChain.length > 1 && renderSortChainBar()}
            {selectionMode && !narrowViewport && renderBatchSelectionBar(false)}
            <div
              data-testid="campaign-metrics-strip"
              className={`order-1 flex flex-wrap items-center gap-x-0.5 gap-y-1 bg-[#F0B90B]/[0.04] py-2 text-[10px] text-muted-foreground dark:bg-[#F0B90B]/[0.035] ${CAMPAIGN_COLUMNS_FRAME} ${CAMPAIGN_COLUMNS_INSET}`}
            >
              <span className="mr-1.5 inline-flex h-7 shrink-0 select-none items-center gap-1.5 border-r border-[#F0B90B]/25 pr-3 font-medium text-[#8F6B00] dark:text-[#E8B21C]">
                <Activity aria-hidden="true" className="h-3.5 w-3.5" />
                统计概览
              </span>
            {statisticsRows.length !== scopedRows.length && <button type="button"
              data-testid="campaign-statistics-selection" disabled={!campaignRowsComplete} onClick={() => setSelectionMode(true)}
              title="当前概览只统计已选样本；点击调整选择，可恢复全选"
              className="mr-1 inline-flex h-7 items-center gap-1 rounded px-1.5 text-[10px] text-[#8F6B00] hover:bg-[#F0B90B]/[0.08] dark:text-[#E8B21C]">
              已选 {statisticsRows.length} / {scopedRows.length}
            </button>}
            {/* 【用户要求】指标字母表：每个指标一个字母，与 Deep dig 分组标准处同一张表 */}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-metric-letters"
                  className="mr-1.5 inline-flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-[10px] text-muted-foreground hover:bg-[#F0B90B]/[0.08] hover:text-foreground"
                >
                  <Table2 aria-hidden="true" className="h-3 w-3" />指标表
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" side="bottom" sideOffset={4} collisionPadding={POPOVER_COLLISION_PADDING} className={`w-[600px] ${POPOVER_VIEWPORT_MAX_W} max-h-[min(75vh,var(--radix-popover-content-available-height))] overflow-y-auto border-border bg-card p-3`}>
                <div className="mb-2 text-[12px] font-medium text-foreground">指标字母表</div>
                <MetricLetterTable ranges={metricLetterRanges} />
              </PopoverContent>
            </Popover>
            <XmgReference />
            {/**
              * 操作时间段：放在概览最前，因为它决定了后面每一个数的取样范围。
              * 默认「全部」；一旦框了范围，卡片、散点图、导出也跟着一起收窄——
              * 统计说 45 场而下面躺着 230 张卡片，那种页面自己跟自己打架。
              */}
            <Popover
              open={formulaPopover === 'operationRange'}
              onOpenChange={open => handleFormulaPopoverChange('operationRange', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-operation-range"
                  data-range-active={isAllRange(operationRange) ? undefined : 'true'}
                  aria-label={`操作时间段 ${describeOperationRange(operationRange)}，当前 ${scopedRows.length} 场，点击选择时间段`}
                  title="按客观操作时间筛选：统计、卡片与散点图一起收窄"
                  onClick={event => toggleFormulaPopover(event, 'operationRange')}
                  className={`${STAT_TRIGGER} ${
                    isAllRange(operationRange)
                      ? 'border-border/70 bg-background/60'
                      : 'border-[#F0B90B]/45 bg-[#F0B90B]/10 text-[#8F6B00] dark:text-[#E8B21C]'
                  }`}
                >
                  <CalendarRange aria-hidden="true" className="h-3 w-3 opacity-60" />
                  <span className={isAllRange(operationRange) ? STAT_LABEL : ''}>操作时间</span>{' '}
                  <span className={`text-[11px] font-medium tabular-nums ${isAllRange(operationRange) ? 'text-foreground/90' : ''}`}>
                    {describeOperationRange(operationRange)}
                  </span>
                  <ChevronDown aria-hidden="true" className="h-3 w-3 opacity-45" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-72 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">按操作时间段筛选</div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {CAMPAIGN_RANGE_PRESETS.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      data-testid={`campaign-range-preset-${key}`}
                      aria-pressed={activePreset === key}
                      onClick={() => applyOperationRange(presetOperationRange(key, today))}
                      className={`h-6 rounded border px-2 text-[10px] transition-colors ${
                        activePreset === key
                          ? 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#D89B00]'
                          : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                  <input
                    type="date"
                    aria-label="起始日期"
                    max={today}
                    value={operationRange.from ?? ''}
                    onChange={event => applyOperationRange({
                      ...operationRange,
                      from: isValidDayKey(event.target.value) ? event.target.value : null,
                    })}
                    className="h-6 rounded border border-border bg-background px-1 font-mono text-[10px] outline-none"
                  />
                  <span>至</span>
                  <input
                    type="date"
                    aria-label="结束日期"
                    max={today}
                    value={operationRange.to ?? ''}
                    onChange={event => applyOperationRange({
                      ...operationRange,
                      to: isValidDayKey(event.target.value) ? event.target.value : null,
                    })}
                    className="h-6 rounded border border-border bg-background px-1 font-mono text-[10px] outline-none"
                  />
                </div>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <div>
                    当前范围 <span className="text-foreground">{describeOperationRange(operationRange)}</span>，
                    命中 <span className="text-foreground">{scopedRows.length}</span> 场（整表 {rows.length} 场）。
                  </div>
                  <div>按<span className="text-foreground">客观操作时间</span>筛选，不受时间机器的模拟时钟影响；起止两天都算在内。</div>
                  <div>统计概览、战役卡片与散点图读的是同一批战役，所以会一起跟着收窄。</div>
                  {undatedExcludedCount > 0 ? (
                    <div data-testid="campaign-range-undated">
                      另有 {undatedExcludedCount} 场缺少客观操作时间，无从安放，已排除在外。
                    </div>
                  ) : null}
                </div>
                {!isAllRange(operationRange) ? (
                  <button
                    type="button"
                    data-testid="campaign-range-clear"
                    onClick={() => applyOperationRange({ ...ALL_CAMPAIGN_OPERATION_RANGE })}
                    className="mt-2 h-7 w-full rounded border border-border text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    恢复全部
                  </button>
                ) : null}
              </PopoverContent>
            </Popover>
            <span aria-hidden="true" className="mx-1.5 h-4 w-px shrink-0 bg-border" />
            <Popover
              open={formulaPopover === 'validCampaigns'}
              onOpenChange={open => handleFormulaPopoverChange('validCampaigns', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-valid-count"
                  aria-label={accountRecoveryPending?'账号持仓监测记录尚在恢复，统计暂不可用':`有效战役 ${validCampaignCount} 场，其中盈利 ${performance.winCount} 场，亏损 ${performance.lossCount} 场${breakevenCampaignCount > 0 ? `，持平 ${breakevenCampaignCount} 场` : ''}，点击查看最大预期亏损计算说明`}
                  title="点击查看有效战役与最大预期亏损说明"
                  onClick={event => toggleFormulaPopover(event, 'validCampaigns')}
                  className={`${STAT_TRIGGER} border-transparent`}
                >
                  <span className={STAT_LABEL}>有效战役</span>{' '}
                  <span className={`${STAT_VALUE} text-foreground/90`}>{accountRecoveryPending?'—':validCampaignCount}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-96 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">有效战役与最大预期亏损</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono leading-relaxed text-foreground">
                  Lᵢ = 主力开仓名义仓位 × max（|主力开仓价 − 初始对冲 A 价|，|主力开仓价 − 初始对冲 B 价|）÷ 主力开仓价
                </div>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <div>主力开仓名义仓位按初始 M 与镜像 Legs 去重求和，采用镜像 TP 落袋前的真实全暴露；后续加仓、重入和反向对冲不计入。</div>
                  <div>若 A、B 都存在，取离主力开仓价更远的一档；只有一档时使用该档。</div>
                  <div>历史战役优先使用保存的原始委托价，不使用触发成交后的滑点价；旧记录缺失委托快照时，才回退到 Legs、成交记录或事件数据。</div>
                  <div>统计范围：当前板块、筛选和操作时间段内的已选战役。此处有效战役为：已结束，并具备有效已实现净盈亏与初始最大预期亏损的战役。</div>
                  <div>没有加仓的战役同样纳入；缺少有效初始风险或结算净盈亏时不纳入。</div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1 border-t border-border/60 pt-2 text-center">
                  <div><span className="text-muted-foreground">盈利</span><strong className={`ml-1 ${TONE_UP}`}>{performance.winCount}</strong></div>
                  <div><span className="text-muted-foreground">亏损</span><strong className={`ml-1 ${TONE_DOWN}`}>{performance.lossCount}</strong></div>
                  <div><span className="text-muted-foreground">持平</span><strong className="ml-1 text-foreground">{breakevenCampaignCount}</strong></div>
                </div>
              </PopoverContent>
            </Popover>
            <Popover
              open={formulaPopover === 'mirrorTp'}
              onOpenChange={open => handleFormulaPopoverChange('mirrorTp', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-mirror-tp"
                  aria-label={`镜像止盈达成率 ${mirrorTpRateLabel}，实现 ${mirrorTp.achieved} 场（盈利 ${mirrorTp.achievedWin} 场、亏损 ${mirrorTp.achievedLoss} 场），未实现 ${mirrorTp.notAchieved} 场（${mirrorTpNotAchievedRateLabel}），点击查看说明`}
                  title="点击查看镜像止盈达成说明"
                  onClick={event => toggleFormulaPopover(event, 'mirrorTp')}
                  className={`${STAT_TRIGGER} border-transparent`}
                >
                  <span className={STAT_LABEL}>镜像止盈</span>{' '}
                  <span className={`${STAT_VALUE} text-foreground/90`}>{mirrorTpRateLabel}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-96 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">镜像止盈达成统计</div>
                <div className="mt-2 space-y-1 text-muted-foreground">
                  <div>「实现镜像止盈」= 该战役的镜像止盈委托真正成交（触发后进入「已锁定不亏」）。口径为当前范围内已选 {mirrorTp.total} 场战役。</div>
                  <div>达成率 = 实现 ÷ 全部；达成盈利率 = 实现且盈利 ÷ 实现。</div>
                  <div>分档优先按盈亏比 判定：<span className="text-foreground">|b| ≤ 0.1 记为中性档</span>。这是既有的展示阈值，不代表手续费范围或实际净盈亏持平；b 无法计算时，该分档沿用已实现盈亏的正负，仍不据此补算 b。</div>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1 border-t border-border/60 pt-2 text-center">
                  <div><span className="text-muted-foreground">实现</span><strong className="ml-1 text-foreground">{mirrorTp.achieved}</strong><span className="ml-1 text-muted-foreground">（{mirrorTpRateLabel}）</span></div>
                  <div><span className="text-muted-foreground">未实现</span><strong className="ml-1 text-foreground">{mirrorTp.notAchieved}</strong><span className="ml-1 text-muted-foreground">（{mirrorTpNotAchievedRateLabel}）</span></div>
                </div>
                <div className="mt-1 grid grid-cols-3 gap-1 text-center">
                  <div><span className="text-muted-foreground">已实现·盈利</span><strong className={`ml-1 ${TONE_UP}`}>{mirrorTp.achievedWin}</strong></div>
                  <div><span className="text-muted-foreground">已实现·亏损</span><strong className={`ml-1 ${TONE_DOWN}`}>{mirrorTp.achievedLoss}</strong></div>
                  <div><span className="text-muted-foreground">达成盈利率</span><strong className="ml-1 text-foreground">{mirrorTpWinRateLabel}</strong></div>
                </div>
                {/* 未达成那一侧也拆开：「没触发但照样赚了」与「没触发且亏了」是两件事，散点图按这六档分柱。 */}
                <div className="mt-1 grid grid-cols-3 gap-1 text-center" data-testid="campaign-mirror-tp-missed">
                  <div><span className="text-muted-foreground">未实现·盈利</span><strong className={`ml-1 ${TONE_UP}`}>{mirrorTp.notAchievedWin}</strong></div>
                  <div><span className="text-muted-foreground">未实现·亏损</span><strong className={`ml-1 ${TONE_DOWN}`}>{mirrorTp.notAchievedLoss}</strong></div>
                  <div><span className="text-muted-foreground">未实现·持平/进行中</span><strong className="ml-1 text-foreground">{mirrorTp.notAchievedNeutral}</strong></div>
                </div>
                {mirrorTp.achievedNeutral > 0 ? (
                  <div className="mt-1 text-center text-muted-foreground">其中 {mirrorTp.achievedNeutral} 场持平（|b| ≤ 0.1）/ 进行中，未计入盈亏。</div>
                ) : null}
              </PopoverContent>
            </Popover>
            <Popover
              open={formulaPopover === 'winRate'}
              onOpenChange={open => handleFormulaPopoverChange('winRate', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-win-rate"
                  aria-label={`盈利战役 ${performance.winCount} 场，亏损战役 ${performance.lossCount} 场，胜率 ${winRateLabel}`}
                  title="点击查看胜率计算公式"
                  onClick={event => toggleFormulaPopover(event, 'winRate')}
                  className={`${STAT_TRIGGER} border-transparent`}
                >
                  <span className={STAT_LABEL}>胜率</span>{' '}
                  <span className={`${STAT_VALUE} text-foreground/90`}>{winRateLabel}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-72 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">胜率计算公式</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                  P(赢) = 盈利战役数 ÷（盈利战役数 + 亏损战役数）
                </div>
                {performance.winRate != null ? (
                  <div className="mt-2 space-y-1 text-muted-foreground">
                    <div className="font-mono">
                      = {performance.winCount} ÷（{performance.winCount} + {performance.lossCount}）
                    </div>
                    <div className="font-mono text-foreground">= {winRateLabel}</div>
                    <div>统计所有具备有效盈亏比的已结束战役；是否加仓不影响纳入。</div>
                    <div>进行中、盈亏平衡、已删除及分母无效的战役不计入胜负。</div>
                    <div>持平单不计入胜负：已完成镜像、之后回撤触发自由静态最大回撤而退出的战役。</div>
                  </div>
                ) : (
                  <div className="mt-2 text-muted-foreground">当前已选样本没有可计算胜率的已结束战役。</div>
                )}
              </PopoverContent>
            </Popover>
            <Popover
              open={formulaPopover === 'averagePayoffRatio'}
              onOpenChange={open => handleFormulaPopoverChange('averagePayoffRatio', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-average-payoff-ratio"
                  aria-label={`平均盈亏比 ${winPayoffRatioLabel}，盈利战役 ${performance.winCount} 场；亏损战役平均 ${lossPayoffRatioLabel}，${performance.lossCount} 场`}
                  title="点击查看平均盈亏比计算公式"
                  onClick={event => toggleFormulaPopover(event, 'averagePayoffRatio')}
                  className={`${STAT_TRIGGER} border-transparent`}
                >
                  <span className={STAT_LABEL}>平均盈亏比</span>{' '}
                  <span className={`${STAT_VALUE} text-foreground/90`}>{winPayoffRatioLabel}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-72 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">平均盈亏比 计算公式</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">{PAYOFF_RATIO_FORMULA}</div>
                <div className="mt-2 text-muted-foreground">按每场实际净盈亏除以初始最大预期亏损计算，盈利为正，亏损保留负号。</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                  b̄赢 = Σ 盈利战役 bᵢ ÷ 盈利战役数
                </div>
                {performance.payoffRatio != null && payoffRatioSum != null ? (
                  <div className="mt-2 space-y-1 text-muted-foreground">
                    {/* 头条是盈利侧：「赢的时候平均赢多少 R」才是赔率结构里要盯的那个数。
                        亏损侧紧随其后——没有它就只剩一半故事。混合均值降成脚注，但不能删：期望值读的就是它。 */}
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-foreground">盈利战役（{performance.winCount} 场）</span>
                      <span
                        data-testid="campaign-win-payoff-ratio"
                        className={`font-mono text-[12px] font-semibold tabular-nums ${TONE_UP}`}
                      >
                        {formatGroupPayoffRatio(performance.winPayoffRatio)}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span>亏损战役（{performance.lossCount} 场）</span>
                      <span
                        data-testid="campaign-loss-payoff-ratio"
                        className={`font-mono tabular-nums ${TONE_DOWN}`}
                      >
                        {formatGroupPayoffRatio(performance.lossPayoffRatio)}
                      </span>
                    </div>
                    <div className="leading-relaxed">
                      分别为实际盈利与实际亏损战役的平均几何指标 b，按已实现盈亏的正负切分；b 本身不代表净结算的 R 倍数，正负也可能与实际盈亏不同。盈亏持平的战役两侧都不计入。
                      上方那一项只报盈利侧：混合均值会让赢和亏互相抵消，看不出赔率结构。
                    </div>
                    <div>没有实际加仓或缺少公式依据的战役不计入统计；本统计不代表全部战役。</div>

                    <div className="mt-2 border-t border-border/60 pt-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span>混合均值 b̄（全部 {performance.payoffRatioSampleCount} 场）</span>
                        <span
                          data-testid="campaign-mixed-payoff-ratio"
                          className="font-mono tabular-nums text-foreground"
                        >
                          {payoffRatioLabel}
                        </span>
                      </div>
                      <div className="mt-1 font-mono">
                        = {payoffRatioSum.toFixed(2)} ÷ {performance.payoffRatioSampleCount}（亏损以负值原样参与求和）
                      </div>
                      <div className="mt-1 leading-relaxed">期望值那一项读的就是这个混合均值。</div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 text-muted-foreground">当前已选样本没有带有效盈亏比的战役。</div>
                )}
              </PopoverContent>
            </Popover>
            {/* 【用户要求】L_磨损放在盈亏比后面：每场平均为主读数，累计值放在说明中 */}
            <Popover
              open={formulaPopover === 'executionWearStat'}
              onOpenChange={open => handleFormulaPopoverChange('executionWearStat', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-execution-wear-stat"
                  aria-label={`平均磨损 ${executionWearSummary ? formatExecutionWearR(executionWearSummary.mean) : '—'}，点击查看每场均值与累计磨损计算公式`}
                  onClick={event => toggleFormulaPopover(event, 'executionWearStat')}
                  className={`${STAT_TRIGGER} border-transparent`}
                >
                  <span className={STAT_LABEL}>平均磨损</span>{' '}
                  <span className={`${STAT_VALUE} ${statSignTone(executionWearSummary == null ? null : sortBinValue('executionWear', executionWearSummary.mean))}`}>
                    {executionWearSummary ? formatExecutionWearR(executionWearSummary.mean) : '—'}
                  </span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-80 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">平均磨损 · 每场战役</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">平均磨损 = Σ L_磨损ᵢ ÷ 有效战役场数 N</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">Σ L_磨损ᵢ = Σ 中途对冲ᵢ ＋ Σ 最终对冲磨损ᵢ</div>
                {executionWearSummary ? (
                  <div className="mt-2 space-y-1 text-muted-foreground" data-testid="campaign-execution-wear-stat-worked">
                    <div className="font-mono text-foreground">每场平均 {formatExecutionWearR(executionWearSummary.mean)}（{executionWearSummary.count} 场）</div>
                    <div className="font-mono">
                      累计磨损：{formatExecutionWearR(executionWearSummary.hedge)} {executionWearSummary.other < 0 ? '−' : '+'} {Math.abs(executionWearSummary.other).toFixed(2)} = {formatExecutionWearR(executionWearSummary.total)}（{executionWearSummary.count} 场）
                    </div>
                    <div>概览读数为每场战役 L_磨损的算术均值；无磨损的有效战役按 0 参与，缺失值不参与。累计磨损由两部分相加：中途对冲的损益 + 最终对冲磨损（多空平仓价差、对冲委托/成交差、对冲数量差）。取样：当前已选样本里已结束、算得出 L_磨损的战役。</div>
                    <div>{EXECUTION_WEAR_RULE}</div>
                  </div>
                ) : (
                  <div className="mt-2 text-muted-foreground">当前已选样本需要至少一场已结束、算得出 L_磨损的主多战役。</div>
                )}
              </PopoverContent>
            </Popover>
            <Popover
              open={formulaPopover === 'expectedValue'}
              onOpenChange={open => handleFormulaPopoverChange('expectedValue', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-expected-value"
                  className={`${STAT_TRIGGER} border-transparent`}
                  aria-label={`期望值 ${expectedRLabel}，点击查看计算公式`}
                  onClick={event => toggleFormulaPopover(event, 'expectedValue')}
                >
                  <span className={STAT_LABEL}>期望值</span>{' '}
                  <span className={`${STAT_VALUE} ${statSignTone(performance.expectedR)}`}>{expectedRLabel}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-72 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">期望值计算公式</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                  E = Σ bᵢ ÷ N
                </div>
                {performance.expectedWinRate != null && performance.payoffRatio != null && performance.expectedR != null ? (
                  <div className="mt-2 space-y-1 text-muted-foreground">
                    <div>全部有效战役盈亏比 的算术平均，使用每场完整精度数值：</div>
                    <div className="font-mono">
                      = {payoffRatioSum?.toFixed(6)} ÷ {performance.payoffRatioSampleCount}
                    </div>
                    <div className="font-mono text-foreground">= {expectedRLabel}</div>
                    <div>净盈亏为零的战役盈亏比为 0；它们仍计入有效战役数。</div>
                    <div>胜率按同一有效样本池的实际已实现盈亏判定；原盈亏比 b 与已实现净盈亏同号。</div>
                    <div className="mt-2 border-t border-border/60 pt-2 text-foreground">与二结果模型的区别</div>
                    <div className="font-mono">E = P(赢) × b − (1 − P(赢))</div>
                    <div>
                      该式假定只有两个结果：正向结果为 b、另一结果固定为 −1。当前统计使用全部实际盈亏比的样本均值。
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 text-muted-foreground">
                    当前已选样本需要至少一场有有效盈亏比的战役，并且要有可计算的胜率，才能得到期望值。
                  </div>
                )}
              </PopoverContent>
            </Popover>
            <Popover
              open={formulaPopover === 'geometricEdge'}
              onOpenChange={open => handleFormulaPopoverChange('geometricEdge', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-geometric-edge"
                  className={`${STAT_TRIGGER} border-transparent`}
                  aria-label={`几何期望 ${geometricEdgeLabel}，点击查看计算公式`}
                  onClick={event => toggleFormulaPopover(event, 'geometricEdge')}
                >
                  <span className={STAT_LABEL}>几何期望</span>{' '}
                  <span className={`${STAT_VALUE} ${statSignTone(geometricEdgeTone)}`}>
                    {geometricEdgeLabel}
                  </span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-80 border-border bg-card p-3 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="font-medium text-foreground">几何期望 · 每场几何平均</div>
                <div className="mt-2 rounded bg-muted/60 px-2 py-1.5 font-mono text-foreground">
                  几何期望 = (∏ 几何期望ᵢ)^(1/n)，几何期望ᵢ = 1 + 0.1 × bᵢ
                </div>
                {geometricSummary.one.count > 0 || geometricSummary.two.count > 0 || geometricSummary.three.count > 0 ? (
                  <div className="mt-2 space-y-2 text-muted-foreground">
                    <div>
                      它回答：<span className="text-foreground">每场按 {fixedFractionLabel} 下注、把这 n 场依次走一遍，平均每场把本金乘上几倍</span>。
                      与封面上的单场几何期望同一个尺度：1.00 不增不减，&gt; 1 增长，&lt; 1 缩水。读数写成「方法一（方法二/方法三）」，与封面一致。
                    </div>
                    {([
                      ['one', '方法一（读数括号外）', 'bᵢ = 盈亏比'],
                      ['two', '方法二（括号内第一个）', 'bᵢ = 神奇的 b = 相对涨幅 × 几何仓位'],
                      ['three', '方法三（括号内第二个）', 'bᵢ = 神奇的 b（理论）= 相对涨幅 × 几何仓位（理论）'],
                    ] as const).map(([key, title, basis]) => {
                      const summary = geometricSummary[key];
                      return (
                        <section key={key} data-testid={`campaign-geometric-edge-${key}`} className="space-y-0.5 border-t border-border/60 pt-2">
                          <div className="text-foreground">{title}</div>
                          <div>{basis}</div>
                          <div className="font-mono text-foreground">
                            n = {summary.count} 场 · ∏ = {formatGrowthFactor(summary.product)} · 几何平均 = {formatGeometricGrowth(summary.mean)}
                          </div>
                          {summary.ruinCount > 0 ? (
                            <div className="text-[#F6465D]">其中 {summary.ruinCount} 场 b ≤ −10（这一注亏光本金，几何期望ᵢ ≤ 0），连乘与几何平均记为 0。</div>
                          ) : null}
                        </section>
                      );
                    })}
                    <div className="border-t border-border/60 pt-2">
                      取样：当前已选样本里已结束的战役，各方法只数算得出的那几场。不用胜率、也不用平均值，样本是什么就走什么；这是固定 {fixedFractionLabel} 下注的模型值，不是账户实际净收益。
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 text-muted-foreground">当前已选样本需要至少一场已结束、算得出单场几何期望的战役。</div>
                )}
              </PopoverContent>
            </Popover>
            <Popover
              open={formulaPopover === 'asymmetricRisk'}
              onOpenChange={open => handleFormulaPopoverChange('asymmetricRisk', open)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="campaign-asymmetric-risk"
                  className={`${STAT_TRIGGER} border-transparent`}
                  aria-label={`不对称风险，UPR ${formatAsymmetricMetric(asymmetricRisk.upr)}，Omega ${formatAsymmetricMetric(asymmetricRisk.omega)}，点击查看六项指标`}
                  title="点击查看不对称风险指标"
                  onClick={event => toggleFormulaPopover(event, 'asymmetricRisk')}
                >
                  <span className={STAT_LABEL}>不对称风险</span>{' '}
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[10px] text-muted-foreground">UPR</span>{' '}
                    <span className={`${STAT_VALUE} text-foreground/90`}>{formatAsymmetricMetric(asymmetricRisk.upr)}</span>{' '}
                    <span aria-hidden="true" className="text-muted-foreground/50">·</span>{' '}
                    <span className="text-[10px] text-muted-foreground">Ω</span>{' '}
                    <span className={`${STAT_VALUE} text-foreground/90`}>{formatAsymmetricMetric(asymmetricRisk.omega)}</span>
                  </span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={POPOVER_COLLISION_PADDING} className={`w-[min(92vw,38rem)] border-border bg-card p-0 text-[11px] ${POPOVER_VIEWPORT_MAX_W}`}>
                <div className="relative flex items-center justify-between border-b border-border/70 px-4 py-3">
                  <div>
                    <div className="font-medium text-foreground">不对称风险</div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">上行与下行分开计量，完整保留右尾贡献</div>
                  </div>
                  <details
                    data-testid="asymmetric-risk-help"
                    className="group text-[10px] text-muted-foreground"
                  >
                    <summary
                      data-testid="asymmetric-risk-help-toggle"
                      className="cursor-pointer select-none list-none rounded px-1.5 py-1 hover:bg-muted/70"
                    >
                      说明
                    </summary>
                    <div className="absolute right-3 top-12 z-10 max-h-[70vh] w-[min(90vw,36rem)] overflow-y-auto rounded border border-border bg-card p-3 shadow-lg">
                      <div className="font-medium text-foreground">计算口径与符号</div>
                      <div className="mt-1.5 space-y-1 leading-relaxed">
                        <div><span className="font-mono text-foreground">{PAYOFF_RATIO_FORMULA}</span>。只使用与本组胜率相同、属于当前账户且 b 可计算的有效战役；这些指标描述实际净盈亏相对于初始风险的分布。</div>
                        <div><span className="font-mono text-foreground">N</span> = 有效样本数；<span className="font-mono text-foreground">n_win</span> = bᵢ &gt; 0 的正值样本数；<span className="font-mono text-foreground">n_loss</span> = bᵢ ≤ 0 的非正值样本数。</div>
                        <div>不做任何异常值剔除，bᵢ &lt; −1 的数值完整保留。盈亏比为空的已结束战役排除，并在模块脚注明示数量。</div>
                      </div>

                      <div className="mt-3 space-y-2">
                        <div className="rounded border border-border/70 p-2">
                          <div className="font-medium text-foreground">1. DSI 下行纪律系数</div>
                          <div className="mt-1 font-mono text-foreground">DSI = √[Σ(bᵢ² | bᵢ ≤ 0) ÷ n_loss]</div>
                          <div className="mt-1 leading-relaxed">非正 b 样本的均方根，衡量几何指标负向数值的尺度，不代表实际亏损或止损越界。保留既有色阶：≤1.05 绿，1.05–1.15 黄，&gt;1.15 红。</div>
                        </div>

                        <div className="rounded border border-border/70 p-2">
                          <div className="font-medium text-foreground">2. USI 上行保留系数</div>
                          <div className="mt-1 font-mono text-foreground">USI = √[Σ(bᵢ² | bᵢ &gt; 0) ÷ n_win] ÷ [Σ(bᵢ | bᵢ &gt; 0) ÷ n_win]</div>
                          <div className="mt-1 leading-relaxed">正 b 样本的均方根除以其均值，描述几何指标的右尾形态。若所有正值几乎一样，USI 趋近 1；正值越集中于少数大读数，USI 越大。保留既有色阶：≥1.80 绿，1.50–1.80 黄，&lt;1.50 红。</div>
                        </div>

                        <div className="rounded border border-border/70 p-2">
                          <div className="font-medium text-foreground">3. 上行标准差 σ_u</div>
                          <div className="mt-1 font-mono text-foreground">σ_u = √[Σ max(bᵢ, 0)² ÷ N]</div>
                          <div className="mt-1 leading-relaxed">每场只保留正 b，非正值按 0 进入求和，最后除以全部有效战役数 N。它描述几何指标序列的上行尺度，不是实际资金收益波动。</div>
                        </div>

                        <div className="rounded border border-border/70 p-2">
                          <div className="font-medium text-foreground">4. 下行标准差 σ_d</div>
                          <div className="mt-1 font-mono text-foreground">σ_d = √[Σ min(bᵢ, 0)² ÷ N]</div>
                          <div className="mt-1 leading-relaxed">每场只保留负 b，非负值按 0 进入求和，分母仍是全部有效战役数 N。它描述几何指标相对 0 的下行尺度；与只除以 n_loss 的 DSI 不同，不能互换。</div>
                        </div>

                        <div className="rounded border border-border/70 p-2">
                          <div className="font-medium text-foreground">5. UPR 上行潜力比</div>
                          <div className="mt-1 font-mono text-foreground">U1 = Σ max(bᵢ, 0) ÷ N；UPR = U1 ÷ σ_d</div>
                          <div className="mt-1 leading-relaxed">U1 是全样本平均正 b；UPR 将它与负 b 的下行尺度比较。本模块沿用该比值观察几何指标分布，不将其解释成实际资金收益。</div>
                        </div>

                        <div className="rounded border border-border/70 p-2">
                          <div className="font-medium text-foreground">6. Omega 比率</div>
                          <div className="mt-1 font-mono text-foreground">D1 = Σ max(−bᵢ, 0) ÷ N；Omega = U1 ÷ D1</div>
                          <div className="mt-1 leading-relaxed">D1 是全样本平均负 b 的绝对值。Omega 等于 1 表示正 b 总和等于负 b 绝对值总和，不代表实际净结算盈亏平衡。</div>
                        </div>
                      </div>

                      <div className="mt-3 rounded bg-muted/60 p-2 leading-relaxed">
                        <div className="font-medium text-foreground">Sortino 对照与恒等式</div>
                        <div className="mt-1 font-mono text-foreground">Sortino = (U1 − D1) ÷ σ_d</div>
                        <div className="mt-1 font-mono text-foreground">Sortino ≡ UPR − D1 ÷ σ_d</div>
                        <div className="mt-1">系统逐次校验两边是否一致，用来发现样本池、分母或符号口径漂移。</div>
                      </div>

                      <div className="mt-3 border-t border-border/70 pt-2 leading-relaxed">
                        <div className="font-medium text-foreground">空值与样本提示</div>
                        <div className="mt-1">无非正 b 样本时，DSI、σ_d、UPR、Omega、Sortino 显示「—」；无正 b 样本时，USI、σ_u、U1、UPR、Omega 显示「—」。任何除数为 0 也返回「—」，不会显示 ∞。</div>
                        <div className="mt-1">n_loss &lt; 5 或 n_win &lt; 5 时仍显示可计算结果，同时加灰色「样本不足 n=X」角标。</div>
                      </div>
                    </div>
                  </details>
                </div>
                <div className="grid grid-cols-2 gap-px bg-border/60 sm:grid-cols-4">
                  <div className="col-span-1 bg-card px-4 py-3 sm:col-span-2">
                    <div className="text-muted-foreground">UPR 上行潜力比</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{formatAsymmetricMetric(asymmetricRisk.upr, 3)}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">U1 ÷ σ_d，越大越好</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {asymmetricRisk.winCount < 5 ? <span className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">正 b 样本不足 n={asymmetricRisk.winCount}</span> : null}
                      {asymmetricRisk.lossCount < 5 ? <span className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">非正 b 样本不足 n={asymmetricRisk.lossCount}</span> : null}
                    </div>
                  </div>
                  <div className="col-span-1 bg-card px-4 py-3 sm:col-span-2">
                    <div className="text-muted-foreground">Omega 比率</div>
                    <div className="mt-1 text-xl font-semibold text-foreground">{formatAsymmetricMetric(asymmetricRisk.omega, 3)}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">U1 ÷ D1，1 为正负 b 总量平衡</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {asymmetricRisk.winCount < 5 ? <span className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">正 b 样本不足 n={asymmetricRisk.winCount}</span> : null}
                      {asymmetricRisk.lossCount < 5 ? <span className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">非正 b 样本不足 n={asymmetricRisk.lossCount}</span> : null}
                    </div>
                  </div>
                  <div className="bg-card px-4 py-3">
                    <div className="text-muted-foreground">DSI 下行纪律</div>
                    <div className={`mt-1 text-base font-semibold ${dsiTone(asymmetricRisk.dsi)}`}>{formatAsymmetricMetric(asymmetricRisk.dsi, 3)}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">≤1.05 稳定，&gt;1.15 警戒</div>
                    {asymmetricRisk.lossCount < 5 ? <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">样本不足 n={asymmetricRisk.lossCount}</span> : null}
                  </div>
                  <div className="bg-card px-4 py-3">
                    <div className="text-muted-foreground">USI 上行保留</div>
                    <div className={`mt-1 text-base font-semibold ${usiTone(asymmetricRisk.usi)}`}>{formatAsymmetricMetric(asymmetricRisk.usi, 3)}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">≥1.80 健康，&lt;1.50 警戒</div>
                    {asymmetricRisk.winCount < 5 ? <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">样本不足 n={asymmetricRisk.winCount}</span> : null}
                  </div>
                  <div className="bg-card px-4 py-3">
                    <div className="text-muted-foreground">上行标准差 σ_u</div>
                    <div className="mt-1 text-base font-semibold text-foreground">{formatAsymmetricMetric(asymmetricRisk.upsideStandardDeviation, 3)}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">全样本 N 为分母，守住右尾</div>
                    {asymmetricRisk.winCount < 5 ? <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">样本不足 n={asymmetricRisk.winCount}</span> : null}
                  </div>
                  <div className="bg-card px-4 py-3">
                    <div className="text-muted-foreground">下行标准差 σ_d</div>
                    <div className="mt-1 text-base font-semibold text-foreground">{formatAsymmetricMetric(asymmetricRisk.downsideStandardDeviation, 3)}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">全样本 N 为分母，越小越好</div>
                    {asymmetricRisk.lossCount < 5 ? <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">样本不足 n={asymmetricRisk.lossCount}</span> : null}
                  </div>
                </div>
                <div className="space-y-1 border-t border-border/70 px-4 py-3 text-[10px] text-muted-foreground">
                  <div className="grid grid-cols-3 gap-2 font-mono">
                    <span>U1 {formatAsymmetricMetric(asymmetricRisk.upsidePotential, 3)}</span>
                    <span>D1 {formatAsymmetricMetric(asymmetricRisk.downsidePotential, 3)}</span>
                    <span>Sortino {formatAsymmetricMetric(asymmetricRisk.sortino, 3)}</span>
                  </div>
                  <div className="font-mono">
                    校验：Sortino = UPR − D1/σ_d
                    {asymmetricRisk.sortino != null && asymmetricRisk.sortinoIdentityRhs != null
                      ? `（${Math.abs(asymmetricRisk.sortino - asymmetricRisk.sortinoIdentityRhs) < 1e-12 ? '通过' : '异常'}）`
                      : '（—）'}
                  </div>
                  <div>口径：{asymmetricRisk.sampleCount} 场有效战役，其中正 b {asymmetricRisk.winCount} 场 / 非正 b {asymmetricRisk.lossCount} 场</div>
                  {asymmetricRisk.excludedPayoffCount > 0 ? <div>另有 {asymmetricRisk.excludedPayoffCount} 场已结束战役因盈亏比 依据不完整而排除。</div> : null}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          </div>
        {/* 窄屏的批量选择条紧跟吸顶区、随页面滚动（不把吸顶区撑高） */}
        {selectionMode && narrowViewport && renderBatchSelectionBar(true)}
        {/* 散点图收起时，吸顶区自己的下边框就是这一段的收口，不再叠一条 section 下边框。 */}
        <section className={`mb-5 overflow-visible bg-card/40 ${metricChartOpen ? 'border-b border-border/80' : ''}`}>
          <div className="flex w-full flex-col">
          {metricChartOpen ? (
            <div
              ref={metricChartPanelRef}
              id="campaign-odds-scatter-panel"
              data-testid="campaign-odds-scatter-panel"
              // isolate：面板自成层叠上下文。图里提示框（z-20）、合并三角（z-10）只在面板内部比层级，
              // 往下翻时整块面板都在吸顶的统计与排序区（sticky z-10）底下，提示框不会画到吸顶区上面。
              className="order-3 isolate border-t border-border/70 bg-background/35"
              // 点排序项把图滚进视野时，面板顶边停在吸顶区正下方，而不是钻到吸顶区底下
              style={{ scrollMarginTop: CAMPAIGN_PAGE_HEADER_HEIGHT + stickyControlsHeight }}
            >
              <div id="campaign-metric-scatter-view">
                <div className="h-5 px-4 text-right text-[10px] text-muted-foreground" role="status">
                  {unrealizedChartStatus ?? (campaignRowsComplete && refreshing ? '正在更新数据…' : '')}
                </div>
                {familyViewOptions.length > 1 ? (
                  // 视图切换键放在面板层而不是图表表头：空序列时元件只渲染空态、没有表头，
                  // 切换键仍要在。切换直接改键与 URL，不走 toggle（同键会关图）。
                  // 选项由同族配置自动生成：新增一种看法只要多写一条配置，不必再动这里。
                  <div className="flex items-center justify-end px-3 pt-2 sm:px-4">
                    <div
                      role="group"
                      aria-label={`${familySourceLabel}视图`}
                      data-testid={`campaign-${openSourceKey}-view-switch`}
                      className="inline-flex shrink-0 overflow-hidden rounded border border-[color:var(--chart-border)] text-[9px] text-[color:var(--chart-ink-muted)]"
                    >
                      {familyViewOptions.map(option => {
                        const pressed = selectedMetricConfig.key === option.key;
                        return (
                          <button
                            key={option.key}
                            type="button"
                            data-testid={option.viewTestId}
                            aria-pressed={pressed}
                            onClick={() => {
                              if (pressed) return;
                              setMetricChartKey(option.key);
                              updateChartParam(option.key);
                            }}
                            className={`px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] ${
                              pressed
                                ? 'bg-[color:var(--chart-surface-raised)] font-medium text-[color:var(--chart-ink)]'
                                : 'hover:text-[color:var(--chart-ink)]'
                            }`}
                          >
                            {option.viewLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                {!campaignRowsComplete ? (
                  campaignLoadError ? null : (
                    <ChartPreparingPlaceholder
                      testId="campaign-metric-loading"
                      title="正在准备完整散点图…"
                      loaded={campaignLoadProgress.loaded}
                      total={campaignLoadProgress.total}
                      emptyLabel="正在读取战役目录"
                    />
                  )
                ) : unrealizedChartComputing ? (
                  <ChartPreparingPlaceholder
                    testId="campaign-unrealized-chart-computing"
                    title={`正在计算${selectedMetricConfig.label.replace(/(图|分布|时序)$/, '')}…`}
                    loaded={pricePaths.processed}
                    total={pricePaths.total}
                    emptyLabel="正在读取历史行情"
                    hint="第一次要读每场持仓期间的历史行情；算过的战役以后点开就是完整的图"
                  />
                ) : (
                  <MemoCampaignMetricScatterPlot
                    key={`${userId}:${location.key}:${selectedMetricConfig.key}`}
                    viewStateKey={`${userId}:${location.key}:${selectedMetricConfig.key}`}
                    maxBoxHeight={chartMaxBoxHeight}
                    points={selectedMetricSeries.points}
                    metricKey={selectedMetricConfig.key}
                    metricLabel={selectedMetricConfig.label}
                    // 轴上写这一族的名字（「几何期望」），而不是这张图的名字（「几何期望分布」）
                    axisLabel={familySourceLabel}
                    seriesLabel={selectedMetricConfig.seriesLabel}
                    guide={selectedMetricConfig.guide}
                    formatValue={selectedMetricConfig.formatValue}
                    missingValueLabel={selectedMetricConfig.missingValueLabel}
                    excludedMissingValueCount={selectedMetricSeries.excludedMissingValueCount}
                    excludedMissingOperationTimeCount={selectedMetricSeries.excludedMissingOperationTimeCount}
                    colorMode={selectedMetricConfig.colorMode}
                    legacyOddsTestIds={selectedMetricConfig.key === 'odds'}
                    view={selectedMetricConfig.view ?? 'time'}
                    distributionSpec={selectedMetricConfig.distribution}
                    onBack={handleChartBack}
                    onSelectCampaign={handleCampaignOpen}
                    selectionMode={selectionMode}
                    selectedCampaignIds={selectedCampaignIds}
                    onToggleCampaign={toggleExportSelection}
                  />
                )}
              </div>
            </div>
          ) : null}
          </div>
        </section>

        {unrealizedMetricNeeded && campaignRowsComplete && pricePaths.total > 0 ? (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 py-1 text-[11px] text-muted-foreground"
            role="status"
            // 「持续加载中」只跟会进图的未决场次走：进行中战役每次打开都要重读行情，但它本来就不进这张图，不让一张完整的图闪「加载中」
            data-testid={unrealizedChartPending ? 'campaign-unrealized-loading' : 'campaign-unrealized-progress'}
          >
            <span>涨幅未兑现 · 已计算 {unrealizedReadableCount} / {pricePaths.total} 场{unrealizedChartPending ? '，持续加载中' : ''}</span>
            {unrealizedMissingFinalCount > 0 ? <span>{unrealizedMissingFinalCount} 场主力未平仓或缺少最终价格</span> : null}
            {pricePaths.offline ? <span data-testid="campaign-unrealized-offline">当前离线，联网后继续计算</span> : null}
            {pricePaths.retrying > 0 ? <span>{pricePaths.retrying} 场等待自动重试，已有结果可正常查看</span> : null}
            {pricePaths.unavailable.size > 0 ? (
              <>
                <span title={scopedRows.filter(row => pricePaths.unavailable.has(row.campaign.id)).map(row => `${row.campaign.title}：${pricePaths.unavailable.get(row.campaign.id)}`).join('\n')}>
                  {pricePaths.unavailable.size} 场资料不完整
                </span>
                <button type="button" className="underline underline-offset-2" onClick={pricePaths.retry}>重试缺失项</button>
              </>
            ) : null}
          </div>
        ) : null}

        {section === 'instant' && !campaignRowsComplete && sourceRows.length > 0 && (
          <p role="status" className="mb-2 text-xs text-muted-foreground">已加载 {sourceRows.length} 场战役，正在读取其余记录…</p>
        )}
        {loading ? (
          <div className="border border-border rounded p-10 text-center text-[12px] text-muted-foreground">{comparing ? `正在恢复账号中的${sectionLabel}记录…` : '加载中…'}</div>
        ) : sortedRows.length === 0 ? (
          <div className="border border-border rounded p-10 text-center space-y-2">
            <div className="mx-auto w-10 h-10 rounded-full bg-accent flex items-center justify-center">
              <Layers className="w-5 h-5 text-muted-foreground" />
            </div>
            {/* 空列表有三种原因，不能都说成「尚无战役」：时间段筛空了、当前排序口径筛空了、真的一场都没有。 */}
            {campaignLoadError ? (
              <>
                <div className="text-[13px] font-medium">{comparing ? sectionLabel + '记录尚未恢复' : '战役记录尚未读取'}</div>
                <div className="text-[12px] text-muted-foreground">原数据仍保留，请使用上方的重试入口重新读取。</div>
              </>
            ) : !isAllRange(operationRange) && scopedRows.length === 0 ? (
              <>
                <div className="text-[13px] font-medium" data-testid="campaign-empty-range">
                  {describeOperationRange(operationRange)} 内没有战役
                </div>
                <div className="text-[12px] text-muted-foreground">
                  整表共 {rows.length} 场。换一个时间段，或点上方「操作时间」选回全部。
                </div>
              </>
            ) : primarySort.mode === 'unrealizedPriceChangePct' && unrealizedMetricLoading ? (
              <>
                <div className="text-[13px] font-medium" data-testid="campaign-unrealized-loading">正在计算涨幅未兑现…</div>
                <div className="text-[12px] text-muted-foreground">正在分批读取历史 K 线；无读数的战役会保留在末尾。</div>
              </>
            ) : SORT_EMPTY_HINTS[primarySort.mode] && scopedRows.length > 0 ? (
              <>
                <div className="text-[13px] font-medium">
                  {`暂无${SORT_EMPTY_HINTS[primarySort.mode]!.noun}的战役`}
                </div>
                <div className="text-[12px] text-muted-foreground">
                  {SORT_EMPTY_HINTS[primarySort.mode]!.hint}
                </div>
              </>
            ) : binView ? (
              // 回收站一场都没有：与「尚无战役」区分开，别让人以为战役丢了
              <>
                <div className="text-[13px] font-medium" data-testid="campaign-bin-empty">回收站是空的</div>
                <div className="text-[12px] text-muted-foreground">
                  删除的战役会移到这里，可随时恢复或彻底删除；点上方「返回战役」回到正常列表。
                </div>
              </>
            ) : (
              <>
                <div className="text-[13px] font-medium">尚无战役</div>
                <div className="text-[12px] text-muted-foreground">{section === 'instant' ? (instantMode === 'live' ? '这里显示按币安实际成交生成的战役' : '这里显示即时交易的模拟战役') : comparing ? '在鱼质量中勾选信号并运行，交易会出现在这里' : '你下次开主力单时会自动创建第一个战役'}</div>
              </>
            )}
          </div>
        ) : (
          // 列宽变量挂在列表容器上：每张卡的同名项读同一个宽度，上下对齐；宽度随时间段里的战役变（不随排序变），卡片本身不重画。
          <div ref={cardListRef} data-testid="campaign-card-list" style={cardMetricGridStyle}>
            {cardSections ? cardSections.map(({ id, index: sectionIndex, group, rows: sectionRows }) => {
              const collapsed = collapsedSections.has(id);
              const winRate = group.outcomeCount > 0 ? `${Math.round((group.wins / group.outcomeCount) * 100)}%` : '—';
              return (
                <section
                  key={id}
                  data-testid={`campaign-sort-section-${sectionIndex + 1}`}
                  aria-label={`${SORT_LABEL_BY_MODE[sortChain[0].mode]} ${formatSortGroupKey(sortChain[0].mode, group.key, sortBinning?.thresholds ?? null)}`}
                  className={sectionIndex > 0 ? 'mt-7' : undefined}
                >
                  {/* 分区标题：第一级的档名在前（与排序链第 1 级同一枚琥珀角标），场数 · 胜率 · 平均 b 在后，右边一道细线延到行尾 */}
                  <button
                    type="button"
                    data-testid={`campaign-sort-section-toggle-${sectionIndex + 1}`}
                    aria-expanded={!collapsed}
                    onClick={() => toggleSection(id)}
                    title={collapsed ? '展开这一档' : '收起这一档'}
                    style={{ top: 57 + stickyControlsHeight }}
                    className="group/section sticky z-[9] mb-2.5 flex w-full items-center gap-2 rounded border border-border/70 bg-background/95 px-2.5 py-2 text-left shadow-[0_7px_14px_-13px_rgba(15,23,42,0.55)] backdrop-blur-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70"
                  >
                    <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover/section:text-foreground ${collapsed ? '' : 'rotate-90'}`} />
                    <span aria-hidden="true" className={`${SORT_LEVEL_BADGE} ${SORT_LEVEL_BADGE_FIRST}`}>1</span>
                    <span className="text-[12px] text-muted-foreground">{SORT_LABEL_BY_MODE[sortChain[0].mode]}</span>
                    <span className="text-[13px] font-semibold text-foreground">
                      {formatSortGroupKey(sortChain[0].mode, group.key, sortBinning?.thresholds ?? null)}
                    </span>
                    <span className="ml-1 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                      {group.count} 场<span className="mx-1.5 text-border">·</span>胜率 {winRate}<span className="mx-1.5 text-border">·</span>平均 b {formatMeanPayoff(group.meanPayoff)}
                    </span>
                    <span aria-hidden="true" className="ml-2 h-px min-w-6 flex-1 bg-border/80" />
                  </button>
                  {!collapsed && <CampaignCardWindow rows={sectionRows} first={sectionIndex === 0} renderCard={renderCampaignCard} />}
                </section>
              );
            }) : <CampaignCardWindow rows={sortedRows} first renderCard={renderCampaignCard} />}
          </div>
        )}
        </div>
      </main>
      {selectionMode && !selectionBarInView && !exportTargets && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4">
          <div
            ref={dockRef}
            data-testid="campaign-batch-dock"
            role="toolbar"
            aria-label="批量下载：已选战役"
            className="pointer-events-auto inline-flex h-10 items-center gap-1 rounded-md border border-[#F0B90B]/35 bg-background/95 pl-3 pr-1 text-[10px] text-muted-foreground shadow-[0_10px_28px_-6px_rgba(15,23,42,0.28)] backdrop-blur-md"
          >
            {/* 不再设 aria-live：选择条仍挂在页面上、它的计数已经播报过，这里重复播报只会念两遍 */}
            <span className="inline-flex shrink-0 select-none items-center gap-1.5 pr-1 font-medium text-foreground/70">
              <ListChecks aria-hidden="true" className="h-3.5 w-3.5 text-[#C98500] dark:text-[#F0B90B]" />
              已选
              <span className="font-mono text-[11px] tabular-nums text-foreground">{selectedExportTargets.length}</span>
              场
            </span>
            <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />
            <button type="button" className={`${BATCH_BAR_BUTTON} border-transparent bg-transparent`} onClick={exitSelectionMode} title="退出选择模式（Esc）；已选的战役保留">
              <X aria-hidden="true" className="h-3 w-3" />退出选择
            </button>
            <button
              type="button"
              disabled={!selectedExportTargets.length || !campaignRowsComplete}
              ref={dockExportButtonRef}
              onClick={() => openExportDialog('dock')}
              data-testid="campaign-batch-dock-export"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[#F0B90B] px-2.5 text-[11px] font-medium text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              下载选中
              <span className="font-mono tabular-nums">{selectedExportTargets.length}</span>
            </button>
          </div>
        </div>
      )}
      {exportTargets && userId && (
        <BatchExportLoadBoundary key={userId} onError={handleExportDialogLoadError}>
          <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded border border-border bg-card px-3 py-2 text-[11px] text-muted-foreground shadow-md">正在准备批量下载…</div>}>
            <LazyCampaignBatchExportDialog
              campaigns={exportTargets}
              userId={userId}
              currentAccountEquity={currentAccountEquity}
              onClose={handleExportDialogClose}
              onReturnFocus={returnFocusAfterExport}
            />
          </Suspense>
        </BatchExportLoadBoundary>
      )}
      <Dialog open={deletedOpen} onOpenChange={open => void handleDeletedOpenChange(open)}>
        <DialogContent className="max-h-[78vh] max-w-2xl overflow-hidden border-border bg-background p-0 sm:rounded-md">
          <DialogHeader className="border-b border-border px-5 py-4 pr-12">
            <DialogTitle className="flex items-center gap-2 text-[14px] font-medium">
              <ArchiveRestore className="h-4 w-4 text-muted-foreground" />
              {binTitle}
            </DialogTitle>
            <DialogDescription className="text-[11px]">
              删除的战役不会进入列表与统计；恢复后会回到原来的战役记录。
            </DialogDescription>
            {/* 进入回收站视图：与正常列表同一套排序 / 统计 / 封面 / 批量下载，只是数据源换成回收站里的战役。
                回收站为空时停用；已经在回收站视图里时也停用（说明放在悬停提示里）。 */}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={binView || deletedLoading || deletedCampaigns.length === 0}
                onClick={enterBin}
                data-testid="campaign-bin-enter"
                title={binView
                  ? '当前已经在回收站视图里'
                  : deletedCampaigns.length === 0
                    ? '回收站是空的'
                    : '在列表里查看回收站：同一套排序、统计、封面与批量下载'}
                className="inline-flex h-7 items-center gap-1 rounded border border-[#F0B90B]/50 bg-[#F0B90B]/10 px-2 text-[11px] font-medium text-[#8F6B00] transition-colors hover:bg-[#F0B90B]/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#F0B90B]"
              >
                <ArchiveRestore className="h-3.5 w-3.5" />
                进入回收站
              </button>
              <span className="text-[10px] text-muted-foreground/70">
                {binView ? '当前就在回收站视图里' : '在列表里查看：排序、统计、批量下载与正常战役相同'}
              </span>
            </div>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto px-5 py-2">
            {deletedLoading ? (
              <div className="py-12 text-center text-[12px] text-muted-foreground">{comparing ? `正在恢复账号中的${sectionLabel}记录…` : '加载中…'}</div>
            ) : comparing && campaignLoadError && deletedCampaigns.length === 0 ? (
              <div role="alert" className="py-8 text-center text-[12px] text-muted-foreground">
                <p>{campaignLoadError}</p>
                <button type="button" onClick={retryCampaignLoad} className="mt-2 text-primary underline">重试</button>
              </div>
            ) : deletedCampaigns.length === 0 ? (
              <div className="py-12 text-center">
                <ArchiveRestore className="mx-auto h-5 w-5 text-muted-foreground/45" />
                <div className="mt-2 text-[12px] text-muted-foreground">暂无已删除战役</div>
              </div>
            ) : (
              deletedCampaigns.map(campaign => (
                <div
                  key={campaign.id}
                  data-testid="deleted-campaign-row"
                  className="flex flex-col gap-3 border-b border-border/70 py-3 last:border-b-0 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[12px] font-medium">{campaign.title}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                        {formatCampaignDisplayCode(
                          campaign.campaign_code,
                          campaignAccountName,
                          campaign.id,
                        )}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                      <span>{campaign.symbol}</span>
                      <span>删除于 {fmtDeletedTime(campaign.deleted_at)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 self-end sm:self-auto">
                    <button
                      type="button"
                      disabled={deletedBusyId != null}
                      onClick={() => void handleRestoreCampaign(campaign)}
                      data-testid={`restore-campaign-${campaign.id}`}
                      className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground/80 transition-colors hover:bg-accent disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      恢复
                    </button>
                    <button
                      type="button"
                      disabled={deletedBusyId != null}
                      title="永久删除"
                      aria-label={`永久删除 ${campaign.title}`}
                      onClick={() => void handlePermanentDeleteCampaign(campaign)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-[#F6465D]/10 hover:text-[#F6465D] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
