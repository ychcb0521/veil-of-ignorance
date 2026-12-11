import {useEffect,useRef,useState} from 'react';
import type {useUsdtFollow} from '@/hooks/useUsdtFollow';
import {formatUTC8} from '@/lib/timeFormat';
export function LiveLossPauseSettings({follow,disabled}:{follow?:ReturnType<typeof useUsdtFollow>;disabled:boolean}){
  const server=follow?.lossPause;
  const [receipt,setReceipt]=useState<typeof server>();
  const latest=receipt && server && receipt.revision>server.revision?receipt:server;
  const [draft,setDraft]=useState(String(latest?.threshold??3)),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const lock=useRef(false);
  useEffect(()=>{setDraft(String(latest?.threshold??3));},[latest?.threshold,follow?.owner]);
  useEffect(()=>{setReceipt(undefined);setMessage('');},[follow?.owner]);
  async function edit(reset:boolean){
    if(lock.current || !follow?.connected || !latest || disabled)return;
    lock.current=true;setBusy(true);setMessage('正在等待实盘执行器确认…');
    try{
      if(!reset && (!/^\d+$/.test(draft) || !Number.isSafeInteger(Number(draft)) || Number(draft)<1))throw Error('连续亏损次数必须为正整数');
      const {lossPause}=await follow.configureLossPause(reset?{revision:latest.revision,reset:true}:{revision:latest.revision,threshold:Number(draft)},AbortSignal.timeout(20000));
      setReceipt(lossPause);setMessage(reset?'本项暂停已解除，计数已清零。':'暂停阈值已保存。');
    }catch(e){setMessage(e instanceof Error?'操作未确认。'+e.message:'执行器回执待核对');}
    finally{lock.current=false;setBusy(false);}
  }
  return <section aria-label="连续亏损暂停" className="space-y-2 rounded border p-2">
    <h5 className="font-medium">连续亏损暂停自动首仓</h5>
    {!latest?<p>当前执行器未报告此规则生效。</p>:<>
      <p>{latest.locked?'已暂停自动首仓':'监测中'} · 当前连亏 {latest.count} 场 · 阈值 {latest.threshold} 场 · 生效于 {formatUTC8(latest.enabledAt)}</p>
      {latest.pending>0 && <p>有 {latest.pending} 场结算证据待核对。</p>}
      {latest.correction && <p>{formatUTC8(latest.correction.at)} · {latest.correction.reason}</p>}
      {latest.issue && <p>{latest.issue}</p>}
      {latest.locked && <ul aria-label="触发暂停的战役">{latest.trigger.map(e=><li key={e.id}>{e.symbol} · {formatUTC8(e.closed)} · {e.net} USDT · {e.id}</li>)}</ul>}
      <label>连续亏损次数 <input aria-label="连续亏损次数" type="number" min={1} step={1} value={draft} onChange={e=>setDraft(e.target.value)} disabled={busy||disabled} className="w-16 rounded border px-1"/></label>{' '}
      <button type="button" disabled={!follow?.connected||busy||disabled||draft===String(latest.threshold)} onClick={()=>void edit(false)}>保存暂停阈值</button>{' '}
      <button type="button" disabled={!latest.locked||!follow?.connected||busy||disabled} onClick={()=>void edit(true)}>解除暂停并重新计数</button>
      <p className="text-muted-foreground">仅限本实盘账户。调整阈值保留计数和已有暂停。解除后仅接受新捕获，其他风控继续生效。</p>
      {message && <p role="status">{message}</p>}
    </>}
  </section>;
}
