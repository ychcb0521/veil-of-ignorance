/**
 * 开仓前按强平距离限制杠杆（liquidation-guard-v1）。
 * 【用户要求】2026-12-07 FIGHT 20 倍逐仓在约 −2.5% 被强平，3% 止损没机会触发：
 * 「开仓前读取该币的维持保证金率，算出强平距离，如果强平距离不大于止损距离加一点余量（例如 0.5%），就自动降低杠杆，
 *  直到强平线落在止损线外侧。」
 *
 * 逐仓多单的强平距离按 1 ÷ 杠杆 − 维持保证金率 估算（不计维持保证金速算额，偏保守）。
 * 名义仓位不变，只降低杠杆、多占保证金；降到 1 倍仍不满足时不开实盘。
 */
export const LIQUIDATION_GUARD_V1 = 'liquidation-guard-v1' as const;
export const LIQUIDATION_GUARD_BUFFER = 0.005;

export const liquidationDistance = (leverage: number, maintMarginRatio: number) => 1 / leverage - maintMarginRatio;

/** 返回满足「强平距离 > 止损距离 + 0.5%」的最高杠杆（不超过原杠杆）；0 表示 1 倍也不满足。没有止损距离时不改。 */
export function liquidationSafeLeverage(planned: number, maintMarginRatio: number, stopDistance: number | undefined): number {
  if (!(stopDistance !== undefined && stopDistance > 0 && stopDistance < 1)) return planned;
  if (!(Number.isFinite(maintMarginRatio) && maintMarginRatio >= 0 && maintMarginRatio < 1)) throw Error('币安维持保证金率不可用，未提交买单');
  let leverage = Math.floor(planned);
  while (leverage >= 1 && !(liquidationDistance(leverage, maintMarginRatio) > stopDistance + LIQUIDATION_GUARD_BUFFER)) leverage--;
  return Math.max(0, leverage);
}
