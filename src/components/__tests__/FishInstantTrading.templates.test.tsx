import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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
});
