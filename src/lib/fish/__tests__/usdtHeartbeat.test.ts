import { afterEach, expect, it, vi } from 'vitest';
import { watchExecutorHeartbeat } from '../usdtHeartbeat';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('recovers a silent heartbeat worker and retires the fallback on cleanup', () => {
  vi.useFakeTimers();
  let pulse!: () => void;
  class SilentWorker {
    onmessage = () => {};
    postMessage() { pulse = () => this.onmessage(); }
    terminate() {}
  }
  vi.stubGlobal('Worker', SilentWorker);
  const tick = vi.fn();
  const stop = watchExecutorHeartbeat(tick);
  vi.advanceTimersByTime(4499);
  expect(tick).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(tick).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2000);
  pulse();
  vi.advanceTimersByTime(2500);
  expect(tick).toHaveBeenCalledTimes(2);
  stop();
  vi.advanceTimersByTime(10000);
  window.dispatchEvent(new Event('online'));
  expect(tick).toHaveBeenCalledTimes(2);
});
