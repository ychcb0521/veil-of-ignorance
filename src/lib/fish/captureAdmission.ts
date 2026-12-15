import { activeCaptureFlow, type CaptureFlowSettings } from './captureFlowSettings';
import { CandidateHistory, checkCaptureFlow } from './captureFlowCheck';
import { captureSymbolAllowed } from './captureBlacklist';
import { captureExclusionKey, validateCaptureExclusions, type CaptureExclusions } from './captureExclusions';
import { createCaptureExclusionCheck, type CaptureWindow } from './captureExclusionCheck';
import type { FishReconstructionLoader } from './reconstruction';
import type { FishPlace } from './refilter';
import type { FishExchange } from './exchanges';

export type Candidate = FishPlace & { base: string };
export type CandidateAdmissions = Record<string, true | string | {error:string}>;
export interface CaptureAdmissionOptions {
  flow?: CaptureFlowSettings;
  candidateHistory?: CandidateHistory;
  lookbackHours?: number;
  blockedBases?: readonly string[];
  allowHit?: (source: Candidate, signal: AbortSignal) => Promise<boolean>;
  exclusions?: CaptureExclusions;
  loadExclusions?: () => Promise<CaptureExclusions>;
}

// Each run shares one confirmed rule set. Only a candidate can trigger its first read.
export function captureAdmission(options: CaptureAdmissionOptions, load: FishReconstructionLoader, signal: AbortSignal, checkpoint?: Map<string, true | string>) {
  const flow = activeCaptureFlow(options.flow);
  const history = flow?.crowd ? options.candidateHistory ?? new CandidateHistory() : undefined;
  let rules = options.exclusions;
  let confirmed: Promise<CaptureExclusions | undefined> | undefined;
  let reader: ReturnType<typeof createCaptureExclusionCheck> | undefined;
  async function check(source: Candidate, at: number, cancel: AbortSignal, window?: CaptureWindow, signalTime = at) {
    if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    const otherCoins = history && flow ? history.observe(source,signalTime,flow.minutes,at,options.lookbackHours ?? 24) : 0;
    if ((options.blockedBases && !captureSymbolAllowed(source, options.blockedBases)) ||
        (options.allowHit && !await options.allowHit(source, cancel))) return '币种黑名单';
    confirmed ??= options.loadExclusions ? options.loadExclusions() : Promise.resolve(rules);
    rules = await confirmed;
    if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    const indicator = rules?.some(rule => rule.enabled);
    if (!indicator && !flow) return;
    if (indicator) reader ??= createCaptureExclusionCheck(validateCaptureExclusions(rules), load, signal);
    const checkpointKey = checkpoint && JSON.stringify([at,candidateKey(source),captureExclusionKey(rules,flow),signalTime]);
    const previous = checkpointKey && checkpoint?.get(checkpointKey);
    if (previous) return previous === true ? undefined : previous;
    let reason = await reader?.(source.exchange as FishExchange, {
      symbol: source.symbol, underlying: source.underlying, market: source.market === 'us_stock' ? 'us_stock' : undefined,
    }, at, window);
    if (!reason && flow) reason = await checkCaptureFlow(flow,source,signalTime,otherCoins,load,cancel);
    if (checkpointKey) checkpoint!.set(checkpointKey,reason ?? true);
    return reason;
  }
  return {check, flow, get rules() { return rules; }, get key() { return captureExclusionKey(rules,flow); }};
}

export const candidateKey = (source: {exchange?: string; market?: string; symbol: string}) =>
  [source.exchange ?? 'binance', source.market ?? 'crypto', source.symbol].join('|');
