// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { watchAccountFish } from '../fish/accountFishSync';

const { read, hydrate } = vi.hoisted(() => ({read:vi.fn(), hydrate:vi.fn()}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase:{from:() => ({select:() => ({eq:() => ({in:() => ({order:() => ({abortSignal:read})})})})})},
}));
vi.mock('@/lib/simStateSync', () => ({hasUnsyncedState:() => false, hydrateSimState:hydrate}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('backs off on an unavailable database, keeps the confirmed revision, and resumes fast polling after recovery', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  const revision = {data:[{key:'fish_signals_v1',updated_at:'v1'}],error:null};
  read.mockResolvedValueOnce(revision).mockResolvedValueOnce({data:null,error:'timeout'})
    .mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(revision);
  hydrate.mockResolvedValue({status:'hydrated'});
  const stop = watchAccountFish('fixture-owner');
  try {
    await vi.advanceTimersByTimeAsync(2_500);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_001);
    expect(read).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(read).toHaveBeenCalledTimes(5);
    expect(hydrate).toHaveBeenCalledOnce();
  } finally { stop(); }
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read).toHaveBeenCalledTimes(5);
});
