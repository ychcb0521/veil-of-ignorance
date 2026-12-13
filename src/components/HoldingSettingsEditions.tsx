import { Component, lazy, Suspense, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { QualityGroup } from '@/lib/fish/quality';
import { freezeSavedPlans, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { mergeQualityPlanTemplates, qualityPlanFromTemplate, qualityTemplateKind } from '@/lib/fish/qualityPlanTemplates';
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
function LocalDraft({storageKey, source, template}: {
  storageKey: string; source: readonly QualityGroup[]; template?: DefaultTemplate;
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

  function saveDraft(next: QualityGroup[]) {
    // Only freeze the edited copy. Never bless an incompatible source or re-save a template.
    if (template && plans.some(plan => planVersionChanges(plan).length))
      throw Error('草稿的执行版本不兼容，已保留原内容');
    const updated = template ? freezeSavedPlans(plans, next) : next;
    const raw = JSON.stringify({schema: 1, plans: updated});
    if (localStorage.getItem(storageKey) !== revision.current)
      throw Error('其他页面已更新新版草稿。请重新打开设置后再编辑。');
    try { localStorage.setItem(storageKey, raw); }
    catch { throw Error('新版草稿未保存，请检查浏览器存储空间。'); }
    revision.current = raw;
    setPlans(updated);
    setSaved(true);
  }

  return <div onChangeCapture={() => setSaved(false)}>
    <p className="mb-3 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
      {template ? <>默认模板 · <strong>{template.name}</strong>。可修改并在本机保存副本，模板与即时交易买后设置保持不变。</>
        : '新版草稿仅保存在本机，首次打开复制旧版已保存的方案。不会更改旧版、模板或正在运行的监测。'}
    </p>
    {saved && <p role="status" className="mb-2 text-xs text-primary">新版草稿已保存到本机</p>}
    <NewHoldingSettings plans={plans} saveDraft={saveDraft}/>
  </div>;
}

function DraftWorkspace({state, storageKey}: {state: Props['state']; storageKey: string}) {
  const study = state.monitorSettings?.study ?? state.study;
  const catalog = mergeQualityPlanTemplates(study.planTemplates, state.templateCatalog) ?? [];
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
        <LocalDraft storageKey={storageKey + ':template:' + template.id} source={[]} template={template}/>
      </DraftBoundary>
    </div>}
    {(showPrevious || visitedPrevious) && <div key="previous" hidden={!showPrevious}
      onChangeCapture={() => { setPrevious(true); setVisitedPrevious(true); }}>
      <DraftBoundary>
        <LocalDraft storageKey={storageKey} source={study.sellPlans ?? []}/>
      </DraftBoundary>
    </div>}
  </>;
}

function Editions(props: Props) {
  const [edition, setEdition] = useState<'old' | 'new'>('old');
  const [visited, setVisited] = useState(false);
  const settings = props.state.monitorSettings ?? props.state;
  const storageKey = 'veil:holding:new:draft:1:' + JSON.stringify(props.state.account ?? null);
  return <>
    <div role="group" aria-label="持仓监测版本" data-settings-image-skip=""
      className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
      {(['old', 'new'] as const).map(value => <button type="button" key={value}
        aria-pressed={edition === value}
        className="rounded-md px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-primary aria-pressed:shadow-sm"
        onClick={() => { if (value === 'new') setVisited(true); setEdition(value); }}>
        {value === 'old' ? '旧版' : '新版'}
      </button>)}
    </div>
    <div hidden={edition !== 'old'}><HoldingMonitorSettings {...props}/></div>
    {visited && <div hidden={edition !== 'new'}>
      <DraftBoundary>
        <Suspense fallback={<p role="status">正在打开新版…</p>}>
          {settings.ready
            ? <DraftWorkspace state={props.state} storageKey={storageKey}/>
            : <p role="status">{props.state.error || '正在读取已保存的监测方案…'}</p>}
        </Suspense>
      </DraftBoundary>
    </div>}
  </>;
}

export function HoldingSettingsEditions(props: Props) {
  return <Editions key={JSON.stringify(props.state.account ?? null)} {...props}/>;
}
