/** Keep the paired page polling while hidden; resume immediately after a browser or network suspension. */
export function watchExecutorHeartbeat(tick: () => void) {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  const fallback = () => {
    clearTimeout(silence);
    worker?.terminate();
    worker = undefined;
    timer ??= setInterval(tick, 2000);
  };
  try {
    worker = new Worker(new URL('../workers/usdtHeartbeat.worker.ts', import.meta.url), { type: 'module' });
    const arm = () => {
      clearTimeout(silence);
      // A suspended worker may never deliver onerror. Use one backup tick
      // after two missed periods and resume worker cadence when it returns.
      silence = setTimeout(() => { arm(); tick(); }, 4500);
    };
    worker.onmessage = () => {
      if (!worker) return;
      arm();
      tick();
      worker.postMessage('next');
    };
    worker.onerror = fallback;
    arm();
    worker.postMessage('next');
  } catch { fallback(); }
  const visible = () => { if (!document.hidden) tick(); };
  window.addEventListener('online', tick);
  window.addEventListener('pageshow', tick);
  document.addEventListener('visibilitychange', visible);
  document.addEventListener('resume', tick);
  return () => {
    if (worker) { worker.onerror = null; worker.onmessage = null; worker.terminate(); }
    clearTimeout(silence);
    clearInterval(timer);
    window.removeEventListener('online', tick);
    window.removeEventListener('pageshow', tick);
    document.removeEventListener('visibilitychange', visible);
    document.removeEventListener('resume', tick);
  };
}
