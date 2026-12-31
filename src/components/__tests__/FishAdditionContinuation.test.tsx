import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { newQualityStudy, type QualityGroup } from '@/lib/fish/quality';
import { ADDITION_CONTINUATION_V2, defaultAdditionContinuation } from '@/lib/fish/qualityAdditionContinuation';
import { mergedRacePlan, QUALITY_ROUTER_RACE_VERSION } from '@/lib/fish/qualityPlanRouter';
import { freezeQualityPlan, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '@/lib/fish/qualityStaticDrawdownSell';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { FishInstantTrading } from '../FishInstantTrading';
import { additionDraft, parseAdditionDraft } from '../FishQualityAdditionEditor';
import NewHoldingSettings from '../NewHoldingSettings';

afterEach(cleanup);
const names = {
  bars: '长趋势加仓回看根数', slope: '加仓最低对数斜率', rr: '加仓最低延续收益风险比', fee: '加仓预估单侧费率（bp）',
  enableSlope: '启用加仓对数斜率', enableRR: '启用加仓延续收益风险比',
  split: '启用首轮独立延续收益风险比', first: '首轮最低延续收益风险比',
};
const field = (name: keyof typeof names) => screen.getByLabelText(names[name]);
const set = (name: keyof typeof names, value: string) => fireEvent.change(field(name), { target: {value} });
const open = () => fireEvent.click(screen.getByText('安检通道', { selector: 'button' }));
const save = () => fireEvent.click(screen.getByRole('button', {name: /保存新版草稿到/}));
function plan(long = true) {
  return freezeQualityPlan({
    ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE, '>=', 3, [], undefined, '长趋势'),
    mirrorTakeProfit: { enabled: true, gainPct: 2, sellPct: 30 },
    addition: {
      enabled: true, source: 'detector', stricterPct: 10, quantityMode: 'calculator', maxRounds: 2,
      ...(long ? {continuation: defaultAdditionContinuation()} : {}),
    },
  });
}

it('stores one sizing check for every round without reconstructing untouched timing, then restores independent switches', () => {
  const p = plan(), before = JSON.stringify(p), saveDraft = vi.fn<(plans: QualityGroup[])=>void>();
  const view = render(<NewHoldingSettings plans={[p]} saveDraft={saveDraft}/>);
  expect(screen.queryByTestId('addition-continuation')).toBeNull();
  open();
  expect(field('bars')).toHaveValue(36);
  expect(screen.getByTestId('addition-continuation')).toHaveTextContent('180 分钟');
  expect(field('slope')).toHaveValue(0);
  expect(field('rr')).toHaveValue(0.25);
  expect(field('fee')).toHaveValue(5);
  set('bars','24');
  set('slope','-0.0123456789');
  set('rr','0.35');
  set('fee','4.5');
  expect(field('slope').style.width).toContain('13ch');
  fireEvent.click(within(screen.getByRole('tablist', {name:'选择加仓轮次'})).getByText('第 2 次'));
  expect(screen.getByTestId('addition-continuation')).toHaveTextContent('120 分钟');
  fireEvent.click(field('enableRR'));
  expect(field('fee')).toBeDisabled();
  expect(field('slope')).toBeEnabled();
  fireEvent.click(field('enableSlope'));
  expect(field('bars')).toBeDisabled();
  save();
  expect(saveDraft,screen.queryAllByRole('alert').map(x=>x.textContent).join(',')).toHaveBeenCalledOnce();
  const saved = saveDraft.mock.calls[0][0][0];
  expect(saved.addition).toEqual({...p.addition, continuation:{
    ...defaultAdditionContinuation(), bars:24, minSlope:-0.0123456789, minRR:0.35, feeBps:4.5,
    slopeEnabled:false, rewardRiskEnabled:false,
  }});
  expect(saved.mirrorTakeProfit).toEqual(p.mirrorTakeProfit);
  expect(JSON.stringify(p)).toEqual(before);
  view.unmount();
  render(<NewHoldingSettings plans={[saved]} saveDraft={saveDraft}/>);
  open();
  expect(field('enableRR')).not.toBeChecked();
  expect(field('enableSlope')).not.toBeChecked();
  fireEvent.click(field('enableRR'));
  expect(field('rr')).toHaveValue(0.35);
  expect(field('fee')).toHaveValue(4.5);
  expect(field('slope')).toHaveValue(-0.0123456789);
  expect(field('slope')).toBeDisabled();
  fireEvent.click(screen.getByText('删除第 1 次加仓'));
  expect(field('rr')).toHaveValue(0.35);
  save();
  expect(saveDraft.mock.calls[1][0][0].addition).toMatchObject({
    maxRounds:1, continuation:{slopeEnabled:false, rewardRiskEnabled:true, minRR:0.35},
  });
}, 30000);

it('enables, edits, restores and explicitly clears a separate first-round threshold without altering the source', () => {
  const p = plan(), before = JSON.stringify(p), saveDraft = vi.fn<(plans: QualityGroup[])=>void>();
  const view = render(<NewHoldingSettings plans={[p]} saveDraft={saveDraft}/>);
  open();
  expect(field('split')).not.toBeChecked();
  expect(screen.queryByLabelText(names.first)).toBeNull();
  fireEvent.click(field('split'));
  expect(field('first')).toHaveValue(1.25);
  expect(field('rr')).toHaveValue(.25);
  expect(screen.getByTestId('addition-continuation')).toHaveTextContent('第 2 轮起');
  set('first','');
  save();
  expect(saveDraft).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('首轮');
  set('first','1.23456789');
  set('rr','0.3');
  fireEvent.click(field('enableRR'));
  expect(field('first')).toBeDisabled();
  expect(field('split')).toBeDisabled();
  fireEvent.click(field('enableRR'));
  fireEvent.click(within(screen.getByRole('tablist',{name:'选择加仓轮次'})).getByText('第 2 次'));
  expect(field('first')).toHaveValue(1.23456789);
  save();
  expect(saveDraft).toHaveBeenCalledOnce();
  const saved = saveDraft.mock.calls[0][0][0], savedBefore = JSON.stringify(saved);
  expect(saved.addition).toEqual({...p.addition,continuation:{
    ...defaultAdditionContinuation(), version:ADDITION_CONTINUATION_V2, firstRoundMinRR:1.23456789, minRR:.3,
  }});
  view.unmount();
  render(<NewHoldingSettings plans={[saved]} saveDraft={saveDraft}/>);
  open();
  expect(field('split')).toBeChecked();
  expect(field('first')).toHaveValue(1.23456789);
  expect(field('rr')).toHaveValue(.3);
  fireEvent.click(field('split'));
  save();
  const reverted = saveDraft.mock.calls[1][0][0];
  expect(reverted.addition).toEqual({...p.addition,continuation:{...defaultAdditionContinuation(),minRR:.3}});
  expect(reverted.addition?.continuation).not.toHaveProperty('firstRoundMinRR');
  expect(JSON.stringify(saved)).toEqual(savedBefore);
  expect(JSON.stringify(p)).toEqual(before);
}, 30000);

it('leaves older plans unconfigured on load and after cancelling an opt-in', () => {
  const p = plan(false), saveDraft = vi.fn<(plans: QualityGroup[])=>void>();
  expect(parseAdditionDraft(additionDraft(p.addition),[])).not.toHaveProperty('continuation');
  render(<NewHoldingSettings plans={[p]} saveDraft={saveDraft}/>);
  open();
  expect(field('enableRR')).not.toBeChecked();
  expect(field('enableSlope')).not.toBeChecked();
  fireEvent.click(field('enableSlope'));
  expect(field('enableRR')).not.toBeChecked();
  fireEvent.click(field('enableSlope'));
  save();
  expect(saveDraft.mock.calls[0][0][0].addition).toEqual(p.addition);
  expect(saveDraft.mock.calls[0][0][0].addition).not.toHaveProperty('continuation');
}, 30000);

it('does not silently convert a legacy fixed-quantity plan to calculator sizing', () => {
  const p = plan(false), saveDraft = vi.fn();
  const fixed = freezeQualityPlan({...p, addition: {
    enabled: true, source: 'detector', stricterPct: 10, quantityMode: 'fixed', quantity: 5,
  }});
  const before = JSON.stringify(fixed);
  render(<NewHoldingSettings plans={[fixed]} saveDraft={saveDraft}/>);
  open();
  fireEvent.click(field('enableRR'));
  save();
  expect(saveDraft).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('仅适用于计算器定量');
  expect(JSON.stringify(fixed)).toEqual(before);
}, 30000);

it('rejects incomplete, nonintegral or out-of-range values before saving', () => {
  const draft = additionDraft(plan().addition);
  for (const change of [{bars:''}, {bars:'0'}, {bars:'2.5'}, {bars:'281'}, {minSlope:''}, {minRR:'-1'}, {feeBps:'10000'}]) {
    expect(()=>parseAdditionDraft({...draft,continuation:{...draft.continuation!, ...change}},[])).toThrow();
  }
});

it('applies a sizing edit to both branches while keeping separate round triggers', () => {
  const p = plan(), saveDraft = vi.fn<(plans: QualityGroup[])=>void>();
  const branch = (stricterPct: number) => freezeQualityPlan({
    ...p, addition: parseAdditionDraft(additionDraft({...p.addition!, stricterPct}), []),
  });
  const structure = branch(10), attack = branch(15);
  const routed = freezeQualityPlan({...p, router: {
    version: QUALITY_ROUTER_RACE_VERSION, afterAdditions: 0, threshold: 0.7, structure, attack,
  }});
  const before = JSON.stringify(routed);
  render(<NewHoldingSettings plans={[routed]} saveDraft={saveDraft}/>);
  open();
  fireEvent.click(screen.getByRole('tab', {name: '进攻分支'}));
  const panel = within(screen.getByTestId('router-branch-attack'));
  fireEvent.change(panel.getByLabelText(names.rr), {target: {value:'0.4'}});
  fireEvent.click(panel.getByLabelText(names.split));
  fireEvent.change(panel.getByLabelText(names.first), {target: {value:'1.4'}});
  fireEvent.click(screen.getByText('保存新版草稿', { selector: 'button' }));
  expect(saveDraft,screen.queryAllByRole('alert').map(x=>x.textContent).join(',')).toHaveBeenCalledOnce();
  const router = saveDraft.mock.calls[0][0][0].router!;
  expect(router.attack.addition?.continuation?.minRR).toBe(0.4);
  expect(router.structure.addition?.continuation).toEqual(router.attack.addition?.continuation);
  const merged = mergedRacePlan(router).addition!;
  expect(merged.continuation).toMatchObject({version:ADDITION_CONTINUATION_V2, minRR:.4, firstRoundMinRR:1.4});
  expect(merged.rounds).toEqual(structure.addition?.rounds);
  expect(merged.alternativeRounds).toEqual(attack.addition?.rounds);
  expect(merged.rounds).not.toEqual(merged.alternativeRounds);
  expect(JSON.stringify(routed)).toEqual(before);
}, 30000);

it.each([false,true])('edits a selected instant post-buy copy, preserving the template and freezing the adjusted rules (split %s)', async split => {
  const original = plan();
  const source = split ? freezeQualityPlan({...original,addition:{...original.addition!,continuation:{
    ...defaultAdditionContinuation(),version:ADDITION_CONTINUATION_V2,firstRoundMinRR:1.25,
  }}}) : original;
  const template = {id:'long',name:'长趋势',plan:source,savedAt:1,updatedAt:1};
  const before = JSON.stringify(template), saveChoice = vi.fn().mockResolvedValue(undefined);
  const state = {
    study: {...newQualityStudy(),planTemplates:[template]}, ready:false,running:false,filterRunning:false,
    instantPreferenceStatus:'ready', instantMonitor:{save:saveChoice},
    instantPosition:{settings:{version:1,availableUsdt:800,marginPct:5,leverage:20},save:vi.fn()},
  } as unknown as FishQualityState;
  render(<FishInstantTrading state={state}>{null}</FishInstantTrading>);
  fireEvent.click(screen.getByRole('button',{name:'消化吸收条件设置'}));
  fireEvent.click(screen.getByRole('button',{name:/烹小鲜/}));
  fireEvent.change(screen.getByLabelText('持仓监测模板'),{target:{value:template.id}});
  expect(screen.getByRole('button',{name:'亏损全平'})).toHaveAttribute('aria-pressed','true');
  expect(saveChoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'加仓'}));
  expect(field('rr')).toHaveValue(0.25);
  if (split) {
    expect(field('first')).toHaveValue(1.25);
    set('first','1.5');
  }
  set('rr','0.42');
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(saveChoice).toHaveBeenCalledOnce());
  const choice = saveChoice.mock.calls[0][0];
  expect(choice.id).toBe(template.id);
  expect(choice.plan.addition).toEqual({...template.plan.addition,continuation:{
    ...defaultAdditionContinuation(),minRR:0.42,...(split ? {version:ADDITION_CONTINUATION_V2,firstRoundMinRR:1.5} : {}),
  }});
  expect(planVersionChanges(choice.plan)).toEqual([]);
  expect(choice.plan.frozenVersions).not.toEqual(template.plan.frozenVersions);
  expect(JSON.stringify(template)).toEqual(before);
}, 30000);
