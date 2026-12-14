import { afterEach, expect, it, vi } from 'vitest';
import { createInstantBalanceCalibration, freezeCalibratedLivePositionBudget } from '../instantBalanceCalibration';
import { freezeAdmissionMargin } from '../instantMarginAdmission';
import { DEFAULT_ADAPTIVE_MARGIN, DEFAULT_INSTANT_POSITION, INSTANT_MIRROR_WIN_V2, INSTANT_POSITIVE_NET_V3, freezeInstantMargin, sizeInstantEntry } from '../instantPositionSettings';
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

const mirrorBudget = { ...budget, adaptiveMargin: {...DEFAULT_ADAPTIVE_MARGIN, version:INSTANT_MIRROR_WIN_V2} } as const;
const mirror = {at:before-4,price:102,fraction:.2,gainPct:2,atOpen:false};

it('requires a paper fill, honors actual execution time and never changes a frozen decision', async () => {
  const {sell, ...opened} = paper('pending',before+100,90);
  const key='idb:instant-campaign-v1/u/pending';
  const progress='veil.fish-cda-tracking.v1:u:'+encodeURIComponent(opened.recordId);
  store.set(key,{input:opened,opened:{...opened,paperMirrorOrder:{trigger:102}}});
  expect((await freezeAdmissionMargin('u',mirrorBudget,before)).marginPct).toBe(5);
  store.set(progress,{monitorResult:{mirrorFill:{...mirror,executedAt:before}}});
  expect((await freezeAdmissionMargin('u',mirrorBudget,before)).marginPct).toBe(5);
  const frozen=await freezeAdmissionMargin('u',mirrorBudget,before+1);
  expect(frozen).toMatchObject({marginPct:5.5,marginDecision:{book:'paper',mirror:{at:before,campaignId:'pending'}}});
  expect(frozen.marginDecision?.previousNetUsdt).toBeUndefined();
  expect((await freezeAdmissionMargin('u',budget,before+1)).marginPct).toBe(5);
  expect((await freezeAdmissionMargin('other',mirrorBudget,before+1)).marginPct).toBe(5);
  store.set(progress,{risk:{mirror:{...mirror,fraction:0}}});
  expect((await freezeAdmissionMargin('u',mirrorBudget,before+1)).marginPct).toBe(5);
  expect(await freezeAdmissionMargin('u',frozen,before+2)).toBe(frozen);
  expect(()=>sizeInstantEntry({...frozen,marginPct:1})).toThrow('档位');
  expect(()=>sizeInstantEntry({...frozen,adaptiveMargin:DEFAULT_ADAPTIVE_MARGIN})).toThrow('凭证');
});

it('keeps a losing mirrored close profitable for sizing but preserves its exact paper net',async()=>{
  const snap=paper('loss',before-1,90);
  Object.assign(snap.sell,{mirror});
  const prior=await freezeAdmissionMargin('u',budget,before);
  const now=await freezeAdmissionMargin('u',mirrorBudget,before);
  expect(prior.marginPct).toBe(1);
  expect(now.marginDecision?.previousNetUsdt).toBeLessThan(0);
  expect(now.marginDecision?.previousNetUsdt).toBe(prior.marginDecision?.previousNetUsdt);
  expect(now.marginPct).toBe(5.5);
  const during=await freezeAdmissionMargin('u',mirrorBudget,before-1);
  expect(during.marginPct).toBe(5.5);
  expect(during.marginDecision?.previousNetUsdt).toBeUndefined();
  paper('later',before+1,90);
  expect((await freezeAdmissionMargin('u',mirrorBudget,before+2)).marginPct).toBe(1);
});

function actual():UsdtLiveCampaign {
  return {symbol:'AAAUSDT',direction:'long',positionSide:'LONG',asset:'USDT',openedAt:before-6,quantity:'7',
    fills:['10','1','2'].map((quantity,i)=>({id:String(i+11),orderId:i?'21':'20',at:before-6+i,
      quantity,positionQuantity:quantity,price:'1',action:i?'reduce':'open',side:i?'SELL':'BUY',
      realized:0,commission:0,commissionAsset:'USDT'}))};
}
it('requires an attributed sell, takes the first partial fill, keeps its loss and isolates bindings',async()=>{
  const p=paper('paper',before-1,110);
  Object.assign(p.sell,{mirror});
  const row=actual();
  const b={...await linked('bound',row),adaptiveMargin:mirrorBudget.adaptiveMargin};
  const session=sessions.at(-1)!;
  for(const actionByOrder of [{'21':'reduce'},{'22':'mirror'},{'21':'mirror-pending'}]){
    session.campaigns([{...row,actionByOrder}]);
    expect((await freezeAdmissionMargin('u',b,before)).marginPct).toBe(5);
  }
  row.actionByOrder={'21':'mirror:1'};
  session.campaigns([row]);
  expect((await freezeAdmissionMargin('u',b,before-5)).marginPct).toBe(5);
  const open=await freezeAdmissionMargin('u',b,before-4);
  expect(open).toMatchObject({marginPct:5.5,marginDecision:{book:'live',mirror:{orderId:'21',fillId:'12',at:before-5}}});
  row.closedAt=before-1;row.quantity='0';
  row.fills.push({...row.fills[1],at:before-1,id:'14',orderId:'23',quantity:'7',positionQuantity:'7',realized:-2});
  session.campaigns([row]);
  const closed=await freezeAdmissionMargin('u',b,before);
  expect(closed.marginDecision?.previousNetUsdt).toBe(-2);
  expect(closed.marginPct).toBe(5.5);
  expect((await freezeAdmissionMargin('u',{...b,adaptiveMargin:DEFAULT_ADAPTIVE_MARGIN},before)).marginPct).toBe(1);
  expect(await freezeAdmissionMargin('u',open,before)).toBe(open);
  const fresh=await linked('other');
  expect((await freezeAdmissionMargin('u',{...fresh,adaptiveMargin:mirrorBudget.adaptiveMargin},before)).marginPct).toBe(5);
});

it('uses a confirmed mirror execution before the archive poll, not a signal or empty order',async()=>{
  const row=actual();
  row.followId='link';
  const b={...await linked('active'),adaptiveMargin:mirrorBudget.adaptiveMargin};
  const session=sessions.at(-1)!;
  const order={actionId:'mirror',side:'SELL' as const,orderId:'21',signalAt:before-60,
    fills:[{id:'12',quantity:1,price:1,at:before-5,commission:0,commissionAsset:'USDT',realized:0}]};
  const status={id:'link',symbol:row.symbol,state:'tracking'};
  session.statuses([{...status,executions:[{...order,fills:[]}]}]);
  expect((await freezeAdmissionMargin('u',b,before)).marginPct).toBe(5);
  session.statuses([{...status,executions:[order]}]);
  expect((await freezeAdmissionMargin('u',b,before-5)).marginPct).toBe(5);
  expect((await freezeAdmissionMargin('u',b,before-4)).marginPct).toBe(5.5);
  row.closedAt=before-1;row.quantity='0';
  row.fills.push({...row.fills[1],at:before-1,id:'14',orderId:'23',quantity:'7',positionQuantity:'7',realized:-1});
  session.campaigns([row]);
  expect(await freezeAdmissionMargin('u',b,before)).toMatchObject({marginPct:5.5,marginDecision:{previousNetUsdt:-1}});
});

it('restores a mirror only within the same connection and keeps a later unmirrored loss authoritative',async()=>{
  vi.stubGlobal('indexedDB',{open:vi.fn()});
  try{
    const row={...actual(),actionByOrder:{'21':'mirror'}};
    const first=await linked('persisted',row);
    expect((await freezeAdmissionMargin('u',{...first,adaptiveMargin:mirrorBudget.adaptiveMargin},before)).marginPct).toBe(5.5);
    sessions.at(-1)!.dispose();
    const again=await linked('persisted');
    const b={...again,adaptiveMargin:mirrorBudget.adaptiveMargin};
    expect((await freezeAdmissionMargin('u',b,before)).marginPct).toBe(5.5);
    const newer=actual();
    newer.symbol='NEWUSDT';newer.quantity='0';newer.closedAt=before-1;
    newer.fills.push({...newer.fills[1],at:before-1,id:'14',orderId:'23',quantity:'7',positionQuantity:'7',realized:-2});
    sessions.at(-1)!.campaigns([newer]);
    expect((await freezeAdmissionMargin('u',b,before)).marginPct).toBe(1);
    const other=await linked('other');
    expect((await freezeAdmissionMargin('u',{...other,adaptiveMargin:mirrorBudget.adaptiveMargin},before)).marginPct).toBe(5);
  }finally{vi.unstubAllGlobals();}
});

const netBudget = {...budget,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_POSITIVE_NET_V3,lossPct:0.5}} as const;
it('uses the base only without a prior outcome, validates frozen decisions and preserves both older tie policies',()=>{
  expect(freezeInstantMargin(netBudget).marginPct).toBe(5);
  for (const net of [0,-0,-1,0.0001]) {
    const frozen=freezeInstantMargin(netBudget,net);
    expect(frozen.marginPct).toBe(net>0?5.5:0.5);
    expect(freezeInstantMargin(frozen,10)).toBe(frozen);
    expect(()=>sizeInstantEntry({...frozen,marginPct:5})).toThrow('已冻结');
  }
  for(const old of [budget,mirrorBudget]) expect(freezeInstantMargin(old,0).marginPct).toBe(5);
  expect(()=>freezeInstantMargin(netBudget,NaN)).toThrow('净盈亏');
});
it('ignores a paper mirror and waits for the fully closed fee-adjusted net strictly before admission',async()=>{
  paper('old',before-10,110);
  const snap=paper('loss',before-1,90);
  Object.assign(snap.sell,{mirror});
  expect((await freezeAdmissionMargin('u',netBudget,before-1)).marginPct).toBe(5.5);
  const loss=await freezeAdmissionMargin('u',netBudget,before);
  expect(loss.marginPct).toBe(0.5);
  expect(loss.marginDecision?.mirror).toBeUndefined();
  expect(loss.marginDecision?.previousNetUsdt).toBeLessThan(0);
});
it('ignores an attributed live mirror and uses the loss rate on a verified zero close',async()=>{
  const row=actual();
  row.actionByOrder={'21':'mirror:1'};
  const b={...await linked('zero',row),adaptiveMargin:netBudget.adaptiveMargin};
  expect((await freezeAdmissionMargin('u',b,before)).marginPct).toBe(5);
  row.closedAt=before-1;row.quantity='0';
  row.fills.push({...row.fills[1],at:before-1,id:'14',orderId:'23',quantity:'7',positionQuantity:'7',realized:0});
  sessions.at(-1)!.campaigns([row]);
  expect((await freezeAdmissionMargin('u',b,before-1)).marginPct).toBe(5);
  const frozen=await freezeAdmissionMargin('u',b,before);
  expect(frozen).toMatchObject({marginPct:0.5,marginDecision:{previousNetUsdt:0,book:'live'}});
  expect(frozen.marginDecision?.mirror).toBeUndefined();
});
