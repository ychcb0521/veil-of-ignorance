import { FishSettingsHelp } from './FishSettingsHelp';
import { isSelectedL0, L0_DBL5, L0_DRAWDOWN } from '@/lib/fish/qualityVeto';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { LIVE_ADDITION_V2 } from '@/lib/fish/usdtLiveAddition';
import { isLiveEntryVersion, LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';
import {FishRunTimeChoices} from './FishRunTimeChoices';
import {additionExitKeys,additionExitForRound,buildRoundExits,validateQualityAddition} from '@/lib/fish/qualityAddition';
import {FishQualityHardStopStagesEditor} from './FishQualityHardStopStagesEditor';
import {FishQualityStopOverview,stopOverviewInputFromDraft} from './FishQualityStopOverview';
import {FishHoldingImpulse1115Settings} from './FishHoldingImpulse1115Settings';
import {validateHoldingImpulse1115Rule,type HoldingImpulse1115Rule} from '@/lib/fish/holdingImpulse1115Classification';
import type {QualityTemplateName} from '@/lib/fish/qualityTemplateNames';
import { ArrowRightCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Popover, PopoverTrigger } from '@/components/ui/popover';
import { FishPopoverContent as PopoverContent } from './FishPopoverContent';
import { SettingsImageButton, useSettingsImageCapture } from './SettingsImageExport';
import { HOLDING_LEDGER_ADDITION_VERSION } from '@/lib/fish/qualityHoldingLedger';
import type { QualityMonitorTimeBasis } from '@/lib/fish/qualityAdmissionTime';
import type { FishQualityStudy } from '@/lib/fish/quality';
import { prepareQualityRouterDraft } from '@/lib/fish/qualityRouterDraft';
import { isRaceRouter, raceAttackFromRound, routerNextOrdinal, routerOrdinal, routerPrefixText } from '@/lib/fish/qualityPlanRouter';
import { FishQualityMonitorSettingsView } from './FishQualityMonitorSettingsView';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { FishQualitySellPlansEditor, TemplatePicker, type SellPlansDraftView } from './FishQualitySellPlansEditor';
import { activeQualityPlanTemplates } from '@/lib/fish/qualityPlanTemplates';
import { validateQualitySellStages } from '@/lib/fish/qualitySellStages';
import type { VetoStagesDraft } from './FishQualityVetoStagesEditor';
import { validateQualityVetoStages } from '@/lib/fish/qualityVetoStages';
import { recoverableQualityPlans, readSavedQualityPlans } from '@/lib/fish/qualitySavedPlans';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { FishQualityAdditionEditor, additionDraft, parseAdditionDraft, parseAdditionSellStages } from './FishQualityAdditionEditor';
import { FishQualityMirrorEditor, mirrorDraft, parseMirrorDraft } from './FishQualityMirrorEditor';
import { defaultQualityMirror, validateQualityMirror } from '@/lib/fish/qualityMirror';
import { FishQualityHoldingVetoEditor } from './FishQualityHoldingVetoEditor';
import { FishQualityInfo } from './FishQualityModule';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { hasQualityExit, type QualityGroup } from '@/lib/fish/quality';
import { holdingVetoDraft, planHoldingVetoDraft, parseHoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { FishIndicatorEntryVetoFields } from './FishIndicatorEntryVetoFields';
import { parseIndicatorVetoRows, indicatorVetoDrafts, type IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import { FishInstantPositionSettings } from './FishInstantPositionSettings';
import { sizeInstantEntry } from '@/lib/fish/instantPositionSettings';
import { FishQualityPositionManagement, positionManagementDraft, parsePositionManagement, type PositionManagementDraft } from './FishQualityPositionManagement';
import { qualityPositionSize } from '@/lib/fish/qualityPositionManagement';

const EMPTY_PLANS: readonly QualityGroup[] = [];
const field = 'h-7 min-w-0 rounded-md border border-transparent bg-muted/50 px-2 text-[11px] outline-none hover:bg-muted focus-visible:border-ring/60';
const button = 'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40';

/**
 * 【用户要求】2026-10-27「持仓监测中也需要一个条件设置」「持仓一票否决卖出其实隶属于持仓监测」：
 * 这套卖出方案的持仓一票否决在这里设（观察时长已于 0d3dc61c 从界面移除，不放回来）。
 */
type MonitorDraft = { payoffRiskVersion?:QualityGroup['payoffRiskVersion']; nativeStopVersion?:QualityGroup['nativeStopVersion']; liveAdditionVersion?:QualityGroup['liveAdditionVersion']; liveEntryVersion?:QualityGroup['liveEntryVersion']; impulse1115Classification?:HoldingImpulse1115Rule; addition: ReturnType<typeof additionDraft>; mirror: ReturnType<typeof mirrorDraft>; vetoes: ReturnType<typeof holdingVetoDraft>;vetoStages:VetoStagesDraft };
const monitorDraftOf = (plan: QualityGroup): MonitorDraft => ({ payoffRiskVersion:plan.payoffRiskVersion, ...(plan.nativeStopVersion?{nativeStopVersion:plan.nativeStopVersion}:{}), ...(plan.liveAdditionVersion?{liveAdditionVersion:plan.liveAdditionVersion}:{}), ...(plan.liveEntryVersion?{liveEntryVersion:plan.liveEntryVersion}:{}), ...(plan.impulse1115Classification?{impulse1115Classification:structuredClone(plan.impulse1115Classification)}:{}), addition: additionDraft(plan.addition, plan.sellStages), mirror: mirrorDraft(plan.mirrorTakeProfit ?? { ...defaultQualityMirror(), enabled: false }), vetoes: planHoldingVetoDraft(plan.holdingVetoes),vetoStages:{enabled:!!plan.vetoStages?.length,mode:plan.vetoStageMode??'overlay',peakBasis:plan.vetoPeakBasis??'stage',stages:(plan.vetoStages??[]).map(s=>({afterAdditions:String(s.afterAdditions),conditions:holdingVetoDraft(s.conditions)}))} });
const monitorBaseKey = (plan: QualityGroup) => JSON.stringify([plan.payoffRiskVersion,plan.nativeStopVersion??null,plan.liveAdditionVersion??null,plan.liveEntryVersion??null,plan.holdingVetoes,plan.mirrorTakeProfit,plan.addition,plan.sellStages,plan.vetoStages,plan.vetoStageMode,plan.vetoPeakBasis,...(plan.impulse1115Classification?[plan.impulse1115Classification]:[])]);
function parseMonitorDraft(draft: MonitorDraft, definitions: Parameters<typeof parseAdditionDraft>[1]) {
  if(draft.impulse1115Classification)validateHoldingImpulse1115Rule(draft.impulse1115Classification);
  const holdingVetoes = parseHoldingVetoDraft(draft.vetoes,definitions), mirrorTakeProfit = parseMirrorDraft(draft.mirror), addition = parseAdditionDraft(draft.addition,definitions), sellStages = parseAdditionSellStages(draft.addition,definitions);
  const vetoStages=draft.vetoStages.enabled?draft.vetoStages.stages.map(s=>({afterAdditions:s.afterAdditions.trim()?Number(s.afterAdditions):NaN,conditions:parseHoldingVetoDraft(s.conditions,definitions)})).sort((a,b)=>a.afterAdditions-b.afterAdditions):undefined;
  if(draft.vetoStages.enabled&&!vetoStages?.length)throw Error('请添加至少一个一票条件切换阶段');
  const staged={vetoStages,vetoStageMode:draft.vetoStages.mode,vetoPeakBasis:draft.vetoStages.peakBasis};validateQualityVetoStages({...staged,addition});
  validateQualitySellStages({sellStages,addition});validateQualityMirror(mirrorTakeProfit); return { payoffRiskVersion:draft.payoffRiskVersion, nativeStopVersion:draft.nativeStopVersion, liveAdditionVersion:draft.liveAdditionVersion, liveEntryVersion:draft.liveEntryVersion, holdingVetoes, mirrorTakeProfit, addition, sellStages,...staged,impulse1115Classification:draft.impulse1115Classification };
}
function HoldingMonitorEditor({ ready, plan, draft, setDraft, save, error, allDirty, count, displayName=plan.label, hideSave = false }: {
  ready: boolean; plan: QualityGroup; draft: MonitorDraft; setDraft: (draft: MonitorDraft) => void;
  save: () => void; error: string; allDirty: boolean; count: number; displayName?:string; hideSave?: boolean;
}) {
  return <div className="space-y-3" data-testid="quality-monitor-editor" data-plan-id={plan.id}>
    <div className="flex items-center gap-1.5"><p className="text-xs font-medium">持仓监测 · {displayName}</p><FishQualityInfo label="持仓监测说明"><p>买入之后依次是：① 组合算法（上方卡片）→ ② 镜像平衡减仓 → ③ 加仓细节 → ④ 硬性终止。各项分别保存在对应方案中；切换方案保留本次填写，保存时一起保存。</p></FishQualityInfo></div>
    <FishQualityMirrorEditor draft={draft.mirror} setDraft={mirror => setDraft({...draft,mirror})} additionEnabled={draft.addition.enabled} holdingLedger={draft.addition.positionVersion===HOLDING_LEDGER_ADDITION_VERSION}/>
    <section className="space-y-2 rounded-lg border border-border/60 p-3">
      <div className="flex flex-wrap items-center gap-1">
        <label className="flex flex-wrap items-center gap-3 text-xs font-medium">
          L0 选择
          <select className={field} value={isSelectedL0(draft.payoffRiskVersion) ? draft.payoffRiskVersion : ''}
            onChange={event => setDraft({...draft, payoffRiskVersion: isSelectedL0(event.target.value) ? event.target.value : isSelectedL0(plan.payoffRiskVersion) ? undefined : plan.payoffRiskVersion})}>
            <option value="">沿用原方案</option>
            <option value={L0_DRAWDOWN}>限制静态最大回撤</option>
            <option value={L0_DBL5}>DBL-5 线</option>
          </select>
        </label>
        <FishSettingsHelp label="L0 计算说明"><p>{draft.payoffRiskVersion===L0_DRAWDOWN
          ? 'L0 = 首仓名义金额 × 首仓限制静态最大回撤比例。'
          : draft.payoffRiskVersion===L0_DBL5
          ? 'L0 = 首仓数量 ×（买入价 − 首仓 DBL-5 执行线）。多条有效线取买入价下方最近的一条。'
          : '沿用此方案已有的盈亏比计算规则。'}{isSelectedL0(draft.payoffRiskVersion) && ' 盈亏比和盈亏比止盈共用开仓时确定的 L0。'}</p></FishSettingsHelp>
      </div>
    </section>
    <section className="space-y-2 rounded-lg border border-border/60 p-3" data-testid="quality-native-stop">
      <div className="flex flex-wrap items-center gap-1">
        <label className="flex items-center gap-2 text-xs font-medium">
          币安实盘止损
          <select aria-label="币安实盘止损口径" className="h-7 rounded border border-border bg-background px-1 text-xs"
            value={draft.nativeStopVersion ?? ''}
            onChange={event => setDraft({...draft, nativeStopVersion: (event.target.value || undefined) as MonitorDraft['nativeStopVersion']})}>
            {!draft.nativeStopVersion && <option value="" disabled>原口径（按阶段单一参照 · 已保存旧配置）</option>}
            {draft.nativeStopVersion===NATIVE_STOP_TIGHTEST_VERSION && <option value={NATIVE_STOP_TIGHTEST_VERSION} disabled>取最小损失参照（v2，含加仓保本底线 · 已保存旧配置）</option>}
            <option value={NATIVE_STOP_TEMPLATE_LINES_VERSION}>取模板卖出线（v3，保本线不作止损）</option>
          </select>
        </label>
        <FishSettingsHelp label="交易所止损说明"><p>{draft.nativeStopVersion===NATIVE_STOP_TEMPLATE_LINES_VERSION
          ? '保本线只用于加仓定量，不作为止损依据；保本线＋冗余才组成止损线。交易所止损单每次核对时，只在模板卖出线里取最高一条：当下阶段生效的触碰型箱体卖出线（含 DBL-5，已扣各自设定的冗余；标「镜像前」的只在镜像前、「镜像后」与镜像后保护只在镜像后）、静态回撤线、镜像后自由静态最大回撤线。加仓保本底线不挂交易所。同一阶段内只上移；镜像成交或加仓换阶段时按新阶段的模板线重新取。需要收盘确认的线不挂交易所，仍由网页端收盘后触发。需要本机执行端更新到支持此项的版本。'
          : draft.nativeStopVersion===NATIVE_STOP_TIGHTEST_VERSION
          ? '交易所止损单每次核对时，在最新已确认的触碰型箱体线（含 DBL-5）、静态回撤线、镜像后自由静态最大回撤线、加仓保底价中取最高一条，只上移、不下调。需要收盘确认的线不挂交易所，仍由网页端收盘后触发。需要本机执行端更新到支持此项的版本。'
          : '沿用原口径：首仓按开仓时冻结的止损线，镜像成交后改用自由静态最大回撤线，加仓后改用加仓保底价。'}</p></FishSettingsHelp>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <label className="flex items-center gap-2 text-xs font-medium">
          <input type="checkbox" checked={draft.liveAdditionVersion===LIVE_ADDITION_V2}
            onChange={event => setDraft({...draft, liveAdditionVersion: event.target.checked ? LIVE_ADDITION_V2 : undefined})}/>
          币安实盘加仓：完整执行
        </label>
        <FishSettingsHelp label="实盘加仓说明"><p>{draft.liveAdditionVersion===LIVE_ADDITION_V2
          ? '加仓补单有效期延长到信号后 5 分钟：超过 120 秒后，卖一价须不高于信号价 1% 且高于本轮支撑线，否则继续等待；执行端未见镜像实际成交时等待镜像成交；实盘风险预算小于方案金额时按缩小后的额度加仓。等待期间网页端的后续监测会暂停到加仓完成或作废，交易所止损照常保护。需要本机执行端更新到支持此项的版本。'
          : '沿用原口径：信号后 120 秒内未送达、执行端未见镜像实际成交、或实盘风险预算小于方案金额，本轮加仓跳过。'}</p></FishSettingsHelp>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <label className="flex items-center gap-2 text-xs font-medium">
          币安实盘首仓有效期
          <select className="h-7 rounded border bg-background px-1.5 text-xs" aria-label="币安实盘首仓有效期" value={draft.liveEntryVersion ?? ''}
            onChange={event => setDraft({...draft, liveEntryVersion: isLiveEntryVersion(event.target.value) ? event.target.value : undefined})}>
            {!draft.liveEntryVersion && <option value="" disabled>捕到起 120 秒（原口径 · 已保存旧配置）</option>}
            <option value={LIVE_ENTRY_V2}>入选起 120 秒（v2，超时限价 +1%）</option>
            {draft.liveEntryVersion===LIVE_ENTRY_V3 && <option value={LIVE_ENTRY_V3} disabled>捕到起 300 秒（v3 · 已保存旧配置）</option>}
            {draft.liveEntryVersion===LIVE_ENTRY_V4 && <option value={LIVE_ENTRY_V4} disabled>入选起 300 秒（v4，满 300s 限价 +3% · 已保存旧配置）</option>}
            <option value={LIVE_ENTRY_V5}>捕到起 300 秒（v5，限价上限 +2.5%）</option>
          </select>
        </label>
        <FishSettingsHelp label="实盘首仓说明"><p>{draft.liveEntryVersion===LIVE_ENTRY_V2
          ? '首仓有效期从入选确认起算 120 秒：捕捞整轮扫描、逐条直接入选或筛选排队造成的延迟不再让实盘错过。首次捕到后超过 120 秒才下单时，卖一价须不高于模拟盘入场价 1%，否则在有效期内继续等待；首次捕到至入选确认超过 30 分钟的信号仍只进模拟盘。需要本机执行端更新到支持此项的版本。'
          : draft.liveEntryVersion===LIVE_ENTRY_V5
          ? '首仓有效期从首次捕到起算 300 秒，且全程卖一价须不高于模拟盘入场价 +2.5%（更便宜照买），超过 +2.5% 不追高、在有效期内继续等待；首次捕到至入选确认超过 300 秒的信号只进模拟盘。旧执行端仍按 120 秒处理。'
          : draft.liveEntryVersion===LIVE_ENTRY_V3
          ? '首仓有效期从首次捕到起算 300 秒；首次捕到至入选确认超过 300 秒的信号只进模拟盘。需要本机执行端 1049 及以后；旧执行端仍按 120 秒处理。'
          : draft.liveEntryVersion===LIVE_ENTRY_V4
          ? '首仓有效期从入选确认起算 300 秒。首次捕到满 300 秒后，卖一价须不高于模拟盘入场价 3%（更便宜照买），否则在有效期内继续等待；从首次捕到起最多等 30 分钟，首次捕到至入选确认超过 30 分钟的信号只进模拟盘。需要本机执行端 1049 及以后；旧执行端仍按 v2 的 120 秒、1% 处理。'
          : '沿用原口径：首次捕到至入选确认须在 120 秒内，否则只进模拟盘，实盘不开首仓。'}</p></FishSettingsHelp>
      </div>
    </section>
    <FishQualityAdditionEditor positionExtra={<FishHoldingImpulse1115Settings compact value={draft.impulse1115Classification} onChange={value=>setDraft({...draft,impulse1115Classification:value})}/>} stickyRounds onRemoveRound={(addition,vetoStages)=>setDraft({...draft,addition,vetoStages:vetoStages??draft.vetoStages})} draft={draft.addition} setDraft={addition => setDraft({...draft,addition})} vetoStages={draft.vetoStages} setVetoStages={vetoStages=>setDraft({...draft,vetoStages})} initialVetoes={draft.vetoes}/>
    <section className="space-y-2 rounded-lg border border-destructive/20 bg-destructive/[0.02] p-3" data-testid="quality-hard-stop"><div className="flex items-center gap-1.5"><h4 className="text-xs font-medium">④ 硬性终止</h4><span className="text-[10px] text-muted-foreground">任一条件触发即清仓</span><FishQualityInfo label="硬性终止说明"><p>与「加仓细节 · 卖出」并列：硬性终止的任一启用条件、或某次加仓的卖出条件，任何一个先达标，都立即卖出全部仓位（含各次加仓买入的部分），不等普通卖出算法。某次加仓后另加或收紧的否决条件，在「③ 加仓细节 · 卖出」里按次设置。</p></FishQualityInfo></div>
      <FishQualityHardStopStagesEditor draft={draft.vetoes} setDraft={vetoes => setDraft({...draft,vetoes})}/>
    </section>
    <FishQualityStopOverview plan={stopOverviewInputFromDraft(plan,draft)}/>
    {!hideSave && <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5"><SettingsImageButton/><button type="button" disabled={!ready} onClick={save} className="h-7 rounded-md bg-primary px-2.5 text-[11px] text-primary-foreground disabled:opacity-40">{allDirty ? `保存全部 ${count} 套方案` : `保存到「${displayName}」`}</button></div>}
    {error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
  </div>;
}
/** Editing one section must not rebuild the frozen formulas/settings in the other sections. */
function parseChangedMonitorDraft(plan: QualityGroup, draft: MonitorDraft, definitions: Parameters<typeof parseAdditionDraft>[1]) {
  const original = monitorDraftOf(plan), parsed = parseMonitorDraft(draft, definitions);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if(same(draft.impulse1115Classification,original.impulse1115Classification)){
    if(plan.impulse1115Classification)parsed.impulse1115Classification=plan.impulse1115Classification;
    else delete parsed.impulse1115Classification;
  }
  if (same(draft.mirror, original.mirror)) parsed.mirrorTakeProfit = plan.mirrorTakeProfit;
  if (same(draft.vetoes, original.vetoes)) parsed.holdingVetoes = plan.holdingVetoes;
  if (same(draft.vetoStages, original.vetoStages)) {
    parsed.vetoStages = plan.vetoStages; parsed.vetoStageMode = plan.vetoStageMode; parsed.vetoPeakBasis = plan.vetoPeakBasis;
  }
  if (same(draft.addition, original.addition)) { parsed.addition = plan.addition; parsed.sellStages = plan.sellStages; return parsed; }
  if (plan.addition && parsed.addition) {
    if (parsed.addition.continuation && same({...draft.addition, continuation: undefined}, {...original.addition, continuation: undefined})) {
      // The global sizing check must not rebuild historical per-round timing or exit fields.
      parsed.addition = { ...plan.addition, continuation: parsed.addition.continuation };
      validateQualityAddition(parsed.addition);
      parsed.sellStages = plan.sellStages;
      return parsed;
    }
    const restoreAdditionField=<K extends keyof NonNullable<QualityGroup['addition']>>(key:K)=>{
      if (plan.addition![key] === undefined) delete parsed.addition![key];
      else parsed.addition![key]=plan.addition![key];
    };
    if (plan.addition.quantityMode === 'calculator') {
      // Keep the saved shared rule as the fallback even when the first tab is edited.
      const edited = parsed.addition;
      const count = Number(draft.addition.maxRounds);
      const exits = Array.from({length:count}, (_,i) => {
        const current = i ? draft.addition.otherRounds[i-1] : draft.addition;
        const previous = i ? original.addition.otherRounds[i-1] : original.addition;
        return current && previous && additionExitKeys.every(key => same(current[key],previous[key]))
          ? additionExitForRound(plan.addition!,i+1) : additionExitForRound(edited,i+1);
      });
      const roundExits = buildRoundExits(plan.addition,exits);
      const timingDraft=(value:typeof draft.addition)=>JSON.stringify(value,(key,item)=>
        additionExitKeys.some(field=>field===key)?undefined:item);
      if (timingDraft(draft.addition) === timingDraft(original.addition)) {
        // An exit-only edit also preserves historical timing, sizing and unlimited repeats.
        parsed.addition={...plan.addition};
        if (roundExits) parsed.addition.roundExits=roundExits; else delete parsed.addition.roundExits;
        parsed.sellStages=plan.sellStages;
        return parsed;
      }
      for (const key of additionExitKeys) restoreAdditionField(key);
      if (roundExits) edited.roundExits=roundExits; else delete edited.roundExits;
    }
    const roundKeys = Object.keys({ ...additionDraft().otherRounds[0], time: undefined, savedCondition: undefined }).filter(k => !['sellSwitch','supportReduction','geometricLock','breakevenFloor','kStopVersion'].includes(k));
    const roundDraftAt = (d: MonitorDraft, i: number) => { const value = i ? d.addition.otherRounds[i - 1] : d.addition; return value ? Object.fromEntries(roundKeys.map(k => [k, value[k]])) : undefined; };
    const oldFirst = plan.addition.rounds?.[0];
    if (oldFirst && same(roundDraftAt(draft, 0), roundDraftAt(original, 0))) {
      // Preserve the first-round fields duplicated on the root addition rule as well.
      for (const key of ['source','structure','impulsePosition','impulse1115Position','classifiedImpulsePositions','stricterPct','condition','conditions','prerequisites','indicatorIncrease','minGainPct','entryBufferAtr','supportOffsetAtr','entryDistanceAtr','gainBasis','entryVetoes','detectorPrerequisite'] as const) {
        if (plan.addition[key] === undefined) delete parsed.addition[key]; else restoreAdditionField(key);
      }
    }
    parsed.addition.rounds = parsed.addition.rounds?.map((r, i) => plan.addition!.rounds?.[i] && same(roundDraftAt(draft, i), roundDraftAt(original, i)) ? plan.addition!.rounds[i] : r);
    if (plan.addition.quantityMode !== 'calculator') {
      for (const key of additionExitKeys) if (same(draft.addition[key], original.addition[key])) restoreAdditionField(key);
    }
    parsed.sellStages = parsed.sellStages?.map(stage => {
      const old = plan.sellStages?.find(s => s.afterAdditions === stage.afterAdditions);
      const switchAt = (d: MonitorDraft) => stage.afterAdditions === 1 ? d.addition.sellSwitch : d.addition.otherRounds[stage.afterAdditions - 2]?.sellSwitch;
      return old && same(switchAt(draft), switchAt(original)) ? old : stage;
    });
  }
  return parsed;
}

type RouterDraftHandle = { build: () => import('@/lib/fish/qualityPlanRouter').QualityPlanRouter };
/** Keep both branch forms mounted so raw edits survive tab switches and are saved atomically. */
function EditableQualityRouter({ plan, ready, controller, onDirtyChange }: {
  plan: QualityGroup; ready: boolean; controller: { current: RouterDraftHandle | null }; onDirtyChange: (id: string, dirty: boolean) => void;
}) {
  const imageCapture=useSettingsImageCapture();
  const router = plan.router!, definitions = useFeatureDefinitions();
  const [branch, setBranch] = useState<'structure' | 'attack'>('structure');
  const [visited, setVisited] = useState({ structure: true, attack: false });
  const branchPlans = useMemo(() => ({ structure: [router.structure], attack: [router.attack] }), [router]);
  const branchDirtyCallbacks = useMemo(() => ({
    structure: (value: boolean) => setDirtyBranches(old => old.structure === value ? old : { ...old, structure: value }),
    attack: (value: boolean) => setDirtyBranches(old => old.attack === value ? old : { ...old, attack: value }),
  }), []);
  const [threshold, setThreshold] = useState(String(router.threshold));
  // 【用户要求】2026-11-06 结构开局：每轮分流时进攻分支从第几次加仓起参与竞速（1＝每一次）
  const [attackFrom, setAttackFrom] = useState(String(raceAttackFromRound(router)));
  const [drafts, setDrafts] = useState(() => ({ structure: monitorDraftOf(router.structure), attack: monitorDraftOf(router.attack) }));
  const [dirtyBranches, setDirtyBranches] = useState({ structure: false, attack: false });
  const views = useRef<Partial<Record<'structure' | 'attack', SellPlansDraftView>>>({});
  const dirty = threshold !== String(router.threshold) || isRaceRouter(router) && attackFrom !== String(raceAttackFromRound(router)) || dirtyBranches.structure || dirtyBranches.attack;
  useEffect(() => { onDirtyChange(plan.id, dirty); }, [plan.id, dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(plan.id, false), [plan.id, onDirtyChange]);
  controller.current = { build: () => {
    if (!threshold.trim()) throw Error('请填写分支状态 S 门槛');
    if (isRaceRouter(router) && !attackFrom.trim()) throw Error('请填写进攻分支从第几次加仓起参与');
    const buildBranch = (key: 'structure' | 'attack') => {
      const view = views.current[key]; if (!view) return router[key];
      try { return view.build()[0]; } catch (cause) { throw Error(`${key === 'structure' ? '结构' : '进攻'}分支：${cause instanceof Error ? cause.message : '参数无效'}`); }
    };
    return prepareQualityRouterDraft(router, buildBranch('structure'), buildBranch('attack'), Number(threshold), isRaceRouter(router) ? Number(attackFrom) : undefined);
  } };
  return <section className="space-y-3 rounded border border-primary/25 bg-primary/5 p-3 text-[11px]" data-testid="quality-router-editor">
    <p className="font-medium">条件分支 · 编辑工作副本</p>
    {isRaceRouter(router) ? <div className="flex flex-wrap items-center gap-2">每一次加仓前都分流：结构分支与进攻分支这一次的加仓规则同时等候，先满足者成交（同一分钟先结构）。进攻分支各次的状态 S 门槛不低于
      <input aria-label="分支状态 S 门槛" type="number" step="any" min="0" max="1" value={threshold} onChange={e => setThreshold(e.target.value)} className={field + ' w-20'}/>
      ；进攻分支从第
      <input aria-label="进攻分支从第几次加仓起参与" type="number" step="1" min="1" max="100" value={attackFrom} onChange={e => setAttackFrom(e.target.value)} className={field + ' w-16'}/>
      次加仓起参与竞速（1＝每一次；填 3 则前两次只走结构分支）。
    </div> : <label className="flex flex-wrap items-center gap-2">第{routerOrdinal(router)}次结构加仓时，此前已收盘状态 S 大于
      <input aria-label="分支状态 S 门槛" type="number" step="any" min="0" max="1" value={threshold} onChange={e => setThreshold(e.target.value)} className={field + ' w-20'}/>
      则从第{routerNextOrdinal(router)}次起使用进攻分支，否则保持结构分支。只选择一次。
    </label>}
    <p className="text-muted-foreground">{isRaceRouter(router)
      ? '这是独立工作副本，修改后可保存、运行，再存为新模板。初始卖出、镜像、止损、加仓通用设置、卖出切换和否决阶段为公共设置；修改一边后，保存时同步到另一边。两个分支各次加仓条件分别修改，进攻分支的轮数不多于结构分支。'
      : `这是独立工作副本，修改后可保存、运行，再存为新模板。初始卖出、镜像、止损、加仓通用设置和${routerPrefixText(router)}加仓为公共设置；修改一边后，保存时同步到另一边。第${routerNextOrdinal(router)}次及之后的加仓、卖出切换和否决阶段可分别修改。`}</p>
    <div role="tablist" aria-label="编辑条件分支" className="flex gap-2">{(['structure', 'attack'] as const).map(key => <button type="button" role="tab" aria-selected={branch === key} key={key} onClick={() => { setBranch(key); setVisited(old => ({ ...old, [key]: true })); }} className={`rounded px-2 py-1 ${branch === key ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>{key === 'structure' ? '结构分支' : '进攻分支'}</button>)}</div>
    {(['structure', 'attack'] as const).map(key => {
      if (!visited[key] && !imageCapture) return null;
      const original = router[key], monitorDirty = JSON.stringify(drafts[key]) !== JSON.stringify(monitorDraftOf(original));
      return <div key={key} hidden={branch !== key} data-settings-image-include="" data-testid={`router-branch-${key}`}>
        {imageCapture&&<h3 hidden data-settings-image-include="">{key==='structure'?'结构分支':'进攻分支'}</h3>}
        <FishQualitySellPlansEditor plans={branchPlans[key]} ready={ready} embedded onSave={() => {}} extraDirty={monitorDirty}
          onDirtyChange={branchDirtyCallbacks[key]}
          prepare={plans => monitorDirty ? plans.map(p => ({ ...p, ...parseChangedMonitorDraft(original, drafts[key], definitions) })) : plans}
          renderHolding={view => { views.current[key] = view; return <HoldingMonitorEditor ready={ready} plan={view.plans[0]} displayName={view.displayName(view.plans[0])} draft={drafts[key]}
            setDraft={draft => setDrafts(old => ({ ...old, [key]: draft }))} save={() => {}} error="" allDirty={false} count={1} hideSave/>; }}/>
      </div>;
    })}
  </section>;
}

/** The tab list and algorithm cards are projections of the same draft IDs and order. */
export function MonitorTimePicker({ trigger, onChoose, restart = false, running = false }: {
  trigger: ReactElement;
  onChoose: (basis: QualityMonitorTimeBasis) => void;
  restart?: boolean;
  running?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const choose = (basis: QualityMonitorTimeBasis) => {
    setOpen(false);
    onChoose(basis);
  };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>{trigger}</PopoverTrigger>
    <PopoverContent align="start" className="w-64 p-1" aria-label={restart ? '选择重新计算起点' : '选择监测起点'}>
      {restart && <div className="px-2 py-1 text-[11px]">
        <p className="font-medium">从头重新计算</p>
        {running && <p className="text-[10px] text-muted-foreground">选定起点后，先停止当前批次。</p>}
      </div>}
      <FishRunTimeChoices onChoose={choose}/>
    </PopoverContent>
  </Popover>;
}

export function HoldingMonitorSettings({state,activeId,onSelect,done,selectedCount,outsideHint,instant,templateName,templateSource,confirmSaved}:{state:FishQualityState;activeId:string|null;onSelect:(id:string)=>void;done:()=>void;selectedCount:number;outsideHint?:ReactNode;instant?:boolean;templateName?:QualityTemplateName;templateSource?:FishQualityStudy;confirmSaved?:()=>Promise<void>}) {
  const imageCapture=useSettingsImageCapture();
  const [confirming,setConfirming] = useState(false);
  const [syncError,setSyncError] = useState('');
  const account = useRef(state.account);
  account.current = state.account;
  const mounted = useRef(false);
  useEffect(() => { mounted.current=true; return () => { mounted.current=false; }; }, []);
  const confirmation = useRef<Promise<boolean>>();
  const syncSaved = async () => {
    if (!confirmSaved) return true;
    const owner = state.account;
    setConfirming(true);
    setSyncError('');
    try {
      await confirmSaved();
      return mounted.current && account.current === owner;
    } catch (error) {
      if (mounted.current && account.current === owner) setSyncError(error instanceof Error ? error.message : '方案已暂存，云端同步待重试');
      return false;
    } finally {
      if (mounted.current) setConfirming(false);
    }
  };
  const finishSave = async (save:()=>boolean, complete=done) => {
    if (!confirming && save() && (!confirmSaved || await confirmation.current)) complete();
  };
  const settingsStudy=!instant&&state.monitorSettings?state.monitorSettings.study:state.study;
  const settingsReady=!instant&&state.monitorSettings?state.monitorSettings.ready:state.ready;
  const definitions=useFeatureDefinitions(),plans=settingsStudy.sellPlans??EMPTY_PLANS;
  const [visitedPlans,setVisitedPlans]=useState<ReadonlySet<string>>(()=>new Set());
  const choosePlan=(id:string)=>{
    setVisitedPlans(previous=>new Set([...previous,id,activeId??plans[0]?.id].filter((value):value is string=>!!value)));
    onSelect(id);
  };
  const newSimulationSize = state.instantPosition?.settings ? sizeInstantEntry(state.instantPosition.settings) : undefined;
  const [positions, setPositions] = useState<Record<string, PositionManagementDraft>>({});
  const [drafts,setDrafts]=useState<Record<string,{base:string;draft:MonitorDraft}>>({});
  const baselines=useRef(new Map<string,{base:string;draft:MonitorDraft;serialized:string}>());
  const baselineFor=(p:QualityGroup)=>{
    const base=monitorBaseKey(p),old=baselines.current.get(p.id);
    if(old?.base===base)return old;
    const draft=monitorDraftOf(p),value={base,draft,serialized:JSON.stringify(draft)};
    baselines.current.set(p.id,value);return value;
  };
  const forPlan=(p:QualityGroup)=>{const baseline=baselineFor(p);return drafts[p.id]?.base===baseline.base?drafts[p.id].draft:baseline.draft;};
  const changed=(p:QualityGroup)=>JSON.stringify(forPlan(p))!==baselineFor(p).serialized;
  const controllers=useRef<Record<string,{current:RouterDraftHandle|null}>>({});
  const [routerDirty,setRouterDirty]=useState<Record<string,boolean>>({});
  const setRouterDirtyFlag=useCallback((id:string,dirty:boolean)=>setRouterDirty(old=>old[id]===dirty?old:{...old,[id]:dirty}),[]);
  const [entryDrafts,setEntryDrafts]=useState<Record<string,IndicatorVetoDraft[]>>({});
  const extraDirty=Object.keys(entryDrafts).length>0||Object.keys(positions).length>0||plans.some(changed)||Object.values(routerDirty).some(Boolean);
  const merge=(next:QualityGroup[])=>next.map(original=>{
    const draft = positions[original.id];
    const isNewPlan = !original.frozenVersions && !plans.some(p => p.id === original.id);
    const positionManagement = draft ? parsePositionManagement(draft)
      : original.positionManagement ?? (isNewPlan ? parsePositionManagement(positionManagementDraft(newSimulationSize)) : undefined);
    const p = positionManagement && !isLegacyQualityPlan(original) ? { ...original, positionManagement } : original;
    // 【用户要求】2026-11-03 旧引擎方案不经过新版监测表单（表单会把加仓改写成箱体），原样保存
    if(p.router){
      const router=controllers.current[p.id]?.current?.build()??p.router;
      return router===p.router?p:{...router.structure,id:p.id,label:p.label,buyFilters:p.buyFilters,firstEntryVetoes:p.firstEntryVetoes,frozenVersions:p.frozenVersions,router,...(positionManagement ? { positionManagement } : {})};
    }
    if(!changed(p)||isLegacyQualityPlan(p))return p;
    try { return {...p,...parseChangedMonitorDraft(p,forPlan(p),definitions)}; } catch(cause) { throw new Error(`${p.label}：${cause instanceof Error?cause.message:'监测条件无效'}`); }
  }).map(plan=>{
    const draft=entryDrafts[plan.id];
    if(!draft)return plan;
    const firstEntryVetoes=parseIndicatorVetoRows(draft);
    return {...plan,firstEntryVetoes:firstEntryVetoes.length?firstEntryVetoes:undefined};
  });
  const recoverablePlans=useMemo(()=>instant?undefined:recoverableQualityPlans(settingsStudy,readSavedQualityPlans(state.account)),
    [instant,state.account,settingsStudy.sellPlans,settingsStudy.monitorLibrary,settingsStudy.campaignRuns]);
  const templateStudy=templateSource??settingsStudy;
  const templates=!instant&&state.savePlanTemplate&&state.deletePlanTemplate?{
    owner:state.account,restore:state.restorePlanTemplate,includeBothHoldingEditions:!!templateSource,
    templates:activeQualityPlanTemplates(settingsReady?templateStudy:{planTemplates:state.templateCatalog}),
    save:state.savePlanTemplate,remove:state.deletePlanTemplate,copyFormal:state.copyFormalPlanTemplate,
  }:undefined;
  if(!instant&&!settingsReady) return <div className="space-y-2 text-[11px]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {state.error?<p role="alert" className="text-destructive">{state.error}</p>:<p role="status">正在读取持仓监测方案…</p>}
      {templates&&<TemplatePicker actions={templates} disabled={false} browseOnly/>}
    </div>
    <p className="text-muted-foreground">已保存的方案读取完成后即可编辑，历史记录继续后台恢复。{recoverablePlans?.length? `已找到 ${recoverablePlans.length} 套保存记录。`:''}</p>
    {state.error&&state.retryStudyLoad&&<button type="button" className={button} onClick={state.retryStudyLoad}>重试加载</button>}
  </div>;
  return <fieldset disabled={confirming} className="min-w-0">
  {confirming && <p role="status" className="text-xs text-muted-foreground">正在同步持仓监测方案…</p>}
  {syncError && <p role="alert" className="text-xs text-destructive">{syncError} <button type="button" className="underline" onClick={()=>void syncSaved()}>重试同步</button></p>}
  {!instant&&!state.ready&&<p role="status" className="mb-2 text-[10.5px] text-muted-foreground">已保存方案可先编辑；历史记录仍在恢复，完成后可开始监测。</p>}
  <FishQualitySellPlansEditor plans={plans} ready={settingsReady} singlePlan={instant} templateName={templateName} onSave={next => { state.setSellPlans(next); if (confirmSaved) confirmation.current = syncSaved(); setEntryDrafts({}); if (!instant) setPositions({}); }} onSelectPlan={choosePlan} recoverablePlans={recoverablePlans} templates={templates} onCopyPlan={(source,copy)=>{
    if(entryDrafts[source.id])setEntryDrafts(current=>({...current,[copy.id]:structuredClone(entryDrafts[source.id])}));
    const position = positions[source.id];
    if (position) setPositions(current => ({ ...current, [copy.id]: { ...position } }));
    if(copy.router){copy.router=structuredClone(controllers.current[source.id]?.current?.build()??copy.router);return;}
    setDrafts(current=>({...current,[copy.id]:{base:monitorBaseKey(copy),draft:structuredClone(forPlan(source))}}));
  }} extraDirty={extraDirty} prepare={merge} renderPlanEntry={plan=>{
    if(instant||isLegacyQualityPlan(plan))return null;
    return <section aria-label="拒绝开仓" className="mb-3 space-y-2 rounded-md border border-border/60 p-3">
      <div className="flex items-center gap-1"><h4 className="text-xs font-medium">拒绝开仓 · 首仓一票否决</h4>
        <FishSettingsHelp label="首仓一票否决说明"><p>首仓前检查最近已收盘的指标值，任一启用条件命中即跳过该信号。</p></FishSettingsHelp>
      </div>
      <FishIndicatorEntryVetoFields definitions={definitions} enabled={settingsReady}
        rows={entryDrafts[plan.id]??indicatorVetoDrafts(plan.firstEntryVetoes)??[]}
        onChange={rows=>setEntryDrafts(current=>({...current,[plan.id]:rows}))}/>
    </section>;
  }} renderHolding={view=>{
    const planName=view.displayName;
    const active=view.plans.find(p=>p.id===activeId)??view.plans[0];
    const savedPlan=plans.find(p=>p.id===active?.id);
    return <>
      <p className="mb-2 text-[10.5px] text-muted-foreground" data-testid="monitor-plan-draft-count">监测方案 {view.plans.length} 套 · 与上方按编号一一对应{view.dirty?' · 有待保存设置':''}</p>
      {view.plans.length>0&&<div role="tablist" aria-label="选择要设置持仓监测的卖出方案" className="mb-3 flex flex-wrap gap-1 rounded-md bg-muted/60 p-1 text-[10.5px]">{view.plans.map((p,i)=>{
        const d=forPlan(p),n=(entryDrafts[p.id]??p.firstEntryVetoes??[]).filter(v=>v.enabled).length+d.vetoes.filter(v=>v.enabled).length+(d.mirror.enabled?1:0)+(d.addition.enabled?1:0)+[d.addition,...d.addition.otherRounds].slice(0,Math.max(1,Number(d.addition.maxRounds)||1)).filter(r=>r.sellSwitch?.enabled).length+(d.vetoStages.enabled?d.vetoStages.stages.length:0);
        return <button type="button" role="tab" key={p.id} data-plan-id={p.id} aria-selected={active?.id===p.id} onClick={()=>choosePlan(p.id)} className={`inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 ${active?.id===p.id?'bg-background font-medium shadow-sm':'text-muted-foreground hover:text-foreground'}`}><span className="text-muted-foreground">{i+1}.</span>{planName(p)}<span title="当前填写中已启用的监测条件数" className="rounded bg-primary/15 px-1 text-[9px] tabular-nums text-primary">{n} 项条件</span></button>;
      })}</div>}
      {!instant&&savedPlan&&hasQualityExit(savedPlan)&&<button type="button" className={button+' mb-2'} disabled={!state.ready} aria-pressed={state.study.selectedSellId===savedPlan.id} onClick={()=>state.selectSell(savedPlan.id)}>固定此方案，比较探测算法</button>}
      <FishInstantPositionSettings key={'position-settings-' + active?.id} control={state.instantPreferenceStatus && state.instantPreferenceStatus !== 'ready' ? undefined : state.instantPosition}
        onApply={!instant && settingsReady && active && !isLegacyQualityPlan(active) ? settings => {
          setPositions(current => ({ ...current, [active.id]: positionManagementDraft(sizeInstantEntry(settings)) }));
        } : undefined}/>
      {!instant && active && !isLegacyQualityPlan(active) && <div className="mb-3">
        <FishQualityPositionManagement
          draft={positions[active.id] ?? positionManagementDraft(active.positionManagement ?? (!savedPlan ? newSimulationSize : qualityPositionSize(active)))}
          onChange={settingsReady ? draft => setPositions(current => ({ ...current, [active.id]: draft })) : undefined}
          note={savedPlan && !savedPlan.positionManagement && !positions[active.id]
            ? '保存后应用于新运行。' : undefined}/>
        {savedPlan && !savedPlan.positionManagement && !positions[active.id] && <button type="button" className={button}
          disabled={!settingsReady} onClick={() => setPositions(current => ({ ...current, [active.id]: positionManagementDraft(newSimulationSize) }))}>采用默认仓位</button>}
      </div>}
      {view.plans.filter(p=>p.router&&(imageCapture||active?.id===p.id||visitedPlans.has(p.id))).map(p=><div key={p.id+':'+JSON.stringify(p.router)} hidden={active?.id!==p.id} data-settings-image-include="">
        <EditableQualityRouter plan={p} ready={settingsReady} controller={controllers.current[p.id]??(controllers.current[p.id]={current:null})} onDirtyChange={setRouterDirtyFlag}/>
      </div>)}
      {active&&isLegacyQualityPlan(active)?<div className="space-y-3" data-testid="quality-monitor-legacy" data-plan-id={active.id}>
        <p className="text-xs font-medium">持仓监测 · {planName(active)}</p>
        <FishQualityMonitorSettingsView plan={active} holdingOnly/>
        <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5"><SettingsImageButton/><button type="button" disabled={!settingsReady} onClick={()=>void finishSave(view.save)} className="h-7 rounded-md bg-primary px-2.5 text-[11px] text-primary-foreground disabled:opacity-40">{`保存全部 ${view.plans.length} 套方案`}</button></div>
        {view.error&&<p role="alert" className="text-[11px] text-destructive">{view.error}</p>}
      </div>:active?.router?<div className="contents" data-testid="quality-monitor-router-settings">
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5">
          {view.error&&<p role="alert" className="w-full text-[11px] text-destructive">{view.error}</p>}
          <span className="mr-auto text-[10.5px] text-muted-foreground">{view.dirty?'方案尚未保存':'当前方案已保存'} · 本轮已勾选 {selectedCount} 条{outsideHint&&<> · {outsideHint}</>}</span>
          <SettingsImageButton/>
          <button type="button" disabled={!settingsReady} onClick={()=>void finishSave(view.save)} className="h-7 rounded-md border border-primary/30 px-2.5 text-[11px] text-primary disabled:opacity-40">保存方案</button>
          {!instant && <MonitorTimePicker onChoose={basis => void finishSave(view.save, () => { done(); void state.start(false, undefined, false, basis); })}
            trigger={<button type="button" disabled={!state.ready || !selectedCount} title={selectedCount ? '选择起点后保存方案并开始监测' : '请先在组合表中勾选本轮要监测的信号'} className="h-7 rounded-md bg-primary px-2.5 text-[11px] text-primary-foreground disabled:opacity-40">保存并开始监测</button>}/> }
        </div>
      </div>:active?<HoldingMonitorEditor key={active.id} ready={settingsReady} plan={active} displayName={planName(active)} draft={forPlan(active)} setDraft={draft=>setDrafts(current=>({...current,[active.id]:{base:monitorBaseKey(active),draft}}))}
        allDirty={view.algorithmsDirty || view.plans.some(p=>p.id!==active.id&&changed(p))} count={view.plans.length} error={view.error} save={()=>void finishSave(view.save)}/>:<p className="pb-3 text-[11px] text-muted-foreground">暂无监测方案；新增上方算法后即可设置加仓条件。<SettingsImageButton className="ml-2"/></p>}
      {imageCapture&&<div hidden data-settings-image-include="">{view.plans.filter(p=>p.id!==active?.id&&!p.router).map(p=><div key={p.id}><h3>持仓监测 · {planName(p)}</h3>{isLegacyQualityPlan(p)?<FishQualityMonitorSettingsView plan={p} holdingOnly/>:<HoldingMonitorEditor ready={false} plan={p} displayName={planName(p)} draft={forPlan(p)} setDraft={()=>{}} save={()=>{}} error="" allDirty={false} count={view.plans.length} hideSave/>}</div>)}</div>}
    </>;
  }}/></fieldset>;
}
