/**
 * 本站服务器发信（Resend）。
 * 【用户要求】2026-12-06 EmailJS 免费额度用完，改由本站服务器用自己的域名发信。
 *
 * - 只接受本站已登录账号：用请求里的 Supabase 登录令牌向 Supabase 核对身份。
 * - 只允许 MAIL_ALLOWED_USER_IDS 里列出的账号使用（缺省一律拒绝），防止注册用户借本站群发。
 * - 每次请求只发给一个收件人，邮件之间互不暴露地址。
 * - Resend 密钥只存在 Vercel 环境变量 RESEND_API_KEY，不进代码、不发给浏览器。
 *
 * 环境变量：RESEND_API_KEY、MAIL_FROM（如「无知之幕 <notify@veilofignorance.tech>」）、MAIL_ALLOWED_USER_IDS（逗号分隔账号 ID）、
 * VITE_SUPABASE_URL、VITE_SUPABASE_PUBLISHABLE_KEY（部署已有）。
 *
 * 文件保持自包含：Vercel 按 ESM 直接运行，不解析应用内的路径别名。
 */
export const SEND_MAIL_VERSION = 'server-mail-resend-v1';
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const MAX_SUBJECT = 300;
const MAX_TEXT = 100_000;
const MAX_HTML = 400_000;
const WINDOW_MS = 10 * 60_000;
const WINDOW_LIMIT = 120;

export interface SendMailEnv {
  RESEND_API_KEY?: string; MAIL_FROM?: string; MAIL_ALLOWED_USER_IDS?: string;
  VITE_SUPABASE_URL?: string; VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}
type Fetch = typeof fetch;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(v.trim());
const allowedUsers = (env: SendMailEnv) => new Set((env.MAIL_ALLOWED_USER_IDS ?? '').split(/[\s,]+/).map(v => v.trim().toLowerCase()).filter(Boolean));

/** What is missing on the server side (empty = ready). Never echoes secret values. */
export function sendMailServerProblem(env: SendMailEnv): string {
  if (!env.RESEND_API_KEY) return '服务器未配置 RESEND_API_KEY';
  if (!env.MAIL_FROM || !/@/.test(env.MAIL_FROM)) return '服务器未配置发件人 MAIL_FROM';
  if (!allowedUsers(env).size) return '服务器未配置允许发信的账号 MAIL_ALLOWED_USER_IDS';
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY) return '服务器缺少 Supabase 地址或公开密钥';
  return '';
}

async function signedInUser(request: Request, env: SendMailEnv, request_: Fetch): Promise<string | undefined> {
  const header = request.headers.get('authorization') ?? '';
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (!token) return;
  const response = await request_(env.VITE_SUPABASE_URL!.replace(/\/$/, '') + '/auth/v1/user', {
    headers: { Authorization: 'Bearer ' + token, apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY! },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return;
  const user = await response.json().catch(() => null) as { id?: unknown } | null;
  return typeof user?.id === 'string' ? user.id.toLowerCase() : undefined;
}

const recent = new Map<string, number[]>();
function overLimit(user: string, now: number): boolean {
  const times = (recent.get(user) ?? []).filter(at => now - at < WINDOW_MS);
  if (times.length >= WINDOW_LIMIT) { recent.set(user, times); return true; }
  times.push(now); recent.set(user, times);
  return false;
}

/** GET: whether this account can use the server sender (no secrets returned). */
export async function handleMailStatus(request: Request, env: SendMailEnv, request_: Fetch = fetch): Promise<Response> {
  const problem = sendMailServerProblem(env);
  if (problem) return json(200, { version: SEND_MAIL_VERSION, ready: false, error: problem });
  const user = await signedInUser(request, env, request_).catch(() => undefined);
  if (!user) return json(401, { version: SEND_MAIL_VERSION, ready: false, error: '请先登录本站' });
  if (!allowedUsers(env).has(user)) return json(403, { version: SEND_MAIL_VERSION, ready: false, error: '当前账号未开通本站发信' });
  return json(200, { version: SEND_MAIL_VERSION, ready: true });
}

/** POST {to, subject, text, html}: send one email to one recipient. */
export async function handleSendMail(request: Request, env: SendMailEnv, request_: Fetch = fetch, now = Date.now()): Promise<Response> {
  const problem = sendMailServerProblem(env);
  if (problem) return json(503, { error: problem });
  let user: string | undefined;
  try { user = await signedInUser(request, env, request_); } catch { return json(502, { error: '暂时无法核对登录状态' }); }
  if (!user) return json(401, { error: '登录已失效，请重新登录' });
  if (!allowedUsers(env).has(user)) return json(403, { error: '当前账号未开通本站发信' });
  const body = await request.json().catch(() => null) as { to?: unknown; subject?: unknown; text?: unknown; html?: unknown } | null;
  if (!body || !isEmail(body.to)) return json(400, { error: '收件邮箱无效' });
  if (typeof body.subject !== 'string' || !body.subject.trim() || body.subject.length > MAX_SUBJECT) return json(400, { error: '邮件标题无效' });
  const text = typeof body.text === 'string' ? body.text : '';
  const html = typeof body.html === 'string' ? body.html : '';
  if (!text && !html) return json(400, { error: '邮件内容为空' });
  if (text.length > MAX_TEXT || html.length > MAX_HTML) return json(413, { error: '邮件内容过长' });
  if (overLimit(user, now)) return json(429, { error: '发信过于频繁，请稍后再试' });
  let response: Response;
  try {
    response = await request_(RESEND_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [body.to.trim()], subject: body.subject.trim(), ...(html ? { html } : {}), ...(text ? { text } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch { return json(502, { error: 'Resend 暂时无法连接' }); }
  if (response.ok) {
    const sent = await response.json().catch(() => ({})) as { id?: unknown };
    return json(200, { ok: true, id: typeof sent.id === 'string' ? sent.id : undefined });
  }
  const detail = await response.json().catch(() => null) as { message?: unknown } | null;
  const message = typeof detail?.message === 'string' ? detail.message.slice(0, 200) : '';
  if (response.status === 429) return json(429, { error: 'Resend 限额已到' + (message ? '：' + message : '') });
  return json(502, { error: `Resend 拒绝发送（${response.status}）` + (message ? '：' + message : '') });
}

const runtimeEnv = (): SendMailEnv => (globalThis as { process?: { env: SendMailEnv } }).process?.env ?? {};
export function GET(request: Request) { return handleMailStatus(request, runtimeEnv()); }
export function POST(request: Request) { return handleSendMail(request, runtimeEnv()); }
