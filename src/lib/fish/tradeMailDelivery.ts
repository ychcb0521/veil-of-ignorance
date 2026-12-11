import {readFishPreferenceEntries,updateFishPreference} from './fishPreferencesDb';
import {fishEmailQuotaRetryAt,fishMailStale,fishNotifyMissing,readFishNotify,sendFishEmail} from './notify';
import {getUserId,getUserPrefix} from '@/lib/userStoragePrefix';
import {tradeMailContent,type TradeNotice} from './tradeMailEvents';
import {readTradeRoutes,type TradeRoutes} from './tradeMailRoutes';
import {isLiveTradeMail,mergeLiveTradeMail} from './liveTradeMail';

interface Delivery {queuedAt?:number;notice:TradeNotice; sent:string[]; pending:string[]; retryAt:number}
export function tradeRecipients(notice:TradeNotice,routes:TradeRoutes){
  // Queued notices written before the explicit flag used this reason for mirror fills.
  const mirrorReduction = notice.mirrorReduction || (notice.fullExit === false && notice.sellReason === '镜像止盈');
  const standalone = mirrorReduction ? routes.mirrorReduction : undefined;
  const at = standalone ? (notice.exchange?.at ?? notice.paper?.at ?? notice.at) : notice.at;
  const route = standalone ?? routes[notice.route];
  if (!route?.enabledAt || at < route.enabledAt) return [];
  // Preserve the old per-side recipients and cutoffs until the user edits this row.
  if (mirrorReduction && !standalone && (!routes.mirrorReductionsSince || (notice.exchange?.at ?? notice.at) < routes.mirrorReductionsSince)) return [];
  return route.recipients.filter(r=>at>=r.since).map(r=>r.email);
}
export async function deliverTradeNotices(owner:string,notices:TradeNotice[],signal:AbortSignal,recorded:Set<string>){
  const active=()=>!signal.aborted&&getUserId()===owner;
  if(!active())return;
  const prefix='instant-trade-mail/v1/'+encodeURIComponent(owner)+'/';
  const routes=readTradeRoutes(owner);
  // First use of independent live mail is account-scoped and survives reloads and multiple tabs.
  const liveSince=await updateFishPreference<number>('instant-trade-mail-live-v1/'+encodeURIComponent(owner)+'/since',
    prior=>typeof prior==='number' && Number.isSafeInteger(prior) && prior>0 ? prior : Date.now());
  for(const notice of notices){
    if(!active())return;
    if(recorded.has(notice.id) && !isLiveTradeMail(notice))continue;
    // Notices older than the mail freshness window are never queued (no catch-up after an outage).
    if(fishMailStale(notice.at)){recorded.add(notice.id);continue;}
    if (isLiveTradeMail(notice) && notice.at <= liveSince) continue;
    const pending=tradeRecipients(notice,routes);
    if(!pending.length)continue;
    await updateFishPreference<Delivery>(prefix+notice.id,old=>{
      if (!old) return {queuedAt:Date.now(),notice,pending,sent:[],retryAt:0};
      if (!old.pending.length || !isLiveTradeMail(notice)) return old;
      const merged=mergeLiveTradeMail(old.notice,notice);
      return merged===old.notice ? old : {...old,notice:merged};
    });
    recorded.add(notice.id);
  }
  const jobs=await readFishPreferenceEntries<Delivery>(prefix,job=>job.pending.length>0&&Date.now()>=job.retryAt);
  if (!jobs.length) return;
  let problem:Error|undefined;
  const latest = new Map(notices.map(notice => [notice.id,notice]));
  for(const [id] of jobs){
    if(!active())return;
    // Claim and checkpoint a single delivery even in browsers without Web Locks.
    const lease=crypto.randomUUID();
    type Claimed=Delivery & {lease?:string};
    const mutate=(fn:(job:Claimed)=>Claimed)=>updateFishPreference<Claimed>(prefix+id,fn);
    const job=await mutate(current=>current.pending.length&&Date.now()>=current.retryAt?{...current,lease,retryAt:Date.now()+90_000}:current);
    if(job.lease!==lease)continue;
    let retryDelay = 60_000;
    try{
      const latestNotice = latest.get(job.notice.id);
      const current = latestNotice ? (isLiveTradeMail(job.notice) ? mergeLiveTradeMail(job.notice,latestNotice) : latestNotice) : job.notice;
      if (fishMailStale(current.at)) { await mutate(stale=>({...stale,pending:[]})); continue; }
      const notice = current.route === 'liveSell' || current.route === 'paperSell'
        ? await import('./tradeMailSettlement').then(({settledTradeNotice}) => settledTradeNotice(owner,current)).catch(() => current)
        : current;
      // The exchange archive polls separately. Give a final sell one sync cycle before sending a missing value.
      if (notice.fullExit && notice.payoffPercent === undefined && job.queuedAt && Date.now() < job.queuedAt + 30_000) {
        retryDelay = 5_000;
        continue;
      }
      for(const email of job.pending){
        if(!active())return;
        const subscribed=tradeRecipients(current,readTradeRoutes(owner)).includes(email);
        if(subscribed){
          const config={...readFishNotify(),emails:[email]};
          const missing=fishNotifyMissing(config);
          if(missing){problem=new Error(missing);break;}
          if(fishEmailQuotaRetryAt(config,getUserPrefix(owner))){problem=new Error('发信额度暂时用完');break;}
          // Single-recipient requests never expose another subscription's address.
          try{await sendFishEmail(config,tradeMailContent(notice),undefined,{signal,onRecipient:()=>mutate(current=>({...current,
            sent:[...new Set([...current.sent,email])],pending:current.pending.filter(e=>e!==email),retryAt:Date.now()+90_000})).then(()=>{})});}
          catch(error){if(signal.aborted)return;problem=error instanceof Error?error:new Error('邮件发送失败');}
        }else await mutate(current=>({...current,pending:current.pending.filter(e=>e!==email)}));
      }
    }finally{
      await mutate(current=>current.lease===lease?{...current,lease:undefined,retryAt:Date.now()+retryDelay}:current);
    }
  }
  if(problem)throw problem;
}
