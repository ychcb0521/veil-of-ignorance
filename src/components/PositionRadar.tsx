import {useEffect,useState} from 'react';
import {FishScanner} from '@/lib/fishScanner';
import {readFishAccountSettings} from '@/lib/fish/accountSettings';
import {withRadarTimeout} from '@/lib/fish/radarCache';
import {mean,radarHistory,tick} from '@/lib/fish/positionRadar';

type Frames=Awaited<ReturnType<typeof radarHistory>>;
const labels=['趋势指标','辅助指标','剃刀指标'];
const colors=['#10b981','#479afa','#e5a02d'];
const time=(t:number)=>new Date(t+28800000).toISOString().slice(5,16).replace('T',' ');
const fmt=(x?:number)=>x==null?'—':x.toFixed(1);
function xy(i:number,r:number){
  const angle=i*Math.PI*2/3;
  return [180+Math.sin(angle)*r,148-Math.cos(angle)*r];
}
const polygon=(v:number[])=>v.map((r,i)=>xy(i,r).join(',')).join(' ');
const button='rounded border px-2 py-1 hover:bg-muted disabled:opacity-40';

export default function PositionRadar({symbol,opened,caught,frozen,origin}:{
  symbol:string;opened?:number;caught?:number;frozen?:string;origin:string;
}){
  const [frames,set]=useState<Frames>([]);
  const [issue,warn]=useState('');
  const [retry,reload]=useState(0);
  const [axis,select]=useState(0);
  const [cursor,seek]=useState(48);
  const [playing,play]=useState(false);
  const [speed,rate]=useState(1);
  const [compare,change]=useState('hour');
  useEffect(()=>{
    let active:AbortController;
    let disposed=false;
    let timer:number;
    set([]);warn('');
    async function run(){
      const abort=active=new AbortController();
      try{
        const profile=frozen?JSON.parse(frozen):readFishAccountSettings();
        if(!profile)throw Error('未找到关联捕捞方案或当前捕捞设置');
        const end=Math.floor((Date.now()-5000)/tick)*tick;
        const data=await withRadarTimeout(abort,()=>radarHistory(profile,symbol,end,new FishScanner().strengthChartLoader(),abort.signal,
          (partial,status)=>{if(!abort.signal.aborted&&!disposed){set(partial);warn(status);}}));
        if(!abort.signal.aborted){set(data);warn('');}
      }catch(e){if(!disposed)warn(e instanceof Error?e.message:String(e));}
      if(!disposed)timer=window.setTimeout(run,tick-((Date.now()-5000)%tick));
    }
    void run();
    return ()=>{disposed=true;active.abort();clearTimeout(timer);};
  },[symbol,frozen,retry]);
  useEffect(()=>{
    if(!playing)return;
    if(cursor===48){play(false);return;}
    const id=setTimeout(()=>seek(cursor+1),800/speed);
    return ()=>clearTimeout(id);
  },[playing,cursor,speed]);
  const f=frames[cursor];
  const display=f?.groups.map((items,i)=>f.axes[i]??mean(items.flatMap(x=>x.score==null?[]:[x.score])));
  const find=(at?:number)=>frames.find(d=>at!=null&&at>=d.at&&at<d.at+tick);
  const base=compare==='hour'?frames[cursor-12]:compare==='open'?find(opened):compare==='caught'?find(caught):undefined;
  const jump=(n:number)=>{play(false);seek(n);};
  return <section aria-label={symbol+' 趋势评分'} className="sticky left-0 my-2 w-[min(92vw,760px)] max-w-full space-y-3 rounded-xl border bg-background p-3 text-xs tabular-nums text-foreground">
    <div className="flex flex-wrap items-center gap-2">
      <b>{symbol} · 趋势雷达</b><span className="text-muted-foreground">{frozen?origin:'当前捕捞设置 · 仅供对照'}</span>
      <button type="button" className={button+' ml-auto'} onClick={()=>reload(n=>n+1)}>重新读取</button>
    </div>
    {issue&&<p role="status" className="text-amber-600">{issue}</p>}
    {!f&&!issue&&<p role="status">正在读取已收盘行情…</p>}
    {f&&<>
      <div className="flex flex-wrap items-center gap-2">
        <span>趋势总分</span><strong className="text-2xl">{fmt(f.total)}</strong>/ 100
        {base?.total!=null&&f.total!=null&&<span>{f.total>=base.total?'+':''}{fmt(f.total-base.total)}</span>}
        <span className="ml-auto">{time(f.at)} 北京 · 收盘 {f.price??'—'}</span>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="mx-auto w-80 max-w-full">
          <svg viewBox="0 0 360 248" className="w-full">
            {[20,40,60,80,100].map(r=><polygon key={r} points={polygon([r,r,r])} stroke={r===80?'#e5a02d':'currentColor'} strokeOpacity={r===80?1:.18} strokeDasharray={r===80?'4 3':undefined} fill="none"/>)}
            {base?.total!=null&&<polygon points={polygon(base.axes as number[])} fill="none" stroke="currentColor" strokeOpacity=".6" strokeDasharray="3 3"/>}
            {f.total==null&&display.every(Number.isFinite)&&<polygon points={polygon(display as number[])} fill="none" stroke="#10b981" strokeDasharray="5 4" strokeWidth="2"/>}
            {f.total!=null&&<polygon points={polygon(f.axes as number[])} fill="#10b981" fillOpacity=".17" stroke="#10b981" strokeWidth="2"/>}
            {labels.map((name,i)=>{
              const [x,y]=xy(i,100),r=display[i],[cx,cy]=xy(i,r??0);
              return <g key={name} fill={colors[i]} className="cursor-pointer" onClick={()=>select(i)}>
                <line x1="180" y1="148" x2={x} y2={y} stroke={colors[i]} strokeOpacity=".45"/>
                {r!=null&&<circle cx={cx} cy={cy} r="5"/>}
                <text textAnchor="middle" x={x} y={i?225:25} fontSize="14" fontWeight="600">{name} {f.axes[i]==null&&r!=null?'≈':''}{fmt(r)}</text>
              </g>;
            })}
          </svg>
          <div className="flex items-center justify-center gap-3">
            <span className="text-amber-500">┄ 80 分</span>
            <select aria-label="对照时点" className="rounded border bg-background p-1" value={compare} onChange={e=>change(e.target.value)}>
              <option value="hour">对照一小时前</option><option value="caught" disabled={!find(caught)}>对照捕捞</option>
              <option value="open" disabled={!find(opened)}>对照开仓</option><option value="none">无对照</option>
            </select>
          </div>
          {compare!=='none'&&base?.total==null&&<p className="mt-1 text-center text-muted-foreground">对照时点超出窗口或数据不全</p>}
        </div>
        <div className="min-w-0 flex-1 basis-72">
          {labels.map((name,i)=><button key={name} type="button" aria-pressed={axis===i} onClick={()=>select(i)}
            className={'mb-1 flex w-full items-center gap-2 rounded border px-2 py-1.5 '+(axis===i?'bg-muted':'')}>
            <span style={{color:colors[i]}}>●</span>{name}
            <span className="text-muted-foreground">{f.groups[i].filter(x=>x.pass).length}/{f.groups[i].length} 达标</span>
            <b className="ml-auto">{f.axes[i]==null&&display[i]!=null?'≈':''}{fmt(display[i])}</b>
          </button>)}
          <div className="max-h-52 overflow-auto">
            {!f.groups[axis].length&&<p>该组未启用</p>}
            {f.groups[axis].map((x,i)=><div key={i} className="space-y-1 border-b py-2">
              <div className="break-words">{x.name}</div>
              <div className="flex flex-wrap gap-2 text-muted-foreground">
                <span>{x.issue??(typeof x.value==='number'?Number(x.value.toPrecision(7)):x.value)}</span>
                <span>条件 {x.limit??'—'}</span>
                <b className={'ml-auto '+(x.pass===false?'text-destructive':'')}>{x.pass===false?'未达标 ':''}{fmt(x.score)}</b>
              </div>
            </div>)}
          </div>
        </div>
      </div>
      {f.total==null&&<p className="text-amber-600">虚线及 ≈ 仅按已有读数预览，缺项不计总分。</p>}
      <svg viewBox="0 0 480 54" className="w-full" aria-label="近四小时总分">
        <path d="M0 12H480" stroke="#e5a02d" strokeDasharray="3 3"/>
        {frames.map((d,i)=>{const prev=frames[i-1]?.total;return d.total!=null&&prev!=null?<line key={i} x1={10*i-10} y1={52-prev/2} x2={10*i} y2={52-d.total/2} stroke="#10b981" strokeWidth="2"/>:null;})}
        <path d={'M'+cursor*10+' 0v54'} stroke="currentColor"/>
      </svg>
      <input aria-label="雷达时间" className="w-full" type="range" min="0" max="48" value={cursor} onChange={e=>jump(+e.target.value)}/>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} onClick={()=>{if(cursor===48)seek(0);play(!playing);}}>{playing?'暂停':cursor===48?'回放':'播放'}</button>
        <select aria-label="回放速度" className="rounded border bg-background p-1" value={speed} onChange={e=>rate(+e.target.value)}>{[1,2,4].map(n=><option key={n} value={n}>{n}×</option>)}</select>
        <button type="button" className={button} onClick={()=>jump(48)}>最新</button>
        <span className="ml-auto">近 4 小时 · 每 5 分钟更新</span>
      </div>
      <p className="text-muted-foreground">三组等权，组内等权。阈值为 80 分，严格不等号在边界仍未达标。剃刀按安全方向评分，仅统计启用的门槛，不含独立排除规则。评分只供观察，不触发交易。</p>
    </>}
  </section>;
}
