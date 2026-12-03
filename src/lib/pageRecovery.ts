/** Only fault screens subscribe. A background tab may wake late after Chrome or Windows sleeps. */
export const PAGE_CHECK_MS = 20 * 60_000;
export function watchPageFailure(repair: () => void, now = Date.now) {
  let due = now() + PAGE_CHECK_MS;
  let offline = !navigator.onLine;
  const check = () => {
    if (!navigator.onLine) { offline = true; return; }
    if (!offline && now() < due) return;
    offline = false;
    due = now() + PAGE_CHECK_MS;
    repair();
  };
  const disconnected = () => { offline = true; };
  const timer = window.setInterval(check, PAGE_CHECK_MS);
  window.addEventListener('online', check);
  window.addEventListener('offline', disconnected);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    clearInterval(timer);
    window.removeEventListener('online', check);
    window.removeEventListener('offline', disconnected);
    window.removeEventListener('pageshow', check);
    document.removeEventListener('visibilitychange', check);
  };
}

const guards = new Set<() => boolean>();
export function guardPageReload(busy: () => boolean) {
  guards.add(busy);
  return () => { guards.delete(busy); };
}

const lastReloadKey = 'veil.page-recovery.last-reload.v1';
let lastReload = 0;
let checking = false;

/** Verify a fresh HTML shell and its actual JS entry before leaving a document that still works in part. */
export async function recoverFailedDocument(stillFailed: () => boolean, reload = () => location.reload(), request = fetch) {
  const href = location.href;
  const relevant = () => location.href === href && stillFailed() && navigator.onLine;
  const busy = () => [...guards].some(guard => guard());
  try { lastReload = Math.max(lastReload, Number(sessionStorage.getItem(lastReloadKey)) || 0); } catch { /* tab-local fallback */ }
  if (checking || !relevant() || Date.now() - lastReload < PAGE_CHECK_MS) return;
  checking = true;
  const abort = new AbortController();
  let timeout: number | undefined;
  try {
    // Give a short trade or scan time to finish, even if its timer coincides with every scheduled check.
    for (let seconds = 0; relevant() && busy() && seconds < 60; seconds++) {
      await new Promise(resolve => window.setTimeout(resolve, 1_000));
    }
    if (!relevant() || busy()) return;
    timeout = window.setTimeout(() => abort.abort(), 10_000);
    const options: RequestInit = { cache:'no-store', redirect:'error', credentials:'omit', signal:abort.signal };
    const html = await request(location.pathname, options);
    if (!html.ok || !html.headers.get('content-type')?.includes('text/html')) return;
    // Read the hashed entry without mounting the fetched document or loading its subresources.
    const tags=(await html.text()).match(/<script\b[^>]*>/gi) ?? [];
    const entry=tags.find(tag=>/\btype=["']module["']/i.test(tag))?.match(/\bsrc=["'](\/assets\/[\w-]+\.js)["']/i)?.[1];
    if (!entry) return;
    const asset = await request(entry,{...options,method:'HEAD'});
    if (!asset.ok || !/javascript|ecmascript/i.test(asset.headers.get('content-type') ?? '') || !relevant() || busy()) return;
    lastReload = Date.now();
    try { sessionStorage.setItem(lastReloadKey,String(lastReload)); } catch { /* in-memory limit */ }
    reload();
  } catch { /* Keep the fault screen and retry at the next check. */ }
  finally { clearTimeout(timeout); checking = false; }
}
