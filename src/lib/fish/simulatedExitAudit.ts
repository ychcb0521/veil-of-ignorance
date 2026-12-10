import type { readPageInstantMonitor } from '@/hooks/useFish';
import type { QualityResult, QualitySample } from './quality';
import type { InstantMonitorSettings } from './instantMonitorSettings';
import type { InstantPositionSettings } from './instantPositionSettings';
import { instantMonitorExitDue, instantMonitorSale, instantMonitorSize, manualInstantMonitorClose } from './instantMonitorExecution';
import { applyPaperLiquidationCap, classifyOfflineExitCause, PAPER_OFFLINE_REPLAY_VERSION } from './paperOfflineReplay';
import { qualityAdditionFills } from './qualityAddition';
import { readInstantPositionQuote } from './instantPositionQuote';

export const SIMULATED_AUDIT_PERIOD = 10 * 60_000;

/** Convert a deadline saved by the former thirty-minute simulator schedule. Keep overdue rounds intact. */
export function migrateSimulatedAuditDue(due: number | undefined, now: number) {
  if (due == null || !Number.isFinite(due)) return now + SIMULATED_AUDIT_PERIOD;
  return Math.min(due, Math.max(now, due - 20 * 60_000));
}

export interface SimulatedWatch {
  id: string;
  sample: QualitySample;
  monitor: InstantMonitorSettings;
  buyAt: number;
  base: QualityResult;
  position?: InstantPositionSettings;
}
export type SimulatedAuditCommand = (id: string, watch: SimulatedWatch | null, signal: AbortSignal) => Promise<{ result?: QualityResult }>;

export function validSimulatedWatch(w: SimulatedWatch) {
  return !!w?.id && !!w.sample?.source && !w.sample.binanceEntry && !w.base?.followBasis &&
    w.base?.status === 'open' && w.base.sampleId === w.sample.id && w.base.groupId === w.monitor?.plan?.id &&
    Number.isSafeInteger(w.buyAt) && w.base.entryTime === Math.floor(w.buyAt / 60000) * 60000 &&
    Number.isSafeInteger(w.base.endTime) && w.base.endTime! >= w.base.entryTime &&
    Number.isFinite(w.base.entryPrice) && w.base.entryPrice! > 0 &&
    (w.base.remainingQuantity === undefined ? (w.base.remainingFraction ?? 1) > 0 : Number.isFinite(w.base.remainingQuantity) && w.base.remainingQuantity > 0);
}

/** Replay exits against only the fills already recorded in the paper ledger. */
export async function auditSimulatedPosition(w: SimulatedWatch, through: number, signal: AbortSignal,
  evaluate: typeof readPageInstantMonitor, quote = readInstantPositionQuote, clock = Date.now):Promise<QualityResult> {
  if (!validSimulatedWatch(w)) throw Error('模拟持仓检查点待核对');
  if (through <= w.base.endTime!) return w.base;
  const now = clock();
  const result = await evaluate({ ...w.sample, exitAudit: true, mirrorLiveAt: now }, w.monitor, w.buyAt, through, signal, w.base, now, w.position);
  if (signal.aborted) throw new DOMException('交易优先', 'AbortError');
  if (result.status !== 'closed' && result.status !== 'open') throw Error(result.reason || '模拟巡检等待行情');
  if (result.sampleId !== w.base.sampleId || result.groupId !== w.base.groupId || result.entryTime !== w.base.entryTime ||
      result.entryPrice !== w.base.entryPrice || JSON.stringify(qualityAdditionFills(result)) !== JSON.stringify(qualityAdditionFills(w.base)) ||
      JSON.stringify(result.additionReductions ?? []) !== JSON.stringify(w.base.additionReductions ?? []) ||
      JSON.stringify(result.mirrorFill) !== JSON.stringify(w.base.mirrorFill) &&
        !(result.mirrorFill?.fraction === 1 && result.exitSnapshot?.cause?.kind === 'mirror-take-profit') &&
        !(!w.base.mirrorFill && !!result.mirrorFill))
    throw Error('模拟仓位成交记录待核对');
  if (!instantMonitorExitDue(result)) {
    if (result.endTime !== through) throw Error('模拟巡检等待完整行情');
    return { ...result, openingImpulseDecision:undefined, openingAdditionPreview:undefined, simulatedSkippedThrough:through };
  }
  const triggerAt = result.exitSnapshot?.observedAt ?? instantMonitorSale(result).at;
  if (!Number.isSafeInteger(triggerAt) || triggerAt < w.base.entryTime! || triggerAt > clock())
    throw Error('模拟退出触发时刻待核对');
  const sizing = instantMonitorSize(w.monitor, w.position);
  const exitClass = classifyOfflineExitCause(result.exitSnapshot?.cause);
  // paper-offline-replay-v2 (2A): A 类（交易所原生条件单）按历史 K 线真实触价时点与价格回填，并施加高杠杆强平封顶。
  if (exitClass === 'A' && result.status === 'closed' && result.endTime != null && result.endPrice != null && result.endPrice > 0) {
    const { result: capped, liquidationCapped } = applyPaperLiquidationCap(result, sizing);
    return {
      ...capped,
      additionReductions: w.base.additionReductions,
      evaluatedAt: clock(),
      simulatedExitAudit: { triggerAt, observedAt: clock(), quoteAt: result.endTime },
      offlineReplay: {
        version: PAPER_OFFLINE_REPLAY_VERSION,
        exitClass: 'A',
        lateExit: false,
        theoreticalTriggerAt: triggerAt,
        theoreticalTriggerPrice: result.endPrice,
        actualFillAt: result.endTime,
        actualFillPrice: result.endPrice,
        liquidationCapped,
      },
    };
  }
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener('abort',cancel,{once:true});
  const timeout = setTimeout(cancel,15000);
  let mark: Awaited<ReturnType<typeof quote>>;
  try { mark = await quote(w.sample.source,request.signal); }
  finally { clearTimeout(timeout); signal.removeEventListener('abort',cancel); }
  const observedAt = clock();
  if (signal.aborted) throw new DOMException('交易优先', 'AbortError');
  if (!(mark.price > 0 && Number.isFinite(mark.price)) || !Number.isSafeInteger(mark.at) ||
      Math.abs(observedAt - mark.at) > 20000 || mark.at < triggerAt || observedAt < triggerAt) throw Error('等待新的模拟平仓报价');
  const reductions = [...(w.base.additionReductions ?? []), ...(w.base.preBuyStopSales ?? [])];
  // mirror-catchup-v1 / paper-offline-replay-v2：离线窗口内已触发的 A 类镜像计入平仓账。
  const ledger = !w.base.mirrorFill && result.mirrorFill && result.mirrorFill.fraction < 1 ? { ...w.base, mirrorFill: result.mirrorFill } : w.base;
  const rawClosed = manualInstantMonitorClose(ledger, w.monitor, observedAt, mark.price, reductions);
  const { result: closed, liquidationCapped } = applyPaperLiquidationCap(rawClosed, sizing);
  return {
    ...closed,
    ...(w.base.paperRecovery?{paperRecovery:w.base.paperRecovery,missedPaperAdditions:result.missedPaperAdditions,missedPaperDetails:result.missedPaperDetails}:{}),
    additionReductions: w.base.additionReductions,
    reason: '巡检确认漏退（离线迟退） · ' + (result.exitSnapshot?.cause?.label || '持仓策略触发退出'),
    exitSnapshot: result.exitSnapshot,
    exitReading: result.exitReading,
    evaluatedAt: observedAt,
    simulatedExitAudit: { triggerAt, observedAt, quoteAt: mark.at },
    offlineReplay: {
      version: PAPER_OFFLINE_REPLAY_VERSION,
      exitClass: 'B',
      lateExit: true,
      theoreticalTriggerAt: triggerAt,
      theoreticalTriggerPrice: result.endPrice,
      actualFillAt: observedAt,
      actualFillPrice: mark.price,
      liquidationCapped,
    },
  };
}
