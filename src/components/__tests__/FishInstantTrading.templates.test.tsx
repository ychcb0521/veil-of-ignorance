import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FishInstantTrading } from '@/components/FishInstantTrading';
import { QualityTemplateNamesContext } from '@/contexts/QualityTemplateNamesContext';
import { makeDbl5Sell } from '@/lib/fish/qualityDbl5Sell';
import { makeQualitySellPlan } from '@/lib/fish/qualitySellPlans';
import { withMetricSnapshotTime } from '@/lib/fish/qualityAdditionMetric';
import { crossFields } from '@/lib/fish/qualityDownCross';
import { DIRECTIONAL_TWO_ADX_DEF, SIGNED_ADX_DEF } from '@/lib/deepDig/features';
import { parseHoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { mirrorHardStopStage } from '@/lib/fish/qualityMirrorHardStopStages';
import { freezeQualityPlan, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { mergeQualityPlanTemplates, type QualityPlanTemplate } from '@/lib/fish/qualityPlanTemplates';
import { qualityTemplateNames } from '@/lib/fish/qualityTemplateNames';
import { newQualityStudy } from '@/lib/fish/quality';
import type { FishQualityState } from '@/hooks/useFishQuality';

function makeMonitorTemplate(id: string, name: string, savedAt: number): QualityPlanTemplate {
  const sell = makeDbl5Sell('sell-dbl5-guard', 0.7, []);
  const plan = freezeQualityPlan({
    id: `plan-${id}`,
    label: name,
    metric: sell.rule.metric,
    snapshot: sell.snapshot,
    rule: sell.rule,
  });
  return { id, name, savedAt, updatedAt: savedAt, plan };
}

describe('FishInstantTrading holding template selector', () => {
  it('烹小鲜直接呈现主卖出算法，改终点后重开保留下穿和未启用的回撤', async () => {
    const metric = 'avg_DIRECTIONAL_TWO_ADX_2';
    const choice = DIRECTIONAL_TWO_ADX_DEF.id + ':' + metric;
    const seller = makeQualitySellPlan(choice, '<', 5, [DIRECTIONAL_TWO_ADX_DEF]);
    Object.assign(seller.rule!, crossFields({mode:'point'}, 5));
    const plan = freezeQualityPlan({
      ...withMetricSnapshotTime(seller, {interval:'5m', adxBars:'28', smoothBars:'1', window:'24'}),
      holdingVetoes: parseHoldingVetoDraft([{choice:'static-drawdown', direction:'>=', threshold:'10', enabled:false}]),
    });
    const template = {id:'two-adx', name:'监测_20261221_A', savedAt:1, updatedAt:1, plan};
    const source = JSON.stringify(template);
    const save = vi.fn().mockResolvedValue(undefined);
    const click = (name:string) => fireEvent.click(screen.getByRole('button',{name}));
    const open = (applied?: typeof plan) => {
      const state = {
        study:{...newQualityStudy(),planTemplates:[template]}, instantPreferenceStatus:'ready',
        instantMonitor:{save,settings:applied && {templateId:template.id,name:template.name,plan:applied}},
      } as unknown as FishQualityState;
      const view = render(<FishInstantTrading state={state}>{null}</FishInstantTrading>);
      click('消化吸收条件设置');
      click('烹小鲜');
      if (!applied) fireEvent.change(screen.getByLabelText('持仓监测模板'), {target:{value:template.id}});
      return view;
    };
    const field = (label:string) => screen.getByLabelText('卖出算法 1 '+label);
    const first = open();
    expect(field('指标')).toBeVisible();
    expect(field('指标')).toHaveValue(choice);
    expect(field('方向')).toHaveDisplayValue('单点下穿');
    expect(field('终点')).toHaveValue(5);
    expect(field('触发次数')).toHaveValue(1);
    expect(field('周期参数')).toHaveTextContent('5m · 28 根 · 平滑 1 · 均值 24h');
    fireEvent.click(screen.getByRole('button',{name:/展开未启用条件/}));
    expect(screen.getByLabelText('通用 启用持仓否决 1')).not.toBeChecked();
    expect(screen.getByLabelText('通用 持仓否决 1 阈值')).toHaveValue(10);
    fireEvent.change(field('终点'), {target:{value:'6'}});
    click('加仓');click('安检通道');
    expect(screen.queryByRole('region',{name:'主卖出条件'})).toBeNull();
    click('亏损全平');
    expect(field('终点')).toHaveValue(6);
    click('保存设置');
    await waitFor(()=>expect(save).toHaveBeenCalledOnce());
    const copy = JSON.parse(JSON.stringify(save.mock.calls[0][0].plan)) as typeof plan;
    expect(copy.rule).toEqual({...plan.rule,threshold:6});
    expect(copy.snapshot.definitionKey).toBe(plan.snapshot.definitionKey);
    expect(copy.holdingVetoes).toEqual(plan.holdingVetoes);
    expect(copy.addition?.enabled).toBeFalsy();
    expect(planVersionChanges(copy)).toEqual([]);
    expect(JSON.stringify(template)).toBe(source);
    first.unmount();
    open(copy);
    expect(field('终点')).toHaveValue(6);
    expect(field('方向')).toHaveDisplayValue('单点下穿');
  }, 30000);

  it('烹小鲜消防通道逐条设置指标触发次数，保存工作副本后重开保留，旧模板不变', async () => {
    const template = makeMonitorTemplate('cook', '独立次数', 3);
    const adx = 'adx-signed-return-v1:ADX_SIGNED_RETURN';
    const plan = freezeQualityPlan({...template.plan, holdingVetoes:parseHoldingVetoDraft([
      {choice:adx, direction:'<', threshold:'10', enabled:true},
      {choice:'static-drawdown', direction:'>=', threshold:'5', enabled:true},
      {choice:adx, direction:'<', threshold:'10', enabled:true, mirrorStage:mirrorHardStopStage('before')},
      {choice:adx, direction:'<', threshold:'10', enabled:true, mirrorStage:mirrorHardStopStage('after')},
    ],[SIGNED_ADX_DEF])});
    const source = JSON.stringify(plan);
    const save = vi.fn().mockResolvedValue(undefined);
    const open = (applied: typeof plan) => {
      const state = {
        study:newQualityStudy(), instantPreferenceStatus:'ready',
        instantMonitor:{save,settings:{templateId:template.id,name:template.name,plan:applied}},
      } as unknown as FishQualityState;
      const view = render(<FishInstantTrading state={state}>{null}</FishInstantTrading>);
      click('消化吸收条件设置');
      click('烹小鲜');
      return view;
    };
    const click = (name:string) => fireEvent.click(screen.getByRole('button',{name}));
    const field = (stage:string) => screen.getByLabelText(stage+' 持仓否决 1 触发次数');
    const first = open(plan);
    expect(screen.getByLabelText('通用 持仓否决 1 阈值')).toHaveValue(10);
    expect(field('通用')).toBeVisible();
    expect(screen.queryByLabelText('镜像前 持仓否决 1 指标')).toBeNull();
    expect(screen.queryByLabelText('镜像后 未加仓 持仓否决 1 指标')).toBeNull();
    expect(screen.queryByLabelText('通用 持仓否决 3 指标')).toBeNull();
    expect(field('通用')).toHaveValue(1);
    expect(screen.queryByLabelText('通用 持仓否决 2 触发次数')).toBeNull();
    fireEvent.change(field('通用'),{target:{value:'2'}});
    click('镜像前');
    expect(field('镜像前')).toBeVisible();
    expect(field('镜像前')).toHaveValue(1);
    fireEvent.change(field('镜像前'),{target:{value:'3'}});
    click('镜像后未加仓前');
    expect(field('镜像后 未加仓')).toBeVisible();
    expect(field('镜像后 未加仓')).toHaveValue(1);
    click('保存设置');
    await waitFor(()=>expect(save).toHaveBeenCalledOnce());
    const copy = JSON.parse(JSON.stringify(save.mock.calls[0][0].plan)) as typeof plan;
    expect(copy.holdingVetoes?.map(v=>v.triggerCount?.n)).toEqual([2,undefined,3,undefined]);
    expect(planVersionChanges(copy)).toEqual([]);
    expect(JSON.stringify(plan)).toBe(source);
    first.unmount();
    open(copy);
    expect(field('通用')).toHaveValue(2);
    click('镜像前');
    expect(field('镜像前')).toHaveValue(3);
  }, 30000);

  it('merges state.templateCatalog when state.study.planTemplates holds an older non-empty snapshot', () => {
    const oldTpl = makeMonitorTemplate('tpl-1123-p', '监测_20261123_P', Date.UTC(2026, 10, 23, 10, 0));
    const newTplB = makeMonitorTemplate('tpl-1208-b', '监测_20261208_B', Date.UTC(2026, 11, 8, 15, 30));
    const newTplC = makeMonitorTemplate('tpl-1208-c', '监测_20261208_C', Date.UTC(2026, 11, 8, 16, 15));

    const study = {
      ...newQualityStudy(),
      // 旧研究快照：非空，但只包含 11-23 的老模板
      planTemplates: [oldTpl],
    };
    const templateCatalog = [oldTpl, newTplB, newTplC];

    const state = {
      study,
      templateCatalog,
      ready: false,
      running: false,
      filterRunning: false,
      instantPreferenceStatus: 'ready',
      instantMonitor: {
        settings: undefined,
        save: vi.fn().mockResolvedValue(undefined),
      },
      instantPosition: {
        settings: { leverage: 5, marginUsdt: 100, riskUsdt: 10 },
        save: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as FishQualityState;

    const merged = mergeQualityPlanTemplates(study.planTemplates, templateCatalog);
    const resolver = qualityTemplateNames({ planTemplates: merged });

    render(
      <QualityTemplateNamesContext.Provider value={{ owner: 'test-owner', resolver }}>
        <FishInstantTrading state={state}>{null}</FishInstantTrading>
      </QualityTemplateNamesContext.Provider>,
    );

    // 先点「消化吸收条件设置」，再点「烹小鲜」
    fireEvent.click(screen.getByRole('button', { name: '消化吸收条件设置' }));
    fireEvent.click(screen.getByRole('button', { name: /烹小鲜/ }));

    expect(screen.getByText('消化吸收 · 烹小鲜')).toBeVisible();
    const select = screen.getByLabelText('持仓监测模板') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map(o => o.value);
    expect(optionValues).toContain('tpl-1123-p');
    expect(optionValues).toContain('tpl-1208-b');
    expect(optionValues).toContain('tpl-1208-c');

    // 可以正常选中 12-08 的 B 与 C 模板
    fireEvent.change(select, { target: { value: 'tpl-1208-c' } });
    expect(select.value).toBe('tpl-1208-c');
  });

  it('copies a monitor from either edition including the active ID without applying it or changing its frozen source', async () => {
    const old = makeMonitorTemplate('old', '原库', 1);
    const latest = {...makeMonitorTemplate('active', '新版原件', 2), holdingEdition:'new' as const};
    const removed = {...makeMonitorTemplate('gone','已删除',1),deleted:true};
    const screenOnly = {...makeMonitorTemplate('filter','筛选',1),entryHours:4};
    const source = JSON.stringify(latest);
    const saveHoldingTemplate = vi.fn().mockResolvedValue({...latest,id:'copy'});
    const save = vi.fn().mockResolvedValue(undefined);
    const state = {
      study: {...newQualityStudy(),planTemplates:[old,screenOnly,removed]},
      saveHoldingTemplate, monitorSettings:{study:{...newQualityStudy(),planTemplates:[latest]}},
      instantPreferenceStatus:'ready',instantMonitor:{save,settings:{
        templateId:latest.id, name:'当前快照', plan:{...latest.plan,label:'已应用副本'}
      }},
    } as unknown as FishQualityState;
    render(<FishInstantTrading state={state}>{null}</FishInstantTrading>);
    fireEvent.click(screen.getByRole('button',{name:'消化吸收条件设置'}));
    fireEvent.click(screen.getByRole('button',{name:'烹小鲜'}));
    fireEvent.click(screen.getByText('持仓模板库'));
    expect(screen.getAllByTestId('plan-template-item')).toHaveLength(2);
    expect(screen.getByLabelText('导出模板 原库')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'复制模板 新版原件 到烹小鲜'}));
    expect(save).not.toHaveBeenCalled();
    const phase = (name:string) => fireEvent.click(screen.getByRole('button',{name}));
    expect(screen.getByLabelText('通用撤出预案')).toBeVisible();
    const modules=screen.getAllByRole('region',{name:/^(基础设置|仓位管理|消防通道)$/});
    expect(modules.map(m=>m.querySelector('h3')?.textContent)).toEqual(['基础设置','仓位管理','消防通道']);
    expect(modules[0]).toContainElement(screen.getByLabelText('持仓监测模板'));
    expect(modules[0]).toContainElement(screen.getByText('开仓间隔'));
    expect(modules[2]).toContainElement(screen.getByRole('group',{name:'消防操作'}));
    expect(screen.queryByText('管理卖出方案')).not.toBeInTheDocument();
    expect(screen.queryByTestId('quality-sell-plans-editor')).not.toBeInTheDocument();
    expect(screen.getByLabelText('镜像之前撤出预案')).not.toBeVisible();
    expect(screen.getByRole('button',{name:'全程通用'})).toHaveAttribute('aria-pressed','true');
    expect(screen.queryByLabelText('通用预案轮次')).toBeNull();
    phase('镜像前');
    expect(screen.getByLabelText('镜像之前撤出预案')).toBeVisible();
    phase('镜像后未加仓前');
    expect(screen.getByLabelText('镜像之后撤出预案')).toBeVisible();
    expect(screen.getByLabelText('通用撤出预案')).not.toBeVisible();
    phase('加仓');phase('安检通道');
    expect(screen.getByTestId('addition-vetoes')).toBeVisible();
    expect(screen.getByTestId('addition-timing')).not.toBeVisible();
    phase('加仓触发');
    expect(screen.getByTestId('addition-timing')).toBeVisible();
    expect(screen.getByTestId('addition-vetoes')).not.toBeVisible();
    phase('亏损全平');
    phase('另存为模板');
    phase('保存模板');
    await waitFor(()=>expect(saveHoldingTemplate).toHaveBeenCalledOnce());
    expect(JSON.stringify(saveHoldingTemplate.mock.calls[0][0])).toBe(JSON.stringify(latest.plan));
    expect(save).not.toHaveBeenCalled();
    phase('保存设置');
    await waitFor(()=>expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].plan).toEqual(latest.plan);
    expect(save.mock.calls[0][0].plan).not.toBe(latest.plan);
    expect(JSON.stringify(latest)).toBe(source);
  }, 30000);
});
