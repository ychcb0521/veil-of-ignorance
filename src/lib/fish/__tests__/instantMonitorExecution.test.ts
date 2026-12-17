import { expect, it, vi } from 'vitest';
import { CDA_DEF } from '@/lib/deepDig/features';
import { makeQualityBuyFilter } from '../qualityFilters';
import { freezeQualityPlan } from '../qualityPlanVersions';
import { HISTORICAL_FIRST_ENTRY_V1, qualityResultKey, type QualityGroup, type QualityResult } from '../quality';
import { INDICATOR_ENTRY_VETO_VERSION } from '../qualityAdditionVeto';
import { emptyPreEntryThreeStage, signalAnchoredPreEntryThreeStage } from '../preEntryThreeStage';
import { instantMonitorSale, evaluateInstantMonitor, manualInstantMonitorClose } from '../instantMonitorExecution';
import { INSTANT_TEMPLATE_MONITOR, instantMonitorTemplateIssue } from '../instantMonitorSettings';
import { buildInstantCampaignData, buildOpenInstantCampaignData, buildSettlingInstantCampaignData, freezeInstantCampaign, instantCampaignInput } from '../instantCampaign';
import { qualityCampaignSheets } from '../qualityCampaignExport';
import { qualityCampaignStaticRisk } from '../qualityCampaignRisk';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE, TIMED_STATIC_DRAWDOWN_VERSION } from '../qualityStaticDrawdownSell';
import { INSTANT_MANUAL_EXECUTION } from '../instantManualExecution';
import { rebaseInstantMonitor } from '../instantMonitorSwitch';
import { QUALITY_POSITION_MANAGEMENT_VERSION } from '../qualityPositionManagement';
import type { PreEntryRecord, PreEntryRound } from '../preEntryMonitor';
import type { FishReconstructionLoader } from '../reconstruction';

const m = 60_000, entry = Date.UTC(2026, 10, 13, 1, 20);
const { snapshot } = makeQualityBuyFilter('cda:CDA', '<', -15, true, [CDA_DEF]);
const template = freezeQualityPlan({ id: 'hold', label: '持仓原始模板', snapshot, metric: 'CDA', vetoFill: 'stop',
  mirrorTakeProfit: { enabled: true, gainPct: 2, sellPct: 50 },
  holdingVetoes: [{ id: 'static', kind: 'static-drawdown', label: '静态最大回撤', direction: '>=', threshold: 5, enabled: true }],
} satisfies QualityGroup);
const monitor = { version: INSTANT_TEMPLATE_MONITOR, templateId: 'template-1', name: '持仓快照', plan: template };
const sample: PreEntryRecord['sample'] = { id: 'sample', groups: [], basis: 'signal', enteredAt: entry, importedAt: entry,
  source: { id: 'capture', symbol: 'TESTUSDT', timeMs: entry - m, timeLabel: '', fallbackZone: '', fish: {
    ...snapshot, combination: 'or', hitAlgorithms: [1, 2], algorithms: [
      { ...snapshot, featureShort: 'CDA', average: 0.125, scale: 100 },
      { ...snapshot, featureShort: '状态 S', average: 0.95, scale: 1 },
      { ...snapshot, featureShort: 'BSS', average: 2, scale: 1 },
    ],
  } },
};
const screening = freezeQualityPlan({ ...template, id: 'entry', label: '独立三阶方案',
  preEntryThreeStage: signalAnchoredPreEntryThreeStage(emptyPreEntryThreeStage()),
});
const round: PreEntryRound = { id: 'auto', startedAt: entry - m, updatedAt: entry, hours: 4, state: 'complete',
  filters: [], plans: [screening], instantMonitor: monitor };
const record: PreEntryRecord = { id: 'auto:0:entry', roundId: round.id, planId: 'entry', sample,
  status: 'matched', readings: [], matchedAt: entry, startTime: entry - m, cursor: entry, updatedAt: entry };
const load: FishReconstructionLoader = async (_source, from, end, plan) => Array.from({ length: (end - from) / plan.step }, (_, index) => {
  const openTime = from + index * plan.step;
  return { openTime, open: 100, high: openTime === entry ? 103 : 101, low: openTime >= entry + 2*m ? 94 : 99, close: 100,
    volume: 1, takerBuyVolume: .5 };
});
const signal = new AbortController().signal;

it('resumes a different template from the switch boundary, keeping the old fills, sizing and campaign snapshots', async () => {
  const open = await evaluateInstantMonitor(sample, monitor, entry + m, load, signal);
  const target = { ...monitor, templateId: 'target', name: '接手方案', plan: freezeQualityPlan({
    ...template, id: 'target', frozenVersions: undefined,
    positionManagement: { version: QUALITY_POSITION_MANAGEMENT_VERSION, leverage: 10, notional: 800 },
    holdingVetoes: [{ ...template.holdingVetoes![0], threshold: 2 }],
  }) };
  const before = structuredClone(monitor);
  const newBefore = structuredClone(target);
  const at = entry + m + 1;
  const resume = rebaseInstantMonitor(sample, open, 200, monitor, target, at);
  expect(resume).toMatchObject({ entryPrice: 100, initialNotional: 200, endTime: entry + 2*m, mirrorFill: open.mirrorFill,
    instantMonitorSwitches: [{ at, effectiveAt: entry + 2*m, from: before, to: newBefore }] });
  expect(await evaluateInstantMonitor(sample, target, entry + m, load, signal, resume)).toEqual(resume);
  const result = await evaluateInstantMonitor(sample, target, entry + 3*m, load, signal, resume);
  expect(result).toMatchObject({ status: 'closed', endTime: entry + 2*m, endPrice: 98,
    pnl: expect.closeTo(0), initialNotional: 200, mirrorFill: open.mirrorFill, instantMonitorSwitches: resume.instantMonitorSwitches });
  const frozen = await freezeInstantCampaign(instantCampaignInput(record, round, instantMonitorSale(result), result)!, load, signal);
  const { campaign } = buildInstantCampaignData('account', frozen);
  expect(campaign).toMatchObject({ initial_main_size_usdt: 200, initial_leverage: 5,
    comparison: { monitorTemplateId: 'target', instant: { switches: resume.instantMonitorSwitches } } });
  expect(monitor).toEqual(before);
  expect(target).toEqual(newBefore);
});

it('freezes the original template, applies its mirror and stop to the 200 USDT simulation, and projects a complete campaign', async () => {
  const before = structuredClone(template);
  const at = entry + 2*m;
  const open = await evaluateInstantMonitor(sample, monitor, at, load, signal);
  expect(open).toMatchObject({ status: 'open', initialNotional: 200, mirrorFill: { price: 102, fraction: .5 }, remainingFraction: .5 });
  const closed = await evaluateInstantMonitor(sample, monitor, at + m, load, signal, open);
  expect(closed).toMatchObject({ status: 'closed', endTime: at, endPrice: 95, pnl: expect.closeTo(-3) });
  const input = instantCampaignInput(record, round, instantMonitorSale(closed), closed)!;
  const unexpectedLoad = vi.fn(async () => { throw Error('closed campaign already contains its fills'); });
  const frozen = await freezeInstantCampaign(input, unexpectedLoad, signal);
  expect(unexpectedLoad).not.toHaveBeenCalled();
  const preserved = structuredClone(frozen);
  const data = buildInstantCampaignData('account', frozen);
  const detectors = input.detectors.map(label => ({ id: label, label }));
  expect(detectors).toHaveLength(2);
  const category = input.detectors.join(' + ');
  for (const view of [
    data,
    buildOpenInstantCampaignData('account', frozen, open),
    buildSettlingInstantCampaignData('account', frozen, input)!,
    buildInstantCampaignData('account', { ...frozen, metadata: undefined }),
  ]) {
    expect(view.campaign.comparison).toMatchObject({ detectors, category });
    expect(view.campaign.notes).toContain('探测：' + input.detectors.join('；'));
  }
  const fallbackLabels = frozen.metadata!.fishing!.algorithms.map(algorithm => algorithm.label);
  const metadataOnly = buildInstantCampaignData('account', { ...frozen, detectors: [] });
  expect(metadataOnly.campaign.comparison?.category).toBe(fallbackLabels.join(' + '));
  expect(qualityCampaignSheets(metadataOnly.campaign)[0].rows).toContainEqual(['信号类别', fallbackLabels.join(' + '), '']);
  const missing = buildInstantCampaignData('account', { ...frozen, detectors: [], metadata: undefined });
  expect(missing.campaign.comparison?.detectors).toEqual([]);
  expect(missing.campaign.comparison?.category).toBeUndefined();
  expect(missing.campaign.notes).toContain('探测：未记录');
  expect(frozen).toEqual(preserved);
  expect(data.campaign).toMatchObject({ initial_main_size_usdt: 200, initial_leverage: 5,
    comparison: { section: 'instant', monitorPlan: before, instant: { metadata: {
      fishing: { combination: 'or', algorithms: [{ reading: 12.5 }, { reading: .95 }] },
      screening: { plan: screening, hours: 4, matchedAt: entry },
    } } } });
  expect(data.tradeRecords.map(row => [row.quantity, row.leverage, row.exitPrice])).toEqual([[1, 5, 102], [1, 5, 95]]);
  expect(qualityCampaignStaticRisk(data.campaign)?.loss).toBe(10);
  expect(template).toEqual(before);
  expect(instantMonitorTemplateIssue({ id: 'entry', name: 'Entry', plan: screening, savedAt: entry, updatedAt: entry })).toBeDefined();
});

it('executes a saved ordinary static drawdown seller in instant trading and preserves its campaign evidence', async () => {
  const plan = freezeQualityPlan(makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 2, []));
  const template = { id: 'price-stop', name: '静态回撤 2%', savedAt: entry, updatedAt: entry, plan };
  expect(instantMonitorTemplateIssue(template)).toBeUndefined();
  const instantMonitor = { ...monitor, templateId: template.id, name: template.name, plan };
  const closed = await evaluateInstantMonitor(sample, instantMonitor, entry + 3*m, load, signal);
  expect(closed).toMatchObject({ status: 'closed', endPrice: 98, endTime: entry + 2*m, pnl: expect.closeTo(-4) });
  const input = instantCampaignInput(record, { ...round, instantMonitor }, instantMonitorSale(closed), closed)!;
  const { campaign } = buildInstantCampaignData('account', await freezeInstantCampaign(input, load, signal));
  expect(campaign.comparison).toMatchObject({ monitorPlan: plan, sellEvidence: {
    featureId: 'sell-static-drawdown-v1', interval: '1m', threshold: 2, reading: 2,
    triggerCause: { kind: 'sell-static-drawdown', direction: '>=', threshold: 2 },
  } });
  expect(campaign.comparison?.sellEvidence?.holdingVetoes).toEqual([]);
});

it('uses the same remaining quantity on manual close and keeps the actual adds and reductions in the campaign', async () => {
  const open = await evaluateInstantMonitor(sample, monitor, entry + 2*m, load, signal);
  const addition = { at: entry+m, price: 100, quantity: 2, notional: 200, label: '附加', reading: 2, threshold: 1, direction: '>' as const, scanFrom: entry, metric: 'CDA', barOpenTime: entry };
  const reduction = { at: entry+m+1, price: 105, fraction: .5, previousK: 99, newK: 95, quantity: 1.5,
    costRemoved: 150, realizedPnl: 7.5, breakeven: 100, previousSupport: 99, newSupport: 95, atr: 1 } satisfies NonNullable<QualityResult['additionReductions']>[number];
  const state = { ...open, additionFill: addition, additionFills: [addition], additionReductions: [reduction] };
  const closed = manualInstantMonitorClose(state, monitor, entry+2*m, 110);
  expect(closed).toMatchObject({ status: 'closed', reason: '手动卖出', remainingQuantity: 0, pnl: expect.closeTo(24.5) });
  const input = instantCampaignInput(record, round, instantMonitorSale(closed), closed)!;
  const data = buildInstantCampaignData('account', await freezeInstantCampaign(input, load, signal));
  expect(data.legs.map(leg => leg.pre_position_size)).toEqual([100, 100, 200]);
  expect(data.tradeRecords.filter(row => row.exitPrice === 105)).toHaveLength(2);
  expect(data.tradeRecords.reduce((pnl, row) => pnl + row.pnl, 0)).toBeCloseTo(24.5);
  expect(data.campaign.comparison?.sellEvidence?.exitReason).toBe('手动卖出');
  const manual = { at: entry + 2*m, priceAt: entry + 2*m, price: 110, fraction: .5, reason: 'manual' as const };
  const final = { at: entry + 3*m, priceAt: entry + 3*m, price: 98, fraction: 1, reason: 'stop-loss' as const };
  const handSale = instantCampaignInput(record, round, { at: final.at, closePrice: final.price,
    evidence: { version: INSTANT_MANUAL_EXECUTION, reason: final.reason, priceAt: final.priceAt },
    manual: { version: INSTANT_MANUAL_EXECUTION, entryPrice: 100, startedAt: manual.at, through: final.at, fills: [manual, final] },
  }, state)!;
  const handCampaign = buildInstantCampaignData('account', await freezeInstantCampaign(handSale, load, signal));
  expect(handCampaign.campaign.comparison?.monitorPlan).toEqual(monitor.plan);
  expect(handCampaign.campaign.comparison?.sellEvidence?.exitReason).toBe('手动止损触发');
  expect(handCampaign.tradeRecords.filter(row => row.exitPrice === 105)).toHaveLength(2);
  expect(handCampaign.tradeRecords.filter(row => row.exitPrice === 98)).toHaveLength(2);
  expect(handCampaign.tradeRecords.reduce((pnl, row) => pnl + row.pnl, 0)).toBeCloseTo(15.5);
  expect(handCampaign.campaign.final_realized_pnl).toBeCloseTo(15.5);
});

it.each([5, 15, 30, 60])('applies the new drawdown threshold exactly at minute %s, including an opening gap', async minute => {
  const base = makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 10, []);
  const bands = [0, 5, 15, 30, 60].map(start => start < minute ? 10 : 2);
  const plan = freezeQualityPlan({...base, rule: {...base.rule!, version: TIMED_STATIC_DRAWDOWN_VERSION, bandThresholds: bands}});
  const timed = {...monitor, plan};
  const prices: typeof load = async (_row, from, to, program) => Array.from({length:(to-from)/program.step}, (_, i) => {
    const openTime = from + i * program.step;
    const price = openTime >= entry + m ? 95 : 100;
    return {openTime, open:price, high:price, low:price, close:price, volume:1, takerBuyVolume:.5};
  });
  const result = await evaluateInstantMonitor(sample, timed, entry + (minute+1)*m, prices, signal);
  expect(result).toMatchObject({status:'closed', endTime:entry+minute*m, endPrice:95,
    exitSnapshot:{cause:{id:TIMED_STATIC_DRAWDOWN_VERSION, threshold:2}}});
});

it('ignores archived first-entry indicators even in a live-clock run, preserving the mirror and resuming the original paper fill',async()=>{
  const rule = {kind:'indicator' as const,enabled:true,indicator:{
    version:INDICATOR_ENTRY_VETO_VERSION,label:'旧首仓',metric:'CDA',snapshot,direction:'<=' as const,threshold:100,
  }};
  const plan=freezeQualityPlan({...template,firstEntryVetoes:[rule]});
  const original=structuredClone(plan);
  const settings={...monitor,plan};
  const calls:number[]=[];
  const prices:FishReconstructionLoader=async(source,from,end,p,abort)=>{
    calls.push(p.step);
    if (p.step!==m) throw Error('首仓不应请求额外指标');
    return load(source,from,end,p,abort);
  };
  const current=await evaluateInstantMonitor(sample,settings,entry+2*m,prices,signal,undefined,undefined,entry+2*m);
  expect(current).toMatchObject({status:'open',entryPrice:100,mirrorFill:{price:102,fraction:.5}});
  expect(calls.every(step=>step===m)).toBe(true);
  const oldKey=qualityResultKey(sample,plan,0,undefined,HISTORICAL_FIRST_ENTRY_V1);
  expect(current.key).not.toBe(oldKey);
  const prior={...current,key:oldKey};
  const continued=await evaluateInstantMonitor(sample,settings,entry+3*m,async(source,from,end,p,abort)=>{
    if(from<prior.endTime!) throw Error('已开仓只应接续，不重算首仓');
    return prices(source,from,end,p,abort);
  },signal,prior);
  expect(continued).toMatchObject({status:'closed',endPrice:95,entryPrice:100,mirrorFill:current.mirrorFill,key:current.key});
  expect(prior.key).toBe(oldKey);
  expect(plan).toEqual(original);
  await expect(evaluateInstantMonitor(sample,{...settings,plan:{...plan,firstEntryVetoes:[]}},entry+m,prices,signal))
    .rejects.toThrow('执行版本无法核验');
});
