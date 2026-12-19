import { closeCaptureDialog, startCapture } from './captureDialog';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FishPanel } from '@/components/FishPanel';
import { CBI2_DEF } from '@/lib/deepDig/features';
import { saveFishPreference } from '@/lib/fish/preferences';
import { readFishDownwardWick } from '@/lib/fish/downwardWick';
import { initialFishProgress } from '@/lib/fishScanner';
import { buildFishScanSettings } from '@/lib/fish/scanPlan';
import { readCaptureTurnoverSettings } from '@/lib/fish/turnoverSettings';
import { readFishCards } from '@/lib/fish/cards';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { FISH_CAPTURE_EXCLUSIONS_KEY } from '@/lib/fish/accountSettings';
import { a45FullCaptureFlow, a45X3CaptureFlow, a45CaptureFlow } from '@/lib/fish/captureFlowSettings';
import { readCaptureExclusions } from '@/lib/fish/captureExclusions';

it('persists only submitted capture exclusions and restores the frozen threshold and comparison', async () => {
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const view = render(<FishPanel {...props}/>);
  const openExclusions = async () => {
    const settings = await openSettings();
    const summary = settings.getByText('算法条件', {selector:'summary'});
    expect(summary).toHaveTextContent('已启用');
    fireEvent.click(summary);
    return settings.findByLabelText('添加算法否决');
  };
  view.rerender(<FishPanel {...props} progress={initialFishProgress()}/>);
  const add = await openExclusions();
  expect(add).toBeEnabled();
  const option = Array.from((add as HTMLSelectElement).options).find(o => o.value.startsWith('adx-v1:'));
  expect(option).toBeDefined();
  fireEvent.change(add, {target:{value:option!.value}});
  fireEvent.change(screen.getByLabelText('算法否决 1 阈值'), {target:{value:'30'}});
  fireEvent.change(screen.getByLabelText('算法否决 1 比较方式'), {target:{value:'<='}});
  expect(readCaptureExclusions()).toEqual([]);
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(() => expect(readCaptureExclusions()[0]?.indicator?.direction).toBe('<='));
  const saved = readCaptureExclusions();
  expect(saved[0]?.indicator?.snapshot.featureId).toBe('adx-v1');
  const automatic=buildFishScanSettings({cards:readFishCards(),defs:[CBI2_DEF],
    combination:'and',selection:props.selection,time:''});
  expect(automatic.settings).toBeDefined();
  expect(automatic.settings?.exclusions).toBeUndefined();
  view.rerender(<FishPanel {...props}/>);
  startCapture();
  await waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls.at(-1)?.[0]?.exclusions).toBeUndefined();
  view.unmount();
  render(<FishPanel {...props}/>);
  await openExclusions();
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue(30);
  expect(screen.getByLabelText('算法否决 1 比较方式')).toHaveValue('<=');
});

vi.mock('@/hooks/useFishFeatures',()=>({useFishFeatures:()=>[CBI2_DEF]}));
const start=vi.fn();
const props={signals:[],progress:null,inputs:{time:'',threshold:'.3'},onInputsChange:()=>{},selection:{exchanges:['binance' as const],includeDuplicates:false},onSelectionChange:()=>{},onStart:start,onCancel:()=>{},onJump:()=>{},onDelete:()=>{},onRate:()=>{},jumpingSignalId:null,tradedDayIndex:new Set<string>(),campaignDayIndex:new Set<string>()};

beforeEach(()=>{
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  saveFishPreference('cbi2',{statistic:'结果',direction:'>',threshold:'.3',constraints:[]});
});

async function openSettings(razor = true) {
  closeCaptureDialog();
  const capture = screen.getByRole('button', { name: '捕捞' });
  if (capture.getAttribute('aria-expanded') === 'false') fireEvent.click(capture);
  const toggle = screen.getByRole('button', { name: '递进捕捞条件设置' });
  fireEvent.click(toggle);
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
  const settings = within(await screen.findByRole('region', { name: '递进捕捞设置' }));
  if (razor) fireEvent.click(settings.getByRole('button', { name: '奥卡姆剃刀' }));
  if (razor) fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
  return settings;
}

it('三个入口共用消化吸收的设置卡片，底部可独立另存模板和保存设置',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'capture-card'}}));
 render(<FishPanel {...props}/>);
 for(const name of ['趋势指南针','趋势证据+','奥卡姆剃刀','其他']){
   fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
   fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name}));
   const dialog=screen.getByRole('dialog',{name:'递进捕捞 · '+name});
   expect(dialog).toHaveClass('fish-condition-dialog');
   const card=within(dialog);
   expect(card.getByRole('button',{name})).toHaveAttribute('aria-pressed','true');
   fireEvent.click(card.getByRole('button',{name:'另存为模板'}));
   expect(card.getByRole('textbox',{name:'模板名称'})).toBeVisible();
   fireEvent.click(card.getByRole('button',{name:'取消'}));
   expect(card.getByRole('button',{name:'保存设置'})).toBeEnabled();
   fireEvent.click(card.getByRole('button',{name:'关闭'}));
 }
});

it('递进捕捞设置菜单单独控制本机捕捞，重开和切换通道保留状态', async () => {
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:'capture-device'}}));
  const view = render(<FishPanel {...props}/>);
  const menu=()=>{
    fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
    return within(screen.getByRole('dialog',{name:'递进捕捞设置'}));
  };
  const device=()=>menu().getByRole('switch',{name:'启用本机捕捞'});
  const toggle=device();
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'奥卡姆剃刀'}));
  const settings=within(screen.getByRole('region',{name:'递进捕捞设置'}));
  expect(settings.queryByText('启用本机捕捞')).toBeNull();
  expect(settings.getByRole('button',{name:'奥卡姆剃刀'})).toHaveAttribute('aria-pressed','true');
  closeCaptureDialog(); expect(screen.getByRole('button',{name:'开始捕捞'})).toBeDisabled();
  expect(screen.queryByRole('region',{name:'递进捕捞设置'})).toBeNull();
  view.unmount();
  render(<FishPanel {...props}/>);
  expect(device()).not.toBeChecked();
  expect(localStorage.getItem('veil.device-role.v1:capture-device:trade')).toBeNull();
});

it('捕捞设置默认显示趋势指南针，通道切换保留草稿，其他作为第四个入口', async () => {
  render(<FishPanel {...props}/>);
  const settings = await openSettings(false);
  const compass = settings.getByRole('button', {name:'趋势指南针', pressed:true});
  const razor = settings.getByRole('button', {name:'奥卡姆剃刀', pressed:false});
  const algorithms = settings.getByTestId('fish-algorithms');
  const filters = ['算法条件', '币种黑名单', '成交额门槛', '向下插针', '首仓过滤', '分路剃刀'].map(title => settings.getByText(title, {selector:'summary'}));
  const other = settings.getByText('全局过滤', {selector:'summary'});
  expect(compass).toHaveAttribute('title', '领航员');
  expect(razor).toHaveAttribute('title', '安检员');
  expect(algorithms).toBeVisible();
  for (const filter of filters) expect(filter).not.toBeVisible();
  expect(other.closest('details')).not.toHaveAttribute('open');
  expect(settings.getByText('来源市场')).not.toBeVisible();
  fireEvent.click(razor);
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
  expect(algorithms).not.toBeVisible();
  const group = settings.getByRole('region', {name:'指标排除'});
  expect(group.querySelectorAll(':scope > details')).toHaveLength(1);
  for (const filter of filters) {
    expect(filter).toBeVisible();
    expect(filter===filters[5]?group:other.closest('details')).toContainElement(filter);
  }
  fireEvent.click(filters[3]);
  fireEvent.change(settings.getByLabelText('回看时长'), {target:{value:'17'}});
  expect(settings.getByText('来源市场')).not.toBeVisible();
  fireEvent.click(settings.getByRole('button',{name:'其他'}));
  expect(settings.getByText('来源市场')).toBeVisible();
  fireEvent.click(compass);
  expect(settings.getByText('来源市场')).not.toBeVisible();
  expect(settings.getByLabelText('回看时长')).not.toBeVisible();
  expect(readFishDownwardWick().hours).toBe(48);
  fireEvent.click(razor);
  expect(settings.getByLabelText('回看时长')).toBeVisible();
  expect(settings.getByLabelText('回看时长')).toHaveValue(17);
  fireEvent.click(filters[1]);
  fireEvent.change(settings.getByLabelText('黑名单币种'), {target:{value:'STARUSDT'}});
  closeCaptureDialog();
  const reopened = await openSettings();
  fireEvent.click(reopened.getByText('币种黑名单',{selector:'summary'}));
  expect(reopened.getByLabelText('黑名单币种')).toHaveValue('STARUSDT');
  expect(reopened.getByLabelText('回看时长')).toHaveValue(17);
  expect(start).not.toHaveBeenCalled();
});

it('奥卡姆剃刀直接展示三项买前检查，方案 A 保存和重载后仍只走原首仓规则', async () => {
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY, '[]');
  const view = render(<FishPanel {...props}/>);
  const settings = await openSettings(false);
  expect(settings.queryByRole('table', {name:'买前检查'})).toBeNull();
  fireEvent.click(settings.getByRole('button', {name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
  const razor = within(settings.getByRole('region', {name:'全局过滤设置'}));
  const table = razor.getByRole('table', {name:'买前检查'});
  const rows = within(table).getAllByRole('row');
  expect(rows.map(row => row.textContent)).toEqual([
    '短窗 CBA6 根偏弱已关闭', '联合 CBA12 根偏弱，且（6 根或 18 根偏弱）已关闭', 'CTBA5 分钟原始值 ≤ avg₂已关闭',
  ]);
  fireEvent.click(razor.getByText(/买前检查设置/));
  fireEvent.click(razor.getByLabelText('CBA 衰减否决'));
  expect(rows[0]).toHaveTextContent('已关闭');
  expect(rows[1]).toHaveTextContent('已启用');
  fireEvent.change(razor.getByLabelText('CBA 衰减方案'), {target:{value:'h6'}});
  expect(rows[0]).toHaveTextContent('已启用');
  expect(rows[1]).toHaveTextContent('已关闭');
  expect(rows[2]).toHaveTextContent('已关闭');
  fireEvent.click(razor.getByLabelText('方案 A · 45 分钟补充首仓'));
  expect(within(table).getAllByText('已启用')).toHaveLength(3);
  expect(razor.getByText(/其他不同候选币 ≥ 3 个/)).toBeVisible();
  expect(razor.getByText(/买前检查设置/)).toHaveTextContent('未保存');
  fireEvent.click(settings.getByRole('button', {name:'趋势指南针'}));
  expect(table).not.toBeVisible();
  fireEvent.click(settings.getByRole('button', {name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
  const save = settings.getByRole('button', {name:'保存设置'});
  fireEvent.click(save);
  await waitFor(() => expect(save).toBeEnabled());
  view.unmount();
  render(<FishPanel {...props}/>);
  const restored = await openSettings();
  expect(within(restored.getByRole('table', {name:'买前检查'})).getAllByText('已启用')).toHaveLength(3);
  expect(restored.getByLabelText('方案 A · 45 分钟补充首仓')).toBeChecked();
  expect(readCaptureExclusions()).toEqual([]);
  startCapture();
  await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  expect(start.mock.calls[0][0].flow).toEqual(a45CaptureFlow);
  expect(start.mock.calls[0][0].exclusions).toBeUndefined();
});

it('首仓过滤三项默认关，保存时独立记住方案和阈值，恢复后手动捕捞使用同一份设置',async()=>{
  const view=render(<FishPanel {...props}/>);
  let settings=await openSettings();
  fireEvent.click(settings.getByText('首仓过滤',{selector:'summary'}));
  for(const name of ['CBA 衰减否决','CTBA 偏弱否决','市场拥挤度否决']) expect(settings.getByLabelText(name)).not.toBeChecked();
  expect(settings.getByLabelText('CBA 衰减方案')).toHaveValue('protect');
  fireEvent.click(settings.getByLabelText('CBA 衰减否决'));
  fireEvent.change(settings.getByLabelText('CBA 衰减方案'),{target:{value:'h6'}});
  fireEvent.click(settings.getByLabelText('市场拥挤度否决'));
  fireEvent.change(settings.getByLabelText('统计窗口（分钟）'),{target:{value:'45'}});
  fireEvent.change(settings.getByLabelText('其他候选币种数 ≥'),{target:{value:'6'}});
  const save=settings.getByRole('button',{name:'保存设置'});
  fireEvent.click(save);
  await waitFor(()=>expect(save).toBeEnabled());
  view.unmount();
  render(<FishPanel {...props}/>);
  settings=await openSettings();
  expect(settings.getByLabelText('CBA 衰减方案')).toHaveValue('h6');
  expect(settings.getByLabelText('统计窗口（分钟）')).toHaveValue(45);
  expect(settings.getByLabelText('CTBA 偏弱否决')).not.toBeChecked();
  startCapture();
  await waitFor(()=>expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].flow).toMatchObject({mode:'h6',minutes:45,coins:6,crowd:true,ctba:false,cba:true});
});

it('saves only submitted settings and gives manual and automatic scans the same custom rule', async () => {
  const view = render(<FishPanel {...props}/>);
  let settings = await openSettings();
  expect(settings.getByLabelText('过滤向下大插针')).toBeChecked();
  expect(settings.getByLabelText('回看时长')).toHaveValue(48);
  expect(settings.getByLabelText('插针幅度（ATR 倍数）')).toHaveValue(3);
  for (const [hours, min] of [[1, 1_000_000], [12, 8_000_000], [24, 10_000_000]]) {
    expect(settings.getByLabelText(`${hours} 小时成交额（USDT）`)).toHaveValue(min);
  }
  fireEvent.change(settings.getByLabelText('回看时长'), { target: { value: '1' } });
  fireEvent.change(settings.getByLabelText('插针幅度（ATR 倍数）'), { target: { value: '4.2' } });
  expect(readFishDownwardWick()).toEqual({ enabled:true, hours:48, atrMultiple:3 });
  fireEvent.click(settings.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(settings.getByRole('button', { name: '保存设置' })).toBeEnabled());
  const expected = { enabled:true, hours:1, atrMultiple:4.2 };
  expect(readFishDownwardWick()).toEqual(expected);

  startCapture();
  await waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].downwardWick).toEqual(expected);
  const built = buildFishScanSettings({ cards:readFishCards(), defs:[CBI2_DEF], combination:'and', selection:props.selection, time:'' });
  expect(built.settings?.downwardWick).toEqual(expected);

  view.unmount();
  render(<FishPanel {...props}/>);
  settings = await openSettings();
  expect(settings.getByLabelText('回看时长')).toHaveValue(1);
  expect(settings.getByLabelText('插针幅度（ATR 倍数）')).toHaveValue(4.2);
  fireEvent.click(settings.getByLabelText('过滤向下大插针'));
  fireEvent.click(settings.getByRole('button', { name:'保存设置' }));
  await waitFor(() => expect(readFishDownwardWick()).toEqual({ ...expected, enabled:false }));
});

it('has one settings save and validates all edited sections before applying any of them', async () => {
  const view = render(<FishPanel {...props}/>);
  const settings = await openSettings();
  fireEvent.click(settings.getByText('币种黑名单'));
  expect(settings.queryByText('默认展开')).not.toBeInTheDocument();
  expect(settings.queryByLabelText('进入「渔」时默认展开捕捞')).not.toBeInTheDocument();
  const wick = settings.getByText('向下插针', {selector:'summary'});
  const turnover = settings.getByText('成交额门槛', {selector:'summary'});
  expect(turnover).toHaveTextContent('1h 100 万 · 12h 800 万 · 24h 1000 万');
  expect(wick.closest('details')).not.toHaveAttribute('open');
  expect(turnover.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(wick);
  expect(wick.closest('details')).toHaveAttribute('open');
  expect(turnover.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(turnover);
  const number = settings.getByLabelText('1 小时成交额（USDT）');
  fireEvent.change(number, {target:{value:'2400000'}});
  fireEvent.change(settings.getByLabelText('插针幅度（ATR 倍数）'), {target:{value:'4.5'}});
  fireEvent.click(wick);
  expect(turnover).toHaveTextContent('1h 240 万');
  expect(wick).toHaveTextContent('4.5 × ATR · 未保存');
  expect(turnover.closest('details')).toHaveAttribute('open');
  fireEvent.click(turnover);
  expect(wick.closest('details')).not.toHaveAttribute('open');
  expect(turnover.closest('details')).not.toHaveAttribute('open');
  fireEvent.change(settings.getByLabelText('黑名单币种'), {target:{value:'bad?'}});
  fireEvent.click(settings.getByRole('button', {name:'趋势指南针'}));
  const save = settings.getByRole('button',{name:'保存设置'});
  expect(settings.getAllByRole('button',{name:/保存/})).toEqual([save]);
  fireEvent.click(save);
  expect(await settings.findByRole('alert')).toHaveTextContent('无效币种');
  expect(settings.getByRole('button', {name:'奥卡姆剃刀', pressed:true})).toBeVisible();
  expect(readCaptureTurnoverSettings().floors[0].min).toBe(1_000_000);
  expect(readFishDownwardWick().atrMultiple).toBe(3);
  fireEvent.change(settings.getByLabelText('黑名单币种'), {target:{value:'ETH'}});
  fireEvent.click(settings.getByRole('button', {name:'趋势指南针'}));
  fireEvent.click(save);
  await waitFor(() => expect(readFishDownwardWick().atrMultiple).toBe(4.5));
  await waitFor(() => expect(save).toBeEnabled());
  view.unmount();
  render(<FishPanel {...props}/>);
  const restored = await openSettings();
  fireEvent.click(restored.getByText('币种黑名单'));
  expect(restored.queryByText('默认展开')).not.toBeInTheDocument();
  expect(restored.getByLabelText('黑名单币种')).toHaveValue('ETH');
  expect(restored.getByLabelText('1 小时成交额（USDT）')).toHaveValue(2400000);
  expect(restored.getByLabelText('插针幅度（ATR 倍数）')).toHaveValue(4.5);
});

it('passes the submitted turnover settings to manual capture', async () => {
  render(<FishPanel {...props}/>);
  const settings = await openSettings();
  const first = settings.getByLabelText('1 小时成交额（USDT）');
  fireEvent.change(first, { target: { value: '2000000' } });
  expect(readCaptureTurnoverSettings().floors[0].min).toBe(1_000_000);
  fireEvent.click(settings.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(readCaptureTurnoverSettings().floors[0].min).toBe(2_000_000));
  await waitFor(() => expect(settings.getByRole('button', { name: '保存设置' })).toBeEnabled());
  startCapture();
  await waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].turnoverFloors).toEqual(readCaptureTurnoverSettings().floors);
});

it('shows validation errors and preserves the previously saved rule', async () => {
  render(<FishPanel {...props}/>);
  const settings = await openSettings();
  fireEvent.change(settings.getByLabelText('插针幅度（ATR 倍数）'), { target: { value:'0' } });
  fireEvent.click(settings.getByRole('button', { name:'保存设置' }));
  expect(await settings.findByRole('alert')).toHaveTextContent('须为大于 0 的 ATR 倍数');
  expect(readFishDownwardWick().atrMultiple).toBe(3);
});

it('locks edits during scans and shows the rejection count inside filter details', async () => {
  render(<FishPanel {...props} progress={{...initialFishProgress(),wickSkipped:3}}/>);
  const settings = await openSettings();
  expect(settings.getByLabelText('过滤向下大插针')).toBeDisabled();
  expect(settings.getByLabelText('插针幅度（ATR 倍数）')).toBeDisabled();
  expect(settings.getByLabelText('1 小时成交额（USDT）')).toBeDisabled();
  expect(screen.getByTestId('fish-toolbar')).not.toHaveTextContent('插针过滤');
  closeCaptureDialog();
  fireEvent.click(screen.getByRole('button', { name: '过滤详情' }));
  expect(screen.getByRole('dialog', { name: /插针过滤/ })).toHaveTextContent('本轮已过滤 3 个标的');
});

it.each([a45CaptureFlow,a45X3CaptureFlow,a45FullCaptureFlow])('keeps the selected A policy after unchecking and rechecking $version', async flow=>{
  const { CaptureFlowFields } = await import('../CaptureFlowFields');
  const change=vi.fn();
  const view=render(<CaptureFlowFields value={flow} onChange={change}/>);
  if (flow===a45FullCaptureFlow) {
    expect(screen.getByText(/账户回撤不降档/)).toBeVisible();
    expect(screen.queryByText(/回撤达到 20%/)).toBeNull();
  } else expect(screen.getByText(/回撤达到 20%/)).toBeVisible();
  const toggle=()=>fireEvent.click(screen.getByLabelText('方案 A · 45 分钟补充首仓'));
  toggle();
  view.rerender(<CaptureFlowFields value={change.mock.calls[0][0]} onChange={change}/>);
  toggle();
  expect(change.mock.calls[1][0]).toEqual(flow);
});
