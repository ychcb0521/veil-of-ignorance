// 【用户要求】2026-11-02 持仓监测的组合算法存成模板：整套参数快照，随账号同步，删除不会被另一台设备带回
import { expect, it } from 'vitest';
import { activeQualityPlanTemplates, deleteQualityPlanTemplate, mergeQualityPlanTemplates, qualityPlanFromTemplate, qualityPlanTemplateSummary, renameQualityPlanTemplate, saveQualityPlanTemplate } from '../qualityPlanTemplates';
import { mergeRemoteQualityStudy } from '../qualityStore';
import { newQualityStudy, type QualityGroup } from '../quality';
const plan = { id: 'p1', label: '组合算法1', metric: 'state', snapshot: { featureId: 'state', featureShort: '状态', definitionKey: 'k', statistic: 'raw', interval: '5m', scale: 1, threshold: 0, direction: '<', average: 0, cbi2: 0, startAverage: 0, previousAverage: 0, cutoffMs: 0 },
  rule: { metric: 'state', direction: '<', threshold: .5 }, mirrorTakeProfit: { enabled: true, gainPct: 2.5, sellPct: 67 },
  addition: { enabled: true, source: 'structure', stricterPct: 10, quantityMode: 'calculator', maxRounds: 2, rounds: [{ source: 'structure', stricterPct: 10, minGainPct: 3 }, { source: 'structure', stricterPct: 10 }] },
  holdingVetoes: [{ id: 'v', label: '持仓过程静态最大回撤', kind: 'static-drawdown', direction: '>=', threshold: 5, enabled: true }],
  vetoStages: [{ afterAdditions: 2, conditions: [] }], vetoStageMode: 'overlay' } as unknown as QualityGroup;
it('saves a full snapshot, creates new plans with every parameter, and keeps the saved copy independent', () => {
  let s = saveQualityPlanTemplate(newQualityStudy(1), plan, '  好组合  ', 100);
  const [t] = activeQualityPlanTemplates(s);
  expect(t.holdingEdition).toBe('new');
  expect(t.newHoldingDefault).toBeUndefined();
  // 2026-11-02 起模板另带保存时冻结的版本清单
  const { frozenVersions, ...body } = t.plan;
  expect(t.name).toBe('好组合'); expect(body).toEqual(plan); expect(frozenVersions?.length).toBeGreaterThan(0); expect(t.plan).not.toBe(plan);
  const made = qualityPlanFromTemplate(t, 'p9');
  expect(made).toEqual({ ...plan, frozenVersions, id: 'p9', label: '好组合' });
  made.mirrorTakeProfit!.sellPct = 50; expect(activeQualityPlanTemplates(s)[0].plan.mirrorTakeProfit!.sellPct).toBe(67);
  expect(() => saveQualityPlanTemplate(s, plan, '  ')).toThrow('模板名称');
  s = saveQualityPlanTemplate(s, plan, '第二个', 200); expect(activeQualityPlanTemplates(s).map(x => x.name)).toEqual(['第二个', '好组合']);
  expect(qualityPlanTemplateSummary(plan)).toBe('状态 < 0.5 · 镜像 2.5% 卖 67% · 加仓最多 2 次 · 硬性终止 1 条');
});
it('keeps filter and screening templates outside the holding editions even when restoring',async()=>{
 const {restoreQualityPlanTemplate,qualityTemplateKind}=await import('../qualityPlanTemplates');
 const {createStaticFilterPlan}=await import('../qualityStaticFilterPlan');
 const {makeQualityBuyFilter}=await import('../qualityFilters');
 const study=newQualityStudy(1);
 const filter=createStaticFilterPlan([makeQualityBuyFilter('state:state','>',.42)],[]);
 const f=saveQualityPlanTemplate(study,filter,'过滤',10).planTemplates![0];
 const s=saveQualityPlanTemplate(study,plan,'筛选',10,{entryHours:0}).planTemplates![0];
 expect([qualityTemplateKind(f),qualityTemplateKind(s)]).toEqual(['filter','screen']);
 for (const t of [f,s]) {
   expect(t.holdingEdition).toBeUndefined();
   expect(restoreQualityPlanTemplate(study,t,100).planTemplates![0].holdingEdition).toBeUndefined();
 }
});

it('renames and deletes with tombstones that win a merge, so another device cannot bring a deleted template back', () => {
  const a = saveQualityPlanTemplate(newQualityStudy(1), plan, '模板', 100), id = a.planTemplates![0].id;
  const renamed = renameQualityPlanTemplate(a, id, '新名字', 150), deleted = deleteQualityPlanTemplate(a, id, 200);
  expect(activeQualityPlanTemplates(renamed)[0].name).toBe('新名字'); expect(activeQualityPlanTemplates(deleted)).toEqual([]);
  expect(deleted.planTemplates![0].plan).toBeUndefined();
  expect(activeQualityPlanTemplates({ planTemplates: mergeQualityPlanTemplates(deleted.planTemplates, renamed.planTemplates) })).toEqual([]);
  const other = saveQualityPlanTemplate(newQualityStudy(1), plan, '另一台设备', 300);
  expect(activeQualityPlanTemplates(mergeRemoteQualityStudy(renamed, other)).map(t => t.name).sort()).toEqual(['另一台设备', '新名字']);
  expect(activeQualityPlanTemplates(mergeRemoteQualityStudy(deleted, renamed))).toEqual([]);
});

it('restores archived versions into a new entry without overwriting current or re-freezing history',async()=>{
 const {restoreQualityPlanTemplate}=await import('../qualityPlanTemplates');
 const initial=saveQualityPlanTemplate(newQualityStudy(1),plan,'好组合',100),archived=structuredClone(initial.planTemplates![0]);
 delete archived.holdingEdition;
 archived.versionsBackfilledAt=10;
 archived.plan!.frozenVersions![0].version='historical-v0';
 const restored=restoreQualityPlanTemplate(initial,archived,300),t=restored.planTemplates!.at(-1)!;
 expect(t.holdingEdition).toBe('new');expect(t.versionsBackfilledAt).toBe(10);
 expect(archived.holdingEdition).toBeUndefined();
 expect(restored.planTemplates![0]).toEqual(initial.planTemplates![0]);expect(t.id).not.toBe(archived.id);expect(t.name).toBe('好组合（恢复）');expect(t.plan).toEqual(archived.plan);expect(t.plan).not.toBe(archived.plan);
});

it('excludes retired templates from the active catalog and cannot copy them back', () => {
  const archived = {...plan, initialization: 'turing-origin-v1' as const};
  const study = saveQualityPlanTemplate(newQualityStudy(1), plan, '常规');
  const old = {...study.planTemplates![0], id:'legacy', name:'历史副本', plan:archived};
  study.planTemplates!.push(old);
  expect(activeQualityPlanTemplates(study).map(t=>t.name)).toEqual(['常规']);
  expect(() => qualityPlanFromTemplate(old,'copy')).toThrow(/停用/);
  expect(() => saveQualityPlanTemplate(study,archived,'copy')).toThrow(/停用/);
  expect(study.planTemplates![1]).toEqual(old);
});
