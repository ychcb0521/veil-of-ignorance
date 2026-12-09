/**
 * 【用户要求】2026-12-09 paper-offline-replay-v2（2A 路线：严格仿真币安交易所原生条件单）：
 *
 * - A 类（实盘会预挂在币安服务器的交易所原生条件单）：
 *   1. 静态最大回撤止损（static-drawdown / sell-static-drawdown）
 *   2. 已确认的触价型箱体/急拉止损线（box-stop 且 confirmation === 'touch'，不含收盘确认或断裂事件）
 *   3. 镜像止盈限价单（mirror-take-profit 及离线窗口内的限价镜像成交）
 *   4. 高杠杆强平封顶（如 20x 单笔最大亏损不超过 -100% 保证金，杜绝 -294% / -557% 假穿仓）
 *   → 离线重连回放时，按历史 K 线真实触价时点与触发价回填成交（跳空越过按该分钟开盘价）。
 *
 * - B 类（实盘也需网页/执行端算完才发市价单的动态判定条件）：
 *   5m 收盘指标（ADX / BSS / CDA）、1h / 1.5h / 11h 未镜像定时检查、二次支撑断裂、短时跌幅、动态回撤等
 *   → 保留按重连巡检确认时刻报价结算，明确打标「离线迟退」并同时记录历史理论触发时间与价格，仍受强平 -100% 保证金封顶保护。
 */
import type { QualityResult } from './quality';
import type { QualityExitCause } from './qualityVeto';

export const PAPER_OFFLINE_REPLAY_VERSION = 'paper-offline-replay-v2' as const;

export interface PaperOfflineReplayMeta {
  version: typeof PAPER_OFFLINE_REPLAY_VERSION;
  exitClass: 'A' | 'B';
  lateExit: boolean;
  theoreticalTriggerAt: number;
  theoreticalTriggerPrice?: number;
  actualFillAt: number;
  actualFillPrice: number;
  liquidationCapped: boolean;
}

/** 判定退出原因属于 A 类（交易所原生条件单，按历史触价回填）还是 B 类（动态判定，按重连价结算并标离线迟退）。 */
export function classifyOfflineExitCause(cause?: Pick<QualityExitCause, 'kind' | 'boxStopEvidence' | 'boxBreakEvidence'>): 'A' | 'B' {
  if (!cause) return 'B';
  if (cause.kind === 'static-drawdown' || cause.kind === 'sell-static-drawdown') return 'A';
  if (cause.kind === 'mirror-take-profit') return 'A';
  if (cause.kind === 'box-stop' && !cause.boxBreakEvidence && cause.boxStopEvidence?.confirmation === 'touch') return 'A';
  return 'B';
}

/**
 * 强平保证金封顶（如 20x 逐仓）：单笔最终亏损不得超过初始保证金（-100% 保证金），
 * 防止断网跳空或离线迟退导致出现实盘不可能发生的 -294% / -557% 假穿仓样本。
 */
export function applyPaperLiquidationCap<T extends QualityResult>(
  result: T,
  sizing: { marginUsdt?: number; leverage?: number },
): { result: T; liquidationCapped: boolean } {
  const { marginUsdt, leverage } = sizing;
  if (!(marginUsdt != null && Number.isFinite(marginUsdt) && marginUsdt > 0 && leverage != null && Number.isFinite(leverage) && leverage > 1)) {
    return { result, liquidationCapped: false };
  }
  const pnl = result.pnl;
  if (pnl == null || !Number.isFinite(pnl) || pnl >= -marginUsdt - 1e-9) {
    return { result, liquidationCapped: false };
  }
  const cappedPnl = -marginUsdt;
  const notional = result.initialNotional ?? marginUsdt * leverage;
  const cappedReturnPct = notional > 0 ? (cappedPnl / notional) * 100 : -100 / leverage;
  const mirrorRealized = result.mirrorRealizedPnl ?? 0;
  return {
    liquidationCapped: true,
    result: {
      ...result,
      pnl: cappedPnl,
      returnPct: cappedReturnPct,
      remainingPnl: cappedPnl - mirrorRealized,
      realizedPnl: cappedPnl,
    },
  };
}
