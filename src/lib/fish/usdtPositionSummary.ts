/**
 * 币安实盘持仓的即时读数：加仓次数、几何仓位 M、盈亏比 b。
 * 【用户要求】2026-12-07「显示的信息简洁一些，标的名称、名义仓位、浮动盈亏、镜像与否、加仓次数、即时几何仓位、盈亏比 b……
 * 具体的你可以去交易战役中学习。其余的细节信息放到折叠中」。
 *
 * 与交易战役同口径（campaignGeometricMetrics / usdtLiveCampaignMetrics）：
 * - 几何仓位 M =（1 − αf）× ∏（1 + αₖ）。αf = 首次加仓前第一笔减仓币数 ÷ 首仓币数；αₖ = 第 k 次加仓币数 ÷ 加仓前持币数。
 * - 盈亏比 b = 盈亏 ÷ 初始最大预期亏损 L₀，L₀ = 首仓名义金额 × 初始风险百分比。持仓中用「已实现 + 余仓浮动」即时计算，手续费前。
 */
import type { QualityGroup } from './quality';
import { isSelectedL0, L0_DRAWDOWN } from './qualityVeto';
import { initialLimitedDrawdownPct, initialPayoffRiskThreshold, timedDrawdownPayoffPct } from './qualityStaticDrawdownSell';
import type { UsdtMirrorFill } from './usdtPositionMirror';

export interface UsdtPositionSummary { addCount: number; geometric: number | null; realized: number | null; payoffRatio: number | null; openingNotional: number }

/** 初始风险百分比；与 usdtLiveRiskMetrics 相同，没有方案时按 3%。所选 L₀ 需执行端记录的读数，这里拿不到时返回 null。 */
export function usdtPositionRiskPct(plan?: QualityGroup): number | null {
  const valid = (v?: number | null) => v != null && Number.isFinite(v) && v > 0 && v <= 100 ? v : undefined;
  if (!plan) return 3;
  const opening = plan.router?.structure ?? plan;
  if (isSelectedL0(opening.payoffRiskVersion)) return opening.payoffRiskVersion === L0_DRAWDOWN ? valid(initialLimitedDrawdownPct(opening)) ?? null : null;
  return valid(timedDrawdownPayoffPct(plan) ?? initialPayoffRiskThreshold(plan)) ?? 3;
}

export function usdtPositionSummary(fills: readonly UsdtMirrorFill[], direction: 'long' | 'short', unrealizedPnl: number, riskPct: number | null): UsdtPositionSummary {
  const sign = direction === 'long' ? 1 : -1, openingId = fills[0]?.orderId;
  const adds = new Map<string, number>();
  let held = 0, cost = 0, openingSize = 0, openingNotional = 0, firstCut = 0, realized = 0, valid = fills.length > 0;
  let firstCutId: string | undefined;
  for (const fill of fills) {
    const qty = Number(fill.positionQuantity), price = Number(fill.price);
    if (!(qty > 0 && price > 0 && Number.isFinite(qty * price))) { valid = false; continue; }
    if (fill.action === 'reduce') {
      if (!(held > 0)) { valid = false; continue; }
      const average = cost / held, sold = Math.min(qty, held);
      realized += sign * (price - average) * sold;
      cost -= average * sold; held -= sold;
      if (!adds.size) { firstCutId ??= fill.orderId; if (firstCutId === fill.orderId) firstCut += sold; }
    } else {
      if (fill.orderId === openingId) { openingSize += qty; openingNotional += qty * price; }
      else adds.set(fill.orderId, (adds.get(fill.orderId) ?? 1) * (1 + qty / held));
      cost += qty * price; held += qty;
    }
  }
  const geometric = valid && openingSize > 0 ? (1 - firstCut / openingSize) * [...adds.values()].reduce((m, f) => m * f, 1) : null;
  const loss = riskPct == null ? 0 : openingNotional * riskPct / 100;
  const payoffRatio = valid && loss > 0 && Number.isFinite(unrealizedPnl) ? (realized + unrealizedPnl) / loss : null;
  return { addCount: adds.size, geometric, realized: valid ? realized : null, payoffRatio, openingNotional };
}
