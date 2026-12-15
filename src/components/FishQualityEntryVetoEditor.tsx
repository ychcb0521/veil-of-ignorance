import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { FishIndicatorEntryVetoFields } from './FishIndicatorEntryVetoFields';
import {FishQualityBoxStopEditor} from './FishQualityBoxStopEditor';
import { Fragment, type InputHTMLAttributes } from 'react';
import { ADDITION_VETO_LABELS, guardDistanceConfig, isFiveMinuteShapeVeto, defaultBoxBreakVeto } from '@/lib/fish/qualityAdditionVeto';
import { DBL5_GUARD_VERSION, DBL5_RETEST_GUARD_VERSION, dbl5GuardVersion, type Dbl5GuardVersion } from '@/lib/dbl5m';
import { vetoDraftOf, SHARED_VETO_DRAFT_KEYS, type AdditionVetoDraft, type VetoFieldDraft } from '@/lib/fish/qualityEntryVetoDraft';
const field='h-8 min-w-0 rounded-md border border-border/60 bg-background px-2 text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40';
/** Leave room for padding and the native spinner; flex layouts may wrap, never shrink digits. */
function VetoNumberInput(props:InputHTMLAttributes<HTMLInputElement>){
 const value=String(props.value??'');
 return <input {...props} className={field+' h-8 shrink-0 px-2 text-right font-mono text-[13px] tabular-nums'} title={value} style={{width:`calc(${Math.max(4,value.length)}ch + 3.5rem)`,minWidth:'7rem',flexShrink:0}}/>;
}

/** Shared parameter rows: holding additions and pre-entry filtering use the same controls. */
export function FishQualityEntryVetoEditor({draft,setDraft,enabled=true,inspection=false,entry=false,allowDoubleDrop=false,definitions=[]}:{definitions?:readonly DeepDigFeatureDef[];draft:AdditionVetoDraft;setDraft:(draft:AdditionVetoDraft)=>void;enabled?:boolean;inspection?:boolean;entry?:boolean;allowDoubleDrop?:boolean}){
 const labels={...ADDITION_VETO_LABELS,...(entry?{'fast-drop':'筛选期间急跌','box-break':'筛选期间箱体断裂'}:{})};
 type Rule = typeof SHARED_VETO_DRAFT_KEYS[number];
 const renderRule=(key:Rule)=>{
    const kind=key==='guard-distance-1h'?'guard-distance':key,hourly=key==='guard-distance-1h';
    const labelText=kind==='guard-distance'?(hourly?'距 DBL-5-1h 防守线过远':'距 DBL-5-5mins 防守线过远'):labels[kind];
    const f=draft?.[key]??vetoDraftOf()[key]!,shape=isFiveMinuteShapeVeto({kind}),off=!enabled||!f.enabled;
    const set=(next:Partial<VetoFieldDraft>)=>setDraft({...(draft??vetoDraftOf()),[key]:{...f,...next}});
    const num=(key:keyof Omit<VetoFieldDraft,'enabled'|'windows'|'join'|'sticky'|'historyHours'|'guardDistance'|'boxBreak'>,label:string,_w='')=><VetoNumberInput aria-label={`${labelText} ${label}`} type="number" step="any" disabled={off} value={f[key]??''} onChange={e=>set({[key]:e.target.value})}/>;
    const barInput=(key:'riseMinutes'|'stallMinutes'|'turnMinutes',label:string)=><label className="inline-flex flex-wrap items-center gap-1">{label}<VetoNumberInput aria-label={`${labelText} ${label}根数`} type="number" min={1} step={1} disabled={off} value={f[key]?.trim()?Number(f[key])/5:''} onChange={e=>set({[key]:e.target.value.trim()?String(Number(e.target.value)*5):''})}/>根<span>＝{f[key]||'—'}分钟</span></label>;
    const toggle=<label className="flex items-start gap-2 py-2"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" aria-label={`启用${entry ? '入选前' : '加仓'}否决 ${labelText}`} disabled={!enabled} checked={f.enabled} onChange={e=>set({enabled:e.target.checked})}/><span className={`font-medium ${f.enabled?'':'text-muted-foreground'}`}>{labelText}</span></label>;
    if(inspection && !f.enabled) return <Fragment key={key}>{toggle}</Fragment>;
    const content=<>{toggle}
     <div className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 text-muted-foreground ${f.enabled?'':'opacity-55'}`} data-testid={`addition-veto-${key}`}>{kind==='cba-weak'?<span>5 分钟收盘 CBA ≤ 自身 avg₂，{entry?'本次不入选':'仅否决首笔加仓，实际成交后停用'}。</span>:kind==='box-break'?(f.enabled?<FishQualityBoxStopEditor rule={(f.boxBreak??defaultBoxBreakVeto()).rule} onChange={rule=>set({boxBreak:{...(f.boxBreak??defaultBoxBreakVeto()),rule}})} disabled={off} prefix={labelText+' '} definitions={[]} entry={entry} vetoOnly/>:<span className="text-[11px]">首次已确认红叉后持续否决；勾选后设置箱体周期和防守线参数。此条件本身不平仓。</span>):kind==='guard-distance'?<>
        <label className="inline-flex flex-wrap items-center gap-1">高出防守线 &gt; {num('atr','ATR倍数')} ATR</label>
        <label className="inline-flex flex-wrap items-center gap-1">防守线版本<select aria-label={labelText+" 防守线版本"} className={field} disabled={off} value={dbl5GuardVersion(f.guardDistance?.parameters)} onChange={e=>set({guardDistance:guardDistanceConfig(e.target.value as Dbl5GuardVersion,f.guardDistance?.parameters,hourly?'1h':'5m')})}><option value={DBL5_GUARD_VERSION}>防守线 v1</option><option value={DBL5_RETEST_GUARD_VERSION}>防守线-20261112</option></select></label>
        <p className="w-full text-[11px]">取候选时点最近的 1 分钟收盘价，与当时已收盘的 {hourly?'1 小时':'5 分钟'}防守线和 ATR(14) 比较。缺有效读数时暂不放行。</p>
      </>:kind==='stall-turn'?<><span>上涨{f.riseMinutes}分钟 → 滞涨{f.stallMinutes}分钟 → 转弱{f.turnMinutes}分钟</span><details className="w-full"><summary className="cursor-pointer py-1">参数设置</summary><div className="flex flex-wrap items-center gap-3 py-2">{barInput('riseMinutes','上涨观察')}{barInput('stallMinutes','滞涨观察')}{barInput('turnMinutes','转弱确认')}<label className="inline-flex flex-wrap items-center gap-1">前段涨幅至少{num('risePct','前段涨幅至少')}%</label><label className="inline-flex flex-wrap items-center gap-1">推进速度不超过前段{num('maxProgressPct','推进速度比例')}%</label><p className="w-full text-[11px]">只看已收盘5分钟线；默认12、3、2根。上涨后推进放缓，短线重心下移并跌破局部低点即否决；连续转弱确认根数的收盘递升并收复冻结局部高点后解除。三个区间不重叠，盘中波动不更新判断。</p></div></details></>
      :kind==='pullback-new-high'?<>前高至5分钟收盘回调 ≥{num('pct','回调百分比')}%<span className="w-full text-[11px]">独立否决；须5分钟收盘严格突破冻结前高才解除，影线、持平和重筛均不解除。</span></>
      :kind==='upper-wick'?<><label className="inline-flex items-center gap-1">{f.historyHours!=null?'历史窗口内':<>近{num('lookbackBars','回看根数','w-12')}根</>}</label><label className="inline-flex items-center gap-1">上影 ≥{num('atr','ATR倍数')}ATR</label><label className="inline-flex items-center gap-1">且占整根 ≥{num('ratio','上影占比','w-12')}%</label></>
      :kind==='lower-wick'?<><label className="inline-flex items-center gap-1">{f.historyHours!=null?'历史窗口内':<>近{num('lookbackBars','回看根数','w-12')}根</>}</label><label className="inline-flex items-center gap-1">下影 ≥{num('atr','ATR倍数')}ATR</label><label className="inline-flex items-center gap-1">且占整根 ≥{num('ratio','下影占比','w-12')}%</label></>
      :kind==='lower-spike'?<>{f.historyHours!=null?'历史窗口内':<>近{num('lookbackBars','回看根数','w-12')}根</>} · 下影 ≥{num('atr','ATR倍数')}ATR 或低于前收 ≥{num('pct','跌幅','w-12')}%</>
      :kind==='volatility'?<>ATR ≥ 6 小时中位 ×{num('ratio','ATR放大倍数')}或 ER(24) ≤{num('er','效率比')}</>
      :kind==='double-drop'?<>从{f.historyHours!=null?'历史窗口':entry?'筛选期间':'持仓'}前高回落 ≥{num('atr','回落ATR倍数')}ATR<select aria-label="二次急跌组合方式" disabled={off} value={f.join??'and'} onChange={e=>set({join:e.target.value as 'and'|'or'})} className={field+' h-7 px-1.5'}><option value="and">且</option><option value="or">或</option></select>≥{num('pct','回落百分比')}%<span className="text-[10px]">两项可单独留空 · 两次独立急跌后，5m收盘收复前高才恢复</span></>:kind==='pullback-atr'?<>距{f.historyHours!=null?'历史窗口':entry ? '筛选期间' : '持仓'}最高点回落 ≥{num('atr','回落ATR倍数')}ATR<span className="text-[10px] text-muted-foreground/70">不看百分比</span><label className="ml-1 inline-flex items-center gap-1 whitespace-nowrap text-[10px]"><input type="checkbox" className="h-3 w-3" aria-label={`${labels[kind]} 未收复最高点前不再加`} disabled={off} checked={!!f.sticky} onChange={e=>set({sticky:e.target.checked})}/>未收复最高点前{entry ? '不入选' : '不再加'}</label></>:kind==='fast-drop'?<>{(f.windows??[]).map((w,i)=><span key={i} className="inline-flex flex-wrap items-center gap-1">{i>0&&<span className="px-0.5 text-muted-foreground/50">·</span>}<VetoNumberInput aria-label={`${entry ? '筛选期间急跌' : '持仓期间急跌'} 第${i+1}组分钟`} type="number" step="1" min="1" disabled={off} value={w.minutes} onChange={e=>set({windows:f.windows.map((x,j)=>j===i?{...x,minutes:e.target.value}:x)})}/>分钟跌 ≥<VetoNumberInput aria-label={`${entry ? '筛选期间急跌' : '持仓期间急跌'} 第${i+1}组跌幅`} type="number" step="any" placeholder="不用" disabled={off} value={w.pct} onChange={e=>set({windows:f.windows.map((x,j)=>j===i?{...x,pct:e.target.value}:x)})}/>%</span>)}</>
      :<>距{f.historyHours!=null?'历史窗口':entry ? '筛选期间' : '持仓'}最高点回落 ≥{num('atr','回落ATR倍数')}ATR<select aria-label="冲高回落组合方式" disabled={off} value={f.join??'and'} onChange={e=>set({join:e.target.value as 'and'|'or'})} className={field+' h-7 px-1.5'}><option value="and">且</option><option value="or">或</option></select>≥{num('pct','回落百分比')}%<label className="ml-1 inline-flex items-center gap-1 whitespace-nowrap text-[10px]"><input type="checkbox" className="h-3 w-3" aria-label={`${labels[kind]} 未收复最高点前不再加`} disabled={off} checked={!!f.sticky} onChange={e=>set({sticky:e.target.checked})}/>未收复最高点前{entry ? '不入选' : '不再加'}</label></>}{kind!=='cba-weak'&&kind!=='guard-distance'&&kind!=='box-break'&&<span className="flex w-full flex-wrap items-center gap-1 pt-0.5 text-[10px]">
      <>{shape?<span>独立历史回看</span>:<select aria-label={`${labels[kind]} 扫描范围`} disabled={off} value={f.historyHours==null?'original':'history'} onChange={e=>set({historyHours:e.target.value==='history'?'6':undefined})} className={field+' h-7 px-1'}><option value="original">原有范围（兼容旧方案）</option><option value="history">独立历史回看</option></select>}</>
      {f.historyHours!=null&&<><VetoNumberInput aria-label={`${labels[kind]} 历史回看小时`} type="number" min={1/12} max={shape?72:720} step={shape?1/12:'any'} disabled={off} value={f.historyHours} onChange={e=>set({historyHours:e.target.value})}/>小时<span>包含起点之前 · 重筛不重置历史</span></>}
      </span>}</div></>;return entry?<section key={key} className="screening-veto-card" data-enabled={f.enabled}>{content}</section>:<Fragment key={key}>{content}</Fragment>;
 };
 const indicators=<FishIndicatorEntryVetoFields inspection={inspection} definitions={definitions} rows={draft?.indicators??[]} enabled={enabled} onChange={indicators=>setDraft({...draft,indicators})}/>;
 if(inspection){
   // Group only the controls. The draft and the evaluation order stay untouched.
   const active=SHARED_VETO_DRAFT_KEYS.filter(key=>draft?.[key]?.enabled);
   const groups:Record<Rule,string>={
     'upper-wick':'影线与波动','lower-wick':'影线与波动','lower-spike':'影线与波动',volatility:'影线与波动',
     pullback:'回落与急跌','pullback-atr':'回落与急跌','fast-drop':'回落与急跌','double-drop':'回落与急跌',
     'stall-turn':'趋势与结构','pullback-new-high':'趋势与结构','guard-distance':'趋势与结构',
     'cba-weak':'趋势与结构','guard-distance-1h':'趋势与结构','box-break':'趋势与结构',
   };
   const unused=SHARED_VETO_DRAFT_KEYS.filter(key=>!draft?.[key]?.enabled);
   return <div className="inspection-rules space-y-2 text-xs">
     {!!active.length && <div className="grid grid-cols-1 items-start gap-x-3 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">{active.map(renderRule)}</div>}
     {indicators}
     {!!unused.length && <details className="border-t border-border/60 pt-2">
       <summary className="cursor-pointer font-medium">更多否决条件 · {unused.length} 项未启用</summary>
       {[...new Set(Object.values(groups))].map(group=>{
         const keys=unused.filter(key=>groups[key]===group);
         return keys.length ? <fieldset className="mt-2 min-w-0" key={group}>
           <legend className="text-[11px] text-muted-foreground">{group}</legend>
           <div className="grid gap-x-2 sm:grid-cols-2 lg:grid-cols-3">{keys.map(renderRule)}</div>
         </fieldset> : null;
       })}
     </details>}
   </div>;
 }
 return (
   <div className="space-y-2"><p className="text-[10px] leading-relaxed text-muted-foreground">每项独立勾选，任一成立即否决。动态筛选与加仓共用；使用历史回看的新条件默认 6 小时。</p>
   {indicators}
   <div className={entry?"screening-veto-list":"grid grid-cols-1 items-start gap-x-4 gap-y-3 text-[12px] sm:grid-cols-[12rem_minmax(0,1fr)]"}>
   {SHARED_VETO_DRAFT_KEYS.filter(kind=>!entry||allowDoubleDrop||kind!=='double-drop').map(renderRule)}
   </div></div>
 );
}
