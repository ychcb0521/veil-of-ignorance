import { FishSettingsHelp } from './FishSettingsHelp';
import { type ReactNode, useState } from 'react';
import { BACKGROUND_ALGORITHMS, normalizeBackgroundConfig, type BackgroundConfig } from '@/lib/fish/backgroundRegistry';
import { getUserPrefix } from '@/lib/userStoragePrefix';

export const backgroundInput = 'rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground disabled:opacity-60';
export type InvestigationProfile = {name:string; method:string; config:BackgroundConfig};
const key = () => getUserPrefix()+'inspection.background.5m.v1';
export function profiles(): InvestigationProfile[] {
  const stored = JSON.parse(localStorage.getItem(key()) ?? '[]');
  if (!Array.isArray(stored)) throw Error('无法读取本机背景调查');
  return stored.map(item=>({...item,config:normalizeBackgroundConfig(item.config)}));
}
export function saveProfile(item: InvestigationProfile) {
  const name = item.name.trim();
  if (!name) throw Error('请填写调查名称');
  const list = profiles();
  if (list.some(entry=>entry.name===name)) throw Error('名称已存在，请为新的调查副本另取名称');
  localStorage.setItem(key(),JSON.stringify([...list,{...item,name,config:normalizeBackgroundConfig(item.config)}]));
}
export function ProfilePicker({onPick,disabled}:{onPick:(item:InvestigationProfile)=>void;disabled?:boolean}) {
  const [choices, setChoices] = useState<InvestigationProfile[]>([]);
  const [error,setError] = useState('');
  const refresh = () => {
    try { setChoices(profiles()); setError(''); }
    catch { setChoices([]); setError('无法读取本机调查，请检查存储'); }
  };
  return <>
    <select aria-label="载入本机调查" className={backgroundInput+' max-w-full'} disabled={disabled} value=""
      onFocus={refresh} onMouseDown={refresh} onChange={event=>{
        const item=choices.find(entry=>entry.name===event.target.value);
        if (item) onPick(structuredClone(item));
      }}>
      <option disabled value="">载入本机调查</option>
      {choices.map(item=><option key={item.name} value={item.name}>{item.name}</option>)}
    </select>
    {error && <span role="alert">{error}</span>}
  </>;
}
type Props = {label:string; disabled?:boolean; config:BackgroundConfig; method:string; onChange:(config:BackgroundConfig)=>void; expanded?:boolean; inlineHelp?:ReactNode};
export function BackgroundConfigFields({label,disabled,config,method,onChange,expanded,inlineHelp}:Props) {
  const spec=BACKGROUND_ALGORITHMS.find(item=>item.id===method)!;
  const {params:p}=config;
  const update=(change:Partial<BackgroundConfig>)=>onChange({...config,...change});
  const changeParams=(change:Partial<typeof p>)=>update({params:{...p,...change}});
  const groups = [...new Set(spec.paramsSchema.map(field=>field.group))];
  const input = backgroundInput+' w-full min-w-[10rem] font-mono tabular-nums';
  const directionNote = <p className="text-muted-foreground">
    {p.direction==='long' ? '做多时，下影用于插针风险和极值评估，上影单独记为正向信号，不抵扣风险。'
      : '当前口径把上影纳入风险。只防下插针时请选择做多。'}
    影线长度超过 {p.pinThreshold} 倍 ATR({p.atrPeriod})，且占本根振幅至少 {Number((100*p.minWickRatio).toFixed(8))}% 才记一次。
  </p>;
  const peerNote = <p className="text-muted-foreground">自选同流动性标的，不含调查对象。{inlineHelp && '同一收盘时刻取中位数。'}止损距离仅供调查计算，不会修改止损单。</p>;
  const body = <fieldset disabled={disabled} className="min-w-0 space-y-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      {!expanded && <ProfilePicker disabled={disabled} onPick={item=>onChange(item.config)}/>}
      <span>5 分钟 · 仅已收盘</span>
      <span className="text-muted-foreground">{spec.name}</span>
    </div>
    <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
      <label className="grid gap-1">调查对象
        <input aria-label={label+' 调查对象'} className={input} value={config.symbol} placeholder="留空跟随当前标的"
          onChange={e=>update({symbol:e.target.value.toUpperCase()})}/>
      </label>
      <label className="grid gap-1">插针方向
        <select className={input} aria-label={label+' 插针方向'} value={p.direction} onChange={e=>{
          const direction=e.target.value as typeof p.direction;
          changeParams({direction,...(direction==='both'?{}:{pathDirection:direction})});
        }}>
          <option value="long">做多 · 下插针风险，上插针正向</option><option value="short">做空 · 上影风险</option><option value="both">兼容双向 · 较长影线计风险</option>
        </select>
      </label>
      {p.direction==='both' && <label className="grid gap-1">历史路径方向
        <select className={input} value={p.pathDirection} onChange={e=>changeParams({pathDirection:e.target.value as typeof p.pathDirection})}>
          <option value="long">做多</option><option value="short">做空</option>
        </select>
      </label>}
      <label className="grid gap-1">预设止损距离（ATR）
        <input type="number" step="any" min="0" className={input} aria-label={label+' 预设止损距离'} value={Number.isFinite(config.stopAtr)?config.stopAtr:''}
          onChange={e=>update({stopAtr:e.target.valueAsNumber})}/>
      </label>
    </div>
    {!inlineHelp && directionNote}
    <label className="grid gap-1">同流动性对照池{!inlineHelp && ' · 同一收盘时刻取中位数'}
      <input aria-label={label+' 对照池'} className={backgroundInput+' w-full'} placeholder="完整合约代码，逗号分隔" value={config.peers.join(',')}
        onChange={e=>update({peers:e.target.value.toUpperCase().split(/[,，、\s]+/)})}/>
    </label>
    {!inlineHelp && peerNote}
    {!config.peers.some(item=>item.trim() && item.trim()!==config.symbol.trim()) &&
      <p className="text-amber-700 dark:text-amber-400">未配置有效对照池。个体读数可用，后验变量缺失，综合安检不会给出正常放行。</p>}
    {groups.map(group=><details key={group} className="rounded border border-border/60 p-2" open={group==='基础' || undefined}>
      <summary className="cursor-pointer font-medium">{group}参数</summary>
      <div className="mt-2 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
        {spec.paramsSchema.filter(field=>field.group===group).map(field=>{
          const value=p[field.key];
          return <label key={field.key} className="grid min-w-0 content-start gap-1">
            {field.label}{field.bars?'（根）':''}
            <input type="number" step={field.bars||field.key==='neighbors'?1:'any'} className={input} aria-label={label+' '+field.label}
              value={Number.isFinite(value)?value:''} onChange={e=>changeParams({[field.key]:e.target.valueAsNumber})}/>
            {field.bars && Number.isFinite(value) && <span className="text-muted-foreground">{value*5} 分钟</span>}
          </label>;
        })}
      </div>
    </details>)}
  </fieldset>;
  if (inlineHelp && !expanded) return <>
    <FishSettingsHelp label={label+' 调查说明'}>
      <p className="font-medium">{config.symbol || '当前标的'} · 5 分钟 · 仅已收盘</p>
      {inlineHelp}
      {directionNote}
      {peerNote}
    </FishSettingsHelp>
    <details className="min-w-0 open:order-3 open:basis-full">
      <summary className="cursor-pointer rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={label+' 调查参数'}>
        调查参数{config.symbol && ' · '+config.symbol}
      </summary>
      <div className="mt-2 border-t border-border/50 pt-3">{body}</div>
    </details>
  </>;
  return expanded ? body : <details className="w-full min-w-0 rounded-md border border-border/60 p-2">
    <summary className="cursor-pointer text-xs">调查参数 · {config.symbol||'当前标的'} · 5m · {p.direction==='long'?'下插针风险 · 上插针正向':p.direction==='short'?'上影':'双向'}</summary>
    <div className="mt-2">{body}</div>
  </details>;
}
