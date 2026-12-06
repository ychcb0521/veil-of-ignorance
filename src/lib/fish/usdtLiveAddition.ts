import type { QualityGroup } from './quality';
import { isLegacyQualityPlan } from './qualityLegacyEngine';

/**
 * 【用户要求】2026-12-06 币安实盘加仓「按策略完整执行」口径。
 *
 * v1（未选此项的方案，原样保留）：加仓动作须在信号后 120 秒内送达执行端；执行端看不到镜像实际成交、
 * 或按实盘价格重算的风险预算小于方案金额时，整轮跳过。
 *
 * v2（live-addition-v2）：
 *  - 补单有效期延长到信号后 5 分钟。超过原 120 秒后，仍须卖一价不高于信号价 1%（价格有效）、
 *    且高于本轮支撑线，冻结额度照常按实盘价格重算；价格暂不满足时继续等待，不作废。
 *  - 执行端尚未看到镜像实际成交时，在有效期内等待镜像成交后再加仓，不作废。
 *  - 实盘滑点下风险预算小于方案金额时，按缩小后的额度加仓，不整轮跳过。
 */
export const LIVE_ADDITION_V2 = 'live-addition-v2' as const;
export const LIVE_ADDITION_V2_LABEL = '实盘加仓完整执行';
export const LIVE_ADDITION_V2_SUMMARY =
  '币安实盘加仓补单有效期延长到信号后 5 分钟（超过 120 秒后须卖一价不高于信号价 1% 且高于支撑线），未见镜像实际成交时等待，风险预算不足时按缩小后的额度加仓。';
/** Original freshness window for live buys (v1). */
export const LIVE_ADDITION_V1_WINDOW_MS = 120_000;
export const LIVE_ADDITION_V2_WINDOW_MS = 300_000;
/** Beyond the v1 window, a late addition only goes out while the ask is within this of the signal price. */
export const LIVE_ADDITION_V2_LATE_PRICE_PCT = 1;

/** A router plan opts in only when both frozen branches do. */
export function wantsLiveAdditionV2(plan?: QualityGroup): boolean {
  if (!plan) return false;
  if (plan.router) return wantsLiveAdditionV2(plan.router.structure) && wantsLiveAdditionV2(plan.router.attack);
  return plan.liveAdditionVersion === LIVE_ADDITION_V2 && !isLegacyQualityPlan(plan);
}

/** Late (past the v1 window) additions keep waiting unless the ask is still close to the signal price. */
export function lateAdditionPriceValid(ask: number, signalPrice: number | undefined): boolean {
  if (!(Number.isFinite(ask) && ask > 0)) return false;
  if (signalPrice === undefined || !(Number.isFinite(signalPrice) && signalPrice > 0)) return false;
  return ask <= signalPrice * (1 + LIVE_ADDITION_V2_LATE_PRICE_PCT / 100) * (1 + 1e-9);
}
