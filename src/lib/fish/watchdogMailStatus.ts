import { supabase } from '@/integrations/supabase/client';

export type WatchdogMailReceipt = {
  configProblem: 'missing_api_key' | 'missing_sender' | null;
  state: 'disabled' | 'pending' | 'failed' | 'accepted' | 'not_attempted';
  attemptedAt: string | null;
  acceptedAt: string | null;
  providerId: string | null;
  error: string | null;
  /** 2026-12-12 watchdog-mail-relay-v1：当前发信通道（direct＝Supabase 直发 Resend，relay＝本站服务器代发）；旧库无此字段。 */
  transport?: 'direct' | 'relay';
  lastTransport?: 'direct' | 'relay' | null;
};
export type WatchdogMailReceipts = Partial<Record<'live' | 'paper', WatchdogMailReceipt>>;

export async function readWatchdogMailReceipts(signal: AbortSignal): Promise<WatchdogMailReceipts> {
  const {data,error} = await supabase.rpc('watchdog_mail_status_v1' as never).abortSignal(signal);
  if (error) throw Error(error.message);
  return (data ?? {}) as WatchdogMailReceipts;
}

export function watchdogMailLines(r: WatchdogMailReceipt): string[] {
  if (r.state === 'disabled') return ['报警邮件 · 看门狗已关闭'];
  const lines: string[] = [];
  if (r.configProblem === 'missing_api_key') lines.push('报警邮件不可用 · 缺少 Resend 发信密钥');
  if (r.configProblem === 'missing_sender') lines.push('报警邮件不可用 · 缺少有效发件人');
  if (r.transport === 'relay') lines.push('报警邮件通道 · 本站服务器代发');
  if (r.state === 'not_attempted') lines.push('报警邮件 · 暂无发送尝试或回执');
  if (r.state === 'pending') lines.push('报警邮件 · 已排队，等待 Resend 回执');
  if (r.state === 'failed' || (r.state === 'pending' && r.error)) lines.push('最近一次报警邮件 · 发送失败或未获确认' + (r.error ? ' · ' + r.error : ''));
  if (r.acceptedAt) {
    const at = new Date(r.acceptedAt).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false});
    lines.push('最近一次 Resend 接受 · ' + at + ' · 实际送达未核验' + (r.providerId ? ' · 回执 ' + r.providerId : ''));
  }
  return lines;
}
