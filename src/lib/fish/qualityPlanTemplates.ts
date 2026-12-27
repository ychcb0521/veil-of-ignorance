import {EVENT_MIRROR_MODE,mirrorLabel} from './qualityMirror';
/**
 * 【用户要求】2026-11-02 持仓监测的组合算法可以存成模板：算法是一套套试出来的，试出好组合要能整套保存、以后一键新建。
 * 模板＝整套方案的完整快照（组合算法、半仓镜像、加仓细节、硬性终止、一票条件切换等全部参数），存在鱼质量总表里随账号同步。
 * 删除留墓碑（deleted），两台设备合并时按 updatedAt 取新，删掉的模板不会被另一台设备的旧副本带回来。
 */
import { routerTemplateSummary } from './qualityPlanRouter';
import type { FishQualityStudy, QualityGroup } from './quality';
import { activeHoldingVetoes } from './qualityVeto';
import { qualityExitAlgorithmLabel, qualityExitThresholdText } from './qualityStaticDrawdownSell';
import { freezeQualityPlan, planVersionChanges } from './qualityPlanVersions';
import { hasPreBoxAdditionShape, withLegacyEngine } from './qualityLegacyEngine';

export type QualityTemplateKind='filter'|'screen'|'monitor';

export interface QualityPlanTemplate {
  id: string; name: string; savedAt: number; updatedAt: number;
  /** 动态筛选模板额外冻结观察时长；旧模板未记录时保留当前时长。 */
  entryHours?:number;
  /** 删除后只留墓碑，不再保存方案正文。 */
  deleted?: true; plan?: QualityGroup;
  /** Retain the ordinal's bucket when writing a deletion tombstone. */
  numberingKind?: QualityTemplateKind;
  /** 此账号新版持仓监测的默认工作副本来源。 */
  newHoldingDefault?: true;
  /** 新存的持仓模板归新版。此标记不改变默认方案或实际执行版本。 */
  holdingEdition?: 'new';
  /** 旧模板在 2026-11-02 版本保护上线时按当时代码补记版本清单的时间。 */
  versionsBackfilledAt?: number;
  /** 【用户要求】2026-12-12 正式模板：模板库置顶并标「正式」；旧页面忽略此字段，按普通模板显示。 */
  formal?: true;
  /** 正式模板的复制来源（源模板编号、原名、复制时显示名、导出文件 SHA-256）。 */
  copiedFrom?: import('./qualityFormalTemplate').QualityTemplateCopySource;
}
export function qualityTemplateKind(template:QualityPlanTemplate): QualityTemplateKind|undefined {
  const plan=template.plan;
  return !plan ? template.numberingKind : plan.staticFilter ? 'filter'
    : template.entryHours!==undefined||plan.preEntryThreeStage||plan.preEntryConditions ? 'screen' : 'monitor';
}
export function isNewHoldingTemplate(template: QualityPlanTemplate, assigned?: ReadonlySet<string>): boolean {
  return qualityTemplateKind(template) === 'monitor' && (template.holdingEdition === 'new' ||
    template.newHoldingDefault === true || assigned?.has(template.id) === true ||
    (!!template.copiedFrom && assigned?.has(template.copiedFrom.id) === true));
}
const newTemplateId = () => `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const activeQualityPlanTemplates = (study: Pick<FishQualityStudy, 'planTemplates'>): (QualityPlanTemplate & { plan: QualityGroup })[] =>
  (study.planTemplates ?? []).filter((t): t is QualityPlanTemplate & { plan: QualityGroup } => !t.deleted && !!t.plan && !t.plan.initialization).sort((a, b) => b.savedAt - a.savedAt);

export function saveQualityPlanTemplate(study: FishQualityStudy, plan: QualityGroup, name: string, now = Date.now(),scope?:{entryHours:number}): FishQualityStudy {
  if(scope&&(!Number.isFinite(scope.entryHours)||scope.entryHours<0||scope.entryHours>8784))throw Error('筛选时长须为 0～8784 小时');
  if (plan.initialization) throw Error('该专用模板已停用。');
  const trimmed = name.trim();
  if (!trimmed) throw new Error('请填写模板名称');
  // 模板存的是这套方案实际冻结的版本；方案本身的版本已与代码不符时不能存（否则会把新版本当成旧版本存档）
  if (plan.frozenVersions && planVersionChanges(plan).length) throw new Error('这套方案冻结的算法版本与当前代码不同，不能存为模板；请保留原方案并核查版本差异，不要重新保存来覆盖原版本');
  // 没冻结过、又是 11-01 之前形态的方案（10-31 及更早的战役）：按旧引擎冻结，不能按当前代码记版本
  const frozen = plan.frozenVersions ? plan : !plan.engine && hasPreBoxAdditionShape(plan) ? withLegacyEngine(plan) : freezeQualityPlan(plan);
  const template: QualityPlanTemplate = { id: newTemplateId(), name: trimmed, savedAt: now, updatedAt: now, plan: structuredClone(frozen),...(scope?{entryHours:scope.entryHours}:{}) };
  if (qualityTemplateKind(template) === 'monitor') template.holdingEdition = 'new';
  return { ...study, planTemplates: [...(study.planTemplates ?? []), template] };
}
/** Restore into a new catalog entry; original frozen versions and current active entries remain intact. */
export function restoreQualityPlanTemplate(study:FishQualityStudy,archived:QualityPlanTemplate,now=Date.now()):FishQualityStudy{
  if(!archived.plan||archived.deleted)throw Error('归档不包含完整方案');
  const name=activeQualityPlanTemplates(study).some(t=>t.name===archived.name)?archived.name+'（恢复）':archived.name;
  const template:QualityPlanTemplate={id:newTemplateId(),name,savedAt:now,updatedAt:now,plan:structuredClone(archived.plan),
    ...(archived.entryHours!=null?{entryHours:archived.entryHours}:{}),
    ...(archived.versionsBackfilledAt!=null?{versionsBackfilledAt:archived.versionsBackfilledAt}:{})};
  if (qualityTemplateKind(template) === 'monitor') template.holdingEdition = 'new';
  return {...study,planTemplates:[...(study.planTemplates??[]),template]};
}
export function deleteQualityPlanTemplate(study: FishQualityStudy, id: string, now = Date.now()): FishQualityStudy {
  if (!study.planTemplates?.some(t => t.id === id && !t.deleted)) return study;
  return { ...study, planTemplates: study.planTemplates.map(t => t.id === id ? { id: t.id, name: t.name, savedAt: t.savedAt, updatedAt: now, numberingKind:qualityTemplateKind(t), deleted: true as const } : t) };
}
export function renameQualityPlanTemplate(study: FishQualityStudy, id: string, name: string, now = Date.now()): FishQualityStudy {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('请填写模板名称');
  if (!study.planTemplates?.some(t => t.id === id && !t.deleted)) return study;
  return { ...study, planTemplates: study.planTemplates.map(t => t.id === id ? { ...t, name: trimmed, updatedAt: now } : t) };
}
/**
 * 【用户要求】2026-11-03 从交易战役存模板：只存能原样复算的方案。
 * 战役没冻结版本清单＝算于 11-02 版本保护之前。11-01 之前形态的交给旧引擎（见 qualityLegacyEngine.ts）；
 * 其余（11-01～11-02 之间算的）当时用的算法版本没有记录，当前代码不能保证算出同样的结果，不存。
 */
export function campaignPlanForTemplate(plan: QualityGroup): QualityGroup {
  if (plan.frozenVersions || plan.engine) return plan;
  if (hasPreBoxAdditionShape(plan)) return withLegacyEngine(plan);
  throw new Error('这场战役算于 2026-11-02 版本保护之前，当时的算法版本没有记录，用现在的代码重跑不能保证得到同样的结果，所以不能存为模板');
}
export function sameQualityPlanTemplates(
  left: readonly QualityPlanTemplate[] | undefined,
  right: readonly QualityPlanTemplate[],
): boolean {
  if (left === right) return true;
  if (!left) return right.length === 0;
  return left.length === right.length && left.every((item, index) =>
    item === right[index] || JSON.stringify(item) === JSON.stringify(right[index]));
}

/** 两台设备合并：同一模板取 updatedAt 较新的一份（含删除墓碑）。 */
export function mergeQualityPlanTemplates(left?: readonly QualityPlanTemplate[], right?: readonly QualityPlanTemplate[]): QualityPlanTemplate[] | undefined {
  if (!left?.length && !right?.length) return left?.length === 0 || right?.length === 0 ? [] : undefined;
  const map = new Map<string, QualityPlanTemplate>();
  for (const t of [...(left ?? []), ...(right ?? [])]) { const old = map.get(t.id); if (!old || t.updatedAt >= old.updatedAt) map.set(t.id, t); }
  return [...map.values()];
}
/** 从模板新建方案：全部参数照搬，换新编号与名称。买后设置先于目录到达时不含目录时间戳。 */
export const qualityPlanFromTemplate = <T extends { id: string; name: string; plan: QualityGroup }>(template: T, id: string, label = template.name): QualityGroup => {
  if (template.plan.initialization) throw Error('该专用模板已停用。');
  // 【用户要求】2026-11-02 模板冻结的算法版本与当前代码不同时不新建，免得按另一版逻辑运行
  const changes = planVersionChanges(template.plan);
  if (changes.length) throw new Error(`模板「${template.name}」的算法版本与当前代码不同：${changes.map(c => `${c.part}「${c.name}」${c.from ?? '（无）'} → ${c.to ?? '（已不存在）'}`).join('；')}`);
  return { ...structuredClone(template.plan), id, label };
};

/** 模板列表里的一行摘要（各项参数仍以新建后的设置界面为准）。 */
export function qualityPlanTemplateSummary(plan: QualityGroup): string {
  const scope = plan.initialization ? '图灵杯专用 · ' : '';
  if (plan.staticFilter) return `${scope}买前过滤 ${plan.staticFilter.filters.filter(filter=>filter.enabled).length} 项 · 信号时点读数 ${plan.staticFilter.metrics.length} 项`;
  if(plan.preEntryThreeStage){const c=plan.preEntryThreeStage;return `${scope}三阶筛选 · 必要条件 ${c.required.filter(f=>f.enabled).length} 项 · 原生防守线 · 排除条件 ${c.additionVetoes.filter(v=>v.enabled).length+c.sellRules.filter(r=>r.enabled).length+c.hardVetoes.filter(v=>v.enabled).length} 项`;}
  if(plan.router)return routerTemplateSummary(plan.router);
  const sell = plan.combo && plan.rule ? `${qualityExitAlgorithmLabel(plan.rule,plan.combo.beforeLabel)} ${qualityExitThresholdText(plan.rule)} → 涨 ${plan.combo.switchPct}% 后 ${qualityExitAlgorithmLabel(plan.combo.after.rule,plan.combo.after.label)} ${qualityExitThresholdText(plan.combo.after.rule)}`
    : plan.rule ? `${qualityExitAlgorithmLabel(plan.rule,plan.snapshot.featureShort ?? plan.label)} ${qualityExitThresholdText(plan.rule)}` : '无普通卖出门槛';
  const mirror = plan.mirrorTakeProfit?.enabled && plan.mirrorTakeProfit.mode===EVENT_MIRROR_MODE ? mirrorLabel(plan.mirrorTakeProfit) : plan.mirrorTakeProfit?.enabled ? `镜像 ${plan.mirrorTakeProfit.gainPct}% 卖 ${plan.mirrorTakeProfit.sellPct}%` : '镜像关';
  const addition = plan.addition?.enabled ? `加仓最多 ${plan.addition.maxRounds ?? (plan.addition.repeat === false ? 1 : '多')} 次` : '加仓关';
  const stops = activeHoldingVetoes(plan.holdingVetoes).length;
  return [sell,...flowExitSummary(plan), mirror, addition, `硬性终止 ${stops} 条`].join(' · ');
}

const flowExitSummary=(plan:QualityGroup)=>[...(plan.flowExit?.cba?['CBA 转弱卖出']:[]),...(plan.flowExit?.ctba?['CTBA 转弱卖出']:[])];
/** 正式模板在模板库里的分组摘要（逐项对齐显示）；条件分支、筛选、过滤模板沿用一行摘要。 */
export function qualityPlanTemplateSummaryParts(plan: QualityGroup): {label: string; value: string}[] | undefined {
  if (plan.staticFilter || plan.preEntryThreeStage || plan.preEntryConditions || plan.router) return;
  const sell = plan.combo && plan.rule ? `${qualityExitAlgorithmLabel(plan.rule,plan.combo.beforeLabel)} ${qualityExitThresholdText(plan.rule)} → 涨 ${plan.combo.switchPct}% 后 ${qualityExitAlgorithmLabel(plan.combo.after.rule,plan.combo.after.label)} ${qualityExitThresholdText(plan.combo.after.rule)}`
    : plan.rule ? `${qualityExitAlgorithmLabel(plan.rule,plan.snapshot.featureShort ?? plan.label)} ${qualityExitThresholdText(plan.rule)}` : '无普通卖出门槛';
  const stages = plan.vetoStages?.length ?? 0;
  return [
    ...(plan.positionManagement ? [{label: '首仓', value: `名义 ${Number(plan.positionManagement.notional.toFixed(2))} USDT · ${plan.positionManagement.leverage} 倍`}] : []),
    {label: '卖出', value: [sell,...flowExitSummary(plan)].join(' · ')},
    {label: '镜像', value: plan.mirrorTakeProfit?.enabled && plan.mirrorTakeProfit.mode===EVENT_MIRROR_MODE ? mirrorLabel(plan.mirrorTakeProfit) : plan.mirrorTakeProfit?.enabled ? `涨 ${plan.mirrorTakeProfit.gainPct}% 卖 ${plan.mirrorTakeProfit.sellPct}%` : '关'},
    {label: '加仓', value: plan.addition?.enabled ? `最多 ${plan.addition.maxRounds ?? (plan.addition.repeat === false ? 1 : '多')} 次${stages ? ` · 一票条件切换 ${stages} 段` : ''}` : '关'},
    {label: '硬性终止', value: `${activeHoldingVetoes(plan.holdingVetoes).length} 条`},
  ];
}
