import {NewMirrorTrigger} from '../NewMirrorTrigger';
import {DBL5_MIRROR_MODE,EVENT_MIRROR_MODE} from '@/lib/fish/qualityMirror';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {USDT_LIST_SUPERSEDED} from '@/lib/fish/usdtIssueText';
import {FishInstantTrading} from '../FishInstantTrading';
import type {FishQualityState} from '@/hooks/useFishQuality';
import {newQualityStudy} from '@/lib/fish/quality';
import {emptyPreEntryLibrary} from '@/lib/fish/preEntryMonitor';
import {TooltipProvider} from '../ui/tooltip';
import {InstantPositionsContext} from '@/contexts/FishQualityContext';
import type {ComponentProps} from 'react';
import {makeQualitySellPlan} from '@/lib/fish/qualitySellPlans';
import {additionDraft, parseAdditionDraft} from '../FishQualityAdditionEditor';
import {QUALITY_ROUTER_RACE_VERSION} from '@/lib/fish/qualityPlanRouter';
import {parseHoldingVetoDraft} from '@/lib/fish/qualityFilters';
import {DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF} from '@/lib/deepDig/features';
import {crossFields} from '@/lib/fish/qualityDownCross';
import {freezeQualityPlan} from '@/lib/fish/qualityPlanVersions';
import {STATIC_DRAWDOWN_SELL_CHOICE} from '@/lib/fish/qualityStaticDrawdownSell';

afterEach(cleanup);
const setup = (overrides: Partial<FishQualityState>) => ({
  ready: false, study: newQualityStudy(), instantMonitor: {save: vi.fn(), pendingCloud:false},
  preEntry:{ready:false,library:emptyPreEntryLibrary()}, ...overrides,
} as FishQualityState);
const view = (state:FishQualityState) => <TooltipProvider><FishInstantTrading state={state}>{null}</FishInstantTrading></TooltipProvider>;
it('shows the opening calculation for the matching open simulated position', () => {
  const event = { at: Date.parse('2026-11-26T23:35:00+08:00'), round: 2, line: 0.03645,
    price: 0.03791, quantity: 307.567, detail: '首次急拉' };
  const state = setup({ cdaTracking: { alerts: new Map(),
    monitorResults: new Map([['sei', { openingAdditionPreview: event }]]) } as never });
  const instant = { positions: [{ recordId: 'sei', source: { symbol: 'SEIUSDT' } }] } as never;
  render(<InstantPositionsContext.Provider value={instant}>{view(state)}</InstantPositionsContext.Provider>);
  expect(screen.getByText(/SEIUSDT · 23:35:00 急拉线已确认/)).toHaveTextContent('第 2 轮开盘预判 · 首次急拉 · 开盘价 0.03791 · 预计加仓 307.567 张');
});

it('keeps the archive warning short while processing and reveals the exact reason on request', () => {
  const automatic = {paused:false,pending:1,screeningPending:true,directPending:true,setAutoPaused:vi.fn()};
  const instant = {positions:[],usdtLive:{archiveIssue:USDT_LIST_SUPERSEDED}} as never;
  render(<InstantPositionsContext.Provider value={instant}>
    {view(setup({automaticScreening:automatic as never}))}
  </InstantPositionsContext.Provider>);
  expect(screen.getByText('处理中')).toBeVisible();
  expect(screen.getByText('实盘战役待核验')).toBeVisible();
  expect(screen.queryByText(/止损清单已过时/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'查看消化吸收完整状态'}));
  expect(screen.getByText('实盘战役 · '+USDT_LIST_SUPERSEDED)).toBeVisible();
});

function openAfter() {
  fireEvent.click(screen.getByRole('button',{name:'消化吸收条件设置'}));
  expect(screen.queryByRole('button',{name:'买前设置'})).toBeNull();
  expect(screen.getByRole('button',{name:/实盘辅助/})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'烹小鲜'}));
}
it('shows screening while the archive is loading and identifies the specific prerequisite when blocked', () => {
  const automatic = {paused:false,pending:1,awaitingMail:0,screeningPending:true,storageIssue:false,setAutoPaused:vi.fn()};
  const page = render(view(setup({instantPreferenceStatus:'ready', automaticScreening:automatic})));
  expect(screen.getByText('筛选中')).toBeVisible();
  expect(screen.queryByText('等待筛选库')).toBeNull();
  page.rerender(view(setup({automaticScreening:{...automatic,waitingReason:'正在核对实盘连接与持仓'}})));
  expect(screen.getByText('实盘核验中')).toBeVisible();
  const details = screen.getByRole('button',{name:'查看消化吸收完整状态'});
  fireEvent.click(details);
  expect(screen.getByText('正在核对实盘连接与持仓')).toBeVisible();
  fireEvent.click(details);
  expect(screen.queryByText('筛选中')).toBeNull();
  page.rerender(view(setup({automaticScreening:{...automatic,paused:true}})));
  expect(screen.getByText('筛选已暂停')).toBeVisible();
});

it('opens the separate verified instant settings while research and screening are still loading', () => {
  render(view(setup({instantPreferenceStatus:'ready'})));
  openAfter();
  expect(screen.getByRole('combobox')).toBeEnabled();
  expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled();
});
it('edits position sizing inside after-buy settings and resets only simulated capital', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  render(view(setup({instantPreferenceStatus:'ready', instantPosition: {settings:{version:1,availableUsdt:1234,marginPct:5,leverage:8},save,issue:'',refresh:vi.fn()}})));
  openAfter();
  const toggle=screen.getByRole('button',{name:'通用仓位'});
  expect(toggle).toHaveAttribute('aria-expanded','false');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded','true');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded','false');
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'通用仓位'}));
  fireEvent.change(screen.getByLabelText('模拟可用资金（USDT）'),{target:{value:'2000'}});
  expect(screen.getByText(/模拟首仓保证金 100 USDT · 首仓名义仓位 800 USDT/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'重置模拟资金'}));
  fireEvent.click(screen.getByRole('button',{name:'保存仓位设置'}));
  expect(await screen.findByText('仓位设置已保存，下次入选时生效。')).toBeVisible();
  expect(save).toHaveBeenCalledWith({version:1,availableUsdt:800,marginPct:5,leverage:8});
});

it('烹小鲜独立确认持仓方案后即使捕捞设置报错也可编辑，仓位仍等完整核验', () => {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'current'));
  const instantMonitor = {restoreStatus:'ready',settings:{templateId:'verified',name:'当前方案',plan},save:vi.fn(),pendingCloud:false} as never;
  const state = setup({instantPreferenceStatus:'error',monitorPreferencesReady:true,instantMonitor,
    instantPosition:{settings:{version:1,availableUsdt:800,marginPct:5,leverage:8},save:vi.fn(),issue:'',refresh:vi.fn()}});
  const page = render(view(state));
  openAfter();
  expect(screen.getByLabelText('持仓监测模板')).toHaveValue('applied:verified');
  expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled();
  expect(screen.queryByRole('button',{name:'通用仓位'})).toBeNull();
  for(const name of ['全程通用','镜像前','镜像后未加仓前']) expect(screen.queryByRole('button',{name})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'盈利全平'}));
  page.rerender(view({...state,instantPreferenceStatus:'ready'}));
  expect(screen.getByRole('button',{name:'通用仓位'})).toBeEnabled();
  expect(screen.getByRole('button',{name:'盈利全平'})).toHaveAttribute('aria-pressed','true');
});

it('烹小鲜读取失败时展示同账号本机草稿，未编辑时核验后直接使用新方案', () => {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'cache'));
  const monitor = {restoreStatus:'ready' as const,settings:{templateId:'local',name:'本机方案',plan},save:vi.fn(),pendingCloud:false};
  const requestMonitorPreferences=vi.fn();
  const state = setup({instantPreferenceStatus:'error',instantMonitor:monitor as never,retryInstantPreferences:vi.fn(),requestMonitorPreferences});
  const page = render(view(state));
  openAfter();
  expect(requestMonitorPreferences).toHaveBeenCalledOnce();
  expect(screen.getByText(/本机草稿.*核对/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'减仓'}));
  const event=screen.getByLabelText('算法 / 指标事件');
  expect(event).toBeVisible();expect(event).toBeEnabled();
  expect(screen.queryByRole('radio',{name:'固定涨幅'})).toBeNull();
  expect(screen.queryByRole('radio',{name:'DBL-5 反推触发价'})).toBeNull();
  expect(event).toBeChecked();
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
  expect(screen.getByLabelText('持仓监测模板')).toBeDisabled();
  expect(screen.getByRole('button',{name:'保存设置'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'重试读取'})).toBeEnabled();
  expect(monitor.save).not.toHaveBeenCalled();
  page.rerender(view({...state,instantPreferenceStatus:'ready',instantMonitor:{...monitor,settings:{...monitor.settings,templateId:'cloud',name:'核验方案'}} as never}));
  expect(screen.getByLabelText('持仓监测模板')).toHaveValue('applied:cloud');
  fireEvent.click(screen.getByLabelText('算法 / 指标事件'));
  expect(screen.getByLabelText('算法 / 指标事件')).toBeChecked();
  expect(screen.queryByText('工作副本有未保存的修改')).toBeNull();
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
  expect(monitor.save).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled();
});

function cachedPlan(threshold:number) {
  const seller = makeQualitySellPlan(DIRECTIONAL_TWO_ADX_DEF.id+':avg_DIRECTIONAL_TWO_ADX_2','<',threshold,[DIRECTIONAL_TWO_ADX_DEF],undefined,'same-plan');
  Object.assign(seller.rule!,crossFields({mode:'point'},threshold));
  return freezeQualityPlan(seller);
}

function cachedMonitor(plan = cachedPlan(5), account='owner') {
  const settings = {templateId:'cached',name:'监测_20261221_B',plan};
  const monitor = {restoreStatus:'ready' as const,settings,save:vi.fn().mockResolvedValue(undefined),pendingCloud:false};
  const state = setup({account,instantPreferenceStatus:'error',instantMonitor:monitor as never,saveHoldingTemplate:vi.fn()});
  const page = render(view(state));
  openAfter();
  return {state,monitor,page};
}

it('烹小鲜读取失败和重试时可改事件镜像，核对同方案后仍需显式保存', async () => {
  const write = vi.spyOn(Storage.prototype,'setItem');
  const {state,monitor,page} = cachedMonitor();
  const source=JSON.stringify(monitor.settings);
  const field=(name:string)=>screen.getByLabelText(name);
  const click=(name:string)=>fireEvent.click(field(name));
  const change=(name:string,value:string)=>fireEvent.change(field(name),{target:{value}});
  click('启用镜像平衡减仓策略');
  expect(field('算法 / 指标事件')).toBeChecked();
  fireEvent.click(screen.getByText('DBL-5 防守线断裂'));
  change('镜像定量参考线','dbl5');
  fireEvent.click(screen.getByText('＋ 添加镜像指标'));
  change('镜像读数 1',DIRECTIONAL_TWO_ADX_DEF.id+':avg_DIRECTIONAL_TWO_ADX_2');
  change('镜像门槛 1','8');
  click('镜像指标 1 周期参数');
  change('镜像指标 1 平滑根数','7');
  expect(screen.getByText('工作副本有未保存的修改')).toBeVisible();
  expect(field('新模拟仓使用离线恢复 v3')).toBeDisabled();
  expect(screen.queryByText('另存为模板')).toBeNull();
  fireEvent.click(screen.getByText('保存设置'));
  page.rerender(view({...state,instantPreferenceStatus:'loading',instantMonitor:{...monitor,settings:undefined} as never}));
  expect(field('镜像指标 1 平滑根数')).toHaveValue(7);
  expect(screen.getByText('保存设置')).toBeDisabled();
  fireEvent.click(screen.getByText('加仓',{selector:'button'}));fireEvent.click(screen.getByText('安检通道'));
  expect(screen.queryByText('背景调查')).toBeNull();
  fireEvent.click(screen.getByText('亏损全平',{selector:'button'}));
  expect(write).not.toHaveBeenCalled();
  write.mockRestore();
  const {plan,name,templateId}=structuredClone(monitor.settings);
  page.rerender(view({...state,monitorPreferencesReady:true,instantMonitor:{...monitor,settings:{plan,name,templateId}} as never}));
  expect(field('启用镜像平衡减仓策略')).toBeChecked();
  expect(field('镜像指标 1 平滑根数')).toHaveValue(7);
  expect(field('卖出算法 1 终点')).toHaveValue(5);
  expect(monitor.save).not.toHaveBeenCalled();
  expect(state.saveHoldingTemplate).not.toHaveBeenCalled();
  expect(screen.getByText('保存设置')).toBeEnabled();
  fireEvent.click(screen.getByText('保存设置'));
  await waitFor(()=>expect(monitor.save).toHaveBeenCalledOnce());
  expect(monitor.save.mock.calls[0][0].plan.mirrorTakeProfit).toMatchObject({enabled:true,event:{stop:'dbl5',indicators:[{rule:{threshold:8}}]}});
  expect(JSON.stringify(monitor.settings)).toBe(source);
},30000);

it('同名同编号但账号条件不同保留草稿并拦截保存，显式放弃后才切换', () => {
  const {state,monitor,page}=cachedMonitor();
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  const settings=structuredClone(monitor.settings);
  settings.plan=cachedPlan(6);
  page.rerender(view({...state,instantPreferenceStatus:'ready',instantMonitor:{...monitor,settings} as never}));
  expect(screen.getByText(/账号设置与.*不一致/)).toBeVisible();
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeChecked();
  expect(screen.getByLabelText('卖出算法 1 终点')).toHaveValue(5);
  expect(screen.getByLabelText('持仓监测模板')).toBeDisabled();
  expect(screen.getByText('保存设置')).toBeDisabled();
  expect(screen.queryByText('另存为模板')).toBeNull();
  fireEvent.click(screen.getByText('放弃草稿并载入账号设置'));
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
  expect(screen.getByLabelText('卖出算法 1 终点')).toHaveValue(6);
  expect(screen.getByText('保存设置')).toBeEnabled();
  expect(monitor.save).not.toHaveBeenCalled();
  expect(state.saveHoldingTemplate).not.toHaveBeenCalled();
},30000);

it('账号整批设置先就绪也须等持仓备份恢复，期间仅可编辑草稿', () => {
  const {state,monitor,page} = cachedMonitor();
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  for (const restoreStatus of ['loading','error'] as const) {
    page.rerender(view({...state,instantPreferenceStatus:'ready',instantMonitor:{...monitor,restoreStatus} as never}));
    expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeChecked();
    expect(screen.getByText('保存设置')).toBeDisabled();
    expect(screen.getByText(restoreStatus==='error' ? /本机持仓备份读取失败.*自动重试/ : /正在核对本机持仓备份/)).toBeVisible();
  }
  page.rerender(view({...state,instantPreferenceStatus:'ready'}));
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeChecked();
  expect(screen.getByText('保存设置')).toBeEnabled();
  expect(monitor.save).not.toHaveBeenCalled();
});

it('切换账号时不复用原账号未保存的镜像草稿', () => {
  const {state,monitor,page} = cachedMonitor();
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeChecked();
  page.rerender(view({...state,account:'other',instantPreferenceStatus:'ready'}));
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
  expect(monitor.save).not.toHaveBeenCalled();
});

it('冻结内容不匹配的本机方案保留只读保护', () => {
  const plan=cachedPlan(5);
  plan.rule!.threshold=6;
  const monitor={settings:{templateId:'invalid',name:'需核对',plan},save:vi.fn()};
  render(view(setup({instantPreferenceStatus:'error',instantMonitor:monitor as never})));
  openAfter();
  expect(screen.getByText('本机副本 · 只读')).toBeVisible();
  expect(screen.getByText('模板缺少可核验的原执行版本')).toBeVisible();
  expect(screen.queryByLabelText('启用镜像平衡减仓策略')).toBeNull();
  expect(screen.getByText('保存设置')).toBeDisabled();
});

function editMirrorScreenshot() {
  const set=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fireEvent.click(screen.getByLabelText('算法 / 指标事件'));
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  for(const [n,def,metric] of [[1,DIRECTIONAL_TWO_ADX_DEF,'DIRECTIONAL_TWO_ADX'],[2,TWO_ADX_RETURN_DEF,'TWO_ADX_RETURN']] as const) {
    fireEvent.click(screen.getByText('＋ 添加镜像指标'));
    set('镜像指标 '+n,def.id);
    set('镜像读数 '+n,def.id+':'+metric);
    set('镜像门槛 '+n,'0');
  }
  set('卖出算法 1 终点','7');
}
const clearLocalDrafts=()=>Object.keys(localStorage).filter(k=>k.startsWith('veil:instant-draft:')).forEach(k=>localStorage.removeItem(k));
afterEach(()=>{vi.restoreAllMocks();clearLocalDrafts();});

it('烹小鲜本机保存完整事件条件，不写正式设置，重开显式恢复，同账号同原方案核验后可手动应用', async () => {
  const plan=freezeQualityPlan({...cachedPlan(5),holdingVetoes:parseHoldingVetoDraft([{choice:'static-drawdown',direction:'>=',threshold:'8',enabled:true}])});
  const source=JSON.stringify(plan);
  const {state,monitor,page}=cachedMonitor(plan);
  editMirrorScreenshot();
  const before=new Set(Object.keys(localStorage));
  fireEvent.click(screen.getByText('保存本机草稿'));
  expect(screen.getByText(/本机草稿已保存.*未应用/)).toBeVisible();
  expect(Object.keys(localStorage).filter(k=>!before.has(k))).toEqual([expect.stringMatching(/^veil:instant-draft:/)]);
  expect(monitor.save).not.toHaveBeenCalled();
  expect(state.saveHoldingTemplate).not.toHaveBeenCalled();
  page.unmount();
  const other=cachedMonitor(plan,'other');
  expect(screen.queryByText('恢复本机草稿')).toBeNull();
  other.page.unmount();
  const changed=cachedMonitor(cachedPlan(6));
  expect(screen.queryByText('恢复本机草稿')).toBeNull();
  changed.page.unmount();
  const again=render(view(state));
  openAfter();
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).not.toBeChecked();
  fireEvent.click(screen.getByText('恢复本机草稿'));
  expect(screen.getByLabelText('卖出算法 1 终点')).toHaveValue(7);
  expect(screen.getByLabelText('镜像指标 2')).toHaveValue(TWO_ADX_RETURN_DEF.id);
  expect(screen.getByLabelText('镜像门槛 2')).toHaveValue(0);
  expect(screen.getByText('保存设置')).toBeDisabled();
  again.rerender(view({...state,instantPreferenceStatus:'ready'}));
  expect(monitor.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('保存设置'));
  await waitFor(()=>expect(monitor.save).toHaveBeenCalledOnce());
  expect(monitor.save.mock.calls[0][0].plan).toMatchObject({rule:{threshold:7},mirrorTakeProfit:{enabled:true,event:{breakGuard:true,stop:'static',match:'any',
    indicators:['DIRECTIONAL_TWO_ADX','TWO_ADX_RETURN'].map(metric=>({rule:{metric,direction:'<',threshold:0}}))}}});
  expect(JSON.stringify(plan)).toBe(source);
  await waitFor(()=>expect(Object.keys(localStorage).filter(k=>k.startsWith('veil:instant-draft:'))).toHaveLength(0));
},30000);

it('本机草稿可保留缺参考线的原始表单，不默认添加止损，不跳过正式校验', () => {
  const {state,monitor,page}=cachedMonitor();
  editMirrorScreenshot();
  fireEvent.click(screen.getByText('保存本机草稿'));
  expect(screen.getByText(/本机草稿已保存.*未应用/)).toBeVisible();
  expect(screen.getByText(/事件镜像须启用镜像后有效的自由静态最大回撤/)).toBeVisible();
  expect(screen.getByLabelText('镜像定量参考线')).toHaveValue('static');
  page.unmount();
  render(view({...state,instantPreferenceStatus:'ready'}));
  openAfter();
  fireEvent.click(screen.getByText('恢复本机草稿'));
  fireEvent.click(screen.getByText('保存设置'));
  expect(screen.getByText(/事件镜像须启用镜像后有效的自由静态最大回撤/)).toBeVisible();
  expect(screen.getByLabelText('镜像门槛 1')).toHaveValue(0);
  expect(monitor.save).not.toHaveBeenCalled();
},30000);

it('本机草稿写入失败需提示并保留编辑，不能显示成功', () => {
  const {monitor}=cachedMonitor();
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('full');});
  fireEvent.click(screen.getByText('保存本机草稿'));
  expect(screen.getByText(/本机草稿保存失败/)).toBeVisible();
  expect(screen.queryByText(/本机草稿已保存/)).toBeNull();
  expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeChecked();
  expect(monitor.save).not.toHaveBeenCalled();
});

it('本机草稿分开恢复两条条件分支各自的未完成编辑', () => {
  const addition=parseAdditionDraft(additionDraft({enabled:true,source:'detector',stricterPct:10,quantityMode:'calculator',maxRounds:2}),[]);
  const p=freezeQualityPlan({...cachedPlan(5),addition});
  const plan=freezeQualityPlan({...p,router:{version:QUALITY_ROUTER_RACE_VERSION,afterAdditions:0,threshold:0.7,structure:p,attack:p}});
  const {state,monitor,page}=cachedMonitor(plan);
  const branch=(name:string)=>within(screen.getByTestId('router-branch-'+name));
  fireEvent.click(branch('structure').getByLabelText('启用镜像平衡减仓策略'));
  fireEvent.click(screen.getByRole('tab',{name:'进攻分支'}));
  fireEvent.click(branch('attack').getByLabelText('算法 / 指标事件'));
  fireEvent.click(branch('attack').getByLabelText('启用镜像平衡减仓策略'));
  fireEvent.click(branch('attack').getByText('＋ 添加镜像指标'));
  fireEvent.click(screen.getByText('保存本机草稿'));
  page.unmount();
  render(view(state));openAfter();
  fireEvent.click(screen.getByText('恢复本机草稿'));
  expect(branch('structure').getByLabelText('启用镜像平衡减仓策略')).toBeChecked();
  expect(branch('structure').getByLabelText('算法 / 指标事件')).toBeChecked();
  expect(branch('structure').queryByLabelText('镜像门槛 1')).toBeNull();
  fireEvent.click(screen.getByRole('tab',{name:'进攻分支'}));
  expect(branch('attack').getByLabelText('算法 / 指标事件')).toBeChecked();
  expect(branch('attack').getByLabelText('镜像门槛 1')).toHaveValue(null);
  expect(monitor.save).not.toHaveBeenCalled();
},30000);

it('拒绝覆盖其他窗口较新的草稿，即使存储写入未抛错也需读回确认', () => {
  const {monitor}=cachedMonitor();
  fireEvent.click(screen.getByLabelText('启用镜像平衡减仓策略'));
  const silent=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{});
  fireEvent.click(screen.getByText('保存本机草稿'));
  expect(screen.getByText(/本机草稿保存失败/)).toBeVisible();
  silent.mockRestore();
  fireEvent.click(screen.getByText('保存本机草稿'));
  const key=Object.keys(localStorage).find(k=>k.startsWith('veil:instant-draft:'))!;
  localStorage.setItem(key,'另一个窗口');
  fireEvent.click(screen.getByText('保存本机草稿'));
  expect(screen.getByText(/本机草稿保存失败/)).toBeVisible();
  expect(localStorage.getItem(key)).toBe('另一个窗口');
  expect(monitor.save).not.toHaveBeenCalled();
});

it('exposes a retry without an editable default when instant settings could not be read', () => {
  const retry=vi.fn();
  render(view(setup({instantPreferenceStatus:'error',retryInstantPreferences:retry})));
  openAfter();
  expect(screen.getByRole('alert')).toHaveTextContent('消化吸收设置读取失败');
  expect(screen.queryByRole('button',{name:'保存设置'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'重试读取'}));
  expect(retry).toHaveBeenCalledOnce();
});

it('shows the settled balance without issuing a new account request when opening position settings', () => {
  const readDeskQuote=vi.fn(),save=vi.fn().mockResolvedValue(undefined);
  const live={positions:[],monitorResults:new Map(),mirrorFills:new Map(),manualPositions:new Map(),
    usdtFollow:{connected:true,owner:'cached',orderDesk:1,readDeskQuote},
    balanceCalibration:{ready:true,refreshing:false,availableUsdt:1200,balanceObservedAt:Date.UTC(2026,10,22,10),campaigns:vi.fn(),refresh:vi.fn()}} as unknown as NonNullable<ComponentProps<typeof InstantPositionsContext.Provider>['value']>;
  render(<InstantPositionsContext.Provider value={live}>{view(setup({instantPreferenceStatus:'ready',instantPosition:{settings:{version:1,availableUsdt:800,marginPct:5,leverage:8},save,issue:'',refresh:vi.fn()}}))}</InstantPositionsContext.Provider>);
  openAfter();fireEvent.click(screen.getByRole('button',{name:'通用仓位'}));
  expect(screen.getByText(/币安已校准可用资金\s+1200 USDT/)).toBeVisible();
  expect(screen.getByText('预计首仓保证金 60 USDT · 首仓名义仓位 480 USDT')).toBeVisible();
  expect(screen.getByLabelText('模拟可用资金（USDT）')).toHaveValue(800);
  expect(readDeskQuote).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('closes after a confirmed save while background synchronization is still pending', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const instantMonitor = {restoreStatus:'ready', settings:undefined, save, pendingCloud:true} as const;
  render(view(setup({instantPreferenceStatus:'ready', instantMonitor})));
  openAfter();
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(save).toHaveBeenCalledOnce();
  expect(screen.getByText('烹小鲜 · 云端同步中')).toBeVisible();
});

it('keeps the dialog and restores the save button when persistence fails', async () => {
  const save = vi.fn().mockRejectedValue(new Error('本机和云端暂未确认保存，请保留页面并重试。'));
  const instantMonitor = {restoreStatus:'ready', settings:undefined, save, pendingCloud:false} as const;
  render(view(setup({instantPreferenceStatus:'ready', instantMonitor})));
  openAfter();
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('本机和云端暂未确认保存');
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled();
});

it.each([true, false])('巡检明细只在消化吸收说明中显示（执行器托管 %s）', async native => {
  const reason = '拒绝开仓：ADX 12 根 <= 25（已收盘读数 18.175264735556265）';
  const instant = {
    positions: [],
    usdtFollow: {connected:true, statuses:[], handoff:{authorized:true},
      simulatedExitAudit: native ? {issue:reason} : undefined},
    usdtLive: {simulatedAudit: native ? undefined : reason, exitAudit:'到期，等待交易空闲'},
  };
  render(<InstantPositionsContext.Provider value={instant as never}>{view(setup({}))}</InstantPositionsContext.Provider>);
  expect(screen.queryByText(/已收盘读数/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'消化吸收说明'}));
  expect(await screen.findByText(/已收盘读数/)).toBeVisible();
  expect(screen.getByText(/实盘巡检 · 到期/)).toBeVisible();
  fireEvent.keyDown(document.activeElement!, {key:'Escape', code:'Escape'});
  fireEvent.click(screen.getByRole('button',{name:'消化吸收条件设置'}));
  fireEvent.click(screen.getByRole('button',{name:/币安 U 本位/}));
  expect(screen.queryByText(/到期，等待交易空闲/)).toBeNull();
  expect(screen.getByRole('button',{name:'最近未触发实盘'})).toBeVisible();
});

it('从实盘面板右上角打开未触发表，面板打开时也更新', () => {
  const state = setup({});
  const renderPanel = (rows: {id:string;symbol:string;issue:string;solution:string}[]) =>
    <InstantPositionsContext.Provider value={{positions:[], usdtFollow:{connected:true,statuses:[],missedEntries:rows}} as never}>
      {view(state)}
    </InstantPositionsContext.Provider>;
  const page = render(renderPanel([]));
  fireEvent.click(screen.getByRole('button',{name:'消化吸收条件设置'}));
  fireEvent.click(screen.getByRole('button',{name:/币安 U 本位/}));
  fireEvent.click(screen.getByRole('button',{name:'最近未触发实盘'}));
  expect(screen.getByRole('table',{name:'最近未触发实盘的标的'})).toBeVisible();
  expect(screen.getByText('暂无已确认的未触发记录')).toBeVisible();
  page.rerender(renderPanel([{id:'a',symbol:'ABCUSDT',issue:'首仓信号过期',solution:'核对筛选确认时间'}]));
  expect(screen.getByText('ABCUSDT')).toBeVisible();
  expect(screen.getByText('核对筛选确认时间')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'返回币安实盘设置'}));
  expect(screen.getByRole('button',{name:'最近未触发实盘'})).toBeVisible();
});

it('研究区未载完时，消化吸收的持仓监测条件仍可编辑保存，且不显示执行端版本黄色提示', () => {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'saved-plan'));
  const instantMonitor = {restoreStatus:'ready', settings:{templateId:'t1', name:'监测', plan}, save:vi.fn(), pendingCloud:false} as never;
  render(view(setup({ready:false, instantPreferenceStatus:'ready', instantMonitor})));
  openAfter();
  expect(screen.queryByText(/须本机执行端更新/)).toBeNull();
  expect(screen.getByRole('group',{name:'消防操作'})).toBeVisible();
  expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled();
}, 30000);

it('keeps background checkpoint recovery quiet while retaining current storage alerts', () => {
  const automatic={paused:false,pending:1,awaitingMail:0,backgroundRecoveryOnly:true,screeningPending:true,storageIssue:false,setAutoPaused:vi.fn()};
  const state=setup({automaticScreening:automatic,preEntry:{automaticError:'旧任务异常',library:emptyPreEntryLibrary()} as never});
  const page=render(view(state));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('筛选中')).toBeNull();
  page.rerender(view({...state,automaticScreening:{...automatic,storageIssue:true}}));
  expect(screen.getByRole('alert')).toHaveTextContent('本机队列暂未保存');
  page.rerender(view({...state,preEntry:undefined,automaticScreening:{...automatic,backgroundRecoveryOnly:false,attemptIssue:'AAA · 执行筛选中断，正在自动重试'}}));
  expect(screen.getByText(/AAA · 执行筛选中断/)).toHaveAttribute('role','status');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps pairing collapsed during an automatic reconnect and available for a new pairing', () => {
  const state = setup({});
  const panel = (paired: boolean) =>
    <InstantPositionsContext.Provider value={{positions:[], usdtFollow:{
      connected:false, paired, issue:paired ? '本机连接中断' : '', statuses:[], missedEntries:[],
    }} as never}>{view(state)}</InstantPositionsContext.Provider>;
  const page = render(panel(true));
  fireEvent.click(screen.getByRole('button',{name:'消化吸收条件设置'}));
  fireEvent.click(screen.getByRole('button',{name:/币安 U 本位/}));
  expect(screen.getAllByText('本机连接中断').some(node => node.closest('p[role=status]'))).toBe(true);
  expect(screen.getByText('本机配对').closest('details')).not.toHaveAttribute('open');
  page.rerender(panel(false));
  expect(screen.getByText('本机配对').closest('details')).toHaveAttribute('open');
});

it.each([undefined,DBL5_MIRROR_MODE] as const)('烹小鲜保留启用中的旧镜像规则 %s，显式选择才切换',mode=>{
  const setDraft=vi.fn();
  const draft={enabled:true,mode,gainPct:'6',sellPct:'40'};
  render(<NewMirrorTrigger profitOnly draft={draft} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/>);
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  const event=screen.getByRole('radio',{name:'算法 / 指标事件'});
  expect(event).not.toBeChecked();
  expect(screen.getByText(/沿用旧版/)).toBeVisible();
  expect(setDraft).not.toHaveBeenCalled();
  fireEvent.click(event);
  expect(setDraft).toHaveBeenCalledWith(expect.objectContaining({enabled:true,mode:EVENT_MIRROR_MODE}));
});

it('reads and disables same-symbol cooldown without editing the plan', async () => {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',3,[],undefined,'saved-plan'));
  const save=vi.fn().mockResolvedValue(undefined);
  const instantMonitor = {restoreStatus:'ready',settings:{templateId:'t1',name:'监测',plan,paperExecution:'paper-recovery-v3',paperLossCooldown:'same-symbol-net-loss-24h-v1'},save,pendingCloud:false} as never;
  render(view(setup({instantPreferenceStatus:'ready',instantMonitor})));
  openAfter();
  const field=screen.getByLabelText('同币亏损冷却 24 小时');
  expect(field).toBeChecked();
  fireEvent.click(field);
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(expect.anything(),'paper-recovery-v3',false));
});
