import {rememberRank} from './fish/radarCache';
import {createStrengthMarket} from '@/lib/fish/strengthMarket';
import {strengthAccess} from '@/lib/fish/adapters';
import { indicatorQuote } from '@/lib/volumeAdx';
import { createTrendEvidenceCheck, pendingEvidence } from './fish/trendEvidence';
import {createRazorCheck} from './fish/razorCheck';
import { B8_ID, b8PoolMember } from './fish/b8Capture';
import { isTrendDBarSignal } from './fish/trendD';
import { roundBarInputs } from '@/lib/deepDig/features';
import { WickProgress } from './fish/wickProgress';
import { LiveAdditionVetoCache } from './fish/liveAdditionVeto';
import { closedMinute as streamedMinute, instantMinuteOpening, instantStreamClock } from './fish/instantMinuteStream';
import { captureMarketOrder } from '@/lib/fish/captureMarketOrder';
import { validateCaptureExclusions, type CaptureExclusions } from './fish/captureExclusions';
import { admitted, type Accepted, captureAdmission, candidateKey, type CaptureAdmissionOptions, type CandidateAdmissions, type Candidate } from './fish/captureAdmission';
import { createCaptureExclusionCheck } from './fish/captureExclusionCheck';
import { CaptureBarCache } from '@/lib/fish/captureBarCache';
import { fishProgramForLookback, limitFishLookback } from '@/lib/fish/lookback';
import { type FishWickMemo, checkFishDownwardWick, describeFishWick, fishWickCount, type FishDownwardWick, type FishWickRejection } from '@/lib/fish/downwardWick';
import { saveFishRound, summarizeFishRound, type FishRoundRow } from '@/lib/fish/roundSummary';
import { joinRuleTexts } from './fish/sniffRoles';
import { fishCombinationKey, combineFishResults, sharedFishAdapters, type FishMemberResult, type FishAlgorithmInput, type FishCombination, isFishRoleSet, fishNeedsAllMembers, sameFishCombination, fishCombinationName, fishRoleModeName } from '@/lib/fish/intersection';
import {collectFishSuggestion,type FishSuggestionOptions,type FishSampleRow} from '@/lib/fish/suggestions';
import {collectSignalTurnover,TURNOVER_BARS,TURNOVER_STEP,type SignalTurnoverOptions} from '@/lib/signalTurnover';
import {collectFishReconstruction,type FishReconstructionOptions} from '@/lib/fish/reconstruction';
import {createFishReconstructionLoader} from '@/lib/fish/reconstructionLoader';
import {createQualityMarketRetry} from '@/lib/fish/qualityMarketRetry';
import { isAutomaticPreEntryRound } from '@/lib/fish/preEntryMonitor';
import type { OnScreenedCdaRead, ScreenedCdaTask } from '@/lib/fish/screenedCda';
import { readScreenedPositionExit } from '@/lib/fish/screenedPriceExit';
import { evaluateInstantMonitor, instantMonitorSample } from '@/lib/fish/instantMonitorExecution';
import type { QualityResult, QualitySample } from '@/lib/fish/quality';
import { wantsEventMirror } from '@/lib/fish/usdtLiveCompatibility';
import type { InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { freezeInstantCampaign, freezeInstantPosition, readInstantMark, instantPricePlan, type InstantCampaignInput, type InstantPositionInput } from '@/lib/fish/instantCampaign';
import { fishRetentionReason } from '@/lib/fish/retention';
import { intervalOf, definitionKey } from '@/lib/deepDig/features';
import { CBI2_DEF, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import { compileFishProgram, evaluateFishProgram, classifyFishProgram, FISH_STATE_HOLD_TEXT, type FishAlgorithmSettings, type FishSnapshot, type FishProgram } from '@/lib/fish/algorithm';
import { validateFishBars, fishTurnoverCheck, describeTurnoverMiss, FISH_MAX_ALGORITHMS, type FishTurnoverFloor } from '@/lib/fish/shared';
import { FishTurnoverRejections, type FishTurnoverDetail } from '@/lib/fish/turnoverRejections';
import { fishTail, fishTightenable, placeFishSignal, tightenFishResult, type FishPlace } from '@/lib/fish/refilter';
import {captureLimitText,withinCaptureLimit,type FishRange} from './fish/thresholdRange';
import { fishStatisticName, fishRuleText } from '@/lib/fishRule';

/** Legacy CBI-2 helpers remain for saved-record and transport compatibility. */
import type { calculateFishReadings } from './fish/legacyCbi2';
export { calculateFishReadings, classifyFishReadings } from './fish/legacyCbi2';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { TradeSignal } from '@/lib/signalLibrary';
import { formatUTC8 } from '@/lib/timeFormat';
import { FISH_STEP, FISH_THRESHOLD, FISH_SCAN_SYMBOL_TIMEOUT_MS, FishWeightBudget, FishError, FishRequestPool, fishDelay, withFishRequestDeadline } from '@/lib/fish/shared';
export { FISH_STEP, FISH_BARS, FISH_FIRST_USABLE, FISH_THRESHOLD, FishWeightBudget, FishError, fishDelay, validateFishBars } from '@/lib/fish/shared';
import { activeCaptureFlow, type CaptureFlowSettings } from './fish/captureFlowSettings';

export interface FishScanSettings {
  /** A cooldown retry uses a fixed anchor but belongs to the live scan sequence. */
  automaticRetry?: boolean;
  /** 同标的连续命中的最大间隔（小时），新入口传 12，未传时沿用旧版 192，0 仅同一轮次时间连续。 */
  continuityGapHours?: number;
  flow?: CaptureFlowSettings;
  exclusions?: CaptureExclusions;
  /** Canonical base coins excluded from this capture across selected venues. */
  blockedBases?: readonly string[];
  /** Signal starts within this many hours before the frozen anchor; omitted = legacy unrestricted capture. */ lookbackHours?: number; downwardWick?: FishDownwardWick; /** 成交额门槛：截止前各时长的 USDT 成交额下限，任一条不够就跳过、不判定；不填不限。 */ turnoverFloors?: readonly FishTurnoverFloor[]; anchorMs?: number; threshold?: number; exchanges?: FishExchange[]; includeDuplicates?: boolean; includeUsStocks?: boolean; feature?: DeepDigFeatureDef; algorithm?: FishAlgorithmSettings; algorithms?: FishAlgorithmInput[]; /** 多重算法：and 交集（缺省）/ or 并集 */ combination?: FishCombination; /** 保留所有卡的独立结果，勾选只控制本轮显示。 */ retainMembers?: boolean; displayAlgorithmKeys?: string[]; }
/** Explicit UTC+8 parsing; independent of the browser's local timezone. */
export function parseFishSettings(time: string, value: string): FishScanSettings {
  const threshold = value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(threshold)) throw new Error('阈值请输入有限数字');
  const input = time.trim();
  if (!input) return { threshold };
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(input);
  if (!match) throw new Error('时间请输入 YYYY-MM-DD HH:mm:ss（UTC+8）');
  const normalized = `${match[1]} ${match[2]}:${match[3] ?? '00'}`;
  const anchorMs = Date.parse(`${normalized.replace(' ', 'T')}+08:00`);
  if (!Number.isFinite(anchorMs) || anchorMs <= 0 || formatUTC8(anchorMs) !== normalized) throw new Error('捕捞时间无效，请检查日期和时间');
  return { anchorMs, threshold };
}
export type FishReading = FishSnapshot;
export type FishOutcome = 'hit' | 'below' | 'unknown' | 'gap' | 'readings' | 'failed' | 'outside';
export interface FishProgress {
  continuity?: { scanAt:number; renewed:string[] };
  delivery?: { held: number; consecutive: number; dispatched: number };
  /** Missing data cannot prove a break in consecutive catches. */
  unresolvedMarkets?: string[];
  /** When a running round switches AND/OR, only the final selection counts. */
  finalSelection?: string[];
  /** Failed requests, including a missing OR member even when another member hit. */
  failedRequests?: number;
  exclusionDetails?: { symbol: string; exchange: FishExchange; reason: string }[];
  exclusionPeriods?: number[];
  elapsedMs?: number;
  /** One rejection per venue/market/instrument, even when several algorithms reject it. */
  wickDetails?: FishWickRejection[];
  turnoverDetails?: FishTurnoverDetail[];
  turnoverFloors?: readonly FishTurnoverFloor[];
  lookbackHours?:number;
  cooldownUntil?: number;
  /** 本轮跳过了某家但扫描仍在继续时的说明（如 BTC 参考取不到），淡色显示。 */
  notice?: string;
  algorithmHits?: number[];
  markets?: Partial<Record<'crypto'|'us_stock', FishProgress>>;
  venues?: Partial<Record<FishExchange, FishProgress>>; cutoffMs: number | null; anchorMs?: number | null; threshold?: number; range?:FishRange; direction?:'>'|'<'; total: number; done: number; current: string;
  counts: Record<Exclude<FishOutcome,'outside'>, number> & {outside?:number}; status: 'running' | 'complete' | 'cancelled' | 'aborted' | 'skipped'; error?: string; history?: number; /** 未通过成交额检查的标的数，同一交易所和市场内去重。 */ thin?: number; wickSkipped?: number; skippedReason?: string; failures?: {failed: {symbol:string;reason:string}[];readings: {symbol:string;reason:string}[]}; blocked?: number; constraintBlocked?: number[]; rule?: string; bars?: number; constraintTexts?: string[];

}
export const initialFishProgress = (): FishProgress => ({ cutoffMs: null, anchorMs: null, threshold: FISH_THRESHOLD, total: 0, done: 0, current: '', counts: { hit: 0, below: 0, unknown: 0, gap: 0, readings: 0, failed: 0, outside: 0 }, status: 'running' });
import { FishAdapter, fishTransport, type FishDataAdapter } from '@/lib/fish/adapters';
import { collectFishQuality, qualityMonitorRunSamples, qualityRunSamples, type QualityRunOptions } from '@/lib/fish/quality';
import { fetchResearchKlines, intervalMs, type ResearchInterval } from '@/lib/deepRsa/marketData';
import { readTuringCupKlines } from '@/lib/turingCupMarketData';
import { isTuringCupSymbol } from '@/lib/turingCupSymbol';
import { collectQualityRepair } from '@/lib/fish/qualityRepair';
import { AUDITED_EXCHANGES, US_STOCK_EXCHANGES, EXCHANGE_PRIORITY, EXCHANGE_NAMES, fishBase, isFishStablecoin, selectFishMarkets, type FishExchange, type FishMarket } from '@/lib/fish/exchanges';

function planQuery(plan:FishProgram) {
  return {interval:intervalOf(plan.def),count:plan.N,...(plan.requiresMarketEvidence||plan.compiled.usesDbl5||plan.compiled.usesPrs6h||plan.compiled.usesAti6h?{marketEvidence:true}:{})};
}
const unavailableAt = (plan:FishProgram,exchange:FishExchange,anchor:number,now:number) =>
  plan.unavailable??fishRetentionReason(exchange,Math.floor(anchor/plan.step)*plan.step,now,plan.N,plan.step,plan.usesTaker,intervalOf(plan.def));

export interface FishDiagnosis { outcome: 'outside' | 'hit' | 'below' | 'blocked' | 'unknown' | 'readings' | 'history' | 'gap' | 'failed' | 'skipped' | 'not_found'; cutoffMs?: number; lines: string[]; member?: FishMemberResult }
/**
 * 多重算法一轮的逐币结论：扫完后交给页面保存，切换「交集 / 并集」时直接用它重新合并，不用重扫。
 * 【用户要求】2026-10-20「并集这里捕捉完之后，我希望当我点击交集的时候，可以灵活切换到交集的结果」。
 */
/** 信号库里的一条（标的 + 交易所 + 是否美股）对应到那家的合约；币安按名字直接取，其它家查合约列表（每家只拉一次）。 */
async function sampleMarket(row:FishSampleRow,exchange:FishExchange,adapter:FishDataAdapter,lists:Map<FishExchange,Promise<FishMarket[]>>,signal:AbortSignal):Promise<FishMarket>{
  if(exchange==='binance'&&row.market!=='us_stock')return {symbol:row.symbol,instrument:row.symbol,base:row.symbol.replace(/USDT$/,''),multiplier:1};
  let list=lists.get(exchange);if(!list){list=adapter.list(signal);lists.set(exchange,list);list.catch(()=>lists.delete(exchange));}
  const markets=await list,code=(row.underlying||row.symbol.replace(/USDT$/,'')).toUpperCase();
  const market=markets.find(m=>m.symbol===row.symbol&&(row.market==='us_stock')===(m.market==='us_stock'))
    ??(row.market==='us_stock'?markets.find(m=>m.market==='us_stock'&&(m.underlying||m.base).toUpperCase()===code):undefined);
  if(!market)throw new FishError(`${EXCHANGE_NAMES[exchange]}现在没有 ${row.symbol} 这个合约`,'skipped');
  return market;
}
// A changed combination can shift a signal's start. Never reuse another close's flow verdict.
function approvedSignal(signal:TradeSignal, decision?:CandidateAdmissions[string]):TradeSignal {
  if (admitted(decision) && decision!==true) {
    if (decision.signalAt!==signal.timeMs) throw Error('首仓信号时刻不匹配');
    return {...signal,a45:decision,seatBooks:['paper']};
  }
  if (!signal.a45) return signal;
  const clean={...signal};
  delete clean.a45;
  return clean;
}
function admissionId(key:string, flow:CaptureFlowSettings|undefined, source?:TradeSignal) {
  return source && (flow || isTrendDBarSignal(source)) ? key+'@'+source.timeMs : key;
}
export interface FishCombinationRound { captureView?: import('./fish/captureContinuity').CaptureView; checkHoldings?: boolean; flow?: CaptureFlowSettings; admissions?: CandidateAdmissions; exclusionKey?: string; lookbackHours?:number; plans: FishProgram[]; results: Map<string, Map<number, FishMemberResult>>; anchorMs: number; complete: boolean; memberHits: number[] }
/** Definition changes must not reuse readings from an older formula. */
export const fishSelectionKey = (p: FishProgram): string => JSON.stringify([p.algorithmKey,definitionKey(p.def),p.scale,p.unit]);
export function selectFishRound(round: FishCombinationRound, keys: readonly string[]): FishCombinationRound | null {
  const available = round.plans.map((_,i)=>i), indices:number[]=[];
  for(const key of keys){const at=available.findIndex(i=>fishSelectionKey(round.plans[i])===key||round.plans[i].algorithmKey===key);if(at<0)return null;indices.push(available.splice(at,1)[0]);}
  return projectRound(round,indices.map(index=>({index,plan:round.plans[index],exact:true})));
}
/**
 * 按当前卡片的算法取本轮结果：设置没变的直接用；只把阈值往严里调了的，用留下的读数当场重判（refilter.ts）。
 * 有一张卡既对不上、也不能由本轮算出（换了特征值 / 统计量 / 方向，或阈值放宽了），返回 null。
 * 【用户要求】2026-10-20「捕捉运行完成之后，将区间值调大之后能更细致过滤，而不用再重新运行」。
 */
export function deriveFishRound(round: FishCombinationRound, targets: readonly FishProgram[]): FishCombinationRound | null {
  const used = new Set<number>(), picks: { index: number; plan: FishProgram; exact: boolean }[] = [];
  for (const target of targets) {
    const key = fishSelectionKey(target);
    let index = round.plans.findIndex((p, i) => !used.has(i) && fishSelectionKey(p) === key);
    const exact = index >= 0;
    if (!exact) index = round.plans.findIndex((p, i) => !used.has(i) && fishTightenable(p, target));
    if (index < 0) return null;
    used.add(index); picks.push({ index, plan: exact ? round.plans[index] : target, exact });
  }
  return projectRound(round,picks);
}

function projectRound(round: FishCombinationRound, picks: {index:number; plan:FishProgram; exact:boolean}[]) {
  const results = new Map<string, Map<number, FishMemberResult>>(), hits = picks.map(() => 0);
  for (const [key, members] of round.results) {
    const next = new Map<number, FishMemberResult>();
    for (const [j, pick] of picks.entries()) {
      const r = members.get(pick.index);
      if (!r) continue;
      const raw = pick.exact ? r : tightenFishResult(r, pick.plan);
      const derived = raw && limitFishLookback(raw,round.anchorMs,round.lookbackHours,Math.floor(round.anchorMs/pick.plan.step)*pick.plan.step);
      if (!derived) return null;
      if (derived.outcome === 'hit') hits[j]++;
      next.set(j, derived);
    }
    results.set(key, next);
  }
  return { ...round, plans: picks.map(p => p.plan), results, memberHits:hits };
}
/** 「捕捞过程」里单个算法这一轮的摘要（重判出来的阈值没扫过，按重判后的逐币结论补一份）。 */
export function saveFishMemberRound(round: FishCombinationRound, j: number): void {
  const plan = round.plans[j];
  if (!plan) return;
  const rows: FishRoundRow[] = [];
  for (const [key, members] of round.results) {
    const r = members.get(j);
    if (!r) continue;
    const [exchange, market, symbol] = key.split('|');
    rows.push({ symbol, exchange, market: market === 'crypto' ? undefined : market, reading: r.reading ?? NaN, outcome: r.outcome });
  }
  if (!rows.length) return;
  saveMemberSummary(plan,rows,round.anchorMs,!round.complete);
}

function saveMemberSummary(plan:FishProgram,rows:FishRoundRow[],anchorMs:number,partial:boolean) {
  const {algorithmKey,step,scale,unit,settings:{direction,threshold,range}}=plan;
  saveFishRound(summarizeFishRound(rows,{algorithmKey,cutoffMs:Math.floor(anchorMs/step)*step,anchorMs,direction,threshold,range,scale,unit,partial}));
}
/** 按某种合并方式，把一轮的逐币结论合成鱼。并集里有算法没结论的币只在这一轮完整扫完时才合并。 */
function combinedOutcome(rows:readonly (FishMemberResult|undefined)[],result:FishMemberResult) {
  if (result.signal) return result.outcome;
  return ['failed','gap','readings'].find(k=>rows.some(r=>r?.outcome===k)) ?? result.outcome;
}
export function combineFishRound(round: FishCombinationRound, mode: FishCombination) {
  const signals: TradeSignal[] = [], pending: TradeSignal[] = [], counts: Record<string, number> = {};
  const exclusions: NonNullable<FishProgress["exclusionDetails"]> = [];
  if (!round.plans.length) return {signals,counts,pending,exclusions};
  for (const [key,members] of round.results) {
    if (fishNeedsAllMembers(mode) && members.size !== round.plans.length) continue;
    if (!fishNeedsAllMembers(mode) && members.size !== round.plans.length && !round.complete) continue;
    // Persisted pools, live combinations and threshold refinement must obey
    // the same frozen window as a fresh scan, independently for every member.
    const bounded=round.plans.map((plan,i)=>{const value=members.get(i);return value&&limitFishLookback(value,round.anchorMs,round.lookbackHours,Math.floor(round.anchorMs/plan.step)*plan.step);});
    const r = limitFishLookback(combineFishResults(bounded,round.plans,mode,v=>limitFishLookback(v,round.anchorMs,round.lookbackHours)),round.anchorMs,round.lookbackHours);
    const decision = round.admissions?.[admissionId(key,round.flow,r.signal)];
    const reason = r.exclusion ?? (r.signal && typeof decision === 'string' ? decision : undefined);
    if (reason) {
      const [exchange, , symbol] = key.split('|');
      exclusions.push({exchange:exchange as FishExchange,symbol,reason});
    }
    if (r.signal && round.admissions && !admitted(decision)) {
      if (decision === undefined) pending.push(r.signal);
      else {
        const outcome = typeof decision === 'string' ? 'blocked' : 'readings';
        counts[outcome] = (counts[outcome] ?? 0) + 1;
      }
      continue;
    }
    const outcome=combinedOutcome(bounded,r);
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    if (r.outcome==='hit'&&r.signal) signals.push(approvedSignal(r.signal,decision));
  }
  return { signals, counts, pending, exclusions };
}
/** 「捕捞过程」的组合摘要（多重算法）：参与判定的币数、组合命中数、各算法单独命中数。 */
export function saveFishCombinationRound(round: FishCombinationRound, mode: FishCombination): void {
  const { plans, results, anchorMs } = round;
  if(plans.length<2)return;
  const rows: FishRoundRow[] = [...results].map(([key, members]) => {
    const [exchange, market, symbol] = key.split('|');
    const inputs=plans.map((_, i) => members.get(i));
    const r = combineFishResults(inputs, plans, mode);
    const decision = round.admissions?.[admissionId(key,round.flow,r.signal)];
    if (r.signal && round.admissions && !admitted(decision)) return {symbol, exchange, market, reading:NaN, outcome:typeof decision === 'string' ? 'blocked' : 'readings'};
    return { symbol, exchange, market: market === 'crypto' ? undefined : market, reading: NaN, outcome: fishNeedsAllMembers(mode) && members.size !== plans.length ? 'readings' : combinedOutcome(inputs,r) };
  });
  const summary = summarizeFishRound(rows, { algorithmKey: fishCombinationKey(plans, mode), cutoffMs: Math.floor(anchorMs / plans[0].step) * plans[0].step, anchorMs, direction: '>', threshold: NaN, scale: 1, unit: '', partial: !round.complete });
  saveFishRound({ ...summary, combination: mode, cutoffs: plans.map(p => Math.floor(anchorMs / p.step) * p.step), members: plans.map((p, i) => ({ algorithmKey: p.algorithmKey, hits: round.memberHits[i] ?? 0 })) });
}
/** Completed per-market decisions for one background mining attempt; transient failures are retried. */
export type FishScanCheckpoint = Map<string, Map<string, FishMemberResult>>;
const checkpointAdmissions = new WeakMap<FishScanCheckpoint,Map<string,Accepted | string>>();
type RoundWindow = {
  cut: number; step: number; count: number;
  wick?: FishWickMemo;
  turnover?: ReturnType<typeof fishTurnoverCheck>;
};
type ScanMarket = { windows?: WeakMap<ResearchBar[], RoundWindow>; adapters: Map<FishExchange, FishDataAdapter>; onlineClock: () => Promise<number> };
type ScanOptions = FishScanSettings & CaptureAdmissionOptions & {
  yieldScan?:()=>Promise<void>|undefined;
  admission?: ReturnType<typeof captureAdmission>;
  resumeOnRateLimit?: boolean;
  binancePausedMs?: () => number;
  checkpoint?: FishScanCheckpoint;
  targetMarkets?: ReadonlySet<string>;
  windowPeakMarkets?: ReadonlySet<string>;
  /** 已入段标的按最新已收盘数据重验，只更新连续时间，不能作为新鱼派发。 */
  renewal?: { from: ReadonlyMap<string,number>; onHit: (signal:TradeSignal)=>void };
  saveSummary?: boolean;
  /** 单币网络拉取超时上限（毫秒），默认 FISH_SCAN_SYMBOL_TIMEOUT_MS。 */
  symbolTimeoutMs?: number;
  /** 捕捞中可改的交集 / 并集（2026-10-21「捕捞运行的过程中，我也可以灵活切换到并集」）：每判完一个币读一次当前值。 */
  combinationRef?: { current: FishCombination };
  /** 多重算法开扫时交出本轮逐币结论（Map 随扫描逐步填满），捕捞中切换组合时据此当场重排。 */
  onRecombinedSignal?: (signal:TradeSignal) => void;
  onLiveRound?: (round: FishCombinationRound, refreshMode?: () => void) => void;
  onRound?: (round: FishCombinationRound) => void; onResult?: (key:string,result:FishMemberResult)=>void; skipReasons?: Partial<Record<FishExchange,string>>; signal: AbortSignal; onProgress: (progress: FishProgress) => void; onSignal: (signal: TradeSignal) => void };
/** One frozen cutoff, a separate adapter/cache/rate budget for each venue, one shared classifier. */
function exclusionPeriods(rules: CaptureExclusions) {
  return [...new Set(rules.filter(rule => rule.enabled).map(rule => intervalMs(rule.indicator!.snapshot.interval as ResearchInterval)))];
}

function candidateFromSignal(source: TradeSignal): Candidate {
  return {symbol:source.symbol, base:source.symbol.replace(/[-_/]?USDT(?:-SWAP)?$/i,''),
    exchange:source.exchange ?? 'binance', market:source.market, underlying:source.underlying, binanceSymbol:source.binanceSymbol};
}

export class FishScanner {
  async confirmRoundCandidates(round: FishCombinationRound, candidates: TradeSignal[], options: CaptureAdmissionOptions, signal: AbortSignal) {
    const market = this.marketForTask(signal);
    const admission = captureAdmission({...options, flow:round.flow,lookbackHours:round.lookbackHours},createFishReconstructionLoader(market.adapters,market.onlineClock),signal);
    for (const source of candidates) {
      if (signal.aborted || !round.admissions) return;
      const key = admissionId(candidateKey(source),round.flow,source);
      if (round.admissions[key] !== undefined) continue;
      if (source.fish?.featureId === B8_ID) {
        // A cached partial pool cannot establish uniqueness or the original crowd.
        round.admissions[key] = 'B8 · 请完整重新捕捞以核对同收盘候选';
        continue;
      }
      const reason = await admission.check(candidateFromSignal(source),round.anchorMs,signal,undefined,source.timeMs,isTrendDBarSignal(source));
      if (signal.aborted) return;
      round.admissions[key] = reason ?? true;
      if (reason !== '币种黑名单') round.exclusionKey = admission.key;
    }
  }

  private readonly liveVetoCache = new LiveAdditionVetoCache();
  async repairQuality(options: Parameters<typeof collectQualityRepair>[0]): Promise<void> {
    const { now, load, marketEnd } = await this.qualityMarket(options.tasks.map(task => task.sample.source.symbol), options.signal);
    await collectQualityRepair({ ...options, marketEnd }, load, now);
  }
  private running = false;
  /** 捕捞、建议、复原、成交额统计都共用这一个取数器；正在跑时自动捕捞要等它结束。 */
  blocksPageReload() { return this.running || this.pool.hasLiveWork(); }
  isBusy(): boolean { return this.running; }
  /** Paper quality studies share the public-data cache and request pool, without stopping live catches. */
  async quality(options: QualityRunOptions): Promise<void> {
    const release = options.preEntry && isAutomaticPreEntryRound(options.preEntry.round)
      ? this.pool.prioritize(options.signal) : undefined;
    try { await this.runQuality(options); }
    finally { release?.(); }
  }

  private async runQuality(options: QualityRunOptions): Promise<void> {
    const rows = options.task === 'pre-entry' ? options.preEntry?.records.map(r => r.sample) ?? []
      : options.task === 'signal-values' ? options.signalReadingBatches?.flatMap(batch => batch.rows) ?? []
      : options.task === 'entry' ? options.entryTargets ?? []
      : options.task === 'post-exit' ? options.postExitTargets ?? []
      : options.task === 'monitor' && options.study.monitorTimeBasis ? qualityMonitorRunSamples(options.study)
      : qualityRunSamples(options.study);
    let progress = {done:0,total:rows.length,current:''}, waitingUntil:number|undefined;
    const publish = () => options.onProgress({...progress,...(waitingUntil?{waitingUntil}:{})});
    const { now, load, marketEnd, marketStart } = await this.qualityMarket(rows.map(row => row.source.symbol), options.signal, until => {
      waitingUntil = until;
      publish();
    });
    const activeOptions={...options,onProgress:(next:typeof progress)=>{progress=next;publish();}};
    if(options.task==='pre-entry'){
      if(!options.preEntry)throw Error('缺少买前监测任务');
      const {collectPreEntryInWorker}=await import('./fish/preEntryWorkerClient');
      await collectPreEntryInWorker(options.preEntry,load,now,options.signal,activeOptions.onProgress,{start:marketStart,end:marketEnd});
      return;
    }
    await collectFishQuality(marketEnd ? { ...activeOptions, marketEnd, marketStart } : activeOptions, load, now);
  }

  async trackScreenedCda(tasks: readonly ScreenedCdaTask[], snapshot: import('@/lib/fish/algorithm').FishSnapshot,
    target: number, signal: AbortSignal, onRead: OnScreenedCdaRead): Promise<void> {
    return this.instant(signal, async signal => {
      const { now, load } = await this.qualityMarket(tasks.map(task => task.source.symbol), signal);
      let next = 0;
      const read = async () => {
        while (next < tasks.length && !signal.aborted) {
          const task = tasks[next++];
          try {
            const result = await readScreenedPositionExit(task, Math.min(now, target), snapshot, load, signal);
            await onRead(task.id, result);
          } catch (cause) {
            if (!signal.aborted) await onRead(task.id, undefined, cause);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(tasks.length, 3) }, read));
    });
  }

  paperAdmissionIdle() { return !this.pool.hasLiveWork(); }

  whenLiveIdle<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>) {
    return this.pool.whenLiveIdle(signal, run);
  }

  paperAdmissionTrade(source:QualitySample['source'],after:number,signal:AbortSignal,onQuoteRequest?:()=>void){
    return this.pool.paperEvidence(signal,async sg=>{
      const venue=source.exchange??'binance';
      if(venue==='binance'){
        const {firstBinancePaperTrade}=await import('./fish/paperRecoveryPolicy');
        return firstBinancePaperTrade(source.binanceSymbol??source.symbol,after,sg,(url,options)=>{
          onQuoteRequest?.();
          return this.pool.run(() => fetch(url,options), sg);
        });
      }
      const request=this.requests.get(venue);
      if(!request || (venue!=='okx'&&venue!=='gate'&&venue!=='bitget'))throw Error('缺少该交易所的合约成交来源');
      const {firstVenuePaperTrade}=await import('./fish/paperVenueTrade');
      return firstVenuePaperTrade(venue,source.symbol,after,sg,request);
    });
  }

  private paperClocks = new WeakMap<AbortSignal, {symbol:string; at:number; now:number}>();
  async trackInstantMonitor(sample: QualitySample, monitor: InstantMonitorSettings, buyAt: number,
    target: number, signal: AbortSignal, previous?: QualityResult, exchangeAt?: number, position?: import('./fish/instantPositionSettings').InstantPositionSettings) {
    const admission = signal;
    const paperExit = !!sample.paperRecovery && !sample.binanceEntry && !previous?.followBasis && !sample.exitAudit;
    const read = async (signal: AbortSignal) => {
      const { symbol } = sample.source;
      const historical = sample.paperAdmissionCheckAt != null;
      const clock = historical && previous ? this.paperClocks.get(admission) : undefined;
      const binance = !sample.exitAudit && (sample.source.exchange ?? 'binance') === 'binance' && sample.source.market!=='us_stock' && !isTuringCupSymbol(symbol);
      const bar=binance && streamedMinute(symbol,target);
      const adapter=this.adapters.get('binance');
      if (bar && adapter instanceof FishAdapter) adapter.seedMinutes(symbol,[bar]);
      const streamTime = clock && clock.symbol === symbol && clock.at === sample.paperAdmissionCheckAt && clock.now >= target
        ? clock.now : binance
        ? instantStreamClock(symbol, target) : undefined;
      const { now, load, marketEnd, marketStart } = await this.qualityMarket([symbol], signal, undefined, streamTime, historical || paperExit);
      if (historical && !marketEnd && now >= target)
        this.paperClocks.set(admission, {symbol, at:sample.paperAdmissionCheckAt!, now});
      const end = Math.min(target, await marketEnd?.(symbol) ?? now);
      const start = monitor.plan.initialization ? await marketStart?.(symbol) : undefined;
      const closedMinute = Math.floor(now / 60_000) * 60_000;
      if (!historical && !sample.exitAudit && end === closedMinute) {
        const positionKey = JSON.stringify([sample.source.exchange ?? 'binance', sample.source.market, symbol, sample.id, buyAt, monitor.plan.initialization, start]);
        load.liveAdditionVeto = this.liveVetoCache.poll(positionKey, closedMinute, signal);
      }
      if (!historical && !sample.exitAudit && (sample.source.exchange ?? 'binance') === 'binance' && !isTuringCupSymbol(symbol)
        && (!sample.binanceEntry || previous?.followBasis) && end === closedMinute && (end % 300_000 === 0 || wantsEventMirror(monitor.plan))) {
        let opening: Promise<number | undefined> | undefined;
        load.currentMinuteOpen = at => {
          if (at !== closedMinute) return Promise.resolve(undefined);
          opening ??= (async () => {
            const query = new URLSearchParams({ symbol, interval: '1m', startTime: String(at), limit: '1' });
            for (const delay of [0, 250, 750]) {
              if (delay) await fishDelay(delay, signal);
              const streamed = instantMinuteOpening(symbol, at);
              if (streamed !== undefined) return streamed;
              const rows = await this.requests.get('binance')!('klines?' + query, 1, signal);
              const row = Array.isArray(rows) && rows[0];
              const price = Number(row?.[1]);
              if (Number(row?.[0]) === at && Number(row?.[8]) > 0 && Number.isFinite(price) && price > 0) return price;
            }
          })();
          return opening;
        };
      }
      // Admission is a historical decision. Bound every request, including auxiliary indicators.
      const bounded:typeof load=historical ? (row,from,cut,plan,sig)=>{
        if(cut>target)throw Error('迟准入仅可读取确认时已收盘行情');
        return load(row,from,cut,plan,sig);
      } : load;
      return evaluateInstantMonitor(instantMonitorSample(sample, buyAt), monitor, end, bounded, signal, previous, start,exchangeAt??Date.now(),position);
    };
    return sample.paperAdmissionCheckAt!=null || paperExit ? this.pool.paperEvidence(signal,read) : sample.exitAudit ? read(signal) : this.instant(signal, read, true);
  }

  async openInstantPosition(input: InstantPositionInput, signal: AbortSignal) {
    return this.instant(signal, async signal => {
      const { load } = await this.qualityMarket([input.source.symbol], signal);
      const { readCurrentMinuteOpen } = await import('./fish/instantPositionQuote');
      const binance = (input.source.exchange ?? 'binance') === 'binance' && input.source.market !== 'us_stock';
      return freezeInstantPosition(input, load, signal, binance ? readCurrentMinuteOpen : undefined);
    });
  }

  async markInstantPosition(input: Pick<InstantPositionInput, 'source' | 'buyAt'>, signal: AbortSignal) {
    return this.instant(signal, async signal => {
      const { now, load } = await this.qualityMarket([input.source.symbol], signal);
      return readInstantMark(input, now, load, signal);
    });
  }

  async buildInstantCampaign(input: InstantCampaignInput, signal: AbortSignal) {
    const read = async (signal:AbortSignal) => {
      let market: ReturnType<FishScanner['qualityMarket']> | undefined;
      return freezeInstantCampaign(input, async (...args) => {
        market ??= this.qualityMarket([input.source.symbol], signal, undefined, undefined, !!input.paperAdmission);
        return (await market).load(...args);
      }, signal);
    };
    return input.paperAdmission ? this.pool.paperEvidence(signal,read) : this.instant(signal,read);
  }

  async readInstantImpulseWindows(source:InstantCampaignInput['source'],entry:number,end:number,signal:AbortSignal) {
    const {load}=await this.qualityMarket([source.symbol],signal);
    const {createStructureAdditionReader}=await import('./fish/qualityAdditionStructure');
    return createStructureAdditionReader({row:{...source,timeLabel:'',fallbackZone:''},entry,end,load,signal}).confirmedImpulseWindows(end);
  }

  async readInstantCampaignCandles(source: InstantCampaignInput['source'], interval: import('@/lib/deepRsa/marketData').ResearchInterval,
    from: number, to: number, signal: AbortSignal) {
    return this.instant(signal, async signal => {
      const { now, load } = await this.qualityMarket([source.symbol], signal);
      const plan = instantPricePlan(interval), first = Math.floor(from / plan.step) * plan.step;
      const cut = Math.floor(Math.min(now, to) / plan.step) * plan.step;
      const bars: ResearchBar[] = [];
      for (let cursor = first; cursor < cut; cursor += 720 * plan.step) {
        const end = Math.min(cut, cursor + 720 * plan.step);
        bars.push(...await load({ ...source, timeMs: end, timeLabel: '', fallbackZone: '' }, cursor, end, plan, signal));
      }
      return bars;
    });
  }

  private async instant<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>, abortOnFinish = false): Promise<T> {
    // Concurrent positions often share their caller's lifetime. Each task owns its priority.
    const task = new AbortController();
    const cancel = () => task.abort();
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    const release = this.pool.prioritize(task.signal);
    try { return await read(task.signal); }
    finally { if (abortOnFinish) task.abort(); signal.removeEventListener('abort', cancel); release(); }
  }

  private marketForTask(signal: AbortSignal, onWaiting?: (until?: number) => void): ScanMarket {
    const retry = onWaiting ? createQualityMarketRetry(signal, onWaiting) : <T>(read: () => Promise<T>) => read();
    const adapters=new Map(this.adapters);
    const binance=adapters.get('binance');
    if(onWaiting && binance)adapters.set('binance',{
      ...strengthAccess(binance),exchange:'binance',btc:()=>binance.btc(),
      list:s=>retry(()=>binance.list(s)),
      candles:(...args)=>retry(()=>binance.candles(...args)),
      taker:(...args)=>retry(()=>binance.taker(...args)),
    });
    const onlineClock = () => retry(() => this.serverTime(signal));
    return { adapters, onlineClock };
  }

  private async qualityMarket(symbols: readonly string[], signal: AbortSignal, onWaiting?: (until?:number)=>void, streamTime?: number, paper=false) {
    const { adapters, onlineClock } = this.marketForTask(signal, until => {
      this.pool.setPriorityWaiting(signal, !!until);
      onWaiting?.(until);
    });
    const venue=adapters.get('binance');
    if (paper && venue && this.adapters.get('binance') instanceof FishAdapter)
      adapters.set('binance',this.captureBarCache.wrap(venue,true));
    const hasOffline = symbols.some(isTuringCupSymbol);
    const now = hasOffline ? Date.now() : streamTime ?? await onlineClock();
    const load = createFishReconstructionLoader(adapters, hasOffline ? onlineClock : async () => now);
    if (!hasOffline) return { now, load };
    const ends = new Map<string, Promise<number>>();
    const starts = new Map<string, Promise<number>>();
    async function marketEnd(symbol: string) {
      if (!isTuringCupSymbol(symbol)) return now;
      let end = ends.get(symbol);
      if (!end) {
        end = readTuringCupKlines(symbol, '1m', { limit: 1 }, signal)
          .then(([last]) => last ? Math.min(now, Number(last[0]) + 60_000) : now);
        ends.set(symbol, end);
      }
      return end;
    }
    async function marketStart(symbol: string) {
      if (!isTuringCupSymbol(symbol)) return undefined;
      let start = starts.get(symbol);
      if (!start) {
        start = readTuringCupKlines(symbol, '1m', { startTime: 0, limit: 1 }, signal).then(([first]) => {
          if (!first) throw Error('图灵杯没有可读取的连续行情，请先导入行情文件');
          return Number(first[0]);
        });
        starts.set(symbol,start);
        void start.catch(()=>starts.delete(symbol));
      }
      return start;
    }
    return { now, load, marketEnd, marketStart };
  }
  private filteredBinanceMarkets = new Set<string>();
  private captureBarCache = new CaptureBarCache();
  private latestServerTime = 0;
  private pool = new FishRequestPool(true);
  readonly budget: FishWeightBudget;
  private adapters = new Map<FishExchange, FishDataAdapter>();
  private requests = new Map<FishExchange, ReturnType<typeof fishTransport>>();
  constructor(request: typeof fetch = fetch, budget = new FishWeightBudget(), private calculate?: typeof calculateFishReadings, provided: Partial<Record<FishExchange, FishDataAdapter>> = {}) {
    this.budget = budget;
    for (const exchange of AUDITED_EXCHANGES) {
      const pool = exchange === 'binance' ? budget : new FishWeightBudget(Date.now, fishDelay, exchange === 'gate' ? 200 : exchange === 'bitget' ? 10 : 20, exchange === 'gate' ? 10000 : exchange === 'bitget' ? 1000 : 2000);
      const transport = fishTransport(exchange, request, pool, this.pool);
      this.requests.set(exchange, transport); this.adapters.set(exchange, provided[exchange] ?? new FishAdapter(exchange, transport, signal => this.pool.isPrioritized(signal)));
    }
  }
  private async serverTime(signal: AbortSignal) {
    const response = await this.requests.get('binance')!('time',1,signal) as {serverTime:number};
    if (!Number.isFinite(response.serverTime) || response.serverTime<=0) throw new FishError('币安服务器时间无效','failed');
    return response.serverTime;
  }

  /** One clock and one contract list per venue per batch. Suggestions require a closed interval. */
  private sampleLoader() {
    let clock:Promise<number>|undefined;
    const lists=new Map<FishExchange,Promise<FishMarket[]>>();
    return async (row:FishSampleRow,cut:number,signal:AbortSignal,plan?:FishProgram) => {
      const step=plan?.step??TURNOVER_STEP;
      const tooLate=()=>cut>(plan ? Math.floor(this.latestServerTime/step)*step : this.latestServerTime);
      if (!this.latestServerTime || tooLate()) {
        const time=await (clock??=this.serverTime(signal));
        this.latestServerTime=Math.max(this.latestServerTime,time);
        if (tooLate()) throw new FishError(plan?'该时间点尚未全部收盘（晚于币安服务器时间）':'信号时间晚于币安服务器时间','readings');
      }
      const exchange=row.exchange??'binance',adapter=this.adapters.get(exchange);
      if(!adapter)throw new FishError(`不支持的交易所 ${exchange}`,'skipped');
      const query=plan?planQuery(plan):{interval:'5m' as const,count:TURNOVER_BARS,allowPartial:true};
      const retention=fishRetentionReason(exchange,cut,this.latestServerTime,query.count,step,plan?.usesTaker??false,query.interval);
      if(retention)throw new FishError(`${EXCHANGE_NAMES[exchange]}：${retention}`,'skipped');
      return {adapter,query,exchange,market:await sampleMarket(row,exchange,adapter,lists,signal)};
    };
  }

  private async exclusive<T>(run:()=>Promise<T>, message='捕捞或建议计算正在进行') {
    if(this.running)throw new Error(message);
    this.running=true;
    try { return await run(); } finally { this.running=false; }
  }

  suggest(options:FishSuggestionOptions) {
    const strengthMarket=createStrengthMarket();
    const load=this.sampleLoader();
    return this.exclusive(()=>collectFishSuggestion(options,async(row,cut,plan,signal)=>{
      const {adapter,market,query,exchange}=await load(row,cut,signal,plan);
      const raw=await adapter.candles(market,cut,signal,query);validateFishBars(raw,cut,plan.N,plan.step);
      const bars=plan.usesTaker?await adapter.taker(market,raw,signal,query):raw;
      if(bars.some(b=>plan.compiled.usesAmounts&&(indicatorQuote(plan.strength?.source.def??plan.def,b)==null||(plan.usesTaker&&b.takerBuyQuoteVolume==null))))throw new FishError('成交额读数不全','readings');
      if(!plan.compiled.usesBtc)return plan.strength?.ranked?[...await strengthMarket(adapter,market,bars,plan,signal)]:bars;
      // 用到 CB 时取同一家的 BTC 永续（与捕捞相同）；币安直接按名字取，其它家合约列表上面已经拉过
      const btcMarket:FishMarket=exchange==='binance'?{symbol:'BTCUSDT',instrument:'BTCUSDT',base:'BTC',multiplier:1}:adapter.btc();
      const btc=await adapter.candles(btcMarket,cut,signal,query);
      validateFishBars(btc,cut,plan.N,plan.step);const closes=new Map(btc.map(b=>[b.openTime,b.close]));
      if(btc.some(b=>!(b.close>0)))throw new FishError('BTC参考收盘价无效','readings');
      const referenced=bars.map(b=>({...b,refClose:closes.get(b.openTime)}));
      return plan.strength?.ranked?[...await strengthMarket(adapter,market,referenced,plan,signal)]:referenced;
    }));
  }
  turnover(options:SignalTurnoverOptions) {
    const load=this.sampleLoader();
    return this.exclusive(()=>collectSignalTurnover(options,async(row,cut,signal)=>{
      if (isTuringCupSymbol(row.symbol)) return fetchResearchKlines(row.symbol,cut-TURNOVER_BARS*TURNOVER_STEP,cut,undefined,signal,'5m',true);
      const {adapter,market,query}=await load(row,cut,signal);
      return adapter.candles(market,cut,signal,query);
    }));
  }
  strengthChartLoader(sample?:(adapter:FishDataAdapter)=>FishDataAdapter){
    const adapters=new Map(this.adapters);
    const binance=adapters.get('binance');
    if(sample&&binance)adapters.set('binance',sample(binance));
    return createFishReconstructionLoader(adapters,signal=>this.serverTime(signal));
  }
  reconstruct(options:FishReconstructionOptions) {
    return this.exclusive(()=>collectFishReconstruction(options,createFishReconstructionLoader(this.adapters,async signal=>{
      const now=await this.serverTime(signal);
      this.latestServerTime=Math.max(this.latestServerTime,now);
      return now;
    })), '捕捞、建议或复原计算正在进行');
  }
  async estimateMarkets(settings:FishScanSettings,signal:AbortSignal):Promise<number> {
    const selected=EXCHANGE_PRIORITY.filter(e=>(settings.exchanges??['binance']).includes(e));
    const highest=Math.max(0,...selected.map(e=>EXCHANGE_PRIORITY.indexOf(e)));
    const needed=AUDITED_EXCHANGES.filter(e=>selected.includes(e)||(!settings.includeDuplicates&&EXCHANGE_PRIORITY.indexOf(e)<highest));
    const universes:Partial<Record<FishExchange,FishMarket[]>>={};
    await Promise.all(needed.map(async e=>{universes[e]=await this.adapters.get(e)!.list(signal);}));
    return selected.reduce((n,e)=>n+selectFishMarkets(e,universes,!!settings.includeDuplicates).filter(m=>settings.includeUsStocks===true||m.market!=='us_stock').length,0);
  }
  /**
   * 查单个币：用与捕捞完全相同的取数与判定，说清楚它在当前设置下为什么命中 / 没命中。
   * 【用户要求】2026-10-19「原来能捕捉到，现在却捕捉不到，啥原因？请解决」——给每个币一个可核对的答案。
   */
  async diagnose(options: { displayAlgorithmKeys?:string[]; exclusions?: CaptureExclusions; lookbackHours?: number; downwardWick?: FishDownwardWick; turnoverFloors?: readonly FishTurnoverFloor[]; symbol: string; exchange?: FishExchange; anchorMs?: number; feature?: DeepDigFeatureDef; algorithm?: FishAlgorithmSettings; algorithms?: FishAlgorithmInput[]; combination?: FishCombination; signal: AbortSignal }): Promise<FishDiagnosis> {
    // 稳定币捕捞时整体排除（selectFishMarkets），查单个币也直接说明，不再取数
    const stableBase=options.symbol.trim().toUpperCase().replace(/[-_/]?USDT$/,'');
    if(stableBase&&isFishStablecoin(stableBase))return {outcome:'skipped',lines:[`${stableBase} 是稳定币，价格几乎不动、没有短线交易价值，捕捞时整体排除，不参与判定`]};
    if(options.displayAlgorithmKeys && options.algorithms?.some(a=>a.algorithm.trendEvidence)){
      const pool=options.algorithms.map(a=>({input:a,plan:compileFishProgram(a.feature,a.algorithm)}));
      const algorithms:FishAlgorithmInput[]=[];
      for(const key of options.displayAlgorithmKeys){
        const index=pool.findIndex(p=>fishSelectionKey(p.plan)===key || p.plan.algorithmKey===key);
        if(index<0)return {outcome:'readings',lines:['趋势证据+ 与本轮算法不一致，请重新捕捞']};
        algorithms.push(pool.splice(index,1)[0].input);
      }
      if(!algorithms.length)return {outcome:'skipped',lines:['没有启用主算法']};
      return this.diagnose({...options,algorithms,displayAlgorithmKeys:undefined});
    }
    if (!options.algorithms?.length && options.algorithm?.trendEvidence) {
      return this.diagnose({...options,algorithms:[{feature:options.feature??CBI2_DEF,algorithm:options.algorithm}]});
    }
    if (!options.algorithms?.length && options.algorithm?.razor) {
      const {razor,...algorithm}=options.algorithm;
      const {adapters,onlineClock}=this.marketForTask(options.signal);
      const now=await onlineClock(), anchorMs=options.anchorMs??now;
      const result=await this.diagnose({...options,anchorMs,algorithm});
      const hit=result.member?.signal;
      if(result.outcome!=='hit'||!hit)return result;
      if(razor.gates?.some(g=>g.enabled&&g.kind==='crowd'))return {outcome:'readings',lines:['市场拥挤度需要完整捕捞轮次']};
      const exchange=options.exchange??'binance';
      const market=(await adapters.get(exchange)!.list(options.signal)).find(m=>m.symbol===hit.symbol);
      if(!market)return {outcome:'not_found',lines:['未找到该市场的合约']};
      const check=createRazorCheck(compileFishProgram(options.feature??CBI2_DEF,options.algorithm),
        createFishReconstructionLoader(adapters,async()=>now),options.signal);
      const reason=await check?.(exchange,market,anchorMs,hit.timeMs,isTrendDBarSignal(hit)?hit.timeMs:anchorMs);
      return reason?{outcome:'blocked',lines:[razor.name+' · '+reason]}:result;
    }
    if (options.exclusions?.length && validateCaptureExclusions(options.exclusions).some(rule => rule.enabled)) {
      const { adapters, onlineClock } = this.marketForTask(options.signal);
      const now = await onlineClock(), at = options.anchorMs ?? now;
      if (!Number.isFinite(at) || at <= 0 || at > now) return {outcome:'failed', lines:['捕捞时间不在可用范围内']};
      const candidate = await this.diagnose({...options, anchorMs:at, exclusions:undefined});
      if (candidate.outcome !== 'hit') return candidate;
      const exchange = options.exchange ?? 'binance';
      const wanted = options.symbol.trim().toUpperCase().replace(/[\s/_-]+/g, '');
      const markets = await adapters.get(exchange)!.list(options.signal);
      const market = markets.find(m => m.symbol === wanted) ?? markets.find(m => m.symbol === wanted + 'USDT')
        ?? markets.find(m => (m.underlying ?? m.base).toUpperCase() === wanted);
      if (!market) return {outcome:'not_found', lines:['未找到该市场的合约']};
      const load = createFishReconstructionLoader(adapters, async () => now);
      const check = createCaptureExclusionCheck(options.exclusions, load, options.signal);
      try {
        const hit = candidate.member?.signal;
        if (hit?.fish?.featureId === B8_ID) {
          const reason = await captureAdmission({exclusions:options.exclusions},load,options.signal)
            .check({...candidateFromSignal(hit),exchange},at,options.signal,undefined,hit.timeMs,true,
              {route:hit.fish.average,unique:false});
          return typeof reason === 'string' ? {outcome:'blocked',lines:['B8 · ' + reason]} : candidate;
        }
        const reason = await check(exchange, market, at);
        if (reason) return {outcome:'blocked', lines:['捕捞排除 · ' + reason]};
      } catch (cause) {
        if (options.signal.aborted) throw cause;
        return {outcome:'readings', lines:[cause instanceof Error ? cause.message : String(cause)]};
      }
      return candidate;
    }
    if(options.algorithms?.length){
      if(options.algorithms.length===1&&!options.algorithms[0].algorithm.trendEvidence)return this.diagnose({...options,...options.algorithms[0],algorithms:undefined});
      const clock=await this.requests.get('binance')!('time',1,options.signal) as {serverTime:number};
      const anchorMs=options.anchorMs??clock.serverTime;
      const plans=options.algorithms.map(a=>fishProgramForLookback(compileFishProgram(a.feature,a.algorithm),options.lookbackHours,options.turnoverFloors));
      const shared=sharedFishAdapters(this.adapters,plans,anchorMs,undefined,options.downwardWick?.enabled?fishWickCount(options.downwardWick):0);
      const scanner=new FishScanner(async()=>new Response(JSON.stringify(clock)),undefined,undefined,shared);
      const exchange=options.exchange??'binance';
      const mode:FishCombination=options.combination??'and';
      const reasons=plans.map(p=>unavailableAt(p,exchange,anchorMs,clock.serverTime));
      if(fishNeedsAllMembers(mode)&&reasons.some(Boolean))return {outcome:'skipped',lines:[...reasons.map((reason,i)=>`算法 ${i+1}：${reason??'预检通过；因其它算法不可用，该交易所本轮跳过'}`),`${mode==='all'?'先后补齐':'交集'}：${EXCHANGE_NAMES[exchange]}整家跳过，不入库`]};
      if(!fishNeedsAllMembers(mode)&&reasons.every(Boolean))return {outcome:'skipped',lines:[...reasons.map((reason,i)=>`算法 ${i+1}：${reason}`),`${fishCombinationName(mode)}：每个算法在${EXCHANGE_NAMES[exchange]}都不可用，整家跳过`]};
      // 并集：在这家不可用的算法按没命中算，其余照常判定
      const rows=await Promise.all(plans.map((p,i)=>{
        if(reasons[i])return Promise.resolve({outcome:'skipped' as const,lines:[reasons[i]!],member:undefined});
        const algorithm=p.settings.trendEvidence?{...p.settings,trendEvidence:undefined,razor:undefined}:p.settings;
        return scanner.diagnose({...options,feature:p.def,algorithm,anchorMs,algorithms:undefined});
      }));
      const members=rows.map(r=>r.member??{outcome:r.outcome} as FishMemberResult);
      const check=createTrendEvidenceCheck(plans,createFishReconstructionLoader(this.adapters,async()=>clock.serverTime),
        options.signal,anchorMs,options.lookbackHours,undefined,true);
      if(check){
        for(const member of members)if(member.signal)member.signal.exchange=exchange;
        await check(members,mode);
      }
      const result=combineFishResults(members,plans,mode,v=>limitFishLookback(v,anchorMs,options.lookbackHours));
      if(check){
        const lines=rows.flatMap((r,i)=>r.lines.map(line=>'主算法 '+(i+1)+' · '+line));
        for(const member of members){
          const e=member.trendEvidence;
          if(e && !e.items.length)lines.push('奥卡姆剃刀 · '+formatUTC8(e.at)+' · '+(e.error||e.exclusion||'通过'));
          else if(e)lines.push('趋势证据+ · '+formatUTC8(e.at)+' · 达标 '+e.passed+'/'+e.items.length+' 项，需 '+e.required+' 项'+
            (e.error?' · '+e.error:e.exclusion?' · '+e.exclusion:''));
        }
        lines.push(result.signal?'捕捞命中 · '+formatUTC8(result.signal.timeMs):result.exclusion??'未通过（'+result.outcome+'）');
        return {outcome:result.outcome as FishDiagnosis['outcome'],member:result,lines};
      }
      if(isFishRoleSet(mode)){
        const f=result.signal?.fish;
        return {outcome:result.outcome as FishDiagnosis['outcome'],lines:[...rows.flatMap((r,i)=>r.lines.map(line=>`算法 ${i+1}：${line}`)),
          ...mode.roles.map((role,k)=>{const got=f?.roles?.[k];return `${role.name}（${fishRoleModeName(role.mode)} · 算法 ${role.members.map(i=>i+1).join(role.mode==='ordered'?' → ':'、')}）：${got?.startMs!=null?'成立于 '+formatUTC8(got.startMs):'未成立'}`;}),
          f?`嗅探角色命中 · 起点 ${formatUTC8(result.signal!.timeMs)}（${f.roleJoin==='and'?`最后满足：${f.lastRole}`:`最早满足：${f.firstRole}`}）`:`嗅探角色：${mode.roleJoin==='and'?'未全部成立':'没有一个角色成立'}（${result.outcome}）`]};
      }
      if(mode==='or'){
        const hit=result.signal?.fish?.hitAlgorithms??[];
        return {outcome:result.outcome as FishDiagnosis['outcome'],lines:[...rows.flatMap((r,i)=>r.lines.map(line=>`算法 ${i+1}：${line}`)),result.signal?`并集命中（算法 ${hit.join('、')}）· 起点 ${formatUTC8(result.signal.timeMs)}（命中算法里最早的起点）`:`并集：没有一个算法命中（${rows.map((r,i)=>`算法 ${i+1} ${r.outcome}`).join('；')}），不入库`]};
      }
      if(mode==='all'){
        const last=result.signal?.fish?.lastAlgorithms??[];
        return {outcome:result.outcome as FishDiagnosis['outcome'],lines:[...rows.flatMap((r,i)=>r.lines.map(line=>`算法 ${i+1}：${line}`)),result.signal?`先后补齐 · 成立于 ${formatUTC8(result.signal.timeMs)}（最后补齐：算法 ${last.join('、')}）`:`先后补齐：${result.outcome==='outside'?'各算法此刻都满足，但全部补齐早于回看之前，本轮不收录':result.outcome==='unknown'?'成立时刻不明，不入库':`未全部补齐（${rows.map((r,i)=>`算法 ${i+1} ${r.outcome}`).join('；')}）`}`]};
      }
      return {outcome:result.outcome as FishDiagnosis['outcome'],lines:[...rows.flatMap((r,i)=>r.lines.map(line=>`算法 ${i+1}：${line}`)),result.signal?`交集命中 · 起点 ${formatUTC8(result.signal.timeMs)}`:`交集：${result.outcome==='unknown'?'起点不明，不入库':`不在交集（${rows.map((r,i)=>`算法 ${i+1} ${r.outcome}`).join('；')}）`}`]};
    }
    const t = (ms: number) => formatUTC8(ms).slice(5, 16);
    const exchange = options.exchange ?? 'binance';
    const plan = fishProgramForLookback(compileFishProgram(options.feature ?? CBI2_DEF, options.algorithm ?? { direction: '>', threshold: FISH_THRESHOLD, constraints: [] }),options.lookbackHours,options.turnoverFloors);
    if (plan.unavailable) return { outcome: 'failed', lines: [plan.unavailable] };
    const query = planQuery(plan), adapter = this.adapters.get(exchange)!;
    const clock = await this.requests.get('binance')!('time', 1, options.signal) as { serverTime?: number };
    if (!Number.isFinite(clock.serverTime)) return { outcome: 'failed', lines: ['币安服务器时间无效'] };
    if (options.anchorMs !== undefined && options.anchorMs > clock.serverTime!) return { outcome: 'failed', lines: ['捕捞时间不能晚于币安服务器当前时间'] };
    const cut = Math.floor((options.anchorMs ?? clock.serverTime!) / plan.step) * plan.step;
    const head = `截止 ${t(cut)} · 需要 ${plan.N} 根（从 ${t(cut - plan.N * plan.step)} 起），第 ${plan.warm} 根起读数可用（${t(cut - (plan.N - plan.warm + 1) * plan.step)} 起）`;
    const retention = fishRetentionReason(exchange, cut, clock.serverTime!, plan.N, plan.step, plan.usesTaker, query.interval);
    if (retention) return { outcome: 'skipped', cutoffMs: cut, lines: [head, `${EXCHANGE_NAMES[exchange]}：${retention}`] };
    const wanted = options.symbol.trim().toUpperCase().replace(/[\s/_-]+/g, '');
    const markets = await adapter.list(options.signal);
    const market = markets.find(m => m.symbol.toUpperCase() === wanted) ?? markets.find(m => m.symbol.toUpperCase() === `${wanted}USDT`) ?? markets.find(m => (m.underlying ?? m.base).toUpperCase() === wanted);
    if (!market) return { outcome: 'not_found', cutoffMs: cut, lines: [head, `${EXCHANGE_NAMES[exchange]}现在没有在交易的「${options.symbol.trim()}」USDT 永续合约`] };
    const name = market.market === 'us_stock' ? `${market.symbol}（美股）` : market.symbol;
    let refs = new Map<number, number>();
    if (plan.compiled.usesBtc) {
      try { const btc = await adapter.candles(adapter.btc(), cut, options.signal, query); validateFishBars(btc, cut, plan.N, plan.step); refs = new Map(btc.map(b => [b.openTime, b.close])); }
      catch (error) { return { outcome: 'failed', cutoffMs: cut, lines: [head, `BTC 参考 K 线不完整或请求失败：${error instanceof Error ? error.message : error}`] }; }
    }
    let raw: ResearchBar[];
    try { raw = await adapter.candles(market, cut, options.signal, query); validateFishBars(raw, cut, plan.N, plan.step); }
    catch (error) {
      const kind = error instanceof FishError ? error.kind : 'failed';
      return { outcome: kind === 'history' ? 'history' : kind === 'gap' ? 'gap' : 'failed', cutoffMs: cut, lines: [head, `${name}：${error instanceof Error ? error.message : error}`] };
    }
    try {
      const wick = await checkFishDownwardWick(adapter,market,options.anchorMs ?? clock.serverTime!,options.downwardWick,options.signal,{bars:raw,step:plan.step});
      if (wick) return { outcome:'skipped',cutoffMs:cut,lines:[head,`${name}：${describeFishWick(wick,options.downwardWick!)}`] };
    } catch (error) {
      if (options.signal.aborted) throw error;
      const kind = error instanceof FishError ? error.kind : 'failed';
      return { outcome:kind==='history'?'history':kind==='gap'?'gap':kind==='readings'?'readings':'failed',cutoffMs:cut,lines:[head,`${name}：向下大插针检查失败：${error instanceof Error?error.message:String(error)}`] };
    }
    let bars = raw;
    if (plan.usesTaker) {
      try { bars = await adapter.taker(market, raw, options.signal, query); }
      catch (error) { return { outcome: 'readings', cutoffMs: cut, lines: [head, `${name}：主动成交读数不全：${error instanceof Error ? error.message : error}`] }; }
    }
    bars = bars.map(b => plan.compiled.usesBtc ? { ...b, refClose: refs.get(b.openTime)! } : b);
    if (options.turnoverFloors?.length) {
      const checks = fishTurnoverCheck(bars, cut, plan.step, options.turnoverFloors);
      if (checks === null) return { outcome: 'readings', cutoffMs: cut, lines: [head, `${name}：成交额读数不全或 K 线不够覆盖 24 小时，无法判断成交额门槛`] };
      if (checks.some(c => !c.ok)) return { outcome: 'skipped', cutoffMs: cut, lines: [head, `${name}：截止前${describeTurnoverMiss(checks)} USDT，没达到成交额门槛，不判定（成不了鱼）`] };
    }
    if(plan.strength?.ranked){
      try{bars=[...await createStrengthMarket()(adapter,market,bars,plan,options.signal)];}
      catch(error){return {outcome:'readings',cutoffMs:cut,lines:[head,error instanceof Error?error.message:String(error)]};}
    }
    const r = evaluateFishProgram(bars, plan,undefined,market), result = limitFishLookback(classifyFishProgram(market.symbol, bars, r, cut, plan,(options.anchorMs??clock.serverTime!)-(options.lookbackHours??1)*3600000),options.anchorMs??clock.serverTime!,options.lookbackHours,cut);
    const end = bars.length - 1, first = plan.warm - 1, scale = plan.scale;
    const avgName = fishStatisticName(plan.def, plan.settings.statistic);
    const fmt = (v: number) => Number.isFinite(v) ? (v * scale).toFixed(4) : '—';
    const rule = captureLimitText(plan.settings.direction,plan.settings.threshold,plan.settings.range);
    const atCut = `${avgName} 截止时 = ${fmt(r.average[end])}（要求 ${rule}${plan.stateHold?`，且（${FISH_STATE_HOLD_TEXT}）`:''}）`;
    if(result.outcome==='outside')return {outcome:'outside',member:result,cutoffMs:cut,lines:[head,`${name}：信号起点 ${t(result.snapshot!.cutoffMs-(result.snapshot!.cutoffIndex!-result.snapshot!.startIndex!)*plan.step)} 不在过去 ${options.lookbackHours} 小时内，本轮不收录`]};
    if (result.outcome === 'hit') {
      if (plan.def.id === B8_ID) {
        const route = r.average[end];
        if (route === 6 || route === 8) return {outcome:'blocked',cutoffMs:cut,lines:[head,'B8 · 未通过该通道的奥卡姆筛选']};
        if (route === 5) return {outcome:'readings',cutoffMs:cut,lines:[head,'B8 · 独立线须在完整捕捞中核对同收盘候选唯一性']};
        return {outcome:'hit',member:result,cutoffMs:cut,lines:[head,route < 4 ? 'B8 · 趋势主线候选' : 'B8 · BSS 补充候选']};
      }
      const k = result.signal!.fish!.startIndex!, signalMs = result.signal!.timeMs;
      if (options.turnoverFloors?.length) {
        const checks = fishTurnoverCheck(bars, signalMs, plan.step, options.turnoverFloors);
        if (checks === null) return { outcome: 'readings', cutoffMs: cut, lines: [head, `${name}：K 线不够覆盖信号（${t(signalMs)}）前 24 小时，无法判断成交额门槛`] };
        if (checks.some(c => !c.ok)) return { outcome: 'skipped', cutoffMs: cut, lines: [head, `${name}：${atCut}，这一轮从 ${t(signalMs)} 开始；但信号前${describeTurnoverMiss(checks)} USDT（起点之后才放量），没达到成交额门槛，成不了鱼`] };
      }
      return { outcome: 'hit', member: result, cutoffMs: cut, lines: [head, `${name}：会命中。${atCut}；这一轮从 ${t(bars[k].openTime + plan.step)} 开始（起点 ${fmt(r.average[k])}，前一根 ${fmt(r.average[k - 1])}）`] };
    }
    if (result.outcome === 'below') {
      let last = -1;
      for (let i = end; i >= first; i--) if (r.main[i] === 1) { last = i; break; }
      let peak = -Infinity, peakAt = -1;
      for (let i = first; i <= end; i++) if (Number.isFinite(r.average[i]) && (plan.settings.direction === '>' ? r.average[i] > peak : -r.average[i] > peak)) { peak = plan.settings.direction === '>' ? r.average[i] : -r.average[i]; peakAt = i; }
      return { outcome: 'below', cutoffMs: cut, lines: [head, `${name}：未达标。${atCut}`, last >= 0 ? `最近一次满足是在 ${t(bars[last].openTime + plan.step)}（之后回落；命中只认截止那一刻仍满足的）` : `可用区间里一次都没满足；区间内${plan.settings.direction === '>' ? '最高' : '最低'} ${fmt(r.average[peakAt])}（${peakAt >= 0 ? t(bars[peakAt].openTime + plan.step) : '—'}）`] };
    }
    if (result.outcome === 'blocked') {
      const failed = plan.texts.filter((_, i) => result.blockedBy?.[i]);
      return { outcome: 'blocked', cutoffMs: cut, lines: [head, `${name}：主条件满足（${atCut}），但被附加约束挡下：${failed.join('；')}`] };
    }
    if (result.outcome === 'unknown') return { outcome: 'unknown', member: result, cutoffMs: cut, lines: [head, `${name}：起点不明。${atCut}，但从可用区间开头（${t(bars[first].openTime + plan.step)}）起就一直满足，找不到这一轮的开始，按规则不入库`] };
    return { outcome: 'readings', cutoffMs: cut, lines: [head, `${name}：截止处读数不是有限数（${atCut}）`] };
  }

  private async scanIntersection(options: ScanOptions, market: ScanMarket): Promise<FishProgress> {
    if(this.running)throw new Error('扫描正在进行');
    this.running=true;
    const wicks=new WickProgress();
    const progress={...initialFishProgress(),lookbackHours:options.lookbackHours,turnoverFloors:options.turnoverFloors}, states:FishProgress[]=[], results=new Map<string,Map<number,FishMemberResult>>();
    const turnoverRejections = new FishTurnoverRejections();
    const emitted=new Set<string>();
    try {
      if(options.algorithms!.length>FISH_MAX_ALGORITHMS)throw new Error(`最多 ${FISH_MAX_ALGORITHMS} 个算法`);
      const plans=options.algorithms!.map(a=>fishProgramForLookback(compileFishProgram(a.feature,a.algorithm),options.lookbackHours,options.turnoverFloors));
      const algorithmRules = plans.map(plan => fishRuleText(plan.def, plan.settings.direction, plan.settings.threshold, plan.texts.length, plan.settings.statistic,plan.settings.range,plan.settings.crossing,plan.settings.originCrossing));
      const clock = { serverTime: await market.onlineClock() };
      const anchorMs=options.anchorMs??clock.serverTime;
      const startMode:FishCombination=options.combination??'and',currentMode=()=>options.combinationRef?.current??startMode;
      let mode:FishCombination=currentMode();
      // Historical requests finish in arbitrary network order. Defer only their
      // crowd checks so earlier raw signals count even when they loaded later.
      const b8 = plans.some(plan => plan.def.id === B8_ID);
      if (b8 && (plans.length !== 1 || !options.admission || plans[0].settings.statistic !== 'SIGNAL' ||
          plans[0].settings.threshold !== .5 || plans[0].settings.direction !== '>' || plans[0].settings.range ||
          plans[0].settings.constraints.some(r => r.enabled)))
        throw Error('B8 需要完整的三路互补模板');
      const independent = new Map<number, number>();
      let poolComplete = false;
      const evidenceCrowd=plans.some(p=>p.settings.trendEvidence && p.settings.razor?.gates?.some(g=>g.enabled&&g.kind==='crowd'));
      const orderedCrowd = b8 || (options.flow?.crowd || evidenceCrowd) && options.anchorMs != null && !options.resumeOnRateLimit;
      const admission = options.admission;
      const admissions: CandidateAdmissions | undefined = admission ? {} : undefined;
      const checking = new Map<string, Promise<void>>();
      const failedChecks = new Map<string,string>();
      let admissionError: string | undefined;
      const exclusions = new Map<string, NonNullable<FishProgress['exclusionDetails']>[number]>();
      const selected=options.retainMembers?selectFishRound({plans,results,anchorMs,complete:false,memberHits:[],lookbackHours:options.lookbackHours},options.displayAlgorithmKeys??plans.map(fishSelectionKey))!:null;
      const displayPlans=selected?.plans??plans;
      const displayIndices=displayPlans.map(p=>plans.indexOf(p));
      const displayRules=displayIndices.map(i=>algorithmRules[i]);
      const evidenceCheck=createTrendEvidenceCheck(displayPlans,createFishReconstructionLoader(market.adapters,market.onlineClock),
        options.signal,anchorMs,options.lookbackHours,options.candidateHistory);
      const verifyEvidence=(key:string,members:Map<number,FishMemberResult>)=>evidenceCheck?.(displayIndices.map(i=>members.get(i)),mode,undefined,options.renewal?.from.get(key));
      const ruleOf=(m:FishCombination)=>joinRuleTexts(displayRules,m);
      const skips:Partial<Record<FishExchange,string>>={};
      for(const exchange of options.exchanges??['binance']) {
        const reasons=plans.flatMap((p,i)=>{const reason=unavailableAt(p,exchange,anchorMs,clock.serverTime);return reason?[`算法 ${i+1}：${reason}`]:[];});
        if(reasons.length)skips[exchange]=reasons.join('；');
      }
      if(!options.retainMembers&&plans.some(p=>p.unavailable)){
        progress.status='complete';progress.anchorMs=anchorMs;progress.algorithmHits=plans.map(()=>0);
        progress.venues=Object.fromEntries(Object.entries(skips).map(([exchange,reason])=>[exchange,{...initialFishProgress(),status:'skipped',skippedReason:reason}]));
        return progress;
      }
      const adapters=sharedFishAdapters(market.adapters,plans,anchorMs,options.retainMembers?(exchange,p)=>!unavailableAt(p,exchange,anchorMs,clock.serverTime):undefined,options.downwardWick?.enabled?fishWickCount(options.downwardWick):0,!this.calculate);
      const publish=()=>{
        syncMode();
        const base=states[displayIndices[0]??0];if(!base)return;
        const previousExclusions = progress.exclusionDetails;
        Object.assign(progress,base,{anchorMs,rule:ruleOf(mode),algorithmHits:displayIndices.map(i=>states[i]?.counts.hit??0),counts:{...base.counts,hit:emitted.size},status:'running'});
        // 各算法的币数可能不同（某家在某个算法里整家跳过）：扫完的算法按「已完成」计，进度才能走到头
        let total=0, done=Infinity;
        let notices: Set<string> | undefined;
        for (let i=0;i<plans.length;i++) {
          const st=states[i];
          if (!st) { done=0; continue; }
          total=Math.max(total,st.total);
          if (st.status==='running') done=Math.min(done,st.done);
          if (st.notice) for (const part of st.notice.split('；')) (notices??=new Set()).add(part);
        }
        progress.done=Math.min(total,done);
        progress.notice=notices ? [...notices].join('；') || undefined : undefined;
        progress.total=total;
        progress.thin = turnoverRejections.count;
        if (admission?.rules && !progress.exclusionPeriods) progress.exclusionPeriods = exclusionPeriods(admission.rules);
        if (admission || exclusions.size) progress.exclusionDetails = previousExclusions?.length === exclusions.size ? previousExclusions : [...exclusions.values()];
        progress.turnoverDetails = turnoverRejections.details;
        progress.wickSkipped=wicks.count;
        progress.wickDetails=wicks.details;
        options.onProgress({...progress,counts:{...progress.counts}});
      };
      // 【用户要求】2026-10-20「交集这里还是有问题…合并到一起却捕捉不到」：一个币的各算法结论到齐就当场合并、当场出信号，
      // 不再等全部扫完——中途取消或某个算法扫失败，已经到齐的币照样保留（与单算法边扫边出一致）
      const decided=new Set<string>();
      const reselected=new Set<string>();
      // 捕捞中改了交集 / 并集：已判完的币按新组合重算「已出信号」的集合（命中数随之更新），之后的币直接按新组合出
      const combined = (key:string,members:Map<number,FishMemberResult>) => {
        const from=options.renewal?.from.get(key);
        const limit=(r:FishMemberResult)=>limitFishLookback(r,anchorMs,options.lookbackHours,undefined,from);
        return limit(combineFishResults(displayIndices.map(i=>members.get(i)),displayPlans,mode,limit));
      };
      const emit = (key:string, signal:TradeSignal | undefined) => {
        if (!signal || emitted.has(key) || options.signal.aborted) return;
        emitted.add(key);
        if (reselected.has(key)) options.onRecombinedSignal?.(signal);
        else options.onSignal(signal);
      };
      const settle = (key:string, members:Map<number,FishMemberResult>) => {
        decided.add(key);
        if(evidenceCheck){
          const id='evidence:'+key;
          if(checking.has(id)||options.signal.aborted||admissionError)return;
          const pending=verifyEvidence(key,members);
          if(pending){
            const task=pending.then(()=>{
              checking.delete(id);
              // 切换组合可能改变该角色的实际触发时间，重新核对缓存对应的时间。
              if(!options.signal.aborted)settle(key,members);
            }).catch(error=>{
              checking.delete(id);
              if(!options.signal.aborted){
                const reason=error instanceof Error?error.message:String(error);
                failedChecks.set(key,reason);
                if(error instanceof FishError&&(error.kind==='banned'||error.detail?.status===429))admissionError=reason;
              }
            }).finally(publish);
            checking.set(id,task);
            return;
          }
        }
        const result = combined(key,members);
        const signal = result.signal;
        if (!signal && result.exclusion) {
          const [exchange,,symbol]=key.split('|');
          exclusions.set(key,{symbol,exchange:exchange as FishExchange,reason:result.exclusion});
        }
        if (!signal || options.signal.aborted) return;
        const id = admissionId(key,admission?.flow,signal);
        if (!admission || !admissions || admitted(admissions[id])) { emit(key,approvedSignal(signal,admissions?.[id])); return; }
        const reason = admissions[id];
        if (typeof reason === 'string') {
          exclusions.set(key,{symbol:signal.symbol,exchange:signal.exchange ?? 'binance',reason});
          return;
        }
        if (reason || checking.has(id)) return;
        const source = candidateFromSignal(signal);
        const route = signal.fish?.average ?? NaN;
        if (b8 && (route === 6 || (route === 5 && (!poolComplete || independent.get(signal.timeMs) !== 1)))) {
          const reason = route === 6 ? 'B8 · 未通过独立线筛选' : 'B8 · 同收盘独立 BSS 候选不唯一或扫描未完成';
          exclusions.set(key,{symbol:source.symbol,exchange:source.exchange as FishExchange,reason});
          admissions[id] = reason;
          return;
        }
        const gate = b8 ? {route, unique:poolComplete && independent.get(signal.timeMs) === 1} : undefined;
        const task = admission.check(source,anchorMs,options.signal,undefined,signal.timeMs,isTrendDBarSignal(signal),gate).then(reason => {
          if (options.signal.aborted) return;
          admissions[id] = reason ?? true;
          if ((admission.flow || isTrendDBarSignal(signal)) && combined(key,members).signal?.timeMs !== signal.timeMs) return;
          if (typeof reason==='string' && combined(key,members).signal) exclusions.set(key,{symbol:source.symbol,exchange:source.exchange as FishExchange,reason});
          else if (sameFishCombination(currentMode(),mode)) {
            const next=combined(key,members).signal;
            if (next) emit(key,approvedSignal(next,admissions[id]));
          }
        }).catch(error => {
          if (options.signal.aborted) return;
          const reason = error instanceof Error ? error.message : String(error);
          failedChecks.set(key,reason);
          admissions[id] = {error:reason};
          if (error instanceof FishError && (error.kind === 'banned' || error.detail?.status === 429)) admissionError = reason;
        }).finally(() => { checking.delete(id); publish(); });
        checking.set(id,task);
      };
      const syncMode = () => {
        const next = currentMode();
        if (sameFishCombination(next,mode)) return;
        mode = next;
        emitted.clear();
        exclusions.clear();
        progress.exclusionDetails = undefined;
        for (const key of decided) { reselected.add(key); settle(key,results.get(key)!); }
      };
      options.onLiveRound?.({plans,results,flow:admission?.flow,admissions,anchorMs,complete:false,memberHits:[],lookbackHours:options.lookbackHours},publish);
      const inputs = this.calculate ? undefined : roundBarInputs();
      const shared: ScanMarket = { windows: this.calculate ? undefined : new WeakMap(), adapters:new Map(Object.values(adapters).map(a=>[a.exchange,a])),onlineClock:async()=>clock.serverTime };
      await Promise.all(plans.map(async(plan,i)=>{
        states[i]=await this.scanSingle({...options,admission:undefined,algorithms:undefined,anchorMs,skipReasons:options.retainMembers||!fishNeedsAllMembers(mode)?undefined:skips,onRound:undefined,onSignal:()=>{},onProgress:p=>{states[i]=p;publish();},onResult:(key,r)=>{
          const members=results.get(key)??new Map<number,FishMemberResult>();members.set(i,r);results.set(key,members);
          wicks.update(key,members);
          if (r.outcome === 'thin') turnoverRejections.record(key, r.turnover, algorithmRules[i]);
          if(!orderedCrowd&&displayIndices.every(j=>members.has(j))&&!decided.has(key)&&!options.signal.aborted){settle(key,members);publish();}
        }}, shared, plan, inputs);
      }));
      syncMode();
      if (b8) {
        poolComplete = !options.signal.aborted && states[0]?.status === 'complete' &&
          !states[0].counts.failed && !states[0].counts.readings;
        for (const members of results.values()) {
          const m = members.get(0);
          const at = m?.b8PoolClose ?? (b8PoolMember(m?.reading) ? m?.signal?.timeMs : undefined);
          if (at !== undefined) independent.set(at, (independent.get(at) ?? 0) + 1);
        }
      }
      // 历史拥挤度按主信号先后统计，仅让通过证据的角色进入剃刀。
      if(orderedCrowd && evidenceCheck){
        const jobs=[...results.values()].flatMap(members=>{
          const rows=displayIndices.map(i=>members.get(i));
          const times=pendingEvidence(rows,displayPlans,mode,anchorMs,options.lookbackHours).map(item=>item.hit.timeMs);
          return [...new Set(times)].map(at=>({at,rows}));
        });
        for(const {at,rows} of jobs.sort((a,b)=>a.at-b.at)){
          if(options.signal.aborted)break;
          await evidenceCheck(rows,mode,at);
        }
      }
      const pendingResults = orderedCrowd
        ? [...results].map(([key,members])=>({key,members,at:combined(key,members).signal?.timeMs ?? Infinity}))
          .sort((a,b)=>a.at-b.at).map(({key,members})=>[key,members] as const)
        : results;
      for(const [key,members] of pendingResults){
        // 交集要每个算法都有结论（缺了就是那个算法这个币没取到数，不进交集）；
        // 并集里有算法没结论的币，只在正常扫完时按「缺的算没命中」合并——取消时它可能还没扫到，不下结论
        if(!decided.has(key)){
          if(fishNeedsAllMembers(mode)&&!displayIndices.every(j=>members.has(j)))continue;
          if(!fishNeedsAllMembers(mode)&&options.signal.aborted)continue;
          settle(key,members);
        }
      }
      while (checking.size) await Promise.all(checking.values());
      publish();
      // Count each instrument once. A successful OR can still have a failed
      // member, tracked independently for retry rather than as a second result.
      const counts=initialFishProgress().counts;
      let blocked=0, history=0;
      const unresolvedMarkets:string[]=[];
      for(const [key,members] of results){
        const rows=displayIndices.map(i=>members.get(i));
        if(!rows.some(Boolean)) continue;
        if(emitted.has(key)){counts.hit++;continue;}
        if(exclusions.has(key)){blocked++;continue;}
        if(failedChecks.has(key)){unresolvedMarkets.push(key);counts.readings++;continue;}
        const outcome=combinedOutcome(rows,combined(key,members));
        if (['gap','readings','failed','missing'].includes(outcome)) unresolvedMarkets.push(key);
        if(outcome==='blocked')blocked++;
        else if(outcome==='history')history++;
        else if(outcome!=='hit' && outcome in counts)counts[outcome as FishOutcome]++;
      }
      if (reselected.size) progress.finalSelection=[...emitted];
      progress.unresolvedMarkets=unresolvedMarkets;
      progress.counts=counts; progress.blocked=blocked; progress.history=history;
      progress.failedRequests = displayIndices.reduce((n,i)=>n+(states[i]?.counts.failed ?? 0),0) + failedChecks.size;
      if (failedChecks.size) progress.notice = [...failedChecks.values()][0];
      // 捕捞过程（多重算法）：组合摘要；逐币结论交给页面，切换交集 / 并集时直接重算
      const round:FishCombinationRound={plans,results,flow:admission?.flow,anchorMs,complete:!options.signal.aborted&&!admissionError&&!displayIndices.some(i=>states[i].status!=='complete'),admissions,exclusionKey:admission?.key,memberHits:plans.map((_,i)=>states[i]?.counts.hit??0),lookbackHours:options.lookbackHours};
      if(!options.signal.aborted&&options.saveSummary!==false)saveFishCombinationRound(options.retainMembers?selectFishRound(round,options.displayAlgorithmKeys??plans.map(fishSelectionKey))!:round,mode);
      options.onRound?.(round);
      progress.status=options.signal.aborted?'cancelled':admissionError||displayIndices.some(i=>states[i].status==='aborted')?'aborted':'complete';
      progress.error=admissionError||displayIndices.map(i=>states[i].error).filter(Boolean).join('；')||undefined;
    }catch(error){progress.status=options.signal.aborted?'cancelled':'aborted';progress.error=error instanceof Error?error.message:String(error);}
    finally{this.running=false;options.onProgress({...progress,counts:{...progress.counts}});}
    return progress;
  }

  async scan(options: ScanOptions): Promise<FishProgress> {
    let progress = initialFishProgress();
    let cooldownUntil: number | undefined, waitingSince: number | undefined, paused = 0;
    const pausedMs = () => paused + (waitingSince === undefined ? 0 : Date.now() - waitingSince);
    const publish = () => options.onProgress({ ...progress, cooldownUntil });
    const market = this.marketForTask(options.signal, options.resumeOnRateLimit ? until => {
      if (until !== undefined) waitingSince ??= Date.now();
      else { paused = pausedMs(); waitingSince = undefined; }
      cooldownUntil = until;
      publish();
    } : undefined);
    const live = options.resumeOnRateLimit === true && options.anchorMs === undefined;
    const onRound = (round:FishCombinationRound) => {
      if (live && round.complete) {
        const filtered = new Set<string>();
        for (const [key,members] of round.results) {
          if (key.startsWith('binance|crypto|') && members.size === round.plans.length &&
              [...members.values()].every(m=>m.outcome === 'thin' || m.outcome === 'wick'))
            filtered.add(key.slice('binance|crypto|'.length));
        }
        this.filteredBinanceMarkets = filtered;
      }
      options.onRound?.(round);
    };
    // A single time slice across all venues and plans. Always publish each result before yielding.
    let until=performance.now()+4, pending:Promise<void>|undefined;
    // 同一套算法、组合、剃刀、持仓和准入检查。重验通过只允许续时，不能进入派发或重排入舱。
    const routeHit = (deliver?: ScanOptions['onSignal']) => (hit:TradeSignal) => {
      const renewal=options.renewal;
      if (renewal?.from.has(candidateKey(hit))) renewal.onHit(hit);
      else deliver?.(hit);
    };
    const run: ScanOptions = {
      ...options,
      onSignal:routeHit(options.onSignal),
      onRecombinedSignal:routeHit(options.onRecombinedSignal),
      yieldScan: () => {
        if(performance.now()>=until) return pending ??= fishDelay(0,options.signal).finally(()=>{
          until=performance.now()+4; pending=undefined;
        });
      },
      binancePausedMs: options.resumeOnRateLimit ? pausedMs : undefined,
      onRound: live ? onRound : options.onRound,
      onProgress: options.resumeOnRateLimit ? (next: FishProgress) => { progress = next; publish(); } : options.onProgress,
    };
    const binance = market.adapters.get('binance');
    if (live && binance && this.adapters.get('binance') instanceof FishAdapter) {
      const cached = this.captureBarCache.wrap(binance);
      cached.list = async s => captureMarketOrder(await binance.list(s),this.filteredBinanceMarkets);
      market.adapters.set('binance',cached);
    }
    if (activeCaptureFlow(run.flow) || run.exclusions?.length || run.loadExclusions || run.heldSymbol || run.allowHit || run.blockedBases?.length) {
      let checks: Map<string,Accepted | string> | undefined;
      if (run.checkpoint && !run.loadExclusions) {
        checks = checkpointAdmissions.get(run.checkpoint) ?? new Map();
        checkpointAdmissions.set(run.checkpoint,checks);
      }
      run.admission = captureAdmission(run, createFishReconstructionLoader(market.adapters, market.onlineClock), run.signal,checks);
    }
    const b8 = run.algorithms?.some(a => a.feature.id === B8_ID) || run.feature?.id === B8_ID;
    if (b8 || run.algorithm?.trendEvidence || run.algorithms?.some(a=>a.algorithm.trendEvidence) || run.flow?.crowd && run.anchorMs != null && !run.resumeOnRateLimit) {
      const algorithms = run.algorithms?.length ? run.algorithms : [{
        feature:run.feature ?? CBI2_DEF, algorithm:run.algorithm ?? {direction:'>' as const,threshold:run.threshold ?? FISH_THRESHOLD,constraints:[]},
      }];
      return this.scanIntersection({...run,algorithms},market);
    }
    const algorithm = run.algorithms?.[0];
    const result = run.algorithms && (run.algorithms.length > 1 || (run.retainMembers && run.displayAlgorithmKeys?.length === 0 && run.algorithms.length > 0)) ? await this.scanIntersection(run,market) : await this.scanSingle(algorithm ? {
      ...run, ...algorithm, algorithms: undefined,
      onSignal: run.retainMembers && run.displayAlgorithmKeys?.length === 0 ? () => {} : run.onSignal,
    } : run, market);
    return result;
  }

  private async scanSingle(options: ScanOptions, market: ScanMarket, prepared?: FishProgram, inputs?:ReturnType<typeof roundBarInputs>): Promise<FishProgress> {
    // The intersection owns the lock and its child plans share one preflight clock.
    if (!prepared && this.running) throw new Error('扫描正在进行');
    const { anchorMs, includeDuplicates = false, includeUsStocks = false } = options;
    let plan:FishProgram;
    try {plan=prepared??fishProgramForLookback(compileFishProgram(options.feature??CBI2_DEF,options.algorithm??{direction:'>',threshold:options.threshold??FISH_THRESHOLD,constraints:[]}),options.lookbackHours,options.turnoverFloors);if(plan.unavailable)throw new Error(plan.unavailable);}
    catch(error){const p={...initialFishProgress(),status:'aborted' as const,error:error instanceof Error?error.message:String(error)};options.onProgress(p);return p;}
    const roundWindows = market.windows;
    const threshold=plan.settings.threshold, query=planQuery(plan);
    const admission = options.admission;
    const admissions: CandidateAdmissions | undefined = admission ? {} : undefined;
    const exclusionDetails: NonNullable<FishProgress['exclusionDetails']> = [];
    const turnoverRejections = new FishTurnoverRejections();
    // This reader is private to the member. Never memoize a rejection across routes.
    const razor=plan.settings.trendEvidence?undefined:plan.settings.razor;
    const routeCheck=razor && createRazorCheck(plan,createFishReconstructionLoader(market.adapters,market.onlineClock),
      options.signal,options.candidateHistory,options.lookbackHours);
    const rule = fishRuleText(plan.def, plan.settings.direction, threshold, plan.texts.length, plan.settings.statistic,plan.settings.range,plan.settings.crossing,plan.settings.originCrossing);
    let completed = new Map<string, FishMemberResult>();
    const wicks=new WickProgress();
    const unresolvedMarkets=new Set<string>();
    const reportResult = (key: string, member: FishMemberResult, cache = true) => {
      if (['gap','readings','failed','missing'].includes(member.outcome)) unresolvedMarkets.add(key);
      else unresolvedMarkets.delete(key);
      const members=new Map([[0,member]]);
      if(options.onRound)memberResults.set(key,members);
      wicks.update(key,members,true);
      if (cache && options.checkpoint && ['hit', 'below', 'unknown', 'blocked', 'wick', 'thin', 'history', 'outside'].includes(member.outcome)) completed.set(key, member);
      if (member.exclusion) {
        const [exchange, , symbol] = key.split('|');
        exclusionDetails.push({ symbol, exchange: exchange as FishExchange, reason: member.exclusion });
      }
      if (member.outcome === 'thin') turnoverRejections.record(key, member.turnover, rule);
      options.onResult?.(key, member);
    };
    const requested = [...(options.exchanges ?? ['binance'])];
    if (!prepared) this.running = true;
    const controller = new AbortController(), cancel = () => controller.abort();
    options.signal.addEventListener('abort',cancel,{once:true}); if(options.signal.aborted) cancel();
    // 捕捞过程：逐币记下截止读数与结论，扫完存成本轮摘要（只存本机）
    const memberResults=new Map<string,Map<number,FishMemberResult>>();
    const roundRows:FishRoundRow[]=[];let roundCut:number|undefined,roundAnchor=0;
    const progress = initialFishProgress(); progress.turnoverFloors = options.turnoverFloors; progress.threshold = threshold; progress.direction=plan.settings.direction; progress.range=plan.settings.range; progress.bars=plan.N;progress.constraintTexts=plan.texts; progress.rule=rule;
    const venues: Partial<Record<FishExchange,FishProgress>> = {};
    const outcomes = Object.keys(progress.counts) as FishOutcome[];
    const aggregate = (target:FishProgress, parts:FishProgress[]) => {
      for(const key of ['total','done','history','wickSkipped','thin','blocked'] as const)
        target[key] = parts.length===1 ? parts[0][key]??0 : parts.reduce((n,x)=>n+(x[key]??0),0);
      for(const key of outcomes) target.counts[key] = parts.length===1 ? parts[0].counts[key] : parts.reduce((n,x)=>n+x.counts[key],0);
    };
    const publish = () => {
      for(const venue of Object.values(venues)) {
        const parts=Object.values(venue.markets??{});
        if(parts.length){
          aggregate(venue,parts);
          venue.constraintBlocked=plan.texts.map((_,i)=>parts.reduce((n,x)=>n+(x.constraintBlocked?.[i]??0),0));venue.failures=parts.length===1 ? {failed:parts[0].failures?.failed.slice(0,10)??[],readings:parts[0].failures?.readings.slice(0,10)??[]} : {failed:parts.flatMap(x=>x.failures?.failed??[]).slice(0,10),readings:parts.flatMap(x=>x.failures?.readings??[]).slice(0,10)};
          if(venue.status!=='running')for(const part of parts){part.status=venue.status;part.skippedReason=venue.skippedReason;part.error??=venue.error;part.current='';}
        }
      }
      const all = Object.values(venues);
      if (exclusionDetails.length && progress.exclusionDetails?.length !== exclusionDetails.length) progress.exclusionDetails = exclusionDetails.slice();
      if (admission?.rules && !progress.exclusionPeriods) progress.exclusionPeriods = exclusionPeriods(admission.rules);
      progress.turnoverDetails = turnoverRejections.details;
      progress.wickDetails=wicks.details;
      if(all.length) aggregate(progress,all);
      const clone=(p:FishProgress):FishProgress=>({...p,counts:{...p.counts},constraintBlocked:p.constraintBlocked?[...p.constraintBlocked]:undefined,failures:p.failures?{failed:[...p.failures.failed],readings:[...p.failures.readings]}:undefined,markets:p.markets?Object.fromEntries(Object.entries(p.markets).map(([k,v])=>[k,clone(v)])):undefined});
      const snapshots = Object.fromEntries(Object.entries(venues).map(([e,p])=>[e,clone(p)]));
      options.onProgress({...progress,counts:{...progress.counts},venues:snapshots});
    };
    try {
      if(!Number.isFinite(threshold)) throw new Error('阈值请输入有限数字');
      if(anchorMs!==undefined&&(!Number.isFinite(anchorMs)||anchorMs<=0)) throw new Error('捕捞时间无效');
      if(!requested.length||requested.some(e=>!AUDITED_EXCHANGES.includes(e))) throw new Error('请选择已通过核实的交易所');
      const selected=EXCHANGE_PRIORITY.filter(e=>requested.includes(e));
      for(const e of selected){const part=():FishProgress=>({...initialFishProgress(),threshold,history:0,blocked:0,constraintBlocked:plan.texts.map(()=>0),failures:{failed:[],readings:[]}});venues[e]={...part(),markets:{crypto:part(),...(includeUsStocks&&US_STOCK_EXCHANGES.includes(e)?{us_stock:part()}:{})}};}

      publish();
      const clock = { serverTime: await market.onlineClock() };
      if(!prepared)this.latestServerTime=Math.max(this.latestServerTime,clock.serverTime!);
      if(anchorMs!==undefined&&anchorMs>clock.serverTime!) throw new Error('捕捞时间不能晚于币安服务器当前时间');
      const node=anchorMs??clock.serverTime!,cut=Math.floor(node/plan.step)*plan.step;
      // A blank time means this run's sampled server time, not an undefined key
      // that could reuse an earlier run's conclusions with a new timestamp.
      if(options.checkpoint){
        const cacheKey=JSON.stringify([node,definitionKey(plan.def),plan.algorithmKey,options.exchanges,options.includeDuplicates,options.includeUsStocks,options.downwardWick,options.turnoverFloors,options.lookbackHours,options.blockedBases,admission?.key]);
        completed=options.checkpoint.get(cacheKey)??completed;
        options.checkpoint.set(cacheKey,completed);
      }
      progress.lookbackHours=options.lookbackHours;progress.anchorMs=node;progress.cutoffMs=cut;roundCut=cut;roundAnchor=node;
      for(const exchange of selected){const reason=options.skipReasons?.[exchange]??fishRetentionReason(exchange,cut,clock.serverTime!,plan.N,plan.step,plan.usesTaker,query.interval);if(reason){venues[exchange]!.status='skipped';venues[exchange]!.skippedReason=reason;}}
      for(const p of Object.values(venues)){p.anchorMs=node;p.cutoffMs=cut;}
      publish();
      const highest=Math.max(...selected.map(e=>EXCHANGE_PRIORITY.indexOf(e)));
      // Always obtain Binance's universe for chart availability. Higher-priority venues own a base even when unchecked.
      const needed=AUDITED_EXCHANGES.filter(e=>e==='binance'||selected.includes(e)||(!includeDuplicates&&EXCHANGE_PRIORITY.indexOf(e)<highest));
      const universes:Partial<Record<FishExchange,FishMarket[]>>={},errors:Partial<Record<FishExchange,string>>={};
      await Promise.all(needed.map(async e=>{
        try{universes[e]=await market.adapters.get(e)!.list(controller.signal);}
        catch(error){errors[e]=error instanceof Error?error.message:String(error);}
      }));
      const binanceByBase=new Map((universes.binance??[]).filter(m=>m.market!=='us_stock').map(m=>[fishBase(m.base),m.symbol]));
      // 产出信号前先把每家要用的 BTC 参考取齐。【用户要求】2026-10-19「这是啥原因？请解决」：
      // 某一家取不到（如 Gate 直连被拦、代理未部署）只跳过那一家并写明原因，其余交易所照常扫——不再整次中止。
      // 那一家不会拿不完整的参考去算，也就不会产出它的信号。
      const references=new Map<FishExchange,ResearchBar[]>();
      if(plan.compiled.usesBtc){
        await Promise.all(selected.filter(e=>venues[e]!.status!=='skipped').map(async exchange=>{
          const adapter=market.adapters.get(exchange)!;
          try {const btc=await adapter.candles(adapter.btc(),cut,controller.signal,query);validateFishBars(btc,cut,plan.N,plan.step);if(btc.some(b=>!(b.close>0)))throw new Error('BTC收盘价无效');references.set(exchange,btc);}
          catch(error){
            if(controller.signal.aborted)throw error;
            if(error instanceof FishError&&error.kind==='banned')throw error;
            venues[exchange]!.status='skipped';venues[exchange]!.skippedReason=`BTC参考K线不完整或请求失败，本家跳过：${error instanceof Error?error.message:error}`;
            progress.notice=[progress.notice,`${EXCHANGE_NAMES[exchange]}本轮跳过（BTC 参考价取不到）：${error instanceof Error?error.message:error}`].filter(Boolean).join('；');
          }
        }));
        publish();
        if(selected.every(e=>venues[e]!.status==='skipped'))throw new Error(selected.map(e=>`${EXCHANGE_NAMES[e]}：${venues[e]!.skippedReason}`).join('；'));
      }
      const strengthMarket=createStrengthMarket();
      const runVenue=async(exchange:FishExchange)=>{
        const p=venues[exchange]!,adapter=market.adapters.get(exchange)!;
        if(p.status==='skipped'){publish();return;}
        const local=new AbortController(); const stop=()=>local.abort(); controller.signal.addEventListener('abort',stop,{once:true}); if(controller.signal.aborted)stop();
        try {
          const missing=needed.find(e=>errors[e]&&(e===exchange||(!includeDuplicates&&EXCHANGE_PRIORITY.indexOf(e)<EXCHANGE_PRIORITY.indexOf(exchange))));
          if(missing) throw new Error(`${EXCHANGE_NAMES[missing]}标的表获取失败，无法确定优先级：${errors[missing]}`);
          const markets=selectFishMarkets(exchange,universes,includeDuplicates).filter(m=>
            (includeUsStocks||m.market!=='us_stock')&&(!options.targetMarkets||options.targetMarkets.has(`${exchange}|${m.market??'crypto'}|${m.symbol}`)));for(const [kind,part] of Object.entries(p.markets!))part.total=markets.filter(m=>(m.market??'crypto')===kind).length;publish();
          const btc=references.get(exchange);
          const btcClose=new Map((btc??[]).map(b=>[b.openTime,b.close]));
          let next=0,fatal:string|undefined;
          const finishMarket = (part:FishProgress) => { part.done++; publish(); return options.yieldScan?.(); };
          const worker=async()=>{
            while(!local.signal.aborted){
              const index=next++;if(index>=markets.length)return;const market=markets[index],p=venues[exchange]!.markets![market.market??'crypto']!;let stage='K线（candlesticks / history-candles）';p.current=market.symbol;progress.current=market.symbol;publish();
              const memberKey = `${exchange}|${market.market??'crypto'}|${market.symbol}`;
              const summary = (outcome: FishRoundRow['outcome'], reading = NaN) =>
                options.saveSummary!==false && roundRows.push({symbol:market.symbol,exchange,market:market.market,reading,outcome});
              try{
                const rawCached=completed.get(memberKey);
                const boundedCached=rawCached&&limitFishLookback(rawCached,node,options.lookbackHours,cut),cached=boundedCached?.outcome==='readings'?undefined:boundedCached;
                if(rawCached&&!cached)completed.delete(memberKey);
                const place: FishPlace = {symbol:market.symbol, exchange, ...(market.market==='us_stock' ? {market:'us_stock', underlying:market.underlying??market.base} : {}),
                  ...(exchange!=='binance' && market.market!=='us_stock' ? {binanceSymbol:binanceByBase.get(fishBase(market.base))??null} : {})};
                const rejectCandidate = async (hit: TradeSignal, bars?: ResearchBar[]) => {
                  if (routeCheck) {
                    const rejected=await routeCheck(exchange,market,node,hit.timeMs,isTrendDBarSignal(hit)?hit.timeMs:node,
                      bars ? {bars,step:plan.step,cut,count:plan.N} : undefined);
                    if(local.signal.aborted) return true;
                    if(rejected) {
                      p.blocked=(p.blocked??0)+1;
                      summary('blocked');
                      reportResult(memberKey,{outcome:'blocked',exclusion:razor!.name+' · '+rejected},false);
                      p.done++; publish();
                      return true;
                    }
                  }
                  if (!admission || !admissions) return false;
                  const reason = await admission.check({...place, base:market.base}, node, local.signal,
                    bars ? {bars, step:plan.step, cut, count:plan.N} : undefined, hit.timeMs, isTrendDBarSignal(hit));
                  if (local.signal.aborted) return true;
                  admissions[admissionId(memberKey,admission.flow,hit)] = reason ?? true;
                  if (typeof reason!=='string') {
                    if (reason) { hit.a45=reason; hit.seatBooks=['paper']; }
                    else if (hit.a45) delete hit.a45;
                    return false;
                  }
                  const member: FishMemberResult = {outcome:'blocked', exclusion:reason};
                  p.blocked = (p.blocked ?? 0) + 1;
                  summary('blocked');
                  reportResult(memberKey, member, reason !== '币种黑名单' && !options.loadExclusions);
                  p.done++; publish();
                  return true;
                };
                if (cached) {
                  if ((routeCheck || admission) && cached.outcome === 'hit' && cached.signal && await rejectCandidate(cached.signal)) continue;
                  if (cached.outcome === 'history') p.history = (p.history ?? 0) + 1;
                  else if (cached.outcome === 'wick') p.wickSkipped = (p.wickSkipped ?? 0) + 1;
                  else if (cached.outcome === 'thin') p.thin = (p.thin ?? 0) + 1;
                  else if (cached.outcome === 'blocked') { p.blocked = (p.blocked ?? 0) + 1; cached.blockedBy?.forEach((v, i) => p.constraintBlocked![i] += v); }
                  else p.counts[cached.outcome]++;
                  summary(cached.outcome,cached.reading);
                  // 断点只复用主算法读数，按本轮角色和时点重验趋势证据及剃刀。
                  reportResult(memberKey, plan.settings.trendEvidence?{...cached,trendEvidence:undefined}:cached);
                  if (cached.outcome==='hit'&&cached.signal) options.onSignal(placeFishSignal(cached.signal, place, plan.algorithmKey));
                  await finishMarket(p); continue;
                }
                const symbolTimeoutMs = options.symbolTimeoutMs ?? FISH_SCAN_SYMBOL_TIMEOUT_MS;
                let window: RoundWindow | undefined;
                const { raw, wick, source } = await withFishRequestDeadline(async symbolSignal => {
                  const candles = btc && market.instrument === adapter.btc().instrument ? btc : adapter.candles(market,cut,symbolSignal,query);
                  const fetchedRaw = await candles;
                  if (symbolSignal.aborted) throw new DOMException('已取消', 'AbortError');
                  window = roundWindows?.get(fetchedRaw);
                  if (!window || window.cut !== cut || window.step !== plan.step || window.count !== plan.N) {
                    validateFishBars(fetchedRaw,cut,plan.N,plan.step);
                    window = { cut, step:plan.step, count:plan.N };
                    roundWindows?.set(fetchedRaw, window);
                  }
                  stage='向下大插针检查';
                  const fetchedWick = await checkFishDownwardWick(adapter,market,node,options.downwardWick,symbolSignal,{bars:fetchedRaw,step:plan.step,verified:this.calculate ? undefined : window});
                  if (fetchedWick && plan.def.id !== B8_ID) return { raw: fetchedRaw, wick: fetchedWick, source: fetchedRaw };
                  stage='主动成交（trades / history-trades / fills-history）';
                  const fetchedSource=plan.usesTaker?await adapter.taker(market,fetchedRaw,symbolSignal,query):fetchedRaw;
                  return { raw: fetchedRaw, wick: fetchedWick ?? null, source: fetchedSource };
                }, local.signal, symbolTimeoutMs, exchange === 'binance' ? options.binancePausedMs : undefined);
                if (local.signal.aborted) return;
                if(wick){
                  p.wickSkipped=(p.wickSkipped??0)+1;
                  summary('wick');
                  const evidence:FishWickRejection={...wick,candles:wick.candles.map(c=>({...c})),symbol:market.symbol,exchange,market:market.market,underlying:market.underlying,
                    binanceSymbol:exchange==='binance'?market.symbol:binanceByBase.get(fishBase(market.base))??null,
                    cutoffMs:Math.floor(node/FISH_STEP)*FISH_STEP,rule:{...options.downwardWick!}};
                  const member:FishMemberResult={outcome:'wick',wick:evidence};
                  // The independent pool is counted before the downward-wick veto.
                  if (plan.def.id === B8_ID && fishTurnoverCheck(source,cut,plan.step,options.turnoverFloors ?? [])?.every(r=>r.ok)) {
                    const value = evaluateFishProgram(source,plan,inputs,market).average.at(-1);
                    if (b8PoolMember(value)) member.b8PoolClose = cut;
                  }
                  reportResult(memberKey,member);
                  await finishMarket(p);continue;
                }
                let bars=plan.compiled.usesBtc?source.map(b=>({...b,refClose:btcClose.get(b.openTime)!})):source;
                if(bars.length!==plan.N||(plan.compiled.usesAmounts||plan.compiled.usesBtc)&&bars.some(b=>(plan.compiled.usesAmounts&&(indicatorQuote(plan.strength?.source.def??plan.def,b)==null||(plan.usesTaker&&b.takerBuyQuoteVolume==null)))||(plan.compiled.usesBtc&&!(b.refClose!>0))))throw new FishError('成交额或BTC读数不全','readings');
                const thinAt = (at:number, readings?:ReturnType<typeof evaluateFishProgram>) => {
                  if(!options.turnoverFloors?.length)return false;
                  const reusable = source === raw && at === cut && window;
                  const prior = reusable && reusable.turnover;
                  const floors = options.turnoverFloors;
                  const checks = prior && prior.length === floors.length && prior.every((r,i) => r.hours === floors[i].hours && r.min === floors[i].min) ? prior
                    : fishTurnoverCheck(bars,at,plan.step,options.turnoverFloors,source===raw);
                  if (reusable) reusable.turnover = checks;
                  if(!checks)throw new FishError(readings?'K 线不够覆盖信号前 24 小时，无法判断成交额门槛':'成交额读数不全或 K 线不够覆盖 24 小时，无法判断成交额门槛','readings');
                  if(!checks.some(c=>!c.ok))return false;
                  const member:FishMemberResult={outcome:'thin',turnover:{symbol:market.symbol,exchange,market:market.market,stage:readings?'signal-start':'cutoff',at,checks:checks.map(c=>({...c}))}};
                  if(readings){
                    member.reading=readings.average[bars.length-1];
                    const tail=fishTail(bars,readings,plan,cut,place,options.turnoverFloors);
                    if(tail)member.tail=tail;
                  }
                  p.thin=(p.thin??0)+1;
                  summary('thin',member.reading);
                  reportResult(memberKey,member);
                  return true;
                };
                if(thinAt(cut)){await finishMarket(p);continue;}
                stage=`${plan.def.short}计算`;
                if(plan.strength?.ranked)bars=[...await strengthMarket(adapter,market,bars,plan,local.signal)];
                let readings=evaluateFishProgram(bars,plan,inputs,market);
                if(exchange==='binance'&&!this.calculate&&options.anchorMs==null&&plan.strength?.ranked&&!plan.strength.market&&
                    !plan.phase&&bars.at(-1)?.openTime===cut-plan.step){
                  rememberRank(market.symbol,plan.algorithmKey,cut,readings.average.at(-1)??NaN);
                }
                // Optional numerical fixture injection used by transport tests; production always evaluates the composed program.
                if(this.calculate){const r=this.calculate(bars);const main=Float64Array.from(r.average,a=>!Number.isFinite(a)?NaN:withinCaptureLimit(a,plan.settings,plan.scale)?1:0);readings={...readings,value:r.cbi2,average:r.average,main,condition:main};}
                const classified=classifyFishProgram(market.symbol,bars,readings,cut,plan,node-(options.lookbackHours??1)*3600000);
                const result=limitFishLookback(classified,node,options.lookbackHours,cut,options.renewal?.from.get(memberKey));
                if(local.signal.aborted)return;
                // A rejected start still needs its tail for a stricter threshold.
                if(result.outcome==='hit' && thinAt(result.signal!.timeMs,readings)){await finishMarket(p);continue;}
                if ((routeCheck || admission) && result.outcome === 'hit' && await rejectCandidate(result.signal!,raw)) continue;
                summary(result.outcome,readings.average[bars.length-1]);
                if(result.outcome==='blocked'){p.blocked=(p.blocked??0)+1;result.blockedBy?.forEach((v,i)=>p.constraintBlocked![i]+=v);}else p.counts[result.outcome]++;
                if(result.outcome==='readings'&&p.failures!.readings.length<10)p.failures!.readings.push({symbol:market.symbol,reason:`${plan.def.short}计算：截止处结果、均值或约束不是有限数`});

                if(result.outcome==='hit'&&result.signal)options.onSignal(placeFishSignal(result.signal,place,plan.algorithmKey));
                // 留下截止读数；命中 / 起点不明的币再留可用区间的读数，扫完把阈值往严里调时当场重判（refilter.ts）
                const member:FishMemberResult={...result,reading:readings.average[bars.length-1]};
                if(result.outcome==='hit'||result.outcome==='unknown'||result.outcome==='outside'){const tail=fishTail(bars,readings,plan,cut,place,options.turnoverFloors);if(tail)member.tail=tail;}
                if (result.outcome === 'below' && options.windowPeakMarkets?.has(memberKey) && options.lookbackHours !== undefined) {
                  const from = node - options.lookbackHours * 3_600_000;
                  let maximum: { value: number; timeMs: number } | undefined;
                  for (let i = bars.length - 1; i >= plan.warm - 1; i--) {
                    const timeMs = bars[i].openTime + plan.step;
                    if (timeMs < from) break;
                    const value = readings.average[i];
                    // Readings belong to the bar's close. Keep the first occurrence when the maximum ties.
                    if (timeMs <= cut && Number.isFinite(value) && (!maximum || value >= maximum.value)) maximum = { value, timeMs };
                  }
                  member.windowPeak = { cutoffMs: cut, maximum };
                }
                reportResult(memberKey,member);
              }catch(error){
                if(error instanceof FishError && (error.kind==='banned'||error.detail?.status===429)){fatal=error.message;local.abort();}
                else if(!local.signal.aborted){
                  const kind=error instanceof FishError?error.kind:'failed';
                  summary(kind);
                  reportResult(memberKey,{outcome:kind});
                  if(kind==='history')p.history=(p.history??0)+1;
                  else if(kind!=='banned'){
                    p.counts[kind]++;
                    if((kind==='failed'||kind==='readings')&&p.failures![kind].length<10){
                      const reason=error instanceof TypeError?'浏览器拦截（网络 / 跨域）':error instanceof Error?error.message:String(error);
                      p.failures![kind].push({symbol:market.symbol,reason:`${stage}：${reason.replace(/Failed to fetch/gi,'浏览器拦截（网络 / 跨域）')}`});
                    }
                  }
                }

              }
              if(local.signal.aborted)return;await finishMarket(p);
            }
          };
          await Promise.allSettled(Array.from({length:Math.min(6,markets.length)},worker));
          p.status=fatal?'aborted':local.signal.aborted?'cancelled':'complete';if(fatal)p.error=fatal;
        }catch(error){p.status=controller.signal.aborted?'cancelled':'aborted';if(!controller.signal.aborted)p.error=error instanceof Error?error.message:String(error);}
        finally{controller.signal.removeEventListener('abort',stop);p.current='';publish();}
      };
      // Venue failures never cancel the other venues; budgets and BTC references are independent.
      await Promise.allSettled(selected.map(runVenue));
      progress.status=controller.signal.aborted?(options.signal.aborted?'cancelled':'aborted'):Object.values(venues).every(p=>p.status==='aborted')?'aborted':'complete';
      if(progress.status==='aborted')progress.error??=Object.values(venues).map(p=>p.error).filter(Boolean).join('；');
    }catch(error){progress.status=options.signal.aborted?'cancelled':'aborted';if(!options.signal.aborted)progress.error=error instanceof Error?error.message:String(error);controller.abort();}
    finally{
      options.signal.removeEventListener('abort',cancel);if(!prepared)this.running=false;progress.current='';
      for(const p of Object.values(venues))if(p.status==='running'){p.status=progress.status==='cancelled'?'cancelled':'aborted';p.error??=progress.error;}
      progress.unresolvedMarkets=[...unresolvedMarkets];
      if(roundCut!==undefined)options.onRound?.({plans:[plan],flow:admission?.flow,results:memberResults,anchorMs:roundAnchor,complete:progress.status==='complete',exclusionKey:admission?.key,admissions,memberHits:[progress.counts.hit],lookbackHours:options.lookbackHours});
      if(options.saveSummary!==false&&roundCut!==undefined&&roundRows.length&&progress.status!=='aborted')saveMemberSummary(plan,roundRows,roundAnchor,progress.status!=='complete');
      publish();
    }
    return {...progress,counts:{...progress.counts},venues};
  }
}
