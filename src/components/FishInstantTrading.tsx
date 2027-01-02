import {bestMonitor,withNet90,BEST_NAME,bestPositionIssue} from '@/lib/fish/best2026';
import {CookingSection} from './CookingSection';
import {cooldownHours} from '@/lib/fish/paperLossCooldown';
import {newPaperMemoryExit} from '@/lib/fish/paperRecoveryPolicy';
import {INSTANT_TEMPLATE_MONITOR,readInstantMonitorSettings} from '@/lib/fish/instantMonitorSettings';
import {DIGEST_TEMPLATE,liveDigest} from '@/lib/fish/liveDigest';
import {PaperGapEditor} from './PaperGapEditor';
import {paperGapForEdit} from '@/lib/fish/paperGap';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import { USDT_LINK_RECHECK, USDT_LIST_SUPERSEDED } from '@/lib/fish/usdtIssueText';
import { FishStatusLine } from './FishStatusLine';
import { useFishDeviceRole } from '@/lib/fish/deviceRoles';
import { paperLiveDiverged } from '@/lib/fish/paperLiveConsistency';
import { FishUsdtPositions } from './FishUsdtPositions';
import { LiveExtrasSettings } from './LiveExtrasSettings';
import { UsdtEntryTimeline } from './UsdtEntryTimeline';
import { useQualityTemplateNames } from '@/contexts/QualityTemplateNamesContext';
import type {QualityTemplateName} from '@/lib/fish/qualityTemplateNames';
import { instantDraftStorage, type InstantDraftFields } from './instantMonitorLocalDraft';
import { SettingsDraftOnly } from '@/contexts/SettingsDraftOnly';
import { stableEntryJson } from '@/lib/fish/preEntryThreeStage';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, BriefcaseBusiness, ChevronRight, Clock3, Filter, Pause, Pickaxe, Play, Plug, Settings2, Shield, SlidersHorizontal, Zap } from 'lucide-react';
import { useScreenedInstantPositions } from '@/contexts/FishQualityContext';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { instantMonitorTemplateIssue, type InstantMonitorPlanChoice, type InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { assessUsdtLiveCompatibility } from '@/lib/fish/usdtLiveCompatibility';
import { activeQualityPlanTemplates, mergeQualityPlanTemplates, qualityTemplateKind } from '@/lib/fish/qualityPlanTemplates';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { FishPopoverContent } from './FishPopoverContent';
import type { QualityGroup } from '@/lib/fish/quality';
import { replaceQualitySellPlans } from '@/lib/fish/qualitySellPlans';
import { FishSettingsHelp } from './FishSettingsHelp';
import { TemplatePicker } from './FishQualitySellPlansEditor';
import { FishInstantPositionSettings } from './FishInstantPositionSettings';
import { FishConditionDialogContent, FishConditionSettings } from './FishConditionSettings';
import NewHoldingSettings from './NewHoldingSettings';
import { FishQualityMonitorSettingsView } from './FishQualityMonitorSettingsView';
import { SettingsImageButton } from './SettingsImageExport';
import { FishQualityInfo, FishQualityModule, qualityPauseAction, qualityPrimaryAction, qualityRowItem, qualitySettingsAction } from './FishQualityModule';
import { Popover, PopoverTrigger } from './ui/popover';
import { Dialog } from './ui/dialog';
import { Switch } from './ui/switch';
import { USDT_EXECUTION_SAFETY } from '@/lib/fish/usdtLiveEntry';
import { usdtHandoffBlockedText } from '@/lib/fish/usdtHandoffNotice';

function InstantHoldingPlanEditor({ basic, position, plan, applied, templateId, recovery, setRecovery, save, templateName, saving, draftOnly, error, saveTemplate, account, onDirtyChange }: {
  basic:ReactNode; position:ReactNode; applied?:InstantMonitorSettings; templateId:string; recovery:boolean; setRecovery:(value:boolean)=>void;
  saveTemplate: FishQualityState['saveHoldingTemplate']; account?:string; onDirtyChange:(dirty:boolean)=>void;
  plan: QualityGroup; save: (plan?: QualityGroup) => Promise<boolean>; templateName?: QualityTemplateName;
  saving: boolean; draftOnly: boolean; error: string;
}) {
  const study = useMemo(() => ({ version: 1 as const, startedAt: 0, entryMode: 'signal' as const, observeHours: 0, tracking: false,
    groups: [], samples: [], results: [], sellPlans: [plan] }), [plan]);
  const [problem, setProblem] = useState('');
  const [storage] = useState(() => account ? instantDraftStorage(account, applied, templateId, plan) : undefined);
  const [local,setLocal] = useState(() => {
    try { return {saved:storage?.read(),issue:''}; }
    catch { return {saved:undefined,issue:'无法读取本机草稿，原方案未改动。'}; }
  });
  const [restored,setRestored] = useState<InstantDraftFields>();
  const [notice,setNotice] = useState('');
  const [gap,setGap]=useState(()=>paperGapForEdit(plan.paperGap));
  const gapDirty=gap!==plan.paperGap;
  const withGap=(p:QualityGroup)=>{
    if(!gap&&!plan.paperGap)return p;
    const {paperGap,frozenVersions,...base}=p;
    return freezeQualityPlan({...base,...(gap?{paperGap:gap}:{})});
  };
  const [usingLocal,setUsingLocal] = useState(false);
  const saveLocal = (readFields:()=>InstantDraftFields, validate:()=>void) => {
    if (!storage || saving) return;
    setProblem('');
    setNotice('');
    if (local.saved && !usingLocal && !window.confirm('覆盖当前原方案已有的本机草稿？')) return;
    try {
      const saved=storage.write({...readFields(),recovery,paperGap:gap??null},local.saved);
      setLocal({saved,issue:''});
      setUsingLocal(true);
    } catch {
      setProblem('本机草稿保存失败。请检查浏览器存储或其他窗口的修改，当前编辑仍保留。');
      return;
    }
    // 草稿允许未完成的输入。写入确认后再单独检查，提醒用户正式应用的缺项。
    let hint='';
    try { validate(); }
    catch (cause) { hint = cause instanceof Error ? cause.message : '请核对监测条件。'; }
    setNotice('本机草稿已保存，未应用。'+hint);
  };
  const apply = async (next?:QualityGroup) => {
    if (draftOnly || saving || !await save(next)) return;
    if (usingLocal && local.saved) {
      try { storage?.remove(local.saved); } catch { /* 正式设置已保存，本机草稿仍按原方案隔离。 */ }
    }
  };
  const saveCopy = (plans: QualityGroup[]) => {
    if (draftOnly) return;
    if (plans.length !== 1 || plans[0].id !== plan.id) throw Error('监测模板已变更，请重新选择');
    const next = replaceQualitySellPlans(study, plans).sellPlans?.[0];
    if (!next) throw Error('未找到持仓监测工作副本');
    void apply(withGap(next));
  };
  return <fieldset disabled={saving} className="min-w-0" onChangeCapture={()=>setNotice('')} onClickCapture={event=>{
    if ((event.target as HTMLElement).closest('button')) setNotice('');
  }}>
    <PaperGapEditor live={templateId===DIGEST_TEMPLATE&&!!gap?.return373B} basic={basic} memory={recovery&&!!newPaperMemoryExit({version:INSTANT_TEMPLATE_MONITOR,paperExecution:'paper-recovery-v3',templateId,name:plan.label??templateId,plan:{...plan,paperGap:gap}})} position={position} value={gap} set={g=>{setGap(g);if(g)setRecovery(true);onDirtyChange?.(true);}}>
    <NewHoldingSettings key={restored ? "restored" : "original"} plans={study.sellPlans} saveDraft={saveCopy} saveTemplate={saveTemplate?((p,n)=>saveTemplate(withGap(p),n)):undefined} account={account} instant={{ templateName, onDirtyChange:dirty=>onDirtyChange(dirty||gapDirty), restored, renderActions: (view,readFields) =>
      <>
        {(problem || view.error || error) && <p role="alert" className="w-full break-words text-destructive">{problem || view.error || error}</p>}
        {local.issue && <p role="alert" className="w-full text-destructive">{local.issue}</p>}
        {notice ? <span role="status" className="order-first mr-auto text-xs text-primary">{notice}</span>
          : view.dirty && <span className="order-first mr-auto text-xs text-muted-foreground">工作副本有未保存的修改</span>}
        {local.saved && !usingLocal && <button type="button" className="rounded-md border px-2 py-1.5" onClick={()=>{
          if (!local.saved || (view.dirty && !window.confirm('恢复本机草稿将替换当前未保存的编辑，继续？'))) return;
          setRestored(local.saved.fields);
          setRecovery(!!local.saved.fields.recovery);setGap(paperGapForEdit(local.saved.fields.paperGap===undefined?plan.paperGap:local.saved.fields.paperGap??undefined));
          setUsingLocal(true);
          setProblem('');
          setNotice('已恢复本机草稿，未应用。');
        }}>恢复本机草稿</button>}
        {storage && <button type="button" className="rounded-md border border-primary/50 px-2 py-1.5 text-primary"
          onClick={()=>saveLocal(readFields,()=>{if(view.dirty) view.build(undefined,plan.id);})}>保存本机草稿</button>}
        {!draftOnly && <SettingsImageButton/>}
        <button type="button" className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-40"
          disabled={saving || draftOnly} onClick={() => {
            setProblem('');
            // 未编辑时直接保留所选模板快照。异步写入失败也不清除表单的修改标记。
            if(gap&&!recovery){setProblem('模拟首仓规则需要启用离线恢复 v3');return;}
            if (!view.dirty) { try{void apply(gapDirty?withGap(plan):undefined);}catch(e){setProblem(String(e));}return; }
            try { saveCopy(view.build(undefined, plan.id)); }
            catch (cause) { setProblem(cause instanceof Error ? cause.message : '监测条件无效'); }
          }}>{saving ? '保存中…' : '保存设置'}</button>
      </>
    }}/>
    </PaperGapEditor>
  </fieldset>;
}

function HoldingTemplateSettings({ state, done, preview, positionReady, oldExecutor, supportsLiveExits }: {
  oldExecutor?: boolean; supportsLiveExits?:boolean;
  state: FishQualityState; done: () => void; preview?: ReactNode; positionReady: boolean;
}) {
  const names=useQualityTemplateNames();
  const monitor = state.instantMonitor;
  const current = monitor?.settings;
  // 同一账号核对/重试时不重建编辑器。模板 ID 不足以判定方案相同，完整冻结内容也须一致。
  const [selected, setSelected] = useState(current);
  const changed = useMemo(() => selected !== current && stableEntryJson(selected) !== stableEntryJson(current), [selected, current]);
  const draftOnly = !!preview || changed || !monitor;
  const [id, setId] = useState(selected?.templateId ?? '');
  const hours=cooldownHours(selected?.paperLossCooldown)??36;
  const [cooldown,setCooldown]=useState(!!selected?.paperLossCooldown);
  const [recovery,setRecovery]=useState(selected?.paperExecution==='paper-recovery-v3');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const templates = useMemo(() => activeQualityPlanTemplates({planTemplates: mergeQualityPlanTemplates(
    mergeQualityPlanTemplates(state.study.planTemplates, state.monitorSettings?.study?.planTemplates), state.templateCatalog,
  )}).filter(t => qualityTemplateKind(t) === 'monitor'),
  [state.study.planTemplates, state.monitorSettings?.study?.planTemplates, state.templateCatalog]);
  const reference=templates.find(t=>t.id===DIGEST_TEMPLATE);
  const [verified,setVerified]=useState<{source:InstantMonitorPlanChoice;choice?:InstantMonitorPlanChoice}>();
  useEffect(()=>{
    if(!reference)return;
    let active=true;
    void bestMonitor(reference).then(choice=>{if(active)setVerified({source:reference,choice})},
      ()=>{if(active)setVerified({source:reference})});
    return ()=>{active=false};
  },[reference]);
  const standard=verified?.source===reference?verified?.choice:undefined;
  const net90=useMemo(()=>standard ? withNet90(standard) : undefined,[standard]);
  // An applied snapshot may already have edits even when its template ID matches the catalog.
  const [copy, setCopy] = useState<InstantMonitorPlanChoice>();
  const [revision, setRevision] = useState(0);
  const [dirty,setDirty]=useState(false);
  const loadCurrent = useCallback(() => {
    setSelected(current);
    setId(current?.templateId ?? '');
    setCooldown(!!current?.paperLossCooldown);
    setRecovery(current?.paperExecution === 'paper-recovery-v3');
    setCopy(undefined);
    setDirty(false);
    setRevision(n => n + 1);
    setError('');
  }, [current]);
  const edited = dirty || cooldown !== !!selected?.paperLossCooldown || !!copy || id !== (selected?.templateId ?? '') || recovery !== (selected?.paperExecution === 'paper-recovery-v3');
  useEffect(() => {
    if (changed && !edited && !saving && (!preview || current)) loadCurrent();
  }, [changed, edited, saving, preview, current, loadCurrent]);
  const choose = (template?: InstantMonitorPlanChoice, applied=false) => {
    if (draftOnly) return;
    if (dirty && !window.confirm('切换模板会放弃工作副本中未保存的修改，继续切换？')) return;
    setDirty(false);
    if(template&&(template===standard||template===net90))setRecovery(true);
    setCopy(template && structuredClone(template));
    setId(applied ? selected?.templateId ?? '' : template?.id ?? '');
    setRevision(n => n + 1);
    setError('');
  };
  const choice = useMemo(() => copy ?? (selected && id === selected.templateId
    ? {id, name:selected.name, plan:selected.plan} : undefined), [copy,id,selected]);
  const referencePlan=choice?.plan.paperGap?.holdingNetExit ? net90 : standard;
  const canonical=!!referencePlan && choice?.id===referencePlan.id && choice.name===referencePlan.name &&
    stableEntryJson(choice.plan)===stableEntryJson(referencePlan.plan);
  const positionIssue=canonical?bestPositionIssue(state.account,positionReady&&!draftOnly?state.instantPosition?.settings:undefined):'';
  const choiceName=choice&&names?.forMonitor(choice.plan,choice.id);
  const issue = choice && instantMonitorTemplateIssue(choice);
  const liveCompat = useMemo(() => choice && !issue ? assessUsdtLiveCompatibility(choice.plan) : undefined, [choice, issue]);
  const save = async (plan?: QualityGroup) => {
    if (draftOnly || !monitor || id && !choice || issue) return false;
    setError('');
    setSaving(true);
    try {
      const next=plan && choice ? { ...choice, plan, name: plan.label } : choice;
      if(next?.plan.paperGap?.liveExits){
        if(!supportsLiveExits)throw Error('实盘卖出未应用，请连接支持 1373 卖出的执行器再保存。');
        if(!liveDigest(next.id,next.plan.paperGap)?.liveExits)throw Error('实盘卖出模板不匹配，未保存。');
      }
      if(next?.plan.paperGap&&!recovery)throw Error('模拟首仓规则需要启用离线恢复 v3');
      if(recovery && next) await monitor.save(next,'paper-recovery-v3',cooldown); else await monitor.save(next);
      if(canonical && !plan && state.account){
        const saved=readInstantMonitorSettings(state.account);
        if(saved?.templateId!==DIGEST_TEMPLATE||saved.name!==referencePlan?.name||saved.paperExecution!=='paper-recovery-v3'||
           stableEntryJson(saved.plan)!==stableEntryJson(referencePlan?.plan))throw Error('2026最优保存后读回不一致，请核对当前持仓模板');
      }
      if (mounted.current) done();
      return true;
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '持仓监测设置保存失败');
      return false;
    } finally {
      if (mounted.current) setSaving(false);
    }
  };
  const saveNotice = saving ? '正在确认保存…' : '';
  const editable = choice && !issue && !isLegacyQualityPlan(choice.plan) ? choice : undefined;
  if (preview && !selected) return <FishConditionSettings dialog description="核对账号保存的设置" title="消化吸收 · 烹小鲜">
    {preview}
  </FishConditionSettings>;
  const position=<>
    {positionReady && !draftOnly ? <FishInstantPositionSettings compact control={state.instantPosition}/>
      : !draftOnly && state.instantPosition && <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          仓位设置待核对，持仓方案可编辑。
          {state.instantPreferenceStatus === 'error' && state.retryInstantPreferences &&
            <button type="button" className="text-primary" onClick={state.retryInstantPreferences}>重试读取</button>}
        </div>}
  </>;
  const basic=<>
    <div className="cook-template">
      <label className="fish-template-picker">
        <span className="font-medium">持仓监测模板</span>
        <select className="min-w-0 rounded-md border bg-background px-2 py-1.5" value={copy && canonical ? (referencePlan===net90?'best:net90':'best:2026') : copy ? copy.id : id ? 'applied:'+id : ''}
          onChange={event => {
            const value=event.target.value;
            if(value==='best:net90'&&net90)choose(net90);
            else if(value==='best:2026'&&standard)choose(standard);
            else if (selected && value === 'applied:'+selected.templateId) choose(undefined,true);
            else choose(templates.find(t => t.id === value));
          }} disabled={saving || draftOnly}>
          <option value="">消化吸收默认规则</option>
          {standard&&<option value="best:2026">2026最优 · 基准</option>}
          {net90&&<option value="best:net90">{net90.name} · 模拟</option>}
          {selected && <option value={'applied:'+selected.templateId}>{selected.plan.paperGap?.liveExits&&('实盘卖出 '+[selected.plan.paperGap.liveExits.net90?'90%':'',selected.plan.paperGap.liveExits.price?'5h '+selected.plan.paperGap.liveExits.price+'%/5%':''].filter(Boolean).join(' ＋ ')+' ｜ ')}{selected.plan.paperGap?.razorB555Exit?'卖出 · 5h 5%/5% ＋ ':''}{selected.plan.paperGap?.razorBExit?'卖出 · 5h 8%/5% ＋ ':''}{selected.plan.paperGap?.additionNet55 ? (selected.plan.paperGap.holdingNetExit?'加仓 ＜ 55% ＋ 全平 ≥ 90% · 模拟':'加仓 ＜ 55% · 模拟') : selected.plan.paperGap?.holdingNetExit ? '持仓净累积回撤 ≥ 90% · 模拟' : names?.forMonitor(selected.plan,selected.templateId)?.name??selected.name}{draftOnly ? '（本机）' : '（已应用）'}</option>}
          {copy && !templates.some(t=>t.id===copy.id) && <option value={copy.id}>{copy.name}（工作副本）</option>}
          {templates.map(t => <option key={t.id} value={t.id}>{t.formal?t.name:names?.names.get(t.id)?.name??t.name}</option>)}
        </select>
      </label>
      {choiceName && choiceName.originalName !== choiceName.name && <FishSettingsHelp label="模板原名">
        <p className="break-words">原名：{choiceName.originalName}</p>
      </FishSettingsHelp>}
      {!draftOnly && reference && <button type="button" className="rounded border px-2 py-1 text-xs" disabled={saving||!standard}
        onClick={()=>choose(standard)}>{verified?.source===reference&&!standard?'基准版本不符':'载入 '+BEST_NAME}</button>}
      {!draftOnly && reference && <button type="button" className="rounded border px-2 py-1 text-xs" disabled={saving||!net90}
        onClick={()=>choose(net90)}>载入 2026最优＋90%全平（模拟）</button>}
      {!draftOnly && <div data-settings-image-skip="">
        <TemplatePicker cooking actions={{owner:state.account,templates,includeBothHoldingEditions:true,
          restore:state.restorePlanTemplate}} disabled={saving} onUse={choose}/>
      </div>}
    </div>
    <div className="cook-account">
    {choice && recovery && <label className="flex items-center gap-2 text-xs" title={`同币全平净亏后，${hours} 小时内扫到跳过开仓，满 ${hours} 小时放行。跳过不续期。`}><input type="checkbox" checked={cooldown} disabled={saving || draftOnly} onChange={e=>setCooldown(e.target.checked)}/>同币亏损冷却 {hours} 小时</label>}
    {choice && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={recovery} disabled={saving || draftOnly} onChange={e=>setRecovery(e.target.checked)}/>新模拟仓使用离线恢复 v3</label>}
    </div>
    {canonical && recovery && !dirty &&
      <p className="text-xs text-muted-foreground">{referencePlan?.name} · {edited?'工作副本，保存后生效':positionIssue?'持仓模板匹配':'已应用'}
        {positionIssue&&<span className="text-destructive"> · {positionIssue}</span>}</p>}
    {choice?.id===DIGEST_TEMPLATE&&choice.plan.paperGap?.return373B&&!supportsLiveExits&&
      <p role="status" className="text-xs text-destructive">尚未连接支持 1373 实盘卖出的执行器。新增实盘卖出不可用，模拟设置独立。</p>}
    {!dirty && choice?.plan.paperGap?.holdingNetExit && !choice.plan.paperGap.liveExits && <p className="text-xs text-muted-foreground">
      持仓正峰回撤 ≥ 90% 仅用于新模拟仓。捕捞请另选「2026最优＋55%」，实盘执行器沿用原规则。
    </p>}
    {oldExecutor && choice?.id===DIGEST_TEMPLATE && choice.plan.paperGap?.return373B &&
      <p role="status" className="text-xs text-destructive">当前执行器不支持新版规则，需切换至 1344 才能接收本模板的新实盘首仓。</p>}
    {liveCompat?.liveOpenBlockReason && (
      <div role="status" className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
        {liveCompat.liveOpenBlockReason && <p className="font-medium text-amber-300">币安实盘提示：{liveCompat.liveOpenBlockReason}</p>}
      </div>
    )}
  </>;
  return <FishConditionSettings dialog imageExport={!!editable} title="消化吸收 · 烹小鲜"
    description={draftOnly ? editable ? '本机草稿 · 可保存到本机，核对一致后才能应用' : '本机副本 · 只读' : '保存设置仅影响新持仓'}>
    {preview}
    {changed && edited && !preview && !saving && <div role="alert" className="mb-2 space-y-1 text-xs">
      <p>账号设置与草稿原方案不一致。已保留草稿，不能覆盖账号设置。</p>
      <button type="button" className="rounded border px-2 py-1" onClick={loadCurrent}>放弃草稿并载入账号设置</button>
    </div>}
    <SettingsDraftOnly.Provider value={draftOnly}>
    <div className="fish-after cook-form min-w-0 space-y-3">
    {editable ? <InstantHoldingPlanEditor basic={basic} position={position} key={revision} plan={editable.plan} applied={selected} templateId={editable.id} recovery={recovery} setRecovery={setRecovery} save={save} templateName={choiceName}
      saving={saving} draftOnly={draftOnly} error={error} saveTemplate={draftOnly ? undefined : state.saveHoldingTemplate} account={state.account} onDirtyChange={setDirty}/> : <>
    <CookingSection kind="basic">{basic}</CookingSection>
    <CookingSection kind="position">{position}</CookingSection>
    <CookingSection kind="fire">
    {!choice && <p className="text-muted-foreground">5 分钟收盘时 CDA 原始值低于 −10 或 DBL-5 防守线断裂则卖出。下跌 5% 止损，上涨 2% 卖出原始数量的 71.5%。</p>}
    {choice && !issue && isLegacyQualityPlan(choice.plan) && <details className="rounded-lg border p-3">
      <summary className="cursor-pointer text-xs">历史引擎 · 查看原持仓监测条件（只读）</summary>
      <fieldset disabled className="min-w-0">
        <FishQualityMonitorSettingsView plan={choice.plan} templateName={choiceName} savedOnly showSize={false}/>
      </fieldset>
    </details>}
    </CookingSection>
    {saveNotice && <p role="status" className="text-muted-foreground">{saveNotice}</p>}
    {(error || issue) && <p role="alert" className="text-destructive">{error || issue}</p>}
    <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t px-4">
      <button type="button" className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-40"
      disabled={draftOnly || saving || !!issue || (!!id && !choice)} onClick={() => void save()}>{saving ? '保存中…' : '保存设置'}</button></div>
    </>}
    </div>
    </SettingsDraftOnly.Provider>
  </FishConditionSettings>;
}

const settingsItem = 'flex min-h-8 w-full items-center gap-2 rounded px-2.5 py-1 text-left text-xs outline-none hover:bg-muted focus-visible:bg-muted disabled:opacity-40';
const liveSummary = settingsItem + ' cursor-pointer list-none [&::-webkit-details-marker]:hidden';
const detailArrow = 'ml-auto size-3.5 shrink-0 text-muted-foreground group-open:rotate-90';
const focusSettings = (panel: HTMLDivElement | null) => panel?.focus({ preventScroll: true });

const briefStage = new Map([
  ['正在核对实盘连接与持仓', '实盘核验中'],
  ['正在后台校准实盘金额', '金额校准中'],
  ['正在核对消化吸收持仓记录', '持仓核验中'],
  ['账号设置读取失败，正在自动重试', '账号设置重试中'],
  ['烹小鲜读取失败，正在重试', '烹小鲜重试中'],
  ['正在读取消化吸收设置', '读取设置中'],
  ['正在核对烹小鲜', '核对设置中'],
  ['正在恢复该信号的原始筛选进度', '恢复进度中'],
  ['正在恢复待处理信号的原始条件', '恢复条件中'],
  ['待筛队列读取失败，正在重试', '队列重试中'],
]);

export function FishInstantTrading({ state, capturing, children }: { state: FishQualityState; capturing?: boolean; children: ReactNode }) {
  const [settingsView, setSettingsView] = useState<'menu' | 'after' | 'extras' | 'live' | 'missed' | null>(null);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const instant = useScreenedInstantPositions();
  const follow = instant?.usdtFollow;
  const tradeRole = useFishDeviceRole(follow?.owner,'trade');
  const live = instant?.usdtLive;
  const [pairCode, setPairCode] = useState('');
  const [pairIssue, setPairIssue] = useState('');
  const [pairSaving, setPairSaving] = useState(false);
  const automatic = state.automaticScreening, cda = state.cdaTracking;
  const instantReady = state.instantPreferenceStatus ? state.instantPreferenceStatus === 'ready' : state.ready;
  const restore = state.instantMonitor?.restoreStatus;
  const monitorReady = instantReady ? restore !== 'loading' && restore !== 'error' : state.monitorPreferencesReady && restore === 'ready';
  const settingsIssue = state.instantPreferenceStatus === 'error';
  const waiting = !monitorReady && <div className="mb-2 flex flex-wrap items-center gap-2 py-2 text-xs text-muted-foreground">
    <span role={settingsIssue || restore === 'error' ? 'alert' : 'status'}>{restore === 'error' ? '本机持仓备份读取失败，每 15 秒自动重试'
      : settingsIssue ? '消化吸收设置读取失败，正在自动重试'
      : instantReady || state.monitorPreferencesReady ? '正在核对本机持仓备份…' : '正在核对账号保存的持仓设置…'}</span>
    {settingsIssue && state.retryInstantPreferences &&
      <button type="button" className="rounded border px-2 py-1 text-foreground" onClick={state.retryInstantPreferences}>重试读取</button>}
  </div>;
  const settingsDialog = settingsView === 'after' || settingsView === 'extras';
  const closeSettings = () => setSettingsView(null);
  const pending = automatic?.backgroundRecoveryOnly ? 0 : automatic?.pending ?? 0;
  const screeningPending = automatic?.screeningPending ?? (pending > 0 && !!(automatic?.settings ?? state.preEntry?.library.settings)?.plans.length);
  const direct = instantReady && (!automatic?.settings || automatic.settings.screeningEnabled === false);
  const directProcessing = pending ? automatic?.directPending : direct;
  const needsSettings = pending > 0 && instantReady && !screeningPending;
  const screening = !automatic?.backgroundRecoveryOnly && !automatic?.paused && (!!state.preEntry?.automaticRunning || screeningPending && !automatic?.waitingReason);
  const realPositions = follow?.connected && !live?.issue ? live?.snapshot?.positions : undefined;
  const liveHolding = !!realPositions?.length;
  const following = realPositions?.some(position => position.direction === 'long' && follow?.statuses.some(status =>
    status.state === 'tracking' && (status.market ?? status.symbol.replace(/\//g, '')) === position.symbol &&
    Number(position.quantity) === status.quantity));
  const holding = liveHolding || !!instant?.positions.length;
  const verifiedExecutor = follow?.executionSafety === USDT_EXECUTION_SAFETY;
  const { label: stage, icon: StageIcon } = holding ? { label: '持仓中', icon: BriefcaseBusiness }
    : !automatic?.backgroundRecoveryOnly && !automatic?.paused && automatic?.waitingReason ? { label: automatic.waitingReason, icon: Clock3 }
    : screening ? { label: directProcessing ? '处理中' : '筛选中', icon: Filter }
    : automatic?.paused && pending > 0 ? { label: directProcessing ? '处理已暂停' : '筛选已暂停', icon: Pause }
    : capturing ? { label: '捕捞中', icon: Pickaxe } : { label: '等待中', icon: Clock3 };
  const shortStage = briefStage.get(stage);
  const archiveIssue = automatic && live?.archiveIssue;
  const followStatus = follow?.connected
    ? follow.handoff && !follow.handoff.authorized ? '未取得交易许可' : follow.paused ? '开仓已暂停' : verifiedExecutor ? '已连接' : '待更新'
    : follow?.manuallyDisconnected ? '已手动断开' : follow?.issue ? '后台重连中' : '连接中';
  const screeningIssue = pending > 0 && !automatic?.paused && state.preEntry?.automaticError;
  return <FishQualityModule title="消化吸收" icon={Zap} testId="quality-instant-controls" defaultOpen subsection={<div className="fish-processing__body">
    {children}{follow && <FishUsdtPositions key={follow.owner} follow={follow} live={live}
      monitorTemplates={activeQualityPlanTemplates({ planTemplates: mergeQualityPlanTemplates(state.study.planTemplates, state.templateCatalog) })}/>}
  </div>}
    summary={<FishQualityInfo label="消化吸收说明">
      <p>捕捞信号按当前规则入选，入选后建立模拟持仓，最终平仓后归入交易战役的「消化吸收」。</p>
      <p>模拟单和币安实盘每 10 分钟核对退出条件，到期后等交易空闲再检查。确认漏退后处理余仓，错过的加仓不补。</p>
      <p>2026-12-07 起新开的模拟仓按币安 U 本位口径扣费：手续费按成交金额计，市价成交 0.05%、镜像止盈与止盈单 0.02%（开仓时冻结）；资金费按币安该合约的历史资金费率，在结算时刻仍持仓才收付。战役盈亏、盈亏比与统计都按扣费后的净值；之前开的模拟仓保持原来的毛盈亏，未计滑点。</p>
      {follow?.simulatedExitAudit ? <p>模拟单执行器巡检 · {follow.handoff?.authorized
        ? follow.simulatedExitAudit.issue || (follow.simulatedExitAudit.running ? '检查中' : '托管 '+follow.simulatedExitAudit.watching+' 笔 · 待回写平仓 '+follow.simulatedExitAudit.closed+' 笔')
        : '执行权已冻结'}</p> : live?.simulatedAudit && <p>模拟单巡检 · {live.simulatedAudit}</p>}
      {live?.exitAudit && <p>实盘巡检 · {live.exitAudit}</p>}
      {follow?.paperExitFollow ? <p>模拟盘与实盘一致性 · {(() => {
        const checks = follow.statuses.flatMap(row => row.paperCheck && row.state !== 'closed' ? [row.paperCheck] : []);
        const bad = checks.filter(paperLiveDiverged).length;
        return checks.length ? (bad ? bad + ' 笔有差异（展开持仓查看）' : checks.length + ' 笔持仓全部一致') : '暂无跟单持仓';
      })()} · 模拟盘退出时实盘立即平仓；加仓、镜像差异只提示不补单</p>
        : follow?.connected && <p>模拟盘与实盘一致性 · 执行端未更新，模拟盘退出后实盘仍按自己的监测退出</p>}
    </FishQualityInfo>}>
    <FishStatusLine label="查看消化吸收完整状态" details={(shortStage || archiveIssue) && <>
      {shortStage && <p>{stage}</p>}
      {archiveIssue && <p>实盘战役 · {archiveIssue}</p>}
    </>}>
      {(automatic || liveHolding) && (liveHolding
        ? <span role="status" className="inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current"/><span>持仓中{following ? '（跟随中）' : ''}</span>
        </span>
        : <span role="status" className={`fish-stage-status ${qualityRowItem} shrink-0 whitespace-nowrap`}>
          <StageIcon aria-hidden className="h-3 w-3"/><span>{shortStage ?? stage}</span>
        </span>)}
      {instant?.positions.map(position => {
        const preview = cda?.monitorResults?.get(position.recordId)?.openingAdditionPreview;
        if (!preview || cda?.manualPositions?.has(position.recordId) || cda?.alerts.has(position.recordId)) return null;
        return <span key={position.recordId} role="status">
          {position.source.symbol} · {new Date(preview.at).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })} 急拉线已确认
          {' · 第 '}{preview.round} 轮开盘预判 · {preview.detail}
          {preview.price != null && <> · 开盘价 {preview.price}</>}
          {preview.quantity != null && <> · 预计加仓 {+preview.quantity.toPrecision(8)} 张</>}
        </span>;
      })}
      {follow?.paired && instant?.balanceCalibration?.issue && <span role="status" className="text-amber-700 dark:text-amber-400">
        {instant.balanceCalibration.availableUsdt === 0 ? '实盘可用金额为 0，仅暂停实盘新开仓' : '仅实盘暂停新开仓 · ' + instant.balanceCalibration.issue}
      </span>}
      {state.instantMonitor?.pendingCloud && <span role="status">烹小鲜 · 云端同步中</span>}
      {automatic && <>
      {needsSettings && <span>待处理信号缺少筛选配置</span>}
      {screening && holding && <span role="status" className={qualityRowItem}><Filter aria-hidden className="h-3 w-3"/>{directProcessing ? '处理中' : '筛选中'}</span>}
      {state.preEntry?.automaticRunning && screening && <progress aria-label="筛选鱼进度" className="h-1 w-16 accent-primary"/>}
      {(cda?.error || cda?.campaignIssue) && <span role="alert" className="text-destructive">{cda.error || cda.campaignIssue}</span>}
      {screeningIssue && <span role="alert" className="text-destructive">{screeningIssue}</span>}
      {!screeningIssue && automatic.attemptIssue && <span role="status" className={qualityRowItem}>{automatic.attemptIssue}</span>}
      {archiveIssue && <span role="status" className="text-amber-700 dark:text-amber-400">
        {archiveIssue === USDT_LIST_SUPERSEDED ? '实盘战役待核验' : '实盘战役同步异常'}
      </span>}
      {automatic.storageIssue && <span role="alert" className="text-destructive">本机队列暂未保存，正在重试，请保留页面</span>}
      </>}
    </FishStatusLine>
    <div className="fish-actions">
      <Popover open={settingsView === 'menu' || settingsView === 'live' || settingsView === 'missed'} onOpenChange={open => open ? setSettingsView('menu') : closeSettings()}>
        <PopoverTrigger asChild>
          <button ref={settingsTrigger} type="button" aria-label="消化吸收条件设置" className={'fish-action fish-conditions ' + qualitySettingsAction}>
            <Settings2 aria-hidden className="h-3 w-3"/>条件设置
          </button>
        </PopoverTrigger>
        <FishPopoverContent align="start" collisionPadding={12}
          aria-label={settingsView === 'missed' ? '最近未触发实盘' : settingsView === 'live' ? '币安 U 本位实盘' : '消化吸收条件设置'}
          className={settingsView === 'missed' ? 'w-[36rem] max-w-[calc(100vw-24px)] p-3' : settingsView === 'live' ? 'w-80 rounded-xl p-1.5' : 'w-56 rounded-xl p-1.5'}
          onCloseAutoFocus={event => { if (settingsDialog) event.preventDefault(); }}>
          {settingsView === 'menu' && <>
            {follow?.owner && <div className="mb-1 border-b px-2.5 py-1.5">
              <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
                本机消化吸收
                <Switch checked={tradeRole.enabled} onCheckedChange={tradeRole.setEnabled} aria-label="本机消化吸收"/>
              </label>
              <div role="status" className="mt-1.5 space-y-0.5 text-[11px] leading-4 text-muted-foreground empty:hidden">
                {automatic?.deviceStatus && <p>{automatic.deviceStatus}</p>}
                {!tradeRole.enabled && <p>已有仓位仍按原方案管理</p>}
              </div>
            </div>}
            <button type="button" className={settingsItem} disabled={!state.instantMonitor}
              title={state.instantMonitor?.settings?.name ?? '消化吸收默认规则'} onClick={() => {
                setSettingsView('after');
                if (!monitorReady) state.requestMonitorPreferences?.();
              }}>
              <SlidersHorizontal aria-hidden className="size-3.5 text-muted-foreground"/>烹小鲜
              <ChevronRight aria-hidden className="ml-auto size-3.5 text-muted-foreground"/>
            </button>
            <button type="button" className={settingsItem} onClick={() => setSettingsView('extras')}>
              <Shield aria-hidden className="size-3.5 shrink-0 text-muted-foreground"/>实盘辅助
              {follow?.accountBreaker?.tripped && <span className="ml-auto text-[11px] text-destructive">已熔断</span>}
              <ChevronRight aria-hidden className={`size-3.5 text-muted-foreground ${follow?.accountBreaker?.tripped ? '' : 'ml-auto'}`}/>
            </button>
            {follow && <div className="mt-1 border-t pt-1">
              <button type="button" className={settingsItem} onClick={() => { setPairCode(''); setPairIssue(''); setSettingsView('live'); }}>
                <Zap aria-hidden className="size-3.5 shrink-0 text-muted-foreground"/>币安 U 本位
                {(follow.paired || follow.manuallyDisconnected) && <span className="ml-auto text-[11px] text-muted-foreground">{followStatus}</span>}
                <ChevronRight aria-hidden className={`size-3.5 text-muted-foreground ${follow.paired ? '' : 'ml-auto'}`}/>
              </button>
            </div>}
          </>}
          {settingsView === 'missed' && follow && <div className="space-y-2 text-xs">
            <div className="flex items-center gap-2">
              <button autoFocus type="button" aria-label="返回币安实盘设置" onClick={() => setSettingsView('live')} className="rounded p-1 hover:bg-muted"><ArrowLeft aria-hidden className="size-4"/></button>
              <h3 className="font-medium">最近未触发实盘 · 最多 10 个标的</h3>
            </div>
            {!follow.connected && <p role="status" className="text-muted-foreground">执行器未连接，回报暂未更新。</p>}
            <div className="max-h-[55vh] overflow-auto rounded border">
              <table aria-label="最近未触发实盘的标的" className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted text-muted-foreground"><tr>{['标的', '未触发原因', '解决方案'].map(title => <th key={title} className="px-2 py-2 font-medium">{title}</th>)}</tr></thead>
                <tbody>{follow.missedEntries?.length ? follow.missedEntries.map(row => <tr key={row.id} className="border-t align-top">
                  <td className="px-2 py-2"><span className="font-medium">{row.symbol}</span>{row.at != null && <div className="mt-1 text-[10px] text-muted-foreground" title="北京时间">{new Date(row.at).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false })}</div>}</td>
                  <td className="break-words px-2 py-2">{row.issue}<UsdtEntryTimeline trace={row.trace}/></td><td className="px-2 py-2">{row.solution}</td>
                </tr>) : <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">暂无已确认的未触发记录</td></tr>}</tbody>
              </table>
            </div>
          </div>}
          {settingsView === 'live' && follow && <div ref={focusSettings} tabIndex={-1} className="text-xs outline-none">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2 border-b px-2.5 pb-3 pt-2">
              <h3 className="text-sm font-semibold">币安 U 本位实盘</h3>
              <span role="status" className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span aria-hidden className={`size-1.5 rounded-full ${follow.connected && verifiedExecutor && !follow.paused && follow.handoff?.authorized !== false ? 'bg-emerald-500' : 'bg-amber-500'}`}/>
                {follow.paired || follow.connected || follow.manuallyDisconnected ? followStatus : '未配对'}
              </span>
            </div>
            {follow.connected && (follow.paused || !verifiedExecutor) && <p role="status" className="px-2.5 py-2 leading-5 text-muted-foreground">
              {follow.paused ? '开仓和加仓已暂停，已有仓位继续减仓和平仓。' : '请更新本机执行端。开仓和加仓暂缓，已有仓位可继续减仓和平仓。'}
            </p>}
            {follow.connected && follow.handoff && !follow.handoff.authorized && <p role="status" data-testid="usdt-handoff-blocked" className="break-words px-2.5 py-2 leading-5 text-destructive">
              {usdtHandoffBlockedText(follow.handoff)}
            </p>}
            {follow.paired && follow.issue && <p role="status" className={`break-words px-2.5 py-2 leading-5 ${follow.issue === USDT_LINK_RECHECK ? "text-muted-foreground" : "text-destructive"}`}>{follow.issue}</p>}
            <button type="button" onClick={() => setSettingsView('missed')} className={settingsItem}>
              <Clock3 aria-hidden className="size-3.5 text-muted-foreground"/>最近未触发实盘<ChevronRight aria-hidden className={detailArrow}/>
            </button>
            <details open={!follow.connected && !follow.paired} className="group">
              <summary className={liveSummary}><Plug aria-hidden className="size-3.5 text-muted-foreground"/>本机配对<ChevronRight aria-hidden className={detailArrow}/></summary>
              <div className="space-y-2 px-2.5 pb-2 pt-1">
                <p className="text-[11px] leading-4 text-muted-foreground">账号 ID <span className="block select-all break-all font-mono">{follow.owner}</span></p>
                <form className="flex items-center gap-2" onSubmit={async event => {
                  event.preventDefault();
                  if (pairSaving) return;
                  setPairSaving(true);
                  setPairIssue('');
                  try { await follow.connect(pairCode); setPairCode(''); }
                  catch (error) { setPairIssue(error instanceof Error ? error.message : '配对失败'); }
                  finally { setPairSaving(false); }
                }}>
                  <input aria-label="本机配对码" placeholder="输入本机执行端生成的配对码" type="password" autoComplete="off" spellCheck={false} value={pairCode} disabled={pairSaving}
                    onChange={event => setPairCode(event.target.value)} className="min-w-0 flex-1 rounded border bg-background px-2 py-1.5"/>
                  <button type="submit" disabled={!pairCode || pairSaving} className="rounded border px-2 py-1.5 disabled:opacity-40">{pairSaving ? '保存中…' : '连接'}</button>
                </form>
                {follow.paired && <button type="button" disabled={pairSaving} className="rounded border px-2 py-1"
                  title="停止本机网页自动重连；再次连接需输入配对码。Windows 执行器继续运行。"
                  onClick={async () => {
                    setPairSaving(true); setPairIssue('');
                    try { await follow.disconnect(); setPairCode(''); }
                    catch (error) { setPairIssue(error instanceof Error ? error.message : '断开失败'); }
                    finally { setPairSaving(false); }
                  }}>断开本机连接</button>}
                {pairIssue && <p role="alert" className="text-destructive">{pairIssue}</p>}
              </div>
            </details>
            {follow.connected && <div className="mt-1 border-t pt-1">
              <button type="button" className={settingsItem} disabled={follow.paused && (!verifiedExecutor || !!follow.accountBreaker?.tripped)}
                title={follow.paused && follow.accountBreaker?.tripped ? '账户熔断中，请在「币安实盘持仓」的熔断栏解除' : undefined} onClick={follow.paused ? follow.resume : follow.pause}>
                {follow.paused ? <Play aria-hidden className="size-3.5 text-muted-foreground"/> : <Pause aria-hidden className="size-3.5 text-muted-foreground"/>}
                {follow.paused ? (follow.accountBreaker?.tripped ? '账户熔断中（已暂停开仓和加仓）' : '恢复开仓和加仓') : '暂停开仓和加仓'}
              </button>
            </div>}
          </div>}
        </FishPopoverContent>
      </Popover>
      <button type="button" data-paused={automatic?.paused} className={'fish-action fish-pause ' + (automatic?.paused ? qualityPrimaryAction : qualityPauseAction)} disabled={!automatic}
        onClick={() => automatic?.setAutoPaused(!automatic.paused)}>
        {automatic?.paused ? <><Play className="h-3 w-3"/>{direct ? '继续处理' : '继续筛选'}</> : <><Pause className="h-3 w-3"/>{direct ? '暂停处理' : '暂停筛选'}</>}
      </button>
    </div>
    <Dialog open={settingsDialog} onOpenChange={open => { if (!open) closeSettings(); }}>
      {settingsDialog && <FishConditionDialogContent onCloseAutoFocus={event => {
        event.preventDefault();
        settingsTrigger.current?.focus({ preventScroll: true });
      }}>
        {settingsView === 'after' && <HoldingTemplateSettings key={state.account} supportsLiveExits={!!follow?.connected&&follow.exits1373===1&&follow.digest1344===1} oldExecutor={!!follow?.connected && follow.digest1344!==1}
          state={state} done={closeSettings} preview={waiting} positionReady={instantReady}/>}
        {settingsView === 'extras' && <LiveExtrasSettings state={state} follow={follow} done={closeSettings}/>}
      </FishConditionDialogContent>}
    </Dialog>
  </FishQualityModule>;
}
