/**
 * entry-pct-fallback-v1：箱体/防守线尚未确认时，实盘首仓先按模板的静态最大回撤百分比止损开出。
 *
 * 【用户要求】2026-12-07 LDO、ESP、PIEVERSE 模拟盘开了、实盘没开：模板的首仓止损用箱体线，
 * 执行端要等这条线在模拟检查点里确认后才买入，有效期内等不到就放弃。用户决定：「用百分比止损先开」。
 *
 * 规则：
 * - 只用于同时配置了触价箱体止损和全程有效静态最大回撤的模板；只有箱体线、没有百分比的模板仍然等线。
 * - 开仓时交易所止损按百分比挂（与只有百分比的模板相同）；箱体线确认后，按该模板的止损版本上移（只上移不下移）。
 * - 开仓前箱体线已经确认的，照旧用箱体线，与之前完全相同。
 */
export const ENTRY_PCT_FALLBACK = 'entry-pct-fallback-v1' as const;

export const validEntryStopPct = (pct: number | undefined): pct is number =>
  pct !== undefined && Number.isFinite(pct) && pct > 0 && pct < 100;
