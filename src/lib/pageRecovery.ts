/** Only fault screens subscribe. A background tab may wake late after Chrome or Windows sleeps. */
export const PAGE_CHECK_MS = 5 * 60_000;
const deferredChecks = new Set<() => void>();

/** A background timer may always coincide with the executor sync. Check after it finishes its pending work. */
export function pageWorkFinished() {
  if (deferredChecks.size) queueMicrotask(() => {
    for (const check of [...deferredChecks]) check();
  });
}
export function watchPageFailure(repair: () => void, now = Date.now) {
  let due = now() + PAGE_CHECK_MS;
  let offline = !navigator.onLine;
  let stopped = false;
  let timer: number;
  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(check, delay);
  };
  const check = () => {
    if (stopped) return;
    if (!navigator.onLine) { offline = true; return; }
    if (offline) due = now();
    offline = false;
    if (now() < due) { schedule(due - now()); return; }
    // A due check can wait for the current operation without consuming the next scheduled check.
    if (pageBusy()) { deferredChecks.add(check); schedule(5_000); return; }
    deferredChecks.delete(check);
    due = now() + PAGE_CHECK_MS;
    schedule(PAGE_CHECK_MS);
    repair();
  };
  const request = () => { due = now(); check(); };
  const disconnected = () => { offline = true; };
  schedule(PAGE_CHECK_MS);
  window.addEventListener('online', check);
  window.addEventListener('offline', disconnected);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  document.addEventListener('resume', check);
  const stop = () => {
    stopped = true;
    deferredChecks.delete(check);
    clearTimeout(timer);
    window.removeEventListener('online', check);
    window.removeEventListener('offline', disconnected);
    window.removeEventListener('pageshow', check);
    document.removeEventListener('visibilitychange', check);
    document.removeEventListener('resume', check);
  };
  return { request, stop };
}

const guards = new Set<() => boolean>();
const pageBusy = () => [...guards].some(guard => guard());
export function guardPageReload(busy: () => boolean) {
  guards.add(busy);
  return () => { guards.delete(busy); pageWorkFinished(); };
}

const lastReloadKey = 'veil.page-recovery.last-reload.v1';
let lastReload = 0;
let checking = false;

/** Verify a fresh HTML shell and its actual JS entry before leaving a document that still works in part. */
export async function recoverFailedDocument(stillFailed: () => boolean, reload = () => location.reload(), request = fetch) {
  const href = location.href;
  const relevant = () => location.href === href && stillFailed() && navigator.onLine;
  try { lastReload = Math.max(lastReload, Number(sessionStorage.getItem(lastReloadKey)) || 0); } catch { /* tab-local fallback */ }
  if (checking || !relevant() || Date.now() - lastReload < PAGE_CHECK_MS) return;
  checking = true;
  const abort = new AbortController();
  let timeout: number | undefined;
  try {
    // Give a short trade or scan time to finish, even if its timer coincides with every scheduled check.
    for (let seconds = 0; relevant() && pageBusy() && seconds < 60; seconds++) {
      await new Promise(resolve => window.setTimeout(resolve, 1_000));
    }
    if (!relevant() || pageBusy()) return;
    timeout = window.setTimeout(() => abort.abort(), 10_000);
    const options: RequestInit = { cache:'no-store', redirect:'error', credentials:'same-origin', signal:abort.signal };
    const html = await request(location.pathname, options);
    if (!html.ok || !html.headers.get('content-type')?.includes('text/html')) return;
    // Read the hashed entry without mounting the fetched document or loading its subresources.
    const tags=(await html.text()).match(/<script\b[^>]*>/gi) ?? [];
    const entry=tags.find(tag=>/\btype=["']module["']/i.test(tag))?.match(/\bsrc=["'](\/assets\/[\w-]+\.js)["']/i)?.[1];
    if (!entry) return;
    const asset = await request(entry,{...options,method:'HEAD'});
    if (!asset.ok || !/javascript|ecmascript/i.test(asset.headers.get('content-type') ?? '') || !relevant() || pageBusy()) return;
    lastReload = Date.now();
    try { sessionStorage.setItem(lastReloadKey,String(lastReload)); } catch { /* in-memory limit */ }
    reload();
  } catch { /* Keep the fault screen and retry at the next check. */ }
  finally { clearTimeout(timeout); checking = false; }
}

/** Module imports hide the HTTP response. Probe only a same-origin build asset to distinguish a checkpoint from a missing chunk. */
export async function needsSiteVerification(message: string, request = fetch): Promise<boolean> {
  const match = message.match(/https?:\/\/[^\s)]+/);
  let path = '/version.json';
  if (match) {
    try {
      const url = new URL(match[0]);
      if (url.origin === location.origin && /^\/assets\/[\w.-]+\.(?:m?js|css)$/.test(url.pathname)) path = url.pathname;
    } catch { /* Use the public version file. */ }
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await request(path, {
      method:'HEAD', credentials:'same-origin', cache:'no-store', redirect:'error', signal:controller.signal,
    });
    return response.headers.get('x-vercel-mitigated') === 'challenge';
  } catch { return false; }
  finally { clearTimeout(timeout); }
}
