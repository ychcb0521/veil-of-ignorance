import { A45_FULL_MARGIN_VERSION, A45_FULL_VERSION, A45_VERSION, A45_X3_VERSION } from '../captureFlowSettings';
import { afterEach, expect, it, vi } from 'vitest';
import { createInstantBalanceCalibration, freezeCalibratedLivePositionBudget } from '../instantBalanceCalibration';
import { freezeAdmissionMargin } from '../instantMarginAdmission';
import { DEFAULT_ADAPTIVE_MARGIN, DEFAULT_INSTANT_POSITION, INSTANT_MIRROR_WIN_V2, INSTANT_POSITIVE_NET_V3, INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5, freezeInstantMargin, sizeInstantEntry } from '../instantPositionSettings';
import { instantCostModel } from '../instantCosts';
import { recordA45Peak, instantPositionInput, type InstantCampaignSnapshot } from '../instantCampaign';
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

const reportBudget = {...netBudget,adaptiveMargin:{...netBudget.adaptiveMargin,version:INSTANT_REPORT_FLAT_V4}} as const;
const ordinary = 'ordinary-box-sell-before';
const staticReason = '一票否决：持仓过程静态最大回撤 >= 3.5%；盘中触及止损价，按止损价卖出';
it.each([[ordinary,'止损','ordinary-box-sell-before'],['other',staticReason,'holding-static-drawdown']] as const)(
  'preserves the positive ledger for a report-flat paper close %s', async(cause,reason,expected)=>{
    const snap=paper('flat',before-1,108);
    Object.assign(snap.sell,{mirror});
    Object.assign(snap,{monitorResult:{status:'closed',endTime:snap.sell.at,reason,exitSnapshot:{cause:{id:cause}}}});
    expect((await freezeAdmissionMargin('u',reportBudget,before-1)).marginPct).toBe(5);
    const prior=await freezeAdmissionMargin('u',netBudget,before);
    const frozen=await freezeAdmissionMargin('u',reportBudget,before);
    expect(prior.marginPct).toBe(5.5);
    expect(frozen.marginPct).toBe(0.5);
    expect(frozen.marginDecision?.previousNetUsdt).toBeGreaterThan(0);
    expect(frozen.marginDecision?.previousNetUsdt).toBe(prior.marginDecision?.previousNetUsdt);
    expect(frozen.marginDecision?.reportFlat).toBe(expected);
    expect(sizeInstantEntry(frozen).marginUsdt).toBe(4);
    expect(()=>sizeInstantEntry({...frozen,marginPct:5.5})).toThrow('已冻结');
    expect(await freezeAdmissionMargin('u',frozen,before+100)).toBe(frozen);
  });
it('requires both a real mirror and the correct final exit, excludes later additions', async()=>{
  const snap=paper('flat',before-1,108);
  const result={status:'closed',endTime:snap.sell.at,reason:'其他',exitSnapshot:{cause:{id:ordinary}}};
  Object.assign(snap,{monitorResult:result});
  const pct=async()=>(await freezeAdmissionMargin('u',reportBudget,before)).marginPct;
  expect(await pct()).toBe(5.5);
  Object.assign(snap.sell,{mirror:{...mirror,executedAt:before}});
  expect(await pct()).toBe(5.5);
  Object.assign(snap.sell,{mirror});
  result.exitSnapshot.cause.id='ordinary-box-sell-after';
  expect(await pct()).toBe(5.5);
  result.exitSnapshot.cause.id=ordinary;
  Object.assign(result,{additionFills:[{at:before-2,quantity:0.01,price:102,notional:1.02}]});
  expect(await pct()).toBe(5.5);
  for (const net of [0,-1]) expect(freezeInstantMargin(reportBudget,net).marginPct).toBe(0.5);
  expect(()=>freezeInstantMargin(netBudget,1,undefined,'paper',ordinary)).toThrow('持平取档');
});
it('matches actual mirror fills and the managed final close, never assumes an unverified exit is flat',async()=>{
  const row=actual();
  row.actionByOrder={'21':'mirror:1','23':'managed-1'};
  row.closedAt=before-1;row.quantity='0';
  row.fills.push({...row.fills[1],at:before-1,id:'14',orderId:'23',quantity:'7',positionQuantity:'7',realized:2});
  const b={...await linked('managed',row),adaptiveMargin:reportBudget.adaptiveMargin};
  const pct=async()=>(await freezeAdmissionMargin('u',b,before)).marginPct;
  expect(await pct()).toBe(5.5);
  const session=sessions.at(-1)!;
  row.management={checkpoint:{status:'closed',endTime:before-2,reason:staticReason}} as never;
  session.campaigns([row]);
  const frozen=await freezeAdmissionMargin('u',b,before);
  expect(frozen).toMatchObject({marginPct:0.5,marginDecision:{previousNetUsdt:2,book:'live',reportFlat:'holding-static-drawdown'}});
  expect((await freezeAdmissionMargin('u',{...b,adaptiveMargin:netBudget.adaptiveMargin},before)).marginPct).toBe(5.5);
  row.actionByOrder['23']='close';
  row.followId='fish-instant-test';
  row.signalAtByOrder={'23':before-2};
  session.campaigns([row]);
  expect(await pct()).toBe(5.5);
  const sale={id:row.followId,sell:{at:before-3,evidence:{reason:'template'}},monitorResult:{status:'closed',endTime:before-2,exitSnapshot:{cause:{id:ordinary}}}};
  store.set('idb:instant-template-jobs-v1/u/'+row.followId,{input:sale});
  expect(await pct()).toBe(5.5);
  sale.sell.at=before-2;
  expect(await pct()).toBe(0.5);
  row.fills.splice(3,0,{...row.fills[0],id:'15',orderId:'24',action:'add',quantity:'1',positionQuantity:'1',at:before-2});
  Object.assign(row.fills.at(-1)!,{quantity:'8',positionQuantity:'8'});
  session.campaigns([row]);
  expect(await pct()).toBe(5.5);
});

const dBudget={...reportBudget,adaptiveMargin:{...reportBudget.adaptiveMargin,version:INSTANT_SETTLED_MIRROR_V5}} as const;

it('D combines settled net and actual mirror evidence, ignoring report categories',async()=>{
  const evidence={at:before-4,campaignId:'flat'};
  expect(freezeInstantMargin(dBudget).marginPct).toBe(5);
  expect(()=>freezeInstantMargin(dBudget,undefined,evidence)).toThrow('缺少全平');
  for(const net of [-1,0,1]){
    expect(freezeInstantMargin(dBudget,net).marginPct).toBe(.5);
    const frozen=freezeInstantMargin(dBudget,net,evidence,'paper');
    expect(frozen.marginPct).toBe(net>0?5.5:.5);
    expect(freezeInstantMargin(frozen,-1)).toBe(frozen);
  }
  const snap=paper('flat',before-1,108);
  Object.assign(snap.sell,{mirror});
  Object.assign(snap,{monitorResult:{status:'closed',endTime:snap.sell.at,reason:'止损',exitSnapshot:{cause:{id:ordinary}}}});
  const pct=async()=>(await freezeAdmissionMargin('u',dBudget,before)).marginPct;
  expect((await freezeAdmissionMargin('u',reportBudget,before)).marginPct).toBe(.5);
  expect(await pct()).toBe(5.5);
  Object.assign(snap,{additionFills:[{at:before-2,quantity:.01,price:102,notional:1.02}]});
  expect(await pct()).toBe(5.5);
  paper('later',before,108);
  expect(await pct()).toBe(5.5);
  expect((await freezeAdmissionMargin('u',dBudget,before+1)).marginPct).toBe(.5);
});

it('D waits for the entire linked campaign to close and requires a matched mirror fill',async()=>{
  const row=actual();
  row.actionByOrder={'21':'mirror:1'};
  const b={...await linked('D',row),adaptiveMargin:dBudget.adaptiveMargin};
  const pct=async()=>{
    sessions.at(-1)!.campaigns([row]);
    return (await freezeAdmissionMargin('u',b,before)).marginPct;
  };
  expect(await pct()).toBe(5);
  row.closedAt=before-1;row.quantity='0';
  row.fills.push({...row.fills[1],at:before-1,id:'14',orderId:'23',quantity:'7',positionQuantity:'7',realized:2});
  expect((await freezeAdmissionMargin('u',b,before-1)).marginPct).toBe(5);
  expect(await pct()).toBe(5.5);
  for(const net of [-1,0]){
    row.fills.at(-1)!.realized=net;
    expect(await pct()).toBe(.5);
  }
  row.fills.at(-1)!.realized=2;
  row.actionByOrder={'21':'mirror-pending'};
  const pending={...await linked('pending-D',row),adaptiveMargin:dBudget.adaptiveMargin};
  expect((await freezeAdmissionMargin('u',pending,before)).marginPct).toBe(.5);
});

// 0c683ede, 2b6a968c: strict precedence, including same-millisecond closes.
it('chooses the same prior paper settlement as a stable full sort for arbitrary delivery orders', async () => {
  const {readPaperMarginOutcome}=await import('../instantCampaignStore');
  let seed=1138;
  for(let trial=0;trial<80;trial++) {
    store.clear();
    const rows=Array.from({length:trial%24},(_,i)=>{
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const s=paper('row-'+i,before+(seed%7)-3,100);
      s.source.symbol=['AUSDT','ZUSDT','BUSDT'][seed%3];
      return s;
    });
    const expected=rows.filter(r=>r.sell.at<before).sort((a,b)=>b.sell.at-a.sell.at
      || b.source.symbol.localeCompare(a.source.symbol) || b.id.localeCompare(a.id))[0];
    expect((await readPaperMarginOutcome('u',before,false)).snapshot?.id).toBe(expected?.id);
  }
});

it('compounds only the selected paper history and carries minute peak through a later unrelated close',async()=>{
  const v5 = {...budget,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5}};
  const stamp={version:A45_VERSION,signalAt:before-1800000,otherCoins:3,supplemental:false} as const;
  const first=await freezeAdmissionMargin('u',v5,before-1200000,stamp);
  expect(first.marginPct).toBe(5);
  const close=paper('a45',before-5000,100.05);
  Object.assign(close,{instantPosition:first,a45Peak:1000});
  paper('ordinary',before-2000,140);
  const next=await freezeAdmissionMargin('u',v5,before,{...stamp,signalAt:before-1000,supplemental:true});
  expect(next.availableUsdt).toBeLessThan(800);
  expect(next.marginPct).toBe(.05);
  expect(next.marginDecision?.a45?.peak).toBe(1000);
  expect(sizeInstantEntry(next).notional).toBeCloseTo(next.availableUsdt*.01,8);
});

it('isolates the original and 15% paper equity, peaks, outcomes and admission retries',async()=>{
  const a={...budget,adaptiveMargin:{...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5}};
  const x3={...a,marginPct:15,adaptiveMargin:{...a.adaptiveMargin,winPct:16.5,lossPct:3}};
  const old={version:A45_VERSION,signalAt:before-1800000,otherCoins:3,supplemental:false} as const;
  const next={...old,version:A45_X3_VERSION} as const;
  const p=await freezeAdmissionMargin('u',a,before-1200000,old);
  Object.assign(paper('old',before-6000,100.05),{instantPosition:p,a45Peak:1200});
  const first=await freezeAdmissionMargin('u',x3,before-5000,next);
  expect(first.marginPct).toBe(15);
  expect(first.marginDecision?.a45?.peak).toBe(x3.availableUsdt);
  expect(await freezeAdmissionMargin('u',first,before,next)).toBe(first);
  await expect(freezeAdmissionMargin('u',first,before,old)).rejects.toThrow();
  await expect(freezeAdmissionMargin('u',p,before,next)).rejects.toThrow();
  Object.assign(paper('x3',before-2000,110),{instantPosition:first,a45Peak:900});
  const oldAgain=await freezeAdmissionMargin('u',a,before,old);
  const newAgain=await freezeAdmissionMargin('u',x3,before,next);
  expect(oldAgain.marginDecision?.a45?.peak).toBe(1200);
  expect(oldAgain.marginPct).toBe(.1);
  expect(newAgain.marginDecision?.a45?.peak).toBe(900);
  expect(newAgain.availableUsdt).toBeGreaterThan(x3.availableUsdt);
  expect(newAgain.marginPct).toBe(3);
});

it('keeps both 15% histories independent, with no minute-peak dependency for full V5',async()=>{
  const x3={...budget,marginPct:15,adaptiveMargin:{version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5,winPct:16.5,lossPct:3}};
  const old={version:A45_X3_VERSION,signalAt:before-1800000,otherCoins:3,supplemental:false} as const;
  const full={...old,version:A45_FULL_VERSION} as const;
  const original=await freezeAdmissionMargin('u',x3,before-1000000,old);
  Object.assign(paper('x3',before-5000,100.05),{instantPosition:original,a45Peak:1500});
  const first=await freezeAdmissionMargin('u',x3,before-4000,full);
  expect(first.marginPct).toBe(15);
  expect(first.availableUsdt).toBe(x3.availableUsdt);
  await expect(freezeAdmissionMargin('u',first,before,old)).rejects.toThrow();
  await expect(freezeAdmissionMargin('u',original,before,full)).rejects.toThrow();
  const close=Object.assign(paper('full',before-2000,99),{instantPosition:first});
  const load=vi.fn(async()=>{throw Error('minute bars unavailable')});
  await recordA45Peak('u',close as InstantCampaignSnapshot,load);
  expect(load).not.toHaveBeenCalled();
  const next=await freezeAdmissionMargin('u',x3,before,{...full,supplemental:true});
  expect(next.availableUsdt).toBeLessThan(first.availableUsdt);
  expect(next.marginPct).toBe(1.5);
  expect(await freezeAdmissionMargin('u',next,before,{...full,supplemental:true})).toBe(next);
  expect((await freezeAdmissionMargin('u',x3,before,old)).marginPct).toBe(.3);
  expect((await freezeAdmissionMargin('u',budget,before)).marginPct).toBe(5);
});

it('settles consecutive entry-bar exits once while preserving the last qualifying V5 result only in full V5',async()=>{
  const x3={...budget,marginPct:15,adaptiveMargin:{version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5,winPct:16.5,lossPct:3}};
  const full={version:A45_FULL_VERSION,signalAt:before-3600000,otherCoins:3,supplemental:false} as const;
  const mirror={campaignId:'earlier',at:before-4200000};
  const first=freezeInstantMargin(x3,1,mirror,'paper',undefined,
    {...full,sizing:A45_FULL_MARGIN_VERSION,peak:1200,equity:x3.availableUsdt});
  function atEntry(id:string,buyAt:number,price:number,instantPosition:typeof first){
    const result=paper(id,buyAt+600000,price);
    result.sell.at=buyAt;
    return Object.assign(result,{instantPosition});
  }
  atEntry('one',before-2400000,100.05,first);
  const second=await freezeAdmissionMargin('u',x3,before-1800000,{...full,supplemental:true});
  expect(second.availableUsdt).toBeCloseTo(x3.availableUsdt-.10005,7);
  expect(second.marginPct).toBe(8.25);
  atEntry('two',before-1200000,99,second);
  atEntry('future',before,140,first);
  const third=await freezeAdmissionMargin('u',x3,before,full);
  expect(third.availableUsdt).toBeCloseTo(x3.availableUsdt-.10005-2.199,7);
  expect(third.marginDecision).toMatchObject({previousNetUsdt:1,mirror});
  expect(third.marginPct).toBe(16.5);
  expect(await freezeAdmissionMargin('u',third,before,full)).toBe(third);
  Object.assign(paper('normal',before-1000,99),{instantPosition:third});
  const next=await freezeAdmissionMargin('u',x3,before,full);
  expect(next.marginPct).toBe(3);
  expect(next.availableUsdt).toBeCloseTo(third.availableUsdt-2.199,7);
  const old={...full,version:A45_X3_VERSION} as const;
  atEntry('old',before-60000,105,await freezeAdmissionMargin('u',x3,before,old));
  expect((await freezeAdmissionMargin('u',x3,before,old)).availableUsdt).toBe(x3.availableUsdt);
});

it('deducts an entry-bar loss from the first cash balance and blocks pending or exhausted cash',async()=>{
  const x3={...budget,availableUsdt:1,marginPct:15,adaptiveMargin:{version:INSTANT_SETTLED_MIRROR_V5 as typeof INSTANT_SETTLED_MIRROR_V5,winPct:16.5,lossPct:3}};
  const full={version:A45_FULL_VERSION,signalAt:before-1800000,otherCoins:3,supplemental:false} as const;
  const first=await freezeAdmissionMargin('u',x3,before-1200000,full);
  const snapshot=Object.assign(paper('one',before-1000,100.05),{instantPosition:first});
  snapshot.sell.at=snapshot.buyAt;
  const next=await freezeAdmissionMargin('u',x3,before,full);
  expect(next.availableUsdt).toBeCloseTo(.89995,7);
  expect(next.marginPct).toBe(15);
  snapshot.exitPrice=97;
  await expect(freezeAdmissionMargin('u',x3,before,full)).rejects.toThrow('可用资金');
  store.set('idb:instant-campaign-v1/u/one',{input:snapshot});
  await expect(freezeAdmissionMargin('u',x3,before,full)).rejects.toThrow('结算');
});
