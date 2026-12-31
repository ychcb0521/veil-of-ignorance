import {MirrorEventEditor} from './MirrorEventEditor';
import {EVENT_MIRROR_MODE} from '@/lib/fish/qualityMirror';
import {GapRules} from './PaperGapEditor';
import { FishFlowExitEditor } from './FishFlowExitEditor';
import { useQualityTemplateNames } from '@/contexts/QualityTemplateNamesContext';
import { beijingTemplateDay, nextQualityPlanName } from '@/lib/fish/qualityTemplateNames';
import type { QualityPlanTemplate } from '@/lib/fish/qualityPlanTemplates';
import { freezeSavedPlans, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import type { InstantDraftFields } from './instantMonitorLocalDraft';
import { SettingsDraftOnly } from '@/contexts/SettingsDraftOnly';
import { InvestigationEnabled } from './InvestigationEnabled';
import { BackgroundInvestigation } from './BackgroundInvestigation';
import {createContext,useContext,type ReactNode,type ComponentProps} from 'react';
import {createPortal} from 'react-dom';
import {NewAdditionSections,SharedAdditionExits} from './NewAdditionSections';
import {AfterMirrorRules,BeforeMirrorRules,PeriodRules,RoundPicker} from './NewWithdrawalRules';
import {additionFirstDraft} from '@/lib/fish/newWithdrawalDraft';
import {ADDITION_FIRST} from '@/lib/fish/qualityVetoStages';
import { NewMirrorTrigger } from './NewMirrorTrigger';
import { FishSettingsHelp } from './FishSettingsHelp';
import { isSelectedL0, L0_DBL5, L0_DRAWDOWN } from '@/lib/fish/qualityVeto';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { LIVE_ADDITION_V2 } from '@/lib/fish/usdtLiveAddition';
import { isLiveEntryVersion, LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';
import {FishHoldingImpulse1115Settings} from './FishHoldingImpulse1115Settings';
import { useRef, useState } from 'react';
import { SettingsImageButton, useSettingsImageCapture } from './SettingsImageExport';
import { HOLDING_LEDGER_ADDITION_VERSION } from '@/lib/fish/qualityHoldingLedger';
import { FishQualityMonitorSettingsView } from './FishQualityMonitorSettingsView';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { FishQualitySellPlansEditor, TemplatePicker, type SellPlansDraftView } from './FishQualitySellPlansEditor';
import type { VetoStagesDraft } from './FishQualityVetoStagesEditor';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { type QualityGroup } from '@/lib/fish/quality';
import { FishQualityPositionManagement, positionManagementDraft } from './FishQualityPositionManagement';
import { qualityPositionSize } from '@/lib/fish/qualityPositionManagement';
import { EditableQualityRouter, useMonitorDrafts, monitorBaseKey, type MonitorDraft } from './FishMonitorDraft';

const field = 'h-7 min-w-0 rounded-md border border-transparent bg-muted/50 px-2 text-[11px] outline-none hover:bg-muted focus-visible:border-ring/60';
const Inspection = createContext(false);
const actions=['亏损全平','减仓','加仓','盈利全平'] as const;
const parts=['加仓触发','安检通道','平衡线位置及冗余'] as const;
const CookingView=createContext<{action:typeof actions[number];setAction:(v:typeof actions[number])=>void;part:typeof parts[number];profitCut:boolean}>({action:'亏损全平',setAction:()=>{},part:'加仓触发',profitCut:true});
const Cooking = createContext(false);

function Heading({title,index}:{title:string;index:string}) {
  return <h3 className="flex items-center gap-2 text-sm font-semibold">
    <span aria-hidden="true" className="rounded bg-primary/10 px-2 py-1 text-[11px] tabular-nums text-primary">{index}</span>
    {title}
  </h3>;
}

// Keep the algorithm form mounted with its unsaved inputs while showing the other channel.
function PlanFields({renderHolding,...props}:ComponentProps<typeof FishQualitySellPlansEditor>) {
  const inspection=useContext(Inspection);
  const cooking=useContext(Cooking);
  const [slot,setSlot]=useState<HTMLDivElement|null>(null);
  const {action}=useContext(CookingView);
  const capture=useSettingsImageCapture();
  if(cooking && !props.embedded)
    return <FishQualitySellPlansEditor {...props} cookingChannel={!capture && (inspection||action==='加仓'||action==='减仓') ? 'inspection' : 'fire'} renderHolding={renderHolding}/>;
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
function HoldingMonitorEditor({ plan, draft, setDraft, displayName }: {
  plan: QualityGroup; draft: MonitorDraft; setDraft: (draft: MonitorDraft) => void;
  displayName?:string;
}) {
  const inspection=useContext(Inspection);
  const cooking=useContext(Cooking);
  const {action,setAction,part,profitCut}=useContext(CookingView);
  const [picked,setPhase]=useState(0);
  const [visited,setVisited]=useState({before:false,after:false});
  const [conversionError,setConversionError]=useState('');
  const priority=draft.vetoStages.mode===ADDITION_FIRST;
  const enablePriority=()=>{
    try {
      const vetoStages=additionFirstDraft(draft.vetoStages,draft.vetoes);
      setDraft({...draft,vetoStages,addition:{...draft.addition,atrRejectExit:undefined,marginRejectExit:undefined}});
      setConversionError('');
    } catch(error){setConversionError((error as Error).message);}
  };
  const dedicated=!!useContext(GapRules).trigger;
  const standaloneRound=useState(0);
  const update=(vetoes:MonitorDraft['vetoes'])=>setDraft({...draft,vetoes});
  const updateStages=(vetoStages:VetoStagesDraft)=>setDraft({...draft,vetoStages});
  const imageCapture=useSettingsImageCapture();
  const [selected,setSelected]=useState(0);
  const limit=draft.addition.enabled ? Math.min(100,Math.max(0,Math.floor(Number(draft.addition.maxRounds)||0))) : 0;
  const focused=cooking && !imageCapture;
  const closing=action==='亏损全平'||action==='盈利全平';
  const phase=closing?picked:3;
  const exitView=focused && closing ? action : undefined;
  const round=focused?(phase===3?Math.min(Math.max(1,selected),limit):0):Math.min(selected,limit);
  const panel='fish-exit-panel space-y-2 rounded-lg border border-border px-3 py-2.5 text-xs';
  const line='flex min-h-9 items-center gap-1.5 border-t border-border/50 py-1';
  const setting='grid min-w-0 flex-1 grid-cols-[7rem_minmax(0,1fr)] items-center gap-2 text-xs font-medium';
  const flow=<FishFlowExitEditor compact={focused} value={draft.flowExit} onChange={flowExit=>setDraft({...draft,flowExit})}/>;
  const additionEditor=<InvestigationEnabled.Provider value={true}>
    <NewAdditionSections compact={focused} inspection part={focused?part:undefined} inspectionRound={focused?[Math.max(0,round-1),i=>setSelected(i+1)]:standaloneRound} positionExtra={<FishHoldingImpulse1115Settings compact value={draft.impulse1115Classification} onChange={value=>setDraft({...draft,impulse1115Classification:value})}/>} stickyRounds onRemoveRound={(addition,vetoStages)=>setDraft({...draft,addition,vetoStages:vetoStages??draft.vetoStages})} draft={draft.addition} setDraft={addition => setDraft({...draft,addition})} vetoStages={draft.vetoStages} setVetoStages={vetoStages=>setDraft({...draft,vetoStages})}/>
  </InvestigationEnabled.Provider>;
  return <div className="space-y-3" data-testid="quality-monitor-editor" data-plan-id={plan.id}>
    {displayName && <p className="text-xs font-medium">当前方案 · {displayName}</p>}
    {(inspection || (cooking && (action==='加仓'||imageCapture))) && <>
    {focused&&dedicated&&!limit&&<details className="text-xs"><summary className="cursor-pointer text-muted-foreground">其他设置 · 通用条件加仓（未启用）</summary>{additionEditor}</details>}
    {(!focused||!dedicated||!!limit)&&additionEditor}
    </>}
    {!inspection && <>
    {focused && <>
      <div hidden={action!=='减仓'||!profitCut} className={panel}>
        <div className="min-w-0 flex-1 basis-96"><NewMirrorTrigger profitOnly draft={draft.mirror} setDraft={mirror=>setDraft({...draft,mirror})}
          additionEnabled={draft.addition.enabled} holdingLedger={draft.addition.positionVersion===HOLDING_LEDGER_ADDITION_VERSION}/></div>
      </div>
      {closing && <div className="flex flex-wrap items-center justify-between gap-2" data-settings-image-skip="">
        <div role="group" aria-label="适用阶段" className="cook-rounds">
          {['全程通用','镜像前','镜像后未加仓前'].map((label,i)=>
            <button type="button" key={label} onClick={()=>{
              setPhase(i);
              if(i) setVisited(prev=>({...prev,[i===1?'before':'after']:true}));
            }} aria-pressed={phase===i}>{label}</button>)}
        </div>
        <div className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          {priority ? '加仓优先' : <button type="button" className="rounded border px-2 py-1 hover:text-primary" onClick={enablePriority} aria-label="启用加仓优先">旧版 · 启用加仓优先</button>}
          <FishSettingsHelp label="撤出阶段说明">
            {!priority&&<p>当前沿用旧版规则。启用后只修改草稿，原模板不变。加仓各轮原有的镜像限制将取消，拒单不切换，整组替换改为同类覆盖。</p>}
            <p>未加仓时，镜像成交前后分别使用对应页签。首次加仓成交后只按加仓次数切换，镜像减仓继续独立执行。</p>
            <p>全程通用只填一次。各轮只需填写差异，同类覆盖，其他沿用。下轮未填时沿用上一轮的撤出条件。</p>
          </FishSettingsHelp>
        </div>
      </div>}
      {action==='亏损全平'&&phase===1&&draft.mirror.enabled&&draft.mirror.mode===EVENT_MIRROR_MODE&&draft.mirror.event?.schemeI&&
        <MirrorEventEditor view="loss" draft={draft.mirror.event} update={event=>setDraft({...draft,mirror:{...draft.mirror,event}})}/>}
      {closing && <p data-settings-image-skip="" className="text-muted-foreground">按用途分组，指标条件两页共用。触发仍按原规则，不额外判断盈亏。</p>}
      {!priority && conversionError && <p role="alert" className="text-xs text-destructive">{conversionError}</p>}
      {action==='减仓'&&!profitCut&&<p className="text-muted-foreground">支撑下移减仓按原条件执行，不额外判断盈亏。{!limit&&'当前未启用按轮减仓。'}</p>}
      {action==='加仓'&&!limit&&!dedicated&&<p className="py-2 text-muted-foreground">暂无加仓轮次，可在加仓触发中启用条件加仓。</p>}
      {action==='减仓'&&!profitCut&&limit>0 &&
        <div role="group" aria-label="减仓轮次" className="cook-rounds gap-y-1" data-settings-image-skip="">
          {Array.from({length:limit},(_,i)=>
            <button type="button" key={i} aria-pressed={round===i+1} onClick={()=>setSelected(i+1)}>第 {i+1} 次加仓后</button>)}
        </div>}
    </>}
    {imageCapture && priority && <p className="text-xs">加仓优先 · 仅未加仓时区分镜像前后，首次加仓成交后按累计次数切换。</p>}
    <section hidden={focused && ((phase!==0 && phase!==3) || (action==='减仓' && (!limit||profitCut)) || (action==='加仓' && part!=='加仓触发'))} className={panel} aria-label="通用撤出预案">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!focused && <Heading index="01" title="通用撤出预案"/>}
        {!focused && limit>0 && <RoundPicker compact={focused} label="通用预案轮次" limit={limit} value={round} onChange={setSelected}/>}
      </div>
      {((round===0 && (!focused || phase!==3)) || imageCapture) && <>
        {focused && !draft.flowExit?.cba && !draft.flowExit?.ctba
          ? <details><summary className="cursor-pointer py-1 text-muted-foreground">5 分钟转弱卖出 · 未启用</summary>{flow}</details>
          : flow}
        <PeriodRules exitView={exitView} onViewChange={setAction} compact={focused} scope="general" label="通用 " rows={draft.vetoes} update={update}/>
        <div style={focused && action!=='亏损全平'?{display:'none'}:undefined}>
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
      {focused && action==='亏损全平' && phase===0 && limit>0 && <SharedAdditionExits all={draft.addition}
        setDraft={addition=>setDraft({...draft,addition})} vetoStages={draft.vetoStages} setVetoStages={updateStages}/>}
      {(!focused || action==='加仓') && <div>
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
      </div>}
      {((round>0 && (action!=='减仓'||!profitCut)) || (imageCapture && limit>0)) && <NewAdditionSections compact={focused} inspection={false}
        reductionOnly={focused && action==='减仓'} inspectionRound={[Math.max(0,round-1),i=>setSelected(i+1)]}
        draft={draft.addition} setDraft={addition=>setDraft({...draft,addition})}
        vetoStages={draft.vetoStages} setVetoStages={updateStages}/>}
    </section>
    <section hidden={focused && phase!==1} className={panel} aria-label="镜像之前撤出预案">
      {!focused && <Heading index="02" title="镜像之前撤出预案"/>}
      {!focused && <NewMirrorTrigger draft={draft.mirror} setDraft={mirror => setDraft({...draft,mirror})} additionEnabled={draft.addition.enabled} holdingLedger={draft.addition.positionVersion===HOLDING_LEDGER_ADDITION_VERSION}/>}
      {focused ? visited.before && <PeriodRules exitView={exitView} onViewChange={setAction} compact scope="before" label="镜像前 " rows={draft.vetoes} update={update}/> :
      <BeforeMirrorRules compact={focused} rows={draft.vetoes} update={update} stages={draft.vetoStages} updateStages={updateStages}
        enabled={draft.addition.enabled} maxRounds={draft.addition.maxRounds}/>
    }</section>
    <section hidden={focused && phase!==2} className={panel} aria-label="镜像之后撤出预案">
      {!focused && <Heading index="03" title="镜像之后撤出预案"/>}
      {focused ? visited.after && <PeriodRules exitView={exitView} onViewChange={setAction} compact scope="after" label="镜像后 未加仓 " rows={draft.vetoes} update={update}/> :
      <AfterMirrorRules compact={focused} rows={draft.vetoes} update={update} stages={draft.vetoStages}
        updateStages={updateStages} enabled={draft.addition.enabled} maxRounds={draft.addition.maxRounds}
        mirrorEnabled={draft.mirror.enabled}/>}
    </section>
    </>}
  </div>;
}

/** The tab list and algorithm cards are projections of the same draft IDs and order. */
type AddMonitor = (plan: QualityGroup, name: string) => Promise<string>;
type SaveTemplate = (plan: QualityGroup, name: string) => Promise<QualityPlanTemplate>;

function HoldingSaveActions({instantActions,addMonitor, active, view, plans, saveTemplate, account, draftSaved, allDirty, receipt, setReceipt}: {
  instantActions?:ReactNode; active:QualityGroup; view:SellPlansDraftView; plans:QualityGroup[]; addMonitor?:AddMonitor; saveTemplate?:SaveTemplate;
  account?:string; draftSaved?:boolean; allDirty:boolean;
  receipt?:QualityPlanTemplate; setReceipt:(template?:QualityPlanTemplate)=>void;
}) {
  const names = useQualityTemplateNames();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [monitor, setMonitor] = useState(false);
  const [message, setMessage] = useState('');
  const editing = name !== null;
  const open = (copy = false) => {
    setMonitor(copy);
    setMessage("");
    const now = Date.now();
    const reserved = names?.numberedCount('monitor', beijingTemplateDay(now)!);
    view.clearError?.();
    setName(copy ? view.displayName(active)+' 副本' : nextQualityPlanName('monitor', view.plans.map(p => p.label), reserved, now));
    setReceipt(undefined);
    setError('');
  };
  const submit = async () => {
    if (saving.current || name === null || (monitor ? !addMonitor : !saveTemplate)) return;
    if (!name.trim()) { setError(monitor?'请填写方案名称':'请填写模板名称'); return; }
    saving.current = true;
    setPending(true);
    setError('');
    try {
      // 比对未编辑的来源，只冻结这次明确另存的副本。不能按方案编号回查旧版设置。
      const source = plans.find(p => p.id === active.id);
      if (source && planVersionChanges(source).length) throw Error('来源方案的冻结版本不兼容，已保留原内容，不能存为模板。');
      const original = instantActions && !view.dirty ? source : undefined;
      const plan = original ?? view.build(undefined, active.id)[0];
      if (!plan || plan.id !== active.id) throw Error('所选方案已变更，请重新选择后保存模板');
      const snapshot = original ? structuredClone(original) : freezeSavedPlans(plans, [plan])[0];
      if (monitor) setMessage(await addMonitor!(snapshot, name.trim()));
      else setReceipt(await saveTemplate!(snapshot, name.trim()));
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
  const problem = editing ? error : instantActions ? undefined : view.error;
  const alias = receipt && names?.names.get(receipt.id)?.name;
  return <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5 text-[11px]" data-settings-image-skip="">
    {problem && <p role="alert" className="w-full break-words text-destructive">{problem}</p>}
    {editing ? <>
      <label className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="shrink-0">{monitor?"方案名称":"模板名称"}</span>
        <input autoFocus aria-label={monitor?"方案名称":"模板名称"} className={field+' w-full'} value={name} disabled={pending}
          onChange={e => { setName(e.target.value); setError(''); }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
          }}/>
      </label>
      <button type="button" className={button} disabled={pending} onClick={() => setName(null)}>取消</button>
      <button type="button" className={primary} disabled={pending} onClick={() => void submit()}>{pending ? '正在保存…' : monitor ? '新增监测方案' : '保存模板'}</button>
    </> : <>
      {message && !problem && <p role="status" className="w-full">{message}</p>}
      {receipt && !problem ? <p role="status" className="w-full break-words text-primary">
        「{receipt.name}」已保存到本机新版模板库{alias && alias !== receipt.name ? `（编号 ${alias}）` : ''}。{account && '已提交账号同步。'}「烹小鲜」中的模板未切换。
      </p> : draftSaved && !problem && <p role="status" className="mr-auto text-primary">新版草稿已保存到本机</p>}
      {!instantActions && <><SettingsImageButton/>
      <button type="button" className={button+' border border-primary/30 text-primary'} onClick={() => {
        setReceipt(undefined);
        view.save();
      }}>{draftLabel}</button></>}
      {addMonitor && !isLegacyQualityPlan(active) && <button type="button" className={button+' border'} onClick={()=>open(true)}>另存为监测方案</button>}
      {saveTemplate && <button type="button" className={instantActions ? button+' border' : primary} onClick={()=>open()}>另存为模板</button>}
      {instantActions}
    </>}
  </div>;
}

export default function NewHoldingSettings({addMonitor,plans,saveDraft,saveTemplate,account,draftSaved,library,instant}:{
  /** 买后只编辑选中的工作副本，仓位和保存由消化吸收管理。 */
  instant?: {
    templateName?: ComponentProps<typeof FishQualitySellPlansEditor>['templateName'];
    onDirtyChange?: (dirty:boolean)=>void;
    restored?: InstantDraftFields;
    renderActions: (view: SellPlansDraftView, readFields:()=>InstantDraftFields) => ReactNode;
  };
  plans: QualityGroup[];
  saveDraft:(plans:QualityGroup[], copies?:QualityGroup[])=>void;
  addMonitor?: AddMonitor;
  saveTemplate?: SaveTemplate;
  library?: ComponentProps<typeof TemplatePicker>['actions'];
  account?:string;
  draftSaved?:boolean;
}) {
  const imageCapture=useSettingsImageCapture();
  const draftOnly=useContext(SettingsDraftOnly);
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
  const { positions, setPositions, setDrafts, forPlan, changed, controllers, setRouterDirtyFlag,
    extraDirty, merge, copyDrafts } = useMonitorDrafts(plans, definitions, undefined, !!instant, instant?.restored?.monitor);
  const [standalone,setInspection]=useState(false);
  const [action,setAction]=useState<typeof actions[number]>('亏损全平');
  const [part,setPart]=useState<typeof parts[number]>('加仓触发');
  const [profitCut,setProfitCut]=useState(true);
  const rules=useContext(GapRules);
  const inspection=instant ? !imageCapture && action==='加仓' && part==='安检通道' : standalone;
  return <CookingView.Provider value={{action,setAction,part,profitCut}}><Cooking.Provider value={!!instant}><InvestigationEnabled.Provider value={inspection}><Inspection.Provider value={inspection}>
    {instant ? <>
      <h3 className="cook-title">消防通道</h3>
      <div role="group" aria-label="消防操作" className="cook-rounds cook-withdrawal" data-settings-image-skip="">
        {actions.map(item=><button type="button" key={item} onClick={()=>{setAction(item);setPart('加仓触发')}} aria-pressed={action===item}>{item}</button>)}
      </div>
      {action==='加仓'&&<div className="cook-phases" role="group" aria-label="加仓条件" data-settings-image-skip="">
        {parts.map(item=><button key={item} type="button" aria-pressed={part===item} onClick={()=>setPart(item)}>{item}</button>)}
      </div>}
      {action==='减仓'&&<div className="cook-phases" role="group" aria-label="减仓分类" data-settings-image-skip="">
        {['亏损时减仓','盈利时减仓'].map((item,i)=><button key={item} type="button" aria-pressed={profitCut===!!i} onClick={()=>setProfitCut(!!i)}>{item}</button>)}
      </div>}
      {(imageCapture||action==='亏损全平')&&rules.loss}
      {(imageCapture||action==='盈利全平')&&rules.profit}
      {(imageCapture||(action==='加仓'&&part==='平衡线位置及冗余'))&&rules.balance}
      {(imageCapture||inspection)&&rules.inspection}
      {(imageCapture||(action==='加仓'&&part==='加仓触发'))&&rules.trigger}
    </> : <div role="group" aria-label="新版持仓监测通道"  className="fish-channel-tabs mb-2 flex border-b border-border">
      {['消防通道','安检通道'].map((name,i)=><button type="button" key={name} aria-pressed={inspection===(i===1)}
        onClick={()=>setInspection(i===1)}
        className="border-b-2 border-transparent px-2 py-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-primary">{name}</button>)}
    </div>}
  <div className="contents" onChangeCapture={() => setReceipt(undefined)}>
  <PlanFields localSellFields={instant?.restored?.sell} onDirtyChange={instant?.onDirtyChange} plans={plans} ready singlePlan={!!instant} templateName={instant?.templateName} onSave={next=>{
    setReceipt(undefined);
    saveDraft(next, [...templateCopies.current.values()]);
    templateCopies.current.clear();
    setPositions({});
  }} onSelectPlan={choosePlan} onCopyPlan={(source,copy)=>{
    if (planVersionChanges(source).length) throw Error('来源方案的冻结版本不兼容，已保留原内容。');
    if (source.id.startsWith('template:')) {
      if (!copy.frozenVersions?.length) throw Error('模板缺少冻结版本，不能从它新建方案。');
      templateCopies.current.set(copy.id, structuredClone(copy));
      return;
    }
    copyDrafts(source, copy);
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
        const d=forPlan(p),n=d.vetoes.filter(v=>v.enabled).length+(d.mirror.enabled?1:0)+(d.addition.enabled?1:0)+[d.addition,...d.addition.otherRounds].slice(0,Math.max(1,Number(d.addition.maxRounds)||1)).filter(r=>r.sellSwitch?.enabled).length+(d.vetoStages.enabled?d.vetoStages.stages.length:0);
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
        <EditableQualityRouter localRouter={instant?.restored?.router} inspection={inspection} Editor={PlanFields} plan={p} ready controller={controllers.current[p.id]??(controllers.current[p.id]={current:null})} onDirtyChange={setRouterDirtyFlag} renderBranch={(view, draft, setDraft) =>
          <HoldingMonitorEditor plan={view.plans[0]} displayName={view.displayName(view.plans[0])} draft={draft} setDraft={setDraft}/>}/>
      </div>)}
      {active&&isLegacyQualityPlan(active)?<div className="space-y-3" data-testid="quality-monitor-legacy" data-plan-id={active.id}>
        <p className="text-xs font-medium">持仓监测 · {planName(active)}</p>
        {inspection ? <p className="text-xs">此历史方案只读，请在消防通道转为可编辑副本。</p> : <fieldset disabled className="min-w-0"><FishQualityMonitorSettingsView plan={active} holdingOnly showSize={false}/></fieldset>}
      </div>:active && !active.router ? <HoldingMonitorEditor key={active.id} plan={active}
        draft={forPlan(active)} setDraft={draft=>setDrafts(current=>({...current,[active.id]:{base:monitorBaseKey(active),draft}}))}/>:null}
      {inspection && instant && !draftOnly && <BackgroundInvestigation/>}
      {active ? <div className="contents" data-testid={active.router ? 'quality-monitor-router-settings' : undefined}>
        <HoldingSaveActions instantActions={instant?.renderActions(view, () => ({
          sell:view.localSellFields?.(),
          ...(active.router ? {router:controllers.current[active.id]?.current?.localFields()} : {monitor:forPlan(active)}),
        }))} addMonitor={addMonitor} key={active.id} view={view} active={active} plans={[...plans,...templateCopies.current.values()]} account={account}
          allDirty={view.algorithmsDirty || view.plans.some(p=>p.id!==active.id&&changed(p))}
          saveTemplate={saveTemplate} draftSaved={draftSaved && !view.algorithmsDirty} receipt={receipt} setReceipt={setReceipt}/>
      </div> : <p className="pb-3 text-[11px] text-muted-foreground">请在消防通道新增方案，再设置条件。<SettingsImageButton className="ml-2"/></p>}
      {imageCapture&&<div hidden data-settings-image-include="">{view.plans.filter(p=>p.id!==active?.id&&!p.router).map(p=><div key={p.id}><h3>持仓监测 · {planName(p)}</h3>{isLegacyQualityPlan(p)?<FishQualityMonitorSettingsView plan={p} holdingOnly showSize={inspection}/>:<HoldingMonitorEditor plan={p} displayName={planName(p)} draft={forPlan(p)} setDraft={()=>{}}/>}</div>)}</div>}
    </>;
  }}/>
  </div>
    {inspection && !instant && <BackgroundInvestigation/>}
  </Inspection.Provider></InvestigationEnabled.Provider></Cooking.Provider></CookingView.Provider>;
}
