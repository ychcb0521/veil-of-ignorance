/** Native, closed 5m indicators share the same market adapter as the frozen quality plan. */
import type { TradeSignal } from '../signalLibrary';
import type { ResearchBar } from '../deepRsa/window';
import { isTuringCupSymbol, turingCupSymbol } from '../turingCupSymbol';
import { compileFishProgram, type FishProgram } from './algorithm';
import { backgroundWarmBars, backgroundMetricValue, BACKGROUND_METRICS, type BackgroundConfig } from './backgroundRegistry';
import { BackgroundRiskEngine, fuseBackground, medianBackgroundPrior, type BackgroundResult } from './backgroundRisk';
import type { FishReconstructionLoader } from './reconstruction';
import { fishDelay, FishError, validateFishBars } from './shared';

const STEP = 300_000;
const MAX_STREAMS = 16;
const MAX_RESULTS = 36;
export { backgroundWarmBars };

export interface BackgroundEvidence {
  symbol: string;
  asOf: number;
  decision: BackgroundResult['decision'];
  reason_codes: string[];
}

/** C transports raw candles only. evaluateFishProgram rejects the tagged transport. */
export function backgroundTransport(config: BackgroundConfig, metric: string): FishProgram {
  if (!BACKGROUND_METRICS.some(m => m.key === metric)) throw new Error('未知的背景调查变量 ' + metric);
  const plan = compileFishProgram({
    id:'background-5m-transport', name:'背景调查 5 分钟行情', short:'背景调查', definition:'',
    formula:'C', scale:1, unit:'', positive:'1', control:'0', interval:'5m',
  }, {statistic:'结果', direction:'>', threshold:0, constraints:[]});
  return {...plan, background:{config, metric}, algorithmKey:JSON.stringify([config, metric])};
}

interface Stream {
  engine?: BackgroundRiskEngine;
  cut?: number;
  chain?: Promise<void>;
  results: Map<number, BackgroundResult>;
}
// Scoped by replay loader or live scanner. Never reuse one environment's bars in a different run.
const scopes = new WeakMap<object, Map<string, Stream>>();

function check(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('已取消背景调查', 'AbortError');
}

function symbolFor(source: TradeSignal, override: string) {
  if (!override) return source.symbol;
  return isTuringCupSymbol(source.symbol) ? turingCupSymbol(override) : override;
}

async function loadHistory(row: TradeSignal, from: number, cut: number, plan: FishProgram,
  load: FishReconstructionLoader, signal: AbortSignal, initial: boolean) {
  const get = (start: number) => load(row, start, cut, plan, signal);
  let bars: readonly ResearchBar[];
  try { bars = await get(from); }
  catch (cause) {
    // Some replay archives reject any request before listing. Locate the earliest complete
    // candle, never mask a middle gap, missing last bar, venue ban or network failure.
    if (!initial || !(cause instanceof FishError) || cause.kind !== 'history' || cut - from <= STEP) throw cause;
    let lo = 0, hi = (cut - from) / STEP;
    let best: readonly ResearchBar[] | undefined;
    while (hi - lo > 1) {
      check(signal);
      const count = Math.floor((lo + hi) / 2);
      try { best = await get(cut - count * STEP); lo = count; }
      catch (err) {
        if (!(err instanceof FishError) || err.kind !== 'history') throw err;
        hi = count;
      }
    }
    if (!best) throw cause;
    bars = best;
  }
  check(signal);
  const closed = bars.filter(b => b.openTime >= from && b.openTime + STEP <= cut);
  validateFishBars(closed, cut, initial ? closed.length : (cut - from) / STEP, STEP);
  return closed;
}

function streamFor(row: TradeSignal, config: BackgroundConfig, load: FishReconstructionLoader) {
  const scope = load.liveAdditionVeto?.backgroundScope ?? load.backgroundScope ?? load;
  let streams = scopes.get(scope);
  if (!streams) { streams = new Map(); scopes.set(scope, streams); }
  const key = JSON.stringify([row.exchange ?? 'binance', row.market ?? 'crypto', row.symbol, row.underlying,
    load.turingInitialization, config.version, config.params, config.stopAtr]);
  const stream: Stream = streams.get(key) ?? {results:new Map()};
  streams.delete(key);
  streams.set(key, stream);
  if (streams.size > MAX_STREAMS) streams.delete(streams.keys().next().value!);
  return stream;
}

async function readSymbol(source: TradeSignal, symbol: string, cut: number, plan: FishProgram,
  load: FishReconstructionLoader, signal: AbortSignal): Promise<BackgroundResult> {
  const config = plan.background!.config;
  const row = {...source, timeMs:cut, ...(symbol === source.symbol ? {} :
    {symbol, binanceSymbol:undefined, underlying:undefined, market:undefined})};
  const stream = streamFor(row, config, load);
  const run = async () => {
    check(signal);
    const cached = stream.results.get(cut);
    if (cached) return cached;
    const previous = stream.cut;
    const start = Math.max(0, cut - backgroundWarmBars(config.params) * STEP,
      load.turingInitialization && symbol === source.symbol ? Math.ceil(load.turingInitialization.startMs / STEP) * STEP : 0);
    const resume = stream.engine && previous != null && previous >= start && previous < cut;
    const from = resume ? previous! : start;
    if (from >= cut) throw new FishError('背景调查尚无已收盘的 5 分钟线', 'history');
    const bars = await loadHistory(row, from, cut, plan, load, signal, !resume);
    const engine = resume ? stream.engine! : new BackgroundRiskEngine(config.params);
    // Materialize historical outcomes exactly once. Yield during cold startup, including in
    // background browser tabs, rather than occupying the realtime signal event loop.
    try {
      let slice = performance.now();
      for (let i = 0; i < bars.length - 1; i++) {
        engine.warm(bars[i]);
        if ((i & 15) === 15 && performance.now() - slice > 6) {
          await fishDelay(0, signal);
          slice = performance.now();
        }
      }
      check(signal);
      const result = engine.update(bars.at(-1)!, {asOf:cut, stopAtr:config.stopAtr});
      if (previous === undefined || cut > previous) {
        stream.engine = engine;
        stream.cut = cut;
      }
      stream.results.set(cut, result);
      if (stream.results.size > MAX_RESULTS) stream.results.delete(stream.results.keys().next().value!);
      return result;
    } catch (cause) {
      // Never resume a partially advanced engine after cancellation.
      if (resume) { stream.engine = undefined; stream.cut = undefined; }
      throw cause;
    }
  };
  const work = stream.chain ? stream.chain.then(run) : run();
  stream.chain = work.then(() => {}, () => {});
  return work;
}

const pooled = new Set(['bg_decision','bg_inspector_risk_scalar','bg_mae_safety','bg_evt_wick_var_post',
  'bg_analog_mae_aci_post','bg_analog_breach_prob_post','bg_analog_whipsaw_prob_post','bg_evt_safety_ratio']);

async function resolveBackground(source: TradeSignal, cut: number, plan: FishProgram,
  load: FishReconstructionLoader, signal: AbortSignal, hardReject?: boolean) {
  check(signal);
  if (!Number.isSafeInteger(cut) || cut <= 0 || cut % STEP || plan.step !== STEP)
    throw new FishError('背景调查须对齐已收盘的 5 分钟线', 'readings');
  const {config, metric} = plan.background!;
  const symbol = symbolFor(source, config.symbol);
  const result = await readSymbol(source, symbol, cut, plan, load, signal);
  if (!pooled.has(metric)) return result;
  const peers = [...new Set(config.peers.map(s => symbolFor(source,s)))].filter(s => s !== symbol);
  const samples: BackgroundResult[] = [];
  for (const peer of peers) {
    try { samples.push(await readSymbol(source, peer, cut, plan, load, signal)); }
    catch (cause) {
      check(signal);
      if (cause instanceof FishError && (cause.kind === 'banned' || cause.detail?.status === 429)) throw cause;
      // A missing or invalid peer is not an observation. Do not invent zeros or use a stale prior.
    }
  }
  check(signal);
  const prior = samples.length ? medianBackgroundPrior(samples) : undefined;
  return prior || hardReject ? fuseBackground(result, {asOf:cut, stopAtr:config.stopAtr,prior,hardReject}, config.params) : result;
}

export async function readBackgroundAt(source: TradeSignal, config: BackgroundConfig, cut: number,
  load: FishReconstructionLoader, signal: AbortSignal, hardReject?: boolean) {
  return resolveBackground(source, cut, backgroundTransport(config,'bg_decision'), load, signal, hardReject);
}

export async function readBackgroundMetric(source: TradeSignal, plan: FishProgram, cut: number,
  load: FishReconstructionLoader, signal: AbortSignal) {
  const {config, metric} = plan.background!;
  const result = await resolveBackground(source, cut, plan, load, signal);
  const background: BackgroundEvidence = {
    symbol:symbolFor(source,config.symbol), asOf:cut, decision:result.decision, reason_codes:[...result.reason_codes],
  };
  const value = backgroundMetricValue(result, metric);
  if (value === null) return {initializing:true as const, background};
  return {value, at:cut, barOpenTime:cut-STEP, background};
}
