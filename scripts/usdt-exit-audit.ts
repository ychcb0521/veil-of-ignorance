import { auditUsdtExits, EXIT_AUDIT_PERIOD } from '../src/lib/fish/usdtExitAudit';
import type { createUsdtFollower } from './usdt-follow-engine';
import type { openUsdtFollowStore } from './usdt-follow-store';
import type { UsdtMirrorSnapshot } from '../src/lib/fish/usdtPositionMirror';
import type { readPageInstantMonitor } from '../src/hooks/useFish';
import { setTimeout as delay } from 'node:timers/promises';

type Schedule = { due:number; last?:number; result?:string };
const key = 'native-usdt-exit-audit-v1';

export function createNativeExitAudit(store: Pick<ReturnType<typeof openUsdtFollowStore>,'local'|'setLocal'>,
  follower: ReturnType<typeof createUsdtFollower>, positions: () => Promise<UsdtMirrorSnapshot>,
  authority: () => {authorized:boolean;epoch?:unknown}, clock: () => number, evaluate: typeof readPageInstantMonitor) {
  let schedule = store.local<Schedule>(key);
  if (!schedule || !Number.isSafeInteger(schedule.due)) {
    schedule = {due:clock()+EXIT_AUDIT_PERIOD};
    store.setLocal(key,schedule);
  }
  let running: AbortController | undefined, retryAt = 0, issue = '', stopped = false;
  const idle = () => !stopped && authority().authorized && follower.auditIdle();
  const describe = () => ({...schedule!, running:!!running, issue});
  const interrupt = () => running?.abort();
  async function poll() {
    if (stopped || clock() < Math.max(schedule!.due,retryAt)) return;
    if (!idle()) { interrupt(); return; }
    if (running || follower.processing) return;
    const task = new AbortController(), {signal} = task, epoch = authority().epoch;
    running = task;
    const stillIdle = () => idle() && authority().epoch === epoch && !signal.aborted;
    try {
      const snapshot = await positions();
      const result = await auditUsdtExits({
        statuses:follower.statuses(),
        readManualMonitor:async () => ({observedAt:clock(),positions:structuredClone(follower.managed(true))}),
        advanceManualMonitor: async (id, revision, checkpoint, decision, _, planEpoch) => {
          if (decision?.kind !== 'close') throw Error('巡检仅可申请退出');
          const expected = structuredClone(follower.statuses().find(row => row.id === id));
          while (stillIdle() && follower.processing) await delay(25,undefined,{signal});
          if (!stillIdle()) throw new DOMException('即时交易优先','AbortError');
          const latest = follower.statuses().find(row => row.id === id);
          if (!expected || latest?.quantity !== expected.quantity || latest?.state !== expected.state || latest?.issue !== expected.issue)
            throw Error('币安仓位已更新，等待重新核对');
          follower.queueAuditedClose(id, revision, checkpoint, decision, planEpoch);
          void follower.tick();
        },
      }, snapshot, evaluate, signal, stillIdle);
      signal.throwIfAborted();
      if (result.retry) { issue = result.summary; retryAt = clock()+15000; return; }
      const now=clock();
      schedule={due:now+EXIT_AUDIT_PERIOD,last:now,result:result.summary};
      store.setLocal(key,schedule);
      issue='';
    } catch (error) {
      issue = signal.aborted ? '即时交易优先，空闲后继续检查' : error instanceof Error ? error.message : '等待下次核验';
      retryAt = clock() + (signal.aborted ? 1000 : 15000);
    } finally { running=undefined; }
  }
  const yieldToTrading = () => { if (running && !idle()) interrupt(); };
  return {poll,describe,interrupt,yieldToTrading,stop() { stopped=true; interrupt(); }};
}
