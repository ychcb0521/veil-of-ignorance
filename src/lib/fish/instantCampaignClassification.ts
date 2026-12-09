import type { TradeCampaign } from '@/types/journal';
import type { TradeRecord } from '@/types/trading';
import { formatUTC8 } from '@/lib/timeFormat';

export type InstantExitCategory = 'normal' | 'offline-late' | 'manual';

export interface InstantCampaignAuditInfo {
  detectorSource: string;
  exitCategory: InstantExitCategory;
  exitCategoryLabel: string;
  exitRuleName: string;
  exitSummaryText: string;
  feePnlSplitText: string;
  theoreticalTriggerText: string;
  isOfflineLateOrManual: boolean;
}

const EXIT_CATEGORY_LABELS: Record<InstantExitCategory, string> = {
  normal: '正常退出',
  'offline-late': '巡检确认漏退（离线迟退）',
  manual: '手动卖出/接管',
};

const fmtSigned = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
const fmtPrice = (n?: number | null) => n != null && Number.isFinite(n) && n > 0 ? String(+n.toPrecision(8)) : '';

export function classifyInstantCampaignExit(
  campaign: Pick<TradeCampaign, 'comparison' | 'actual_evolution' | 'final_realized_pnl' | 'closed_at'>,
  tradeRecords: readonly TradeRecord[] = [],
): InstantCampaignAuditInfo {
  const c = campaign.comparison;
  const instant = c?.instant;
  const ev = c?.sellEvidence;
  const exitEvent = [...(campaign.actual_evolution ?? [])].reverse().find(e => e.event_type === 'main_fully_closed');
  const exitNotes = exitEvent?.notes ?? '';
  const exitReason = ev?.exitReason ?? '';
  const instantDetail = (instant?.sellEvidence as { detail?: string; version?: string } | undefined)?.detail ?? '';
  const instantVersion = (instant?.sellEvidence as { version?: string } | undefined)?.version ?? '';
  const offlineReplay = (instant as { offlineReplay?: {
    version?: string;
    exitClass?: 'A' | 'B';
    lateExit?: boolean;
    theoreticalTriggerAt?: number;
    theoreticalTriggerPrice?: number;
    actualFillAt?: number;
    actualFillPrice?: number;
    liquidationCapped?: boolean;
  } } | undefined)?.offlineReplay;

  const isManual = !!instant?.manual
    || instantVersion === 'instant-manual-execution-v1'
    || /手动卖出|手动接管/.test(exitNotes)
    || /手动卖出|手动接管/.test(exitReason);

  const isOfflineLate = !isManual && (
    offlineReplay?.lateExit === true
    || /巡检确认漏退|离线迟退/.test(exitReason)
    || /巡检确认漏退|离线迟退/.test(exitNotes)
    || /巡检确认漏退|离线迟退/.test(instantDetail)
  );

  const exitCategory: InstantExitCategory = isManual ? 'manual' : isOfflineLate ? 'offline-late' : 'normal';
  const exitCategoryLabel = EXIT_CATEGORY_LABELS[exitCategory];

  const triggerLabel = ev?.triggerCause?.label
    ? `${ev.triggerCause.label}${ev.triggerCause.direction && ev.triggerCause.threshold != null ? ` ${ev.triggerCause.direction} ${ev.triggerCause.threshold}` : ''}`
    : '';
  const rawRule = (triggerLabel || exitReason || instantDetail || exitNotes || '').trim();
  const exitRuleName = rawRule
    .replace(/^巡检确认漏退\s*[·|｜]\s*/, '')
    .replace(/^离线迟退\s*[·|｜]\s*/, '')
    .trim();
  const exitSummaryText = exitRuleName
    ? `${exitCategoryLabel}｜${exitRuleName}${offlineReplay?.liquidationCapped ? '（20x 强平封顶 -100%）' : ''}`
    : `${exitCategoryLabel}${offlineReplay?.liquidationCapped ? '（20x 强平封顶 -100%）' : ''}`;

  const detectorSource = c?.category
    || (c?.detectors ?? []).map(d => d.label).filter(Boolean).join(' + ')
    || '';

  // 手续费与毛净盈亏拆分
  const netPnl = typeof campaign.final_realized_pnl === 'number' && Number.isFinite(campaign.final_realized_pnl)
    ? campaign.final_realized_pnl : null;
  const costs = (instant as { costs?: { feeUsdt?: number; fundingUsdt?: number; totalCostUsdt?: number; grossPnl?: number } } | undefined)?.costs;
  const recordFee = tradeRecords.reduce((sum, r) => sum + (Number.isFinite(r.fee) ? r.fee : 0) + (Number.isFinite(r.openFeeUsd) ? (r.openFeeUsd ?? 0) : 0), 0);
  const totalFee = costs?.totalCostUsdt != null && Number.isFinite(costs.totalCostUsdt)
    ? costs.totalCostUsdt
    : costs?.feeUsdt != null
      ? (costs.feeUsdt + (costs.fundingUsdt ?? 0))
      : recordFee > 0 ? recordFee : null;
  let feePnlSplitText = '';
  if (netPnl != null && totalFee != null) {
    const grossPnl = costs?.grossPnl != null && Number.isFinite(costs.grossPnl) ? costs.grossPnl : netPnl + totalFee;
    feePnlSplitText = `毛盈亏 ${fmtSigned(grossPnl)} / 费用 ${(-Math.abs(totalFee)).toFixed(2)} / 净盈亏 ${fmtSigned(netPnl)} USDT`;
  } else if (netPnl != null) {
    feePnlSplitText = `毛盈亏 ${fmtSigned(netPnl)} / 费用 0.00 / 净盈亏 ${fmtSigned(netPnl)} USDT`;
  }

  // 理论触发时间与价格
  let theoreticalTriggerText = '';
  if (offlineReplay?.theoreticalTriggerAt != null) {
    const theoTime = formatUTC8(offlineReplay.theoreticalTriggerAt);
    const theoPrice = fmtPrice(offlineReplay.theoreticalTriggerPrice);
    const actualTime = offlineReplay.actualFillAt != null ? formatUTC8(offlineReplay.actualFillAt) : (campaign.closed_at ? formatUTC8(Date.parse(campaign.closed_at)) : '');
    const actualPrice = fmtPrice(offlineReplay.actualFillPrice ?? exitEvent?.price);
    if (offlineReplay.lateExit && actualTime && actualTime !== theoTime) {
      theoreticalTriggerText = `理论触发 ${theoTime}${theoPrice ? ` @ ${theoPrice}` : ''} → 实际补平 ${actualTime}${actualPrice ? ` @ ${actualPrice}` : ''}`;
    } else {
      theoreticalTriggerText = `${theoTime}${theoPrice ? ` @ ${theoPrice}` : ''}`;
    }
  } else if (ev?.confirmedAt != null) {
    const theoTime = formatUTC8(ev.confirmedAt);
    const theoPrice = fmtPrice(ev.triggerCause?.kind === 'box-stop' ? ev.triggerCause.threshold : exitEvent?.price);
    const closedMs = campaign.closed_at ? Date.parse(campaign.closed_at) : NaN;
    if (isOfflineLate && Number.isFinite(closedMs) && Math.abs(closedMs - ev.confirmedAt) >= 60_000) {
      theoreticalTriggerText = `理论触发 ${theoTime}${theoPrice ? ` @ ${theoPrice}` : ''} → 实际补平 ${formatUTC8(closedMs)}${exitEvent?.price ? ` @ ${fmtPrice(exitEvent.price)}` : ''}`;
    } else {
      theoreticalTriggerText = `${theoTime}${theoPrice ? ` @ ${theoPrice}` : ''}`;
    }
  }

  return {
    detectorSource,
    exitCategory,
    exitCategoryLabel,
    exitRuleName,
    exitSummaryText,
    feePnlSplitText,
    theoreticalTriggerText,
    isOfflineLateOrManual: isOfflineLate || isManual,
  };
}
