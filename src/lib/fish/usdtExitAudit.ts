import { binanceManualId, MANAGED_CLOSE_GRACE, MANAGED_MINUTE, type BinanceManualState } from './binanceManualMonitor';
import { binanceManualAdvance, binanceManualSample, binanceManualSeed } from './binanceManualStrategy';
import { qualityAdditionFills } from './qualityAddition';
import type { UsdtMirrorSnapshot } from './usdtPositionMirror';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import type { readPageInstantMonitor } from '@/hooks/useFish';

export const EXIT_AUDIT_PERIOD = 10 * MANAGED_MINUTE;
export interface ExitAuditSchedule { due:number; period?:number; last?:number; result?:string }

export function restoreExitAuditSchedule(saved: ExitAuditSchedule | null | undefined, now: number): ExitAuditSchedule {
  if (!saved || !Number.isSafeInteger(saved.due) || saved.due <= 0) {
    return {due:now + EXIT_AUDIT_PERIOD, period:EXIT_AUDIT_PERIOD};
  }
  if (saved.period === EXIT_AUDIT_PERIOD) return saved;
  // Older schedules counted thirty minutes from the end of the previous round.
  const due = Math.min(saved.due, Math.max(now, saved.due - 30 * MANAGED_MINUTE + EXIT_AUDIT_PERIOD));
  return {...saved, due, period:EXIT_AUDIT_PERIOD};
}
type Follow = Pick<ReturnType<typeof useUsdtFollow>, 'readManualMonitor' | 'advanceManualMonitor' | 'statuses'>;
type Managed = BinanceManualState['positions'][number];
const networkIssue = /network|fetch|timed? ?out|timeout|socket|econn|网络|连接中断|超时/i;

function matchedQuantity(snapshot: UsdtMirrorSnapshot, {position, status}: Managed) {
  const p = snapshot.positions.find(p => p.symbol === position.anchor.symbol && p.positionSide === position.anchor.positionSide && p.direction === 'long');
  return !!p && Number(p.quantity) > 0 && Number(p.quantity) === status.quantity;
}

/** Only the executor may settle a close. Keep the original checkpoint, revision and order identity. */
export async function auditUsdtExits(follow: Follow, snapshot: UsdtMirrorSnapshot, evaluate: typeof readPageInstantMonitor,
  signal: AbortSignal, idle: () => boolean, completed = new Map<string, string>()) {
  const assertIdle = () => {
    if (signal.aborted || !idle()) throw new DOMException('即时交易优先', 'AbortError');
  };
  assertIdle();
  const state = await follow.readManualMonitor(signal);
  const through = Math.floor((state.observedAt - MANAGED_CLOSE_GRACE) / MANAGED_MINUTE) * MANAGED_MINUTE;
  if (!Number.isSafeInteger(state.observedAt) || Math.abs(state.observedAt - snapshot.observedAt) > 30000)
    throw Error('等待新的币安持仓快照');
  const notes: string[] = [];
  const covered = new Set<string>();
  let checked = 0, retry = false;
  for (const row of state.positions) {
    assertIdle();
    const {position, status} = row, symbol = position.anchor.symbol;
    covered.add(status.id);
    const key = [status.id, binanceManualId(position.anchor), position.planEpoch ?? 0].join('|');
    if (completed.has(key)) {
      const note = completed.get(key);
      if (note) notes.push(note); else checked++;
      continue;
    }
    if (!matchedQuantity(snapshot, row)) { notes.push(symbol + ' 余仓待核对'); continue; }
    if (position.pending) { notes.push(symbol + ' 执行器正在核对原委托'); continue; }
    if (status.state !== 'tracking' && !(status.state === 'blocked' && networkIssue.test(status.issue ?? ''))) {
      notes.push(symbol + ' ' + (status.issue || '执行状态待核对')); continue;
    }
    try {
      const sample = binanceManualSample(position);
      const base = binanceManualSeed(position, sample);
      const quantity = base.remainingQuantity;
      if (base.status !== 'open' || base.sampleId !== sample.id || base.groupId !== position.monitor.plan.id ||
        !Number.isSafeInteger(base.endTime) || base.entryPrice !== position.entryPrice ||
        !Number.isFinite(quantity) || Math.abs(quantity! - status.quantity!) > 8 * Number.EPSILON * status.quantity!) {
        notes.push(symbol + ' 成交检查点与实盘仓位待核对'); continue;
      }
      if (through <= base.endTime!) { completed.set(key,''); checked++; continue; }
      const result = await evaluate({...sample, exitAudit:true, mirrorLiveAt:state.observedAt}, position.monitor, sample.enteredAt!, through, signal, base, state.observedAt);
      assertIdle();
      if (result.status === 'error' || result.status === 'waiting') throw Error(result.reason || '等待行情');
      // mirror-catchup-v1：错过的镜像止盈在巡检里按现价补卖（只在方案勾选后出现）。
      const catchUp = !base.mirrorFill && !!result.mirrorFill?.catchUp && result.status === 'open';
      // A hypothetical reduction or addition cannot authorize exiting a different live stage.
      if (JSON.stringify(qualityAdditionFills(result)) !== JSON.stringify(qualityAdditionFills(base)) ||
        JSON.stringify(result.mirrorFill) !== JSON.stringify(base.mirrorFill) && (result.mirrorFill?.fraction !== 1 || result.exitSnapshot?.cause?.kind !== 'mirror-take-profit') && !catchUp ||
        JSON.stringify((result.additionReductions ?? []).filter(f => f.fraction > 0)) !== JSON.stringify((base.additionReductions ?? []).filter(f => f.fraction > 0))) {
        notes.push(symbol + ' 待实际成交确认'); continue;
      }
      const next = binanceManualAdvance(position, base, result);
      if (next?.decision?.kind === 'close' || catchUp && next?.decision?.kind === 'mirror') {
        const id = position.followBasis ? status.id : binanceManualId(position.anchor);
        const latest = (await follow.readManualMonitor(signal)).positions.find(r => r.status.id === status.id);
        if (!latest || latest.position.revision !== position.revision || latest.position.planEpoch !== position.planEpoch ||
          latest.position.pending || binanceManualId(latest.position.anchor) !== binanceManualId(position.anchor) ||
          !matchedQuantity(snapshot, latest) || latest.status.issue !== status.issue || latest.status.state !== status.state) {
          retry = true; notes.push(symbol + ' 仓位状态已更新，按最新进度监测'); continue;
        }
        assertIdle();
        await follow.advanceManualMonitor(id, position.revision, base, next.decision, signal, position.planEpoch);
        const triggered = new Date(next.decision.action.at).toLocaleString('zh-CN', {hour12:false});
        const note = symbol + ' ' + triggered + (next.decision.kind === 'mirror' ? ' 错过镜像止盈，按现价补卖 ' + +(('fraction' in next.decision.action ? next.decision.action.fraction : 0) * 100).toFixed(2) + '%' : ' 触发退出') + '，已请求' + (next.decision.kind === 'mirror' ? '补卖' : '退出') + '，等待币安成交确认';
        completed.set(key, note); notes.push(note);
      } else if ((result.endTime ?? 0) < through || next?.decision) {
        notes.push(symbol + ' 策略进度待核对');
      } else { completed.set(key, ''); checked++; }
    } catch (error) {
      if (signal.aborted || error instanceof Error && error.name === 'AbortError') throw error;
      retry = true;
      notes.push(symbol + ' ' + (error instanceof Error ? error.message : '等待核验'));
    }
  }
  for (const status of follow.statuses) {
    if (!covered.has(status.id) && (status.quantity ?? 0) > 0 && status.state !== 'closed' && status.state !== 'ignored')
      notes.push(status.symbol + ' 原跟单账本缺少实盘监测检查点，待核对');
  }
  const summary = [checked ? `已核对 ${checked} 笔策略仓位` : '', ...notes].filter(Boolean).join('；') || '当前无策略托管仓位';
  return {summary,retry};
}
