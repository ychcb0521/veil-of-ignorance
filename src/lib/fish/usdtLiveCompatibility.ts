import type { QualityGroup } from './quality';
import type { QualityAdditionFill, QualityAdditionRoundRule, QualityAdditionRule } from './qualityAddition';
import { HOLDING_LEDGER_ADDITION_VERSION } from './qualityHoldingLedger';
import { DBL5_MIRROR_MODE, type QualityMirrorTakeProfit } from './qualityMirror';
import { canonicalRouterJson, isRaceRouter, mergedRacePlan, validateQualityRouter, type QualityRouteDecision } from './qualityPlanRouter';
import { hasIndependentEntryStopRule, persistentStaticStopPct } from './qualityStaticDrawdownSell';

export interface ResolvedLiveAdditionRound {
  plan: QualityGroup;
  rule: QualityAdditionRule;
  round: QualityAdditionRule;
}

/**
 * Resolve a fixed-percentage mirror rule that can safely back an exchange-native
 * TAKE_PROFIT_MARKET order. Router plans qualify when both frozen branches carry
 * identical fixed-percentage mirror rules. Dynamic DBL-5 breakeven mirror rules
 * remain web-triggered so Binance never holds a stale price.
 */
export function nativeMirrorTakeProfitRule(plan?: QualityGroup): QualityMirrorTakeProfit | undefined {
  if (!plan) return;
  let rule: QualityMirrorTakeProfit | undefined;
  if (plan.router) {
    const a = plan.router.structure?.mirrorTakeProfit;
    const b = plan.router.attack?.mirrorTakeProfit;
    if (canonicalRouterJson(a) !== canonicalRouterJson(b)) return;
    rule = a;
  } else {
    rule = plan.mirrorTakeProfit;
  }
  if (!rule?.enabled || rule.mode || !(rule.sellPct > 0 && rule.sellPct <= 100) || !(Number.isFinite(rule.gainPct) && rule.gainPct > 0))
    return;
  return rule;
}

/**
 * Resolve the frozen addition rule & round configuration for live executor
 * verification, supporting normal plans, router plans (both per-round race and
 * 1st/2nd-addition split), and alternative attack rounds.
 */
export function resolveLiveAdditionRound(
  basePlan: QualityGroup | undefined,
  roundIndex: number,
  routeDecision?: QualityRouteDecision,
  lane?: QualityAdditionFill['lane'],
): ResolvedLiveAdditionRound | undefined {
  if (!basePlan || !Number.isInteger(roundIndex) || roundIndex < 0) return;
  let effectivePlan: QualityGroup;
  if (basePlan.router) {
    const router = basePlan.router;
    try { validateQualityRouter(router); } catch { return; }
    if (isRaceRouter(router)) {
      effectivePlan = mergedRacePlan(router);
    } else if (roundIndex < router.afterAdditions) {
      effectivePlan = router.structure;
    } else {
      const branch = routeDecision?.branch;
      if (branch !== 'structure' && branch !== 'attack') return;
      if (branch === 'attack') {
        if (routeDecision?.at == null || !Number.isFinite(routeDecision.reading) || !(routeDecision.reading! > router.threshold)) return;
      }
      effectivePlan = router[branch];
    }
  } else {
    effectivePlan = basePlan;
  }
  const rule = effectivePlan.addition;
  if (!rule?.enabled) return;
  const maxRounds = rule.maxRounds ?? (rule.quantityMode === 'calculator' && rule.repeat !== false ? Infinity : 1);
  if (roundIndex >= maxRounds) return;
  let roundConfig: QualityAdditionRule | undefined;
  if (rule.rounds?.length) {
    const attackFrom = rule.attackFromRound ?? 1;
    let selected: QualityAdditionRoundRule | undefined;
    if (lane === 'attack') {
      if (!rule.alternativeRounds?.length || roundIndex + 1 < attackFrom) return;
      selected = rule.alternativeRounds[roundIndex];
    } else {
      selected = rule.rounds[roundIndex];
    }
    if (!selected) return;
    roundConfig = { ...rule, ...selected };
  } else {
    if (lane === 'attack' || rule.alternativeRounds?.length) return;
    roundConfig = rule;
  }
  return { plan: effectivePlan, rule, round: roundConfig };
}

export interface UsdtLiveCompatibility {
  canAutoOpen: boolean;
  entryStopKind: 'box' | 'static' | 'both' | 'none';
  additionSupported: boolean;
  additionNote?: string;
  mirrorMode: 'none' | 'exchange-native' | 'web-triggered';
  liveOpenBlockReason?: string;
  warnings: string[];
}

function mirrorEnabled(plan: QualityGroup): QualityMirrorTakeProfit | undefined {
  const target = plan.router ? plan.router.structure : plan;
  return target.mirrorTakeProfit?.enabled ? target.mirrorTakeProfit : undefined;
}

function additionNeedsMirror(plan: QualityGroup): string | undefined {
  const branches = plan.router ? [plan.router.structure, plan.router.attack] : [plan];
  const mirror = mirrorEnabled(plan);
  if (mirror) return;
  for (const branch of branches) {
    const add = branch.addition;
    if (!add?.enabled) continue;
    if (add.quantityMode === 'entry') return '按首仓减仓余量加仓需要启用镜像止盈并在镜像成交后才能实盘加仓。';
    if (add.quantityMode === 'calculator' && add.positionVersion !== HOLDING_LEDGER_ADDITION_VERSION)
      return '该平衡公式加仓模板未启用通用持仓账，需要镜像止盈成交后才能实盘加仓。';
  }
}

/**
 * Assess Binance USDT-M live executor compatibility for a saved holding monitor
 * template without modifying any template parameters, versions, or fingerprints.
 */
export function assessUsdtLiveCompatibility(plan: QualityGroup): UsdtLiveCompatibility {
  const warnings: string[] = [];
  if (plan.engine) {
    return {
      canAutoOpen: false,
      entryStopKind: 'none',
      additionSupported: false,
      mirrorMode: 'none',
      liveOpenBlockReason: '历史旧引擎模板仅用于模拟与复盘，不支持币安实盘自动开仓或托管。',
      warnings,
    };
  }
  let routerValid = true;
  if (plan.router) {
    try { validateQualityRouter(plan.router); } catch { routerValid = false; }
  }
  const hasBox = routerValid && hasIndependentEntryStopRule(plan);
  const staticPct = routerValid ? persistentStaticStopPct(plan) : undefined;
  const hasStatic = staticPct !== undefined;
  const entryStopKind: UsdtLiveCompatibility['entryStopKind'] =
    hasBox && hasStatic ? 'both' : hasBox ? 'box' : hasStatic ? 'static' : 'none';
  const canAutoOpen = entryStopKind !== 'none';
  let liveOpenBlockReason: string | undefined;
  if (!routerValid) {
    liveOpenBlockReason = '条件分支配置未通过校验，币安实盘将拒绝自动开仓。';
  } else if (!canAutoOpen) {
    liveOpenBlockReason = '该模板未配置全程有效的触价箱体止损或静态最大回撤，币安实盘将跳过自动开仓（模拟持仓仍可运行）。';
  } else if (entryStopKind === 'box') {
    warnings.push('首仓实盘止损依赖当时已确认的箱体/防守线；若信号时刻尚未形成有效线，实盘将跳过该笔开仓。');
  }

  let additionSupported = true;
  let additionNote: string | undefined;
  const branches = plan.router ? [plan.router.structure, plan.router.attack] : [plan];
  const anyAddition = branches.some(b => b.addition?.enabled);
  if (anyAddition) {
    if (!routerValid) {
      additionSupported = false;
      additionNote = '条件分支配置无效，实盘加仓将被跳过。';
    } else {
      const mirrorHint = additionNeedsMirror(plan);
      if (mirrorHint) {
        additionNote = mirrorHint;
        warnings.push(mirrorHint);
      }
    }
  }

  const mirror = mirrorEnabled(plan);
  let mirrorMode: UsdtLiveCompatibility['mirrorMode'] = 'none';
  if (mirror) {
    if (nativeMirrorTakeProfitRule(plan)) {
      mirrorMode = 'exchange-native';
    } else if (mirror.mode === DBL5_MIRROR_MODE) {
      mirrorMode = 'web-triggered';
      warnings.push('DBL-5 反推镜像止盈价格随 5 分钟线动态变化，无法预先挂在币安交易所，需保持网页在线实时触发。');
    } else {
      mirrorMode = 'web-triggered';
      warnings.push('该镜像止盈配置不支持交易所预挂单，将由网页端在线实时触发。');
    }
  }

  return { canAutoOpen, entryStopKind, additionSupported, additionNote, mirrorMode, liveOpenBlockReason, warnings };
}
