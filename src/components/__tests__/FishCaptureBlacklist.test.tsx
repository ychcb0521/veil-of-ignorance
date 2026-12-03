import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { FishCaptureBlacklist } from '../FishCaptureBlacklist';
import { FISH_CAPTURE_BLACKLIST_KEY, readCaptureBlacklist } from '@/lib/fish/captureBlacklist';
import { writePersistedStateRaw } from '@/lib/persistedStateStorage';

beforeEach(() => localStorage.clear());

it('keeps the device switch inside the collapsed editor and preserves the saved list', () => {
  localStorage.setItem('sim_A_' + FISH_CAPTURE_BLACKLIST_KEY, '["ETH"]');
  const view = render(<FishCaptureBlacklist userId="A" locked/>);
  const details = screen.getByLabelText('启用本机黑名单过滤').closest('details');
  expect(details).not.toBeNull();
  expect(details).not.toHaveAttribute('open');
  expect(details?.querySelector('summary input')).toBeNull();
  fireEvent.click(screen.getByText('币种黑名单'));
  const toggle = screen.getByRole('checkbox', {name:'启用本机黑名单过滤'});
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  expect(readCaptureBlacklist('sim_A_')).toEqual([]);
  expect(screen.getByLabelText('黑名单币种')).toHaveValue('ETH');
  view.unmount();
  render(<FishCaptureBlacklist userId="A" locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(readCaptureBlacklist('sim_A_')).toEqual(['ETH']);
});

it('imports the symbol column, merges with the draft, saves explicitly and can remove all entries', async () => {
  const view = render(<FishCaptureBlacklist userId={null} locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  const input = screen.getByLabelText('黑名单币种');
  fireEvent.change(input, { target: { value: 'Eth/USDT，1inch' } });
  const file = { name: '排名.csv', text: async () => '\uFEFF序号,币种（USDT交易对）,备注\r\n1,ethusdt,"a,b"\r\n2,龙虾USDT,"a\nb"\r\n3,1000PEPEUSDT,4' };
  fireEvent.change(screen.getByLabelText('导入名单文件'), { target: { files: [file] } });
  await waitFor(() => expect(input).toHaveValue('ETH\n1INCH\n龙虾\nPEPE'));
  expect(readCaptureBlacklist()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '保存黑名单' }));
  await waitFor(() => expect(readCaptureBlacklist()).toEqual(['ETH', '1INCH', '龙虾', 'PEPE']));
  view.unmount();
  render(<FishCaptureBlacklist userId={null} locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  const restored = screen.getByLabelText('黑名单币种');
  expect(restored).toHaveValue('ETH\n1INCH\n龙虾\nPEPE');
  fireEvent.change(restored, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '保存黑名单' }));
  await waitFor(() => expect(readCaptureBlacklist()).toEqual([]));
});

it('retains a draft on a bad import and preserves concurrent additions when saving', async () => {
  render(<FishCaptureBlacklist userId={null} locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  const field = screen.getByLabelText('黑名单币种');
  fireEvent.change(field, { target: { value: 'BTC' } });
  const bad = { name: 'coins.txt', text: async () => 'eth,???,BTC' };
  fireEvent.change(screen.getByLabelText('导入名单文件'), { target: { files: [bad] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('无效币种');
  expect(field).toHaveValue('BTC');
  await act(async () => { writePersistedStateRaw('sim_anon_' + FISH_CAPTURE_BLACKLIST_KEY, '["ETH"]'); });
  fireEvent.click(screen.getByRole('button', { name: '保存黑名单' }));
  await waitFor(() => expect(readCaptureBlacklist()).toEqual(['ETH', 'BTC']));
});
