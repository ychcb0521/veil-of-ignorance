// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createUsdtPositionControls } from '../../../../scripts/usdt-position-controls';
import { createUsdtPositionReader, decodePositions } from '../../../../scripts/usdt-position-reader';
import { openUsdtFollowStore } from '../../../../scripts/usdt-follow-store';
import { createUsdtExchange, readUsdtMarket, UsdtApiError } from '../../../../scripts/usdt-exchange';
import { serveUsdtFollower } from '../../../../scripts/usdt-follow-server';
import { usdtLiveCampaignId, type UsdtLiveCampaign } from '../usdtLiveCampaign';
import { usdtMirrorRevision } from '../usdtPositionMirror';
import type { UsdtPositionControlRequest } from '../usdtPositionControls';

const owner = 'fixture';
const now = Date.UTC(2026, 10, 16, 3, 30);
const symbol = 'BEATUSDT';
const openedAt = now - 50_000;
const market = { symbol, step: '1', marketStep: '1', priceTick: '0.00001', min: 1, max: 100_000, minNotional: 5 };

function venue({ short = false, hedge = false } = {}) {
  const positionSide = short ? 'SHORT' : hedge ? 'LONG' : 'BOTH';
  const actual: UsdtLiveCampaign = {
    symbol, positionSide, openedAt, direction: short ? 'short' : 'long', asset: 'USDT', quantity: '100',
    fills: [{ id: '101', orderId: '201', at: openedAt, price: '0.08', action: 'open', side: short ? 'SELL' : 'BUY',
      quantity: '100', positionQuantity: '100', realized: 0, commission: 0, commissionAsset: 'USDT' }],
  };
  const raw = { symbol, positionSide, positionAmt: short ? '-100' : '100', entryPrice: '0.08',
    markPrice: '0.08', unRealizedProfit: '0', updateTime: openedAt };
  const readCampaigns = vi.fn(async () => ({ observedAt: now, campaigns: [actual] }));
  const orders = new Map<string, Record<string, string>>();
  const conditional = new Map<string, Record<string, string | boolean>>();
  let dropResponse = false;
  const terminal = new Map<string,Record<string,string | boolean>>();
  let nextAlgoId = 301;
  const request = vi.fn(async (method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string> = {}) => {
    if (method === 'GET') {
      if (path.endsWith('/positionRisk')) return [raw];
      if (path.endsWith('/openAlgoOrders')) return [...conditional.values()];
      if (path.endsWith('/order')) return orders.get(params.origClientOrderId);
      if (path.endsWith('/algoOrder')) return params.algoId ? conditional.get(params.algoId) ?? terminal.get(params.algoId) :
        [...conditional.values(),...terminal.values()].find(row => row.clientAlgoId === params.clientAlgoId);
      if (path.endsWith('/symbolConfig')) return [{ symbol, leverage: 5, marginType: 'ISOLATED' }];
    }
    if (method === 'POST' && path.endsWith('/order')) {
      const result = { ...params, clientOrderId: params.newClientOrderId, status: 'FILLED', executedQty: params.quantity };
      orders.set(result.clientOrderId, result);
      if (dropResponse) throw new TypeError('response lost after POST');
      return result;
    }
    if (method === 'POST' && path.endsWith('/algoOrder')) {
      const id = String(nextAlgoId++);
      const result = { ...params, algoId: id, orderType: params.type, algoStatus: 'NEW',
        reduceOnly: params.reduceOnly === 'true', closePosition: params.closePosition === 'true' };
      conditional.set(id, result);
      return result;
    }
    if (method === 'DELETE' && path.endsWith('/algoOrder')) {
      const [key, order] = [...conditional.entries()].find(([id, row]) => id === params.algoId || row.clientAlgoId === params.clientAlgoId)!;
      terminal.set(key,{...order,algoStatus:'CANCELED'});
      conditional.delete(key);
      return { algoId: key, clientAlgoId: order.clientAlgoId, code: '200', msg: 'success' };
    }
    throw Error('Unexpected exchange path or method');
  });
  const store = openUsdtFollowStore(':memory:', 'fixture-account', owner);
  const readMarket = vi.fn(async () => market);
  const invalidate = vi.fn();
  const controls = createUsdtPositionControls(request, store, owner, readMarket, readCampaigns, invalidate, () => now);
  const [position] = decodePositions([raw]);
  const target: UsdtPositionControlRequest['target'] = { symbol, positionSide, openedAt, direction: actual.direction, campaignId: usdtLiveCampaignId(actual),
    revision: usdtMirrorRevision(position) };
  const command = (action: UsdtPositionControlRequest['action']): UsdtPositionControlRequest => ({ id: randomUUID(), target, action });
  return { request, actual, raw, conditional, controls, store, command, readCampaigns, position, dropResponse: () => { dropResponse = true; } };
}

it('exchanges close-all stops with continuous coverage and retains unrelated protection',async()=>{
  const v=venue();
  try {
    const first=randomUUID(), next=randomUUID(), bridge=randomUUID();
    await v.controls.guardFollowPosition(first,v.actual,.07,'CONTRACT_PRICE');
    const other=v.command({kind:'protect',tp:.095,sl:null,fraction:.5});
    await v.controls.execute(other,true,'CONTRACT_PRICE');
    const before=v.request.mock.calls.length;
    const proof=vi.fn(() => expect([...v.conditional.values()].filter(o=>o.orderType==='STOP_MARKET')).toHaveLength(2));
    await expect(v.controls.guardFollowPosition(next,v.actual,.065,'CONTRACT_PRICE',{previous:[first],bridge},true,proof)).resolves.toBe('covered');
    expect(proof).toHaveBeenCalledWith({at:now,algoId:expect.any(String),clientAlgoId:expect.any(String)});
    const writes=v.request.mock.calls.slice(before).filter(([m])=>m!=='GET');
    expect(writes.map(([m])=>m)).toEqual(['POST','DELETE','POST','DELETE']);
    expect(writes[0][2]).toMatchObject({quantity:'100', reduceOnly:'true', triggerPrice:'0.065'});
    expect(writes[2][2]).toMatchObject({closePosition:'true',triggerPrice:'0.065'});
    expect([...v.conditional.values()].map(o=>o.orderType).sort()).toEqual(['STOP_MARKET','TAKE_PROFIT_MARKET']);
    await expect(v.controls.guardFollowPosition(next,v.actual,.065,'CONTRACT_PRICE',{previous:[first],bridge})).resolves.toBe('covered');
    expect(v.request.mock.calls.slice(before).filter(([m])=>m!=='GET')).toHaveLength(4);
  } finally {v.store.close();}
});

it.each([false,true])('prepares the exact exchange remainder before replacing a close-all stop (hedge=%s)',async hedge=>{
  const v=venue({hedge});
  try {
    const old=randomUUID(), next=randomUUID(), bridge=randomUUID();
    await v.controls.guardFollowPosition(old,v.actual,.02457,'CONTRACT_PRICE');
    v.actual.quantity=v.raw.positionAmt='42';
    const original=v.request.getMockImplementation()!;
    v.request.mockImplementation(async(m,path,p={})=>{
      if (m==='POST' && p.closePosition==='true' && [...v.conditional.values()].some(o=>o.closePosition===true))
        throw new UsdtApiError(400,-4130);
      const result=await original(m,path,p);
      if (m==='DELETE') expect([...v.conditional.values()].some(o=>o.triggerPrice==='0.02458' &&
        (o.closePosition===true || o.quantity==='42' && (hedge ? o.positionSide==='LONG' && o.side==='SELL' : o.reduceOnly===true)))).toBe(true);
      return result;
    });
    const changes=v.request.mock.calls.length;
    await expect(v.controls.guardFollowPosition(next,v.actual,.02458,'CONTRACT_PRICE',{previous:[old],bridge})).resolves.toBe('covered');
    const writes=v.request.mock.calls.slice(changes).filter(([method])=>method!=='GET');
    expect(writes.map(([method])=>method)).toEqual(['POST','DELETE','POST','DELETE']);
    expect(writes[0][2]).toMatchObject({quantity:'42',side:'SELL',positionSide:hedge?'LONG':'BOTH',triggerPrice:'0.02458'});
    expect(writes[0][2]?.reduceOnly).toBe(hedge ? undefined : 'true');
    expect([...v.conditional.values()]).toEqual([expect.objectContaining({closePosition:true,triggerPrice:'0.02458'})]);
  } finally {v.store.close();}
});

it.each(['bridge','formal'] as const)('keeps verified coverage after an explicit %s order refusal',async rejected=>{
  const v=venue();
  try {
    const old=randomUUID(),next=randomUUID(),bridge=randomUUID();
    await v.controls.guardFollowPosition(old,v.actual,.07,'CONTRACT_PRICE');
    const original=v.request.getMockImplementation()!;
    v.request.mockImplementation(async(m,path,p={})=>{
      if(m==='POST' && p.triggerPrice==='0.075' && (p.closePosition==='true')===(rejected==='formal')) throw new UsdtApiError(400,-4130);
      return original(m,path,p);
    });
    const swap=()=>v.controls.guardFollowPosition(next,v.actual,.075,'CONTRACT_PRICE',{previous:[old],bridge});
    await expect(swap()).resolves.toBe('pending');
    await expect(swap()).resolves.toBe('pending');
    expect([...v.conditional.values()]).toEqual([expect.objectContaining(rejected==='bridge' ?
      {closePosition:true,triggerPrice:'0.07'} : {closePosition:false,quantity:'100',triggerPrice:'0.075'})]);
    expect(v.request.mock.calls.filter(([m,p])=>m==='POST' && p.endsWith('/order'))).toHaveLength(0);
  } finally {v.store.close();}
});

it('leaves the old stop active when the bridge response is lost or the position has changed',async()=>{
  const v=venue();
  try {
    const old=randomUUID(), next=randomUUID(), bridge=randomUUID();
    await v.controls.guardFollowPosition(old,v.actual,.07,'CONTRACT_PRICE');
    const original=v.request.getMockImplementation()!;
    let bridgeClient:string|undefined,hidden=true;
    v.request.mockImplementation(async(m,path,p={})=>{
      if(m==='POST' && p.quantity==='100' && p.type==='STOP_MARKET') {
        bridgeClient=p.clientAlgoId;
        await original(m,path,p);
        throw new TypeError('lost bridge response');
      }
      if(hidden && bridgeClient && m==='GET') {
        if(p.clientAlgoId===bridgeClient) throw new UsdtApiError(400,-2013);
        if(path.endsWith('/openAlgoOrders')) return [...v.conditional.values()].filter(o=>o.clientAlgoId!==bridgeClient);
      }
      if(!hidden && m==='GET' && p.clientAlgoId && p.clientAlgoId!==bridgeClient) v.raw.positionAmt='85';
      return original(m,path,p);
    });
    const swap=()=>v.controls.guardFollowPosition(next,v.actual,.075,'CONTRACT_PRICE',{previous:[old],bridge});
    await expect(swap()).rejects.toThrow();
    expect(v.request.mock.calls.filter(([m])=>m==='DELETE')).toHaveLength(0);
    hidden=false;
    await expect(swap()).rejects.toThrow('仓位已变化');
    expect(v.request.mock.calls.filter(([m])=>m==='DELETE')).toHaveLength(0);
    expect(v.request.mock.calls.filter(([m,,p])=>m==='POST' && p?.clientAlgoId===bridgeClient)).toHaveLength(1);
  } finally {v.store.close();}
});

it('keeps the verified quantity stop and resumes the same full-position stop after an ambiguous exchange response',async()=>{
  const v=venue();
  try {
    const old=randomUUID(), next=randomUUID(), bridge=randomUUID();
    await v.controls.guardFollowPosition(old,v.actual,.07,'CONTRACT_PRICE');
    const original=v.request.getMockImplementation()!;
    let hidden=true;
    let newStopId:string|undefined;
    v.request.mockImplementation(async(m,path,p={})=>{
      if(m==='POST' && p.closePosition==='true' && p.type==='STOP_MARKET') {
        newStopId=p.clientAlgoId;
        await original(m,path,p);
        throw new TypeError('lost acknowledgement');
      }
      if(hidden && newStopId && m==='GET') {
        if(p.clientAlgoId===newStopId)throw new UsdtApiError(400,-2013);
        if(path.endsWith('/openAlgoOrders'))return [...v.conditional.values()].filter(o=>o.clientAlgoId!==newStopId);
      }
      return original(m,path,p);
    });
    const swap=()=>v.controls.guardFollowPosition(next,v.actual,.075,'CONTRACT_PRICE',{previous:[old],bridge});
    await expect(swap()).resolves.toBe('pending');
    expect(v.request.mock.calls.filter(([m])=>m==='DELETE')).toHaveLength(1);
    expect([...v.conditional.values()]).toContainEqual(expect.objectContaining({closePosition:false,quantity:'100',triggerPrice:'0.075'}));
    hidden=false;
    await expect(swap()).resolves.toBe('covered');
    expect(v.request.mock.calls.filter(([m,,p])=>m==='POST' && p?.clientAlgoId===newStopId)).toHaveLength(1);
    expect([...v.conditional.values()]).toEqual([expect.objectContaining({triggerPrice:'0.075',closePosition:true})]);
  } finally {v.store.close();}
});

it('keeps the original protection on explicit rejection or if the new full stop disappears before cleanup',async()=>{
  for (const reject of [true,false]) {
    const v=venue();
    try {
      const old=randomUUID(), next=randomUUID();
      await v.controls.guardFollowPosition(old,v.actual,.07,'CONTRACT_PRICE');
      const origin=v.request.getMockImplementation()!;
      v.request.mockImplementation(async(m,path,p={})=>{
        if(reject && m==='POST' && p.triggerPrice==='0.075') throw new UsdtApiError(400,-4130);
        return origin(m,path,p);
      });
      const swap=v.controls.guardFollowPosition(next,v.actual,.075,'CONTRACT_PRICE',{previous:[old]},true,proof=>{
        if (!reject) v.conditional.delete(proof.algoId);
      });
      if (reject) await expect(swap).resolves.toBe('pending');
      else await expect(swap).rejects.toThrow('保留原保护');
      expect(v.request.mock.calls.filter(([m])=>m==='DELETE')).toHaveLength(0);
      expect([...v.conditional.values()]).toEqual([expect.objectContaining({triggerPrice:'0.07',closePosition:true})]);
    } finally {v.store.close();}
  }
});

it('closes the selected fraction reduce-only and queries the original order after a lost response', async () => {
  const v = venue();
  try {
    v.dropResponse();
    const cmd = v.command({ kind: 'close', fraction: 0.35 });
    await expect(v.controls.execute(cmd)).resolves.toMatchObject({filledQuantity:'35',pending:false});
    await expect(v.controls.execute(cmd)).resolves.toMatchObject({filledQuantity:'35',pending:false});
    await expect(v.controls.execute({ ...cmd, action: { kind: 'close', fraction: 1 } })).rejects.toThrow('请求编号');
    const mutations = v.request.mock.calls.filter(([method]) => method !== 'GET');
    expect(mutations).toEqual([['POST','/fapi/v1/order',expect.objectContaining({
      side:'SELL',positionSide:'BOTH',quantity:'35',reduceOnly:'true',type:'MARKET',
    })]]);
    expect(v.request).toHaveBeenCalledWith('GET','/fapi/v1/order',expect.objectContaining({
      origClientOrderId: mutations[0][2]?.newClientOrderId,
    }));
  } finally { v.store.close(); }
});

it('uses the correct hedge short leg and removes only orders attached to a closed campaign', async () => {
  const v = venue({ short: true });
  try {
    const cmd = v.command({kind:'protect',tp:.07,sl:.09,fraction:1});
    await expect(v.controls.execute(cmd)).resolves.toMatchObject({pending:false});
    const sent = v.request.mock.calls.filter(([method]) => method === 'POST');
    expect(sent.map(([,path,params])=>[path,params])).toEqual([
      ['/fapi/v1/algoOrder',expect.objectContaining({side:'BUY',positionSide:'SHORT',closePosition:'true',type:'STOP_MARKET',triggerPrice:'0.09'})],
      ['/fapi/v1/algoOrder',expect.objectContaining({side:'BUY',positionSide:'SHORT',closePosition:'true',type:'TAKE_PROFIT_MARKET',triggerPrice:'0.07'})],
    ]);
    expect(sent.every(([, ,params])=> !params?.quantity && !params?.reduceOnly)).toBe(true);
    const detail = await v.controls.readDetails({ observedAt: now, positions: [v.position] });
    expect(detail.positions[0].protectionOrders?.map(row => [row.kind,row.triggerPrice])).toEqual([['sl','0.09'],['tp','0.07']]);
    await v.controls.execute(v.command({kind:'cancel',orderId: detail.positions[0].protectionOrders![1].id}));
    v.actual.closedAt = now - 3;
    v.actual.quantity = '0';
    v.raw.positionAmt = '0';
    await v.controls.cleanup();
    const cancels = v.request.mock.calls.filter(([method]) => method === 'DELETE');
    expect(cancels).toHaveLength(2);
    expect(cancels.at(-1)?.[2]).toEqual({clientAlgoId:sent[0][2]?.clientAlgoId});
    expect(v.controls.hasPending()).toBe(false);
  } finally { v.store.close(); }
});

it('refuses a stale revision or an immediately triggered protection without posting anything', async () => {
  const v = venue();
  try {
    await expect(v.controls.execute(v.command({kind:'protect',tp:.07,sl:.075,fraction:.5}))).rejects.toThrow('方向不符');
    const close = v.command({kind:'close',fraction:1});
    v.raw.updateTime += 1;
    await expect(v.controls.execute(close)).rejects.toThrow('仓位已变化');
    expect(v.request.mock.calls.every(([method]) => method === 'GET')).toBe(true);
  } finally { v.store.close(); }
});

it('routes a limit close to the selected leg as a reducing limit and a conditional close as a separate order',async()=>{
  const v=venue();
  try {
    await v.controls.execute(v.command({kind:'close',fraction:.5,order:{type:'limit',price:'0.081',timeInForce:'GTC'}}));
    await v.controls.execute(v.command({kind:'close',fraction:1,order:{type:'conditional',triggerPrice:'0.075'}}));
    const posts=v.request.mock.calls.filter(([method])=>method==='POST');
    expect(posts).toEqual([
      ['POST','/fapi/v1/order',expect.objectContaining({positionSide:'BOTH',side:'SELL',type:'LIMIT',reduceOnly:'true',quantity:'50',price:'0.081'})],
      ['POST','/fapi/v1/algoOrder',expect.objectContaining({positionSide:'BOTH',side:'SELL',type:'STOP_MARKET',reduceOnly:'true',quantity:'100',triggerPrice:'0.075'})],
    ]);
  }finally{v.store.close();}
});

it('cleans the original protection immediately after a confirmed full close and gates reopening on a failed cancellation', async () => {
  const v = venue();
  const request = v.request.getMockImplementation()!;
  let noCancel = true;
  try {
    await v.controls.execute(v.command({ kind: 'protect', tp: null, sl: .075, fraction: 1 }));
    const clientAlgoId = v.request.mock.calls.find(([method]) => method === 'POST')![2]!.clientAlgoId;
    await request('POST', '/fapi/v1/algoOrder', { symbol, clientAlgoId: 'foreign' });
    v.request.mockImplementation(async (method, path, params) => {
      if (method === 'DELETE' && noCancel) throw new TypeError('connection interrupted');
      const result = await request(method, path, params);
      if (method === 'POST' && path === '/fapi/v1/order') {
        v.actual.closedAt = now;
        v.actual.quantity = '0';
        v.raw.positionAmt = '0';
      }
      return result;
    });
    await expect(v.controls.execute(v.command({ kind: 'close', fraction: 1 }))).resolves.toMatchObject({
      filledQuantity: '100', pending: false, issue: expect.stringContaining('条件单'),
    });
    expect(v.request).toHaveBeenCalledWith('DELETE', '/fapi/v1/algoOrder', { clientAlgoId });
    await expect(v.controls.beforeOpening(symbol)).rejects.toThrow('connection interrupted');
    noCancel = false;
    await expect(v.controls.beforeOpening(symbol)).resolves.toBeUndefined();
    expect(await request('GET', '/fapi/v1/openAlgoOrders')).toEqual([expect.objectContaining({ clientAlgoId: 'foreign' })]);
    expect(v.controls.hasPending()).toBe(false);
  } finally { v.store.close(); }
});

it.each(['confirmed', 'rejected', 'lost response'] as const)('retains the original stop until the replacement is %s', async result => {
  const v = venue();
  const replace = (sl: number) => v.command({ kind: 'protect', tp: null, sl, fraction: 1 });
  const readStops = async () => (await v.controls.readDetails({ observedAt: now, positions: [v.position] }))
    .positions[0].protectionOrders?.map(row => row.triggerPrice);
  try {
    await v.controls.execute(replace(.075));
    const request = v.request.getMockImplementation()!;
    let delayed = result === 'lost response';
    v.request.mockImplementation(async (method, path, params) => {
      if (method === 'POST' && path === '/fapi/v1/algoOrder') {
        if (result === 'rejected') throw new UsdtApiError(400, -2021);
        if (delayed) { await request(method, path, params); throw new TypeError('response lost'); }
      }
      if (delayed && method === 'GET' && path === '/fapi/v1/algoOrder') return undefined;
      return request(method, path, params);
    });
    v.request.mockClear();
    const confirmation = await v.controls.execute(replace(.077));
    const actions = () => v.request.mock.calls.filter(([method]) => method !== 'GET').map(([method]) => method);
    if (result === 'rejected') {
      expect(confirmation.issue).toContain('-2021');
      expect(await readStops()).toEqual(['0.075']);
      expect(actions()).toEqual(['POST']);
    } else {
      if (delayed) {
        expect(confirmation.pending).toBe(true);
        expect(await readStops()).toEqual(['0.075', '0.077']);
        expect(actions()).toEqual(['POST']);
        delayed = false;
        await v.controls.cleanup();
      }
      expect(await readStops()).toEqual(['0.077']);
      expect(actions()).toEqual(['POST', 'DELETE']);
    }
  } finally { v.store.close(); }
});

it('requires the paired origin, token and account for a real position control command', async () => {
  const v = venue();
  const token = 'a'.repeat(64), allowedOrigin = 'https://fixture.test';
  const server = serveUsdtFollower({owner, token, exchange:createUsdtExchange(v.request), store:v.store, mode:'one-way',
    startedAt:now, positionRequest:v.request, positionReader:createUsdtPositionReader(v.request,()=>now),
    campaignReader:v.readCampaigns, managedClock:()=>now, allowedOrigin, port:0});
  await once(server,'listening');
  const address = server.address() as {port:number};
  const endpoint = 'http://127.0.0.1:' + address.port + '/api/usdt-follow';
  const send = (origin:string, key:string, account:string) => fetch(endpoint,{method:'POST',
    headers:{Origin:origin,Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({owner:account,command:'position-control',request:v.command({kind:'close',fraction:1})})});
  try {
    expect((await send('https://wrong.test',token,owner)).status).toBe(403);
    expect((await send(allowedOrigin,'wrong',owner)).status).toBe(401);
    expect((await send(allowedOrigin,token,'wrong')).status).toBe(403);
    expect(v.request).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    v.store.close();
  }
});

it('confirms a full position exchange stop and keeps manual protection when following', async () => {
  const v = venue();
  try {
    const manual = v.command({kind:'protect', fraction:0.5, sl:0.073, tp:null});
    await v.controls.execute(manual);
    const id = randomUUID();
    expect(await v.controls.confirmFollowStop(id, manual.target, 0.07)).toBe(true);
    expect(await v.controls.confirmFollowStop(id, manual.target, 0.07)).toBe(true);
    const writes = v.request.mock.calls.filter(([method]) => method !== 'GET');
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(['POST','/fapi/v1/algoOrder',expect.objectContaining({
      type:'STOP_MARKET', closePosition:'true', workingType:'MARK_PRICE', triggerPrice:'0.07'
    })]);
  } finally { v.store.close(); }
});

it('does not treat a previously acknowledged stop as active after it disappears on Binance', async () => {
  const v = venue();
  try {
    const { target } = v.command({kind:'protect', fraction:1, sl:0.07, tp:null});
    const id = randomUUID();
    expect(await v.controls.confirmFollowStop(id,target,0.07)).toBe(true);
    const original = v.request.getMockImplementation()!;
    v.request.mockImplementation(async (method,path,params) =>
      path.endsWith('/openAlgoOrders') ? [] : original(method,path,params));
    expect(await v.controls.confirmFollowStop(id,target,0.07)).toBe(false);
    expect(v.request.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1);
  } finally { v.store.close(); }
});

it.each(['rejected','timeout'] as const)('distinguishes a definite exchange refusal from a lost stop submission (%s)',async failure=>{
  const v=venue();
  try {
    const original=v.request.getMockImplementation()!;
    v.request.mockImplementation(async(method,path,params)=>{
      if(method==='POST' && path.endsWith('/algoOrder')){
        if(failure==='rejected')throw new UsdtApiError(400,-2021);
        throw new TypeError('network timeout');
      }
      return original(method,path,params);
    });
    const id=randomUUID();
    const state=failure==='rejected'?'exit':'pending';
    expect(await v.controls.guardFollowPosition(id,v.actual,0.07)).toBe(state);
    expect(await v.controls.guardFollowPosition(id,v.actual,0.07)).toBe(state);
    expect(v.request.mock.calls.filter(([method])=>method==='POST')).toHaveLength(1);
  }finally{v.store.close();}
});

it.each(['BOTH','LONG'] as const)('verifies the quantity-bound pre-entry stop can only close longs (%s)', async leg => {
  const v=venue();
  try {
    const stop={id:'veil-pre-sl',type:'STOP_MARKET',price:'0.075',workingType:'CONTRACT_PRICE',quantity:'100',state:'sent'} as const;
    await v.controls.entryGuard(symbol,leg,stop,'place');
    await v.controls.entryGuard(symbol,leg,stop,'verify');
    const post=v.request.mock.calls.find(([method])=>method==='POST')![2];
    expect(post).toMatchObject({side:'SELL',positionSide:leg,type:'STOP_MARKET',quantity:'100'});
    expect(post).not.toHaveProperty('closePosition');
    if(leg==='BOTH') expect(post.reduceOnly).toBe('true');
    else expect(post).not.toHaveProperty('reduceOnly');
  } finally {v.store.close();}
});

it('checks a one-letter asset against the actual trading perpetual contract', async () => {
  const fetcher = vi.fn(async () => Response.json({symbols:[{symbol:'OUSDT', quoteAsset:'USDT', marginAsset:'USDT',
    contractType:'PERPETUAL', status:'TRADING', filters:[
      {filterType:'LOT_SIZE',stepSize:'1',minQty:'1',maxQty:'1000'},
      {filterType:'MARKET_LOT_SIZE',stepSize:'1',minQty:'1',maxQty:'1000'}, {filterType:'MIN_NOTIONAL',notional:'5'},
    ]}]}));
  expect(await readUsdtMarket('OUSDT', fetcher)).toMatchObject({symbol:'OUSDT',step:'1'});
  expect(await readUsdtMarket('QUSDT', fetcher)).toBeUndefined();
});

it.each([true,false])('checks the exact open stop when its individual lookup lags (matching price %s)', async matches => {
  const v = venue();
  try {
    const original = v.request.getMockImplementation()!;
    v.request.mockImplementation(async (method,path,params) => {
      if (method === 'GET' && path.endsWith('/algoOrder')) throw new UsdtApiError(400,-2013);
      const result = await original(method,path,params);
      if (path.endsWith('/openAlgoOrders') && !matches && Array.isArray(result)) return result.map(row => ({...row,triggerPrice:'0.01'}));
      return result;
    });
    const stop = {id:'veil-pre-sl',type:'STOP_MARKET',price:'0.075',workingType:'CONTRACT_PRICE',quantity:'100',state:'sent'} as const;
    const placed = v.controls.entryGuard(symbol,'LONG',stop,'place');
    if (matches) {
      await placed;
      await v.controls.entryGuard(symbol,'LONG',stop,'verify');
    } else await expect(placed).rejects.toThrow('身份或参数待确认');
    expect(v.request.mock.calls.filter(([method]) => method !== 'GET')).toHaveLength(1);
  } finally { v.store.close(); }
});

it('confirms separate close-all stop and quantity-limited mirror on contract price', async () => {
  const v = venue();
  try {
    const stop = {id:'veil-stop',type:'STOP_MARKET',price:'0.075',workingType:'CONTRACT_PRICE',state:'sent'} as const;
    const mirror = {...stop,id:'veil-tp',type:'TAKE_PROFIT_MARKET',price:'0.085',quantity:'50'} as const;
    await v.controls.entryGuard(symbol,'BOTH',stop,'place');
    await v.controls.entryGuard(symbol,'BOTH',mirror,'place');
    const writes = v.request.mock.calls.filter(([method])=>method==='POST');
    expect(writes[0][2]).toMatchObject({closePosition:'true',workingType:'CONTRACT_PRICE'});
    expect(writes[1][2]).toMatchObject({reduceOnly:'true',quantity:'50',workingType:'CONTRACT_PRICE'});
    expect(writes[1][2]).not.toHaveProperty('closePosition');
    await v.controls.entryGuard(symbol,'BOTH',mirror,'cancel');
    await v.controls.entryGuard(symbol,'BOTH',stop,'verify');
  } finally { v.store.close(); }
});

it('edits one exact partial TP while preserving its sibling, quantity and trigger basis', async () => {
  const v = venue();
  try {
    const old = {symbol,positionSide:'BOTH',side:'SELL',orderType:'TAKE_PROFIT_MARKET',algoStatus:'NEW',triggerPrice:'0.09000',
      updateTime:String(now),workingType:'CONTRACT_PRICE',priceProtect:true,quantity:'37',reduceOnly:true,closePosition:false};
    v.conditional.set('91',{...old,algoId:'91'});
    v.conditional.set('92',{...old,algoId:'92'});
    const cmd = v.command({kind:'edit-trigger',orderId:'91',previousPrice:'0.09000',triggerPrice:'0.09200',updatedAt:now});
    await expect(v.controls.execute(cmd)).resolves.toMatchObject({pending:false});
    await v.controls.execute(cmd);
    expect(v.request.mock.calls.filter(([m])=>m!=='GET')).toEqual([
      ['POST','/fapi/v1/algoOrder',expect.objectContaining({type:'TAKE_PROFIT_MARKET',quantity:'37',triggerPrice:'0.09200',
        workingType:'CONTRACT_PRICE',priceProtect:'TRUE',reduceOnly:'true'})],
      ['DELETE','/fapi/v1/algoOrder',{algoId:'91'}]]);
    expect(v.conditional.has('92')).toBe(true);
  } finally { v.store.close(); }
});

it('verifies the actual sized stop by venue identity and quantity before reporting coverage',async()=>{
 const v=venue({hedge:true});
 try{
  const id=randomUUID(),confirm=vi.fn(),check=()=>v.controls.guardFollowPosition(id,v.actual,.07,'CONTRACT_PRICE',undefined,false,confirm,true);
  expect(await check()).toBe('covered');expect(confirm).toHaveBeenCalledTimes(1);
  const stop=[...v.conditional.values()].find(o=>o.orderType==='STOP_MARKET')!;
  expect(Number(stop.quantity)).toBe(100);expect(stop.closePosition).not.toBe(true);
  stop.quantity='50';expect(await check()).toBe('pending');expect(confirm).toHaveBeenCalledTimes(1);
  stop.quantity='100';const next=randomUUID();
  expect(await v.controls.guardFollowPosition(next,v.actual,.071,'CONTRACT_PRICE',{previous:[id]},true,confirm,true)).toBe('covered');
  expect([...v.conditional.values()].some(o=>o.clientAlgoId===stop.clientAlgoId)).toBe(false);
  expect([...v.conditional.values()].some(o=>Number(o.triggerPrice)===.071 && Number(o.quantity)===100)).toBe(true);
 }finally{v.store.close();}
});

it('renews a legacy sized stop after 74 → 186 and preserves existing protection until Binance confirms the target', async () => {
  const v = venue({hedge:true});
  try {
    const formal = randomUUID(), next = randomUUID(), bridge = randomUUID();
    v.actual.quantity = v.raw.positionAmt = '74';
    await expect(v.controls.guardFollowPosition(formal,v.actual,.07,'CONTRACT_PRICE',undefined,true,undefined,true)).resolves.toBe('covered');
    const saved = [...v.conditional.values()][0];
    v.conditional.set('700',{...saved,algoId:'700',clientAlgoId:'manual-keep',triggerPrice:'0.069',quantity:'112'});
    v.actual.quantity = v.raw.positionAmt = '186';
    v.raw.updateTime++;
    const first = v.request.mock.calls.length;
    await expect(v.controls.guardFollowPosition(formal,v.actual,.07,'CONTRACT_PRICE',undefined,true)).resolves.toBe('replace');
    expect(v.request.mock.calls.slice(first).every(([m])=>m==='GET')).toBe(true);
    const split = await v.controls.inspectFollowStop(v.actual,.07,'CONTRACT_PRICE');
    expect(split).toMatchObject({total:'186',targetQuantity:'74',full:false});
    expect(split.text).toContain('112 @ 0.069');
    const previous = {previous:[formal],bridge};
    await expect(v.controls.guardFollowPosition(next,v.actual,.07,'CONTRACT_PRICE',previous,true)).resolves.toBe('covered');
    expect(await v.controls.inspectFollowStop(v.actual,.07,'CONTRACT_PRICE')).toMatchObject({targetQuantity:'186',full:true});
    expect(v.conditional.get('700')?.clientAlgoId).toBe('manual-keep');
    expect(v.request.mock.calls.filter(([m,,p])=>m==='DELETE' && p.clientAlgoId==='manual-keep')).toHaveLength(0);
  } finally { v.store.close(); }
});

it('checks for changing position revision even at unchanged quantity and price', async () => {
  const v=venue({hedge:true});
  try {
    const read=v.request.getMockImplementation()!;
    v.request.mockImplementation(async(m,p,q)=>{
      if(p.endsWith('/openAlgoOrders'))v.raw.updateTime++;
      return read(m,p,q);
    });
    await expect(v.controls.inspectFollowStop(v.actual,.07,'CONTRACT_PRICE')).rejects.toThrow('余仓已变化');
  } finally { v.store.close(); }
});

it('waits on a missing venue snapshot and rotates only after terminal evidence for the same sized stop', async () => {
  const v=venue({hedge:true});
  try {
    const id=randomUUID();
    const check=()=>v.controls.guardFollowPosition(id,v.actual,.07,'CONTRACT_PRICE',undefined,true,undefined,true);
    expect(await check()).toBe('covered');
    const order=[...v.conditional.values()][0];
    const read=v.request.getMockImplementation()!;
    v.request.mockImplementation((m,p,q)=>p.endsWith('/openAlgoOrders') ? Promise.resolve([]) : read(m,p,q));
    expect(await check()).toBe('pending');
    await v.request('DELETE','/fapi/v1/algoOrder',{clientAlgoId:String(order.clientAlgoId)});
    expect(await check()).toBe('replace');
    expect(v.request.mock.calls.filter(([m])=>m==='POST')).toHaveLength(1);
  } finally {v.store.close();}
});

// A mark-price close-all survives the user's cancellation of a tighter contract stop.
function markHandoff() {
  const v=venue({hedge:true}), id=randomUUID(), t={now};
  v.conditional.set('410',{symbol,positionSide:'LONG',side:'SELL',orderType:'STOP_MARKET',algoStatus:'NEW',
    workingType:'MARK_PRICE',triggerPrice:'0.07',algoId:'410',clientAlgoId:'old-stop',closePosition:true});
  const original=v.request.getMockImplementation()!;
  const wire={rejectSized:true,open:false,child:''};
  v.request.mockImplementation(async (m,path,p={})=>{
    if (m==='GET' && path.endsWith('/openOrders')) return wire.open?[{symbol,positionSide:'LONG',side:'SELL'}]:[];
    if (m==='GET' && path.endsWith('/order') && p.orderId==='812') return {orderId:'812',symbol,positionSide:'LONG',side:'SELL',status:wire.child,executedQty:'20'};
    if (m==='POST' && path.endsWith('/algoOrder') && (p.closePosition==='true' || wire.rejectSized)) throw new UsdtApiError(400,-4130);
    return original(m,path,p);
  });
  const controls=()=>createUsdtPositionControls(v.request,v.store,owner,async()=>market,v.readCampaigns,()=>{},()=>t.now);
  const swap=()=>controls().guardFollowPosition(id,v.actual,.07,'CONTRACT_PRICE',undefined,true);
  return {...v,id,t,wire,swap,controls};
}

it('keeps the deadline and the same request across reattachment, restores contract protection without cancelling a guard', async()=>{
  const v=markHandoff();
  try {
    await expect(v.swap()).resolves.toBe('temporary-mark');
    await expect(v.controls().inspectFollowStop(v.actual,.07,'CONTRACT_PRICE')).resolves.toMatchObject({full:false});
    v.t.now+=4999;
    await expect(v.swap()).resolves.toBe('temporary-mark');
    // The old manual close-all occupies the slot, so the first rejected formal order was already sized.
    expect(v.request.mock.calls.filter(([m])=>m==='POST')).toHaveLength(1);
    v.wire.rejectSized=false;
    v.t.now++;
    await expect(v.swap()).resolves.toBe('covered-retain');
    await expect(v.swap()).resolves.toBe('covered-retain');
    expect(v.request.mock.calls.filter(([m])=>m==='DELETE')).toHaveLength(0);
    expect([...v.conditional.values()]).toContainEqual(expect.objectContaining({workingType:'CONTRACT_PRICE',quantity:'100',side:'SELL',positionSide:'LONG'}));
  } finally {v.store.close();}
});

it.each(['under','looser','wrong leg','triggered','limit stop','cancelled'])('rejects unqualified temporary protection: %s',async mode=>{
  const v=markHandoff();
  try {
    const o=v.conditional.get('410')!;
    Object.assign(o,mode==='under'?{closePosition:false,quantity:'99'}:mode==='looser'?{triggerPrice:'0.069'}:
      mode==='wrong leg'?{positionSide:'SHORT'}:mode==='triggered'?{actualOrderId:'812'}:
      mode==='cancelled'?{algoStatus:'CANCELED'}:{orderType:'STOP'});
    if (mode==='triggered') await expect(v.swap()).rejects.toThrow('终态');
    else await expect(v.swap()).resolves.toBe('exit');
  } finally {v.store.close();}
});

it('times out without renewing on changed quantity, waits for in-flight children, and sizes the exit to reconciled fills',async()=>{
  const v=markHandoff();
  try {
    await expect(v.swap()).resolves.toBe('temporary-mark');
    v.t.now+=15_000;
    v.actual.quantity=v.raw.positionAmt='80';
    v.raw.updateTime++;
    await expect(v.swap()).resolves.toBe('temporary-mark');
    v.t.now+=45_000;
    await expect(v.swap()).resolves.toBe('exit');
    const preflight=()=>v.controls().checkHandoffExit(v.actual,'80');
    v.wire.open=true;
    await expect(preflight()).rejects.toThrow();
    v.wire.open=false;
    Object.assign(v.conditional.get('410')!,{algoStatus:'TRIGGERED',actualOrderId:'812'});
    v.wire.child='PARTIALLY_FILLED';
    await expect(preflight()).rejects.toThrow();
    // The parent left the open list but is still returned by the single-order query.
    const parent=v.conditional.get('410')!;
    v.conditional.delete('410');
    const base=v.request.getMockImplementation()!;
    v.request.mockImplementation((m,path,p={})=>m==='GET' && path.endsWith('/algoOrder') && p.algoId==='410'?Promise.resolve(parent):base(m,path,p));
    v.wire.child='FILLED';
    await expect(preflight()).rejects.toThrow();
    v.actual.fills.push({...v.actual.fills[0],id:'999',orderId:'812',side:'SELL',action:'reduce',quantity:'20',positionQuantity:'80'});
    const permit=await preflight();
    expect(typeof permit).toBe('function');
    if (typeof permit==='function') permit();
  } finally {v.store.close();}
});

it('revokes a safety exit when the old stop triggers during signing and recognizes newer formal coverage',async()=>{
  const v=markHandoff();
  try {
    await expect(v.swap()).resolves.toBe('temporary-mark');
    v.t.now+=60_000;
    await expect(v.swap()).resolves.toBe('exit');
    const permit=await v.controls().checkHandoffExit(v.actual,'100');
    expect(typeof permit).toBe('function');
    const base=v.request.getMockImplementation()!, current=v.conditional.get('410')!;
    v.request.mockImplementation((m,path,p={})=>m==='GET' && path.endsWith('/algoOrder') && p.algoId==='410'
      ?Promise.resolve({...current,algoStatus:'TRIGGERING'}):base(m,path,p));
    // An independent single read records the terminal transition in the same account receipt book.
    await expect(v.controls().checkHandoffExit(v.actual,'100')).rejects.toThrow();
    if (typeof permit==='function') expect(permit).toThrow();
    v.conditional.delete('410');
    v.conditional.set('411',{...current,algoId:'411',clientAlgoId:'new-independent',workingType:'CONTRACT_PRICE'});
    await expect(v.controls().checkHandoffExit(v.actual,'100')).resolves.toBe('restored');
  } finally {v.store.close();}
});

it('rechecks conflicting single and list snapshots without resubmitting or discarding the retained parent',async()=>{
  const v=markHandoff();
  try {
    await expect(v.swap()).resolves.toBe('temporary-mark');
    const count=v.request.mock.calls.filter(([m])=>m==='POST').length;
    const base=v.request.getMockImplementation()!;
    v.request.mockImplementation((m,path,p={})=>m==='GET' && path.endsWith('/openAlgoOrders')?Promise.resolve([]):base(m,path,p));
    await expect(v.swap()).rejects.toThrow('不一致');
    expect(v.request.mock.calls.filter(([m])=>m==='POST')).toHaveLength(count);
    expect(v.request.mock.calls.filter(([m])=>m==='DELETE')).toHaveLength(0);
  } finally {v.store.close();}
});
