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
