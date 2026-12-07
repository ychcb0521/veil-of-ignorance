import type { UsdtEntryTrace, UsdtFollowCampaign, UsdtFollowStatus } from './usdtFollow';
import { readLiveEntryWebTrace } from './liveEntryWebTrace';

type Report = { id: string; symbol: string; issue: string };
type MissedEntry = Report & { at?: number; solution: string; trace?: UsdtEntryTrace };

function solution(issue: string) {
  if (issue.includes('执行端未接收')) return '查看当时执行端是否连接、启动对账是否完成，以及币安限频提示；执行端恢复交易后才会跟随新信号。';
  if (issue.includes('接收回执')) return '核对交易机接手和入选时间、页面连接及同账号执行器记录。';
  if (issue.includes('未收到持仓监测检查点')) return '核对入选后的持仓监测计算和检查点送达时间。';
  if (issue.includes('匹配本信号')) return '核对检查点的标的、样本、冻结方案、行情时刻和退出状态。';
  if (issue.includes('连接中断')) return '核对该信号最后一次同步及连接恢复时间，超过首仓有效期即结束。';
  if (issue.includes('检查点已收到')) return '查看当时已收盘行情是否形成模板认可的止损线。';
  if (issue.includes('-4509')) return '核对首仓前的止损回报。空仓时使用按首仓数量预挂的平多止损，待币安确认后再提交首仓。';
  if (/止损|保护单|交易所保护/.test(issue)) return '核对买后模板的独立止损价、监测检查点和币安保护单回报，确认保护可用后等待下次信号。';
  if (/外部挂单|另一笔实盘战役|实际仓位/.test(issue)) return '展开该合约的实盘战役，对照币安持仓和挂单，核清归属后再跟随。';
  if (/杠杆|逐仓/.test(issue)) return '核对币安该合约的保证金模式、杠杆档位与方案设置。';
  if (/最小委托|最小名义/.test(issue)) return '对照币安最小数量和最小名义金额，检查方案换算后的首仓数量。';
  if (/-2018|-2019|保证金不足|余额不足/.test(issue)) return '核对 U 本位可用保证金和方案冻结的首仓额度。';
  if (/永续合约/.test(issue)) return '核对标的代码以及币安是否有对应的 U 本位永续合约。';
  if (/未成交/.test(issue)) return '查看币安原订单的终态和成交明细；若为 IOC，核对当时卖盘是否在允许价差内。';
  if (/直接入选超过 \d+ 分钟/.test(issue)) return '核对首次捕到、开始处理和直接入选的时间，以及即时交易页面的仓位设置和执行器连接。';
  if (/超过 \d+ 分钟|过时|时限|已失效/.test(issue)) return '对照捕捞、筛选确认及平仓时间，检查页面与执行器连接，等待新的有效信号。';
  if (/超时|timeout|网络/i.test(issue)) return '检查本机执行器到币安的网络连接，按原记录核对回报。';
  return '按原订单号或信号时间，核对本机执行器账本和币安订单记录。';
}

export function recentMissedEntries(reports: Report[], statuses: UsdtFollowStatus[], campaigns: UsdtFollowCampaign[]): MissedEntry[] {
  const times = new Map(campaigns.map(c => [c.id, c.admittedAt]));
  const admissions = new Map(campaigns.map(c => [c.id, c.frozenMonitor?.admission]));
  const byId = new Map(statuses.map(s => [s.id, s]));
  // Older executors return ledger insertion order but omit signal timestamps.
  let lastKnown = 0;
  const ledgerOrder = new Map(statuses.map(s => {
    lastKnown = Math.max(lastKnown, times.get(s.id) ?? s.entryTrace?.admittedAt ?? 0);
    return [s.id, lastKnown] as const;
  }));
  const candidates = reports.filter(report => {
    const s = byId.get(report.id);
    if (!s) return true; // The page recorded an explicit pre-submission skip.
    if ((s.quantity ?? 0) > 0 || s.executions?.some(e => e.fills.length)) return false;
    if (s.state === 'ignored') return true;
    // A blocked state alone can mean the original order is still being reconciled.
    return s.state === 'blocked' && !s.orderId &&
      /未提交买单|同一合约已有另一笔实盘战役|该合约有外部挂单|暂缓修改实盘合约设置/.test(report.issue);
  }).map((report, index) => ({ report, index, sortAt: times.get(report.id) ?? ledgerOrder.get(report.id) ?? 0 }));
  candidates.sort((a,b) => b.sortAt - a.sortAt || b.index - a.index);
  const rows: MissedEntry[] = [];
  const seen = new Set<string>();
  for (const { report } of candidates) {
    const symbol = report.symbol.toUpperCase().replace(/\//g, '');
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    const admission = admissions.get(report.id);
    const trace = byId.get(report.id)?.entryTrace ?? (admission?.record.sample.source.instantCapture ? {
      capturedAt: admission.record.sample.source.instantCapture.at,
      claimedAt: admission.round.liveClaimedAt, admittedAt: admission.round.liveConfirmedAt,
      ...(!byId.has(report.id) && /超过 \d+ 分钟/.test(report.issue) ? {decidedAt:admission.round.liveConfirmedAt} : {}),
    } : undefined);
    const web = readLiveEntryWebTrace(admission?.record.id);
    const merged = web ? { ...trace, webFirstTryAt: web.firstTryAt, webComputedAt: web.computedAt, webTries: web.tries,
      ...(web.lastReason ? { webReason: web.lastReason } : {}) } : trace;
    rows.push({ ...report, at: times.get(report.id) ?? trace?.admittedAt, solution: solution(report.issue), trace: merged });
    if (rows.length === 10) break;
  }
  return rows;
}
