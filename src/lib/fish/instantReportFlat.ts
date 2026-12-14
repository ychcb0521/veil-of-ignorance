/** Only settled, attributed exits can override a positive net. Never alter the ledger itself. */
export type ReportFlatCause = 'ordinary-box-sell-before' | 'holding-static-drawdown';
export function reportFlatCause({mirror,adds,cause,reason}: {
  mirror: boolean; adds: number; cause?: string | null; reason?: string;
}): ReportFlatCause | undefined {
  if (!mirror || adds !== 0) return;
  if (cause === 'ordinary-box-sell-before') return cause;
  if (reason?.includes('持仓过程静态最大回撤')) return 'holding-static-drawdown';
}
