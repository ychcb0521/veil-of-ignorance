import { captureSymbolAllowed } from './captureBlacklist';
import { captureExclusionKey, validateCaptureExclusions, type CaptureExclusions } from './captureExclusions';
import { createCaptureExclusionCheck, type CaptureWindow } from './captureExclusionCheck';
import type { FishReconstructionLoader } from './reconstruction';
import type { FishPlace } from './refilter';
import type { FishExchange } from './exchanges';

export type Candidate = FishPlace & { base: string };
export type CandidateAdmissions = Record<string, true | string | {error:string}>;
export interface CaptureAdmissionOptions {
  blockedBases?: readonly string[];
  allowHit?: (source: Candidate, signal: AbortSignal) => Promise<boolean>;
  exclusions?: CaptureExclusions;
  loadExclusions?: () => Promise<CaptureExclusions>;
}

// Each run shares one confirmed rule set. Only a candidate can trigger its first read.
export function captureAdmission(options: CaptureAdmissionOptions, load: FishReconstructionLoader, signal: AbortSignal, checkpoint?: Map<string, true | string>) {
  let rules = options.exclusions;
  let confirmed: Promise<CaptureExclusions | undefined> | undefined;
  let reader: ReturnType<typeof createCaptureExclusionCheck> | undefined;
  async function check(source: Candidate, at: number, cancel: AbortSignal, window?: CaptureWindow) {
    if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    if ((options.blockedBases && !captureSymbolAllowed(source, options.blockedBases)) ||
        (options.allowHit && !await options.allowHit(source, cancel))) return '币种黑名单';
    confirmed ??= options.loadExclusions ? options.loadExclusions() : Promise.resolve(rules);
    rules = await confirmed;
    if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    if (!rules?.some(rule => rule.enabled)) return;
    reader ??= createCaptureExclusionCheck(validateCaptureExclusions(rules), load, signal);
    const checkpointKey = checkpoint && JSON.stringify([at,candidateKey(source),captureExclusionKey(rules)]);
    const previous = checkpointKey && checkpoint?.get(checkpointKey);
    if (previous) return previous === true ? undefined : previous;
    const reason = await reader(source.exchange as FishExchange, {
      symbol: source.symbol, underlying: source.underlying, market: source.market === 'us_stock' ? 'us_stock' : undefined,
    }, at, window);
    if (checkpointKey) checkpoint!.set(checkpointKey,reason ?? true);
    return reason;
  }
  return {check, get rules() { return rules; }, get key() { return captureExclusionKey(rules); }};
}

export const candidateKey = (source: {exchange?: string; market?: string; symbol: string}) =>
  [source.exchange ?? 'binance', source.market ?? 'crypto', source.symbol].join('|');
