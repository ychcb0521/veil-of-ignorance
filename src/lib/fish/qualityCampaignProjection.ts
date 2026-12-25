import {routedQualityPlan} from './qualityPlanRouter';
import { formatUTC8 } from '@/lib/timeFormat';
import {effectiveQualitySellPlan} from './qualitySellStages';
import {withQualityMirrorLegs} from './qualityMirrorLegs';
import { qualityAdditionFills } from './qualityAddition';
import { withQualityAdditionCampaign } from './qualityAdditionCampaign';
import {qualitySourceLabel} from './qualitySources';
import { qualityPeakPct } from './qualityPresentation';
import type { TradeCampaign, TradeJournal, CampaignEvent } from '@/types/journal';
import type { TradeRecord } from '@/types/trading';
import type { getCampaignFullData } from '@/lib/journalApi';
import { isQualityCampaignId, qualityCampaignId } from '@/lib/campaignSections';
import { archiveQualityStudy, hasQualityCampaign, hasQualityEntry, isCurrentQualityRun, isRetainedQualityRun, qualityRuleLabel, qualitySellKey, qualityFormulaVersion, qualityVersionedRuleLabel, type QualityCampaignRun } from './qualityCampaignArchive';
import { FISH_DEFAULT_ALGORITHMS } from './cards';
import type { QualityGroup } from './quality';
import { qualityPositionSize } from './qualityPositionManagement';
import { hasQualityExit, activeStandaloneBuyFilters, activeBuyFilters, anyBuyFilters, qualityFilterStatus, qualityDefinition, qualityDrawdownPct, type FishQualityStudy } from './quality';
import { activeHoldingVetoes } from './qualityVeto';
import {isDbl5Sell} from './qualityDbl5Sell';
import { isStaticDrawdownSell, qualityStaticDrawdownReason, STATIC_DRAWDOWN_SELL_LABEL } from './qualityStaticDrawdownSell';
import { syncQualitySellDefinitions } from './qualityComparison';
import { isMonitorCampaignId, monitorCampaignRecordId, qualityMonitorCampaignId, qualityMonitorCampaignRun } from './qualityMonitorCampaign';
import type { QualityMonitorRecord, QualityMonitorSetting } from './qualityMonitorLibrary';

/**
 * 【用户要求】2026-10-26「探测比较模块中要增加一个指标"探测信号类别"，用于后续的观察和统计」
 * 类别 = 这条信号命中的探测算法组合（按默认算法顺序排列，不含阈值），如「CBI-2·avg₂ + CBA·avg₂」。
 */
export function qualityDetectorCategory(detectors: readonly QualityGroup[]): string {
  const rank = (d: QualityGroup) => { const i = FISH_DEFAULT_ALGORITHMS.indexOf(d.snapshot.featureId ?? ''); return i < 0 ? FISH_DEFAULT_ALGORITHMS.length : i; };
  const labels = [...new Map([...detectors].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label)).map(d => [d.label, d.label])).values()];
  return labels.length ? labels.join(' + ') : '无探测算法';
}
export type QualityCampaignData = Awaited<ReturnType<typeof getCampaignFullData>>;
export class QualityCampaignNotFoundError extends Error {}
const iso = (time: number) => new Date(time).toISOString();
// 模拟交易没有另外的「实际操作时间」：每一笔都发生在它模拟成交的那一刻，实际时间 = 模拟时间。
// 记录时间（recorded_at / created_at）仍是计算时刻。旧版把实际时间写成计算时刻，交易战役按实际时间排先后，
// 加仓前的镜像卖出被排到加仓之后，几何仓位漏乘 (1 − αf)（2026-11-01 用户要求与组合表一致）。
export interface CampaignDetectorSummary {
  detectors: Array<{ id: string; label: string }>;
  category?: string;
}

/** Adapt the frozen paper trade into the exact inputs of existing campaign charts/metrics/exports. */
export function buildQualityCampaignData(
  owner: string, run: QualityCampaignRun, section: 'sell' | 'detect', campaignId?: string,
  size = qualityPositionSize(run.plan), savedDetectors?: CampaignDetectorSummary,
): QualityCampaignData {
  const replay = run.result.accountReplay;
  const { notional, marginUsdt, leverage } = replay && run.result.initialNotional && replay.margin > 0
    ? {notional:run.result.initialNotional, marginUsdt:replay.margin, leverage:Math.round(run.result.initialNotional/replay.margin)} : size;
  const { sample, plan: storedPlan, result: r } = run, plan=routedQualityPlan(storedPlan,r), id = campaignId ?? qualityCampaignId(r.key, section), closed = r.status === 'closed';
  const entry = r.entryTime!, price = r.entryPrice!, end = r.endTime ?? entry, pnl = closed ? r.pnl! : null;
  const flow=r.exitSnapshot?.flowExit??r.pendingExit?.flowExit;
  const legId = `${id}-main`, recordId = r.mirrorFill?.fraction === 1 ? `${id}-mirror-close` : `${id}-close`, label = qualityRuleLabel(plan), recorded = iso(run.firstEvaluatedAt);
  const detectorSummary = savedDetectors ?? {
    detectors: run.detectors.map(d => ({ id: d.id, label: `${d.label} ${d.snapshot.direction ?? '>'} ${d.snapshot.threshold}` })),
    category: qualityDetectorCategory(run.detectors),
  };
  const detectorNote = detectorSummary.detectors.map(d => d.label).join('；') || (savedDetectors ? '未记录' : '无');
  const effective=effectiveQualitySellPlan(plan,r);
  const after = effective.combo?.after;
  const active = r.exitSnapshot?.stage === 'after' && after && (after.rule.downCross || effective.rule?.downCross || isStaticDrawdownSell(after.rule) || isStaticDrawdownSell(effective.rule) || isDbl5Sell(after.rule) || isDbl5Sell(effective.rule)) ? after : effective;
  const definition = qualityDefinition(active.snapshot), staticSell = isStaticDrawdownSell(active.rule), dbl5Sell = isDbl5Sell(active.rule);
  const opening: CampaignEvent = {
    id: `${id}-entry`, timestamp: iso(entry), event_type: 'main_opened', leg_role: 'main_open', journal_id: legId,
    trade_record_id: r.mirrorFill ? `${id}-position` : closed ? recordId : null, pending_order_id: null, price, size_usdt: notional,
    notes: `鱼质量模拟多单 · ${label}`, recorded_at: recorded, direction: 'long', leverage, leg_sequence: 1, order_kind: 'main',
    open_time: iso(entry), entry_price: price,
  };
  const mirror = r.mirrorFill, fraction=mirror?.fraction ?? 0;
  const mirrorPnl=mirror ? notional*fraction*(mirror.price/price-1) : 0;
  const mirrorId=`${id}-mirror-close`;
  const remaining=1-fraction;
  const exits:CampaignEvent[] = [
    ...(mirror ? [{...opening,id:`${id}-mirror`,timestamp:iso(mirror.at),event_type:fraction===1?'main_fully_closed' as const:'main_partial_closed' as const,
      price:mirror.price,size_usdt:notional*fraction,realized_pnl:mirrorPnl,trade_record_id:mirrorId,close_time:iso(mirror.at),exit_price:mirror.price,
      notes:mirror.event?`事件镜像：${mirror.event.label}，参考线 ${mirror.event.stopLine}，卖出 ${+(fraction*100).toPrecision(8)}%`:`镜像止盈：涨幅 ≥ ${mirror.gainPct}%，卖出初始币数 ${+(fraction*100).toPrecision(8)}%`,recorded_at:iso(r.evaluatedAt)}] : []),
    ...(closed && remaining>0 ? [{...opening,id:`${id}-exit`,trade_record_id:recordId,timestamp:iso(end),event_type:'main_fully_closed' as const,price:r.endPrice!,size_usdt:notional*remaining,
      realized_pnl:pnl!-mirrorPnl,close_time:iso(end),exit_price:r.endPrice!,recorded_at:iso(r.evaluatedAt)}] : [])
  ];
  const campaign: TradeCampaign = {
    id, user_id: owner, campaign_code: `${section === 'sell' ? 'QS' : 'QD'}-${r.key}`, symbol: sample.source.symbol,
    direction: 'main_long', status: closed ? pnl! > 1e-8 ? 'closed_profit' : pnl! < -1e-8 ? 'closed_loss' : 'closed_breakeven' : 'active',
    strategy_template: 'main_only', title: `${sample.source.symbol} · ${label}`, opened_at: iso(entry), closed_at: closed ? iso(end) : null,
    initial_main_size_usdt: notional, initial_leverage: leverage, final_realized_pnl: pnl, final_r_multiple: replay?.actualR ?? null,
    peak_unrealized_pnl: mirror || r.peakPct == null ? null : notional * r.peakPct / 100, peak_drawdown: null,
    importance_weight: 0, notes: `${qualitySourceLabel(sample)} · 信号 ${formatUTC8(sample.source.timeMs)} (UTC+8)\n卖出：${label}\n探测：${detectorNote}\n保证金 ${+marginUsdt.toPrecision(12)} USDT · ${leverage} 倍模拟多单 · 名义仓位 ${notional} USDT；${replay ? `已扣手续费 ${replay.fee} U，资金费净额 ${replay.funding} U，未计滑点。\n${r.reason}` : '未扣手续费、资金费与滑点。'}`,
    actual_evolution: [opening, ...exits],
    deviation_notes: {}, deleted_at: null, created_at: recorded, updated_at: iso(r.evaluatedAt),
    // 【用户要求】2026-11-02 战役元数据底部「持仓监测」：完整显示这场战役运行时冻结的整套条件设置
    comparison: { section, planLabel:storedPlan.label, monitorPlan: structuredClone(storedPlan), runKey: r.key, sellKey: JSON.stringify([qualitySellKey(plan), run.observeHours]), sellLabel: qualityVersionedRuleLabel(plan) + (run.observeHours ? ` · 观察 ${run.observeHours}h` : ''), ...detectorSummary, valuedAt: end,
      holdingDrawdowns: { staticDrawdown: qualityDrawdownPct(r, 'static'), drawdown: qualityDrawdownPct(r, 'dynamic') },
      holdingMetrics:{status:r.status,peakPct:qualityPeakPct(r),returnPct:Number.isFinite(r.returnPct)?r.returnPct!:null,entryPrice:r.entryPrice,initialNotional:r.initialNotional??notional,mirrorRealizedPnl:r.mirrorRealizedPnl,remainingPnl:r.remainingPnl},
      sellEvidence: { exitReason:closed?qualityStaticDrawdownReason(r):undefined,activeSellStage:r.activeSellStage,sellStageSwitches:r.sellStageSwitches,activeVetoStage:r.activeVetoStage,vetoStageSwitches:r.vetoStageSwitches,
        ...(r.selectedL0Pct!==undefined?{selectedL0Pct:r.selectedL0Pct}:{}),
        ...(r.dbl5SellerRiskPctV1!==undefined?{dbl5SellerRiskPctV1:r.dbl5SellerRiskPctV1}:{}),
        ...(r.initialDbl5RiskPct!==undefined ? {initialStaticStopPct:r.initialDbl5RiskPct} : plan.vetoStages?.length?{initialStaticStopPct:activeHoldingVetoes(plan.holdingVetoes).filter(v=>v.kind==='static-drawdown').reduce<number|null>((n,v)=>n==null?v.threshold:Math.min(n,v.threshold),null)}:{}), formula: flow ? flow.metric.toUpperCase()+' 由 > avg₂ 转为 ≤ avg₂' : dbl5Sell ? '卖出线＝已确认 DBL-5 价线 − 冗余倍数 × ATR' : staticSell ? '静态最大回撤 =（首仓买入价 − 持仓最低价）÷ 首仓买入价 × 100%' : definition.formula,
        definitionKey: flow?.version??active.snapshot.definitionKey!, featureId: flow?.metric??active.snapshot.featureId!,
        metric: flow ? flow.metric.toUpperCase() : dbl5Sell ? '冗余 ATR' : staticSell ? STATIC_DRAWDOWN_SELL_LABEL : active.rule?.metric ?? active.metric,
        version: flow ? flow.version : dbl5Sell ? active.rule!.version! : staticSell ? active.rule?.mirrorScopeVersion ?? active.rule?.version ?? '' : qualityFormulaVersion({ ...effective, snapshot: active.snapshot, rule: active.rule }), interval: flow ? '5m' : active.snapshot.interval ?? '5m',
        halfLifeHours: definition.halfLifeHours!, avgHours: definition.avgHours!, source: effective.definitionSource === 'account' ? 'account' : 'historical',
        ...(flow?{flowExit:flow}:{}),direction: flow?undefined:active.rule?.direction, threshold: flow?.avg2??active.rule?.threshold, reading: r.exitReading ?? r.pendingExit?.reading,
        confirmedAt: closed ? r.endTime : r.pendingExit?.at,
        ...(r.boxMarketRepair ? { boxMarketRepair: r.boxMarketRepair } : {}),
        execution: effective.execution,barOpenAt:r.exitSnapshot?.barOpenTime,
        executedAt:closed ? r.endTime : undefined,
        ...(r.exitSnapshot?.downCross?{downCross:r.exitSnapshot.downCross}:{}),
        previousAt:r.exitSnapshot?.previous?.at,previousReading:r.exitSnapshot?.previous?.reading,
        mirrorTakeProfit:plan.mirrorTakeProfit,mirrorFill:r.mirrorFill,addition:plan.addition,additionFill:r.additionFill,additionFills:r.additionFills,...(r.additionVetoes?.length?{additionVetoes:r.additionVetoes}:{}),...(r.additionSkips?.length?{additionSkips:r.additionSkips}:{}),...(r.additionSkipsFrom!=null?{additionSkipsFrom:r.additionSkipsFrom}:{}),...(r.impulseTimingAuditFrom!=null?{impulseTimingAuditFrom:r.impulseTimingAuditFrom}:{}),...(r.additionGuardPlus?{additionGuardPlus:r.additionGuardPlus}:{}),...(r.impulse1115Classification?{impulse1115Classification:r.impulse1115Classification}:{}),totalInvested:r.totalInvested,averageEntryPrice:r.averageEntryPrice,
        triggerCause:r.exitSnapshot?.cause??r.pendingExit?.cause,triggerAtOpen:r.exitSnapshot?.atOpen,holdingVetoes:activeHoldingVetoes(effective.holdingVetoes).map(v=>({id:v.id,label:v.label,kind:v.kind,direction:v.direction,threshold:v.threshold,...(v.kind==='addition-geometric-profit'?{geometricMultiple:v.geometricMultiple??100}:{}),formula:v.snapshot?qualityDefinition(v.snapshot).formula:undefined})),
      },
      repair: run.repair,
    },
  };
  const leg: TradeJournal = {
    id: legId, user_id: owner, trade_record_id: r.mirrorFill ? `${id}-position` : closed ? recordId : null, campaign_id: id, leg_role: 'main_open', leg_sequence: 1,
    source: 'retroactive_from_record', symbol: sample.source.symbol, direction: 'long', leverage, position_mode: 'isolated', order_kind: 'main',
    pre_simulated_time: iso(entry), pre_real_time: iso(entry), pre_entry_price: price, pre_planned_stop_loss: null, pre_planned_take_profit: null,
    pre_entry_reason: campaign.notes, pre_falsification_signal: label, pre_mental_state: 3, pre_mental_trigger: null, pre_risk_awareness: null, pre_risk_management: null,
    pre_checklist_items: null, pre_checklist_passed: null, pre_position_size: notional, pre_account_equity_usdt: replay?.equity ?? marginUsdt, pre_max_loss_usdt: null,
    pre_settlement_mode: 'usdt', pre_settlement_asset: 'USDT',
    post_outcome: pnl == null ? null : pnl > 0 ? 'win' : pnl < 0 ? 'loss' : 'breakeven', post_realized_pnl: pnl, post_r_multiple: null,
    post_reflection: null, post_correct_action: null, post_reviewed_at: null, reason_was_rewritten: false,
    post_simulated_close_time: closed ? iso(end) : null, post_real_close_time: closed ? iso(end) : null,
    post_exit_price_snapshot: closed ? r.endPrice : null, created_at: recorded, updated_at: iso(r.evaluatedAt),
  };
  const closeRecord=(record:string,at:number,exit:number,part:number,profit:number,reason:string):TradeRecord=>({id:record,symbol:sample.source.symbol,side:'LONG',type:reason==='镜像止盈'?'LIMIT':'MARKET',action:'CLOSE',
    entryPrice:price,exitPrice:exit,...(mirror?{positionId:`${id}-position`}:{}),quantity:notional/price*part,leverage,settlementMode:'usdt',settlementAsset:'USDT',pnl:profit,
    fee:replay?notional*part*exit/price*0.0005:0,openFeeUsd:replay?notional*part*0.0005:0,openFeeRate:replay?0.0005:0,closeFeeRate:replay?0.0005:0,slippage:0,openTime:entry,closeTime:at,openedRealAt:entry,closedRealAt:at,operationAt:r.evaluatedAt,exit_reason_text:reason,
    entry_method:'order',exit_method:reason==='镜像止盈'?'tp1':'sl'});
  const tradeRecords:TradeRecord[]=[...(mirror?[closeRecord(mirrorId,mirror.at,mirror.price,fraction,mirrorPnl,'镜像止盈')]:[]),
    ...(closed&&remaining>0?[closeRecord(recordId,end,r.endPrice!,remaining,pnl!-mirrorPnl,r.exitSnapshot?.cause?qualityStaticDrawdownReason(r)??label:label)]:[])];
  const data: QualityCampaignData = { campaign, legs: [leg], tradeRecords, pendingOrders: [], reverseHedgeOrders: [], foreignLiveOrders: [], unfilledOrderIds: [], legExitPriceCorrections: {},
    timelineDiagnostics: { mode: 'exact', timelineIds: [], anchorTimelineIds: [], unstampedAnchors: 0, missingAnchorNodes: [], verdicts: {}, disagreements: [] } };
  return withQualityMirrorLegs(qualityAdditionFills(r).length ? withQualityAdditionCampaign(data, {...run,plan}) : data);
}
/** 各卖出方案的买入过滤，一行写完：「状态 S 原始值：状态 S 原始值 > 0.7；CDA 原始值：不过滤」。都没开过滤时为空。 */
export function qualityBuyFilterSummary(study: FishQualityStudy): string {
  if (!anyBuyFilters(study)) return '';
  if (study.independentFilters) return `独立过滤（不限制卖出监测）：${activeStandaloneBuyFilters(study).map(f=>`${f.label} ${f.direction} ${f.threshold}`).join(' 且 ')}`;
  return (study.sellPlans ?? []).map(plan => { const filters = activeBuyFilters(study, plan);
    return `${plan.label}：${filters.length ? filters.map(f => `${f.label} ${f.direction} ${f.threshold}`).join(' 且 ') : '不过滤'}`; }).join('；');
}
export function qualityCampaignDataFromStudy(owner: string, study: FishQualityStudy, section: 'sell' | 'detect' | 'quality'): QualityCampaignData[] {
  return [...iterateQualityCampaignData(owner, study, section)];
}

/** Materialize one matching campaign at a time; account summaries never retain full tables. */
export function* iterateQualityCampaignData(owner: string, study: FishQualityStudy, section: 'sell' | 'detect' | 'quality', sellKey?: string): Generator<QualityCampaignData> {
  const readings = new Map((study.filterReadings ?? []).map(r => [r.key, r]));
  const runs = archiveQualityStudy(study).campaignRuns ?? [];
  const detection = (run: QualityCampaignRun) => !!run.detectionAt && run.detectors.length > 0;
  const bought = (run: QualityCampaignRun) => {
    const plan = study.sellPlans?.find(p => p.id === run.plan.id);
    return !activeBuyFilters(study, plan).length || qualityFilterStatus(study, run.sample, plan, readings).state === 'pass';
  };
  const identity = (run: QualityCampaignRun) => JSON.stringify([run.result.key,run.sample.source.exchange??'binance',run.sample.source.market??'crypto',run.sample.source.symbol.toUpperCase(),run.result.entryTime,qualitySellKey(run.plan),run.plan.buyFilters??[],run.detectors.map(d=>[d.snapshot.featureId,d.metric,d.snapshot.definitionKey,d.snapshot.direction,d.snapshot.threshold])]);
  const matches = (run: QualityCampaignRun) => sellKey === undefined || JSON.stringify([qualitySellKey(routedQualityPlan(run.plan, run.result)), run.observeHours]) === sellKey;
  const seen = new Set<string>();
  for (const run of runs) {
    if (!isCurrentQualityRun(run) || !hasQualityExit(run.plan) || !hasQualityCampaign(run.result)) continue;
    if (section === 'detect' ? !detection(run) : section === 'sell' ? !bought(run) : !(detection(run) || bought(run))) continue;
    seen.add(identity(run));
    if (matches(run)) yield buildQualityCampaignData(owner, run, section === 'quality' ? detection(run) ? 'detect' : 'sell' : section);
  }
  if (section === 'detect') return;
  const settings = new Map(study.monitorLibrary?.settings.map(s => [s.id, s]) ?? []);
  for (const record of study.monitorLibrary?.records ?? []) {
    const setting = settings.get(record.settingId), run = setting && qualityMonitorCampaignRun(record, setting);
    if (!run || seen.has(identity(run))) continue;
    seen.add(identity(run));
    if (matches(run)) yield buildMonitorCampaignData(owner, record, setting!);
  }
}
/** Resolve directly from the persisted library: current plans, selection and deleted samples cannot change history. */
export function qualityMonitorCampaignDataFromStudy(owner:string, study:FishQualityStudy, id:string):QualityCampaignData {
  const recordId=monitorCampaignRecordId(id),record=study.monitorLibrary?.records.find(r=>r.id===recordId);
  const setting=record&&study.monitorLibrary?.settings.find(s=>s.id===record.settingId);
  if(!record||!setting)throw new QualityCampaignNotFoundError('本账号未找到这条监测记录，请在保存该监测库的账号中打开');
  return buildMonitorCampaignData(owner,record,setting);
}
export function buildMonitorCampaignData(owner:string,record:QualityMonitorRecord,setting:QualityMonitorSetting):QualityCampaignData {
  const run=qualityMonitorCampaignRun(record,setting);
  if(!run)throw new Error('这条监测记录尚未形成有效交易，不能生成交易战役');
  const data=buildQualityCampaignData(owner,run,'sell',qualityMonitorCampaignId(record.id), {
    notional: setting.notional, leverage: setting.leverage, marginUsdt: setting.notional / setting.leverage,
  });
  data.campaign.notes += `\n监测库历史快照 · ${setting.filtersKnown?'买前过滤：'+(setting.plan.buyFilters?.map(f=>`${f.label} ${f.direction} ${f.threshold}`).join(' 且 ')||'无'):'历史买前条件未记录'}\n记录编号：${record.id}`;
  return data;
}

/** Pure projections shared by the UI fallback and the read-only storage worker. */
export function qualityCampaignListMetadata(study: FishQualityStudy, section: 'sell' | 'detect' | 'quality', definitions?: readonly import('@/lib/deepDig/features').DeepDigFeatureDef[]) {
  const selected = syncQualitySellDefinitions(study, definitions).sellPlans?.find(plan => plan.id === study.selectedSellId && hasQualityExit(plan));
  return { buyFilterLabel: section !== 'detect' ? qualityBuyFilterSummary(study) : '', repair: study.campaignRepair,
    selectedSellKey: selected ? JSON.stringify([qualitySellKey(selected), study.observeHours]) : undefined };
}
export function listQualityCampaignDataFromStudy(owner: string, study: FishQualityStudy, section: 'sell' | 'detect' | 'quality', definitions?: readonly import('@/lib/deepDig/features').DeepDigFeatureDef[]) {
  return { rows: qualityCampaignDataFromStudy(owner, study, section), ...qualityCampaignListMetadata(study, section, definitions) };
}
export function qualityCampaignDetailFromStudy(owner: string, study: FishQualityStudy, id: string): QualityCampaignData {
  if (!isQualityCampaignId(id)) throw new Error('比较战役链接无效');
  if (isMonitorCampaignId(id)) return qualityMonitorCampaignDataFromStudy(owner, study, id);
  const section = id.startsWith('fish-detect-') ? 'detect' : 'sell';
  // A single detail only needs its own frozen result and any correction successors.
  const findRun = (matches: (key: string) => boolean) =>
    study.campaignRuns?.find(row => matches(row.result.key) && isRetainedQualityRun(row))
    ?? archiveQualityStudy({ ...study, campaignRuns: undefined, results: study.results.filter(row => matches(row.key)) }).campaignRuns?.[0];
  let run = findRun(key => qualityCampaignId(key, section) === id);
  const visited = new Set<string>();
  while (run?.supersededBy) {
    if (visited.has(run.result.key)) throw new Error('纠错版本引用循环，请重新运行纠错');
    visited.add(run.result.key);
    const successor = run.supersededBy;
    run = findRun(key => key === successor);
  }
  if (!run) throw new QualityCampaignNotFoundError('本账号未找到这场比较战役，请在保存鱼质量结果的浏览器中打开');
  if (!hasQualityEntry(run.result)) throw new Error(`此战役纠错未通过：${run.repair?.error ?? '缺少可靠成交数据'}。原记录仍保留，可在比较列表重试纠错。`);
  return buildQualityCampaignData(owner, run, section);
}
