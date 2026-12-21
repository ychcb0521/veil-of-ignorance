import {eventDrawdown} from '@/lib/fish/qualityMirrorEvent';
import type { ComponentType, ComponentProps } from "react";
import {additionExitKeys,additionExitForRound,buildRoundExits,validateQualityAddition} from '@/lib/fish/qualityAddition';
import {validateHoldingImpulse1115Rule,type HoldingImpulse1115Rule} from '@/lib/fish/holdingImpulse1115Classification';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSettingsImageCapture } from './SettingsImageExport';
import { prepareQualityRouterDraft } from '@/lib/fish/qualityRouterDraft';
import { isRaceRouter, raceAttackFromRound, routerNextOrdinal, routerOrdinal, routerPrefixText } from '@/lib/fish/qualityPlanRouter';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { FishQualitySellPlansEditor, type SellPlansDraftView, type LocalSellFields } from './FishQualitySellPlansEditor';
import { validateQualitySellStages } from '@/lib/fish/qualitySellStages';
import type { VetoStagesDraft } from './FishQualityVetoStagesEditor';
import { validateQualityVetoStages } from '@/lib/fish/qualityVetoStages';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { additionDraft, parseAdditionDraft, parseAdditionSellStages } from './FishQualityAdditionEditor';
import { mirrorDraft, parseMirrorDraft } from './FishQualityMirrorEditor';
import { defaultQualityMirror, validateQualityMirror } from '@/lib/fish/qualityMirror';
import { type QualityGroup } from '@/lib/fish/quality';
import { holdingVetoDraft, planHoldingVetoDraft, parseHoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { positionManagementDraft, parsePositionManagement, type PositionManagementDraft } from './FishQualityPositionManagement';

/**
 * 【用户要求】2026-10-27「持仓监测中也需要一个条件设置」「持仓一票否决卖出其实隶属于持仓监测」：
 * 这套卖出方案的持仓一票否决在这里设（观察时长已于 0d3dc61c 从界面移除，不放回来）。
 */
export type MonitorDraft = { flowExit?:QualityGroup['flowExit']; payoffRiskVersion?:QualityGroup['payoffRiskVersion']; nativeStopVersion?:QualityGroup['nativeStopVersion']; liveAdditionVersion?:QualityGroup['liveAdditionVersion']; liveEntryVersion?:QualityGroup['liveEntryVersion']; impulse1115Classification?:HoldingImpulse1115Rule; addition: ReturnType<typeof additionDraft>; mirror: ReturnType<typeof mirrorDraft>; vetoes: ReturnType<typeof holdingVetoDraft>;vetoStages:VetoStagesDraft };
const monitorDraftOf = (plan: QualityGroup): MonitorDraft => ({ ...(plan.flowExit?{flowExit:plan.flowExit}:{}),payoffRiskVersion:plan.payoffRiskVersion, ...(plan.nativeStopVersion?{nativeStopVersion:plan.nativeStopVersion}:{}), ...(plan.liveAdditionVersion?{liveAdditionVersion:plan.liveAdditionVersion}:{}), ...(plan.liveEntryVersion?{liveEntryVersion:plan.liveEntryVersion}:{}), ...(plan.impulse1115Classification?{impulse1115Classification:structuredClone(plan.impulse1115Classification)}:{}), addition: additionDraft(plan.addition, plan.sellStages), mirror: mirrorDraft(plan.mirrorTakeProfit ?? { ...defaultQualityMirror(), enabled: false }), vetoes: planHoldingVetoDraft(plan.holdingVetoes),vetoStages:{enabled:!!plan.vetoStages?.length,mode:plan.vetoStageMode??'overlay',peakBasis:plan.vetoPeakBasis??'stage',stages:(plan.vetoStages??[]).map(s=>({afterAdditions:String(s.afterAdditions),conditions:holdingVetoDraft(s.conditions)}))} });
export const monitorBaseKey = (plan: QualityGroup) => JSON.stringify([...(plan.flowExit?[plan.flowExit]:[]),plan.payoffRiskVersion,plan.nativeStopVersion??null,plan.liveAdditionVersion??null,plan.liveEntryVersion??null,plan.holdingVetoes,plan.mirrorTakeProfit,plan.addition,plan.sellStages,plan.vetoStages,plan.vetoStageMode,plan.vetoPeakBasis,...(plan.impulse1115Classification?[plan.impulse1115Classification]:[])]);
function parseMonitorDraft(draft: MonitorDraft, definitions: Parameters<typeof parseAdditionDraft>[1]) {
  if(draft.impulse1115Classification)validateHoldingImpulse1115Rule(draft.impulse1115Classification);
  const holdingVetoes = parseHoldingVetoDraft(draft.vetoes,definitions), mirrorTakeProfit = parseMirrorDraft(draft.mirror,definitions), addition = parseAdditionDraft(draft.addition,definitions), sellStages = parseAdditionSellStages(draft.addition,definitions);
  const vetoStages=draft.vetoStages.enabled?draft.vetoStages.stages.map(s=>({afterAdditions:s.afterAdditions.trim()?Number(s.afterAdditions):NaN,conditions:parseHoldingVetoDraft(s.conditions,definitions)})).sort((a,b)=>a.afterAdditions-b.afterAdditions):undefined;
  if(draft.vetoStages.enabled&&!vetoStages?.length)throw Error('请添加至少一个一票条件切换阶段');
  const staged={vetoStages,vetoStageMode:draft.vetoStages.mode,vetoPeakBasis:draft.vetoStages.peakBasis};validateQualityVetoStages({...staged,addition});
  validateQualitySellStages({sellStages,addition});validateQualityMirror(mirrorTakeProfit);
  if(mirrorTakeProfit.event && mirrorTakeProfit.event.stop!=='dbl5' && eventDrawdown(holdingVetoes??[])==null)
    throw Error('事件镜像须启用镜像后有效的自由静态最大回撤');
  return { flowExit:draft.flowExit,payoffRiskVersion:draft.payoffRiskVersion, nativeStopVersion:draft.nativeStopVersion, liveAdditionVersion:draft.liveAdditionVersion, liveEntryVersion:draft.liveEntryVersion, holdingVetoes, mirrorTakeProfit, addition, sellStages,...staged,impulse1115Classification:draft.impulse1115Classification };
}
/** Editing one section must not rebuild the frozen formulas/settings in the other sections. */
function parseChangedMonitorDraft(plan: QualityGroup, draft: MonitorDraft, definitions: Parameters<typeof parseAdditionDraft>[1]) {
  const original = monitorDraftOf(plan), parsed = parseMonitorDraft(draft, definitions);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if(!plan.flowExit&&!draft.flowExit)delete parsed.flowExit;
  if(same(draft.impulse1115Classification,original.impulse1115Classification)){
    if(plan.impulse1115Classification)parsed.impulse1115Classification=plan.impulse1115Classification;
    else delete parsed.impulse1115Classification;
  }
  const {previewMode:_,...mirror}=draft.mirror;
  if (same(mirror, original.mirror)) parsed.mirrorTakeProfit = plan.mirrorTakeProfit;
  if (same(draft.vetoes, original.vetoes)) parsed.holdingVetoes = plan.holdingVetoes;
  if (same(draft.vetoStages, original.vetoStages)) {
    parsed.vetoStages = plan.vetoStages; parsed.vetoStageMode = plan.vetoStageMode; parsed.vetoPeakBasis = plan.vetoPeakBasis;
  }
  if (same(draft.addition, original.addition)) { parsed.addition = plan.addition; parsed.sellStages = plan.sellStages; return parsed; }
  if (plan.addition && parsed.addition) {
    if (draft.vetoStages.mode==='addition-first-v2' && !draft.addition.atrRejectExit && !draft.addition.marginRejectExit &&
        same({...original.addition,atrRejectExit:undefined,marginRejectExit:undefined},draft.addition)){
      // 生成加仓优先副本时，仅移除旧版的两个未成交切换开关，保持原始加仓公式和其余参数。
      const {atrRejectExit,marginRejectExit,...unchanged}=plan.addition;
      parsed.addition=unchanged;
      parsed.sellStages=plan.sellStages;
      return parsed;
    }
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
    const roundKeys = Object.keys({ ...additionDraft().otherRounds[0], count: undefined, time: undefined, savedCondition: undefined }).filter(k => !['sellSwitch','supportReduction','geometricLock','breakevenFloor','kStopVersion'].includes(k));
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

// Preselecting a mode before enabling mirror must not mark the plan or either branch dirty.
function monitorDraftKey(draft:MonitorDraft){
  if(draft.mirror.previewMode===undefined)return JSON.stringify(draft);
  const {previewMode:_,...mirror}=draft.mirror;
  return JSON.stringify({...draft,mirror});
}

export interface LocalRouterFields {
  threshold: string;
  attackFrom: string;
  monitors: Record<'structure'|'attack',MonitorDraft>;
  sells: Partial<Record<'structure'|'attack',LocalSellFields>>;
}
type RouterDraftHandle = { localFields: () => LocalRouterFields; build: () => import('@/lib/fish/qualityPlanRouter').QualityPlanRouter };

export function useMonitorDrafts(plans: readonly QualityGroup[], definitions: Parameters<typeof parseAdditionDraft>[1],
  newSimulationSize?: Parameters<typeof positionManagementDraft>[0], cooking=false, initial?:MonitorDraft) {
  const [positions, setPositions] = useState<Record<string, PositionManagementDraft>>({});
  const [drafts,setDrafts]=useState<Record<string,{base:string;draft:MonitorDraft}>>(() => initial && plans.length===1
    ? {[plans[0].id]:{base:monitorBaseKey(plans[0]),draft:initial}} : {});
  const baselines=useRef(new Map<string,{base:string;draft:MonitorDraft;serialized:string}>());
  const baselineFor=(p:QualityGroup)=>{
    const base=monitorBaseKey(p),old=baselines.current.get(p.id);
    if(old?.base===base)return old;
    const draft=monitorDraftOf(p);
    if(cooking && !p.frozenVersions && !p.vetoStageMode && !p.vetoStages?.length)draft.vetoStages.mode='addition-first-v2';
    const value={base,draft,serialized:monitorDraftKey(draft)};
    baselines.current.set(p.id,value);return value;
  };
  const forPlan=(p:QualityGroup)=>{const baseline=baselineFor(p);return drafts[p.id]?.base===baseline.base?drafts[p.id].draft:baseline.draft;};
  const changed = (p: QualityGroup) => {
    const base = baselineFor(p), edit = drafts[p.id];
    return edit?.base === base.base && monitorDraftKey(edit.draft) !== base.serialized;
  };
  const controllers=useRef<Record<string,{current:RouterDraftHandle|null}>>({});
  const [routerDirty,setRouterDirty]=useState<Record<string,boolean>>({});
  const setRouterDirtyFlag=useCallback((id:string,dirty:boolean)=>setRouterDirty(old=>old[id]===dirty?old:{...old,[id]:dirty}),[]);
  const extraDirty=Object.keys(positions).length>0||plans.some(changed)||Object.values(routerDirty).some(Boolean);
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
    if(isLegacyQualityPlan(p))return p;
    if(!changed(p))return cooking && isNewPlan && forPlan(p).vetoStages.mode==='addition-first-v2'?{...p,vetoStageMode:'addition-first-v2' as const}:p;
    try { return {...p,...parseChangedMonitorDraft(p,forPlan(p),definitions)}; } catch(cause) { throw new Error(`${p.label}：${cause instanceof Error?cause.message:'监测条件无效'}`); }
  });
  const copyDrafts = (source: QualityGroup, copy: QualityGroup) => {
    const position = positions[source.id];
    if (position) setPositions(current => ({ ...current, [copy.id]: { ...position } }));
    if(copy.router){copy.router=structuredClone(controllers.current[source.id]?.current?.build()??copy.router);return;}
    setDrafts(current=>({...current,[copy.id]:{base:monitorBaseKey(copy),draft:structuredClone(forPlan(source))}}));
  };
  return { positions, setPositions, setDrafts, forPlan, changed, controllers, setRouterDirtyFlag,
    extraDirty, merge, copyDrafts };
}

const field = 'h-7 min-w-0 rounded-md border border-transparent bg-muted/50 px-2 text-[11px] outline-none hover:bg-muted focus-visible:border-ring/60';
/** Keep both branch forms mounted so raw edits survive tab switches and are saved atomically. */
export function EditableQualityRouter({ plan, ready, controller, onDirtyChange, inspection = true, localRouter,
  Editor = FishQualitySellPlansEditor, renderBranch }: {
  inspection?: boolean; localRouter?: LocalRouterFields;
  Editor?: ComponentType<ComponentProps<typeof FishQualitySellPlansEditor>>;
  renderBranch: (view: SellPlansDraftView, draft: MonitorDraft, setDraft: (draft: MonitorDraft) => void) => ReactNode;
  plan: QualityGroup; ready: boolean; controller: { current: RouterDraftHandle | null }; onDirtyChange: (id: string, dirty: boolean) => void;
}) {
  const imageCapture=useSettingsImageCapture();
  const router = plan.router!, definitions = useFeatureDefinitions();
  const [branch, setBranch] = useState<'structure' | 'attack'>('structure');
  const [visited, setVisited] = useState({ structure: true, attack: !!localRouter });
  const branchPlans = useMemo(() => ({ structure: [router.structure], attack: [router.attack] }), [router]);
  const branchDirtyCallbacks = useMemo(() => ({
    structure: (value: boolean) => setDirtyBranches(old => old.structure === value ? old : { ...old, structure: value }),
    attack: (value: boolean) => setDirtyBranches(old => old.attack === value ? old : { ...old, attack: value }),
  }), []);
  const [threshold, setThreshold] = useState(localRouter?.threshold ?? String(router.threshold));
  // 【用户要求】2026-11-06 结构开局：每轮分流时进攻分支从第几次加仓起参与竞速（1＝每一次）
  const [attackFrom, setAttackFrom] = useState(localRouter?.attackFrom ?? String(raceAttackFromRound(router)));
  const [drafts, setDrafts] = useState(() => localRouter?.monitors ?? { structure: monitorDraftOf(router.structure), attack: monitorDraftOf(router.attack) });
  const [dirtyBranches, setDirtyBranches] = useState({ structure: false, attack: false });
  const views = useRef<Partial<Record<'structure' | 'attack', SellPlansDraftView>>>({});
  const dirty = threshold !== String(router.threshold) || isRaceRouter(router) && attackFrom !== String(raceAttackFromRound(router)) || dirtyBranches.structure || dirtyBranches.attack;
  useEffect(() => { onDirtyChange(plan.id, dirty); }, [plan.id, dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(plan.id, false), [plan.id, onDirtyChange]);
  controller.current = {
    localFields: () => ({threshold, attackFrom, monitors:drafts, sells:{
      structure:views.current.structure?.localSellFields?.(), attack:views.current.attack?.localSellFields?.(),
    }}),
    build: () => {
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
    <p className="text-muted-foreground">{Editor === FishQualitySellPlansEditor && '这是独立工作副本，修改后可保存、运行，再存为新模板。'}{isRaceRouter(router)
      ? '初始卖出、镜像、止损、加仓通用设置、卖出切换和否决阶段为公共设置；修改一边后，保存时同步到另一边。两个分支各次加仓条件分别修改，进攻分支的轮数不多于结构分支。'
      : `初始卖出、镜像、止损、加仓通用设置和${routerPrefixText(router)}加仓为公共设置；修改一边后，保存时同步到另一边。第${routerNextOrdinal(router)}次及之后的加仓、卖出切换和否决阶段可分别修改。`}</p>
    <div role="tablist" aria-label="编辑条件分支" className="flex gap-2">{(['structure', 'attack'] as const).map(key => <button type="button" role="tab" aria-selected={branch === key} key={key} onClick={() => { setBranch(key); setVisited(old => ({ ...old, [key]: true })); }} className={`rounded px-2 py-1 ${branch === key ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>{key === 'structure' ? '结构分支' : '进攻分支'}</button>)}</div>
    {(['structure', 'attack'] as const).map(key => {
      if (!visited[key] && !imageCapture) return null;
      const original = router[key], monitorDirty = monitorDraftKey(drafts[key]) !== monitorDraftKey(monitorDraftOf(original));
      return <div key={key} hidden={branch !== key} data-settings-image-include="" data-testid={`router-branch-${key}`}>
        {imageCapture&&<h3 hidden data-settings-image-include="">{key==='structure'?'结构分支':'进攻分支'}</h3>}
        <Editor plans={branchPlans[key]} localSellFields={localRouter?.sells[key]} ready={ready} embedded onSave={() => {}} extraDirty={monitorDirty}
          onDirtyChange={branchDirtyCallbacks[key]}
          prepare={plans => monitorDirty ? plans.map(p => ({ ...p, ...parseChangedMonitorDraft(original, drafts[key], definitions) })) : plans}
          renderHolding={view => {
            views.current[key] = view;
            return renderBranch(view, drafts[key], draft => setDrafts(old => ({ ...old, [key]: draft })));
          }}/>
      </div>;
    })}
  </section>;
}
