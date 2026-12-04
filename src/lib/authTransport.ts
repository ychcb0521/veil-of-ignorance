/** Bound auth connection + body reads. Other database/storage requests retain their existing behavior. */
import {authGatewayUrl,instantCampaignGatewayUrl,INSTANT_CAMPAIGN_HEADER,INSTANT_SNAPSHOT_SYNC,productionAuthOrigin} from './authGateway';
import {authServiceFailure} from './authErrorText';
import {fetchLibraryRead} from './libraryReadTransport';
/** The installed SDK serializes a 5xx Response itself instead of reading its
 * JSON body, yielding "{}". Supply a safe message while preserving status,
 * headers and body, so retry/session handling retains its original semantics. */
class DescribedAuthResponse extends Response {
  readonly message:string;
  readonly authCode: string | undefined;
  constructor(body:ArrayBuffer,source:Response){
    super(body.byteLength?body:null,{status:source.status,statusText:source.statusText,headers:source.headers});
    let data:{code?:unknown;error_code?:unknown;message?:unknown;msg?:unknown}|undefined;
    try{data=JSON.parse(new TextDecoder().decode(body));}catch{/* Non-JSON upstream failures still have an HTTP status. */}
    const code = data?.error_code ?? data?.code;
    this.authCode = typeof code === 'string' ? code : undefined;
    this.message=authServiceFailure(source.status,this.authCode,data?.message??data?.msg);
  }
}
// A measured slow connection returned a normal credential response after 17s.
// Keep a finite deadline, with time left for SDK/session persistence afterwards.
class SiteVerificationRequired extends Error {}
export const AUTH_REQUEST_TIMEOUT_MS = 30_000;
export const AUTH_ACTION_TIMEOUT_MS = 45_000;
export class AuthActionTimeout extends Error {
  constructor() { super('登录步骤未能结束。请重新加载登录页后再试；账户和交易数据会保留。'); this.name='AuthActionTimeout'; }
}
export async function boundedAuthAction<T>(action:()=>Promise<T>, timeoutMs=AUTH_ACTION_TIMEOUT_MS):Promise<T> {
  let timer:ReturnType<typeof setTimeout>;
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new AuthActionTimeout()),timeoutMs);});
  try { return await Promise.race([Promise.resolve().then(action),timeout]); }
  finally { clearTimeout(timer!); }
}
export function createAuthFetch(fetcher:typeof fetch=(input,init)=>fetch(input,init),timeoutMs=AUTH_REQUEST_TIMEOUT_MS,siteOrigin=productionAuthOrigin()):typeof fetch {
  let campaignRetryAt = 0;
  let snapshotDirectUntil = 0;
  let probeRefreshRouteUntil = 0;
  const challengeResponse = () => Response.json({
    code: 'SITE_VERIFICATION_REQUIRED',
    message: '站点安全验证待完成。可在新标签页打开本站完成验证，随后会自动重试。',
  }, { status: 403 });
  return async(input,init)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    const parsed = new URL(url);
    const methodName=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase();
    // Library directories and their immutable bodies travel through the same
    // private, no-store site gateway as other authenticated account reads.
    const keys=parsed.searchParams.get('key')??'';
    const capturePreferenceRead = parsed.searchParams.getAll('key').some(filter => /^in\.\(("?)(?:fish-capture-blacklist|fish-capture-exclusions)\.v1\1\)$/.test(filter));
    const libraryRead=methodName==='GET' && (capturePreferenceRead || /idb:(?:fish-(?:quality|mining-library|mining-deletions|library-browse)|pre-entry-(?:monitor|table-clears))/.test(keys));
    const instantHeaders = parsed.pathname === '/rest/v1/user_sim_state' ? new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)) : undefined;
    if (instantHeaders && (libraryRead || instantHeaders.has(INSTANT_CAMPAIGN_HEADER))) {
      const headers = instantHeaders;
      const snapshot = headers.get(INSTANT_CAMPAIGN_HEADER) === INSTANT_SNAPSHOT_SYNC;
      headers.delete(INSTANT_CAMPAIGN_HEADER);
      const gateway = instantCampaignGatewayUrl(url, siteOrigin);
      if (gateway) {
        if(libraryRead)return fetchLibraryRead(fetcher,input,{...init,headers},gateway);
        if (Date.now() < campaignRetryAt) {
          (init?.signal ?? (input instanceof Request ? input.signal : undefined))?.throwIfAborted();
          return challengeResponse();
        }
        const external = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        const direct = async () => {
          try {
            return await fetcher(input, { ...init, headers, cache:'no-store', credentials:'omit' });
          } catch (error) {
            if (!external?.aborted) snapshotDirectUntil = 0;
            throw error;
          }
        };
        if (snapshot && Date.now() < snapshotDirectUntil) return direct();
        const request = input instanceof Request ? new Request(gateway, input) : gateway;
        // Let the browser include its existing same-site verification cookie.
        const readSnapshot = snapshot && methodName === 'GET';
        const timeout = readSnapshot ? AbortSignal.timeout(15_000) : undefined;
        const signal = timeout && external ? AbortSignal.any([timeout,external]) : timeout ?? external;
        let response: Response;
        try {
          response = await fetcher(request, { ...init, headers, signal, cache: 'no-store', credentials: 'same-origin' });
          if (snapshot && response.ok) {
            const body = await response.arrayBuffer();
            response = new Response(body.byteLength ? body : null, {status:response.status, statusText:response.statusText, headers:response.headers});
          }
        } catch (error) {
          if (!snapshot || external?.aborted || (!(error instanceof TypeError) && !timeout?.aborted)) throw error;
          snapshotDirectUntil = Date.now() + 120_000;
          if (readSnapshot) return direct();
          // The write may already have committed. The queue checks the exact account/key before its next insert.
          throw error;
        }
        const challenged = response.headers.get('x-vercel-mitigated') === 'challenge';
        if (snapshot && !challenged && !external?.aborted && [502,503,504].includes(response.status)) {
          snapshotDirectUntil = Date.now() + 120_000;
          if (readSnapshot) { void response.body?.cancel().catch(() => undefined); return direct(); }
        }
        if (challenged || /\btext\/html\b/i.test(response.headers.get('content-type') ?? '')) {
          void response.body?.cancel().catch(() => undefined);
          if (challenged) {
            const delay = Number(response.headers.get('retry-after'));
            campaignRetryAt = Date.now() + 1000 * (delay > 0 && Number.isFinite(delay) ? Math.min(delay, 300) : 30);
            return challengeResponse();
          }
          return Response.json({ message: '云端同步接口返回了网页，请稍后重试。' }, {
            status: response.ok ? 502 : response.status,
          });
        }
        return response;
      }
      return fetcher(input, { ...init, headers });
    }
    if(!parsed.pathname.startsWith('/auth/v1/'))return fetcher(input,init);
    const gateway=authGatewayUrl(url,siteOrigin),method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase();
    // Refresh rotation, signup and OTP requests must never be duplicated by this transport.
    const repeatable=method==='GET'||method==='HEAD'||method==='POST'&&new URL(url).pathname==='/auth/v1/token'&&new URL(url).searchParams.get('grant_type')==='password';
    const refresh = !!gateway && method === 'POST' && parsed.pathname === '/auth/v1/token' && parsed.searchParams.get('grant_type') === 'refresh_token';
    let sentRefreshToGateway = false;
    const controller=new AbortController(),external=init?.signal??(input instanceof Request?input.signal:undefined);
    let expired=false,timer:ReturnType<typeof setTimeout>;
    const abort=()=>controller.abort(external?.reason);
    external?.addEventListener('abort',abort,{once:true});if(external?.aborted)abort();
    const stopped=new Promise<never>((_,reject)=>{
      const fail=()=>reject(expired?new Error(`登录服务在 ${Math.ceil(timeoutMs/1000)} 秒内未完成响应，可能是服务暂时异常或网络连接缓慢，请稍后重试。`):new DOMException('登录请求已取消','AbortError'));
      controller.signal.addEventListener('abort',fail,{once:true});if(controller.signal.aborted)fail();
      timer=setTimeout(()=>{expired=true;controller.abort();},timeoutMs);
    });
    try {
      return await Promise.race([(async()=>{
        const read=async(target:string|URL|Request,routed:boolean)=>{
          const request=input instanceof Request?new Request(typeof target==='string'?target:url,input.clone()):target;
          const response=await fetcher(request,{...init,cache:'no-store',...(routed?{credentials:'same-origin' as const}:{}),...(refresh?{redirect:'error' as const}:{}),signal:controller.signal});
          if (response.headers.get('x-vercel-mitigated') === 'challenge') {
            probeRefreshRouteUntil = 0;
            sentRefreshToGateway = false;
            void response.body?.cancel().catch(() => undefined);
            throw new SiteVerificationRequired('本站安全验证尚未完成。请在新标签页打开本站完成验证，当前页面会自动恢复。');
          }
          if (!routed && refresh && /text\/html/i.test(response.headers.get('content-type') ?? '')) {
            void response.body?.cancel().catch(() => undefined);
            throw Error('登录通道暂不可用，请稍后重试。');
          }
          const body=await response.arrayBuffer();
          if(response.status>=500)return new DescribedAuthResponse(body,response);
          return new Response(body.byteLength?body:null,{status:response.status,statusText:response.statusText,headers:response.headers});
        };
        if(!gateway)return read(input,false);
        // Only choose a different route for a subsequent SDK refresh. Never race or replay a token POST.
        if (refresh && Date.now() < probeRefreshRouteUntil) {
          probeRefreshRouteUntil = 0;
          const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
          const apiKey = headers.get('apikey');
          if (apiKey) {
            const probe = new AbortController();
            const deadline = setTimeout(() => probe.abort(), Math.min(8000, timeoutMs));
            let healthy = false;
            try {
              const health = await fetcher(parsed.origin + '/auth/v1/health', {
                method: 'GET', headers: { apikey: apiKey }, cache: 'no-store', credentials: 'omit',
                redirect: 'error', signal: AbortSignal.any([probe.signal, controller.signal]),
              });
              if (health.ok) healthy = (await health.json()).name === 'GoTrue';
              else await health.body?.cancel();
            } catch { /* The normal same-site route is still available to try. */ }
            finally { clearTimeout(deadline); }
            controller.signal.throwIfAborted();
            if (healthy) return read(input, false);
          }
        }
        let response:Response;
        sentRefreshToGateway = refresh;
        try{response=await read(gateway,true);}
        catch(error){if(error instanceof SiteVerificationRequired||!repeatable||controller.signal.aborted)throw error;return read(input,false);}
        // An Auth error from Supabase already reached the same backend used by
        // the direct route. Replaying it adds load and can mask the original failure.
        if (response instanceof DescribedAuthResponse && response.authCode) return response;
        // A broken gateway gets one alternate route within the same deadline.
        const broken=[404,405,502,503,504].includes(response.status)||response.headers.get('Content-Type')?.includes('text/html');
        if(broken&&repeatable&&!controller.signal.aborted)return read(input,false);
        if(response.headers.get('Content-Type')?.includes('text/html'))throw Error('登录通道暂不可用，请稍后重试。');
        return response;
      })(),stopped]);
    } catch (error) {
      if (sentRefreshToGateway && expired && !external?.aborted) probeRefreshRouteUntil = Date.now() + 120_000;
      throw error;
    } finally { clearTimeout(timer!);external?.removeEventListener('abort',abort); }
  };
}
