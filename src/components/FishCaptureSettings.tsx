import { FishCheck } from './FishAlgorithmCard';

export function FishCaptureOpenSettings({ value, onChange }: { value: boolean; onChange: (expanded: boolean) => void }) {
  return <label className="flex items-center gap-2">
    <FishCheck checked={value} onChange={event => onChange(event.target.checked)} />
    进入「渔」时默认展开捕捞
  </label>;
}
