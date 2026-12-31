import {useRef, useState} from 'react';
import type {useUsdtFollow} from '@/hooks/useUsdtFollow';
import {formatUTC8} from '@/lib/timeFormat';

type Props = {follow?:ReturnType<typeof useUsdtFollow>; disabled:boolean};
const button='shrink-0 rounded-md border px-3 py-1.5 font-medium disabled:cursor-not-allowed disabled:opacity-50';

export function LiveFundingSettings({follow,disabled}:Props){
  const [confirm,setConfirm]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  const live=follow?.connected && follow.c1319?.version===1 ? follow.c1319 : undefined;
  const writable=follow?.handoff?.authorized && follow.handoff.stage==='active';
  const blocked=disabled || saving || !writable || !live || live.pending;
  async function save(enabled:boolean){
    if(!follow || !live || blocked || lock.current || enabled===live.enabled || (enabled && !confirm))return;
    lock.current=true;
    setSaving(true);
    setError('');
    try{
      await follow.configureFunding(live,enabled,new AbortController().signal);
    }catch(e){
      setError('变更未确认，请核对当前状态。'+(e instanceof Error?e.message:''));
    }finally{
      setConfirm(false);
      lock.current=false;
      setSaving(false);
    }
  }
  return <section aria-label="C 方案自动补款" className="space-y-2 rounded-lg border border-border/60 p-3 text-xs leading-relaxed">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-medium">C 方案自动补款</h4>
        <span role="status" className={live?.enabled?'rounded bg-primary/10 px-1.5 py-0.5 text-primary':'text-muted-foreground'}>
          {!follow?.connected?'执行器未连接':!live?'状态未知':!writable?'本机无执行权':live.enabled?'已开启':'已关闭'}
        </span>
        {live && <span className="text-muted-foreground">UID 尾号 {live.suffix}</span>}
      </div>
      {live && !confirm && <button type="button" className={button+' bg-background hover:bg-muted'} disabled={blocked}
        onClick={()=>live.enabled?void save(false):setConfirm(true)}>
        {saving?'正在保存…':live.enabled?'关闭自动补款':'开启自动补款'}
      </button>}
    </div>
    <p>仅用于 1319 版 A5-C Return373B 固定 3% 的自动首仓。开仓前合约总权益低于 <strong>1,000 USDT</strong> 时，从同账号资金账户划入差额。加仓不补款。</p>
    {follow?.connected && follow.live373===1 && <p className="text-muted-foreground">{follow.digest1344===1?'实盘规则 · 1344，开仓间隔按模板核验':'旧执行器 · 不支持新版实盘设置'}。补款开关仅控制划转。</p>}
    <p className="text-muted-foreground">资金不足或明确划转失败时，按剩余合约权益计算首仓，仍受网页额度和风控限制。结果未明时暂停该次开仓。</p>
    {!follow?.connected ? <p>连接已配对的本机执行器后查看和修改开关。</p>
      : !live ? <p>当前执行器未报告补款状态。请先切换到支持 Return373B 的 1323 版执行器。</p>
      : <>
        <p className="text-muted-foreground">仅保存在本机当前账户，确认后立即生效，独立于模板保存和应用。</p>
        {live.pending ? <p role="alert" className="text-amber-700 dark:text-amber-300">资金核验中，请勿重复划转。若持续未确认，请核对币安流水。</p>
          : live.at && <p className="text-muted-foreground">最近一次资金核验 · {formatUTC8(live.at)} · {
            live.state==='fallback'?'未补款，按剩余权益 '+live.remainingEquity+' USDT 核算':
            live.state==='complete'?'已核实补款 '+live.amount+' USDT':'核验未通过，请核对流水'
          }（成交请查委托）</p>}
        {confirm && <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
          <p>确认允许本机为 UID 尾号 {live.suffix} 自动划转真实 USDT？每个新信号都可触发，<strong>没有每日或累计补款上限</strong>。划转后可能因风控未开仓，资金留在合约账户。</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button+' bg-primary text-primary-foreground'} disabled={blocked} onClick={()=>void save(true)}>确认开启真实补款</button>
            <button type="button" className={button} disabled={saving} onClick={()=>setConfirm(false)}>取消开启</button>
          </div>
        </div>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </>}
  </section>;
}
