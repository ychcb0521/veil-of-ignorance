import { useRef } from 'react';
import { a45Tiers } from '@/lib/fish/instantA45';
import { A45_FULL_MARGIN_VERSION, isA45Version, a45CaptureFlow, initialCaptureFlow, type CaptureFlowSettings } from '@/lib/fish/captureFlowSettings';
import { FishNumberField } from './FishScanSettingsFields';

const a45Hint = '前 45 分钟内已收到的其他不同候选币 ≥ 3 个，才可半额入场。不含本币和同刻信号，其他排除条件仍生效。';

/** 只展示首仓规则，不向普通指标排除列表追加否决项。 */
export function CapturePreEntryChecks({value}: {value: CaptureFlowSettings}) {
  const fixed = isA45Version(value.version);
  const checks = [
    ['短窗 CBA', '6 根偏弱', fixed || (value.cba && value.mode === 'h6')],
    ['联合 CBA', '12 根偏弱，且（6 根或 18 根偏弱）', fixed || (value.cba && value.mode === 'protect')],
    ['CTBA', '5 分钟原始值 ≤ avg₂', fixed || value.ctba],
  ] as const;
  return <>
    <table aria-label="买前检查" className="w-full text-left text-[11px]">
      <tbody>{checks.map(([name, condition, enabled]) =>
        <tr key={name} className="border-t border-border/50">
          <th scope="row" className="w-24 whitespace-nowrap py-1 pr-3 font-medium">{name}</th>
          <td className="py-1 text-muted-foreground">{condition}</td>
          <td className="w-16 whitespace-nowrap pl-2 text-right">
            <span className={enabled ? 'text-foreground' : 'text-muted-foreground'}>{enabled ? '已启用' : '已关闭'}</span>
          </td>
        </tr>
      )}</tbody>
    </table>
    {fixed && <p className="pb-1 text-[11px] leading-relaxed text-muted-foreground">
      方案 A 仅用于模拟盘。任一项命中时，{a45Hint}
    </p>}
  </>;
}

export function CaptureFlowFields({value=initialCaptureFlow, onChange, locked, checksVisible}: {
  value?: CaptureFlowSettings; onChange: (next:CaptureFlowSettings)=>void; locked?:boolean; checksVisible?:boolean;
}) {
  const lastEnabled = useRef(a45CaptureFlow);
  const tiers = isA45Version(value.version) ? a45Tiers(value.version) : undefined;
  const toggle = (key:'cba'|'ctba'|'crowd', label:string) =>
    <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
      <input type="checkbox" className="accent-primary" checked={value[key]}
        onChange={event=>onChange({...value,[key]:event.target.checked})}/>{label}
    </label>;
  return <fieldset disabled={locked} className="min-w-0 space-y-3 text-xs">
    <label className="inline-flex items-center gap-2 font-medium">
      <input type="checkbox" className="accent-primary" checked={!!tiers}
        onChange={e=>{
          if (!e.target.checked) lastEnabled.current=value;
          onChange({...e.target.checked ? lastEnabled.current : initialCaptureFlow});
        }}/>
      方案 A · 45 分钟补充首仓
    </label>
    {tiers ? <div className="space-y-1 rounded-md bg-muted/50 p-3 leading-relaxed">
      {!checksVisible && <p>方案 A 仅用于模拟盘。短窗 CBA、联合 CBA、CTBA 任一项命中时，{a45Hint}</p>}
      {tiers.sizing === A45_FULL_MARGIN_VERSION
        ? <p>按 V5 取档，账户回撤不降档。补充首仓按当档的一半入场。</p>
        : <p>正常首仓按 V5 取档。模拟权益回撤达到 20% 时，高低档降为 {tiers.reducedWin}% 和 {tiers.reducedLoss.toFixed(2)}%，补充首仓再减半。恢复后回到原档。</p>}
      <p className="text-muted-foreground">需要单仓、20 倍、V5 基础 {tiers.base}%、高档 {tiers.win}%、低档 {tiers.loss}%。</p>
    </div> : <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {toggle('cba','CBA 衰减否决')}
      <select aria-label="CBA 衰减方案" className="h-8 rounded-md border bg-background px-2"
        value={value.mode} onChange={event=>onChange({...value,mode:event.target.value==='h6'?'h6':'protect'})}>
        <option value="protect">多周期联合 · protect</option>
        <option value="h6">仅短周期 · h6</option>
      </select>
      {!checksVisible && <span className="text-muted-foreground">{value.mode==='protect'
        ? '12 根偏弱，且 6 根或 18 根至少一个偏弱（30 / 60 / 90 分钟）'
        : '6 根偏弱（30 分钟）'}</span>}
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {toggle('ctba','CTBA 偏弱否决')}
      {!checksVisible && <span className="text-muted-foreground">5 分钟趋势买方优势 ≤ 自身 avg₂</span>}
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
