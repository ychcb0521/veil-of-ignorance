import type { QualityGroup } from './quality';
import { isLegacyQualityPlan } from './qualityLegacyEngine';
import { LIVE_ENTRY_V2 } from './usdtLiveEntry';

export { LIVE_ENTRY_V2 };
export const LIVE_ENTRY_V2_LABEL = '实盘首仓从入选确认起算';
export const LIVE_ENTRY_V2_SUMMARY =
  '币安实盘首仓有效期从入选确认起算 120 秒（不再从首次捕到起算）；首次捕到后超过 120 秒才下单时，卖一价须不高于模拟盘入场价 1%，否则继续等待；首次捕到至入选确认超过 30 分钟的信号仍只进模拟盘。';

/** A router plan opts in only when both frozen branches do. */
export function wantsLiveEntryV2(plan?: QualityGroup): boolean {
  if (!plan) return false;
  if (plan.router) return wantsLiveEntryV2(plan.router.structure) && wantsLiveEntryV2(plan.router.attack);
  return plan.liveEntryVersion === LIVE_ENTRY_V2 && !isLegacyQualityPlan(plan);
}
