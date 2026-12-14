import { computeCampaignRealizedPnl } from '../campaignRealizedPnl';
import { previousLiveMarginOutcome } from './instantBalanceCalibration';
import { buildInstantCampaignData } from './instantCampaign';
import { readPaperMarginOutcome } from './instantCampaignStore';
import { freezeInstantMargin, INSTANT_MIRROR_WIN_V2, type InstantPositionSettings } from './instantPositionSettings';

async function previousPaperNet(owner: string, before: number, includeMirrors:boolean) {
  const {snapshot,mirror} = await readPaperMarginOutcome(owner, before, includeMirrors);
  if (!snapshot) return {mirror, net:undefined};
  // Use the journal's entire settled campaign including mirror proceeds and its frozen cost model.
  const { campaign, legs, tradeRecords } = buildInstantCampaignData(owner, snapshot);
  const { settled, total } = computeCampaignRealizedPnl(campaign, legs, tradeRecords);
  if (!settled || total == null || !Number.isFinite(total)) throw Error('上一笔模拟仓净盈亏尚未核实');
  return {net:total,mirror};
}

/** One budget is shared by a linked admission. Never import simulated P&L into a real-money budget. */
export async function freezeAdmissionMargin(owner: string, position: InstantPositionSettings, before: number | undefined): Promise<InstantPositionSettings> {
  if (!position.adaptiveMargin || position.marginDecision) return position;
  if (!before || !Number.isSafeInteger(before) || before <= 0) throw Error('动态保证金缺少有效的入选时间');
  const book = position.balanceObservedAt ? 'live' : 'paper';
  const includeMirrors = position.adaptiveMargin.version === INSTANT_MIRROR_WIN_V2;
  const {net,mirror} = book === 'live' ? previousLiveMarginOutcome(owner,before,includeMirrors)
    : await previousPaperNet(owner,before,includeMirrors);
  return freezeInstantMargin(position,net,mirror,book);
}
