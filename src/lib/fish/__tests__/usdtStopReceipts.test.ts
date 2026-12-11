// @vitest-environment node
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';
import {openUsdtFollowStore} from '../../../../scripts/usdt-follow-store';
import {createUsdtPositionControls} from '../../../../scripts/usdt-position-controls';
import {usdtStopReceipts} from '../../../../scripts/usdt-stop-receipts';
import type {UsdtRequest} from '../../../../scripts/usdt-exchange';
import type {UsdtLiveCampaign} from '../usdtLiveCampaign';

const symbol='BTWUSDT', price=3.2504, source='CONTRACT_PRICE';
const old={symbol,side:'SELL',positionSide:'LONG',algoId:'101',clientAlgoId:'veil-fixture',algoStatus:'NEW',
  orderType:'STOP_MARKET',quantity:'186',triggerPrice:String(price),workingType:source,closePosition:false,reduceOnly:true,updateTime:10};
const actual={symbol,direction:'long',positionSide:'LONG',openedAt:1,quantity:'186',fills:[]} as UsdtLiveCampaign;
const risk={symbol,positionSide:'LONG',positionAmt:'186',markPrice:'3.4',entryPrice:'3.2',unRealizedProfit:'0',updateTime:10};
const single='/fapi/v1/algoOrder';

function fixture(file=':memory:', account='fixture') {
  const store=openUsdtFollowStore(file,account,'owner');
  const state={orders:[{...old}],receipt:{...old,algoStatus:'CANCELED'},risk:{...risk},onRisk:()=>{}};
  const transport:UsdtRequest=async(m,path)=>{
    if (m==='GET' && path.endsWith('/positionRisk')) {state.onRisk();return [state.risk];}
    if (m==='GET' && path.endsWith('/openAlgoOrders')) return structuredClone(state.orders);
    if (m==='GET' && path===single) return {...state.receipt};
    if (m==='DELETE' && path===single) return {code:200,algoId:old.algoId,clientAlgoId:old.clientAlgoId};
    throw Error('offline transport rejected '+path);
  };
  const query=usdtStopReceipts(store).observe(transport);
  const controls=createUsdtPositionControls(query,store,'owner',async()=>undefined,async()=>({observedAt:1,campaigns:[]}),()=>{});
  return {store,state,query,controls,inspect:()=>controls.inspectFollowStop(actual,price,source)};
}

it('persists terminal identity across a SQLite reopen and accepts a new Binance ID even with reused client ID',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'stop-reopen-')), db=join(dir,'offline.sqlite');
  try {
    const first=fixture(db);
    try {
      expect((await first.inspect()).full).toBe(true);
      await first.query('GET',single,{clientAlgoId:old.clientAlgoId});
    } finally {first.store.close();}
    const second=fixture(db);
    try {
      await expect(second.inspect()).rejects.toThrow('终态');
      second.state.orders=[{...old,algoId:'102'}];
      expect((await second.inspect()).full).toBe(true);
      second.state.orders=[{...old,clientAlgoId:'ios-spoof'}];
      await expect(second.inspect()).rejects.toThrow('终态');
    } finally {second.store.close();}
    const other=fixture(join(dir,'other.sqlite'),'other-account');
    try {expect((await other.inspect()).full).toBe(true);} finally {other.store.close();}
  } finally {rmSync(dir,{force:true,recursive:true});}
});

it('rejects a mismatched single-order receipt without marking an independent order as terminal',async()=>{
  const v=fixture();
  try {
    await expect(v.query('GET',single,{algoId:'998'})).rejects.toThrow('身份');
    expect((await v.inspect()).full).toBe(true);
    v.state.orders=[{...old,algoId:'103',clientAlgoId:'ios-independent'}];
    await v.query('GET',single,{algoId:old.algoId});
    expect((await v.inspect()).full).toBe(true);
  } finally {v.store.close();}
});

it('invalidates a held proof between its list read and the final risk read, and between proof and dispatch',async()=>{
  const v=fixture();
  try {
    const before=await v.inspect();
    let finish!:()=>void;
    const wait=new Promise<void>(resolve=>{finish=resolve;});
    const q=usdtStopReceipts(v.store).observe(async()=>{await wait;return v.state.receipt;});
    const terminal=q('GET',single,{algoId:old.algoId});
    let reads=0;
    v.state.onRisk=()=>{if(++reads===2)finish();};
    await expect(v.inspect()).rejects.toThrow('终态');
    await terminal;
    expect(()=>before.assertCurrent!()).toThrow('终态');
  } finally {v.store.close();}
});

it('invalidates a proof on a later verified position revision while the signature is pending', async()=>{
  const v=fixture();
  try {
    const proof=await v.inspect();
    v.state.risk.updateTime++;
    await v.inspect();
    expect(()=>proof.assertCurrent!()).toThrow('修订');
  } finally {v.store.close();}
});

it('binds a successful cancellation to its original order even when the ACK omits the symbol',async()=>{
  const v=fixture();
  try {
    const proof=await v.inspect();
    await v.query('DELETE',single,{algoId:old.algoId});
    expect(()=>proof.assertCurrent!()).toThrow('终态');
    await expect(v.inspect()).rejects.toThrow('终态');
  } finally {v.store.close();}
});

it('retains the owner established by a single-order lookup across restart and rejects an altered list identity',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'stop-owner-')), db=join(dir,'ledger.sqlite');
  try {
    const first=fixture(db);
    try {
      first.state.receipt={...old,algoStatus:'NEW'};
      await first.query('GET',single,{algoId:old.algoId});
    } finally {first.store.close();}
    const next=fixture(db);
    try {
      next.state.orders=[{...old,clientAlgoId:'ios-other'}];
      await expect(next.inspect()).rejects.toThrow('冲突');
      next.state.orders=[{...old,algoId:'102',clientAlgoId:'ios-other'}];
      expect((await next.inspect()).full).toBe(true);
    } finally {next.store.close();}
  } finally {rmSync(dir,{force:true,recursive:true});}
});

const openList='/fapi/v1/openAlgoOrders';
it('blocks while a newer list is pending, rejects late positive evidence and requires a fresh proof after recovery',async()=>{
  const v=fixture();
  try {
    const proof=await v.inspect();
    let release!:()=>void;
    const delay=new Promise<void>(r=>{release=r;});
    const slow=usdtStopReceipts(v.store).observe(async()=>{await delay;return [old];});
    const earlier=slow('GET',openList,{symbol});
    expect(()=>proof.assertCurrent!()).toThrow('待核');
    v.state.orders=[];
    await v.query('GET',openList,{symbol});
    expect(()=>proof.assertCurrent!()).toThrow('目标缺口 186');
    release();
    await expect(earlier).rejects.toThrow('过时');
    expect(()=>proof.assertCurrent!()).toThrow('暂停加仓');
    v.state.orders=[old];
    await v.query('GET',openList,{symbol});
    expect(()=>proof.assertCurrent!()).toThrow('暂停加仓');
    const fresh=await v.inspect();expect(fresh.full).toBe(true);expect(()=>fresh.assertCurrent!()).not.toThrow();
  } finally {v.store.close();}
});

it('ignores a late earlier failure after a newer complete verification, and keeps unrelated contracts independent',async()=>{
  const v=fixture();
  try {
    await v.inspect();
    let release!:()=>void;
    const delay=new Promise<void>(r=>{release=r;});
    const slow=usdtStopReceipts(v.store).observe(async()=>{await delay;throw Error('old failure');});
    const pending=slow('GET',openList,{symbol});
    const newer=await v.inspect();
    release();await expect(pending).rejects.toThrow('old failure');
    const failed=usdtStopReceipts(v.store).observe(async()=>{throw Error('network');});
    await expect(failed('GET',openList,{symbol:'OTHERUSDT'})).rejects.toThrow();
    expect(()=>newer.assertCurrent!()).not.toThrow();
    await expect(failed('GET',openList,{symbol})).rejects.toThrow();
    expect(()=>newer.assertCurrent!()).toThrow('待核');
    expect((await v.inspect()).full).toBe(true);
  } finally {v.store.close();}
});

it('re-evaluates the signed addition target, trigger source and pre-buy exclusion on refreshed full-account lists',async()=>{
  const v=fixture();
  try {
    const guard='veil-new-addition';
    const proof=await v.controls.inspectFollowStop(actual,price,source,[guard]);
    v.state.orders=[{...old,quantity:'74'},{...old,algoId:'200',clientAlgoId:'ios-lower',quantity:'112',triggerPrice:'3.2442'},
      {...old,algoId:'201',clientAlgoId:guard}];
    await v.query('GET',openList);
    expect(()=>proof.assertCurrent!()).toThrow('目标缺口 112');
    v.state.orders=[old];
    const next=await v.inspect();
    v.state.orders=[{...old,workingType:'MARK_PRICE'}];
    await v.query('GET',openList,{symbol});
    expect(()=>next.assertCurrent!()).toThrow('目标缺口 186');
  } finally {v.store.close();}
});

it('a failed or malformed current position read invalidates the signed proof without inferring a flat position',async()=>{
  const v=fixture();
  try {
    const proof=await v.inspect();
    const bad=usdtStopReceipts(v.store).observe(async()=>({unavailable:true}));
    await bad('GET','/fapi/v3/positionRisk',{symbol});
    expect(()=>proof.assertCurrent!()).toThrow('余仓待核');
    expect((await v.inspect()).full).toBe(true);
  } finally {v.store.close();}
});

it('compares position-panel revisions without letting earlier cached details invalidate a fresh position',async()=>{
  const v=fixture();
  try {
    const proof=await v.inspect();
    const p={symbol,positionSide:'LONG' as const,direction:'long' as const,quantity:'200',entryPrice:'3.2',markPrice:'3.4',unrealizedPnl:'0',updatedAt:9};
    await v.controls.readDetails({observedAt:100,positions:[p]});
    expect(()=>proof.assertCurrent!()).not.toThrow();
    await v.controls.readDetails({observedAt:101,positions:[{...p,updatedAt:11}]});
    expect(()=>proof.assertCurrent!()).toThrow('修订');
    await expect(v.inspect()).rejects.toThrow('较早');
    v.state.risk.updateTime=12;
    expect((await v.inspect()).full).toBe(true);
  } finally {v.store.close();}
});


it('fences exits while a new ordinary list or single order read is pending and retains a conflicting result', async () => {
  const {createStopObservations}=await import('../../../../scripts/usdt-stop-observations');
  const observations=createStopObservations();
  const leg={symbol:'XPLUSDT',positionSide:'LONG',direction:'long'};
  const check=observations.begin(leg,{risk(){},orders(){},position(){},child(){},
    ordinary(rows){if(!(Array.isArray(rows) && rows.length===0))throw Error('open sale');}});
  observations.start('/fapi/v3/positionRisk',leg.symbol)!([]);
  observations.start('/fapi/v1/openAlgoOrders',leg.symbol)!([]);
  observations.start('/fapi/v1/openOrders',leg.symbol)!([]);
  expect(check).not.toThrow();
  for(const path of ['/fapi/v1/order','/fapi/v1/algoOrder']){
    const finish=observations.start(path,leg.symbol)!;
    expect(check).toThrow();
    finish({});expect(check).not.toThrow();
  }
  const sameAccount=observations.start('/fapi/v1/openOrders')!;
  expect(check).toThrow();
  sameAccount([{symbol:leg.symbol,side:'SELL'}]);
  expect(check).toThrow('open sale');
  observations.start('/fapi/v1/openOrders',leg.symbol)!([]);
  expect(check).toThrow('open sale');
});

it('keeps a child query pending across exit retries and delivers its result to the current permit', async () => {
  const {createStopObservations}=await import('../../../../scripts/usdt-stop-observations');
  const observations=createStopObservations(),leg={symbol:'EDENUSDT',positionSide:'LONG',direction:'long'};
  const begin=()=>{
    const permit=observations.begin(leg,{risk(){},orders(){},ordinary(){},position(){},
      child(order){if((order as {status:string}).status==='PARTIALLY_FILLED')throw Error('unsettled child');}});
    for(const p of ['/fapi/v3/positionRisk','/fapi/v1/openOrders','/fapi/v1/openAlgoOrders'])
      observations.start(p,leg.symbol)!([]);
    return permit;
  };
  const first=begin(), finish=observations.start('/fapi/v1/order',leg.symbol)!;
  expect(first).toThrow();
  const next=begin();expect(next).toThrow();
  finish({status:'PARTIALLY_FILLED'});
  expect(next).toThrow('unsettled child');
  expect(begin()).not.toThrow();
});
