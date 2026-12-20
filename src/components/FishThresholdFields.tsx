import { CROSSING_VERSION, type Crossing } from '@/lib/fish/crossing';
import { encodeFishRange, fishRangeFields, type CaptureDirection } from '@/lib/fish/thresholdRange';

interface Props {
  direction: CaptureDirection;
  value: string;
  label: (field: string) => string;
  scalarLabel?: string;
  unit?: string;
  crossing?: Crossing<string>;
  onCrossing?: (direction:CaptureDirection,end:string,settings:Crossing<string>)=>void;
  onChange: (direction: CaptureDirection, value: string) => void;
}

export function FishThresholdFields({ direction, value, label, scalarLabel = '阈值', unit, onChange, crossing, onCrossing }: Props) {
  const range = fishRangeFields(value);
  const [min, max] = range ?? (direction === '>' ? [value, ''] : ['', value]);
  const changeRange = (lo: string, hi: string) => onChange(lo && !hi ? '>' : hi && !lo ? '<' : direction, encodeFishRange(lo, hi));
  const field = 'h-7 min-w-0 rounded bg-muted/60 px-1.5 text-[11px] focus-visible:outline-ring';
  return <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1">
    <select className={field} aria-label={label('方向')} value={crossing ? direction==='>'?'cross-up':'cross-down' : range ? 'range' : direction} onChange={e => {
      const mode = e.target.value;
      if (mode==='cross-up'||mode==='cross-down') {
        const dir=mode==='cross-up'?'>':'<';
        const end=range ? (dir==='>'?max:min) : value;
        onCrossing?.(dir,end,crossing??{version:CROSSING_VERSION,start:range?(dir==='>'?min:max)||'0':'0',hours:'1'});
      } else if (mode === 'range') changeRange(min, max);
      else onChange(mode as CaptureDirection, range ? (mode === '>' ? min : max) : value);
    }}>
      <option value=">">&gt;</option><option value="<">&lt;</option><option value="range">区间（含边界）</option>
      {onCrossing && <><option value="cross-up">区间穿越 · 上穿</option><option value="cross-down">区间穿越 · 下穿</option></>}
    </select>
    {crossing && onCrossing ? <>
      {(['起点','终点','累计时长'] as const).map(name=>{
        const duration=name==='累计时长';
        const text=duration?crossing.hours:name==='起点'?crossing.start:value;
        return <label key={name} className="inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground">
          {name}{!duration && <span>{name==='起点'?(direction==='>'?'<':'>'):(direction==='>'?'≥':'≤')}</span>}
          <input aria-label={label(name)} type="number" step="any" min={duration?0:undefined} title={duration?'小时，允许小数':unit}
            className={field+' max-w-full font-mono text-foreground'} style={{width:'calc('+Math.max(5,text.length)+'ch + 2.25rem)'}}
            value={text} onChange={e=>{
              const v=e.target.value;
              onCrossing(direction,name==='终点'?v:value,name==='终点'?crossing:{...crossing,[duration?'hours':'start']:v});
            }}/>
          {duration && '小时'}
        </label>;
      })}
    </> : (['下限', '上限'] as const).map((name, index) => {
      const primary = !range && index === (direction === '>' ? 0 : 1);
      return <label key={name} className="inline-flex max-w-full items-center gap-1 whitespace-nowrap text-muted-foreground">{name}
        <input className={field + ' max-w-full font-mono text-foreground'} style={{width:`calc(${Math.max(7, (index ? max : min).length)}ch + 2.25rem)`}} aria-label={label(primary ? scalarLabel : name)}
          title={unit} type="number" step="any" placeholder="不限" value={index ? max : min}
          onChange={e => {
            if (primary) onChange(direction, e.target.value);
            else if (index) changeRange(min, e.target.value);
            else changeRange(e.target.value, max);
          }}/>
      </label>;
    })}
  </span>;
}
