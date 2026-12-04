import { afterEach, expect, it, vi } from 'vitest';
import { guardPageReload, needsSiteVerification, pageWorkFinished, PAGE_CHECK_MS, recoverFailedDocument, watchPageFailure } from '../pageRecovery';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); sessionStorage.clear(); });
it('checks a hidden tab after five minutes and catches up on network restoration', () => {
  expect(PAGE_CHECK_MS).toBe(5 * 60_000);
  vi.useFakeTimers(); const repair = vi.fn();
  vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
  const online=vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
  const { stop }=watchPageFailure(repair);
  vi.advanceTimersByTime(PAGE_CHECK_MS-1); expect(repair).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1); expect(repair).toHaveBeenCalledTimes(1);
  online.mockReturnValue(false); window.dispatchEvent(new Event('offline'));
  vi.advanceTimersByTime(PAGE_CHECK_MS); expect(repair).toHaveBeenCalledTimes(1);
  online.mockReturnValue(true); window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('pageshow'));
  expect(repair).toHaveBeenCalledTimes(2);
  stop(); vi.advanceTimersByTime(PAGE_CHECK_MS); expect(repair).toHaveBeenCalledTimes(2);
});

it('defers a due or requested repair while trading and catches up after resume while still hidden', () => {
  vi.useFakeTimers();
  let now = 100;
  let trading = true;
  const release = guardPageReload(() => trading);
  const repair = vi.fn();
  const watch = watchPageFailure(repair, () => now);
  try {
    now += PAGE_CHECK_MS;
    document.dispatchEvent(new Event('resume'));
    watch.request();
    vi.advanceTimersByTime(10_000);
    expect(repair).not.toHaveBeenCalled();
    trading = false;
    vi.advanceTimersByTime(5_000);
    expect(repair).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(repair).toHaveBeenCalledTimes(1);
    trading = true;
    watch.request();
    watch.stop();
    trading = false;
    vi.advanceTimersByTime(5_000);
    expect(repair).toHaveBeenCalledTimes(1);
  } finally { watch.stop(); release(); }
});

it('can retry in an idle gap between coalesced background timers', async () => {
  const repair = vi.fn();
  let syncing = true;
  const release = guardPageReload(() => syncing);
  const watch = watchPageFailure(repair);
  try {
    watch.request();
    expect(repair).not.toHaveBeenCalled();
    syncing = false;
    pageWorkFinished();
    await Promise.resolve();
    expect(repair).toHaveBeenCalledTimes(1);
  } finally { watch.stop(); release(); }
});

const html=()=>new Response('<script type="module" crossorigin src="/assets/index-abcdef12.js"></script>',{headers:{'Content-Type':'text/html'}});
it('reloads only a still-failed document with working HTML and JS and an idle trading engine', async () => {
  vi.useFakeTimers({now:new Date('2026-11-05')});
  const reload=vi.fn(), request=vi.fn();
  const release=guardPageReload(()=>true);
  const waiting = recoverFailedDocument(()=>true,reload,request);
  await vi.advanceTimersByTimeAsync(60_000);
  await waiting; expect(request).not.toHaveBeenCalled(); release();
  request.mockResolvedValueOnce(html()).mockResolvedValueOnce(new Response('<html>',{headers:{'Content-Type':'text/html'}}));
  await recoverFailedDocument(()=>true,reload,request); expect(reload).not.toHaveBeenCalled();
  let failed=true;
  const js=()=>new Response(null,{headers:{'Content-Type':'application/javascript'}});
  request.mockResolvedValueOnce(html()).mockImplementationOnce(()=>{failed=false; return Promise.resolve(js());});
  await recoverFailedDocument(()=>failed,reload,request); expect(reload).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(html()).mockResolvedValueOnce(js());
  const finishTrade = guardPageReload(() => true);
  const delayed = recoverFailedDocument(()=>true,reload,request);
  finishTrade();
  await vi.advanceTimersByTimeAsync(1_000);
  await delayed;
  await recoverFailedDocument(()=>true,reload,request);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.at(-1)).toMatchObject(['/assets/index-abcdef12.js',{method:'HEAD',cache:'no-store'}]);
});

it('recognizes an edge challenge on the failing asset while preserving the same-origin verification session', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, {status:403,headers:{'x-vercel-mitigated':'challenge'}}));
  const url = location.origin + '/assets/JournalCampaignsPage-BcfD3S4V.js?routeRetry=1';
  expect(await needsSiteVerification('Failed to fetch dynamically imported module: ' + url,request)).toBe(true);
  expect(request).toHaveBeenCalledWith('/assets/JournalCampaignsPage-BcfD3S4V.js',expect.objectContaining({method:'HEAD',credentials:'same-origin'}));
  request.mockResolvedValue(new Response(null, {status:403}));
  expect(await needsSiteVerification('Failed to fetch dynamically imported module: https://example.com/private',request)).toBe(false);
  expect(request.mock.calls.at(-1)?.[0]).toBe('/version.json');
});
