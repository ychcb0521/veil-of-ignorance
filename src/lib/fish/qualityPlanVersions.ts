import {checkDigest} from './liveDigest';
import {gapIdentity} from '@/lib/fish/paperGap';
import {isPhase} from './entryPhases';
import {isMarketAdx} from './marketAdx';
import {STRENGTH_ID} from './strengthDefinition';
import {HOLDING_DURATION_VERSION,HOLDING_COMPASS_VERSION,validateHoldingCompass,compassIdentity} from './holdingCompass';
import {SELL_DURATION_VERSION,checkDownCross,sellThresholdText} from './qualityDownCross';
import { COUNT_VERSION,requiredCount } from './triggerCount';
import { BOUNDARY_VERSION, hasBoundaryRules, revisedBoundaries } from './qualityBoundaries';
import {flowExitIdentity} from './qualityFlow';
import {FLOW_VERSION} from './turingFlow';
import { readBackgroundConfig } from './backgroundRegistry';
import {isSelectedL0,L0_DBL5,LIMITED_STATIC_DRAWDOWN_VETO_VERSION,LIMITED_STATIC_DRAWDOWN_LABEL,isLimitedStaticDrawdownVeto} from './qualityVeto';
import {MIRROR_DEADLINE_KIND,MIRROR_DEADLINE_VERSION} from './qualityMirrorDeadline';
import {MIRROR_LOSS_REVIEW_KIND} from './qualityMirrorLossReview';
import {CLASSIFIED_IMPULSE_LINE_K_POSITION_VERSION,CLASSIFIED_IMPULSE_ORIGIN_K_POSITION_VERSION,classifiedImpulsePositionsIdentity,classifiedImpulsePositionLabel} from './qualityClassifiedImpulsePosition';
import {HOLDING_IMPULSE_1115_CLASSIFICATION_VERSION,holdingImpulse1115Identity} from './holdingImpulse1115Classification';
import {POST_MIRROR_PROTECTION_VERSION,POST_MIRROR_PROTECTION_LABEL} from './qualityPostMirrorProtection';
import {MIRROR_HARD_STOP_STAGES_VERSION} from './qualityMirrorHardStopStages';
import {IMPULSE_1115_CLASSIFICATION_VERSION,IMPULSE_1115_CLASSIFICATION_LABEL} from '@/lib/impulse1115Classification';
import { CDA_HOURLY_ID, CDA_HOURLY_LABEL } from '@/lib/cdaPeriods';
import { INTERVAL_LABEL } from '@/lib/deepDig/features';
import { ADDITION_INDICATOR_TIME_VERSION, INDICATOR_FORMULA_TIME_VERSION, INDICATOR_PERIOD_VERSION, hasAdditionMetricTime, hasMetricPeriodOverride, hasMetricFormulaTimeOverride } from './qualityAdditionMetric';
import { expressionConditions } from './preEntryThreeStage';
import {DBL5_1115_POSITION_RACE_VERSION,DBL5_GUARD_PLUS_LABEL,DBL5_GUARD_PLUS_PARAMS,DBL5_GUARD_PLUS_VERSION,IMPULSE_1115_CONFIGURABLE_K_VERSION,IMPULSE_1115_DISPLAY_NAME,IMPULSE_1115_POSITION_LABEL,dbl5GuardPlusParams} from '@/lib/dbl5GuardPlus';
import {HOLDING_LEDGER_ADDITION_VERSION} from './qualityHoldingLedger';
import {defaultBoxBreak,BOX_STOP_KIND,freezeBoxStop,isBoxBreak,isBoxSecondBreak,boxStopAlgorithmLabel,boxStopLabel,boxStopIdentity,boxStopRuleEntries} from './qualityBoxStop';
import { freezePreEntryConditions, preEntryConditionsVersion } from './preEntryConditions';
import { routerFingerprint, routerVersionSummary, validateQualityRouter, equivalentRouterVersion } from './qualityPlanRouter';
import { qualityAdvantageFingerprint, validateQualityAdvantage, QUALITY_ADVANTAGE_VERSION } from './qualityAdvantage';
import { DOUBLE_DROP_VERSION } from './qualityDoubleDrop';
import { INDICATOR_ENTRY_VETO_VERSION, LOWER_WICK_VETO_VERSION, VETO_HISTORY_VERSION, GUARD_DISTANCE_VETO_VERSION, BOX_BREAK_VETO_VERSION, additionVetoIdentity, validateAdditionVetoes, isFiveMinuteShapeVeto } from './qualityAdditionVeto';
import { compatibleHoldingParameterOrder, compatibleAdditionParameterOrder } from './qualityPlanParameterCompatibility';
import { freezePreEntryThreeStage, threeStageFingerprint, stableEntryJson, PRE_ENTRY_OPTIONAL_STAGES_VERSION, PRE_ENTRY_SIGNAL_ANCHOR_VERSION } from './preEntryThreeStage';
import { ENTRY_STALL_TURN_5M_VERSION, PULLBACK_NEW_HIGH_5M_VERSION } from './preEntryStallTurn5m';
import { STATIC_FILTER_VERSION } from './qualityStaticFilterPlan';
import { LIVE_ADDITION_V2, LIVE_ADDITION_V2_LABEL, LIVE_ADDITION_V2_SUMMARY } from './usdtLiveAddition';
import { isLiveEntryVersion, LIVE_ENTRY_LABELS } from './usdtLiveEntryV2';
import { NATIVE_STOP_VERSIONS, nativeStopVersionLabel, nativeStopVersionSummary } from './usdtNativeStop';
/**
 * 【用户要求】2026-11-02 「持仓监测」模板里涉及的所有算法都要版本保护：保存模板时冻结一份版本清单，
 * 之后代码里任何一项的逻辑变了（版本号变了），模板不会悄悄按新逻辑运行，而是明确指出哪一项变了、拒绝运行。
 *
 * 版本从两处来：
 *  - 引擎版本号：代码里写死的标记（如 holding-veto-v3、mirror-limit-v1、dbl-5-v2）。改了引擎逻辑的人必须换新标记。
 *  - 公式指纹：卖出算法、方向指标、否决指标等用户公式，取公式全文与参数的短哈希。公式改一个字，指纹就变。
 */
import { qualityPositionIdentity, validateQualityPositionManagement } from './qualityPositionManagement';
import { shortFishHash } from './algorithm';
import type { QualityGroup } from './quality';
import { qualityComboIdentity, qualityVetoVersion } from './quality';
import {isDbl5Sell} from './qualityDbl5Sell';
import { isStaticDrawdownSell, qualityExitThresholdText, STATIC_DRAWDOWN_SELL_LABEL } from './qualityStaticDrawdownSell';
import { activeHoldingVetoes, holdingVetoIdentity, holdingVetoLabel, validateHoldingVeto } from './qualityVeto';
import { MIRROR_I15, MIRROR_I, EVENT_MIRROR_MODE, mirrorLabel, DBL5_MIRROR_MODE, mirrorExecutionIdentity, mirrorIdentity } from './qualityMirror';
import { ADDITION_ROUND_EXITS_VERSION, additionExitIdentity, ADDITION_PROFIT_FLOOR_VERSION, ADDITION_POSITION_FLOOR_INTRABAR_VERSION, activeDetectorPrerequisite, additionIdentity, additionIncreaseIdentity, additionMirrorIdentity, qualityAdditionConditions, qualityAdditionPrerequisites } from './qualityAddition';
import { ADDITION_FIRST, qualityVetoStagesIdentity } from './qualityVetoStages';
import { additionContinuationIdentity, additionContinuationLabel, validateAdditionContinuation } from './qualityAdditionContinuation';
import { qualitySellStagesIdentity } from './qualitySellStages';
import { BOX_K_EXECUTION_VERSIONS, boxAlgorithmVersion, freezeStructureVersions, structureVersions } from './boxAlgorithmVersions';
import { structureKSourceLabel } from './qualityAdditionStructure';
import type { FishSnapshot } from './algorithm';
import { hasPreBoxAdditionShape, isLegacyQualityPlan, legacyPlanVersions, withLegacyEngine } from './qualityLegacyEngine';

export interface PlanVersionEntry {
  /** 稳定键：同一方案前后比较时按它对齐。 */
  key: string;
  /** 所属部分：卖出算法、镜像平衡减仓、硬性终止、加仓、箱体算法…… */
  part: string;
  /** 这一项是什么（如「CDA < 0.5」「DBL-5 v2」）。 */
  name: string;
  /** 版本：引擎版本号和 / 或公式指纹。 */
  version: string;
  /** 一句话说明这一版的逻辑。 */
  summary: string;
}
const VERSION_TAG = /^[a-z][a-z0-9]*(?:-[a-z0-9.]+)*-v\d+$/;
/** 从身份数组里取出全部引擎版本号（如 holding-veto-v3），按出现顺序去重。 */
export function versionTags(value: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown) => { if (typeof x === 'string') { if (VERSION_TAG.test(x) && !out.includes(x)) out.push(x); } else if (Array.isArray(x)) x.forEach(walk); };
  walk(value); return out;
}
/** 公式指纹：公式全文 + 周期 + 缩放 + 统计口径。 */
export const formulaFingerprint = (s: Pick<FishSnapshot, 'definitionKey'> & Partial<Pick<FishSnapshot, 'interval' | 'scale' | 'statistic'>>) =>
  '公式 #' + shortFishHash(JSON.stringify([s.definitionKey, s.interval ?? null, s.scale ?? null, s.statistic ?? null]));
const join = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' · ');

/** 方案涉及的全部算法及其版本（顺序：卖出 → 组合切换 → 执行 → 镜像 → 硬性终止 → 加仓 → 各次加仓的箱体与方向 → 加仓后切换）。 */
export function qualityPlanVersions(plan: QualityGroup): PlanVersionEntry[] {
  validateQualityAdvantage(plan);
  const initialization: PlanVersionEntry[] = plan.initialization ? [{ key: 'initialization', part: '历史初始化', name: '图灵杯首根行情初始化', version: plan.initialization, summary: '从已有首根完整 K 线初始化；初期无定义的指标等待，不补造历史。与完整历史预热读数不同，原方案保留。' }] : [];
  if (plan.staticFilter) return [...initialization, {
    key: 'static-filter', part: '静态过滤', name: '买前过滤与信号时点读数',
    version: STATIC_FILTER_VERSION + ' · 参数 #' + shortFishHash(stableEntryJson(plan.staticFilter)),
    summary: '冻结各条过滤条件及信号读数的公式、参数、周期和启用状态。过滤使用买入前最后一根已收盘 K 线。',
  }];
  if (plan.firstEntryVetoes?.length) {
    if(plan.firstEntryVetoes.some(rule=>rule.kind!=='indicator')) throw Error('首仓否决须使用指标算法');
    validateAdditionVetoes(plan.firstEntryVetoes);
    initialization.push({key:'first-entry-veto',part:'首仓',name:'拒绝开仓',version:'holding-first-entry-veto-v1 · 参数 #'+shortFishHash(stableEntryJson(plan.firstEntryVetoes)),summary:'首仓时读取各算法最近已收盘值，任一启用条件命中即跳过本次开仓。'});
  }
  if (plan.positionManagement && !isLegacyQualityPlan(plan)) {
    validateQualityPositionManagement(plan.positionManagement);
    const { version, leverage, notional } = plan.positionManagement;
    initialization.push({ key: 'position-management', part: '仓位管理', name: '首仓名义仓位与杠杆',
      version: version + ' · 参数 #' + shortFishHash(JSON.stringify(qualityPositionIdentity(plan.positionManagement))),
      summary: '首仓 ' + notional + ' USDT · ' + leverage + ' 倍杠杆。按名义金额计算成交数量、盈亏与加仓，保证金按杠杆折算。' });
  }
  if(plan.router){
    validateQualityRouter(plan.router);
    return [...initialization,{key:'router',part:'条件分支',name:'结构为底·强势进攻',version:plan.router.version+' · 参数 #'+routerFingerprint(plan.router),summary:routerVersionSummary(plan.router)},...(['structure','attack'] as const).flatMap(branch=>qualityPlanVersions(plan.router![branch]).map(e=>({...e,key:branch+':'+e.key,part:(branch==='structure'?'结构分支 · ':'进攻分支 · ')+e.part})))];
  }
  // 【用户要求】2026-11-03 旧引擎方案：整套交给冻结的 10-31 引擎，版本＝引擎＋全部参数指纹
  if (isLegacyQualityPlan(plan)) return legacyPlanVersions(plan);
  const out: PlanVersionEntry[] = [...initialization];
  const sellers=[['main',plan.rule],['after',plan.combo?.after.rule],...(plan.sellStages??[]).map(s=>['addition-'+s.afterAdditions,s.rule] as const)] as const;
  for (const [slot,rule] of sellers)if(rule?.downCross!==undefined){
    checkDownCross(rule);
    out.push({key:'sell-down-cross-'+slot,part:'卖出算法',name:sellThresholdText(rule),
      version:rule.downCross.version+' · 参数 #'+shortFishHash(stableEntryJson([slot,rule,plan.execution,plan.combo?.switchPct])),
      summary:rule.downCross.version===SELL_DURATION_VERSION?'同一卖出阶段从首次满足的读数起连续计时，严格超过时长计一次，回到阈值或中断后重新计时。':'同阶段先观察起点，严格低于终点才计一次。区间从最近一次达到起点计时，重新达到起点后才能再触发。'});
  }
  let timed=false;
  const compassRows=[['initial',plan.holdingVetoes??[]] as const,...(plan.vetoStages??[]).map(s=>[s.afterAdditions,s.conditions] as const)]
    .flatMap(([slot,rows])=>rows.filter(v=>v.compass!==undefined).map(v=>{
      validateHoldingCompass(v);
      if(v.compass?.mode==='duration')timed=true;
      return [slot,v.enabled,v.direction,v.threshold,v.snapshot?.definitionKey,v.metric,v.activation,v.mirrorStage,compassIdentity(v.compass)];
    }));
  if(compassRows.length)out.push({key:'holding-compass',part:'硬性终止',name:timed?'指标持续时间与穿越':'指标穿越与区间',
    version:(timed?HOLDING_DURATION_VERSION:HOLDING_COMPASS_VERSION)+' · 参数 #'+shortFishHash(stableEntryJson(compassRows)),
    summary:timed?'从持仓条件生效后首次严格满足的分钟读数起计时。首次超过指定时长计一次，等于门槛、反向或断档重新计时。':'按持仓期间已完成的分钟复原各指标。单点须严格越过，区间穿越从起点外侧到触及终点。趋势起源按首次达标核验。'});
  const counted: [string,number][]=[];
  function collect(value:unknown,path:string) {
    if(!value || typeof value!=='object')return;
    if('triggerCount' in value && value.triggerCount!==undefined)
      counted.push([path,requiredCount(value as import('./triggerCount').Counted)]);
    for(const [key,child] of Object.entries(value)) if(key!=='snapshot' && key!=='versions' && key!=='frozenVersions' && typeof child==='object') collect(child,path+'.'+key);
  }
  collect(plan,'plan');
  if(counted.length)out.push({key:'trigger-count',part:'指标条件',name:'独立触发次数',version:COUNT_VERSION+' · 参数 #'+shortFishHash(stableEntryJson(counted.sort())),summary:'连续满足只计一次，离开后可再次触发。'});

  if (hasBoundaryRules(plan) && revisedBoundaries(plan)) out.push({
    key:'holding-boundaries',part:'持仓监测',name:'阈值边界',version:BOUNDARY_VERSION,
    summary:'短时跌幅含等号，镜像开盘触价与成交使用相同精度，加仓方向条件包含等号和零增幅。'
  });
  if (plan.nativeStopVersion) {
    if (!NATIVE_STOP_VERSIONS.includes(plan.nativeStopVersion)) throw Error('交易所止损口径版本无法识别');
    out.push({key:'native-stop',part:'币安实盘',name:nativeStopVersionLabel(plan.nativeStopVersion),version:plan.nativeStopVersion,summary:nativeStopVersionSummary(plan.nativeStopVersion)});
  }
  if (plan.liveAdditionVersion) {
    if (plan.liveAdditionVersion !== LIVE_ADDITION_V2) throw Error('实盘加仓执行口径版本无法识别');
    out.push({key:'live-addition',part:'币安实盘',name:LIVE_ADDITION_V2_LABEL,version:plan.liveAdditionVersion,summary:LIVE_ADDITION_V2_SUMMARY});
  }
  if (plan.liveEntryVersion) {
    if (!isLiveEntryVersion(plan.liveEntryVersion)) throw Error('实盘首仓有效期口径版本无法识别');
    const entry = LIVE_ENTRY_LABELS[plan.liveEntryVersion];
    out.push({key:'live-entry',part:'币安实盘',name:entry.label,version:plan.liveEntryVersion,summary:entry.summary});
  }
  const stallTurn=plan.preEntryThreeStage?.stallTurn;
  if(stallTurn?.enabled)out.push({key:'entry-stall-turn',part:'动态筛选·一票否决',name:'上涨后滞涨转弱／猛烈回调未创新高',version:stallTurn.version+' · 参数 #'+shortFishHash(stableEntryJson(stallTurn)),summary:stallTurn.version===ENTRY_STALL_TURN_5M_VERSION?'仅用已收盘5分钟K线；三段时间为5分钟整数倍，涨不动且转弱时锁定；连续5分钟收盘递升并收复局部高点才解除。猛烈回调锁定须5分钟收盘严格突破冻结前高。盘中不更新触发或解除，独立历史重建；原1分钟模板继续按原版本执行。':'上涨、滞涨、转弱依次成立时锁定，连续收盘递升且收复局部收盘高点才解除；可同时启用猛烈回调锁定，须分钟收盘严格突破冻结前高才解除。两者任一成立即否决，仅用已收盘分钟，独立历史重建。研究初值，不改变旧模板。'});
  const sharedVetoes=[...(plan.preEntryThreeStage?.additionVetoes??[]),...(plan.preEntryConditions?.entryVetoes??[]),...(plan.addition?.enabled?[plan.addition,...(plan.addition.rounds??[]),...(plan.addition.alternativeRounds??[])].flatMap(r=>r.entryVetoes??[]):[])].filter(v=>v.enabled);
  const cbaVetoes=sharedVetoes.filter(v=>v.kind==='cba-weak');
  if(cbaVetoes.length){
    validateAdditionVetoes(cbaVetoes);
    out.push({key:'cba-weak',part:'共用一票否决',name:'CBA 弱势否决',version:cbaVetoes[0].flowVersion+' · '+FLOW_VERSION,summary:'动态筛选或首笔加仓前，已收盘 5 分钟 CBA ≤ 自身 avg₂ 时否决。主备独立，首笔实际成交后停用。'});
  }
  if(plan.flowExit)out.push({key:'flow-exit',part:'持仓监测',name:[plan.flowExit.cba&&'CBA',plan.flowExit.ctba&&'CTBA'].filter(Boolean).join('、')+' 转弱卖出',version:flowExitIdentity(plan.flowExit).join(' · '),summary:'连续两根有效 5 分钟收盘从高于自身 avg₂ 转到低于或等于自身 avg₂，按下一分钟开盘卖出全部余仓。'});
  const historicalVetoes=sharedVetoes.filter(v=>v.historyHours!=null&&!isFiveMinuteShapeVeto(v));
  if(historicalVetoes.length)out.push({key:'veto-history',part:'一票否决',name:'独立历史扫描范围',version:VETO_HISTORY_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(historicalVetoes)),summary:'按每次判断时点向前回看，包含入选和持仓之前的行情；影线与插针扫描整个历史窗口，高震荡检查窗口内观测，急跌检查窗口内分钟线；未收复高点锁定不因重筛或窗口滑动清除。旧范围另行保留。'});
  const indicators=sharedVetoes.filter(v=>v.kind==='indicator');
  if(indicators.length)out.push({key:'shared-indicator-veto',part:'共用一票否决',name:'算法否决',version:INDICATOR_ENTRY_VETO_VERSION+' · 参数 #'+shortFishHash(stableEntryJson(additionVetoIdentity(indicators))),summary:'按各算法冻结的周期和公式读取最近已收盘值。任一条件成立即跳过当前候选。'});
  const distances=sharedVetoes.filter(v=>v.kind==='guard-distance');
  if(distances.length)out.push({key:'shared-guard-distance',part:'共用一票否决',name:distances.some(v=>v.guardDistance?.parameters.timeframe==='1h')?'距 DBL-5 防守线过远（按所选周期）':'距 DBL-5 防守线过远',version:[...new Set(distances.map(v=>v.guardDistance?.version??GUARD_DISTANCE_VETO_VERSION))].join(' · ')+' · 参数 #'+shortFishHash(stableEntryJson(additionVetoIdentity(distances))),summary:'候选时点最近的 1 分钟收盘价高出所选周期防守线超过 N 倍原生 ATR(14) 即否决；缺有效读数时暂不放行。'});
  const shapeVetoes=sharedVetoes.filter(isFiveMinuteShapeVeto);
  const boxBreaks=sharedVetoes.filter(v=>v.kind==='box-break');
  validateAdditionVetoes(boxBreaks);
  if(boxBreaks.length)out.push({key:'shared-box-break',part:'共用一票否决',name:'持仓／筛选期间箱体断裂',version:BOX_BREAK_VETO_VERSION+' · 参数 #'+shortFishHash(stableEntryJson(additionVetoIdentity(boxBreaks))),summary:'按冻结周期和防守线参数，从本次持仓或筛选起点累计原生红叉。首次已确认断裂后，勾选该条件的加仓分支或筛选持续否决；预热事件不计入、重建与重筛不解除、恢复时重建原始历史。本条件本身不卖出，主分支与备选分支各自勾选。'});
  for(const kind of ['stall-turn','pullback-new-high'] as const){const rules=shapeVetoes.filter(v=>v.kind===kind);if(rules.length)out.push({key:'shared-'+kind,part:'共用一票否决',name:kind==='stall-turn'?'滞涨转弱（5分钟）':'猛烈回调未创新高（5分钟）',version:(kind==='stall-turn'?ENTRY_STALL_TURN_5M_VERSION:PULLBACK_NEW_HIGH_5M_VERSION)+' · 参数 #'+shortFishHash(stableEntryJson(rules)),summary:'动态筛选与持仓加仓共用、独立开关；只在5分钟收盘后更新，独立回看和恢复锁定，不改写旧模板。'});}
  const lowerWicks=[...(plan.preEntryThreeStage?.additionVetoes??[]),...(plan.preEntryConditions?.entryVetoes??[]),...(plan.addition?.enabled?[plan.addition,...(plan.addition.rounds??[]),...(plan.addition.alternativeRounds??[])].flatMap(r=>r.entryVetoes??[]):[])].filter(v=>v.enabled&&v.kind==='lower-wick');
  if(lowerWicks.length)out.push({key:'lower-wick-veto',part:'一票否决',name:'长下影线',version:LOWER_WICK_VETO_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(lowerWicks)),summary:'只读已收盘 5 分钟 K 线；下影＝min(开盘,收盘)−最低价，长度达到 ATR 倍数且占整根振幅达到比例时否决，与长上影线对称。'});
  const combination = plan.preEntryThreeStage?.admission?.combination;
  if (combination) out.push({key:'entry-admission-combination',part:'动态筛选',name:combination.join==='all'?'事件准入 · 优先交集':'事件准入 · 并集',version:combination.version,summary:'交集按首位启用事件的新触发时点，依次核对其余事件；并集沿用各事件独立准入。'});
  if (plan.preEntryThreeStage?.admission?.algorithms.some(rule=>rule.range)) out.push({key:'entry-admission-range',part:'动态筛选',name:'事件准入区间',version:'entry-admission-range-v1',summary:'区间包含边界，允许只填一端。'});
  if (plan.preEntryThreeStage) out.push({key:'pre-entry-three-stage',part:'动态筛选',name:'三阶同刻准入',version:plan.preEntryThreeStage.version+' · 参数 #'+threeStageFingerprint(plan.preEntryThreeStage),summary:plan.preEntryThreeStage.version===PRE_ENTRY_SIGNAL_ANCHOR_VERSION?'跳过事件准入时，按原信号时点或动态门槛首次达标时点检查排除，检查通过后在该时点入选。启用事件准入时，按通过排除检查的候选事件时点入选。':plan.preEntryThreeStage.version===PRE_ENTRY_OPTIONAL_STAGES_VERSION?'必要条件、事件准入、排除检查各自启用或跳过。首次具备资格时，已达标的准入指标可立即产生候选。否决后继续观察，沿用原总截止时间。':plan.preEntryThreeStage.version==='pre-entry-three-stage-v9'?'两项均启用时先判静态门槛。静态达标即观察新事件，未通过才进入动态追踪，沿用原总截止时间。':plan.preEntryThreeStage.version==='pre-entry-three-stage-v8'?'必要条件只在原信号时点判定一次；任一新事件触发候选后向前检查排除条件，否决后继续找下一次新事件。首次满足时间为通过排除检查的新事件时刻。':plan.preEntryThreeStage.observationBasis==='retry-origin-v2'?'多条准入算法取或，必要条件和排除门槛仍须同刻通过；否决后从下一分钟重建观察起点；原门槛和总截止时间不变；指标保留预热，原生防守线不重启、旧事件不延期兑现。':'加仓共用资格、完整卖出排除及原生防守线更新同刻判断；观察起点固定，旧事件不延期兑现。'});
  if (plan.preEntryConditions) out.push({ key: 'pre-entry-conditions', part: '动态筛选', name: '入选条件与三组否决', version: preEntryConditionsVersion(plan), summary: '同一分钟入选条件全部满足且无否决；从筛选起点累计观察，不模拟持仓，旧轮次不升级。' });
  const add = (key: string, part: string, name: string, version: string, summary: string) => out.push({ key, part, name, version, summary });
  if(plan.impulse1115Classification)add('holding-impulse-1115-classification','持仓监测','急拉线1115持仓分类',
    HOLDING_IMPULSE_1115_CLASSIFICATION_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(holdingImpulse1115Identity(plan.impulse1115Classification))),
    '只读取原生已收盘5m分类，逐方案冻结参数和版本；暂停续算保留每条线的历史，不产生任何交易动作。');
  const s = plan.snapshot;
  const screening = plan.preEntryThreeStage;
  const metricSnapshots = [
    s, plan.combo?.after.snapshot, ...(plan.buyFilters??[]).map(rule=>rule.snapshot),
    ...(plan.holdingVetoes??[]).map(rule=>rule.snapshot),
    ...(plan.vetoStages??[]).flatMap(stage=>stage.conditions.map(rule=>rule.snapshot)),
    ...(plan.sellStages??[]).map(stage=>stage.snapshot),
    ...[plan.addition,...(plan.addition?.rounds??[]),...(plan.addition?.alternativeRounds??[])].flatMap(round=>round ? [
      ...qualityAdditionConditions(round),...qualityAdditionPrerequisites(round),...(round.indicatorIncrease?.metrics??[]),
    ].map(rule=>rule.snapshot) : []),
    ...(screening?.required??[]).map(rule=>rule.snapshot), ...(screening?.admission?.algorithms??[]).map(rule=>rule.snapshot),
    ...(screening?.sellRules??[]).flatMap(rule=>expressionConditions(rule.expression).map(condition=>condition.snapshot)),
    ...(screening?.hardVetoes??[]).map(rule=>rule.snapshot),
  ].filter((snapshot):snapshot is FishSnapshot=>!!snapshot);
  const allSnapshots=[...metricSnapshots,...[...(plan.firstEntryVetoes??[]),...indicators]
    .flatMap(v=>v.indicator ? [v.indicator.snapshot] : [])];
  const phases=[...allSnapshots,...(plan.mirrorTakeProfit?.event?.indicators??[]).map(v=>v.snapshot)].filter(s=>isPhase(s?.featureId));
  if(phases.length)add('entry-period-v1','自选指标','进场期与退场期',
    join(['entry-period-v1',...new Set(phases.map(formulaFingerprint))]),
    '按信号库开始与结束时间判断当前标的或 BTC 阶段，刚切换仅命中切换时刻。');
  const strengthSnapshots=[...allSnapshots,...(plan.mirrorTakeProfit?.event?.indicators??[]).map(v=>v.snapshot)]
    .filter(snapshot=>snapshot?.featureId===STRENGTH_ID);
  if(strengthSnapshots.length)add('cumulative-strength','自选指标','累积强度与排名变化',
    join([STRENGTH_ID,...new Set(strengthSnapshots.map(formulaFingerprint))]),
    '按已收盘周期小时加权，冻结源公式、读数、参数和窗口。按同期同交易所有效标的排名，旧名次减当前名次。');
  const marketSnapshots=[...allSnapshots,...(plan.mirrorTakeProfit?.event?.indicators??[]).map(v=>v.snapshot)]
    .filter(snapshot=>isMarketAdx(snapshot?.featureId));
  if(marketSnapshots.length)add('market-adx-v1','自选指标','大盘带方向的两因素 ADX 与相对大盘强度',
    join(['market-adx-v1',...new Set(marketSnapshots.map(formulaFingerprint))]),
    '同期同交易所已收盘读数，等权或当根成交额加权，个币减大盘。冻结源公式、权重、均值与净累积窗口。');
  const backgroundSnapshots = allSnapshots.filter(snapshot=>readBackgroundConfig(snapshot));
  if (backgroundSnapshots.length) add('background-risk','安检通道','纵向背景调查 · 5m',
    join([...new Set(backgroundSnapshots.map(s=>readBackgroundConfig(s)!.version+' #'+formulaFingerprint(s)))]),
    '冻结调查对象、横截面对照池、方向、回看窗口、风险参数与各条件使用的变量。');
  const impulseClassifications=metricSnapshots.filter(s=>s.definitionKey?.includes(IMPULSE_1115_CLASSIFICATION_VERSION));
  if(impulseClassifications.length)add('impulse-1115-classification','持仓指标',IMPULSE_1115_CLASSIFICATION_LABEL,
    join([IMPULSE_1115_CLASSIFICATION_VERSION,...new Set(impulseClassifications.map(formulaFingerprint))]),
    '冻结每条急拉线的一类/二类、细分及过渡状态，保留刺穿、跌破、收复和独立测试证据；分类不自行触发交易。');
  const hourlyCda = metricSnapshots.filter(s => s.featureId === CDA_HOURLY_ID || s.definitionKey?.includes('"chart=' + CDA_HOURLY_ID + '"'));
  if (hourlyCda.length) add('cda-hourly', '指标周期', CDA_HOURLY_LABEL,
    join([CDA_HOURLY_ID, ...new Set(hourlyCda.map(formulaFingerprint))]),
    '原生 1 小时 K 线，独立冻结公式、回看窗口和半衰期。');
  const periodSnapshots = metricSnapshots.filter(hasMetricPeriodOverride);
  if (periodSnapshots.length) add('indicator-period','指标周期','逐条冻结 K 线周期',
    join([INDICATOR_PERIOD_VERSION,...new Set(periodSnapshots.map(formulaFingerprint))]),
    '按每条指标保存的周期读数或逐分钟复原，时间参数随公式快照冻结。');
  const formulaTimes = metricSnapshots.filter(hasMetricFormulaTimeOverride);
  if (formulaTimes.length) add('indicator-formula-time','指标时间参数','逐条冻结计算窗口与公式参数',
    join([INDICATOR_FORMULA_TIME_VERSION,...new Set(formulaTimes.map(formulaFingerprint))]),
    '同一条均值序列可独立设置公式本身的回看或半衰期，以及均值窗口。');
  if(plan.advantage)add('advantage','优势筛选与退出灵敏度','逐次筛选 · 软退出动态确认',QUALITY_ADVANTAGE_VERSION+' · 参数 #'+qualityAdvantageFingerprint(plan),
    `W 同步走弱筛选${plan.advantage.screenWeak?'开':'关'}；首加前确认${plan.advantage.beforeFirst?'开':'关'}，加仓后 A 级确认${plan.advantage.afterAddition?'开':'关'}，${plan.advantage.confirmations} 根已完成 1 分钟；其余单次，原定量/K/硬止损不变；候选未验证收益。`);
  if (isStaticDrawdownSell(plan.rule)) add('sell', '卖出算法', `${STATIC_DRAWDOWN_SELL_LABEL} ${qualityExitThresholdText(plan.rule)}`,
    `${plan.rule.version} · 参数 #${shortFishHash(JSON.stringify(plan.rule))}`, '按首仓买入价计算止损线，按分钟行情触价或跳空开盘价成交。');
  else if (plan.rule || plan.combo) add('sell', '卖出算法', `${s.featureShort ?? plan.label} ${plan.rule ? sellThresholdText(plan.rule) : ''}`.trim(), formulaFingerprint(s),
    `${plan.definitionSource === 'account' ? '账号公式（保存时冻结全文）' : '历史公式'} · ${s.interval ?? '5m'}`);
  for (const [key, configured] of [['sell-dbl5',plan.rule],['sell-after-dbl5',plan.combo?.after.rule]] as const) {
    if (isDbl5Sell(configured)) add(key, 'DBL-5 价线卖出', qualityExitThresholdText(configured),
      `${configured.version} · 参数 #${shortFishHash(JSON.stringify(configured))}`, '按已确认的原生价线减去所设 ATR 冗余，分钟触线退出。');
  }
  const mirrorScoped = [plan.rule, plan.combo?.after.rule].filter(rule => isStaticDrawdownSell(rule) && rule.mirrorScopeVersion);
  if (mirrorScoped.length) add('sell-mirror-scope', '限制静态最大回撤生效范围', '镜像平衡减仓成交前',
    mirrorScoped[0]!.mirrorScopeVersion!, '以实际镜像成交为界。镜像成交后按方案配置的镜像后硬性终止和其他卖出条件执行。');
  if (plan.combo) {
    const a = plan.combo.after;
    add('combo', '组合切换', `涨 ${plan.combo.switchPct}% 后改用 ${a.snapshot.featureShort ?? a.label} ${qualityExitThresholdText(a.rule)}`,
      join([...versionTags(qualityComboIdentity(plan)), formulaFingerprint(a.snapshot)]), '持仓最高价首次比买入价高出切换涨幅的那一分钟收盘起，改用后段算法');
  }
  if (isStaticDrawdownSell(plan.combo?.after.rule)) add('sell-after-static', '卖出算法后段', STATIC_DRAWDOWN_SELL_LABEL,
    `${plan.combo.after.rule.version} · 参数 #${shortFishHash(JSON.stringify(plan.combo.after.rule))}`, '切换后的首根分钟起，按首仓买入价的固定止损线模拟成交。');
  const closePeriod = hasMetricPeriodOverride(s) || hourlyCda.includes(s) ? s.interval : undefined;
  add('execution', '卖出执行', plan.execution === 'intrabar-1m' ? '盘中达标 · 1 分钟复原' : (closePeriod??'5 分钟')+'收盘确认', plan.execution === 'intrabar-1m' ? 'intrabar-1m-v1' : 'close-confirm',
    plan.execution === 'intrabar-1m' ? (periodSnapshots.length || hourlyCda.length ? '用 1 分钟线复原所选周期指标，盘中达标即卖' : '用 1 分钟线复原 5 分钟指标，盘中达标即卖') : '只认 '+(closePeriod??'5 分钟')+'收盘读数');
  const mirror = [...versionTags(mirrorIdentity(plan.mirrorTakeProfit)), ...versionTags(mirrorExecutionIdentity(plan))];
  if(plan.mirrorTakeProfit?.enabled && plan.mirrorTakeProfit.mode===EVENT_MIRROR_MODE){
    const duration=plan.mirrorTakeProfit.event?.indicators.some(v=>v.rule.downCross?.version===SELL_DURATION_VERSION);
    add('mirror','镜像平衡减仓',mirrorLabel(plan.mirrorTakeProfit), EVENT_MIRROR_MODE+(plan.mirrorTakeProfit.event?.nonProfitExit?' · '+plan.mirrorTakeProfit.event.nonProfitExit:'')+(duration?' · '+SELL_DURATION_VERSION:'')+' · 参数 #'+shortFishHash(stableEntryJson(mirrorIdentity(plan.mirrorTakeProfit))),
      plan.mirrorTakeProfit.event?.nonProfitExit===MIRROR_I15?'沿用 I 方案的双 ADX 和亏损掉榜规则。盈利仅按建仓价下方 1.5% 计算减仓数量，定量不计手续费，不改变前后止损。':
      plan.mirrorTakeProfit.event?.nonProfitExit===MIRROR_I?'首次镜像前，15 分钟原版或自制下穿按成本分流，5 分钟原版 12 小时净累积排名下穿仅亏损全平。':
      plan.mirrorTakeProfit.event?.nonProfitExit?'事件确认后按开盘价比较成本，亏损或平价全平，盈利按自由静态回撤线动态减仓一次。':'原生断裂或指标收盘确认，按事件后开盘价与所选止损线计算含费保本减仓比例，每笔一次。');
  } else if (plan.mirrorTakeProfit?.enabled) add('mirror', '镜像平衡减仓', plan.mirrorTakeProfit.mode===DBL5_MIRROR_MODE ? `DBL-5 反推触发价 · 卖 ${plan.mirrorTakeProfit.sellPct}%` : `涨 ${plan.mirrorTakeProfit.gainPct}% 卖 ${plan.mirrorTakeProfit.sellPct}%`, join(mirror), (plan.mirrorTakeProfit.liveSizing ? '模拟按固定比例，币安实盘按开仓实付费用和合约吃单费率计算镜像数量' : '限价镜像止盈，只卖一次') + (plan.mirrorTakeProfit.catchUp ? '。错过触价（读到时已超过 2 分钟）后，回放到实时分钟若开盘价仍高于镜像价，按（成本 − 止损线）÷（现价 − 止损线）市价补卖，不超过原定比例；已回落则不补' : ''));
  if (isSelectedL0(plan.payoffRiskVersion)) add('payoff-initial-risk','L0 选择',plan.payoffRiskVersion===L0_DBL5?'DBL-5 线':'限制静态最大回撤',plan.payoffRiskVersion,'首仓风险同时用于盈亏比止盈和结算盈亏比。');
  else if (plan.payoffRiskVersion) add('payoff-initial-risk', '盈亏比止盈', plan.payoffRiskVersion==='payoff-stop-dbl5-initial-risk-v3'?'首仓 DBL-5 执行线距离':'沿用首仓限制静态最大回撤', plan.payoffRiskVersion,
    plan.payoffRiskVersion==='payoff-stop-dbl5-initial-risk-v3'?'按开仓时已确认且低于买入价的执行线计算，取最小正距离作为 L₀ 比例。':'以首仓限制回撤阈值计算 L₀，分段切换后仍沿用开仓阈值。');
  const vetoes = activeHoldingVetoes(plan.holdingVetoes);
  const lossReviews=[...vetoes,...(plan.vetoStages??[]).flatMap(s=>activeHoldingVetoes(s.conditions))].filter(v=>v.kind===MIRROR_LOSS_REVIEW_KIND);
  lossReviews.forEach(validateHoldingVeto);
  if(lossReviews.length)add('hard-stop-mirror-loss-review','硬性终止','未镜像且亏损定时终止',[...new Set(lossReviews.map(v=>v.mirrorDeadlineVersion))].sort().join(' · ')+' · 参数 #'+shortFishHash(JSON.stringify(holdingVetoIdentity(lossReviews))),
    lossReviews.some(v=>v.mirrorDeadlineVersion==='holding-mirror-pnl-threshold-v6')?'盈亏门槛带正负号。未镜像时，整笔盈亏低于门槛即市价平仓。百分比以累计投入金额为分母。':lossReviews.some(v=>v.mirrorReviewSchedule)?'开始检查时间、判断间隔和亏损门槛独立冻结；按所设间隔检查至持仓 12 小时，仅未镜像且达到亏损门槛时全余仓市价平仓。百分比以累计投入金额为分母，旧金额条件保留 USDT 口径。':lossReviews.some(v=>v.mirrorLossThreshold)?'从首次建仓计时，每 0.5 小时检查至 12 小时。仅未实际镜像且整笔亏损达到所设门槛时全余仓市价退出；亏损百分比以累计投入金额为分母，金额单位为 USDT；门槛为 0 时仅实际亏损触发，持平继续观察。单位、数值和执行版本独立冻结。':'从首次建仓计时，默认 1 小时首次检查，此后每 0.5 小时检查至 12 小时。仅未实际镜像且整笔账面盈亏 < 0 时全余仓市价退出；盈利和持平继续观察，已镜像后停止本项，检查区间结束不强制清仓。旧限时版本保持原语义。');
  const deadlines=[...vetoes,...(plan.vetoStages??[]).flatMap(s=>activeHoldingVetoes(s.conditions))].filter(v=>v.kind===MIRROR_DEADLINE_KIND);
  deadlines.forEach(validateHoldingVeto);
  if(deadlines.length)add('hard-stop-mirror-deadline','硬性终止','限时未实现镜像平衡减仓',MIRROR_DEADLINE_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(holdingVetoIdentity(deadlines))),
    '从首次建仓计时，按分钟检查。到时未有镜像实际成交即全仓退出，已成交则不影响余仓；加仓不重置时钟。');
  const limitedStatic=[...vetoes,...(plan.vetoStages??[]).flatMap(s=>activeHoldingVetoes(s.conditions))].filter(isLimitedStaticDrawdownVeto);
  if(limitedStatic.length)add('hard-stop-limited-static','硬性终止',LIMITED_STATIC_DRAWDOWN_LABEL,LIMITED_STATIC_DRAWDOWN_VETO_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(holdingVetoIdentity(limitedStatic))),'以首仓买入价建立固定止损线，按各条件所属阶段触价或跳空退出；起始限制阈值可作为初始风险依据。');
  const mirrorStages=[...vetoes,...(plan.vetoStages??[]).flatMap(s=>activeHoldingVetoes(s.conditions))].filter(v=>v.mirrorStage);
  if(mirrorStages.length)add('hard-stop-mirror-stages','硬性终止','镜像平衡减仓前／后两个阶段',
    MIRROR_HARD_STOP_STAGES_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(holdingVetoIdentity(mirrorStages))),
    '按镜像实际成交切换：前段停止生效，后段独立开始观察；不回放启动前断裂、跌幅或已结束的触价。原全程条件及旧版减仓后条件不自动转换。');
  const postMirror=[...vetoes,...(plan.vetoStages??[]).flatMap(s=>activeHoldingVetoes(s.conditions))].filter(v=>v.activation);
  if(postMirror.length)add('hard-stop-after-mirror','硬性终止',POST_MIRROR_PROTECTION_LABEL,
    POST_MIRROR_PROTECTION_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(holdingVetoIdentity(postMirror))),
    '仅凭本次持仓镜像减仓成交记录启用；盘中成交后的防守线从下一分钟检查，CDA从首个后续读数检查，不追补启动前证据。暂停续算保留成交与独立状态，原约束不变。');
  if (vetoes.length) add('hard-stop', '硬性终止', vetoes.map(v => holdingVetoLabel(v)).join(' 或 '),
    join([qualityVetoVersion(plan), ...vetoes.filter(v => v.snapshot?.definitionKey).map(v => formulaFingerprint(v.snapshot!))]),
    plan.vetoFill === 'stop' ? '回撤止损盘中触及按止损价成交' : '回撤否决下一分钟开盘成交');
  vetoes.filter(v => v.kind === BOX_STOP_KIND).forEach((v, i) => {
    const r = v.boxStop!;
    if(r.channels){
      const children=boxStopRuleEntries(r).map(c=>{const versions=structureVersions(c.rule.structure);return join([c.rule.version,c.rule.reference?.version,versions.box,versions.guard]);});
      add(`hard-stop-box-${i}`,'硬性终止',boxStopLabel(r),join([r.version,...children,'参数 #'+shortFishHash(JSON.stringify(boxStopIdentity(r)))]),BOX_K_EXECUTION_VERSIONS.find(item=>item.id===r.version)!.summary);return;
    }
    const versions = structureVersions(r.structure);
    const version = join([r.version, r.reference?.version, versions.box, versions.guard, (r.guardRegime || isBoxSecondBreak(r) || r.reference) && '参数 #' + shortFishHash(JSON.stringify(boxStopIdentity(r)))]);
    const summary = BOX_K_EXECUTION_VERSIONS.find(item => item.id === r.version)?.summary
      ?? (isBoxBreak(r) ? `仅在原生 ${boxStopAlgorithmLabel(r)} 防守线红叉确认后，按下一分钟开盘价全仓卖出；不将影线或缺失线当断裂` : `独立箱体止损；只用已收盘 ${INTERVAL_LABEL[r.structure.definition.interval??'5m']}结构，触价或收盘确认由用户选择`);
    add(`hard-stop-box-${i}`, '硬性终止', boxStopLabel(r), version, summary);
  });
  const a = plan.addition;
  if (a?.continuation !== undefined) {
    const rule = a.continuation;
    validateAdditionContinuation(rule, !a.enabled || a.quantityMode === 'calculator');
    add('addition-continuation', '加仓计算器', '趋势与性价比',
      rule.version + ' · 参数 #' + shortFishHash(JSON.stringify(additionContinuationIdentity(rule))),
      additionContinuationLabel(rule) + '。只读已收盘价，按拟成交价与支撑估算新增风险。未通过不推进加仓轮次。');
  }
  if (a?.enabled) {
    const doubleDrops=[a,...(a.rounds??[]),...(a.alternativeRounds??[])].map(r=>(r.entryVetoes??[]).filter(v=>v.enabled&&v.kind==='double-drop')).filter(r=>r.length);
    if(doubleDrops.length)add('addition-support-quality','加仓否决','二次急跌未收复前高',DOUBLE_DROP_VERSION+' · 参数 #'+shortFishHash(JSON.stringify(doubleDrops)), '首次急跌前高与 ATR 固定；连续下跌只计一次，反弹脱离急跌区后再跌计第二次；5 分钟收盘收复前高才恢复。原箱体和防守线输出不变。');
    if(a.roundExits)for(const [round,exit] of Object.entries({default:a,...a.roundExits.overrides})){
      const signature=JSON.stringify(additionExitIdentity(exit));
      add('addition-round-exit-'+round,'加仓后卖出',round==='default'?'其他次数的卖出标准':`第 ${round} 次成交后`,ADDITION_ROUND_EXITS_VERSION+' · 参数 #'+shortFishHash(signature),'本次实际成交后，按该次的 K、保本底线、支撑下移及有效涨幅设置执行。');
    }
    if(a.breakevenFloor?.enabled&&a.breakevenFloor.version)add('addition-position-floor','保本底线',
      '跟随最近一次加仓 K · F＝K'+(a.breakevenFloor.version===ADDITION_PROFIT_FLOOR_VERSION?'＋':'−')+a.breakevenFloor.atr+' ATR',a.breakevenFloor.version,
      a.breakevenFloor.version===ADDITION_PROFIT_FLOOR_VERSION?'按整场持仓账在 K 定量。F＝K＋倍数×ATR，盘中触及 F 全仓退出，跳空按开盘价。':a.breakevenFloor.version===ADDITION_POSITION_FLOOR_INTRABAR_VERSION?'以实际成交的 K 算 F 并定量；F 独立盘中触价全仓卖出，零 ATR 也生效，不等 K 收盘确认；跳空按开盘价。':'以实际触发位置的 K 算保本底线 F；按 F 定量，K 与 F 分开记录。');
    if(a.kStopVersion)add('addition-k-stop','加仓 K 止损','K / K′ 即时触价全仓卖出',a.kStopVersion,a.breakevenFloor?.version===ADDITION_PROFIT_FLOOR_VERSION?'K 用于定量，回落先触及上方 F 即全仓退出。':a.breakevenFloor?.version?'盘中低于或等于 K 即触发，开盘越线按开盘价。F 继续用于定量。':'盘中低于或等于 K 即触发，影线计入；开盘越线按开盘价，否则按 K。保本底线仍用于原定量，防守线收盘确认不再延迟 K。');
    const rounds = a.rounds?.length ? a.rounds : [a];
    [...rounds,...(a.alternativeRounds??[])].forEach((round,index)=>{
      const position=round.impulsePosition;
      if(!position)return;
      const label=index<rounds.length?'第 '+(index+1)+' 次加仓':'第 '+(index-rounds.length+1)+' 次加仓 · 进攻备选';
      add('addition-impulse-'+index,label+' · 位置','急拉线 5m · 低点 − '+position.bufferAtr+' ATR',
        position.version+' · 参数 #'+shortFishHash(JSON.stringify(position)),
        position.skipNative?'仅急拉线。5 分钟收盘确认，使用同一持仓账。':'急拉线与原位置同时等待，最多成交一次，成交后进入下一轮。');
    });
    const timed = [
      ...[...rounds, ...(a.alternativeRounds ?? [])].flatMap(round => [
        ...(round.source === 'custom' ? qualityAdditionConditions(round) : qualityAdditionPrerequisites(round)),
        ...(round.indicatorIncrease?.metrics ?? []),
      ]),
      ...(plan.sellStages ?? []),
    ].filter(metric => hasAdditionMetricTime(metric.snapshot));
    if (timed.length) add('addition-indicator-time', '加仓指标时间', [...new Set(timed.map(metric => metric.label))].join('、'),
      ADDITION_INDICATOR_TIME_VERSION + ' · 参数 #' + shortFishHash(JSON.stringify(timed.map(metric => [metric.metric, metric.snapshot.definitionKey]))),
      '在单条条件中冻结公式时间参数。avg₂ 使用近到远 4∶3∶2∶1 四段加权，递增比较的两个时点使用同一份公式。');
    // 加仓引擎本身（平衡公式、轮次、门槛、否决、减仓等），不含箱体——箱体按轮单列
    add('addition', '加仓规则', `最多 ${a.maxRounds ?? rounds.length} 次`, join([...versionTags(additionIdentity({ ...a, structure: undefined, rounds: a.rounds?.map(r => ({ ...r, structure: undefined })) })), ...versionTags(additionMirrorIdentity(a, plan.mirrorTakeProfit))]),
      a.positionVersion===HOLDING_LEDGER_ADDITION_VERSION?'通用持仓账：Q×K−剩余成本＋已实现净盈亏＝新增币数×(T−K)；镜像可选，实际成交后才计入账本':'镜像止盈后按平衡公式 Q×(K−S)+P＝新增币数×(T−K) 定量，碰到 K 卖出');
    const addIncreaseVersions = (rules: readonly import('./qualityAddition').QualityAdditionRoundRule[], alternative = false) => {
      rules.forEach((round, index) => {
        const growth = round.indicatorIncrease;
        if (!growth) return;
        add(`addition-increase-${alternative ? 'alternative-' : ''}${index+1}`,
          `第 ${index+1} 次加仓 · ${alternative ? '进攻备选 · ' : ''}方向`,
          growth.metrics.map(metric => metric.label).join('、'),
          growth.version+' · 参数 #'+shortFishHash(JSON.stringify(additionIncreaseIdentity(growth))),
          '所选指标的已收盘读数均须严格高于上一次实际加仓时的同算法读数。首次加仓以首仓买入时为基准。');
      });
    };
    addIncreaseVersions(rounds);
    if (a.alternativeRounds) addIncreaseVersions(a.alternativeRounds, true);
    const addGuardPlusVersions = (rules: readonly import('./qualityAddition').QualityAdditionRoundRule[], lane: string) => {
      rules.forEach((round, index) => {
        const version=round.source==='structure'?round.structure?.guardPlusVersion:undefined;
        if(version)add(`addition-guard-plus-${lane}-${index+1}`,`第 ${index+1} 次加仓 · ${lane==='primary'?'主分支':'进攻备选'}`,DBL5_GUARD_PLUS_LABEL,
          version+' · 参数 #'+shortFishHash(JSON.stringify([round.structure?.definition.DBL5_config,dbl5GuardPlusParams(round.structure?.guardPlusImpulseBufferAtr)])),
          boxAlgorithmVersion(version)?.summary);
      });
    };
    addGuardPlusVersions(rounds,'primary');
    addGuardPlusVersions(a.alternativeRounds??[],'alternative');
    for(const [lane,rules] of [['主分支',rounds],['进攻备选',a.alternativeRounds??[]]] as const){
      rules.forEach((round,index)=>{
        for(const classified of round.classifiedImpulsePositions??[])add(`addition-impulse-class-${lane==='主分支'?'primary':'alternative'}-${index+1}-${classified.mainClass}`,`第 ${index+1} 次加仓 · ${lane}`,classifiedImpulsePositionLabel(classified.mainClass),join([classified.version,IMPULSE_1115_CLASSIFICATION_VERSION,DBL5_GUARD_PLUS_VERSION,'参数 #'+shortFishHash(JSON.stringify(classifiedImpulsePositionsIdentity([classified])))]),classified.version===CLASSIFIED_IMPULSE_ORIGIN_K_POSITION_VERSION?'K＝起涨点（起涨低点）−N×急拉开始前冻结的5m ATR(14)，与原1115位置同一基准，只扣一次N倍。分类仅决定触发时机；N、最小距离逐轮、分类和分支独立保存，定量与退出共用K；旧方案不转换。':classified.version===CLASSIFIED_IMPULSE_LINE_K_POSITION_VERSION?'K＝急拉线（一类／二类）−N×该线冻结 ATR；N 逐轮、分类和分支独立设置。仅已确认新分类状态生成机会，沿用方向、否决、定量与退出；旧方案不转换。':'仅最新急拉线在5分钟收盘确认一／二类的新状态时生成一次位置机会；过渡和持续同状态不重复。沿用方向、否决、K、定量与退出；旧位置不转换。');
        const position=round.impulse1115Position;
        const race=position&&!position.skipNative&&round.source==='structure'&&round.structure?.guardPlusVersion
          ?DBL5_1115_POSITION_RACE_VERSION:undefined;
        if(position)add(`addition-impulse-1115-${lane==='主分支'?'primary':'alternative'}-${index+1}`,
          `第 ${index+1} 次加仓 · ${lane}`,position.version===IMPULSE_1115_CONFIGURABLE_K_VERSION?IMPULSE_1115_DISPLAY_NAME:IMPULSE_1115_POSITION_LABEL,
          join([position.version,DBL5_GUARD_PLUS_VERSION,race,'参数 #'+shortFishHash(JSON.stringify([position,DBL5_GUARD_PLUS_PARAMS]))]),
          join([boxAlgorithmVersion(position.version)?.summary,race&&boxAlgorithmVersion(race)?.summary]));
      });
    }
    rounds.forEach((r, i) => {
      if (r.source === 'structure' && r.structure) {
        const v = structureVersions(r.structure), box = boxAlgorithmVersion(v.box), guard = v.guard ? boxAlgorithmVersion(v.guard) : undefined;
        const k = structureKSourceLabel(r.structure);
        add(`box-${i + 1}`, `第 ${i + 1} 次加仓 · 箱体算法`, join([box?.label ?? v.box, guard?.label, `K＝${k}−${r.structure.buffer}${r.structure.bufferUnit === 'atr' ? 'ATR' : '%'}${r.structure.minDistancePct != null ? `（离现价 ≥ ${r.structure.minDistancePct}%）` : ''}`]),
          join([v.box, v.guard, ...versionTags(additionIdentity({ ...a, rounds: undefined, source: 'structure', structure: r.structure })).filter(t => t.startsWith('k-from') || t.startsWith('box-addition') || t.startsWith('k-min-distance') || t.startsWith('guard-trend-only'))]),
          join([box?.summary, guard?.summary]));
      }
      // 2026-11-04 指标 S/T/K：触发指标的公式也进版本清单（之前只登记了同时满足的其它指标）
      if (r.source === 'custom') { const t = qualityAdditionConditions(r)[0]; if (t) add(`trigger-${i + 1}`, `第 ${i + 1} 次加仓 · 位置`, `${t.label} ${t.direction} ${t.threshold}${r.entryDistanceAtr != null ? ` · T≥S+${r.entryDistanceAtr}ATR` : ''} · K=T−${r.supportOffsetAtr ?? 1.5}ATR`, formulaFingerprint(t.snapshot), '指标 · S / T / K：指标达标且入场距离够时加仓'); }
      const dp = activeDetectorPrerequisite(r);
      if (dp) add(`detector-${i + 1}`, `第 ${i + 1} 次加仓 · 方向`, `${dp.featureId ?? '原探测算法（全部）'} 探测值提高 ≥ ${dp.stricterPct}%`, 'detector-prerequisite-v1', '加仓那一刻，探测读数须达到原门槛再提高这个百分比');
      qualityAdditionPrerequisites(r).forEach((f, j) => add(`direction-${i + 1}-${j + 1}`, `第 ${i + 1} 次加仓 · 方向`, `${f.label} ${f.direction} ${f.threshold}`, formulaFingerprint(f.snapshot), '加仓那一刻须满足（只读最后一根已收盘 K 线）'));
    });
  }
  if(plan.vetoStageMode===ADDITION_FIRST)add('addition-first','撤出阶段','加仓优先',ADDITION_FIRST+' · 参数 #'+shortFishHash(stableEntryJson(qualityVetoStagesIdentity(plan))),
    '全程通用与当前阶段同类覆盖，首次加仓成交后仅按累计成交次数切换，镜像减仓独立执行。');
  if (plan.vetoStages?.length) add('veto-stages', '加仓后否决', plan.vetoStages.map(st => `第 ${st.afterAdditions} 次后 ${st.conditions.filter(c => c.enabled).length} 条`).join('；'),
    join([...versionTags(qualityVetoStagesIdentity(plan)), ...plan.vetoStages.flatMap(st => st.conditions.filter(c => c.enabled && c.snapshot?.definitionKey).map(c => formulaFingerprint(c.snapshot!)))]), '某次加仓成交后换用的硬性终止条件');
  if (plan.sellStages?.length) add('sell-stages', '加仓后改用卖出', plan.sellStages.map(st => `第 ${st.afterAdditions} 次后 ${st.label}`).join('；'),
    join([...versionTags(qualitySellStagesIdentity(plan)), ...plan.sellStages.map(st => formulaFingerprint(st.snapshot))]), '某次加仓成交后换用的卖出算法');
  // 硬性终止条件本身的结构（类别、方向、门槛）已在名称里；这里另留一份完整指纹，门槛等任何改动都会被发现
  const double=plan.paperGap?.doubleVeto;
  const net12=double?.version==='a5c-net12-v4';
  const raw4=net12||double?.version==='a5c-double-raw4-v3';
  const fourth=(raw4||double?.version==='a5c-double-total3-v2')&&double.addition.maxRounds===4;
  if(fourth){
    const rounds=double.addition.rounds;
    if(rounds?.length!==4||!rounds[2]||stableEntryJson(rounds[2])!==stableEntryJson(rounds[3]))
      throw Error('双否决第四轮须沿用第三轮完整规则');
  }
  if(double&&((!raw4&&double.version!=='a5c-double-v1'&&double.version!=='a5c-double-total3-v2')||(raw4&&!fourth)||!plan.paperGap?.lossGuard||plan.addition?.enabled||plan.advantage||
     !double.addition.enabled||(!fourth&&double.addition.maxRounds!==3)||double.addition.quantityMode!=='calculator'))
    throw Error('双否决均衡加仓须单独使用，保留镜像前红叉且关闭其他加仓');
  if(plan.paperGap?.lossGuard){
    const m=plan.mirrorTakeProfit;
    if(!m?.enabled||m.mode!==EVENT_MIRROR_MODE||m.event?.nonProfitExit!==MIRROR_I15)throw Error('A5-B 红叉须配合 I 方案 1.5 倍镜像');
  }
  if(plan.live373){
    const v=plan.live373;
    if(v.digest)checkDigest(v.digest);
    if(v.version!=='live-return373b-v1'||plan.paperGap||v.doubleVeto.version!=='a5c-double-raw4-v3'||
       !plan.addition?.enabled||plan.addition.maxRounds!==4||stableEntryJson(plan.addition)!==stableEntryJson(v.doubleVeto.addition)||
       plan.mirrorTakeProfit?.event?.nonProfitExit!==MIRROR_I15)throw Error('Return373B 实盘规则未对齐');
    out.push({key:'return373-live',part:'实盘持仓',name:'Return373B 实盘 · 镜像后四轮均衡加仓',
      version:v.version+' #'+shortFishHash(stableEntryJson(v)),summary:'镜像前亏损红叉、5 分钟量能记忆双阈值、方案 0 与五项趋势佐证及 15 分钟双 ADX 原值否决，累计 3 次停止加仓。'});
  }
  const exits=plan.live373?.digest?.liveExits??plan.paperGap?.liveExits;
  if(exits)out.push({key:'live-exits',part:'实盘持仓',name:'实盘卖出',version:exits.version+'-'+(exits.net90?90:0)+'-'+(exits.price??0),
    summary:[exits.net90?'持仓净累积回撤 ≥ 90% 全平':'',exits.price?'5小时高点回撤 ＞ '+exits.price+'% 且区间位置 ＜ 5% 全平':''].filter(Boolean).join('，')});
  const minutePct=plan.paperGap?.minuteExitPct;
  if(minutePct!==undefined&&!plan.mirrorTakeProfit?.enabled)throw Error('1分钟急跌保护需要模拟镜像监测');
  if(plan.paperGap)out.push({key:'paper-gap',part:'模拟开仓',name:'全账户开仓间隔',version:gapIdentity(plan.paperGap)+(plan.paperGap.razorB555Exit?' · '+plan.paperGap.razorB555Exit:'')+(plan.paperGap.razorBExit?' · '+plan.paperGap.razorBExit:'')+(plan.paperGap.additionNet55?" · "+plan.paperGap.additionNet55:"")+(plan.paperGap.holdingNetExit?" · "+plan.paperGap.holdingNetExit:"")+(double?' · 双否决 #'+shortFishHash(stableEntryJson([double,qualityPlanVersions({...plan,paperGap:undefined,addition:double.addition}).map(v=>[v.key,v.version])])):'')+(plan.paperGap.lossGuard?' · '+shortFishHash(stableEntryJson(boxStopIdentity(defaultBoxBreak([],'dbl5-guard-v1')))):'')+(minutePct!==undefined?' · paper-minute-exit-v1/'+minutePct:''),summary:(plan.paperGap.razorB555Exit?'仅模拟 · 卖出 · 5小时回撤 > 5% 且位置 < 5% 次开全平 · ':'')+(plan.paperGap.razorBExit?'仅模拟 · 卖出 · 5小时回撤 > 8% 且位置 < 5% 次开全平 · ':'')+(plan.paperGap.additionNet55?'仅模拟 · 每次加仓须通过同币5分钟普通净累积12小时滚动正峰回撤 < 55% · ':'')+(plan.paperGap.holdingNetExit?'仅模拟 · 5分钟普通净累积12小时，持仓正峰回撤 ≥ 90% 无条件全平 · ':'')+(plan.paperGap.return373B?'Return373B · 初始风险 2.7% · 含浮盈亏可用与现金风险双限 · 加仓动态缩量 · ':'')+(net12?'加仓否决 · 15 分钟带方向的两因素 ADX 原值（14/3）12 小时净累积 < 0 · ':'')+(plan.paperGap.equityThree?'模拟首仓按总权益 3% · 20 倍 · ':'')+(plan.paperGap.fixedThree?'模拟首仓按可用资金 3% · 20 倍 · ':'')+(plan.paperGap.additionBudget?'模拟加仓余额不足时缩量 · ':'')+(minutePct===undefined?'':'仅模拟 · 1分钟回撤超过 '+minutePct+'% 全平 · ')+(raw4?'模拟镜像后 · 任一 15 分钟 ADX 原值 < −4 否决 · 累计 3 次停止 · 最多 4 次 · 1.5 ATR':fourth?'模拟镜像后 · 最多加仓 4 次 · 累计否决 3 次停止加仓 · 1.5 ATR':double?.version==='a5c-double-total3-v2'?'模拟镜像后 · 双否决累计 3 次停止加仓 · 1.5 ATR':double?'模拟镜像后 · 双否决 · 均衡加仓 3 次 · 1.5 ATR':plan.paperGap.lossGuard?'模拟首仓间隔及镜像前 DBL-5 亏损红叉全平':'模拟首仓成交时间与跳过重置规则')});
  if (vetoes.length) out.push({ key: 'hard-stop-params', part: '硬性终止', name: '条件参数', version: '参数 #' + shortFishHash(JSON.stringify(holdingVetoIdentity(plan.holdingVetoes))), summary: '各条硬性终止的类别、方向、门槛' });
  return out;
}

export interface PlanVersionChange { key: string; part: string; name: string; from: string | null; to: string | null }
/** 冻结清单与按当前代码重算的清单逐项比较；返回变了的项（空数组＝版本一致）。 */
export function comparePlanVersions(frozen: readonly PlanVersionEntry[], current: readonly PlanVersionEntry[]): PlanVersionChange[] {
  const now = new Map(current.map(e => [e.key, e])), was = new Map(frozen.map(e => [e.key, e])), out: PlanVersionChange[] = [];
  for (const e of frozen) { const c = now.get(e.key); if (!c || c.version !== e.version && !(e.key==='router'&&equivalentRouterVersion(e.version,c.version))) out.push({ key: e.key, part: e.part, name: e.name, from: e.version, to: c?.version ?? null }); }
  for (const c of current) if (!was.has(c.key)) out.push({ key: c.key, part: c.part, name: c.name, from: null, to: c.version });
  return out;
}
export const planVersionChangeText = (changes: readonly PlanVersionChange[]) => changes.map(c => `${c.part}「${c.name}」：${c.from ?? '（无）'} → ${c.to ?? '（已不存在）'}`).join('；');

/** 方案里每个箱体规则写下所用版本（防守线参数写成明确值）。 */
export function withFrozenStructures(plan: QualityGroup): QualityGroup {
  if (plan.preEntryThreeStage) plan = { ...plan, preEntryThreeStage:freezePreEntryThreeStage(plan.preEntryThreeStage) };
  if (plan.preEntryConditions) plan = { ...plan, preEntryConditions: freezePreEntryConditions(plan.preEntryConditions) };
  if(plan.router)return {...plan,router:{...plan.router,structure:withFrozenStructures(plan.router.structure),attack:withFrozenStructures(plan.router.attack)}};
  const freezeVeto=(v:import('./qualityVeto').QualityHoldingVeto)=>v.boxStop?{...v,boxStop:freezeBoxStop(v.boxStop)}:v;
  if(plan.holdingVetoes?.some(v=>v.boxStop)||plan.vetoStages?.some(s=>s.conditions.some(v=>v.boxStop)))plan={...plan,holdingVetoes:plan.holdingVetoes?.map(freezeVeto),vetoStages:plan.vetoStages?.map(s=>({...s,conditions:s.conditions.map(freezeVeto)}))};
  const a = plan.addition;
  if (!a) return plan;
  const fix = <R extends { structure?: import('./qualityAdditionStructure').StructureAdditionRule }>(r: R): R => r.structure ? { ...r, structure: freezeStructureVersions(r.structure) } : r;
  return { ...plan, addition: { ...fix(a), ...(a.rounds ? { rounds: a.rounds.map(fix) } : {}) } };
}
const body = (plan: QualityGroup) => { const { frozenVersions: _, ...rest } = withFrozenStructures(plan); return rest as QualityGroup; };
/** 按当前代码给方案冻结一份版本清单。 */
export const freezeQualityPlan = (plan: QualityGroup): QualityGroup => {
  const b = body(plan);
  if (!revisedBoundaries(plan) && hasBoundaryRules(plan) && !planVersionChanges(plan).length)
    return { ...b, frozenVersions: plan.frozenVersions };
  return { ...b, frozenVersions: qualityPlanVersions(b) };
};
/**
 * 保存方案时：内容（除版本清单外）与已存的一样 → 沿用已存的清单（代码后来变了也照样能查出来）；
 * 新方案或改过 → 按保存这一刻的代码重新冻结（用户保存＝认可当前版本）。
 */
export function freezeSavedPlans(previous: readonly QualityGroup[] | undefined, plans: readonly QualityGroup[]): QualityGroup[] {
  const prior = new Map((previous ?? []).map(p => [p.id, p]));
  return plans.map(p => {
    const b = body(p), prev = prior.get(p.id);
    // 旧引擎方案只读：始终沿用已冻结的清单（来自模板或上次保存），参数若被改动，运行时按版本不符拦下，不因「保存」而认可
    if (isLegacyQualityPlan(p)) return { ...b, frozenVersions: prev?.frozenVersions ?? p.frozenVersions ?? qualityPlanVersions(b) };
    if (!prev && p.frozenVersions && !revisedBoundaries(p) && hasBoundaryRules(p)) return freezeQualityPlan(p);
    if (prev?.frozenVersions && JSON.stringify(body(prev)) === JSON.stringify(b)) return { ...b, frozenVersions: prev.frozenVersions };
    return { ...b, frozenVersions: qualityPlanVersions(b) };
  });
}
/** 方案冻结的版本与当前代码的差异；没冻结过的旧方案视为当前版本。 */
export function planVersionChanges(plan: QualityGroup): PlanVersionChange[] {
  if (!plan.frozenVersions) return [];
  const current = body(plan);
  return comparePlanVersions(plan.frozenVersions, qualityPlanVersions({...current,frozenVersions:plan.frozenVersions})).filter(change => {
    const path = change.key.split(':'), key = path.pop();
    if (!key || !['hard-stop-params','lower-wick-veto','veto-history','addition-support-quality','pre-entry-conditions'].includes(key) || !change.from || !change.to) return true;
    let branch = current;
    for (const part of path) {
      if (!branch.router || (part !== 'structure' && part !== 'attack')) return true;
      branch = branch.router[part];
    }
    // Preserve an already frozen 758 asset only when its original serializer
    // reproduces the exact stored fingerprint. Never rewrite or bless edits.
    if(key==='pre-entry-conditions')return !(branch.preEntryConditions?.entryVetoes.some(v=>v.kind==='box-break')&&change.from===preEntryConditionsVersion(branch,true));
    return !(key === 'hard-stop-params' ? compatibleHoldingParameterOrder(branch.holdingVetoes, change.from) : compatibleAdditionParameterOrder(branch, key, change.from));
  });
}
/**
 * 【用户要求】2026-11-03 模板里 11-01 之前形态的方案（带入场距离）只可能是旧引擎算的：标上旧引擎，
 * 换掉 11-03「从战役存模板」按当前代码误记的版本清单。这样新建出来的方案按 10-31 引擎算，结果与原战役一致。
 */
const needsLegacyEngine = (plan: QualityGroup) => !plan.engine && hasPreBoxAdditionShape(plan);
/** 打开时补记：还没冻结的方案与模板，按当前代码补一份清单（之后代码再变就能查出来）；旧形态的模板标为旧引擎。 */
export function backfillPlanVersions<S extends { sellPlans?: QualityGroup[]; planTemplates?: import('./qualityPlanTemplates').QualityPlanTemplate[] }>(study: S): S {
  const plans = study.sellPlans?.some(p => !p.frozenVersions), templates = study.planTemplates?.some(t => !t.deleted && t.plan && (!t.plan.frozenVersions || needsLegacyEngine(t.plan)));
  if (!plans && !templates) return study;
  return { ...study,
    ...(plans ? { sellPlans: study.sellPlans!.map(p => p.frozenVersions ? p : freezeQualityPlan(p)) } : {}),
    ...(templates ? { planTemplates: study.planTemplates!.map(t => !t.deleted && t.plan && needsLegacyEngine(t.plan) ? { ...t, plan: withLegacyEngine(t.plan) }
      : !t.deleted && t.plan && !t.plan.frozenVersions ? { ...t, plan: freezeQualityPlan(t.plan), versionsBackfilledAt: Date.now() } : t) } : {}) };
}
/**
 * 方案会静默跟随账号里的公式（用户 2026-10-26 的要求，改公式＝本人认可）。只因公式跟随而变的指纹按当前重新冻结；
 * 引擎版本号的变化不在此列，照样拦下。模板不跟随账号公式，始终保持保存时的公式与版本。
 */
export function refreezeSyncedFormulas<S extends { sellPlans?: QualityGroup[] }>(study: S): S {
  const strip = (v: string | null) => (v ?? '').replace(/公式 #[0-9a-z]+/gi, '公式');
  let changed = false;
  const sellPlans = study.sellPlans?.map(p => {
    const changes = planVersionChanges(p);
    if (!changes.length || !changes.every(c => c.from != null && c.to != null && strip(c.from) === strip(c.to))) return p;
    changed = true; return freezeQualityPlan(p);
  });
  return changed ? { ...study, sellPlans } : study;
}
