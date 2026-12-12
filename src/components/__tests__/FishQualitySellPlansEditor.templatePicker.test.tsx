import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TemplatePicker } from '../FishQualitySellPlansEditor';
import { enableQualityComparison } from '@/lib/fish/qualityComparison';
import { newQualityStudy } from '@/lib/fish/quality';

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
