/** executor-exit-takeover-v1：执行端回报的接管状态（见 scripts/usdt-exit-takeover.ts）。 */
export const EXECUTOR_TAKEOVER_VERSION = 'executor-exit-takeover-v1';
export interface ExecutorTakeoverState {
  version: string;
  enabled: boolean;
  active: boolean;
  since?: number;
  watching?: number;
  exchangeProtected?: number;
  decisions: { id: string; symbol: string; at: number; signalAt: number; note: string }[];
  failures: { symbol: string; text: string; since: number }[];
}
