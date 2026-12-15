/**
 * 消化吸收模拟盘的交易成本：手续费 + 资金费。
 *
 * 【用户要求】2026-12-07 即时交易模拟盘要计入交易费用，并参照币安的资金费率设置；
 * 选择「全面改为净盈亏」：新版之后开出的模拟仓，战役盈亏、盈亏比、统计都按扣费后的净值算。
 *
 * 版本与兼容（AGENTS.md「算法版本保护」）：
 * - 只有开仓时冻结了成本口径（position.costs.version === INSTANT_COST_MODEL）的模拟仓才扣费；
 *   旧仓位没有这个字段，永远按原来的毛盈亏口径，不会被改写。
 * - 费率在开仓那一刻冻结进仓位，之后改费率只影响新开的仓。
 *
 * 口径（参照币安 U 本位合约）：
 * - 手续费 = 成交名义金额（数量 × 成交价）× 费率。模拟成交一律按市价吃单（taker），
 *   镜像止盈与手动止盈单按挂单（maker）。普通用户默认 taker 0.05%、maker 0.02%。
 * - 资金费 = 结算时刻持有的数量 × 当次结算的标记价 × 资金费率；资金费率为正时多头付、空头收。
 *   结算时刻与费率取自币安该合约的历史资金费率（不同合约结算间隔可能是 8/4/1 小时）。
 *   只有在资金费结算时刻仍持仓才收；开仓前、平仓后的结算不计。
 * - 与回放模拟器的区别：回放模拟器的资金费不进战役盈亏（无法归属到腿）；消化吸收模拟仓按仓位逐笔归属，
 *   因此资金费计入该仓战役的净盈亏。
 */
import { replayQualityHoldingLedger } from './qualityHoldingLedger';
import { qualityAdditionFills } from './qualityAddition';
import type { QualityMirrorFill } from './qualityMirror';
import type { QualityResult } from './quality';
import type { InstantManualExecution } from './instantManualExecution';

export const INSTANT_COST_MODEL = 'instant-cost-v1' as const;
export const INSTANT_FUNDING_RECORD = 'instant-funding-v1' as const;
export const DEFAULT_INSTANT_FEE_RATES = { takerRate: 0.0005, makerRate: 0.0002 } as const;
export const MAX_INSTANT_FEE_RATE = 0.01;

export interface InstantCostModel { version: typeof INSTANT_COST_MODEL; takerRate: number; makerRate: number }
export interface InstantFundingEvent { at: number; rate: number; markPrice?: number }
/** 平仓时冻结的资金费记录：from..through 之间币安该合约的全部结算。 */
export interface InstantFundingRecord {
  version: typeof INSTANT_FUNDING_RECORD;
  contract?: string;
  from: number;
  through: number;
  events: readonly InstantFundingEvent[];
  /** 非币安合约等没有资金费数据时为 true，资金费按 0 计并在界面注明。 */
  unavailable?: boolean;
}
export interface InstantCostFill { at: number; side: 'buy' | 'sell'; quantity: number; price: number; maker: boolean }
export interface InstantCosts {
  version: typeof INSTANT_COST_MODEL;
  takerRate: number;
  makerRate: number;
  commission: number;
  funding: number;
  total: number;
  fundingCount: number;
  /** 资金费按到 through 为止计算；未平仓或资金费尚未读取时为估算。 */
  fundingThrough?: number;
  fundingPending?: boolean;
  fundingUnavailable?: boolean;
}

const rateOk = (rate: unknown): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= MAX_INSTANT_FEE_RATE;

export function validInstantCostModel(value: unknown): value is InstantCostModel {
  const model = value as InstantCostModel | undefined;
  return !!model && model.version === INSTANT_COST_MODEL && rateOk(model.takerRate) && rateOk(model.makerRate);
}

export function instantCostModel(rates: { takerRate: number; makerRate: number } = DEFAULT_INSTANT_FEE_RATES): InstantCostModel {
  if (!rateOk(rates.takerRate) || !rateOk(rates.makerRate)) throw Error('手续费率无效');
  return { version: INSTANT_COST_MODEL, takerRate: rates.takerRate, makerRate: rates.makerRate };
}

export function validInstantFundingRecord(value: unknown): value is InstantFundingRecord {
  const record = value as InstantFundingRecord | undefined;
  return !!record && record.version === INSTANT_FUNDING_RECORD && Number.isFinite(record.from) && Number.isFinite(record.through)
    && record.through >= record.from && Array.isArray(record.events)
    && record.events.every(event => Number.isFinite(event?.at) && Number.isFinite(event?.rate)
      && (event.markPrice === undefined || Number.isFinite(event.markPrice) && event.markPrice > 0));
}

/**
 * 按时间顺序列出一笔模拟仓的全部成交（多头）：开仓、加仓、镜像止盈、减仓、手动/止盈止损、最终平仓。
 * 复用持仓账的逐笔回放，数量与战役盈亏同口径。
 */
export function instantCostFills(input: {
  notional: number; entryPrice: number; entryAt: number;
  monitor?: QualityResult; mirror?: QualityMirrorFill; manual?: InstantManualExecution;
  exit?: { at: number; price: number };
}): InstantCostFill[] {
  const { notional, entryPrice, entryAt, monitor, mirror, manual, exit } = input;
  const additions = qualityAdditionFills(monitor ?? {});
  const reductions = monitor?.additionReductions ?? [];
  const ledger = replayQualityHoldingLedger({ notional, entryPrice, entryAt, additions, mirror, reductions, includeIntraminute: true });
  // 与持仓账同一取时规则：有带成交号的减仓时，加仓按实际成交时刻计。
  const executed = reductions.some(row => (row as { tradeId?: unknown }).tradeId != null);
  const fills: InstantCostFill[] = [{ at: entryAt, side: 'buy', quantity: notional / entryPrice, price: entryPrice, maker: false },
    ...additions.map(add => ({ at: executed ? add.executedAt ?? add.at : add.at, side: 'buy' as const, quantity: add.quantity, price: add.price, maker: false }))];
  for (const sale of ledger.sales) fills.push({ at: sale.at, side: 'sell', quantity: sale.quantity, price: sale.price, maker: sale.kind === 'mirror' });
  let held = ledger.held;
  for (const fill of manual?.fills ?? []) {
    const quantity = held * fill.fraction;
    if (quantity > 0) fills.push({ at: fill.at, side: 'sell', quantity, price: fill.price, maker: fill.reason === 'take-profit' });
    held -= quantity;
  }
  if (exit && held > 1e-12 && !(manual?.fills.at(-1)?.fraction === 1)) fills.push({ at: exit.at, side: 'sell', quantity: held, price: exit.price, maker: false });
  return fills.filter(fill => fill.quantity > 0 && fill.price > 0 && Number.isFinite(fill.quantity * fill.price))
    .sort((a, b) => a.at - b.at || (a.side === b.side ? 0 : a.side === 'buy' ? -1 : 1));
}

/** 计算手续费与资金费。through 为资金费计算截止时刻（平仓时刻或当前时刻）。 */
export function instantCosts(model: InstantCostModel, fills: readonly InstantCostFill[], funding: Pick<InstantFundingRecord, 'events' | 'through' | 'unavailable'> | undefined, through: number): InstantCosts {
  const commission = fills.reduce((sum, fill) => sum + fill.quantity * fill.price * (fill.maker ? model.makerRate : model.takerRate), 0);
  let fundingFee = 0, fundingCount = 0;
  const openedAt = fills.find(fill => fill.side === 'buy')?.at ?? Infinity;
  const end = Math.min(through, funding?.through ?? through);
  for (const event of funding?.events ?? []) {
    // 币安在结算时刻持仓才收付资金费：开仓须早于结算时刻，结算时刻平仓视为已平。
    if (!(event.at > openedAt) || event.at > end) continue;
    let held = 0, lastPrice = 0;
    for (const fill of fills) {
      // 结算时刻之前的买入计入；结算时刻及之前的卖出视为已平。
      if (fill.side === 'buy' ? fill.at >= event.at : fill.at > event.at) continue;
      held += fill.side === 'buy' ? fill.quantity : -fill.quantity;
      if (fill.at <= event.at) lastPrice = fill.price;
    }
    if (!(held > 1e-12)) continue;
    const mark = event.markPrice ?? lastPrice;
    fundingFee += held * mark * event.rate;
    fundingCount++;
  }
  const total = commission + fundingFee;
  return { version: INSTANT_COST_MODEL, takerRate: model.takerRate, makerRate: model.makerRate, commission, funding: fundingFee, total, fundingCount,
    fundingThrough: end, fundingPending: !funding, fundingUnavailable: funding?.unavailable || undefined };
}

type CampaignData = import('./qualityCampaignProjection').QualityCampaignData;

/**
 * 把成本记进战役：已平仓时全部成本从最后一笔平仓记录扣除（战役已实现盈亏的唯一真源是平仓记录之和），
 * 同步改 final_realized_pnl、该腿的 post_realized_pnl / post_outcome、状态与收益率；成本明细放在 comparison.instant.costs。
 * 未平仓时只挂上成本估算，不改已实现盈亏。
 */
export function applyInstantCosts(data: CampaignData, costs: InstantCosts, statusFromPnl: (total: number, closedAt: string) => import('@/types/journal').CampaignStatus): CampaignData {
  const campaign = { ...data.campaign };
  const comparison = campaign.comparison ? { ...campaign.comparison } : undefined;
  const instant = comparison?.instant ? { ...comparison.instant, costs } : undefined;
  if (comparison && instant) comparison.instant = instant as typeof comparison.instant;
  const closed = !!campaign.closed_at;
  let tradeRecords = data.tradeRecords, legs = data.legs;
  if (closed && costs.total !== 0) {
    const closes = tradeRecords.map((record, index) => ({ record, index }))
      .filter(({ record }) => record.action === 'CLOSE' || record.action === 'LIQUIDATION');
    const last = closes.sort((a, b) => (a.record.closeTime ?? 0) - (b.record.closeTime ?? 0)).at(-1);
    if (last) {
      tradeRecords = tradeRecords.map((record, index) => index !== last.index ? record : {
        ...record, pnl: (record.pnl ?? 0) - costs.total, fee: (record.fee ?? 0) + costs.commission,
      });
      legs = legs.map(leg => leg.trade_record_id !== last.record.id && !(last.record.positionId && leg.trade_record_id === last.record.positionId) || leg.post_realized_pnl == null ? leg : {
        ...leg, post_realized_pnl: leg.post_realized_pnl - costs.total,
        post_outcome: leg.post_realized_pnl - costs.total > 0 ? 'win' : leg.post_realized_pnl - costs.total < 0 ? 'loss' : 'breakeven',
      });
    }
    if (campaign.final_realized_pnl != null) {
      campaign.final_realized_pnl -= costs.total;
      campaign.status = statusFromPnl(campaign.final_realized_pnl, campaign.closed_at!);
      const metrics = comparison?.holdingMetrics;
      if (comparison && metrics && (metrics.totalInvested ?? 0) > 0 && metrics.returnPct != null)
        comparison.holdingMetrics = { ...metrics, returnPct: metrics.returnPct - costs.total / metrics.totalInvested! * 100 };
    }
  }
  if (comparison) campaign.comparison = comparison;
  if (campaign.notes) {
    const note = instantCostNote(costs);
    campaign.notes = campaign.notes.includes('未扣手续费、资金费与滑点。') ? campaign.notes.replace('未扣手续费、资金费与滑点。', note + '。')
      : campaign.notes.includes('费用、滑点和强平未纳入。') ? campaign.notes.replace('费用、滑点和强平未纳入。', note + '，强平未纳入。')
        : campaign.notes + '\n' + note + '。';
  }
  return { ...data, campaign, tradeRecords, legs };
}

export function instantCostNote(costs: InstantCosts) {
  const money = (value: number) => (+value.toFixed(4)).toString();
  const funding = costs.fundingUnavailable ? '资金费 0（无币安资金费数据）' : `资金费 ${money(costs.funding)} USDT（${costs.fundingCount} 次结算${costs.fundingPending ? '，待读取' : ''}）`;
  return `已扣手续费 ${money(costs.commission)} USDT（吃单 ${costs.takerRate * 100}% / 挂单 ${costs.makerRate * 100}%）、${funding}；未计滑点`;
}

/** 本机保存的模拟盘费率（之后新开的仓按它冻结）；读不到或无效时用币安普通用户默认费率。 */
export const INSTANT_FEE_RATES_KEY = 'veil.instant-fee-rates.v1';
export function readInstantFeeRates(): { takerRate: number; makerRate: number } {
  try {
    const saved = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(INSTANT_FEE_RATES_KEY) ?? 'null');
    if (saved && rateOk(saved.takerRate) && rateOk(saved.makerRate)) return { takerRate: saved.takerRate, makerRate: saved.makerRate };
  } catch { /* Fall back to the defaults. */ }
  return { ...DEFAULT_INSTANT_FEE_RATES };
}
export function saveInstantFeeRates(rates: { takerRate: number; makerRate: number }) {
  const model = instantCostModel(rates);
  localStorage.setItem(INSTANT_FEE_RATES_KEY, JSON.stringify({ takerRate: model.takerRate, makerRate: model.makerRate }));
}
