// @vitest-environment node
// 【用户要求】2026-12-12 云端看门狗改由本站服务器代发（watchdog-mail-relay-v1）。Vercel 上按 Node 运行，这里也用 Node 环境测。
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { handleWatchdogMail, handleWatchdogMailStatus, resetWatchdogMailRelay, watchdogMailServerProblem, type WatchdogMailEnv } from '../../../api/watchdog-mail';

const env: WatchdogMailEnv = {
  RESEND_API_KEY: 're_test', MAIL_FROM: '无知之幕 <notify@veilofignorance.tech>',
  VITE_SUPABASE_URL: 'https://db.example/', VITE_SUPABASE_PUBLISHABLE_KEY: 'anon',
};
const TOKEN = 'a'.repeat(64);
const post = (body: unknown) => new Request('https://www.veilofignorance.tech/api/watchdog-mail', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const mail = { to: 'owner@example.com', subject: '⚠️ 无知之幕执行端失联', text: '执行端最后一次心跳…' };
function upstream(claimed: unknown, resend: Response = new Response('{"id":"re-1"}')) {
  return vi.fn<typeof fetch>(async (url, init) => {
    if (String(url) === 'https://db.example/rest/v1/rpc/watchdog_mail_claim_v1') {
      expect((init?.headers as Record<string, string>).apikey).toBe('anon');
      expect(JSON.parse(String(init?.body))).toEqual({ p_token: TOKEN });
      return new Response(JSON.stringify(claimed));
    }
    expect(String(url)).toBe('https://api.resend.com/emails');
    return resend.clone();
  });
}
beforeEach(() => resetWatchdogMailRelay());

it('sends exactly the mail the database queued for the token, from the site sender', async () => {
  const fetcher = upstream(mail);
  const response = await handleWatchdogMail(post({ token: TOKEN }), env, fetcher);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, id: 're-1' });
  const [, init] = fetcher.mock.calls[1];
  expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
  expect(JSON.parse(String(init?.body))).toEqual({ from: env.MAIL_FROM, to: ['owner@example.com'], subject: mail.subject, text: mail.text });
});

it('never sends without a valid, unclaimed token or server configuration, and never echoes secrets', async () => {
  const fetcher = upstream(null);
  expect((await handleWatchdogMail(post({ token: 'short' }), env, fetcher)).status).toBe(400);
  expect((await handleWatchdogMail(post({ token: TOKEN, to: 'evil@example.com' }), env, fetcher)).status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const missing = await handleWatchdogMail(post({ token: TOKEN }), { ...env, RESEND_API_KEY: '' }, fetcher);
  expect(missing.status).toBe(503);
  expect(await missing.text()).not.toContain('re_test');
  expect(watchdogMailServerProblem({ ...env, MAIL_FROM: 'x' })).toContain('MAIL_FROM');
  expect(await handleWatchdogMailStatus(env).json()).toEqual({ version: 'watchdog-mail-relay-v1', ready: true });
  expect(JSON.stringify(await handleWatchdogMailStatus({ ...env, RESEND_API_KEY: '' }).json())).not.toContain('re_test');
});

it('passes Resend refusals back so the receipt records them', async () => {
  const refused = await handleWatchdogMail(post({ token: TOKEN }), env, upstream(mail, new Response('{"message":"domain not verified"}', { status: 403 })));
  expect(refused.status).toBe(502);
  expect((await refused.json()).error).toBe('Resend 拒绝发送（403）：domain not verified');
});

it('rate-limits junk requests', async () => {
  const fetcher = upstream(null);
  for (let i = 0; i < 60; i++) await handleWatchdogMail(post({ token: TOKEN }), env, fetcher, 1000);
  expect((await handleWatchdogMail(post({ token: TOKEN }), env, fetcher, 1000)).status).toBe(429);
});

it('migration keeps the direct Resend path when Vault is configured and only adds objects', () => {
  const sql = readFileSync(new URL('../../../supabase/migrations/20261212120000_watchdog_mail_relay.sql', import.meta.url), 'utf8');
  expect(sql).not.toMatch(/\b(drop|rename|alter\s+column)\b/i);
  expect(sql).not.toMatch(/re_[A-Za-z0-9]{8,}/);
  expect(sql).toContain("url := 'https://api.resend.com/emails'");
  expect(sql).toContain("'https://www.veilofignorance.tech/api/watchdog-mail'");
  expect(sql).not.toContain('if problem is not null then return; end if;');
  for (const tick of ['executor_watchdog_tick', 'paper_watchdog_tick']) expect(sql).toContain(`create or replace function public.${tick}()`);
  expect(sql).toMatch(/claimed_at is null and created_at > now\(\) - interval '5 minutes'/);
  expect(sql).toContain('grant execute on function public.watchdog_mail_claim_v1(text) to anon, authenticated;');
  expect(sql).toContain("revoke all on table watchdog_private.mail_outbox from public, anon, authenticated;");
});
