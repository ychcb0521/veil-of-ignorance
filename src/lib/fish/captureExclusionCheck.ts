import type { FishExchange, FishMarket } from './exchanges';
import { createIndicatorEntryVetoReader } from './qualityIndicatorEntryVeto';
import type { FishReconstructionLoader } from './reconstruction';
import type { CaptureExclusions } from './captureExclusions';
import { FishError } from './shared';

/** One decision per market and frozen capture time, shared by all positive algorithms in this scan. */
export function createCaptureExclusionCheck(rules: CaptureExclusions, load: FishReconstructionLoader, signal: AbortSignal) {
  const decisions = new Map<string, Promise<string | undefined>>();
  return (exchange: FishExchange, market: FishMarket, at: number) => {
    const key = JSON.stringify([exchange, market.market, market.instrument, at]);
    const existing = decisions.get(key);
    if (existing) return existing;
    const row = { id: key, symbol: market.symbol, market: market.market, underlying: market.underlying,
      exchange, timeMs: at, timeLabel: '', fallbackZone: '' };
    const decision = createIndicatorEntryVetoReader(rules, { row, load, signal })(at).then(result => {
      if (result.pending) throw new FishError(result.pending, 'readings');
      if (result.hit) return result.hit.label + ' · ' + result.hit.reading;
    }).catch((cause: unknown) => {
      if (signal.aborted || (cause instanceof FishError && (cause.kind === 'banned' || cause.detail?.status === 429))) throw cause;
      throw new FishError('捕捞排除指标未就绪：' + (cause instanceof Error ? cause.message : String(cause)), 'readings');
    });
    decisions.set(key, decision);
    return decision;
  };
}
