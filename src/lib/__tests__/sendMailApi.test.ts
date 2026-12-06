// @vitest-environment node
// 【用户要求】2026-12-06 本站服务器发信（Resend）：Vercel 上按 Node 运行，这里也用 Node 环境测。
import { expect, it, vi } from 'vitest';
import { handleMailStatus, handleSendMail, sendMailServerProblem, type SendMailEnv } from '../../../api/send-mail';

const env: SendMailEnv = {
  RESEND_API_KEY: 're_test', MAIL_FROM: '无知之幕 <notify@veilofignorance.tech>', MAIL_ALLOWED_USER_IDS: 'USER-1, user-2',
  VITE_SUPABASE_URL: 'https://db.example/', VITE_SUPABASE_PUBLISHABLE_KEY: 'anon',
};
const post = (body: unknown, token = 'jwt') => new Request('https://www.veilofignorance.tech/api/send-mail', {
  method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
function upstream(user: string | null, resend: Response = new Response('{"id":"m1"}')) {
  return vi.fn<typeof fetch>(async (url, init) => {
    if (String(url) === 'https://db.example/auth/v1/user') {
      expect((init?.headers as Record<string, string>).apikey).toBe('anon');
      return user ? new Response(JSON.stringify({ id: user })) : new Response('{}', { status: 401 });
    }
    return resend.clone();
  });
}

it('服务器：缺配置一律拒绝且不泄露密钥；未登录 401；未开通账号 403', async () => {
  expect(sendMailServerProblem({ ...env, MAIL_ALLOWED_USER_IDS: '' })).toContain('MAIL_ALLOWED_USER_IDS');
  const missing = await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), { ...env, RESEND_API_KEY: '' }, upstream('user-1'));
  expect(missing.status).toBe(503);
  const status = await handleMailStatus(new Request('https://x/api/send-mail'), { ...env, MAIL_FROM: '' });
  expect(await status.json()).toMatchObject({ ready: false });
  expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env, upstream(null))).status).toBe(401);
  expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env, upstream('stranger'))).status).toBe(403);
  const ok = await handleMailStatus(new Request('https://x/api/send-mail', { headers: { Authorization: 'Bearer jwt' } }), env, upstream('user-1'));
  const okBody = await ok.json();
  expect(okBody).toMatchObject({ ready: true });
  expect(JSON.stringify(okBody)).not.toContain('re_test');
});

it('服务器：只发给一位收件人，拒绝逗号群发与空内容；Resend 限额回 429，其他失败回原因', async () => {
  const request = upstream('user-1');
  const sent = await handleSendMail(post({ to: 'a@qq.com', subject: '标题', text: '正文', html: '<p>正文</p>' }), env, request);
  expect(sent.status).toBe(200);
  expect(await sent.json()).toMatchObject({ ok: true, id: 'm1' });
  const [url, init] = request.mock.calls[1];
  expect(url).toBe('https://api.resend.com/emails');
  expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
  expect(JSON.parse(String(init?.body))).toEqual({ from: env.MAIL_FROM, to: ['a@qq.com'], subject: '标题', html: '<p>正文</p>', text: '正文' });

  for (const to of ['a@qq.com,b@qq.com', 'a@qq.com; b@qq.com', ['a@qq.com'], 'bad']) {
    expect((await handleSendMail(post({ to, subject: 's', text: 't' }), env, upstream('user-1'))).status).toBe(400);
  }
  expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's' }), env, upstream('user-1'))).status).toBe(400);
  expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 'x'.repeat(100_001) }), env, upstream('user-1'))).status).toBe(413);

  const limited = await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env,
    upstream('user-1', new Response('{"message":"daily quota"}', { status: 429 })));
  expect(limited.status).toBe(429);
  const rejected = await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env,
    upstream('user-1', new Response('{"message":"domain is not verified"}', { status: 403 })));
  expect(rejected.status).toBe(502);
  expect((await rejected.json()).error).toContain('domain is not verified');
});

it('服务器：同一账号 10 分钟内最多 120 封，防止失控群发', async () => {
  const request = upstream('user-2');
  const at = 5_000_000_000_000;
  for (let i = 0; i < 120; i++) expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env, request, at + i)).status).toBe(200);
  expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env, request, at + 200)).status).toBe(429);
  expect((await handleSendMail(post({ to: 'a@qq.com', subject: 's', text: 't' }), env, request, at + 10 * 60_000 + 1)).status).toBe(200);
});
