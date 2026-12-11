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
  return {store,state,query,inspect:()=>controls.inspectFollowStop(actual,price,source)};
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
