export const DBL5_MIRROR_MODE = 'mirror-dbl5-breakeven-v1' as const;

export const LIVE_FEE_MIRROR = 'mirror-live-fee-breakeven-v1' as const;

/**
 * 错过镜像止盈后按现价补卖（mirror-catchup-v1）。
 * 【用户要求】2026-12-07「如果因为网络与延迟错过了镜像止盈，且当前价格高于镜像止盈的价格，按照当时的止损线、成本线、现价，
 * 算出止盈比例，然后止盈，实盘和模拟盘都如此。」比例不超过原定卖出比例（用户确认「按建议做」）。
 * 只在方案勾选后生效；未勾选的方案与全部已存模板完全不变。
 */
export const MIRROR_CATCHUP_V1 = 'mirror-catchup-v1' as const;
/** 触及镜像价的那一分钟收盘后超过这段时间才被回放读到，视为错过（离线、断网或执行端停摆）。 */
export const MIRROR_CATCHUP_LATE_MS = 2 * 60_000;
export const MIRROR_CATCHUP_LABEL = '错过镜像止盈后按现价补卖';
/** 镜像平衡：卖出 f 后余仓跌到止损线时的亏损，正好由这笔止盈抵掉。f =（成本 − 止损线）÷（现价 − 止损线），不超过原定比例。 */
export function mirrorCatchUpFraction(cost: number, stopLine: number | undefined, price: number, sellPct: number): number {
  const original = sellPct / 100;
  if (!(stopLine != null && Number.isFinite(stopLine) && stopLine > 0 && stopLine < cost && cost < price && Number.isFinite(price))) return original;
  return Math.min(original, (cost - stopLine) / (price - stopLine));
}
/** 错过时记下的触价时间与当时的镜像价，随检查点保存，下次回放据此补卖。 */
export interface QualityMirrorMissed { at: number; target: number }

/** One limit take-profit per paper position, measured from its original entry. */
export interface QualityMirrorTakeProfit { enabled: boolean; gainPct: number; sellPct: number; mode?: typeof DBL5_MIRROR_MODE; liveSizing?: typeof LIVE_FEE_MIRROR; catchUp?: typeof MIRROR_CATCHUP_V1 }
export interface QualityMirrorFill { estimate?:NonNullable<ReturnType<typeof import('./paperRecoveryPolicy').estimatePaperMirror>>['estimate'] | ReturnType<typeof import('./paperRecoveryPolicy').activationEstimate>['estimate']; at: number; price: number; fraction: number; gainPct: number; atOpen: boolean; /** Exchange execution timestamp, separate from the original strategy observation. */ executedAt?:number;
  /** 错过后按现价补卖：原触价时间、原镜像价与补卖时采用的止损线。 */
  catchUp?: { version: typeof MIRROR_CATCHUP_V1; missedAt: number; target: number; stopLine?: number } }
export const defaultQualityMirror = (): QualityMirrorTakeProfit => ({ enabled: true, gainPct: 5, sellPct: 50 });
export const mirrorIdentity = (rule?: QualityMirrorTakeProfit): unknown[] => rule?.enabled ? [...(rule.mode === DBL5_MIRROR_MODE ? [DBL5_MIRROR_MODE, rule.sellPct] : ['mirror-limit-v1', rule.gainPct, rule.sellPct, ...(rule.liveSizing ? [rule.liveSizing] : [])]), ...(rule.catchUp ? [rule.catchUp] : [])] : [];
export function validateQualityMirror(rule?: QualityMirrorTakeProfit): void {
  if (!rule?.enabled) return;
  if (rule.liveSizing !== undefined && (rule.liveSizing !== LIVE_FEE_MIRROR || rule.mode || rule.sellPct === 100))
    throw Error('实盘手续费保本适用于固定涨幅的部分镜像减仓');
  if (rule.mode !== DBL5_MIRROR_MODE && (!Number.isFinite(rule.gainPct) || rule.gainPct <= 0)) throw new Error('镜像平衡减仓的涨幅须为大于 0 的有限数字');
  if (!Number.isFinite(rule.sellPct) || rule.sellPct <= 0 || rule.sellPct > 100) throw new Error('镜像平衡减仓的卖出比例须大于 0 且不超过 100%');
  if (rule.catchUp !== undefined && (rule.catchUp !== MIRROR_CATCHUP_V1 || rule.sellPct === 100))
    throw new Error('错过镜像后按现价补卖只适用于部分卖出的镜像');
}
export const mirrorLabel = (rule?: QualityMirrorTakeProfit) => rule?.enabled ? (rule.mode === DBL5_MIRROR_MODE ? `镜像平衡减仓：DBL-5 反推触发价，卖出初始币数 ${rule.sellPct}%` : `镜像平衡减仓：涨幅 ≥ ${rule.gainPct}% 卖出初始币数 ${rule.sellPct}%`) + (rule.catchUp ? '；' + MIRROR_CATCHUP_LABEL : '') : '';
/** Actual price gain at the saved execution, independent of allocation and final ROI. */
export function mirrorFillGainPct(entry: number | undefined, fill?: QualityMirrorFill): number | null {
  return entry != null && Number.isFinite(entry) && entry > 0 && fill && Number.isFinite(fill.price) && fill.price > 0
    ? (fill.price / entry - 1) * 100 : null;
}
export function mirrorWeightedReturn(entry: number, mark: number, fill?: QualityMirrorFill): number {
  const fraction = fill?.fraction ?? 0;
  return ((fill ? fraction * (fill.price / entry - 1) : 0) + (1 - fraction) * (mark / entry - 1)) * 100;
}

/** Only mirror-enabled legacy close-confirmation trials need a new cache identity. */
export function mirrorExecutionIdentity(plan:{mirrorTakeProfit?:QualityMirrorTakeProfit;execution?:'intrabar-1m';holdingVetoes?:readonly {enabled:boolean}[];combo?:unknown}):unknown[] {
 return plan.mirrorTakeProfit?.enabled && plan.execution!=='intrabar-1m' && !plan.holdingVetoes?.some(v=>v.enabled) && !plan.combo ? ['mirror-preserve-close-v2'] : [];
}
export function mirrorPnlBreakdown(notional:number,entry:number,mark:number,fill?:QualityMirrorFill) {
 const fraction=fill?.fraction??0;
 const mirrorPnl=fill?notional*fraction*(fill.price/entry-1):0;
 const remainingPnl=notional*(1-fraction)*(mark/entry-1);
 const returnPct=fill?(mirrorPnl+remainingPnl)/notional*100:(mark/entry-1)*100;
 return {mirrorPnl,remainingPnl,totalPnl:fill?mirrorPnl+remainingPnl:notional*returnPct/100,returnPct};
}
