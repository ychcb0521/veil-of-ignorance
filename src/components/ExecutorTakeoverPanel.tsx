import { useState } from 'react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { formatUTC8 } from '@/lib/timeFormat';
import { FishSettingsHelp } from './FishSettingsHelp';

type Follow = ReturnType<typeof useUsdtFollow>;
const time = (at: number) => formatUTC8(at).slice(5, 19);

/** executor-exit-takeover-v1：网页断开 2 分钟后由执行端接管退出判定（默认开启）。 */
export function ExecutorTakeoverPanel({ follow }: { follow: Follow }) {
  const state = follow.exitTakeover;
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [optimistic, setOptimistic] = useState<boolean>();
  if (!follow.connected) return null;
  if (!state) return <p className="px-2 pb-1 text-[10px] text-muted-foreground">执行端接管退出判定：请先切换到 1054 及以后的本机执行端。</p>;
  const enabled = optimistic ?? state.enabled;
  const change = async (next: boolean) => {
    if (busy) return;
    setBusy(true); setIssue(''); setOptimistic(next);
    try { await follow.configureTakeover(next, AbortSignal.timeout(30_000)); }
    catch (error) { setOptimistic(undefined); setIssue(error instanceof Error ? error.message : '接管开关设置失败'); }
    finally { setBusy(false); }
  };
  return <div className="space-y-1 px-2 pb-2 text-[11px]" aria-label="执行端接管退出判定">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">执行端接管退出判定</span>
      <FishSettingsHelp label="执行端接管说明"><p>网页断开 2 分钟后，执行端按冻结模板每分钟续算持仓监测。币安上已同时挂好止盈和止损的仓位交给交易所；
        其余仓位策略一旦触发任何卖出，就全仓平，没触发就继续持有。不加仓、不开新仓。网页回来后自动交还。</p></FishSettingsHelp>
      <span className={enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>{enabled ? '已开启' : '已关闭'}</span>
      {state.active && <span className="text-amber-600 dark:text-amber-400">接管中（自 {time(state.since!)}，判定 {state.watching ?? 0} 笔，交易所托管 {state.exchangeProtected ?? 0} 笔）</span>}
      <button type="button" className="rounded border px-2 py-0.5 disabled:opacity-50" disabled={busy} onClick={() => void change(!enabled)}>
        {enabled ? '关闭' : '开启'}</button>
    </div>
    {state.decisions.slice(-5).reverse().map(decision => <p key={decision.id + decision.at} className="text-[10px]">
      {time(decision.at)} {decision.symbol} {decision.note}（信号 {time(decision.signalAt)}）</p>)}
    {state.failures.map(failure => <p key={failure.symbol} role="status" className="text-[10px] text-amber-600 dark:text-amber-400">
      {failure.symbol} 接管判定待重试：{failure.text}</p>)}
    {issue && <p role="alert" className="text-destructive">{issue}</p>}
  </div>;
}
