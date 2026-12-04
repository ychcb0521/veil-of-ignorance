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
import { readCaptureExclusions } from '@/lib/fish/captureExclusions';

it('persists only submitted capture exclusions and restores the frozen threshold and comparison', async () => {
  const view = render(<FishPanel {...props}/>);
  const openExclusions = async () => {
    const settings = await openSettings();
    const summary = settings.getByText(/^排除模块 · 已启用/);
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
  fireEvent.click(screen.getByRole('button',{name:'保存排除条件'}));
  await waitFor(() => expect(readCaptureExclusions()[0]?.indicator?.direction).toBe('<='));
  const saved = readCaptureExclusions();
  expect(saved[0]?.indicator?.snapshot.featureId).toBe('adx-v1');
  const automatic=buildFishScanSettings({useAccountExclusions:true,cards:readFishCards(),defs:[CBI2_DEF],
    combination:'and',selection:props.selection,time:''});
  expect(automatic.settings?.exclusions).toEqual(saved);
  view.rerender(<FishPanel {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
  await waitFor(() => expect(start.mock.calls.at(-1)?.[0]?.exclusions).toEqual(saved));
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

async function openSettings() {
  const capture = screen.getByRole('button', { name: '捕捞' });
  if (capture.getAttribute('aria-expanded') === 'false') fireEvent.click(capture);
  const toggle = screen.getByRole('button', { name: '捕捞设置' });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  return within(await screen.findByRole('region', { name: '捕捞设置' }));
}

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
  fireEvent.click(settings.getByRole('button', { name: '保存插针设置' }));
  await waitFor(() => expect(settings.getByRole('button', { name: '保存插针设置' })).toBeEnabled());
  const expected = { enabled:true, hours:1, atrMultiple:4.2 };
  expect(readFishDownwardWick()).toEqual(expected);

  fireEvent.click(screen.getByRole('button', { name: '开始捕捞' }));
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
  fireEvent.click(settings.getByRole('button', { name:'保存插针设置' }));
  await waitFor(() => expect(readFishDownwardWick()).toEqual({ ...expected, enabled:false }));
});

it('passes the submitted turnover settings to manual capture', async () => {
  render(<FishPanel {...props}/>);
  const settings = await openSettings();
  const first = settings.getByLabelText('1 小时成交额（USDT）');
  fireEvent.change(first, { target: { value: '2000000' } });
  expect(readCaptureTurnoverSettings().floors[0].min).toBe(1_000_000);
  fireEvent.click(settings.getByRole('button', { name: '保存成交额设置' }));
  await waitFor(() => expect(readCaptureTurnoverSettings().floors[0].min).toBe(2_000_000));
  await waitFor(() => expect(settings.getByRole('button', { name: '保存成交额设置' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '开始捕捞' }));
  await waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].turnoverFloors).toEqual(readCaptureTurnoverSettings().floors);
});

it('shows validation errors and preserves the previously saved rule', async () => {
  render(<FishPanel {...props}/>);
  const settings = await openSettings();
  fireEvent.change(settings.getByLabelText('插针幅度（ATR 倍数）'), { target: { value:'0' } });
  fireEvent.click(settings.getByRole('button', { name:'保存插针设置' }));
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
  fireEvent.click(screen.getByRole('button', { name: '过滤详情' }));
  expect(screen.getByRole('dialog', { name: /插针过滤/ })).toHaveTextContent('本轮已过滤 3 个标的');
});
