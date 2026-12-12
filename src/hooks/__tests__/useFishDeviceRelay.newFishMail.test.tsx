// new-fish-mail-v1：进入新鱼的捕捞页立即交出新鱼邮件；关闭捕捞分工的页面不发。
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TradeSignal } from '@/lib/signalLibrary';
import { useFishDeviceRelay } from '../useFishDeviceRelay';

vi.mock('@/lib/fish/deviceCaptureRelay', () => ({ publishDeviceCatches: vi.fn(), queueDeviceCatch: vi.fn(), receiveDeviceCatches: vi.fn(), receiverIdentity: vi.fn() }));
const fish = { id: 'DOODUSDT', symbol: 'DOODUSDT', timeMs: 1, timeLabel: '', fallbackZone: '' } as TradeSignal;
afterEach(() => localStorage.clear());

it('mails the new fish from the capturing page before screening, and not from a page with capture switched off', async () => {
  const enqueue = vi.fn(), mail = vi.fn(async () => 'sent');
  const view = renderHook(() => useFishDeviceRelay('owner-1', enqueue, true, mail));
  await act(async () => { await view.result.current.onCatch(fish, 123); });
  expect(mail).toHaveBeenCalledWith(fish, 123, expect.any(AbortSignal));
  expect(enqueue).toHaveBeenCalledWith(fish, 123);
  localStorage.setItem('veil.device-role.v1:owner-1:capture', '-1');
  await act(async () => { await view.result.current.onCatch({ ...fish, symbol: 'OTHERUSDT' }, 456); });
  expect(mail).toHaveBeenCalledTimes(1);
});
