import { createHash } from 'node:crypto';
import { auditSimulatedPosition, migrateSimulatedAuditDue, SIMULATED_AUDIT_PERIOD, validSimulatedWatch, type SimulatedWatch } from '../src/lib/fish/simulatedExitAudit';
import type { QualityResult } from '../src/lib/fish/quality';
import type { openUsdtFollowStore } from './usdt-follow-store';

type Row = {watch:SimulatedWatch; fingerprint:string; result?:QualityResult; checked?:number};
type Schedule = {due:number; period?:number; keys:string[]; last?:number};
type Audit = (w:SimulatedWatch, through:number, signal:AbortSignal) => ReturnType<typeof auditSimulatedPosition>;
const storeKey = 'simulated-exit-audit-v1';

export function createSimulatedExitAudit(store:Pick<ReturnType<typeof openUsdtFollowStore>,'local'|'setLocal'>,
  authorized:()=>boolean, idle:()=>boolean, run:Audit, clock = Date.now,
  /** paper-exit-follow-v1：巡检确认模拟仓已平仓时通知执行端，跟单实盘随之退出。 */
  onPaperExit?:(watchId:string, at:number, reason:string)=>void) {
  const saved = store.local<Schedule>(storeKey);
  const due = saved?.period === SIMULATED_AUDIT_PERIOD ? saved.due : migrateSimulatedAuditDue(saved?.due, clock());
  const state = {due, last:saved?.last, rows:{} as Record<string,Row>};
  const rowKey=(key:string)=>storeKey+':'+key;
  for (const key of saved?.keys ?? []) {
    const value=store.local<Row|null>(rowKey(key));
    if (value) state.rows[key]=value;
  }
  let controller:AbortController | undefined, retryAt = 0, issue = '';
  const save = () => store.setLocal(storeKey,{due:state.due,period:SIMULATED_AUDIT_PERIOD,last:state.last,keys:Object.keys(state.rows)});
  if (saved?.period !== SIMULATED_AUDIT_PERIOD) save();
  const interrupt = () => controller?.abort();
  const sync = (id:string, watch:SimulatedWatch|null) => {
    if (!authorized()) throw Error('执行权已冻结');
    if (typeof id !== 'string' || !id.length || id.length > 1024) throw Error('模拟单身份无效');
    const key = createHash('sha256').update(id).digest('hex');
    const row = state.rows[key];
    if (watch === null) {
      if (row) { store.setLocal(rowKey(key),null); delete state.rows[key]; save(); }
      return {};
    }
    if (watch.id !== id || !validSimulatedWatch(watch) || (watch.sample.source.exchange ?? 'binance') !== 'binance' ||
        watch.sample.source.market === 'us_stock' || watch.base.endTime! > clock()) throw Error('模拟持仓检查点无效');
    if (!row && store.local(rowKey(key)) === null) return {};
    const fingerprint = createHash('sha256').update(JSON.stringify(watch)).digest('hex');
    if (row?.fingerprint === fingerprint) return {result:row.result};
    if (row && row.watch.base.endTime! > watch.base.endTime!) return {};
    const next={watch,fingerprint};
    store.setLocal(rowKey(key),next);
    state.rows[key]=next;
    if (!row) save();
    return {};
  };
  async function poll() {
    if (controller || clock() < Math.max(state.due,retryAt) || !authorized() || !idle()) return;
    const task = new AbortController();
    controller=task;
    let retry=false;
    try {
      for (const [key,row] of Object.entries(state.rows)) {
        if (task.signal.aborted || !authorized() || !idle()) return;
        if (row.result?.status === 'closed' || row.checked === state.due) continue;
        const through = Math.floor((clock()-1000)/60000)*60000;
        try {
          const result=await run({...row.watch,base:row.result ?? row.watch.base},through,task.signal);
          if (task.signal.aborted || !authorized() || !idle()) return;
          if (state.rows[key] !== row) { retry=true; continue; }
          const next={...row,result,checked:state.due};
          if (result.status==='closed') try { onPaperExit?.(row.watch.id, result.endTime ?? clock(), result.reason || '模拟单巡检平仓'); } catch { /* The paper receipt still saves. */ }
          store.setLocal(rowKey(key),next);
          state.rows[key]=next;
        } catch(error) {
          if (task.signal.aborted) return;
          issue=error instanceof Error ? error.message : '模拟巡检等待行情';
          retry=true;
        }
      }
      if (retry) { retryAt=clock()+15000; return; }
      state.last=clock(); state.due=state.last+SIMULATED_AUDIT_PERIOD; issue=''; save();
    } finally {controller=undefined;}
  }
  return {sync,poll,interrupt,describe:()=>({due:state.due,last:state.last,running:!!controller,issue,
    ids:Object.values(state.rows).map(row=>row.watch.id), watching:Object.values(state.rows).filter(r=>r.result?.status!=='closed').length,
    closed:Object.values(state.rows).filter(r=>r.result?.status==='closed').length})};
}
