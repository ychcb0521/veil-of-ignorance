import type {DownCrossDraft} from '@/lib/fish/qualityDownCross';

export function SellDurationOptions(){
  return <><option value="duration-down">持续低于</option><option value="duration-up">持续高于</option></>;
}
export function sellDirection(value:string) {
  const downCross:DownCrossDraft|undefined=value==='duration-up'||value==='duration-down'?{mode:value,hours:'1'}:value==='point'||value==='range'?{mode:value}:undefined;
  return {direction:value==='>'||value==='duration-up'?'>' as const:'<' as const,downCross};
}

export function SellDownCrossFields({label,value,onChange,disabled}:{
  label:string;value:DownCrossDraft;onChange:(draft:DownCrossDraft)=>void;disabled?:boolean
}){
  if(value.mode==='duration-down'||value.mode==='duration-up')return <div className="flex flex-wrap items-center gap-2 text-[11px]">
    <label className="inline-flex max-w-full items-center gap-1">连续超过
      <input aria-label={label+' 持续时间'} type="number" step="any" min="0" max="8784" placeholder="必填" disabled={disabled}
        className="h-7 min-w-0 rounded border bg-background px-2 text-right font-mono"
        style={{width:'calc('+Math.max(5,value.hours?.length??0)+'ch + 3rem)'}}
        value={value.hours??''} onChange={e=>onChange({...value,hours:e.target.value})}/>
      小时
    </label>
    <span className="text-muted-foreground">从首次满足开始计时，{value.mode==='duration-up'?'≤':'≥'} 阈值或中断后重计。</span>
  </div>;
  if(value.mode==='point')return <p className="text-[11px] text-muted-foreground">前值 ≥ 终点，本次严格低于终点，计一次。</p>;
  return <div className="flex flex-wrap items-center gap-2 text-[11px]">
    {(['start','hours'] as const).map(prop=>{
      const name=prop==='start'?'起点':'时限（小时）';
      return <label key={prop} className="flex items-center gap-1">{name}
        <input className="h-7 rounded border bg-background px-2 font-mono" type="number" step="any"
          style={{width:'calc('+Math.max(6,value[prop]?.length??0)+'ch + 3rem)'}}
          aria-label={label+' '+name} placeholder={prop==='start'?'大于终点':'不限时'} disabled={disabled}
          value={value[prop]??''} onChange={e=>onChange({...value,[prop]:e.target.value})}/>
      </label>;
    })}
    <span className="text-muted-foreground">从最近一次 ≥ 起点计时，首次严格低于终点计一次。回到起点才能再计。</span>
  </div>;
}
