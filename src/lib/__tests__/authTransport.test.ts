import { afterEach, expect, it, vi } from 'vitest';
import { AUTH_REQUEST_TIMEOUT_MS, AUTH_TOKEN_TIMEOUT_MS, AuthActionTimeout, boundedAuthAction, createAuthFetch } from '../authTransport';
afterEach(()=>vi.useRealTimers());
const url='https://example.supabase.co/auth/v1/token?grant_type=password';
it('aborts a stalled connection and settles even when the fetch implementation ignores cancellation',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn<typeof fetch>(()=>new Promise<Response>(()=>{})),request=createAuthFetch(fetcher)(url,{method:'POST'});
 const assertion=expect(request).rejects.toThrow('45 秒');await vi.advanceTimersByTimeAsync(AUTH_TOKEN_TIMEOUT_MS);await assertion;
 expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
});
it('the timeout covers stalled response bodies, while successful JSON remains unchanged',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn<typeof fetch>(async()=>({status:200,headers:new Headers(),arrayBuffer:()=>new Promise(()=>{})}) as Response);
 const request=createAuthFetch(fetcher)(url),assertion=expect(request).rejects.toThrow('登录服务');await vi.advanceTimersByTimeAsync(AUTH_REQUEST_TIMEOUT_MS);await assertion;
 const working=createAuthFetch(vi.fn<typeof fetch>(async()=>new Response('{"access_token":"test-only"}',{status:200,headers:{'Content-Type':'application/json'}})));
 expect(await (await working(url)).json()).toEqual({access_token:'test-only'});
});
it('preserves server rejection responses and does not impose the auth timeout on database requests',async()=>{
 const reply=new Response('{"msg":"Invalid login credentials"}',{status:400}),fetcher=vi.fn<typeof fetch>(async()=>reply),request=createAuthFetch(fetcher);
 const denied=await request(url);expect(denied.status).toBe(400);expect(await denied.json()).toEqual({msg:'Invalid login credentials'});
 const database=new Response('[]'),dbFetcher=vi.fn<typeof fetch>(async()=>database);
 expect(await createAuthFetch(dbFetcher)('https://example.supabase.co/rest/v1/profiles')).toBe(database);
});
it.each(['fish-capture-blacklist.v1','fish-capture-exclusions.v1'])('reads %s through the site gateway and retries a failed gateway on the direct route', async key => {
 const origin='https://veil-of-ignorance-ten.vercel.app';
 const url=`https://elynuzxnvjzypjgzkemc.supabase.co/rest/v1/user_sim_state?key=not.like.idb%3A*&key=in.(${key})`;
 const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(Response.json([{value:['RE']}]));
 const reply=await createAuthFetch(fetcher,1000,origin)(url);
 expect(await reply.json()).toEqual([{value:['RE']}]);
 expect(fetcher.mock.calls.map(([target])=>String(target))).toEqual([origin+'/instant-campaign-api'+new URL(url).search,url]);
});

const settingsSite = 'https://www.veilofignorance.tech';
const settingsDb = 'https://elynuzxnvjzypjgzkemc.supabase.co/rest/v1/user_sim_state';
const monitorKeys = 'fish-instant-monitor-settings.v2,fish-instant-monitor-settings.v1';
const settingRead = (keys: string) => settingsDb + '?select=key%2Cvalue%2Cupdated_at&key=not.like.idb%3A%25&user_id=eq.owner&key=in.(' + keys + ')';
it.each([monitorKeys,...[10,11].map(n=>Array.from({length:n},(_,i)=>'fish-instant-monitor-settings.v'+(n-i)).join(',')),'fish-account-settings.v1,fish_notify_v1,fish_mail_transport_v1'])('正式域名跨域取不到 %s 时能从站内核对，保留账号和两条 key 过滤', async keys => {
  const upstream = settingRead(keys);
  const gateway = settingsSite + '/instant-campaign-api' + new URL(upstream).search;
  const row = {key:keys.split(',')[0],value:{plan:{label:'监测_20261221_B'}}};
  const fetcher = vi.fn<typeof fetch>(async input => {
    if (String(input) !== gateway) throw new TypeError('Failed to fetch');
    return Response.json([row]);
  });
  const result = await createAuthFetch(fetcher,undefined,settingsSite)(upstream, {headers:{Authorization:'Bearer fixture'}});
  expect(await result.json()).toEqual([row]);
  const [,init] = fetcher.mock.calls[0];
  expect(init).toMatchObject({cache:'no-store',credentials:'omit'});
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture');
});
it('设置核对遇到网页或超时切回直连，拒绝和外部取消不重放',async()=>{
  const upstream = settingRead(monitorKeys);
  const gateway = settingsSite + '/instant-campaign-api' + new URL(upstream).search;
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('<html>',{headers:{'content-type':'text/html'}}))
    .mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json({}, {status:401}));
  const read = createAuthFetch(fetcher,undefined,settingsSite);
  expect(await (await read(upstream)).json()).toEqual([]);
  expect((await read(upstream)).status).toBe(401);
  await expect(read(upstream,{signal:AbortSignal.abort()})).rejects.toMatchObject({name:'AbortError'});
  expect(fetcher.mock.calls.map(([input])=>input)).toEqual([gateway,upstream,gateway]);
  vi.useFakeTimers();
  fetcher.mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValueOnce(Response.json([]));
  const pending = read(upstream);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await (await pending).json()).toEqual([]);
  expect(fetcher.mock.calls.slice(3).map(([input])=>input)).toEqual([gateway,upstream]);
});
it('设置读取空响应体不等于核对通过，本站缺失正文后回源，只有 JSON 空列表才表示没有设置', async()=>{
  const upstream = settingRead(monitorKeys);
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null,{status:200}))
    .mockResolvedValueOnce(Response.json([])).mockImplementation(async()=>new Response(null,{status:204}));
  const read = createAuthFetch(fetcher,undefined,settingsSite);
  expect(await (await read(upstream)).json()).toEqual([]);
  await expect(read(upstream)).rejects.toThrow('设置');
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it('仅指定生产项目、域名与持仓或整批设置 GET 可走站内读取',async()=>{
  const url = settingRead(monitorKeys);
  const fetcher = vi.fn<typeof fetch>(async()=>Response.json([]));
  for(const [site,target,method] of [
    [settingsSite,url,'POST'],[settingsSite,url,'PATCH'],[settingsSite,settingRead('other'),'GET'],
    [settingsSite,url.replace('elynuzxnvjzypjgzkemc','other'),'GET'],[settingsSite+'.example.net',url,'GET'],
    [settingsSite,url.replace('user_id=eq.owner&',''),'GET'],
  ]){
    await createAuthFetch(fetcher,undefined,site)(target,{method});
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(target);
  }
  expect(fetcher).toHaveBeenCalledTimes(6);
});
it('ends SDK steps that never settle and clears timers after success',async()=>{
 vi.useFakeTimers();const request=boundedAuthAction(()=>new Promise(()=>{}),100),assertion=expect(request).rejects.toBeInstanceOf(AuthActionTimeout);
 await vi.advanceTimersByTimeAsync(100);await assertion;
 expect(await boundedAuthAction(async()=>42)).toBe(42);expect(vi.getTimerCount()).toBe(0);
});
it('accepts a normal response after 17s instead of cancelling a working slow connection',async()=>{
 vi.useFakeTimers();
 const fetcher=vi.fn<typeof fetch>(()=>new Promise<Response>(resolve=>setTimeout(()=>resolve(new Response('{"msg":"Invalid login credentials"}',{status:400})),17_000)));
 const request=boundedAuthAction(async()=>{
  const response=await createAuthFetch(fetcher)(url);
  // The SDK may still need to read/interpret the reply and update its session.
  await new Promise(resolve=>setTimeout(resolve,14_000));
  return {status:response.status,body:await response.json()};
 });
 await vi.advanceTimersByTimeAsync(31_000);
 expect(await request).toEqual({status:400,body:{msg:'Invalid login credentials'}});
 expect(fetcher).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
});
it('reports the actual configured deadline and keeps a stalled body bounded',async()=>{
 vi.useFakeTimers();
 const fetcher=vi.fn<typeof fetch>(async()=>({status:200,headers:new Headers(),arrayBuffer:()=>new Promise(()=>{})}) as Response);
 const request=createAuthFetch(fetcher,2_000)(url),assertion=expect(request).rejects.toThrow('2 秒内未完成响应');
 await vi.advanceTimersByTimeAsync(2_000);await assertion;
 expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
});
