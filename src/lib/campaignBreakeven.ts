/**
 * 战役「持平」判定：胜率只数输赢，持平单不进分子也不进分母。
 *
 * 【用户要求】2026-12-07「交易战役里的胜率的计算也不要把持平的纳入进去。
 * 持平的是：已完成镜像且又回撤触发了自由静态最大回撤导致退出。」
 *
 * 判定只看冻结的退出证据，不看盈亏金额：
 * - 已平仓；
 * - 持仓过程已有镜像成交（mirrorFill）；
 * - 最终退出原因是自由静态最大回撤（持仓一票否决 kind='static-drawdown'，且不是限制静态最大回撤）。
 * 证据来源：模拟/消化吸收战役的 comparison.sellEvidence（及 instant.mirrorFill），
 * 实盘战役的 comparison.liveUsdt.management.checkpoint（持仓监测冻结的结果）。
 * 盈亏为 0 的战役本来就不计胜负，这里不改变它。
 */
import type { TradeCampaign } from '@/types/journal';
import { isLimitedStaticDrawdownVeto } from '@/lib/fish/qualityVeto';

type Cause = { kind: string; limitedStaticVersion?: string } | undefined;

const freeStatic = (cause: Cause) => !!cause && cause.kind === 'static-drawdown' && !isLimitedStaticDrawdownVeto(cause);

export function isMirrorStaticBreakevenCampaign(campaign: Pick<TradeCampaign, 'comparison' | 'closed_at'>): boolean {
  if (!campaign.closed_at) return false;
  const comparison = campaign.comparison;
  if (!comparison) return false;
  const evidence = comparison.sellEvidence;
  if (freeStatic(evidence?.triggerCause) && (evidence?.mirrorFill || comparison.instant?.mirrorFill)) return true;
  const checkpoint = comparison.liveUsdt?.management?.checkpoint;
  if (checkpoint?.status === 'closed' && checkpoint.mirrorFill && freeStatic(checkpoint.exitSnapshot?.cause)) return true;
  const detail = comparison.liveMonitorDetail?.campaign;
  return !!detail && detail !== campaign && isMirrorStaticBreakevenCampaign({ ...detail, closed_at: campaign.closed_at });
}
