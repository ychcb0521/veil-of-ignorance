import * as Dialog from '@radix-ui/react-dialog';
import {ArrowLeft,LockKeyhole,ChevronDown} from 'lucide-react';
import './ReplayStrategy.css';
import {useEffect,useState} from 'react';
import {pinnedFile} from '@/lib/fish/pinnedReplay';
import {readDiskSettings,type DiskRound} from '@/lib/fish/localMonitorFiles';
import {gateLabels} from '@/lib/fish/razorLimits';
import type {QualityMonitorSetting} from '@/lib/fish/qualityMonitorLibrary';
import {FishQualityMonitorSettingsView} from './FishQualityMonitorSettingsView';

type Gate={kind:string;enabled:boolean;window?:number;bases?:string[];limit?:{mode:string;lower:number;upper?:number};upperExclusive?:number;lowerExclusive?:number};
type Snapshot=QualityMonitorSetting & {
  captureSnapshot:{roles:{name:string;razorId:string;windowHours:number;evidence:{cards:{enabled:boolean;frozen:{definition:{name:string}};pref:{statistic:string;direction:string;threshold:string;time?:{strength?:{hours:string;metric:string}}}}[]}}[];
    razors:{plans:{id:string;name:string;gates:Gate[]}[]}};
  baseSnapshot:{name:string};
  replayRules:Record<string,unknown>;
  accountRule:string;
};
function threshold(g:Gate){
  if(g.bases)return g.bases.join('、');
  if(g.upperExclusive!=null)return '< '+g.upperExclusive;
  if(g.lowerExclusive!=null)return '> '+g.lowerExclusive;
  const l=g.limit;
  return l?[l.mode,l.lower,l.upper].join(' '):'';
}
function Original({value}:{value:unknown}){
  const [expanded,setExpanded]=useState(false);
  return <details className="rs-source" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>全部参数与公式 <ChevronDown size={16}/></summary>
    {expanded&&<pre>{JSON.stringify(value,null,2)}</pre>}
  </details>;
}
function Rules({data:d}:{data:Snapshot}){
  const c=d.captureSnapshot;
  const role=c.roles[0];
  const razor=c.razors.plans.find(p=>p.id===role.razorId);
  return <>
    <section className="rs-panel">
      <h3><span>01</span>回放执行规则 <small>Return373B</small></h3>
      <dl className="rs-rows">
        <div><dt>账户</dt><dd>{d.accountRule}</dd></div>
        <div><dt>资金管理</dt><dd>头仓初始风险占权益 2.7%，按历史资金费结算，不借用浮盈。</dd></div>
        <div><dt>开仓间隔</dt><dd>保留 48–72 小时间隔否决，关闭 240 小时重置。</dd></div>
        <div><dt>急跌保护</dt><dd>滚动 60 秒回撤 &gt; 14%</dd></div>
        <div><dt>5 分钟记忆</dt><dd>亏损时 &lt; −1，盈利时 &lt; −10</dd></div>
      </dl>
      <p className="rs-note">以下为冻结模板，重叠参数以本次回放执行规则为准。</p>
      <Original value={d.replayRules}/>
    </section>
    <section className="rs-panel">
      <h3><span>02</span>捕捞 <small>{role.name}</small></h3>
      <dl className="rs-rows">
        <div><dt>范围</dt><dd>币安 · 排除美股及重复标的 · 5 分钟 · 两张卡同时满足</dd></div>
        <div><dt>触发条件</dt><dd>自制两因素 ADX 原值 &gt; 34，带方向的两因素 ADX 原值过去 12 小时净累积百分位 ≥ 95。</dd></div>
        <div><dt>扫描</dt><dd>回看 2 分钟，同币滚动去重 1 小时。全平重置卡片起点和去重，从全平后的下一根开始重捕。</dd></div>
      </dl>
      <h4>角色证据 · 全部满足 · {Math.round(role.windowHours*60)} 分钟窗口</h4>
      <dl className="rs-grid">{role.evidence.cards.filter(x=>x.enabled).map(({pref:p,frozen},i)=>
        <div key={i}><dt>{frozen.definition.name} {p.time?.strength?.metric?.replace('TWO_ADX_RETURN','自制 ADX').replace('DIRECTIONAL_TWO_ADX','带方向的两因素 ADX')} {p.time?.strength?.hours && p.time.strength.hours+' 小时'} <span>{p.statistic}</span></dt><dd>{p.direction} {p.threshold}</dd></div>)}</dl>
      <h4>奥卡姆剃刀 · {razor?.name} · 启用的否决条件</h4>
      <dl className="rs-grid rs-gates">{razor?.gates.filter(g=>g.enabled).map((g,i)=>
        <div key={i}><dt>{gateLabels[g.kind as keyof typeof gateLabels]??g.kind} {g.window && g.window+' 小时'}</dt><dd>{threshold(g)}</dd></div>)}</dl>
      <Original value={c}/>
    </section>
    <section className="rs-panel">
      <h3><span>03</span>持仓 <small>{d.baseSnapshot.name}</small></h3>
      <div className="rs-plan"><FishQualityMonitorSettingsView plan={d.plan} savedOnly showSize={false}/></div>
      <Original value={{template:d.baseSnapshot,plan:d.plan}}/>
    </section>
  </>;
}
export function ReplayStrategy({round,file}:{round:DiskRound;file?:File}){
  const [open,setOpen]=useState(false);
  const [data,setData]=useState<Snapshot>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setError(false);
    setData(undefined);
    (async()=>{
      const archive=file??await pinnedFile(round,controller.signal);
      const [entry]=await readDiskSettings(archive,round) as Snapshot[];
      if(!entry?.captureSnapshot?.roles?.[0]?.evidence || !entry.baseSnapshot || !entry.replayRules || !entry.plan)throw Error();
      if(!controller.signal.aborted)setData(entry);
    })().catch(()=>{if(!controller.signal.aborted)setError(true)});
    return ()=>controller.abort();
  },[open,round,file]);
  const [name,...meta]=round.title.split(/[｜|]/);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger className="rounded-md border border-primary bg-background px-4 py-2 text-sm font-medium text-primary">策略组合（捕捞+持仓）</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[99998] bg-background"/>
      <Dialog.Content className="replay-strategy fixed inset-0 z-[99999] flex flex-col bg-background text-foreground">
        <header>
          <Dialog.Close><ArrowLeft size={16}/>返回监测库</Dialog.Close>
          <Dialog.Title>策略组合</Dialog.Title>
          <span><LockKeyhole size={14}/>只读</span>
        </header>
        <div className="rs-scroll" role="region" aria-label="策略详情" tabIndex={0}>
          <div className="rs-body">
            <Dialog.Description asChild>
              <div className="rs-intro"><strong>{name}</strong>{meta.map((part,i)=><span key={i}>{part}</span>)}</div>
            </Dialog.Description>
            {error?'未能读取完整策略，请关闭后重试。':data?<Rules data={data}/>:'正在校验回放文件并读取策略…'}
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
