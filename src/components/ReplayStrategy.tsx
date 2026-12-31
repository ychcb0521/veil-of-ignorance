import * as Dialog from '@radix-ui/react-dialog';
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
  return <details className="mt-3"><summary className="cursor-pointer text-primary">展开全部参数与公式</summary>
    <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-muted p-3 text-xs">{JSON.stringify(value,null,2)}</pre></details>;
}
function Rules({data:d}:{data:Snapshot}){
  const c=d.captureSnapshot;
  const role=c.roles[0];
  const razor=c.razors.plans.find(p=>p.id===role.razorId);
  return <div className="space-y-4 text-sm leading-6">
    <section className="rounded-lg border bg-primary/5 p-5">
      <h3 className="mb-2 font-bold">回放执行规则 · Return373B</h3>
      <p>{d.accountRule}</p>
      <p>头仓初始风险占权益 2.7%，按历史资金费结算，不借用浮盈。保留 48–72 小时间隔否决，关闭 240 小时重置。</p>
      <p>滚动 60 秒回撤 &gt; 14%。5 分钟记忆阈值为亏损时 &lt; −1、盈利时 &lt; −10。</p>
      <p>以下为冻结模板，重叠参数以本次回放执行规则为准。</p>
      <Original value={d.replayRules}/>
    </section>
    <section className="rounded-lg border p-5">
      <h3 className="mb-2 text-base font-bold">捕捞 · {role.name}</h3>
      <p>币安 · 排除美股及重复标的 · 5 分钟 · 两张卡同时满足</p>
      <p>自制两因素 ADX 原值 &gt; 34，带方向的两因素 ADX 原值过去 12 小时净累积百分位 ≥ 95。</p>
      <p>扫描回看 2 分钟，同币滚动去重 1 小时。全平重置卡片起点和去重，从全平后的下一根开始重捕。</p>
      <h4 className="mt-4 font-semibold">角色证据 · 全部满足 · {Math.round(role.windowHours*60)} 分钟窗口</h4>
      {role.evidence.cards.filter(x=>x.enabled).map(({pref:p,frozen},i)=>
        <p key={i}>{frozen.definition.name} {p.time?.strength?.metric?.replace('TWO_ADX_RETURN','自制 ADX').replace('DIRECTIONAL_TWO_ADX','带方向的两因素 ADX')} {p.time?.strength?.hours && p.time.strength.hours+' 小时'} {p.statistic} {p.direction} {p.threshold}</p>)}
      <h4 className="mt-4 font-semibold">奥卡姆剃刀 · {razor?.name} · 启用的否决条件</h4>
      <dl className="grid gap-x-8 md:grid-cols-2">{razor?.gates.filter(g=>g.enabled).map((g,i)=>
        <div key={i} className="flex justify-between gap-3 border-b py-2"><dt>{gateLabels[g.kind as keyof typeof gateLabels]??g.kind} {g.window && g.window+' 小时'}</dt><dd className="font-mono">{threshold(g)}</dd></div>)}</dl>
      <Original value={c}/>
    </section>
    <section className="rounded-lg border p-5">
      <h3 className="mb-3 text-base font-bold">持仓 · {d.baseSnapshot.name}</h3>
      <FishQualityMonitorSettingsView plan={d.plan} savedOnly showSize={false}/>
      <Original value={{template:d.baseSnapshot,plan:d.plan}}/>
    </section>
  </div>;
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
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger className="rounded-md border border-primary bg-background px-4 py-2 text-sm font-medium text-primary">策略组合（捕捞+持仓）</Dialog.Trigger>
    <Dialog.Portal><Dialog.Content className="fixed inset-0 z-[99999] flex flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-3 bg-[#122e3a] px-5 py-3 text-white">
        <Dialog.Title className="font-semibold">策略组合（捕捞+持仓）</Dialog.Title>
        <Dialog.Close className="shrink-0 text-sm">返回监测库</Dialog.Close>
      </header>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain"><div className="mx-auto max-w-6xl p-4">
        <Dialog.Description className="mb-4 font-semibold">{round.title} · 只读</Dialog.Description>
        {error?'未能读取完整策略，请关闭后重试。':data?<Rules data={data}/>:'正在校验回放文件并读取策略…'}
      </div></div>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}
