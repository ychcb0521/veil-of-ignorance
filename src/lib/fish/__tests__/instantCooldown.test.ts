// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { openUsdtFollowStore, type UsdtCampaignLedger } from '../../../../scripts/usdt-follow-store';
import { createInstantCooldown, cooldownEvidence } from '../../../../scripts/usdt-instant-cooldown';
import { createUsdtRequest, UnsentLossPause } from '../../../../scripts/usdt-exchange';
import type { UsdtCampaignFill, UsdtLiveCampaign } from '../usdtLiveCampaign';
import type { UsdtFollowCampaign } from '../usdtFollow';
import { COOLDOWN_MS, COOLDOWN_SKIP } from '../instantCooldown';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const at=Date.UTC(2026,11,11,6), symbol='EDENUSDT';
const signal=(capturedAt:number,id='new',s=symbol):UsdtFollowCampaign=>({
  id:'fish-instant-'+id,source:{symbol:s},admittedAt:capturedAt,notional:10,leverage:1,
  liveEntry:{version:1,capturedAt,templateId:'fixture',notional:10,leverage:1},
  actions:[{action:'open',id:'open',at:capturedAt}]
});
function fixture(s=symbol){
  const fills:UsdtCampaignFill[]=[['101','21','BUY',5,-11],['102','22','SELL',2,-2],['103','22','SELL',3,0]].map(
    ([id,orderId,side,n,offset],i)=>({id:String(id),orderId:String(orderId),side:side as 'BUY'|'SELL',
      action:i?'reduce':'open',at:at+Number(offset),price:'2',quantity:String(n),positionQuantity:String(n),commission:0,commissionAsset:'USDT',realized:i?-2:0}));
  const venue:UsdtLiveCampaign={symbol:s,positionSide:'LONG',direction:'long',asset:'USDT',openedAt:at-11,quantity:'0',closedAt:at,fills};
  const row:UsdtCampaignLedger={campaign:signal(at-12,'old-'+s,s),orders:{open:{
    id:'open',exchangeId:'21',side:'BUY',quantity:'5',terminal:true,fills:[{...fills[0],quantity:5,price:2}]}},status:{id:'old',symbol:s,state:'tracking'},skipped:[]};
  return {row,venue};
}
describe('逐笔清零与终止来源',()=>{
  it.each([
    ['网页手动','manual-1','手动卖出'],['策略','close','策略信号平仓'],['离线接管','offline','离线接管平仓'],
    ['跟随模拟盘','paper','模拟盘已退出'],['保护单','guard','预挂止损成交'],['直接在币安平仓','venue','手动卖出'],
    ['预挂止盈','profit','预挂止盈成交']
  ])('%s',(_,key,label)=>{
    const {row,venue}=fixture();
    if(key==='venue')venue.venueExitByOrder={'22':'manual'};
    else if(key==='guard' || key==='profit')row.entryGuards={open:[{id:'guard',type:key==='guard'?'STOP_MARKET':'TAKE_PROFIT_MARKET',
      state:'active',price:'2',child:{id:'child',exchangeId:'22',quantity:'5'}}]};
    else {row.orders[key]={id:key,exchangeId:'22',side:'SELL',terminal:true,quantity:'5'};
      if(key==='paper')row.paperExitRemedy={actionId:key,at,paperExitAt:at-10,reason:'模拟盘已退出'};
      if(key==='offline')row.takeover={ids:[key]};}
    expect(cooldownEvidence(row,venue,'1')).toMatchObject({reason:label,orderId:'22',tradeId:'103',closedAt:at,expiresAt:at+COOLDOWN_MS});
    expect(cooldownEvidence(row,venue,'1')?.fills.map(f=>f.id)).toEqual(['102','103']);
  });
  it('部分止损、镜像减仓、退出信号、解除托管和账户中纯手动仓都不能开始计时',()=>{
    const {row,venue}=fixture();
    const partial={...venue,closedAt:undefined,quantity:'3',fills:venue.fills.slice(0,2)};
    row.orders.mirror={id:'mirror',side:'SELL',quantity:'2',terminal:true,exchangeId:'22'};
    row.campaign.actions.push({action:'close',id:'close',at:at-1});
    row.seatReleasedAt=at;row.status.state='closed';
    expect(cooldownEvidence(row,partial,'1')).toBeUndefined();
    delete row.campaign.liveEntry;expect(cooldownEvidence(row,venue,'1')).toBeUndefined();
  });
  it('拒绝冲突成交、假清零和不匹配首仓，盈亏不改变期限',()=>{
    const {row,venue}=fixture();
    expect(()=>cooldownEvidence(row,{...venue,fills:[venue.fills[0],venue.fills[2]]},'1')).toThrow();
    expect(()=>cooldownEvidence(row,{...venue,fills:[...venue.fills,venue.fills[2]]},'1')).toThrow();
    expect(cooldownEvidence(row,{...venue,fills:venue.fills.map(f=>({...f,realized:100}))},'1')?.closedAt).toBe(at);
    row.orders.open.exchangeId='999';expect(cooldownEvidence(row,venue,'1')).toBeUndefined();
  });
});
it('按账号、合约、首次捕获和最后一笔成交记账，逐币解除、延迟送达、重启和自然到期',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'veil-cooldown-')),file=join(dir,'account.sqlite');
  let db=openUsdtFollowStore(file,'account-1','owner'),clock=at;
  try{
    const x=fixture(),y=fixture('XPLUSDT');db.save(x.row);db.save(y.row);
    const read=vi.fn(async(_since:unknown,_open:unknown,s?:string)=>({observedAt:clock,campaigns:[s===symbol?x.venue:y.venue]}));
    const service=()=>createInstantCooldown(db,read,async()=>({step:'1'}),()=>clock,()=>true);
    let svc=service();await svc.poll();expect(svc.describe()?.periods).toHaveLength(2);
    clock=at+1000;
    expect(svc.gate(signal(clock,'blocked'))).toBe(COOLDOWN_SKIP);
    let p=svc.describe()!.periods.find(p=>p.symbol===symbol)!;
    svc.release(symbol,p.id);
    expect(svc.gate(signal(clock+1,'new-after-release'))).toBeUndefined();
    expect(svc.gate(signal(clock+1,'blocked'))).toBe(COOLDOWN_SKIP);
    expect(svc.gate(signal(clock-1,'delayed'))).toBe(COOLDOWN_SKIP);
    await svc.prepare(signal(clock));expect(svc.describe()!.periods.find(p=>p.symbol===symbol)?.releasedAt).toBe(clock);
    expect(()=>svc.release(symbol,p.id)).toThrow();expect(svc.gate(signal(clock,'other','XPLUSDT'))).toBe(COOLDOWN_SKIP);
    expect(svc.gate(signal(clock,'unrelated','BTCUSDT'))).toBeUndefined();
    db.close();db=openUsdtFollowStore(file,'account-1','owner');svc=service();
    clock=at+COOLDOWN_MS;
    expect(svc.gate(signal(clock-1,'boundary-before','XPLUSDT'))).toBe(COOLDOWN_SKIP);
    expect(svc.gate(signal(clock,'boundary-exact','XPLUSDT'))).toBeUndefined();
    svc.captureOnly('XPLUSDT',at-12000,'fish-instant-late',clock-1000);
    svc.captureOnly('XPLUSDT',at-12000,'fish-instant-replay',clock-1000);
    p=svc.describe()!.periods.find(p=>p.symbol==='XPLUSDT')!;
    expect(p.captures.map(c=>c.campaign)).toEqual(['fish-instant-other','fish-instant-boundary-before','fish-instant-late']);
    expect(svc.gate(signal(clock+500,'blocked'))).toBe(COOLDOWN_SKIP);
    expect(()=>openUsdtFollowStore(file,'account-2','owner')).toThrow();
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
it('交易所时钟查询期间的清仓回报在签名前拦住首仓，只记一次，退出仍能发送',async()=>{
  const db=openUsdtFollowStore(':memory:','account','owner');
  try{
    const {row,venue}=fixture();db.save(row);let clock=at-1;
    const partial={...venue,closedAt:undefined,quantity:'3',fills:venue.fills.slice(0,2)};
    const svc=createInstantCooldown(db,async()=>({observedAt:clock,campaigns:[partial]}),async()=>({step:'1'}),()=>clock,()=>true);
    const candidate=signal(clock);await svc.prepare(candidate);expect(svc.gate(candidate)).toBeUndefined();
    const firstRead=svc.beginRead(symbol)!,secondRead=svc.beginRead(symbol)!;
    secondRead(true);expect(svc.ready(candidate)).toBe(false);expect(svc.ready(signal(clock,'other','XPLUSDT'))).toBe(true);
    firstRead(true);expect(svc.ready(candidate)).toBe(true);
    let unlock!:()=>void;const waiting=new Promise<void>(res=>unlock=res);
    const fetcher=vi.fn(async(input:RequestInfo|URL)=>{if(String(input).endsWith('/time')){await waiting;return Response.json({serverTime:at});}return Response.json({ok:true});});
    const wire=createUsdtRequest({apiKey:'fixture',secret:Buffer.from('fixture')},fetcher);
    const buy=wire('POST','/fapi/v1/order',{symbol,side:'BUY'},()=>{
      if(svc.gate(candidate,at-1) || !svc.ready(candidate))throw new UnsentLossPause(COOLDOWN_SKIP);
    });
    clock=at;svc.observe([venue,venue]);unlock();await expect(buy).rejects.toThrow(COOLDOWN_SKIP);
    expect(fetcher).toHaveBeenCalledTimes(1);await wire('POST','/fapi/v1/order',{symbol,side:'SELL'});
    expect(fetcher).toHaveBeenCalledTimes(2);expect(svc.describe()!.periods).toHaveLength(1);
    expect(svc.describe()!.periods[0].captures).toHaveLength(1);
  }finally{db.close();}
});
