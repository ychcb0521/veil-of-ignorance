import { allManualActions, manualLabels, type ManualAction } from '@/lib/fish/manualActions';
import type { InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { MIRROR_I15 } from '@/lib/fish/mirrorISizing';

export function ManualActionPicker({ value, onChange, disabled, plan }: {
  value: ManualAction[]; onChange: (next: ManualAction[]) => void; disabled: boolean; plan?: InstantMonitorSettings['plan'];
}) {
  const reduce = value.includes('reduce'), add = value.includes('add');
  const i15 = plan?.mirrorTakeProfit?.event?.nonProfitExit === MIRROR_I15;
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="text-sm font-medium">托管动作 <span className="text-xs font-normal text-muted-foreground">可多选</span></legend>
    <div className="grid grid-cols-2 gap-2">
      {allManualActions.map(key => <label key={key} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5">
        <input type="checkbox" checked={value.includes(key)} className="size-4 accent-primary"
          onChange={e => onChange(allManualActions.filter(k => k === key ? e.target.checked : value.includes(k)))}/>
        {manualLabels[key]}
      </label>)}
    </div>
    <p className="text-xs text-muted-foreground">{!value.length ? '至少选择一项' :
      [reduce && (i15 ? '减仓后按开仓价下方 1.5% 保护' : '减仓保护按模板'), add && '加仓后按平衡线保护',
       reduce && add && '两线取高', !value.includes('loss') && '未选常规亏损全平'].filter(Boolean).join(' · ')}</p>
    {add && !reduce && plan?.mirrorTakeProfit?.mode === 'event-mirror-v1' &&
      <p className="text-xs text-muted-foreground">该模板需先有镜像减仓成交，单选加仓不会自动减仓。</p>}
  </fieldset>;
}
