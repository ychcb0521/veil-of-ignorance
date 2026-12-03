/** Keep the paired page polling while hidden; resume immediately after a browser or network suspension. */
export function watchExecutorHeartbeat(tick: () => void) {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const fallback = () => {
    worker?.terminate();
    worker = undefined;
    timer ??= setInterval(tick, 2000);
  };
  try {
    worker = new Worker(new URL('../workers/usdtHeartbeat.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = () => { tick(); worker?.postMessage('next'); };
    worker.onerror = fallback;
    worker.postMessage('next');
  } catch { fallback(); }
  const visible = () => { if (!document.hidden) tick(); };
  window.addEventListener('online', tick);
  window.addEventListener('pageshow', tick);
  document.addEventListener('visibilitychange', visible);
  document.addEventListener('resume', tick);
  return () => {
    if (worker) { worker.onerror = null; worker.onmessage = null; worker.terminate(); }
    clearInterval(timer);
    window.removeEventListener('online', tick);
    window.removeEventListener('pageshow', tick);
    document.removeEventListener('visibilitychange', visible);
    document.removeEventListener('resume', tick);
  };
}
