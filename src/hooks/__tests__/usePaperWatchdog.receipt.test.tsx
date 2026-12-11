import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { usePaperWatchdog } from '../usePaperWatchdog';
import { registerPaperWatchdog } from '@/lib/fish/paperWatchdog';
vi.mock('@/lib/fish/paperWatchdog', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/fish/paperWatchdog')>(),
  readPaperWatchdogCloud: vi.fn().mockResolvedValue(null),
  registerPaperWatchdog: vi.fn(),
}));
it('reports cloud rejection to the batch while keeping the standalone panel error visible', async () => {
  vi.mocked(registerPaperWatchdog).mockRejectedValue(Error('云端拒绝'));
  const { result } = renderHook(() => usePaperWatchdog('owner', [], false));
  await act(async () => {
    await expect(result.current.toggle(true, 'test@example.com', new AbortController().signal)).rejects.toThrow('云端拒绝');
  });
  expect(result.current.issue).toBe('云端拒绝');
  await act(async () => { await result.current.toggle(true, 'test@example.com'); });
  expect(result.current.issue).toBe('云端拒绝');
});
