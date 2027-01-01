import {qualityMonitorCampaignPath} from '@/lib/fish/qualityMonitorCampaign';
import {useEffect,useState,useRef} from 'react';
import {calendarGroups} from '@/lib/fish/pinnedReplay';
import type {DiskRound} from '@/lib/fish/localMonitorFiles';
import {calendarShare,calendarFragment,fullCalendarShare} from '@/lib/fish/calendarShare';
import template from '../../calendar-full.html?raw';

export function ReplayCalendar({round}:{round:DiskRound}) {
  const frame=useRef<HTMLIFrameElement>(null);
  const detail=useRef<HTMLIFrameElement>(null);
  const [share,setShare]=useState<ReturnType<typeof calendarShare>&{ym:string;full:string;missing:boolean}>();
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
    setShare(undefined);
    setError(false);
    setDoc('');
    calendarGroups(round,c.signal).then(groups=>{
      if(c.signal.aborted) return;
      // Only the active sandbox may request a row. Resolve the destination from verified records.
      function openCampaign(event:MessageEvent){
        const m=event.data;
        if(frame.current && event.source===frame.current.contentWindow && m?.type==='calendar-share'){
          if(!Number.isSafeInteger(m.group)||typeof m.month!=='string')return;
          const days=groups[m.group]?.days;
          if(days&&/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month)&&Object.keys(days).some(day=>day.slice(0,7)===m.month))
            setShare({...calendarShare(days,m.month),full:fullCalendarShare(groups[m.group],typeof m.day==='string'&&m.day.startsWith(m.month+'-')&&days[m.day]?m.day:undefined),missing:!groups[m.group].campaigns,ym:m.month});
          return;
        }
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
      setDoc(template.replace('null/*__GROUPS__*/',()=>json));
    }).catch(()=>{if(!c.signal.aborted)setError(true)});
    return ()=>c.abort();
  },[round,attempt]);
  if(error)return <button type="button" onClick={()=>retry(attempt+1)}>日历读取失败，点击重试</button>;
  if(!doc)return <p role="status">正在读取逐日权益…</p>;
  return <>
    <iframe ref={frame} tabIndex={campaign?-1:0} title="每日盈亏日历" sandbox="allow-scripts allow-downloads"
    className="block min-h-0 w-full flex-1 border-0" srcDoc={doc}/>
    {share&&<SharePanel share={share} close={()=>setShare(undefined)}/>}
    {campaign&&<div className="absolute inset-0 z-10 flex flex-col bg-background" onKeyDown={e=>{
      if(e.key==='Escape'){e.stopPropagation();window.history.back()}
    }}>
      <button autoFocus type="button" className="self-start px-4 py-2 text-sm hover:underline"
        onClick={()=>window.history.back()}>← 返回盈亏日历</button>
      <iframe ref={detail} title="日历交易战役" className="min-h-0 w-full flex-1 border-0" src={campaign}/>
    </div>}
  </>;
}

function SharePanel({share,close}:{share:ReturnType<typeof calendarShare>&{ym:string;full:string;missing:boolean};close:()=>void}){
  const [anonymous,setAnonymous]=useState(false);
  const path=anonymous?'/calendar.html':'/calendar-full.html';
  const [message,setMessage]=useState('');
  const [href,setHref]=useState('');
  useEffect(()=>{
    let active=true;
    setHref('');
    setMessage('');
    void calendarFragment(anonymous?share.all:share.full,share.ym,anonymous?2:3).then(fragment=>{
      if(active)setHref(new URL(path+'#'+fragment,window.location.origin).href);
    });
    return ()=>{active=false};
  },[share,anonymous,path]);
  const link=useRef<HTMLInputElement>(null);
  async function copy(){
    try{await navigator.clipboard.writeText(href);setMessage('已复制全部月份链接')}
    catch{link.current?.select();setMessage('请手动复制已选中的链接')}
  }
  async function download(){
    try{
      const response=await fetch(path,{credentials:'omit',redirect:'error'});
      const source=await response.text();
      if(!response.ok||!source.includes('__CALENDAR_DATA__'))throw Error();
      const content=source.replace('__CALENDAR_DATA__',(anonymous?'v2.':'v3.')+share.ym+'.'+(anonymous?share.all:share.full));
      const file=URL.createObjectURL(new Blob([content],{type:'text/html;charset=utf-8'}));
      const a=document.createElement('a');
      a.href=file;a.download='交易日历-当前组.html';a.click();
      setTimeout(()=>URL.revokeObjectURL(file),60000);
      setMessage('已生成当前组全部月份的网页');
    }catch{setMessage('网页生成失败，请重试')}
  }
  return <div className="absolute inset-0 z-20 grid place-items-center bg-black/40 p-3" onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <section role="dialog" aria-label="分享交易日历" className="w-full max-w-md rounded-xl bg-background p-5 text-sm shadow-xl">
      <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">分享交易日历</h2>
        <button autoFocus aria-label="关闭分享" className="px-2 text-xl" onClick={close}>×</button></div>
      <div className="mt-3 flex gap-5">
        <label><input type="radio" name="calendar-mode" checked={!anonymous} onChange={()=>{setHref('');setAnonymous(false)}}/> 完整日历</label>
        <label><input type="radio" name="calendar-mode" checked={anonymous} onChange={()=>{setHref('');setAnonymous(true)}}/> 匿名收益率</label>
      </div>
      <p className="my-3 text-muted-foreground">{anonymous?'仅含收益率、回撤、盈亏天数与风险标记。':'包含资金、权益、币种及逐笔盈亏。'}持有链接或文件的人均可查看。</p>
      {!anonymous&&share.missing&&<p role="alert">战役明细暂不可用，请重新打开日历加载。</p>}
      {!anonymous&&href.length>8000&&<p className="text-xs mb-2">链接较长，聊天软件可能截断，建议分享 HTML 文件。</p>}
      <label>当前组全部 {share.count} 个月 · 打开时显示 {share.ym}
        <input readOnly ref={link} onFocus={e=>e.target.select()} className="my-2 w-full rounded-md border bg-muted p-2" value={href}/>
      </label>
      <div className="flex items-center gap-3"><button disabled={!href} onClick={copy} className="flex-1 rounded-md bg-[#08745e] p-2 text-white">复制全部月份链接</button>
        {href&&<a href={href} target="_blank" rel="noopener noreferrer" className="px-3 underline">预览</a>}</div>
      <button onClick={download} className="mt-4 w-full rounded-md border p-2">下载当前组全部月份 · HTML</button>
      <p role="status" className="mt-2 text-center text-xs">{message}</p>
    </section>
  </div>
}
