import { evaluateCampaignAddSizing, formatAddSizingCoinQuantity, resolveCampaignAddQuantitySteps, type AddSizingVerdict, type CampaignAddSizingInput } from '@/lib/campaignAddSizingCheck';

export const LEG_GEOMETRIC_FACTOR_LABEL = '仓位的几何复利（1+α）';
export const LEG_GEOMETRIC_FACTOR_HINT = '仓位的几何复利：本次仓位倍数 = 1 + α；α = 本次实际加仓金额 ÷ 加仓前按本次成交价折算的市值（USDT）。按实际成交计算，不是可允许加仓上限。实际几何仓位取最后一次加仓后市值 ÷ 首仓按该成交价折算的市值（USDT）。';

export interface LegGeometricFactor {
  kind?: 'reduction';
  beforeCoins: number;
  addCoins: number;
  multiple: number;
  positionAfter?: number;
  market?: {price:number;before:number;added:number;initial:number|null};
}

export interface LegTheoreticalGeometricFactor extends LegGeometricFactor {
  costLine: number; support: number; adjustedSupport: number; addPrice: number;
  bankedProfit: number; firstAdd: boolean; alpha: number;
}

export const LEG_THEORETICAL_FACTOR_HINT = '仓位的几何复利（理论）：α₁ = max(0, K₁ + G ÷ Q₁ − S₁) ÷ (T₁ − K₁)。K₁ + G ÷ Q₁ 只用于分子的等效覆盖预算，分母保留实际支撑线。之后 αₖ = max(0, Kₖ + Hₖ ÷ Qₖ − S前) ÷ (Tₖ − Kₖ)，S前为当次加仓前实际仓位的加权成本线，不扣 G。G 含本场中途对冲空单（主空则是对冲多单）已平掉的盈亏；Hₖ 是上一次加仓之后才平掉的那部分空单盈亏。空单以盈利结束与镜像止盈一致、加进来，以亏损结束则相反、带「−」扣掉——与加仓计算器的「空单盈亏」同一口径。各轮按实际持仓状态独立推算，不模拟另一套理论成交；缺少依据显示「—」。空单方向按价格距离对称计算。';

/** Price-derived capacities, distinct from actual fills and the ongoing Plan B verdict. */
export function buildCampaignLegTheoreticalFactors(input: CampaignAddSizingInput, verdicts?: Map<string, AddSizingVerdict>): Map<string, LegTheoreticalGeometricFactor | null> {
  const checks = verdicts ?? evaluateCampaignAddSizing(input);
  const firstDirections = new Set<string>();
  /** 每个方向上一次加仓时已计入的空单盈亏：之后的加仓只再计新平掉的那部分，同一笔不计两次 */
  const hedgeSeen = new Map<string, number>();
  return new Map(resolveCampaignAddQuantitySteps(input).map(step => {
    const leg = input.legs.find(item => item.id === step.legId)!;
    const firstAdd = !firstDirections.has(leg.direction ?? 'long');
    firstDirections.add(leg.direction ?? 'long');
    const v = checks.get(step.legId), d = leg.direction === 'short' ? -1 : 1;
    const Q = step.beforeCoins, K = v?.s1, T = v?.s2, Y = v?.cushion;
    const direction = leg.direction ?? 'long';
    const hedgeTotal = v?.hedgeBanked ?? 0;
    const G = firstAdd ? v?.banked : hedgeTotal - (hedgeSeen.get(direction) ?? 0);
    if (Number.isFinite(hedgeTotal)) hedgeSeen.set(direction, hedgeTotal);
    if (!v || v.status === 'unknown' || Q == null || !(Q > 0) || K == null || T == null || Y == null || G == null
      || ![Q, K, T, Y, G].every(Number.isFinite) || (T - K) * d <= 0) return [step.legId, null];
    const costLine = K - Y / (Q * d), adjustedSupport = K + d * G / Q;
    const alpha = Math.max(0, (adjustedSupport - costLine) * d) / ((T - K) * d), multiple = 1 + alpha;
    if (![costLine, adjustedSupport, alpha, multiple, Q * alpha].every(Number.isFinite) || costLine <= 0) return [step.legId, null];
    return [step.legId, { beforeCoins: Q, addCoins: Q * alpha, multiple, costLine, support: K, adjustedSupport, addPrice: T, bankedProfit: G, firstAdd, alpha }];
  }));
}

// The final row and the overview must use the same unrounded inventory snapshot.
export function campaignLegGeometricFactor(step: ReturnType<typeof resolveCampaignAddQuantitySteps>[number]): LegGeometricFactor | null {
  const { beforeCoins, addCoins, initialCoins, openTime } = step;
  if (!Number.isFinite(openTime) || beforeCoins == null || addCoins == null
    || !(beforeCoins > 0 && addCoins > 0) || !Number.isFinite(beforeCoins + addCoins)) return null;
  const {price,addedUsdt:added}=step;
  if(price==null||added==null||!(price>0&&added>0))return null;
  const before=beforeCoins*price;
  const initial=initialCoins==null?null:initialCoins*price;
  if(!(before>0)||!Number.isFinite(before+added))return null;
  const multiple = 1 + added / before;
  if (!Number.isFinite(multiple)) return null;
  const after = initialCoins != null && initialCoins > 0 && Number.isFinite(initialCoins)
    ? (before + added) / initial! : NaN;
  return { beforeCoins, addCoins, multiple, market:{price,before,added,initial}, positionAfter: Number.isFinite(after) && after > 0 ? after : undefined };
}

export function buildCampaignLegGeometricFactors(input: CampaignAddSizingInput): Map<string, LegGeometricFactor | null> {
  return new Map(resolveCampaignAddQuantitySteps(input).map(step => [step.legId, campaignLegGeometricFactor(step)]));
}

export function formatPositionAfterAdd(factor: LegGeometricFactor | null | undefined): string {
  const value = factor?.positionAfter;
  return value != null && Number.isFinite(value) ? value.toFixed(2) + '×' : '—';
}

export function formatLegGeometricFactor(factor: LegGeometricFactor | null | undefined): string {
  return factor ? `${factor.multiple.toFixed(2)}×` : '—';
}

export function describeLegGeometricFactor(factor: LegGeometricFactor | null | undefined): string {
  if (factor?.kind === 'reduction') return `1 − αf = 1 − ${formatAddSizingCoinQuantity(factor.addCoins)} ÷ ${formatAddSizingCoinQuantity(factor.beforeCoins)} ≈ ${formatLegGeometricFactor(factor)}；减仓前基数包含初始主力与镜像币数。`;
  if(factor?.market)return `1 + α = 1 + ${factor.market.added.toFixed(2)} USDT ÷ ${factor.market.before.toFixed(2)} USDT ≈ ${formatLegGeometricFactor(factor)}`;
  return factor
    ? `1 + α = 1 + ${formatAddSizingCoinQuantity(factor.addCoins)} ÷ ${formatAddSizingCoinQuantity(factor.beforeCoins)} ≈ ${formatLegGeometricFactor(factor)}；按完整精度计算，显示值四舍五入。`
    : '缺少实际加仓币数或加仓前持币数，无法计算。';
}
