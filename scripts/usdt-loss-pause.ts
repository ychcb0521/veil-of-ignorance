import type {UsdtCampaignLedger,openUsdtFollowStore} from './usdt-follow-store.ts';
import type {createUsdtCampaignReader} from './usdt-campaign-reader.ts';
import type {UsdtLiveCampaign} from '../src/lib/fish/usdtLiveCampaign.ts';
import {initialLossPause,editLossPause,settleLossBatch,lossAdmission,type LossSettlement,type LossPauseStatus} from '../src/lib/fish/liveLossPause.ts';
import {quantityUnits} from './usdt-exchange.ts';
type Store=Pick<ReturnType<typeof openUsdtFollowStore>,'lossState'|'saveLoss'|'readAll'|'lossRevision'|'lossLedgerRevision'|'watchLossLedger'>;
export function lossEvidence(row:UsdtCampaignLedger,venue:UsdtLiveCampaign,step:string):LossSettlement|undefined{
  const open=row.orders.open;
  if(!row.campaign.liveEntry || open?.side!=='BUY' || !open.fills?.length || !open.exchangeId || !venue.closedAt || venue.quantity!=='0' || venue.direction!=='long')return;
  if(!venue.fills.some(f=>f.side==='BUY' && f.orderId===open.exchangeId && open.fills!.some(l=>l.id===f.id)))return;
  const item:LossSettlement={id:row.campaign.id,symbol:venue.symbol,opened:venue.openedAt,closed:venue.closedAt,outcome:'pending'};
  item.orderIds=[...new Set(venue.fills.map(f=>f.orderId))];
  item.trades=venue.fills.map(f=>f.id);
  if(!venue.lossOrigins || venue.fills.at(-1)?.at!==venue.closedAt || venue.fills.at(-1)?.action!=='reduce')return {...item,pendingReason:'平仓回报或来源待核'};
  const ledger=Object.entries({...row.manualOpening?.orders,...row.orders});
  const ids=new Set<string>();
  let fees=0n,realized=0n,manual=false,unknown=false,flat=false;
  const units=(n:number)=>{const i=Math.round(n*1e8);if(!Number.isSafeInteger(i))throw Error('成交金额待核对');return BigInt(i);};
  for(const f of venue.fills){
    if(ids.has(f.id))return {...item,pendingReason:'逐笔成交存在重复编号'}; ids.add(f.id);
    const match=ledger.find(([,o])=>o.exchangeId===f.orderId && o.side===f.side && o.fills?.some(l=>l.id===f.id && l.at===f.at &&
      l.price===Number(f.price) && l.quantity===quantityUnits(f.positionQuantity,step) && l.commission===f.commission && l.realized===f.realized && l.commissionAsset===f.commissionAsset));
    const src=venue.lossOrigins[f.orderId];
    if(f.action==='reduce' && src?.origin==='manual')manual=true;
    if(!match || f.commission!==0 && f.commissionAsset!==venue.asset){unknown=true;continue;}
    fees+=units(f.commission);realized+=units(f.realized);
    if(f.action!=='reduce')continue;
    const [key,order]=match;
    const direct=!key.startsWith('binance:') && src?.client===order.id;
    if(direct && row.campaign.actions?.some(a=>(a.id===key || key.startsWith(a.id+':')) && (a.action==='manual-reduction' || /^manual-\d+$/.test(a.id))))manual=true;
    const guard=Object.values(row.entryGuards??{}).flat().some(g=>g.id===src?.client && g.child?.exchangeId===f.orderId);
    if(!src || !direct && !guard && src.origin!=='automatic')unknown=true;
    if(f.id===venue.fills.at(-1)?.id){
      if(direct && order.lossExitBasis==='free-static')flat=true;
      if(direct && order.lossExitBasis==='unverified')unknown=true;
      if(!direct && !guard && src?.origin==='automatic'){
        const proof=row.lossStopSources?.[src.client];
        if(!proof || proof.algoId!==src.parentId)unknown=true;
        else if(proof.flat)flat=true;
      }
    }
  }
  if(venue.lossIncome?.length)item.income=venue.lossIncome;
  if(manual)return {...item,outcome:'manual'};
  if(item.income?.some(row=>row.ambiguous))return {...item,pendingReason:'资金流水对应多场战役，归属待核'};
  if(unknown || !open.terminal || ledger.some(([,o])=>!o.terminal || o.fills?.some(f=>!ids.has(f.id))))return {...item,pendingReason:'订单来源或逐笔成交与账本尚未核齐'};
  const funding=venue.venueIncome?.funding??0,liquidation=venue.venueIncome?.liquidationFee??0;
  const net=realized-fees+units(funding)+units(liquidation);
  return {...item,fees:Number(fees)/1e8,funding,net:Number(net)/1e8,outcome:flat||net===0n?'flat':net<0n?'loss':'profit'};
}
export function createLossService(store:Store, read:ReturnType<typeof createUsdtCampaignReader>, market:(s:string)=>Promise<{step:string}|undefined>, now:()=>number, authorized:()=>boolean,positions?:()=>Promise<{positions:{symbol:string;direction:string}[]}>){
  let running:Promise<void>|undefined, next=0, checked=-1, issue='';
  const reviews=new Map<string,{at:number;revision:number}>();
  const symbolOf=(r:UsdtCampaignLedger)=>r.status.market??r.campaign.source.symbol.replace('/','');
  const openedAt=(r:UsdtCampaignLedger)=>r.manualOpening?.anchor.openedAt??Math.min(...r.orders.open.fills!.map(f=>f.at));
  let epoch=-1,cached:ReturnType<Store['lossState']>;
  function save(s:NonNullable<typeof cached>){store.saveLoss(s);epoch=store.lossRevision();cached=s;}
  function active(){
    if(!authorized()){cached=undefined;return;}
    if(cached && epoch===store.lossRevision())return cached;
    epoch=store.lossRevision();
    const old=store.lossState();if(old){cached=old;return old;}
    const first=initialLossPause(now());save(first);return first;
  }
  // Apply a complete receipt atomically to the latest account epoch. Other symbols may
  // still be waiting on signed reads. A manual reset can also occur during a read.
  function publish(events:LossSettlement[],enabledAt:number){
    const state=active();
    if(!state || state.enabledAt!==enabledAt)return;
    const updated=settleLossBatch(state,events,now());
    if(updated!==state)save(updated);
  }
  const receipts=new Map<string,{venue:UsdtLiveCampaign;step:string}>();
  const flights=new Map<string,{revision:number;work:Promise<void>}>();
  let generation=0;
  function reconcile(row:UsdtCampaignLedger,venue:UsdtLiveCampaign,step:string){
    const event=lossEvidence(row,venue,step);
    if(!event)return;
    const previous=active()?.events[event.id];
    if(previous && previous.outcome!=='pending' && event.outcome==='pending' && !event.income?.some(i=>i.ambiguous)){
      issue=event.symbol+' '+event.pendingReason;return;
    }
    return event;
  }
  function eligible(row:UsdtCampaignLedger,state:NonNullable<typeof cached>,at:number){
    if(!row.campaign.liveEntry || !row.orders.open?.fills?.length || openedAt(row)<state.enabledAt)return false;
    if(state.resetAt && row.status.state==='closed' && Math.max(...Object.values(row.orders).flatMap(o=>(o.fills??[]).map(f=>f.at)))<=state.resetAt)return false;
    if(openedAt(row)>=at-89*86400_000)return true;
    if(!state.events[row.campaign.id] || state.events[row.campaign.id].outcome==='pending')issue=symbolOf(row)+' 成交超出可核验窗口';
    return false;
  }
  function review(symbol:string,rows:UsdtCampaignLedger[],enabledAt:number){
    const pending=new Set<Promise<void>>();
    const fresh=rows.filter(r=>{
      const f=flights.get(r.campaign.id);
      if(!f || f.revision!==store.lossLedgerRevision(r.campaign.id))return true;
      pending.add(f.work);return false;
    });
    if(fresh.length){
      const stamp=generation;
      const revisions=fresh.map(r=>store.lossLedgerRevision(r.campaign.id));
      const since=Math.min(...fresh.map(openedAt));
      const work=market(symbol)
        .then(async spec=>{
          if(!spec)throw Error('合约数量精度待核对');
          const batch=await read(Math.max(1,since-1),[{symbol,openedAt:since}],symbol,true);
          if(stamp!==generation || !authorized())return;
          if(batch.incomplete)throw Error('账户成交历史待核对');
          const events:LossSettlement[]=[];
          fresh.forEach((r,i)=>{
            if(store.lossLedgerRevision(r.campaign.id)!==revisions[i])return;
            const c=batch.campaigns.find(c=>c.direction==='long' && c.fills.some(f=>f.orderId===r.orders.open.exchangeId && r.orders.open.fills!.some(l=>l.id===f.id)));
            if(!c){issue=symbol+' 自动首仓逐笔成交尚未核齐';return;}
            const e=reconcile(r,c,spec.step);
            if(e)events.push(e);
            if(e?.outcome==='pending')receipts.set(r.campaign.id,{venue:c,step:spec.step});
            else receipts.delete(r.campaign.id);
          });
          publish(events,enabledAt);
        }).catch(e=>{if(stamp===generation)issue=symbol+' '+(e instanceof Error?e.message:'战役待核对');})
        .finally(()=>{
          if(stamp!==generation)return;
          fresh.forEach((r,i)=>{
            if(flights.get(r.campaign.id)?.work!==work)return;
            flights.delete(r.campaign.id);
            reviews.set(r.campaign.id,{at:now(),revision:revisions[i]});
          });
        });
      fresh.forEach((r,i)=>flights.set(r.campaign.id,{revision:revisions[i],work}));
      pending.add(work);
    }
    return Promise.all(pending);
  }
  store.watchLossLedger(row=>{
    if(!row){
      generation++;checked=-1;next=0;receipts.clear();flights.clear();reviews.clear();return;
    }
    const state=active();
    if(!state || !eligible(row,state,now()))return;
    const id=row.campaign.id,prior=receipts.get(id);
    // Local provenance may be the last missing piece. Publish it in the ledger
    // write's turn, before a previously signed but not yet dispatched BUY can run.
    if(prior){
      const event=reconcile(row,prior.venue,prior.step);
      if(event)publish([event],state.enabledAt);
    }
    if(row.status.state==='closed' || row.seatReleasedAt || state.events[id]){
      void review(symbolOf(row),[row],state.enabledAt);
    }
  });
  async function scan(tradingIdle:boolean){
    const state=active();if(!state)return;
    const revision=store.lossLedgerRevision(),at=now(),stamp=generation;
    if(revision===checked && at<next)return;
    next=at+30_000;issue='';
    const due:UsdtCampaignLedger[]=[];
    const open:UsdtCampaignLedger[]=[];
    let historicalSymbol:string|undefined;
    for(const row of store.readAll()){
      if(!eligible(row,state,at))continue;
      const id=row.campaign.id,prior=state.events[id],reviewed=reviews.get(id);
      const changed=!reviewed || reviewed.revision!==store.lossLedgerRevision(id);
      if(row.status.state!=='closed' && !row.seatReleasedAt && !prior){
        if(changed || at-reviewed.at>=30_000)open.push(row);
        continue;
      }
      const historical=prior && at-prior.closed>24*3600_000 && prior.outcome!=='pending';
      if(!changed && at-reviewed.at<(historical?3600_000:60_000))continue;
      if(historical && !changed){
        if(!tradingIdle || historicalSymbol && historicalSymbol!==symbolOf(row))continue;
        historicalSymbol=symbolOf(row);
      }
      due.push(row);
    }
    if(open.length){
      try{
        const live=positions?await positions():undefined;
        for(const r of open){
          if(live?.positions.some(p=>p.direction==='long' && p.symbol===symbolOf(r))){
            reviews.set(r.campaign.id,{at,revision:store.lossLedgerRevision(r.campaign.id)});continue;
          }
          due.push(r);
        }
      }catch(e){issue=e instanceof Error?e.message:'实盘持仓待核';}
    }
    const symbols=new Set(due.map(symbolOf)).values();
    async function reviewMarkets(){
      for(const symbol of symbols){
        if(stamp!==generation || !authorized())return;
        const rows=due.filter(r=>{
          if(symbolOf(r)!==symbol)return false;
          const done=reviews.get(r.campaign.id);
          return !done || done.at<at || done.revision!==store.lossLedgerRevision(r.campaign.id);
        });
        await review(symbol,rows,state.enabledAt);
      }
    }
    // Limit periodic archive traffic but do not let one pending symbol monopolize both workers.
    await Promise.all([reviewMarkets(),reviewMarkets()]);
    if(stamp===generation)checked=revision;
  }
  function poll(tradingIdle=true){
    if(!running)running=scan(tradingIdle).finally(()=>{running=undefined;});
    return running;
  }
  // Neither admission nor the final wire fence joins a remote read. Confirmed
  // evidence is published synchronously; checkLoss reads it again at dispatch.
  function prepareOpen(){
    void poll(false).catch(e=>{issue=e instanceof Error?e.message:'实盘战役待核';});
    return ()=>authorized();
  }
  return {
    describe(): (LossPauseStatus & {issue?:string})|undefined {const s=active();if(!s)return;const {events,thresholds,observations,...status}=s;return {...status,trigger:status.trigger.map(({trades,orderIds,income,...summary})=>summary),...(issue?{issue}:{})};},
    gate(at:number){const s=active();if(!s)throw Error('执行权尚未确认');return lossAdmission(s,at);},
    edit(revision:number,action:{threshold:number}|{reset:true}){
      const s=active();if(!s)throw Error('执行权尚未确认');
      save(editLossPause(s,revision,action,now()));
    },
    poll,prepareOpen,
  };
}
