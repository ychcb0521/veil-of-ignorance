import {ModuleErrorBoundary} from '../ModuleErrorBoundary';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FishPreEntrySettings } from '../FishPreEntrySettings';
import { TooltipProvider } from '../ui/tooltip';
import { BUILTIN_FEATURES } from '@/lib/deepDig/features';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { qualityFilterChoices } from '@/lib/fish/qualityFilters';
import { newQualityStudy } from '@/lib/fish/quality';
import { emptyPreEntryConditions } from '@/lib/fish/preEntryConditions';
import { emptyPreEntryThreeStage, trackedGatePreEntryThreeStage, PRE_ENTRY_SIGNAL_ANCHOR_VERSION, PRE_ENTRY_RETRY_VERSION, PRE_ENTRY_THREE_STAGE_V5, PRE_ENTRY_THREE_STAGE_VERSION } from '@/lib/fish/preEntryThreeStage';
import type { FishQualityState } from '@/hooks/useFishQuality';
import {DBL5_RETEST_GUARD_VERSION} from '@/lib/dbl5m';
import {defaultEntryStallTurn} from '@/lib/fish/preEntryStallTurn';

afterEach(async () => {
  cleanup(); vi.restoreAllMocks(); localStorage.clear();
  // Give Vitest a turn to receive worker acknowledgements between large DOM renders.
  await new Promise(resolve => setTimeout(resolve, 0));
});
it('offers independent shared 5m vetoes and saves only the selected rule without touching the original',()=>{
 const f=setup(),before=structuredClone(f.plan),stall='启用入选前否决 滞涨转弱（5分钟）',pullback='启用入选前否决 猛烈回调未创新高（5分钟）';
 expect(screen.queryByLabelText('启用上涨后滞涨转弱否决')).toBeNull();expect(screen.getByLabelText(stall)).not.toBeChecked();expect(screen.getByLabelText(pullback)).not.toBeChecked();
 fireEvent.click(screen.getByLabelText(stall));expect(screen.getByLabelText(pullback)).not.toBeChecked();
 expect(screen.getByLabelText('滞涨转弱（5分钟） 上涨观察根数')).toHaveValue(12);expect(screen.getByLabelText('滞涨转弱（5分钟） 滞涨观察根数')).toHaveValue(3);expect(screen.getByLabelText('滞涨转弱（5分钟） 转弱确认根数')).toHaveValue(2);
 fireEvent.change(screen.getByLabelText('滞涨转弱（5分钟） 上涨观察根数'),{target:{value:'18'}});fireEvent.change(screen.getByLabelText('滞涨转弱（5分钟） 前段涨幅至少'),{target:{value:'2'}});
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));const saved=f.configure.mock.calls[0][0][0];expect(saved.preEntryThreeStage.stallTurn).toBeUndefined();expect(saved.preEntryThreeStage.additionVetoes).toEqual([{kind:'stall-turn',enabled:true,historyHours:6,riseMinutes:90,risePct:2,stallMinutes:15,maxProgressPct:20,turnMinutes:10}]);expect(f.plan).toEqual(before);expect(f.restart).not.toHaveBeenCalled();
 fireEvent.click(screen.getByLabelText(stall));fireEvent.click(screen.getByLabelText(pullback));fireEvent.change(screen.getByLabelText('猛烈回调未创新高（5分钟） 回调百分比'),{target:{value:'4'}});fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[1][0][0].preEntryThreeStage.additionVetoes).toEqual([{kind:'pullback-new-high',enabled:true,historyHours:6,pct:4}]);
});
it('refuses to save an incomplete enabled shared stall-turn rule',()=>{
 const f=setup();fireEvent.click(screen.getByLabelText('启用入选前否决 滞涨转弱（5分钟）'));fireEvent.change(screen.getByLabelText('滞涨转弱（5分钟） 转弱确认根数'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(screen.getByRole('alert')).toHaveTextContent('滞涨转弱参数无效');expect(f.configure).not.toHaveBeenCalled();
});
it('keeps saved v1 exact and converts only an explicit new copy to independently enabled shared 5m rules',()=>{
 const f=singleFixture();f.current.preEntryThreeStage!.stallTurn={...defaultEntryStallTurn(),risePct:2,pullback:{enabled:true,pct:4}};
 const original=freezeQualityPlan(f.current);f.state.preEntry!.library.settings!.plans=[original];const before=structuredClone(f.state.preEntry!.library);
 render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 expect(screen.queryByLabelText('启用上涨后滞涨转弱否决')).toBeNull();expect(screen.queryByLabelText('滞涨转弱 转弱确认（分钟）')).toBeNull();expect(screen.getByTestId('legacy-stall-turn-note')).toHaveTextContent('原1分钟规则仍已启用');
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[0][0]).toEqual([original]);expect(f.state.preEntry!.library).toEqual(before);
 fireEvent.click(screen.getByRole('button',{name:'使用共用5分钟规则（另存副本）'}));expect(screen.queryByLabelText('滞涨转弱 转弱确认（分钟）')).toBeNull();expect(screen.getByLabelText('启用入选前否决 滞涨转弱（5分钟）')).toBeChecked();expect(screen.getByLabelText('启用入选前否决 猛烈回调未创新高（5分钟）')).toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));const saved=f.configure.mock.calls[1][0];expect(saved).toHaveLength(1);expect(saved[0].id).not.toBe(original.id);expect(saved[0].preEntryThreeStage.stallTurn).toBeUndefined();
 expect(saved[0].preEntryThreeStage.additionVetoes).toEqual([{kind:'stall-turn',enabled:true,historyHours:6,riseMinutes:60,stallMinutes:15,turnMinutes:10,risePct:2,maxProgressPct:20},{kind:'pullback-new-high',enabled:true,historyHours:6,pct:4}]);expect(f.state.preEntry!.library).toEqual(before);expect(f.state.preEntry!.restart).not.toHaveBeenCalled();
});
function setup(){
  const plan=makeQualitySellPlan(qualityFilterChoices(BUILTIN_FEATURES)[0].key,'>',0,BUILTIN_FEATURES,undefined,'old');
  plan.label='旧版资产';plan.preEntryConditions=emptyPreEntryConditions();
  const configure=vi.fn(),restart=vi.fn(),done=vi.fn(),study=newQualityStudy();
  const state={ready:true,study,preEntry:{ready:true,configure,restart,library:{version:1,rounds:[],records:[],settings:{updatedAt:1,plans:[plan],hours:0}}}} as unknown as FishQualityState;
  render(<TooltipProvider><FishPreEntrySettings state={state} selectedCount={1} done={done}/></TooltipProvider>);
  return {plan,configure,restart,done,state};
}
it('offers an independent lower-wick veto in dynamic screening with symmetric defaults and saves only the opted-in rule',()=>{
 const f=setup(),before=structuredClone(f.plan);
 expect(screen.getByLabelText('启用入选前否决 长下影线')).not.toBeChecked();
 expect(screen.getByLabelText('长下影线 历史回看小时')).toHaveValue(6);
 fireEvent.click(screen.getByLabelText('启用入选前否决 长下影线'));
 fireEvent.change(screen.getByLabelText('长下影线 扫描范围'),{target:{value:'original'}});
 for(const [label,value] of [['回看根数',12],['ATR倍数',1.5],['下影占比',60]] as const)expect(screen.getByLabelText('长下影线 '+label)).toHaveValue(value);
 fireEvent.change(screen.getByLabelText('长下影线 回看根数'),{target:{value:'8'}});fireEvent.change(screen.getByLabelText('长下影线 ATR倍数'),{target:{value:'2'}});fireEvent.change(screen.getByLabelText('长下影线 下影占比'),{target:{value:'70'}});
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.additionVetoes).toEqual([{kind:'lower-wick',enabled:true,lookbackBars:8,atr:2,ratio:70}]);expect(f.plan).toEqual(before);expect(f.restart).not.toHaveBeenCalled();
});
it('saves independent history hours in screening without changing the original template or restarting a run',()=>{
 const f=setup(),before=structuredClone(f.plan);fireEvent.click(screen.getByLabelText('启用入选前否决 冲高回落'));
 expect(screen.getByLabelText('冲高回落 历史回看小时')).toHaveValue(6);fireEvent.change(screen.getByLabelText('冲高回落 历史回看小时'),{target:{value:'24'}});
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.additionVetoes[0].historyHours).toBe(24);expect(f.plan).toEqual(before);expect(f.restart).not.toHaveBeenCalled();
});
it('shows the three-stage editor directly and groups it in the new ordered modules',()=>{
  const f=setup(),before=structuredClone(f.plan);
  // 旧版编辑器已下线：面板打开就是三阶编辑器，没有「新建三阶方案副本」引导。
  expect(screen.getByTestId('pre-entry-three-stage-settings')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'新建三阶方案副本'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'返回旧版设置'})).not.toBeInTheDocument();
  expect(screen.queryByLabelText('切换已存筛选方案集')).not.toBeInTheDocument();
  expect(screen.getAllByRole('heading',{level:4}).map(e=>e.textContent)).toEqual(['⓪ 必要条件','① 事件准入','② 排除检查']);
  // 加仓共用否决并入最后的排除段。
  expect(within(screen.getByTestId('three-stage-second')).getByLabelText('启用入选前否决 二次急跌未收复')).toBeInTheDocument();
  expect(within(screen.getByTestId('three-stage-zero')).queryByLabelText('启用入选前否决 二次急跌未收复')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
  const saved=f.configure.mock.calls[0][0][0];
  expect(saved.id).not.toBe(f.plan.id);expect(saved.preEntryThreeStage.version).toBe(PRE_ENTRY_THREE_STAGE_VERSION);
  expect(saved.preEntryThreeStage.required[0].snapshot).toEqual(f.plan.snapshot);
  expect(saved.preEntryConditions).toBeUndefined();expect(f.plan).toEqual(before);expect(f.restart).not.toHaveBeenCalled();
});
it('saves a complete nested sell expression and its explicit confirmation clock',()=>{
  const f=setup();
  fireEvent.click(screen.getByRole('button',{name:'添加完整卖出规则'}));
  fireEvent.change(screen.getByLabelText('卖出 1 组合关系'),{target:{value:'all'}});
  fireEvent.click(screen.getByRole('button',{name:'添加且／或子组'}));
  fireEvent.change(screen.getByLabelText('完整卖出 1 确认次数'),{target:{value:'2'}});
  fireEvent.change(screen.getByLabelText('完整卖出 1 确认周期'),{target:{value:'5'}});
  fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));
  expect(f.configure).toHaveBeenCalledOnce();expect(f.restart).toHaveBeenCalledOnce();
  const seller=f.configure.mock.calls[0][0][0].preEntryThreeStage.sellRules[0];
  expect(seller.confirmation).toEqual({samples:2,minutes:5});
  expect(seller.expression.join).toBe('all');expect(seller.expression.children[1].join).toBe('any');
});
it('blocks saving an enabled condition with an empty threshold and keeps the legacy source untouched',()=>{
  const f=setup(),before=structuredClone(f.plan);
  fireEvent.change(screen.getByLabelText('必要条件 1 门槛'),{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));
  expect(screen.getByRole('alert')).toHaveTextContent('有限门槛');expect(f.configure).not.toHaveBeenCalled();expect(f.restart).not.toHaveBeenCalled();expect(f.plan).toEqual(before);
});
it('keeps unsaved veto drafts in the sole active screening plan',()=>{
  const f=setup();
  fireEvent.click(screen.getByLabelText('启用入选前否决 二次急跌未收复'));
  fireEvent.change(screen.getByLabelText('二次急跌未收复 回落ATR倍数'),{target:{value:'3'}});
  expect(screen.queryByRole('button',{name:'复制整套三阶方案'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
  expect(f.configure.mock.calls[0][0]).toHaveLength(1);
  for(const p of f.configure.mock.calls[0][0])expect(p.preEntryThreeStage.additionVetoes[0]).toMatchObject({kind:'double-drop',atr:3,pct:4,enabled:true});
});

function singleFixture(){
 const p=makeQualitySellPlan(qualityFilterChoices(BUILTIN_FEATURES)[0].key,'>',0,BUILTIN_FEATURES,undefined,'keep');p.label='三阶筛选 2';p.preEntryThreeStage=emptyPreEntryThreeStage();p.preEntryThreeStage.hardVetoes=[{id:'custom',kind:'drop-1m',label:'原参数',enabled:true,direction:'>=',threshold:7}];
 const current=freezeQualityPlan(p),configure=vi.fn(),savePlanTemplate=vi.fn(),deletePlanTemplate=vi.fn(),state={ready:true,study:newQualityStudy(),savePlanTemplate,deletePlanTemplate,preEntry:{ready:true,configure,restart:vi.fn(),library:{version:1,records:[],rounds:[],settings:{updatedAt:1,plans:[{...structuredClone(current),id:'other-one',label:'状态S · 三阶副本'},current,{...structuredClone(current),id:'other-three',label:'三阶筛选 3'},{...structuredClone(current),id:'other-four',label:'三阶筛选 4'}],hours:12}}}} as unknown as FishQualityState;
 return {current,state,configure,savePlanTemplate,deletePlanTemplate};
}
it('explicitly copies the old plan into v7 with OR admission, state S default 0.8 and an editable algorithm list, retaining every saved asset',()=>{
 const f=singleFixture();f.state.study.planTemplates=[{id:'protected',name:'旧模板',savedAt:1,updatedAt:1,plan:structuredClone(f.current)}];const before=structuredClone(f.state.preEntry!.library),templates=structuredClone(f.state.study.planTemplates);
 render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 fireEvent.click(screen.getByRole('button',{name:'配置事件准入（另存副本）'}));
 expect(screen.getByRole('heading',{name:'① 事件准入'})).toBeInTheDocument();expect(screen.getByLabelText('启用原生防守线准入')).toBeChecked();expect(screen.getByLabelText('准入算法 1 门槛')).toHaveValue(.8);expect(screen.getByLabelText('准入算法 1 指标')).toHaveValue('state:state');
 fireEvent.click(screen.getByRole('button',{name:'添加事件'}));expect(screen.getByLabelText('准入算法 2 门槛')).toHaveValue(.8);fireEvent.change(screen.getByLabelText('准入算法 2 门槛'),{target:{value:'0.9'}});
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));const next=f.configure.mock.calls[0][0][0];expect(next.id).not.toBe(f.current.id);expect(next.preEntryThreeStage).toMatchObject({version:PRE_ENTRY_RETRY_VERSION,observationBasis:'retry-origin-v2',admission:{guardEnabled:true,algorithms:[{threshold:.8},{threshold:.9}]}});expect(next.preEntryThreeStage.hardVetoes).toEqual(f.current.preEntryThreeStage!.hardVetoes);expect(next.preEntryThreeStage.required).toEqual(f.current.preEntryThreeStage!.required);expect(f.configure.mock.calls[0][1]).toBe(12);expect(f.state.preEntry!.library).toEqual(before);expect(f.state.study.planTemplates).toEqual(templates);
});
it('saves and reopens intersection priority including the guard without editing the source plan',()=>{
 const f=singleFixture(),before=structuredClone(f.current);
 const draw=()=>render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 const view=draw();
 fireEvent.click(screen.getByRole('button',{name:'配置事件准入（另存副本）'}));
 expect(screen.getByLabelText('事件准入组合方式')).toHaveValue('any');
 fireEvent.change(screen.getByLabelText('事件准入组合方式'),{target:{value:'all'}});
 fireEvent.click(screen.getByRole('button',{name:'添加事件'}));
 fireEvent.change(screen.getByLabelText('准入算法 2 门槛'),{target:{value:'0.9'}});
 fireEvent.click(screen.getByRole('button',{name:'第 3 个准入事件上移'}));
 fireEvent.click(screen.getByRole('button',{name:'第 2 个准入事件上移'}));
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 const saved=f.configure.mock.calls[0][0][0];
 expect(saved.preEntryThreeStage.admission).toMatchObject({algorithms:[{threshold:.9},{threshold:.8}],combination:{join:'all',guardIndex:1}});
 expect(f.current).toEqual(before);
 view.unmount();
 f.state.preEntry!.library.settings!.plans=[saved];
 draw();
 expect(screen.getByLabelText('事件准入组合方式')).toHaveValue('all');
 expect(screen.getByLabelText('事件准入优先顺序')).toHaveTextContent(/1\. 触发.*0\.9.*2\. 确认 · 防守线事件/);
 fireEvent.click(screen.getByRole('button',{name:'准入算法 1 删除'}));
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 expect(f.configure.mock.calls[1][0][0].preEntryThreeStage.admission.combination.guardIndex).toBe(0);
});
it('refuses a v7 plan with every admission route disabled',()=>{
 const f=singleFixture();render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 fireEvent.click(screen.getByRole('button',{name:'配置事件准入（另存副本）'}));fireEvent.click(screen.getByLabelText('启用原生防守线准入'));fireEvent.click(screen.getByLabelText('准入算法 1 启用'));fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(screen.getByRole('alert')).toHaveTextContent('至少启用一条');expect(f.configure).not.toHaveBeenCalled();
});
it('offers long-window drawdown as an opt-in veto and requires the user to enter its threshold',()=>{
 const f=singleFixture();render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);fireEvent.click(screen.getByRole('button',{name:'配置事件准入（另存副本）'}));expect(screen.getByLabelText('启用长周期回撤否决')).not.toBeChecked();fireEvent.click(screen.getByLabelText('启用长周期回撤否决'));fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure).not.toHaveBeenCalled();expect(screen.getByRole('alert')).toHaveTextContent('回撤阈值');fireEvent.change(screen.getByLabelText('长周期回撤回看时长（小时）'),{target:{value:'72'}});fireEvent.change(screen.getByLabelText('长周期回撤阈值（%）'),{target:{value:'8'}});fireEvent.change(screen.getByLabelText('长周期回撤口径'),{target:{value:'maximum'}});fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.longDrawdown).toEqual({enabled:true,hours:72,pct:8,mode:'maximum'});
});
it('keeps the confirmed saved second scheme unchanged and removes the redundant scheme controls',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 expect(screen.getByLabelText('三阶方案名称')).toHaveValue('三阶筛选 2');for(const name of ['新增三阶方案','复制整套三阶方案','删除当前副本'])expect(screen.queryByRole('button',{name})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure).toHaveBeenCalledWith([f.current],12);expect(f.state.preEntry!.library).toEqual(before);
});
it('uses the same template picker for screening only and replaces the sole draft without altering saved versions',()=>{
 const f=singleFixture(),templatePlan=structuredClone(f.current);templatePlan.id='from-template';templatePlan.preEntryThreeStage!.version=PRE_ENTRY_THREE_STAGE_V5;const frozen=freezeQualityPlan(templatePlan),entry={id:'entry-template',name:'筛选模板',savedAt:1,updatedAt:1,entryHours:24,plan:frozen},holding={id:'hold-template',name:'持仓资产',savedAt:1,updatedAt:1,plan:freezeQualityPlan({...f.current,preEntryThreeStage:undefined})};f.state.study.planTemplates=[entry,holding];const before=structuredClone(f.state.study.planTemplates);
 render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);fireEvent.click(screen.getByRole('button',{name:/模板库/}));
 expect(screen.getByTestId('plan-template-list')).toBeInTheDocument();expect(screen.getAllByTestId('plan-template-item')).toHaveLength(1);expect(screen.queryByTestId('plan-template-builtins')).not.toBeInTheDocument();expect(screen.queryByText('持仓资产')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'用模板 筛选模板 新建方案'}));expect(screen.getByLabelText('三阶方案名称')).toHaveValue('筛选模板');expect(f.configure).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 const saved=f.configure.mock.calls[0][0];expect(saved).toHaveLength(1);expect(saved[0].id).not.toBe(frozen.id);expect(saved[0].preEntryThreeStage).toEqual(frozen.preEntryThreeStage);expect(saved[0].frozenVersions).toEqual(frozen.frozenVersions);expect(f.configure.mock.calls[0][1]).toBe(24);expect(f.state.study.planTemplates).toEqual(before);
});
it('offers save-as-template for the already saved current screening scheme',()=>{
 const f=singleFixture();render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);fireEvent.click(screen.getByRole('button',{name:'把当前筛选方案存为模板'}));fireEvent.change(screen.getByLabelText('模板名称'),{target:{value:'我的三阶模板'}});fireEvent.click(screen.getByRole('button',{name:'保存模板'}));expect(f.savePlanTemplate).toHaveBeenCalledWith(f.current.id,'我的三阶模板');expect(f.configure).not.toHaveBeenCalled();
});

it('saves an ATR percentage from a dynamic screening condition', () => {
  const f = singleFixture(), p = f.current;
  p.preEntryThreeStage!.required = [{ id: 'required', label: p.label, metric: p.metric,
    snapshot: p.snapshot, enabled: true, direction: '>', threshold: 1, timing: 'intrabar' }];
  p.frozenVersions = freezeQualityPlan(p).frozenVersions;
  const before = structuredClone(p);
  render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
  fireEvent.change(screen.getByLabelText('必要条件 1 指标'), { target: { value: 'atr-price-pct-v1:ATRP' } });
  fireEvent.change(screen.getByLabelText('必要条件 1 K 线周期'), { target: { value: '1h' } });
  fireEvent.change(screen.getByLabelText('必要条件 1 ATR 周期（根）'), { target: { value: '21' } });
  fireEvent.click(screen.getByRole('button', { name: '保存三阶方案' }));
  const saved = f.configure.mock.calls[0][0].find((plan: typeof p) => plan.id === p.id);
  const condition = saved.preEntryThreeStage.required[0];
  expect(condition.snapshot).toMatchObject({ interval: '1h', statistic: 'ATRP' });
  expect(JSON.parse(condition.snapshot.definitionKey)[0]).toContain('atr(H, L, C, 21) / C * 100');
  expect(p).toEqual(before);
});
it('keeps the saved screening editor mounted when a numeric threshold is cleared before replacement',()=>{
 vi.spyOn(console,'error').mockImplementation(()=>{});const f=singleFixture(),p=f.current;p.preEntryThreeStage!.required=[{id:'required',label:'必要数值',metric:p.metric,snapshot:p.snapshot,enabled:true,direction:'>',threshold:1,timing:'intrabar'}];p.frozenVersions=freezeQualityPlan(p).frozenVersions;const before=structuredClone(f.state.preEntry!.library);
 render(<ModuleErrorBoundary label="鱼质量" backgroundTasks><TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider></ModuleErrorBoundary>);
 fireEvent.change(screen.getByLabelText('必要条件 1 门槛'),{target:{value:''}});expect(screen.queryByText('鱼质量显示暂时异常')).not.toBeInTheDocument();expect(screen.getByTestId('pre-entry-three-stage-settings')).toBeInTheDocument();expect(f.state.preEntry!.library).toEqual(before);expect(f.configure).not.toHaveBeenCalled();
});

it('allows intermediate inputs across saved numeric controls, blocks invalid saves and preserves every stored snapshot',()=>{
 vi.spyOn(console,'error').mockImplementation(()=>{});const f=singleFixture(),p=f.current,c=p.preEntryThreeStage!,condition={id:'required',label:'必要数值',metric:p.metric,snapshot:p.snapshot,enabled:true,direction:'>' as const,threshold:1,timing:'intrabar' as const};
 c.required=[condition];c.detectors=[{id:'detector',stricterPct:0,match:'all'}];c.sellRules=[{id:'seller',label:'退出条件',enabled:true,expression:{condition:{...structuredClone(condition),id:'seller-condition'}},confirmation:{samples:1,minutes:1}}];p.frozenVersions=freezeQualityPlan(p).frozenVersions;
 f.state.study.planTemplates=[{id:'protected',name:'原样保留',savedAt:1,updatedAt:1,plan:structuredClone(p)}];const library=structuredClone(f.state.preEntry!.library),templates=structuredClone(f.state.study.planTemplates),done=vi.fn();
 render(<ModuleErrorBoundary label="鱼质量" backgroundTasks><TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={done}/></TooltipProvider></ModuleErrorBoundary>);
 for(const [label,value] of [['必要条件 1 门槛','-0.25'],['原探测 1 提高幅度','2.5'],['完整卖出 1 确认次数','3'],['完整卖出 1 确认周期','5'],['卖出 1 门槛','0.75'],['三阶准入 箱体确认 n','4'],['三阶准入 几何窗口（分钟）','60'],['三阶准入 上涨期防守冗余','0.75']]){
   fireEvent.change(screen.getByLabelText(label),{target:{value:''}});expect(screen.queryByText('鱼质量显示暂时异常')).not.toBeInTheDocument();expect(screen.getByTestId('plan-version-draft-pending')).toHaveTextContent('已保存版本保持不变');
   fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));expect(f.configure).not.toHaveBeenCalled();expect(f.state.preEntry!.restart).not.toHaveBeenCalled();expect(done).not.toHaveBeenCalled();
   fireEvent.change(screen.getByLabelText(label),{target:{value}});expect(screen.queryByTestId('plan-version-draft-pending')).not.toBeInTheDocument();
 }
 fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));expect(f.configure).toHaveBeenCalledOnce();expect(f.state.preEntry!.restart).toHaveBeenCalledOnce();expect(done).toHaveBeenCalledOnce();
 const saved=f.configure.mock.calls[0][0][0];expect(saved.preEntryThreeStage.required[0].threshold).toBe(-0.25);expect(saved.preEntryThreeStage.guard.rule.structure.definition.DBL5_config.guard_trend_atr).toBe(.75);expect(saved.preEntryThreeStage.sellRules[0].confirmation).toEqual({samples:3,minutes:5});expect(f.state.preEntry!.library).toEqual(library);expect(f.state.study.planTemplates).toEqual(templates);
});

it('restores a configurable time limit and preserves saved nonzero scope on save and start',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);
 render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={()=>{}}/></TooltipProvider>);
 expect(screen.getByLabelText('单标的筛选时限（小时）')).toHaveValue(12);
 expect(screen.queryByText('筛选时长')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));
 expect(f.configure).toHaveBeenCalledWith([before.settings!.plans[1]],12);
 expect(f.state.preEntry!.restart).toHaveBeenCalledWith(12);
 expect(f.state.preEntry!.library).toEqual(before);
});

it('defaults an unlimited draft to 48 hours and blocks creating another unlimited run',()=>{
 const f=setup(),before=structuredClone(f.state.preEntry!.library);
 expect(screen.getByLabelText('单标的筛选时限（小时）')).toHaveValue(48);
 fireEvent.change(screen.getByLabelText('单标的筛选时限（小时）'),{target:{value:'0'}});
 fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));expect(f.configure).not.toHaveBeenCalled();
 expect(screen.getByRole('alert')).toHaveTextContent('大于 0');
 fireEvent.change(screen.getByLabelText('单标的筛选时限（小时）'),{target:{value:'24'}});
 fireEvent.click(screen.getByRole('button',{name:'保存并开始三阶筛选'}));
 expect(f.configure.mock.calls[0][1]).toBe(24);expect(f.restart).toHaveBeenCalledWith(24);expect(f.state.preEntry!.library).toEqual(before);
});

it('defaults all admission alternatives to selected and allows all/individual choices without changing saved plans',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);
 render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 fireEvent.click(screen.getByRole('button',{name:'配置事件准入（另存副本）'}));
 expect(screen.getByLabelText('启用原生防守线准入')).toBeChecked();expect(screen.getByLabelText('准入算法 1 启用')).toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'添加事件'}));expect(screen.getByLabelText('准入算法 2 启用')).toBeChecked();
 fireEvent.change(screen.getByLabelText('准入算法 2 指标'),{target:{value:'state:state'}});fireEvent.change(screen.getByLabelText('准入算法 2 方向'),{target:{value:'<='}});fireEvent.change(screen.getByLabelText('准入算法 2 门槛'),{target:{value:'0.4'}});
 fireEvent.click(screen.getByRole('button',{name:'取消全选'}));expect(screen.getByLabelText('启用原生防守线准入')).not.toBeChecked();expect(screen.getByLabelText('准入算法 1 启用')).not.toBeChecked();expect(screen.getByLabelText('准入算法 2 启用')).not.toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'全选准入标准'}));expect(screen.getByLabelText('启用原生防守线准入')).toBeChecked();expect(screen.getByLabelText('准入算法 1 启用')).toBeChecked();expect(screen.getByLabelText('准入算法 2 启用')).toBeChecked();
 fireEvent.click(screen.getByLabelText('启用原生防守线准入'));fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.admission).toMatchObject({guardEnabled:false,algorithms:[{enabled:true,threshold:.8},{enabled:true,direction:'<=',threshold:.4}]});expect(f.state.preEntry!.library).toEqual(before);
});

it('shows the common new-event stage and offers state admission directly on a saved guard-only scheme',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 const first=within(screen.getByTestId('three-stage-first'));expect(first.getByRole('heading',{name:'① 事件准入'})).toBeInTheDocument();expect(first.getByLabelText('启用原生防守线准入')).toBeChecked();expect(first.getByLabelText('启用状态 S 事件准入')).not.toBeChecked();expect(first.getByRole('button',{name:'添加事件'})).toBeInTheDocument();expect(f.configure).not.toHaveBeenCalled();
 fireEvent.click(first.getByLabelText('启用状态 S 事件准入'));expect(screen.getByLabelText('准入算法 1 指标')).toHaveValue('state:state');expect(screen.getByLabelText('准入算法 1 门槛')).toHaveValue(.8);expect(screen.getByLabelText('准入算法 1 启用')).toBeChecked();expect(screen.getByLabelText('启用原生防守线准入')).toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[0][0][0].id).not.toBe(f.current.id);expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.version).toBe(PRE_ENTRY_RETRY_VERSION);expect(f.state.preEntry!.library).toEqual(before);
});
it('creates a state-only independent copy when the saved guard admission is turned off',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 fireEvent.click(screen.getByLabelText('启用原生防守线准入'));expect(screen.getByLabelText('启用原生防守线准入')).not.toBeChecked();expect(screen.getByLabelText('准入算法 1 启用')).toBeChecked();fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.admission).toMatchObject({guardEnabled:false,algorithms:[{enabled:true,threshold:.8}]});expect(f.state.preEntry!.library).toEqual(before);
});
it('gives every stage a subtle clickable help symbol without changing any saved configuration',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 for(const [stage,label,text] of [['three-stage-zero','必要条件使用说明','所有已启用的必要条件都满足'],['three-stage-first','事件准入使用说明','交集只取首位已启用事件的新触发时点'],['three-stage-second','排除检查使用说明','硬性终止一旦成立立即排除']] as const){
  const trigger=within(screen.getByTestId(stage)).getByRole('button',{name:label});expect(trigger.className).toContain('text-muted-foreground/35');expect(trigger).toHaveAttribute('title',label);fireEvent.click(trigger);expect(screen.getByText(new RegExp(text))).toBeInTheDocument();fireEvent.click(trigger);
 }
 expect(f.configure).not.toHaveBeenCalled();expect(f.state.preEntry!.library).toEqual(before);
});

it('keeps each event toggle, settings, help and removal inside its own independent module',()=>{
 const f=singleFixture(),before=structuredClone(f.state.preEntry!.library);render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 fireEvent.click(screen.getByLabelText('启用状态 S 事件准入'));const guard=screen.getByTestId('admission-guard-module');let indicators=screen.getAllByTestId('admission-indicator-module');expect(indicators).toHaveLength(1);
 expect(within(guard).getByRole('heading',{name:'防守线事件',level:5})).toBeInTheDocument();expect(within(guard).getByRole('button',{name:'防守线事件模块使用说明'})).toBeInTheDocument();expect(within(guard).getByText('参数设置')).toBeInTheDocument();expect(within(guard).queryByLabelText('准入算法 1 门槛')).toBeNull();
 expect(within(indicators[0]).getByRole('heading',{name:'状态 S',level:5})).toBeInTheDocument();expect(within(indicators[0]).getByLabelText('准入算法 1 门槛')).toHaveValue(.8);expect(within(indicators[0]).getAllByRole('checkbox')).toHaveLength(1);expect(within(indicators[0]).queryByText('参数设置')).toBeNull();
 expect(screen.queryByRole('button',{name:'添加准入算法'})).toBeNull();expect(screen.queryByRole('button',{name:'添加其他准入标准'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'添加事件'}));indicators=screen.getAllByTestId('admission-indicator-module');expect(indicators).toHaveLength(2);
 fireEvent.change(within(indicators[1]).getByLabelText('准入算法 2 门槛'),{target:{value:'0.95'}});fireEvent.change(within(indicators[1]).getByLabelText('准入算法 2 方向'),{target:{value:'>='}});fireEvent.click(within(indicators[0]).getByLabelText('准入算法 1 启用'));
 expect(within(guard).getByLabelText('启用原生防守线准入')).toBeChecked();expect(within(indicators[1]).getByLabelText('准入算法 2 启用')).toBeChecked();expect(within(indicators[0]).getByLabelText('准入算法 1 门槛')).toHaveValue(.8);
 fireEvent.click(within(indicators[1]).getByRole('button',{name:'准入算法 2 删除'}));expect(screen.getAllByTestId('admission-indicator-module')).toHaveLength(1);expect(screen.getByLabelText('准入算法 1 启用')).not.toBeChecked();fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));expect(f.configure.mock.calls[0][0][0].preEntryThreeStage.admission).toMatchObject({guardEnabled:true,algorithms:[{enabled:false,threshold:.8}]});expect(f.state.preEntry!.library).toEqual(before);
});

it('uses loaded templates while screening history is being read and retains the draft through retry', () => {
  const f = singleFixture();
  const retry = vi.fn();
  const monitor = f.state.preEntry!;
  const entry = { id: 'available-entry', name: '已读筛选模板', savedAt: 1, updatedAt: 1, entryHours: 24, plan: f.current };
  const study = { ...f.state.study, planTemplates: [entry] };
  const batchState = { ...f.state, study, lockedBatch: { rowIds: ['locked-row'], groupBySignal: false } };
  const empty = { ...monitor.library, settings: undefined };
  const editor = (preEntry: typeof monitor) => <TooltipProvider>
    <FishPreEntrySettings state={{ ...batchState, preEntry }} selectedCount={89} done={vi.fn()}/>
  </TooltipProvider>;

  const view = render(editor({ ...monitor, ready: false, library: empty, retry }));
  expect(screen.getByText('正在读取筛选库，完成后可保存方案或开始筛选。')).toBeVisible();
  expect(screen.getByRole('button', { name: '保存三阶方案' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /模板库/ }));
  fireEvent.click(screen.getByRole('button', { name: '用模板 已读筛选模板 新建方案' }));
  expect(screen.getByLabelText('三阶方案名称')).toHaveValue('已读筛选模板');
  expect(screen.getByRole('button', { name: '保存并开始三阶筛选' })).toBeDisabled();

  view.rerender(editor({ ...monitor, ready: false, error: '筛选库读取超时', library: empty, retry }));
  expect(screen.getByRole('alert')).toHaveTextContent('筛选库读取超时');
  fireEvent.click(screen.getByRole('button', { name: '重试读取筛选库' }));
  expect(retry).toHaveBeenCalledOnce();
  view.rerender(editor({ ...monitor, error: '', retry }));
  expect(screen.getByLabelText('三阶方案名称')).toHaveValue('已读筛选模板');
  expect(screen.getByLabelText('单标的筛选时限（小时）')).toHaveValue(24);
  expect(f.configure).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存并开始三阶筛选' }));
  expect(f.configure).toHaveBeenCalledWith([expect.objectContaining({ label: entry.name, preEntryThreeStage: entry.plan.preEntryThreeStage })], 24);
  expect(monitor.restart).toHaveBeenCalledWith(24);
});

it('saves and restores three independent switches in a new copy, including all three disabled',()=>{
  const f=singleFixture(),library=f.state.preEntry!.library;
  const config=trackedGatePreEntryThreeStage(f.current.preEntryThreeStage!);
  config.requiredPaths={static:true,tracking:true};
  const original=freezeQualityPlan({...f.current,frozenVersions:undefined,preEntryThreeStage:config});
  library.settings!.plans=[original];
  f.state.study.planTemplates=[{id:'v9',name:'旧方案',savedAt:1,updatedAt:1,plan:original}];
  const before=structuredClone(library),templates=structuredClone(f.state.study.planTemplates);
  const editor=()=> <TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>;
  const view=render(editor());
  const required=()=>screen.getByLabelText('启用必要条件');
  const admission=()=>screen.getByLabelText('启用事件准入');
  const exclusion=()=>screen.getByLabelText('启用排除检查');
  expect(screen.queryByLabelText('启用事件准入')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'另存三步可选方案'}));
  expect(required()).toBeChecked();
  expect(admission()).toBeChecked();
  expect(exclusion()).toBeChecked();
  fireEvent.click(screen.getByLabelText('启用原生防守线准入'));
  fireEvent.click(admission());
  expect(screen.queryByTestId('admission-guard-module')).toBeNull();
  expect(required()).toBeChecked();
  expect(exclusion()).toBeChecked();
  fireEvent.click(required());
  fireEvent.click(exclusion());
  expect(screen.getByText(/三个步骤均已跳过/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
  const [saved]=f.configure.mock.calls[0][0];
  expect(saved.id).not.toBe(original.id);
  expect(saved.preEntryThreeStage).toMatchObject({
    version:PRE_ENTRY_SIGNAL_ANCHOR_VERSION,
    steps:{required:false,admission:false,exclusion:false},
    requiredPaths:config.requiredPaths,hardVetoes:config.hardVetoes,
  });
  expect(library).toEqual(before);
  expect(f.state.study.planTemplates).toEqual(templates);
  library.settings={...library.settings!,updatedAt:2,plans:[JSON.parse(JSON.stringify(freezeQualityPlan(saved)))]};
  view.rerender(editor());
  expect(required()).not.toBeChecked();
  expect(admission()).not.toBeChecked();
  expect(exclusion()).not.toBeChecked();
  fireEvent.click(exclusion());
  expect(screen.getByLabelText('三阶硬性终止 持仓否决 1 阈值')).toHaveValue(7);
  expect(required()).not.toBeChecked();
  expect(admission()).not.toBeChecked();
});

it('saves and reopens the independent DBL-5 distance switch, fractional threshold and guard version',()=>{
 const f=setup(),before=structuredClone(f.plan);
 const checkbox='启用入选前否决 距 DBL-5-5mins 防守线过远',atr='距 DBL-5-5mins 防守线过远 ATR倍数',version='距 DBL-5-5mins 防守线过远 防守线版本';
 expect(within(screen.getByTestId('three-stage-second')).getByLabelText(checkbox)).not.toBeChecked();
 fireEvent.click(screen.getByLabelText(checkbox));
 fireEvent.change(screen.getByLabelText(atr),{target:{value:'0'}});
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 expect(screen.getByRole('alert')).toHaveTextContent('大于 0');
 expect(f.configure).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText(atr),{target:{value:'3.25'}});
 fireEvent.change(screen.getByLabelText(version),{target:{value:DBL5_RETEST_GUARD_VERSION}});
 fireEvent.click(screen.getByRole('button',{name:'保存三阶方案'}));
 const [drafts,hours]=f.configure.mock.calls[0];
 const saved=freezeQualityPlan(drafts[0]);
 expect(saved.preEntryThreeStage?.additionVetoes).toMatchObject([{kind:'guard-distance',atr:3.25,guardDistance:{guardVersion:DBL5_RETEST_GUARD_VERSION}}]);
 expect(saved.frozenVersions?.some(v=>v.key==='shared-guard-distance')).toBe(true);
 expect(f.plan).toEqual(before);
 cleanup();
 f.state.preEntry!.library.settings={updatedAt:2,plans:[saved],hours};
 render(<TooltipProvider><FishPreEntrySettings state={f.state} selectedCount={1} done={vi.fn()}/></TooltipProvider>);
 expect(screen.getByLabelText(checkbox)).toBeChecked();
 expect(screen.getByLabelText(atr)).toHaveValue(3.25);
 expect(screen.getByLabelText(version)).toHaveValue(DBL5_RETEST_GUARD_VERSION);
});

it('requires an explicit instant screening selection even when the manual workspace has a plan',async()=>{
  const {state}=singleFixture(),save=vi.fn().mockResolvedValue(undefined), done=vi.fn();
  render(<TooltipProvider><FishPreEntrySettings state={state} selectedCount={0} done={done} automatic={{save}}/></TooltipProvider>);
  const toggle=screen.getByLabelText('启用买前筛选');
  expect(toggle).not.toBeChecked();
  expect(screen.queryByLabelText('三阶方案名称')).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByLabelText('三阶方案名称')).toBeVisible();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button',{name:'保存筛选鱼条件'}));
  expect(save).toHaveBeenCalledWith([],48,false);
  await vi.waitFor(()=>expect(done).toHaveBeenCalledOnce());
});
