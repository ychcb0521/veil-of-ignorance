import { instantOpeningNotional, instantPositionValuation, type InstantPositionFill } from './instantCampaign';
import type { QualityGroup, QualityResult } from './quality';
import { EVENT_MIRROR_MODE, type QualityMirrorFill } from './qualityMirror';
import { BOX_STOP_CHANNEL_LABELS, boxStopLabel, boxStopRuleEntries, isBoxBreak, type BoxStopRule } from './qualityBoxStop';
import { isDbl5Sell } from './qualityDbl5Sell';
import { mirrorHardStopActive, mirrorHardStopStageLabel, type MirrorHardStopStage } from './qualityMirrorHardStopStages';
import { POST_MIRROR_PROTECTION_LABEL, POST_MIRROR_PROTECTION_VERSION, postMirrorProtectionAt } from './qualityPostMirrorProtection';
import { routedQualityPlan } from './qualityPlanRouter';
import { effectiveQualitySellPlan } from './qualitySellStages';
import { activeHoldingVetoes, holdingVetoLabel } from './qualityVeto';
import { isStaticDrawdownSell, staticDrawdownThresholdAt } from './qualityStaticDrawdownSell';
import { SCREENED_MIRROR, SCREENED_STOP_PCT } from './screenedCda';

export interface PaperStopCandidate {
  label: string;
  price: number;
}

export interface PaperCondition {
  key: string;
  kind: 'mirror' | 'stop';
  at: number;
  symbol: string;
  label: string;
  price: number;
  quantity: number;
  mirrorSource?: 'pre-armed' | 'monitor';
  /** All currently active stop candidates sorted from highest (tightest) to lowest, for transparent inspection. */
  candidates?: PaperStopCandidate[];
}

const positive = (value: number) => Number.isFinite(value) && value > 0;

function currentStop(plan: QualityGroup | undefined, entry: number, buyAt: number, result?: QualityResult, mirror?: QualityMirrorFill) {
  if (!plan) return { price: entry * (1 - SCREENED_STOP_PCT / 100), label: '静态回撤止损' };
  const at = result?.endTime ?? result?.evaluatedAt ?? buyAt;
  const basis = result?.vetoPath?.entry ?? entry;
  const holdingPeak = entry * (1 + (result?.peakPct ?? 0) / 100);
  const peak = result?.vetoPath?.peak ?? holdingPeak;
  const candidates: PaperStopCandidate[] = [];
  let best: { price: number; label: string } | undefined;
  function consider(price: number, label: string) {
    if (!positive(price)) return;
    candidates.push({ price, label });
    if (!best || price > best.price) best = { price, label };
  }
  function considerBox(id: string, box: BoxStopRule, prefix: string, stageSuffix = '') {
    for (const { channel, enabled, rule } of boxStopRuleEntries(box)) {
      if (!enabled || rule.confirmation !== 'touch' || isBoxBreak(rule)) continue;
      const state = result?.boxStopStates?.[channel ? id + ':' + channel : id];
      if (state?.line != null && state.confirmedAt != null && state.confirmedAt <= at) {
        const channelPrefix = channel ? `${BOX_STOP_CHANNEL_LABELS[channel]}：` : '';
        consider(state.line, `${prefix}${channelPrefix}${boxStopLabel(rule)}${stageSuffix}`);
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
    considerBox(after ? 'ordinary-box-sell-after' : 'ordinary-box-sell-before', rule.boxSell, '主卖出线 · ');
  }
  const postMirrorAt = postMirrorProtectionAt(mirror);
  for (const veto of activeHoldingVetoes(plan.holdingVetoes)) {
    if (!mirrorHardStopActive(veto, mirror, at)) continue;
    if (veto.activation === POST_MIRROR_PROTECTION_VERSION && (postMirrorAt == null || at < postMirrorAt)) continue;
    if (veto.kind === 'box-stop' && veto.boxStop) {
      const stageSuffix = (veto.activation ? `（${POST_MIRROR_PROTECTION_LABEL}）` : '')
        + (veto.mirrorStage ? `（${mirrorHardStopStageLabel(veto.mirrorStage as MirrorHardStopStage)}）` : '');
      considerBox(veto.id, veto.boxStop, '硬性终止 · ', stageSuffix);
    }
    if (veto.kind === 'static-drawdown' || veto.kind === 'dynamic-drawdown') {
      const anchor = veto.kind === 'static-drawdown' ? basis : peak;
      consider(anchor * (1 - veto.threshold / 100), holdingVetoLabel(veto));
    }
  }
  if (!best) return undefined;
  candidates.sort((a, b) => b.price - a.price);
  return { ...best, candidates };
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
  const order=result ? result.paperRecovery?.order : position.paperMirrorOrder;
  const symbol=position.source.binanceSymbol??position.source.symbol;
  if (tp?.enabled && !held.mirror && !('mode' in tp && tp.mode === EVENT_MIRROR_MODE) && order?.id===position.id+':tp' && order.symbol===symbol
    && order.effectiveAt>=position.buyAt && positive(order.trigger) && positive(order.quantity)){
    rows.push({ ...base, at:order.effectiveAt, key:position.id+':mirror',kind:'mirror',
      label:'模拟预挂 · 按合约成交价触发',price:order.trigger,quantity:Math.min(held.remainingQuantity,order.quantity),mirrorSource:'pre-armed' });
  } else if (tp?.enabled && !held.mirror && !('mode' in tp && tp.mode)) {
    const price = held.entryPrice * (1 + tp.gainPct / 100);
    const originalQuantity = instantOpeningNotional(position) / held.entryPrice;
    const quantity = tp.sellPct === 100 ? held.remainingQuantity : Math.min(held.remainingQuantity, originalQuantity * tp.sellPct / 100);
    if (positive(price) && positive(quantity)) {
      rows.push({ ...base, key: position.id + ':mirror', kind: 'mirror', label: '监测条件 · 未生成模拟预挂', price, quantity, mirrorSource:'monitor' });
    }
  }
  const stop = currentStop(plan, held.entryPrice, position.buyAt, result, held.mirror);
  if (stop && positive(stop.price)) {
    rows.push({ ...base, ...stop, key: position.id + ':stop', kind: 'stop', quantity: held.remainingQuantity });
  }
  return rows;
}
