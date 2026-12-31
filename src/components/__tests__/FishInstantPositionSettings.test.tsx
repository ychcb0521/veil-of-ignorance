import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InstantPositionsContext } from '@/contexts/FishQualityContext';
import { DEFAULT_ADAPTIVE_MARGIN, INSTANT_SETTLED_MIRROR_V5, DEFAULT_INSTANT_POSITION } from '@/lib/fish/instantPositionSettings';
import { FishInstantPositionSettings } from '../FishInstantPositionSettings';

afterEach(cleanup);
const fixed = { ...DEFAULT_INSTANT_POSITION, leverage: 20 };
const title = '按上一笔盈亏调整首仓保证金';
const open = () => fireEvent.click(screen.getByRole('button',{name:'通用仓位'}));
const toggle = () => fireEvent.click(screen.getByLabelText(title));
const save = () => fireEvent.click(screen.getByRole('button', {name:'保存仓位设置'}));

it('shows both defaults with simulation and calibrated amounts without opting in on open', async () => {
  const control = { settings: fixed, save: vi.fn().mockResolvedValue(undefined), refresh: vi.fn() };
  const instant = { balanceCalibration: {ready:true, availableUsdt:1200}, usdtFollow: {connected:true} } as never;
  const view = (settings: typeof fixed) =>
    <InstantPositionsContext.Provider value={instant}>
      <FishInstantPositionSettings control={{ ...control, settings }}/>
    </InstantPositionsContext.Provider>;
  const page = render(view(fixed));
  open();
  expect(screen.getByLabelText(title)).not.toBeChecked();
  expect(screen.queryByLabelText('镜像且净赚后保证金比例（%）')).toBeNull();
  toggle();
  expect(screen.getByLabelText('镜像且净赚后保证金比例（%）')).toHaveValue(5.5);
  expect(screen.getByLabelText('其他全平后保证金比例（%）')).toHaveValue(1);
  expect(screen.getByText('币安镜像且净赚后首仓保证金 66 USDT · 首仓名义仓位 1320 USDT')).toBeVisible();
  expect(screen.getByText('币安其他全平后首仓保证金 12 USDT · 首仓名义仓位 240 USDT')).toBeVisible();
  expect(screen.getByText('模拟镜像且净赚后首仓保证金 44 USDT · 首仓名义仓位 880 USDT')).toBeVisible();
  expect(screen.getByText('模拟其他全平后首仓保证金 8 USDT · 首仓名义仓位 160 USDT')).toBeVisible();
  expect(screen.getByText(/报表持平和加仓不影响判断/)).toBeVisible();
  expect(screen.getByText(/全平净额大于零，才用高档/)).toBeVisible();
  expect(screen.getByText(/镜像成交不单独算赢/)).toBeVisible();
  expect(control.save).not.toHaveBeenCalled();
  save();
  await screen.findByRole('status');
  expect(control.save).toHaveBeenCalledWith({ ...fixed, adaptiveMargin: {...DEFAULT_ADAPTIVE_MARGIN,version:INSTANT_SETTLED_MIRROR_V5} });
  page.rerender(view({ ...fixed, adaptiveMargin: DEFAULT_ADAPTIVE_MARGIN }));
  open();
  expect(screen.getByText(/盈利后 5.5% · 亏损后 1% · 基础 5%/)).toBeVisible();
  open();
  expect(screen.getByLabelText(title)).toBeChecked();
  toggle();
  save();
  await screen.findByRole('status');
  expect(control.save).toHaveBeenLastCalledWith(fixed);
});

it('blocks an invalid rate, retains edits through a sync error and copies only the fixed research size', async () => {
  const control = { settings: fixed, refresh: vi.fn(),
    save: vi.fn().mockRejectedValueOnce(new Error('未确认保存')).mockResolvedValue(undefined) };
  const apply = vi.fn();
  const page = render(<FishInstantPositionSettings control={control} onApply={apply}/>);
  open(); toggle();
  fireEvent.change(screen.getByLabelText('基础保证金比例（%）'), {target:{value:'2.75'}});
  fireEvent.change(screen.getByLabelText('镜像且净赚后保证金比例（%）'), {target:{value:'6.125'}});
  fireEvent.change(screen.getByLabelText('其他全平后保证金比例（%）'), {target:{value:'0'}});
  save();
  expect(screen.getByRole('alert')).toHaveTextContent('其他全平后保证金比例须大于 0');
  expect(control.save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('其他全平后保证金比例（%）'), {target:{value:'0.875'}});
  fireEvent.click(screen.getByLabelText(/同时填入当前模拟方案/));
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('未确认保存');
  expect(apply).not.toHaveBeenCalled();
  page.rerender(<FishInstantPositionSettings control={{ ...control, settings: {...fixed, marginPct:9} }} onApply={apply}/>);
  expect(screen.getByLabelText('基础保证金比例（%）')).toHaveValue(2.75);
  expect(screen.getByLabelText('镜像且净赚后保证金比例（%）')).toHaveValue(6.125);
  save();
  await screen.findByRole('status');
  expect(control.save).toHaveBeenLastCalledWith({ ...fixed, marginPct:2.75,
    adaptiveMargin:{ ...DEFAULT_ADAPTIVE_MARGIN, version:INSTANT_SETTLED_MIRROR_V5, winPct:6.125, lossPct:0.875 } });
  expect(apply).toHaveBeenCalledWith({ ...fixed, marginPct:2.75 });
});

it('does not carry a dirty adaptive form or a pending research copy into a different account', async () => {
  let done!: () => void;
  const pending = new Promise<void>(resolve => { done = resolve; });
  const apply = vi.fn(), control = { settings: fixed, save: vi.fn(() => pending), refresh: vi.fn() };
  const view = (owner: string) => <FishInstantPositionSettings control={{ ...control, owner }} onApply={apply}/>;
  const page = render(view('owner-a'));
  open(); toggle();
  fireEvent.click(screen.getByLabelText(/同时填入当前模拟方案/));
  save();
  page.rerender(view('owner-b'));
  expect(screen.getByLabelText(title)).not.toBeChecked();
  done();
  await pending;
  expect(apply).not.toHaveBeenCalled();
});
