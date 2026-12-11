import type {UsdtCampaignLedger,openUsdtFollowStore} from './usdt-follow-store.ts';
import type {createUsdtCampaignReader} from './usdt-campaign-reader.ts';
import type {UsdtLiveCampaign} from '../src/lib/fish/usdtLiveCampaign.ts';
import {initialLossPause,editLossPause,settleLossBatch,lossAdmission,type LossSettlement,type LossPauseStatus} from '../src/lib/fish/liveLossPause.ts';
import {quantityUnits} from './usdt-exchange.ts';
type Store=Pick<ReturnType<typeof openUsdtFollowStore>,'lossState'|'saveLoss'|'readAll'|'lossRevision'>;
export function lossEvidence(row:UsdtCampaignLedger,venue:UsdtLiveCampaign,step:string):LossSettlement|undefined{
  const open=row.orders.open;
  if(!row.campaign.liveEntry || open?.side!=='BUY' || !open.fills?.length || !open.exchangeId || !venue.closedAt || venue.quantity!=='0' || venue.direction!=='long')return;
  if(!venue.fills.some(f=>f.side==='BUY' && f.orderId===open.exchangeId && open.fills!.some(l=>l.id===f.id)))return;
  const item:LossSettlement={id:row.campaign.id,symbol:venue.symbol,opened:venue.openedAt,closed:venue.closedAt,outcome:'pending'};
  if(!venue.lossOrigins || venue.fills.at(-1)?.at!==venue.closedAt || venue.fills.at(-1)?.action!=='reduce')return item;
  const ledger=Object.entries({...row.manualOpening?.orders,...row.orders});
  const ids=new Set<string>(),orders=new Set<string>();
  let fees=0n,realized=0n,manual=false,unknown=false,flat=false;
  const units=(n:number)=>{const i=Math.round(n*1e8);if(!Number.isSafeInteger(i))throw Error('成交金额待核对');return BigInt(i);};
  for(const f of venue.fills){
    if(ids.has(f.id))return item; ids.add(f.id);orders.add(f.orderId);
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
  item.orderIds=[...orders];item.trades=[...ids];
  if(manual)return {...item,outcome:'manual'};
  if(unknown || !open.terminal || ledger.some(([,o])=>!o.terminal || o.fills?.some(f=>!ids.has(f.id))))return item;
  const funding=venue.venueIncome?.funding??0,liquidation=venue.venueIncome?.liquidationFee??0;
  const net=realized-fees+units(funding)+units(liquidation);
  return {...item,fees:Number(fees)/1e8,funding,net:Number(net)/1e8,outcome:flat||net===0n?'flat':net<0n?'loss':'profit'};
}
export function createLossService(store:Store, read:ReturnType<typeof createUsdtCampaignReader>, market:(s:string)=>Promise<{step:string}|undefined>, now:()=>number, authorized:()=>boolean,positions?:()=>Promise<{positions:{symbol:string;direction:string}[]}>){
  let running=false,next=0,deepAt=0,issue='';
  let epoch=-1,cached:ReturnType<Store['lossState']>;
  function save(s:NonNullable<typeof cached>){store.saveLoss(s);epoch=store.lossRevision();cached=s;}
  function active(){
    if(!authorized()){cached=undefined;return;}
    if(cached && epoch===store.lossRevision())return cached;
    epoch=store.lossRevision();
    const old=store.lossState();if(old){cached=old;return old;}
    const first=initialLossPause(now());save(first);return first;
  }
  return {
    describe(): (LossPauseStatus & {issue?:string})|undefined {const s=active();if(!s)return;const {events,...status}=s;return {...status,trigger:status.trigger.map(({trades,orderIds,...summary})=>summary),...(issue?{issue}:{})};},
    gate(at:number){const s=active();if(!s)throw Error('执行权尚未确认');return lossAdmission(s,at);},
    edit(revision:number,action:{threshold:number}|{reset:true}){
      const s=active();if(!s)throw Error('执行权尚未确认');
      save(editLossPause(s,revision,action,now()));
    },
    async poll(tradingIdle=true){
      if(running || now()<next)return;
      const s=active();if(!s)return;
      next=now()+30000;running=true;
      try{
        const candidates=store.readAll().filter(r=>r.campaign.liveEntry && r.orders.open?.fills?.length &&
          (r.manualOpening?.anchor.openedAt??Math.min(...r.orders.open.fills.map(f=>f.at)))>=s.enabledAt && (!s.events[r.campaign.id]||s.events[r.campaign.id].outcome==='pending') &&
          !(s.resetAt && r.status.state==='closed' && Math.max(...Object.values(r.orders).flatMap(o=>(o.fills??[]).map(f=>f.at)))<=s.resetAt));
        if(!candidates.length){issue='';return;}
        // Open positions already run full strategy supervision. Avoid a second trade/income
        // archive scan until the ledger or a read-only position snapshot indicates a close.
        const closing=candidates.some(r=>r.status.state==='closed' || r.seatReleasedAt || s.events[r.campaign.id]?.outcome==='pending');
        if(!tradingIdle && !closing){next=now()+5000;return;}
        if(positions && !closing && now()<deepAt){
          const live=await positions();
          if(candidates.every(r=>live.positions.some(p=>p.direction==='long' && p.symbol===(r.status.market??r.campaign.source.symbol.replace('/',''))))){issue='';return;}
        }
        deepAt=now()+15*60_000;
        const events:LossSettlement[]=[];
        for(const symbol of new Set(candidates.map(r=>r.status.market??r.campaign.source.symbol.replace('/','')))){
          const rows=candidates.filter(r=>(r.status.market??r.campaign.source.symbol.replace('/',''))===symbol);
          const since=Math.min(...rows.map(r=>r.manualOpening?.anchor.openedAt??Math.min(...r.orders.open.fills!.map(f=>f.at))));
          const batch=await read(Math.max(1,since-1),[{symbol,openedAt:since}],symbol,true);
          if(batch.incomplete)throw Error('账户成交历史尚未核齐');
          const spec=await market(symbol);if(!spec)throw Error('合约数量精度待核对');
          for(const r of rows){
            const c=batch.campaigns.find(c=>c.direction==='long' && c.fills.some(f=>f.orderId===r.orders.open.exchangeId && r.orders.open.fills!.some(l=>l.id===f.id)));
            if(!c)throw Error('自动首仓逐笔成交尚未核齐');
            const e=lossEvidence(r,c,spec.step);if(e)events.push(e);
          }
        }
        const lastClose=Math.max(0,...events.map(e=>e.closed));
        if(lastClose && store.readAll().some(r=>r.campaign.liveEntry && r.orders.open && !r.orders.open.terminal &&
          !r.orders.open.fills?.length && (r.orders.open.sentAt??r.campaign.admittedAt)<=lastClose &&
          (r.orders.open.sentAt??r.campaign.admittedAt)>=s.enabledAt))throw Error('同期自动首仓回报未齐，连亏结算待核对');
        const current=active();if(!current || current.enabledAt!==s.enabledAt)return;
        const updated=settleLossBatch(current,events);if(updated!==current)save(updated);
        issue='';
      }catch(e){issue=e instanceof Error?e.message:'连亏战役待核对';next=now()+60000;}
      finally{running=false;}
    },
  };
}
