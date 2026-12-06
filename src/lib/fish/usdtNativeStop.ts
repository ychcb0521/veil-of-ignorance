import type { QualityGroup } from './quality';
import { isLegacyQualityPlan } from './qualityLegacyEngine';

/**
 * 【用户要求】2026-12-06 币安实盘交易所止损「最小损失」口径。
 *
 * v1（未选此项的方案，原样保留）：按阶段只取一个参照——首仓取开仓时冻结的独立止损线／静态回撤线，
 * 镜像成交后改取自由静态最大回撤线，加仓后改取最近一次加仓保底价；开仓后不再读取最新箱体线，
 * 换阶段时止损价可能下调。
 *
 * v2（native-stop-tightest-v2）：每次核对时收集当下仍在生效、且能以触价止损如实表达的全部退出参照
 * （最新已确认的触碰型只升不降箱体线含 DBL-5、静态回撤线、镜像后自由静态最大回撤线、加仓保底价），
 * 取最高价（做多时即亏损最小者）；交易所止损只上移、不下调。需要收盘确认的线不挂交易所，仍由网页端收盘触发。
 */
export const NATIVE_STOP_TIGHTEST_VERSION = 'native-stop-tightest-v2' as const;
export const NATIVE_STOP_TIGHTEST_LABEL = '交易所止损取最小损失参照';
export const NATIVE_STOP_TIGHTEST_SUMMARY =
  '币安实盘的交易所止损每次核对时取所有在效退出参照（最新已确认的触碰型箱体线含 DBL-5、静态回撤、镜像后自由静态最大回撤、加仓保底）中最高的一条，只上移不下调；收盘确认的线仍由网页端触发。';

/** A router plan opts in only when both frozen branches do, so the exchange never runs a mixed rule. */
export function wantsTightestNativeStop(plan?: QualityGroup): boolean {
  if (!plan) return false;
  if (plan.router) return wantsTightestNativeStop(plan.router.structure) && wantsTightestNativeStop(plan.router.attack);
  return plan.nativeStopVersion === NATIVE_STOP_TIGHTEST_VERSION && !isLegacyQualityPlan(plan);
}

export type NativeStopSource = 'entry-line' | 'entry-static' | 'box-line' | 'free-static' | 'addition-floor' | 'ratchet';
export type NativeStopWorkingType = 'MARK_PRICE' | 'CONTRACT_PRICE';
export interface NativeStopCandidate {
  source: NativeStopSource;
  /** Raw price before tick rounding. */
  price: number | undefined;
  /** Lines are supports: the stop sits on or just below them. Percent floors round up like v1. */
  round: 'down' | 'up';
}
export interface TightestNativeStop { trigger: number; source: NativeStopSource }

const decimals = (tick: number) => {
  const text = String(tick);
  if (text.includes('e-')) return Number(text.split('e-')[1]);
  return text.includes('.') ? text.split('.')[1].length : 0;
};

/** Round to the tick grid the same way v1 does (floor for lines, ceil for percent floors). */
export function roundStopToTick(price: number, tick: number, round: 'down' | 'up'): number {
  const ticks = price / tick;
  const units = round === 'down' ? Math.floor(ticks + 1e-9) : Math.ceil(ticks - 1e-9);
  return Number((units * tick).toFixed(decimals(tick)));
}

/**
 * Highest valid candidate on the tick grid. `ceiling` is the current bid: a stop at or above it would fire
 * immediately (Binance rejects it), so such candidates are skipped and the web monitor owns that exit.
 */
export function tightestNativeStop(candidates: readonly NativeStopCandidate[], tick: number, ceiling?: number): TightestNativeStop | undefined {
  if (!(tick > 0)) return;
  let best: TightestNativeStop | undefined;
  for (const candidate of candidates) {
    const { price } = candidate;
    if (price === undefined || !Number.isFinite(price) || !(price > 0)) continue;
    const trigger = roundStopToTick(price, tick, candidate.round);
    if (!(trigger > 0)) continue;
    if (ceiling !== undefined && trigger >= ceiling) continue;
    if (!best || trigger > best.trigger) best = { trigger, source: candidate.source };
  }
  return best;
}
