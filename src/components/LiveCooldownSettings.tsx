import { useEffect, useState } from 'react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { cooldownActive, type CooldownStatus } from '@/lib/fish/instantCooldown';
import { formatUTC8 } from '@/lib/timeFormat';

type Follow = ReturnType<typeof useUsdtFollow>;

export function LiveCooldownSettings({follow,disabled}:{follow?:Follow;disabled:boolean}) {
  const [expanded,setExpanded]=useState(false);
  const [now,setNow]=useState(Date.now);
  const [receipt,setReceipt]=useState<CooldownStatus>();
  const [pending,setPending]=useState(''), [message,setMessage]=useState('');
  const server=follow?.connected?follow.cooldown:undefined;
  const state=server && receipt && receipt.revision>server.revision ? receipt : server;
  useEffect(()=>{setReceipt(undefined);setMessage('');},[follow?.owner]);
  useEffect(()=>{
    if(!state?.periods.length)return;
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[state?.periods.length]);
  const periods=[...(state?.periods??[])].sort((a,b)=>b.closedAt-a.closedAt);
  const active=new Set(periods.filter(p=>cooldownActive(p,now)).map(p=>p.symbol));
  async function release(symbol:string,id:string){
    if(!follow?.connected || pending || disabled)return;
    setPending(id);setMessage('');
    try{
      const reply=await follow.releaseCooldown(symbol,id,typeof AbortSignal.timeout==='function'?AbortSignal.timeout(20_000):new AbortController().signal);
      setReceipt(reply.cooldown);setNow(Date.now());setMessage(symbol+' 冷静期已解除');
    }catch(error){setMessage(error instanceof Error?error.message:'执行器尚未确认解除');}
    finally{setPending('');}
  }
  return <section aria-label="冷静期" className="space-y-2 rounded border p-2">
    <button type="button" className="font-medium" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      冷静期{state?' · '+active.size+' 个合约生效':' · 执行器未报告'}
    </button>
    {expanded && <>
      <p>实盘清仓后的 30 分钟内，该合约新捕获的信号跳过自动首仓。</p>
      {state && !periods.length && <p>暂无清仓记录</p>}
      {periods.map(p=>{
        const seconds=Math.max(0,Math.ceil((p.expiresAt-now)/1000));
        const live=cooldownActive(p,now);
        return <article key={p.id} className="space-y-1 border-t pt-2">
          <strong>{p.symbol}</strong> · {p.reason}
          <p>实际平仓 {formatUTC8(p.closedAt)} · 到期 {formatUTC8(p.expiresAt)}</p>
          <p>{p.releasedAt?'已解除 '+formatUTC8(p.releasedAt):live?'剩余 '+Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':'已到期'}</p>
          <details><summary>平仓订单 {p.orderId}</summary>{p.fills.map(f=><p key={f.id}>成交 {f.id} · {formatUTC8(f.at)} · {f.quantity} @ {f.price}</p>)}</details>
          <details><summary>被拦捕获 {p.captures.length} 条</summary>{p.captures.map(c=><p key={c.id}>冷静期跳过 · {formatUTC8(c.capturedAt)} · {c.id} · {c.campaign}</p>)}</details>
          {live && periods.find(other=>other.symbol===p.symbol && cooldownActive(other,now))===p &&
            <button type="button" className="rounded border px-2 py-1" disabled={disabled || !!pending || !follow?.connected} onClick={()=>void release(p.symbol,p.id)}>
              {pending===p.id?'等待执行器确认':'解除 '+p.symbol+' 冷静期'}
            </button>}
        </article>;
      })}
      {message && <p role="status">{message}</p>}
    </>}
  </section>;
}
