import { FishSettingsHelp } from './FishSettingsHelp';
import { FishCheck } from './FishAlgorithmCard';
import { type FishTurnoverSettings } from '@/lib/fish/turnoverSettings';

const inputClass = 'h-8 min-w-0 w-full rounded-md border border-border/70 bg-background px-2.5 font-mono tabular-nums text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50';

export function FishTurnoverSettingsFields({ value, onChange, showUnit }: {
  showUnit?: boolean;
  value: FishTurnoverSettings;
  onChange: (next: FishTurnoverSettings) => void;
}) {
  return <div className="space-y-2">
    <div className="flex items-center gap-1">
      <label className="flex items-center gap-2">
        <FishCheck checked={value.enabled} onChange={event => onChange({ ...value, enabled: event.target.checked })}/>启用成交额过滤
      </label>
      {showUnit && <span className="text-muted-foreground">USDT</span>}
      <FishSettingsHelp label="成交额门槛说明"><p>扫描截止前和信号起点前各检查一次，每次三项均须达标。</p></FishSettingsHelp>
    </div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
      {value.floors.map((floor, index) => <label key={floor.hours} className="grid min-w-0 gap-1">
        <span className="whitespace-nowrap text-muted-foreground">{floor.hours} 小时</span>
        <input aria-label={`${floor.hours} 小时成交额（USDT）`} type="number" inputMode="decimal" step="any" disabled={!value.enabled} value={Number.isFinite(floor.min) ? floor.min : ''}
          className={inputClass} onChange={event => {
            const min = event.target.valueAsNumber;
            onChange({ ...value, floors: value.floors.map((item, at) => at === index ? { ...item, min } : item) });
          }}/>
      </label>)}
    </div>
  </div>;
}
