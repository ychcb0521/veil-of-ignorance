import { FishFlowExitEditor } from './FishFlowExitEditor';
import { FishSettingsHelp } from './FishSettingsHelp';
import { isSelectedL0, L0_DBL5, L0_DRAWDOWN } from '@/lib/fish/qualityVeto';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { LIVE_ADDITION_V2 } from '@/lib/fish/usdtLiveAddition';
import { isLiveEntryVersion, LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';
import {FishRunTimeChoices} from './FishRunTimeChoices';
import {FishQualityHardStopStagesEditor} from './FishQualityHardStopStagesEditor';
import {FishQualityStopOverview,stopOverviewInputFromDraft} from './FishQualityStopOverview';
import {FishHoldingImpulse1115Settings} from './FishHoldingImpulse1115Settings';
import type {QualityTemplateName} from '@/lib/fish/qualityTemplateNames';
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Popover, PopoverTrigger } from '@/components/ui/popover';
import { FishPopoverContent as PopoverContent } from './FishPopoverContent';
import { SettingsImageButton, useSettingsImageCapture } from './SettingsImageExport';
import { HOLDING_LEDGER_ADDITION_VERSION } from '@/lib/fish/qualityHoldingLedger';
import type { QualityMonitorTimeBasis } from '@/lib/fish/qualityAdmissionTime';
import type { FishQualityStudy } from '@/lib/fish/quality';
import { FishQualityMonitorSettingsView } from './FishQualityMonitorSettingsView';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { FishQualitySellPlansEditor, TemplatePicker } from './FishQualitySellPlansEditor';
import { activeQualityPlanTemplates } from '@/lib/fish/qualityPlanTemplates';
import { recoverableQualityPlans, readSavedQualityPlans } from '@/lib/fish/qualitySavedPlans';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { FishQualityAdditionEditor } from './FishQualityAdditionEditor';
import { FishQualityMirrorEditor } from './FishQualityMirrorEditor';
import { FishQualityInfo } from './FishQualityModule';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { hasQualityExit, type QualityGroup } from '@/lib/fish/quality';
import { FishIndicatorEntryVetoFields } from './FishIndicatorEntryVetoFields';
import { indicatorVetoDrafts } from '@/lib/fish/qualityEntryVetoDraft';
import { FishInstantPositionSettings } from './FishInstantPositionSettings';
import { sizeInstantEntry } from '@/lib/fish/instantPositionSettings';
import { FishQualityPositionManagement, positionManagementDraft } from './FishQualityPositionManagement';
import { qualityPositionSize } from '@/lib/fish/qualityPositionManagement';
import { EditableQualityRouter, useMonitorDrafts, monitorBaseKey, type MonitorDraft } from './FishMonitorDraft';

const EMPTY_PLANS: readonly QualityGroup[] = [];
const field = 'h-7 min-w-0 rounded-md border border-transparent bg-muted/50 px-2 text-[11px] outline-none hover:bg-muted focus-visible:border-ring/60';
const button = 'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40';
function HoldingMonitorEditor({ ready, plan, draft, setDraft, save, error, allDirty, count, displayName=plan.label, hideSave = false }: {
  ready: boolean; plan: QualityGroup; draft: MonitorDraft; setDraft: (draft: MonitorDraft) => void;
  save: () => void; error: string; allDirty: boolean; count: number; displayName?:string; hideSave?: boolean;
}) {
  return <div className="space-y-3" data-testid="quality-monitor-editor" data-plan-id={plan.id}>
    <div className="flex items-center gap-1.5"><p className="text-xs font-medium">持仓监测 · {displayName}</p><FishQualityInfo label="持仓监测说明"><p>买入之后依次是：① 组合算法（上方卡片）→ ② 镜像平衡减仓 → ③ 加仓细节 → ④ 硬性终止。各项分别保存在对应方案中；切换方案保留本次填写，保存时一起保存。</p></FishQualityInfo></div>
    <FishFlowExitEditor value={draft.flowExit} onChange={flowExit=>setDraft({...draft,flowExit})}/>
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
  const { positions, setPositions, setDrafts, forPlan, changed, controllers, setRouterDirtyFlag,
    entryDrafts, setEntryDrafts, extraDirty, merge, copyDrafts } = useMonitorDrafts(plans, definitions, newSimulationSize);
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
    copyDrafts(source, copy);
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
        const d=forPlan(p),n=(entryDrafts[p.id]??p.firstEntryVetoes??[]).filter(v=>v.enabled).length+d.vetoes.filter(v=>v.enabled).length+Number(!!d.flowExit?.cba)+Number(!!d.flowExit?.ctba)+(d.mirror.enabled?1:0)+(d.addition.enabled?1:0)+[d.addition,...d.addition.otherRounds].slice(0,Math.max(1,Number(d.addition.maxRounds)||1)).filter(r=>r.sellSwitch?.enabled).length+(d.vetoStages.enabled?d.vetoStages.stages.length:0);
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
        <EditableQualityRouter plan={p} ready={settingsReady} controller={controllers.current[p.id]??(controllers.current[p.id]={current:null})} onDirtyChange={setRouterDirtyFlag} renderBranch={(view, draft, setDraft) =>
          <HoldingMonitorEditor ready={settingsReady} plan={view.plans[0]} displayName={view.displayName(view.plans[0])} draft={draft}
            setDraft={setDraft} save={() => {}} error="" allDirty={false} count={1} hideSave/>}/>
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
