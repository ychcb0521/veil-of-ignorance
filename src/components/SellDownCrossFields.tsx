import type {DownCrossDraft} from '@/lib/fish/qualityDownCross';

export function sellDirection(value:string) {
  const downCross:DownCrossDraft|undefined=value==='point'||value==='range'?{mode:value}:undefined;
  return {direction:value==='>'?'>' as const:'<' as const,downCross};
}

export function SellDownCrossFields({label,value,onChange,disabled}:{
  label:string;value:DownCrossDraft;onChange:(draft:DownCrossDraft)=>void;disabled?:boolean
}){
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
