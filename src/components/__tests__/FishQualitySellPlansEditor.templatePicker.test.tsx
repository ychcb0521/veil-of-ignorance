import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FishQualitySellPlansEditor, TemplatePicker, type SellPlansDraftView } from '../FishQualitySellPlansEditor';
import * as planVersions from '@/lib/fish/qualityPlanVersions';
import * as planTemplates from '@/lib/fish/qualityPlanTemplates';
import { enableQualityComparison } from '@/lib/fish/qualityComparison';
import { newQualityStudy } from '@/lib/fish/quality';

it('烹小鲜只在打开持仓模板库时计算摘要与冻结版本', () => {
  const plan = planVersions.freezeQualityPlan(enableQualityComparison(newQualityStudy()).sellPlans![0]);
  const older = {id:'old',name:'旧库',savedAt:1,updatedAt:1,plan};
  const newer = {...older,id:'new',name:'无清单',holdingEdition:'new' as const,plan:{...plan,frozenVersions:undefined}};
  const summary = vi.spyOn(planTemplates,'qualityPlanTemplateSummary');
  const versions = vi.spyOn(planVersions,'planVersionChanges');
  try {
    render(<TemplatePicker cooking disabled={false} actions={{includeBothHoldingEditions:true,templates:[older,newer]}}/>);
    const trigger = screen.getByRole('button',{name:/持仓模板库/});
    expect(trigger).toHaveTextContent('2');
    expect(summary).not.toHaveBeenCalled();
    expect(versions).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(summary).toHaveBeenCalledWith(older.plan);
    expect(versions).toHaveBeenCalledWith(older.plan);
    expect(screen.getByRole('button',{name:'复制模板 旧库 到烹小鲜'})).toBeEnabled();
    expect(screen.getByRole('button',{name:'复制模板 无清单 到烹小鲜'})).toBeDisabled();
  } finally {
    summary.mockRestore();
    versions.mockRestore();
  }
});

it('烹小鲜首次打开只初始化一次，编辑中保留草稿，保存后仍从方案重置', () => {
  const plan = planVersions.freezeQualityPlan(enableQualityComparison(newQualityStudy()).sellPlans![0]);
  const template = {id:'source',name:'已存模板',savedAt:1,updatedAt:1,plan};
  const save = vi.fn();
  const holding = vi.fn((view:SellPlansDraftView)=><>
    <output>{view.plans.map(p=>p.label).join(',')}</output>
    <button onClick={()=>view.fromTemplate!(template)}>复制</button>
    <button onClick={()=>view.save()}>保存</button>
  </>);
  const editor = (plans:typeof plan[]) => <FishQualitySellPlansEditor cookingChannel="fire" ready plans={plans} renderHolding={holding} onSave={save}/>;
  const page = render(editor([plan]));
  expect(holding).toHaveBeenCalledTimes(1);
  const updated = [{...plan,label:'更新后'}];
  page.rerender(editor(updated));
  expect(screen.getByRole('status')).toHaveTextContent('更新后');
  fireEvent.click(screen.getByText('复制'));
  page.rerender(editor(updated));
  expect(screen.getByRole('status')).toHaveTextContent('更新后,已存模板');
  fireEvent.click(screen.getByText('保存'));
  expect(save).toHaveBeenCalledOnce();
  expect(screen.getByRole('status')).toHaveTextContent(/^更新后$/);
});

it('omits built-in and screening templates in the holding template picker',async()=>{
 const {emptyPreEntryThreeStage}=await import('@/lib/fish/preEntryThreeStage'),p=enableQualityComparison(newQualityStudy()).sellPlans![0],entry={id:'screening',name:'筛选资产',savedAt:1,updatedAt:1,plan:{...p,preEntryThreeStage:emptyPreEntryThreeStage()}},holding={id:'holding',name:'持仓资产',savedAt:1,updatedAt:1,plan:p};
 render(<TemplatePicker disabled={false} actions={{templates:[entry,holding],save:vi.fn(),remove:vi.fn()}} onUse={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));expect(screen.queryAllByTestId('plan-template-builtin')).toHaveLength(0);const items=screen.getAllByTestId('plan-template-item');expect(items).toHaveLength(1);expect(items[0]).toHaveTextContent('持仓资产');expect(screen.queryByText('筛选资产')).not.toBeInTheDocument();
});

it('imports into an empty holding library with frozen settings and rejects another library’s file', async () => {
  const plan = enableQualityComparison(newQualityStudy()).sellPlans![0];
  const restore = vi.fn(), onUse = vi.fn();
  render(<TemplatePicker disabled={false} actions={{templates:[], restore, save:vi.fn(), remove:vi.fn()}} onUse={onUse}/>);
  fireEvent.click(screen.getByRole('button', {name:/从模板新建/}));
  const upload = (text: string) => fireEvent.change(screen.getByLabelText('选择模板文件'), {
    target: { files: [{name:'template.json', text:async () => text}] },
  });
  const template = {id:'source',name:'原参数',savedAt:1,updatedAt:1,plan};
  upload(JSON.stringify({...template, entryHours: 2}));
  expect(await screen.findByRole('alert')).toHaveTextContent('动态筛选');
  expect(restore).not.toHaveBeenCalled();
  const {serializeAccountBlob} = await import('@/lib/accountBlobCodec');
  upload(serializeAccountBlob(template));
  await waitFor(() => expect(restore).toHaveBeenCalledTimes(1));
  expect(serializeAccountBlob(restore.mock.calls[0][0])).toBe(serializeAccountBlob(template));
  expect(await screen.findByRole('status')).toHaveTextContent('原参数');
  expect(onUse).not.toHaveBeenCalled();
});

it.each(['static', 'entry'] as const)('imports the matching %s template from its library', async purpose => {
  const base = enableQualityComparison(newQualityStudy()).sellPlans![0];
  const plan = purpose === 'static' ? {...base, staticFilter:{version:'static-filter-v1', filters:[], metrics:[]}} : base;
  const template = {id:'old',name:'已保存设置',savedAt:1,updatedAt:1,plan,...(purpose === 'entry' ? {entryHours:12} : {})};
  const restore = vi.fn();
  render(<TemplatePicker purpose={purpose} disabled={false} actions={{templates:[],restore,save:vi.fn(),remove:vi.fn()}}/>);
  fireEvent.click(screen.getByRole('button',{name:'模板库'}));
  fireEvent.change(screen.getByLabelText('选择模板文件'),{target:{files:[{text:async () => JSON.stringify(template)}]}});
  await waitFor(() => expect(restore).toHaveBeenCalledWith(JSON.parse(JSON.stringify(template))));
});

it('pins the formal template with a badge and grouped summary, and copies from the source’s expanded version panel', async () => {
  const {createHash} = await import('node:crypto');
  const {serializeAccountBlob} = await import('@/lib/accountBlobCodec');
  const plan = enableQualityComparison(newQualityStudy()).sellPlans![0];
  const source = {id:'src',name:'监测_20261211_A',savedAt:3,updatedAt:3,plan};
  const formal = {id:'formal',name:'监测_20261212_A',savedAt:1,updatedAt:1,plan:structuredClone(plan),formal:true as const,copiedFrom:{id:'src',name:'监测_20261211_A',displayName:'监测_20261211_A'}};
  const other = {id:'other',name:'普通',savedAt:2,updatedAt:2,plan};
  const copyFormal = vi.fn(async (_id: string, name: string) => ({...formal, id:'new', name}));
  render(<TemplatePicker disabled={false} actions={{templates:[source,other,formal],save:vi.fn(),remove:vi.fn(),copyFormal}} onUse={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));
  const items = screen.getAllByTestId('plan-template-item');
  expect(items[0]).toHaveAttribute('data-formal');
  expect(items[0]).toHaveTextContent('正式');
  expect(items[0]).toHaveTextContent('监测_20261212_A');
  expect(items[0]).toHaveTextContent('复制自 监测_20261211_A');
  expect(items[0].querySelector('dl')).toHaveTextContent('卖出');
  // 收起时普通模板与原来一样：没有正式标签，也没有复制按钮
  expect(items[1]).not.toHaveAttribute('data-formal');
  expect(screen.getAllByTestId('formal-template-badge')).toHaveLength(1);
  expect(screen.queryByRole('button',{name:'复制为正式模板'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'模板 监测_20261211_A 的算法版本'}));
  fireEvent.click(screen.getByRole('button',{name:'复制为正式模板'}));
  const expected = createHash('sha256').update(serializeAccountBlob(source)).digest('hex');
  await waitFor(() => expect(screen.getByTestId('formal-source-file-sha')).toHaveTextContent(expected));
  fireEvent.change(screen.getByLabelText('正式模板名称'),{target:{value:'监测_20261212_A'}});
  fireEvent.click(screen.getByRole('button',{name:'确认复制'}));
  await waitFor(() => expect(copyFormal).toHaveBeenCalledWith('src','监测_20261212_A',expected));
  expect(await screen.findByRole('status')).toHaveTextContent('已复制为正式模板「监测_20261212_A」');
});

it('shows the refusal and does not offer copying outside the holding library', async () => {
  const plan = enableQualityComparison(newQualityStudy()).sellPlans![0];
  const source = {id:'src',name:'甲',savedAt:3,updatedAt:3,plan};
  const copyFormal = vi.fn(() => { throw Error('名称重复，未复制'); });
  const {unmount} = render(<TemplatePicker disabled={false} actions={{templates:[source],save:vi.fn(),remove:vi.fn(),copyFormal}} onUse={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));
  fireEvent.click(screen.getByRole('button',{name:/的算法版本/}));
  fireEvent.click(screen.getByRole('button',{name:'复制为正式模板'}));
  await waitFor(() => expect(screen.getByRole('button',{name:'确认复制'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'确认复制'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('名称重复，未复制');
  unmount();
  render(<TemplatePicker disabled={false} browseOnly actions={{templates:[source],save:vi.fn(),remove:vi.fn(),copyFormal}}/>);
  fireEvent.click(screen.getByRole('button',{name:/模板库/}));
  fireEvent.click(screen.getByRole('button',{name:/的算法版本/}));
  expect(screen.queryByRole('button',{name:'复制为正式模板'})).not.toBeInTheDocument();
});

it('keeps the old and new holding pickers separate and reacts to historical membership by account',async()=>{
 const {freezeQualityPlan}=await import('@/lib/fish/qualityPlanVersions');
 const {writePersistedStateRaw,notifyPersistedStateHydrated,removePersistedStateRaw}=await import('@/lib/persistedStateStorage');
 const {NEW_HOLDING_TEMPLATE_IDS_KEY}=await import('@/lib/qualityPlanCatalogMerge');
 const key='sim_editorA_'+NEW_HOLDING_TEMPLATE_IDS_KEY;
 const plan=freezeQualityPlan(enableQualityComparison(newQualityStudy()).sellPlans![0]);
 const make=(id:string)=>({id,name:id,savedAt:1,updatedAt:1,plan});
 const templates=[make('旧库'),{...make('新版默认'),newHoldingDefault:true as const},make('同名历史'),
   {...make('新存'),holdingEdition:'new' as const},{...make('非持仓'),holdingEdition:'new' as const,entryHours:3}];
 const previous=JSON.stringify(templates);
 const show=(owner:string,holdingEdition:'old'|'new')=><TemplatePicker holdingEdition={holdingEdition} disabled={false} actions={{owner,templates,remove:vi.fn()}}/>;
 const ui=render(show('editorA','new'));
 try{
  fireEvent.click(screen.getByRole('button',{name:/新版模板库/}));
  expect(screen.getByText('新版默认')).toBeVisible();expect(screen.getByText('新存')).toBeVisible();
  expect(screen.queryByText('同名历史')).toBeNull();expect(screen.queryByText('旧库')).toBeNull();
  expect(screen.queryByText('非持仓')).toBeNull();
  act(()=>{writePersistedStateRaw(key,JSON.stringify(['同名历史']),{source:'remote'});notifyPersistedStateHydrated(key);});
  expect(screen.getByText('同名历史')).toBeVisible();
  ui.rerender(show('editorB','new'));
  expect(screen.queryByText('同名历史')).toBeNull();
  ui.rerender(show('editorA','old'));
  expect(screen.getByText('旧库')).toBeVisible();
  expect(screen.queryByText('同名历史')).toBeNull();expect(screen.queryByText('新存')).toBeNull();
  expect(screen.queryByText('新版默认')).toBeNull();expect(JSON.stringify(templates)).toBe(previous);
 }finally{ui.unmount();removePersistedStateRaw(key);}
});
it.each(['new','old'] as const)('imports from %s into the new library as a separate template without promoting it or changing its frozen plan',async holdingEdition=>{
 const {saveQualityPlanTemplate,restoreQualityPlanTemplate,isNewHoldingTemplate}=await import('@/lib/fish/qualityPlanTemplates');
 const {copyQualityPlanTemplateAsFormal}=await import('@/lib/fish/qualityFormalTemplate');
 const study=newQualityStudy(),plan=enableQualityComparison(study).sellPlans![0];
 const source={...saveQualityPlanTemplate(study,plan,'导入',100).planTemplates![0],newHoldingDefault:true as const};
 delete source.holdingEdition;
 const restore=vi.fn();
 render(<TemplatePicker disabled={false} holdingEdition={holdingEdition} actions={{templates:[],remove:vi.fn(),restore}}/>);
 fireEvent.click(screen.getByRole('button',{name:/模板库/}));
 fireEvent.change(screen.getByLabelText('选择模板文件'),{target:{files:[{text:async()=>JSON.stringify(source)}]}});
 await waitFor(()=>expect(restore).toHaveBeenCalledOnce());
 expect(restore.mock.calls[0][0]).toEqual(JSON.parse(JSON.stringify(source)));
 const saved=restoreQualityPlanTemplate(study,restore.mock.calls[0][0]);
 const copy=saved.planTemplates![0];
 expect(copy.id).not.toBe(source.id);
 expect(copy.plan).toEqual(JSON.parse(JSON.stringify(source.plan)));
 expect(copy.newHoldingDefault).toBeUndefined();expect(isNewHoldingTemplate(copy)).toBe(true);
 const formal=copyQualityPlanTemplateAsFormal(saved,copy.id,'新正式').template;
 expect(formal.holdingEdition).toBe('new');expect(formal.newHoldingDefault).toBeUndefined();
});
it('lets the simulation workspace reuse both editions and keeps the new library freeze checks',async()=>{
 const {freezeQualityPlan}=await import('@/lib/fish/qualityPlanVersions');
 const plan=freezeQualityPlan(enableQualityComparison(newQualityStudy()).sellPlans![0]);
 const older={id:'old',name:'旧库',savedAt:1,updatedAt:1,plan};
 const newer={...older,id:'new',name:'新库',holdingEdition:'new' as const};
 const invalid={...newer,id:'bad',name:'补记',versionsBackfilledAt:10};
 const onUse=vi.fn();
 render(<TemplatePicker disabled={false} onUse={onUse} actions={{includeBothHoldingEditions:true,templates:[older,newer,invalid],remove:vi.fn()}}/>);
 fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));
 expect(screen.getByRole('button',{name:'用模板 旧库 新建方案'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'用模板 补记 新建方案'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'用模板 新库 新建方案'}));
 expect(onUse).toHaveBeenCalledWith(newer);
});
it('disables creating a new holding draft from missing or backfilled version manifests',()=>{
 const plan=enableQualityComparison(newQualityStudy()).sellPlans![0];
 const template={id:'lost',name:'未冻结',savedAt:1,updatedAt:1,plan:{...plan,frozenVersions:undefined},holdingEdition:'new' as const};
 render(<TemplatePicker holdingEdition="new" disabled={false} actions={{templates:[template,{...template,id:'recovered',name:'补记',versionsBackfilledAt:10,plan}],remove:vi.fn()}}/>);
 fireEvent.click(screen.getByRole('button',{name:/新版模板库/}));
 expect(screen.getByRole('button',{name:'用模板 未冻结 新建方案'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'用模板 补记 新建方案'})).toBeDisabled();
});
