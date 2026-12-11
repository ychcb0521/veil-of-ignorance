import { liveEntryOpen } from '../src/lib/fish/usdtLiveEntry.ts';
import type { UsdtFollowCampaign } from '../src/lib/fish/usdtFollow.ts';
import type { UsdtLiveCampaign } from '../src/lib/fish/usdtLiveCampaign.ts';
import { COOLDOWN_MS, COOLDOWN_SKIP, cooldownActive, type CooldownPeriod, type CooldownStatus } from '../src/lib/fish/instantCooldown.ts';
import { finalUsdtExit, usdtSellReason } from '../src/lib/fish/usdtSellReason.ts';
import type { openUsdtFollowStore, UsdtCampaignLedger } from './usdt-follow-store.ts';
import type { createUsdtCampaignReader } from './usdt-campaign-reader.ts';
import { quantityUnits } from './usdt-exchange.ts';

const setting = 'instant-cooldown-v1';
const symbolOf = (symbol:string) => symbol.replace(/\//g,'').toUpperCase();
type Store = Pick<ReturnType<typeof openUsdtFollowStore>, 'local'|'setLocal'|'readAll'|'watchCooldownLedger'>;
type State = CooldownStatus & { since?:number; firstCaptures?:Record<string,number>; settled: Record<string,string> };
type Evidence = Omit<CooldownPeriod,'captures'>;

function opening(row:UsdtCampaignLedger) {
  if (!row.campaign.liveEntry || !row.orders.open?.fills?.length) return;
  // A pre-buy guard can flatten a leg before an executed addition reopens it.
  const buys = Object.entries(row.orders).filter(([key,o]) => (key==='open' || o.role==='add') && o.side==='BUY' && o.exchangeId);
  return buys.flatMap(([,o]) => (o.fills??[]).map(fill=>({fill,orderId:o.exchangeId!})))
    .sort((a,b)=>b.fill.at-a.fill.at || b.fill.id.length-a.fill.id.length || b.fill.id.localeCompare(a.fill.id))[0];
}

export function cooldownEvidence(row:UsdtCampaignLedger, venue:UsdtLiveCampaign, step:string):Evidence|undefined {
  const anchor=opening(row), last=finalUsdtExit(venue);
  if(!anchor || !last || last.side!=='SELL' || venue.direction!=='long' || venue.symbol!==symbolOf(row.campaign.source.symbol))return;
  if(!venue.fills.some(f=>f.side==='BUY' && f.id===anchor.fill.id && f.orderId===anchor.orderId && f.at===anchor.fill.at &&
    Number(f.price)===anchor.fill.price && quantityUnits(f.positionQuantity,step)===anchor.fill.quantity))return;
  const trades=new Set<string>();
  let held=0;
  for(const f of venue.fills){
    if(!f.orderId || !f.id || trades.has(f.id))throw Error('冷静期逐笔成交编号待核对');
    trades.add(f.id);
    const units=quantityUnits(f.positionQuantity,step);
    if(units<=0)throw Error('冷静期成交数量待核对');
    held+= f.side==='BUY'?units:-units;
    if(!Number.isSafeInteger(held) || held<0)throw Error('冷静期实盘余仓待核对');
  }
  const atVenue=new Map(venue.fills.map(f=>[f.id,f]));
  for(const o of Object.values({...row.manualOpening?.orders,...row.orders})){
    for(const local of o.fills??[]){
      if(local.at<venue.openedAt || local.at>last.at)continue;
      const f=atVenue.get(local.id);
      if(!f || o.exchangeId!==f.orderId || o.side!==f.side || local.at!==f.at ||
        Number(f.price)!==local.price || quantityUnits(f.positionQuantity,step)!==local.quantity)throw Error('冷静期逐笔与执行器账本不一致');
    }
  }
  if(held!==0)throw Error('冷静期清仓数量待核对');
  const action=Object.entries(row.orders).find(([key,o])=>!key.startsWith('binance:') && o.side==='SELL' && o.exchangeId===last.orderId)?.[0];
  const origin=venue.lossOrigins?.[last.orderId];
  const guard=Object.values(row.entryGuards??{}).flat().find(g=>g.child?.exchangeId===last.orderId || !!origin && g.id===origin.client);
  const reason=row.paperExitRemedy && action===row.paperExitRemedy.actionId ? row.paperExitRemedy.reason :
    action && row.takeover?.ids.includes(action) ? '离线接管平仓' :
    guard ? (guard.type==='STOP_MARKET'?'预挂止损成交':'预挂止盈成交') :
    origin && row.lossStopSources?.[origin.client] ? '执行器预挂止损成交' :
    origin?.origin==='manual' && !venue.venueExitByOrder?.[last.orderId] ? '手动平仓' :
    usdtSellReason({...venue,actionByOrder:{...venue.actionByOrder,...(action?{[last.orderId]:action}:{})}},last);
  return {id:[venue.symbol,venue.positionSide,last.orderId,last.id].join(':'),symbol:venue.symbol,reason,
    closedAt:last.at,expiresAt:last.at+COOLDOWN_MS,orderId:last.orderId,tradeId:last.id,
    fills:venue.fills.filter(f=>f.orderId===last.orderId).map(f=>({id:f.id,at:f.at,price:f.price,quantity:f.positionQuantity}))};
}

export function createInstantCooldown(store:Store, read:ReturnType<typeof createUsdtCampaignReader>,
  market:(symbol:string)=>Promise<{step:string}|undefined>, now:()=>number, authorized:()=>boolean){
  const restore=():State=>store.local<State>(setting)??{revision:0,periods:[],settled:{}};
  let state=restore(), generation=0;
  const bySymbol=new Map<string,Set<string>>();
  const rows=new Map<string,UsdtCampaignLedger>(), fingerprints=new Map<string,string>();
  const revisions=new Map<string,number>(), verified=new Map<string,number>();
  const observedOpen=new Set<string>();
  const pendingReads=new Map<string,number>();
  const flights=new Map<string,Promise<void>>(), next=new Map<string,number>();
  const save=()=>{state.revision++;store.setLocal(setting,state);};
  function update(row:UsdtCampaignLedger){
    const anchor=opening(row);
    if(!anchor)return;
    const id=row.campaign.id,symbol=symbolOf(row.campaign.source.symbol);
    rows.set(id,row);
    if(!bySymbol.has(symbol))bySymbol.set(symbol,new Set());
    bySymbol.get(symbol)!.add(id);
    const fingerprint=JSON.stringify([anchor.orderId,anchor.fill.id,row.status.state==='closed',row.seatReleasedAt,
      Object.values(row.orders).filter(o=>o.side==='SELL').map(o=>[o.exchangeId,o.terminal,o.fills?.map(f=>f.id)])]);
    if(fingerprints.get(id)===fingerprint)return;
    fingerprints.set(id,fingerprint);revisions.set(symbol,(revisions.get(symbol)??0)+1);next.delete(symbol);
  }
  const reload=()=>{rows.clear();bySymbol.clear();fingerprints.clear();revisions.clear();verified.clear();next.clear();flights.clear();generation++;
    observedOpen.clear();pendingReads.clear();state=restore();for(const row of store.readAll())update(row);};
  reload();
  store.watchCooldownLedger(row=>row?update(row):reload());
  const anchorKey=(r:UsdtCampaignLedger)=>{const a=opening(r)!;return a.orderId+':'+a.fill.id;};
  function due(symbol:string){
    return [...(bySymbol.get(symbol)??[])].map(id=>rows.get(id)!).filter(r=>{
      if( state.settled[r.campaign.id]===anchorKey(r))return false;
      const fills=Object.values(r.orders).flatMap(o=>o.fills??[]);
      return observedOpen.has(r.campaign.id) || r.status.state!=='closed' || Math.max(...fills.map(f=>f.at))>=(state.since??now()-COOLDOWN_MS-300_000) ||
        !!r.seatReleasedAt && !r.status.executions?.some(o=>o.side==='SELL') && r.seatReleasedAt>=now()-COOLDOWN_MS;
    });
  }
  const steps=new Map<string,string>();
  function publish(r:UsdtCampaignLedger,e:Evidence,audited=true){
    const prior=state.periods.find(p=>p.id===e.id);
    if(!prior)state.periods.push({...e,captures:[]});
    else if(prior.reason.includes('待核实') && !e.reason.includes('待核实'))prior.reason=e.reason;
    else if(!audited || state.settled[r.campaign.id]===anchorKey(r))return;
    if(audited)state.settled[r.campaign.id]=anchorKey(r);
    save();
  }
  function refresh(symbol:string):Promise<void>{
    const existing=flights.get(symbol);if(existing)return existing;
    const rev=revisions.get(symbol)??0, epoch=generation, list=due(symbol);
    if(!list.length){verified.set(symbol,rev);return Promise.resolve();}
    const work=(async()=>{
      const start=Math.min(...list.map(r=>r.manualOpening?.anchor.openedAt??Math.min(...r.orders.open.fills!.map(f=>f.at))));
      const [batch,spec]=await Promise.all([read(Math.max(1,start-1),[{symbol,openedAt:start}],symbol,'cooldown'),market(symbol)]);
      if(!authorized() || epoch!==generation)throw Error('冷静期执行权已变化');
      if(batch.incomplete || !spec)throw Error('冷静期成交历史待核对');
      steps.set(symbol,spec.step);
      for(const r of list){
        const latest=rows.get(r.campaign.id)!;
        const a=opening(latest)!;
        const venue=batch.campaigns.find(v=>v.direction==='long' && v.symbol===symbol && v.fills.some(f=>f.side==='BUY' && f.id===a.fill.id && f.orderId===a.orderId));
        if(!venue)throw Error('冷静期自动首仓逐笔尚未核齐');
        if(!venue.closedAt){observedOpen.add(r.campaign.id);continue;}
        observedOpen.delete(r.campaign.id);
        const evidence=cooldownEvidence(latest,venue,spec.step);
        if(!evidence)throw Error('冷静期清仓成交尚未核齐');
        publish(latest,evidence);
      }
      verified.set(symbol,rev);
    })().finally(()=>{if(flights.get(symbol)===work)flights.delete(symbol);});
    flights.set(symbol,work);return work;
  }
  function record(symbol:string,id:string,campaign:string,capturedAt:number,receivedAt?:number,openingNow=false,eligible=false){
    const first=state.firstCaptures??={};
    const key=symbol+':'+id;
    if(first[key]===undefined || capturedAt<first[key]){first[key]=capturedAt;save();}
    capturedAt=first[key];
    const periods=state.periods.filter(p=>p.symbol===symbol);
    if(periods.some(p=>p.captures.some(s=>s.id===id)))return COOLDOWN_SKIP;
    const p=periods.filter(p=>cooldownActive(p,capturedAt) || p.releasedAt===capturedAt || openingNow && cooldownActive(p,now()) ||
      receivedAt!==undefined && (receivedAt<=p.closedAt || eligible) && p.closedAt<=now() && capturedAt<=p.closedAt)
      .sort((a,b)=>b.closedAt-a.closedAt)[0];
    if(!p)return;
    p.captures.push({id,campaign,capturedAt});save();return COOLDOWN_SKIP;
  }
  function gate(c:UsdtFollowCampaign, receivedAt?:number){
    if(!c.liveEntry)return;
    const symbol=symbolOf(c.source.symbol), source=c.frozenMonitor?.admission.record?.sample?.source;
    const id=source?.timeMs ? symbol+'@'+source.timeMs : c.frozenMonitor?.admission.round.id??c.id;
    if(!authorized())return;
    const capturedAt=Math.min(c.liveEntry.capturedAt,source?.instantCapture?.at??Infinity);
    return record(symbol,id,c.id,capturedAt,receivedAt,true,liveEntryOpen(c.liveEntry,now()));
  }
  return {
    gate,
    beginRead(symbol?:string){
      if(!symbol || !due(symbol).length)return;
      const epoch=generation;
      pendingReads.set(symbol,(pendingReads.get(symbol)??0)+1);
      return (complete:boolean)=>{
        if(epoch!==generation)return;
        const left=(pendingReads.get(symbol)??1)-1;
        if(left)pendingReads.set(symbol,left);else pendingReads.delete(symbol);
        if(!complete){revisions.set(symbol,(revisions.get(symbol)??0)+1);next.delete(symbol);}
      };
    },
    observe(venues:UsdtLiveCampaign[]){
      if(!authorized())return;
      for(const v of venues){
        if(!v.closedAt || v.direction!=='long')continue;
        for(const id of bySymbol.get(v.symbol)??[]){
          const r=rows.get(id)!;
          if(v.closedAt<(state.since??now()-COOLDOWN_MS-300_000))continue;
          const a=opening(r)!;
          if(!v.fills.some(f=>f.id===a.fill.id && f.orderId===a.orderId))continue;
          const step=steps.get(v.symbol);
          if(step){
            try{const e=cooldownEvidence(r,v,step);if(e){publish(r,e,false);continue;}}catch{ /* A fresh audit must reconcile contradictory receipts. */ }
          }
          revisions.set(v.symbol,(revisions.get(v.symbol)??0)+1);next.delete(v.symbol);
        }
      }
    },
    captureOnly(symbol:string,signalAt:number,campaign:string,capturedAt:number){
      if(!authorized() || !/^[A-Z0-9_]{2,35}$/.test(symbol) || !Number.isSafeInteger(signalAt) || signalAt<=0 ||
        !Number.isSafeInteger(capturedAt) || capturedAt<=0 || capturedAt>now()+10_000 ||
        !/^fish-instant-[\w-]{3,80}$/.test(campaign))return;
      record(symbol,symbol+'@'+signalAt,campaign,capturedAt);
    },
    async prepare(c:UsdtFollowCampaign){const symbol=symbolOf(c.source.symbol);await refresh(symbol);},
    ready(c:UsdtFollowCampaign){const symbol=symbolOf(c.source.symbol);
      return authorized() && !pendingReads.has(symbol) && !flights.has(symbol) && (revisions.get(symbol)??0)===(verified.get(symbol)??0);},
    async poll(){
      if(!authorized())return;
      if(state.since===undefined){state.since=now()-COOLDOWN_MS-300_000;save();}
      for(const symbol of bySymbol.keys()){
        if((next.get(symbol)??0)>now())continue;
        next.set(symbol,now()+30_000);await refresh(symbol).catch(()=>undefined);
      }
    },
    describe():CooldownStatus|undefined{return authorized()?{revision:state.revision,periods:state.periods}:undefined;},
    release(symbol:string,id:string){
      if(!authorized())throw Error('执行器尚未取得本账户执行权');
      const at=now(),active=state.periods.filter(p=>p.symbol===symbol && cooldownActive(p,at)).sort((a,b)=>b.closedAt-a.closedAt);
      if(!active.length || active[0].id!==id)throw Error('该合约的冷静期已变化，请核对最新记录');
      for(const p of active)p.releasedAt=at;
      save();
    }
  };
}
