/**
 * 云端看门狗发信中转（watchdog-mail-relay-v1）。
 * 【用户要求】2026-12-12「工程师去修」：云端看门狗因 Supabase Vault 缺 resend_api_key 一封邮件都没发出；
 * 本站服务器已配好 Resend 密钥与发件人，看门狗改由本站代发，不需要再在 Supabase 存一份密钥。
 *
 * 鉴权不用新增共享机密：看门狗每封信在数据库生成一个一次性随机令牌（64 位十六进制、244 位随机），只经 HTTPS 传给本接口；
 * 本接口拿令牌调 Supabase 函数 watchdog_mail_claim_v1 领取这封信（收件人、标题、正文都由数据库决定，5 分钟内有效、只能领一次），
 * 再用本站的 RESEND_API_KEY / MAIL_FROM 发出。猜不到令牌就领不到信；即使令牌泄露，也只能把同一封信发给原收件人一次。
 *
 * 环境变量（部署已有）：RESEND_API_KEY、MAIL_FROM、VITE_SUPABASE_URL、VITE_SUPABASE_PUBLISHABLE_KEY。
 * 文件保持自包含：Vercel 按 ESM 直接运行，不解析应用内的路径别名。
 */
export const WATCHDOG_MAIL_RELAY_VERSION = 'watchdog-mail-relay-v1';
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const WINDOW_MS = 60_000;
const WINDOW_LIMIT = 60;

export interface WatchdogMailEnv {
  RESEND_API_KEY?: string; MAIL_FROM?: string; VITE_SUPABASE_URL?: string; VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}
type Fetch = typeof fetch;
interface ClaimedMail { to?: unknown; subject?: unknown; text?: unknown }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(v.trim());

/** What is missing on the server side (empty = ready). Never echoes secret values. */
export function watchdogMailServerProblem(env: WatchdogMailEnv): string {
  if (!env.RESEND_API_KEY) return '服务器未配置 RESEND_API_KEY';
  if (!env.MAIL_FROM || !/@/.test(env.MAIL_FROM)) return '服务器未配置发件人 MAIL_FROM';
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY) return '服务器缺少 Supabase 地址或公开密钥';
  return '';
}

let window_: number[] = [];
function overLimit(now: number): boolean {
  window_ = window_.filter(at => now - at < WINDOW_MS);
  if (window_.length >= WINDOW_LIMIT) return true;
  window_.push(now); return false;
}
/** Test hook: forget the in-memory rate window. */
export function resetWatchdogMailRelay() { window_ = []; }

/** GET: whether the relay is configured (no secrets, no mail). */
export function handleWatchdogMailStatus(env: WatchdogMailEnv): Response {
  const problem = watchdogMailServerProblem(env);
  return json(200, { version: WATCHDOG_MAIL_RELAY_VERSION, ready: !problem, ...(problem ? { error: problem } : {}) });
}

/** POST {token}: claim the one mail the database queued for this token and send it. */
export async function handleWatchdogMail(request: Request, env: WatchdogMailEnv, request_: Fetch = fetch, now = Date.now()): Promise<Response> {
  const problem = watchdogMailServerProblem(env);
  if (problem) return json(503, { error: problem });
  const body = await request.json().catch(() => null) as { token?: unknown } | null;
  const token = typeof body?.token === 'string' ? body.token : '';
  if (!/^[0-9a-f]{64}$/.test(token)) return json(400, { error: '令牌无效' });
  if (overLimit(now)) return json(429, { error: '中转请求过于频繁' });
  let mail: ClaimedMail | null;
  try {
    const response = await request_(env.VITE_SUPABASE_URL!.replace(/\/$/, '') + '/rest/v1/rpc/watchdog_mail_claim_v1', {
      method: 'POST',
      headers: { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY!, Authorization: 'Bearer ' + env.VITE_SUPABASE_PUBLISHABLE_KEY!, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return json(502, { error: `领取邮件失败（数据库 ${response.status}）` });
    mail = await response.json().catch(() => null) as ClaimedMail | null;
  } catch { return json(502, { error: '暂时无法连接数据库领取邮件' }); }
  if (!mail || !isEmail(mail.to) || typeof mail.subject !== 'string' || !mail.subject.trim() || typeof mail.text !== 'string' || !mail.text)
    return json(404, { error: '令牌已失效或已使用' });
  let response: Response;
  try {
    response = await request_(RESEND_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [mail.to.trim()], subject: mail.subject.trim().slice(0, 300), text: mail.text.slice(0, 100_000) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch { return json(502, { error: 'Resend 暂时无法连接' }); }
  if (response.ok) {
    const sent = await response.json().catch(() => ({})) as { id?: unknown };
    return json(200, { ok: true, id: typeof sent.id === 'string' ? sent.id : undefined });
  }
  const detail = await response.json().catch(() => null) as { message?: unknown } | null;
  const message = typeof detail?.message === 'string' ? detail.message.slice(0, 200) : '';
  return json(response.status === 429 ? 429 : 502, { error: `Resend 拒绝发送（${response.status}）` + (message ? '：' + message : '') });
}

const runtimeEnv = (): WatchdogMailEnv => (globalThis as { process?: { env: WatchdogMailEnv } }).process?.env ?? {};
export function GET() { return handleWatchdogMailStatus(runtimeEnv()); }
export function POST(request: Request) { return handleWatchdogMail(request, runtimeEnv()); }
