export function TriggerCountField({label,value,onChange,disabled}:{
  label:string; value?:string; onChange:(value:string)=>void; disabled?:boolean;
}) {
  return <label className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
    title="连续满足只计一次，离开条件后再次满足才累加。默认一次。">
    触发次数
    <input type="number" step="1" min="1" aria-label={label+' 触发次数'} disabled={disabled}
      className="h-7 w-16 rounded border bg-background px-1 text-center tabular-nums text-foreground"
      value={value ?? '1'} onChange={e=>onChange(e.target.value)}/>
  </label>;
}
