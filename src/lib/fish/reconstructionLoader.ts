import {phaseReader} from './entryPhases';
import {createStrengthMarket} from './strengthMarket';
import { indicatorQuote } from '@/lib/volumeAdx';
import { attachBackgroundFunding } from './backgroundFunding';
import { intervalOf } from '@/lib/deepDig/features';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { FishDataAdapter } from './adapters';
import { EXCHANGE_NAMES, type FishExchange, type FishMarket } from './exchanges';
import type { FishReconstructionLoader } from './reconstruction';
import { fishRetentionReason } from './retention';
import { FishError, validateFishBars } from './shared';
import { fetchResearchKlines,intervalMs } from '@/lib/deepRsa/marketData';
import { readTuringCupTickSize } from '@/lib/turingCupMarketData';
import { isTuringCupSymbol, turingCupSymbol, turingCupTicker } from '@/lib/turingCupSymbol';
import { loadTuringReplayArchive, TURING_REPLAY_MINUTE_MS } from '@/lib/turingCupReplayArchive';
import { formatUTC8 } from '@/lib/timeFormat';

const loadTuringWindow: FishReconstructionLoader = async (row, from, cut, plan, signal) => {
  const archive = await loadTuringReplayArchive();
  if (signal.aborted) throw new DOMException('已取消', 'AbortError');
  const series = archive?.markets[turingCupTicker(row.symbol)];
  if (archive && series) {
    if (plan.compiled.usesBtc && !archive.markets.BTCUSDT) {
      throw new FishError('当前条件依赖 BTC，但图灵杯行情没有 BTCUSDT。请另选“无 BTC”版本；不会替换原版公式。', 'readings');
    }
    const first = series.findIndex(bar => bar !== null);
    const available = archive.anchorMs + first * TURING_REPLAY_MINUTE_MS;
    if (first >= 0 && from < available) throw new FishError(`图灵杯历史不足：此条件需要从 ${formatUTC8(from)} 开始的 K 线，现有行情始于 ${formatUTC8(available)}。原方案不能用不存在的历史预热；请补充更长行情，或在条件设置中另建“图灵杯专用版”。动态筛选仅在其自身条件历史足够时可用。`, 'history');
  }
  const interval = intervalOf(plan.def);
  const count = (cut - from) / plan.step;
  const read = (symbol: string) => fetchResearchKlines(symbol, from, cut, undefined, signal, interval, true);
  const bars = await read(row.symbol);
  try {
    validateFishBars(bars, cut, count, plan.step);
  } catch (error) {
    if (archive && series && error instanceof FishError) {
      const startSlot = Math.max(0, (from - archive.anchorMs) / TURING_REPLAY_MINUTE_MS);
      const endSlot = (cut - archive.anchorMs) / TURING_REPLAY_MINUTE_MS;
      const missing = series.indexOf(null, startSlot);
      if (missing >= 0 && missing < endSlot && series.some((minute, slot) => slot > missing && minute !== null)) {
        const at = formatUTC8(archive.anchorMs + missing * TURING_REPLAY_MINUTE_MS);
        // Preserve each engine's existing retry and lookahead behavior.
        throw new FishError(`图灵杯离线行情缺口：${row.symbol} 在 ${at} 缺少 1 分钟 K 线`, error.kind);
      }
    }
    throw error;
  }
  if (bars.some(bar => (plan.compiled.usesAmounts && !Number.isFinite(indicatorQuote(plan.strength?.source.def??plan.def,bar))) ||
      (plan.usesTaker && !Number.isFinite(bar.takerBuyQuoteVolume)))) {
    throw new FishError('图灵杯离线数据缺少本指标所需的成交额或主动买入额', 'readings');
  }
  const marketEvidence = plan.requiresMarketEvidence || plan.compiled.usesDbl5 || plan.compiled.usesSbs5m || plan.compiled.usesPrs6h || plan.compiled.usesAti6h;
  const tick = marketEvidence ? await readTuringCupTickSize(row.symbol, signal) : null;
  const btc = plan.compiled.usesBtc ? await read(turingCupSymbol('BTCUSDT')) : null;
  if (btc) validateFishBars(btc, cut, count, plan.step);
  return bars.map((bar, index) => ({
    ...bar,
    ...(marketEvidence ? {
      DBL5_tick_size: tick, SBS5M_tick_size: tick, ATI6H_tick_size: tick, PRS6H_tick_size: tick,
      ATI6H_quoteVolume: bar.quoteVolume, ATI6H_takerBuyQuoteVolume: bar.takerBuyQuoteVolume,
      PRS6H_symbol: row.symbol, PRS6H_data_source: 'turing-cup',
    } : {}),
    ...(btc ? { refClose: btc[index].close } : {}),
  }));
};

/** Per-run historical loader. It shares the scanner's adapters, candle cache and rate limits. */
export function createFishReconstructionLoader(
  adapters: ReadonlyMap<FishExchange, FishDataAdapter>,
  serverClock: (signal: AbortSignal) => Promise<number>,
): FishReconstructionLoader {
  let clock: Promise<number> | undefined;
  const lists = new Map<FishExchange, Promise<FishMarket[]>>();
  const strengthMarket=createStrengthMarket();
  let turing:FishDataAdapter|undefined;
  const fetchWindow: FishReconstructionLoader = async (row, from, cut, plan, signal) => {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    const count = (cut - from) / plan.step;
    // Reject invalid caller bounds before making even a clock or metadata request.
    if (!Number.isFinite(row.timeMs) || !Number.isFinite(from) || from < 0 ||
        !Number.isInteger(count) || count <= 0 || from % plan.step !== 0 || cut % plan.step !== 0 ||
        cut > Math.floor(row.timeMs / plan.step) * plan.step) {
      throw new FishError('复原取数必须止于信号时刻之前已收盘的 K 线', 'readings');
    }
    if (isTuringCupSymbol(row.symbol)) {
      const data=await loadTuringWindow(row,from,cut,plan,signal);
      if(!plan.strength?.ranked)return data;
      // The local competition archive is its own universe. A ticker can
      // participate only once its own history is warm at the requested close.
      const archive=await loadTuringReplayArchive();
      if(!archive)throw new FishError('缺少图灵杯同期全市场行情，无法核验排名','history');
      const asMarket=(symbol:string)=>({symbol,instrument:symbol,base:turingCupTicker(symbol).replace(/USDT$/,''),multiplier:1});
      const markets=Object.keys(archive.markets).map(t=>asMarket(turingCupSymbol(t)));
      turing??={
        exchange:'binance',btc:()=>asMarket(turingCupSymbol('BTCUSDT')),list:async()=>markets,
        strengthHistory:async()=>[{at:archive.anchorMs,markets}],
        candles:async(m,end,s,q)=>{
          const step=intervalMs(q!.interval);
          const start=end-q!.count*step;
          const raw=await fetchResearchKlines(m.symbol,start,end,undefined,s,q!.interval,true);
          if(!q?.marketEvidence)return raw;
          const tick=await readTuringCupTickSize(m.symbol,s);
          return raw.map(bar=>({...bar,DBL5_tick_size:tick,SBS5M_tick_size:tick,ATI6H_tick_size:tick,PRS6H_tick_size:tick,
            PRS6H_symbol:m.symbol,PRS6H_data_source:'turing-cup',ATI6H_quoteVolume:bar.quoteVolume,ATI6H_takerBuyQuoteVolume:bar.takerBuyQuoteVolume}));
        },
        taker:async(_m,b)=>b,
      };
      return strengthMarket(turing,asMarket(row.symbol),data,plan,signal);
    }
    // Retention is relative to a freshly sampled clock, including when all signals are historical.
    clock ??= serverClock(signal);
    const now = await clock;
    if (!Number.isFinite(now) || now <= 0) throw new FishError('币安服务器时间无效', 'failed');
    if (cut > Math.floor(now / plan.step) * plan.step) throw new FishError('该信号时刻尚未全部收盘', 'readings');
    const exchange = row.exchange ?? 'binance';
    const adapter = adapters.get(exchange);
    if (!adapter) throw new FishError(`不支持的交易所 ${exchange}`, 'history');
    const query = { interval: intervalOf(plan.def), count, beforeCutoff: true, ...(plan.background || plan.atrPctWarmup || plan.hourlyAdxWarmup ? {allowPartial:true} : {}),...((plan.requiresMarketEvidence||plan.compiled.usesDbl5||plan.compiled.usesSbs5m||plan.compiled.usesPrs6h||plan.compiled.usesAti6h)?{marketEvidence:true}:{}) };
    const retention = fishRetentionReason(exchange, cut, now, count, plan.step, plan.usesTaker, query.interval);
    if (retention) throw new FishError(`${EXCHANGE_NAMES[exchange]}：${retention}`, 'skipped');
    let market: FishMarket | undefined;
    if (exchange === 'binance' && row.market !== 'us_stock') {
      market = { symbol: row.symbol, instrument: row.symbol, base: row.symbol.replace(/USDT$/, ''), multiplier: 1 };
    } else {
      let list = lists.get(exchange);
      if (!list) { list = adapter.list(signal); lists.set(exchange, list); }
      const markets = await list;
      const code = (row.underlying || row.symbol.replace(/USDT$/, '')).toUpperCase();
      market = markets.find(m => m.symbol === row.symbol && (row.market === 'us_stock') === (m.market === 'us_stock'))
        ?? (row.market === 'us_stock' ? markets.find(m => m.market === 'us_stock' && (m.underlying || m.base).toUpperCase() === code) : undefined);
      if (!market) throw new FishError(`${EXCHANGE_NAMES[exchange]}现在没有 ${row.symbol} 这个合约`, 'history');
    }
    // Defend the evaluation boundary even against an injected/misbehaving adapter or a warm cache.
    const bounded = (bars: readonly ResearchBar[]) => bars.filter(b => b.openTime >= from && b.openTime + plan.step <= cut);
    const raw = bounded(await adapter.candles(market, cut, signal, query));
    if(plan.atrPctWarmup)return raw; // Signal ATR uses the contiguous suffix, ending at the signal.
    if (plan.hourlyAdxWarmup) {
      // 627 is the warm-up cap, not a minimum listing age. The gate checks the actual reading.
      validateFishBars(raw,cut,raw.length,plan.step);
      return raw;
    }
    if (plan.background) {
      // Newly listed assets may have fewer candles. Internal/terminal holes still fail.
      validateFishBars(raw, cut, raw.length, plan.step);
      if (exchange !== 'binance' || row.market === 'us_stock' || !adapter.backgroundFunding ||
          raw.every(b => Number.isFinite(b.fundingRate) || Number.isFinite(b.openInterest))) return raw;
      try {
        const events = await adapter.backgroundFunding(market.instrument, from, cut, signal);
        return attachBackgroundFunding(raw, events);
      } catch (error) {
        if (signal.aborted || error instanceof FishError && (error.kind === 'banned' || error.detail?.status === 429)) throw error;
        return raw;
      }
    }
    validateFishBars(raw, cut, count, plan.step);
    const bars = plan.usesTaker ? bounded(await adapter.taker(market, raw, signal, query)) : raw;
    validateFishBars(bars, cut, count, plan.step);
    if (bars.some(b => plan.compiled.usesAmounts && (!Number.isFinite(indicatorQuote(plan.strength?.source.def??plan.def,b)) ||
        (plan.usesTaker && !Number.isFinite(b.takerBuyQuoteVolume))))) throw new FishError('成交额读数不全', 'readings');
    const complete=(data:ResearchBar[])=>plan.strength?.ranked?strengthMarket(adapter,market!,data,plan,signal):data;
    if (!plan.compiled.usesBtc) return complete(bars);
    const btcMarket = exchange === 'binance'
      ? { symbol: 'BTCUSDT', instrument: 'BTCUSDT', base: 'BTC', multiplier: 1 }
      : adapter.btc();
    const btc = bounded(await adapter.candles(btcMarket, cut, signal, query));
    validateFishBars(btc, cut, count, plan.step);
    if (btc.some(b => !(b.close > 0) || !Number.isFinite(b.close))) throw new FishError('BTC参考收盘价无效', 'readings');
    const closes = new Map(btc.map(b => [b.openTime, b.close]));
    return complete(bars.map(b => ({ ...b, refClose: closes.get(b.openTime)! })));
  };
  // As in fishing, a banned venue stops issuing requests for this run. Other venues still work.
  const banned = new Map<FishExchange, FishError>();
  return async (...args) => {
    const [row, , , , signal] = args, exchange = row.exchange ?? 'binance';
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    const blocked = isTuringCupSymbol(row.symbol) ? undefined : banned.get(exchange);
    if (blocked) throw blocked;
    try {
      const bars=await fetchWindow(...args),plan=args[3];
      if(!plan.phase)return bars;
      // Capture account data before the candles are passed to a worker.
      const read=phaseReader(row,plan.def.id,plan.statisticName);
      return bars.map(b=>({...b,phaseValue:read(b.openTime+plan.step)}));
    }
    catch (error) {
      if (error instanceof FishError && error.kind === 'banned') banned.set(exchange, error);
      throw error;
    }
  };
}
