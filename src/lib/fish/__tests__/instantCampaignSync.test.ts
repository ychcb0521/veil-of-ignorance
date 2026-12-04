// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { InstantCampaignSnapshot } from '../instantCampaign';
import { syncInstantCampaign } from '../instantCampaignStore';
import { __resetAccountSyncTransportForTests } from '../../accountSyncTransport';
import { AUTH_BACKEND_ORIGIN } from '../../authGateway';
import { createAuthFetch } from '../../authTransport';

const { http, save } = vi.hoisted(() => ({ http: vi.fn<typeof fetch>(), save: vi.fn() }));
vi.mock('@/integrations/supabase/client', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {supabase: createClient('https://elynuzxnvjzypjgzkemc.supabase.co', 'fixture', {
    global: { fetch: (...args: Parameters<typeof fetch>) => transport(...args) }, auth: {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false},
  })};
});
vi.mock('../fishPreferencesDb', () => ({updateFishPreference: save}));

const snapshot = { id:'fish-instant-btw', recordId:'record-btw', version:1, source:{symbol:'BTWUSDT'},
  buyAt:300000, sell:{at:600000,value:-20}, recordedAt:610000, detectors:[], entryPrice:2, exitPrice:3,
} as unknown as InstantCampaignSnapshot;
const row = {key:'idb:instant-campaign-v1/' + snapshot.id, value:snapshot};
const sync = () => syncInstantCampaign('account-1',snapshot,new AbortController().signal);
const methods = () => http.mock.calls.map(([,init]) => init?.method);
const site = 'https://veil-of-ignorance-ten.vercel.app';
let transport: typeof fetch;
beforeEach(() => { vi.stubGlobal('window', new EventTarget()); http.mockReset(); save.mockReset(); __resetAccountSyncTransportForTests();
  transport = createAuthFetch(http, 30_000, site);
  save.mockImplementation(async (_key, update) => update({input:snapshot,snapshot})); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('recovers a gateway fetch failure, checks the original archive key and confirms one direct insert', async () => {
  http.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([row], {status:201}));
  await sync();
  expect(methods()).toEqual(['GET','GET','POST']);
  const urls = http.mock.calls.map(([url]) => new URL(String(url)));
  expect(urls.map(url => url.origin)).toEqual([site, AUTH_BACKEND_ORIGIN, AUTH_BACKEND_ORIGIN]);
  expect(urls[1].search).toBe(urls[0].search);
  expect(http.mock.calls[1][1]?.credentials).toBe('omit');
  expect(new Headers(http.mock.calls[1][1]?.headers).has('x-veil-instant-campaign')).toBe(false);
  expect(await save.mock.results[0].value).toMatchObject({synced:true});
});

it('leaves an uncertain POST pending, then confirms the committed winner without another insert', async () => {
  http.mockResolvedValueOnce(Response.json([])).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(sync()).rejects.toThrow('Failed to fetch');
  expect(methods()).toEqual(['GET','POST']);
  expect(save).not.toHaveBeenCalled();
  http.mockResolvedValueOnce(Response.json([row]));
  await sync();
  expect(methods()).toEqual(['GET','POST','GET']);
  expect(new URL(String(http.mock.calls[2][0])).origin).toBe(AUTH_BACKEND_ORIGIN);
  expect(await save.mock.results[0].value).toMatchObject({synced:true});
});

it('acknowledges the exact account and archive after a lost response without writing again', async () => {
  http.mockResolvedValueOnce(Response.json([row]));
  await sync();
  const url = new URL(String(http.mock.calls[0][0]));
  expect(url.searchParams.get('user_id')).toBe('eq.account-1');
  expect(url.searchParams.get('key')).toBe('eq.' + row.key);
  expect(methods()).toEqual(['GET']);
  expect(await save.mock.results[0].value).toMatchObject({ synced:true, snapshot });
});
it('accepts a slow confirmed insert and submits the immutable archive once', async () => {
  vi.useFakeTimers();
  http.mockResolvedValueOnce(Response.json([])).mockImplementationOnce(async () => {
    await new Promise(resolve => setTimeout(resolve, 85_000));
    return Response.json([row], {status:201});
  });
  const pending = sync();
  await vi.advanceTimersByTimeAsync(85_001); await pending;
  expect(methods()).toEqual(['GET','POST']);
  expect(new Headers(http.mock.calls[1][1]?.headers).get('prefer')).toContain('resolution=ignore-duplicates');
  expect(save).toHaveBeenCalledOnce();
});
it('recovers the winning record when another tab inserts after the initial check', async () => {
  http.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([], {status:201}))
    .mockResolvedValueOnce(Response.json([{...row,value:{...snapshot,exitPrice:4}}]));
  await sync();
  expect(methods()).toEqual(['GET','POST','GET']);
  expect(await save.mock.results[0].value).toMatchObject({synced:true,snapshot:{exitPrice:4}});
});
it('keeps local evidence pending when the read fails or returns another record', async () => {
  http.mockResolvedValueOnce(Response.json({message:'permission denied'},{status:403}))
    .mockResolvedValueOnce(Response.json([{...row,value:{...snapshot,recordId:'another'}}]));
  await expect(sync()).rejects.toThrow('permission denied');
  await expect(sync()).rejects.toThrow('无法核验');
  expect(methods()).toEqual(['GET','GET']);
  expect(save).not.toHaveBeenCalled();
});
