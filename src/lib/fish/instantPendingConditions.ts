import { instantPositionValuation, type InstantPositionFill } from './instantCampaign';
import type { QualityResult } from './quality';
import type { QualityMirrorFill } from './qualityMirror';
import { DBL5_MIRROR_MODE } from './qualityMirror';
import { mirrorHardStopActive } from './qualityMirrorHardStopStages';
import { postMirrorProtectionAt } from './qualityPostMirrorProtection';
import { routedQualityPlan } from './qualityPlanRouter';
import { effectiveQualitySellPlan } from './qualitySellStages';
import { activeHoldingVetoes, holdingVetoLabel } from './qualityVeto';
import { qualityExitAlgorithmLabel, qualityExitThresholdText, isStaticDrawdownSell, staticDrawdownThresholdAt } from './qualityStaticDrawdownSell';
import { SCREENED_CDA_LIMIT, SCREENED_MIRROR, SCREENED_STOP_PCT } from './screenedCda';

export interface PaperCondition { key: string; at: number; symbol: string; label: string; price?: number; quantity: number; side: 'buy' | 'sell' }

export function instantPendingConditions(position: InstantPositionFill, result?: QualityResult, mirror?: QualityMirrorFill): PaperCondition[] {
  if (result?.status === 'closed') return [];
  const held = instantPositionValuation(position, result, mirror);
  if (!(held.remainingQuantity > 0)) return [];
  const rows: PaperCondition[] = [];
  const add = (id: string, label: string, price?: number, quantity = held.remainingQuantity, side: PaperCondition['side'] = 'sell') =>
    rows.push({key: position.id + ':' + id, at: id === 'addition' ? result?.openingAdditionPreview?.at ?? position.buyAt : position.buyAt, symbol: position.source.symbol, label, price, quantity, side});
  const routed = position.monitor && routedQualityPlan(position.monitor.plan, result ?? {});
  const plan = routed && result ? effectiveQualitySellPlan(routed, result) : routed;
  const entry = result?.vetoPath?.entry ?? held.entryPrice;
  const tp = plan ? plan.mirrorTakeProfit : SCREENED_MIRROR;
  if (tp?.enabled && !held.mirror) {
    const original = held.totalQuantity - held.additions.reduce((total, fill) => total + fill.quantity, 0);
    const quantity = tp.sellPct === 100 ? held.remainingQuantity : Math.min(held.remainingQuantity, original * tp.sellPct / 100);
    const dynamic = 'mode' in tp && tp.mode === DBL5_MIRROR_MODE;
    add('mirror', dynamic ? '镜像止盈 · DBL-5 动态触发' : '镜像止盈', dynamic ? undefined : entry * (1 + tp.gainPct / 100), quantity);
  }
  if (!plan) {
    add('stop', '静态回撤止损', entry * (1 - SCREENED_STOP_PCT / 100));
    add('signal', 'CDA < ' + SCREENED_CDA_LIMIT + ' 或 DBL-5 防守线断裂');
    return rows;
  }
  const at = result?.endTime ?? result?.evaluatedAt ?? position.buyAt;
  const after = plan.combo && (result?.peakPct ?? 0) >= plan.combo.switchPct;
  const rule = after ? plan.combo!.after.rule : plan.rule;
  if (rule) {
    const name = after ? plan.combo!.after.label : plan.combo?.beforeLabel ?? plan.snapshot?.featureName ?? rule.metric;
    if (isStaticDrawdownSell(rule)) {
      const boundary = rule.mirrorScopeVersion ? postMirrorProtectionAt(held.mirror) : undefined;
      if (boundary == null || at < boundary) {
        const pct = staticDrawdownThresholdAt(rule, (at - position.buyAt) / 60_000);
        add('ordinary', '限制静态最大回撤', entry * (1 - pct / 100));
      }
    } else add('ordinary', qualityExitAlgorithmLabel(rule, name) + ' ' + qualityExitThresholdText(rule));
  }
  for (const veto of activeHoldingVetoes(plan.holdingVetoes)) {
    if (!mirrorHardStopActive(veto, held.mirror, at)) continue;
    const price = veto.kind === 'static-drawdown' ? entry * (1 - veto.threshold / 100) : undefined;
    add('veto:' + veto.id, holdingVetoLabel(veto), price);
  }
  const addition = result?.openingAdditionPreview;
  if (addition && addition.at === result?.endTime && (addition.price ?? 0) > 0 && (addition.quantity ?? 0) > 0 && result?.additionsBlockedAt == null) {
    add('addition', `第 ${addition.round} 次加仓预估`, addition.price, addition.quantity, 'buy');
  }
  return rows;
}
