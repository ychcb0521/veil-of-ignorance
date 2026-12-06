// 【用户要求】2026-12-06 EmailJS 免费额度用完，捕捞与成交邮件改由本站服务器（Resend，自有域名）发送。
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 'jwt-1' } } })) } },
}));
import {
  FISH_MAIL_SERVER, FISH_MAIL_SERVER_ENDPOINT, EMAILJS_ENDPOINT, fishMailTransportStorageKey, fishNotifyMissing,
  normalizeFishNotify, readFishNotify, saveFishNotify, sendFishEmail,
} from '@/lib/fish/notify';

const ready = { enabled: true, emails: ['a@qq.com'], serviceId: 'service_1', templateId: 'template_1', publicKey: 'pk' };
const content = { subject: '信号通知 1 条', message: 'AAAUSDT', message_html: '<p>AAAUSDT</p>', count: 1 };
beforeEach(() => { localStorage.clear(); });

it('发信方式单独保存：旧版页面写回原设置时不丢「本站发信」，原设置里也不带这一项', () => {
  saveFishNotify({ ...ready, transport: FISH_MAIL_SERVER });
  expect(readFishNotify()).toEqual({ ...ready, transport: FISH_MAIL_SERVER });
  expect(localStorage.getItem(fishMailTransportStorageKey())).toBe(JSON.stringify(FISH_MAIL_SERVER));
  const stored = Object.entries(localStorage).find(([key]) => key.endsWith('fish_notify_v1'))?.[1];
  expect(JSON.parse(stored!)).not.toHaveProperty('transport');
  // 旧版页面只认识原字段：写回时没有 transport 这一项
  saveFishNotify({ ...ready, enabled: false });
  expect(readFishNotify()).toEqual({ ...ready, enabled: false, transport: FISH_MAIL_SERVER });
  // 明确取消才改回 EmailJS
  saveFishNotify({ ...ready, transport: undefined });
  expect(readFishNotify()).toEqual(ready);
  expect(normalizeFishNotify({ ...ready, transport: 'other' })).toEqual(ready);
});

it('本站发信不需要 EmailJS 三个编号，仍需收件邮箱', () => {
  const server = { ...ready, serviceId: '', templateId: '', publicKey: '', transport: FISH_MAIL_SERVER };
  expect(fishNotifyMissing(server)).toBe('');
  expect(fishNotifyMissing({ ...server, emails: [] })).toContain('收件邮箱');
  expect(fishNotifyMissing({ ...ready, publicKey: '' })).toContain('Public Key');
});

it('本站发信：每位收件人单独一封、带登录令牌；限额 429 停止整批；其他错误带服务器原因', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('{"ok":true}'));
  const config = { ...ready, serviceId: '', templateId: '', publicKey: '', emails: ['a@qq.com', 'b@163.com'], transport: FISH_MAIL_SERVER };
  await sendFishEmail(config, content, request);
  expect(request).toHaveBeenCalledTimes(2);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe(FISH_MAIL_SERVER_ENDPOINT);
  expect(url).not.toBe(EMAILJS_ENDPOINT);
  expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer jwt-1');
  const body = JSON.parse(String(init?.body));
  expect(body.to).toBe('a@qq.com');
  expect(JSON.stringify(body)).not.toContain('b@163.com');
  expect(body).toHaveProperty('subject');
  expect(body).toHaveProperty('html');
  expect(JSON.parse(String(request.mock.calls[1][1]?.body)).to).toBe('b@163.com');

  const failing = vi.fn<typeof fetch>(async () => new Response('{"error":"Resend 拒绝发送（403）：domain not verified"}', { status: 502 }));
  await expect(sendFishEmail({ ...config, emails: ['a@qq.com'] }, content, failing)).rejects.toThrow('本站发信失败（502）：Resend 拒绝发送（403）：domain not verified');

  const limited = vi.fn<typeof fetch>(async () => new Response('{"error":"Resend 限额已到"}', { status: 429 }));
  await expect(sendFishEmail(config, content, limited)).rejects.toThrow('本站发信额度暂时用完');
  expect(limited).toHaveBeenCalledTimes(1);
  // EmailJS 的额度记录与本站分开
  await sendFishEmail(ready, content, request);
  expect(request.mock.calls.at(-1)?.[0]).toBe(EMAILJS_ENDPOINT);
}, 15000);

