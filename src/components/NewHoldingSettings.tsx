import { useQualityTemplateNames } from '@/contexts/QualityTemplateNamesContext';
import { beijingTemplateDay, nextQualityPlanName } from '@/lib/fish/qualityTemplateNames';
import type { QualityPlanTemplate } from '@/lib/fish/qualityPlanTemplates';
import { freezeSavedPlans, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { InvestigationEnabled } from './InvestigationEnabled';
import { BackgroundInvestigation } from './BackgroundInvestigation';
import {createContext,useContext,type ReactNode,type ComponentProps} from 'react';
import {createPortal} from 'react-dom';
import {NewAdditionSections} from './NewAdditionSections';
import {AfterMirrorRules,BeforeMirrorRules,PeriodRules,RoundPicker} from './NewWithdrawalRules';
import { NewMirrorTrigger } from './NewMirrorTrigger';
import { FishSettingsHelp } from './FishSettingsHelp';
import { isSelectedL0, L0_DBL5, L0_DRAWDOWN } from '@/lib/fish/qualityVeto';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { LIVE_ADDITION_V2 } from '@/lib/fish/usdtLiveAddition';
import { isLiveEntryVersion, LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';
import {additionExitKeys,additionExitForRound,buildRoundExits,validateQualityAddition} from '@/lib/fish/qualityAddition';
import {FishHoldingImpulse1115Settings} from './FishHoldingImpulse1115Settings';
import {validateHoldingImpulse1115Rule,type HoldingImpulse1115Rule} from '@/lib/fish/holdingImpulse1115Classification';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SettingsImageButton, useSettingsImageCapture } from './SettingsImageExport';
import { HOLDING_LEDGER_ADDITION_VERSION } from '@/lib/fish/qualityHoldingLedger';
import { prepareQualityRouterDraft } from '@/lib/fish/qualityRouterDraft';
import { isRaceRouter, raceAttackFromRound, routerNextOrdinal, routerOrdinal, routerPrefixText } from '@/lib/fish/qualityPlanRouter';
import { FishQualityMonitorSettingsView } from './FishQualityMonitorSettingsView';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { FishQualitySellPlansEditor, TemplatePicker, type SellPlansDraftView } from './FishQualitySellPlansEditor';
import { validateQualitySellStages } from '@/lib/fish/qualitySellStages';
import type { VetoStagesDraft } from './FishQualityVetoStagesEditor';
import { validateQualityVetoStages } from '@/lib/fish/qualityVetoStages';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { additionDraft, parseAdditionDraft, parseAdditionSellStages } from './FishQualityAdditionEditor';
import { mirrorDraft, parseMirrorDraft } from './FishQualityMirrorEditor';
import { defaultQualityMirror, validateQualityMirror } from '@/lib/fish/qualityMirror';
import { type QualityGroup } from '@/lib/fish/quality';
import { holdingVetoDraft, planHoldingVetoDraft, parseHoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { FishIndicatorEntryVetoFields } from './FishIndicatorEntryVetoFields';
import { parseIndicatorVetoRows, indicatorVetoDrafts, type IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import { FishQualityPositionManagement, positionManagementDraft, parsePositionManagement, type PositionManagementDraft } from './FishQualityPositionManagement';
import { qualityPositionSize } from '@/lib/fish/qualityPositionManagement';

const field = 'h-7 min-w-0 rounded-md border border-transparent bg-muted/50 px-2 text-[11px] outline-none hover:bg-muted focus-visible:border-ring/60';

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
const Inspection = createContext(false);

function Heading({title,index}:{title:string;index:string}) {
  return <h3 className="flex items-center gap-2 text-sm font-semibold">
    <span aria-hidden="true" className="rounded bg-primary/10 px-2 py-1 text-[11px] tabular-nums text-primary">{index}</span>
    {title}
  </h3>;
}

// Keep the algorithm form mounted with its unsaved inputs while showing the other channel.
function PlanFields({renderHolding,...props}:ComponentProps<typeof FishQualitySellPlansEditor>) {
  const inspection=useContext(Inspection);
  const [slot,setSlot]=useState<HTMLDivElement|null>(null);
  return <>
    <div hidden={inspection}>
      <details open={!props.plans.length} className="mb-2 text-xs">
        <summary className="w-fit cursor-pointer py-1 text-muted-foreground hover:text-primary">{props.embedded ? '编辑分支方案' : '管理卖出方案'}</summary>
        <FishQualitySellPlansEditor {...props} renderHolding={view=>slot && createPortal(renderHolding!(view),slot)}/>
      </details>
    </div>
    <div ref={setSlot}/>
  </>;
}
function HoldingMonitorEditor({ firstEntry, plan, draft, setDraft, displayName }: {
  firstEntry?: ReactNode; plan: QualityGroup; draft: MonitorDraft; setDraft: (draft: MonitorDraft) => void;
  displayName?:string;
}) {
  const inspection=useContext(Inspection);
  const inspectionRound=useState(0);
  const update=(vetoes:MonitorDraft['vetoes'])=>setDraft({...draft,vetoes});
  const updateStages=(vetoStages:VetoStagesDraft)=>setDraft({...draft,vetoStages});
  const imageCapture=useSettingsImageCapture();
  const [selected,setSelected]=useState(0);
  const limit=draft.addition.enabled ? Math.min(100,Math.max(0,Math.floor(Number(draft.addition.maxRounds)||0))) : 0;
  const round=Math.min(selected,limit);
  const panel='space-y-2 rounded-lg border border-border px-3 py-2.5 text-xs';
  const line='flex min-h-9 items-center gap-1.5 border-t border-border/50 py-1';
  const setting='grid min-w-0 flex-1 grid-cols-[7rem_minmax(0,1fr)] items-center gap-2 text-xs font-medium';
  return <div className="space-y-3" data-testid="quality-monitor-editor" data-plan-id={plan.id}>
    {displayName && <p className="text-xs font-medium">当前方案 · {displayName}</p>}
    {inspection ? (
    <NewAdditionSections inspection inspectionRound={inspectionRound} firstEntry={firstEntry} positionExtra={<FishHoldingImpulse1115Settings compact value={draft.impulse1115Classification} onChange={value=>setDraft({...draft,impulse1115Classification:value})}/>} stickyRounds onRemoveRound={(addition,vetoStages)=>setDraft({...draft,addition,vetoStages:vetoStages??draft.vetoStages})} draft={draft.addition} setDraft={addition => setDraft({...draft,addition})} vetoStages={draft.vetoStages} setVetoStages={vetoStages=>setDraft({...draft,vetoStages})}/>
    ) : <>
    <section className={panel} aria-label="通用撤出预案">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading index="01" title="通用撤出预案"/>
        {limit>0 && <RoundPicker label="通用预案轮次" limit={limit} value={round} onChange={setSelected}/>}
      </div>
      {(round===0 || imageCapture) && <>
        <PeriodRules scope="general" label="通用 " rows={draft.vetoes} update={update}/>
        <div>
          <div className={line}>
            <label className={setting}>
              <span>L0 选择</span>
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
          <div className={line} data-testid="quality-native-stop">
            <label className={setting}>
              <span>币安实盘止损</span>
              <select aria-label="币安实盘止损口径" className={field}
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
          <div className={line}>
            <label className={setting}>
              <span>币安实盘加仓</span>
              <span className="flex h-7 items-center gap-1.5 rounded-md bg-muted/50 px-2 text-[11px]">
              <input type="checkbox" checked={draft.liveAdditionVersion===LIVE_ADDITION_V2}
                onChange={event => setDraft({...draft, liveAdditionVersion: event.target.checked ? LIVE_ADDITION_V2 : undefined})}/>
              完整执行</span>
            </label>
            <FishSettingsHelp label="实盘加仓说明"><p>{draft.liveAdditionVersion===LIVE_ADDITION_V2
              ? '加仓补单有效期延长到信号后 5 分钟：超过 120 秒后，卖一价须不高于信号价 1% 且高于本轮支撑线，否则继续等待；执行端未见镜像实际成交时等待镜像成交；实盘风险预算小于方案金额时按缩小后的额度加仓。等待期间网页端的后续监测会暂停到加仓完成或作废，交易所止损照常保护。需要本机执行端更新到支持此项的版本。'
              : '沿用原口径：信号后 120 秒内未送达、执行端未见镜像实际成交、或实盘风险预算小于方案金额，本轮加仓跳过。'}</p></FishSettingsHelp>
          </div>
          <div className={line}>
            <label className={setting}>
              <span>币安实盘首仓有效期</span>
              <select className={field} aria-label="币安实盘首仓有效期" value={draft.liveEntryVersion ?? ''}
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
        </div>
      </>}
      {(round>0 || (imageCapture && limit>0)) && <NewAdditionSections inspection={false}
        inspectionRound={[Math.max(0,round-1),i=>setSelected(i+1)]}
        draft={draft.addition} setDraft={addition=>setDraft({...draft,addition})}
        vetoStages={draft.vetoStages} setVetoStages={updateStages}/>}
    </section>
    <section className={panel} aria-label="镜像之前撤出预案">
      <Heading index="02" title="镜像之前撤出预案"/>
      <NewMirrorTrigger draft={draft.mirror} setDraft={mirror => setDraft({...draft,mirror})} additionEnabled={draft.addition.enabled} holdingLedger={draft.addition.positionVersion===HOLDING_LEDGER_ADDITION_VERSION}/>
      <BeforeMirrorRules rows={draft.vetoes} update={update} stages={draft.vetoStages} updateStages={updateStages}
        enabled={draft.addition.enabled} maxRounds={draft.addition.maxRounds}/>
    </section>
    <section className={panel} aria-label="镜像之后撤出预案">
      <Heading index="03" title="镜像之后撤出预案"/>
      <AfterMirrorRules rows={draft.vetoes} update={update} stages={draft.vetoStages}
        updateStages={updateStages} enabled={draft.addition.enabled} maxRounds={draft.addition.maxRounds}
        mirrorEnabled={draft.mirror.enabled}/>
    </section>
    </>}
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
function EditableQualityRouter({ plan, ready, controller, onDirtyChange, firstEntry }: {
  firstEntry?: ReactNode;
  plan: QualityGroup; ready: boolean; controller: { current: RouterDraftHandle | null }; onDirtyChange: (id: string, dirty: boolean) => void;
}) {
  const imageCapture=useSettingsImageCapture();
  const inspection = useContext(Inspection);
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
    {inspection && (isRaceRouter(router) ? <div className="flex flex-wrap items-center gap-2">每一次加仓前都分流：结构分支与进攻分支这一次的加仓规则同时等候，先满足者成交（同一分钟先结构）。进攻分支各次的状态 S 门槛不低于
      <input aria-label="分支状态 S 门槛" type="number" step="any" min="0" max="1" value={threshold} onChange={e => setThreshold(e.target.value)} className={field + ' w-20'}/>
      ；进攻分支从第
      <input aria-label="进攻分支从第几次加仓起参与" type="number" step="1" min="1" max="100" value={attackFrom} onChange={e => setAttackFrom(e.target.value)} className={field + ' w-16'}/>
      次加仓起参与竞速（1＝每一次；填 3 则前两次只走结构分支）。
    </div> : <label className="flex flex-wrap items-center gap-2">第{routerOrdinal(router)}次结构加仓时，此前已收盘状态 S 大于
      <input aria-label="分支状态 S 门槛" type="number" step="any" min="0" max="1" value={threshold} onChange={e => setThreshold(e.target.value)} className={field + ' w-20'}/>
      则从第{routerNextOrdinal(router)}次起使用进攻分支，否则保持结构分支。只选择一次。
    </label>)}
    <p className="text-muted-foreground">{isRaceRouter(router)
      ? '初始卖出、镜像、止损、加仓通用设置、卖出切换和否决阶段为公共设置；修改一边后，保存时同步到另一边。两个分支各次加仓条件分别修改，进攻分支的轮数不多于结构分支。'
      : `初始卖出、镜像、止损、加仓通用设置和${routerPrefixText(router)}加仓为公共设置；修改一边后，保存时同步到另一边。第${routerNextOrdinal(router)}次及之后的加仓、卖出切换和否决阶段可分别修改。`}</p>
    <div role="tablist" aria-label="编辑条件分支" className="flex gap-2">{(['structure', 'attack'] as const).map(key => <button type="button" role="tab" aria-selected={branch === key} key={key} onClick={() => { setBranch(key); setVisited(old => ({ ...old, [key]: true })); }} className={`rounded px-2 py-1 ${branch === key ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>{key === 'structure' ? '结构分支' : '进攻分支'}</button>)}</div>
    {(['structure', 'attack'] as const).map(key => {
      if (!visited[key] && !imageCapture) return null;
      const original = router[key], monitorDirty = JSON.stringify(drafts[key]) !== JSON.stringify(monitorDraftOf(original));
      return <div key={key} hidden={branch !== key} data-settings-image-include="" data-testid={`router-branch-${key}`}>
        {imageCapture&&<h3 hidden data-settings-image-include="">{key==='structure'?'结构分支':'进攻分支'}</h3>}
        <PlanFields plans={branchPlans[key]} ready={ready} embedded onSave={() => {}} extraDirty={monitorDirty}
          onDirtyChange={branchDirtyCallbacks[key]}
          prepare={plans => monitorDirty ? plans.map(p => ({ ...p, ...parseChangedMonitorDraft(original, drafts[key], definitions) })) : plans}
          renderHolding={view => { views.current[key] = view; return <HoldingMonitorEditor firstEntry={firstEntry} plan={view.plans[0]} displayName={view.displayName(view.plans[0])} draft={drafts[key]}
            setDraft={draft => setDrafts(old => ({ ...old, [key]: draft }))}/>; }}/>
      </div>;
    })}
  </section>;
}

/** The tab list and algorithm cards are projections of the same draft IDs and order. */
type SaveTemplate = (plan: QualityGroup, name: string) => Promise<QualityPlanTemplate>;

function HoldingSaveActions({active, view, plans, saveTemplate, account, draftSaved, allDirty, receipt, setReceipt}: {
  active:QualityGroup; view:SellPlansDraftView; plans:QualityGroup[]; saveTemplate?:SaveTemplate;
  account?:string; draftSaved?:boolean; allDirty:boolean;
  receipt?:QualityPlanTemplate; setReceipt:(template?:QualityPlanTemplate)=>void;
}) {
  const names = useQualityTemplateNames();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const editing = name !== null;
  const open = () => {
    const now = Date.now();
    const reserved = names?.numberedCount('monitor', beijingTemplateDay(now)!);
    view.clearError?.();
    setName(nextQualityPlanName('monitor', view.plans.map(p => p.label), reserved, now));
    setReceipt(undefined);
    setError('');
  };
  const submit = async () => {
    if (saving.current || !saveTemplate || name === null) return;
    if (!name.trim()) { setError('请填写模板名称'); return; }
    saving.current = true;
    setPending(true);
    setError('');
    try {
      // 比对未编辑的来源，只冻结这次明确另存的副本。不能按方案编号回查旧版设置。
      const source = plans.find(p => p.id === active.id);
      if (source && planVersionChanges(source).length) throw Error('来源方案的冻结版本不兼容，已保留原内容，不能存为模板。');
      const [plan] = view.build(undefined, active.id);
      if (!plan || plan.id !== active.id) throw Error('所选方案已变更，请重新选择后保存模板');
      const [snapshot] = freezeSavedPlans(plans, [plan]);
      const saved = await saveTemplate(snapshot, name.trim());
      setReceipt(saved);
      setName(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '模板未保存，请重试。当前输入已保留。');
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  const button = 'min-h-7 rounded-md px-2.5 py-1 text-[11px] disabled:opacity-40';
  const primary = button + ' bg-primary text-primary-foreground';
  const draftLabel = isLegacyQualityPlan(active) ? `保存全部 ${view.plans.length} 套方案` : active.router
    ? '保存新版草稿' : allDirty ? `保存全部 ${view.plans.length} 套新版草稿` : `保存新版草稿到「${view.displayName(active)}」`;
  const problem = editing ? error : view.error;
  const alias = receipt && names?.names.get(receipt.id)?.name;
  return <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5 text-[11px]" data-settings-image-skip="">
    {problem && <p role="alert" className="w-full break-words text-destructive">{problem}</p>}
    {editing ? <>
      <label className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="shrink-0">模板名称</span>
        <input autoFocus aria-label="模板名称" className={field+' w-full'} value={name} disabled={pending}
          onChange={e => { setName(e.target.value); setError(''); }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
          }}/>
      </label>
      <button type="button" className={button} disabled={pending} onClick={() => setName(null)}>取消</button>
      <button type="button" className={primary} disabled={pending} onClick={() => void submit()}>{pending ? '正在保存…' : '保存模板'}</button>
    </> : <>
      {receipt && !problem ? <p role="status" className="w-full break-words text-primary">
        「{receipt.name}」已保存到本机新版模板库{alias && alias !== receipt.name ? `（编号 ${alias}）` : ''}。{account && '已提交账号同步。'}买后设置未切换。
      </p> : draftSaved && !problem && <p role="status" className="mr-auto text-primary">新版草稿已保存到本机</p>}
      <SettingsImageButton/>
      <button type="button" className={button+' border border-primary/30 text-primary'} onClick={() => {
        setReceipt(undefined);
        view.save();
      }}>{draftLabel}</button>
      {saveTemplate && <button type="button" className={primary} onClick={open}>另存为模板</button>}
    </>}
  </div>;
}

export default function NewHoldingSettings({plans,saveDraft,saveTemplate,account,draftSaved,library,instant}:{
  /** 买后只编辑选中的工作副本，仓位和保存由消化吸收管理。 */
  instant?: {
    templateName?: ComponentProps<typeof FishQualitySellPlansEditor>['templateName'];
    renderActions: (view: SellPlansDraftView) => ReactNode;
  };
  plans: QualityGroup[];
  saveDraft:(plans:QualityGroup[], copies?:QualityGroup[])=>void;
  saveTemplate?: SaveTemplate;
  library?: ComponentProps<typeof TemplatePicker>['actions'];
  account?:string;
  draftSaved?:boolean;
}) {
  const imageCapture=useSettingsImageCapture();
  const definitions=useFeatureDefinitions();
  const [activeId,onSelect]=useState<string|null>(null);
  const [receipt, setReceipt] = useState<QualityPlanTemplate>();
  // 新建的副本已有自己的方案 ID，但还不在本机草稿中。保留原始冻结清单，供保存时比对。
  const templateCopies = useRef(new Map<string, QualityGroup>());
  const [visitedPlans,setVisitedPlans]=useState<ReadonlySet<string>>(()=>new Set());
  const choosePlan=(id:string)=>{
    setReceipt(undefined);
    setVisitedPlans(previous=>new Set([...previous,id,activeId??plans[0]?.id].filter((value):value is string=>!!value)));
    onSelect(id);
  };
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
      : original.positionManagement ?? (isNewPlan ? parsePositionManagement(positionManagementDraft()) : undefined);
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
  const [inspection,setInspection]=useState(false);
  const firstEntry = (plan: QualityGroup) => {
    if(instant || !inspection || isLegacyQualityPlan(plan)) return null;
    const rows = entryDrafts[plan.id] ?? indicatorVetoDrafts(plan.firstEntryVetoes) ?? [];
    return <details className="space-y-2 border-t border-border/60 pt-2 text-xs">
      <summary className="cursor-pointer font-medium">首仓一票否决 · {rows.filter(row=>row.enabled).length} 项启用 · 不参与加仓</summary>
      <p className="text-muted-foreground">只在首次开仓前检查。切换加仓轮次不改变此处设置。</p>
      <FishIndicatorEntryVetoFields inspection definitions={definitions} enabled rows={rows}
        onChange={next=>setEntryDrafts(current=>({...current,[plan.id]:next}))}/>
    </details>;
  };
  return <InvestigationEnabled.Provider value={inspection}><Inspection.Provider value={inspection}>
    <div role="group" aria-label="新版持仓监测通道" className="mb-4 flex gap-5 border-b border-border">
      {['消防通道','安检通道'].map((name,i)=><button type="button" key={name} aria-pressed={inspection===(i===1)}
        onClick={()=>setInspection(i===1)}
        className="border-b-2 border-transparent px-2 py-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-primary">{name}</button>)}
    </div>
  <div className="contents" onChangeCapture={() => setReceipt(undefined)}>
  <PlanFields plans={plans} ready singlePlan={!!instant} templateName={instant?.templateName} onSave={next=>{
    setReceipt(undefined);
    saveDraft(next, [...templateCopies.current.values()]);
    templateCopies.current.clear();
    setEntryDrafts({});
    setPositions({});
  }} onSelectPlan={choosePlan} onCopyPlan={(source,copy)=>{
    if (planVersionChanges(source).length) throw Error('来源方案的冻结版本不兼容，已保留原内容。');
    if (source.id.startsWith('template:')) {
      if (!copy.frozenVersions?.length) throw Error('模板缺少冻结版本，不能从它新建方案。');
      templateCopies.current.set(copy.id, structuredClone(copy));
      return;
    }
    if(entryDrafts[source.id])setEntryDrafts(current=>({...current,[copy.id]:structuredClone(entryDrafts[source.id])}));
    const position = positions[source.id];
    if (position) setPositions(current => ({ ...current, [copy.id]: { ...position } }));
    if(copy.router){copy.router=structuredClone(controllers.current[source.id]?.current?.build()??copy.router);return;}
    setDrafts(current=>({...current,[copy.id]:{base:monitorBaseKey(copy),draft:structuredClone(forPlan(source))}}));
  }} extraDirty={extraDirty} prepare={merge} renderHolding={view=>{
    const planName=view.displayName;
    const active=view.plans.find(p=>p.id===activeId)??view.plans[0];
    return <>
      {!instant && <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
        <p className="text-[10.5px] text-muted-foreground" data-testid="monitor-plan-draft-count">监测方案 {view.plans.length} 套{view.dirty?' · 有待保存设置':''}</p>
        {library && view.fromTemplate && <div data-settings-image-skip="">
          <TemplatePicker holdingEdition="new" actions={library} disabled={false} onUse={view.fromTemplate}/>
        </div>}
      </div>}
      {!active && view.error && <p role="alert" className="text-xs text-destructive">{view.error}</p>}
      {!instant && view.plans.length>0&&<div role="tablist" aria-label="选择要设置持仓监测的卖出方案" className="mb-3 flex flex-wrap gap-1 rounded-md bg-muted/60 p-1 text-[10.5px]">{view.plans.map((p,i)=>{
        const d=forPlan(p),n=(entryDrafts[p.id]??p.firstEntryVetoes??[]).filter(v=>v.enabled).length+d.vetoes.filter(v=>v.enabled).length+(d.mirror.enabled?1:0)+(d.addition.enabled?1:0)+[d.addition,...d.addition.otherRounds].slice(0,Math.max(1,Number(d.addition.maxRounds)||1)).filter(r=>r.sellSwitch?.enabled).length+(d.vetoStages.enabled?d.vetoStages.stages.length:0);
        return <button type="button" role="tab" key={p.id} data-plan-id={p.id} aria-selected={active?.id===p.id} onClick={()=>choosePlan(p.id)} className={`inline-flex min-h-6 items-center gap-1 rounded px-2 py-1 ${active?.id===p.id?'bg-background font-medium shadow-sm':'text-muted-foreground hover:text-foreground'}`}><span className="text-muted-foreground">{i+1}.</span>{planName(p)}<span title="当前填写中已启用的监测条件数" className="rounded bg-primary/15 px-1 text-[9px] tabular-nums text-primary">{n} 项条件</span></button>;
      })}</div>}
      {!inspection && !active && <><Heading title="通用撤出预案" index="01"/><Heading title="镜像之前撤出预案" index="02"/><Heading title="镜像之后撤出预案" index="03"/></>}
      {inspection && !active && <><Heading title="否决" index="01"/><Heading title="位置" index="02"/></>}
      {!instant && inspection && active && <div className="mb-3">
        <FishQualityPositionManagement
          draft={positions[active.id] ?? positionManagementDraft(active.positionManagement ?? qualityPositionSize(active))}
          onChange={isLegacyQualityPlan(active) ? undefined : draft => setPositions(current => ({ ...current, [active.id]: draft }))}/>
      </div>}
      {view.plans.filter(p=>p.router&&(imageCapture||active?.id===p.id||visitedPlans.has(p.id))).map(p=><div key={p.id+':'+JSON.stringify(p.router)} hidden={active?.id!==p.id} data-settings-image-include="">
        <EditableQualityRouter firstEntry={firstEntry(p)} plan={p} ready controller={controllers.current[p.id]??(controllers.current[p.id]={current:null})} onDirtyChange={setRouterDirtyFlag}/>
      </div>)}
      {active&&isLegacyQualityPlan(active)?<div className="space-y-3" data-testid="quality-monitor-legacy" data-plan-id={active.id}>
        <p className="text-xs font-medium">持仓监测 · {planName(active)}</p>
        {inspection ? <p className="text-xs">此历史方案只读，请在消防通道转为可编辑副本。</p> : <fieldset disabled className="min-w-0"><FishQualityMonitorSettingsView plan={active} holdingOnly showSize={false}/></fieldset>}
      </div>:active && !active.router ? <HoldingMonitorEditor firstEntry={firstEntry(active)} key={active.id} plan={active}
        draft={forPlan(active)} setDraft={draft=>setDrafts(current=>({...current,[active.id]:{base:monitorBaseKey(active),draft}}))}/>:null}
      {active ? <div className="contents" data-testid={active.router ? 'quality-monitor-router-settings' : undefined}>
        {instant ? instant.renderActions(view) : <HoldingSaveActions key={active.id} view={view} active={active} plans={[...plans,...templateCopies.current.values()]} account={account}
          allDirty={view.algorithmsDirty || view.plans.some(p=>p.id!==active.id&&changed(p))}
          saveTemplate={saveTemplate} draftSaved={draftSaved && !view.algorithmsDirty} receipt={receipt} setReceipt={setReceipt}/>}
      </div> : <p className="pb-3 text-[11px] text-muted-foreground">请在消防通道新增方案，再设置条件。<SettingsImageButton className="ml-2"/></p>}
      {imageCapture&&<div hidden data-settings-image-include="">{view.plans.filter(p=>p.id!==active?.id&&!p.router).map(p=><div key={p.id}><h3>持仓监测 · {planName(p)}</h3>{isLegacyQualityPlan(p)?<FishQualityMonitorSettingsView plan={p} holdingOnly showSize={inspection}/>:<HoldingMonitorEditor firstEntry={firstEntry(p)} plan={p} displayName={planName(p)} draft={forPlan(p)} setDraft={()=>{}}/>}</div>)}</div>}
    </>;
  }}/>
  </div>
    {inspection && <BackgroundInvestigation/>}
  </Inspection.Provider></InvestigationEnabled.Provider>;
}
