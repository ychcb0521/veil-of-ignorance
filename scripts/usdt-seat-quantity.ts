import {liveEntryOpen, validUsdtLiveEntry} from '../src/lib/fish/usdtLiveEntry.ts';
import type {UsdtCampaignLedger} from './usdt-follow-store.ts';

// All quantities are integer venue lots. Only the campaign's own buys create automatic inventory.
// Account snapshots can also contain unrelated acquisitions under binance:<trade id>.
export function hasAutomaticSeat(row:UsdtCampaignLedger, now=Date.now(), entryAfter=0) {
  if(!row.campaign.liveEntry || row.managed && !row.managed.followBasis) return false;
  const opening=row.orders.open;
  // A timed-out POST may still fill. Keep its seat until a terminal report.
  if(Object.values(row.orders).some(o=>(o===opening || o.side==='BUY') && !o.terminal)) return true;
  if(['ignored','closed'].includes(row.status.state)) return false;
  if(!opening) return validUsdtLiveEntry(row.campaign) && row.campaign.liveEntry.capturedAt>=entryAfter &&
    liveEntryOpen(row.campaign.liveEntry,now) && !row.skipped.includes('open') &&
    !row.campaign.actions.some(action=>action.action==='close');
  let automatic=0,manual=0;
  const fills=Object.entries(row.orders).flatMap(([id,o])=>(o.fills??[]).map(f=>({f,side:o.side,external:id.startsWith('binance:')})));
  fills.sort((a,b)=>a.f.at-b.f.at || a.f.id.length-b.f.id.length || a.f.id.localeCompare(b.f.id));
  for(const {f,side,external} of fills) {
    if(side==='BUY'){if(external)manual+=f.quantity;else automatic+=f.quantity;}
    else if(external){const out=Math.min(manual,f.quantity);manual-=out;automatic=Math.max(0,automatic-(f.quantity-out));}
    else {const out=Math.min(automatic,f.quantity);automatic-=out;manual=Math.max(0,manual-(f.quantity-out));}
  }
  return automatic>0;
}

// Venue integer lots. An automatic fill marks the whole directional position
// until it actually reaches zero. This view confers no authority to sell it.
export function mergedSeatLots(row:UsdtCampaignLedger){
  const seen=new Map<string,{f:NonNullable<UsdtCampaignLedger['orders'][string]['fills']>[number];side:'BUY'|'SELL';automatic:boolean;orderId?:string}>();
  for(const [key,o] of Object.entries(row.orders))for(const f of o.fills??[]){
    const automatic=key==='open' && !!row.campaign.liveEntry && (!row.managed||!!row.managed.followBasis);
    const old=seen.get(f.id);
    if(old&&(old.side!==o.side||old.f.quantity!==f.quantity||old.f.price!==f.price||old.f.at!==f.at||old.orderId!==o.exchangeId))throw Error('同一成交编号存在冲突');
    seen.set(f.id,{f,side:o.side,automatic:automatic||!!old?.automatic,orderId:o.exchangeId});
  }
  let total=0,marked=false;
  for(const {f,side,automatic} of [...seen.values()].sort((a,b)=>a.f.at-b.f.at||a.f.id.length-b.f.id.length||a.f.id.localeCompare(b.f.id))){
    if(!Number.isSafeInteger(f.quantity)||f.quantity<=0)throw Error('成交数量不可核实');
    if(side==='BUY'){total+=f.quantity;if(automatic)marked=true;}
    else {total-=f.quantity;if(total<0)throw Error('合并仓缺少历史买入成交');if(!total)marked=false;}
  }
  return {total,marked};
}
export function hasMergedSeat(row:UsdtCampaignLedger,now=Date.now(),entryAfter=0){
  if(row.seatWait || !row.campaign.liveEntry || row.managed && !row.managed.followBasis)return false;
  if(!row.orders.open)return hasAutomaticSeat(row,now,entryAfter);
  if(Object.values(row.orders).some(o=>o.side==='BUY'&&!o.terminal))return true;
  try{return mergedSeatLots(row).marked;}catch{return true;} // An incomplete old ledger must be verified at the venue.
}

// Capacity only. A mirrored leg is still a live position for ownership, protection and exit.
// Join by exchange order id so a newly reconciled trade can count before the next order poll.
export function hasSeatMirrorFill(row:UsdtCampaignLedger, now:number) {
  const open=row.orders.open;
  if (!open?.terminal || open.side!=='BUY' || !open.exchangeId) return false;
  const start=Math.min(...(open.fills??[]).filter(f=>f.id && f.quantity>0 && Number.isSafeInteger(f.at)).map(f=>f.at));
  if (!Number.isFinite(start) || start<=0 || start>now) return false;
  const mirrorIds=new Set<string>();
  for (const [key,order] of Object.entries(row.orders)) {
    // Archived orders can belong to an earlier manual leg. Never inherit its mirror.
    if (key.startsWith('binance:') || order.historicalActionId || order.side!=='SELL' ||
        !order.exchangeId || order.exchangeId===open.exchangeId) continue;
    if (order.role==='mirror' || /^mirror(?::\d+)?$/.test(key)) mirrorIds.add(order.exchangeId);
  }
  if (!mirrorIds.size) return false;
  return Object.values(row.orders).some(order=>order.side==='SELL' && !!order.exchangeId &&
    mirrorIds.has(order.exchangeId) && order.fills?.some(f=>!!f.id && Number.isSafeInteger(f.at) &&
      f.at>=start && f.at<=now && Number.isSafeInteger(f.quantity) && f.quantity>0 &&
      Number.isFinite(f.price) && f.price>0));
}
