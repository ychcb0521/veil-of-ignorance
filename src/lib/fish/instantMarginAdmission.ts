import { computeCampaignRealizedPnl } from '../campaignRealizedPnl';
import { previousLiveMarginOutcome } from './instantBalanceCalibration';
import { buildInstantCampaignData } from './instantCampaign';
import { readPaperMarginOutcome, settledPaperMirror, paperReportFlat, linkedReportFlat } from './instantCampaignStore';
import { freezeInstantMargin, INSTANT_MIRROR_WIN_V2, INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5, type InstantPositionSettings } from './instantPositionSettings';

async function previousPaperNet(owner: string, before: number, includeMirrors:boolean | 'settled', includeReport:boolean) {
  const {snapshot,mirror} = await readPaperMarginOutcome(owner, before, includeMirrors === true);
  if (!snapshot) return {mirror, net:undefined};
  // Use the journal's entire settled campaign including mirror proceeds and its frozen cost model.
  const { campaign, legs, tradeRecords } = buildInstantCampaignData(owner, snapshot);
  const { settled, total } = computeCampaignRealizedPnl(campaign, legs, tradeRecords);
  if (!settled || total == null || !Number.isFinite(total)) throw Error('上一笔模拟仓净盈亏尚未核实');
  return {net:total,mirror:includeMirrors === 'settled' ? settledPaperMirror(snapshot) : mirror,reportFlat:includeReport ? paperReportFlat(snapshot) : undefined};
}

/** One budget is shared by a linked admission. Never import simulated P&L into a real-money budget. */
export async function freezeAdmissionMargin(owner: string, position: InstantPositionSettings, before: number | undefined): Promise<InstantPositionSettings> {
  if (!position.adaptiveMargin || position.marginDecision) return position;
  if (!before || !Number.isSafeInteger(before) || before <= 0) throw Error('动态保证金缺少有效的入选时间');
  const book = position.balanceObservedAt ? 'live' : 'paper';
  // Scheme D selects the last closed campaign first, then verifies its own mirror.
  const includeMirrors = position.adaptiveMargin.version === INSTANT_SETTLED_MIRROR_V5
    ? 'settled' : position.adaptiveMargin.version === INSTANT_MIRROR_WIN_V2;
  const includeReport = position.adaptiveMargin.version === INSTANT_REPORT_FLAT_V4;
  if (book==='live') {
    const {net,mirror,reportExit} = previousLiveMarginOutcome(owner,before,includeMirrors,includeReport);
    const flat = !reportExit ? undefined : ('flat' in reportExit ? reportExit.flat
      : await linkedReportFlat(owner,reportExit.followId,reportExit.signalAt));
    return freezeInstantMargin(position,net,mirror,book,flat);
  }
  const {net,mirror,reportFlat} = await previousPaperNet(owner,before,includeMirrors,includeReport);
  return freezeInstantMargin(position,net,mirror,book,reportFlat);
}
