import {useEffect,useState} from 'react';
import {pinnedCalendar,type ReplayDay} from '@/lib/fish/pinnedReplay';
import type {DiskRound} from '@/lib/fish/localMonitorFiles';

const money=(n:number)=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const signed=(n:number)=>(n>0?'+':'')+money(n);
const tone=(n:number)=>n>0?'text-emerald-700 dark:text-emerald-400':n<0?'text-red-600 dark:text-red-400':'text-muted-foreground';
export function ReplayCalendar({round}:{round:DiskRound}){
 const [days,setDays]=useState<ReplayDay[]>([]);
 const [error,setError]=useState(false);
 const [attempt,retry]=useState(0);
 const [date,select]=useState('');
 useEffect(()=>{
  const c=new AbortController();
  setError(false);
  pinnedCalendar(round,c.signal).then(rows=>{
   if(c.signal.aborted)return;
   setDays(rows);select(rows[0].date);
  }).catch(()=>{if(!c.signal.aborted)setError(true)});
  return ()=>c.abort();
 },[round,attempt]);
 if(error)return <button type="button" onClick={()=>retry(attempt+1)}>日历读取失败，点击重试</button>;
 if(!days.length)return <p role="status">正在读取逐日权益…</p>;
 const months=Array.from(new Set(days.map(d=>d.date.slice(0,7))));
 const month=date.slice(0,7),i=months.indexOf(month);
 const rows=days.filter(d=>d.date.startsWith(month)),day=rows.find(d=>d.date===date)!;
 const pnl=rows.at(-1)!.end-rows[0].start;
 const offset=(new Date(month+'-01T00:00:00Z').getUTCDay()+6)%7;
 const go=(m:string)=>select(m+'-01');
 const btn='rounded border bg-background px-2 py-1 disabled:opacity-40';
 return <div className="rounded-lg border bg-background p-3 text-sm tabular-nums">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <div className="flex gap-1">
    <button type="button" className={btn} disabled={!i} onClick={()=>go(months[i-1])}>上月</button>
    <select aria-label="盈亏月份" className={btn} value={month} onChange={e=>go(e.target.value)}>{months.map(m=><option key={m}>{m}</option>)}</select>
    <button type="button" className={btn} disabled={i===months.length-1} onClick={()=>go(months[i+1])}>下月</button>
   </div>
   <span>月盈亏 <b className={tone(pnl)}>{signed(pnl)} U</b>　{rows.filter(d=>d.end>d.start).length} 盈 / {rows.filter(d=>d.end<d.start).length} 亏</span>
  </div>
  <p className="my-2 text-xs text-muted-foreground">北京时间 · 日末权益减日初权益，含浮盈亏、手续费及资金费。点击日期查看明细。{!rows.at(-1)!.full&&'本月截至 12 月 26 日 00:30。'}</p>
  <div className="overflow-x-auto"><div className="grid min-w-[770px] grid-cols-7 gap-1 text-xs">
   {Array.from('一二三四五六日',w=><span className="text-center text-muted-foreground" key={w}>周{w}</span>)}
   {rows.map((d,j)=><button type="button" key={d.date} aria-pressed={date===d.date} onClick={()=>select(d.date)}
    style={j===0?{gridColumnStart:offset+1}:undefined}
    className={'rounded-md border p-2 text-left '+(date===d.date?'border-primary ring-1 ring-inset ring-primary ':'')+(d.end>d.start?'bg-emerald-500/10':d.end<d.start?'bg-red-500/10':'bg-muted/40')}>
    {Number(d.date.slice(-2))}{!d.full&&' · 截至00:30'}
    <strong className={'mt-1 block '+tone(d.end-d.start)}>{signed(d.end-d.start)}</strong>
    <span className={tone(d.end-d.start)}>{signed((d.end/d.start-1)*100)}%</span>
   </button>)}
  </div></div>
  <div aria-live="polite" className="mt-3 flex flex-wrap gap-x-5 gap-y-1 rounded bg-muted/50 p-2 text-xs">
   <b>{date}{!day.full&&' 截至00:30'}</b><span>权益 {money(day.start)} → {money(day.end)} U</span>
   <span>开仓 {day.open} · 加仓 {day.add} · 平仓 {day.close} · 末持仓 {day.held}</span>
   <span>最低可用 {money(day.free)} U</span><span>相对历史高点最大回撤 {money(day.dd)}%</span>
  </div>
 </div>
}
