import { beforeEach, expect, it } from 'vitest';
import { computeCampaignRealizedPnl } from '@/lib/campaignRealizedPnl';
import { buildInstantCampaignData, buildOpenInstantCampaignData, instantPositionInput } from '../instantCampaign';
import { INSTANT_FUNDING_RECORD, instantCostFills, instantCostModel, instantCosts, readInstantFeeRates, saveInstantFeeRates, validInstantCostModel } from '../instantCosts';
import { cachedInstantFunding, loadInstantFunding, resetInstantFundingCacheForTests } from '../instantFunding';
import type { PreEntryRecord, PreEntryRound } from '../preEntryMonitor';

const at = Date.UTC(2026, 10, 13, 1, 20);
const minute = 60_000, buyAt = at + minute, sellAt = at + 5 * minute;
const source = { id: 'signal', symbol: 'TESTUSDT', timeMs: at, timeLabel: '', fallbackZone: '', exchange: 'okx' as const };
const record: PreEntryRecord = {
  id: 'automatic:0:plan', roundId: 'automatic', status: 'matched', matchedAt: buyAt, startTime: at, cursor: buyAt, updatedAt: buyAt,
  readings: [], sample: { id: 'sample', source, basis: 'signal', groups: [], enteredAt: at, importedAt: at },
};
const round: PreEntryRound = { id: record.roundId, startedAt: at, updatedAt: buyAt, filters: [], hours: 1, state: 'complete', automatic: true };
const mirror = { at: buyAt + minute, price: 102, fraction: .715, gainPct: 2, atOpen: false };
const funding = { version: INSTANT_FUNDING_RECORD, from: buyAt, through: sellAt, events: [
  { at: buyAt - 1, rate: .01, markPrice: 100 },          // 开仓前：不计
  { at: buyAt + 90_000, rate: .0001, markPrice: 101 },   // 持有 0.57 张：付 0.005757
  { at: sellAt + 1, rate: .01, markPrice: 100 },         // 平仓后：不计
] };
const base = () => ({ ...instantPositionInput(record, round)!, entryPrice: 100, marginUsdt: 40, leverage: 5 });
const closed = (position: ReturnType<typeof base> & { costs?: ReturnType<typeof instantCostModel> }, withFunding = true) =>
  buildInstantCampaignData('account-a', { ...position, version: 2, sell: { at: sellAt, value: -10.5, mirror }, exitPrice: 105, recordedAt: sellAt,
    peakPct: 5, drawdown: 0, staticDrawdown: 0, ...(withFunding ? { funding } : {}) });

beforeEach(() => { resetInstantFundingCacheForTests(); localStorage.clear(); });

it('splits a paper position into taker entry/exit and maker mirror fills', () => {
  const fills = instantCostFills({ notional: 200, entryPrice: 100, entryAt: buyAt, mirror, exit: { at: sellAt, price: 105 } });
  expect(fills.map(fill => [fill.side, fill.maker])).toEqual([['buy', false], ['sell', true], ['sell', false]]);
  expect(fills[1].quantity).toBeCloseTo(1.43);
  expect(fills[2].quantity).toBeCloseTo(.57);
  const costs = instantCosts(instantCostModel(), fills, funding, sellAt);
  expect(costs.commission).toBeCloseTo(.1 + 1.43 * 102 * .0002 + .57 * 105 * .0005, 9);
  expect(costs.funding).toBeCloseTo(.57 * 101 * .0001, 9);
  expect(costs.fundingCount).toBe(1);
});

it('charges new positions net of fees and funding, and leaves old positions on the gross basis', () => {
  const gross = closed(base());
  const net = closed({ ...base(), costs: instantCostModel() });
  const costs = net.campaign.comparison?.instant?.costs;
  expect(gross.campaign.comparison?.instant?.costs).toBeUndefined();
  expect(costs).toMatchObject({ version: 'instant-cost-v1', takerRate: .0005, makerRate: .0002, fundingCount: 1 });
  expect(net.campaign.final_realized_pnl!).toBeCloseTo(gross.campaign.final_realized_pnl! - costs!.total, 9);
  // 战役已实现盈亏的唯一真源（平仓记录之和）与 final_realized_pnl 一致。
  expect(computeCampaignRealizedPnl(net.campaign, net.legs, net.tradeRecords, {}).total).toBeCloseTo(net.campaign.final_realized_pnl!, 9);
  expect(net.campaign.notes).toContain('已扣手续费');
  // 旧仓位：输出与改动前完全一致。
  expect(closed(base(), false)).toEqual(gross);
});

it('estimates costs on open positions without changing realized pnl and marks missing funding as pending', () => {
  const position = { ...base(), costs: instantCostModel() };
  const gross = buildOpenInstantCampaignData('account-a', base(), undefined, mirror, buyAt + 2 * minute);
  const open = buildOpenInstantCampaignData('account-a', position, undefined, mirror, buyAt + 2 * minute);
  expect(open.campaign.final_realized_pnl).toBeNull();
  expect(open.tradeRecords).toEqual(gross.tradeRecords);
  // okx 合约没有币安资金费数据：资金费记 0 并注明。
  expect(open.campaign.comparison?.instant?.costs).toMatchObject({ fundingUnavailable: true, funding: 0 });
});

it('rejects invalid models and keeps saved fee rates', () => {
  expect(validInstantCostModel({ version: 'instant-cost-v1', takerRate: -1, makerRate: 0 })).toBe(false);
  expect(readInstantFeeRates()).toEqual({ takerRate: .0005, makerRate: .0002 });
  saveInstantFeeRates({ takerRate: .0004, makerRate: .0001 });
  expect(readInstantFeeRates()).toEqual({ takerRate: .0004, makerRate: .0001 });
  expect(() => saveInstantFeeRates({ takerRate: .5, makerRate: 0 })).toThrow();
});

it('reads Binance funding history page by page and serves later estimates from the cache', async () => {
  const binance = { ...source, exchange: 'binance' as const };
  const calls: string[] = [];
  const request = (async (url: string) => {
    calls.push(url);
    const start = Number(new URL(url).searchParams.get('startTime'));
    const rows = start === buyAt
      ? Array.from({ length: 1000 }, (_, index) => ({ symbol: 'TESTUSDT', fundingTime: buyAt + index, fundingRate: '0.0001', markPrice: '100' }))
      : [{ symbol: 'TESTUSDT', fundingTime: buyAt + 5000, fundingRate: '-0.0002', markPrice: '' }];
    return new Response(JSON.stringify(rows), { status: 200 });
  }) as typeof fetch;
  const loaded = await loadInstantFunding(binance, buyAt, sellAt, new AbortController().signal, request);
  expect(calls).toHaveLength(2);
  expect(loaded).toMatchObject({ contract: 'TESTUSDT', from: buyAt, through: sellAt });
  expect(loaded.events).toHaveLength(1001);
  expect(loaded.events.at(-1)).toEqual({ at: buyAt + 5000, rate: -.0002 });
  expect(cachedInstantFunding(binance, buyAt, sellAt, sellAt)?.events).toHaveLength(1001);
  expect(cachedInstantFunding(binance, buyAt - 1, sellAt, sellAt)).toBeUndefined();
  expect(cachedInstantFunding(source, buyAt, sellAt)).toMatchObject({ unavailable: true, events: [] });
});
