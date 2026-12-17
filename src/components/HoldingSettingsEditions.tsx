import { Component, lazy, Suspense, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { newQualitySellPlanId } from '@/lib/fish/qualitySellPlans';
import type { QualityGroup } from '@/lib/fish/quality';
import { freezeSavedPlans, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { activeQualityPlanTemplates, mergeQualityPlanTemplates, qualityPlanFromTemplate, qualityTemplateKind } from '@/lib/fish/qualityPlanTemplates';
import { FishSettingsHelp } from './FishSettingsHelp';
import { HoldingMonitorSettings } from './FishHoldingMonitorSettings';

const NewHoldingSettings = lazy(() => import('./NewHoldingSettings'));
type Props = ComponentProps<typeof HoldingMonitorSettings>;

// 新版加载或草稿解析失败也要保留旧版正在编辑的内容。
class DraftBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  render() {
    return this.state.failed
      ? <p role="alert" className="text-xs text-destructive">新版未能打开，原草稿已保留。可切回旧版继续编辑。</p>
      : this.props.children;
  }
}

type DefaultTemplate = {id: string; name: string; plan: QualityGroup};
function LocalDraft({storageKey, source, template, state, library, addMonitor}: {
  storageKey: string; source: readonly QualityGroup[]; template?: DefaultTemplate; state: Props['state'];
  addMonitor: AddMonitor;
  library: ComponentProps<typeof NewHoldingSettings>['library'];
}) {
  const [initial] = useState(() => {
    const raw = localStorage.getItem(storageKey);
    if (raw === null) {
      if (!template) return {raw, plans: structuredClone([...source])};
      if (!template.plan.frozenVersions?.length) throw Error('默认模板缺少冻结版本');
      return {raw, plans: [qualityPlanFromTemplate(template, 'draft-' + template.id)]};
    }
    const saved = JSON.parse(raw);
    if (saved?.schema !== 1 || !Array.isArray(saved.plans)) throw Error('新版草稿格式不兼容');
    return {raw, plans: saved.plans as QualityGroup[]};
  });
  const revision = useRef(initial.raw);
  const [plans, setPlans] = useState(initial.plans);
  const [saved, setSaved] = useState(false);

  function saveDraft(next: QualityGroup[], copies: QualityGroup[] = []) {
    // Only freeze the edited copy. Never bless an incompatible source or re-save a template.
    if (plans.some(plan => planVersionChanges(plan).length))
      throw Error('草稿的执行版本不兼容，已保留原内容');
    const updated = freezeSavedPlans([...copies, ...plans], next);
    const raw = JSON.stringify({schema: 1, plans: updated});
    if (localStorage.getItem(storageKey) !== revision.current)
      throw Error('其他页面已更新新版草稿。请重新打开设置后再编辑。');
    try { localStorage.setItem(storageKey, raw); }
    catch { throw Error('新版草稿未保存，请检查浏览器存储空间。当前输入已保留，可尝试另存为模板。'); }
    revision.current = raw;
    setPlans(updated);
    setSaved(true);
  }

  return <div onChangeCapture={() => setSaved(false)}>
    <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
      <p>
      {template ? <>默认模板 · <strong>{template.name}</strong>。新版草稿仅保存在本机。</>
        : '新版草稿仅保存在本机，首次打开复制旧版已保存的方案。'}
      </p>
      <FishSettingsHelp label="新版草稿使用说明"><p>从新版模板库新建可编辑副本，另存时保留原模板和消化吸收中的「烹小鲜」设置。选择「另存为监测方案」可新增独立方案，返回后点「开始监测」运行。</p></FishSettingsHelp>
    </div>
    <NewHoldingSettings plans={plans} saveDraft={saveDraft} draftSaved={saved}
      addMonitor={addMonitor} saveTemplate={state.saveHoldingTemplate} account={state.account} library={library}/>
  </div>;
}

type AddMonitor = NonNullable<ComponentProps<typeof NewHoldingSettings>['addMonitor']>;
function DraftWorkspace({state, storageKey, addMonitor}: {state: Props['state']; storageKey: string; addMonitor: AddMonitor}) {
  const study = state.monitorSettings?.study ?? state.study;
  const catalog = mergeQualityPlanTemplates(study.planTemplates, state.templateCatalog) ?? [];
  const library = state.deletePlanTemplate ? {
    owner: state.account, templates: activeQualityPlanTemplates({planTemplates: catalog}),
    restore: state.restorePlanTemplate, remove: state.deletePlanTemplate, copyFormal: state.copyFormalPlanTemplate,
  } : undefined;
  const designated = catalog.filter(item => item.newHoldingDefault && !item.deleted && item.plan &&
    !item.versionsBackfilledAt && qualityTemplateKind(item) === 'monitor').sort((a,b) => b.savedAt - a.savedAt)[0];
  const selected = state.instantMonitor?.settings;
  // The small preference can load before the account's much larger template catalog.
  const fallback = selected?.newHoldingDefault && !catalog.some(item => item.id === selected.templateId)
    ? {id: selected.templateId, name: selected.name, plan: selected.plan} : undefined;
  const template = designated?.plan ? {id: designated.id, name: designated.name, plan: designated.plan} : fallback;
  const [previous, setPrevious] = useState(false);
  const [visitedPrevious, setVisitedPrevious] = useState(!template);
  const hasPrevious = visitedPrevious || localStorage.getItem(storageKey) !== null;
  const showPrevious = !template || previous;
  return <>
    {template && hasPrevious && <button type="button" className="mb-2 text-xs text-primary" onClick={() => {
      setVisitedPrevious(true);
      setPrevious(!previous);
    }}>{previous ? '返回默认模板草稿' : '查看原新版草稿'}</button>}
    {template && <div hidden={showPrevious} key={template.id}>
      <DraftBoundary>
        <LocalDraft addMonitor={addMonitor} state={state} storageKey={storageKey + ':template:' + template.id} source={[]} template={template} library={library}/>
      </DraftBoundary>
    </div>}
    {(showPrevious || visitedPrevious) && <div key="previous" hidden={!showPrevious}
      onChangeCapture={() => { setPrevious(true); setVisitedPrevious(true); }}>
      <DraftBoundary>
        <LocalDraft addMonitor={addMonitor} state={state} storageKey={storageKey} source={study.sellPlans ?? []} library={library}/>
      </DraftBoundary>
    </div>}
  </>;
}

function Editions(props: Props) {
  const [edition, setEdition] = useState<'old' | 'new'>('new');
  const [visitedOld, setVisitedOld] = useState(false);
  // 切进旧版后只保留已交互的新版表单。没有输入时，回来可读取旧版刚保存的方案。
  const [keepNew, setKeepNew] = useState(false);
  const retainNew = () => setKeepNew(true);
  const {state, confirmSaved} = props;
  const settings = state.monitorSettings ?? state;
  const addMonitor: AddMonitor = async (plan, name) => {
    if (!state.ready || state.running || state.filterRunning) throw Error('请等方案加载及本轮监测、筛选结束后再新增。');
    const current = settings.study.sellPlans ?? [];
    if (current.some(p => p.label.trim() === name)) throw Error('已有同名监测方案，请更换名称。');
    if (current.some(p => planVersionChanges(p).length)) throw Error('已有监测方案的冻结版本不兼容，请先核对。');
    const copy = qualityPlanFromTemplate({id:plan.id,name,plan},newQualitySellPlanId());
    state.setSellPlans([...current,copy]);
    try { await confirmSaved?.(); }
    catch { return '本机已新增「'+name+'」，账号同步未确认。请先核对同步状态，勿重复新增。'; }
    return '已新增监测方案「'+name+'」，尚未启动监测。';
  };
  const storageKey = 'veil:holding:new:draft:1:' + JSON.stringify(props.state.account ?? null);
  return <>
    <div role="group" aria-label="持仓监测版本" data-settings-image-skip=""
      className="mb-3 flex items-center justify-between border-b pb-2 text-xs">
      <button type="button" aria-pressed={edition==='new'} onClick={()=>setEdition('new')}
        className="font-medium aria-pressed:text-primary">新版</button>
      <span className="text-[11px] text-muted-foreground">兼容入口 · <button type="button" aria-pressed={edition==='old'}
        className="underline underline-offset-2 aria-pressed:text-primary"
        onClick={()=>{setVisitedOld(true);setEdition('old');}}>旧版</button></span>
    </div>
    {visitedOld && <div hidden={edition !== 'old'}><HoldingMonitorSettings {...props}/></div>}
    {(edition === 'new' || keepNew) && <div hidden={edition !== 'new'} onClickCapture={retainNew} onChangeCapture={retainNew}>
      <DraftBoundary>
        <Suspense fallback={<p role="status">正在打开新版…</p>}>
          {settings.ready
            ? <DraftWorkspace addMonitor={addMonitor} state={props.state} storageKey={storageKey}/>
            : <p role="status">{props.state.error || '正在读取已保存的监测方案…'}</p>}
        </Suspense>
      </DraftBoundary>
    </div>}
  </>;
}

export function HoldingSettingsEditions(props: Props) {
  return <Editions key={JSON.stringify(props.state.account ?? null)} {...props}/>;
}
