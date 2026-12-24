import {entryIocCap,LIVE_FIRST_IOC} from '../../../../scripts/usdt-ioc-price';
import {hasMergedSeat,mergedSeatLots} from '../../../../scripts/usdt-seat-quantity';
// @vitest-environment node
import {defaultQualityAddition} from '../qualityAddition';
import { createNativeExitAudit } from '../../../../scripts/usdt-exit-audit';
import { EXIT_AUDIT_PERIOD } from '../usdtExitAudit';
import {paperFollowSnapshot} from '../paperLiveConsistency';
import {defaultBoxBreak} from '../qualityBoxStop';
import {currentUsdtFollowCampaign} from '../usdtFollow';
import { sizeEventMirror, sizeFeeMirror, readMirrorFees } from '../../../../scripts/usdt-fee-mirror';
import { MIRROR_I15, LIVE_FEE_MIRROR, mirrorIdentity } from '../qualityMirror';
import { feeMirrorDrawdown } from '../usdtLiveCompatibility';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { closeRetryDelay, createUsdtFollower, delayedExitDueAt, fixedAdditionExit, stepRetryDelay, takeoverExchangeProtected } from '../../../../scripts/usdt-follow-engine';
import { createUsdtExchange, UsdtApiError, UnresolvedFlatOpening, USDT_UNFILLED_OPENING_RETIRE_MS, formatQuantity, quantityUnits, usdtOrderId, type UsdtExchange } from '../../../../scripts/usdt-exchange';
import { openUsdtFollowStore, type UsdtOrder } from '../../../../scripts/usdt-follow-store';
import { serveUsdtFollower, USDT_FOLLOW_ORIGINS } from '../../../../scripts/usdt-follow-server';
import { usdtFollowCampaigns, type UsdtFollowCampaign } from '../usdtFollow';
import { binanceManualId } from '../binanceManualMonitor';
import { binanceManualSeed, binanceManualSample, binanceManualAdvance } from '../binanceManualStrategy';
import type { UsdtCampaignFill, UsdtLiveCampaign } from '../usdtLiveCampaign';
import { INSTANT_TEMPLATE_MONITOR } from '../instantMonitorSettings';
import { evaluateInstantMonitor } from '../instantMonitorExecution';
import { defaultBoxStop } from '../qualityBoxStop';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { independentEntryStop, persistentStaticStopPct, STATIC_DRAWDOWN_SELL_CHOICE } from '../qualityStaticDrawdownSell';
import { freezeQualityPlan } from '../qualityPlanVersions';
import { instantCapturePage } from '../usdtLiveEntry';
import { QUALITY_POSITION_MANAGEMENT_VERSION } from '../qualityPositionManagement';
import type { PreEntryRecord, PreEntryRound } from '../preEntryMonitor';
import { USDT_FOLLOW_MONITOR_BASIS } from '../usdtFollowMonitorBasis';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '../usdtNativeStop';
import { LIVE_ADDITION_V2 } from '../usdtLiveAddition';
import { LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4 } from '../usdtLiveEntryV2';
import type { LiveEntryVersion } from '../usdtLiveEntry';
import {makeQualityHoldingVeto} from '../qualityFilters';
import {MIRROR_DEADLINE_KIND} from '../qualityMirrorDeadline';
import {MIRROR_LOSS_REVIEW_KIND,MIRROR_LOSS_THRESHOLD_VERSION,MIRROR_REVIEW_SCHEDULE_VERSION} from '../qualityMirrorLossReview';
import { BUILTIN_FEATURES } from '@/lib/deepDig/features';
import { buildFusionV4TemplatePlan } from '../qualityBuiltinTemplates';
import { HOLDING_LEDGER_ADDITION_VERSION } from '../qualityHoldingLedger';

const symbol = 'NIGHTUSDT', market = { symbol, priceTick: '0.001', step: '0.001', min: 1, max: 100000, minNotional: 5 };
const owner = 'fixture-user';
const directory = mkdtempSync(join(tmpdir(), 'veil-usdt-follow-test-'));
let count = 0;
const stores: ReturnType<typeof openUsdtFollowStore>[] = [];
const file = () => join(directory, 'ledger-' + ++count + '.sqlite');
const makeStore = (name: string) => {
  const store = openUsdtFollowStore(name, '12345', owner);
  stores.push(store);
  return store;
};
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});
process.once('exit', () => rmSync(directory, { recursive: true, force: true }));
const fixedBudget = { ...defaultQualityAddition(), enabled:true, quantityMode:'fixed' as const, quantity:20 };
const campaign = (at: number, source: UsdtFollowCampaign['source'] = { symbol, exchange: 'binance' }): UsdtFollowCampaign => ({
  id: 'fish-instant-fixture', source, admittedAt: at, notional: 100, leverage: 5,
  liveEntry: { version: 1, capturedAt: at, templateId: 'fixture', notional: 100, leverage: 5 },
  frozenMonitor: { version:1,admission:{round:{instantMonitor:{plan:{addition:fixedBudget}}}} } as UsdtFollowCampaign['frozenMonitor'],
  actions: [{ id: 'open', at, action: 'open' }],
});

it('rejects an old resume after a newer pause and validates the body before resuming', async () => {
  const store = makeStore(file()), venue = exchange(), allowedOrigin = 'https://fixture.test', token = 'a'.repeat(64);
  const server = serveUsdtFollower({ owner, token, exchange: venue, store, mode: 'hedge',
    startedAt: Date.now(), allowedOrigin, port: 0 });
  await once(server, 'listening');
  const send = (body: Record<string, unknown>) => fetch('http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/usdt-follow/safe', {
    method: 'POST', headers: { Origin: allowedOrigin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner, campaigns: [], ...body }),
  });
  try {
    const first = await (await send({ command: 'status' })).json();
    expect(first.mirrorSeatRelease).toBe(1);
    expect(first.executionSafety).toBe(2);
    const resume = { command: 'resume', controlRevision: first.controlRevision };
    expect((await send(resume)).ok).toBe(true);
    const paused = await (await send({ command: 'pause' })).json();
    expect(paused.paused).toBe(true);
    expect((await send({ ...resume, controlRevision: paused.controlRevision, campaigns: null })).status).toBe(400);
    const stale = await send(resume);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ paused: true, staleControl: true, controlRevision: paused.controlRevision });
    expect(store.paused()).toBe(true);
    expect(store.controlRevision()).toBe(paused.controlRevision);
    expect(venue.order).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

it('accepts exactly the production site and its custom domain, and still requires the pairing code', async () => {
  expect(USDT_FOLLOW_ORIGINS).toEqual(['https://veil-of-ignorance-ten.vercel.app', 'https://www.veilofignorance.tech']);
  const store = makeStore(file()), venue = exchange(), token = 'c'.repeat(64);
  const server = serveUsdtFollower({ owner, token, exchange: venue, store, mode: 'hedge', startedAt: Date.now(), port: 0 });
  await once(server, 'listening');
  const send = (origin: string, bearer = token) => fetch('http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/usdt-follow/safe', {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner, campaigns: [], command: 'status' }),
  });
  try {
    for (const origin of USDT_FOLLOW_ORIGINS) {
      const response = await send(origin);
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(origin);
    }
    for (const origin of ['https://veilofignorance.tech', 'https://www.veilofignorance.tech.evil.example', 'http://www.veilofignorance.tech', 'https://evil.example'])
      expect((await send(origin)).status).toBe(403);
    expect((await send('https://www.veilofignorance.tech', 'd'.repeat(64))).status).toBe(401);
    expect(venue.order).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

it('keeps simulated and pre-pause captures from opening real orders after resume', async () => {
  const at = Date.now(), store = makeStore(file()), venue = exchange();
  const runner = createUsdtFollower(store, venue, owner, 'hedge', at);
  runner.ingest([campaign(at)], at);
  runner.pauseNewOrders();
  runner.resumeNewOrders(at + 1000);
  const fresh = campaign(at + 1001);
  runner.ingest([
    { ...fresh, id: 'paper-old', liveEntry: undefined },
    { ...fresh, id: 'stale-capture', liveEntry: { ...fresh.liveEntry!, capturedAt: at } },
    { ...fresh, id: 'missing-size', notional: 200 },
  ], at + 1001);
  await runner.tick(at + 1001);
  expect(venue.order).not.toHaveBeenCalled();
  runner.ingest([{ ...fresh, id: 'valid-live' }], at + 1001);
  await runner.tick(at + 1001);
  expect(venue.order).toHaveBeenCalledTimes(1);
  expect(venue.order.mock.calls[0][2].side).toBe('BUY');
});

it('does not backfill an expired open when screening confirms it now or sends it again', async () => {
  const start = Date.now() - 180_000, now = start + 180_000;
  const store = makeStore(file()), venue = exchange();
  const runner = createUsdtFollower(store, venue, owner, 'hedge', start);
  const late = { ...campaign(now - 120_001), admittedAt: now };
  runner.ingest([late], now);
  await runner.tick(now);
  runner.ingest([late], now + 1);
  await runner.tick(now + 1);
  expect(venue.order).not.toHaveBeenCalled();

  runner.ingest([{ ...campaign(now), id: 'fresh-control' }], now);
  await runner.tick(now);
  expect(venue.order).toHaveBeenCalledTimes(1);
});

it('requires both realtime capture provenance and a sized, valid frozen template for live entry', () => {
  const at = Date.now(), source = { id: 'fixture', symbol, exchange: 'binance' as const, timeMs: at, timeLabel: '', fallbackZone: '' };
  const record: PreEntryRecord = { id: 'entry', roundId: 'round', status: 'matched', startTime: at, cursor: at,
    matchedAt: at, updatedAt: at, readings: [], sample: { id: source.id, source, basis: 'signal', groups: [],
      enteredAt: at, importedAt: at } };
  const round: PreEntryRound = { id: record.roundId, startedAt: at, updatedAt: at, state: 'complete',
    instantTrading: true, hours: 1, filters: [] };
  const rows = (round: PreEntryRound) => usdtFollowCampaigns({
    admitted: [{ record, round }], alerts: new Map(), enabled: false, active: 0,
    awaitingMail: 0, error: '', saving: false, setEnabled: async () => {},
  });
  expect(rows({ ...round, liveCapturedAt: at })[0]).toMatchObject({ notional: 200 });
  expect(rows({ ...round, liveCapturedAt: at })[0].liveEntry).toBeUndefined();
  const plan = freezeQualityPlan({ ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []),
    positionManagement: { version: QUALITY_POSITION_MANAGEMENT_VERSION, leverage: 7, notional: 333 } });
  const instantMonitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'frozen-plan', name: 'fixture', plan };
  expect(rows({ ...round, instantMonitor })[0].liveEntry).toBeUndefined();
  expect(rows({ ...round, liveCapturedAt: at, instantMonitor })[0].liveEntry)
    .toMatchObject({ capturedAt: at, notional: 333, leverage: 7, templateId: 'frozen-plan' });
  const instantPosition = { version: 1 as const, availableUsdt: 2000, marginPct: 5, leverage: 8 };
  const paper = { ...round, instantPosition, liveCapturedAt: at, instantMonitor };
  expect(rows(paper)[0]).toMatchObject({ notional: 800, leverage: 8 });
  expect(rows(paper)[0].liveEntry).toBeUndefined();
  expect(rows({...paper,instantPosition:{...instantPosition,liveBalanceIssue:'实盘可用金额为 0'}})[0].liveEntry).toBeUndefined();
  const live = { ...paper, instantPosition: { ...instantPosition, availableUsdt: 1234, balanceObservedAt: at } };
  expect(rows(live)[0].liveEntry).toMatchObject({ notional: 1234 * 0.05 * 8, leverage: 8 });
  expect(rows({ ...live, liveCapturedAt: undefined })[0].liveEntry).toBeUndefined();
  const altered = { ...instantMonitor, plan: { ...plan, positionManagement: { ...plan.positionManagement!, notional: 400 } } };
  expect(rows({ ...round, liveCapturedAt: at, instantMonitor: altered })[0].liveEntry).toBeUndefined();
});
it.each([
  { delay:19_000, recovered:false, expected:1 },
  { delay:120_000, recovered:false, expected:1 },
  { delay:120_001, recovered:false, expected:0 },
  { delay:19_000, recovered:true, expected:1 },
  { delay:120_001, recovered:true, expected:0 },
])('checks first capture at confirmation before sending a current-book limit buy ($delay ms, recovered=$recovered)', async ({delay,recovered,expected})=>{
  const now=Date.now(), detected=now-delay, signalTime=now-520_000;
  const source={id:'hit',symbol,exchange:'binance' as const,timeMs:signalTime,timeLabel:'',fallbackZone:'',
    instantCapture:{at:detected,page:recovered?'previous-page':instantCapturePage()}};
  const record:PreEntryRecord={id:'hit-row',roundId:'round',status:'matched',matchedAt:signalTime,updatedAt:now+1000,
    startTime:signalTime,cursor:signalTime,readings:[],sample:{id:'sample',source,basis:'signal',groups:[],importedAt:now,enteredAt:signalTime}};
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]),
    addition:fixedBudget,positionManagement:{version:QUALITY_POSITION_MANAGEMENT_VERSION,leverage:5,notional:100}});
  const round:PreEntryRound={id:'round',state:'complete',instantTrading:true,startedAt:detected,updatedAt:now,
    liveCapturedAt:detected,liveConfirmedAt:now,hours:1,filters:[],instantMonitor:{version:INSTANT_TEMPLATE_MONITOR,templateId:'plan',name:'plan',plan}};
  const tracking={admitted:[{round,record}],alerts:new Map(),enabled:false,active:0,awaitingMail:0,error:'',saving:false,setEnabled:async()=>{}};
  const row=usdtFollowCampaigns(tracking)[0];
  expect(row.actions[0].at).toBe(now);
  expect(row.admittedAt).toBe(now);
  expect(record.matchedAt).toBe(signalTime);
  const venue=exchange(), runner=createUsdtFollower(makeStore(file()),venue,owner,'hedge',detected-1);
  const clock=vi.spyOn(Date,'now').mockReturnValue(now);
  try {
    runner.ingest([row],now);await runner.tick(now);
    clock.mockReturnValue(now+1);
    runner.ingest([row],now+1);await runner.tick(now+1);
  } finally { clock.mockRestore(); }
  const sent=venue.order.mock.calls.filter(call=>call[3]);
  expect(sent).toHaveLength(expected);
  if (expected) {
    expect(sent[0][2].side).toBe('BUY');
    expect(sent[0][2].limitPrice).toBeUndefined();
  }
});

it('submits the first verified impulse open once, before the minute closes', async () => {
  const boundary=Math.floor(Date.now()/300_000)*300_000;
  const entry=boundary-20_000, eventId='impulse-'+'a'.repeat(32);
  const source={id:'opening-fixture',symbol,exchange:'binance' as const,timeMs:entry,timeLabel:'',fallbackZone:''};
  const record:PreEntryRecord={id:source.id,roundId:'round',status:'matched',startTime:entry,cursor:entry,
    matchedAt:entry,updatedAt:entry,readings:[],sample:{id:source.id,source,basis:'signal',groups:[],enteredAt:entry,importedAt:entry}};
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]),
    addition:fixedBudget,positionManagement:{version:QUALITY_POSITION_MANAGEMENT_VERSION,leverage:5,notional:100}});
  const round:PreEntryRound={id:'round',startedAt:entry,updatedAt:entry,state:'complete',instantTrading:true,
    liveCapturedAt:entry,hours:1,filters:[],instantMonitor:{version:INSTANT_TEMPLATE_MONITOR,templateId:'fixture',name:'fixture',plan}};
  const monitor={status:'open' as const,endTime:boundary,openingAdditionPreview:{at:boundary,quantity:10,price:4,round:1,line:3.9,detail:'opening'}};
  const fill={at:boundary,price:4,quantity:10,notional:40,structureEvidence:{guardPlus:{early_impulse_event:{
    impulse_id:eventId,available_at:boundary,fresh_until:boundary+300_000}}}};
  const decision={version:'binance-impulse-open-v1',fill};
  const build=(result:object)=>usdtFollowCampaigns({admitted:[{record,round}],alerts:new Map(),
    monitorResults:new Map([[record.id,result]])} as unknown as Parameters<typeof usdtFollowCampaigns>[0])[0];
  const venue=exchange(),runner=createUsdtFollower(makeStore(file()),venue,owner,'hedge',entry,venue.readCampaign);
  vi.useFakeTimers({toFake:['Date']});
  try {
    vi.setSystemTime(entry);
    runner.ingest([build(monitor)],entry);
    await runner.tick(entry);
    expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(1);
    vi.setSystemTime(boundary+250);
    const live=build({...monitor,openingImpulseDecision:decision});
    const action={action:'add',id:'add-'+eventId,at:boundary,notional:40,impulseFreshUntil:boundary+300_000};
    expect(live.actions).toContainEqual(action);
    expect(build({...monitor,pendingExit:{at:boundary},openingImpulseDecision:decision}).actions).toHaveLength(1);
    expect(build({...monitor,openingImpulseDecision:{...decision,fill:{...fill,quantity:0}}}).actions).toHaveLength(1);
    runner.ingest([live]); await runner.tick();
    const sent=()=>venue.order.mock.calls.filter(call=>call[3]);
    expect(sent()).toHaveLength(2);
    expect(sent()[1][2].side).toBe('BUY');
    vi.setSystemTime(boundary+60_000);
    const settled=build({...monitor,endTime:boundary+60_000,additionFills:[fill]});
    expect(settled.actions).toEqual(live.actions);
    runner.ingest([settled]); await runner.tick();
    expect(sent()).toHaveLength(2);
  } finally { vi.useRealTimers(); }
});

function exchange() {
  let id = 0;
  const orders = new Map<string, { id: string; order: UsdtOrder; at: number; symbol?: string }>();
  const readCampaign = vi.fn(async (anchor: { openingOrderId: string; positionSide: 'LONG' | 'BOTH' }): Promise<UsdtLiveCampaign> => {
    const ordersForCampaign = [...orders.values()].filter(row => Number(row.id) >= Number(anchor.openingOrderId));
    const opening = ordersForCampaign[0];
    if (!opening) throw Error('fixture opening order missing');
    let held = 0;
    let closedAt: number | undefined;
    const fills: UsdtCampaignFill[] = [];
    for (const row of ordersForCampaign) {
      const { side, quantity } = row.order;
      const units = quantityUnits(quantity, market.step);
      held += side === 'BUY' ? units : -units;
      fills.push({ id: row.id, orderId: row.id, at: row.at, side, quantity, positionQuantity: quantity,
        price: row.order.limitPrice ?? (side === 'BUY' ? '4.043' : '4.003'), action: row === opening ? 'open' : side === 'BUY' ? 'add' : 'reduce',
        commission: .02, commissionAsset: 'USDT', realized: side === 'SELL' ? .5 : 0 });
      if (!held) { closedAt = row.at; break; }
    }
    return { symbol, direction: 'long', asset: 'USDT', positionSide: anchor.positionSide, openedAt: opening.at,
      quantity: formatQuantity(held, market.step), fills, ...(closedAt ? { closedAt } : {}) };
  });
  return {
    readCampaign,
    account: vi.fn(async () => ({ id: '12345', mode: 'hedge' as const })),
    market: vi.fn(async () => market),
    book: vi.fn(async () => '4.003'),
    check: vi.fn(async () => undefined),
    prepareOpening: vi.fn<UsdtExchange['prepareOpening']>(async () => 10),
    mirrorFees: vi.fn<UsdtExchange['mirrorFees']>(async () => ({openingFeeUsdt:0.02,takerRate:0.0005})),
    heldUnits: vi.fn<UsdtExchange['heldUnits']>(async (target) => [...orders.values()]
      .filter(row => (row.symbol ?? symbol) === target.symbol)
      .reduce((held, row) => held + quantityUnits(row.order.quantity, market.step) * (row.order.side === 'BUY' ? 1 : -1), 0)),
    order: vi.fn<UsdtExchange['order']>(async (_market, _mode, order, send) => {
      if (send) orders.set(order.id, { id: String(++id), order, at: Date.now(), symbol: _market.symbol });
      const saved = orders.get(order.id);
      if (!saved) return;
      return { exchangeId: saved.id, terminal: true, fills: [{
        id: saved.id, quantity: quantityUnits(order.quantity, market.step), price: Number(order.limitPrice ?? (order.side === 'BUY' ? 4.043 : 4.003)),
        at: saved.at, commission: .02, commissionAsset: 'USDT', realized: order.side === 'SELL' ? .5 : 0,
      }] };
    }),
  } satisfies UsdtExchange & { readCampaign: typeof readCampaign };
}

it.each([
 {label:'原限时版',kind:MIRROR_DEADLINE_KIND,loss:undefined,schedule:undefined},
 {label:'零亏损门槛版',kind:MIRROR_LOSS_REVIEW_KIND,loss:undefined,schedule:undefined},
 {label:'可编辑亏损门槛版',kind:MIRROR_LOSS_REVIEW_KIND,loss:{version:MIRROR_LOSS_THRESHOLD_VERSION,unit:'usdt' as const,value:.5},schedule:undefined},
 {label:'三参数设置版',kind:MIRROR_LOSS_REVIEW_KIND,loss:{version:MIRROR_LOSS_THRESHOLD_VERSION,unit:'percent' as const,value:2},schedule:{version:MIRROR_REVIEW_SCHEDULE_VERSION,intervalHours:.25,endHours:12 as const}},
])('镜像一小时未成交时，不等模拟价格即由实际执行端发出无任何限价的全余仓卖出（$label）',async({kind,loss,schedule})=>{
  const m=60000,at=Math.floor(Date.now()/m)*m;
  let clock=at+59*m;
  const anchor={symbol,positionSide:'LONG' as const,openedAt:at,openingOrderId:'800',openingTradeId:'801'};
  const opener:UsdtCampaignFill={id:'801',orderId:'800',side:'BUY',at,quantity:'10.000',positionQuantity:'10.000',price:'4.000',action:'open',commission:0,commissionAsset:'USDT',realized:0};
  const actual:UsdtLiveCampaign={symbol,positionSide:'LONG',direction:'long',asset:'USDT',openedAt:at,quantity:'10.000',fills:[opener]};
  const read=vi.fn(async()=>structuredClone(actual)),venue=exchange();
  const monitor={version:INSTANT_TEMPLATE_MONITOR,templateId:'deadline-template',name:'镜像限时终止',plan:freezeQualityPlan({
    ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',5,[]),rule:undefined,
    holdingVetoes:[makeQualityHoldingVeto(kind,'>=',1,true,[],100,loss,schedule)],mirrorTakeProfit:{enabled:true,gainPct:2.5,sellPct:50}})};
  const runner=createUsdtFollower(makeStore(file()),venue,owner,'hedge',clock,read,()=>clock);
  const managed=(await runner.adopt(anchor,monitor))!,sample=binanceManualSample(managed),seed=binanceManualSeed(managed,sample);
  clock=at+60*m;
  const observed=await evaluateInstantMonitor(sample,monitor,clock,async(_row,from,to,p)=>Array.from({length:(to-from)/p.step},(_,i)=>({
    openTime:from+i*p.step,open:kind===MIRROR_LOSS_REVIEW_KIND?3.9:4,high:4,low:3.9,close:kind===MIRROR_LOSS_REVIEW_KIND?3.9:4,volume:1,takerBuyVolume:.5})),new AbortController().signal,seed,undefined,clock);
  expect(observed.status,observed.reason).toBe('open');expect(observed.pendingExit?.cause?.kind).toBe(kind);
  const advanced=binanceManualAdvance(managed,seed,observed)!;
  expect(advanced.decision?.kind).toBe('close');
  runner.updateManaged(binanceManualId(anchor),managed.revision,advanced.checkpoint,advanced.decision);
  venue.order.mockImplementationOnce(async(_market,_mode,order,send)=>{
    expect(send).toBe(true);expect(order.side).toBe('SELL');expect(order.quantity).toBe('10.000');expect(order.limitPrice).toBeUndefined();
    const fill:UsdtCampaignFill={...opener,id:'803',orderId:'802',side:'SELL',at:clock+1,price:'3.999',action:'reduce'};
    actual.fills.push(fill);actual.quantity='0';actual.closedAt=fill.at;
    return {exchangeId:fill.orderId,terminal:true,fills:[{...fill,quantity:10000,price:3.999}]};
  });
  await runner.tick();expect(venue.order).toHaveBeenCalledTimes(1);
  await runner.tick();expect(venue.order).toHaveBeenCalledTimes(1);
});

it('网页关闭后由执行器保留到期巡检，断网恢复且交易空闲后仅平实际余仓一次', async () => {
  const m=60000, at=Math.floor(Date.now()/m)*m;
  let clock=at, authorized=true, urgent=false;
  const anchor={symbol,positionSide:'LONG' as const,openedAt:at,openingOrderId:'800',openingTradeId:'801'};
  const open:UsdtCampaignFill={id:'801',orderId:'800',side:'BUY',at,quantity:'7.000',positionQuantity:'7.000',
    price:'4.000',action:'open',commission:0,commissionAsset:'USDT',realized:0};
  const actual:UsdtLiveCampaign={symbol,positionSide:'LONG',direction:'long',asset:'USDT',openedAt:at,quantity:'7.000',fills:[open]};
  const store=makeStore(file()), venue=exchange();
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,async()=>structuredClone(actual),()=>clock);
  const plan=freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',5,[]),rule:undefined,
    holdingVetoes:[makeQualityHoldingVeto(MIRROR_DEADLINE_KIND,'>=',1)],mirrorTakeProfit:{enabled:true,gainPct:2.5,sellPct:50}});
  await runner.adopt(anchor,{version:INSTANT_TEMPLATE_MONITOR,templateId:'frozen',name:'原模板',plan});
  const idle=runner.auditIdle.bind(runner);
  vi.spyOn(runner,'auditIdle').mockImplementation(()=>!urgent && idle());
  const positions=vi.fn(async()=>({observedAt:clock,positions:[{symbol,positionSide:anchor.positionSide,direction:'long' as const,
    quantity:actual.quantity,entryPrice:'4',markPrice:'4',unrealizedPnl:'0',updatedAt:at}]}));
  const replay=vi.fn<Parameters<typeof createNativeExitAudit>[5]>(async (sample,monitor,_buy,end,signal,base,liveAt)=>{
    expect(sample.exitAudit).toBe(true);
    return evaluateInstantMonitor(sample,monitor,end,async(_row,from,to,p)=>Array.from({length:(to-from)/p.step},(_,i)=>({
      openTime:from+i*p.step,open:4,high:4,low:4,close:4,volume:1,takerBuyVolume:.5})),signal,base,undefined,liveAt);
  });
  const start=()=>createNativeExitAudit(store,runner,positions,()=>({authorized,epoch:1}),()=>clock,replay);
  let audit=start();
  await audit.poll(); expect(positions).not.toHaveBeenCalled();
  clock=at+62*m;
  authorized=false; await audit.poll(); expect(positions).not.toHaveBeenCalled();
  authorized=true; urgent=true; await audit.poll(); expect(positions).not.toHaveBeenCalled();
  urgent=false;
  positions.mockRejectedValueOnce(Error('network timeout'));
  await audit.poll(); expect(audit.describe().due).toBe(at+EXIT_AUDIT_PERIOD);
  audit.stop(); audit=start();
  replay.mockImplementationOnce(async (...args)=>{authorized=false; await audit.poll(); args[4].throwIfAborted(); throw Error('未中止');});
  await audit.poll(); expect(venue.order).not.toHaveBeenCalled();
  authorized=true; clock+=m;
  venue.order.mockImplementationOnce(async (_market,_mode,order,send)=>{
    expect(send).toBe(true);expect(order).toMatchObject({side:'SELL',quantity:'7.000'});expect(order.limitPrice).toBeUndefined();
    const fill:UsdtCampaignFill={...open,id:'803',orderId:'802',side:'SELL',at:clock,action:'reduce'};
    actual.fills.push(fill);actual.quantity='0';actual.closedAt=clock;
    return {exchangeId:'802',terminal:true,fills:[{...fill,quantity:7000,price:4}]};
  });
  await audit.poll();
  await vi.waitFor(()=>expect(venue.order).toHaveBeenCalledTimes(1));
  await runner.tick(); await audit.poll();
  expect(venue.order).toHaveBeenCalledTimes(1);expect(audit.describe().due).toBe(clock+EXIT_AUDIT_PERIOD);
});

it('手动多仓解除后保持仅映射，重启及迟到指令不能接管，重新添加从实际余仓起算', async () => {
  const minute = 60_000, at = Math.floor(Date.now() / minute) * minute;
  let now = at;
  const anchor = { symbol, positionSide: 'LONG' as const, openedAt: at - minute, openingOrderId: '200', openingTradeId: '201' };
  const open: UsdtCampaignFill = { id:'201', orderId:'200', side:'BUY', at:anchor.openedAt, quantity:'10', positionQuantity:'10',
    price:'4', action:'open', commission:0, commissionAsset:'USDT', realized:0 };
  const actual: UsdtLiveCampaign = { symbol, positionSide:'LONG', direction:'long', asset:'USDT', openedAt:open.at, quantity:'10', fills:[open] };
  const monitor = { version:INSTANT_TEMPLATE_MONITOR, templateId:'manual', name:'原模板', plan:freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 5, [])) };
  const venue = exchange(), name = file(), store = makeStore(name);
  const create = (s: typeof store) => createUsdtFollower(s, venue, owner, 'hedge', at, async () => structuredClone(actual), () => now);
  const first = create(store), id = binanceManualId(anchor);
  const active = (await first.adopt(anchor, monitor, store.controlRevision(), {}))!;
  store.savePositionControl('tp', {id:'tp', target:{campaignId:id}, steps:[{state:'done'}]}, true);
  first.setManualMonitoring(id, 0);
  expect(store.pendingPositionControls()).toEqual([]);
  expect(store.snapshot().tables.position_controls).toHaveLength(1);
  const restarted = create(makeStore(name));
  expect(restarted.mappingOnly()).toEqual([{id,revision:1}]);
  expect(restarted.managed()).toEqual([]);
  await expect(restarted.adopt(anchor, monitor, store.controlRevision(), {})).rejects.toThrow();
  await expect(restarted.adopt(anchor, monitor)).rejects.toThrow();
  const oldSeed = binanceManualSeed(active, binanceManualSample(active));
  expect(() => restarted.updateManaged(id, active.revision, oldSeed)).toThrow();
  actual.fills.push({...open,id:'203',orderId:'202',at:at+minute,action:'add',quantity:'10',positionQuantity:'10',price:'6'},
    {...open,id:'205',orderId:'204',at:at+2*minute,action:'reduce',side:'SELL',quantity:'5',positionQuantity:'5',price:'7',realized:10});
  actual.quantity = '15';
  now = at+4*minute+500;
  await restarted.tick(now);
  expect(venue.order).not.toHaveBeenCalled();
  const fresh = (await restarted.adopt(anchor, monitor, store.controlRevision(), {detachedRevision:1}))!;
  expect(fresh).toMatchObject({entryPrice:5,entryQuantity:15,realizedBefore:10,selectionRevision:2,monitoringFrom:at+5*minute});
  expect(binanceManualSeed(fresh,binanceManualSample(fresh))).toMatchObject({remainingCost:75,remainingQuantity:15,entryTime:at+5*minute,realizedPnl:0});
  expect(() => restarted.setManualMonitoring(id, 0)).toThrow();
  expect(restarted.updateManaged(id, active.revision, oldSeed)).toBe(fresh);
  expect(fresh.checkpoint).toBeUndefined();
  expect(venue.order).not.toHaveBeenCalled();
});

it('接手币安手动首仓后用冻结卖出条件，按实际部分成交续算，重启后平掉实际余仓', async () => {
  const m = 60_000, at = Math.floor(Date.now() / m) * m;
  const anchor = { symbol, positionSide: 'LONG' as const, openedAt: at - 50_123, openingOrderId: '200', openingTradeId: '201' };
  let clock = at;
  const opener: UsdtCampaignFill = { id: '201', orderId: '200', side: 'BUY', at: anchor.openedAt,
    quantity: '10.000', positionQuantity: '10.000', price: '4.000', action: 'open', commission: .01, commissionAsset: 'USDT', realized: 0 };
  const actual: UsdtLiveCampaign = { symbol, positionSide: 'LONG', direction: 'long', asset: 'USDT',
    openedAt: anchor.openedAt, quantity: '10.000', fills: [opener] };
  const read = vi.fn(async () => structuredClone(actual));
  const venue = exchange(), name = file();
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'frozen-plan', name: '原方案',
    plan: freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 5, []),addition:fixedBudget}) };
  const runner = createUsdtFollower(makeStore(name), venue, owner, 'hedge', at, read, () => clock);
  const managed = (await runner.adopt(anchor, monitor))!;
  const id = binanceManualId(anchor);
  expect(managed).toMatchObject({ anchor, entryPrice: 4, entryQuantity: 10, monitor });
  expect(await runner.adopt(anchor, { ...monitor, name: '第二个浏览器传了不同模板' })).toMatchObject({ monitor });
  expect(venue.check).toHaveBeenCalledWith(market, 'hedge', 10000, 4, false, 0, 'existing-position', undefined);
  expect(venue.order).not.toHaveBeenCalled();
  const sample = binanceManualSample(managed);
  const seed = binanceManualSeed(managed, sample);
  const add = { at: at + m, price: 4.25, quantity: 5, notional: 21.25, direction: '>' as const,
    reading: 2, threshold: 1, label: '加仓规则', metric: 'CDA', scanFrom: at, barOpenTime: at };
  clock = at + 2*m;
  const addition = binanceManualAdvance(managed, seed, { ...seed, endTime: clock, additionFill: add, additionFills: [add] })!;
  runner.updateManaged(id, managed.revision, addition.checkpoint, addition.decision);
  venue.order.mockImplementationOnce(async (_market, _mode, order, send) => {
    expect(send).toBe(true);
    expect(order.side).toBe('BUY');
    const fill = { id: '203', orderId: '202', side: 'BUY' as const, at: clock + 310,
      quantity: '2.000', positionQuantity: '2.000', price: '4.003', action: 'add' as const,
      commission: .02, commissionAsset: 'USDT', realized: 0 };
    actual.fills.push(fill);
    actual.quantity = '12';
    return { exchangeId: fill.orderId, terminal: true, fills: [{ ...fill, price: Number(fill.price), quantity: 2000 }] };
  });
  await runner.tick();
  const resumed = createUsdtFollower(makeStore(name), venue, owner, 'hedge', at, read, () => clock);
  const position = resumed.managed()[0].position;
  expect(position.checkpoint).toMatchObject({ remainingQuantity: 12, remainingCost: expect.closeTo(48.006),
    additionFills: [{ ...add, price: 4.003, quantity: 2, notional: 8.006 }] });
  expect(position.pending).toBeUndefined();
  clock = at + 4*m;
  const observed = await evaluateInstantMonitor(sample, monitor, clock, async (_row, from, to, plan) =>
    Array.from({ length: (to - from) / plan.step }, (_, i) => ({
      openTime: from + i*plan.step, open: 4.05, high: 4.08, low: 3.7, close: 3.75, volume: 1, takerBuyVolume: .5,
    })), new AbortController().signal, position.checkpoint, undefined, clock);
  expect(observed).toMatchObject({ status: 'closed', entryPrice: 4, endPrice: 3.8 });
  const closing = binanceManualAdvance(position, position.checkpoint!, observed)!;
  resumed.updateManaged(id, position.revision, closing.checkpoint, closing.decision);
  resumed.updateManaged(id, position.revision, closing.checkpoint, closing.decision);
  venue.order.mockImplementationOnce(async (_market, _mode, order, send) => {
    expect(send).toBe(true);
    const fill = { id: '205', orderId: '204', side: 'SELL' as const, at: clock + 101,
      quantity: '12.000', positionQuantity: '12.000', price: '3.790', action: 'reduce' as const,
      commission: .02, commissionAsset: 'USDT', realized: -2.526 };
    actual.fills.push(fill);
    actual.quantity = '0';
    actual.closedAt = fill.at;
    return { exchangeId: fill.orderId, terminal: true,
      fills: [{ ...fill, price: Number(fill.price), quantity: quantityUnits(order.quantity, market.step) }] };
  });
  await resumed.tick();
  expect(venue.order.mock.calls.map(([, , order]) => [order.side, order.quantity])).toEqual([['BUY', '5.255'], ['SELL', '12.000']]);
  expect(resumed.statuses()[0]).toMatchObject({ state: 'closed', quantity: 0 });
  expect(resumed.managedArchive(id)).toMatchObject({ monitor, exitReason: expect.stringContaining('回撤') });
  expect(resumed.managed()).toHaveLength(0);
});

it('switches a confirmed live campaign without sending orders and refuses updates from an older plan', async () => {
  const minute = 60_000, clock = Math.floor(Date.now() / minute) * minute + 15_000;
  const anchor = { symbol, positionSide: 'LONG' as const, openedAt: clock - 30_000, openingOrderId: '500', openingTradeId: '501' };
  const actual: UsdtLiveCampaign = { symbol, positionSide: 'LONG', direction: 'long', asset: 'USDT', openedAt: anchor.openedAt,
    quantity: '10.000', fills: [{ id: '501', orderId: '500', side: 'BUY', at: anchor.openedAt, quantity: '10.000',
      positionQuantity: '10.000', price: '4.000', action: 'open', commission: .01, commissionAsset: 'USDT', realized: 0 }] };
  const read = vi.fn(async () => structuredClone(actual));
  const venue = exchange(), name = file();
  const runner = createUsdtFollower(makeStore(name), venue, owner, 'hedge', clock, read, () => clock);
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'before', name: '原方案',
    plan: freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 5, []),addition:fixedBudget}) };
  const target = { ...monitor, templateId: 'after', name: '新方案', plan: freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, [])) };
  await runner.adopt(anchor, monitor);
  const id = binanceManualId(anchor);
  const switched = await runner.runPositionControl(() => runner.switchManaged(id, 0, target));
  const through = Math.ceil(clock / minute) * minute;
  expect(switched).toMatchObject({ monitor: target, planEpoch: 1, checkpoint: { endTime: through, initialNotional: 40,
    instantMonitorSwitches: [{ from: monitor, to: target, effectiveAt: through }] } });
  const replayed = runner.updateManaged(id, switched.revision, switched.checkpoint!);
  expect(replayed.revision).toBe(switched.revision);
  await expect(runner.switchManaged(id, 0, monitor)).rejects.toThrow('已在别处切换');
  actual.quantity = '11';
  await expect(runner.switchManaged(id, 1, monitor)).rejects.toThrow('数量已变化');
  expect(runner.managed()[0].position.monitor).toEqual(target);
  expect(createUsdtFollower(makeStore(name), venue, owner, 'hedge', clock, read, () => clock).managedArchive(id))
    .toMatchObject({ monitor: target, switches: [{ from: monitor, to: target }] });
  expect(venue.order).not.toHaveBeenCalled();
});

it('takes over a followed trade in place using its Binance remainder, counts orders with fills, and ignores old signals', async () => {
  const m = 60_000, now = Math.floor(Date.now() / m)*m + 10_000, openedAt = now - 20*m;
  let clock = now;
  const makeFill = (id: string, orderId: string, at: number, action: UsdtCampaignFill['action'], q: number, price: number, realized = 0): UsdtCampaignFill => ({
    id, orderId, at, side: action === 'reduce' ? 'SELL' : 'BUY', price: String(price), quantity: String(q), positionQuantity: String(q),
    action, commission: .01, commissionAsset: 'USDT', realized,
  });
  const initial = makeFill('700', '800', openedAt, 'open', 10, 4);
  const add1 = makeFill('701', '801', openedAt + m, 'add', 2, 5);
  const add2 = makeFill('702', '801', openedAt + m + 1, 'add', 3, 5);
  const add3 = makeFill('703', '802', openedAt + 2*m, 'add', 5, 6);
  const cut = makeFill('704', '804', openedAt + 4*m, 'reduce', 5, 8, 16.25);
  const actual: UsdtLiveCampaign = { symbol, positionSide: 'LONG', direction: 'long', asset: 'USDT', openedAt, quantity: '15', fills: [initial, add1, add2, add3, cut] };
  const anchor = { symbol, positionSide: 'LONG' as const, openedAt, openingTradeId: initial.id, openingOrderId: initial.orderId };
  const order = (...fills: UsdtCampaignFill[]): UsdtOrder => ({ id: fills[0].orderId, exchangeId: fills[0].orderId, side: fills[0].side,
    terminal: true, quantity: String(fills.reduce((sum, f) => sum + Number(f.quantity), 0)),
    fills: fills.map(fill => ({ ...fill, quantity: quantityUnits(fill.quantity, market.step), price: Number(fill.price) })),
  });
  const storeFile = file(), store = makeStore(storeFile), venue = exchange();
  const followed = campaign(openedAt), id = followed.id;
  followed.actions.push({ id: 'add-1', action: 'add', at: add1.at, notional: 25 }, { id: 'add-2', action: 'add', at: add3.at, notional: 30 },
    { id: 'add-3', action: 'add', at: openedAt + 3*m, notional: 30 }, { id: 'mirror', action: 'mirror', at: cut.at, fraction: .5 });
  store.save({ campaign: followed, status: { id, symbol, state: 'tracking' }, skipped: ['add-3'],
    orders: { open: order(initial), 'add-1': order(add1, add2), 'add-2': order(add3), mirror: order(cut) } });
  const read = async () => structuredClone(actual);
  const readPositions = async () => ({ observedAt: clock, positions: [{ symbol, positionSide: 'LONG' as const,
    direction: 'long' as const, quantity: actual.quantity, entryPrice: '4.75', markPrice: '8', unrealizedPnl: '48.75', updatedAt: clock }] });
  const makeRunner = (from: ReturnType<typeof makeStore>) => createUsdtFollower(from, venue, owner, 'hedge', openedAt, read, () => clock, undefined, readPositions);
  const runner = makeRunner(store);
  const original = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'fixture', name: '跟单原方案', plan: freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 5, []),addition:fixedBudget}) };
  const target = { ...original, templateId: 'next', name: '接续方案', plan: freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, [])) };
  await expect(runner.switchFollowMonitor(id, { ...anchor, openingTradeId: '999' }, 0, target)).rejects.toThrow('首仓编号');
  const allowedOrigin = 'https://fixture.test', token = 'b'.repeat(64);
  const server = serveUsdtFollower({ owner, token, exchange: venue, store, mode: 'hedge', startedAt: openedAt, allowedOrigin, port: 0,
    positionReader: { positions: readPositions, invalidate: () => {}, history: async () => ({ fills: actual.fills, openedAt }) },
    campaignReader: async () => ({ observedAt: clock, campaigns: [await read()] }), managedClock: () => clock,
    positionRequest: async () => { throw Error('fixture requires no Binance requests'); } });
  await once(server, 'listening');
  const send = async (body: Record<string, unknown>) => fetch('http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/usdt-follow/safe', {
    method: 'POST', headers: { Origin: allowedOrigin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner, ...body }),
  });
  const command = { command: 'follow-monitor-switch', id, anchor, planEpoch: 0, monitor: target, original, followBasisVersion: USDT_FOLLOW_MONITOR_BASIS };
  let switched: Awaited<ReturnType<typeof runner.switchFollowMonitor>>;
  try {
    expect(await (await send({ command: 'status' })).json()).toMatchObject({ followMonitorSwitch: USDT_FOLLOW_MONITOR_BASIS });
    expect((await send(command)).status).toBe(400);
    const response = await send({ ...command, confirmed: true });
    const converted = await response.json();
    expect(response.ok, JSON.stringify(converted)).toBe(true);
    switched = converted.position;
    expect(await (await send({ command: 'manual-monitor-status' })).json()).toMatchObject({ positions: [] });
    expect(await (await send({ command: 'manual-monitor-status', followBasisVersion: USDT_FOLLOW_MONITOR_BASIS })).json())
      .toMatchObject({ positions: [{ position: switched, status: { id } }] });
    expect(await (await send({ command:'position-campaigns', since: openedAt, open: [] })).json())
      .toMatchObject({ campaigns: [{ followId: id, management: { monitor: target } }] });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  const effectiveAt = Math.ceil(now / m)*m;
  const basis = { version: USDT_FOLLOW_MONITOR_BASIS, effectiveAt, carriedAdditions: 2, entryPrice: 4.75, quantity: 15, realizedBefore: 16.25 };
  expect(switched).toMatchObject({ anchor, entryPrice: 4.75, entryQuantity: 15, planEpoch: 1, followBasis: basis,
    checkpoint: { endTime: effectiveAt, initialNotional: 71.25, realizedPnl: 0, instantMonitorSwitches: [{ from: original, to: target, followBasis: basis }] } });
  expect(switched.checkpoint?.additionFills).toBeUndefined();
  const refreshed = makeRunner(makeStore(storeFile));
  expect(refreshed.managed()).toEqual([]);
  expect(refreshed.managed(true)[0].position).toEqual(switched);
  refreshed.ingest([{ ...followed, actions: [...followed.actions, { id: 'close', action: 'close', at: now }] }]);
  await refreshed.tick();
  expect(venue.order).not.toHaveBeenCalled();
  expect(refreshed.statuses().find(row => row.id === id)?.paperCheck?.items.find(item => item.kind === 'exit')?.detail).toContain('已切换持仓方案');
  expect(refreshed.managedArchive(id)).toMatchObject({ monitor: target, switches: [{ from: original, to: target }] });
  const raw = new DatabaseSync(storeFile, {readOnly:true});
  try {
    const saved = JSON.parse(String(raw.prepare('SELECT payload FROM campaigns WHERE id=?').get(id)?.payload));
    expect(saved.status.state).toBe('ignored');
    expect(saved.managed).toBeUndefined();
  } finally { raw.close(); }
  const sample = binanceManualSample(switched), checkpoint = binanceManualSeed(switched, sample);
  const openingAt=Math.ceil((effectiveAt+m)/300_000)*300_000;
  const openingFill={at:openingAt,price:5,quantity:5,notional:25,structureEvidence:{guardPlus:{early_impulse_event:{
    impulse_id:'impulse-'+'b'.repeat(32),available_at:openingAt,fresh_until:openingAt+300_000}}}} as NonNullable<typeof checkpoint.additionFill>;
  const openingObserved={...checkpoint,endTime:openingAt,openingImpulseDecision:{version:'binance-impulse-open-v1' as const,fill:openingFill}};
  const openingAdvance=binanceManualAdvance(switched,checkpoint,openingObserved);
  expect(openingAdvance?.decision).toMatchObject({kind:'add',action:{id:'managed-'+switched.revision,at:openingAt,notional:25}});
  expect(openingAdvance?.checkpoint).toMatchObject({endTime:openingAt,entryPrice:4.75});
  expect(openingAdvance?.checkpoint.additionFills).toBeUndefined();
  expect(openingAdvance?.checkpoint).not.toHaveProperty('openingImpulseDecision');
  expect(binanceManualAdvance({...switched,followBasis:undefined},checkpoint,openingObserved)?.decision).toBeUndefined();
  expect(sample).toMatchObject({ enteredAt: effectiveAt, binanceEntry: { price: 4.75, quantity: 15, orderId: initial.orderId } });
  const simulatedExit = await evaluateInstantMonitor(sample, target, effectiveAt + m, async (_source, from, to, plan) =>
    Array.from({ length: (to - from) / plan.step }, (_, i) => ({ openTime: from + i * plan.step, open: 4.75,
      high: 4.8, low: 4.5, close: 4.6, volume: 1, takerBuyVolume: .5 })), new AbortController().signal, checkpoint);
  expect(simulatedExit).toMatchObject({ status: 'closed', entryPrice: 4.75, entryTime: effectiveAt, endPrice: expect.closeTo(4.6075), followBasis: basis });
  clock = effectiveAt + m;
  const mirror = { at: effectiveAt, price: 8, fraction: .5, gainPct: 68, atOpen: false };
  const next = binanceManualAdvance(switched, checkpoint, { ...checkpoint, endTime: clock, mirrorFill: mirror })!;
  expect(() => refreshed.updateManaged(id, switched.revision, next.checkpoint, next.decision, 1)).toThrow('更新网页');
  refreshed.updateManaged(id, switched.revision, next.checkpoint, next.decision, 1, USDT_FOLLOW_MONITOR_BASIS);
  venue.order.mockImplementationOnce(async (_market, _mode, sent, send) => {
    expect(send).toBe(true);
    expect(sent).toMatchObject({side:'SELL',quantity:'7.500'});
    const fill = makeFill('705', '805', clock + 500, 'reduce', 7.5, 8, 24.375);
    actual.fills.push(fill);
    actual.quantity = '7.5';
    return {exchangeId:fill.orderId,terminal:true,fills:[{...fill,quantity:7500,price:8}]};
  });
  await refreshed.tick();
  expect(venue.order).toHaveBeenCalledTimes(1);
  expect(refreshed.managed(true)[0].position.checkpoint).toMatchObject({mirrorFill:{fraction:.5},remainingQuantity:7.5,realizedPnl:24.375});
  await expect(refreshed.switchFollowMonitor(id, anchor, 0, original)).rejects.toThrow('已在别处切换');
  const again = await refreshed.switchFollowMonitor(id, anchor, 1, original);
  expect(again.followBasis).toMatchObject({carriedAdditions:2,quantity:7.5,realizedBefore:40.625});
});

it('continues the frozen monitor from the real quantity and realized PnL after an exchange reduction', async () => {
  const at = Date.now(), anchor = { symbol, positionSide: 'LONG' as const, openedAt: at - 50_123,
    openingOrderId: '200', openingTradeId: '201' };
  const opener: UsdtCampaignFill = { id:'201', orderId:'200', side:'BUY', at:anchor.openedAt,
    quantity:'10', positionQuantity:'10', price:'4', action:'open', commission:0, commissionAsset:'USDT', realized:0 };
  const actual: UsdtLiveCampaign = { symbol, positionSide:'LONG', direction:'long', asset:'USDT',
    openedAt:anchor.openedAt, quantity:'10', fills:[opener] };
  const venue = exchange();
  const monitor = { version:INSTANT_TEMPLATE_MONITOR, templateId:'frozen-plan', name:'原方案',
    plan:freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 5, [])) };
  const runner = createUsdtFollower(makeStore(file()), venue, owner, 'hedge', at,
    async()=>structuredClone(actual), ()=>at, ()=>[], async()=>({ observedAt:at, positions:[] }));
  await runner.adopt(anchor,monitor);
  actual.fills.push({ ...opener, id:'203', orderId:'202', at, side:'SELL', action:'reduce',
    quantity:'4', positionQuantity:'4', price:'4.25', realized:1 });
  actual.quantity = '6';
  await runner.tick(at);
  const [{ position, status }] = runner.managed();
  expect(status).toMatchObject({state:'tracking',quantity:6,realizedUsdt:1});
  expect(position.monitor).toEqual(monitor);
  expect(binanceManualSeed(position,binanceManualSample(position))).toMatchObject({
    initialNotional:40,remainingQuantity:6,remainingCost:24,realizedPnl:1,
  });
  expect(venue.order).not.toHaveBeenCalled();
});

it('按方案的 U 本位名义额下首仓，使用逐笔成交跟随镜像、加仓、手动减仓和清仓', async () => {
  const at = Date.now(), store = makeStore(file()), venue = exchange();
  const runner = createUsdtFollower(store, venue, owner, 'hedge', at, venue.readCampaign);
  const open = campaign(at);
  runner.ingest([open], at);
  await runner.tick(at);
  expect(venue.order.mock.calls[0][2]).toMatchObject({ quantity: '24.734', side: 'BUY' });
  expect(Number(venue.order.mock.calls[0][2].quantity) * 4.003).toBeLessThanOrEqual(100);
  for (const action of [
    { id: 'mirror', at: at + 1, action: 'mirror', fraction: .4 },
    { id: 'add-1', at: at + 2, action: 'add', notional: 40 },
    { id: 'support-1', at: at + 3, action: 'support-reduction', fraction: .2 },
    { id: 'manual-1', at: at + 4, action: 'manual-reduction', fraction: .5 },
    { id: 'close', at: at + 5, action: 'close' },
  ] as const) {
    open.actions.push(action);
    runner.ingest([structuredClone(open)], at + 5);
    await runner.tick(at + 5);
  }
  expect(venue.order.mock.calls.map(([, , order]) => [order.side, order.quantity])).toEqual([
    ['BUY', '24.734'], ['SELL', '9.893'], ['BUY', '9.893'], ['SELL', '4.946'], ['SELL', '9.894'], ['SELL', '9.894'],
  ]);
  expect(runner.statuses()[0]).toMatchObject({ state: 'closed', quantity: 0, realizedUsdt: 2 });
  expect(runner.statuses()[0].executions).toHaveLength(6);
  // live-close-fastlane-v1: the close reconciles its fills once (before: once more after check()).
  expect(venue.readCampaign).toHaveBeenCalledTimes(5);
});

it('确认超时只按原订单号对账，重启后也只发一次', async () => {
  const at = Date.now(), name = file(), store = makeStore(name), venue = exchange();
  const original = venue.order.getMockImplementation()!;
  venue.order.mockImplementationOnce(async (...args) => { await original(...args); return undefined; });
  const runner = createUsdtFollower(store, venue, owner, 'hedge', at);
  runner.ingest([campaign(at)], at);
  await runner.tick(at);
  expect(runner.statuses()[0].state).toBe('blocked');
  const recovered = createUsdtFollower(makeStore(name), venue, owner, 'hedge', at + 10);
  await recovered.tick(at + 10);
  expect(venue.order.mock.calls.map(([, , order, send]) => [order.id, send])).toEqual([
    [venue.order.mock.calls[0][2].id, true], [venue.order.mock.calls[0][2].id, false],
  ]);
  expect(recovered.statuses()[0]).toMatchObject({ state: 'tracking', quantity: 24.734 });
});

it('核实原首仓后，买单回报不明仍可市价只减仓，重启继续按原单号对账', async () => {
  const at = Date.now(), name = file(), venue = exchange();
  const original = venue.order.getMockImplementation()!;
  const signal = campaign(at);
  const addId = usdtOrderId(owner, signal.id, 'add-1');
  const closeId = usdtOrderId(owner, signal.id, 'close');
  let canReadBuy = false, sentClose = false;
  venue.order.mockImplementation(async (...args) => {
    const [, , order, send] = args;
    if (order.id === addId) return canReadBuy ? { terminal: true, fills: [] } : undefined;
    const report = await original(...args);
    if (order.id === closeId && send) { sentClose = true; return undefined; }
    return report;
  });
  const runner = createUsdtFollower(makeStore(name), venue, owner, 'one-way', at, venue.readCampaign);
  runner.ingest([signal], at);
  await runner.tick(at);
  const actions: UsdtFollowCampaign['actions'] = [...signal.actions, { id: 'add-1', action: 'add', at: at + 1000, notional: 50 }];
  runner.ingest([{ ...signal, actions }], at + 1000);
  await runner.tick(at + 1000);
  runner.ingest([{ ...signal, actions: [...actions, { id: 'close', action: 'close', at: at + 5000 }] }], at + 5000);
  await runner.tick(at + 5000);
  expect(sentClose).toBe(true);
  expect(venue.check).toHaveBeenLastCalledWith(market, 'one-way', 24734, 4.043, false, 0, undefined, undefined, addId, undefined, undefined, true);
  expect(venue.order.mock.calls.find(([, , order]) => order.id === closeId)?.[2]).toMatchObject({ side: 'SELL', quantity: '24.734' });
  const recovered = createUsdtFollower(makeStore(name), venue, owner, 'one-way', at + 6000, venue.readCampaign);
  await recovered.tick(at + 6000);
  expect(venue.order.mock.calls.at(-1)?.slice(2)).toEqual([expect.objectContaining({ id: closeId }), false]);
  expect(recovered.statuses()[0]).toMatchObject({ state: 'blocked', quantity: 0, issue: expect.stringContaining('买单回报') });
  canReadBuy = true;
  await recovered.tick(at + 7000);
  expect(venue.order.mock.calls.at(-1)?.slice(2)).toEqual([expect.objectContaining({ id: addId }), false]);
  expect(recovered.statuses()[0]).toMatchObject({ state: 'closed', quantity: 0 });
  expect(venue.order.mock.calls.filter(([, , order, send]) => send && order.id === addId)).toHaveLength(1);
  expect(venue.order.mock.calls.filter(([, , order, send]) => send && order.side === 'SELL')).toHaveLength(1);
});

it.each(['add', 'close'] as const)('同价同量重开后，旧战役的 %s 操作停在首仓身份核对', async kind => {
  const at = Date.now(), venue = exchange();
  const reader = vi.fn(async (anchor: Parameters<typeof venue.readCampaign>[0]) => {
    const old = await venue.readCampaign(anchor);
    return { ...old, fills: [{ ...old.fills[0], orderId: '900', id: '901' }] };
  });
  const runner = createUsdtFollower(makeStore(file()), venue, owner, 'hedge', at, reader);
  const open = campaign(at);
  runner.ingest([open], at);
  await runner.tick(at);
  const action: UsdtFollowCampaign['actions'][number] = kind === 'add'
    ? { id: 'add-1', at: at + 1000, action: 'add', notional: 25 }
    : { id: 'close', at: at + 1000, action: 'close' };
  runner.ingest([{ ...open, actions: [...open.actions, action] }], at + 1000);
  await runner.tick(at + 1000);
  expect(reader).toHaveBeenCalledOnce();
  expect(venue.order).toHaveBeenCalledOnce();
  expect(runner.statuses()[0]).toMatchObject({ state: 'blocked', issue: expect.stringContaining('另一笔首仓') });
});

it('排除历史开仓、非币安来源和重复输入，暂停后仍处理已持仓的退出', async () => {
  const at = Date.now(), venue = exchange();
  const runner = createUsdtFollower(makeStore(file()), venue, owner, 'hedge', at, venue.readCampaign);
  runner.ingest([campaign(at - 1)], at);
  expect(runner.statuses()).toEqual([]);
  runner.ingest([{ ...campaign(at, { symbol, exchange: 'okx' }), id: 'fish-instant-other' }], at);
  await runner.tick(at);
  expect(venue.order).not.toHaveBeenCalled();
  const open = campaign(at);
  runner.ingest([open], at);
  await runner.tick(at);
  runner.ingest([open], at);
  await runner.tick(at);
  runner.pauseNewOrders();
  runner.ingest([{ ...open, actions: [...open.actions, { id: 'close', at: at + 1, action: 'close' }] }], at + 1);
  await runner.tick(at + 1);
  expect(venue.order.mock.calls.map(([, , order]) => order.side)).toEqual(['BUY', 'SELL']);
});

it('即时买入以市价单下单，旧账本残留的限价字段不再作为价格发送', async () => {
  const request = vi.fn(async (..._: unknown[]) => ({ orderId: '42', executedQty: '0', origQty: '3.010', symbol,
    clientOrderId: 'fixture', side: 'BUY', positionSide: 'LONG', status: 'NEW' }));
  const exchange = createUsdtExchange(request);
  await exchange.order(market, 'hedge', { id: 'fixture', side: 'BUY', limitPrice:'4.043', quantity: '3.010', terminal: false }, true);
  await exchange.order(market, 'hedge', { id: 'fixture', side: 'BUY', quantity: '3.010', terminal: false }, true);
  for (const call of request.mock.calls.filter(call => call[0] === 'POST')) expect(call).toEqual(['POST', '/fapi/v1/order', {
    symbol, side: 'BUY', positionSide: 'LONG', type: 'MARKET', quantity: '3.010', newClientOrderId: 'fixture', newOrderRespType: 'RESULT',
  }]);
});

it.each([-2027, -4131])('币安明确拒单（代码 %i）时立即结束该委托，不再无限按原编号查询', async code => {
  const request = vi.fn(async (method: string) => {
    if (method === 'POST') throw new UsdtApiError(400, code);
    throw new UsdtApiError(400, -2013);
  });
  const reply = await createUsdtExchange(request).order(market, 'hedge', { id: 'veil-x', side: 'SELL', quantity: '3.010', terminal: false }, true);
  expect(reply).toMatchObject({ terminal: true, fills: [] });
  expect(request).toHaveBeenCalledOnce();
});

it('60 秒后反复核对原编号、持仓和成交，只接受有订单身份的成交', async () => {
  const at = Date.now(), order: UsdtOrder = { id:'veil-x', side:'BUY', quantity:'3.010', terminal:false, sentAt:at - 70_000 };
  const execution = { symbol, orderId:'42', id:'123', price:'4', time:at, qty:'3.010', side:'BUY',
    positionSide:'LONG', commission:'0.01', commissionAsset:'USDT', realizedPnl:'0' };
  let visible = false;
  const request = vi.fn(async (method: string, path: string) => {
    if (path.endsWith('/order')) throw new UsdtApiError(400, -2013);
    if (path.endsWith('/positionRisk')) return [{symbol, positionSide:'LONG', positionAmt:'3.010'}];
    if (path.endsWith('/userTrades')) return [execution];
    if (path.endsWith('/allOrders')) return visible ? [{symbol, orderId:'42', clientOrderId:order.id,
      side:'BUY', positionSide:'LONG', status:'FILLED', executedQty:'3.010', origQty:'3.010'}] : [];
    throw Error(method + path);
  });
  const venue = createUsdtExchange(request);
  for (let i = 0; i < 2; i++) await expect(venue.order(market, 'hedge', order, false)).rejects.toThrow('尚无法归属');
  visible = true;
  expect(await venue.order(market, 'hedge', order, false)).toMatchObject({ terminal:true, exchangeId:'42', fills:[{id:'123'}] });
  expect(request.mock.calls.every(([method]) => method === 'GET')).toBe(true);
});

it.each([
  ['19 分钟', USDT_UNFILLED_OPENING_RETIRE_MS - 60_000, false],
  ['20 分钟', USDT_UNFILLED_OPENING_RETIRE_MS, true],
] as const)('查不到的首仓买单：发单后 %s、空仓且零成交时，是否可按未成交结束', async (_, age, retirable) => {
  const order: UsdtOrder = { id:'veil-x', side:'BUY', quantity:'3.010', terminal:false, sentAt:Date.now() - age };
  const request = vi.fn(async (method: string, path: string) => {
    if (path.endsWith('/order')) throw new UsdtApiError(400, -2013);
    if (path.endsWith('/positionRisk')) return [{symbol, positionSide:'LONG', positionAmt:'0'}];
    if (path.endsWith('/userTrades') || path.endsWith('/allOrders')) return [];
    throw Error(method + path);
  });
  const error = await createUsdtExchange(request).order(market, 'hedge', order, false).catch(e => e);
  expect(error).toBeInstanceOf(UnresolvedFlatOpening);
  expect(error.retirable).toBe(retirable);
  expect(request.mock.calls.every(([method]) => method === 'GET')).toBe(true);
});

it.each(['trade', 'position', 'exchangeId'] as const)('查不到的首仓买单：同期有%s时不得按未成交结束', async kind => {
  const order: UsdtOrder = { id:'veil-x', side:'BUY', quantity:'3.010', terminal:false, sentAt:Date.now() - 2 * USDT_UNFILLED_OPENING_RETIRE_MS,
    ...(kind === 'exchangeId' ? { exchangeId:'42' } : {}) };
  const request = vi.fn(async (method: string, path: string) => {
    if (path.endsWith('/order')) throw new UsdtApiError(400, -2013);
    if (path.endsWith('/positionRisk')) return [{symbol, positionSide:'LONG', positionAmt: kind === 'position' ? '3.010' : '0'}];
    if (path.endsWith('/userTrades')) return kind === 'trade' ? [{ symbol, orderId:'77', id:'9', price:'4', time:Date.now(), qty:'1.000',
      side:'SELL', positionSide:'LONG', commission:'0', commissionAsset:'USDT', realizedPnl:'0' }] : [];
    if (path.endsWith('/allOrders')) return [];
    throw Error(method + path);
  });
  const error = await createUsdtExchange(request).order(market, 'hedge', order, false).catch(e => e);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(UnresolvedFlatOpening);
});

it.each([true, false])('阻塞的首仓买单仅在可结束时记为未成交忽略，不补单（retirable=%s）', async retirable => {
  const at = Date.now(), store = makeStore(file()), venue = exchange(), open = campaign(at - 2 * USDT_UNFILLED_OPENING_RETIRE_MS);
  const id = usdtOrderId(owner, open.id, 'open');
  store.save({ campaign: open, orders: { open: { id, side:'BUY', quantity:'24.734', terminal:false, sentAt: open.actions[0].at } },
    skipped: [], status: { id: open.id, symbol, state: 'blocked', issue: '原委托仍待核对' } });
  venue.order.mockRejectedValue(new UnresolvedFlatOpening('原委托仍待核对，币安仓位 0，同期逐笔成交 0 笔，尚无法归属原订单', retirable));
  const runner = createUsdtFollower(store, venue, owner, 'hedge', at, venue.readCampaign);
  runner.ingest([open], at);
  await runner.tick(at);
  const saved = store.readAll()[0];
  expect(venue.order.mock.calls.some(call => call[3])).toBe(false);
  if (retirable) {
    expect(saved.status).toMatchObject({ state: 'ignored', issue: expect.stringContaining('不补单') });
    expect(saved.orders.open).toMatchObject({ id, terminal: true, fills: [] });
    await runner.tick(at + 120_000);
    expect(venue.order.mock.calls).toHaveLength(1);
  } else {
    expect(saved.status.state).toBe('blocked');
    expect(saved.orders.open.terminal).toBe(false);
  }
});

it('旧账本中查不到的未决委托，多次回查期间不重复平仓', async () => {
  const at = Date.now(), venue = exchange(), name = file();
  const runner = createUsdtFollower(makeStore(name), venue, owner, 'hedge', at, venue.readCampaign);
  const open = campaign(at);
  runner.ingest([open], at);
  await runner.tick(at);
  const original = venue.order.getMockImplementation()!;
  venue.order.mockImplementation(async (m, mode, order, send) => order.side === 'SELL' ? undefined : original(m, mode, order, send));
  runner.ingest([{ ...open, actions: [...open.actions, { id: 'close', at: at + 1000, action: 'close' }] }], at + 1000);
  await runner.tick(at + 1000);
  expect(runner.statuses()[0]).toMatchObject({ state: 'blocked', issue: expect.stringContaining('回报未齐') });
  // Simulate a ledger written by an older executor: the unsettled close has no submission time.
  const store = stores.at(-1)!;
  const saved = store.readAll()[0];
  delete saved.orders.close.sentAt;
  store.save(saved);
  const resumed = createUsdtFollower(makeStore(name), venue, owner, 'hedge', at, venue.readCampaign);
  const now = vi.spyOn(Date, 'now');
  try {
    await resumed.tick(at + 5000);
    expect(store.readAll()[0].orders.close.sentAt).toBeTypeOf('number');
    now.mockReturnValue(at + 70_000);
    await resumed.tick(at + 70_000);
    now.mockReturnValue(at + 80_000);
    await resumed.tick(at + 80_000);
  } finally { now.mockRestore(); }
  expect(venue.order.mock.calls.filter(([, , order, send]) => order.side === 'SELL' && send)).toHaveLength(1);
  expect(store.readAll()[0].orders.close.terminal).toBe(false);
});

it('跟单平仓未成交时自动重试：前三次快速，之后按币安余仓重算并退避，共 10 次未成交才停下等人工核对（live-close-retry-v2）', async () => {
  const at = Date.now(), venue = exchange();
  const runner = createUsdtFollower(makeStore(file()), venue, owner, 'hedge', at, venue.readCampaign);
  const open = campaign(at);
  runner.ingest([open], at);
  await runner.tick(at);
  const original = venue.order.getMockImplementation()!;
  let rejections = 2;
  venue.order.mockImplementation(async (m, mode, order, send) => order.side === 'SELL' && send && rejections-- > 0
    ? { terminal: true, fills: [], issue: '币安 U 本位请求失败（HTTP 400，代码 -4131）' }
    : original(m, mode, order, send));
  runner.ingest([{ ...open, actions: [...open.actions, { id: 'close', at: at + 1000, action: 'close' }] }], at + 1000);
  const now = vi.spyOn(Date, 'now');
  try {
    for (const step of [1, 2, 3]) {
      now.mockReturnValue(at + step * 10_000);
      await runner.tick(at + step * 10_000);
    }
  } finally { now.mockRestore(); }
  const sells = venue.order.mock.calls.filter(([, , order, send]) => order.side === 'SELL' && send).map(([, , order]) => order.id);
  expect(sells).toEqual([usdtOrderId(owner, open.id, 'close'), usdtOrderId(owner, open.id, 'close:1'), usdtOrderId(owner, open.id, 'close:2')]);
  expect(runner.statuses()[0]).toMatchObject({ state: 'closed' });

  const stuck = exchange(), blocked = createUsdtFollower(makeStore(file()), stuck, owner, 'hedge', at, stuck.readCampaign);
  const reopened = campaign(at); // The first runner keeps a live reference to its ingested campaign.
  blocked.ingest([reopened], at);
  await blocked.tick(at);
  const fill = stuck.order.getMockImplementation()!;
  stuck.order.mockImplementation(async (m, mode, order, send) => order.side === 'SELL' ? { terminal: true, fills: [] } : fill(m, mode, order, send));
  blocked.ingest([{ ...reopened, actions: [...reopened.actions, { id: 'close', at: at + 1000, action: 'close' }] }], at + 1000);
  const later = vi.spyOn(Date, 'now');
  const sent = () => stuck.order.mock.calls.filter(([, , order, send]) => order.side === 'SELL' && send).length;
  try {
    let clock = at;
    for (const step of [10_000, 20_000, 30_000, 35_000]) {
      clock = at + step;
      later.mockReturnValue(clock);
      await blocked.tick(clock);
    }
    expect(sent()).toBe(3);
    expect(blocked.statuses()[0]).toMatchObject({ state: 'waiting', issue: expect.stringContaining('平仓第 3 次未成交') });
    expect(blocked.statuses()[0].issue).toContain('已按币安实际余仓重算');
    // Back-off doubles from 10 s up to 5 min; each retry uses the next order ID, so nothing is sent twice.
    for (let guard = 0; guard < 200 && blocked.statuses()[0].state !== 'blocked'; guard++) {
      clock += 15_000;
      later.mockReturnValue(clock);
      await blocked.tick(clock);
    }
    expect(clock - at).toBeGreaterThan(10 * 60_000);
  } finally { later.mockRestore(); }
  const ids = stuck.order.mock.calls.filter(([, , order, send]) => order.side === 'SELL' && send).map(([, , order]) => order.id);
  expect(ids).toHaveLength(10);
  expect(new Set(ids).size).toBe(10);
  expect(blocked.statuses()[0]).toMatchObject({ state: 'blocked', issue: expect.stringContaining('自动重试 10 次仍未成交') });
});

it('用实际成交回报校验数量和方向，单向卖出发 reduceOnly', async () => {
  const order: UsdtOrder = { id: 'veil-fixture', side: 'SELL', quantity: '3.010', terminal: false };
  const request = vi.fn(async (_method, path, _params) => path === '/fapi/v1/order'
    ? { orderId: '111', executedQty: '3.010', origQty: '3.010', symbol, clientOrderId: order.id, side: 'SELL', positionSide: 'BOTH', status: 'FILLED' }
    : [{ id: '222', orderId: '111', symbol, side: 'SELL', positionSide: 'BOTH', qty: '3.010', price: '25', time: Date.now(),
      commission: '.08', commissionAsset: 'BNB', realizedPnl: '2.5' }]);
  const reply = await createUsdtExchange(request).order(market, 'one-way', order, true);
  expect(request.mock.calls[0][2]).toMatchObject({ reduceOnly: 'true', quantity: order.quantity, type: 'MARKET' });
  expect(reply?.fills[0]).toMatchObject({ id: '222', quantity: 3010, commissionAsset: 'BNB', realized: 2.5 });
  expect(formatQuantity(3010, '0.001')).toBe('3.010');
  expect(() => quantityUnits('3.0101', '0.001')).toThrow();
});

it('本机端口拒绝非配对页面，并要求同账号和配对码', async () => {
  const at = Date.now(), venue = exchange(), allowedOrigin = 'http://127.0.0.1:49000';
  const server = serveUsdtFollower({ owner, token: '1'.repeat(64), exchange: venue, store: makeStore(file()), mode: 'hedge',
    startedAt: at, allowedOrigin, port: 0 });
  await once(server, 'listening');
  const endpoint = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/api/usdt-follow';
  const call = (origin: string, token: string, who = owner) => fetch(endpoint, { method: 'POST',
    headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: who, campaign: [], command: 'sync', campaigns: [] }) });
  try {
    expect((await call('https://elsewhere.example', '1'.repeat(64))).status).toBe(403);
    expect((await call(allowedOrigin, '2'.repeat(64))).status).toBe(401);
    expect((await call(allowedOrigin, '1'.repeat(64), 'other')).status).toBe(403);
    expect(await (await call(allowedOrigin, '1'.repeat(64))).json()).toMatchObject({ connected: true, statuses: [] });
    expect(venue.order).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

it.each([[true,true],[false,true],[true,false]])('records rejected round only for opted-in margin rejection (%s,%s)', async (enabled, margin) => {
  const m = 60_000, at = Math.floor(Date.now() / m) * m;
  const anchor = { symbol, positionSide: 'LONG' as const, openedAt: at - 50_123, openingOrderId: '200', openingTradeId: '201' };
  let clock = at;
  const opener: UsdtCampaignFill = { id: '201', orderId: '200', side: 'BUY', at: anchor.openedAt,
    quantity: '10.000', positionQuantity: '10.000', price: '4.000', action: 'open', commission: .01, commissionAsset: 'USDT', realized: 0 };
  const actual: UsdtLiveCampaign = { symbol, positionSide: 'LONG', direction: 'long', asset: 'USDT',
    openedAt: anchor.openedAt, quantity: '10.000', fills: [opener] };
  const read = vi.fn(async () => structuredClone(actual));
  const venue = exchange(), name = file();
  const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'frozen-plan', name: '原方案',
    plan: freezeQualityPlan({...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 5, []),
      addition:{...fixedBudget,...(enabled?{marginRejectExit:'margin-reject-exit-v1' as const}:{})}}) };
  const runner = createUsdtFollower(makeStore(name), venue, owner, 'hedge', at, read, () => clock);
  const managed = (await runner.adopt(anchor, monitor))!;
  const id = binanceManualId(anchor);
  const sample = binanceManualSample(managed);
  const seed = binanceManualSeed(managed, sample);
  const add = { at: at + m, price: 4.25, quantity: 5, notional: 21.25, direction: '>' as const,
    reading: 2, threshold: 1, label: '加仓规则', metric: 'CDA', scanFrom: at, barOpenTime: at };
  clock = at + 2*m;
  const addition = binanceManualAdvance(managed, seed, { ...seed, endTime: clock, additionFill: add, additionFills: [add] })!;
  runner.updateManaged(id, managed.revision, addition.checkpoint, addition.decision);
  venue.order.mockResolvedValueOnce({terminal:true, fills:[], insufficientMargin:margin || undefined, issue:'rejected'});
  await runner.tick();
  const recovered = createUsdtFollower(makeStore(name),venue,owner,'hedge',at,read,()=>clock).managed()[0].position;
  expect(recovered.pending).toBeUndefined();
  expect(recovered.checkpoint!.remainingQuantity).toBe(10);
  expect(recovered.checkpoint!.additionFills ?? []).toEqual([]);
  expect(recovered.checkpoint!.marginRejectedAdditions ?? []).toEqual(enabled && margin ? [add] : []);
});

it('按币安账户回读区分杠杆已设置和超出合约上限', async () => {
  const market = { symbol: 'BULLAUSDT', priceTick:'0.000001', step: '1', min: 1, max: 100000, minNotional: 5 };
  for (const confirmed of [false, true]) {
    let configReads = 0;
    const exchange = createUsdtExchange(async (method, path) => {
      if (path.endsWith('/symbolConfig')) {
        configReads++;
        return [{ symbol: market.symbol, marginType: 'ISOLATED', leverage: confirmed && configReads === 2 ? 10 : 5 }];
      }
      if (path.endsWith('/dual')) return { dualSidePosition: false };
      if (path.endsWith('/leverageBracket')) return [{ symbol: market.symbol, brackets: [{ initialLeverage: 10, notionalFloor: 0, notionalCap: 5000 }] }];
      if (method === 'POST' && path.endsWith('/leverage')) throw new UsdtApiError(400, -4028);
      if (method !== 'GET') throw Error('意外写请求');
      return [];
    });
    const check = exchange.check(market, 'one-way', 0, 0, true, 20, undefined, undefined, undefined, undefined, 514.63);
    if (confirmed) await expect(check).resolves.toBe(10);
    else await expect(check).rejects.toThrow('方案杠杆 20 倍，币安未确认实盘杠杆 10 倍');
  }
});

it.each([10, 50])('账户档位上限 %s 倍，首仓优先 20 倍且保持原名义金额', async maximum => {
  const at = Date.now(), name = file(), venue = exchange(), signal = campaign(at);
  signal.leverage = signal.liveEntry!.leverage = 20;
  const setLeverage = vi.fn();
  const exchangeCheck = createUsdtExchange(async (method, path, params) => {
    if (path.endsWith('/symbolConfig')) return [{ symbol, marginType: 'ISOLATED', leverage: 5 }];
    if (path.endsWith('/dual')) return { dualSidePosition: true };
    if (path.endsWith('/leverageBracket')) return [{ symbol, brackets: [{ initialLeverage: maximum, notionalFloor: 0, notionalCap: 5000 }] }];
    if (method === 'POST' && path.endsWith('/leverage')) {
      setLeverage(Number(params!.leverage));
      return { symbol, leverage: params!.leverage };
    }
    if (method !== 'GET') throw Error('意外写请求');
    return [];
  }).check;
  const runner = createUsdtFollower(makeStore(name), { ...venue, check: exchangeCheck }, owner, 'hedge', at);
  runner.ingest([signal], at);
  await runner.tick(at);
  const target = Math.min(20, maximum);
  expect(setLeverage).toHaveBeenCalledWith(target);
  expect(venue.order.mock.calls[0][2].quantity).toBe('24.734');
  expect(createUsdtFollower(makeStore(name), venue, owner, 'hedge', at).statuses()[0])
    .toMatchObject({ executionLeverage: target, limitUsdt: 100, quantity: 24.734 });
});

it('preserves an operator-withheld full exit across restart and repeated page sync',async()=>{
  const at=Date.now(),signal=campaign(at),venue=exchange(),store=makeStore(file());
  const initial=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign);
  initial.ingest([signal],at);await initial.tick(at);
  signal.actions.push({id:'close',at:at+1,action:'close'});
  initial.ingest([signal],at+1);
  const [row]=store.readAll();
  row.skipped.push('close');
  row.status.withheldExitAt=at+1;
  store.save(row);
  const next=createUsdtFollower(store,venue,owner,'hedge',at+2,venue.readCampaign);
  next.ingest([signal],at+3);
  await next.tick(at+62_000);
  expect(venue.order.mock.calls.filter(call=>call[3]&&call[2].side==='SELL')).toEqual([]);
  expect(store.readAll()[0].orders.close).toBeUndefined();
  expect(next.statuses()[0].quantity).toBeGreaterThan(0);
});

it.each(['missing','excess'] as const)('refuses an unverifiable addition (%s) while the full exit remains executable', async reason => {
  const at=Date.now(), signal=campaign(at), venue=exchange();
  if(reason==='missing') delete signal.frozenMonitor;
  const runner=createUsdtFollower(makeStore(file()),venue,owner,'hedge',at,venue.readCampaign);
  runner.ingest([signal],at); await runner.tick(at);
  signal.actions.push({id:'add-1',at:at+1,action:'add',notional:1_000});
  runner.ingest([signal],at+1); await runner.tick(at+1);
  expect(runner.statuses()[0].issue).toContain('跳过加仓');
  signal.actions.push({id:'close',at:at+2,action:'close'});
  runner.ingest([signal],at+2); await runner.tick(at+2);
  expect(venue.order.mock.calls.filter(call=>call[3]).map(call=>call[2].side)).toEqual(['BUY','SELL']);
});

it('exits the verified original position including a later manual addition',async()=>{
  const at=Date.now(), signal=campaign(at), venue=exchange();
  const read=async (anchor:Parameters<typeof venue.readCampaign>[0])=>{
    const actual=await venue.readCampaign(anchor);
    actual.quantity=String(Number(actual.quantity)+2);
    actual.fills.push({...actual.fills[0],id:'980',orderId:'981',at:at+1,action:'add',quantity:'2',positionQuantity:'2'});
    return actual;
  };
  const runner=createUsdtFollower(makeStore(file()),venue,owner,'hedge',at,read);
  runner.ingest([signal],at); await runner.tick(at);
  signal.actions.push({id:'close',at:at+2,action:'close'});
  runner.ingest([signal],at+2); await runner.tick(at+2); await runner.tick(at+3);
  expect(venue.order.mock.calls.at(-1)?.[2]).toMatchObject({side:'SELL',quantity:'26.734'});
});

it('allows a verified reducing order alongside existing orders and still rejects increases',async()=>{
  const api=createUsdtExchange(async(_method,path)=>{
    if(path.endsWith('/openOrders'))return [{clientOrderId:'desk-limit'}];
    if(path.endsWith('/openAlgoOrders'))return [{clientAlgoId:'stop'}];
    if(path.endsWith('/positionRisk'))return [{symbol,positionSide:'LONG',positionAmt:'1',entryPrice:'4'}];
    if(path.endsWith('/dual'))return {dualSidePosition:true};
    return [];
  });
  await expect(api.check(market,'hedge',1000,4,false,0,'existing-position',[],undefined,undefined,undefined,true)).resolves.toBeUndefined();
  await expect(api.check(market,'hedge',1000,4,false,5,'existing-position')).rejects.toThrow('外部挂单');
});

it.each(['hedge', 'one-way'] as const)('手动多仓原有退出委托保留，外部买单阻止接管 %s', async mode => {
  const positionSide = mode === 'hedge' ? 'LONG' : 'BOTH';
  let side = 'SELL';
  const request = vi.fn(async (_method: string, path: string) => {
    if (path.endsWith('/dual')) return {dualSidePosition:mode === 'hedge'};
    if (path.endsWith('/positionRisk')) return [{symbol,positionSide,positionAmt:'1',entryPrice:'4'}];
    if (path.endsWith('/openAlgoOrders')) return [{symbol,side,positionSide,closePosition:true}];
    if (path.endsWith('/openOrders')) return [{symbol,side:'SELL',positionSide,reduceOnly:mode !== 'hedge'}];
    return [];
  });
  const api = createUsdtExchange(request);
  await expect(api.check(market,mode,1000,4,false,0,'manual-position')).resolves.toBeUndefined();
  side = 'BUY';
  await expect(api.check(market,mode,1000,4,false,0,'manual-position')).rejects.toThrow('外部挂单');
  expect(request.mock.calls.every(([method]) => method === 'GET')).toBe(true);
});

function armedSignal(signal: UsdtFollowCampaign, at: number, boxOnly = false) {
  // boxOnly: the box line is the only first-entry stop (no static percentage to fall back on).
  const plan = boxOnly ? makeQualitySellPlan('state:state','<',.5,BUILTIN_FEATURES) : makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]);
  plan.holdingVetoes = [{id:'floor', label:'独立触价止损',kind:'box-stop',direction:'<=',threshold:0,enabled:true,boxStop:defaultBoxStop([])}];
  plan.mirrorTakeProfit = {enabled:true,gainPct:5,sellPct:50};
  signal.frozenMonitor!.admission.round.instantMonitor!.plan = freezeQualityPlan(plan);
  signal.frozenMonitor!.admission.record = {sample:{id:'signal',source:{symbol}}} as typeof signal.frozenMonitor.admission.record;
  signal.frozenMonitor!.checkpoint = {key:'fixture',sampleId:'signal',groupId:plan.id,evaluatedAt:at,status:'open',endTime:at,boxStopStates:{floor:{count:0,line:3.8,confirmedAt:at}}};
}

it.each(['covered','exit','pending','absent'] as const)('guards live entry and resumes its exchange stop without page contact (%s)',async outcome=>{
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  if(outcome==='absent') delete signal.frozenMonitor;
  else armedSignal(signal,at);
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>outcome==='absent'?'pending' as const:outcome)};
  const make=()=>createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  const runner=make();
  runner.ingest([signal],at); await runner.tick(at);
  if(outcome==='absent'){
    expect(venue.order).not.toHaveBeenCalled();
    expect(runner.statuses()[0].issue).toContain('止损');
    return;
  }
  expect(guard.guardFollowPosition).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({symbol}),3.921,'CONTRACT_PRICE');
  const quantity = venue.order.mock.calls[0][2].quantity;
  expect(guard.entryGuard).toHaveBeenCalledWith(symbol,'LONG',expect.objectContaining({type:'STOP_MARKET',quantity}),'verify');
  const cancels = guard.entryGuard.mock.calls.filter((call: unknown[]) => call[3] === 'cancel');
  expect(cancels).toHaveLength(outcome === 'covered' ? 1 : 0);
  const restored=make();
  await restored.tick(at+46000);
  expect(venue.order.mock.calls.filter(call=>call[3]).map(call=>call[2].side))
    .toEqual(outcome==='exit'?['BUY','SELL']:['BUY']);
});

it.each(['rejected','unknown','expired'] as const)('keeps only the necessary pre-entry protection after %s', async outcome => {
  const at = Date.now(), venue = exchange(), signal = campaign(at), store = makeStore(file());
  armedSignal(signal,at);
  const events: string[] = [];
  const guard = {guardFollowPosition:vi.fn(async ()=>'covered' as const),
    entryGuard:vi.fn(async (_symbol, _leg, guard, operation) => {
      events.push(operation + ' ' + guard.type);
      if (outcome === 'rejected' && operation === 'place' && guard.type === 'STOP_MARKET') {
        guard.state = 'retired';
        throw Error('拒单');
      }
    })};
  venue.order.mockImplementation(async (_market,_mode,_order,send) => {
    events.push(send ? 'submit' : 'lookup');
    return outcome === 'expired' ? {terminal:true,fills:[]} : undefined;
  });
  const runner = createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at);
  await runner.tick(at);
  if (outcome === 'rejected') expect(events).toEqual(['place STOP_MARKET']);
  else {
    const sequence = ['place STOP_MARKET','verify STOP_MARKET','submit'];
    expect(events).toEqual(outcome === 'expired' ? [...sequence,'cancel STOP_MARKET'] : sequence);
  }
});

it.each([false,true])('rechecks the same frozen signal for a confirmed stop within its original deadline (expired=%s)', async expired => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at,true);
  const next=structuredClone(signal);
  signal.frozenMonitor!.checkpoint!.boxStopStates={};
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(venue.order).not.toHaveBeenCalled();
  expect(runner.statuses()[0].issue).toContain('等候');
  const later=at+(expired?120001:5000);
  runner.ingest([next],later); await runner.tick(later);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(expired?0:1);
});

it('opens on the static percentage stop while the box line is still unconfirmed (entry-pct-fallback-v1)', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  signal.frozenMonitor!.checkpoint!.boxStopStates={};
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(1);
  const [, , stopTrigger, workingType] = guard.guardFollowPosition.mock.calls[0] as unknown as [string, unknown, number, string];
  const pct = persistentStaticStopPct(signal.frozenMonitor!.admission.round.instantMonitor!.plan)!;
  expect(stopTrigger).toBeLessThan(4);
  expect(stopTrigger).toBeGreaterThan(4 * (1 - pct / 100) - 0.01);
  expect(workingType).toBe('MARK_PRICE');
});

it('still waits when the box line is the only first-entry stop (entry-pct-fallback-v1)', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at,true);
  signal.frozenMonitor!.checkpoint!.boxStopStates={};
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(venue.order).not.toHaveBeenCalled();
  expect(runner.statuses()[0].issue).toContain('等候');
});

it('prewarms margin, leverage and stale protection once while the first stop is pending (entry-prewarm-v1)', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at,true);
  const next=structuredClone(signal);
  signal.frozenMonitor!.checkpoint!.boxStopStates={};
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const protection={cleanup:vi.fn(async()=>{}),beforeOpening:vi.fn(async()=>{})};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,protection,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(venue.order).not.toHaveBeenCalled();
  expect(venue.check).not.toHaveBeenCalled();
  expect(protection.beforeOpening).toHaveBeenCalledTimes(1);
  expect(venue.prepareOpening).toHaveBeenCalledTimes(1);
  const [prepared, leverage, notional, distance] = venue.prepareOpening.mock.calls[0];
  expect(prepared.symbol).toBe(symbol);
  expect(leverage).toBe(signal.leverage);
  expect(notional).toBeGreaterThan(0);
  expect(notional).toBeLessThanOrEqual(signal.notional);
  expect(distance).toBeUndefined(); // box-only plan: no percentage until the line is confirmed
  expect(runner.statuses()[0].entryTrace?.prewarmedAt).toBeGreaterThanOrEqual(at);
  await runner.tick(at+40_000);
  expect(venue.prepareOpening).toHaveBeenCalledTimes(1);
  runner.ingest([next],at+41_000); await runner.tick(at+41_000);
  expect(venue.prepareOpening).toHaveBeenCalledTimes(1);
  expect(venue.check).toHaveBeenCalledTimes(1);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(1);
});

it('keeps the opening when prewarming fails (entry-prewarm-v1)', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at,true);
  const next=structuredClone(signal);
  signal.frozenMonitor!.checkpoint!.boxStopStates={};
  venue.prepareOpening.mockRejectedValue(Error('HTTP 429'));
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(runner.statuses()[0].issue).toContain('等候');
  expect(runner.statuses()[0].entryTrace?.prewarmedAt).toBeUndefined();
  runner.ingest([next],at+5000); await runner.tick(at+5000);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(1);
});

it('prewarm switches an idle contract to isolated at the planned leverage and leaves busy contracts alone', async () => {
  const market = { symbol: 'BULLAUSDT', priceTick:'0.000001', step: '1', min: 1, max: 100000, minNotional: 5 };
  for (const busy of ['', 'position', 'order', 'algo'] as const) {
    const writes: string[] = [];
    const exchange = createUsdtExchange(async (method, path, params) => {
      if (path.endsWith('/positionRisk')) return [{ symbol: market.symbol, positionSide: 'LONG', positionAmt: busy === 'position' ? '3' : '0' }];
      if (path.endsWith('/openOrders')) return busy === 'order' ? [{ symbol: market.symbol }] : [];
      if (path.endsWith('/openAlgoOrders')) return busy === 'algo' ? [{ symbol: market.symbol }] : [];
      if (path.endsWith('/symbolConfig')) return [{ symbol: market.symbol, marginType: 'CROSSED', leverage: 20 }];
      if (path.endsWith('/leverageBracket')) return [{ symbol: market.symbol, brackets: [{ initialLeverage: 10, notionalFloor: 0, notionalCap: 5000, maintMarginRatio: 0.01 }] }];
      if (method === 'POST' && path.endsWith('/marginType')) { writes.push('ISOLATED'); return { code: 200 }; }
      if (method === 'POST' && path.endsWith('/leverage')) { writes.push('x' + params!.leverage); return { symbol: market.symbol, leverage: Number(params!.leverage) }; }
      throw Error('意外请求 ' + method + ' ' + path);
    });
    const result = await exchange.prepareOpening(market, 15, 500, 0.08);
    if (busy) {
      expect(result).toBeUndefined();
      expect(writes).toEqual([]);
    } else {
      // 档位上限 10 倍；8% 止损 + 0.5% 余量要求 1/杠杆 − 1% > 8.5%，即最多 10 倍。
      expect(result).toBe(10);
      expect(writes).toEqual(['ISOLATED', 'x10']);
    }
  }
});

it.each(['fresh', 'expired'] as const)('holds a disconnected opening for the same signal only (%s)', async recovery => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const restored=structuredClone(signal);
  restored.frozenMonitor!.checkpoint!.entryStopPreparedAt=at+54000;
  delete signal.frozenMonitor!.checkpoint;
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(runner.statuses()[0].entryTrace?.waitingFor).toBe('checkpoint');
  runner.ingest([],at+55000); await runner.tick(at+55000);
  expect(runner.statuses()[0]).toMatchObject({state:'waiting', entryTrace:{waitingFor:'connection'}});
  expect(store.readAll()[0].skipped).not.toContain('open');
  const when=at+(recovery==='fresh'?77000:120001);
  runner.ingest([restored],when); await runner.tick(when);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(recovery==='fresh'?1:0);
  expect(store.readAll()[0].status.entryTrace).toMatchObject({capturedAt:at,receivedAt:at,
    checkpointReceivedAt:when,stopPreparedAt:at+54000,decidedAt:expect.any(Number)});
});

it('requires the reconnecting page to acknowledge the latest checkpoint for a pending buy', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at);
  await runner.tick(at+55000);
  const stale=structuredClone(signal);
  delete stale.frozenMonitor!.checkpoint;
  runner.ingest([stale],at+60000);
  await runner.tick(at+60000);
  expect(venue.order).not.toHaveBeenCalled();
  runner.ingest([signal],at+65000);
  await runner.tick(at+65000);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(1);
});

it.each(['overlay','replace'] as const)('verifies the opening stop before the IOC in a staged %s plan', async mode => {
  const at=Date.now(), signal=campaign(at), venue=exchange(), store=makeStore(file());
  armedSignal(signal,at);
  const frozen=signal.frozenMonitor!, plan=frozen.admission.round.instantMonitor!.plan, checkpoint=frozen.checkpoint!;
  const stage={afterAdditions:1,conditions:[{...plan.holdingVetoes![0],id:'later-floor'}]};
  plan.vetoStageMode=mode;
  plan.vetoStages=[stage];
  checkpoint.boxStopStates!['later-floor']={line:3.99,count:0,confirmedAt:at};
  const switched={...checkpoint,activeVetoStage:{...stage,mode,at,peakBasis:'stage' as const}};
  expect(independentEntryStop(plan,switched)).toBeUndefined();
  if(mode==='overlay'){
    const unrelated={...stage,conditions:[{...stage.conditions[0],kind:'static-drawdown' as const}]};
    expect(independentEntryStop({...plan,vetoStages:[unrelated]},switched)).toBe(3.8);
  }
  const events:string[]=[];
  const guard={entryGuard:vi.fn(async (_symbol,_leg,g,op)=>{
    if(g.type==='STOP_MARKET' && op!=='cancel'){
      expect(Number(g.price)).toBe(3.8);
      expect(venue.order).not.toHaveBeenCalled();
      events.push(op);
    }
  }),guardFollowPosition:vi.fn(async ()=>'covered' as const)};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(events).toEqual(['place','verify']);
  expect(venue.order.mock.calls.filter(call=>call[3])).toHaveLength(1);
});

it('distinguishes entry-independent prices, percentages and close-confirmed exits', () => {
  const at = Date.now(), signal = campaign(at);
  armedSignal(signal,at);
  const frozen = signal.frozenMonitor!, plan = frozen.admission.round.instantMonitor!.plan;
  expect(independentEntryStop(plan,{...frozen.checkpoint!,endTime:at-1})).toBeUndefined();
  expect(independentEntryStop(plan,{...frozen.checkpoint!,boxStopStates:{}})).toBeUndefined();
  expect(independentEntryStop(plan,frozen.checkpoint!)).toBe(3.8);
  expect(persistentStaticStopPct(plan)).toBe(3);
  const free = {...plan, rule:undefined, holdingVetoes:[{id:'free',label:'自由回撤',enabled:true,
    kind:'static-drawdown' as const,direction:'>=' as const,threshold:4}]};
  expect(persistentStaticStopPct(free)).toBe(4);
  const evidence = {sizing:{support:2},structureEvidence:{guardCloses:2}} as Parameters<typeof fixedAdditionExit>[0];
  expect(fixedAdditionExit(evidence)).toBeUndefined();
  expect(fixedAdditionExit({...evidence!,sizing:{...evidence!.sizing!,profitFloor:2.2}})).toBe(2.2);
});

it('rounds the BLESS fee-neutral mirror upward using all three original entry executions', async () => {
  const fills = [[2800,.017441,.02441740],[316,.017444,.00275615],[24024,.017445,.20954934]]
    .map(([quantity,price,commission], i) => ({id:String(i),at:1,quantity,price,commission,commissionAsset:'USDT',realized:0}));
  const instrument = {...market,symbol:'BLESSUSDT',step:'1',marketStep:'1'};
  const request = vi.fn(async () => ({symbol:'BLESSUSDT',takerCommissionRate:'0.000500'}));
  const fees = await readMirrorFees(request,fetch,'BLESSUSDT',fills);
  expect(request).toHaveBeenCalledWith('GET','/fapi/v1/commissionRate',{symbol:'BLESSUSDT'});
  expect(fees.openingFeeUsdt).toBe(.23672289);
  expect(sizeFeeMirror(fills,instrument,2.5,3.5,fees).quantity).toBe('16285');
  const entry = 473.445784 / 27140;
  expect(sizeFeeMirror(fills,instrument,(.017867/entry-1)*100,(1-.016845/entry)*100,fees).quantity).toBe('16386');
  expect(() => sizeFeeMirror(fills,instrument,.01,3.5,fees)).toThrow('部分减仓');
  await expect(readMirrorFees(async () => ({}), fetch,'BLESSUSDT',fills)).rejects.toThrow('费率');
  const bnb = fills.slice(0,2).map(f=>({...f,commissionAsset:'BNB',commission:.0001}));
  const spot = vi.fn(async () => new Response(JSON.stringify([[0,'1','2','1','900',0,999]])));
  expect((await readMirrorFees(request,spot,'BLESSUSDT',bnb)).openingFeeUsdt).toBe(.18);
  expect(spot).toHaveBeenCalledTimes(1);
});

it.each([true,false])('uses only the opted-in fee mirror and retains protection when fee inputs are missing (%s)', async available => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  const old = mirrorIdentity(plan.mirrorTakeProfit);
  plan.mirrorTakeProfit!.liveSizing=LIVE_FEE_MIRROR;
  plan.holdingVetoes!.push({id:'free',label:'自由回撤',enabled:true,kind:'static-drawdown',direction:'>=',threshold:3.5});
  expect(feeMirrorDrawdown(plan)).toBe(3.5);
  expect(mirrorIdentity(plan.mirrorTakeProfit)).toEqual([...old,LIVE_FEE_MIRROR]);
  signal.liveEntry!.version=2;
  if (!available) venue.mirrorFees.mockRejectedValue(Error('费率待核验'));
  const guard={guardFollowPosition:vi.fn(async ()=>'covered' as const),entryGuard:vi.fn(async (_symbol,_leg,_guard,_op)=>{})};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  const row=store.readAll()[0];
  const mirrors=guard.entryGuard.mock.calls.filter(([, ,g,op])=>g.type==='TAKE_PROFIT_MARKET' && op==='place');
  expect(mirrors).toHaveLength(available ? 1 : 0);
  expect(guard.guardFollowPosition).toHaveBeenCalled();
  if (available) expect(mirrors[0][2].quantity).toBe(row.status.feeMirror!.quantity);
  else {
    expect(row.status.feeMirrorIssue).toBe('费率待核验');
    signal.actions.push({id:'mirror',action:'mirror',at:at+1,fraction:.5});
    runner.ingest([signal],at+1); await runner.tick(at+5_001);
    expect(venue.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL')).toHaveLength(0);
  }
});

it('event mirror requires an upgraded executor and keeps paper receipts out of the live action queue',()=>{
  const at=Date.now(),incoming=campaign(at);
  const frozen=incoming.frozenMonitor!;
  frozen.admission.round.instantMonitor!.plan.mirrorTakeProfit={enabled:true,mode:'event-mirror-v1',gainPct:0,sellPct:0,
    event:{stop:'static',feePct:.05,match:'any',breakGuard:true,box:defaultBoxBreak(),indicators:[]}};
  frozen.mirror={at,price:105,gainPct:5,atOpen:true,fraction:.4,event:{stopLine:98,referencePrice:105,label:'测试'}};
  expect(currentUsdtFollowCampaign(incoming,true,at)).toBeUndefined();
  expect(currentUsdtFollowCampaign(incoming,true,at,true)).toBe(incoming);
  frozen.admission.round.instantMonitor!.plan.mirrorTakeProfit!.event!.nonProfitExit=MIRROR_I15;
  expect(currentUsdtFollowCampaign(incoming,true,at,true)).toBeUndefined();
  expect(currentUsdtFollowCampaign(incoming,true,at,true,true)).toBe(incoming);
  expect(paperFollowSnapshot(incoming,at).actions.at(-1)).toMatchObject({action:'mirror',fraction:.4});
  expect(incoming.actions).toHaveLength(1);
});

it('event mirror respects market lots, minimums, and never rounds a partial sale into a close',()=>{
  const fills=[{id:'1',quantity:100000,price:100,at:1,commission:5,commissionAsset:'USDT',realized:0}];
  const fees={openingFeeUsdt:5,takerRate:.0005};
  const rule={stop:'higher' as const,feePct:0,match:'any' as const,indicators:[]};
  const quote={label:'ADX',stopLine:1,guard:97,referencePrice:999};
  const size=(bid:number,lot:string,minNotional=5)=>sizeEventMirror({...market,marketStep:lot,minNotional},fills,fees,bid,rule,quote,2);
  expect(size(103,'0.001')).toMatchObject({quantity:'42.002',exitPrice:98});
  expect(size(103,'0.1').quantity).toBe('42.1');
  expect(size(103,'0.1',5000).quantity).toBe('48.6');
  expect(()=>size(103,'100')).toThrow();
  expect(()=>size(100.01,'0.001')).toThrow();
  expect(()=>sizeEventMirror(market,fills,fees,103,{...rule,minGainPct:4},quote,2)).toThrow();
});

it.each(['static','dbl5','higher','loss','missing','fee-error','i15'] as const)('event mirror sizes at the live bid and never falls back to the page percentage (%s)', async variant=>{
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  const stop=variant==='i15'||variant==='loss'||variant==='fee-error'?'static':variant==='missing'?'higher':variant;
  plan.mirrorTakeProfit={enabled:true,mode:'event-mirror-v1',event:{stop,feePct:variant==='i15'?0:.05,match:'any',...(variant==='i15'?{nonProfitExit:MIRROR_I15}:{box:defaultBoxBreak()}),
    indicators:[{label:'ADX',snapshot:plan.snapshot,rule:{metric:'raw',direction:'<',threshold:20}}]},gainPct:0,sellPct:0};
  plan.holdingVetoes!.push({id:'free',label:'自由静态最大回撤',enabled:true,kind:'static-drawdown',direction:'>=',threshold:5});
  const guard={guardFollowPosition:vi.fn(async ()=>'covered' as const),entryGuard:vi.fn(async (_symbol,_leg,_guard,_op)=>{})};
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  if(variant==='fee-error')venue.mirrorFees.mockRejectedValue(Error('费率待核验'));
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,()=>clock,undefined,
    async()=>({observedAt:clock,positions:[]}),undefined,guard);
  runner.ingest([signal],at);
  await runner.tick(at);
  const before=store.readAll()[0], managed=before.managed!, prior=managed.checkpoint!;
  expect(managed.exchangeMirror).toBeUndefined();
  expect(guard.entryGuard.mock.calls.some(([, ,g])=>g.type==='TAKE_PROFIT_MARKET')).toBe(false);
  clock=prior.endTime!+60_000;
  const bid=variant==='loss'?4:4.5;
  venue.book.mockResolvedValue(String(bid));
  const mirror={at:clock,price:5,fraction:.5,gainPct:20,atOpen:true,
    event:{...(variant==='i15'?{sizing:MIRROR_I15} as const:{}),stopLine:stop==='static'?4.043*.95:3.9,guard:variant==='missing'?undefined:3.9,referencePrice:5,label:'ADX'}};
  const advance=binanceManualAdvance(managed,prior,{...prior,endTime:clock,mirrorFill:mirror})!;
  const invalid=structuredClone(advance.decision);
  if(invalid?.kind==='mirror')delete invalid.evidence.event;
  expect(()=>runner.updateManaged(signal.id,managed.revision,advance.checkpoint,invalid,0,USDT_FOLLOW_MONITOR_BASIS)).toThrow('触发证据');
  runner.updateManaged(signal.id,managed.revision,advance.checkpoint,advance.decision,0,USDT_FOLLOW_MONITOR_BASIS);
  await runner.tick(clock);
  const sales=venue.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL');
  const after=store.readAll()[0];
  if(variant==='loss'||variant==='missing'||variant==='fee-error'){
    expect(sales).toHaveLength(0);
    expect(after.managed!.checkpoint!.mirrorFill).toBeUndefined();
    expect(after.status.issue).toBeTruthy();
    expect(after.managed!.pending).toBeUndefined();
    return;
  }
  expect(sales,after.status.issue).toHaveLength(1);
  const line=variant==='i15'?4.043*.985:stop==='static'?4.043*.95:3.9;
  const q=managed.entryQuantity;
  const expected=variant==='i15'?Math.ceil(q*.015/(bid/4.043-1+.015)*1000)/1000:Math.ceil((q*4.043+.02-q*line*.9995)/((bid-line)*.9995)*1000)/1000;
  expect(Number(sales[0][2].quantity)).toBe(expected);
  if(variant==='i15'){
    expect(after.managed!.checkpoint!.mirrorFill?.event?.staticLine).toBeCloseTo(4.043*.95,8);
    expect(after.managed!.checkpoint!.mirrorFill?.event?.sizing).toBe(MIRROR_I15);
  }
  expect(after.managed!.checkpoint!.mirrorFill).toMatchObject({price:4.003,fraction:expect.closeTo(expected/q,8),
    event:{stopLine:expect.closeTo(line,8),referencePrice:bid}});
  await runner.tick(clock+1);
  expect(venue.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL')).toHaveLength(1);
});

it('switches on the first native mirror trade and uses the real remaining position after restart', async () => {
  const at=Date.now(), v=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  plan.addition={...fixedBudget,breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}};
  plan.holdingVetoes!.push({id:'free',label:'自由静态最大回撤',enabled:true,kind:'static-drawdown',direction:'>=',threshold:8});
  const guard={guardFollowPosition:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['guardFollowPosition']>(async(_id,_actual,_price,_working,_replacement,_exact,confirm)=>{
    confirm?.({at:Date.now()+10,algoId:'427',clientAlgoId:'confirmed-stop'});
    return 'covered';
  }),entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>()};
  const snapshot=vi.fn(async()=>({observedAt:at,positions:[]}));
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const start=()=>createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,snapshot,undefined,guard);
  const run=start();
  run.ingest([signal],at);
  await run.tick(at);
  const before=store.readAll()[0];
  expect(before.managed?.exchangeMirror).toBe('exchange-mirror-fill-v1');
  expect(before.managed?.checkpoint?.mirrorFill).toBeUndefined();
  const tp=before.entryGuards!.open.find(g=>g.type==='TAKE_PROFIT_MARKET')!;
  const original=v.order.getMockImplementation()!;
  const sale={id:'actual-mirror',quantity:tp.quantity!,side:'SELL' as const,terminal:false};
  const partialQuantity=formatQuantity(Math.floor(quantityUnits(sale.quantity,market.step)/2),market.step);
  const report=(await original(market,'hedge',{...sale,quantity:partialQuantity},true))!;
  const half=report.fills[0];
  v.order.mockImplementation(async(m,mode,o,send)=>o.id===sale.id ? {exchangeId:report.exchangeId,terminal:false,fills:[half]} : original(m,mode,o,send));
  guard.entryGuard.mockImplementation(async(_s,_l,g,op)=>g.id===tp.id && op==='inspect'?
    {id:sale.id,exchangeId:report.exchangeId!,quantity:sale.quantity}:undefined);
  clock=at+2000;
  await run.tick(clock);
  const partial=store.readAll()[0];
  const first=partial.managed!.checkpoint!.mirrorFill!;
  expect(first.executedAt).toBe(half.at);
  expect(partial.status.mirrorTransitions).toEqual([{filledAt:half.at,firstTradeId:half.id,orderId:report.exchangeId,
    stageSwitchedAt:clock,protectionConfirmedAt:clock+10,protectionAlgoId:'427',protectionClientId:'confirmed-stop',protectionPrice:partial.nativeStop!.price}]);
  expect(first.fraction).toBeCloseTo(half.quantity/Number(before.status.quantity!)/1000);
  expect(partial.nativeStop).toMatchObject({phase:'mirror',workingType:'CONTRACT_PRICE'});
  expect(partial.nativeStop!.price).toBeLessThan(before.nativeStop!.price!);
  expect(guard.guardFollowPosition).toHaveBeenCalledWith(expect.any(String),expect.anything(),partial.nativeStop!.price,'CONTRACT_PRICE',expect.objectContaining({previous:[before.nativeStop!.id]}),true,expect.any(Function));
  const runner=start();
  await runner.tick(at+3000);
  expect(store.readAll()[0].managed!.revision).toBe(partial.managed!.revision);
  expect(store.readAll()[0].orders.mirror.fills).toHaveLength(1);
  expect(v.order.mock.calls.filter(([, ,o,send])=>o.id===sale.id && send)).toHaveLength(0);
  let addTerminal=false;
  const readActual=v.readCampaign.getMockImplementation()!;
  v.readCampaign.mockImplementation(async anchor=>{
    const actual=await readActual(anchor);
    if (!addTerminal) return actual;
    const last=actual.fills.at(-1)!;
    return {...actual,quantity:formatQuantity(quantityUnits(actual.quantity,market.step)+250,market.step),
      fills:[...actual.fills,{...last,id:'982',quantity:'0.250',positionQuantity:'0.250',price:'3.990',at:last.at+1}]};
  });
  v.order.mockImplementation(async(m,mode,o,send)=>{
    if(o.id===sale.id) return {...report,terminal:true};
    const result=await original(m,mode,o.role==='add'?{...o,quantity:'0.500'}:o,send);
    if (!result || o.role!=='add') return result;
    const fill=result.fills[0];
    return {...result,terminal:addTerminal,fills:addTerminal?[fill,{...fill,id:'982',quantity:250,price:3.99,at:fill.at+1}]:[fill]};
  });
  await runner.tick(at+4000);
  const ready=store.readAll()[0].managed!;
  clock=ready.checkpoint!.endTime!;
  const decision={kind:'add' as const,through:clock,action:{action:'add' as const,id:'managed-'+ready.revision,at:clock,notional:12},
    evidence:{at:clock,price:4,quantity:3,notional:12,sizing:{support:1.23,positionK:1.23,atr:.16}}};
  runner.ingest([signal],clock);
  await runner.acceptManagedUpdate(signal.id,ready.revision,ready.checkpoint!,decision as Parameters<typeof runner.updateManaged>[3],0,ready.followBasis!.version);
  await runner.tick(clock);
  const added=store.readAll()[0];
  expect(added.orders[decision.action.id]?.fills?.[0]?.quantity,added.status.issue).toBe(500);
  const actualPrice=added.orders[decision.action.id].fills![0].price;
  expect(added.orders[decision.action.id].fillFloor!.f).toBeCloseTo(actualPrice-1.5*.16);
  const expectedStop=Math.ceil((actualPrice-1.5*.16)*1000-1e-9)/1000;
  expect(added.nativeStop).toMatchObject({phase:'addition',price:expectedStop});
  expect(added.managed!.checkpoint!.additionFill!.sizing!.positionK).toBeCloseTo(actualPrice-1.5*.16);
  expect(added.status.mirrorTransitions).toEqual(partial.status.mirrorTransitions);
  expect(added.managed!.checkpoint!.additionFill?.quantity).toBe(.5);
  expect(added.managed!.checkpoint!.mirrorFill).toEqual(first);
  expect(added.managed!.pending?.kind).toBe('add');
  addTerminal=true;
  await start().tick(clock+1000);
  const final=store.readAll()[0];
  expect(final.managed!.pending).toBeUndefined();
  expect(final.managed!.checkpoint!.additionFills).toHaveLength(1);
  expect(final.status.quantity).toBeCloseTo(added.status.quantity!+.25);
  const finalPrice=(.5*actualPrice+.25*3.99)/.75;
  expect(final.orders[decision.action.id].fillFloor!.f).toBeCloseTo(finalPrice-.24);
  expect(final.orders[decision.action.id].floorProtection!.quantity).toBe(formatQuantity(Math.round(final.status.quantity!*1000),market.step));
  expect(final.status.mirrorTransitions).toEqual(partial.status.mirrorTransitions);
});

it('closes a followed position after one fill reconciliation and ahead of fresh openings (live-close-fastlane-v1)',async()=>{
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  armedSignal(signal,at);
  const guard={guardFollowPosition:vi.fn(async()=>'covered' as const),
    entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>(async()=>{})};
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const runner=createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,async()=>({observedAt:clock,positions:[]}),undefined,guard);
  runner.ingest([signal],at);await runner.tick(at);
  const before=store.readAll()[0],managed=before.managed!;
  expect(before.status.quantity).toBeGreaterThan(0);
  clock=managed.checkpoint!.endTime!+60_000;
  // A fresh signal on another contract would otherwise be stepped first.
  const other=campaign(clock,{symbol:'OTHERUSDT',exchange:'binance'});
  other.id='other-signal';
  armedSignal(other,clock);
  other.frozenMonitor!.checkpoint!.boxStopStates={};
  runner.ingest([signal,other],clock);
  const decision={kind:'close' as const,through:clock,reason:'定时检查',action:{action:'close' as const,id:'managed-'+managed.revision,at:clock}};
  await runner.acceptManagedUpdate(signal.id,managed.revision,managed.checkpoint!,decision as Parameters<typeof runner.updateManaged>[3],0,managed.followBasis!.version);
  const steps:string[]=[];
  v.readCampaign.mockClear();
  v.check.mockImplementation(async(...args:unknown[])=>{steps.push('check '+(args[0] as {symbol:string}).symbol);return undefined;});
  v.market.mockImplementation(async(...args:unknown[])=>({...market,symbol:args[0] as string}));
  await runner.tick(clock);
  const sells=v.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL');
  expect(sells).toHaveLength(1);
  expect(v.readCampaign).toHaveBeenCalledTimes(1);
  expect(steps[0]).toBe('check '+symbol);
  expect(store.readAll().find(row=>row.campaign.id===signal.id)!.status.state).toBe('closed');
});

it('a paper exit closes the followed live position at once and is never forgotten (paper-exit-follow-v1)',async()=>{
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  armedSignal(signal,at);
  const guard={guardFollowPosition:vi.fn(async()=>'covered' as const),
    entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>(async()=>{})};
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const runner=createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,async()=>({observedAt:clock,positions:[]}),undefined,guard);
  runner.ingest([signal],at);await runner.tick(at);
  const before=store.readAll()[0];
  expect(before.managed!.followBasis).toBeTruthy();
  clock=before.managed!.checkpoint!.endTime!+60_000;
  // Paper still open: recorded, nothing sold, every item consistent.
  runner.ingest([signal],clock);await runner.tick(clock);
  expect(v.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL')).toHaveLength(0);
  const open=runner.statuses().find(row=>row.id===signal.id)!.paperCheck!;
  expect(open.items.find(item=>item.kind==='exit')).toMatchObject({state:'ok'});
  // The paper template sells; the live position's own monitor has not.
  const sold={...signal,actions:[...signal.actions,{id:'close',at:clock-30_000,action:'close' as const}],
    frozenMonitor:{...signal.frozenMonitor!,sale:{at:clock-30_000,evidence:{reason:'template',detail:'一票否决：1分钟内跌幅 >= 5%'}}} as typeof signal.frozenMonitor};
  runner.ingest([sold],clock);
  expect(runner.statuses().find(row=>row.id===signal.id)!.paperCheck!.items.find(item=>item.kind==='exit')!.state).toBe('diverged');
  // An older tab still syncing the open paper position cannot cancel the exit.
  runner.ingest([signal],clock);
  await runner.tick(clock);
  const sells=v.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL');
  expect(sells).toHaveLength(1);
  const after=store.readAll().find(row=>row.campaign.id===signal.id)!;
  expect(after.paperExitRemedy).toMatchObject({paperExitAt:clock-30_000,reason:'模拟盘已退出 · 一票否决：1分钟内跌幅 >= 5%'});
  expect(after.status.state).toBe('closed');
  expect(runner.statuses().find(row=>row.id===signal.id)!.paperCheck).toMatchObject({remedy:{paperExitAt:clock-30_000}});
  await runner.tick(clock+1000);
  expect(v.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL')).toHaveLength(1);
});

it('an executor-audited paper exit closes the followed live position (paper-exit-follow-v1)',async()=>{
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  armedSignal(signal,at);
  const guard={guardFollowPosition:vi.fn(async()=>'covered' as const),
    entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>(async()=>{})};
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const runner=createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,async()=>({observedAt:clock,positions:[]}),undefined,guard);
  runner.ingest([signal],at);await runner.tick(at);
  clock=store.readAll()[0].managed!.checkpoint!.endTime!+60_000;
  expect(runner.notePaperExit('not-followed',clock,'x')).toBe(false);
  expect(runner.notePaperExit(signal.id,clock-1000,'巡检确认漏退')).toBe(true);
  await vi.waitFor(()=>expect(store.readAll().find(row=>row.campaign.id===signal.id)!.status.state).toBe('closed'));
  expect(v.order.mock.calls.filter(([, ,o,send])=>send && o.side==='SELL')).toHaveLength(1);
});

it('a tick requested while the executor is busy runs right after it finishes (live-close-fastlane-v1)',async()=>{
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  const other=campaign(at,{symbol:'OTHERUSDT',exchange:'binance'});
  other.id='other-signal';
  let release!:()=>void;
  v.market.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve(market);}));
  v.market.mockImplementation(async(...args:unknown[])=>({...market,symbol:args[0] as string}));
  const runner=createUsdtFollower(store,v,owner,'hedge',at);
  runner.ingest([signal],at);
  const first=runner.tick(at);
  runner.ingest([signal,other],at);
  await runner.tick(at);
  expect(v.market).not.toHaveBeenCalledWith('OTHERUSDT');
  release();
  await first;
  await vi.waitFor(()=>expect(v.market).toHaveBeenCalledWith('OTHERUSDT'));
});

async function followedAddition(changedBeforeBuy = false, inspectFollowStop?: NonNullable<Parameters<typeof createUsdtFollower>[10]>['inspectFollowStop'], beforeAddDispatch?:()=>Promise<void>) {
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  armedSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  delete plan.mirrorTakeProfit;
  plan.addition={...fixedBudget,supportOffsetAtr:1,breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}};
  const guard={inspectFollowStop,guardFollowPosition:vi.fn(async()=>'covered' as const),
    entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>(async()=>{})};
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const runner=createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,async()=>({observedAt:clock,positions:[]}),undefined,guard);
  runner.ingest([signal],at);await runner.tick(at);
  const before=store.readAll()[0],managed=before.managed!;
  clock=managed.checkpoint!.endTime!;
  const other=campaign(clock,{symbol:'OTHERUSDT',exchange:'binance'});
  other.id='other-signal';
  armedSignal(other,clock);
  other.frozenMonitor!.checkpoint!.boxStopStates={};
  runner.ingest([signal,other],clock);
  const decision={kind:'add' as const,through:clock,action:{action:'add' as const,id:'managed-'+managed.revision,at:clock,notional:12},
    evidence:{at:clock,price:4,quantity:3,notional:12,sizing:{support:3.8,atr:.2}}};
  await runner.acceptManagedUpdate(signal.id,managed.revision,managed.checkpoint!,decision as Parameters<typeof runner.updateManaged>[3],0,managed.followBasis!.version);
  const steps:string[]=[];
  v.readCampaign.mockClear();
  v.check.mockImplementation(async(...args:unknown[])=>{steps.push('check '+(args[0] as {symbol:string}).symbol);return undefined;});
  v.market.mockImplementation(async(...args:unknown[])=>({...market,symbol:args[0] as string}));
  if (changedBeforeBuy) v.heldUnits.mockResolvedValueOnce(0);
  const receivedAdds:string[]=[];
  if (beforeAddDispatch) {
    const transmit=v.order.getMockImplementation()!;
    v.order.mockImplementation(async (...args)=>{
      const [, ,order,send,check]=args;
      if (send && order.role==='add') {
        await beforeAddDispatch();
        check?.();
        receivedAdds.push(order.id);
      }
      return transmit(...args);
    });
  }
  await runner.tick(clock);
  return {v,steps,row:store.readAll().find(row=>row.campaign.id===signal.id)!,decision,receivedAdds};
}

it('adds to a followed position after one fill reconciliation, ahead of fresh openings (live-addition-fastlane-v1)',async()=>{
  const {v,steps,row,decision}=await followedAddition();
  const buys=v.order.mock.calls.filter(([, ,o,send])=>send && o.role==='add');
  expect(buys,row.status.issue).toHaveLength(1);
  // One full fill read before the buy; the read after it belongs to the post-fill stop update.
  const submitted=v.order.mock.invocationCallOrder[v.order.mock.calls.findIndex(([, ,o,send])=>send && o.role==='add')];
  expect(v.readCampaign.mock.invocationCallOrder.filter(order=>order<submitted)).toHaveLength(1);
  expect(v.heldUnits).toHaveBeenCalledTimes(1);
  expect(steps[0]).toBe('check '+symbol);
  expect(row.orders[decision.action.id].preBuyProtection).toBeDefined();
});

it('stops an addition when the held long changed after the pre-buy stop (live-addition-fastlane-v1)',async()=>{
  const {v,row,decision}=await followedAddition(true);
  expect(v.order.mock.calls.filter(([, ,o,send])=>send && o.role==='add')).toHaveLength(0);
  expect(row.orders[decision.action.id]).toBeUndefined();
  expect(row.status.issue).toContain('加仓前实际余仓变化');
});

it('reads only the long side quantity for the pre-buy recheck (live-addition-fastlane-v1)',async()=>{
  const reads:string[]=[];
  const venue=createUsdtExchange(async(method,path)=>{
    reads.push(method+' '+path);
    return [{symbol,positionSide:'SHORT',positionAmt:'-5'},{symbol,positionSide:'LONG',positionAmt:'2.500'}];
  });
  expect(await venue.heldUnits(market,'hedge')).toBe(2500);
  expect(await venue.heldUnits(market,'one-way')).toBe(0);
  expect(reads).toEqual(['GET /fapi/v3/positionRisk','GET /fapi/v3/positionRisk']);
});

it('reconciles a pre-buy stop that sells existing longs before an addition and reevaluates the smaller real position',async()=>{
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  armedSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  delete plan.mirrorTakeProfit;
  plan.addition={...fixedBudget,supportOffsetAtr:1,breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}};
  const guard={guardFollowPosition:vi.fn(async()=>'covered' as const),
    entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>()};
  const start=()=>createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,async()=>({observedAt:clock,positions:[]}),undefined,guard);
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const runner=start();
  runner.ingest([signal],at);await runner.tick(at);
  const before=store.readAll()[0],managed=before.managed!;
  clock=managed.checkpoint!.endTime!;
  const decision={kind:'add' as const,through:clock,action:{action:'add' as const,id:'managed-'+managed.revision,at:clock,notional:12},
    evidence:{at:clock,price:4,quantity:3,notional:12,sizing:{support:3.8,atr:.2}}};
  let child:{id:string;exchangeId:string;quantity:string}|undefined;
  guard.entryGuard.mockImplementation(async(_s,leg,g,op)=>{
    if (!g.increase || g.id===before.entryGuards!.open[0].id) return;
    expect(leg).toBe('LONG');
    if (op==='verify') {
      const sale={id:'early-stop-child',side:'SELL' as const,quantity:g.quantity!,terminal:false};
      const hit=await v.order(market,'hedge',sale,true);
      child={id:sale.id,exchangeId:hit!.exchangeId!,quantity:sale.quantity};
      throw Error('已触发');
    }
    if (op==='cancel') return child;
  });
  runner.ingest([signal],clock);
  await runner.acceptManagedUpdate(signal.id,managed.revision,managed.checkpoint!,decision as Parameters<typeof runner.updateManaged>[3],0,managed.followBasis!.version);
  await runner.tick(clock);
  const after=store.readAll()[0];
  expect(child,after.status.issue).toBeDefined();
  expect(after.orders[decision.action.id]).toBeUndefined();
  expect(after.nativeStop!.id).toBe(before.nativeStop!.id);
  expect(after.status.quantity).toBeCloseTo(before.status.quantity!-Number(child!.quantity));
  expect(after.managed!.checkpoint!.preBuyStopSales).toEqual([expect.objectContaining({orderId:child!.exchangeId,quantity:Number(child!.quantity),realizedPnl:.5})]);
  expect(after.managed!.checkpoint!.remainingQuantity).toBe(after.status.quantity);
  expect(after.managed!.pending).toBeUndefined();
  expect(after.skipped).toContain(decision.action.id);
  await start().tick(clock+5000);
  expect(store.readAll()[0].status.state).toBe('tracking');
  expect(v.order.mock.calls.filter(([, ,o,send])=>send && o.role==='add')).toHaveLength(0);
});

it('protects the verified reopened long if a pre-buy stop flattens the original leg between verification and IOC',async()=>{
  const at=Date.now(),v=exchange(),signal=campaign(at),store=makeStore(file());
  armedSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  delete plan.mirrorTakeProfit;
  plan.addition={...fixedBudget,supportOffsetAtr:1,breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}};
  const original=v.order.getMockImplementation()!;
  let child:{id:string;exchangeId:string;quantity:string}|undefined;
  v.order.mockImplementation(async(m,mode,o,send)=>{
    if(send && o.role==='add') {
      const sold={id:'race-stop',side:'SELL' as const,quantity:'1.500',terminal:false};
      const hit=await original(m,mode,sold,true);
      child={id:sold.id,quantity:sold.quantity,exchangeId:hit!.exchangeId!};
    }
    return original(m,mode,send && o.side==='BUY' && !o.role ? {...o,quantity:'1.500'} : o,send);
  });
  const guard={guardFollowPosition:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['guardFollowPosition']>(async()=>'covered'),
    entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>(async(_s,_leg,g,op)=>
      g.increase && (op==='inspect'||op==='cancel') ? child:undefined)};
  const start=()=>createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,undefined,undefined,undefined,undefined,guard);
  const runner=start();
  runner.ingest([signal],at);await runner.tick(at);
  const before=store.readAll()[0];
  const addAt=at+1;
  signal.frozenMonitor!.checkpoint!.additionFills=[{at:addAt,price:4,quantity:3,notional:12,sizing:{atr:.2,support:3.8}} as NonNullable<typeof signal.frozenMonitor.checkpoint.additionFill>];
  signal.actions.push({id:'add-1',action:'add',at:addAt,notional:12});
  runner.ingest([signal],addAt);await runner.tick(addAt);
  const after=store.readAll()[0],buy=after.orders['add-1'];
  expect(buy?.fills?.length,after.status.issue).toBe(1);
  expect(after.status.quantity,after.status.issue).toBe(Number(buy.quantity));
  expect(after.orders['pre-buy-stop:add-1']?.fills?.length).toBe(1);
  expect(after.nativeStop!.venueCampaignId).not.toBe(before.nativeStop!.venueCampaignId);
  const handoff=guard.guardFollowPosition.mock.calls.at(-1)!;
  expect(handoff[1].fills[0].orderId).toBe(buy.exchangeId);
  expect(handoff[4]).toMatchObject({previous:[before.nativeStop!.id],closedCampaignIds:[before.nativeStop!.venueCampaignId]});
  await start().tick(addAt+11000);
  expect(v.order.mock.calls.filter(([, ,o,send])=>o.role==='add' && send)).toHaveLength(1);
});

it('uses intrabar F when F equals close-confirmed K, only for the matching frozen version',()=>{
  const evidence={sizing:{support:.8802,positionK:.8802},structureEvidence:{guardCloses:1}} as Parameters<typeof fixedAdditionExit>[0];
  expect(fixedAdditionExit(evidence)).toBeUndefined();
  expect(fixedAdditionExit(evidence,{breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}})).toBe(.8802);
});

it('waits for actual entry fills before sizing a fixed percentage mirror', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const original = venue.order.getMockImplementation()!;
  venue.order.mockImplementation((m,mode,order,send) => original(m,mode,{...order,quantity:'8.000',limitPrice:'3.950'},send));
  const guard={guardFollowPosition:vi.fn(async ()=>'covered' as const),entryGuard:vi.fn(async (_symbol,_leg,guard,op)=>{
    if (op==='place' && guard.type==='TAKE_PROFIT_MARKET') expect(venue.order).toHaveBeenCalledOnce();
  })};
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  runner.ingest([signal],at); await runner.tick(at);
  expect(guard.entryGuard).toHaveBeenCalledWith(symbol,'LONG',expect.objectContaining({
    type:'TAKE_PROFIT_MARKET',quantity:'4.000',price:'4.148',workingType:'CONTRACT_PRICE'}),'place');
});

it.each(['partial','zero','unknown'] as const)('arms the addition floor only on confirmed execution (%s)', async outcome=>{
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedSignal(signal,at);
  const frozen=signal.frozenMonitor!;
  const plan=frozen.admission.round.instantMonitor!.plan;
  plan.addition={...fixedBudget,supportOffsetAtr:1,breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}};
  delete plan.mirrorTakeProfit;
  const checks: {price:number;quantity:number}[]=[];
  const events:string[]=[];
  const guard={entryGuard:vi.fn(async(_symbol,_leg,g,op)=>{if(g.increase) events.push(op)}),guardFollowPosition:vi.fn(async (_id,actual,price)=>{
    checks.push({price,quantity:Number(actual.quantity)});
    if (price===3.98) events.push('full-stop');
    return 'covered' as const;
  })};
  const start=()=>createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  const runner=start();
  runner.ingest([signal],at);
  await runner.tick(at);
  const initial=Number(store.readAll()[0].status.quantity);
  const addAt=at+1;
  frozen.checkpoint!.additionFills=[{at:addAt,price:4,quantity:3,notional:12,sizing:{atr:.02,support:1.111,profitFloor:1.111}} as NonNullable<typeof frozen.checkpoint.additionFill>];
  signal.actions.push({id:'add-1',action:'add',at:addAt,notional:12});
  const original=venue.order.getMockImplementation()!;
  let reveal=false;
  venue.order.mockImplementation(async(m,mode,o,send)=>{
    expect(o.floorInputs).toMatchObject({atr:.02,supportOffsetAtr:1});
    if (send) {expect(o.fixedExit).toBeUndefined();expect(events.at(-1)).toBe('verify');events.push('buy');}
    if (outcome==='zero') return {terminal:true,fills:[]};
    const partial=await original(m,mode,{...o,quantity:'0.500',limitPrice:'4.000'},send);
    if (outcome==='unknown'&&!reveal) return;
    return {...partial!,terminal:false};
  });
  runner.ingest([signal],addAt);
  await runner.tick(addAt);
  expect(checks.filter(c=>c.price===3.98)).toEqual(outcome==='partial'?[{price:3.98,quantity:initial+0.5}]:[]);
  const order=store.readAll()[0].orders['add-1'];
  expect(order.preBuyProtection).toMatchObject({quantity:order.quantity,price:'3.983',verifiedAt:expect.any(Number)});
  expect(order.sentAt!).toBeGreaterThanOrEqual(order.preBuyProtection!.verifiedAt);
  expect(events.slice(events.lastIndexOf('buy')+1)).toEqual(outcome==='partial'?['full-stop','cancel']:outcome==='zero'?['cancel']:[]);
  expect(order.fixedExit).toBe(outcome==='partial'?3.98:undefined);
  if (outcome==='zero') {
    expect(order).toMatchObject({terminal:true,fills:[]});
    expect(store.readAll()[0].nativeStop!.price).toBeLessThan(3.98);
  } else {
    reveal=true;
    await start().tick(addAt+70000);
    expect(checks.at(-1)).toEqual({price:3.98,quantity:initial+0.5});
    const calls=venue.order.mock.calls.filter(([, ,o])=>o.id===order.id);
    expect(calls.map(c=>c[3])).toEqual([true,false]);
  }
});

it('guards static-drawdown-only live entries with a pre-entry stop, tightens to MARK_PRICE, retires the temp stop, and places native mirror', async () => {
  const at = Date.now(), venue = exchange(), signal = campaign(at), store = makeStore(file());
  const plan = freezeQualityPlan({
    ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, []),
    mirrorTakeProfit: { enabled: true, gainPct: 5, sellPct: 50 },
  });
  signal.frozenMonitor!.admission.round.instantMonitor!.plan = plan;
  signal.frozenMonitor!.admission.record = { sample: { id: 'signal', source: { symbol } } } as typeof signal.frozenMonitor.admission.record;
  signal.frozenMonitor!.checkpoint = { key: 'fixture', sampleId: 'signal', groupId: plan.id, evaluatedAt: at, status: 'open', endTime: at };
  const events: string[] = [];
  const guard = {
    guardFollowPosition: vi.fn(async () => 'covered' as const),
    entryGuard: vi.fn(async (_symbol, _leg, item, op) => {
      events.push(`${op}:${item.type}:${item.price}`);
    }),
  };
  const runner = createUsdtFollower(store, venue, owner, 'hedge', at, venue.readCampaign, undefined, undefined, undefined, undefined, guard);
  runner.ingest([signal], at);
  await runner.tick(at);
  expect(events).toEqual([
    'place:STOP_MARKET:3.844',
    'verify:STOP_MARKET:3.844',
    'cancel:STOP_MARKET:3.844',
    'place:TAKE_PROFIT_MARKET:4.246',
    'inspect:TAKE_PROFIT_MARKET:4.246',
  ]);
  expect(guard.guardFollowPosition).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ symbol }), 3.922, 'MARK_PRICE');
});

it('verifies router and calculator additions against the live holding ledger, enforces attackFromRound, and rejects excess requests', async () => {
  const at = Date.now(), venue = exchange(), signal = campaign(at), store = makeStore(file());
  const baseV4 = buildFusionV4TemplatePlan(BUILTIN_FEATURES, 'fusion-v4-live', '融合 v4 实盘');
  baseV4.router!.structure.addition!.positionVersion = HOLDING_LEDGER_ADDITION_VERSION;
  baseV4.router!.attack.addition!.positionVersion = HOLDING_LEDGER_ADDITION_VERSION;
  baseV4.router!.structure.mirrorTakeProfit = { enabled: true, gainPct: 5, sellPct: 50 };
  baseV4.router!.attack.mirrorTakeProfit = { enabled: true, gainPct: 5, sellPct: 50 };
  const plan = freezeQualityPlan(baseV4);
  signal.frozenMonitor!.admission.round.instantMonitor!.plan = plan;
  signal.frozenMonitor!.admission.record = { sample: { id: 'signal', source: { symbol } } } as typeof signal.frozenMonitor.admission.record;
  signal.frozenMonitor!.checkpoint = { key: 'fixture', sampleId: 'signal', groupId: plan.id, evaluatedAt: at, status: 'open', endTime: at };
  const guard = { entryGuard: vi.fn(async () => {}), guardFollowPosition: vi.fn(async () => 'covered' as const) };
  const runner = createUsdtFollower(store, venue, owner, 'hedge', at, venue.readCampaign, undefined, undefined, undefined, undefined, guard);
  runner.ingest([signal], at);
  await runner.tick(at);
  expect(guard.entryGuard).toHaveBeenCalledWith(symbol, 'LONG', expect.objectContaining({ type: 'TAKE_PROFIT_MARKET' }), 'place');

  venue.book.mockResolvedValue('5.000');
  const add1At = at + 1;
  signal.frozenMonitor!.checkpoint!.additionFills = [{
    at: add1At, price: 5.0, quantity: 34, notional: 170, lane: 'structure',
    sizing: { support: 4.6, profitFloor: 4.6 },
  } as NonNullable<typeof signal.frozenMonitor.checkpoint.additionFill>];
  signal.actions.push({ id: 'add-1', action: 'add', at: add1At, notional: 170 });
  runner.ingest([signal], add1At);
  await runner.tick(add1At);
  const addOrder = store.readAll()[0].orders['add-1'];
  expect(addOrder?.terminal).toBe(true);
  expect(Number(addOrder.quantity)).toBeGreaterThan(29);
  expect(Number(addOrder.quantity)).toBeLessThanOrEqual(30.78);

  const add2At = at + 2;
  signal.frozenMonitor!.checkpoint!.additionFills!.push({
    at: add2At, price: 5.0, quantity: 5, notional: 25, lane: 'attack',
    sizing: { support: 4.6, profitFloor: 4.6 },
  } as NonNullable<typeof signal.frozenMonitor.checkpoint.additionFill>);
  signal.actions.push({ id: 'add-2', action: 'add', at: add2At, notional: 25 });
  runner.ingest([signal], add2At);
  await runner.tick(add2At);
  expect(store.readAll()[0].orders['add-2']).toBeUndefined();
  expect(runner.statuses()[0].issue).toContain('无法独立核验本轮冻结额度');

  const add3At = at + 3;
  signal.frozenMonitor!.checkpoint!.additionFills!.push({
    at: add3At, price: 5.0, quantity: 2000, notional: 10_000, lane: 'structure',
    sizing: { support: 4.6, profitFloor: 4.6 },
  } as NonNullable<typeof signal.frozenMonitor.checkpoint.additionFill>);
  signal.actions.push({ id: 'add-3', action: 'add', at: add3At, notional: 10_000 });
  runner.ingest([signal], add3At);
  await runner.tick(add3At);
  expect(store.readAll()[0].orders['add-3']).toBeUndefined();
  expect(runner.statuses()[0].issue).toContain('超过本轮冻结加仓额度');
});

function armedTightSignal(signal: UsdtFollowCampaign, at: number) {
  const plan = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]);
  plan.holdingVetoes = [{id:'floor', label:'独立触价止损',kind:'box-stop',direction:'<=',threshold:0,enabled:true,boxStop:defaultBoxStop([])}];
  plan.mirrorTakeProfit = {enabled:true,gainPct:5,sellPct:50};
  plan.nativeStopVersion = NATIVE_STOP_TIGHTEST_VERSION;
  signal.frozenMonitor!.admission.round.instantMonitor!.plan = freezeQualityPlan(plan);
  signal.frozenMonitor!.admission.record = {sample:{id:'signal',source:{symbol}}} as typeof signal.frozenMonitor.admission.record;
  signal.frozenMonitor!.checkpoint = {key:'fixture',sampleId:'signal',groupId:plan.id,evaluatedAt:at,status:'open',endTime:at,boxStopStates:{floor:{count:0,line:3.8,confirmedAt:at}}};
}

it('native-stop-tightest-v2 follows the newest confirmed box line upward and never lowers the exchange stop', async () => {
  const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
  armedTightSignal(signal,at);
  const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
  const make=()=>createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
  const runner=make();
  runner.ingest([signal],at); await runner.tick(at);
  // Opening: the 3% static floor (3.921) beats the 3.8 line, exactly like v1.
  expect(store.readAll()[0].nativeStop).toMatchObject({price:3.921,tightest:NATIVE_STOP_TIGHTEST_VERSION,source:'entry-static'});
  const moveLine=async(line:number)=>{
    const row=store.readAll()[0];
    const checkpoint=row.managed?.checkpoint ?? row.campaign.frozenMonitor!.checkpoint!;
    checkpoint.boxStopStates={floor:{count:0,line,confirmedAt:checkpoint.endTime!}};
    store.save(row);
    await make().tick(Date.now());
    return store.readAll()[0].nativeStop!;
  };
  const raised=await moveLine(3.95);
  expect(raised).toMatchObject({price:3.95,source:'box-line',workingType:'CONTRACT_PRICE'});
  expect(guard.guardFollowPosition).toHaveBeenLastCalledWith(expect.any(String),expect.anything(),3.95,'CONTRACT_PRICE',expect.objectContaining({previous:expect.any(Array)}),true,expect.any(Function));
  // The line falling back does not loosen the stop.
  expect(await moveLine(3.85)).toMatchObject({price:3.95,id:raised.id});
  // A line at or above the bid (4.003) cannot rest on Binance; the web monitor owns that exit.
  expect(await moveLine(4.01)).toMatchObject({price:3.95,id:raised.id});
});

it('native-stop-tightest-v2 keeps the tighter entry stop after the mirror instead of dropping to the free drawdown line', async () => {
  const at=Date.now(), v=exchange(), signal=campaign(at), store=makeStore(file());
  armedTightSignal(signal,at);
  const plan=signal.frozenMonitor!.admission.round.instantMonitor!.plan;
  plan.holdingVetoes!.push({id:'free',label:'自由静态最大回撤',enabled:true,kind:'static-drawdown',direction:'>=',threshold:8});
  const guard={guardFollowPosition:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['guardFollowPosition']>(async(_id,_actual,_price,_working,_replacement,_exact,confirm)=>{
    confirm?.({at:Date.now()+10,algoId:'427',clientAlgoId:'confirmed-stop'});
    return 'covered';
  }),entryGuard:vi.fn<NonNullable<Parameters<typeof createUsdtFollower>[10]>['entryGuard']>()};
  const snapshot=vi.fn(async()=>({observedAt:at,positions:[]}));
  let clock=at;
  const wall=vi.spyOn(Date,'now').mockImplementation(()=>clock);
  onTestFinished(()=>wall.mockRestore());
  const run=createUsdtFollower(store,v,owner,'hedge',at,v.readCampaign,()=>clock,undefined,snapshot,undefined,guard);
  run.ingest([signal],at);
  await run.tick(at);
  const before=store.readAll()[0];
  const tp=before.entryGuards!.open.find(g=>g.type==='TAKE_PROFIT_MARKET')!;
  const original=v.order.getMockImplementation()!;
  const sale={id:'actual-mirror',quantity:tp.quantity!,side:'SELL' as const,terminal:false};
  const partialQuantity=formatQuantity(Math.floor(quantityUnits(sale.quantity,market.step)/2),market.step);
  const report=(await original(market,'hedge',{...sale,quantity:partialQuantity},true))!;
  v.order.mockImplementation(async(m,mode,o,send)=>o.id===sale.id ? {exchangeId:report.exchangeId,terminal:false,fills:[report.fills[0]]} : original(m,mode,o,send));
  guard.entryGuard.mockImplementation(async(_s,_l,g,op)=>g.id===tp.id && op==='inspect'?
    {id:sale.id,exchangeId:report.exchangeId!,quantity:sale.quantity}:undefined);
  clock=at+2000;
  await run.tick(clock);
  const after=store.readAll()[0];
  expect(after.nativeStop).toMatchObject({phase:'mirror',source:'entry-static'});
  // v1 drops to the 8% free line here; v2 keeps the 3% floor (rounded up once no entry line governs).
  expect(after.nativeStop!.price).toBeGreaterThanOrEqual(before.nativeStop!.price!);
  expect(after.nativeStop!.price).toBeLessThan(before.nativeStop!.price!+0.002);
  expect(after.status.mirrorTransitions?.at(-1)?.protectionPrice).toBe(after.nativeStop!.price);
});

it('native-stop-template-lines-v3 never hangs the addition breakeven floor on Binance; v2 still does', async () => {
  const run = async (version: typeof NATIVE_STOP_TIGHTEST_VERSION | typeof NATIVE_STOP_TEMPLATE_LINES_VERSION) => {
    const at=Date.now(), venue=exchange(), signal=campaign(at), store=makeStore(file());
    armedTightSignal(signal,at);
    signal.frozenMonitor!.admission.round.instantMonitor!.plan.nativeStopVersion = version;
    const guard={entryGuard:vi.fn(async()=>{}),guardFollowPosition:vi.fn(async()=>'covered' as const)};
    const make=()=>createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,guard);
    make().ingest([signal],at); const runner=make(); runner.ingest([signal],at); await runner.tick(at);
    const row=store.readAll()[0];
    const open=row.orders.open!;
    // An addition already filled whose frozen breakeven floor F (3.99) sits above every template sell line.
    row.orders['add-1']={...structuredClone(open),side:'BUY',fixedExit:3.99,fills:open.fills!.map(f=>({...f,at:f.at+1}))} as typeof open;
    store.save(row);
    await make().tick(Date.now());
    return store.readAll()[0].nativeStop!;
  };
  const v2=await run(NATIVE_STOP_TIGHTEST_VERSION);
  expect(v2).toMatchObject({source:'addition-floor',price:3.99});
  const v3=await run(NATIVE_STOP_TEMPLATE_LINES_VERSION);
  expect(v3.source).not.toBe('addition-floor');
  expect(v3.price).toBeLessThan(3.99);
  expect(v3).toMatchObject({tightest:NATIVE_STOP_TEMPLATE_LINES_VERSION,stage:'pre-mirror:1'});
});

describe('live-addition-v2', () => {
  const addAt = (at: number) => at + 1000;
  const setup = (v2: boolean, signalPrice = 4, notional = 40) => {
    const at = Date.now(), store = makeStore(file()), venue = exchange(), signal = campaign(at);
    const plan = signal.frozenMonitor!.admission.round.instantMonitor!.plan = { ...signal.frozenMonitor!.admission.round.instantMonitor!.plan };
    if (v2) plan.liveAdditionVersion = LIVE_ADDITION_V2;
    signal.frozenMonitor!.checkpoint = { additionFills: [{ at: addAt(at), price: signalPrice }] } as unknown as typeof signal.frozenMonitor.checkpoint;
    const runner = createUsdtFollower(store, venue, owner, 'hedge', at, venue.readCampaign);
    runner.ingest([signal], at);
    const addAtClock = async (clock: number) => {
      runner.ingest([{ ...structuredClone(signal), actions: [...signal.actions, { id: 'add-1', action: 'add', at: addAt(at), notional }] }], clock);
      await runner.tick(clock);
    };
    const buys = () => venue.order.mock.calls.filter(([, , o, send]) => send && o.side === 'BUY').map(([, , o]) => o);
    return { at, runner, venue, signal, addAtClock, buys, status: () => runner.statuses()[0] };
  };

  it('v1 still voids an addition that reaches the executor after 120 seconds', async () => {
    const t = setup(false);
    await t.runner.tick(t.at);
    await t.addAtClock(addAt(t.at) + 121_000);
    expect(t.buys()).toHaveLength(1);
    expect(t.status().issue).toBe('该笔买入已过时，未追单');
  });

  it('v2 still sends it at 3 minutes while the ask stays within 1% of the signal price', async () => {
    const t = setup(true);
    await t.runner.tick(t.at);
    await t.addAtClock(addAt(t.at) + 180_000);
    expect(t.buys()).toHaveLength(2);
    expect(t.buys()[1].id).toBe(usdtOrderId(owner, t.signal.id, 'add-1'));
  });

  it('v2 waits while the ask is more than 1% above the signal price and voids it after 5 minutes', async () => {
    const t = setup(true, 3.9);
    await t.runner.tick(t.at);
    await t.addAtClock(addAt(t.at) + 180_000);
    expect(t.buys()).toHaveLength(1);
    expect(t.status().issue).toBe('加仓补单等待卖一价回到信号价 1% 以内');
    await t.addAtClock(addAt(t.at) + 240_000);
    expect(t.buys()).toHaveLength(1);
    await t.addAtClock(addAt(t.at) + 301_000);
    expect(t.buys()).toHaveLength(1);
    expect(t.status().issue).toBe('该笔买入已过时，未追单');
  });

  it('v1 skips a round larger than the live budget; v2 buys the reduced budget instead', async () => {
    const v1 = setup(false, 4, 200);
    await v1.runner.tick(v1.at);
    await v1.addAtClock(addAt(v1.at) + 1000);
    expect(v1.buys()).toHaveLength(1);
    expect(v1.status().issue).toBe('请求超过本轮冻结加仓额度，已跳过加仓');
    const v2 = setup(true, 4, 200);
    await v2.runner.tick(v2.at);
    await v2.addAtClock(addAt(v2.at) + 1000);
    expect(v2.buys()).toHaveLength(2);
    const quantity = Number(v2.buys()[1].quantity);
    // fixedBudget freezes 20 coins per round.
    expect(quantity).toBeGreaterThan(19.9);
    expect(quantity).toBeLessThanOrEqual(20);
  });
});

// 【用户要求】2026-12-06「筛选鱼很宝贵，机会不能浪费」：live-entry-v2 首仓有效期从入选确认起算，迟到时卖一价须在模拟盘入场价 1% 以内。
describe('live-entry-v2', () => {
  const build = (v2: boolean, captureDelay: number, entryPrice: number | undefined, confirmAge = 0) => {
    const now = Date.now(), confirmedAt = now - confirmAge, detected = confirmedAt - captureDelay, signalTime = detected - 60_000;
    const source = { id:'hit', symbol, exchange:'binance' as const, timeMs:signalTime, timeLabel:'', fallbackZone:'',
      instantCapture:{ at:detected, page:instantCapturePage() } };
    const record: PreEntryRecord = { id:'hit-row', roundId:'round', status:'matched', matchedAt:confirmedAt, updatedAt:confirmedAt,
      startTime:signalTime, cursor:signalTime, readings:[], sample:{ id:'sample', source, basis:'signal', groups:[], importedAt:detected, enteredAt:signalTime } };
    const plan = freezeQualityPlan({ ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]), addition:fixedBudget,
      positionManagement:{ version:QUALITY_POSITION_MANAGEMENT_VERSION, leverage:5, notional:100 }, ...(v2 ? { liveEntryVersion:LIVE_ENTRY_V2 } : {}) });
    const round: PreEntryRound = { id:'round', state:'complete', instantTrading:true, directAdmission:true, startedAt:detected, updatedAt:confirmedAt,
      liveCapturedAt:detected, liveConfirmedAt:confirmedAt, hours:0, filters:[], instantMonitor:{ version:INSTANT_TEMPLATE_MONITOR, templateId:'plan', name:'plan', plan } };
    const monitorResults = new Map(entryPrice === undefined ? [] : [[record.id, { status:'open', entryTime:Math.floor(confirmedAt/60_000)*60_000, entryPrice }]]);
    const tracking = { admitted:[{ round, record }], alerts:new Map(), monitorResults, enabled:false, active:0, awaitingMail:0, error:'', saving:false, setEnabled:async()=>{} } as unknown as Parameters<typeof usdtFollowCampaigns>[0];
    return { now, row: usdtFollowCampaigns(tracking)[0], detected };
  };
  const send = async (row: UsdtFollowCampaign, now: number, from: number) => {
    const venue = exchange(), store = makeStore(file()), runner = createUsdtFollower(store, venue, owner, 'hedge', from);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      runner.ingest([row], now); await runner.tick(now);
      clock.mockReturnValue(now + 1);
      runner.ingest([row], now + 1); await runner.tick(now + 1);
    } finally { clock.mockRestore(); }
    return { sent: venue.order.mock.calls.filter(call => call[3]), status: runner.statuses()[0] };
  };

  it('v1 (unchanged) still leaves a direct admission confirmed 5 minutes after capture to the simulation only', async () => {
    const { now, row, detected } = build(false, 300_000, 4);
    expect(row.liveEntry).toBeUndefined();
    expect((await send(row, now, detected - 1)).sent).toHaveLength(0);
  });

  it('v2 opens the late confirmation right away while the ask is within 1% of the simulated entry', async () => {
    const { now, row, detected } = build(true, 300_000, 4);
    expect(row.liveEntry).toMatchObject({ entryVersion: LIVE_ENTRY_V2, capturedAt: detected, confirmedAt: now });
    const { sent } = await send(row, now, detected - 1);
    expect(sent).toHaveLength(1);
    expect(sent[0][2].side).toBe('BUY');
  });

  it('v2 waits while the ask is more than 1% above the simulated entry, and does not open without a price', async () => {
    const above = build(true, 300_000, 3.9);
    const waiting = await send(above.row, above.now, above.detected - 1);
    expect(waiting.sent).toHaveLength(0);
    expect(waiting.status.issue).toBe('首仓等待卖一价回到模拟盘入场价 1% 以内');
    const unpriced = build(true, 300_000, undefined);
    expect((await send(unpriced.row, unpriced.now, unpriced.detected - 1)).sent).toHaveLength(0);
  });

  it('v2 keeps a timely confirmation on the original path without the price check', async () => {
    const { now, row, detected } = build(true, 30_000, 3.9);
    expect((await send(row, now, detected - 1)).sent).toHaveLength(1);
  });

  it('v2 still expires 120 seconds after confirmation and refuses confirmations over 30 minutes after capture', async () => {
    const stale = build(true, 300_000, 4, 121_000);
    expect(stale.row.liveEntry?.entryVersion).toBe(LIVE_ENTRY_V2);
    expect((await send(stale.row, stale.now, stale.detected - 1)).sent).toHaveLength(0);
    const tooLate = build(true, 30 * 60_000 + 1, 4);
    expect(tooLate.row.liveEntry).toBeUndefined();
  });
});

// 【用户要求】2026-12-07「目前的有效期太苛刻了，可以放宽」：live-entry-v3 捕到起 300 秒；live-entry-v4 入选起 300 秒，
// 捕到满 300 秒后卖一价不高于模拟盘入场价 3%，从捕到起最多 30 分钟。v1、v2 原样保留（上面的测试不改）。
describe('live-entry-v3 / live-entry-v4', () => {
  const build = (version: LiveEntryVersion | undefined, captureDelay: number, entryPrice: number | undefined, confirmAge = 0) => {
    const now = Date.now(), confirmedAt = now - confirmAge, detected = confirmedAt - captureDelay, signalTime = detected - 60_000;
    const source = { id:'hit', symbol, exchange:'binance' as const, timeMs:signalTime, timeLabel:'', fallbackZone:'',
      instantCapture:{ at:detected, page:instantCapturePage() } };
    const record: PreEntryRecord = { id:'hit-row', roundId:'round', status:'matched', matchedAt:confirmedAt, updatedAt:confirmedAt,
      startTime:signalTime, cursor:signalTime, readings:[], sample:{ id:'sample', source, basis:'signal', groups:[], importedAt:detected, enteredAt:signalTime } };
    const plan = freezeQualityPlan({ ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[]), addition:fixedBudget,
      positionManagement:{ version:QUALITY_POSITION_MANAGEMENT_VERSION, leverage:5, notional:100 }, ...(version ? { liveEntryVersion:version } : {}) });
    const round: PreEntryRound = { id:'round', state:'complete', instantTrading:true, directAdmission:true, startedAt:detected, updatedAt:confirmedAt,
      liveCapturedAt:detected, liveConfirmedAt:confirmedAt, hours:0, filters:[], instantMonitor:{ version:INSTANT_TEMPLATE_MONITOR, templateId:'plan', name:'plan', plan } };
    const monitorResults = new Map(entryPrice === undefined ? [] : [[record.id, { status:'open', entryTime:Math.floor(confirmedAt/60_000)*60_000, entryPrice }]]);
    const tracking = { admitted:[{ round, record }], alerts:new Map(), monitorResults, enabled:false, active:0, awaitingMail:0, error:'', saving:false, setEnabled:async()=>{} } as unknown as Parameters<typeof usdtFollowCampaigns>[0];
    return { now, row: usdtFollowCampaigns(tracking)[0], detected };
  };
  const send = async (row: UsdtFollowCampaign, now: number, from: number) => {
    const venue = exchange(), store = makeStore(file()), runner = createUsdtFollower(store, venue, owner, 'hedge', from);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      runner.ingest([row], now); await runner.tick(now);
      clock.mockReturnValue(now + 1);
      runner.ingest([row], now + 1); await runner.tick(now + 1);
    } finally { clock.mockRestore(); }
    return { sent: venue.order.mock.calls.filter(call => call[3]), status: runner.statuses()[0] };
  };
  const legacy = (row: UsdtFollowCampaign): UsdtFollowCampaign => {
    const { entryWindow: _window, ...liveEntry } = row.liveEntry!;
    return { ...row, liveEntry };
  };

  it('v3 opens a confirmation 250 s after capture without a price check; old executors see v1 and refuse it', async () => {
    const { now, row, detected } = build(LIVE_ENTRY_V3, 250_000, 3.5);
    expect(row.liveEntry).toMatchObject({ entryWindow: LIVE_ENTRY_V3, capturedAt: detected, confirmedAt: now });
    expect(row.liveEntry?.entryVersion).toBeUndefined();
    expect((await send(row, now, detected - 1)).sent).toHaveLength(1);
    expect((await send(legacy(row), now, detected - 1)).sent).toHaveLength(0);
  });

  it('v3 refuses confirmations over 300 s after capture and expires 300 s after capture', async () => {
    expect(build(LIVE_ENTRY_V3, 300_001, 4).row.liveEntry).toBeUndefined();
    const expired = build(LIVE_ENTRY_V3, 200_000, 4, 101_000);
    expect(expired.row.liveEntry?.entryWindow).toBe(LIVE_ENTRY_V3);
    expect((await send(expired.row, expired.now, expired.detected - 1)).sent).toHaveLength(0);
  });

  it('v4 skips the price check until 300 s after capture', async () => {
    const { now, row, detected } = build(LIVE_ENTRY_V4, 200_000, 3.5);
    expect(row.liveEntry).toMatchObject({ entryVersion: LIVE_ENTRY_V2, entryWindow: LIVE_ENTRY_V4 });
    expect((await send(row, now, detected - 1)).sent).toHaveLength(1);
  });

  it('v4 opens a late confirmation within 3% of the simulated entry; old executors apply v2 (1%) and wait', async () => {
    const { now, row, detected } = build(LIVE_ENTRY_V4, 600_000, 3.9);
    expect((await send(row, now, detected - 1)).sent).toHaveLength(1);
    const old = await send(legacy(row), now, detected - 1);
    expect(old.sent).toHaveLength(0);
    expect(old.status.issue).toBe('首仓等待卖一价回到模拟盘入场价 1% 以内');
  });

  it('v4 waits while the ask is over 3% above the simulated entry (cheaper always passes)', async () => {
    const above = build(LIVE_ENTRY_V4, 600_000, 3.85);
    const waiting = await send(above.row, above.now, above.detected - 1);
    expect(waiting.sent).toHaveLength(0);
    expect(waiting.status.issue).toBe('首仓等待卖一价回到模拟盘入场价 3% 以内');
    const cheaper = build(LIVE_ENTRY_V4, 600_000, 5);
    expect((await send(cheaper.row, cheaper.now, cheaper.detected - 1)).sent).toHaveLength(1);
  });

  it('v4 expires 300 s after confirmation and 30 minutes after capture', async () => {
    const stale = build(LIVE_ENTRY_V4, 600_000, 4, 301_000);
    expect((await send(stale.row, stale.now, stale.detected - 1)).sent).toHaveLength(0);
    const capped = build(LIVE_ENTRY_V4, 29 * 60_000, 4, 61_000);
    expect(capped.row.liveEntry?.entryWindow).toBe(LIVE_ENTRY_V4);
    expect((await send(capped.row, capped.now, capped.detected - 1)).sent).toHaveLength(0);
    expect(build(LIVE_ENTRY_V4, 30 * 60_000 + 1, 4).row.liveEntry).toBeUndefined();
  });
});

describe('live-exit-alarm-v2 / live-close-retry-v2 timing', () => {
  it('shifts the delayed-exit alarm by the live entry delay (MORPHOUSDT 2026-12-07)', () => {
    const paperOpen = Date.UTC(2026, 11, 7, 5, 10), close = Date.UTC(2026, 11, 7, 6, 10);
    const liveEffective = Date.UTC(2026, 11, 7, 5, 13); // Binance fill 13:12:44 Beijing → monitor from 13:13
    const liveSell = Date.UTC(2026, 11, 7, 6, 13, 7);
    expect(delayedExitDueAt(close)).toBe(close + 60_000);
    expect(delayedExitDueAt(close, paperOpen, liveEffective)).toBe(close + 5 * 60_000);
    expect(delayedExitDueAt(close, paperOpen, liveEffective)).toBeGreaterThan(liveSell);
  });
  it('backs off close retries and rate-limited steps', () => {
    expect([0, 1, 2, 3, 4, 5, 8, 9].map(closeRetryDelay)).toEqual([0, 0, 0, 10_000, 20_000, 40_000, 300_000, 300_000]);
    expect(stepRetryDelay(Error('boom'), 1)).toBe(3000);
    expect(stepRetryDelay(Error('boom'), 9)).toBe(30_000);
    expect(stepRetryDelay(Error('币安 U 本位请求失败（HTTP 429，代码 -1003）'), 1)).toBe(30_000);
    expect(stepRetryDelay(Error('币安 U 本位请求失败（HTTP 429，代码 -1003）'), 4)).toBe(120_000);
  });
});

// 【用户要求】2026-12-07 executor-exit-takeover-v1：网页断开 2 分钟后执行端接管退出判定（默认开启）。
describe('executor-exit-takeover-v1 engine', () => {
  const followed = (at: number) => {
    const open = campaign(at);
    open.frozenMonitor!.admission.record = { matchedAt: at, sample: { id: 'signal', source: { symbol } } } as typeof open.frozenMonitor.admission.record;
    open.frozenMonitor!.checkpoint = { key: 'fixture', sampleId: 'signal', groupId: 'plan', evaluatedAt: at, status: 'open',
      endTime: Math.floor(at / 60_000) * 60_000, entryTime: Math.floor(at / 60_000) * 60_000, entryPrice: 4 };
    return open;
  };
  const opened = async (at: number) => {
    const venue = exchange(), store = makeStore(file()), open = followed(at);
    const runner = createUsdtFollower(store, venue, owner, 'hedge', at, venue.readCampaign);
    runner.ingest([open], at); await runner.tick(at);
    runner.ingest([open], at); await runner.tick(at);
    return { venue, runner, open };
  };

  it('lists a held, settled follow position and queues a full close only against an unchanged ledger', async () => {
    const at = Date.now(), { venue, runner, open } = await opened(at);
    const [candidate] = runner.takeoverCandidates();
    expect(candidate).toMatchObject({ id: open.id, symbol, exchangeProtected: false, unsettled: false, actionIds: ['open'] });
    expect(candidate.watch).toMatchObject({ buyAt: at, base: { status: 'open' } });
    expect(runner.queueTakeover(open.id, 'stale', { id: 'close', at, action: 'close' }, 'x')).toBe(false);
    expect(runner.queueTakeover(open.id, candidate.key, { id: 'close', at: at + 60_000, action: 'close' }, '执行端接管：策略触发退出，全仓平', at + 61_000)).toBe(true);
    expect(runner.statuses()[0].takeover).toEqual([{ at: at + 61_000, actionId: 'close', signalAt: at + 60_000, note: '执行端接管：策略触发退出，全仓平' }]);
    // The page comes back with its own close at another minute: no sync failure, and only one sell.
    expect(() => runner.ingest([{ ...open, actions: [...open.actions, { id: 'close', at: at + 120_000, action: 'close' }] }], at + 2)).not.toThrow();
    await runner.tick(at + 2);
    expect(venue.order.mock.calls.filter(call => call[3]).map(call => call[2].side)).toEqual(['BUY', 'SELL']);
  });

  it('a conflicting page action the executor never took over still stops the sync', async () => {
    const at = Date.now(), { runner, open } = await opened(at);
    runner.ingest([{ ...open, actions: [...open.actions, { id: 'mirror', at: at + 1, action: 'mirror', fraction: 0.5 }] }], at + 1);
    expect(() => runner.ingest([{ ...open, actions: [...open.actions, { id: 'mirror', at: at + 1, action: 'mirror', fraction: 0.4 }] }], at + 2)).toThrow('已记载条件不一致');
  });

  it('treats only a confirmed stop plus a live take-profit on Binance as exchange-protected', () => {
    const stop = { id: 's', confirmed: { id: 's', phase: 'entry' as const, price: 3.9, at: 1 } };
    const tp = (state: 'active' | 'sent' | 'retired') => ({ open: [{ id: 'tp', type: 'TAKE_PROFIT_MARKET' as const, price: '4.2', state }] });
    expect(takeoverExchangeProtected({ nativeStop: stop, entryGuards: tp('active') })).toBe(true);
    expect(takeoverExchangeProtected({ nativeStop: stop })).toBe(false);
    expect(takeoverExchangeProtected({ nativeStop: stop, entryGuards: tp('retired') })).toBe(false);
    expect(takeoverExchangeProtected({ nativeStop: stop, entryGuards: tp('sent') })).toBe(false);
    expect(takeoverExchangeProtected({ nativeStop: { id: 's' }, entryGuards: tp('active') })).toBe(false);
    expect(takeoverExchangeProtected({ nativeStop: { ...stop, exitAt: 2 }, entryGuards: tp('active') })).toBe(false);
  });
});


it('reserves the last live seat synchronously, persists full receipts and never backfills a skipped capture',()=>{
  const at=Date.now(), store=makeStore(file()),venue=exchange();
  const make=(name:string,symbol=name,time=at)=>({...campaign(time,{symbol:symbol+'USDT',exchange:'binance'}),id:'fish-instant-'+name});
  const runner=createUsdtFollower(store,venue,owner,'hedge',at-1);
  runner.ingest(['1','2','3','4','5'].map(s=>make(s)),at);
  runner.ingest([make('last')],at);
  runner.ingest(['A','B','C','D'].map(s=>make(s)),at);
  expect(runner.statuses().filter(s=>s.state==='waiting')).toHaveLength(6);
  expect(runner.statuses().filter(s=>s.issue==='持仓已满，跳过自动开仓')).toHaveLength(4);
  expect(venue.order).not.toHaveBeenCalled();
  const winner=store.readAll().find(r=>r.campaign.id==='fish-instant-last')!;
  winner.status.state='ignored';winner.seatReleasedAt=at+3;
  winner.orders.open={id:'test-cancel',side:'BUY',quantity:'1',terminal:true,fills:[]};store.save(winner);
  const restored=createUsdtFollower(store,venue,owner,'hedge',at-1);
  restored.ingest([make('A'),make('B')],at+4);
  expect(restored.statuses().filter(s=>s.state==='waiting')).toHaveLength(5);
  // Independently caught after A, before the last cancellation, delivered while the seat is available.
  restored.ingest([make('A-new','A',at+2)],at+4);
  expect(restored.statuses().find(s=>s.id==='fish-instant-A-new')?.state).toBe('waiting');
  expect(restored.statuses().filter(s=>s.state==='waiting')).toHaveLength(6);
});


describe('current Binance automatic seats',()=>{
  const make=(id:string,at:number)=>({...campaign(at,{symbol:id+'USDT',exchange:'binance'}),id});
  it('releases only expired unsent reservations and keeps an unresolved POST despite age',async()=>{
    const at=Date.now(), old=at-600_000,store=makeStore(file()),venue=exchange();
    const original=createUsdtFollower(store,venue,owner,'hedge',old-1);
    original.ingest(['a','b','c','d','e','f'].map(id=>make(id,old)),old);
    const [pending]=store.readAll();
    pending.orders.open={id:'pending',side:'BUY',quantity:'1',terminal:false};store.save(pending);
    const runner=createUsdtFollower(store,venue,owner,'hedge',old-1);
    await Promise.all(['g','h','i','j','k','l'].map(id=>runner.ingestCurrent([make(id,at)])));
    expect(runner.statuses().find(s=>s.id==='k')?.state).toBe('waiting');
    expect(runner.statuses().find(s=>s.id==='l')?.issue).toBe('持仓已满，跳过自动开仓');
    expect(venue.order).not.toHaveBeenCalled();
  });
  it.each(['flat','partial','unavailable','wrong order'] as const)('checks %s against original order and fills before granting the last seat',async(scenario)=>{
    const at=Date.now(), store=makeStore(file()),venue=exchange();
    const base=createUsdtFollower(store,venue,owner,'hedge',at-2);
    base.ingest([...['a','b','c','d','e'].map(id=>make(id,at)),{...campaign(at),id:'held'}],at);
    const held=store.readAll().find(row=>row.campaign.id==='held')!;
    const fill={id:'11',at,quantity:1000,price:4,realized:0,commission:0,commissionAsset:'USDT'};
    held.orders.open={id:'open',exchangeId:'21',terminal:true,side:'BUY',quantity:'1',fills:[fill]};
    held.status.state='tracking';held.status.quantity=1;store.save(held);
    const read=vi.fn(async():Promise<UsdtLiveCampaign>=>{
      if(scenario==='unavailable') throw Error('offline');
      const flat=scenario!=='partial';
      const buy:UsdtCampaignFill={...fill,side:'BUY',orderId:scenario==='wrong order'?'22':'21',price:'4',quantity:'1',positionQuantity:'1',action:'open'};
      return {symbol,positionSide:'LONG',direction:'long',asset:'USDT',openedAt:at,
        quantity:flat?'0':'0.5',...(flat?{closedAt:at+1}:{}),fills:[buy,{...buy,id:'12',orderId:'23',
          at:at+1,side:'SELL',action:'reduce',quantity:flat?'1':'0.5',positionQuantity:flat?'1':'0.5'}]};
    });
    const runner=createUsdtFollower(store,venue,owner,'hedge',at-2,read);
    await Promise.all([runner.ingestCurrent([make('first',at)]),runner.ingestCurrent([make('second',at)])]);
    const get=(id:string)=>runner.statuses().find(s=>s.id===id)!;
    if(scenario==='flat') {
      expect(get('first').state).toBe('waiting');expect(get('second').issue).toBe('持仓已满，跳过自动开仓');
    } else {
      expect(get('first').state).toBe('ignored');expect(get('second').state).toBe('ignored');
      expect(get('first').issue).toBe(scenario==='partial'?'持仓已满，跳过自动开仓':'实盘席位尚待币安核对，本次未提交自动首仓');
    }
    expect(read).toHaveBeenCalled();expect(venue.order).not.toHaveBeenCalled();
    expect(store.readAll().find(r=>r.campaign.id==='held')!.orders).toEqual(held.orders);
  });
});

it.each(['cancelled','partial','unknown'] as const)('queries a pending first order without resubmitting it (%s)',async(outcome)=>{
  const at=Date.now(), store=makeStore(file()),venue=exchange();
  const make=(id:string)=>({...campaign(at,{symbol:id+'USDT',exchange:'binance'}),id});
  createUsdtFollower(store,venue,owner,'hedge',at-1).ingest(['a','b','c','d','e','f'].map(make),at);
  const row=store.readAll().find(r=>r.campaign.id==='f')!;
  row.orders.open={id:'original',exchangeId:'21',side:'BUY',quantity:'1',terminal:false};store.save(row);
  venue.order.mockImplementation(async(_m,_mode,order,send)=>{
    expect(send).toBe(false);expect(order.id).toBe('original');
    if(outcome==='unknown') throw Error('request timeout');
    return {exchangeId:'21',terminal:true,fills:outcome==='cancelled'?[]:[
      {id:'31',at,quantity:20,price:4,realized:0,commission:0,commissionAsset:'USDT'}]};
  });
  const runner=createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign);
  await runner.ingestCurrent([make('next')]);
  const result=runner.statuses().find(s=>s.id==='next')!;
  expect(result.state).toBe(outcome==='cancelled'?'waiting':'ignored');
  if(outcome==='unknown') expect(result.issue).toContain('尚待币安核对');
  expect(venue.order).toHaveBeenCalledTimes(1);expect(venue.readCampaign).not.toHaveBeenCalled();
});

it('admits six fresh symbols on a verified flat account even if six old ledgers still show inventory',async()=>{
  const now=Date.now(),at=now-1000,store=makeStore(file()),venue=exchange();
  venue.market.mockImplementation(async(s?:string)=>({...market,symbol:s!}));
  const make=(id:string,t=now)=>({...campaign(t,{symbol:id+'USDT',exchange:'binance'}),id});
  const older=['a','b','c','d','e','f'];
  createUsdtFollower(store,venue,owner,'hedge',at-1).ingest(older.map(id=>make(id,at)),at);
  for(const r of store.readAll()) {
    r.status.quantity=1;r.status.state='tracking';
    r.orders.open={id:'open',exchangeId:'21',terminal:true,side:'BUY',quantity:'1',fills:[
      {id:'11',at,quantity:1000,price:4,realized:0,commission:0,commissionAsset:'USDT'}]};
    store.save(r);
  }
  const read=vi.fn(async(anchor:{symbol:string}):Promise<UsdtLiveCampaign>=>{
    const buy:UsdtCampaignFill={id:'11',at,orderId:'21',price:'4',quantity:'1',positionQuantity:'1',side:'BUY',
      action:'open',realized:0,commission:0,commissionAsset:'USDT'};
    return {symbol:anchor.symbol,openedAt:at,closedAt:at+1,positionSide:'LONG',direction:'long',asset:'USDT',quantity:'0',
      fills:[buy,{...buy,id:'12',orderId:'22',at:at+1,side:'SELL',action:'reduce'}]};
  });
  const runner=createUsdtFollower(store,venue,owner,'hedge',at-1,read);
  const fresh=['g','h','i','j','k','l','m'];
  await runner.ingestCurrent(fresh.map(id=>make(id)));
  expect(runner.statuses().filter(s=>fresh.includes(s.id) && s.state==='waiting')).toHaveLength(6);
  expect(runner.statuses().find(s=>s.id==='m')?.issue).toBe('持仓已满，跳过自动开仓');
  expect(read).toHaveBeenCalledTimes(6);expect(venue.order).not.toHaveBeenCalled();
});

describe('live-first-ioc-v1 isolated execution',()=>{
 const event=(id:string,at:number)=>({...campaign(at,{symbol:id+'USDT',exchange:'binance'}),id});
 const snapshot=async()=>({positions:[]} as never);
 it('grants a late first delivery once and persists terminal full across restore',async()=>{
   const now=Date.now(), t=now-119000,store=makeStore(file()),venue=exchange();
   const run=()=>createUsdtFollower(store,venue,owner,'hedge',t-1,undefined,Date.now,undefined,snapshot,undefined,undefined,true);
   let f=run();await f.ingestCurrent(['1','2','3','4','5','6'].map(id=>event(id,t)));
   await f.ingestCurrent([event('old',t)]);
   expect(store.readAll().find(r=>r.campaign.id==='old')?.status.issue).toContain('持仓已满');
   const released=store.readAll().find(r=>r.campaign.id==='6')!;released.status.state='ignored';released.orders.open={id:'zero',side:'BUY',quantity:'1',terminal:true,fills:[]};store.save(released);
   f=run();await f.ingestCurrent([event('old',t)]);
   await Promise.all([f.ingestCurrent([event('A',t)]),f.ingestCurrent([event('B',now)])]);
   const a=store.readAll().find(r=>r.campaign.id==='A')!;
   expect(a.status.state).toBe('waiting');expect(a.seatWait).toBeUndefined();
   expect(store.readAll().find(r=>r.campaign.id==='B')?.status.issue).toContain('持仓已满');
   expect(store.readAll().find(r=>r.campaign.id==='old')?.status.state).toBe('ignored');
   expect(venue.order).not.toHaveBeenCalled();
 });
 it('rechecks unknown seats without claiming them, preserves expiration',async()=>{
   const t=Date.now(), store=makeStore(file()),venue=exchange();let ok=false;
   const f=createUsdtFollower(store,venue,owner,'hedge',t-1,undefined,Date.now,undefined,async()=>{if(!ok)throw Error('429');return snapshot();},undefined,undefined,true);
   await f.ingestCurrent([event('A',t),event('B',t)]);
   const row=()=>store.readAll().find(r=>r.campaign.id==='A')!;
   expect(row().seatWait).toBeDefined();expect(hasMergedSeat(row(),t)).toBe(false);
   ok=true;await f.tick(t+5500);
   expect(row().seatWait).toBeUndefined();expect(row().status.state).toBe('waiting');
   ok=false;await f.ingestCurrent([event('expired',t)]);await f.tick(t+1000000);
   expect(store.readAll().find(r=>r.campaign.id==='expired')?.status.issue).toContain('有效期内未核清');
 });
 it('keeps a mixed position marked until zero and deduplicates trade ids',()=>{
  const t=Date.now(),store=makeStore(file()),f=createUsdtFollower(store,exchange(),owner,'hedge',t-1);
  f.ingest([event('A',t)],t);const r=store.readAll()[0];
  const o=(id:string,side:'BUY'|'SELL',qty:number)=>({id,exchangeId:id,side,quantity:String(qty),terminal:true,fills:[{id,quantity:qty,price:100,at:t+Number(id),commission:0,commissionAsset:'USDT',realized:0}]});
  r.orders.open=o('1','BUY',100);r.orders['binance:1']=r.orders.open;
  r.orders['binance:2']=o('2','BUY',100);r.orders['binance:3']=o('3','SELL',100);
  expect(mergedSeatLots(r)).toEqual({total:100,marked:true});
  r.orders['binance:4']=o('4','SELL',100);expect(hasMergedSeat(r)).toBe(false);
  r.orders['binance:5']=o('5','BUY',100);expect(mergedSeatLots(r)).toEqual({total:100,marked:false});
  r.orders={'binance:2':o('2','BUY',100),open:{id:'reserve',side:'BUY',terminal:false,quantity:'100'}};
  expect(hasMergedSeat(r)).toBe(true);r.orders.open.terminal=true;
  expect(hasMergedSeat(r)).toBe(false);expect(mergedSeatLots(r).total).toBe(100);
 });
 it.each([[100,'0.10','102.50'],[99.99,'0.1','102.4'],[0.001,'0.00001','0.00102']] as const)('rounds the hard cap downward from %s', (basis,tick,want)=>{expect(entryIocCap(basis,tick)).toBe(want);});
 it('sends a capped IOC at the venue, skips a 103 offer and verifies actual partial fills by order id',async()=>{
  const now=Date.now(),requests:string[]=[];let partial=false;
  const api=createUsdtExchange(async(method,path,p)=>{
   requests.push(method+' '+path);
   if(method==='POST'){
    expect(p).toMatchObject({type:'LIMIT',timeInForce:'IOC',price:'102.5'});const ask=partial?102.4:103;
    const size=ask<=Number(p.price)?1:0;
    return {symbol,orderId:'99',clientOrderId:p.newClientOrderId,side:'BUY',positionSide:'LONG',origQty:'2',executedQty:String(size),status:'EXPIRED',type:'LIMIT',timeInForce:'IOC',price:p.price};
   }
   expect(p).toMatchObject({symbol,orderId:'99'});return [{id:'1',orderId:'99',symbol,positionSide:'LONG',side:'BUY',qty:'1',price:'102.4',time:now,commission:'0',commissionAsset:'USDT',realizedPnl:'0'}];
  });
  const input:UsdtOrder={id:'id',side:'BUY',quantity:'2',terminal:false,entryExecution:LIVE_FIRST_IOC,limitPrice:'102.5',sentAt:now};
  expect((await api.order({...market,step:'1'},'hedge',input,true))?.fills).toEqual([]);
  partial=true;const result=await api.order({...market,step:'1'},'hedge',input,true);
  expect(result).toMatchObject({terminal:true,exchangeId:'99',fills:[{id:'1',quantity:1,price:102.4}]});
  expect(requests.filter(s=>s==='GET /fapi/v1/userTrades')).toHaveLength(1);
 });
});

it('strict entry protects only the confirmed partial IOC and never chases its remainder after expiration',async()=>{
 const at=Date.now(),store=makeStore(file()),venue=exchange(),signal=campaign(at);armedSignal(signal,at);
 signal.frozenMonitor!.checkpoint!.entryPrice=4;
 const guards={entryGuard:vi.fn(async()=>undefined),guardFollowPosition:vi.fn(async()=> 'covered' as const)};
 const run=createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign,undefined,undefined,async()=>({positions:[]} as never),undefined,guards,true);
 const orig=venue.order.getMockImplementation()!;
 venue.order.mockImplementation(async(m,mode,o,send)=>{
   if(send)expect(o).toMatchObject({entryExecution:LIVE_FIRST_IOC,limitPrice:'4.100'});
   return orig(m,mode,{...o,quantity:'8.000',limitPrice:'4.000'},send);
 });
 await run.ingestCurrent([signal]);await run.tick(at+1);
 const held=store.readAll()[0];
 expect(held.orders.open.fills?.reduce((n,f)=>n+f.quantity,0)).toBe(8000);
 expect(held.nativeStop?.protectedQuantity).toBeDefined();
 expect(Number(held.nativeStop!.protectedQuantity)).toBe(8);
 expect(guards.guardFollowPosition.mock.calls.some(call=>Number((call as unknown as any[])[1].quantity)===8&&(call as unknown as any[])[7]===true)).toBe(true);
 const sends=()=>venue.order.mock.calls.filter(c=>c[3]&&c[2].side==='BUY').length;
 expect(sends()).toBe(1);await run.tick(at+600000);expect(sends()).toBe(1);
});

it.each([false,true])('joins a verified manual leg only after a real automatic fill (filled=%s)',async filled=>{
 const at=Date.now(),store=makeStore(file()),venue=exchange(),signal=campaign(at);armedSignal(signal,at);
 signal.frozenMonitor!.checkpoint!.entryPrice=4;
 await venue.order(market,'hedge',{id:'manual',side:'BUY',quantity:'100.000',limitPrice:'4.000',terminal:false},true);
 const read=()=>venue.readCampaign({openingOrderId:'1',positionSide:'LONG'});
 const snap=async()=>({positions:[{symbol,direction:'long',positionSide:'LONG',quantity:(await read()).quantity,entryPrice:'4',leverage:signal.leverage,marginMode:'isolated'}]} as never);
 const g={entryGuard:vi.fn(async()=>undefined),guardFollowPosition:vi.fn(async()=> 'covered' as const)};
 const engine=createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign,undefined,undefined,snap,undefined,g,true,read);
 const send=venue.order.getMockImplementation()!;
 venue.order.mockImplementation((m,md,o,post)=>{if(post)expect(g.entryGuard).not.toHaveBeenCalledWith(expect.anything(),expect.anything(),expect.anything(),'place');return filled?send(m,md,{...o,quantity:'8.000',limitPrice:'4.000'},post):Promise.resolve({terminal:true,fills:[],exchangeId:'2'});});
 await engine.ingestCurrent([signal]);await engine.tick(at+1);
 const row=store.readAll()[0];expect(row.orders.open?.terminal,row.status.issue).toBe(true);
 expect(hasMergedSeat(row)).toBe(filled);
 expect(mergedSeatLots(row)).toEqual({marked:filled,total:filled?108000:0});
 if(filled){expect(row.status.quantity).toBe(108);expect(Number(row.nativeStop?.protectedQuantity)).toBe(108);}
 else {expect(g.guardFollowPosition).not.toHaveBeenCalled();expect(row.status.state).toBe('ignored');}
});

it('resumes an accepted uncertain seat after restart at the original deadline, but not after manual pause/resume',async()=>{
 for(const paused of [false,true]){
  const now=Date.now(), at=now-1600,signal=campaign(at),store=makeStore(file()),venue=exchange();
  armedSignal(signal,at);signal.frozenMonitor!.checkpoint!.entryPrice=4;
  const bad=vi.fn(async()=>{throw Error('rate limited');});
  const first=createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign,Date.now,undefined,bad,undefined,undefined,true);
  await first.ingestCurrent([signal]);expect(store.readAll()[0].seatWait).toBeDefined();
  await first.ingestCurrent([{...campaign(now,{symbol:'BUSDT',exchange:'binance'}),id:'other'}]);expect(bad).toHaveBeenCalledTimes(1);
  if(paused){ first.pauseNewOrders();first.resumeNewOrders(now); }
  const recovered=createUsdtFollower(store,venue,owner,'hedge',now,venue.readCampaign,Date.now,undefined,async()=>({positions:[]} as never),undefined,undefined,true);
  await recovered.ingestCurrent([signal]);await recovered.tick(now+5500);
  const row=store.readAll().find(r=>r.campaign.id===signal.id)!;
  expect(row.status.state).toBe(paused?'ignored':'waiting');expect(row.seatWait).toBeUndefined();
  expect(row.campaign.liveEntry!.capturedAt).toBe(at);
 }
});
it('reconciles independent manual executions into the automatic leg and never inherits an unrelated repurchase',async()=>{
 const at=Date.now(),store=makeStore(file()),venue=exchange(),signal=campaign(at);armedSignal(signal,at);
 signal.notional=410;signal.liveEntry!.notional=410;venue.market.mockResolvedValue({...market,max:250000});
 signal.frozenMonitor!.checkpoint!.entryPrice=4;
 const send=venue.order.getMockImplementation()!;
 const manual=(id:string,side:'BUY'|'SELL')=>send(market,'hedge',{id,side,quantity:'100.000',limitPrice:'4',terminal:false},true);
 let quantity=0;
 const snap=async()=>({positions:quantity?[{symbol,direction:'long',positionSide:'LONG',quantity:String(quantity),entryPrice:'4',leverage:signal.leverage,marginMode:'isolated'}]:[]} as never);
 const g={entryGuard:vi.fn(async()=>undefined),guardFollowPosition:vi.fn(async()=> 'covered' as const)};
 const engine=createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign,Date.now,undefined,snap,undefined,g,true);
 venue.order.mockImplementation((m,md,o,post)=>send(m,md,{...o,quantity:'100.000',limitPrice:'4'},post));
 await engine.ingestCurrent([signal]);await engine.tick(at+1);
 const get=()=>store.readAll().find(r=>r.campaign.id===signal.id)!;
 expect(get().orders.open?.fills?.length,get().status.issue).toBe(1);
 await manual('manual-B','BUY');await manual('manual-S','SELL');quantity=100;
 await engine.tick(at+15000);
 expect(mergedSeatLots(get())).toEqual({marked:true,total:100000});
 expect(Object.values(get().orders).flatMap(o=>o.fills??[])).toHaveLength(3);
 await engine.tick(at+31000);expect(Object.values(get().orders).flatMap(o=>o.fills??[])).toHaveLength(3);
 await manual('manual-flat','SELL');await manual('pure-manual','BUY');
 await engine.tick(at+47000);expect(get().status.state,get().status.issue).toBe('closed');expect(hasMergedSeat(get())).toBe(false);
});

it.each(['basis','tick'] as const)('does not submit when the frozen %s is missing',async missing=>{
 const at=Date.now(),store=makeStore(file()),venue=exchange(),signal=campaign(at);armedSignal(signal,at);
 if(missing==='tick'){signal.frozenMonitor!.checkpoint!.entryPrice=4;venue.market.mockResolvedValue({...market,priceTick:undefined} as never);}
 const engine=createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign,Date.now,undefined,async()=>({positions:[]} as never),undefined,undefined,true);
 await engine.ingestCurrent([signal]);await engine.tick(at+1);expect(venue.order).not.toHaveBeenCalled();expect(store.readAll()[0].orders.open).toBeUndefined();
});

it('checks the combined directional notional without altering an existing manual setup or protection',async()=>{
 let threshold=9999;
 const request=vi.fn(async(method:string,path:string)=>{
  expect(method).toBe('GET');
  if(path.endsWith('/positionRisk'))return [{symbol,positionSide:'LONG',positionAmt:'100',entryPrice:'4'}];
  if(path.endsWith('/openOrders'))return [];
  if(path.endsWith('/openAlgoOrders'))return [{symbol,positionSide:'LONG',side:'SELL',orderType:'STOP_MARKET',clientAlgoId:'manual'}];
  if(path.endsWith('/positionSide/dual'))return {dualSidePosition:true};
  if(path.endsWith('/symbolConfig'))return [{symbol,marginType:'ISOLATED',leverage:'2'}];
  if(path.endsWith('/leverageBracket'))return [{symbol,brackets:[{initialLeverage:10,notionalCap:threshold,notionalFloor:0,maintMarginRatio:0.005}]}];
  throw Error(path);
 });
 const ex=createUsdtExchange(request as never);
 const check=()=>ex.check(market,'hedge',100000,4,false,2,'joined-position',[],undefined,undefined,200,false,0.02);
 expect(await check()).toBe(2);threshold=550;await expect(check()).rejects.toThrow();
});

it('sells the entire verified combined remainder on a frozen strategy close',async()=>{
 const at=Date.now(),store=makeStore(file()),venue=exchange(),signal=campaign(at);armedSignal(signal,at);
 signal.notional=410;signal.liveEntry!.notional=410;venue.market.mockResolvedValue({...market,max:250000});
 signal.frozenMonitor!.checkpoint!.entryPrice=4;
 const send=venue.order.getMockImplementation()!;
 let quantity=0;
 const snap=async()=>({positions:quantity?[{symbol,direction:'long',positionSide:'LONG',quantity:String(quantity),entryPrice:'4',leverage:signal.leverage,marginMode:'isolated'}]:[]} as never);
 const g={entryGuard:vi.fn(async()=>undefined),guardFollowPosition:vi.fn(async()=> 'covered' as const)};
 const make=()=>createUsdtFollower(store,venue,owner,'hedge',at-1,venue.readCampaign,Date.now,undefined,snap,undefined,g,true);
 const run=make();
 venue.order.mockImplementation((m,md,o,post)=>send(m,md,{...o,quantity:o.side==='BUY'?'100.000':o.quantity,limitPrice:'4'},post));
 await run.ingestCurrent([signal]);await run.tick(at+1);
 await send(market,'hedge',{id:'manual-extra',side:'BUY',quantity:'100.000',limitPrice:'4',terminal:false},true);quantity=200;
 await run.tick(at+15000);
 const row=store.readAll().find(r=>r.campaign.id===signal.id)!;expect(row.status.quantity,row.status.issue).toBe(200);
 const action={id:'sell-all',action:'close' as const,at};
 if(row.managed)row.managed.pending={kind:'close',reason:'fixture confirmed exit',through:at,action};
 row.campaign.actions.push(action);store.save(row);
 const restored=make();await restored.tick(at+32000);
 const sale=venue.order.mock.calls.find(([,,o,post])=>post && o.side==='SELL');
 expect(sale?.[2].quantity,store.readAll()[0].status.issue).toBe('200.000');
 expect(hasMergedSeat(store.readAll()[0])).toBe(false);
});

it('可配置名额按合约并发占位，解除后不重放满额回执，重启保留上限',async()=>{
  const t=Date.now(),db=makeStore(file()),venue=exchange();
  const make=(id:string,symbol=id+'USDT')=>({...campaign(t,{symbol,exchange:'binance'}),id});
  const run=()=>createUsdtFollower(db,venue,owner,'hedge',t-1);
  const f=run();expect(f.seatStatus()).toEqual({revision:0,limit:6,used:null});
  const cfg=f.configureSeats(0,1);
  for(const invalid of [0,-1,1.2,Infinity])expect(()=>f.configureSeats(cfg.revision,invalid)).toThrow();
  expect(()=>f.configureSeats(0,null)).toThrow();
  const a=make('first'),b=make('second');await Promise.all([f.ingestCurrent([a]),f.ingestCurrent([b])]);
  expect(f.statuses().find(r=>r.id===b.id)?.issue).toBe('持仓已满，跳过自动开仓');
  expect((await f.inspectSeats()).used).toBe(1);
  await f.ingestCurrent([make('merged',a.source.symbol)]);expect((await f.inspectSeats()).used).toBe(1);
  f.configureSeats(cfg.revision,null);await f.ingestCurrent([b,make('third')]);
  expect(f.statuses().find(r=>r.id===b.id)?.state).toBe('ignored');
  expect((await f.inspectSeats()).used).toBe(2);
  f.configureSeats(2,1);await f.ingestCurrent([make('fourth')]);
  expect(f.statuses().find(r=>r.id==='fourth')?.state).toBe('ignored');
  expect(run().seatStatus().limit).toBe(1);
  expect(venue.order).not.toHaveBeenCalled();
});

it('五个已用合约调至三，降到二后仅允许一个新合约；占用未核清报告待核对',async()=>{
  const at=Date.now(),db=makeStore(file()),venue=exchange();
  const runner=()=>createUsdtFollower(db,venue,owner,'hedge',at-1);
  const make=(id:string)=>({...campaign(at,{symbol:id+'USDT',exchange:'binance'}),id});
  let f=runner();await f.ingestCurrent(['A','B','C','D','E'].map(make));
  expect((await f.inspectSeats()).used).toBe(5);
  f.configureSeats(0,3);await f.ingestCurrent([make('F')]);expect(f.statuses().find(r=>r.id==='F')?.state).toBe('ignored');
  for(const row of db.readAll().filter(r=>['A','B','C'].includes(r.campaign.id))){row.status.state='closed';db.save(row);}
  f=runner();expect((await f.inspectSeats()).used).toBe(2);
  await Promise.all([f.ingestCurrent([make('G')]),f.ingestCurrent([make('H')])]);
  expect(f.statuses().filter(r=>['G','H'].includes(r.id) && r.state==='waiting')).toHaveLength(1);
  expect((await f.inspectSeats()).used).toBe(3);
  const uncertain=createUsdtFollower(db,venue,owner,'hedge',at-1,undefined,undefined,undefined,
    async()=>{throw Error('mock unavailable')},undefined,undefined,true);
  expect((await uncertain.inspectSeats()).used).toBeNull();
});

it('降低上限发生在 BUY 签名前，保留实仓，只拦新增合约',async()=>{
  const t=Date.now(),db=makeStore(file()),venue=exchange();
  const same=campaign(t), held={...campaign(t,{symbol:'OTHERUSDT',exchange:'binance'}),id:'held'};
  const f=createUsdtFollower(db,venue,owner,'hedge',t-1);
  f.configureSeats(0,3);
  f.ingest([held],t);
  // The other symbol has a previously submitted and filled opening, in this account ledger.
  const row=db.readAll()[0];
  row.orders.open={id:'held-order',exchangeId:'10',side:'BUY',terminal:true,quantity:'1',fills:[{id:'9',at:t,price:4,quantity:1000,commission:0,commissionAsset:'USDT',realized:0}]};
  row.status.state='tracking';row.status.quantity=1;db.save(row);
  const perSymbol={...venue,market:async(s:string)=>({...market,symbol:s})};
  const livePositions=async()=>({positions:[{symbol:'OTHERUSDT',positionSide:'LONG',direction:'long',quantity:'1',entryPrice:'4',updatedAt:t}]}) as never;
  const runner=createUsdtFollower(db,perSymbol,owner,'hedge',t-1,undefined,undefined,undefined,livePositions);
  const submit=venue.order.getMockImplementation()!;let posts=0;
  venue.order.mockImplementation(async(m,mode,o,send,check)=>{
    if(send && o.side==='BUY'){runner.configureSeats(1,1);expect(check).toBeTypeOf('function');check!();posts++;}
    return submit(m,mode,o,send,check);
  });
  await runner.ingestCurrent([same]);await runner.tick(t+1);
  expect(posts).toBe(0);
  expect(runner.statuses().find(r=>r.id===same.id)?.issue).toBe('持仓已满，跳过自动开仓');
  expect(db.readAll().find(r=>r.campaign.id===held.id)?.orders.open.exchangeId).toBe('10');
});

it('冷静期在收件、过期补报和签名前生效，解除后仍遵守连亏门槛',async()=>{
  const t=Date.now(), db=makeStore(file()), venue=exchange();
  let blocked=true, loss=false, activateAtWire=false, sent=0;
  const cooldown={gate:()=>blocked?'冷静期跳过':undefined,prepare:async()=>{},ready:()=>true};
  const follow=createUsdtFollower(db,venue,owner,'hedge',t,venue.readCampaign,undefined,undefined,undefined,undefined,undefined,
    false,undefined,()=>loss?'实盘连亏暂停，跳过自动首仓':undefined,undefined,cooldown as never);
  const first=campaign(t);
  await follow.ingestCurrent([first]);await follow.tick(t);
  expect(db.readAll()[0].status).toMatchObject({state:'ignored',issue:'冷静期跳过'});
  const late={...campaign(t-3600000),id:'fish-instant-delayed'};
  await follow.ingestCurrent([late]);
  expect(db.readAll().find(r=>r.campaign.id===late.id)?.status.issue).toBe('冷静期跳过');
  blocked=false;loss=true;
  const second={...campaign(t),id:'fish-instant-loss'};
  await follow.ingestCurrent([first,second]);await follow.tick(t);
  expect(db.readAll().find(r=>r.campaign.id===second.id)?.status.issue).toMatch(/连亏/);
  expect(venue.order).not.toHaveBeenCalled();
  loss=false;
  const original=venue.order.getMockImplementation()!;
  venue.order.mockImplementation(async(m,mode,order,send,check)=>{
    if(send && activateAtWire){blocked=true;expect(check).toBeTypeOf('function');check!();}
    if(send)sent++;return original(m,mode,order,send,check);
  });
  const queued={...campaign(t),id:'fish-instant-queued'};
  await follow.ingestCurrent([queued]);activateAtWire=true;await follow.tick(t+1);
  expect(db.readAll().find(r=>r.campaign.id===queued.id)?.status).toMatchObject({state:'ignored',issue:'冷静期跳过'});
  expect(sent).toBe(0);
  blocked=false;activateAtWire=false;
  await follow.ingestCurrent([first,queued]);await follow.tick(t+2);expect(sent).toBe(0);
  const fresh={...campaign(t+3),id:'fish-instant-fresh'};
  follow.ingest([fresh],t+3);await follow.tick(t+3);expect(sent).toBe(1);
});

it('keeps a paused capture terminal in the cabin across reset and bypasses the gate for funded campaign management', async()=>{
  const at=Date.now(), store=makeStore(file()), venue=exchange();
  let locked=true;
  const gate=vi.fn((captured:number)=>locked || captured<=at ? '实盘连亏暂停，跳过自动首仓':undefined);
  const runner=createUsdtFollower(store,venue,owner,'hedge',at,venue.readCampaign,undefined,undefined,undefined,undefined,undefined,false,undefined,gate);
  const held=campaign(at), source={symbol,caughtAt:at};
  held.frozenMonitor!.admission.record={sample:{source}} as never;
  runner.ingest([held],at);await runner.tick(at);
  expect(store.readAll()[0].status).toMatchObject({state:'ignored',lossPauseSource:source});
  locked=false;runner.ingest([held],at+1);await runner.tick(at+1);expect(venue.order).not.toHaveBeenCalled();
  const fresh={...campaign(at+2),id:'fresh-after-reset'};
  runner.ingest([fresh],at+2);await runner.tick(at+2);
  expect(venue.order.mock.calls.some(c=>c[2].side==='BUY')).toBe(true);
  locked=true;
  runner.ingest([{...fresh,actions:[...fresh.actions,{id:'close',action:'close',at:at+3}]}],at+3);
  await runner.tick(at+16000);
  expect(venue.order.mock.calls.some(c=>c[2].side==='SELL'),JSON.stringify(store.readAll().map(r=>r.status))).toBe(true);
});


it('rechecks the loss permit just before the exchange receives a first BUY and retries only while eligible',async()=>{
  const t=Date.now(), db=makeStore(file()), venue=exchange();
  let revision=0, sends=0;
  const submit=venue.order.getMockImplementation()!;
  venue.order.mockImplementation(async(m,mode,order,send,beforeDispatch)=>{
    if(send && order.side==='BUY'){
      if(revision===0)revision++;
      beforeDispatch?.();
      sends++;
    }
    return submit(m,mode,order,send);
  });
  const prepare=vi.fn(async()=>{const checked=revision;return ()=>checked===revision;});
  const follower=createUsdtFollower(db,venue,owner,'hedge',t,venue.readCampaign,undefined,undefined,undefined,undefined,undefined,false,undefined,()=>undefined,prepare);
  follower.ingest([campaign(t)],t);await follower.tick(t);
  expect(sends).toBe(0);expect(db.readAll()[0].orders.open).toBeUndefined();
  expect(db.readAll()[0].skipped).not.toContain('open');
  follower.ingest([campaign(t)],t+1000);await follower.tick(t+1000);
  expect(sends).toBe(1);expect(prepare).toHaveBeenCalledTimes(2);expect(db.readAll()[0].orders.open.fills?.length).toBe(1);
});

it.each(['full','partial','revision'] as const)('authorizes a new add only on latest independent target coverage (%s)',async state=>{
  const inspect = vi.fn<NonNullable<NonNullable<Parameters<typeof createUsdtFollower>[10]>['inspectFollowStop']>>(
    async (actual,_price,_source,excluded=[]) => ({quantity:actual.quantity,total:actual.quantity,targetQuantity:excluded.length && state==='partial'?'74':actual.quantity,
      full:!(excluded.length && state==='partial'),targetOrders:1,revision:excluded.length && state==='revision'?'changed':'initial',
      text:'止损 186/186，目标 3.2504（合约价）覆盖 74/186，其余 112 @ 3.2442'}));
  const {v,row}=await followedAddition(false,inspect);
  expect(inspect.mock.calls.some(call=>call[3]?.length)).toBe(true);
  expect(v.order.mock.calls.filter(([, ,order,send])=>send && order.role==='add'), row.status.issue).toHaveLength(state==='full'?1:0);
});

it('checks terminal evidence after signing and clears the unsent addition before retrying',async()=>{
  const {usdtStopReceipts}=await import('../../../../scripts/usdt-stop-receipts');
  const receipts=usdtStopReceipts(makeStore(file()));
  const live={symbol,orderType:'STOP_MARKET',algoId:'701',clientAlgoId:'veil-test',algoStatus:'NEW'};
  const request=receipts.observe(async()=>({...live,algoStatus:'CANCELED'}));
  const {row,decision,receivedAdds}=await followedAddition(false,async actual=>({
    full:true,revision:'r',quantity:actual.quantity,targetQuantity:actual.quantity,total:actual.quantity,
    targetOrders:1,text:'已核实',assertCurrent:()=>receipts.assertCurrent([live])
  }),async()=>{await request('GET','/fapi/v1/algoOrder',{algoId:live.algoId});});
  expect(receivedAdds).toEqual([]);
  expect(row.orders[decision.action.id]).toBeUndefined();
  expect(row.status.issue).toContain('终态');
});

describe('mirror fills release capacity only',()=>{
  const make=(id:string,at:number)=>({...campaign(at,{symbol:id+'USDT',exchange:'binance'}),id});
  it.each(['partial','terminal','ordinary','pending','cancelled','unavailable','wrong order','historical'] as const)('checks %s mirror evidence under simultaneous admission',async(scenario)=>{
    const at=Date.now()-100, store=makeStore(file()),venue=exchange();
    const base=createUsdtFollower(store,venue,owner,'hedge',at-2);
    base.ingest([...['a','b','c','d','e'].map(id=>make(id,at)),{...campaign(at),id:'held'}],at);
    const held=store.readAll().find(row=>row.campaign.id==='held')!;
    const fill={id:'11',at,quantity:1000,price:4,realized:0,commission:0,commissionAsset:'USDT'};
    held.orders.open={id:'open',exchangeId:'21',terminal:true,side:'BUY',quantity:'1',fills:[fill]};
    held.orders[scenario==='ordinary'?'stop':'mirror']={id:'reduce',exchangeId:'23',side:'SELL',quantity:'0.8',
      terminal:scenario==='terminal'||scenario==='cancelled',...(scenario==='historical'?{historicalActionId:'past'}:{}),
      fills:scenario==='terminal'?[{...fill,id:'12',at:at+1,quantity:500}]:[]};
    held.status.state='tracking';held.status.quantity=1;store.save(held);
    const read=vi.fn(async():Promise<UsdtLiveCampaign>=>{
      if(scenario==='unavailable') throw Error('offline');
      const pending=scenario==='pending'||scenario==='cancelled';
      const buy:UsdtCampaignFill={...fill,side:'BUY',orderId:scenario==='wrong order'?'22':'21',price:'4',quantity:'1',positionQuantity:'1',action:'open'};
      return {symbol,positionSide:'LONG',direction:'long',asset:'USDT',openedAt:at,
        quantity:pending?'1':'0.5',fills:pending?[buy]:[buy,{...buy,id:'12',orderId:'23',
          at:at+1,side:'SELL',action:'reduce',quantity:'0.5',positionQuantity:'0.5'}]};
    });
    const runner=createUsdtFollower(store,venue,owner,'hedge',at-2,read);
    await Promise.all([runner.ingestCurrent([make('first',at)]),runner.ingestCurrent([make('second',at)])]);
    const get=(id:string)=>runner.statuses().find(s=>s.id===id)!;
    if(scenario==='partial'||scenario==='terminal') {
      expect(get('first').state).toBe('waiting');expect(get('second').issue).toBe('持仓已满，跳过自动开仓');
    } else {
      expect(get('first').state).toBe('ignored');expect(get('second').state).toBe('ignored');
    }
    expect(read).toHaveBeenCalled();expect(venue.order).not.toHaveBeenCalled();
    expect(store.readAll().find(r=>r.campaign.id==='held')!.orders).toEqual(held.orders);
  });
});
it.each(['mirror','stop','unverified'] as const)('strict seat count after restart preserves ownership (%s)',async(kind)=>{
  const at=Date.now()-100,db=makeStore(file()),venue=exchange();
  createUsdtFollower(db,venue,owner,'hedge',at-1).ingest([campaign(at)],at);
  const [row]=db.readAll();
  const fill={id:'11',at,quantity:1000,price:4,realized:0,commission:0,commissionAsset:'USDT'};
  row.orders.open={id:'open',exchangeId:'21',terminal:true,side:'BUY',quantity:'1',fills:[fill]};
  row.orders.child={id:'child',exchangeId:'23',terminal:false,side:'SELL',quantity:'0.8',
    ...(kind==='stop'?{}:{role:'mirror' as const}),fills:[{...fill,id:'12',at:at+1,quantity:500}]};
  row.status.state='tracking';row.status.quantity=0.5;db.save(row);
  const positions=async()=>({observedAt:Date.now(),positions:kind==='unverified'?[]:[
    {symbol,positionSide:'LONG',direction:'long',quantity:'0.5',entryPrice:'4',updatedAt:at+1}]}) as never;
  const f=createUsdtFollower(db,venue,owner,'hedge',at-1,undefined,undefined,undefined,positions,undefined,undefined,true);
  expect((await f.inspectSeats()).used).toBe(kind==='mirror'?0:kind==='stop'?1:null);
  expect(hasMergedSeat(db.readAll()[0])).toBe(true);
  expect(venue.order).not.toHaveBeenCalled();
});
