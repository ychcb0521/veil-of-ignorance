import { computeCampaignRealizedPnl } from '../campaignRealizedPnl';
import { previousLiveMarginNet } from './instantBalanceCalibration';
import { buildInstantCampaignData } from './instantCampaign';
import { readPreviousPaperClose } from './instantCampaignStore';
import { freezeInstantMargin, type InstantPositionSettings } from './instantPositionSettings';

async function previousPaperNet(owner: string, before: number) {
  const snapshot = await readPreviousPaperClose(owner, before);
  if (!snapshot) return;
  // Use the journal's entire settled campaign including mirror proceeds and its frozen cost model.
  const { campaign, legs, tradeRecords } = buildInstantCampaignData(owner, snapshot);
  const { settled, total } = computeCampaignRealizedPnl(campaign, legs, tradeRecords);
  if (!settled || total == null || !Number.isFinite(total)) throw Error('上一笔模拟仓净盈亏尚未核实');
  return total;
}

/** One budget is shared by a linked admission. Never import simulated P&L into a real-money budget. */
export async function freezeAdmissionMargin(owner: string, position: InstantPositionSettings, before: number | undefined): Promise<InstantPositionSettings> {
  if (!position.adaptiveMargin || position.marginDecision) return position;
  if (!before || !Number.isSafeInteger(before) || before <= 0) throw Error('动态保证金缺少有效的入选时间');
  const book = position.balanceObservedAt ? 'live' : 'paper';
  const net = book === 'live' ? previousLiveMarginNet(owner, before) : await previousPaperNet(owner, before);
  const frozen = freezeInstantMargin(position, net);
  return { ...frozen, marginDecision: { ...frozen.marginDecision!, book } };
}
