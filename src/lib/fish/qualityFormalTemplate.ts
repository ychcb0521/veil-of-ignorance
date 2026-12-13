/**
 * 【用户要求】2026-12-12「把持仓监测设置那里的最新模板复制一份，做成一份正式的模板」。
 * 拍板方案 A：在账号模板目录里另存一份，不做代码内置。
 *
 * - 方案正文逐字深拷贝：frozenVersions、参数指纹、公式全文一律不动；不重新冻结、不升级。
 * - 原模板不改、不重存（目录里只追加一条新记录）。
 * - formal / copiedFrom 是可选的新字段：旧版页面不认识就当普通模板显示，合并、改名时原样带着。
 * - 模板库按保存日给每条模板自动编号（监测_日期_A/B…）。正式名若也写成这种格式，必须恰好等于这份副本自己的编号，
 *   否则会和别的模板（现有的或以后当天新存的）显示名撞车——这时拒绝复制，由用户决定怎么命名，不自动改名。
 */
import type {FishQualityStudy} from './quality';
import {serializeAccountBlob} from '@/lib/accountBlobCodec';
import {activeQualityPlanTemplates, qualityTemplateKind, type QualityPlanTemplate} from './qualityPlanTemplates';
import {exactTemplateValue, qualityTemplateNames} from './qualityTemplateNames';

export interface QualityTemplateCopySource {
  id: string; name: string;
  /** 源模板复制时在模板库里的显示名（监测_日期_X）。 */
  displayName?: string;
  /** 源模板「导出」文件（serializeAccountBlob）的 SHA-256，与本机副本比对用。 */
  fileSha256?: string;
}
export const isFormalQualityTemplate = (template: Pick<QualityPlanTemplate, 'formal'>) => template.formal === true;

/** 正式模板排在最前，其余保持原顺序（新存的在前）。 */
export function formalFirst<T extends Pick<QualityPlanTemplate, 'formal'>>(templates: readonly T[]): T[] {
  return [...templates.filter(isFormalQualityTemplate), ...templates.filter(t => !isFormalQualityTemplate(t))];
}

const AUTO_NAME = /^(过滤|筛选|监测)_\d{8}_[A-Z]+$/;
const newId = () => `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function copyQualityPlanTemplateAsFormal(study: FishQualityStudy, sourceId: string, name: string,
  now = Date.now(), sourceFileSha256?: string, id = newId()): {study: FishQualityStudy; template: QualityPlanTemplate & {plan: NonNullable<QualityPlanTemplate['plan']>}} {
  const trimmed = name.trim();
  if (!trimmed) throw Error('请填写正式模板名称');
  const active = activeQualityPlanTemplates(study);
  const source = active.find(t => t.id === sourceId);
  if (!source) throw Error('找不到要复制的模板，请刷新模板库后重试');
  const before = qualityTemplateNames(study).names;
  const template: QualityPlanTemplate & {plan: NonNullable<QualityPlanTemplate['plan']>} = {
    id, name: trimmed, savedAt: now, updatedAt: now, plan: structuredClone(source.plan),
    ...(source.entryHours !== undefined ? {entryHours: source.entryHours} : {}),
    formal: true,
    ...(qualityTemplateKind(source) === 'monitor' ? {holdingEdition:'new' as const} : {}),
    ...(source.versionsBackfilledAt != null ? {versionsBackfilledAt:source.versionsBackfilledAt} : {}),
    copiedFrom: {id: source.id, name: source.name, ...(before.get(source.id)?.name ? {displayName: before.get(source.id)!.name} : {}),
      ...(sourceFileSha256 ? {fileSha256: sourceFileSha256} : {})},
  };
  // 防御：正文必须与源模板逐字一致（含冻结版本清单与公式全文）
  if (exactTemplateValue(template.plan) !== exactTemplateValue(source.plan)) throw Error('复制后的方案正文与源模板不一致，已取消');
  const next: FishQualityStudy = {...study, planTemplates: [...(study.planTemplates ?? []), template]};
  const own = qualityTemplateNames(next).names.get(id)?.name;
  for (const other of active) {
    const shown = before.get(other.id)?.name;
    if (other.name === trimmed || shown === trimmed)
      throw Error(`名称「${trimmed}」与模板库里已有的模板（${shown ?? other.name}${shown && shown !== other.name ? `，原名 ${other.name}` : ''}）重复，未复制。请换一个名称后再试。`);
  }
  if (AUTO_NAME.test(trimmed) && trimmed !== own)
    throw Error(`名称「${trimmed}」是模板库自动编号的格式，但这份副本按保存日的自动编号是「${own ?? '（无）'}」，两者不一致会和其他模板的显示名混淆，未复制。请回报后再决定名称。`);
  return {study: next, template};
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
/** 与「导出」下载的文件逐字节相同的内容的 SHA-256。 */
export async function qualityTemplateFileSha256(template: QualityPlanTemplate): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeAccountBlob(template))));
}
/** 方案正文（含冻结版本清单、公式全文，不含模板编号与名称）的 SHA-256：正式模板与源模板应相同。 */
export async function qualityTemplatePlanSha256(template: QualityPlanTemplate): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(exactTemplateValue(template.plan ?? null))));
}
