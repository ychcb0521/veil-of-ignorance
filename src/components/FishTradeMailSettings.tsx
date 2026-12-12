import {useState} from 'react';
import type {FishNotify} from '@/hooks/useFishNotify';
import {getUserId} from '@/lib/userStoragePrefix';
import {FISH_NOTIFY_MAX_EMAILS,isEmail} from '@/lib/fish/notify';
import {routeNames,saveTradeRoute,tradeMailLabels,useTradeRoutes,type MailRoute,type TradeRoute} from '@/lib/fish/tradeMailRoutes';
import {FishCheck} from './FishAlgorithmCard';
import {FishSettingsHelp} from './FishSettingsHelp';

type MailRowProps = {
  label:string;
  actionSubject?:string;
  enabled:boolean;
  emails:readonly string[];
  setEnabled:(enabled:boolean)=>void;
  addEmails:(emails:string[])=>void;
  removeEmail:(email:string)=>void;
  note?:string;
};

function MailRow({label,actionSubject=label,enabled,emails,setEnabled,addEmails,removeEmail,note}:MailRowProps){
  const [draft,setDraft]=useState(''),[issue,setIssue]=useState('');
  const add=()=>{
    const addresses=[...new Set(draft.trim().toLowerCase().split(/[\s,;，；]+/).filter(Boolean))];
    if(!addresses.length)return;
    if(addresses.some(email=>!isEmail(email))){setIssue('请检查邮箱格式');return;}
    const newAddresses=addresses.filter(email=>!emails.includes(email));
    if(emails.length+newAddresses.length>FISH_NOTIFY_MAX_EMAILS){
      setIssue('每类最多 '+FISH_NOTIFY_MAX_EMAILS+' 个邮箱');return;
    }
    if(newAddresses.length)addEmails(newAddresses);
    setDraft('');setIssue('');
  };
  return <div className="flex flex-wrap items-center gap-2">
    <label className="inline-flex w-36 shrink-0 items-center gap-1.5"><FishCheck checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>{label}</label>
    {emails.map(email=><button key={email} type="button" className="rounded bg-muted px-2 py-1" aria-label={'删除'+actionSubject+'邮箱 '+email}
      onClick={()=>removeEmail(email)}>{email} ×</button>)}
    <input className="h-7 w-48 rounded border bg-background px-2" value={draft} aria-label={actionSubject+'收件邮箱'} placeholder="收件邮箱，可添加多个"
      onChange={e=>{setDraft(e.target.value);setIssue('');}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();add();}}}/>
    <button type="button" disabled={!draft.trim()} className="rounded border px-2 py-1 disabled:opacity-40" aria-label={'添加'+actionSubject+'邮箱'} onClick={add}>添加</button>
    {issue?<span role="alert">{issue}</span>:note?<span className="text-muted-foreground">{note}</span>:enabled&&!emails.length&&<span className="text-muted-foreground">请添加收件邮箱</span>}
  </div>;
}

function RouteRow({owner,name,route,legacyMirror}:{owner:string;name:MailRoute;route?:TradeRoute;legacyMirror?:boolean}){
  return <MailRow label={tradeMailLabels[name]} enabled={!!route?.enabledAt||!!legacyMirror} emails={route?.recipients.map(r=>r.email)??[]}
    setEnabled={enabled=>saveTradeRoute(owner,name,prior=>({...prior,enabledAt:enabled?Date.now():0}))}
    addEmails={emails=>{
      const since=Date.now();
      saveTradeRoute(owner,name,prior=>({...prior,recipients:[...prior.recipients,...emails.filter(email=>!prior.recipients.some(r=>r.email===email)).map(email=>({email,since}))]}));
    }}
    removeEmail={email=>saveTradeRoute(owner,name,prior=>({...prior,recipients:prior.recipients.filter(r=>r.email!==email)}))}
    note={legacyMirror?'沿用原卖出收件人，添加邮箱后独立发送':undefined}/>;
}

export function FishTradeMailSettings({screeningNotify}:{screeningNotify?:Pick<FishNotify,'config'|'update'>}){
  const owner=getUserId();
  const routes=useTradeRoutes(owner??undefined);
  if(!owner)return null;
  const screening=screeningNotify?.config;
  return <fieldset className="space-y-2 rounded-md border p-2"><legend className="px-1 font-medium"><span className="inline-flex items-center gap-1">即时交易邮件通知
      <FishSettingsHelp label="即时交易邮件通知说明"><p>每项通知都有自己的开关和收件人。模拟全部退出满 1 分钟后，若币安同合约仍有多仓，将发送意外提醒。</p><p>模拟和实盘的镜像部分减仓归第六项，其他卖出仍按各自设置发送。第七项：新鱼进入列表即发送，每个信号只发一次。</p></FishSettingsHelp>
    </span></legend>
    {routeNames.map(name=><RouteRow key={owner+name} owner={owner} name={name} route={routes[name]}
      legacyMirror={name==='mirrorReduction'&&!routes.mirrorReduction&&!!routes.mirrorReductionsSince}/>)}
    {screeningNotify&&screening&&<MailRow key={owner+'screening'} label="已入选发到邮箱" actionSubject="已入选通知" enabled={screening.enabled} emails={screening.emails}
      setEnabled={enabled=>screeningNotify.update({...screening,enabled})}
      addEmails={emails=>screeningNotify.update({...screening,emails:[...screening.emails,...emails]})}
      removeEmail={email=>screeningNotify.update({...screening,emails:screening.emails.filter(v=>v!==email)})}/>}
  </fieldset>;
}
