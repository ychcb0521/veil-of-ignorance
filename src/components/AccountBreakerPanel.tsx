import { useEffect, useState } from 'react';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { formatUTC8 } from '@/lib/timeFormat';
import { breakerDrawdownText,confirmBreakerReset,verifyBreakerReset,accountBreakerSettings, isAccountBreakerTriggered, type AccountBreakerStatus } from '@/lib/fish/executorBreaker';
import { FishSettingsHelp } from './FishSettingsHelp';

type Follow = ReturnType<typeof useUsdtFollow>;
const time = (at: number) => formatUTC8(at).slice(5, 19);
const text = (value?: number) => value === undefined ? '' : String(value);

/** account-circuit-breaker-v1：当日亏损或权益回撤过线时，执行端自动暂停新开仓和加仓（默认关闭）。 */
export function AccountBreakerPanel({ follow }: { follow: Follow }) {
  const polled = follow.accountBreaker;
  const [latest, setLatest] = useState<AccountBreakerStatus>();
  const [loss, setLoss] = useState<string>();
  const [drawdown, setDrawdown] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  useEffect(() => setLatest(undefined), [polled]);
  if (!follow.connected) return null;
  const state = latest ?? polled;
  if (!state) return <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5 text-[11px] text-muted-foreground">账户熔断：请先切换到 1058 及以后的本机执行端。</div>;
  const lossText = loss ?? text(state.maxLossUsdt), drawdownText = drawdown ?? text(state.maxDrawdownPct);
  const send = async (request: Parameters<Follow['configureBreaker']>[0]) => {
    if (busy) return;
    setBusy(true); setIssue('');
    try {
      const reply = await follow.configureBreaker(request, AbortSignal.timeout(30_000));
      if('reset' in request)verifyBreakerReset(reply.accountBreaker);
      setLatest(reply.accountBreaker);
      setLoss(undefined); setDrawdown(undefined);
    } catch (error) { setIssue(error instanceof Error ? error.message : '账户熔断设置失败'); }
    finally { setBusy(false); }
  };
  const save = (enabled: boolean) => {
    try { void send({ config: accountBreakerSettings(enabled, lossText, drawdownText) }); }
    catch (error) { setIssue(error instanceof Error ? error.message : '账户熔断设置无效'); }
  };
  const changed = lossText !== text(state.maxLossUsdt) || drawdownText !== text(state.maxDrawdownPct);
  const input = 'h-7 w-16 rounded-md border bg-background px-2 text-xs';
  return <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-[11px]" aria-label="账户熔断">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <span className="font-medium text-foreground">账户熔断</span>
        <FishSettingsHelp label="账户熔断说明"><p>执行端每分钟查一次币安账户。当日亏损（北京时间 0 点起全部合约的已实现盈亏、手续费、资金费，含手动下的单；BNB 抵扣的手续费不计）
          达到上限，或账户总权益（含浮亏）比当天基准跌到设定百分比，就自动暂停新开仓和加仓，并发报警邮件。已有仓位的止盈止损和退出照常，不平仓、不撤单。
          当天基准是执行端当天第一次读到的权益。只能在这里手动解除；解除时以当时的亏损和权益为新起点，再亏一个阈值才会再次触发。两条阈值可以只填一条。</p></FishSettingsHelp>
      </div>
      {(() => {
        const triggered = isAccountBreakerTriggered(state);
        return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${triggered ? 'bg-destructive text-destructive-foreground' : state.enabled ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
          {triggered ? '已触发熔断 · 暂停开仓' : state.enabled ? '熔断监控中' : '熔断未开启'}
        </span>;
      })()}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1 text-muted-foreground">当日亏损 ≥<input aria-label="当日亏损上限（USDT）" inputMode="decimal" className={input} value={lossText}
        onChange={event => setLoss(event.target.value)} disabled={busy} placeholder="不用"/>USDT</label>
      <label className="flex items-center gap-1 text-muted-foreground">权益回撤 ≥<input aria-label="权益回撤上限（%）" inputMode="decimal" className={input} value={drawdownText}
        onChange={event => setDrawdown(event.target.value)} disabled={busy} placeholder="不用"/>%</label>
      <div className="ml-auto flex items-center gap-1.5">
        {(!state.enabled || changed) && <button type="button" className="h-7 rounded-md border px-2.5 text-[11px] font-medium hover:bg-muted disabled:opacity-50" disabled={busy}
          onClick={() => save(true)}>{state.enabled ? '保存' : '开启'}</button>}
        {state.enabled && <button type="button" className="h-7 rounded-md border px-2.5 text-[11px] hover:bg-muted disabled:opacity-50" disabled={busy} onClick={() => save(false)}>关闭</button>}
      </div>
    </div>
    {state.enabled && state.checkedAt !== undefined && <p className="text-[10px] text-muted-foreground">
      {time(state.checkedAt)} 当日亏损 {state.lossUsdt} USDT · 权益 {state.equity}{breakerDrawdownText(state.drawdownPct)}</p>}
    {state.tripped && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-[10px] text-destructive" role="status">
      <span>{time(state.tripped.at)} {state.tripped.reason}，已暂停新开仓和加仓{state.tripped.pausedByBreaker ? '' : '（触发前已手动暂停，解除后仍保持暂停）'}</span>
      <button type="button" className="h-6 rounded border bg-background px-2 text-[10px] text-foreground hover:bg-muted disabled:opacity-50" disabled={busy}
        onClick={() => {if(confirmBreakerReset(state))void send({ reset: true });}}>解除熔断</button>
    </div>}
    {state.error && <p role="status" className="text-[10px] text-amber-600 dark:text-amber-400">账户读取失败：{state.error}</p>}
    {issue && <p role="alert" className="text-[10px] text-destructive">{issue}</p>}
  </div>;
}
