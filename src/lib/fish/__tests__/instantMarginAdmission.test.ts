import { afterEach, expect, it, vi } from 'vitest';
import { createInstantBalanceCalibration, freezeCalibratedLivePositionBudget } from '../instantBalanceCalibration';
import { freezeAdmissionMargin } from '../instantMarginAdmission';
import { DEFAULT_ADAPTIVE_MARGIN, DEFAULT_INSTANT_POSITION, sizeInstantEntry } from '../instantPositionSettings';
import { instantCostModel } from '../instantCosts';
import { instantPositionInput } from '../instantCampaign';
import type { PreEntryRecord, PreEntryRound } from '../preEntryMonitor';
import type { UsdtLiveCampaign } from '../usdtLiveCampaign';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../fishPreferencesDb', () => ({
  readFishPreferenceEntries: async (prefix: string, include: (value: unknown) => boolean) =>
    [...store].filter(([key, value]) => key.startsWith(prefix) && include(value)),
  readFishPreferences: async (keys: string[]) => keys.map(key => store.get(key)),
  writeFishPreference: async () => {},
  updateFishPreference: async (key: string, update: (value: unknown) => unknown) => { store.set(key, update(store.get(key))); },
}));
const before = Date.UTC(2026, 11, 10);
const budget = { ...DEFAULT_INSTANT_POSITION, leverage: 20, adaptiveMargin: DEFAULT_ADAPTIVE_MARGIN };
const sessions: ReturnType<typeof createInstantBalanceCalibration>[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  store.clear();
});

function paper(id: string, at: number, price: number) {
  const buy = at - 600000;
  const source = { id, symbol: 'AAAUSDT', timeMs: buy - 60000, timeLabel: '', fallbackZone: '', exchange: 'okx' as const };
  const record: PreEntryRecord = { id, roundId: 'r', status:'matched', matchedAt: buy, startTime: buy, cursor: buy,
    updatedAt: buy, readings: [], sample: { id, source, basis:'signal', groups:[], enteredAt:buy, importedAt:buy } };
  const round: PreEntryRound = { id:'r', startedAt:buy, updatedAt:buy, filters:[], hours:1, state:'complete', automatic:true };
  const input = { ...instantPositionInput(record, round)!, id, entryPrice:100, marginUsdt:40, leverage:5, costs:instantCostModel() };
  const snapshot = { ...input, version:2, sell:{at,value:-10.5}, exitPrice: price, recordedAt:at, peakPct:5, drawdown:0, staticDrawdown:0 };
  store.set('idb:instant-campaign-v1/u/' + id, { input, opened:input, snapshot });
  return snapshot;
}

it('uses only the latest fully settled net before admission and preserves its decision through retries', async () => {
  const first = await freezeAdmissionMargin('u', budget, before);
  expect(first.marginPct).toBe(5);
  paper('old', before - 2, 105);
  paper('new', before - 1, 100.05);
  paper('same', before, 110);
  const loss = await freezeAdmissionMargin('u', budget, before);
  expect(loss.marginDecision?.previousNetUsdt).toBeCloseTo(-0.10005, 7);
  expect(loss.marginPct).toBe(1);
  expect((await freezeAdmissionMargin('u', budget, before + 1)).marginPct).toBe(5.5);
  expect(await freezeAdmissionMargin('u', loss, before + 1)).toBe(loss);
  expect((await freezeAdmissionMargin('other', budget, before)).marginPct).toBe(5);
  const input = paper('pending', before + 1, 110);
  store.set('idb:instant-campaign-v1/u/pending', { input });
  await expect(freezeAdmissionMargin('u', budget, before + 2)).rejects.toThrow('结算');
});

async function linked(binding: string, campaign?: UsdtLiveCampaign) {
  const session = createInstantBalanceCalibration('u', binding, async () => '1000', () => {});
  sessions.push(session);
  session.campaigns(campaign ? [campaign] : []);
  await session.refresh();
  return freezeCalibratedLivePositionBudget('u', budget);
}

it('uses allocated fill sizes on reversals, rejects missing fills and isolates live connections from paper', async () => {
  paper('other', before - 1, 90);
  const campaign: UsdtLiveCampaign = {
    symbol: 'AAAUSDT', direction:'long', positionSide:'LONG', asset:'USDT', openedAt:before-7, closedAt:before-4, quantity:'0',
    fills:['100','25','50','125'].map((positionQuantity, i) => ({
      id:String(i), orderId:String(i), at:before-7+i, positionQuantity, price:'1', quantity:i === 3 ? '150' : positionQuantity,
      action:i === 0 ? 'open' : i === 2 ? 'add' : 'reduce', side:i % 2 ? 'SELL' : 'BUY', realized:i === 3 ? 3 : 0,
      commission:0.1, commissionAsset:'USDT',
    })),
    venueIncome:{funding:-0.2,liquidationFee:0},
  };
  const result = await freezeAdmissionMargin('u', await linked('A', campaign), before);
  expect(result.marginDecision?.previousNetUsdt).toBeCloseTo(2.4);
  expect(sizeInstantEntry(result).notional).toBe(1100);
  expect((await freezeAdmissionMargin('u', await linked('B'), before)).marginPct).toBe(5);
  campaign.fills.splice(2,1);
  await expect(freezeAdmissionMargin('u', await linked('C', campaign), before)).rejects.toThrow('净盈亏');
});
