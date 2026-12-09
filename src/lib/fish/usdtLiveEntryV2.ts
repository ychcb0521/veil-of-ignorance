import type { QualityGroup } from './quality';
import { isLegacyQualityPlan } from './qualityLegacyEngine';
import { LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5, LIVE_ENTRY_VERSIONS, type LiveEntryVersion } from './usdtLiveEntry';

export { LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 };
export const LIVE_ENTRY_V2_LABEL = '实盘首仓从入选确认起算';
export const LIVE_ENTRY_V2_SUMMARY =
  '币安实盘首仓有效期从入选确认起算 120 秒（不再从首次捕到起算）；首次捕到后超过 120 秒才下单时，卖一价须不高于模拟盘入场价 1%，否则继续等待；首次捕到至入选确认超过 30 分钟的信号仍只进模拟盘。';

/** A router plan opts in only when both frozen branches do. */
export function wantsLiveEntryV2(plan?: QualityGroup): boolean {
  if (!plan) return false;
  if (plan.router) return wantsLiveEntryV2(plan.router.structure) && wantsLiveEntryV2(plan.router.attack);
  return plan.liveEntryVersion === LIVE_ENTRY_V2 && !isLegacyQualityPlan(plan);
}

export const LIVE_ENTRY_V3_LABEL = '实盘首仓捕到起 300 秒';
export const LIVE_ENTRY_V3_SUMMARY =
  '币安实盘首仓有效期从首次捕到起算 300 秒；首次捕到至入选确认超过 300 秒的信号只进模拟盘。（2026-12-07 用户要求放宽，原 120 秒口径原样保留）';
export const LIVE_ENTRY_V4_LABEL = '实盘首仓入选起 300 秒';
export const LIVE_ENTRY_V4_SUMMARY =
  '币安实盘首仓有效期从入选确认起算 300 秒；首次捕到满 300 秒后，卖一价须不高于模拟盘入场价 3%（更便宜照买），否则在有效期内继续等待；从首次捕到起最多等 30 分钟，首次捕到至入选确认超过 30 分钟的信号只进模拟盘。（2026-12-07 用户要求放宽，原 v2 口径原样保留）';
export const LIVE_ENTRY_V5_LABEL = '实盘首仓捕到起 300 秒（限价上限 +2.5%）';
export const LIVE_ENTRY_V5_SUMMARY =
  '币安实盘首仓有效期从首次捕到起算 300 秒；全程卖一价须不高于模拟盘入场价 +2.5%（更便宜照买），超过 +2.5% 不追高、在有效期内继续等待；首次捕到至入选确认超过 300 秒的信号只进模拟盘。（2026-12-09 新增独立版本，原 v1/v2/v3/v4 原样保留）';
export const LIVE_ENTRY_LABELS: Record<LiveEntryVersion, { label: string; summary: string }> = {
  [LIVE_ENTRY_V2]: { label: LIVE_ENTRY_V2_LABEL, summary: LIVE_ENTRY_V2_SUMMARY },
  [LIVE_ENTRY_V3]: { label: LIVE_ENTRY_V3_LABEL, summary: LIVE_ENTRY_V3_SUMMARY },
  [LIVE_ENTRY_V4]: { label: LIVE_ENTRY_V4_LABEL, summary: LIVE_ENTRY_V4_SUMMARY },
  [LIVE_ENTRY_V5]: { label: LIVE_ENTRY_V5_LABEL, summary: LIVE_ENTRY_V5_SUMMARY },
};
export const isLiveEntryVersion = (value: unknown): value is LiveEntryVersion => (LIVE_ENTRY_VERSIONS as readonly unknown[]).includes(value);

/** Plan-level first-entry rule; undefined = v1. A router plan uses a version only when both frozen branches choose the same one. */
export function liveEntryVersionOf(plan?: QualityGroup): LiveEntryVersion | undefined {
  if (!plan) return undefined;
  if (plan.router) {
    const structure = liveEntryVersionOf(plan.router.structure);
    return structure === liveEntryVersionOf(plan.router.attack) ? structure : undefined;
  }
  return isLiveEntryVersion(plan.liveEntryVersion) && !isLegacyQualityPlan(plan) ? plan.liveEntryVersion : undefined;
}
