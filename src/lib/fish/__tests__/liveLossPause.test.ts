// @vitest-environment node
import {describe,it,expect,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initialLossPause,settleLossBatch,editLossPause,lossAdmission,type LossSettlement} from '../liveLossPause';
import {createLossService,lossEvidence} from '../../../../scripts/usdt-loss-pause';
import {createUsdtRequest,UnsentLossPause} from '../../../../scripts/usdt-exchange';
import {createUsdtCampaignReader} from '../../../../scripts/usdt-campaign-reader';
import {openUsdtFollowStore} from '../../../../scripts/usdt-follow-store';
const event=(n:number,outcome:LossSettlement['outcome']='loss'):LossSettlement=>({id:'c'+n,opened:101,closed:200+n,symbol:'BTCUSDT',outcome,net:outcome==='loss'?-1:1});
const first=()=>initialLossPause(100);
describe('账户连亏锁存',()=>{
 it('sorts and deduplicates losing, manual, flat and winning campaigns; latches the exact triggers',()=>{
   const evidence=[event(5),event(1),event(2,'manual'),event(4,'flat'),event(3),event(3)];
   const s=settleLossBatch(first(),evidence);
   expect(s.trigger.map(e=>e.id)).toEqual(['c1','c3','c5']);expect(s.count).toBe(3);
   expect(settleLossBatch(s,evidence)).toBe(s);
   const after=settleLossBatch(s,[event(6,'profit')]);expect(after.locked).toBe(true);expect(after.count).toBe(0);
   expect(settleLossBatch(first(),[event(1),event(2),event(3,'profit'),event(4)]).count).toBe(1);
 });
 it('recognises a newly proven historical run even when its final two receipts arrived first',()=>{
   const before=settleLossBatch(first(),[event(2),event(3)]);
   expect(settleLossBatch(before,[event(1)]).trigger.map(e=>e.id)).toEqual(['c1','c2','c3']);
 });
 it('changes the threshold without rewriting outcomes, resetting losses or unlocking',()=>{
   let s=settleLossBatch(first(),[event(1),event(2)]);
   s=editLossPause(s,s.revision,{threshold:2},240);expect(s.locked).toBe(true);
   s=editLossPause(s,s.revision,{threshold:6},241);expect(s.locked).toBe(true);expect(s.count).toBe(2);
   for(const n of [0,-1,1.5,Infinity])expect(()=>editLossPause(s,s.revision,{threshold:n},241)).toThrow();
 });
 it('skips unresolved provenance; a late verified win interrupts the streak',()=>{
   const seq=settleLossBatch(first(),[event(1),event(2,'pending'),event(3),event(4)]);
   expect(seq.locked).toBe(true);expect(seq.pending).toBe(1);
   expect(settleLossBatch(seq,[event(2,'profit')])).toMatchObject({count:2,locked:false,pending:0});
   expect(settleLossBatch(seq,[event(2)])).toMatchObject({locked:true,count:4});
 });
 it('excludes pre-activation campaigns and old closure receipts after reset, accepts only fresh captures',()=>{
   const s=settleLossBatch(first(),[{...event(0),opened:99},event(1),event(2),event(3)]);
   expect(s.events.c0).toBeUndefined();const cleared=editLossPause(s,s.revision,{reset:true},250);
   expect(()=>editLossPause(cleared,s.revision,{reset:true},251)).toThrow();
   expect(lossAdmission(cleared,249)).toBeTruthy();expect(lossAdmission(cleared,250)).toBeTruthy();expect(lossAdmission(cleared,251)).toBeUndefined();
   expect(settleLossBatch(cleared,[event(1),{...event(8),opened:105,closed:260}])).toMatchObject({count:1});
 });
 it('persists restart, keeps other restrictions and initialises only on execution authority',()=>{
   const dir=mkdtempSync(join(tmpdir(),'veil-loss-'));const path=join(dir,'test.sqlite');
   let db=openUsdtFollowStore(path,'account','owner');let now=100,authority=false;
   const service=()=>createLossService(db,vi.fn(),vi.fn(),()=>now,()=>authority);
   try{
     let svc=service();expect(svc.describe()).toBeUndefined();expect(db.lossState()).toBeUndefined();now=125;authority=true;
     expect(svc.describe()?.enabledAt).toBe(125);db.setPaused(true);
     db.saveLoss(settleLossBatch(db.lossState()!,[1,2,3].map(i=>({...event(i),opened:126}))));
     db.close();db=openUsdtFollowStore(path,'account','owner');svc=service();
     const rev=svc.describe()!.revision;expect(svc.gate(230)).toBeTruthy();now=300;
     svc.edit(rev,{reset:true});expect(()=>svc.edit(rev,{reset:true})).toThrow();expect(db.paused()).toBe(true);
     expect(svc.gate(280)).toBeTruthy();expect(svc.gate(301)).toBeUndefined();
     expect(db.snapshot().tables.settings.some(v=>v.key==='loss-pause-v1')).toBe(true);
   }finally{db.close();rmSync(dir,{recursive:true,force:true});}
 });
 it('fences a first-order POST after asynchronous exchange-clock lookup, without blocking other order paths',async()=>{
   let unlock!:()=>void;const clock=new Promise<void>(r=>{unlock=r;});
   const fetcher=vi.fn(async(url:URL|string|Request)=>{if(String(url).endsWith('/time')){await clock;return Response.json({serverTime:Date.now()});}return Response.json({ok:true});});
   let s=settleLossBatch(first(),[event(1),event(2)]);
   const wire=createUsdtRequest({apiKey:'fixture',secret:Buffer.from('fixture')},fetcher);
   const sent=wire('POST','/fapi/v1/order',{side:'BUY'},()=>{if(lossAdmission(s,207))throw new UnsentLossPause();});
   s=settleLossBatch(s,[event(3)]);unlock();await expect(sent).rejects.toThrow(UnsentLossPause);
   expect(fetcher).toHaveBeenCalledTimes(1);await wire('POST','/fapi/v1/order',{side:'SELL'});expect(fetcher).toHaveBeenCalledTimes(2);
 });
});
function fixtures(){
 const fill=(id:string,orderId:string,side:'BUY'|'SELL',n:number,realized:number)=>({id,orderId,side,action:side==='BUY'?'open' as const:'reduce' as const,
   price:'100',quantity:String(n),positionQuantity:String(n),commission:0.1,commissionAsset:'USDT',realized,at:Number(id)+100});
 const fills=[fill('1','10','BUY',2,0),fill('2','20','SELL',1,1),fill('3','30','SELL',1,-1)];
 const venue={symbol:'BTCUSDT',positionSide:'LONG' as const,direction:'long' as const,asset:'USDT',openedAt:101,closedAt:103,quantity:'0',fills,
   lossOrigins:{'20':{client:'mirror'},'30':{client:'close'}},venueIncome:{funding:.1,liquidationFee:0}};
 const order=(i:number,id:string)=>({id,exchangeId:fills[i].orderId,side:fills[i].side,terminal:true,quantity:fills[i].quantity,fills:[{...fills[i],price:100,quantity:Number(fills[i].quantity)}]});
 const row={campaign:{id:'campaign',liveEntry:{}},orders:{open:order(0,'open'),mirror:order(1,'mirror'),close:order(2,'close')}};
 return {row,venue};
}
describe('整场成交归属及净盈亏',()=>{
 it('uses all actual fills plus attributable funding and fees, ignores still-open positions and pure manual positions',()=>{
   const {row,venue}=fixtures();expect(lossEvidence(row as never,venue,'1')).toMatchObject({outcome:'loss',net:-.2,fees:.3});
   expect(lossEvidence(row as never,{...venue,quantity:'1',closedAt:undefined},'1')).toBeUndefined();
   expect(lossEvidence({...row,campaign:{}} as never,venue,'1')).toBeUndefined();
   expect(lossEvidence({...row,orders:{...row.orders,open:{...row.orders.open,terminal:false}}} as never,venue,'1')?.outcome).toBe('pending');
 });
 it('excludes any manual reducing order including a user-placed conditional parent, and leaves unknown origins pending',()=>{
   const {row,venue}=fixtures();
   for(const id of ['20','30']){
     const manual={...venue,lossOrigins:{...venue.lossOrigins,[id]:{client:'web_user_conditional',origin:'manual' as const}}};
     expect(lossEvidence(row as never,manual,'1')?.outcome).toBe('manual');
     expect(lossEvidence(row as never,{...venue,lossOrigins:{...venue.lossOrigins,[id]:{client:'unresolved'}}},'1')?.outcome).toBe('pending');
   }
 });
 it('keeps the frozen free static-drawdown flat classification without erasing cash flow',()=>{
   const {row,venue}=fixtures();
   const orders={...row.orders,close:{...row.orders.close,lossExitBasis:'free-static'}};
   expect(lossEvidence({...row,orders} as never,venue,'1')).toMatchObject({outcome:'flat',net:-.2});
 });
});


it('reads manual conditional parent, child orders, fills and signed funding through the real reader without a write',async()=>{
  const {row,venue}=fixtures();
  const raw=venue.fills.map(f=>({...f,symbol:venue.symbol,positionSide:'LONG',time:f.at,qty:f.quantity,commission:String(f.commission),realizedPnl:String(f.realized),marginAsset:'USDT'}));
  let parent='web_real-user';let fundingQueries=0;
  const read=vi.fn(async(method:string,path:string,p?:Record<string,string>)=>{
    expect(method).toBe('GET');
    if(path.endsWith('positionRisk'))return [];
    if(path.endsWith('userTrades'))return raw;
    if(path.endsWith('allOrders'))return raw.map(f=>({...f,clientOrderId:f.side==='SELL'&&f.orderId==='20'?'triggered_child':f.orderId==='30'?'close':'open',executedQty:f.qty,type:'MARKET'}));
    if(path.endsWith('allAlgoOrders'))return [{symbol:venue.symbol,positionSide:'LONG',side:'SELL',actualOrderId:'20',clientAlgoId:parent,algoId:'99'}];
    if(path.endsWith('income')){fundingQueries++;return p?.incomeType==='FUNDING_FEE'?Array(2).fill({tranId:'9007199254740999',incomeType:'FUNDING_FEE',symbol:venue.symbol,time:102,income:'0.1',asset:'USDT'}):[];}
    throw Error(path);
  });
  const reader=createUsdtCampaignReader(read,()=>200);
  const batch=await reader(100,[{symbol:venue.symbol,openedAt:101}],venue.symbol,true);
  expect(batch.incomplete).toBeFalsy();expect(fundingQueries).toBe(2);
  expect(batch.campaigns[0].venueIncome?.funding).toBe(.1);
  expect(lossEvidence(row as never,batch.campaigns[0],'1')?.outcome).toBe('manual');
  parent='unattributed-client';
  const unknown=await reader(100,[],venue.symbol,true);
  expect(lossEvidence(row as never,unknown.campaigns[0],'1')?.outcome).toBe('pending');
});
it('settles three actual-ledger fixtures as one ordered batch and keeps the lock after executor restart',async()=>{
 const db=openUsdtFollowStore(':memory:','acct','owner');let now=100;
 const {row,venue}=fixtures();
 const reader=vi.fn(async(_from, _open, symbol:string)=>({observedAt:now,campaigns:[{...venue,symbol}]}));
 const svc=createLossService(db,reader,async()=>({step:'1'}),()=>now,()=>true);
 try{
   expect(svc.describe()?.count).toBe(0);
   for(const symbol of ['CUSDT','AUSDT','BUSDT']){
     db.save({...row,skipped:[],status:{id:symbol,symbol,market:symbol,state:'closed'},campaign:{...row.campaign,id:symbol,source:{symbol},admittedAt:101,actions:[]}} as never);
   }
   now=220;await svc.poll();
   expect(svc.describe()).toMatchObject({count:3,threshold:3,locked:true});
   expect(svc.describe()!.trigger.map(x=>x.symbol)).toEqual(['AUSDT','BUSDT','CUSDT']);
   now+=31000;await svc.poll();expect(reader).toHaveBeenCalledTimes(3);
   const restarted=createLossService(db,reader,async()=>({step:'1'}),()=>now,()=>true);
   expect(restarted.gate(now)).toBeTruthy();expect(restarted.describe()?.count).toBe(3);
 }finally{db.close();}
});

it('records ordered corrections, preserves a later valid crossing and fences captures on automatic release',()=>{
  const losses=[1,3,4,6,7,8].map(i=>event(i));
  const locked=settleLossBatch(first(),[...losses,event(5,'profit')],250);
  const corrected=settleLossBatch(locked,[event(2,'profit')],260);
  expect(corrected.trigger.map(e=>e.id)).toEqual(['c6','c7','c8']);
  expect(corrected.correction?.at).toBe(260);
  const released=settleLossBatch(corrected,[event(7,'profit')],270);
  expect(released).toMatchObject({count:1,locked:false,resumeAfter:270,trigger:[]});
  expect(released.observations?.at(-1)).toMatchObject({wasLocked:true,locked:false,previousTrigger:['c6','c7','c8'],
    changes:[{before:{id:'c7',outcome:'loss'},after:{id:'c7',outcome:'profit'}}]});
  expect(lossAdmission(released,270)).toBeTruthy();expect(lossAdmission(released,271)).toBeUndefined();
  expect(settleLossBatch(released,[event(7,'profit')],280)).toBe(released);
});
it('rechecks a fresh closure at final admission even without a poll and admits while provenance is pending',async()=>{
  const db=openUsdtFollowStore(':memory:','account','owner');
  let clock=100;
  const {row,venue}=fixtures();
  let pending=true;
  const read=vi.fn(async(_from:number,_open:unknown,symbol?:string)=>({observedAt:clock,campaigns:[
    {...venue,symbol:symbol!,lossOrigins:pending && symbol==='CUSDT'?{}:venue.lossOrigins}]}));
  const service=createLossService(db,read,async()=>({step:'1'}),()=>clock,()=>true);
  function close(symbol:string){
    db.save({...row,status:{state:'closed',market:symbol,id:symbol,symbol},campaign:{...row.campaign,id:symbol,source:{symbol},admittedAt:101,actions:[]}} as never);
  }
  try{
    service.describe();close('AUSDT');close('BUSDT');clock=220;await service.poll();
    const permit=await service.prepareOpen();expect(permit()).toBe(true);
    close('CUSDT');expect(permit()).toBe(true);
    expect(service.prepareOpen()()).toBe(true);await service.poll();
    expect(service.describe()).toMatchObject({count:2,pending:1,locked:false});expect(service.gate(clock)).toBeUndefined();
    pending=false;clock+=61_000;
    await service.poll();expect(service.gate(clock)).toBeTruthy();
    expect(service.describe()).toMatchObject({count:3,pending:0,locked:true});
  }finally{db.close();}
});

it('publishes a corrected loss while another pending symbol is reading, including at the signed wire boundary',async()=>{
  const db=openUsdtFollowStore(':memory:','acct','owner');
  const {row,venue}=fixtures();
  let clock=100,late=false,release!:()=>void,readStarted!:()=>void,confirmed!:()=>void;
  const slow=new Promise<void>(r=>release=r),started=new Promise<void>(r=>readStarted=r);
  const ready=new Promise<void>(r=>confirmed=r);
  const save=db.saveLoss.bind(db);
  db.saveLoss=state=>{save(state);if(state.locked)confirmed();};
  const reader=vi.fn(async(_from:number,_open:unknown,symbol?:string)=>{
    if(late && symbol==='CUSDT'){readStarted();await slow;}
    const pending=symbol==='CUSDT' || symbol==='DUSDT' && !late;
    return {observedAt:clock,campaigns:[{...venue,symbol:symbol!,lossOrigins:pending?{}:venue.lossOrigins}]};
  });
  const svc=createLossService(db,reader,async()=>({step:'1'}),()=>clock,()=>true);
  try{
    svc.describe();
    for(const symbol of ['AUSDT','BUSDT','CUSDT','DUSDT'])db.save({...row,status:{id:symbol,state:'closed',market:symbol},campaign:{...row.campaign,id:symbol,source:{symbol},admittedAt:101,actions:[]}} as never);
    clock=220;await svc.poll();expect(svc.describe()).toMatchObject({locked:false,count:2,pending:2});
    let finishClock!:()=>void;
    const signing=new Promise<void>(r=>finishClock=r);
    const http=vi.fn(async(url:URL|string|Request)=>{
      if(String(url).endsWith('/time')){await signing;return Response.json({serverTime:Date.now()});}
      return Response.json({ok:true});
    });
    const wire=createUsdtRequest({apiKey:'fixture',secret:Buffer.from('fixture')},http);
    const capture=clock;const permit=svc.prepareOpen();
    const request=wire('POST','/fapi/v1/order',{side:'BUY'},()=>{if(!permit()||svc.gate(capture))throw new UnsentLossPause();});
    await svc.poll();
    late=true;clock+=61_000;
    const background=svc.poll();await started;await ready;
    expect(svc.describe()).toMatchObject({locked:true,count:3,pending:1});
    finishClock();await expect(request).rejects.toThrow(UnsentLossPause);
    expect(http).toHaveBeenCalledTimes(1);
    release();await background;
  }finally{release();db.close();}
});

it('matches newly written local ledger proof to retained fills before a slower archive reread returns',async()=>{
  const db=openUsdtFollowStore(':memory:','acct','owner');
  const {row,venue}=fixtures();
  let clock=100,delay=false,release!:()=>void;
  const slow=new Promise<void>(r=>release=r);
  const reader=vi.fn(async(_from:number,_open:unknown,symbol?:string)=>{
    if(delay)await slow;
    return {observedAt:clock,campaigns:[{...venue,symbol:symbol!}]};
  });
  const svc=createLossService(db,reader,async()=>({step:'1'}),()=>clock,()=>true);
  function close(symbol:string,terminal:boolean){
    db.save({...row,orders:{...row.orders,close:{...row.orders.close,terminal}},status:{id:symbol,state:'closed',market:symbol},
      campaign:{...row.campaign,id:symbol,source:{symbol},admittedAt:101,actions:[]}} as never);
  }
  try{
    svc.describe();clock=220;close('AUSDT',true);close('BUSDT',true);close('CUSDT',false);await svc.poll();
    expect(svc.describe()).toMatchObject({count:2,pending:1,locked:false});
    delay=true;close('CUSDT',true);
    expect(svc.gate(clock)).toBeTruthy();expect(svc.describe()).toMatchObject({count:3,pending:0,locked:true});
    release();await svc.poll();
  }finally{release();db.close();}
});
