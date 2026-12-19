import { b8Rejection } from './b8Capture';
import { readQualityMetricAt } from './qualityEntry';
import { isA45Version, type A45Admission, activeCaptureFlow, type CaptureFlowSettings } from './captureFlowSettings';
import { CandidateHistory, checkCaptureFlow } from './captureFlowCheck';
import { captureSymbolAllowed } from './captureBlacklist';
import { captureExclusionKey, validateCaptureExclusions, type CaptureExclusions } from './captureExclusions';
import { createCaptureExclusionCheck, type CaptureWindow } from './captureExclusionCheck';
import type { FishReconstructionLoader } from './reconstruction';
import type { FishPlace } from './refilter';
import type { FishExchange } from './exchanges';

export type Candidate = FishPlace & { base: string };
export type Accepted = true | A45Admission;
export type CandidateAdmissions = Record<string, Accepted | string | {error:string}>;
export const admitted = (v?:CandidateAdmissions[string]): v is Accepted =>
  v===true || (!!v && typeof v==='object' && 'version' in v && isA45Version(v.version));
export interface CaptureAdmissionOptions {
  flow?: CaptureFlowSettings;
  candidateHistory?: CandidateHistory;
  lookbackHours?: number;
  blockedBases?: readonly string[];
  heldSymbol?: (symbol: string, closeMs: number) => Promise<boolean>;
  onHeld?: (marketKey: string) => void;
  allowHit?: (source: Candidate, signal: AbortSignal) => Promise<boolean>;
  exclusions?: CaptureExclusions;
  loadExclusions?: () => Promise<CaptureExclusions>;
}

// Each run shares one confirmed rule set. Only a candidate can trigger its first read.
export function captureAdmission(options: CaptureAdmissionOptions, load: FishReconstructionLoader, signal: AbortSignal, checkpoint?: Map<string, Accepted | string>) {
  const flow = activeCaptureFlow(options.flow);
  const history = flow?.crowd ? options.candidateHistory ?? new CandidateHistory() : undefined;
  let rules = options.exclusions;
  let confirmed: Promise<CaptureExclusions | undefined> | undefined;
  let reader: ReturnType<typeof createCaptureExclusionCheck> | undefined;
  async function check(source: Candidate, at: number, cancel: AbortSignal, window?: CaptureWindow, signalTime = at, eachBar = false, b8?: {route:number; unique:boolean}) {
    if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    // Position eligibility belongs to the final candidate, not to a particular
    // detector. A skipped holding must not enter crowd history or exclusions.
    if (options.heldSymbol && await options.heldSymbol(source.binanceSymbol || source.symbol, signalTime)) {
      if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
      options.onHeld?.(candidateKey(source));
      return '已有持仓，跳过';
    }
    const otherCoins = history && flow ? history.observe(source,signalTime,flow.minutes,at,options.lookbackHours ?? 24) : 0;
    if ((options.blockedBases && !captureSymbolAllowed(source, options.blockedBases)) ||
        (options.allowHit && !await options.allowHit(source, cancel))) return '币种黑名单';
    confirmed ??= options.loadExclusions ? options.loadExclusions() : Promise.resolve(rules);
    rules = await confirmed;
    if (cancel.aborted || signal.aborted) throw new DOMException('捕捞已取消', 'AbortError');
    const indicator = rules?.some(rule => rule.enabled);
    if (b8) {
      if (!rules?.some(r => r.enabled && r.indicator?.metric === 'bg_down_pin_count') ||
          !rules.some(r => r.enabled && r.indicator?.metric === 'bg_up_down_pin_difference'))
        return 'B8 · 缺少下针和插针差值筛选，请重新载入完整模板';
      let diff: number | undefined;
      if (b8.route === 2 || b8.route === 3) {
        const part = rules.find(r => r.enabled && r.indicator?.metric === 'bg_up_down_pin_difference')!.indicator!;
        const row = {symbol:source.symbol, exchange:source.exchange as FishExchange, id:candidateKey(source), timeMs:signalTime, timeLabel:'', fallbackZone:''};
        const reading = await readQualityMetricAt(row,part.snapshot,part.metric,signalTime,'closed',load,at,cancel,'捕捞');
        if ('value' in reading) diff = reading.value;
      }
      const rejection = b8Rejection(b8.route,b8.unique,diff);
      if (rejection) return rejection;
    }
    if (!indicator && !flow) return;
    if (indicator) reader ??= createCaptureExclusionCheck(validateCaptureExclusions(rules), load, signal);
    const checkpointKey = checkpoint && JSON.stringify([at,candidateKey(source),captureExclusionKey(rules,flow),signalTime]);
    const previous = checkpointKey && checkpoint?.get(checkpointKey);
    if (previous) return previous === true ? undefined : previous;
    let reason = await reader?.(source.exchange as FishExchange, {
      symbol: source.symbol, underlying: source.underlying, market: source.market === 'us_stock' ? 'us_stock' : undefined,
    }, eachBar ? signalTime : at, window,at-(options.lookbackHours??1)*3600000);
    if (!reason && flow) {
      reason = await checkCaptureFlow(flow,source,signalTime,otherCoins,load,cancel);
      if (isA45Version(flow.version) && (!reason || otherCoins>=flow.coins)) {
        const stamp:A45Admission = {version:flow.version,signalAt:signalTime,otherCoins,supplemental:!!reason};
        if (checkpointKey) checkpoint!.set(checkpointKey,stamp);
        return stamp;
      }
    }
    if (checkpointKey) checkpoint!.set(checkpointKey,reason ?? true);
    return reason;
  }
  return {check, flow, get rules() { return rules; }, get key() { return captureExclusionKey(rules,flow); }};
}

export const candidateKey = (source: {exchange?: string; market?: string; symbol: string}) =>
  [source.exchange ?? 'binance', source.market ?? 'crypto', source.symbol].join('|');
