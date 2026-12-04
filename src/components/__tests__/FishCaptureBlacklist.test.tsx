import { useRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as sync from '@/lib/simStateSync';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FishCaptureBlacklist, type BlacklistEditor } from '../FishCaptureBlacklist';
import { FISH_CAPTURE_BLACKLIST_KEY, readCaptureBlacklist } from '@/lib/fish/captureBlacklist';
import * as preferences from '@/lib/fish/fishPreferencesDb';
import { writePersistedStateRaw } from '@/lib/persistedStateStorage';

function Settings({userId, locked}: {userId:string|null; locked:boolean}) {
  const ref = useRef<BlacklistEditor>(null);
  return <><FishCaptureBlacklist userId={userId} locked={locked} editorRef={ref}/>
    <button onClick={() => void ref.current?.prepareSave()?.()}>保存捕捞设置</button></>;
}

beforeEach(() => {localStorage.clear();vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);});
afterEach(()=>vi.restoreAllMocks());

it('keeps the device switch inside the collapsed editor and preserves the saved list', async () => {
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:'A'}}));
  localStorage.setItem('sim_A_' + FISH_CAPTURE_BLACKLIST_KEY, '["ETH"]');
  const view = render(<Settings userId="A" locked/>);
  const details = screen.getByLabelText('启用黑名单过滤').closest('details');
  expect(details).not.toBeNull();
  expect(details).not.toHaveAttribute('open');
  expect(details?.querySelector('summary input')).toBeNull();
  fireEvent.click(screen.getByText('币种黑名单'));
  const toggle = screen.getByRole('checkbox', {name:'启用黑名单过滤'});
  expect(toggle).toBeChecked();
  await act(async () => { fireEvent.click(toggle); });
  expect(toggle).not.toBeChecked();
  expect(sync.pushSimStateImmediately).toHaveBeenCalledWith('A','fish-capture-blacklist-mode.v1','off',expect.anything());
  expect(readCaptureBlacklist('sim_A_')).toEqual([]);
  expect(screen.getByLabelText('黑名单币种')).toHaveValue('ETH');
  view.unmount();
  render(<Settings userId="A" locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  await act(async () => { fireEvent.click(screen.getByRole('checkbox')); });
  expect(readCaptureBlacklist('sim_A_')).toEqual(['ETH']);
});

it('can turn filtering off when localStorage is full and leaves the account list intact', async () => {
  const prefix = 'sim_full_';
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:'full'}}));
  localStorage.setItem(prefix + FISH_CAPTURE_BLACKLIST_KEY, '["ETH"]');
  vi.stubGlobal('indexedDB', {open: vi.fn()});
  vi.stubGlobal('BroadcastChannel', undefined);
  const write = vi.spyOn(preferences, 'writeFishPreference').mockResolvedValue();
  vi.spyOn(preferences, 'readFishPreferences').mockResolvedValue([undefined]);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full','QuotaExceededError'); });
  try {
    render(<Settings userId="full" locked/>);
    fireEvent.click(screen.getByText('币种黑名单'));
    const toggle = screen.getByRole('checkbox', {name:'启用黑名单过滤'});
    await waitFor(() => expect(toggle).toBeEnabled());
    await act(async () => { fireEvent.click(toggle); });
    expect(toggle).not.toBeChecked();
    expect(write).toHaveBeenCalledWith('veil.capture-blacklist.mode.v1:' + prefix, 'off');
    expect(readCaptureBlacklist(prefix)).toEqual([]);
    expect(screen.getByLabelText('黑名单币种')).toHaveValue('ETH');
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('imports the symbol column, merges with the draft, saves explicitly and can remove all entries', async () => {
  const view = render(<Settings userId={null} locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  const input = screen.getByLabelText('黑名单币种');
  fireEvent.change(input, { target: { value: 'Eth/USDT，1inch' } });
  const file = { name: '排名.csv', text: async () => '\uFEFF序号,币种（USDT交易对）,备注\r\n1,ethusdt,"a,b"\r\n2,龙虾USDT,"a\nb"\r\n3,1000PEPEUSDT,4' };
  fireEvent.change(screen.getByLabelText('导入名单文件'), { target: { files: [file] } });
  await waitFor(() => expect(input).toHaveValue('ETH\n1INCH\n龙虾\nPEPE'));
  expect(readCaptureBlacklist()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '保存捕捞设置' }));
  await waitFor(() => expect(readCaptureBlacklist()).toEqual(['ETH', '1INCH', '龙虾', 'PEPE']));
  view.unmount();
  render(<Settings userId={null} locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  const restored = screen.getByLabelText('黑名单币种');
  expect(restored).toHaveValue('ETH\n1INCH\n龙虾\nPEPE');
  fireEvent.change(restored, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '保存捕捞设置' }));
  await waitFor(() => expect(readCaptureBlacklist()).toEqual([]));
});

it('retains a draft on a bad import and preserves concurrent additions when saving', async () => {
  render(<Settings userId={null} locked={false}/>);
  fireEvent.click(screen.getByText('币种黑名单'));
  const field = screen.getByLabelText('黑名单币种');
  fireEvent.change(field, { target: { value: 'BTC' } });
  const bad = { name: 'coins.txt', text: async () => 'eth,???,BTC' };
  fireEvent.change(screen.getByLabelText('导入名单文件'), { target: { files: [bad] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('无效币种');
  expect(field).toHaveValue('BTC');
  await act(async () => { writePersistedStateRaw('sim_anon_' + FISH_CAPTURE_BLACKLIST_KEY, '["ETH"]'); });
  fireEvent.click(screen.getByRole('button', { name: '保存捕捞设置' }));
  await waitFor(() => expect(readCaptureBlacklist()).toEqual(['ETH', 'BTC']));
});
