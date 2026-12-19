import { FishSettingsHelp } from './FishSettingsHelp';
import { FLOW_SELL_VERSION, type FlowExit } from '@/lib/fish/qualityFlow';

export function FishFlowExitEditor({value,onChange,compact}:{compact?:boolean;value?:FlowExit;onChange?:(value?:FlowExit)=>void}){
  const note=<p className="w-full text-[11px] text-muted-foreground">每项独立生效。上根收盘高于自身 avg₂，本根收盘低于或等于自身 avg₂，按下一分钟开盘价卖出全部余仓。</p>;
  return <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1 text-xs">
    <legend className="font-medium">5 分钟转弱卖出</legend>
    {(['cba','ctba'] as const).map(key=><label key={key} className="inline-flex min-h-7 items-center gap-1">
      <input type="checkbox" checked={!!value?.[key]} disabled={!onChange} onChange={e=>{
        const next:FlowExit={...value,version:FLOW_SELL_VERSION};
        if(e.target.checked)next[key]=true;
        else delete next[key];
        onChange?.(next.cba||next.ctba?next:undefined);
      }}/>{key.toUpperCase()} 转弱卖出
    </label>)}
    {compact ? <FishSettingsHelp label="5 分钟转弱卖出说明">{note}</FishSettingsHelp> : note}
  </fieldset>;
}
