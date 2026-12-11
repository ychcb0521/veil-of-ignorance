import { computeInitialExpectedMaxLoss, computeProfitCaptureRatio } from '@/lib/campaignAnalysis';
import { readInstantPositionProgress } from './instantPositionProgress';
import { buildInstantCampaignData, buildOpenInstantCampaignData } from './instantCampaign';
import { readInstantCampaignJob } from './instantCampaignStore';
import type { TradeNotice } from './tradeMailEvents';
import { readUsdtCampaigns } from './usdtLiveCampaignStore';
import { linkedUsdtEntryRiskPct, usdtLiveRiskMetrics } from './usdtLiveCampaignMetrics';
import { buildUsdtLiveCampaignData } from './usdtLiveCampaignProjection';
import { usdtSellReason } from './usdtSellReason';

// Read settlement only for subscribed sell emails, after a confirmed fill, outside the trading loop.
export async function settledTradeNotice(owner: string, notice: TradeNotice): Promise<TradeNotice> {
  if (!notice.campaignId || (notice.route !== 'liveSell' && notice.route !== 'paperSell')) return notice;
  if (notice.route === 'paperSell' && !notice.fullExit) return notice;
  if (notice.route === 'paperSell') {
    const job = await readInstantCampaignJob(owner, notice.campaignId);
    if (!job?.snapshot) return notice;
    const { campaign, legs, tradeRecords, reverseHedgeOrders } = buildInstantCampaignData(owner, job.snapshot);
    const risk = computeInitialExpectedMaxLoss(campaign, legs, tradeRecords, reverseHedgeOrders);
    return { ...notice, payoffPercent: risk > 0
      ? computeProfitCaptureRatio(campaign, legs, tradeRecords, reverseHedgeOrders) : null };
  }
  if (!notice.orderId || !notice.fillId) return notice;
  const matches = await readUsdtCampaigns(owner, ({ campaign }) =>
    campaign.symbol === notice.market && campaign.direction === 'long' &&
    (!campaign.followId || campaign.followId === notice.campaignId) &&
    campaign.fills.some(fill => fill.action === 'reduce' && fill.orderId === notice.orderId && fill.id === notice.fillId));
  if (matches.length !== 1) return notice;
  const live = matches[0].campaign;
  if (!live.closedAt || live.fills.at(-1)?.orderId !== notice.orderId) return notice;
  const job = await readInstantCampaignJob(owner, notice.campaignId).catch(()=>undefined);
  const [progress] = job?.opened && !job.snapshot ? await readInstantPositionProgress(owner,[job.opened.recordId]) : [];
  const sale = job && 'sell' in job.input ? job.input : undefined;
  const paper = job?.snapshot ? buildInstantCampaignData(owner, job.snapshot)
    : job?.opened ? buildOpenInstantCampaignData(owner, job.opened, sale?.monitorResult ?? progress?.monitorResult, progress?.risk?.mirror, progress?.risk?.through, progress?.manual) : undefined;
  // The matched exchange order and fill also establish the link before archive synchronization finishes.
  const risk = linkedUsdtEntryRiskPct({ ...live, followId: notice.campaignId }, owner, paper?.campaign);
  const data = buildUsdtLiveCampaignData(owner, live, risk);
  const actualLast = live.fills.at(-1)!;
  const verifiedReason = usdtSellReason(live,actualLast);
  return { ...notice, fullExit: true, sellReason: live.management?.exitReason ||
    (verifiedReason === '币安已成交，委托来源待核实' ? notice.sellReason : verifiedReason),
    payoffPercent: usdtLiveRiskMetrics(data.campaign)?.payoffPercent ?? null };
}
