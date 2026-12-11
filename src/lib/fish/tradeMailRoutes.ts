import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getUserId,getUserPrefix } from '@/lib/userStoragePrefix';
import { readPersistedStateRaw,subscribePersistedStateHydration,writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { queueSimStatePush } from '@/lib/simStateSync';
import { FISH_NOTIFY_MAX_EMAILS,isEmail } from './notify';

export const tradeMailLabels = {paperBuy:'模拟买入',paperSell:'模拟卖出',liveBuy:'实盘买入',liveSell:'实盘卖出',unexpected:'意外提醒',mirrorReduction:'推送镜像平衡减仓'} as const;
export type MailRoute = keyof typeof tradeMailLabels;
export const routeNames = Object.keys(tradeMailLabels) as MailRoute[];
export interface TradeRoute { enabledAt:number; recipients:{email:string;since:number}[] }
export type TradeRoutes = Partial<Record<MailRoute,TradeRoute>> & { mirrorReductionsSince?: number };
const key = 'fish_trade_email_routes_v1';
// Older pages rewrite their five known routes. Store the new route separately
// so an older page editing another category cannot erase it.
const mirrorKey = 'fish_trade_email_mirror_reduction_v1';
const localKey=(owner:string,name=key)=>getUserPrefix(owner)+name;
function parseStoredRoutes(raw:string|null,mirrorRaw:string|null):TradeRoutes {
  const routes=parseTradeRoutes(raw);
  const mirrorReduction=parseTradeRoutes(mirrorRaw).mirrorReduction;
  if(mirrorReduction) routes.mirrorReduction=mirrorReduction;
  return routes;
}
export function parseTradeRoutes(raw:string|null):TradeRoutes {
  let saved;
  try { saved=JSON.parse(raw??'{}'); } catch {return {};}
  const routes:TradeRoutes={};
  if (Number.isSafeInteger(saved?.mirrorReductionsSince) && saved.mirrorReductionsSince > 0) {
    routes.mirrorReductionsSince = saved.mirrorReductionsSince;
  }
  for(const name of routeNames){
    const value=saved?.[name];
    if(!value||!Number.isSafeInteger(value.enabledAt)||value.enabledAt<0||!Array.isArray(value.recipients))continue;
    const recipients:TradeRoute['recipients']=[];
    for(const r of value.recipients){
      if(typeof r?.email!=='string'||!isEmail(r.email)||!Number.isSafeInteger(r.since)||r.since<=0)continue;
      const email=r.email.trim().toLowerCase();
      if(!recipients.some(item=>item.email===email))recipients.push({email,since:r.since});
      if(recipients.length>=FISH_NOTIFY_MAX_EMAILS)break;
    }
    routes[name]={enabledAt:value.enabledAt,recipients};
  }
  return routes;
}
export const readTradeRoutes=(owner:string)=>parseStoredRoutes(
  readPersistedStateRaw(localKey(owner)),readPersistedStateRaw(localKey(owner,mirrorKey)));
function persistRoutes(owner:string,name:string,next:TradeRoutes){
  writePersistedStateRaw(localKey(owner,name),JSON.stringify(next));
  queueSimStatePush(owner,name,next);
}
function updateTradeRoutes(owner:string, edit:(routes:TradeRoutes)=>void){
  if(!owner||owner!==getUserId())return;
  const routes=parseTradeRoutes(readPersistedStateRaw(localKey(owner)));
  edit(routes);
  const next=parseTradeRoutes(JSON.stringify(routes));
  persistRoutes(owner,key,next);
}
export function saveTradeRoute(owner:string,name:MailRoute,edit:(prior:TradeRoute)=>TradeRoute){
  if(name==='mirrorReduction'){
    if(!owner||owner!==getUserId())return;
    const routes=readTradeRoutes(owner);
    const mirrorReduction=edit(routes.mirrorReduction ?? {enabledAt:routes.mirrorReductionsSince ?? 0,recipients:[]});
    // Stop legacy tabs from routing future mirror notices through sell settings.
    if(routes.mirrorReductionsSince) updateTradeRoutes(owner, prior=>{delete prior.mirrorReductionsSince;});
    persistRoutes(owner,mirrorKey,parseTradeRoutes(JSON.stringify({mirrorReduction})));
    return;
  }
  updateTradeRoutes(owner, routes => { routes[name] = edit(routes[name] ?? {enabledAt:0,recipients:[]}); });
}
export function useTradeRoutes(owner?:string){
  const subscribe=useCallback((refresh:()=>void)=>{
    if(!owner)return ()=>{};
    const full=localKey(owner);
    const mirror=localKey(owner,mirrorKey);
    const onStorage=(event:StorageEvent)=>{if(event.key===full||event.key===mirror)refresh();};
    window.addEventListener('storage',onStorage);
    const unsubscribe=subscribePersistedStateHydration(full,refresh);
    const unsubscribeMirror=subscribePersistedStateHydration(mirror,refresh);
    return ()=>{unsubscribe();unsubscribeMirror();window.removeEventListener('storage',onStorage);};
  },[owner]);
  const raw=useSyncExternalStore(subscribe,()=>owner?readPersistedStateRaw(localKey(owner)):null,()=>null);
  const mirrorRaw=useSyncExternalStore(subscribe,()=>owner?readPersistedStateRaw(localKey(owner,mirrorKey)):null,()=>null);
  return useMemo(()=>parseStoredRoutes(raw,mirrorRaw),[raw,mirrorRaw]);
}
