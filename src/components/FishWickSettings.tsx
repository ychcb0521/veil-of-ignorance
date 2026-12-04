import { FishSettingsHelp } from './FishSettingsHelp';
import { useId } from 'react';
import { FishCheck } from './FishAlgorithmCard';
import { fishWickWindowBars, MAX_FISH_WICK_HOURS, validateFishDownwardWick, type FishDownwardWick } from '@/lib/fish/downwardWick';

export interface WickDraft { enabled: boolean; duration: string; unit: 'hour' | 'minute'; multiple: string }
export function wickDraftFrom(value: FishDownwardWick): WickDraft {
  const minutes = Math.round(value.hours * 60);
  const useMinutes = !Number.isInteger(value.hours) && Math.abs(value.hours * 60 - minutes) < 1e-9;
  return { enabled:value.enabled, duration:String(useMinutes ? minutes : value.hours), unit:useMinutes ? 'minute' : 'hour', multiple:String(value.atrMultiple) };
}
export function parseWickDraft(draft: WickDraft) {
  return validateFishDownwardWick({enabled:draft.enabled, hours:Number(draft.duration)/(draft.unit === 'hour' ? 1 : 60), atrMultiple:Number(draft.multiple)});
}

const inputClass = 'h-8 w-full rounded-md border border-border/70 bg-background px-2.5 font-mono tabular-nums text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60';

export function FishWickSettings({draft, locked, onChange}: {draft: WickDraft; locked: boolean; onChange: (next: WickDraft) => void}) {
  const durationId = useId();
  const {enabled, duration, unit, multiple} = draft;
  const hours = Number(duration) / (unit === 'hour' ? 1 : 60);
  const barCount = fishWickWindowBars(hours);

  return <fieldset disabled={locked} className="space-y-2.5">
    <div className="flex items-center gap-1">
      <label className="flex items-center gap-2">
        <FishCheck checked={enabled} onChange={event => onChange({...draft, enabled:event.target.checked})} />
        过滤向下大插针
      </label>
      <FishSettingsHelp label="插针过滤说明">
        <p>回看 5 分钟至 {MAX_FISH_WICK_HOURS} 小时，按完整的已收盘 5 分钟 K 线取样。</p>
        <p>开盘价减最低价（含实体和下影）大于前 14 根的平均真实波幅 × 所设倍数，整只标的跳过。</p>
      </FishSettingsHelp>
    </div>
    <div className="grid grid-cols-2 gap-2.5">
      <div className="space-y-1">
        <label className="text-muted-foreground" htmlFor={durationId}>回看时长</label>
        {barCount >= 1 && hours <= MAX_FISH_WICK_HOURS && <span className="ml-2 text-muted-foreground tabular-nums">{barCount} 根</span>}
        <div className="flex gap-1.5">
          <input id={durationId} className={`min-w-0 ${inputClass}`} type="number" step="any" inputMode="decimal" value={duration} onChange={event => onChange({...draft, duration:event.target.value})} />
          <select aria-label="回看时长单位" className="h-8 shrink-0 rounded-md border border-border/70 bg-background px-1 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" value={unit} onChange={event => onChange({...draft, unit:event.target.value === 'minute' ? 'minute' : 'hour'})}>
            <option value="hour">小时</option>
            <option value="minute">分钟</option>
          </select>
        </div>
      </div>
      <label className="space-y-1">
        <span className="text-muted-foreground">插针幅度（ATR 倍数）</span>
        <input className={inputClass} type="number" step="any" inputMode="decimal" value={multiple} onChange={event => onChange({...draft, multiple:event.target.value})} />
      </label>
    </div>
  </fieldset>;
}
