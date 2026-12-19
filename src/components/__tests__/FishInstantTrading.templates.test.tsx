import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FishInstantTrading } from '@/components/FishInstantTrading';
import { QualityTemplateNamesContext } from '@/contexts/QualityTemplateNamesContext';
import { makeDbl5Sell } from '@/lib/fish/qualityDbl5Sell';
import { freezeQualityPlan } from '@/lib/fish/qualityPlanVersions';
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
    phase('安检通道');
    expect(screen.getByTestId('addition-vetoes')).toBeVisible();
    expect(screen.getByTestId('addition-timing')).not.toBeVisible();
    phase('位置');
    expect(screen.getByTestId('addition-timing')).toBeVisible();
    expect(screen.getByTestId('addition-vetoes')).not.toBeVisible();
    phase('消防通道');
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
