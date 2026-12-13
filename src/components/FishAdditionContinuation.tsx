import {
  ADDITION_CONTINUATION_VERSION, ADDITION_CONTINUATION_V2, defaultAdditionContinuation, type AdditionContinuationRule,
} from '@/lib/fish/qualityAdditionContinuation';
import { FishSettingsHelp } from './FishSettingsHelp';

type NumericKey = 'bars' | 'minSlope' | 'minRR' | 'feeBps' | 'firstRoundMinRR';
export type ContinuationDraft = Omit<AdditionContinuationRule, NumericKey> &
  Record<Exclude<NumericKey, 'firstRoundMinRR'>, string> & { firstRoundMinRR?: string; saved: boolean };

export function continuationDraft(rule?: AdditionContinuationRule): ContinuationDraft {
  const r = rule ?? defaultAdditionContinuation();
  return {
    version: r.version, saved: !!rule,
    slopeEnabled: !!rule?.slopeEnabled, rewardRiskEnabled: !!rule?.rewardRiskEnabled,
    bars: String(r.bars), minSlope: String(r.minSlope), minRR: String(r.minRR), feeBps: String(r.feeBps),
    ...(r.firstRoundMinRR !== undefined ? { firstRoundMinRR: String(r.firstRoundMinRR) } : {}),
  };
}

export function parseContinuation(d: ContinuationDraft): AdditionContinuationRule {
  const number = (raw: string) => raw.trim() ? Number(raw) : NaN;
  return {
    version: d.version, bars: number(d.bars),
    slopeEnabled: d.slopeEnabled, minSlope: number(d.minSlope),
    rewardRiskEnabled: d.rewardRiskEnabled, minRR: number(d.minRR), feeBps: number(d.feeBps),
    ...(d.firstRoundMinRR !== undefined ? { firstRoundMinRR: number(d.firstRoundMinRR) } : {}),
  };
}

/** The proposed fill and its support are only known after sizing. This check covers every round. */
export function FishAdditionContinuation({ enabled, value, onChange }: {
  enabled: boolean;
  value?: ContinuationDraft;
  onChange: (next: ContinuationDraft | undefined) => void;
}) {
  const d = value ?? continuationDraft();
  const patch = (changes: Partial<ContinuationDraft>) => {
    const next = { ...d, ...changes };
    // An old plan that never opted in must not acquire a version when both boxes are cleared.
    onChange(next.saved || next.slopeEnabled || next.rewardRiskEnabled ? next : undefined);
  };
  const numeric = (key: NumericKey, label: string, disabled: boolean, min?: number, max?: number) =>
    <input type="number" aria-label={label} min={min} max={max} step={key === 'bars' ? 1 : 'any'}
      disabled={!enabled || disabled} value={d[key] ?? ''} title={d[key]} onChange={e => patch({ [key]: e.target.value })}
      className="h-8 shrink-0 rounded-md border border-border/60 bg-background px-2 text-right font-mono text-xs tabular-nums disabled:opacity-50"
      style={{width: `calc(${Math.max(4, d[key]?.length ?? 0)}ch + 3.5rem)`}}/>;
  const toggle = (key: 'slopeEnabled' | 'rewardRiskEnabled', label: string) =>
    <label className="inline-flex items-center gap-1.5">
      <input type="checkbox" aria-label={'启用加仓' + label} checked={d[key]} disabled={!enabled}
        onChange={e => patch({ [key]: e.target.checked })} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"/>
      {label}
    </label>;
  const bars = Number(d.bars), validBars = Number.isInteger(bars) && bars >= 1 && bars <= 280;
  const active = d.slopeEnabled || d.rewardRiskEnabled;
  const split = d.version === ADDITION_CONTINUATION_V2;
  return <fieldset className="min-w-0 space-y-2 rounded-md border border-border/60 bg-background/60 px-3 pb-3 pt-1 text-xs" data-testid="addition-continuation">
    <legend className="px-1 font-medium">长趋势加仓 <span className="font-normal text-muted-foreground">· 全部轮次与分支</span></legend>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <label className="inline-flex flex-wrap items-center gap-1.5">回看 {numeric('bars', '长趋势加仓回看根数', !active, 1, 280)} 根 5 分钟线</label>
      {validBars && <span className="text-muted-foreground">＝{bars * 5} 分钟</span>}
      <FishSettingsHelp label="长趋势加仓说明">
        <p>在计算出拟加仓价 T、新支撑 K 和加仓数量后，检查勾选的条件。任一不达标或历史不足就跳过这次机会，不占用加仓轮次。</p>
        <p>回看 N 个 5 分钟间隔，用 N＋1 个连续已收盘价格。对数斜率为这些价格取自然对数后，按时间做线性回归得到的每根斜率乘 100。</p>
        <p>假设价格再走出同样的正向价差。延续收益风险比为本次新增仓位在该情景下的净收益，除以从 T 回落到 K 的含费损失。只使用当时已知的价格。</p>
        <p>首轮按策略轮次判断，两个分支共用。普通否决后仍按原轮次重试，启用 ATRP 拒加占轮时，首轮被它拦截后直接使用第 2 轮的门槛。</p>
        <p>费率仅用于这项估计，买卖两侧分别计费。5 bp 等于单侧 0.05%。</p>
      </FishSettingsHelp>
    </div>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {toggle('slopeEnabled', '对数斜率')}
      <label className="inline-flex flex-wrap items-center gap-1.5">≥ {numeric('minSlope', '加仓最低对数斜率', !d.slopeEnabled)} % / 5 分钟</label>
    </div>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {toggle('rewardRiskEnabled', '延续收益风险比')}
      <label className="inline-flex flex-wrap items-center gap-1.5">预估单侧费率 {numeric('feeBps', '加仓预估单侧费率（bp）', !d.rewardRiskEnabled, 0)} bp</label>
    </div>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <label className="inline-flex items-center gap-1.5">
        <input type="checkbox" aria-label="启用首轮独立延续收益风险比" checked={split} disabled={!enabled || !d.rewardRiskEnabled}
          onChange={e => patch(e.target.checked
            ? { version: ADDITION_CONTINUATION_V2, firstRoundMinRR: '1.25' }
            : { version: ADDITION_CONTINUATION_VERSION, firstRoundMinRR: undefined })}
          className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"/>
        首轮独立门槛
      </label>
      {split && <label className="inline-flex flex-wrap items-center gap-1.5">
        第 1 轮 ≥ {numeric('firstRoundMinRR', '首轮最低延续收益风险比', !d.rewardRiskEnabled, 0)}
      </label>}
      <label className="inline-flex flex-wrap items-center gap-1.5">
        {split ? '第 2 轮起' : '全部轮次'} ≥ {numeric('minRR', '加仓最低延续收益风险比', !d.rewardRiskEnabled, 0)}
      </label>
    </div>
  </fieldset>;
}
