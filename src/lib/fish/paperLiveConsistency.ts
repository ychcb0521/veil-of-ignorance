/**
 * 模拟盘与币安实盘的一致性核对（paper-live-consistency-v1），并在模拟盘退出时让实盘立即退出（paper-exit-follow-v1）。
 *
 * 【用户要求】2026-12-07 SKYAIUSDT：模拟盘 16:25 因「1 分钟内跌幅 ≥ 5%」卖出，跟单的实盘没有卖。
 * 跟单实盘转为托管后，执行端按币安成交时刻独立监测，并一律跳过网页同步来的模拟盘动作；
 * 两边的开仓时刻、镜像进度只要有差别，模拟盘退出时实盘就可能继续持有。
 *
 * 规则：
 * - 定期核对开仓、加仓、镜像、退出四项（不比较仓位大小），结果写进实盘状态，网页逐笔显示。
 * - 能补救的立即补救：模拟盘已经退出而实盘仍持有时，实盘马上按市价全部平仓。
 * - 加仓、镜像的差异只提示不补单：错过的加仓不补（与原有规则一致），镜像在币安是原生止盈单，补卖会有重复卖出的风险。
 * - 实盘先退出、模拟盘仍持有的情况无法补救，只提示。
 */
import type { UsdtFollowAction, UsdtFollowCampaign } from './usdtFollow';

export const PAPER_LIVE_CONSISTENCY = 'paper-live-consistency-v1' as const;
export const PAPER_EXIT_FOLLOW = 'paper-exit-follow-v1' as const;
/** 跟单实盘按币安成交时刻监测，加仓和镜像晚于模拟盘几分钟属于正常；超过这个时长仍不一致才算差异。 */
export const PAPER_LIVE_GRACE_MS = 5 * 60_000;

/** 模拟记录 id → 跟单实盘战役 id（与 instantPositionInput 的 'fish-instant-' + shortFishHash 相同，测试锁定）。 */
export function paperFollowId(recordId: string): string {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < recordId.length; i++) { a = Math.imul(a ^ recordId.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ recordId.charCodeAt(i); }
  return 'fish-instant-' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export interface PaperFollowSnapshot {
  version: typeof PAPER_LIVE_CONSISTENCY;
  receivedAt: number;
  actions: { id: string; action: UsdtFollowAction['action']; at: number; fraction?: number }[];
  exitReason?: string;
}

/** 模拟盘这一笔的动作摘要（网页每次同步时送来）。 */
export function paperFollowSnapshot(campaign: UsdtFollowCampaign, now: number): PaperFollowSnapshot {
  const frozen = campaign.frozenMonitor;
  // Event mirror receipts are for comparison only, never a real fixed-size sell request.
  const receipt = frozen?.mirror ?? frozen?.checkpoint?.mirrorFill;
  const actions:PaperFollowSnapshot['actions']=campaign.actions.map(action => ({ id: action.id, action: action.action, at: action.at,
    ...('fraction' in action && typeof action.fraction === 'number' ? { fraction: action.fraction } : {}) }));
  if(receipt?.event && !actions.some(a=>a.id==='mirror')){
    actions.push({id:'mirror',action:'mirror',at:receipt.at,fraction:receipt.fraction});
    actions.sort((a,b)=>a.at-b.at);
  }
  const detail = (frozen?.sale?.evidence as { detail?: unknown } | undefined)?.detail;
  const reason = typeof detail === 'string' && detail ? detail : frozen?.checkpoint?.status === 'closed' ? frozen.checkpoint.reason : undefined;
  return {
    version: PAPER_LIVE_CONSISTENCY, receivedAt: now,
    actions,
    ...(typeof reason === 'string' && reason ? { exitReason: reason.slice(0, 200) } : {}),
  };
}

export const samePaperActions = (a?: PaperFollowSnapshot, b?: PaperFollowSnapshot) =>
  !!a && !!b && JSON.stringify(a.actions) === JSON.stringify(b.actions) && a.exitReason === b.exitReason;

/** 模拟盘的全部退出（止损/模板卖出、镜像全卖、手动全平）。 */
export function paperExit(snapshot?: PaperFollowSnapshot) {
  const close = snapshot?.actions.find(action => action.action === 'close');
  if (!close) return;
  const how = close.id === 'mirror' ? '镜像止盈全部卖出' : close.id.startsWith('manual-') ? '手动全部平仓' : snapshot!.exitReason || '持仓策略卖出';
  return { at: close.at, id: close.id, reason: how };
}

export interface LiveFollowFacts {
  opened: boolean;
  ignored?: boolean;
  /** 尚未开出也未放弃（等待开仓窗口）。 */
  waiting?: boolean;
  additions: number;
  mirrored: boolean;
  held: number;
  closed: boolean;
  closing: boolean;
  issue?: string;
  /** 实盘已手动切换到另一套持仓方案：退出不跟随模拟盘。 */
  ownPlan?: boolean;
}

export type PaperLiveItemState = 'ok' | 'lagging' | 'remedying' | 'diverged';
export interface PaperLiveItem { kind: 'open' | 'add' | 'mirror' | 'exit'; state: PaperLiveItemState; detail: string }
export interface PaperLiveCheck { version: typeof PAPER_LIVE_CONSISTENCY; checkedAt: number; paperAt: number; items: PaperLiveItem[]; remedy?: { at: number; paperExitAt: number; reason: string } }

const age = (now: number, at: number) => now - at > PAPER_LIVE_GRACE_MS;

/** 逐项比较；不比较仓位大小。 */
export function comparePaperLive(paper: PaperFollowSnapshot, live: LiveFollowFacts, now: number): PaperLiveItem[] {
  const items: PaperLiveItem[] = [];
  const open = paper.actions.find(action => action.action === 'open');
  if (live.opened) items.push({ kind: 'open', state: 'ok', detail: '两边都已开仓' });
  else if (live.ignored) items.push({ kind: 'open', state: 'diverged', detail: '模拟盘已开仓，实盘未开' + (live.issue ? '：' + live.issue : '') });
  else items.push({ kind: 'open', state: open && age(now, open.at) && !live.waiting ? 'diverged' : 'lagging', detail: '实盘等待开仓' });
  if (!live.opened) return items;

  const adds = paper.actions.filter(action => action.action === 'add');
  if (adds.length === live.additions) items.push({ kind: 'add', state: 'ok', detail: adds.length ? `两边都加仓 ${adds.length} 次` : '两边都未加仓' });
  else if (adds.length > live.additions) {
    const missed = adds[live.additions];
    items.push({ kind: 'add', state: missed && !age(now, missed.at) ? 'lagging' : 'diverged',
      detail: `模拟盘加仓 ${adds.length} 次，实盘 ${live.additions} 次（错过的加仓不补）` });
  } else items.push({ kind: 'add', state: 'diverged', detail: `实盘加仓 ${live.additions} 次，多于模拟盘 ${adds.length} 次` });

  const mirror = paper.actions.find(action => action.id === 'mirror');
  if (!!mirror === live.mirrored) items.push({ kind: 'mirror', state: 'ok', detail: mirror ? '两边都已镜像' : '两边都未镜像' });
  else if (mirror) items.push({ kind: 'mirror', state: live.closed || live.closing ? 'ok' : age(now, mirror.at) ? 'diverged' : 'lagging', detail: '模拟盘已镜像，实盘未镜像' });
  else items.push({ kind: 'mirror', state: 'diverged', detail: '实盘已镜像，模拟盘未镜像' });

  const exit = paperExit(paper);
  if (exit && live.ownPlan && !live.closed && live.held > 0) items.push({ kind: 'exit', state: 'ok', detail: '模拟盘已退出；实盘已切换持仓方案，按自己的方案退出' });
  else if (exit) {
    if (live.closed || !(live.held > 0)) items.push({ kind: 'exit', state: 'ok', detail: '两边都已退出' });
    else items.push({ kind: 'exit', state: live.closing ? 'remedying' : 'diverged', detail: '模拟盘已退出（' + exit.reason + '），实盘' + (live.closing ? '正在平仓' : '仍持有') });
  } else if (live.closed) items.push({ kind: 'exit', state: 'diverged', detail: '实盘已退出，模拟盘仍持有（无法补救）' });
  else items.push({ kind: 'exit', state: 'ok', detail: '两边都持有' });
  return items;
}

export const paperLiveDiverged = (check?: PaperLiveCheck) => !!check?.items.some(item => item.state === 'diverged' || item.state === 'remedying');

export function paperLiveSummary(check?: PaperLiveCheck): string | undefined {
  if (!check) return;
  const bad = check.items.filter(item => item.state === 'diverged' || item.state === 'remedying');
  const prefix = check.remedy ? '已按模拟盘退出立即平仓 · ' : '';
  return bad.length ? prefix + bad.map(item => item.detail).join('；') : prefix + '与模拟盘一致';
}
