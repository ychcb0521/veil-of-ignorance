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

/**
 * 【用户要求】2026-12-07 native-stop-template-lines-v3：「模板中的保本线不作为止损依据，保本线＋冗余才组成了止损线」。
 * 与 v2 的区别：
 * - 不再把加仓保本底线 F（加仓定量用的保本线，无冗余）挂成交易所止损；
 * - 箱体参照改读模板里当下阶段生效的触碰型卖出线（各自已扣模板设定的冗余），含镜像前／镜像后分阶段规则与加仓后的一票条件阶段；
 * - 只升不降只在同一阶段内（镜像与否 × 加仓次数）成立，换阶段按新阶段的模板线重新取。
 * 静态回撤线、镜像后自由静态最大回撤线照旧参与。v2 与原口径的模板原样保留。
 */
export const NATIVE_STOP_TEMPLATE_LINES_VERSION = 'native-stop-template-lines-v3' as const;
export const NATIVE_STOP_TEMPLATE_LINES_LABEL = '交易所止损取模板卖出线（保本线不作止损）';
export const NATIVE_STOP_TEMPLATE_LINES_SUMMARY =
  '币安实盘的交易所止损只取模板卖出线：当下阶段生效的触碰型箱体卖出线（已含各自冗余）、静态回撤、镜像后自由静态最大回撤，取最高一条；加仓保本底线不挂交易所；同一阶段内只上移，换阶段重新取。';
export type NativeStopVersion = typeof NATIVE_STOP_TIGHTEST_VERSION | typeof NATIVE_STOP_TEMPLATE_LINES_VERSION;
export const NATIVE_STOP_VERSIONS: readonly NativeStopVersion[] = [NATIVE_STOP_TIGHTEST_VERSION, NATIVE_STOP_TEMPLATE_LINES_VERSION];

/** A router plan opts in only when both frozen branches use the same version, so the exchange never runs a mixed rule. */
export function nativeStopVersionOf(plan?: QualityGroup): NativeStopVersion | undefined {
  if (!plan) return;
  if (plan.router) {
    const structure = nativeStopVersionOf(plan.router.structure);
    return structure && structure === nativeStopVersionOf(plan.router.attack) ? structure : undefined;
  }
  return plan.nativeStopVersion && NATIVE_STOP_VERSIONS.includes(plan.nativeStopVersion) && !isLegacyQualityPlan(plan) ? plan.nativeStopVersion : undefined;
}

export function wantsTightestNativeStop(plan?: QualityGroup): boolean {
  return nativeStopVersionOf(plan) === NATIVE_STOP_TIGHTEST_VERSION;
}

export function wantsTemplateLineNativeStop(plan?: QualityGroup): boolean {
  return nativeStopVersionOf(plan) === NATIVE_STOP_TEMPLATE_LINES_VERSION;
}

export const nativeStopVersionLabel = (version: NativeStopVersion) =>
  version === NATIVE_STOP_TEMPLATE_LINES_VERSION ? NATIVE_STOP_TEMPLATE_LINES_LABEL : NATIVE_STOP_TIGHTEST_LABEL;
export const nativeStopVersionSummary = (version: NativeStopVersion) =>
  version === NATIVE_STOP_TEMPLATE_LINES_VERSION ? NATIVE_STOP_TEMPLATE_LINES_SUMMARY : NATIVE_STOP_TIGHTEST_SUMMARY;

export type NativeStopSource = 'limited-static' | 'entry-line' | 'entry-static' | 'box-line' | 'template-line' | 'free-static' | 'addition-floor' | 'ratchet';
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
