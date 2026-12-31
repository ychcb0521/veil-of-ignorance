import {useEffect,useState} from 'react';
import {calendarGroups} from '@/lib/fish/pinnedReplay';
import type {DiskRound} from '@/lib/fish/localMonitorFiles';
import template from './replayCalendar.html?raw';

export function ReplayCalendar({round}:{round:DiskRound}) {
  const [doc,setDoc]=useState('');
  const [error,setError]=useState(false);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    setError(false);
    setDoc('');
    calendarGroups(round,c.signal).then(groups=>{
      if(c.signal.aborted) return;
      // Keep account data inside the sandbox and prevent closing the script tag.
      const json=JSON.stringify(groups).replace(/</g,'\\u003c');
      setDoc(template.replace('__GROUPS__',()=>json));
    }).catch(()=>{if(!c.signal.aborted)setError(true)});
    return ()=>c.abort();
  },[round,attempt]);
  if(error)return <button type="button" onClick={()=>retry(attempt+1)}>日历读取失败，点击重试</button>;
  if(!doc)return <p role="status">正在读取逐日权益…</p>;
  return <iframe title="每日盈亏日历" sandbox="allow-scripts allow-downloads"
    className="mt-2 block h-[85vh] min-h-[650px] w-full rounded-lg border" srcDoc={doc}/>;
}
