import { FishSettingsHelp } from './FishSettingsHelp';
import { DBL5_MIRROR_MODE, LIVE_FEE_MIRROR } from '@/lib/fish/qualityMirror';
import type { QualityMirrorTakeProfit } from '@/lib/fish/qualityMirror';
export interface MirrorDraft { enabled: boolean; gainPct: string; sellPct: string; liveSizing?: QualityMirrorTakeProfit['liveSizing']; mode?: QualityMirrorTakeProfit['mode'] }
export const mirrorDraft = (rule: QualityMirrorTakeProfit): MirrorDraft => ({enabled:rule.enabled,gainPct:String(rule.gainPct),sellPct:String(rule.sellPct),...(rule.liveSizing ? {liveSizing:rule.liveSizing} : {}),...(rule.mode?{mode:rule.mode}:{})});
export function parseMirrorDraft(draft: MirrorDraft): QualityMirrorTakeProfit {
  const gain=draft.gainPct.trim()?Number(draft.gainPct):NaN,sell=draft.sellPct.trim()?Number(draft.sellPct):NaN;
  return {enabled:draft.enabled,...(draft.enabled && !draft.mode && draft.liveSizing ? {liveSizing:draft.liveSizing} : {}),...(draft.mode?{mode:draft.mode}:{}),gainPct:draft.mode?5:!draft.enabled && !(gain>0 && Number.isFinite(gain))?5:gain,sellPct:!draft.enabled && !(sell>0 && sell<=100)?50:sell};
}
const field='h-8 w-20 rounded-md border border-border/60 bg-background px-2 text-right font-mono text-xs tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40';
export function FishQualityMirrorEditor({draft,setDraft,additionEnabled=false,holdingLedger=false}:{draft:MirrorDraft;setDraft:(draft:MirrorDraft)=>void;additionEnabled?:boolean;holdingLedger?:boolean}) {
  const feeSizing = draft.enabled && !draft.mode && draft.liveSizing === LIVE_FEE_MIRROR;
  return <section className="space-y-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-3" data-testid="quality-mirror-editor">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-1">
        <h4 className="text-xs font-medium">镜像平衡减仓策略</h4>
        <FishSettingsHelp label="镜像平衡减仓说明">
          <p>上涨时兑现一部分，余仓继续监测。每笔持仓仅触发一次。</p>
          {draft.mode && <p>建仓时取最近的 DBL-5 防守线或急拉线。新线确认后，以新线和原开仓价重新计算触发价。</p>}
          <p>模拟按止盈限价成交，跳空高开超过门槛时按开盘价成交。同一分钟触及止损和止盈且先后不明时，按止损先成交。</p>
          <p>卖出比例按初始币数计算，设为 100% 时全部卖出。余仓沿用原卖出算法、确认周期、否决条件、买入价和阈值。</p>
          {draft.enabled && !draft.mode && <p>启用手续费保本量减仓时，币安实盘按镜像后的自由静态回撤计算减仓量，模拟仍用填写的卖出比例。</p>}
          {holdingLedger && <p>通用持仓账允许先加仓后镜像。卖出数量与成本按当时各笔实际持仓占比分配，部分减仓最多卖出现有可卖币数，100% 卖出当时全部实际持仓。尚未成交的镜像不提供落袋预算。</p>}
          <p>回撤按持仓期间的价格路径计算。总盈亏 = 镜像减仓已兑现盈亏 + 余仓盈亏。回报率 = 总盈亏 ÷ {additionEnabled ? '累计投入' : '开仓总金额'}。未触发时沿用原计算。</p>
          <p>设置应用后生效，历史结果保留。</p>
        </FishSettingsHelp>
      </div>
      <label className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <input type="checkbox" aria-label="启用镜像平衡减仓策略" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"/>启用
      </label>
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px]">
      <select aria-label="镜像平衡减仓触发方式" disabled={!draft.enabled} value={draft.mode??''} onChange={e=>setDraft({...draft,mode:e.target.value?DBL5_MIRROR_MODE:undefined})}>
        <option value="">固定涨幅</option><option value={DBL5_MIRROR_MODE}>DBL-5 反推触发价</option>
      </select>
      {!draft.mode && <label className="inline-flex items-center gap-2 text-muted-foreground">相对买入价上涨
        <input aria-label="镜像平衡减仓涨幅" type="number" min="0" step="any" disabled={!draft.enabled} value={draft.gainPct} onChange={e=>setDraft({...draft,gainPct:e.target.value})} className={field+' text-foreground'}/> %
      </label>}
      <label className="inline-flex items-center gap-2 text-muted-foreground">{feeSizing ? '模拟卖出初始币数' : '卖出初始币数'}
        <input aria-label="镜像平衡减仓卖出百分比" type="number" min="0" max="100" step="any" disabled={!draft.enabled} value={draft.sellPct} onChange={e=>setDraft({...draft,sellPct:e.target.value})} className={field+' text-foreground'}/> %
      </label>
    </div>
    {draft.enabled && !draft.mode && <label className="flex items-center gap-2 text-[11px]">
      <input type="checkbox" checked={feeSizing} onChange={e=>setDraft({...draft,liveSizing:e.target.checked ? LIVE_FEE_MIRROR : undefined})}/>
      币安实盘按手续费保本量减仓
    </label>}
  </section>;
}
