import { useEffect, useRef, useState } from 'react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { DEFAULT_LIVE_SEAT_LIMIT, type LiveSeatStatus } from '@/lib/fish/liveSeatLimit';

export function LiveSeatSettings({follow,disabled}:{follow?:ReturnType<typeof useUsdtFollow>;disabled:boolean}){
  const server=follow?.connected?follow.liveSeatLimit:undefined;
  const [receipt,setReceipt]=useState<LiveSeatStatus>();
  const [draft,setDraft]=useState(''), [busy,setBusy]=useState(false), [message,setMessage]=useState('');
  const mounted=useRef(0), editing=useRef(false);
  const latest=server && receipt && receipt.revision>=server.revision?receipt:server;
  const owner=follow?.owner, read=follow?.readSeatLimit, supported=!!server;
  useEffect(()=>{
    const generation=++mounted.current;
    setReceipt(undefined);setMessage('');editing.current=false;setBusy(false);
    if(!supported || !read)return;
    const controller=new AbortController();
    let running=false;
    async function refresh(){
      if(running || editing.current || controller.signal.aborted)return;
      running=true;
      try{
        const result=await read!(controller.signal);
        if(generation===mounted.current && !editing.current && !controller.signal.aborted)
          setReceipt(previous=>previous && previous.revision>result.liveSeatLimit.revision?previous:result.liveSeatLimit);
      }catch{if(!controller.signal.aborted)setReceipt(previous=>previous?{...previous,used:null}:undefined);}
      finally{running=false;}
    }
    void refresh();
    const timer=setInterval(()=>void refresh(),8000);
    return ()=>{controller.abort();clearInterval(timer);mounted.current++;};
  },[owner,read,supported]);
  useEffect(()=>{setDraft(String(latest?.limit??DEFAULT_LIVE_SEAT_LIMIT));},[latest?.limit,owner]);
  async function save(remove:boolean){
    if(!follow?.connected || !latest || disabled || editing.current)return;
    const limit=remove?null:Number(draft);
    if(!remove && (!/^[1-9]\d*$/.test(draft) || !Number.isSafeInteger(limit))){setMessage('请输入正整数上限');return;}
    editing.current=true;setBusy(true);setMessage('等待执行器确认');
    const generation=mounted.current;
    try{
      const reply=await follow.configureSeatLimit(latest.revision,limit,
        typeof AbortSignal.timeout==='function'?AbortSignal.timeout(20_000):new AbortController().signal);
      if(mounted.current===generation){setReceipt(reply.liveSeatLimit);setMessage('执行器已确认');}
    }catch(e){if(mounted.current===generation)setMessage(e instanceof Error?e.message:'执行器尚未确认设置');}
    finally{if(mounted.current===generation){editing.current=false;setBusy(false);}}
  }
  return <section aria-label="实盘自动开仓名额" className="space-y-2 rounded border p-2">
    <h5 className="font-medium">实盘自动开仓名额</h5>
    {follow?.connected && follow.handoff?.authorized!==false && follow.instantSeatLimit===6 &&
      <p className="text-xs text-muted-foreground">{follow.mirrorSeatRelease===1
        ? '镜像减仓首笔成交后不占名额，余仓继续监测。挂单和普通减仓不释放名额。'
        : '当前执行器仍将镜像后的余仓计入名额。'}</p>}
    {!latest?<p>{follow?.connected && follow.handoff?.authorized!==false && follow.instantSeatLimit===6?'当前执行器固定上限 6，已用名额待核对':'等待执行器报告名额设置'}</p>:<>
      <p>{latest.limit===null?'名额限制已解除 · 已用 '+(latest.used??'待核对'):'已用 '+(latest.used??'待核对')+' / 上限 '+latest.limit}</p>
      <label>名额上限 <input className="h-7 w-20 rounded border bg-background px-2" inputMode="numeric" value={draft} onChange={e=>setDraft(e.target.value)}/></label>
      <button type="button" className="rounded border px-2 py-1" disabled={disabled || busy} onClick={()=>void save(false)}>
        {latest.limit===null?'设置并启用上限':'保存上限'}</button>
      {latest.limit!==null && <button type="button" className="rounded border px-2 py-1" disabled={disabled || busy} onClick={()=>void save(true)}>解除名额限制</button>}
      {message && <p role="status">{message}</p>}
    </>}
  </section>;
}
