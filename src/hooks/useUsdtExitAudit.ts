import { useEffect, useRef, useState } from 'react';
import { auditUsdtExits, EXIT_AUDIT_PERIOD, restoreExitAuditSchedule, type ExitAuditSchedule } from '@/lib/fish/usdtExitAudit';
import { USDT_EXECUTION_SAFETY } from '@/lib/fish/usdtLiveEntry';
import { readPageInstantMonitor, whenPageTradingIdle } from './useFish';
import type { useUsdtFollow } from './useUsdtFollow';

type AuditConnection = Pick<ReturnType<typeof useUsdtFollow>, 'owner' | 'paired' | 'connected' | 'handoff' | 'executionSafety' |
  'nativeExitAudit' | 'statuses' | 'readAuditPositions' | 'readManualMonitor' | 'advanceManualMonitor'>;

export function useUsdtExitAudit(follow: AuditConnection, busy: boolean, enabled: boolean) {
  const { owner, paired } = follow;
  const current = useRef({follow, busy, enabled});
  current.current = {follow, busy, enabled};
  const controller = useRef<AbortController>();
  const [view, setView] = useState<{owner:string; text:string}>();
  const native = follow.nativeExitAudit;
  const available = !native && enabled && !busy && follow.connected && follow.handoff?.authorized === true && follow.executionSafety === USDT_EXECUTION_SAFETY;
  useEffect(() => { if (!available) controller.current?.abort(); }, [available]);

  useEffect(() => {
    if (!owner || !paired || native) return;
    const key = 'veil.usdt.exit-audit.v1:' + owner;
    const life = new AbortController();
    const show = (text:string) => { if (!life.signal.aborted) setView(previous => previous?.owner === owner && previous.text === text ? previous : {owner,text}); };
    let schedule = restoreExitAuditSchedule(undefined, Date.now());
    function restore() {
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as ExitAuditSchedule | null;
        if (saved) schedule = restoreExitAuditSchedule(saved, Date.now());
        if (schedule !== saved) localStorage.setItem(key, JSON.stringify(schedule));
      } catch { /* The in-memory schedule remains available. */ }
    }
    const stamp = (ms:number) => new Date(ms).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'});
    const summary = () => schedule.last ? stamp(schedule.last) + ' ' + schedule.result : '下次检查 ' + stamp(schedule.due);
    const idle = () => {
      const {follow,busy,enabled} = current.current;
      return !follow.nativeExitAudit && !life.signal.aborted && follow.owner === owner && enabled && !busy && follow.connected && follow.handoff?.authorized === true &&
        follow.executionSafety === USDT_EXECUTION_SAFETY &&
        !follow.statuses.some(s => s.state === 'waiting' && s.entryTrace?.capturedAt && Date.now()-s.entryTrace.capturedAt < 120000);
    };
    const completed = new Map<string,string>();
    let running = false, retryAt = 0;
    async function run() {
      restore();
      if (life.signal.aborted || Date.now() < schedule.due || !idle()) return;
      const task = new AbortController();
      controller.current = task;
      try {
        const {follow} = current.current;
        const result = await whenPageTradingIdle(task.signal, async signal => {
          const snapshot = await follow.readAuditPositions(signal);
          return auditUsdtExits(follow, snapshot, readPageInstantMonitor, signal, idle, completed);
        });
        if (life.signal.aborted || task.signal.aborted) return;
        const now = Date.now();
        if (result.retry) {
          retryAt = now + 15000;
          show(result.summary + ' · 空闲后重试');
          return;
        }
        completed.clear();
        schedule = {period:EXIT_AUDIT_PERIOD,last:now,result:result.summary,due:now+EXIT_AUDIT_PERIOD};
        try { localStorage.setItem(key, JSON.stringify(schedule)); } catch { /* Keep this tab's schedule. */ }
        show(summary());
      } finally { if (controller.current === task) controller.current = undefined; }
    }
    async function poll() {
      if (running || life.signal.aborted || Date.now() < retryAt) return;
      restore();
      if (Date.now() < schedule.due) { completed.clear(); show(summary()); return; }
      if (!idle()) { show('检查已到期，等待实盘连接、持仓回报和交易空闲'); return; }
      running = true;
      try {
        if (navigator.locks) await navigator.locks.request(key,{ifAvailable:true},lock => lock ? run() : undefined);
        else await run();
      } catch (error) {
        const interrupted = error instanceof Error && error.name === 'AbortError';
        retryAt = Date.now() + (interrupted ? 5000 : 15000);
        show(interrupted ? '交易优先，空闲后继续检查' : '检查待重试 · ' + (error instanceof Error ? error.message : '连接暂不可用'));
      } finally { running = false; }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    window.addEventListener('online', poll);
    return () => { life.abort(); controller.current?.abort(); window.clearInterval(timer); window.removeEventListener('online', poll); };
  },[owner, paired, !!native]);
  if (native) {
    const time = (ms:number) => new Date(ms).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    const detail = !follow.handoff?.authorized ? '执行权已冻结' : native.running ? '正在核对' : native.issue ||
      (native.last ? time(native.last) + ' ' + native.result : native.due <= Date.now() ? '到期，等待交易空闲' : '下次检查 ' + time(native.due));
    return '执行器巡检 · ' + detail;
  }
  return owner && paired && view?.owner === owner ? view.text : undefined;
}
