import type { HalfMirrorSummary } from '@/lib/fish/qualityPresentation';
import type { ReactNode } from 'react';
import { MagicBMethodFormulas } from '@/components/journal/MagicBMethodFormulas';
import { computeSettlementPayoffRatio, resolveUnifiedMagicB } from '@/lib/campaignB';
import type { AsymmetricRiskContribution } from '@/lib/asymmetricRiskMetrics';
import { formatCampaignPayoffRatio, type CampaignInitialRiskSource } from '@/lib/campaignAnalysis';
import type { CampaignBoardPnlItem } from '@/lib/campaignLegsPngExport';
import { computePositionAmplification } from '@/lib/campaignPositionAmplification';
import { EXECUTION_WEAR_COMPONENT_LABEL, EXECUTION_WEAR_COMPONENT_RULES, EXECUTION_WEAR_COMPONENTS, EXECUTION_WEAR_FORMULA, EXECUTION_WEAR_RULE, executionWearInR, finalHedgeWear, formatExecutionWearParts, formatExecutionWearR, formatExecutionWearUsd, PAYOFF_RATIO_WEAR_FORMULA, type CampaignExecutionWear } from '@/lib/campaignExecutionWear';
import { computeMagicB, payoffRatioHedgeWear, PAYOFF_RATIO_HEDGE_WEAR_FORMULA, PAYOFF_RATIO_HEDGE_WEAR_RULE, EFFECTIVE_PRICE_CHANGE_FORMULA, EFFECTIVE_PRICE_CHANGE_RULE, formatActualTheoreticalMetric, MAGIC_B_RULE, positionGeometricMultiple, POSITION_GEOMETRIC_ALPHA_RULE, POSITION_GEOMETRIC_FORMULA, POSITION_THEORETICAL_FORMULA, type CampaignGeometricMetrics } from '@/lib/campaignGeometricMetrics';
import {
  ARITHMETIC_EXPECTANCY_WIN_RATE,
  computeCampaignExpectanciesFromMagicB,
  formatArithmeticExpectancy,
  formatCampaignLeverage,
} from '@/lib/campaignMetrics';
import type { RealizedPnlBasis } from '@/lib/campaignRealizedPnl';
import {
  PRICE_CHANGE_EXIT_RULE_TEXT,
  computeAddEfficiency,
  computeMainPriceEfficiency,
  describePriceChangeExitSource,
  formatEfficiency,
  type CampaignPriceChangeExitSource,
} from '@/lib/campaignMainPriceChange';
import { formatLegPriceChangePct } from '@/lib/legPriceChange';

import { LEG_THEORETICAL_FACTOR_HINT } from '@/lib/campaignLegGeometricFactor';
import {
  computeGeometricGrowth, formatGeometricGrowth, formatGeometricGrowthMethods, GEOMETRIC_GROWTH_FORMULA, GEOMETRIC_GROWTH_MISSING_RULE, GEOMETRIC_GROWTH_RULE,
  formatUnitRise, formatUnitUsd, POSITION_PROFIT_FORMULA, POSITION_PROFIT_RULE, UNIT_METRICS_MISSING_RULE,
  UNIT_PROFIT_FORMULA, UNIT_PROFIT_RULE, computeEntryEffectiveRisePct, ENTRY_EFFECTIVE_RISE_FORMULA,
  computeGeometricPnlEstimate, GEOMETRIC_PNL_RETURN_FORMULA, GEOMETRIC_PNL_FORMULA,
} from '@/lib/campaignUnitProfit';

/** Actual factors, kept together when wrapping; full-precision product, rounded display only. */
function EffectivePriceChangeWorked({ basis }: { basis?: CampaignGeometricMetrics['geometricMetricBasis'] }) {
  const F = basis?.finalExitPrice, K = basis?.lastSupport, E = basis?.initialEntryPrice, K0 = basis?.initialStopPrice;
  if (F == null || K == null || E == null || K0 == null || ![F, K, E, K0].every(Number.isFinite) || E <= K0) return null;
  const number = (value: number) => Number(value.toPrecision(12)).toString();
  return <div className="font-mono tabular-nums break-words" data-testid="effective-price-change-worked">
    <div>F = {number(F)}；Kₘ = {number(K)}；E = {number(E)}；K初 = {number(K0)}</div>
    <div>初始每币风险 E − K初 = {number(E)} − {number(K0)} = {number(E - K0)}</div>
    <div>(F − Kₘ) ÷ (E − K初) = ({number(F)} − {number(K)}) ÷ ({number(E)} − {number(K0)}) ≈ {number((F - K) / (E - K0))}</div>
  </div>;
}

function PositionGeometricWorked({ basis, actual, theoretical = false }: { actual?: number | null; basis?: CampaignGeometricMetrics['geometricMetricBasis']; theoretical?: boolean }) {
  const factors = basis?.theoreticalFactors;
  const ratios = theoretical ? factors?.every(Boolean) ? factors.map(factor => factor!.alpha) : null : basis?.addRatios ?? null;
  const reduction = basis?.earlyReductionFraction ?? null;
  const result = theoretical ? positionGeometricMultiple(ratios ?? null, reduction) : actual;
  if (result == null || (theoretical && ratios == null)) return <p>{theoretical ? '缺少支撑线、加仓价、成本或首次减仓依据' : '缺少初始币量、首次减仓或实际加仓依据'}，暂不能展开计算。</p>;
  const number = (value: number) => Number(value.toPrecision(12)).toString();
  const first = theoretical ? null : basis?.firstAdd;
  return (
    <div data-testid="position-geometric-worked" className="space-y-2 rounded border border-border/60 bg-muted/40 p-2.5 text-foreground/85">
      <div className="text-[10px] font-medium text-muted-foreground">本场计算过程 · {ratios?.length ?? "—"} 次加仓</div>
      {theoretical ? <>
      <div data-testid="position-geometric-substitution" className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 font-mono tabular-nums">
        <span>(1 − {(reduction! * 100).toFixed(2)}%)</span>
        {ratios!.map((ratio, index) => <span key={index} className="whitespace-nowrap">× (1 + {(ratio * 100).toFixed(2)}%)</span>)}
      </div>
      <div data-testid="position-geometric-factors" className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 font-mono tabular-nums">
        <span>≈ {number(1 - reduction!)}</span>
        {ratios!.map((ratio, index) => <span key={index} className="whitespace-nowrap">× {number(1 + ratio)}</span>)}
      </div>
      </> : <div data-testid="position-geometric-substitution" className="font-mono tabular-nums">
        {basis?.lastInventory || ratios?.length ? '最后一次加仓后的即时几何仓位' : '首仓保留倍数'}
        {basis?.lastInventory?.initial != null && <div>按成交价 {number(basis.lastInventory.price)} 折算（USDT）<br/>({number(basis.lastInventory.before)} + {number(basis.lastInventory.added)}) ÷ {number(basis.lastInventory.initial)}</div>}
      </div>}
      <div data-testid="position-geometric-result" className="border-t border-border/60 pt-2 font-mono font-semibold tabular-nums">≈ {result.toFixed(2)} 倍</div>
      <div className="text-[10px] text-muted-foreground">按完整精度计算；上述代入值与结果仅作四舍五入展示。</div>
      {theoretical && <div className="text-[10px] text-muted-foreground">αf = 首次实际减仓币数 ÷ 初始主力与镜像合计币数；没有减仓取 0。不是所有早期减仓比例的累加。</div>}
      {theoretical && factors?.map((factor, index) => factor && <div key={index} className="border-t border-border/60 pt-2 font-mono break-words">α{index + 1}理论 = max(0, {number(factor.support)} − {number(factor.costLine)}{factor.firstAdd || factor.bankedProfit ? ` + ${number(factor.bankedProfit)} ÷ ${number(factor.beforeCoins)}` : ''}) ÷ ({number(factor.addPrice)} − {number(factor.support)}) ≈ {(factor.alpha * 100).toFixed(2)}%</div>)}
      {first && <div data-testid="position-geometric-first-add" className="space-y-1.5 border-t border-border/60 pt-2">
        <div className="text-[10px] font-medium text-muted-foreground">首次加仓 · 覆盖预算与整体保本价</div>
        <div className="text-[10px] text-muted-foreground">加仓前 Q₁；旧仓成本 S₁；实际止损 K₁ 不变。</div>
        <div className="font-mono tabular-nums break-words">α₁上限 = max(0, K₁ − S₁ + G ÷ Q₁) ÷ (T₁ − K₁)</div>
        <div className="font-mono tabular-nums break-words">= max(0, {number(first.support)} − {number(first.costLine)} + {number(first.bankedProfit)} ÷ {number(first.beforeCoins)}) ÷ ({number(first.addPrice)} − {number(first.support)}) ≈ {(first.allowedRatio * 100).toFixed(2)}%</div>
        <div className="font-mono tabular-nums break-words">α₁实际 = {number(first.addCoins*first.addPrice)} USDT ÷ {number(first.beforeCoins*first.addPrice)} USDT ≈ {(first.actualRatio * 100).toFixed(2)}%</div>
        {first.afterCoins != null && first.afterCostLine != null && first.afterBreakevenLine != null && <div className="space-y-1.5 border-t border-border/60 pt-2" data-testid="position-geometric-after-breakeven">
          <div className="text-[10px] font-medium text-muted-foreground">加仓后 · 整体保本价（未扣未来平仓费）</div>
          <div className="font-mono tabular-nums break-words">Q后 = Q₁ + ΔQ₁ = {number(first.beforeCoins)} + {number(first.addCoins)} = {number(first.afterCoins)}</div>
          <div className="font-mono tabular-nums break-words">S后 = (Q₁S₁ + ΔQ₁T₁) ÷ Q后 ≈ {number(first.afterCostLine)}</div>
          <div className="font-mono tabular-nums break-words">K保本 = S后 − G ÷ Q后 = {number(first.afterCostLine)} − {number(first.bankedProfit)} ÷ {number(first.afterCoins)} ≈ {number(first.afterBreakevenLine)}</div>
        </div>}
        <div className="text-[10px] text-muted-foreground">G 只计入一次。K保本是整体保本门槛，不是重新下移实际止损；未加满或超额成交时，两者可以不同。</div>
      </div>}
    </div>
  );
}

/**
 * 盈亏概览的**唯一**一份指标清单构造器。
 *
 * 详情页的「盈亏概览」、导出 PNG 里的同名面板、以及反事实分支的「反事实盈亏概览」
 * 都从这里拿同一组 14 项（同顺序、同文案、同着色）。它只吃一个已经算好的
 * 纯数字对象，不碰 campaign / legs / tradeRecords——谁来算这些数字是调用方的事：
 * 真实战役由详情页的各 memo 算，反事实由 counterfactualOverview 从落库结果里还原。
 * 这样「同一指标两处两个数」在结构上就不可能发生。
 */

export type CampaignPnlOverviewItemKey =
  | 'realizedPnl'
  | 'mainLeverage'
  | 'initialMainExposureNotional'
  | 'peakPriceChange'
  | 'halfMirror'
  | 'unrealizedPriceChangePct'
  | 'dynamicMaxDrawdownPct'
  | 'staticMaxDrawdownPct'
  | 'executionWear'
  | 'positionAmplification'
  | 'positionGeometricMultiple'
  | 'positionGeometricMultipleTheoretical'
  | 'effectivePriceChangePct'
  | 'effectivePriceChangeMultiple'
  | 'magicB'
  | 'entryEffectiveRisePct'
  | 'unitRise'
  | 'unitProfit'
  | 'positionProfit'
  | 'peakUnrealizedPnl'
  | 'initialExpectedMaxLoss'
  | 'mainSideNotional'
  | 'expectedMaxDrawdownPct'
  | 'mainPriceChange'
  | 'mainPriceEfficiency'
  | 'payoffRatio'
  | 'addEfficiency'
  | 'addCount'
  | 'asymmetricRiskContribution'
  | 'arithmeticExpectancy'
  | 'geometricExpectancy';

export type CampaignPnlOverviewItem = CampaignBoardPnlItem & {
  key: CampaignPnlOverviewItemKey;
  help: ReactNode;
  valueClassName?: string;
  /** 紧跟读数之后的补充（自带颜色），例如盈亏比后面的磨损括号；导出图只读 value。 */
  valueSuffix?: ReactNode;
};

/**
 * 三列各自从上往下的唯一顺序：初始风险与几何链、结算与期望、价格路径。
 * 页面、反事实与 PNG 导出都使用这份清单。
 * 【用户要求】几何期望放在盈亏比后面（原「几何增长」与「几何期望」合并，统一叫几何期望、按三种算法）；
 * 【用户要求】L_磨损放在盈亏比后面；单位利润 U、仓位利润 W 放在算术期望后面；原单位涨幅位置改为「开仓价的有效涨幅」（ΔP ÷ 首次开仓价 × 100%）。
 */
export const PNL_OVERVIEW_LEFT_COLUMN: readonly CampaignPnlOverviewItemKey[] = [
  'expectedMaxDrawdownPct',
  'effectivePriceChangePct',
  'addCount',
  'positionGeometricMultiple',
  'magicB',
  'payoffRatio',
  'executionWear',
  'geometricExpectancy',
];

/**
 * 第二列：初始亏损预算、实际结算、仓位与期望，接开仓价的有效涨幅 / 单位利润 / 仓位利润。
 * 杠杆倍数与 DSI/USI 贡献已经按用户要求迁到「战役元数据」。
 */
export const PNL_OVERVIEW_RIGHT_COLUMN: readonly CampaignPnlOverviewItemKey[] = [
  'initialExpectedMaxLoss',
  'realizedPnl',
  'positionAmplification',
  'addEfficiency',
  'arithmeticExpectancy',
  'entryEffectiveRisePct',
  'unitProfit',
  'positionProfit',
];

export const PNL_OVERVIEW_THIRD_COLUMN: readonly CampaignPnlOverviewItemKey[] = [
  'mainPriceChange',
  'mainPriceEfficiency',
  'peakPriceChange',
  'halfMirror',
  'unrealizedPriceChangePct',
  'dynamicMaxDrawdownPct',
  // 【用户要求】2026-10-26 静态最大回撤紧跟动态最大回撤
  'staticMaxDrawdownPct',
];

/**
 * 帮助文案的可序列化段落：纯字符串是普通段落，formula 是等宽公式框，warning 是黄色警示。
 * 反事实适配器是纯 .ts，用这个模型就能覆盖 / 追加说明而不必写 JSX。
 */
export type CampaignPnlOverviewHelpParagraph =
  | string
  | { formula: string }
  | { warning: string };

export interface CampaignPnlOverviewSettlementInfo {
  basis: RealizedPnlBasis | null;
  /** 落库缓存值，只在 drift 非空时印出来。 */
  stored: number | null;
  /** 落库缓存 − 现算值；调用方只在超过容差（hasMaterialDrift）时给值，否则 null。 */
  drift: number | null;
}

export interface CampaignPnlOverviewMetrics {
  realizedPnl: number | null;
  settlement: CampaignPnlOverviewSettlementInfo | null;
  mainLeverage: number | null;
  initialMainExposureNotional: number;
  peakUnrealizedPnl: number;
  /** 主力持有窗口内相对基准开仓价的最大有利价格涨幅；老反事实分支没有价格路径时为 null。 */
  peakPriceChangePct?: number | null;
  /** Actual mirror execution, not a hypothetical half-position backtest. */
  halfMirror?: HalfMirrorSummary;
  /** 持仓期间此前峰值到此后谷值的最大标准化回撤率。 */
  dynamicMaxDrawdownPct?: number | null;
  /** 持仓期间最不利价格离买入价的跌幅 ÷ 买入价（主多看最低价、主空看最高价）。 */
  staticMaxDrawdownPct?: number | null;
  initialExpectedMaxLoss: number;
  /**
   * 【用户要求】主方向那一侧（主多战役是多单）所有已成交腿的名义仓位合计：主力、镜像、加仓都算，挂单中的不算；
   * 与 Legs 表合计行这一侧的 Σ名义仓位同一个数（campaignMainSideNotional）。读不到（SOP 推演没有逐腿）时为 null。
   */
  mainSideNotional: { side: 'long' | 'short'; total: number | null; mirrorTotal?: number | null } | null;
  expectedMaxDrawdownPct: number;
  /** 原净盈亏风险比缓存（百分数）；盈亏概览按已实现净盈亏与初始风险金额重算。 */
  payoffRatio: number | null;
  /**
   * 战役的首仓涨跌幅（%，按主力方向计；见 computeCampaignPriceChange：开仓价取主力最有利的一笔，主力平仓时若有对冲锁住行情，
   * 平仓价取最早那张对冲的开仓价），与战役卡片同一个数；主力都未平仓时 null。
   * 首仓涨跌幅倍数与加仓效用由它和预期回撤、原盈亏比在构造器里现算（computeMainPriceEfficiency / computeAddEfficiency）。
   */
  mainPriceChangePct: number | null;
  /** 首仓涨跌幅的依据（只进 ⓘ 说明）：开仓价、平仓价、平仓价取自主力还是哪张对冲；SOP 推演没有逐腿数据时可缺省。 */
  mainPriceChangeBasis?: { entryPrice: number | null; exitPrice: number | null; exitSource: CampaignPriceChangeExitSource | null } | null;
  /** 战役（或反事实副本）里有没有成交过的加仓腿；没有加仓时「加仓效用」不算（campaignHasMainAdd）。 */
  hasMainAdd: boolean;
  asymmetricRiskContribution: AsymmetricRiskContribution | null;
  arithmeticExpectancy: number | null;
  geometricExpectancy: number | null;
  effectivePriceChangePct?: number | null;
  effectivePriceChangeMultiple?: number | null;
  positionGeometricMultiple?: number | null;
  positionGeometricMultipleTheoretical?: number | null;
  addCount?: number | null;
  magicB?: number | null;
  /** ΔP（单位涨幅）= F − Kₘ。 */
  unitRise?: number | null;
  /** U（单位利润）= Q × ΔP。 */
  unitProfit?: number | null;
  /** W（仓位利润）= U × 几何仓位；理论 = U × 几何仓位（理论）。 */
  positionProfit?: number | null;
  positionProfitTheoretical?: number | null;
  hedgeWearR?: number | null;
  hedgeWearUsd?: number | null;
  hedgeWearLegCount?: number;
  /** L_磨损（见 campaignExecutionWear）；反事实没有委托价与逐笔滑点，不传——盈亏比括号退回只计中途对冲。 */
  executionWearR?: number | null;
  executionWearUsd?: number | null;
  executionWear?: CampaignExecutionWear | null;
  geometricMetricBasis?: CampaignGeometricMetrics['geometricMetricBasis'];
  initialRisk: { drawdownFraction: number; source: CampaignInitialRiskSource } | null;
  /** 整段替换某一项的帮助文案（含义与真实战役不同时用）。 */
  helpOverrides?: Partial<Record<CampaignPnlOverviewItemKey, CampaignPnlOverviewHelpParagraph[]>>;
  /** 在标准帮助文案末尾追加的说明（口径相同、只差一个前提时用）。 */
  extraNotes?: Partial<Record<CampaignPnlOverviewItemKey, CampaignPnlOverviewHelpParagraph[]>>;
}

/**
 * 涨幅未兑现 = 峰值涨幅 − 最终首仓涨跌幅。
 * 只要峰值涨幅与最终首仓涨跌幅可用就计算。
 */
export function computeUnrealizedPriceChangePct(
  mainPriceChangePct: number | null | undefined,
  peakPriceChangePct: number | null | undefined,
): number | null {
  if (mainPriceChangePct == null || !Number.isFinite(mainPriceChangePct)
    || peakPriceChangePct == null || !Number.isFinite(peakPriceChangePct)) return null;
  const value = peakPriceChangePct - mainPriceChangePct;
  return Number.isFinite(value) ? value : null;
}

export function pnlColor(value: number | null) {
  if (value == null) return 'text-muted-foreground';
  if (value > 0) return 'text-[#0ECB81]';
  if (value < 0) return 'text-[#F6465D]';
  return 'text-muted-foreground';
}

export function pnlExportColor(value: number | null): string {
  if (value == null || value === 0) return '#64748B';
  return value > 0 ? '#0ECB81' : '#F6465D';
}

function renderHelpParagraphs(paragraphs: CampaignPnlOverviewHelpParagraph[], keyPrefix: string): ReactNode {
  return paragraphs.map((paragraph, index) => {
    const key = `${keyPrefix}-${index}`;
    if (typeof paragraph === 'string') return <p key={key}>{paragraph}</p>;
    if ('formula' in paragraph) {
      return <div key={key} className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">{paragraph.formula}</div>;
    }
    return <p key={key} className="text-[#F0B90B]">{paragraph.warning}</p>;
  });
}

function withHelpCustomisation(
  key: CampaignPnlOverviewItemKey,
  standard: ReactNode,
  metrics: CampaignPnlOverviewMetrics,
): ReactNode {
  const override = metrics.helpOverrides?.[key];
  const extra = metrics.extraNotes?.[key];
  const body = override ? renderHelpParagraphs(override, `${key}-override`) : standard;
  if (!extra || extra.length === 0) return body;
  return (
    <>
      {body}
      {renderHelpParagraphs(extra, `${key}-extra`)}
    </>
  );
}

/**
 * 盈亏概览里的神奇的 b读数：【用户要求】只写倍数 b（「0.59」），与封面同一个写法（formatCampaignPayoffRatio）；
 * 详情页、反事实面板与导出 PNG 都读这一格。红绿按同一个取整后的 b 定（campaignPayoffRatioMultiple）。
 */
export function formatOverviewPayoffRatio(value: number): string {
  return formatCampaignPayoffRatio(value);
}

/** 组内占比的读数：一位小数；大于 0 但不到 0.1% 写「<0.1%」，免得读成 0；缺值不写。 */
function formatContributionShare(share: number | null | undefined): string {
  if (share == null || !Number.isFinite(share)) return '';
  const pct = share * 100;
  if (pct > 0 && pct < 0.05) return '<0.1%';
  return `${pct.toFixed(1)}%`;
}

export function buildCampaignPnlOverviewItems(metrics: CampaignPnlOverviewMetrics): CampaignPnlOverviewItem[] {
  const {
    realizedPnl,
    settlement: pnlSettlement,
    mainLeverage,
    initialMainExposureNotional,
    peakPriceChangePct = null,
    dynamicMaxDrawdownPct = null,
    staticMaxDrawdownPct = null,
    initialExpectedMaxLoss,
    mainSideNotional,
    expectedMaxDrawdownPct: expectedDrawdownPct,
    mainPriceChangePct,
    mainPriceChangeBasis,
    hasMainAdd,
    asymmetricRiskContribution,
  } = metrics;
  const mainPriceEfficiency = computeMainPriceEfficiency(mainPriceChangePct, expectedDrawdownPct);
  const unrealizedPriceChangePct = computeUnrealizedPriceChangePct(mainPriceChangePct, peakPriceChangePct);
  const mirrorNotional = mainSideNotional?.mirrorTotal === undefined ? 0 : mainSideNotional.mirrorTotal;
  const positionAmplification = computePositionAmplification(initialMainExposureNotional, mainSideNotional?.total, mirrorNotional);
  const magicB = resolveUnifiedMagicB(metrics.magicB);
  const payoff = computeSettlementPayoffRatio(realizedPnl, initialExpectedMaxLoss);
  const { arithmeticExpectancy } = computeCampaignExpectanciesFromMagicB(payoff);
  // 【用户要求】加仓效用、几何期望、算术期望各算两遍：括号外基于盈亏比，括号里基于神奇的 b（理论）
  const theoreticalB = computeMagicB(metrics.effectivePriceChangePct, metrics.positionGeometricMultipleTheoretical);
  // 【用户要求】几何期望三种算法：方法一基于盈亏比，方法二基于几何仓位（神奇的 b），方法三基于几何仓位（理论）
  const geometricGrowth = computeGeometricGrowth(payoff);
  const geometricGrowthMagic = computeGeometricGrowth(magicB);
  const geometricGrowthTheoretical = computeGeometricGrowth(theoreticalB);
  const theoreticalExpectancies = computeCampaignExpectanciesFromMagicB(theoreticalB);
  const addEfficiency = hasMainAdd
    ? computeAddEfficiency(payoff, mainPriceEfficiency)
    : null;
  const pnlDrift = pnlSettlement?.drift ?? null;
  const geometricPnl = computeGeometricPnlEstimate(metrics.unitRise, metrics.geometricMetricBasis?.initialEntryPrice,
    metrics.geometricMetricBasis?.initialCoins, metrics.positionGeometricMultiple);
  const geometricEntryRise = computeEntryEffectiveRisePct(metrics.unitRise, metrics.geometricMetricBasis?.initialEntryPrice);
  const precise = (value: number) => Number(value.toPrecision(12)).toString();
  const theoreticalAddEfficiency = addEfficiency != null ? computeAddEfficiency(theoreticalB, mainPriceEfficiency) : null;
  const bText = (b: number) => formatCampaignPayoffRatio(b * 100);
  const methodTitle = (text: string) => <div className="text-[10px] font-medium text-foreground/85">{text}</div>;
  const theoreticalBLine = theoreticalB != null
    ? <p className="font-mono text-foreground">神奇的 b（理论）= 几何仓位（理论）{metrics.positionGeometricMultipleTheoretical?.toFixed(2)} × 相对涨幅 {((metrics.effectivePriceChangePct ?? 0) / 100).toFixed(2)} ≈ {bText(theoreticalB)}</p>
    : <p>神奇的 b（理论）算不出（缺几何仓位（理论）或相对涨幅），括号里不写。</p>;
  // 【用户要求】括号里的磨损 = L_磨损 ÷ L₀（已含原来的中途对冲磨损）；没有 L_磨损 的（反事实）退回只计中途对冲
  const hasExecutionWear = metrics.executionWearR !== undefined;
  const wearR = hasExecutionWear ? metrics.executionWearR ?? null : metrics.hedgeWearR ?? null;
  const wearUsd = hasExecutionWear ? metrics.executionWearUsd ?? null : metrics.hedgeWearUsd ?? null;
  const hedgeWear = payoffRatioHedgeWear(magicB, wearR);
  const methodTwo = magicB != null && wearR != null ? magicB + wearR : null;
  const wearParts = metrics.executionWear?.components;
  // 括号里的两部分：中途对冲的损益 + 最终对冲磨损（多空平仓价差、对冲委托/成交差、对冲数量差）
  const wearOther = wearParts ? finalHedgeWear(wearParts) : null;
  // 【用户要求】与盈亏比同一单位（R = 金额 ÷ L₀）：核心读数写 R
  const toR = (value: number | null | undefined) => executionWearInR(value, initialExpectedMaxLoss);
  const wearReading = formatExecutionWearParts(wearR, toR(wearParts?.hedge), toR(wearOther), formatExecutionWearR);
  const wearPartsText = wearParts
    ? EXECUTION_WEAR_COMPONENTS.filter(part => wearParts[part] != null).map(part => `${EXECUTION_WEAR_COMPONENT_LABEL[part]} ${formatExecutionWearUsd(wearParts[part])}`).join(' ＋ ')
    : '';

  const built: CampaignPnlOverviewItem[] = [
    {
      key: 'payoffRatio', label: '盈亏比',
      value: payoff == null ? '—' : formatOverviewPayoffRatio(payoff * 100),
      color: pnlExportColor(payoff), valueClassName: pnlColor(payoff == null ? null : Number(payoff.toFixed(2))),
      valueSuffix: hedgeWear && <span data-testid="payoff-ratio-hedge-wear" className="text-muted-foreground">({hedgeWear.b != null && <span className="text-foreground/85">{hedgeWear.b} </span>}<span className={hedgeWear.negative ? 'text-[#F6465D]' : 'text-[#0ECB81]'}>{hedgeWear.wear}</span>)</span>,
      help: <><div className="text-[10px] font-medium text-foreground/85">方法一</div>
        <p className="font-mono">盈亏比 = 已实现净盈亏 ÷ 初始最大预期亏损 L₀</p>
        {payoff != null && <div className="rounded border border-border/60 bg-muted/40 p-2.5 font-mono tabular-nums break-words" data-testid="payoff-ratio-worked">本场：{realizedPnl!.toFixed(2)} U ÷ {initialExpectedMaxLoss.toFixed(2)} U ≈ {payoff.toFixed(8)}</div>}
        <p>已实现净盈亏与本场结算同源，包含各次交易的结算结果。L₀ 使用交易开始时的最大预期亏损；盈利为正，亏损保留负号。没有加仓的战役同样计算，缺少有效初始风险时显示「—」。</p>
        <div className="text-[10px] font-medium text-foreground/85">方法二</div>
        <p className="font-mono">{hasExecutionWear ? PAYOFF_RATIO_WEAR_FORMULA : PAYOFF_RATIO_HEDGE_WEAR_FORMULA}</p>
        <div className="rounded border border-border/60 bg-muted/40 p-2.5 font-mono tabular-nums break-words" data-testid="payoff-ratio-hedge-wear-worked">{wearR == null || !(initialExpectedMaxLoss>0) || !Number.isFinite(initialExpectedMaxLoss)
          ? (hasExecutionWear ? '本场：L_磨损 算不出（或缺少 L₀），不计磨损。' : '本场：没有中途对冲空单已实现盈亏（或缺少 L₀），不计磨损。')
          : <>{hasExecutionWear
            ? <>L_磨损 = {wearPartsText ? `${wearPartsText} = ` : ''}{formatExecutionWearUsd(wearUsd)} U；÷ {initialExpectedMaxLoss.toFixed(2)} U ≈ {wearR.toFixed(4)}</>
            : <>ΔR = {wearUsd!.toFixed(2)} U ÷ {initialExpectedMaxLoss.toFixed(2)} U ≈ {wearR.toFixed(4)}（{metrics.hedgeWearLegCount} 张）</>}
            {methodTwo != null && <><br />本场：{magicB!.toFixed(4)} {wearR < 0 ? '−' : '+'} {Math.abs(wearR).toFixed(4)} ≈ {methodTwo.toFixed(4)}</>}</>}</div>
        <p>{hasExecutionWear ? `磨损合并为 L_磨损：${EXECUTION_WEAR_FORMULA}（各项口径见「L_磨损」的说明）。` : PAYOFF_RATIO_HEDGE_WEAR_RULE}读数后的括号写「神奇的 b 磨损值」，磨损为负时标红。</p></>,
    },
    {
      key: 'addCount', label: '加仓次数',
      value: metrics.addCount == null ? '—' : String(metrics.addCount),
      color: '#1E2329', valueClassName: 'text-foreground/85',
      help: <><p>本场真正成交过的主力加仓 Legs 数量，与列表、排序和散点图使用同一口径。</p><p>只挂单但未成交的加仓不计入；没有加仓时显示 0。</p></>,
    },
    {
      key: 'realizedPnl',
      label: '已实现 P&L',
      value: realizedPnl == null ? '—' : `${realizedPnl.toFixed(2)} USDT`,
      color: pnlExportColor(realizedPnl),
      valueClassName: pnlColor(realizedPnl),
      help: (
        <>
          <p className="font-medium text-foreground/85">方法一 · 成交结算</p>
          <p>本场战役所有已平仓 Legs 的实际盈亏合计，包括主仓、加仓、对冲与止盈的已实现结果。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">已实现 P&amp;L = Σ 各已平仓 Leg 盈亏</div>
          <p>
            这个数与下方 Legs 表的「合计」行、卡片上的状态标签同源，按构造必然相等；
            取自{' '}
            <span className="text-foreground">
              {pnlSettlement?.basis === 'records' ? '成交记录'
                : pnlSettlement?.basis === 'mixed' ? '成交记录 + 复盘快照'
                : pnlSettlement?.basis === 'leg_snapshots' ? '复盘快照'
                : pnlSettlement?.basis === 'events' ? '战役事件'
                : pnlSettlement?.basis === 'campaign_summary' ? '落库缓存'
                : '尚未结算'}
            </span>
            。一个仓位分几刀平掉时，每一刀都计入；资金费不并入任何腿。
          </p>
          <div className="space-y-1.5 border-t border-border/60 pt-2" data-testid="geometric-pnl-help">
            <p className="font-medium text-foreground/85">方法二 · 几何算法</p>
            <p className="font-mono">{GEOMETRIC_PNL_RETURN_FORMULA}</p>
            <p className="font-mono">{GEOMETRIC_PNL_FORMULA}</p>
            <p>几何仓位是倍数，乘有效涨幅得到相对首仓的收益率；换算 USDT 时，首仓名义本金取初始主力与镜像合计币数 Q × 初次开仓价 E，不取累计加仓投入或杠杆保证金。</p>
            {geometricPnl != null && geometricEntryRise != null ? <div className="space-y-1 rounded bg-muted/60 p-2 font-mono tabular-nums break-words text-foreground" data-testid="geometric-pnl-worked">
              <div>首仓名义本金 = {precise(metrics.geometricMetricBasis!.initialCoins!)} 币 × {precise(metrics.geometricMetricBasis!.initialEntryPrice!)} = {formatUnitUsd(geometricPnl.initialNotional)} USDT</div>
              <div>几何收益率 = {precise(metrics.positionGeometricMultiple!)} × {formatLegPriceChangePct(geometricEntryRise)} = {formatLegPriceChangePct(geometricPnl.returnPct)}</div>
              <div>P&amp;L（几何算法）= {formatUnitUsd(geometricPnl.initialNotional)} × {formatLegPriceChangePct(geometricPnl.returnPct)} = {formatUnitUsd(geometricPnl.pnl)} USDT</div>
            </div> : <p>本场：—（缺少有效的 ΔP、初次开仓价、首仓币数或几何仓位）</p>}
            <p>按完整精度计算，代入值仅作四舍五入展示。该金额与「仓位利润 W」同口径；手续费、对冲或未按平衡公式成交等因素会使它与成交结算值不同，实际已实现金额以方法一为准。</p>
          </div>
          {pnlDrift != null && (
            <p className="text-[#F0B90B]">
              落库缓存为 {pnlSettlement?.stored?.toFixed(2)} USDT，与现算值相差 {pnlDrift.toFixed(2)} USDT。
              下次读取本战役时会自动回写收敛；若长期不归零说明写库失败。
            </p>
          )}
        </>
      ),
    },
    {
      key: 'mainLeverage',
      label: '杠杆倍数',
      value: formatCampaignLeverage(mainLeverage),
      help: (
        <>
          <p>本场战役主力头仓开仓时使用的杠杆倍数，不把后续加仓或对冲腿的杠杆混入。</p>
          <p>历史战役依次从主力 Leg、关联成交记录、战役初始字段和主力开仓事件回填。</p>
          <p>杠杆影响保证金占用与 ROE；名义仓位已经确定时，不再额外放大绝对盈亏。</p>
        </>
      ),
    },
    {
      key: 'initialMainExposureNotional',
      label: '主力开仓名义仓位',
      value: initialMainExposureNotional > 0
        ? `${initialMainExposureNotional.toFixed(2)} USDT`
        : '—',
      help: (
        <>
          <p>入场时主方向的全部初始敞口：M 加镜像仓位，按镜像 TP 落袋之前的真实全暴露计算。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">主力开仓名义仓位 = 初始 M 名义仓位 + 初始镜像名义仓位</div>
          <p>后续加仓、重入仓位和反向对冲均不计入；历史战役从成交记录、Leg 快照及事件流去重还原。</p>
        </>
      ),
    },
    {
      key: 'peakPriceChange',
      label: '峰值涨幅',
      value: formatLegPriceChangePct(peakPriceChangePct),
      color: pnlExportColor(peakPriceChangePct),
      valueClassName: pnlColor(peakPriceChangePct),
      help: (
        <>
          <p>主力持有期间，价格相对主力基准开仓价曾经走出的最大有利涨幅：主多取 K 线最高价，主空取 K 线最低价。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">峰值涨幅 = maxₜ（按主力方向计的价格涨跌幅ₜ）</div>
          <p>开仓价与普通「首仓涨跌幅」相同；终点改为主力持有窗口内的盘中最有利价，因此它不等于整套多空组合的「峰值浮盈」。</p>
        </>
      ),
    },
    {
      // 【用户要求】几何期望（原「几何增长」与「几何期望」合并）三种算法：括号外基于盈亏比，括号里依次基于几何仓位、几何仓位（理论）
      key: 'geometricExpectancy',
      label: '几何期望',
      value: formatGeometricGrowthMethods(geometricGrowth, geometricGrowthMagic, geometricGrowthTheoretical),
      color: pnlExportColor(geometricGrowth == null ? null : Number((geometricGrowth - 1).toFixed(2))),
      valueClassName: pnlColor(geometricGrowth == null ? null : Number((geometricGrowth - 1).toFixed(2))),
      help: (
        <>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">{GEOMETRIC_GROWTH_FORMULA}</div>
          <div className="space-y-1">
            <div className="text-[10px] font-medium text-foreground/85">方法一（读数括号外）</div>
            <p className="font-mono">几何期望 = 1 + 0.1 × 盈亏比</p>
            {geometricGrowth != null && payoff != null
              ? <p className="font-mono text-foreground">本场：1 + 0.1 × {bText(payoff)} ≈ {formatGeometricGrowth(geometricGrowth)}</p>
              : <p>本场：—（缺少有效盈亏比）</p>}
          </div>
          <div className="space-y-1 border-t border-border/60 pt-2">
            <div className="text-[10px] font-medium text-foreground/85">方法二（括号内第一个）</div>
            <p className="font-mono">几何期望 = 1 + 0.1 × 相对涨幅 × 几何仓位</p>
            {geometricGrowthMagic != null && metrics.effectivePriceChangePct != null && metrics.positionGeometricMultiple != null
              ? <p className="font-mono text-foreground">本场：1 + 0.1 × {(metrics.effectivePriceChangePct / 100).toFixed(4)} × {metrics.positionGeometricMultiple.toFixed(4)} ≈ {formatGeometricGrowth(geometricGrowthMagic)}</p>
              : <p>本场：—（几何仓位或相对涨幅缺少有效依据）</p>}
          </div>
          <div className="space-y-1 border-t border-border/60 pt-2">
            <div className="text-[10px] font-medium text-foreground/85">方法三（括号内第二个）</div>
            <p className="font-mono">几何期望 = 1 + 0.1 × 相对涨幅 × 几何仓位（理论）</p>
            {geometricGrowthTheoretical != null && metrics.effectivePriceChangePct != null && metrics.positionGeometricMultipleTheoretical != null
              ? <p className="font-mono text-foreground">本场：1 + 0.1 × {(metrics.effectivePriceChangePct / 100).toFixed(4)} × {metrics.positionGeometricMultipleTheoretical.toFixed(4)} ≈ {formatGeometricGrowth(geometricGrowthTheoretical)}</p>
              : <p>本场：—（理论几何仓位或相对涨幅缺少有效依据）</p>}
          </div>
          <p>{GEOMETRIC_GROWTH_RULE}</p>
          <p>{GEOMETRIC_GROWTH_MISSING_RULE}</p>
        </>
      ),
    },
    {
      key: 'unrealizedPriceChangePct',
      label: '涨幅未兑现',
      value: unrealizedPriceChangePct == null ? '—' : `${unrealizedPriceChangePct.toFixed(2)}%`,
      color: unrealizedPriceChangePct == null ? '#848E9C' : unrealizedPriceChangePct > 2 * expectedDrawdownPct ? '#F6465D' : '#181A20',
      valueClassName: unrealizedPriceChangePct == null
        ? 'text-muted-foreground' : unrealizedPriceChangePct > 2 * expectedDrawdownPct ? 'text-[#F6465D]' : 'text-foreground',
      help: (
        <>
          <p>主力曾经走出的峰值涨幅与最终首仓涨跌幅之差。数值越高，表示从峰值回吐的百分点越多。</p>
          <p>只要峰值涨幅与最终首仓涨跌幅可用就计算。</p>
          <p>读数大于 2 倍预期回撤时标红，否则使用正文色。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">涨幅未兑现 = 峰值涨幅 − 首仓涨跌幅</div>
          {unrealizedPriceChangePct == null
            ? <p>缺少最终首仓涨跌幅或历史 K 线峰值时不计算。</p>
            : <p className="font-mono text-foreground">本场 = {formatLegPriceChangePct(peakPriceChangePct)} − {formatLegPriceChangePct(mainPriceChangePct)} = {unrealizedPriceChangePct.toFixed(2)}%</p>}
        </>
      ),
    },
    {
      key: 'dynamicMaxDrawdownPct',
      label: '动态最大回撤',
      value: dynamicMaxDrawdownPct == null ? '—' : `${dynamicMaxDrawdownPct.toFixed(2)}%`,
      color: dynamicMaxDrawdownPct == null ? '#848E9C' : '#181A20',
      valueClassName: dynamicMaxDrawdownPct == null ? 'text-muted-foreground' : 'text-foreground',
      help: (
        <>
          <p>主力有效持仓期间，从此前已经出现的价格高点到此后低点的最大跌幅。它衡量持仓过程真正经历过的最深峰谷回撤，而不是开仓到平仓的首仓涨跌幅。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">动态最大回撤 = maxₜ［（此前峰值 − 此后谷值）÷ 此前峰值］× 100%</div>
          <p>通常计算到主力平仓；若最后一次滚动对冲与主力在同一次操作中平仓，则该对冲触发后风险已被锁住，计算窗口提前结束于这张对冲的开仓时刻。</p>
          <p>高点必须早于低点；按当前计算周期 K 线估计，同一根 K 线内 high 与 low 的先后未知，因此不把同根 K 线强行解释成一次完整峰谷。</p>
        </>
      ),
    },
    {
      // 【用户要求】2026-10-26「静态最大回撤：持仓期间的价格最低点距离买入价的价差，占买入价的百分比」
      key: 'staticMaxDrawdownPct',
      label: '静态最大回撤',
      value: staticMaxDrawdownPct == null ? '—' : `${staticMaxDrawdownPct.toFixed(2)}%`,
      color: staticMaxDrawdownPct == null ? '#848E9C' : '#181A20',
      valueClassName: staticMaxDrawdownPct == null ? 'text-muted-foreground' : 'text-foreground',
      help: (
        <>
          <p>主力有效持仓期间，最不利的价格离买入价有多远：只和买入价比，不看中途的高点。它回答「拿着这单，最多浮亏过多少」。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">静态最大回撤 = （买入价 − 持仓期间最低价）÷ 买入价 × 100%</div>
          <p>主空看持仓期间最高价：（最高价 − 买入价）÷ 买入价。价格从没跌破（主空：从没涨过）买入价记 0%。</p>
          <p>与动态最大回撤同一个持仓窗口、同一批 K 线；买入价取首仓开仓价（与首仓涨跌幅同一个口径）。</p>
        </>
      ),
    },
    {
      // 【用户要求】L_磨损：多空最终平仓价不一致、委托价与成交价不一致、加仓数量超覆盖 / 不够覆盖，与中途对冲磨损合并
      key: 'executionWear',
      label: 'L_磨损',
      // 【用户要求】数值写总的，括号里写两部分相加：中途对冲的损益 + 最终对冲磨损
      value: wearR == null || !hasExecutionWear ? '—' : wearReading,
      color: pnlExportColor(hasExecutionWear && wearR != null ? Number(wearR.toFixed(2)) : null),
      valueClassName: pnlColor(hasExecutionWear && wearR != null ? Number(wearR.toFixed(2)) : null),
      help: (
        <>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">{EXECUTION_WEAR_FORMULA}</div>
          {EXECUTION_WEAR_COMPONENTS.map(part => (
            <div key={part} className="space-y-0.5" data-testid={`execution-wear-${part}`}>
              <p className="font-mono text-foreground">{EXECUTION_WEAR_COMPONENT_LABEL[part]}：{wearParts?.[part] == null ? '—（本场不适用或读不到依据）' : `${formatExecutionWearR(toR(wearParts[part]))}（${formatExecutionWearUsd(wearParts[part])} U）`}</p>
              <p>{EXECUTION_WEAR_COMPONENT_RULES[part]}</p>
            </div>
          ))}
          {hasExecutionWear && wearUsd != null && initialExpectedMaxLoss>0 && Number.isFinite(initialExpectedMaxLoss) && <p className="font-mono text-foreground" data-testid="execution-wear-worked">本场：L_磨损 =（中途对冲 {formatExecutionWearUsd(wearParts?.hedge ?? 0)} ＋ 最终对冲磨损 {formatExecutionWearUsd(wearOther ?? 0)}）U ÷ L₀ {initialExpectedMaxLoss.toFixed(2)} U = {formatExecutionWearUsd(wearUsd)} ÷ {initialExpectedMaxLoss.toFixed(2)} ≈ {formatExecutionWearR(wearR)}</p>}
          <p>与盈亏比同一单位（金额 ÷ L₀）。读数写总的 L_磨损，括号里是两部分相加：中途对冲的损益 + 最终对冲磨损（多空平仓价差、对冲委托/成交差、对冲数量差）；任一部分为 0 时括号不写。</p>
          <p>{EXECUTION_WEAR_RULE}Legs 表「磨损」列逐腿列出，合计行等于 L_磨损。</p>
        </>
      ),
    },
    {
      key: 'initialExpectedMaxLoss',
      label: '最大预期亏损',
      value: initialExpectedMaxLoss > 0
        ? `${initialExpectedMaxLoss.toFixed(2)} USDT`
        : '—',
      help: (
        <>
          <p>入场时 M 加镜像的真实全暴露，在初始对冲 A/B 风险边界下承担的最大亏损额。神奇的 b 沿用同一初始风险边界对应的回撤百分比。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">最大预期亏损 = 主力开仓名义仓位 × 预期回撤比例</div>
          <p><strong>一场有多笔主力时，按笔各算各的、再求和</strong>：每笔主力用它<strong>自己</strong>的开仓价、
            自己那笔镜像的敞口、以及开仓 ±5 分钟内挂出的<strong>自己</strong>那批保护单。
            上面那条等式仍然成立——「预期回撤比例」是按敞口加权的等效值。</p>
          <p>后续加仓、重入仓位和反向对冲不计入主力开仓名义仓位；开仓 5 分钟之后才挂出的追踪单
            属于新决策，不会抬高这个数。</p>
        </>
      ),
    },
    {
      key: 'mainSideNotional',
      // 【用户要求】「多方的总名义仓位包括所有多方的仓位，包括主力、镜像、加仓的多单」；主空战役同理是空方
      label: `${mainSideNotional?.side === 'short' ? '空方' : '多方'}总名义仓位`,
      value: mainSideNotional?.total != null && mainSideNotional.total > 0
        ? `${mainSideNotional.total.toFixed(2)} USDT`
        : '—',
      help: (
        <>
          <p>
            本场战役{mainSideNotional?.side === 'short' ? '空方（主力方向）' : '多方（主力方向）'}所有腿的名义仓位合计：
            主力、镜像、加仓、重新入场的主力都算，每条腿取 Legs 表「仓位」列那个数（开仓时的委托名义）。
          </p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">
            {mainSideNotional?.side === 'short' ? '空方' : '多方'}总名义仓位 = Σ 同方向各腿的名义仓位
          </div>
          <p>
            与 Legs 表合计行「币量 / 仓位」格里{mainSideNotional?.side === 'short' ? '空单' : '多单'}那一组的 Σ 名义仓位同一个数
            （也是「{mainSideNotional?.side === 'short' ? '空单' : '多单'}占比」列的分母）。还挂着没成交的腿不算；已成交未平的是真实持仓，照常计入。
            反向的对冲腿不在这一侧，不计入。
          </p>
          <p>它是整场累计投入的名义，不是某一刻同时持有的最大仓位：先平掉再开的腿会各算一次。</p>
        </>
      ),
    },
    {
      key: 'positionAmplification',
      label: '仓位放大',
      value: positionAmplification == null ? '—' : `${positionAmplification.toFixed(2)}x`,
      help: (
        <>
          <p>本场主方向累计名义仓位扣除镜像止盈仓位后，相对于入场时主力与镜像初始敞口的放大倍数。</p>
          {/* 算式一行一项：接成一行在 18rem 的浮层里放不下，会从名字中间（最后一个字单独掉到下一行）或数字与单位之间折断 */}
          <div className="grid grid-cols-[max-content_max-content_max-content] gap-x-1.5 rounded bg-muted/60 px-2 py-1 font-mono text-foreground">
            <span>仓位放大</span><span>=</span><span>（{mainSideNotional?.side === 'short' ? '空方' : '多方'}总名义仓位</span>
            <span /><span>−</span><span>镜像止盈名义仓位）</span>
            <span /><span>÷</span><span>主力开仓名义仓位</span>
          </div>
          {/* 【用户要求】「仓位这里是按照什么计的？需要加上单位」 */}
          <p>两项都是<strong>名义仓位，单位 USDT</strong>：每条腿的名义仓位 = 开仓价 × 币量，不是币量，也不是保证金。</p>
          <p>先从主方向总名义仓位中扣除同方向已成交的镜像止盈仓位；分母保留最初主力与镜像合计的名义仓位。挂单与反向对冲不计；它表示累计名义倍数，不等于任一时刻同时持有的最大仓位。镜像减仓后即使没有加仓，也可能小于 1。</p>
          {positionAmplification != null && mainSideNotional?.total != null && (
            <div data-testid="position-amplification-worked" className="grid grid-cols-[max-content_max-content_max-content] gap-x-1.5 font-mono tabular-nums text-foreground">
              <span>本场</span><span>=</span><span className="text-right">{mainSideNotional.total.toFixed(2)} USDT</span>
              <span /><span>−</span><span className="text-right">{mirrorNotional?.toFixed(2)} USDT</span>
              <span /><span>=</span><span className="text-right">{(mainSideNotional.total - mirrorNotional!).toFixed(2)} USDT</span>
              <span /><span>÷</span><span className="text-right">{initialMainExposureNotional.toFixed(2)} USDT</span>
              <span /><span>=</span><span>{positionAmplification.toFixed(2)}x</span>
            </div>
          )}
        </>
      ),
    },
    {
      key: 'expectedMaxDrawdownPct',
      label: '预期回撤',
      value: expectedDrawdownPct > 0 ? `${expectedDrawdownPct.toFixed(2)}%` : '—',
      help: (
        <>
          <p>主力开仓价到初始对冲 A/B 中更远一条风险边界的价格距离，占主力开仓价的百分比。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">
            d = max（|主力价 − A 价|，|主力价 − B 价|）÷ 主力价 × 100%
          </div>
        </>
      ),
    },
    {
      key: 'mainPriceChange',
      label: '首仓涨跌幅',
      value: formatLegPriceChangePct(mainPriceChangePct),
      color: pnlExportColor(mainPriceChangePct),
      valueClassName: pnlColor(mainPriceChangePct),
      help: (
        <>
          <p>战役从开仓价到平仓价的首仓涨跌幅，按主力方向计：主多价格涨了为正，主空价格跌了为正。与战役列表卡片是同一个数（开平价含 1 分钟 K 线平仓价校正）。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">首仓涨跌幅 = ±（平仓价 − 开仓价）÷ 开仓价 × 100%</div>
          <p><strong>开仓价</strong>取主力各笔里最有利的那个：主多最低、主空最高。<strong>平仓价</strong>{PRICE_CHANGE_EXIT_RULE_TEXT.slice('平仓价'.length)}</p>
          {mainPriceChangeBasis?.entryPrice != null && mainPriceChangeBasis.exitPrice != null ? (
            <p className="font-mono text-foreground">
              本场：{mainPriceChangeBasis.entryPrice} → {mainPriceChangeBasis.exitPrice}
              {/* 来源注记单独一行、不加括号：「初始对冲 B」这类长名字接在价格后面会在名字中间折行，行首全角括号又像缩进 */}
              <span className="block text-muted-foreground">{describePriceChangeExitSource(mainPriceChangeBasis.exitSource)}</span>
            </p>
          ) : <p>主力都还没平仓时显示「—」。</p>}
        </>
      ),
    },
    {
      key: 'mainPriceEfficiency',
      label: '首仓涨跌幅倍数',
      value: formatEfficiency(mainPriceEfficiency),
      color: pnlExportColor(mainPriceEfficiency),
      valueClassName: pnlColor(mainPriceEfficiency),
      help: (
        <>
          <p>价格走出了几个「预期回撤」：主力涨了 12%、入场到对冲边界 4%，倍数就是 +3.00。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">首仓涨跌幅倍数 = 主力首仓涨跌幅 ÷ 预期回撤</div>
          {mainPriceEfficiency != null ? (
            <p className="font-mono text-foreground">
              本场 = {formatLegPriceChangePct(mainPriceChangePct)} ÷ {expectedDrawdownPct.toFixed(2)}% = {formatEfficiency(mainPriceEfficiency)}
            </p>
          ) : <p>主力未平仓或算不出预期回撤时不计算。</p>}
        </>
      ),
    },
    {
      key: 'addEfficiency',
      label: '加仓效用',
      value: formatActualTheoreticalMetric(addEfficiency, theoreticalAddEfficiency, formatEfficiency),
      // 【用户要求】颜色按这一场的 b：效用正负与本场 b 一致
      color: pnlExportColor(addEfficiency == null ? null : payoff),
      valueClassName: pnlColor(addEfficiency == null ? null : payoff),
      help: (
        <>
          <p>比较 b 与行情的风险倍数，<strong>只在做过加仓时计算</strong>。分母取首仓涨跌幅倍数的绝对值；首仓涨跌幅倍数显示为 0.00 或 b 缺失时不计算。读数括号外是方法一，括号里是方法二。</p>
          {methodTitle('方法一 · 基于盈亏比（括号外）')}
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">加仓效用 = 盈亏比 ÷ |首仓涨跌幅倍数|</div>
          {addEfficiency != null ? (
            <p className="font-mono text-foreground">
              本场 = {formatCampaignPayoffRatio((payoff ?? 0) * 100)} ÷ |{formatEfficiency(mainPriceEfficiency)}| = {formatEfficiency(addEfficiency)}
            </p>
          ) : <p>{hasMainAdd ? '本场首仓涨跌幅倍数显示为 0.00 或算不出，或算不出盈亏比，不计算。' : '本场没有加仓，不计算加仓效用。'}</p>}
          {methodTitle('方法二 · 基于神奇的 b（理论）（括号内）')}
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">加仓效用 = 神奇的 b（理论）÷ |首仓涨跌幅倍数|</div>
          {theoreticalBLine}
          {theoreticalAddEfficiency != null && <p className="font-mono text-foreground">本场 = {bText(theoreticalB!)} ÷ |{formatEfficiency(mainPriceEfficiency)}| = {formatEfficiency(theoreticalAddEfficiency)}</p>}
        </>
      ),
    },
    {
      key: 'asymmetricRiskContribution',
      // 【用户要求】「简化一下，细节信息放在说明部分」：行内只写进了哪一组、占组内多少，均方项与样本数放进 ⓘ
      label: 'DSI/USI 贡献',
      value: asymmetricRiskContribution == null
        ? '—'
        : `${asymmetricRiskContribution.group === 'win' ? 'USI' : 'DSI'} ${formatContributionShare(asymmetricRiskContribution.meanSquareShare)}`.trim(),
      help: (
        <>
          <p>本场盈亏比对账户不对称风险指标的贡献：盈利战役进入 USI 的上行组，亏损或持平战役进入 DSI 的下行组。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">组内占比 = 本场 b² ÷ 对应组 Σb²</div>
          <p>读数就是这个占比，用于定位哪些战役拉高了 DSI 或支撑了 USI；不到 0.1% 写「&lt;0.1%」。</p>
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">本场均方贡献 = b² ÷ 对应组样本数 n</div>
          {asymmetricRiskContribution != null ? (
            <p className="font-mono text-foreground">
              {`本场：${asymmetricRiskContribution.group === 'win' ? 'USI 上行组' : 'DSI 下行组'}，b = ${formatCampaignPayoffRatio((payoff ?? 0) * 100)}，n = ${asymmetricRiskContribution.sampleCount}，b²/n = ${asymmetricRiskContribution.meanSquareTerm.toFixed(4)}`}
              {asymmetricRiskContribution.meanSquareShare == null
                ? ''
                : `，组内占比 ${(asymmetricRiskContribution.meanSquareShare * 100).toFixed(2)}%`}
            </p>
          ) : <p>本场缺少有效最大预期亏损，或账户级样本尚未加载，因此不计算。</p>}
        </>
      ),
    },
    {
      key: 'arithmeticExpectancy',
      label: '算术期望',
      value: formatActualTheoreticalMetric(arithmeticExpectancy, theoreticalExpectancies.arithmeticExpectancy, value => formatArithmeticExpectancy(value)),
      color: pnlExportColor(arithmeticExpectancy),
      valueClassName: pnlColor(arithmeticExpectancy),
      help: (
        <>
          <p>胜率 P 统一取 50%，P 不随账户实时胜率变动。读数括号外是方法一，括号里是方法二。</p>
          {methodTitle('方法一 · 基于盈亏比（括号外）')}
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">E = P × 盈亏比 −（1 − P），P = 50%</div>
          {payoff != null ? (
            <p className="font-mono text-foreground">
              本场：{(ARITHMETIC_EXPECTANCY_WIN_RATE * 100).toFixed(2)}% × {formatCampaignPayoffRatio(payoff * 100)} − {((1 - ARITHMETIC_EXPECTANCY_WIN_RATE) * 100).toFixed(2)}% = {formatArithmeticExpectancy(arithmeticExpectancy)}
            </p>
          ) : <p>缺少有效盈亏比时不计算。</p>}
          {methodTitle('方法二 · 基于神奇的 b（理论）（括号内）')}
          <div className="rounded bg-muted/60 px-2 py-1 font-mono text-foreground">E = P × 神奇的 b（理论）−（1 − P），P = 50%</div>
          {theoreticalBLine}
          {theoreticalB != null && <p className="font-mono text-foreground">本场：{(ARITHMETIC_EXPECTANCY_WIN_RATE * 100).toFixed(2)}% × {bText(theoreticalB)} − {((1 - ARITHMETIC_EXPECTANCY_WIN_RATE) * 100).toFixed(2)}% = {formatArithmeticExpectancy(theoreticalExpectancies.arithmeticExpectancy)}</p>}
        </>
      ),
    },
  ];

  // 最终按三列的列优先顺序重排；窄屏下保留相同阅读顺序。
  built.push({
    key: 'effectivePriceChangePct', label: '相对涨幅',
    value: metrics.effectivePriceChangePct == null ? '—' : `${(metrics.effectivePriceChangePct / 100).toFixed(2)}×`,
    color: pnlExportColor(metrics.effectivePriceChangePct == null ? null : metrics.effectivePriceChangePct / 100), valueClassName: pnlColor(metrics.effectivePriceChangePct == null ? null : metrics.effectivePriceChangePct / 100),
    help: <><p className="font-mono">{EFFECTIVE_PRICE_CHANGE_FORMULA}</p><p>{EFFECTIVE_PRICE_CHANGE_RULE}</p><EffectivePriceChangeWorked basis={metrics.geometricMetricBasis} /><p>按倍数展示，例如比值 2 显示 2.00×，参与 b 计算也是 2。没有实际加仓、主力尚未平仓、缺少 F / Kₘ / E / K初 或初始每币风险不大于 0 时显示「—」。</p><p>{PRICE_CHANGE_EXIT_RULE_TEXT}</p></>,
  });
  built.push({
    key: 'positionGeometricMultiple', label: '几何仓位',
    value: formatActualTheoreticalMetric(metrics.positionGeometricMultiple, metrics.positionGeometricMultipleTheoretical, value => `${value.toFixed(2)}x`),
    color: '#1E2329', valueClassName: 'text-foreground/85',
    help: <><p>实际几何仓位与成交明细最后一笔加仓的即时几何仓位一致。</p><p>读数括号内为理论值，括号前为实际值。</p><p className="font-mono">几何仓位 = {POSITION_GEOMETRIC_FORMULA}</p><PositionGeometricWorked basis={metrics.geometricMetricBasis} actual={metrics.positionGeometricMultiple} /><p>{POSITION_GEOMETRIC_ALPHA_RULE}</p><p>首仓包含初始主力和镜像。中途减仓按实际成交扣除，最终全平不计为仓位归零。依据不完整时显示「—」。</p>
      <div className="space-y-2 border-t border-border/60 pt-2" data-testid="position-geometric-theoretical-help">
        <p className="font-medium text-foreground">几何仓位（理论） <span className="font-mono tabular-nums">{metrics.positionGeometricMultipleTheoretical == null ? '—' : `${metrics.positionGeometricMultipleTheoretical.toFixed(2)}x`}</span></p>
        <p className="font-mono">{POSITION_THEORETICAL_FORMULA}</p><PositionGeometricWorked basis={metrics.geometricMetricBasis} theoretical /><p>{LEG_THEORETICAL_FACTOR_HINT}</p>
      </div></>,
  });
  {
    const worked = computeMagicB(metrics.effectivePriceChangePct, metrics.positionGeometricMultiple);
    const theoreticalWorked = computeMagicB(metrics.effectivePriceChangePct, metrics.positionGeometricMultipleTheoretical);
    const number = (value: number) => Number(value.toPrecision(12)).toString();
    built.push({
      key: 'magicB', label: '神奇的 b',
      value: formatActualTheoreticalMetric(magicB, theoreticalWorked, value => formatOverviewPayoffRatio(value * 100)),
      color: pnlExportColor(magicB == null ? null : Number(magicB.toFixed(2))), valueClassName: pnlColor(magicB == null ? null : Number(magicB.toFixed(2))),
      help: <><p>读数括号内为神奇的 b（理论），括号前为实际几何公式 b。</p><MagicBMethodFormulas geometricWorked={
      worked != null && <div className="space-y-2 border-t border-border/60 pt-2 font-mono tabular-nums break-words" data-testid="magic-b-worked">
        <div className="text-[10px] font-medium text-muted-foreground">本场计算过程</div>
        <EffectivePriceChangeWorked basis={metrics.geometricMetricBasis} />
        <div>相对涨幅 G = {number(metrics.effectivePriceChangePct! / 100)} 倍</div>
        <div>b = {number(metrics.positionGeometricMultiple!)} × {number(metrics.effectivePriceChangePct! / 100)}</div>
        <div className="font-semibold">≈ {worked.toFixed(8)}</div>
        <div className="font-sans text-[10px] text-muted-foreground">按完整精度计算，代入值仅作四舍五入展示。</div>
      </div>} theoreticalWorked={
        theoreticalWorked != null ? <div className="space-y-2 border-t border-border/60 pt-2 font-mono tabular-nums break-words" data-testid="magic-b-theoretical-worked">
          <div className="text-[10px] font-medium text-muted-foreground">本场计算过程</div>
          <div>几何仓位（理论） = {number(metrics.positionGeometricMultipleTheoretical!)}</div>
          <EffectivePriceChangeWorked basis={metrics.geometricMetricBasis} />
          <div>相对涨幅 G = {number(metrics.effectivePriceChangePct! / 100)} 倍</div>
          <div>b（理论） = {number(metrics.positionGeometricMultipleTheoretical!)} × {number(metrics.effectivePriceChangePct! / 100)}</div>
          <div className="font-semibold">≈ {theoreticalWorked.toFixed(8)}</div>
          <div className="font-sans text-[10px] text-muted-foreground">按完整精度计算，代入值仅作四舍五入展示。</div>
        </div> : <p data-testid="magic-b-theoretical-unavailable">本场：—（理论几何仓位或相对涨幅缺少有效依据）</p>
      } />
      {magicB == null && <p>几何仓位或相对涨幅缺少有效依据时显示「—」。</p>}
      <p>{MAGIC_B_RULE}</p></>,
    });
  }
  {
    // 【用户要求】单位涨幅 ΔP、单位利润 U、仓位利润 W：说明里给公式与本场代入
    const basis = metrics.geometricMetricBasis;
    const E = basis?.initialEntryPrice ?? null;
    const Q = basis?.initialCoins ?? null;
    const G = metrics.unitRise ?? null;
    const U = metrics.unitProfit ?? null;
    const W = metrics.positionProfit ?? null;
    const WT = metrics.positionProfitTheoretical ?? null;
    const m = metrics.positionGeometricMultiple ?? null;
    const mT = metrics.positionGeometricMultipleTheoretical ?? null;
    const coins = (value: number) => Number(value.toPrecision(8)).toString();
    const worked = (lines: ReactNode) => (
      <div className="space-y-1 border-t border-border/60 pt-2 font-mono tabular-nums break-words">
        <div className="font-sans text-[10px] font-medium text-muted-foreground">本场计算过程</div>
        {lines}
        <div className="font-sans text-[10px] text-muted-foreground">按完整精度计算，代入值仅作四舍五入展示。</div>
      </div>
    );
    const entryRise = computeEntryEffectiveRisePct(G, E);
    const displayedEntryRise = entryRise == null ? null : Number(entryRise.toFixed(2));
    built.push({
      key: 'entryEffectiveRisePct', label: '开仓价的有效涨幅', value: formatLegPriceChangePct(entryRise),
      color: pnlExportColor(displayedEntryRise), valueClassName: pnlColor(displayedEntryRise),
      help: <><p className="font-mono">{ENTRY_EFFECTIVE_RISE_FORMULA}</p><p>ΔP = F − Kₘ，与原单位涨幅使用同一份离场价和末次加仓支撑线。分母取初始开仓价；初始主力与镜像同批开仓时按币量加权，与几何计算的首次开仓价一致。</p>
        {entryRise != null && G != null && E != null
          ? worked(<div>本场：{formatUnitRise(G)} ÷ {formatUnitRise(E)} × 100% = {formatLegPriceChangePct(entryRise)}</div>)
          : <p>本场：—（缺少有效的 ΔP 或首次开仓价）</p>}
        <p>读数以百分比显示。首次开仓价不使用后续加仓价或加仓后的持仓均价；缺少依据或开仓价不大于零时显示「—」。</p></>,
    });
    built.push({
      key: 'unitProfit', label: '单位利润 U', value: formatUnitUsd(U),
      color: pnlExportColor(U), valueClassName: pnlColor(U),
      help: <><p className="font-mono">{UNIT_PROFIT_FORMULA}</p><p>{UNIT_PROFIT_RULE}</p>
        {U != null && Q != null && G != null
          ? worked(<div>U = {coins(Q)} 币 × {formatUnitRise(G)} ≈ {formatUnitUsd(U)} USDT</div>)
          : <p>本场：—</p>}
        <p>{UNIT_METRICS_MISSING_RULE}</p></>,
    });
    built.push({
      key: 'positionProfit', label: '仓位利润 W',
      value: formatActualTheoreticalMetric(W, WT, formatUnitUsd),
      color: pnlExportColor(W), valueClassName: pnlColor(W),
      help: <><p className="font-mono">{POSITION_PROFIT_FORMULA}</p>
        <div className="space-y-1">
          <div className="text-[10px] font-medium text-foreground/85">方法一（读数括号外）</div>
          <p className="font-mono">W = U × 几何仓位</p>
          {W != null && U != null && m != null
            ? worked(<div>W = {formatUnitUsd(U)} × {m.toFixed(4)} ≈ {formatUnitUsd(W)} USDT</div>)
            : <p>本场：—</p>}
        </div>
        <div className="space-y-1 border-t border-border/60 pt-2">
          <div className="text-[10px] font-medium text-foreground/85">方法二（读数括号内）</div>
          <p className="font-mono">W = U × 几何仓位（理论）</p>
          {WT != null && U != null && mT != null
            ? worked(<div>W（理论）= {formatUnitUsd(U)} × {mT.toFixed(4)} ≈ {formatUnitUsd(WT)} USDT</div>)
            : <p>本场：—（理论几何仓位或单位利润缺少有效依据）</p>}
        </div>
        <p>{POSITION_PROFIT_RULE}</p>
        <p>{UNIT_METRICS_MISSING_RULE}</p></>,
    });
  }
  if(metrics.halfMirror) {
    const mirror=metrics.halfMirror;
    built.push({key:'halfMirror',label:'镜像平衡减仓',value:mirror.text,color:pnlExportColor(mirror.value),valueClassName:mirror.value==null?'text-muted-foreground':pnlColor(mirror.value),
      help:<><p>{mirror.detail}</p><p>百分数为开仓至镜像成交的实际价格涨幅；整笔交易回报率另计。默认上涨 5% 卖出初始币数的 50%；若已自定义比例，以该轮实际保存的设置与成交为准。未启用、待评估、未触发和缺数据不填成零收益，也不根据峰值涨幅推断成交。</p></>});
  }
  const byKey = new Map(built.map(item => [item.key, item]));
  const items: CampaignPnlOverviewItem[] = [
    ...[PNL_OVERVIEW_LEFT_COLUMN, PNL_OVERVIEW_RIGHT_COLUMN, PNL_OVERVIEW_THIRD_COLUMN].flatMap((keys, column) =>
      keys.filter(key => byKey.has(key)).map(key => ({ ...byKey.get(key)!, column: column as 0 | 1 | 2 }))),
  ];

  if (!metrics.helpOverrides && !metrics.extraNotes) return items;
  return items.map(item => ({ ...item, help: withHelpCustomisation(item.key, item.help, metrics) }));
}
