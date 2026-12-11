import { FishSettingsHelp } from './FishSettingsHelp';
import {useState} from 'react';
import {getUserId} from '@/lib/userStoragePrefix';
import {FISH_NOTIFY_MAX_EMAILS,isEmail} from '@/lib/fish/notify';
import {routeNames,saveTradeRoute,tradeMailLabels,useTradeRoutes,type MailRoute,type TradeRoute} from '@/lib/fish/tradeMailRoutes';
import {FishCheck} from './FishAlgorithmCard';

function RouteRow({owner,name,route,legacyMirror}:{owner:string;name:MailRoute;route?:TradeRoute;legacyMirror?:boolean}){
  const [draft,setDraft]=useState(''),[issue,setIssue]=useState('');
  const label=tradeMailLabels[name];
  const add=()=>{
    const addresses=[...new Set(draft.trim().toLowerCase().split(/[\s,;，；]+/).filter(Boolean))];
    if(!addresses.length)return;
    if(addresses.some(email=>!isEmail(email))){setIssue('请检查邮箱格式');return;}
    if(new Set([...(route?.recipients??[]).map(r=>r.email),...addresses]).size>FISH_NOTIFY_MAX_EMAILS){
      setIssue('每类最多 '+FISH_NOTIFY_MAX_EMAILS+' 个邮箱');return;
    }
    const since=Date.now();
    saveTradeRoute(owner,name,prior=>({...prior,recipients:[...prior.recipients,...addresses.filter(email=>!prior.recipients.some(r=>r.email===email)).map(email=>({email,since}))]}));
    setDraft('');setIssue('');
  };
  return <div className="flex flex-wrap items-center gap-2">
    <label className="inline-flex w-36 shrink-0 items-center gap-1.5"><FishCheck checked={!!route?.enabledAt||!!legacyMirror} onChange={e=>{
      const enabledAt=e.target.checked?Date.now():0;
      saveTradeRoute(owner,name,prior=>({...prior,enabledAt}));
    }}/>{label}</label>
    {route?.recipients.map(({email})=><button key={email} type="button" className="rounded bg-muted px-2 py-1" aria-label={'删除'+label+'邮箱 '+email}
      onClick={()=>saveTradeRoute(owner,name,prior=>({...prior,recipients:prior.recipients.filter(r=>r.email!==email)}))}>{email} ×</button>)}
    <input className="h-7 w-48 rounded border bg-background px-2" value={draft} aria-label={label+'收件邮箱'} placeholder="收件邮箱，可添加多个"
      onChange={e=>{setDraft(e.target.value);setIssue('');}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();add();}}}/>
    <button type="button" disabled={!draft.trim()} className="rounded border px-2 py-1 disabled:opacity-40" aria-label={'添加'+label+'邮箱'} onClick={add}>添加</button>
    {issue?<span role="alert">{issue}</span>:legacyMirror?<span className="text-muted-foreground">沿用原卖出收件人，添加邮箱后独立发送</span>:!!route?.enabledAt&&!route.recipients.length&&<span className="text-muted-foreground">请添加收件邮箱</span>}
  </div>;
}
export function FishTradeMailSettings(){
  const owner=getUserId();
  const routes=useTradeRoutes(owner??undefined);
  if(!owner)return null;
  return <fieldset className="space-y-2 rounded-md border p-2"><legend className="px-1 font-medium"><span className="inline-flex items-center gap-1">即时交易邮件通知
      <FishSettingsHelp label="即时交易邮件通知说明"><p>六类通知按各自开关和收件人发送。模拟全部退出满 1 分钟后，若币安同合约仍有多仓，将发送意外提醒。</p><p>模拟和实盘的镜像部分减仓归第六项，其他卖出仍按各自设置发送。</p></FishSettingsHelp>
    </span></legend>
    {routeNames.map(name=><RouteRow key={owner+name} owner={owner} name={name} route={routes[name]}
      legacyMirror={name==='mirrorReduction'&&!routes.mirrorReduction&&!!routes.mirrorReductionsSince}/>)}
  </fieldset>;
}
