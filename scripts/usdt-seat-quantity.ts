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
