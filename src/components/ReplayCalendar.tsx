import {qualityMonitorCampaignPath} from '@/lib/fish/qualityMonitorCampaign';
import {useEffect,useState,useRef} from 'react';
import {calendarGroups} from '@/lib/fish/pinnedReplay';
import type {DiskRound} from '@/lib/fish/localMonitorFiles';
import template from './replayCalendar.html?raw';

export function ReplayCalendar({round}:{round:DiskRound}) {
  const frame=useRef<HTMLIFrameElement>(null);
  const detail=useRef<HTMLIFrameElement>(null);
  const [campaign,setCampaign]=useState('');
  const routes=useRef(new Set<string>());
  useEffect(()=>{
    // Keep the original sandbox mounted, including its two independent scroll areas.
    const sync=()=>{
      const path=window.history.state?.calendarCampaign;
      setCampaign(routes.current.has(path)?path:'');
    };
    const back=(event:MessageEvent)=>{
      if(detail.current && event.source===detail.current.contentWindow &&
         event.origin===window.location.origin && event.data==='calendar-back') window.history.back();
    };
    window.addEventListener('popstate',sync);
    window.addEventListener('message',back);
    return ()=>{
      window.removeEventListener('popstate',sync);
      window.removeEventListener('message',back);
    };
  },[]);
  const [doc,setDoc]=useState('');
  const [error,setError]=useState(false);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    setError(false);
    setDoc('');
    calendarGroups(round,c.signal).then(groups=>{
      if(c.signal.aborted) return;
      // Only the active sandbox may request a row. Resolve the destination from verified records.
      function openCampaign(event:MessageEvent){
        const m=event.data;
        if(!frame.current||event.source!==frame.current.contentWindow||m?.type!=='replay-campaign'||
           !Number.isSafeInteger(m.group)||!Number.isSafeInteger(m.index)||typeof m.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(m.day))return;
        const group=groups[m.group];
        const record=group?.campaigns?.[m.day]?.[m.index];
        if(!record || detail.current) return;
        const path=qualityMonitorCampaignPath(record.id)+'&archive='+encodeURIComponent(group.body)+'&fromCalendar=1';
        routes.current.add(path);
        window.history.pushState({...window.history.state,calendarCampaign:path},'');
        setCampaign(path);
      }
      window.addEventListener('message',openCampaign,{signal:c.signal});
      // Keep archive identifiers and raw trade notes out of the frame.
      const view=groups.map(({campaigns,body,days,...data})=>({
        ...data,
        days:Object.fromEntries(Object.entries(days??{}).map(([day,summary])=>[day,{
          ...summary,
          campaigns:campaigns?.[day]?.map(({symbol,entry,pnl})=>({symbol,entry,pnl})),
        }])),
      }));
      const json=JSON.stringify(view,(key,value)=>key==='events'&&Array.isArray(value)
        ?value.map(e=>[null,e[1]]):value).replace(/</g,'\\u003c');
      setDoc(template.replace('__GROUPS__',()=>json));
    }).catch(()=>{if(!c.signal.aborted)setError(true)});
    return ()=>c.abort();
  },[round,attempt]);
  if(error)return <button type="button" onClick={()=>retry(attempt+1)}>日历读取失败，点击重试</button>;
  if(!doc)return <p role="status">正在读取逐日权益…</p>;
  return <>
    <iframe ref={frame} tabIndex={campaign?-1:0} title="每日盈亏日历" sandbox="allow-scripts allow-downloads"
    className="block min-h-0 w-full flex-1 border-0" srcDoc={doc}/>
    {campaign&&<div className="absolute inset-0 z-10 flex flex-col bg-background" onKeyDown={e=>{
      if(e.key==='Escape'){e.stopPropagation();window.history.back()}
    }}>
      <button autoFocus type="button" className="self-start px-4 py-2 text-sm hover:underline"
        onClick={()=>window.history.back()}>← 返回盈亏日历</button>
      <iframe ref={detail} title="日历交易战役" className="min-h-0 w-full flex-1 border-0" src={campaign}/>
    </div>}
  </>;
}
