import { useEffect, useRef, useState } from 'react';
import { fetchResearchKlines, fetchFundingHistory } from '@/lib/deepRsa/marketData';
import { formatUTC8 } from '@/lib/timeFormat';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { BACKGROUND_ALGORITHMS, BACKGROUND_METRICS, backgroundMetricValue, backgroundWarmBars,
  defaultBackgroundConfig, normalizeBackgroundConfig, type BackgroundConfig } from '@/lib/fish/backgroundRegistry';
import type { BackgroundResult } from '@/lib/fish/backgroundRisk';
import { BACKGROUND_STEP as step, type BackgroundReplay } from '@/lib/fish/backgroundSeries';
import { attachBackgroundFunding } from '@/lib/fish/backgroundFunding';
import { BackgroundConfigFields, ProfilePicker, backgroundInput, saveProfile } from './BackgroundConfigFields';
import { BackgroundRiskDetails } from './BackgroundRiskDetails';

const button = 'rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted disabled:opacity-50';
const dateField = (at:number) => formatUTC8(at).slice(0,16).replace(' ','T');
const message = (e:unknown) => e instanceof Error ? e.message : String(e);
const readDate = (value:string) => Date.parse(value+'+08:00');

type Report = {config:BackgroundConfig; results:BackgroundResult[]; method:string; skipped:string[]};

export function BackgroundInvestigation({expanded,initialIndicator}:{expanded?:boolean;initialIndicator?:string} = {}) {
  if (expanded) return <InvestigationForm key={getUserPrefix()} initialIndicator={initialIndicator}/>;
  return <details className="my-3 min-w-0 rounded-lg border border-border/70 bg-background p-3">
    <summary className="cursor-pointer text-sm font-medium">背景调查 <span className="ml-2 text-xs font-normal text-muted-foreground">5m · 独立回放与调查变量</span></summary>
    <InvestigationForm key={getUserPrefix()}/>
  </details>;
}
function InvestigationForm({initialIndicator}:{initialIndicator?:string}) {
  const [config,setConfig]=useState(defaultBackgroundConfig);
  const [method,setMethod]=useState('sec_eb_hybrid_inspector');
  const [name,setName]=useState('');
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [range,setRange]=useState(()=> {
    const end=Math.floor(Date.now()/step)*step;
    return {start:dateField(end-11*step),end:dateField(end)};
  });
  const [report,setReport]=useState<Report>();
  const [progress,setProgress]=useState('');
  const controller=useRef<AbortController>();
  useEffect(()=>()=>controller.current?.abort(),[]);
  const save=()=>{
    setError(''); setNotice('');
    try {saveProfile({name,config,method});setNotice('已保存本机调查副本。可在否决或位置的调查参数中载入。');}
    catch(e) {setError(message(e));}
  };
  const run=async()=>{
    if(controller.current)return;
    setNotice('');setError(''); setReport(undefined);
    const ctrl=new AbortController();
    controller.current=ctrl;
    const {signal}=ctrl;
    let worker:Worker|undefined;
    try {
      const frozen=normalizeBackgroundConfig(config);
      const {symbol,params,peers}=frozen;
      if(!symbol) throw Error('独立回放需要填写调查对象，如 BTCUSDT');
      const first=readDate(range.start), last=readDate(range.end);
      if(!Number.isFinite(first+last)||first>last||first%step||last%step||last>Date.now())
        throw Error('请选择已收盘的 5 分钟时刻，开始不得晚于结束。');
      const from=first-backgroundWarmBars(params)*step;
      const histories:BackgroundReplay['histories']={};
      const skipped:string[]=[];
      for (const target of [symbol,...peers.filter(peer=>peer!==symbol)]) {
        signal.throwIfAborted();
        setProgress('读取已收盘行情 · '+target);
        try {
          const bars=await fetchResearchKlines(target,from,last,undefined,signal,'5m');
          if(!bars.length) throw Error(target+' 没有 5 分钟行情');
          const funding=await fetchFundingHistory(target,from-86400000,last,undefined,signal).catch(()=>[]);
          histories[target]=attachBackgroundFunding(bars,funding);
        } catch(e) {
          signal.throwIfAborted();
          if(target===symbol)throw e;
          skipped.push(target);
        }
      }
      signal.throwIfAborted();
      setProgress('预热历史样本');
      worker=new Worker(new URL('../lib/fish/backgroundSeries.worker.ts', import.meta.url),{type:'module'});
      const results=await new Promise<BackgroundResult[]>((resolve,reject)=>{
        signal.addEventListener('abort',()=>reject(new DOMException('已取消','AbortError')),{once:true});
        worker!.onerror=event=>reject(Error(event.message || '调查计算线程启动失败'));
        worker!.onmessage=({data})=>{
          if(data.error)reject(Error(data.error));
          else if(data.results)resolve(data.results);
          else setProgress('回放 '+data.completed+' / '+data.total+' 根');
        };
        worker!.postMessage({config:frozen,first,last,histories} satisfies BackgroundReplay);
      });
      signal.throwIfAborted();
      setReport({config:frozen,method,results,skipped});
    } catch(e) {
      if(!signal.aborted)setError(message(e));
    } finally {
      worker?.terminate();
      if(controller.current===ctrl) { controller.current=undefined;setProgress(''); }
    }
  };
  return <div className="mt-3 min-w-0 space-y-3 text-xs">
    <fieldset className="min-w-0 space-y-3" disabled={!!progress}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 gap-1">调查方法
          <select className={backgroundInput+' max-w-full'} value={method} onChange={e=>setMethod(e.target.value)}>
            {BACKGROUND_ALGORITHMS.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <ProfilePicker onPick={item=>{setConfig(item.config);setMethod(item.method);setName(item.name+' 副本');setNotice('');setError('');}}/>
      </div>
      <BackgroundConfigFields expanded label="背景调查" method={method} config={config} onChange={setConfig}/>
      <div className="flex flex-wrap items-center gap-2">
        <input className={backgroundInput} aria-label="调查名称" placeholder="调查名称" value={name} onChange={e=>setName(e.target.value)}/>
        <button type="button" className={button} onClick={save}>保存调查副本</button>
        <span className="text-muted-foreground">保存到本机当前账号。条件载入后独立冻结，不随调查修改。</span>
      </div>
      <div className="flex flex-wrap items-end gap-2 border-t border-border/60 pt-3">
        {(['start','end'] as const).map(side=><label key={side} className="grid gap-1">
          {side==='start'?'首根收盘':'末根收盘'}（UTC+8）
          <input className={backgroundInput} type="datetime-local" step={300} value={range[side]} onChange={e=>setRange({...range,[side]:e.target.value})}/>
        </label>)}
        <button type="button" className="rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground" onClick={()=>void run()}>开始调查回放</button>
      </div>
      <p className="text-muted-foreground">按币安永续合约历史行情逐根计算，自动补足预热窗口。仅输出风险读数，不执行交易。</p>
    </fieldset>
    {progress && <div role="status">{progress} <button type="button" className={button} onClick={()=>controller.current?.abort()}>取消调查</button></div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {report && <ReplayReport report={report} initialIndicator={initialIndicator}/>}
  </div>;
}

function ReplayReport({report,initialIndicator}:{report:Report;initialIndicator?:string}) {
  const {results,config,skipped}=report;
  const method=BACKGROUND_ALGORITHMS.find(item=>item.id===report.method)!;
  const [metric,setMetric]=useState(method.metrics[0]);
  const [op,setOp]=useState('>=');
  const [threshold,setThreshold]=useState(metric==='bg_decision'?'2':'');
  const cut=Number(threshold);
  const values=results.map(r=>backgroundMetricValue(r,metric));
  const observed=values.filter((v):v is number=>v!==null);
  const hits=observed.filter(v=>op==='>='?v>=cut:op==='>'?v>cut:op==='<='?v<=cut:v<cut).length;
  return <section className="space-y-3 rounded-md border border-border/60 p-3" aria-label="独立调查回放结果">
    <div className="font-medium">{method.name} · {config.symbol} · {results.length} 根</div>
    {results.at(-1)?.reason_codes.includes('MISSING_PRIOR') && <p className="text-amber-700 dark:text-amber-400">
      末根缺少同刻有效先验，请核对对照池的成交历史和有效样本。此时无法计算后验变量。
    </p>}
    {skipped.length>0 && <p role="status">对照行情缺失，未纳入 {skipped.join('、')}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="回放调查变量" className={backgroundInput} value={metric} onChange={e=>{setMetric(e.target.value);setThreshold('');}}>
        {method.metrics.map(key=><option key={key} value={key}>{BACKGROUND_METRICS.find(m=>m.key===key)?.label}</option>)}
      </select>
      <select aria-label="回放比较方式" className={backgroundInput} value={op} onChange={e=>setOp(e.target.value)}>
        {['>=','>','<=','<'].map(value=><option key={value}>{value}</option>)}
      </select>
      <input aria-label="回放调查阈值" type="number" step="any" value={threshold} placeholder="阈值" className={backgroundInput} onChange={e=>setThreshold(e.target.value)}/>
      <span>末根 {values.at(-1)??'无读数'} · 有效 {observed.length} 根{threshold!==''&&Number.isFinite(cut)?' · 命中 '+hits+' 根':''}</span>
    </div>
    {report.method!=='sec_eb_hybrid_inspector' && <p>下方同时展示全套安检结果，供对照。</p>}
    <BackgroundRiskDetails skipped={skipped} initialIndicator={initialIndicator} method={method.id} peers={config.peers} results={results} symbol={config.symbol} params={config.params}/>
  </section>;
}
