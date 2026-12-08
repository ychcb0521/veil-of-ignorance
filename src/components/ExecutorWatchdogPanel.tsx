import { useCallback, useEffect, useState } from 'react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { formatUTC8 } from '@/lib/timeFormat';
import { FishSettingsHelp } from './FishSettingsHelp';
import { PaperWatchdogPanel } from './PaperWatchdogPanel';
import { newWatchdogToken, readWatchdogCloud, registerWatchdog, watchdogEmail, watchdogExecutorConfig, type ExecutorWatchdogCloud } from '@/lib/fish/executorWatchdog';

type Follow = ReturnType<typeof useUsdtFollow>;
const stateText = { ok: '正常', down: '已报失联', fault: '已报异常' } as const;

/** executor-watchdog-v1：执行端每分钟向云端报心跳，失联或异常时由云端直接发邮件。 */
export function ExecutorWatchdogPanel({ follow }: { follow: Follow }) {
  const owner = follow.owner;
  const local = follow.watchdog;
  const [cloud, setCloud] = useState<ExecutorWatchdogCloud | null | undefined>();
  const [recipient, setRecipient] = useState('');
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const refresh = useCallback(async () => {
    if (!owner) return;
    try {
      const row = await readWatchdogCloud(owner);
      setCloud(row);
      if (row?.recipient) setRecipient(previous => previous || row.recipient);
    } catch (error) { setIssue(error instanceof Error ? error.message : '云端看门狗状态读取失败'); }
  }, [owner]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const change = async (enabled: boolean) => {
    if (!owner || busy) return;
    if (enabled && !watchdogEmail(recipient)) { setIssue('请填写有效的收件邮箱'); return; }
    setBusy(true); setIssue('');
    const signal = AbortSignal.timeout(30_000);
    try {
      if (enabled) {
        const { token, hash } = await newWatchdogToken();
        await registerWatchdog(hash, recipient, true);
        await follow.configureWatchdog(watchdogExecutorConfig(owner, token), signal);
      } else {
        await follow.configureWatchdog(null, signal).catch(() => undefined);
        const { hash } = await newWatchdogToken();
        await registerWatchdog(hash, cloud?.recipient || recipient || 'off@invalid.example', false);
      }
      await refresh();
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '看门狗设置失败');
    } finally { setBusy(false); }
  };
  if (!follow.connected) return null;
  if (!local) return <p className="px-2 pb-1 text-[10px] text-muted-foreground">云端看门狗：请先切换到 1048 及以后的本机执行端。</p>;
  const on = !!cloud?.enabled && local.configured;
  const time = (at?: number | string | null) => at ? formatUTC8(typeof at === 'string' ? Date.parse(at) : at).slice(5, 19) : '无';
  return <div className="space-y-1 px-2 pb-2 text-[11px]" aria-label="云端看门狗">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">云端看门狗</span>
      <FishSettingsHelp label="云端看门狗说明"><p>执行端每分钟报一次心跳。超过 3 分钟没有心跳，或持仓止损未确认、等人工超过 5 分钟、网页断开超过 3 分钟、币安拒绝签名请求时，
        云端直接发邮件；恢复后再发一封。只报警，不下单。</p></FishSettingsHelp>
      <span className={on ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>{on ? '已开启' : '未开启'}</span>
      {on && <span className="text-muted-foreground">执行端上报 {time(local.lastBeatAt)} · 云端收到 {time(cloud?.last_beat_at)} · {stateText[cloud!.notified_state]}</span>}
      <input type="email" value={recipient} onChange={event => setRecipient(event.target.value)} placeholder="报警收件邮箱"
        aria-label="看门狗报警收件邮箱" className="h-6 w-56 rounded border bg-background px-1.5" disabled={busy}/>
      <button type="button" className="rounded border px-2 py-0.5 disabled:opacity-50" disabled={busy} onClick={() => void change(true)}>
        {on ? '更新并换新令牌' : '开启'}</button>
      {(on || cloud?.enabled || local.configured) && <button type="button" className="rounded border px-2 py-0.5 disabled:opacity-50" disabled={busy}
        onClick={() => void change(false)}>关闭</button>}
    </div>
    {local.lastError && <p role="status" className="text-amber-600 dark:text-amber-400">{local.lastError}</p>}
    {cloud?.last_mail_error && <p role="status" className="text-amber-600 dark:text-amber-400">上次报警邮件未发出：{cloud.last_mail_error}</p>}
    {issue && <p role="alert" className="text-destructive">{issue}</p>}
    <PaperWatchdogPanel defaultRecipient={cloud?.recipient || recipient}/>
  </div>;
}
