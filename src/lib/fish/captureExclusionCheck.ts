import { indicatorQuote } from '@/lib/volumeAdx';
import type { FishExchange, FishMarket } from './exchanges';
import { createIndicatorEntryVetoReader } from './qualityIndicatorEntryVeto';
import type { FishReconstructionLoader } from './reconstruction';
import type { CaptureExclusions } from './captureExclusions';
import type { ResearchBar } from '../deepRsa/window';
import { FishError, validateFishBars } from './shared';

export type CaptureWindow = { bars: ResearchBar[] | Promise<ResearchBar[]>; step: number; cut: number; count: number };

/** One decision per market and frozen capture time, shared by all positive algorithms in this scan. */
export function createCaptureExclusionCheck(rules: CaptureExclusions, load: FishReconstructionLoader, signal: AbortSignal,
  bands?:readonly (import('./razorLimits').RazorBand|null)[]) {
  const captureBands=bands && new Map(rules.flatMap((r,i)=>bands[i]?[[r,bands[i]!] as const]:[]));
  const decisions = new Map<string, Promise<string | undefined>>();
  return (exchange: FishExchange, market: Pick<FishMarket, 'market' | 'symbol' | 'underlying'>, at: number, capture?: CaptureWindow, entry=at-24*3600000) => {
    const key = JSON.stringify([exchange, market.market, market.symbol, at,entry]);
    const existing = decisions.get(key);
    if (existing) return existing;
    const row = { id: key, symbol: market.symbol, market: market.market, underlying: market.underlying,
      exchange, timeMs: at, timeLabel: '', fallbackZone: '' };
    const read: FishReconstructionLoader = async (source, from, cut, plan, cancel) => {
      const needsExtraData = plan.usesTaker || plan.compiled.usesBtc || plan.requiresMarketEvidence
        || plan.compiled.usesDbl5 || plan.compiled.usesSbs5m || plan.compiled.usesPrs6h || plan.compiled.usesAti6h;
      if (capture && !plan.phase && !plan.strength?.ranked && !plan.background && !needsExtraData && capture.step === plan.step && capture.cut === cut && from >= cut - capture.count * plan.step) {
        try {
          const count = (cut - from) / plan.step;
          const bars = (await capture.bars).slice(-count);
          validateFishBars(bars, cut, count, plan.step);
          if (!plan.compiled.usesAmounts || bars.every(bar => Number.isFinite(indicatorQuote(plan.def,bar)))) return bars;
        } catch { /* A short or failed positive window cannot decide the common exclusion. */ }
      }
      return load(source, from, cut, plan, cancel);
    };
    read.backgroundScope = load.backgroundScope ?? load;
    const decision = createIndicatorEntryVetoReader(rules, { row, load: read, signal, captureBands,entry })(at).then(result => {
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
