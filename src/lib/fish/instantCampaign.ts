import { A45_FULL_VERSION } from './captureFlowSettings';
import {campaignPeak} from './instantA45';
import {prepareFixedPaperMirror,preparePaperMirror} from './paperRecoveryPolicy';
import {nativeMirrorTakeProfitRule} from './usdtLiveCompatibility';
import {binanceSymbolFilters} from '../marketLotSize';
import {ati6hTickSize} from '../ati6hMarketData';
import { campaignStatusFromRealizedPnl } from '@/lib/campaignRealizedPnl';
import { formatUTC8 } from '@/lib/timeFormat';
import type { TradeCampaign, TradeJournal, CampaignEvent } from '@/types/journal';
import type { Position, TradeRecord } from '@/types/trading';
import type { TradeSignal } from '@/lib/signalLibrary';
import { compileFishProgram, shortFishHash } from './algorithm';
import { fishCaughtBy } from './records';
import { qualitySignalTime } from './qualityAdmissionTime';
import { SCREENED_CDA_STEP, SCREENED_PRICE_EXIT_RULE, SCREENED_MIRROR, SCREENED_STOP_PCT, screenedSellReason, validScreenedSale, type ScreenedCdaTrigger } from './screenedCda';
import { mirrorPnlBreakdown } from './qualityMirror';
import { withQualityMirrorLegs } from './qualityMirrorLegs';
import { validateFishBars } from './shared';
import type { ResearchInterval } from '@/lib/deepRsa/marketData';
import type { FishReconstructionLoader } from './reconstruction';
import type { CampaignDetectorSummary, QualityCampaignData } from './qualityCampaignProjection';
import { isAutomaticPreEntryRound, type PreEntryRecord, type PreEntryRound } from './preEntryMonitor';

import { instantCampaignMetadata, type InstantCampaignMetadata } from './instantCampaignMetadata';
import { INSTANT_TEMPLATE_MONITOR, type InstantMonitorSettings } from './instantMonitorSettings';
import { instantMonitorSize, INSTANT_POSITION } from './instantMonitorExecution';
import { qualityDrawdownPct, type QualityResult, type QualitySample } from './quality';
import { buildQualityCampaignData } from './qualityCampaignProjection';
import { additionPosition, qualityAdditionFills } from './qualityAddition';
import type { QualityMirrorFill } from './qualityMirror';
import { hasQualityCampaign } from './qualityCampaignArchive';
import { INSTANT_MANUAL_EXECUTION, type InstantManualExecution } from './instantManualExecution';
import { projectInstantManualFills, valueInstantManualFills } from './instantManualCampaign';
import { applyInstantCosts, instantCostFills, instantCosts, validInstantCostModel, validInstantFundingRecord, type InstantCostModel, type InstantFundingRecord } from './instantCosts';
import { cachedInstantFunding } from './instantFunding';

export { INSTANT_POSITION };
const LEGACY_POSITION = { marginUsdt: 100, leverage: 5 } as const;
const MINUTE = 60_000;
const PRICE_WINDOW_MINUTES = 720;
const SELL_RULE = 'CDA 原始值首次 < -10';
const FIRST_SELL_RULE = 'CDA 原始值低于 −10 或 DBL-5 防守线断裂，也可手动卖出';
const PRICE_VERSION = 'screened-cda-campaign-v1';

export interface InstantPositionInput {
  paperAdmission?:import('./paperRecoveryPolicy').PaperAdmissionEvidence;
  instantSeatVersion?: 1;
  id: string;
  recordId: string;
  source: Pick<TradeSignal, 'id' | 'symbol' | 'timeMs' | 'market' | 'exchange' | 'underlying' | 'binanceSymbol'>;
  buyAt: number;
  planLabel?: string;
  monitor?: InstantMonitorSettings;
  instantPosition?: PreEntryRound['instantPosition'];
  metadata?: InstantCampaignMetadata;
  detectors: string[];
}

export type InstantCampaignInput = InstantPositionInput & { sell: ScreenedCdaTrigger; opened?: InstantPositionFill; monitorResult?: QualityResult };
/** costs：开仓时冻结的手续费口径（instant-cost-v1 起）；没有它的旧仓位按毛盈亏口径。 */
export type InstantPositionFill = InstantPositionInput & { paperMirrorOrder?:import('./paperRecoveryPolicy').PaperMirrorOrder; entryPrice: number; marginUsdt: number; leverage: number; costs?: InstantCostModel };

interface InstantCampaignExecution extends InstantCampaignInput {
  entryPrice: number;
  exitPrice: number;
  peakPct: number;
  drawdown: number | null;
  staticDrawdown: number | null;
  recordedAt: number;
  /** 平仓时冻结的资金费结算记录（仅 instant-cost-v1 仓位）。 */
  funding?: InstantFundingRecord;
  a45Peak?: number;
}

type SizedInstantCampaignSnapshot = InstantCampaignExecution & { version: 2; marginUsdt: number; leverage: number };
// v1 has implicit sizing; v2 freezes sizing alongside the fill prices.
export type InstantCampaignSnapshot = (InstantCampaignExecution & { version: 1 }) | SizedInstantCampaignSnapshot;

export function instantPositionInput(record: PreEntryRecord, round: PreEntryRound, book: 'paper'|'live' = 'paper'): InstantPositionInput | undefined {
  if (book==='live' && (record.sample.source.a45 || round.instantPosition?.marginDecision?.a45)) return;
  if (record.liveOnlyMatchedAt && book === 'paper') return;
  if(book==='paper'&&record.paperParentId&&round.instantMonitor?.plan.paperGap?.equityThree&&record.paperAdmission?.equityOrder)
    round={...round,instantPosition:record.paperAdmission.equityOrder};
  const buyAt = record.matchedAt;
  if (record.roundId !== round.id || record.status !== 'matched' || !isAutomaticPreEntryRound(round) || round.state !== 'complete' || !Number.isSafeInteger(buyAt)
    || buyAt! <= 0) return;
  const { id, symbol, market, exchange, underlying, binanceSymbol } = record.sample.source;
  return {
    ...(round.instantSeatVersion ? {instantSeatVersion:round.instantSeatVersion} : {}),
    ...(book==='paper' && record.paperParentId ? {paperAdmission:record.paperAdmission} : {}),
    id: 'fish-instant-' + shortFishHash(record.id), recordId: record.id, buyAt: buyAt!,
    source: { id, symbol, market, exchange, underlying, binanceSymbol, timeMs: qualitySignalTime(record.sample.source) },
    planLabel: round.plans?.find(plan => plan.id === record.planId)?.label,
    ...(round.instantPosition ? { instantPosition: round.instantPosition } : {}),
    ...(round.instantMonitor ? { monitor: round.instantMonitor } : {}),
    detectors: record.sample.source.fish ? fishCaughtBy(record.sample.source) : [],
    metadata: instantCampaignMetadata(record, round),
  };
}

export function instantCampaignInput(record: PreEntryRecord, round: PreEntryRound, sell: ScreenedCdaTrigger, monitorResult?: QualityResult): InstantCampaignInput | undefined {
  const input = instantPositionInput(record, round);
  if (!input || !validScreenedSale(sell)) return;
  if (input.monitor && validInstantMonitorClose({ ...input, sell, monitorResult })) {
    return { ...input, sell, monitorResult, metadata: input.instantPosition?.paperEquity ? input.metadata : instantCampaignMetadata(record, round) };
  }
  if (!input.monitor && sell.evidence?.version !== INSTANT_TEMPLATE_MONITOR && sell.at > input.buyAt) return { ...input, sell, metadata: instantCampaignMetadata(record, round) };
}

export function validInstantMonitorClose(input: InstantCampaignInput) {
  const result = input.monitorResult;
  if (input.sell.evidence?.version === INSTANT_MANUAL_EXECUTION) {
    return input.monitor?.version === INSTANT_TEMPLATE_MONITOR && validScreenedSale(input.sell)
      && input.sell.manual!.startedAt >= input.buyAt && input.sell.at > input.buyAt
      && (!result || result.status === 'open' && hasQualityCampaign(result)
        && result.entryTime === Math.floor(input.buyAt / MINUTE) * MINUTE
        && (result.endTime ?? result.entryTime) <= input.sell.manual!.fills[0].at);
  }
  return input.monitor?.version === INSTANT_TEMPLATE_MONITOR && !!input.monitor.plan?.frozenVersions?.length
    && Number.isSafeInteger(input.buyAt) && input.buyAt > 0
    && !!result && result.status === 'closed' && hasQualityCampaign(result)
    && result.entryTime === Math.floor(input.buyAt / MINUTE) * MINUTE
    && input.sell.evidence?.version === INSTANT_TEMPLATE_MONITOR
    && result.endTime === input.sell.at && result.endPrice === input.sell.closePrice;
}

export const instantPricePlan = (interval: ResearchInterval) => compileFishProgram({
  id: 'instant-campaign-price', short: '价格', name: '价格', definition: '', formula: 'C', scale: 1, unit: '', positive: '1', control: '0', interval,
}, { statistic: '结果', direction: '>', threshold: 0, constraints: [] });

export async function freezeInstantPosition(input: InstantPositionInput, load: FishReconstructionLoader, signal: AbortSignal,
  readOpen?: (source: InstantPositionInput['source'], minute: number, signal: AbortSignal) => Promise<number>, now = Date.now()): Promise<InstantPositionFill> {
  const from = Math.floor(input.buyAt / MINUTE) * MINUTE, end = from + MINUTE;
  let entryPrice: number;
  // 这一分钟还没收盘：直接读它的开盘价开仓（价格口径不变，只是不再等收盘）。
  if(input.paperAdmission?.trade){
    const t=input.paperAdmission.trade;
    if(t.at!==input.buyAt || t.at<input.paperAdmission.confirmedAt || t.symbol!==((input.source.exchange??'binance')==='binance'?(input.source.binanceSymbol??input.source.symbol):input.source.symbol))throw Error('模拟首仓成交身份不一致');
    entryPrice=t.price;
  } else if (readOpen && now < end) entryPrice = await readOpen(input.source, from, signal);
  else {
    const source: TradeSignal = { ...input.source, timeMs: end, timeLabel: '', fallbackZone: '' };
    const bars = await load(source, from, end, instantPricePlan('1m'), signal);
    validateFishBars(bars, end, 1, MINUTE);
    entryPrice = bars[0].open;
  }
  if (!(entryPrice > 0 && Number.isFinite(entryPrice))) throw Error('消化吸收缺少有效买入价');
  if(input.paperAdmission && input.monitor?.plan.paperGap?.equityThree && !input.instantPosition?.paperEquity)
    throw Error('模拟首仓缺少总权益凭证');
  const opened={...input,...instantMonitorSize(input.monitor,input.instantPosition),entryPrice};
  if(input.paperAdmission?.version==='paper-recovery-v3' && (input.source.exchange??'binance')==='binance'){
    const rule=nativeMirrorTakeProfitRule(input.monitor?.plan), symbol=input.source.binanceSymbol??input.source.symbol;
    if(rule?.liveSizing){
      const order=prepareFixedPaperMirror({id:input.id+':tp',symbol,effectiveAt:Date.now(),entry:entryPrice,
        initial:instantOpeningNotional(opened)/entryPrice,gainPct:rule.gainPct,sellPct:rule.sellPct});
      if(order)return {...opened,paperMirrorOrder:order};
    } else if(rule){
      // Preserve the original simulated order for templates without the live-fee flag.
      const market=binanceSymbolFilters('usdm',symbol)?.market;
      const tick=market && await ati6hTickSize(symbol,undefined,signal).catch(()=>null);
      if(market && tick){
        const order=preparePaperMirror({id:input.id+':tp',symbol,effectiveAt:Date.now(),entry:entryPrice,
          initial:instantOpeningNotional(opened)/entryPrice,gainPct:rule.gainPct,sellPct:rule.sellPct,
          priceTick:tick,quantityStep:market.stepSize,min:market.minQty,max:market.maxQty});
        if(order)return {...opened,paperMirrorOrder:order};
      }
    }
  }
  return opened;
}

export async function readInstantMark(input: Pick<InstantPositionInput, 'source' | 'buyAt'>, now: number, load: FishReconstructionLoader, signal: AbortSignal) {
  const end = Math.floor(now / MINUTE) * MINUTE;
  if (end <= input.buyAt) throw Error('等待买入后首根 1 分钟 K 线收盘');
  const source: TradeSignal = { ...input.source, timeMs: end, timeLabel: '', fallbackZone: '' };
  const bars = await load(source, end - MINUTE, end, instantPricePlan('1m'), signal);
  validateFishBars(bars, end, 1, MINUTE);
  const price = bars[0].close;
  if (!(price > 0 && Number.isFinite(price))) throw Error('缺少有效行情');
  return { at: end, price };
}

/** Use the same venue as the screened signal. The sale is priced at the confirming close. */
export async function freezeInstantCampaign(input: InstantCampaignInput, load: FishReconstructionLoader, signal: AbortSignal): Promise<SizedInstantCampaignSnapshot> {
  const { buyAt, sell } = input;
  if (sell.evidence?.version === INSTANT_MANUAL_EXECUTION && (!validScreenedSale(sell) || sell.manual!.startedAt < buyAt || sell.at <= buyAt
    || input.monitor && !validInstantMonitorClose(input))) throw Error('消化吸收缺少手动成交快照');
  if (input.monitor && !sell.manual) {
    if (!validScreenedSale(input.sell) || !validInstantMonitorClose(input)) throw Error('消化吸收缺少持仓监测成交快照');
    const result = input.monitorResult!;
    return { ...input, version: 2, ...instantMonitorSize(input.monitor, input.instantPosition), entryPrice: result.entryPrice!, exitPrice: result.endPrice!,
      peakPct: result.peakPct ?? 0, drawdown: qualityDrawdownPct(result, 'dynamic'),
      staticDrawdown: qualityDrawdownPct(result, 'static'), recordedAt: Date.now() };
  }
  const from = Math.floor(buyAt / MINUTE) * MINUTE;
  const manualPriceAt = sell.manual?.fills.at(-1)?.priceAt;
  const cut = manualPriceAt != null ? Math.floor(manualPriceAt / MINUTE) * MINUTE
    : sell.evidence?.stop?.barOpenAt ?? (sell.evidence?.reason === 'manual' ? sell.evidence.priceAt! : Math.floor(sell.at / MINUTE) * MINUTE);
  const source: TradeSignal = { ...input.source, timeMs: cut, timeLabel: '', fallbackZone: '' };
  const plan = instantPricePlan('1m');
  const read = async (start: number, end: number) => {
    const bars = await load(source, start, end, plan, signal);
    validateFishBars(bars, end, (end - start) / MINUTE, MINUTE);
    if (bars.some(bar => !(bar.high > 0 && bar.low > 0 && Number.isFinite(bar.high) && Number.isFinite(bar.low)))) throw Error('消化吸收分钟行情价格无效');
    return bars;
  };
  const first = cut > from ? await read(from, Math.min(cut, from + PRICE_WINDOW_MINUTES * MINUTE)) : [];
  const entryPrice = input.monitorResult?.entryPrice ?? sell.manual?.entryPrice ?? input.opened?.entryPrice ?? first[0]?.open ??
    (await freezeInstantPosition(input, load, signal)).entryPrice;
  if (!(entryPrice > 0 && Number.isFinite(entryPrice))) throw Error('消化吸收缺少有效买入价');
  let lowest = entryPrice, dynamic = 0, peakPrice = entryPrice;

  const capture = (bars: typeof first) => {
    for (const bar of bars) {
      lowest = Math.min(lowest, bar.low);
      // Only a previous candle's high can precede this candle's low.
      dynamic = Math.max(dynamic, 100 * (1 - bar.low / peakPrice));
      peakPrice = Math.max(peakPrice, bar.high);
    }
  };
  capture(first);
  const batchSize = PRICE_WINDOW_MINUTES * MINUTE;
  for (let next = from + batchSize; next < cut; next += batchSize) {
    capture(await read(next, Math.min(cut, next + batchSize)));
  }
  if (sell.evidence?.stop) peakPrice = Math.max(peakPrice, sell.evidence.stop.openPrice);
  let exitPrice = sell.closePrice;
  if (exitPrice == null) {
    const bars = await load(source, sell.at - SCREENED_CDA_STEP, sell.at, instantPricePlan('5m'), signal);
    validateFishBars(bars, sell.at, 1, SCREENED_CDA_STEP);
    exitPrice = bars[0].close;
  }
  if (!(exitPrice > 0 && Number.isFinite(exitPrice))) throw Error('消化吸收缺少有效 CDA 卖出价');
  const sizing = input.opened ?? instantMonitorSize(input.monitor, input.instantPosition);
  // Keep the simulation's observed execution prices even when a quote, and
  // not the minute's close, was used for a manual fill.
  for (const fill of sell.manual?.fills ?? []) {
    lowest = Math.min(lowest, fill.price);
    peakPrice = Math.max(peakPrice, fill.price);
  }
  return {
    ...input, version: 2, marginUsdt: sizing.marginUsdt, leverage: sizing.leverage, entryPrice, exitPrice,
    peakPct: 100 * (Math.max(peakPrice, exitPrice) / entryPrice - 1),
    drawdown: Math.max(dynamic, 100 * (1 - exitPrice / peakPrice)),
    staticDrawdown: 100 * (1 - Math.min(lowest, exitPrice) / entryPrice),
    recordedAt: Date.now(),
  };
}

export function instantOpeningNotional(position: InstantPositionFill) {
  return position.instantPosition ? position.marginUsdt * position.leverage
    : position.monitor?.plan.positionManagement?.notional ?? position.marginUsdt * position.leverage;
}

export function instantPositionValuation(position: InstantPositionFill, monitor?: QualityResult, legacyMirror?: QualityMirrorFill, mark?: number, manual?: InstantManualExecution) {
  const entryPrice = monitor?.entryPrice ?? position.entryPrice;
  const notional = instantOpeningNotional(position);
  const mirror = monitor?.mirrorFill ?? legacyMirror;
  const additions = qualityAdditionFills(monitor ?? {});
  const reductions = monitor?.additionReductions ?? [];
  const entryAt = monitor?.entryTime ?? position.buyAt;
  const base = additionPosition(notional, entryPrice, mark ?? entryPrice, false, additions, mirror, reductions, entryAt);
  const held = valueInstantManualFills(base, mark ?? entryPrice, manual?.fills);
  const margin = held.remainingCost / position.leverage;
  const pnl = mark == null ? null : held.remainingPnl;
  const roe = pnl != null && margin > 0 ? pnl / margin * 100 : null;
  return { ...held, entryPrice, mirror, additions, reductions, margin, pnl, roe };
}

export function instantPositionDisplay(position: InstantPositionInput & { leverage: number }, held: Pick<ReturnType<typeof instantPositionValuation>, 'averageEntryPrice' | 'remainingQuantity' | 'margin'>): Position {
  return {
    id: position.id, side: 'LONG', entryPrice: held.averageEntryPrice, quantity: held.remainingQuantity,
    leverage: position.leverage, marginMode: 'isolated', settlementMode: 'usdt', settlementAsset: 'USDT',
    margin: held.margin, isolatedMargin: held.margin, openTime: position.buyAt,
  };
}

/** Compare an actual wall-clock reading with the simulated fill without changing either clock. */
export function formatInstantCampaignDelay(closedAt: string | null, at: number, label: string) {
  const elapsed = closedAt ? at - Date.parse(closedAt) : NaN;
  if (!Number.isFinite(elapsed) || elapsed < 0) return '时间差不可用';
  const seconds = Math.round(elapsed / 1000);
  return label + (seconds >= 60 ? Math.floor(seconds / 60) + ' 分 ' + seconds % 60 : seconds) + ' 秒';
}

function withInstantCampaignTiming(data: QualityCampaignData, sale: InstantCampaignInput, archivedAt?: number) {
  const observedAt = sale.sell.observedAt ?? (sale.sell.evidence?.reason === 'manual' ? sale.sell.at : undefined);
  data.campaign.comparison!.instant!.timing = { observedAt, marketThrough: sale.monitorResult?.evaluatedAt, archivedAt };
  if (observedAt != null) {
    for (const record of data.tradeRecords) {
      if (record.closeTime === sale.sell.at) record.operationAt = observedAt;
    }
  }
  return data;
}

export function buildSettlingInstantCampaignData(owner: string, position: InstantPositionFill, sale: InstantCampaignInput): QualityCampaignData | undefined {
  const { sell, monitorResult } = sale;
  let data: QualityCampaignData;
  let exitPrice: number | undefined;
  if (sell.manual && validScreenedSale(sell)) {
    data = buildGrossOpenInstantCampaignData(owner, position, monitorResult, sell.mirror, sell.at, sell.manual);
    data.campaign.comparison!.instant!.sellEvidence = sell.evidence;
  } else if (position.monitor && monitorResult && validInstantMonitorClose(sale)) {
    exitPrice = monitorResult.endPrice;
    data = buildTemplateInstantCampaignData(owner, position, monitorResult, { sell, recordedAt: monitorResult.evaluatedAt,
      drawdown: qualityDrawdownPct(monitorResult, 'dynamic'), staticDrawdown: qualityDrawdownPct(monitorResult, 'static') });
  } else if (!position.monitor && validScreenedSale(sell) && sell.closePrice != null && sell.at > position.buyAt) {
    exitPrice = sell.closePrice;
    data = buildDefaultInstantCampaignData(owner, position, { sell, exitPrice: sell.closePrice, mirror: sell.mirror,
      recordedAt: sell.at, valuedAt: sell.at, peakPct: null, drawdown: null, staticDrawdown: null });
  } else return;
  data.campaign.comparison!.instant!.settlementPending = true;
  const model = instantCostModelOf(position);
  if (model) data = withInstantCosts(data, position, model, { monitor: monitorResult, mirror: sell.mirror, manual: sell.manual,
    exit: !sell.manual && exitPrice ? { at: sell.at, price: exitPrice } : undefined,
    funding: cachedInstantFunding(position.source, position.buyAt, sell.at), through: sell.at });
  return withInstantCampaignTiming(data, sale);
}

/** 未平仓战役（含手续费与资金费估算）。资金费取本机缓存的币安结算记录，没有缓存时标为待读取。 */
export function buildOpenInstantCampaignData(owner: string, position: InstantPositionFill, monitor?: QualityResult, mirror?: QualityMirrorFill, through?: number, manual?: InstantManualExecution): QualityCampaignData {
  const data = buildGrossOpenInstantCampaignData(owner, position, monitor, mirror, through, manual);
  const model = instantCostModelOf(position);
  if (!model) return data;
  const valuation = instantPositionValuation(position, monitor, mirror);
  const valuedAt = openValuedAt(position, monitor, valuation.mirror, through, manual);
  return withInstantCosts(data, position, model, { monitor, mirror: valuation.mirror, manual,
    funding: cachedInstantFunding(position.source, position.buyAt, valuedAt), through: valuedAt });
}

const openValuedAt = (position: InstantPositionFill, monitor?: QualityResult, mirror?: QualityMirrorFill, through?: number, manual?: InstantManualExecution) =>
  Math.max(position.buyAt, monitor?.endTime ?? 0, through ?? 0, mirror?.at ?? 0, manual?.fills.at(-1)?.at ?? 0);

function buildGrossOpenInstantCampaignData(owner: string, position: InstantPositionFill, monitor?: QualityResult, mirror?: QualityMirrorFill, through?: number, manual?: InstantManualExecution): QualityCampaignData {
  const { recordId, buyAt } = position;
  const valuation = instantPositionValuation(position, monitor, mirror);
  const valuedAt = openValuedAt(position, monitor, valuation.mirror, through, manual);
  const result: QualityResult = {
    key: recordId, sampleId: recordId, groupId: position.monitor?.plan.id ?? PRICE_VERSION, evaluatedAt: valuedAt,
    ...monitor,
    status: 'open', entryTime: monitor?.entryTime ?? (position.monitor ? Math.floor(buyAt / MINUTE) * MINUTE : buyAt),
    entryPrice: valuation.entryPrice, endTime: valuedAt, endPrice: monitor?.endPrice ?? valuation.entryPrice,
    mirrorFill: valuation.mirror, realizedPnl: valuation.realizedPnl, mirrorRealizedPnl: valuation.mirrorPnl,
    pnl: undefined, returnPct: undefined, remainingPnl: undefined,
  };
  const data = position.monitor
    ? buildTemplateInstantCampaignData(owner, position, result, { recordedAt: buyAt,
      drawdown: qualityDrawdownPct(monitor, 'dynamic'), staticDrawdown: qualityDrawdownPct(monitor, 'static') })
    : buildDefaultInstantCampaignData(owner, position, { recordedAt: buyAt, valuedAt, mirror: valuation.mirror,
      peakPct: null, drawdown: null, staticDrawdown: null });
  if (manual) return projectInstantManualFills(data, manual, valuation, valuedAt, buyAt);
  data.campaign.comparison!.instant!.openPosition = {
    buyAt, quantity: valuation.remainingQuantity, cost: valuation.remainingCost, realizedPnl: valuation.realizedPnl,
  };
  return data;
}

export function sizedInstantPosition(position: InstantPositionFill | InstantCampaignSnapshot): InstantPositionFill {
  return 'marginUsdt' in position ? position : { ...position, ...LEGACY_POSITION };
}

/** 开仓冻结的成本口径：新仓位写在 opened 上，结算快照也可能带在顶层。 */
export function instantCostModelOf(position: { costs?: unknown; opened?: { costs?: unknown } }): InstantCostModel | undefined {
  const model = position.costs ?? position.opened?.costs;
  return validInstantCostModel(model) ? model : undefined;
}

/** 按 instant-cost-v1 扣除手续费与资金费；没有冻结口径的旧仓位原样返回。 */
function withInstantCosts(data: QualityCampaignData, position: InstantPositionFill, model: InstantCostModel | undefined, args: {
  monitor?: QualityResult; mirror?: QualityMirrorFill; manual?: InstantManualExecution; exit?: { at: number; price: number };
  funding?: InstantFundingRecord; through: number;
}): QualityCampaignData {
  if (!model) return data;
  const entryPrice = args.monitor?.entryPrice ?? position.entryPrice;
  const entryAt = args.monitor?.entryTime ?? position.buyAt;
  const notional = data.campaign.initial_main_size_usdt ?? instantOpeningNotional(position);
  const fills = instantCostFills({ notional, entryPrice, entryAt, monitor: args.monitor, mirror: args.mirror, manual: args.manual, exit: args.exit });
  const costs = instantCosts(model, fills, args.funding, args.through);
  return applyInstantCosts(data, costs, (total, closedAt) => campaignStatusFromRealizedPnl({ settled: true, total }, closedAt));
}

export async function recordA45Peak(owner:string, frozen:InstantCampaignSnapshot,
  load:(from:number,through:number)=>Promise<readonly {openTime:number;close:number}[]>) {
  const evidence=frozen.instantPosition?.marginDecision?.a45;
  if (!evidence || evidence.version === A45_FULL_VERSION) return;
  const gross=buildGrossInstantCampaignData(owner,frozen);
  const entryAt=frozen.monitorResult?.entryTime ?? frozen.buyAt;
  const from=Math.floor(entryAt/MINUTE)*MINUTE;
  const through=Math.floor(frozen.sell.at/MINUTE)*MINUTE;
  const notional=gross.campaign.initial_main_size_usdt ?? instantOpeningNotional(sizedInstantPosition(frozen));
  const fills=instantCostFills({notional,entryAt,entryPrice:frozen.monitorResult?.entryPrice ?? frozen.entryPrice,
    monitor:frozen.monitorResult,mirror:frozen.sell.mirror,manual:frozen.sell.manual,
    exit:frozen.sell.manual ? undefined : {at:frozen.sell.at,price:frozen.exitPrice}});
  const bars=through>from ? await load(from,through) : [];
  frozen.a45Peak=campaignPeak(evidence,fills,bars,instantCostModelOf(frozen),frozen.funding,frozen.sell.at);
}

export function buildInstantCampaignData(owner: string, frozen: InstantCampaignSnapshot): QualityCampaignData {
  const model = instantCostModelOf(frozen);
  const gross = buildGrossInstantCampaignData(owner, frozen);
  if (!model) return gross;
  const position = sizedInstantPosition(frozen);
  return withInstantCosts(gross, position, model, { monitor: frozen.monitorResult, mirror: frozen.sell.mirror, manual: frozen.sell.manual,
    exit: frozen.sell.manual ? undefined : { at: frozen.sell.at, price: frozen.exitPrice },
    funding: validInstantFundingRecord(frozen.funding) ? frozen.funding : undefined, through: frozen.sell.at });
}

function buildGrossInstantCampaignData(owner: string, frozen: InstantCampaignSnapshot): QualityCampaignData {
  const position = sizedInstantPosition(frozen);
  if (frozen.sell.manual) {
    const data = buildGrossOpenInstantCampaignData(owner, position, frozen.monitorResult, frozen.sell.mirror, frozen.sell.at, frozen.sell.manual);
    const comparison = data.campaign.comparison!;
    Object.assign(comparison.instant!, { sellEvidence: frozen.sell.evidence, drawdown: frozen.drawdown, staticDrawdown: frozen.staticDrawdown });
    comparison.holdingMetrics!.peakPct = frozen.peakPct;
    data.campaign.peak_drawdown = frozen.drawdown;
    return withInstantCampaignTiming(data, frozen, frozen.recordedAt);
  }
  const data = frozen.monitor && frozen.monitorResult
    ? buildTemplateInstantCampaignData(owner, position, frozen.monitorResult, frozen)
    : buildDefaultInstantCampaignData(owner, position, { ...frozen, valuedAt: frozen.sell.at, mirror: frozen.sell.mirror });
  return withInstantCampaignTiming(data, frozen, frozen.recordedAt);
}

function instantCampaignDetectorSummary(position: InstantPositionFill): CampaignDetectorSummary {
  const hasLabel = (label: unknown): label is string => typeof label === 'string' && label.trim().length > 0;
  const savedLabels = position.detectors.filter(hasLabel);
  const labels = [...new Set(savedLabels.length
    ? savedLabels
    : (position.metadata?.fishing?.algorithms ?? []).map(algorithm => algorithm?.label).filter(hasLabel))];
  return { detectors: labels.map(label => ({ id: label, label })), category: labels.join(' + ') || undefined };
}

function buildTemplateInstantCampaignData(owner: string, position: InstantPositionFill, result: QualityResult, evidence: {
  recordedAt: number; drawdown: number | null; staticDrawdown: number | null; sell?: ScreenedCdaTrigger;
}): QualityCampaignData {
  const { id, source, buyAt, marginUsdt, leverage, recordId, metadata } = position;
  const switches = result.instantMonitorSwitches;
  const monitor = switches?.at(-1)?.to ?? position.monitor;
  const notional = position.instantPosition ? marginUsdt * leverage
    : switches?.length ? result.initialNotional! : monitor?.plan.positionManagement?.notional ?? marginUsdt * leverage;
  const sample: QualitySample = { id: recordId, source: { ...source, timeLabel: '', fallbackZone: '' },
    groups: [], enteredAt: buyAt, basis: 'signal', importedAt: buyAt };
  const data = buildQualityCampaignData(owner, { sample, plan: monitor!.plan, result,
    detectors: [], observeHours: 0, firstEvaluatedAt: evidence.recordedAt }, 'sell', id, { notional, marginUsdt, leverage }, instantCampaignDetectorSummary(position));
  const comparison = data.campaign.comparison!;
  return { ...data, campaign: { ...data.campaign, campaign_code: 'IT-' + id.slice('fish-instant-'.length),
    title: source.symbol + ' · ' + monitor!.name,
    comparison: { ...comparison, section: 'instant', planLabel: monitor!.name, monitorTemplateId:monitor!.templateId,
      ...(comparison.holdingMetrics ? { holdingMetrics: { ...comparison.holdingMetrics, returnPct: result.status === 'closed' ? (result.pnl ?? 0) / marginUsdt * 100 : null } } : {}),
      instant: { source, marginUsdt, metadata,...(position.paperAdmission?{paperAdmission:position.paperAdmission,missedPaperAdditions:result.missedPaperAdditions,missedPaperDetails:result.missedPaperDetails}:{}), sellEvidence: evidence.sell?.evidence, mirrorTakeProfit: monitor!.plan.mirrorTakeProfit, mirrorFill: result.mirrorFill, switches,
        ...(result.offlineReplay ? { offlineReplay: result.offlineReplay } : {}),
        drawdown: evidence.drawdown, staticDrawdown: evidence.staticDrawdown },
    } } };
}

function buildDefaultInstantCampaignData(owner: string, position: InstantPositionFill, frozen: {
  sell?: ScreenedCdaTrigger; exitPrice?: number; recordedAt: number; valuedAt: number; mirror?: QualityMirrorFill;
  peakPct: number | null; drawdown: number | null; staticDrawdown: number | null;
}): QualityCampaignData {
  const { id, recordId: runKey, buyAt, source, entryPrice, planLabel, marginUsdt, leverage } = position;
  const { sell, recordedAt, valuedAt, mirror } = frozen;
  const { symbol } = source;
  const notional = marginUsdt * leverage;
  const exitPrice = frozen.exitPrice ?? entryPrice;
  const opened = new Date(buyAt).toISOString(), closed = sell ? new Date(sell.at).toISOString() : null, recorded = new Date(recordedAt).toISOString();
  const legId = id + '-main', recordId = id + '-close', quantity = notional / entryPrice;
  const fraction = mirror?.fraction ?? 0;
  const remaining = 1 - fraction;
  const withPriceRules = !sell || sell.evidence?.version === SCREENED_PRICE_EXIT_RULE;
  const breakdown = mirrorPnlBreakdown(notional, entryPrice, exitPrice, mirror);
  const pnl = sell ? (mirror ? breakdown.totalPnl : quantity * (exitPrice - entryPrice)) : null;
  const sellRule = withPriceRules ? FIRST_SELL_RULE + '，静态最大回撤 5% 止损，涨 2% 镜像平衡减仓 71.5%' : sell?.evidence ? FIRST_SELL_RULE : SELL_RULE;
  const reason = !sell ? null : sell.evidence ? screenedSellReason(sell) : `CDA 原始值 ${sell.value} < -10，5 分钟收盘确认`;
  const notes = [
    `筛选鱼 · 信号 ${formatUTC8(source.timeMs)} (UTC+8)`,
    ...(planLabel ? [`筛选方案 ${planLabel}`] : []),
    `模拟多单 · 保证金 ${marginUsdt} USDT · ${leverage} 倍杠杆 · 名义仓位 ${notional} USDT`,
    withPriceRules || sell?.evidence ? '买入取首次满足时点所在分钟开盘，CDA 与防守线按 5 分钟收盘价卖出，静态回撤按止损价或跳空开盘价卖出，手动卖出取最近已收盘的 1 分钟价格。盈亏沿用持仓监测模拟成交口径，费用、滑点和强平未纳入。'
      : '买入取首次满足时点所在分钟开盘，卖出取 CDA 触发收盘。盈亏沿用持仓监测模拟成交口径，费用、滑点和强平未纳入。',
  ].join('\n');
  const opening: CampaignEvent = {
    id: id + '-entry', timestamp: opened, event_type: 'main_opened', leg_role: 'main_open',
    journal_id: legId, trade_record_id: recordId, pending_order_id: null, price: entryPrice, size_usdt: notional,
    notes: '首次满足时间', recorded_at: recorded, direction: 'long', leverage: leverage, leg_sequence: 1,
    order_kind: 'main', open_time: opened, entry_price: entryPrice,
  };
  const mirrorId = id + '-mirror-close';
  const positionRef = mirror ? id + '-position' : sell ? recordId : null;
  opening.trade_record_id = positionRef;
  const partial: CampaignEvent | undefined = mirror ? {
    ...opening, id: id + '-mirror', timestamp: new Date(mirror.at).toISOString(), event_type: 'main_partial_closed',
    price: mirror.price, size_usdt: notional * fraction, trade_record_id: mirrorId, realized_pnl: breakdown.mirrorPnl,
    close_time: new Date(mirror.at).toISOString(), exit_price: mirror.price, notes: '镜像平衡减仓',
  } : undefined;
  const exit: CampaignEvent | undefined = closed ? {
    ...opening, id: id + '-exit', timestamp: closed, event_type: 'main_fully_closed',
    price: exitPrice, size_usdt: notional * remaining, trade_record_id: recordId,
    realized_pnl: mirror ? breakdown.remainingPnl : pnl ?? undefined, close_time: closed, exit_price: exitPrice, notes: reason,
  } : undefined;
  const campaign: TradeCampaign = {
    id, user_id: owner, campaign_code: 'IT-' + id.slice('fish-instant-'.length), symbol,
    direction: 'main_long', status: closed ? campaignStatusFromRealizedPnl({ settled: true, total: pnl }, closed) : 'active',
    strategy_template: 'main_only', title: `${symbol} · ${planLabel ?? 'CDA 消化吸收'}`,
    opened_at: opened, closed_at: closed, initial_main_size_usdt: notional, initial_leverage: leverage,
    final_realized_pnl: pnl, final_r_multiple: null, peak_unrealized_pnl: frozen.peakPct == null ? null : notional * frozen.peakPct / 100,
    peak_drawdown: frozen.drawdown, importance_weight: 0, notes, actual_evolution: [opening, ...(partial ? [partial] : []), ...(exit ? [exit] : [])],
    deviation_notes: {}, deleted_at: null, created_at: recorded, updated_at: recorded,
    comparison: {
      section: 'instant', runKey, sellKey: sell?.evidence?.version ?? (sell ? PRICE_VERSION : SCREENED_PRICE_EXIT_RULE), planLabel: planLabel ?? 'CDA 消化吸收',
      sellLabel: sellRule, ...instantCampaignDetectorSummary(position), valuedAt,
      holdingMetrics: { status: sell ? 'closed' : 'open', entryPrice, initialNotional: notional, totalInvested: marginUsdt, returnPct: pnl == null ? null : pnl / marginUsdt * 100, peakPct: frozen.peakPct,
        ...(mirror ? { mirrorRealizedPnl: breakdown.mirrorPnl, remainingPnl: sell ? breakdown.remainingPnl : undefined } : {}) },
      instant: { source, metadata: position.metadata, cdaValue: sell?.value, sellEvidence: sell?.evidence, marginUsdt,
        ...(withPriceRules ? { initialStaticStopPct: SCREENED_STOP_PCT, mirrorTakeProfit: SCREENED_MIRROR, mirrorFill: mirror } : {}),
        drawdown: frozen.drawdown, staticDrawdown: frozen.staticDrawdown },
    },
  };
  const leg: TradeJournal = {
    id: legId, user_id: owner, trade_record_id: positionRef, campaign_id: id, leg_role: 'main_open', leg_sequence: 1,
    source: 'retroactive_from_record', symbol, direction: 'long', leverage: leverage, position_mode: 'isolated', order_kind: 'main',
    pre_simulated_time: opened, pre_real_time: opened, pre_entry_price: entryPrice, pre_planned_stop_loss: withPriceRules ? entryPrice * (1 - SCREENED_STOP_PCT / 100) : null, pre_planned_take_profit: null,
    pre_entry_reason: notes, pre_falsification_signal: sellRule, pre_mental_state: 3, pre_mental_trigger: null,
    pre_risk_awareness: null, pre_risk_management: null, pre_checklist_items: null, pre_checklist_passed: null,
    pre_position_size: notional, pre_account_equity_usdt: marginUsdt, pre_max_loss_usdt: withPriceRules ? notional * SCREENED_STOP_PCT / 100 : null,
    pre_settlement_mode: 'usdt', pre_settlement_asset: 'USDT',
    post_outcome: pnl == null ? null : pnl > 0 ? 'win' : pnl < 0 ? 'loss' : 'breakeven', post_realized_pnl: pnl, post_r_multiple: null,
    post_reflection: null, post_correct_action: null, post_reviewed_at: null, reason_was_rewritten: false,
    post_simulated_close_time: closed, post_real_close_time: closed, post_exit_price_snapshot: sell ? exitPrice : null,
    created_at: recorded, updated_at: recorded,
  };
  const trade: TradeRecord | undefined = sell && pnl != null ? {
    id: recordId, symbol, side: 'LONG', type: 'MARKET', action: 'CLOSE', entryPrice, exitPrice,
    quantity: quantity * remaining, ...(mirror ? { positionId: positionRef } : {}), leverage, settlementMode: 'usdt', settlementAsset: 'USDT',
    pnl: mirror ? breakdown.remainingPnl : pnl, fee: 0, openFeeUsd: 0, openFeeRate: 0, closeFeeRate: 0, slippage: 0,
    openTime: buyAt, closeTime: sell.at, openedRealAt: buyAt, closedRealAt: sell.at, operationAt: recordedAt, exit_reason_text: reason ?? undefined,
    entry_method: 'order', exit_method: sell.manual ? 'manual' : 'sl',
  } : undefined;
  const mirrorRecord: TradeRecord | undefined = mirror ? {
    id: mirrorId, symbol, side: 'LONG', type: 'LIMIT', action: 'CLOSE', entryPrice, positionId: positionRef ?? undefined,
    leverage, settlementMode: 'usdt', settlementAsset: 'USDT', fee: 0, openFeeUsd: 0, openFeeRate: 0, closeFeeRate: 0, slippage: 0,
    openTime: buyAt, openedRealAt: buyAt, operationAt: recordedAt, quantity: quantity * fraction, exitPrice: mirror.price,
    closeTime: mirror.at, closedRealAt: mirror.at, pnl: breakdown.mirrorPnl, exit_reason_text: '镜像止盈',
    entry_method: 'order', exit_method: 'tp1',
  } : undefined;
  return withQualityMirrorLegs({
    campaign, legs: [leg], tradeRecords: [...(mirrorRecord ? [mirrorRecord] : []), ...(trade ? [trade] : [])], pendingOrders: [], reverseHedgeOrders: [], foreignLiveOrders: [], unfilledOrderIds: [],
    legExitPriceCorrections: {},
    timelineDiagnostics: { mode: 'exact', timelineIds: [], anchorTimelineIds: [], unstampedAnchors: 0, missingAnchorNodes: [], verdicts: {}, disagreements: [] },
  });
}
