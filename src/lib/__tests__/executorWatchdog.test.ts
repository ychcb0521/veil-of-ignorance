// @vitest-environment node
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { serveUsdtFollower } from '../../../scripts/usdt-follow-server';
import { createUsdtExchange } from '../../../scripts/usdt-exchange';
import { openUsdtFollowStore } from '../../../scripts/usdt-follow-store';
import { createExecutorWatchdog, validWatchdogConfig, watchdogIncidents, type WatchdogConfig, type WatchdogRow } from '../../../scripts/usdt-watchdog';

const owner = 'c3499739-7004-48fb-b023-e6ed7e3e4ae3';
const config: WatchdogConfig = { url: 'https://elynuzxnvjzypjgzkemc.supabase.co', key: 'sb_publishable_abcdefghijklmnop', owner, token: 'a'.repeat(64) };
const row = (patch: Partial<WatchdogRow> = {}): WatchdogRow => ({ id: 'c1', symbol: 'AKEUSDT', held: true, blocked: false, stopUnconfirmed: false, ...patch });

describe('executor-watchdog-v1 incidents', () => {
  it('waits out short blips before reporting and forgets cleared conditions', () => {
    const since = new Map<string, number>();
    const base = { rows: [row({ stopUnconfirmed: true })], lastPageAt: 0, startedAt: 0 };
    expect(watchdogIncidents({ ...base, now: 0 }, since)).toEqual([]);
    expect(watchdogIncidents({ ...base, now: 60_000, lastPageAt: 60_000 }, since)).toEqual([]);
    const later = watchdogIncidents({ ...base, now: 120_000, lastPageAt: 120_000 }, since);
    expect(later.map(i => i.kind)).toEqual(['stop']);
    expect(watchdogIncidents({ ...base, rows: [row()], now: 180_000, lastPageAt: 180_000 }, since)).toEqual([]);
    expect(since.has('stop:c1')).toBe(false);
  });

  it('reports blocked rows after 5 minutes with stable text', () => {
    const since = new Map<string, number>();
    const input = (now: number, issue: string) => ({ now, rows: [row({ blocked: true, issue })], lastPageAt: now, startedAt: 0 });
    watchdogIncidents(input(0, '12:00:01 第 1 次平仓失败'), since);
    const a = watchdogIncidents(input(300_000, '12:05:01 第 6 次平仓失败'), since);
    const b = watchdogIncidents(input(360_000, '12:06:01 第 7 次平仓失败'), since);
    expect(a).toHaveLength(1);
    expect(a[0].text).toBe(b[0].text);
  });

  it('reports a silent page only while holding, and recent auth failures', () => {
    const since = new Map<string, number>();
    expect(watchdogIncidents({ now: 400_000, rows: [row({ held: false })], lastPageAt: 0, startedAt: 0 }, since)).toEqual([]);
    const held = watchdogIncidents({ now: 400_000, rows: [row()], lastPageAt: 0, startedAt: 0, authFailure: { at: 399_000, text: '-2015' } }, since);
    expect(held.map(i => i.kind).sort()).toEqual(['auth', 'page']);
    expect(watchdogIncidents({ now: 400_000, rows: [], lastPageAt: 0, startedAt: 0, authFailure: { at: 0, text: '-2015' } }, new Map())).toEqual([]);
  });
});

describe('executor-watchdog-v1 config and beat', () => {
  it('accepts only the project url, a matching owner and a hex token', () => {
    expect(validWatchdogConfig(config, owner)).toEqual(config);
    expect(() => validWatchdogConfig({ ...config, url: 'https://evil.example.com' }, owner)).toThrow('地址');
    expect(() => validWatchdogConfig({ ...config, owner: 'x' }, owner)).toThrow('账号');
    expect(() => validWatchdogConfig({ ...config, token: 'short' }, owner)).toThrow('令牌');
    expect(() => validWatchdogConfig(null, owner)).toThrow();
  });

  it('posts the beat to the rpc and records success or refusal', async () => {
    let stored: WatchdogConfig | undefined;
    const fetcher = vi.fn(async (..._args: unknown[]) => new Response('true', { status: 200 }));
    const dog = createExecutorWatchdog({ read: () => stored, write: c => { stored = c; }, build: '1048', clock: () => 5_000,
      input: () => ({ rows: [row()], lastPageAt: 5_000, startedAt: 0 }), fetcher: fetcher as unknown as typeof fetch });
    await dog.beat();
    expect(fetcher).not.toHaveBeenCalled();
    expect(dog.describe().configured).toBe(false);
    dog.configure(config);
    await vi.waitFor(() => { expect(dog.describe().lastError).toBeUndefined(); expect(dog.describe().lastBeatAt).toBe(5_000); });
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(config.url + '/rest/v1/rpc/executor_watchdog_beat');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ p_owner: owner, p_token: config.token, p_beat: { version: 'executor-watchdog-v1', build: '1048', held: 1, incidents: [] } });
    fetcher.mockImplementationOnce(async () => new Response('false', { status: 200 }));
    await dog.beat();
    expect(dog.describe().lastError).toContain('未接受');
    fetcher.mockImplementationOnce(async () => { throw Error('offline'); });
    await dog.beat();
    expect(dog.describe().lastError).toContain('offline');
    dog.configure(undefined);
    expect(dog.describe()).toMatchObject({ configured: false, lastError: undefined });
  });
});

it('旧心跳乱序返回不能覆盖新配对结果，重建执行器读取持久配置',async()=>{
  const store=openUsdtFollowStore(':memory:','isolated',owner);
  try{
    let finish!:(r:Response)=>void;
    const pending=new Promise<Response>(resolve=>finish=resolve);
    const make=(fetcher:typeof fetch)=>createExecutorWatchdog({read:()=>store.local<WatchdogConfig>('executor-watchdog'),
      write:c=>store.setLocal('executor-watchdog',c??null),input:()=>({rows:[],lastPageAt:0,startedAt:0}),build:'1099',fetcher});
    const f=vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json(true));const first=make(f);
    const stale=first.configure(config);const changed={...config,token:'b'.repeat(64)};
    await first.configure(changed);finish(Response.json(false));await stale;
    expect(first.describe().lastError).toBeUndefined();expect(first.describe().lastBeatAt).toBeGreaterThan(0);
    const restarted=make(async()=>Response.json(false));expect(restarted.describe().configured).toBe(true);
    expect(restarted.pairingHash()).toBe(first.pairingHash());await restarted.beat();
    expect(restarted.describe().lastError).toContain('云端未接受心跳');
    await restarted.configure(undefined);expect(make(f).describe().configured).toBe(false);
  }finally{store.close();}
});

describe('executor-watchdog-v1 server command', () => {
  it('stores a valid config only on the execution path, rejects foreign urls, and reports it in the snapshot', async () => {
    const store = openUsdtFollowStore(':memory:', 'synthetic-account', owner);
    const signed = vi.fn(async () => { throw Error('must not call order exchange'); });
    const realFetch = globalThis.fetch;
    const beats: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).startsWith(config.url)) { beats.push(String(input)); return new Response('true', { status: 200 }); }
      return realFetch(input, init);
    });
    const allowedOrigin = 'http://127.0.0.1:49183', token = 'b'.repeat(64);
    const server = serveUsdtFollower({ owner, token, exchange: createUsdtExchange(signed), store, mode: 'one-way', startedAt: Date.now(), allowedOrigin, port: 0 });
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const send = (path: string, body: object) => realFetch(base + path, { method: 'POST',
      headers: { Origin: allowedOrigin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ owner, ...body }) });
    try {
      await send('/api/usdt-follow', { command: 'watchdog-config', config });
      expect(store.local('executor-watchdog')).toBeFalsy();
      const bad = await send('/api/usdt-follow/safe', { command: 'watchdog-config', config: { ...config, url: 'https://evil.example.com' } });
      expect(bad.ok).toBe(false);
      expect(store.local('executor-watchdog')).toBeFalsy();
      const ok = await (await send('/api/usdt-follow/safe', { command: 'watchdog-config', config })).json();
      expect(ok.watchdog).toMatchObject({ version: 'executor-watchdog-v1', configured: true });
      expect(store.local('executor-watchdog')).toEqual(config);
      await vi.waitFor(() => expect(beats).toContain(config.url + '/rest/v1/rpc/executor_watchdog_beat'));
      const off = await (await send('/api/usdt-follow/safe', { command: 'watchdog-config', config: null })).json();
      expect(off.watchdog.configured).toBe(false);
      expect(signed).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      store.close();
    }
  });
});
