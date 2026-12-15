import { A45_FULL_VERSION, type A45Admission } from './captureFlowSettings';
import { a45Tiers, assertA45Settings } from './instantA45';
import { computeCampaignRealizedPnl } from '../campaignRealizedPnl';
import { previousLiveMarginOutcome } from './instantBalanceCalibration';
import { buildInstantCampaignData } from './instantCampaign';
import { readPaperMarginOutcome, settledPaperMirror, paperReportFlat, linkedReportFlat } from './instantCampaignStore';
import { sizeInstantEntry, freezeInstantMargin, INSTANT_MIRROR_WIN_V2, INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5, type InstantPositionSettings } from './instantPositionSettings';

async function previousPaperNet(owner: string, before: number, includeMirrors:boolean | 'settled', includeReport:boolean, a45Only?:A45Admission['version']) {
  const {snapshot,mirror} = await readPaperMarginOutcome(owner, before, includeMirrors === true, a45Only);
  if (!snapshot) return {snapshot:undefined,mirror, net:undefined};
  // Use the journal's entire settled campaign including mirror proceeds and its frozen cost model.
  const { campaign, legs, tradeRecords } = buildInstantCampaignData(owner, snapshot);
  const { settled, total } = computeCampaignRealizedPnl(campaign, legs, tradeRecords);
  if (!settled || total == null || !Number.isFinite(total)) throw Error('上一笔模拟仓净盈亏尚未核实');
  return {snapshot,net:total,mirror:includeMirrors === 'settled' ? settledPaperMirror(snapshot) : mirror,reportFlat:includeReport ? paperReportFlat(snapshot) : undefined};
}

/** One budget is shared by a linked admission. Never import simulated P&L into a real-money budget. */
export async function freezeAdmissionMargin(owner: string, position: InstantPositionSettings, before: number | undefined, a45?:A45Admission): Promise<InstantPositionSettings> {
  if (a45) {
    assertA45Settings(position,a45.version);
    const {sizing}=a45Tiers(a45.version);
    if (position.marginDecision) {
      const saved=position.marginDecision.a45;
      if (!saved || saved.version!==a45.version || saved.sizing!==sizing || saved.signalAt!==a45.signalAt || saved.supplemental!==a45.supplemental || saved.otherCoins!==a45.otherCoins)
        throw Error('方案 A 重试凭证不一致');
      sizeInstantEntry(position);
      return position;
    }
    if (!before || !Number.isSafeInteger(before) || before<a45.signalAt) throw Error('方案 A 入选时间无效');
    const {snapshot,net,mirror}=await previousPaperNet(owner,before,'settled',false,a45.version);
    const decision=snapshot?.instantPosition?.marginDecision;
    const prior=decision?.a45;
    // A newly selected strategy starts its own paper equity series. Do not
    // count P&L from unrelated campaigns or a linked balance as equity.
    // New no-drawdown admissions carry the settled ledger only. A minute peak
    // is not needed for this version and must not block settlement or re-entry.
    const minutePeak = a45.version === A45_FULL_VERSION ? 0 : snapshot?.a45Peak;
    if (prior && (prior.version!==a45.version || prior.sizing!==sizing || !Number.isFinite(minutePeak) || !Number.isFinite(net)))
      throw Error('方案 A 上一笔分钟权益尚未核实');
    const equity=prior ? prior.equity+net! : position.availableUsdt;
    const peak=prior ? Math.max(prior.peak,minutePeak!,equity) : equity;
    // Entry-bar exits settle cash but never qualify for V5. Inherit the
    // frozen qualifying outcome through any chain of such exits.
    const carry = a45.version === A45_FULL_VERSION && snapshot && snapshot.sell.at <= snapshot.buyAt;
    if (carry) sizeInstantEntry(snapshot.instantPosition!);
    return freezeInstantMargin({...position,availableUsdt:equity},
      carry ? decision?.previousNetUsdt : prior ? net : undefined,
      carry ? decision?.mirror : prior ? mirror : undefined,
      'paper',undefined,{...a45,sizing,peak,equity});
  }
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
