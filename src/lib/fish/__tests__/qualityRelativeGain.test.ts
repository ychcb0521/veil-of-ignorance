import { expect, it } from 'vitest';
import { newQualityStudy, importQualityLibrary, qualityComparisonRows, type QualityResult, type QualityGroup } from '../quality';
import { enableQualityComparison } from '../qualityComparison';
import { defaultQualityAddition } from '../qualityAddition';
import { buildQualityCampaignData } from '../qualityCampaigns';
import { qualityPayoffRatio, qualityRelativeGain, qualityRelativeGainText } from '../qualityPresentation';
import { makeQualitySellPlan, replaceQualitySellPlans } from '../qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE, TIMED_STATIC_DRAWDOWN_VERSION, initialPayoffRiskThreshold, qualityLimitedDrawdownText } from '../qualityStaticDrawdownSell';
import { campaignLimitedDrawdownText, qualityCampaignStaticRisk } from '../qualityCampaignRisk';
import { freezeQualityPlan, planVersionChanges } from '../qualityPlanVersions';
import { computeCampaignGeometricMetrics } from '@/lib/campaignGeometricMetrics';

const T = Date.UTC(2026, 9, 29), M = 60000;
function trade(holdingVetoes: QualityGroup['holdingVetoes'], fills = true) {
  const study = enableQualityComparison(importQualityLibrary(newQualityStudy(T), [{ id: 'g', symbol: 'TESTUSDT', timeMs: T, timeLabel: '', fallbackZone: '' }]));
  const sample = qualityComparisonRows(study)[0], plan: QualityGroup = { ...study.sellPlans![0], holdingVetoes, mirrorTakeProfit: { enabled: true, gainPct: 5, sellPct: 50 }, addition: { ...defaultQualityAddition(), enabled: true } };
  const addition = { at: T + 2 * M, price: 110, notional: 220, quantity: 2, scanFrom: T, reading: 1, threshold: .5, direction: '>' as const, metric: 'raw', label: '探测', barOpenTime: T + M, sizing: { support: 107, previousSupport: 100, atr: 2, atrAt: T, coinsBefore: .5, realAverageBefore: 100, baseCoins: 7 / 6, mirrorCoins: 5 / 6, mirrorUsed: 2.5 } };
  const result: QualityResult = { key: 'g', sampleId: sample.id, groupId: plan.id, status: 'closed', entryTime: T, entryPrice: 100, endTime: T + 10 * M, endPrice: 120, evaluatedAt: T + 10 * M,
    mirrorFill: { at: T + M, price: 105, fraction: .5, gainPct: 5, atOpen: false }, ...(fills ? { additionFill: addition, additionFills: [addition], totalInvested: 320, averageEntryPrice: 108 } : {}), initialNotional: 100,
    remainingQuantity: 0, remainingCost: 0, pnl: 32.5, returnPct: 10, mirrorRealizedPnl: 2.5, remainingPnl: 30, realizedPnl: 32.5, reason: '算法达标，全部卖出', exitReading: .4 };
  return { plan, result, data: buildQualityCampaignData('g', { sample, plan, result, detectors: [], observeHours: 0, firstEvaluatedAt: T }, 'sell') };
}
const stop = (threshold: number, enabled = true) => ({ id: 's' + threshold, kind: 'static-drawdown' as const, label: '静态回撤', direction: '>=' as const, threshold, enabled });

it('shares the frozen entry threshold between payoff, relative gain and the campaign after a phase switch', () => {
  const { plan, result, data } = trade([stop(5)]);
  const limited = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, [], plan);
  const after = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 7, []);
  limited.combo = { beforeLabel: limited.label, switchPct: 5.1, after: { ...after, rule: after.rule! } };
  const campaign = data.campaign;
  campaign.comparison!.monitorPlan = structuredClone(limited);
  const evaluated = { ...result, exitSnapshot: { barOpenTime: T, observedAt: T, stage: 'after' as const } };
  expect(qualityLimitedDrawdownText(limited)).toBe('前段 3% / 后段 7%');
  expect(campaignLimitedDrawdownText(campaign)).toBe('前段 3% / 后段 7%');
  expect(qualityCampaignStaticRisk(campaign)).toMatchObject({ percent: 3, loss: 3, stop: 97 });
  expect(qualityPayoffRatio(limited, evaluated).value).toBeCloseTo(32.5 / 3);
  expect(qualityRelativeGain(limited, evaluated).value).toBeCloseTo((120 - 107) / (100 - 97) * 100);
  expect(computeCampaignGeometricMetrics(campaign, data.legs, data.tradeRecords).effectivePriceChangePct).toBeCloseTo(1300 / 3);
  limited.rule!.threshold = 4;
  expect(qualityPayoffRatio(limited, evaluated).value).toBeCloseTo(32.5 / 4);
  expect(qualityCampaignStaticRisk(campaign)?.percent).toBe(3);
});

it('versions a deliberate payoff-stop edit and preserves previously frozen execution', () => {
  const { plan } = trade([
    stop(5),
    { id: 'payoff', label: '盈亏比止盈', kind: 'payoff-ratio', direction: '>=', threshold: 10, enabled: true },
  ]);
  const original = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 4, [], plan));
  const before = structuredClone(original);
  const study = { ...newQualityStudy(T), sellPlans: [original] };
  const [unchanged] = replaceQualitySellPlans(study, [original]).sellPlans!;
  expect(unchanged).toEqual(before);
  expect(unchanged.payoffRiskVersion).toBeUndefined();
  const [edited] = replaceQualitySellPlans(study, [{ ...original, rule: { ...original.rule!, threshold: 3 } }]).sellPlans!;
  expect(edited.payoffRiskVersion).toBe('payoff-stop-limited-initial-risk-v2');
  expect(planVersionChanges(edited)).toEqual([]);
  expect(original).toEqual(before);
});

it('matches the trade campaign\'s 相对涨幅 for the same paper trade', () => {
  const { plan, result, data } = trade([stop(10), stop(20)]);
  const own = qualityRelativeGain(plan, result).value!, campaign = computeCampaignGeometricMetrics(data.campaign, data.legs, data.tradeRecords).effectivePriceChangePct!;
  expect(own).toBeCloseTo((120 - 107) / (100 - 90) * 100);
  expect(campaign).not.toBeNull();expect(own).toBeCloseTo(campaign);
  expect(qualityRelativeGainText(own)).toBe('1.30×');
});
it('is empty, with a reason, when the campaign would have none', () => {
  expect(qualityRelativeGain(trade([stop(10)], false).plan, trade([stop(10)], false).result)).toMatchObject({ value: null, reason: expect.stringContaining('没有实际加仓') });
  const none = trade([stop(10, false)]);expect(qualityRelativeGain(none.plan, none.result)).toMatchObject({ value: null, reason: expect.stringContaining('限制静态最大回撤') });
  expect(qualityRelativeGain(none.plan, { ...none.result, status: 'open' }).value).toBeNull();
  expect(qualityRelativeGainText(null)).toBe('—');
});

it('几何仓位 follows the campaign formula; without additions it equals the campaign value', async () => {
  const { qualityGeometricPosition, qualityGeometricPositionText } = await import('../qualityPresentation');
  const withAdd = trade([stop(10)]), noAdd = trade([stop(10)], false);
  const campaignM = (t: ReturnType<typeof trade>) => computeCampaignGeometricMetrics(t.data.campaign, t.data.legs, t.data.tradeRecords).positionGeometricMultiple;
  expect(qualityGeometricPosition(withAdd.result)).toBeCloseTo(.5 * (1 + 2 / .5));
  // 镜像在加仓前卖出 50%，加仓前持币 0.5：交易战役与组合表都应为 2.5（投影的实际时间 = 模拟成交时间）。
  expect(campaignM(withAdd)).toBeCloseTo(2.5);
  expect(qualityGeometricPosition(withAdd.result)).toBeCloseTo(campaignM(withAdd)!);
  expect(qualityGeometricPosition(noAdd.result)).toBeCloseTo(campaignM(noAdd)!);
  expect(qualityGeometricPosition(noAdd.result)).toBeCloseTo(.5);
  const plain = { ...noAdd.result, mirrorFill: undefined };expect(qualityGeometricPosition(plain)).toBe(1);
  expect(qualityGeometricPosition({ ...noAdd.result, status: 'open' })).toBe(1);
  expect(qualityGeometricPositionText(2.5)).toBe('2.50x');expect(qualityGeometricPositionText(null)).toBe('—');
});

it('uses the largest timed threshold for reported payoff even when the trade ended in the first band', () => {
  const {plan, result, data} = trade([]);
  const fixed = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 1, [], plan);
  const timed = freezeQualityPlan({...fixed, rule: {...fixed.rule!,
    version: TIMED_STATIC_DRAWDOWN_VERSION, bandThresholds: [1, 1.5, 3, 2, 2.5]}});
  const saved = structuredClone(timed);
  data.campaign.comparison!.monitorPlan = timed;
  const early = {...result, endTime: T + 4 * M, pnl: -1};
  expect(qualityPayoffRatio(timed, early).value).toBeCloseTo(-1 / 3);
  expect(qualityCampaignStaticRisk(data.campaign)).toMatchObject({percent: 3, loss: 3});
  expect(initialPayoffRiskThreshold(timed)).toBe(1);
  expect(timed).toEqual(saved);
  expect(planVersionChanges(timed)).toEqual([]);
});
it('uses the last recorded pre-fill inventory, even if earlier local factors cannot be chained', async()=>{
 const {qualityGeometricPosition}=await import('../qualityPresentation');
 const result={status:'closed',initialNotional:1000,entryPrice:10,additionReductions:[{at:1.5,fraction:.75}],additionFills:[{at:1,quantity:100,sizing:{coinsBefore:100}},{at:2,quantity:50,sizing:{coinsBefore:50}}]};
 expect(qualityGeometricPosition(result as never)).toBe(1);
});

it('ignores unscaled simulation inventory when the quantity ledger is in account units',async()=>{
 const {qualityGeometricPosition}=await import('../qualityPresentation');
 expect(qualityGeometricPosition({status:'closed',initialNotional:10000,entryPrice:10,additionFills:[{at:1,quantity:1500,sizing:{coinsBefore:100}}]} as never)).toBe(2.5);
});
import {reportFills} from '../reportFills';
it('converts model quantities and cash together without mutating raw fills or scaling a partial fill',()=>{
 const row=(k:number)=>({quantity:30*k,sizing:{coinsBefore:10,baseCoins:25,mirrorCoins:5,mirrorUsed:2},ledger:{costBefore:20,realizedBefore:5,mirrorQuantityBefore:1}});
 const fills=[row(12),row(12)];
 const result=reportFills(fills as never);
 expect(result[0].sizing?.coinsBefore).toBe(120);
 expect(result[1].ledger?.realizedBefore).toBe(60);
 expect(fills[0].sizing.coinsBefore).toBe(10);
 const partial=[row(1),row(.5)];
 expect(reportFills(partial as never)).toBe(partial);
});

it('prices the old balance at each fill using USDT alone, ignoring stale sizes',async()=>{
 const {qualityGeometricPosition}=await import('../qualityPresentation');
 const trade={status:'closed',initialNotional:1000,entryPrice:10,mirrorFill:{at:1,fraction:.2},
 additionFills:[{at:2,price:20,notional:400,quantity:999},{at:4,price:30,notional:900}],additionReductions:[{at:3,fraction:.5}]};
 expect(qualityGeometricPosition(trade as never)).toBeCloseTo(.8);
});
