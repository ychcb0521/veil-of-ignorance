import type { QualityGroup } from './quality';
import type { QualityAdditionFill, QualityAdditionRoundRule, QualityAdditionRule } from './qualityAddition';
import { HOLDING_LEDGER_ADDITION_VERSION } from './qualityHoldingLedger';
import { EVENT_MIRROR_MODE, DBL5_MIRROR_MODE, type QualityMirrorTakeProfit } from './qualityMirror';
import { canonicalRouterJson, isRaceRouter, mergedRacePlan, validateQualityRouter, type QualityRouteDecision } from './qualityPlanRouter';
import { hasIndependentEntryStopRule, persistentStaticStopPct } from './qualityStaticDrawdownSell';

import { stagedHoldingVetoes } from './qualityVetoStages';
import { isLimitedStaticDrawdownVeto } from './qualityVeto';
import { MIRROR_I15, LIVE_FEE_MIRROR } from './qualityMirror';
import { wantsTemplateLineNativeStop, wantsTightestNativeStop } from './usdtNativeStop';
import { wantsLiveAdditionV2 } from './usdtLiveAddition';
import { LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, liveEntryVersionOf } from './usdtLiveEntryV2';

export function wantsMirrorI15(plan?:QualityGroup):boolean {
  if(plan?.router)return wantsMirrorI15(plan.router.structure)||wantsMirrorI15(plan.router.attack);
  return wantsEventMirror(plan)&&plan?.mirrorTakeProfit?.event?.nonProfitExit===MIRROR_I15;
}

export function wantsEventMirror(plan?: QualityGroup): boolean {
  if (!plan) return false;
  if (plan.router) return wantsEventMirror(plan.router.structure) || wantsEventMirror(plan.router.attack);
  return !!plan.mirrorTakeProfit?.enabled && plan.mirrorTakeProfit.mode === EVENT_MIRROR_MODE;
}

export function wantsFeeMirror(plan?: QualityGroup): boolean {
  if (!plan) return false;
  if (plan.router) return wantsFeeMirror(plan.router.structure) || wantsFeeMirror(plan.router.attack);
  return !!plan.mirrorTakeProfit?.enabled && plan.mirrorTakeProfit.liveSizing === LIVE_FEE_MIRROR;
}

/** Before the first addition, resolve the free static drawdown active after the mirror. */
export function feeMirrorDrawdown(plan?: QualityGroup): number | undefined {
  if (!plan) return;
  if (plan.router) {
    const a = feeMirrorDrawdown(plan.router.structure);
    return a === feeMirrorDrawdown(plan.router.attack) ? a : undefined;
  }
  const thresholds = (plan.holdingVetoes ?? []).filter(v => v.enabled && v.kind === 'static-drawdown' &&
    v.direction === '>=' && !isLimitedStaticDrawdownVeto(v) && v.mirrorStage?.stage !== 'before')
    .map(v => v.threshold);
  if (thresholds.length && thresholds.every(v => Number.isFinite(v) && v > 0 && v < 100)) return Math.min(...thresholds);
}

/** The exchange stop follows the active frozen branch and the number of real addition rounds. */
export function liveFreeStaticDrawdown(plan: QualityGroup | undefined, additions: number, route?: QualityRouteDecision): number | undefined {
  if (!plan) return;
  if (plan.router) {
    const router = plan.router;
    if (!isRaceRouter(router)) {
      const branch = additions < router.afterAdditions ? 'structure' : route?.branch;
      if (branch === 'structure' || branch === 'attack') return liveFreeStaticDrawdown(router[branch],additions);
    }
    const a = liveFreeStaticDrawdown(router.structure,additions);
    return a === liveFreeStaticDrawdown(router.attack,additions) ? a : undefined;
  }
  return feeMirrorDrawdown({...plan,holdingVetoes:stagedHoldingVetoes(plan,additions)});
}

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
/** 【用户要求】2026-12-12 交易所止损镜像前取限制静态最大回撤（执行端 1095 起，提交 0dab0e5b）。 */
export const MIRROR_PHASE_LIMITED_STOP_EXECUTOR = 1095;
export const MIRROR_PHASE_LIMITED_STOP_NOTE = '实盘交易所止损按镜像阶段挂：镜像前取限制静态最大回撤（多条取最紧），镜像有成交（含部分成交）后按镜像后阶段重挂；须本机执行端 1095 及以上，低于 1095 的执行端只按全程有效的静态回撤挂止损，请切换执行端。';
/** 模板是否用到「镜像阶段限制静态最大回撤 → 交易所止损」：native-stop v3 且有启用的限制静态最大回撤。 */
export function wantsMirrorPhaseLimitedStop(plan: QualityGroup): boolean {
  if (!wantsTemplateLineNativeStop(plan)) return false;
  const branches = plan.router ? [plan.router.structure, plan.router.attack] : [plan];
  return branches.some(branch => [...branch.holdingVetoes ?? [], ...(branch.vetoStages ?? []).flatMap(stage => stage.conditions)]
    .some(v => v.enabled && isLimitedStaticDrawdownVeto(v)));
}
/** 在役执行端低于 1095 时给出切换提示；版本未知时不提示。 */
export function mirrorPhaseLimitedStopExecutorWarning(build: number | undefined): string | undefined {
  return build !== undefined && build < MIRROR_PHASE_LIMITED_STOP_EXECUTOR
    ? `在役执行端 ${build} 低于 ${MIRROR_PHASE_LIMITED_STOP_EXECUTOR}：镜像前的限制静态最大回撤不会挂到交易所，请切换到新执行端包（由你本人切换）。` : undefined;
}

export function assessUsdtLiveCompatibility(plan: QualityGroup, executorBuild?: number): UsdtLiveCompatibility {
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
  const invalidFeeMirror = wantsFeeMirror(plan) && (!nativeMirrorTakeProfitRule(plan) || !feeMirrorDrawdown(plan));
  const canAutoOpen = entryStopKind !== 'none' && !invalidFeeMirror;
  let liveOpenBlockReason: string | undefined;
  if (!routerValid) {
    liveOpenBlockReason = '条件分支配置未通过校验，币安实盘将拒绝自动开仓。';
  } else if (invalidFeeMirror) {
    liveOpenBlockReason = '手续费保本需要固定涨幅镜像及镜像后有效的自由静态最大回撤，分支方案须有相同的镜像和回撤配置。';
  } else if (!canAutoOpen) {
    liveOpenBlockReason = '该模板未配置全程有效的触价箱体止损或静态最大回撤，币安实盘将跳过自动开仓（模拟持仓仍可运行）。';
  } else if (entryStopKind === 'box') {
    warnings.push('首仓实盘止损依赖当时已确认的箱体/防守线；若信号时刻尚未形成有效线，实盘将跳过该笔开仓。');
  } else if (entryStopKind === 'both') {
    // entry-pct-fallback-v1（2026-12-07 用户决定「用百分比止损先开」）。
    warnings.push('箱体/防守线尚未确认时，本机执行端（entry-pct-fallback-v1 起）先按静态最大回撤百分比止损开仓，线确认后止损上移；旧版执行端仍会等线确认。');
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
    } else if (mirror.mode === EVENT_MIRROR_MODE) {
      mirrorMode = 'web-triggered';
      warnings.push('事件镜像需网页在线，并从支持动态定量的执行器新开首仓。触发后按买一价和实际手续费计算，不能预挂。选线仅用于计算减仓量，不会新增止损单。');
    } else if (mirror.mode === DBL5_MIRROR_MODE) {
      mirrorMode = 'web-triggered';
      warnings.push('DBL-5 反推镜像止盈价格随 5 分钟线动态变化，无法预先挂在币安交易所，需保持网页在线实时触发。');
    } else {
      mirrorMode = 'web-triggered';
      warnings.push('该镜像止盈配置不支持交易所预挂单，将由网页端在线实时触发。');
    }
  }

  const entryVersion = liveEntryVersionOf(plan);
  if (entryVersion === LIVE_ENTRY_V2)
    warnings.push('实盘首仓从入选确认起算（live-entry-v2）须本机执行端更新到支持此项的版本并重启后才生效；旧执行端仍只接首次捕到 120 秒内确认的信号。');
  if (entryVersion === LIVE_ENTRY_V3)
    warnings.push('实盘首仓捕到起 300 秒（live-entry-v3）须本机执行端 1049 及以后才生效；旧执行端仍按首次捕到 120 秒处理。');
  if (entryVersion === LIVE_ENTRY_V4)
    warnings.push('实盘首仓入选起 300 秒（live-entry-v4）须本机执行端 1049 及以后才生效；旧执行端仍按入选起 120 秒、卖一价 1% 处理。');
  if (wantsLiveAdditionV2(plan))
    warnings.push('实盘加仓完整执行（live-addition-v2）须本机执行端更新到支持此项的版本并重启后才生效；旧执行端仍按原口径加仓。');
  if (wantsTemplateLineNativeStop(plan))
    warnings.push('交易所止损取模板卖出线（native-stop-template-lines-v3）须本机执行端更新到支持此项的版本并重启后才生效；旧执行端会按原口径挂止损。');
  if (wantsTightestNativeStop(plan))
    warnings.push('交易所止损取最小损失参照（native-stop-tightest-v2）须本机执行端更新到支持此项的版本并重启后才生效；旧执行端仍按原口径挂止损。');
  if (wantsMirrorPhaseLimitedStop(plan)) {
    warnings.push(MIRROR_PHASE_LIMITED_STOP_NOTE);
    const old = mirrorPhaseLimitedStopExecutorWarning(executorBuild);
    if (old) warnings.push(old);
  }

  return { canAutoOpen, entryStopKind, additionSupported, additionNote, mirrorMode, liveOpenBlockReason, warnings };
}
