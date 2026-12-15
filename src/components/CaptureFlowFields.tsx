import { A45_VERSION, a45CaptureFlow, initialCaptureFlow, type CaptureFlowSettings } from '@/lib/fish/captureFlowSettings';
import { FishNumberField } from './FishScanSettingsFields';

export function CaptureFlowFields({value=initialCaptureFlow, onChange, locked}: {
  value?: CaptureFlowSettings; onChange: (next:CaptureFlowSettings)=>void; locked?:boolean;
}) {
  const toggle = (key:'cba'|'ctba'|'crowd', label:string) =>
    <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
      <input type="checkbox" className="accent-primary" checked={value[key]}
        onChange={event=>onChange({...value,[key]:event.target.checked})}/>{label}
    </label>;
  return <fieldset disabled={locked} className="min-w-0 space-y-3 text-xs">
    <label className="inline-flex items-center gap-2 font-medium">
      <input type="checkbox" className="accent-primary" checked={value.version===A45_VERSION}
        onChange={e=>onChange({...e.target.checked ? a45CaptureFlow : initialCaptureFlow})}/>
      方案 A · 45 分钟补充首仓
    </label>
    {value.version===A45_VERSION ? <div className="space-y-1 rounded-md bg-muted/50 p-3 leading-relaxed">
      <p>短窗 CBA、联合 CBA、CTBA 任何一项偏弱时，过去 45 分钟至少出现 3 个其他候选币才可半额入场。原排除条件仍生效。</p>
      <p>正常首仓按 V5 取档。模拟权益回撤达到 20% 时，高低档降为 0.55% 和 0.10%，补充首仓再减半。恢复后回到原档。</p>
      <p className="text-muted-foreground">仅统计此前已收到的候选，排除本币和同刻信号。仅用于模拟盘。需要单仓、20 倍、V5 基础 5%、高档 5.5%、低档 1%。</p>
    </div> : <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {toggle('cba','CBA 衰减否决')}
      <select aria-label="CBA 衰减方案" className="h-8 rounded-md border bg-background px-2"
        value={value.mode} onChange={event=>onChange({...value,mode:event.target.value==='h6'?'h6':'protect'})}>
        <option value="protect">多周期联合 · protect</option>
        <option value="h6">仅短周期 · h6</option>
      </select>
      <span className="text-muted-foreground">{value.mode==='protect'
        ? '12 根偏弱，且 6 根或 18 根至少一个偏弱（30 / 60 / 90 分钟）'
        : '6 根偏弱（30 分钟）'}</span>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {toggle('ctba','CTBA 偏弱否决')}
      <span className="text-muted-foreground">5 分钟趋势买方优势 ≤ 自身 avg₂</span>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {toggle('crowd','市场拥挤度否决')}
      <FishNumberField label="统计窗口（分钟）" value={value.minutes} onChange={minutes=>onChange({...value,minutes})}/>
      <FishNumberField label="其他候选币种数 ≥" value={value.coins} onChange={coins=>onChange({...value,coins})}/>
    </div>
    <p className="leading-relaxed text-muted-foreground">
      任一勾选条件命中即排除。按信号时刻前已收盘的连续 288 根 5 分钟线计算，原值 ≤ 自身 avg₂ 为偏弱。读数不足时跳过该条件。
      拥挤度统计窗口内已收到的原始候选，跨所去重，不含本币和同刻信号。
    </p>
    </>}
  </fieldset>;
}
