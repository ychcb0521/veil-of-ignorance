// 【用户要求】2026-12-12「进入新鱼之后，立马发邮件。一个信号只发一次。」new-fish-mail-v1
import { describe, expect, it, vi } from 'vitest';
import type { TradeSignal } from '@/lib/signalLibrary';
import { FISH_MAIL_SERVER, type FishNotifyConfig } from '../notify';
import { composeNewFishEmail, createNewFishMailer, newFishCatchKey, type NewFishMailerDeps } from '../newFishMail';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));

const NOW = Date.UTC(2026, 11, 12, 10, 0);
const fish = (symbol = 'DOODUSDT', timeMs = NOW - 60_000): TradeSignal => ({ id: symbol, symbol, timeMs, timeLabel: '', fallbackZone: '' } as TradeSignal);
const config = (patch: Partial<FishNotifyConfig> = {}): FishNotifyConfig => ({ transport: FISH_MAIL_SERVER, enabled: true, emails: ['a@example.com', 'b@example.com'],
  serviceId: '', templateId: '', publicKey: '', ...patch } as FishNotifyConfig);

/** 云端 fish_catch_mail 主键 (owner, catch_key) 的内存替身：同一个键只给第一个抢占者。 */
function cloud() {
  const claimed = new Set<string>(), sent = new Set<string>();
  return { claimed, sent, claim: vi.fn(async (key: string) => !claimed.has(key) && !!claimed.add(key)), markSent: vi.fn(async (key: string) => { sent.add(key); }) };
}
function device(shared: ReturnType<typeof cloud>, patch: Partial<NewFishMailerDeps> = {}, cfg = config()) {
  const outbox: { to: string[]; subject: string }[] = [];
  const send = vi.fn(async (content: { subject: string }, c: FishNotifyConfig, onRecipient: (r: string) => void) => {
    outbox.push({ to: [...c.emails], subject: content.subject }); c.emails.forEach(onRecipient); return true;
  });
  const mail = createNewFishMailer({ config: () => cfg, claim: shared.claim, markSent: shared.markSent, send, now: () => NOW,
    sleep: async () => undefined, quotaPrefix: 'test-new-fish:', ...patch });
  return { mail, outbox, send };
}
const live = () => new AbortController().signal;

describe('new-fish-mail-v1', () => {
  it('sends one mail to every recipient as soon as the fish enters 新鱼', async () => {
    const shared = cloud(), a = device(shared);
    await expect(a.mail(fish(), NOW - 1_000, live())).resolves.toBe('sent');
    expect(a.outbox).toEqual([{ to: ['a@example.com', 'b@example.com'], subject: 'DOODUSDT · 新鱼已进入列表' }]);
    expect(shared.sent.has(newFishCatchKey(fish()))).toBe(true);
  });
  it('a second device that loses the cloud claim does not send', async () => {
    const shared = cloud(), a = device(shared), b = device(shared);
    expect(await a.mail(fish(), NOW, live())).toBe('sent');
    expect(await b.mail(fish(), NOW, live())).toBe('claimed-elsewhere');
    expect(b.send).not.toHaveBeenCalled();
    expect(a.outbox.length + b.outbox.length).toBe(1);
  });
  it('the same signal is mailed once: a repeat entry, a concurrent call or a seat re-capture does not resend', async () => {
    const shared = cloud(), a = device(shared);
    const [first, concurrent] = await Promise.all([a.mail(fish(), NOW, live()), a.mail(fish(), NOW, live())]);
    expect([first, concurrent]).toEqual(['sent', 'duplicate']);
    expect(await a.mail({ ...fish(), seatAttempt: 2 } as TradeSignal, NOW, live())).toBe('duplicate');
    expect(await device(shared).mail(fish(), NOW, live())).toBe('claimed-elsewhere');
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(await a.mail(fish('OTHERUSDT'), NOW, live())).toBe('sent');
  });
  it('does not send when the fish entered more than 30 minutes ago', async () => {
    const shared = cloud(), a = device(shared);
    expect(await a.mail(fish(), NOW - 31 * 60_000, live())).toBe('stale');
    expect(await a.mail(fish('OLDUSDT', NOW - 2 * 60 * 60_000), undefined, live())).toBe('stale');
    expect(shared.claim).not.toHaveBeenCalled();
    expect(a.send).not.toHaveBeenCalled();
  });
  it('does not send when the switch is off or there is no recipient', async () => {
    const shared = cloud();
    const off = device(shared, {}, config({ enabled: false })), empty = device(shared, {}, config({ emails: [] }));
    expect(await off.mail(fish(), NOW, live())).toBe('off');
    expect(await empty.mail(fish(), NOW, live())).toBe('missing');
    expect(shared.claim).not.toHaveBeenCalled();
    expect(off.send).not.toHaveBeenCalled();
    expect(empty.send).not.toHaveBeenCalled();
  });
  it('retries only the recipients that failed, keeping its own claim', async () => {
    const shared = cloud();
    let round = 0;
    const outbox: string[] = [];
    const a = device(shared, { send: async (_content, c, onRecipient) => {
      round++;
      for (const to of c.emails) { if (round === 1 && to === 'b@example.com') return false; outbox.push(to); onRecipient(to); }
      return true;
    } });
    expect(await a.mail(fish(), NOW, live())).toBe('sent');
    expect(outbox).toEqual(['a@example.com', 'b@example.com']);
    expect(shared.claim).toHaveBeenCalledTimes(1);
  });
  it('builds the mail from the signal', () => {
    const content = composeNewFishEmail(fish(), NOW);
    expect(content.message).toContain('标的名称　DOODUSDT');
    expect(content.message).toContain('每个信号只发一次');
  });
});
