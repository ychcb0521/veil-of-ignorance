import { instantOpeningNotional, instantPositionValuation, type InstantPositionFill } from './instantCampaign';
import type { QualityGroup, QualityResult } from './quality';
import { DBL5_MIRROR_MODE, type QualityMirrorFill } from './qualityMirror';
import { boxStopLabel, boxStopRuleEntries, isBoxBreak, type BoxStopRule } from './qualityBoxStop';
import { isDbl5Sell } from './qualityDbl5Sell';
import { mirrorHardStopActive } from './qualityMirrorHardStopStages';
import { postMirrorProtectionAt } from './qualityPostMirrorProtection';
import { routedQualityPlan } from './qualityPlanRouter';
import { effectiveQualitySellPlan } from './qualitySellStages';
import { activeHoldingVetoes, holdingVetoLabel } from './qualityVeto';
import { isStaticDrawdownSell, staticDrawdownThresholdAt } from './qualityStaticDrawdownSell';
import { SCREENED_MIRROR, SCREENED_STOP_PCT } from './screenedCda';

export interface PaperCondition {
  key: string;
  kind: 'mirror' | 'stop';
  at: number;
  symbol: string;
  label: string;
  price: number;
  quantity: number;
}

const positive = (value: number) => Number.isFinite(value) && value > 0;

function currentStop(plan: QualityGroup | undefined, entry: number, buyAt: number, result?: QualityResult, mirror?: QualityMirrorFill) {
  if (!plan) return { price: entry * (1 - SCREENED_STOP_PCT / 100), label: '静态回撤止损' };
  const at = result?.endTime ?? result?.evaluatedAt ?? buyAt;
  const basis = result?.vetoPath?.entry ?? entry;
  const holdingPeak = entry * (1 + (result?.peakPct ?? 0) / 100);
  const peak = result?.vetoPath?.peak ?? holdingPeak;
  let best: { price: number; label: string } | undefined;
  function consider(price: number, label: string) {
    if (positive(price) && (!best || price > best.price)) best = { price, label };
  }
  function considerBox(id: string, box: BoxStopRule) {
    for (const { channel, enabled, rule } of boxStopRuleEntries(box)) {
      if (!enabled || rule.confirmation !== 'touch' || isBoxBreak(rule)) continue;
      const state = result?.boxStopStates?.[channel ? id + ':' + channel : id];
      if (state?.line != null && state.confirmedAt != null && state.confirmedAt <= at) {
        consider(state.line, boxStopLabel(rule));
      }
    }
  }

  const after = plan.combo && Math.max(holdingPeak, peak) >= basis * (1 + plan.combo.switchPct / 100) * (1 - 1e-12);
  const rule = after ? plan.combo!.after.rule : plan.rule;
  if (isStaticDrawdownSell(rule)) {
    const boundary = rule.mirrorScopeVersion ? postMirrorProtectionAt(mirror) : undefined;
    if (boundary == null || at < boundary) {
      const pct = staticDrawdownThresholdAt(rule, (at - buyAt) / 60_000);
      consider(basis * (1 - pct / 100), `限制静态最大回撤 ≥ ${pct}%`);
    }
  } else if (isDbl5Sell(rule)) {
    considerBox(after ? 'ordinary-box-sell-after' : 'ordinary-box-sell-before', rule.boxSell);
  }
  for (const veto of activeHoldingVetoes(plan.holdingVetoes)) {
    if (!mirrorHardStopActive(veto, mirror, at)) continue;
    if (veto.kind === 'box-stop' && veto.boxStop) considerBox(veto.id, veto.boxStop);
    if (veto.kind === 'static-drawdown' || veto.kind === 'dynamic-drawdown') {
      const anchor = veto.kind === 'static-drawdown' ? basis : peak;
      consider(anchor * (1 - veto.threshold / 100), holdingVetoLabel(veto));
    }
  }
  return best;
}

/** Display only. The holding monitor independently evaluates every enabled exit rule. */
export function instantPendingConditions(position: InstantPositionFill, result?: QualityResult, mirror?: QualityMirrorFill): PaperCondition[] {
  if (result?.status === 'closed') return [];
  const held = instantPositionValuation(position, result, mirror);
  if (!positive(held.remainingQuantity) || !positive(held.entryPrice)) return [];
  const routed = position.monitor && routedQualityPlan(position.monitor.plan, result ?? {});
  const plan = routed && result ? effectiveQualitySellPlan(routed, result) : routed;
  const base = { at: position.buyAt, symbol: position.source.symbol };
  const rows: PaperCondition[] = [];
  const tp = plan ? plan.mirrorTakeProfit : SCREENED_MIRROR;
  if (tp?.enabled && !held.mirror && !('mode' in tp && tp.mode === DBL5_MIRROR_MODE)) {
    const price = held.entryPrice * (1 + tp.gainPct / 100);
    const originalQuantity = instantOpeningNotional(position) / held.entryPrice;
    const quantity = tp.sellPct === 100 ? held.remainingQuantity : Math.min(held.remainingQuantity, originalQuantity * tp.sellPct / 100);
    if (positive(price) && positive(quantity)) {
      rows.push({ ...base, key: position.id + ':mirror', kind: 'mirror', label: '镜像止盈', price, quantity });
    }
  }
  const stop = currentStop(plan, held.entryPrice, position.buyAt, result, held.mirror);
  if (stop && positive(stop.price)) {
    rows.push({ ...base, ...stop, key: position.id + ':stop', kind: 'stop', quantity: held.remainingQuantity });
  }
  return rows;
}
