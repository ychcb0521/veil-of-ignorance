import type {UsdtCampaignLedger,openUsdtFollowStore} from './usdt-follow-store.ts';
import type {createUsdtCampaignReader} from './usdt-campaign-reader.ts';
import type {UsdtLiveCampaign} from '../src/lib/fish/usdtLiveCampaign.ts';
import {initialLossPause,editLossPause,settleLossBatch,lossAdmission,type LossSettlement,type LossPauseStatus} from '../src/lib/fish/liveLossPause.ts';
import {quantityUnits} from './usdt-exchange.ts';
type Store=Pick<ReturnType<typeof openUsdtFollowStore>,'lossState'|'saveLoss'|'readAll'|'lossRevision'|'lossLedgerRevision'>;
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
  async function scan(tradingIdle:boolean,force:boolean){
    const state=active();
    if(!state)return;
    const revision=store.lossLedgerRevision(), at=now();
    if(!force && revision===checked && at<next)return;
    next=at+30_000;
    const due:UsdtCampaignLedger[]=[];
    const open:UsdtCampaignLedger[]=[];
    const errors:string[]=[];
    let historicalSymbol:string|undefined;
    for(const row of store.readAll()){
      if(!row.campaign.liveEntry || !row.orders.open?.fills?.length || openedAt(row)<state.enabledAt)continue;
      const id=row.campaign.id, prior=state.events[id], reviewed=reviews.get(id);
      if(state.resetAt && row.status.state==='closed' && Math.max(...Object.values(row.orders).flatMap(o=>(o.fills??[]).map(f=>f.at)))<=state.resetAt)continue;
      const changed=!reviewed || reviewed.revision!==store.lossLedgerRevision(id);
      const closing=row.status.state==='closed' || !!row.seatReleasedAt || !!prior;
      if(!closing){
        if(changed || at-reviewed.at>=30_000)open.push(row);
        continue;
      }
      // Recheck recent settlements after 60s. Spread older fee rechecks across idle scans.
      const historical=prior && at-prior.closed>24*3600_000 && prior.outcome!=='pending';
      if(!changed && at-reviewed.at<(historical?3600_000:60_000))continue;
      if(historical && !changed){
        if(!tradingIdle || historicalSymbol && historicalSymbol!==symbolOf(row))continue;
        historicalSymbol=symbolOf(row);
      }
      if(openedAt(row)<at-89*86400_000){if(!prior || prior.outcome==='pending')errors.push(symbolOf(row)+' 成交超出可核验窗口');continue;}
      due.push(row);
    }
    const remember=(r:UsdtCampaignLedger)=>reviews.set(r.campaign.id,{at,revision:rowRevisions.get(r.campaign.id)!});
    const rowRevisions=new Map([...due,...open].map(r=>[r.campaign.id,store.lossLedgerRevision(r.campaign.id)]));
    if(open.length){
      try{
        const live=positions?await positions():undefined;
        for(const r of open){
          if(live?.positions.some(p=>p.direction==='long' && p.symbol===symbolOf(r))){remember(r);continue;}
          due.push(r);
        }
      }catch(e){errors.push(e instanceof Error?e.message:'实盘持仓待核');}
    }
    const events:LossSettlement[]=[];
    for(const symbol of new Set(due.map(symbolOf))){
      const rows=due.filter(r=>symbolOf(r)===symbol);
      try{
        const since=Math.min(...rows.map(openedAt));
        const batch=await read(Math.max(1,since-1),[{symbol,openedAt:since}],symbol,true);
        if(batch.incomplete)throw Error('账户成交历史尚未核齐');
        const spec=await market(symbol);if(!spec)throw Error('合约数量精度待核对');
        for(const r of rows){
          const c=batch.campaigns.find(c=>c.direction==='long' && c.fills.some(f=>f.orderId===r.orders.open.exchangeId && r.orders.open.fills!.some(l=>l.id===f.id)));
          if(!c){errors.push(symbol+' 自动首仓逐笔成交尚未核齐');continue;}
          const e=lossEvidence(r,c,spec.step);
          if(!e)continue;
          const previous=state.events[e.id];
          // Missing archive data alone does not overturn a previously verified result.
          if(previous && previous.outcome!=='pending' && e.outcome==='pending' && !e.income?.some(i=>i.ambiguous)){
            errors.push(symbol+' '+e.pendingReason);continue;
          }
          events.push(e);
        }
      }catch(e){errors.push(symbol+' '+(e instanceof Error?e.message:'连亏战役待核对'));}
      for(const r of rows)remember(r);
    }
    const current=active();
    if(!current || current.enabledAt!==state.enabledAt)return;
    const updated=settleLossBatch(current,events,now());
    if(updated!==current)save(updated);
    checked=revision;issue=errors.join('，');
  }
  function poll(tradingIdle=true,force=false){
    if(!running)running=scan(tradingIdle,force).finally(()=>{running=undefined;});
    return running;
  }
  async function prepareOpen(){
    await poll(false);
    // A close can arrive during the signed GETs. Include it before issuing the wire permit.
    while(authorized() && checked!==store.lossLedgerRevision())await poll(false,true);
    const revision=checked;
    return ()=>authorized() && revision===store.lossLedgerRevision();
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
