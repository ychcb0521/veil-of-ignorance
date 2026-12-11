import {useEffect,useRef,useState} from 'react';
import {readLocalInstantCampaignJobs,subscribeInstantCampaigns} from '@/lib/fish/instantCampaignStore';
import {tradeMailEvents} from '@/lib/fish/tradeMailEvents';
import {deliverTradeNotices} from '@/lib/fish/tradeMailDelivery';
import {routeNames,useTradeRoutes} from '@/lib/fish/tradeMailRoutes';
import type {UsdtFollowStatus} from '@/lib/fish/usdtFollow';
import type {FishCdaTracking} from './useFishCdaTracking';

import type {UsdtMirrorSnapshot,UsdtMirrorHistory} from '@/lib/fish/usdtPositionMirror';

export function useInstantTradeMail(owner:string|undefined,tracking:FishCdaTracking,statuses:UsdtFollowStatus[],snapshot?:UsdtMirrorSnapshot,histories?:ReadonlyMap<string,UsdtMirrorHistory>){
  const routes=useTradeRoutes(owner);
  const enabled=routeNames.some(name => routes[name]?.enabledAt && routes[name]?.recipients.length);
  const [status,setStatus]=useState<{owner:string;issue:string}>();
  const wake=useRef<()=>void>();
  const current=useRef({tracking,statuses,snapshot,histories});
  current.current={tracking,statuses,snapshot,histories};
  useEffect(()=>{
    if(!owner||!enabled||typeof indexedDB==='undefined')return;
    const controller=new AbortController();
    const signal=controller.signal;
    let running=false,again=false;
    let jobs:Awaited<ReturnType<typeof readLocalInstantCampaignJobs>>=[];
    let dirty=true,readingJobs=false;
    let paperIssue:string|undefined;
    const recorded=new Set<string>();
    const run=async()=>{
      if(dirty && !readingJobs){
        dirty=false;readingJobs=true;
        void readLocalInstantCampaignJobs(owner).then(loaded=>{
          jobs=loaded;paperIssue=undefined;
          refresh();
        },error=>{
          dirty=true;
          paperIssue=error instanceof Error ? error.message : '模拟成交记录暂不可读';
          if(!signal.aborted)setStatus({owner,issue:paperIssue});
        }).finally(()=>{readingJobs=false;});
      }
      if(signal.aborted)return;
      const {tracking,statuses,snapshot,histories}=current.current;
      const deliver=()=>deliverTradeNotices(owner,tradeMailEvents(jobs,tracking,statuses,snapshot,histories),signal,recorded);
      if(navigator.locks)await navigator.locks.request('veil-trade-mail:'+owner,{ifAvailable:true},lock=>lock?deliver():undefined);
      else await deliver();
    };
    const refresh=()=>{
      if(signal.aborted)return;
      if(running){again=true;return;}
      running=true;
      void run().then(()=>{if(!signal.aborted)setStatus(old=>paperIssue?{owner,issue:paperIssue}:old?.issue?undefined:old);},error=>{
        if(!signal.aborted)setStatus({owner,issue:error instanceof Error?error.message:'成交通知待重试'});
      }).finally(()=>{
        running=false;
        if(again){again=false;refresh();}
      });
    };
    wake.current=refresh;
    const unsubscribe=subscribeInstantCampaigns(owner,()=>{dirty=true;refresh();});
    const interval=window.setInterval(refresh,60_000);
    window.addEventListener('online',refresh);
    refresh();
    return ()=>{controller.abort();wake.current=undefined;unsubscribe();window.clearInterval(interval);window.removeEventListener('online',refresh);};
  },[owner,enabled,routes]);
  useEffect(()=>{wake.current?.();},[statuses,snapshot,histories,tracking.alerts,tracking.monitorResults,tracking.mirrorFills,tracking.manualPositions]);
  return enabled&&status?.owner===owner?status?.issue:undefined;
}
