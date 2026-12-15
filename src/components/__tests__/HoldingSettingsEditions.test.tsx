import {afterEach, expect, it, vi} from 'vitest';
import {useMonitorDrafts, monitorBaseKey} from "../FishMonitorDraft";
import {renderHook,act,cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {HoldingSettingsEditions} from '../HoldingSettingsEditions';
import {newQualityStudy, type QualityGroup} from '@/lib/fish/quality';
import {saveQualityPlanTemplate, type QualityPlanTemplate} from '@/lib/fish/qualityPlanTemplates';
import {instantMonitorTemplateIssue} from '@/lib/fish/instantMonitorSettings';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {defaultAdditionContinuation} from '@/lib/fish/qualityAdditionContinuation';
import {planVersionChanges,freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import {STATIC_DRAWDOWN_SELL_CHOICE} from '@/lib/fish/qualityStaticDrawdownSell';
import type {FishQualityState} from '@/hooks/useFishQuality';

afterEach(() => { cleanup(); localStorage.clear(); });
function setup() {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'saved-plan'));
  const original = JSON.stringify(plan);
  const study = {...newQualityStudy(),sellPlansConfigured:true,sellPlans:[plan]};
  const state = {study, ready:true, account:'alice', setSellPlans:vi.fn(), start:vi.fn(),
    savePlanTemplate:vi.fn(), deletePlanTemplate:vi.fn()} as unknown as FishQualityState;
  const props = {state,activeId:null,onSelect:vi.fn(),done:vi.fn(),selectedCount:5};
  return {plan, original, props, state};
}
const click = (name:string) => fireEvent.click(name === '保存全部方案'
  ? screen.getByRole('button',{name}) : screen.getByText(name,{selector:'button'}));
const threshold = () => screen.getAllByLabelText('卖出算法 1 门槛').find(el => !el.closest('[hidden]')) as HTMLInputElement;
const change = (value:string) => fireEvent.change(threshold(),{target:{value}});

it('keeps both pending forms, persists only the new copy and isolates accounts',async()=>{
  const {plan,original,props,state}=setup();
  const view=render(<HoldingSettingsEditions {...props}/>);
  expect(screen.getByRole('button',{name:'新版'})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('button',{name:'旧版'})).toHaveAttribute('aria-pressed','false');
  await screen.findByText(/新版草稿仅保存在本机/,{}, {timeout:10000});
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).some(key=>key.startsWith('veil:holding:new:'))).toBe(false);
  click('旧版');
  const originalMenus=screen.getAllByLabelText('添加算法否决') as HTMLSelectElement[];
  for(const menu of originalMenus)expect(Array.from(menu.options).some(option=>option.value.startsWith('sec_'))).toBe(false);
  change('4.25');
  click('新版');
  await waitFor(()=>expect(threshold().value).toBe('3'),{timeout:5000});
  change('5.25');
  click('旧版');
  expect(threshold().value).toBe('4.25');
  click('新版');
  expect(threshold().value).toBe('5.25');
  fireEvent.click(screen.getByText('管理卖出方案'));
  click('保存全部方案');
  expect(screen.getByText('新版草稿已保存到本机')).toBeInTheDocument();
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.start).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  expect(state.deletePlanTemplate).not.toHaveBeenCalled();
  expect(props.done).not.toHaveBeenCalled();
  expect(JSON.stringify(plan)).toBe(original);
  click('旧版');
  view.unmount();
  const reopened=render(<HoldingSettingsEditions {...props}/>);
  expect(screen.getByRole('button',{name:'新版'})).toHaveAttribute('aria-pressed','true');
  expect(threshold().value).toBe('5.25');
  click('旧版');
  expect(threshold().value).toBe('3');
  reopened.rerender(<HoldingSettingsEditions {...props} state={{...state,account:'bob'}}/>);
  expect(screen.getByRole('button',{name:'新版'})).toHaveAttribute('aria-pressed','true');
  expect(threshold().value).toBe('3');
},60000);

it('retains the original save path and never creates a draft by switching',async()=>{
  const {props,state}=setup();
  render(<HoldingSettingsEditions {...props}/>);
  await screen.findByText(/新版草稿仅保存在本机/);
  click('旧版');
  change('6.25');
  click('保存全部方案');
  expect(state.setSellPlans).toHaveBeenCalledOnce();
  expect(Object.keys(localStorage).some(key=>key.startsWith('veil:holding:new:'))).toBe(false);
},30000);

it('routes a template saved from the old editor into the new library without saving drafts or changing the active plan',async()=>{
  const {plan,original,state,props}=setup();
  const old={id:'older',name:'历史模板',savedAt:2,updatedAt:2,plan};
  state.study={...state.study,planTemplates:[old]};
  const saveHolding=vi.fn();
  state.saveHoldingTemplate=saveHolding;
  const save=vi.fn((id:string,name:string)=>{
    expect(id).toBe(plan.id);
    state.study=saveQualityPlanTemplate(state.study,plan,name);
  });
  state.savePlanTemplate=save;
  const view=render(<HoldingSettingsEditions {...props}/>);
  await screen.findByText('新版模板库',{selector:'button'},{timeout:10000});
  change('4.75');
  click('旧版');
  expect(saveHolding).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'把卖出算法 1 存为模板'}));
  expect(screen.getByText('保存到新版模板库')).toBeVisible();
  fireEvent.change(screen.getByLabelText('模板名称'),{target:{value:'新版新存'}});
  click('保存模板');
  expect(save).toHaveBeenCalledOnce();
  const saved=state.study.planTemplates!.at(-1)!;
  expect(saved.holdingEdition).toBe('new');
  expect(saved.newHoldingDefault).toBeUndefined();
  expect(saved.plan).toEqual(plan);
  expect(saved.plan).not.toBe(plan);
  expect(state.study.planTemplates![0]).toBe(old);
  view.rerender(<HoldingSettingsEditions {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:/从模板新建/}));
  expect(screen.getByRole('button',{name:'用模板 历史模板 新建方案'})).toBeEnabled();
  expect(screen.queryByRole('button',{name:'用模板 新版新存 新建方案'})).toBeNull();
  fireEvent.keyDown(screen.getByTestId('plan-template-list'),{key:'Escape'});
  click('新版');
  expect(threshold()).toHaveValue(4.75);
  click('新版模板库');
  expect(screen.getByRole('button',{name:'用模板 新版新存 新建方案'})).toBeEnabled();
  expect(screen.queryByRole('button',{name:'用模板 历史模板 新建方案'})).toBeNull();
  expect(saveHolding).not.toHaveBeenCalled();
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.start).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).some(key=>key.startsWith('veil:holding:new:'))).toBe(false);
  expect(JSON.stringify(plan)).toEqual(original);
},60000);

it('seeds an editable per-account draft without consuming the earlier local draft or changing a frozen selection', async()=>{
  const {plan, props, state}=setup();
  const previousKey='veil:holding:new:draft:1:"alice"';
  const previous=JSON.stringify({schema:1,plans:[plan]});
  localStorage.setItem(previousKey,previous);
  const seeded=freezeQualityPlan({...plan,id:'saved-long',label:'长趋势组合',
    mirrorTakeProfit:{enabled:true,gainPct:2,sellPct:30},
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:2,
      continuation:defaultAdditionContinuation()}});
  const template={id:'tpl-long',plan:seeded,name:'长趋势组合',savedAt:12,updatedAt:12,newHoldingDefault:true as const};
  state.templateCatalog=[template];
  const before=JSON.stringify(template);
  const view=render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('安检通道',{selector:'button'});
  click('安检通道');
  expect(screen.getByLabelText('长趋势加仓回看根数')).toHaveValue(36);
  fireEvent.change(screen.getByLabelText('加仓最低延续收益风险比'),{target:{value:'0.4'}});
  fireEvent.click(screen.getByRole('button',{name:/保存新版草稿到/}));
  expect(screen.getByText('新版草稿已保存到本机')).toBeInTheDocument();
  const saved=JSON.parse(localStorage.getItem(previousKey+':template:tpl-long')!).plans[0];
  expect(saved.addition.continuation.minRR).toBe(.4);
  expect(planVersionChanges(saved)).toEqual([]);
  expect(localStorage.getItem(previousKey)).toEqual(previous);
  expect(JSON.stringify(template)).toBe(before);
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  click('查看原新版草稿');
  expect(threshold().value).toBe('3');
  click('返回默认模板草稿');
  view.unmount();
  render(<HoldingSettingsEditions {...props}/>);
  click('新版');click('安检通道');
  expect(screen.getByLabelText('加仓最低延续收益风险比')).toHaveValue(.4);
},30000);

it('uses the selected default while the catalog is loading and respects a later tombstone', async()=>{
  const {plan,state,props}=setup();
  state.instantMonitor={settings:{templateId:'fast',version:'instant-template-monitor-v1',plan,name:'长趋势组合',newHoldingDefault:true},
    save:vi.fn(),pendingCloud:false,restoreStatus:'ready'};
  const view=render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  expect(await screen.findByText('长趋势组合',{selector:'strong'})).toBeInTheDocument();
  const tombstone={id:'fast',name:'长趋势组合',deleted:true as const,savedAt:1,updatedAt:2};
  view.rerender(<HoldingSettingsEditions {...props} state={{...state,templateCatalog:[tombstone]}}/>);
  expect(screen.queryByText('长趋势组合',{selector:'strong'})).toBeNull();
  expect(threshold().value).toBe('3');
},30000);

it('saves pending edits from both channels once as a separate template without changing the draft, default or selection', async()=>{
  const {plan,state,props}=setup();
  const seeded = freezeQualityPlan({...plan, label:'监测_A',
    mirrorTakeProfit:{enabled:true,gainPct:2,sellPct:30,liveSizing:'mirror-live-fee-breakeven-v1'},
    addition:{enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:2,
      continuation:defaultAdditionContinuation()}});
  const source={id:'long',plan:seeded,name:seeded.label,savedAt:1,updatedAt:1,newHoldingDefault:true as const};
  state.templateCatalog=[source];
  state.instantMonitor={settings:{templateId:source.id,version:'instant-template-monitor-v1',plan:seeded,name:source.name},
    save:vi.fn(),pendingCloud:false,restoreStatus:'ready'};
  const original=JSON.stringify(source);
  let accept!:(template:QualityPlanTemplate)=>void;
  const save=vi.fn((_plan:QualityGroup,_name:string)=>new Promise<QualityPlanTemplate>(resolve=>{accept=resolve;}));
  state.saveHoldingTemplate=save;
  render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('另存为模板',{selector:'button'},{timeout:10000});
  const sell=screen.getAllByLabelText('镜像平衡减仓卖出百分比').find(el=>!el.closest('[hidden]'))!;
  fireEvent.change(sell,{target:{value:'63.636364'}});
  click('安检通道');
  fireEvent.change(screen.getByLabelText('加仓最低延续收益风险比'),{target:{value:'0.35'}});
  click('另存为模板');
  const name = screen.getByLabelText('模板名称');
  fireEvent.change(name,{target:{value:'  监测_B  '}});
  fireEvent.keyDown(name,{key:'Enter'});
  fireEvent.keyDown(name,{key:'Enter'});
  expect(save,screen.queryAllByRole('alert').map(el=>el.textContent).join()).toHaveBeenCalledOnce();
  expect(screen.getByText('正在保存…',{selector:'button'})).toBeDisabled();
  const [copy,title]=save.mock.calls[0];
  expect(title).toBe('监测_B');
  expect(copy.mirrorTakeProfit).toEqual({...seeded.mirrorTakeProfit,sellPct:63.636364});
  expect(copy.addition?.continuation).toEqual({...seeded.addition!.continuation,minRR:.35});
  expect(planVersionChanges(copy)).toEqual([]);
  const saved=saveQualityPlanTemplate({...state.study,planTemplates:[source]}, copy, title).planTemplates!.at(-1)!;
  expect(saved.id).not.toBe(source.id);
  expect(instantMonitorTemplateIssue({...saved,plan:saved.plan!})).toBeUndefined();
  accept(saved);
  expect(await screen.findByText(/监测_B.*已保存到本机新版模板库/)).toHaveTextContent('已提交账号同步');
  expect(JSON.stringify(source)).toBe(original);
  expect(state.instantMonitor.save).not.toHaveBeenCalled();
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).some(key=>key.startsWith('veil:holding:new:'))).toBe(false);
},60000);

it('reports quota failures at the action, preserves inputs and retries via the independent template path',async()=>{
  const {state,props}=setup();
  const save=vi.fn(async(plan:QualityGroup,name:string)=>saveQualityPlanTemplate(state.study,plan,name).planTemplates!.at(-1)!);
  state.saveHoldingTemplate=save.mockRejectedValueOnce(Error('模板写入失败'));
  render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('另存为模板',{selector:'button'},{timeout:10000});
  change('4.75');
  const local = vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('full','QuotaExceededError');});
  try {
    fireEvent.click(screen.getByText(/保存全部 .* 套新版草稿/,{selector:'button'}));
    expect(screen.getByText(/新版草稿未保存/).closest('.sticky')).not.toBeNull();
    expect(screen.queryByText('新版草稿已保存到本机')).toBeNull();
    click('另存为模板');
    const input=screen.getByLabelText('模板名称');
    fireEvent.change(input,{target:{value:'  '}});
    click('保存模板');
    expect(screen.getByText('请填写模板名称')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(input,{target:{value:'测试重试'}});
    click('保存模板');
    expect(await screen.findByText('模板写入失败')).toBeInTheDocument();
    expect(input).toHaveValue('测试重试');
    expect(threshold()).toHaveValue(4.75);
    click('保存模板');
    expect(await screen.findByText(/测试重试.*已保存到本机新版模板库/)).toBeInTheDocument();
    expect(save.mock.calls[1][0].rule?.threshold).toBe(4.75);
    expect(screen.queryByText(/新版草稿未保存/)).toBeNull();
    change('4.8');
    expect(screen.queryByText(/测试重试.*已保存到本机新版模板库/)).toBeNull();
    fireEvent.click(screen.getByText('管理卖出方案'));
    const saveAll=screen.getAllByText('保存全部方案',{selector:'button'}).find(el=>!el.closest('[hidden]'))!;
    fireEvent.click(saveAll);
    expect(screen.getByText(/新版草稿未保存/)).toBeVisible();
    expect(threshold()).toHaveValue(4.8);
  } finally {local.mockRestore();}
},60000);

it('rejects stale frozen draft sources before applying edits or writing a template',async()=>{
  const {state,plan,props}=setup();
  const stale=structuredClone(plan);
  stale.frozenVersions![0].version='future-engine';
  expect(planVersionChanges(stale).length).toBeGreaterThan(0);
  const key='veil:holding:new:draft:1:"alice"',raw=JSON.stringify({schema:1,plans:[stale]});
  localStorage.setItem(key,raw);
  state.saveHoldingTemplate=vi.fn();
  render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('另存为模板',{selector:'button'},{timeout:10000});
  change('4.75');
  click('另存为模板');click('保存模板');
  expect(screen.getByText(/来源方案的冻结版本不兼容/)).toBeVisible();
  expect(state.saveHoldingTemplate).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe(raw);
},30000);

it('opens an independent new-edition plan beside pending inputs and keeps its original freeze until edited',async()=>{
  const {plan,state,props}=setup();
  const key='veil:holding:new:draft:1:"alice"';
  const raw=JSON.stringify({schema:1,plans:[plan]});
  localStorage.setItem(key,raw);
  const fresh=freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',5,[],undefined,'frozen-id'));
  // A compatible version list with historical annotation must survive an unchanged copy.
  fresh.frozenVersions![0].summary='已存档说明';
  const source:QualityPlanTemplate={id:'saved',name:'监测_20261213_c',savedAt:2,updatedAt:2,plan:fresh,holdingEdition:'new'};
  const old={id:'old',name:'旧版持仓',savedAt:1,updatedAt:1,plan};
  state.study={...state.study,planTemplates:[old]};
  const save=vi.fn(async (p:QualityGroup,name:string)=>saveQualityPlanTemplate(state.study,p,name).planTemplates!.at(-1)!);
  state.saveHoldingTemplate=save;
  state.instantMonitor={settings:{templateId:old.id,version:'instant-template-monitor-v1',plan,name:old.name},save:vi.fn(),pendingCloud:false,restoreStatus:'ready'};
  const original=JSON.stringify(source);
  const view=render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('新版模板库',{selector:'button'},{timeout:10000});
  change('4.25');
  view.rerender(<HoldingSettingsEditions {...props} state={{...state,templateCatalog:[source]}}/>);
  click('安检通道');
  click('新版模板库');
  expect(screen.getAllByTestId('plan-template-item')).toHaveLength(1);
  expect(screen.queryByLabelText('用模板 旧版持仓 新建方案')).toBeNull();
  fireEvent.click(screen.getByLabelText('用模板 监测_20261213_c 新建方案'));
  const tabs=within(screen.getByRole('tablist',{name:'选择要设置持仓监测的卖出方案'})).getAllByRole('tab');
  expect(tabs).toHaveLength(2);
  expect(tabs[1]).toHaveAttribute('aria-selected','true');
  expect(tabs[1]).toHaveTextContent(source.name);
  const copyId=tabs[1].getAttribute('data-plan-id')!;
  expect(copyId).not.toBe(fresh.id);
  expect(localStorage.getItem(key)).toEqual(raw);
  click('消防通道');
  fireEvent.click(tabs[0]);
  expect(threshold()).toHaveValue(4.25);
  fireEvent.click(tabs[1]);
  click('另存为模板');click('保存模板');
  await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0]).toEqual({...fresh,id:copyId,label:source.name});
  expect(localStorage.getItem(key)).toEqual(raw);
  fireEvent.click(screen.getByText(/保存全部 2 套新版草稿/,{selector:'button'}));
  const saved=JSON.parse(localStorage.getItem(key)!).plans;
  expect(saved[0].rule.threshold).toBe(4.25);
  expect(saved[1]).toEqual(JSON.parse(JSON.stringify({...fresh,id:copyId,label:source.name})));
  expect(screen.getByText('新版草稿已保存到本机')).toBeVisible();
  click('新版模板库');
  fireEvent.click(screen.getByLabelText('用模板 监测_20261213_c 新建方案'));
  expect(screen.queryByText('新版草稿已保存到本机')).toBeNull();
  expect(JSON.parse(localStorage.getItem(key)!).plans).toEqual(saved);
  expect(JSON.stringify(source)).toBe(original);
  expect(state.setSellPlans).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  expect(state.instantMonitor.save).not.toHaveBeenCalled();
  expect(state.start).not.toHaveBeenCalled();
},60000);

it('keeps the new library usable with no starting plan and blocks stale or missing versions',async()=>{
  const {plan,state,props}=setup();
  const stale=structuredClone(plan);
  stale.frozenVersions![0].version='future-engine';
  const template:QualityPlanTemplate={id:'ok',name:'完好模板',savedAt:2,updatedAt:2,holdingEdition:'new',plan};
  state.study={...state.study,sellPlans:[],planTemplates:[template,{...template,id:'deleted',name:'已删除模板'}]};
  state.templateCatalog=[{...template,id:'deleted',updatedAt:5,deleted:true,plan:undefined},
    {...template,id:'stale',name:'旧冻结清单',plan:stale},
    {...template,id:'missing',name:'无冻结清单',plan:{...plan,frozenVersions:undefined}}];
  const view=render(<HoldingSettingsEditions {...props}/>);
  click('新版');
  await screen.findByText('新版模板库',{selector:'button'},{timeout:10000});
  click('新版模板库');
  expect(screen.queryByLabelText('用模板 已删除模板 新建方案')).toBeNull();
  expect(screen.getByLabelText('用模板 旧冻结清单 新建方案')).toBeDisabled();
  expect(screen.getByLabelText('用模板 无冻结清单 新建方案')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('用模板 完好模板 新建方案'));
  expect(screen.getByRole('tablist',{name:'选择要设置持仓监测的卖出方案'})).toHaveTextContent('完好模板');
  change('6.25');
  view.rerender(<HoldingSettingsEditions {...props} state={{...state,account:'bob',templateCatalog:[],study:{...state.study,planTemplates:[]}}}/>);
  click('新版');click('新版模板库');
  expect(screen.queryByLabelText('用模板 完好模板 新建方案')).toBeNull();
  expect(screen.queryByTestId('plan-template-item')).toBeNull();
  expect(Object.keys(localStorage).some(k=>k.startsWith('veil:holding:new:'))).toBe(false);
},60000);

it('71012b9e / 0c683ede: an untouched draft preserves frozen versions and copies cannot mutate the source',()=>{
  const plans=Array.from({length:12},(_,i)=>freezeQualityPlan(makeQualitySellPlan(
    STATIC_DRAWDOWN_SELL_CHOICE,'>=',1+i/8,[],undefined,'frozen-'+i)));
  const before=JSON.stringify(plans);
  const {result}=renderHook(()=>useMonitorDrafts(plans,[]));
  for(const original of plans){
    const copy={...original,id:'copy-'+original.id};
    act(()=>result.current.copyDrafts(original,copy));
    expect(result.current.forPlan(copy)).toEqual(result.current.forPlan(original));
    expect(result.current.forPlan(copy)).not.toBe(result.current.forPlan(original));
    const draft=structuredClone(result.current.forPlan(copy));
    draft.mirror.enabled=!draft.mirror.enabled;
    act(()=>result.current.setDrafts(all=>({...all,[copy.id]:{base:monitorBaseKey(copy),draft}})));
    expect(result.current.changed(copy)).toBe(true);
    expect(result.current.changed(original)).toBe(false);
  }
  expect(result.current.merge(plans)).toEqual(plans);
  expect(plans.flatMap(planVersionChanges)).toEqual([]);
  expect(JSON.stringify(plans)).toBe(before);
});

it('4B: only an explicit named copy reaches manual monitoring, never the live selection or original snapshot', async()=>{
  const {props,plan,original,state}=setup(), sync=vi.fn().mockResolvedValue(undefined);
  const container=render(<HoldingSettingsEditions {...props} confirmSaved={sync}/>);
  await screen.findByText('另存为监测方案',{selector:'button'},{timeout:15000});
  expect(screen.getByText(/兼容入口/)).toContainElement(screen.getByRole('button',{name:'旧版'}));
  expect(screen.getByLabelText('CBA 转弱卖出')).not.toBeChecked();
  expect(screen.getByLabelText('CTBA 转弱卖出')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('CTBA 转弱卖出'));
  change('5.75');
  click('另存为监测方案');
  const name=screen.getByLabelText('方案名称');
  fireEvent.change(name,{target:{value:plan.label}});
  click('新增监测方案');
  await screen.findByText(/已有同名监测方案/);
  expect(state.setSellPlans).not.toHaveBeenCalled();
  fireEvent.change(name,{target:{value:'测试独立副本'}});
  container.rerender(<HoldingSettingsEditions {...props} state={{...state,running:true}} confirmSaved={sync}/>);
  click('新增监测方案');
  await screen.findByText(/本轮监测/);
  expect(state.setSellPlans).not.toHaveBeenCalled();
  container.rerender(<HoldingSettingsEditions {...props} confirmSaved={sync}/>);
  click('新增监测方案');
  await screen.findByText(/已新增监测方案/);
  expect(state.setSellPlans).toHaveBeenCalledTimes(1);
  const [kept,copy]=vi.mocked(state.setSellPlans).mock.calls[0][0];
  expect(JSON.stringify(kept)).toBe(original);
  expect(copy.id).not.toBe(plan.id);
  expect(copy.label).toBe('测试独立副本');
  expect(copy.rule?.threshold).toBe(5.75);
  expect(copy.flowExit).toEqual({version:'flow-turn-exit-5m-v1',ctba:true});
  expect(planVersionChanges(copy)).toEqual([]);
  expect(sync).toHaveBeenCalledOnce();
  expect(state.start).not.toHaveBeenCalled();
  expect(state.savePlanTemplate).not.toHaveBeenCalled();
  expect(JSON.stringify(plan)).toBe(original);
},30000);
