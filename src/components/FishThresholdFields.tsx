import { DURATION_VERSION, CROSSING_VERSION, POINT_CROSSING_VERSION, ORIGIN_AGE_VERSION, ORIGIN_STRICT_VERSION, type Crossing, type OriginCrossing } from '@/lib/fish/crossing';
import { encodeFishRange, fishRangeFields, type CaptureDirection } from '@/lib/fish/thresholdRange';

type HoldingOperator = CaptureDirection | '>=' | '<=';
interface Props {
  holding?: { operator:HoldingOperator; point:boolean; change:(operator:HoldingOperator,value:string,point:boolean)=>void };
  direction: CaptureDirection;
  value: string;
  label: (field: string) => string;
  showOriginShortcut?: boolean;
  scalarLabel?: string;
  unit?: string;
  originCrossing?: OriginCrossing<string>;
  onOrigin?: (direction:CaptureDirection,end:string,settings:OriginCrossing<string>)=>void;
  crossing?: Crossing<string>;
  onCrossing?: (direction:CaptureDirection,end:string,settings:Crossing<string>)=>void;
  onChange: (direction: CaptureDirection, value: string) => void;
}

export function FishThresholdFields({ holding, direction, value, label, scalarLabel = '阈值', unit, onChange, crossing, onCrossing, originCrossing: origin, onOrigin, showOriginShortcut }: Props) {
  const range = fishRangeFields(value);
  const [min, max] = range ?? (direction === '>' ? [value, ''] : ['', value]);
  const changeRange = (lo: string, hi: string) => onChange(lo && !hi ? '>' : hi && !lo ? '<' : direction, encodeFishRange(lo, hi));
  const field = 'h-7 min-w-0 rounded bg-muted/60 px-1.5 text-[11px] focus-visible:outline-ring';
  const single=crossing?.version===POINT_CROSSING_VERSION;
  const timed=crossing?.version===DURATION_VERSION;
  const selected = timed ? 'duration' : origin ? 'origin' : single || holding?.point ? 'point' : crossing ? 'cross' : undefined;
  const up = direction === '>';
  const enableOrigin=(dir:CaptureDirection, shortcut=false)=>{
    const rising=dir==='>';
    const end=range ? (rising?max:min) : value;
    const from=crossing?.start??(range?(rising?min:max)||'0':'0');
    const strict=shortcut && !range && !crossing;
    // Do not invent a start below a negative target (or above a positive short target).
    const start=shortcut && end && (rising?Number(from)>=Number(end):Number(from)<=Number(end))?'':from;
    onOrigin?.(dir,end,origin ?? {
      version:strict?ORIGIN_STRICT_VERSION:ORIGIN_AGE_VERSION,...(strict?{strictTarget:true}:{}),
      ageEnabled:true,ageHours:'3',requireTarget:true,start,minHours:'',maxHours:'',priorHours:'',priorExtreme:'',allowPullback:true,retain:true,
    });
  };
  const changeAge=(patch:Partial<OriginCrossing<string>>)=>{
    if(origin && onOrigin)onOrigin(direction,value,{ageEnabled:false,ageHours:'3',requireTarget:false,...origin,version:origin.strictTarget?ORIGIN_STRICT_VERSION:ORIGIN_AGE_VERSION,...patch});
  };
  const originField = (key: 'start'|'end'|'minHours'|'maxHours'|'priorHours'|'priorExtreme', name:string, suffix='') => {
    if (!origin || !onOrigin) return null;
    const text = key === 'end' ? value : origin[key];
    const hours = key.endsWith('Hours');
    return <label className="inline-flex max-w-full flex-wrap items-center gap-1 whitespace-nowrap text-muted-foreground">
      {name}{suffix}
      <input aria-label={label(name)} type="number" step="any" min={hours?0:undefined}
        placeholder={key==='start'||key==='end'?'必填':'不限'} value={text}
        className={field+' max-w-full font-mono text-foreground'} style={{flex:'0 0 auto',width:'calc('+Math.max(5,text.length)+'ch + 2.25rem)'}}
        onChange={e=>key==='end'?onOrigin(direction,e.target.value,origin):onOrigin(direction,value,{...origin,[key]:e.target.value})}/>
      {hours && '小时'}
    </label>;
  };
  return <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1">
    <select className={field} style={holding?.point?{width:'5.75rem'}:selected||range?{minWidth:'8rem'}:holding?{width:'3.5rem'}:undefined} aria-label={label('方向')} value={selected ? selected+(up?'-up':'-down') : range ? 'range' : holding?.operator??direction} onChange={e => {
      const mode = e.target.value;
      if (mode==='origin-up'||mode==='origin-down') {
        enableOrigin(mode==='origin-up'?'>':'<');
      } else if (mode==='duration-down'||mode==='duration-up') {
        const dir=mode==='duration-up'?'>':'<';
        onCrossing?.(dir,range?(dir==='>'?min||max:max||min):value,{version:DURATION_VERSION,hours:timed?crossing.hours:'1'});
      } else if (!holding && (mode==='point-up'||mode==='point-down')) {
        const dir=mode==='point-up'?'>':'<';
        onCrossing?.(dir,range?(dir==='>'?min||max:max||min):value,{version:POINT_CROSSING_VERSION});
      } else if (mode==='cross-up'||mode==='cross-down') {
        const dir=mode==='cross-up'?'>':'<';
        const end=range ? (dir==='>'?max:min) : value;
        onCrossing?.(dir,end,crossing?.version===CROSSING_VERSION?crossing:{version:CROSSING_VERSION,start:origin?.start??(range?(dir==='>'?min:max)||'0':'0'),hours:'1'});
      } else if (mode === 'range') changeRange(min, max);
      else if(holding){
        const point=mode.startsWith('point-');
        const op=point?(mode==='point-up'?'>':'<'):mode as HoldingOperator;
        holding.change(op,range?(op.startsWith('>')?min||max:max||min):value,point);
      } else onChange(mode as CaptureDirection, range ? (mode === '>' ? min : max) : value);
    }}>
      {holding&&<option value=">=">≥</option>}<option value=">">&gt;</option>{holding&&<option value="<=">≤</option>}<option value="<">&lt;</option>
      {onCrossing&&<><option value="duration-down">持续低于</option><option value="duration-up">持续高于</option></>}
      {(holding||onCrossing)&&<><option value="point-up">单点上穿</option><option value="point-down">单点下穿</option></>}<option value="range">区间（含边界）</option>
      {onCrossing && <><option value="cross-up">区间穿越 · 上穿</option><option value="cross-down">区间穿越 · 下穿</option></>}
      {onOrigin && <><option value="origin-up">趋势起源 · 上穿</option><option value="origin-down">趋势起源 · 下穿</option></>}
    </select>
    {origin && onOrigin ? <>
      {originField('start','起点',up?' ≥':' ≤')}
      {originField('end','终点',origin.strictTarget?(up?' >':' <'):(up?' ≥':' ≤'))}
      <label className="inline-flex items-center gap-1">
        <input type="checkbox" aria-label={label('严格目标')} checked={!!origin.strictTarget}
          onChange={e=>changeAge(e.target.checked?{version:ORIGIN_STRICT_VERSION,strictTarget:true}:{version:ORIGIN_AGE_VERSION,strictTarget:undefined})}/>
        严格目标（不含等于）
      </label>
      <span className="col-span-full flex basis-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border/60 p-2">
        <span className="flex basis-full flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1">
            <input type="checkbox" aria-label={label('趋势年龄')} checked={!!origin.ageEnabled}
              onChange={e=>changeAge({ageEnabled:e.target.checked})}/>趋势年龄 ≤
          </label>
          <input aria-label={label('趋势年龄上限')} type="number" step="any" min="0" disabled={!origin.ageEnabled}
            value={origin.ageHours??'3'} className={field+' font-mono disabled:opacity-50'}
            style={{width:'calc('+Math.max(5,origin.ageHours?.length??0)+'ch + 2.25rem)'}}
            onChange={e=>changeAge({ageHours:e.target.value})}/>小时
          <label className="inline-flex items-center gap-1">
            <input type="checkbox" aria-label={label('当前值仍须满足目标')} checked={!!origin.requireTarget}
              onChange={e=>changeAge({requireTarget:e.target.checked})}/>当前值仍须满足目标
          </label>
        </span>
        {originField('minHours','最短积累')}
        {originField('maxHours','最长积累')}
        {originField('priorHours','此前连续时长',' ≥')}
        {originField('priorExtreme',up?'此前最低值':'此前最高值',up?' ≤':' ≥')}
        <span className="flex basis-full flex-wrap gap-x-4 gap-y-1">
          {(['allowPullback','retain'] as const).map(key=>{
            const name=key==='retain'?'达标后保持有效':up?'允许中途回落':'允许中途反弹';
            return <label key={key} className="inline-flex items-center gap-1">
              <input type="checkbox" className="accent-primary" aria-label={label(name)} checked={origin[key]}
                onChange={e=>onOrigin(direction,value,{...origin,[key]:e.target.checked})}/>{name}
            </label>;
          })}
        </span>
        <span className="basis-full text-[11px] leading-relaxed text-muted-foreground">
          {holding?'消防条件独立触发，首次达标时核验趋势年龄，保持期间不重复计次。':'勾选项在核心条件全部补齐时核验。趋势年龄从起点算到补齐，积累时间只算到首次达标。'}须先{up?'低于':'高于'}起点。{up?'跌回起点以下':'升回起点以上'}重新计算。
          {origin.retain?holding?'':'达标后可等待后续算法补齐。':'只在首次达标当根有效。'}留空不限，历史不足以确认起源时不入选。
        </span>
      </span>
    </> : timed && onCrossing ? <>
      <input aria-label={label(scalarLabel)} type="number" step="any" placeholder="阈值" value={value} title={unit}
        className={field+' max-w-full text-right font-mono'} style={{width:'calc('+Math.max(6,value.length)+'ch + 2.25rem)'}}
        onChange={e=>onCrossing(direction,e.target.value,crossing)}/>
      <label className="inline-flex max-w-full items-center gap-1 text-muted-foreground">
        超过
        <input aria-label={label('持续时间')} type="number" min="0" max="8784" step="any" placeholder="必填" value={crossing.hours}
          className={field+' text-right font-mono text-foreground'} style={{width:'calc('+Math.max(4,crossing.hours.length)+'ch + 2.25rem)'}}
          onChange={e=>onCrossing(direction,value,{...crossing,hours:e.target.value})}/>
        小时
      </label>
      <span className="text-muted-foreground">{holding?'按分钟':'按收盘'}连续计时，{up?'≤':'≥'} 阈值重计</span>
    </> : crossing && !single && onCrossing ? <>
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
    </> : (holding || single) && !range ? <>
      <input aria-label={label(scalarLabel)} placeholder="阈值" type="number" step="any" value={value}
        className={field+' max-w-full text-right font-mono'} style={{width:'calc('+Math.max(6,value.length)+'ch + 2.25rem)'}}
        onChange={e=>holding?holding.change(holding.operator,e.target.value,holding.point):onCrossing?.(direction,e.target.value,crossing!)}/>
      {(holding?.point||single)&&<span className="text-muted-foreground">{up?'前值 ≤，当前 >':'前值 ≥，当前 <'}</span>}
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
    {showOriginShortcut && onOrigin && !origin && <button type="button" aria-label={label('启用趋势起源')}
      className="inline-flex min-h-7 max-w-full flex-wrap items-center gap-x-2 rounded-md border border-border/60 px-2 text-[11px] text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground disabled:opacity-60"
      title="切换到趋势起源模式，按起点、终点和趋势年龄判断，替代当前条件"
      onClick={()=>enableOrigin(direction,true)}>
      <span className="text-primary">启用趋势起源</span><span>起点 · 终点 · 趋势年龄</span>
    </button>}
  </span>;
}
