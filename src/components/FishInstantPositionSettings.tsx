import { ChevronDown } from 'lucide-react';
import { FishSettingsHelp } from './FishSettingsHelp';
import { useEffect, useRef, useState } from 'react';
import { useScreenedInstantPositions } from '@/contexts/FishQualityContext';
import type { useInstantPositionSettings } from '@/hooks/useInstantPositionSettings';
import { DEFAULT_ADAPTIVE_MARGIN, DEFAULT_INSTANT_POSITION, INSTANT_MIRROR_WIN_V2, INSTANT_POSITIVE_NET_V3, INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5, sizeInstantEntry, type InstantPositionSettings } from '@/lib/fish/instantPositionSettings';
import { formatUTC8 } from '@/lib/timeFormat';

type PositionControl = ReturnType<typeof useInstantPositionSettings>;
const inputStyle = 'block w-full rounded-md border bg-background px-3 py-2 font-mono text-sm tabular-nums';

function MarginPreview({ draft, liveBalance }: { draft: InstantPositionSettings; liveBalance?: number }) {
  const { adaptiveMargin, marginPct, leverage } = draft;
  const amount = liveBalance ?? draft.availableUsdt;
  const line = (label: string, pct: number) => {
    const margin = amount * (pct / 100);
    return <p className="break-words tabular-nums">{label}首仓保证金 {margin} USDT · 首仓名义仓位 {margin * leverage} USDT</p>;
  };
  if (!adaptiveMargin) return line(liveBalance == null ? '模拟' : '预计', marginPct);
  const prefix = liveBalance == null ? '模拟' : '币安';
  return <div className="space-y-1 text-xs">
    {line(prefix + '镜像且净赚后', adaptiveMargin.winPct)}
    {line(prefix + '其他全平后', adaptiveMargin.lossPct)}
    {line(prefix + '首笔时', marginPct)}
  </div>;
}

function PositionEditor({ control, onApply, compact }: { compact?:boolean; control: PositionControl; onApply?: (position: InstantPositionSettings) => void }) {
  const instant = useScreenedInstantPositions();
  const calibration = instant?.balanceCalibration;
  const balance = calibration?.ready ? calibration.availableUsdt : undefined;
  const initial = control.settings ?? DEFAULT_INSTANT_POSITION;
  const [funds, setFunds] = useState(String(initial.availableUsdt));
  const [pct, setPct] = useState(String(initial.marginPct));
  const [leverage, setLeverage] = useState(String(initial.leverage));
  const [adaptive, setAdaptive] = useState(!!initial.adaptiveMargin);
  const [winPct, setWinPct] = useState(String((initial.adaptiveMargin ?? DEFAULT_ADAPTIVE_MARGIN).winPct));
  const [lossPct, setLossPct] = useState(String((initial.adaptiveMargin ?? DEFAULT_ADAPTIVE_MARGIN).lossPct));
  const dirtyRef = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (dirtyRef.current) return;
    const next = control.settings ?? DEFAULT_INSTANT_POSITION;
    setFunds(String(next.availableUsdt));
    setPct(String(next.marginPct));
    setLeverage(String(next.leverage));
    setAdaptive(!!next.adaptiveMargin);
    setWinPct(String((next.adaptiveMargin ?? DEFAULT_ADAPTIVE_MARGIN).winPct));
    setLossPct(String((next.adaptiveMargin ?? DEFAULT_ADAPTIVE_MARGIN).lossPct));
  }, [control.settings]);
  const [saving, setSaving] = useState(false);
  const [applyToSimulation, setApplyToSimulation] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const draft: InstantPositionSettings = {
    version: 1, availableUsdt: Number(funds), marginPct: Number(pct), leverage: Number(leverage),
    ...(adaptive ? { adaptiveMargin: { version: INSTANT_SETTLED_MIRROR_V5, winPct: Number(winPct), lossPct: Number(lossPct) } } : {}),
  };
  let size: ReturnType<typeof sizeInstantEntry> | undefined;
  try { size = sizeInstantEntry(draft); } catch { /* Keep incomplete numeric inputs editable. */ }
  const save = async () => {
    setError(''); setNotice('');
    try {
      sizeInstantEntry(draft);
      setSaving(true);
      await control.save(draft);
      if (!mounted.current) return;
      dirtyRef.current = false;
      if (applyToSimulation && onApply) {
        // A research plan has a single fixed initial notional. Never copy a live selection rule into it.
        onApply({ version: 1, availableUsdt: draft.availableUsdt, marginPct: draft.marginPct, leverage: draft.leverage });
      }
      setNotice(applyToSimulation && onApply ? '仓位设置已保存。当前模拟方案已填入，保存方案后生效。' : '仓位设置已保存，下次入选时生效。');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败'); }
    finally { setSaving(false); }
  };
  const edit = () => { dirtyRef.current = true; setError(''); setNotice(''); };
  const marginHelp = <>
      <p className="text-xs text-muted-foreground">方案 D 只看入选前最近一笔已全平交易。该笔有镜像减仓成交，且全平净额大于零，才用高档。</p>
      <p className="text-xs text-muted-foreground">报表持平和加仓不影响判断。没有镜像成交、净亏或净额为零均用低档。</p>
      <p className="text-xs text-muted-foreground">没有已全平记录时用基础比例。镜像成交不单独算赢，连续盈亏不叠加。</p>
      <p className="text-xs text-muted-foreground">使用币安校准资金时，实盘和模拟共用当前连接的实盘结果。纯模拟使用本机模拟结果。旧版页面继续使用原设置。</p>
  </>;
  return <fieldset disabled={saving} className="mt-3 min-w-0 space-y-3">
    <label className="inline-flex items-center gap-2 font-medium">
      <input type="checkbox" checked={adaptive} onChange={e => { edit(); setAdaptive(e.target.checked); }}/>
      按上一笔盈亏调整首仓保证金
    </label>
    {compact && <FishSettingsHelp label="方案 D 保证金说明">{marginHelp}</FishSettingsHelp>}
    {adaptive && <div className="space-y-2 rounded-md border border-primary/30 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>镜像且净赚后保证金比例（%）<input className={inputStyle} type="number" min="0" max="100" step="any" value={winPct} onChange={e => { edit(); setWinPct(e.target.value); }}/></label>
        <label>其他全平后保证金比例（%）<input className={inputStyle} type="number" min="0" max="100" step="any" value={lossPct} onChange={e => { edit(); setLossPct(e.target.value); }}/></label>
      </div>
      {!compact && marginHelp}
    </div>}
    <div className="grid gap-3 sm:grid-cols-3">
      <label>模拟可用资金（USDT）<input className={inputStyle} type="number" min="0" step="any" value={funds} onChange={e => { edit(); setFunds(e.target.value); }}/></label>
      <label>{adaptive ? '基础保证金比例（%）' : '首仓保证金比例（%）'}<input className={inputStyle} type="number" min="0" max="100" step="any" value={pct} onChange={e => { edit(); setPct(e.target.value); }}/></label>
      <label>持仓杠杆（倍）<input className={inputStyle} type="number" min="1" max="125" step="1" value={leverage} onChange={e => { edit(); setLeverage(e.target.value); }}/></label>
    </div>
    <div className="rounded-md bg-muted/50 p-3 tabular-nums">
      <div className="flex flex-wrap items-center gap-1"><p>币安已校准可用资金 {balance != null ? balance + ' USDT' : calibration?.issue || (instant?.usdtFollow?.connected ? '正在校准…' : '未连接')}</p>
        <FishSettingsHelp label="实盘资金校准说明"><p>首次连接时初始化实盘金额，此后在实盘战役全部平仓后更新。新开仓直接使用已校准金额；模拟资金可单独设定。</p></FishSettingsHelp>
      </div>
      {calibration?.balanceObservedAt && <p className="text-xs text-muted-foreground">校准时间 {formatUTC8(calibration.balanceObservedAt)}（UTC+8）</p>}
      {balance != null && size && <MarginPreview draft={draft} liveBalance={balance}/>}
      {instant?.usdtFollow?.connected && calibration && <button type="button" className="mt-1 rounded border px-2 py-1 text-xs disabled:opacity-40" disabled={calibration.refreshing}
        onClick={() => void calibration.refresh()}>{calibration.refreshing ? '正在校准…' : '重新校准实盘金额'}</button>}
    </div>
    {size ? <MarginPreview draft={draft}/> : <p className="text-muted-foreground">仓位参数填写完整后显示首仓金额。</p>}
    {onApply && <label className="flex items-center gap-2"><input type="checkbox" checked={applyToSimulation} onChange={e => setApplyToSimulation(e.target.checked)}/>同时填入当前模拟方案{adaptive && '（只填入基础比例对应的固定仓位）'}</label>}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="rounded border px-3 py-1.5" onClick={() => { edit(); setFunds(String(DEFAULT_INSTANT_POSITION.availableUsdt)); setNotice('模拟资金已重置，保存后生效。'); }}>重置模拟资金</button>
      {balance != null && balance > 0 && <button type="button" className="rounded border px-3 py-1.5" onClick={() => { edit(); setFunds(String(balance)); setNotice('已填入币安余额，保存后生效。'); }}>以币安余额重置模拟资金</button>}
      <button type="button" className="rounded bg-primary px-3 py-1.5 text-primary-foreground" onClick={() => void save()}>{saving ? '正在保存…' : '保存仓位设置'}</button>
    </div>
    {notice && <p role="status">{notice}</p>}{(error || control.issue) && <p role="alert" className="text-destructive">{error || control.issue}</p>}
  </fieldset>;
}

export function FishInstantPositionSettings({ control, onApply, compact }: { compact?:boolean; control?: PositionControl; onApply?: (position: InstantPositionSettings) => void }) {
  const [open, setOpen] = useState(false);
  const refresh = control?.refresh;
  useEffect(() => {
    void refresh?.();
  }, [refresh]);
  if (!control) return null;
  return <section className="fish-size-settings rounded-md border p-2 text-sm">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}
      className="inline-flex items-center gap-1.5 rounded-sm py-1 align-middle font-medium hover:text-primary focus-visible:ring-2 focus-visible:ring-primary">
      通用仓位<ChevronDown aria-hidden="true" className={open?'h-4 w-4 rotate-180':'h-4 w-4 text-muted-foreground'}/>
    </button>
    <span className="ml-3 text-xs text-muted-foreground">{control.settings?.adaptiveMargin
      ? control.settings.adaptiveMargin.version === INSTANT_SETTLED_MIRROR_V5
        ? <>方案 D · 镜像且净赚后 {control.settings.adaptiveMargin.winPct}% · 其他全平后 {control.settings.adaptiveMargin.lossPct}% · 首笔 {control.settings.marginPct}%</>
        : <>{control.settings.adaptiveMargin.version === INSTANT_MIRROR_WIN_V2 ? '含镜像成交' : control.settings.adaptiveMargin.version === INSTANT_REPORT_FLAT_V4 ? '全平净额 · 报表持平用亏损档' : '仅全平净额'} · 盈利后 {control.settings.adaptiveMargin.winPct}% · {control.settings.adaptiveMargin.version === INSTANT_POSITIVE_NET_V3 || control.settings.adaptiveMargin.version === INSTANT_REPORT_FLAT_V4 ? '亏损或平手后' : '亏损后'} {control.settings.adaptiveMargin.lossPct}% · 基础 {control.settings.marginPct}%</>
      : <>币安可用余额 × {control.settings?.marginPct ?? '—'}%</>} · {control.settings?.leverage ?? '—'} 倍杠杆</span>
    {open && <PositionEditor compact={compact} key={control.owner} control={control} onApply={onApply}/>}
  </section>;
}
