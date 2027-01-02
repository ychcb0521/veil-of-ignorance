import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { hasQualityExit, type QualityGroup } from './quality';
import type { QualityPlanTemplate } from './qualityPlanTemplates';
import { planVersionChanges } from './qualityPlanVersions';

export const FISH_INSTANT_MONITOR_KEY = 'fish-instant-monitor-settings.v1';
// Older pages poll v1 while running. A new calculator must not replace their selection.
export const FISH_INSTANT_MONITOR_V2_KEY = 'fish-instant-monitor-settings.v2';
export const FISH_INSTANT_MONITOR_V3_KEY = 'fish-instant-monitor-settings.v3';
export const FISH_INSTANT_MONITOR_V4_KEY = 'fish-instant-monitor-settings.v4';
export const FISH_INSTANT_MONITOR_V5_KEY = 'fish-instant-monitor-settings.v5';
export const FISH_INSTANT_MONITOR_V6_KEY = 'fish-instant-monitor-settings.v6';
export const FISH_INSTANT_MONITOR_V7_KEY = 'fish-instant-monitor-settings.v7';
export const FISH_INSTANT_MONITOR_V11_KEY = 'fish-instant-monitor-settings.v11';
export const FISH_INSTANT_MONITOR_V10_KEY = 'fish-instant-monitor-settings.v10';
export const FISH_INSTANT_MONITOR_V9_KEY = 'fish-instant-monitor-settings.v9';
export const FISH_INSTANT_MONITOR_V8_KEY = 'fish-instant-monitor-settings.v8';
export const monitorPreferenceKeys = [FISH_INSTANT_MONITOR_V11_KEY,FISH_INSTANT_MONITOR_V10_KEY,FISH_INSTANT_MONITOR_V9_KEY,FISH_INSTANT_MONITOR_V8_KEY, FISH_INSTANT_MONITOR_V7_KEY, FISH_INSTANT_MONITOR_V6_KEY, FISH_INSTANT_MONITOR_V5_KEY, FISH_INSTANT_MONITOR_V4_KEY, FISH_INSTANT_MONITOR_V3_KEY, FISH_INSTANT_MONITOR_V2_KEY, FISH_INSTANT_MONITOR_KEY] as const;
export type MonitorPreferenceKey = typeof monitorPreferenceKeys[number];
export function monitorPreferenceKey(owner: string): MonitorPreferenceKey {
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V11_KEY)!==null)return FISH_INSTANT_MONITOR_V11_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V10_KEY)!==null)return FISH_INSTANT_MONITOR_V10_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V9_KEY)!==null)return FISH_INSTANT_MONITOR_V9_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V8_KEY)!==null)return FISH_INSTANT_MONITOR_V8_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V7_KEY)!==null)return FISH_INSTANT_MONITOR_V7_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V6_KEY)!==null)return FISH_INSTANT_MONITOR_V6_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V5_KEY)!==null)return FISH_INSTANT_MONITOR_V5_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V4_KEY)!==null)return FISH_INSTANT_MONITOR_V4_KEY;
  if(readPersistedStateRaw(getUserPrefix(owner)+FISH_INSTANT_MONITOR_V3_KEY)!==null)return FISH_INSTANT_MONITOR_V3_KEY;
  // An explicit reset ('null') in v2 must not resurrect an older selection.
  return readPersistedStateRaw(getUserPrefix(owner) + FISH_INSTANT_MONITOR_V2_KEY) !== null
    ? FISH_INSTANT_MONITOR_V2_KEY : FISH_INSTANT_MONITOR_KEY;
}

export const INSTANT_TEMPLATE_MONITOR = 'instant-template-monitor-v1' as const;

export interface InstantMonitorSettings {
  manualBasePlan?: QualityGroup;
  manualActions?: import('./manualActions').ManualAction[];
  paperLossCooldown?:import('./paperLossCooldown').PaperLossCooldown;
  paperExecution?:typeof import('./paperRecoveryPolicy').PAPER_RECOVERY_V3;
  version: typeof INSTANT_TEMPLATE_MONITOR;
  templateId: string;
  /** Initial, unedited template snapshot while the larger catalog loads. */
  newHoldingDefault?: true;
  name: string;
  plan: QualityGroup;
}

export type InstantMonitorPlanChoice = Pick<QualityPlanTemplate, 'id' | 'name'> & Partial<Omit<QualityPlanTemplate, 'id' | 'name' | 'plan'>> & { plan: QualityGroup };

export function instantMonitorTemplateIssue(template: InstantMonitorPlanChoice) {
  if (template.entryHours != null || template.plan.preEntryThreeStage || template.plan.preEntryConditions || !hasQualityExit(template.plan)) return '请选择持仓监测模板';
  if (template.versionsBackfilledAt || !template.plan.frozenVersions?.length || planVersionChanges(template.plan).length) return '模板缺少可核验的原执行版本';
}

export function readInstantMonitorSettings(owner: string): InstantMonitorSettings | undefined {
  try {
    const value = JSON.parse(readPersistedStateRaw(getUserPrefix(owner) + monitorPreferenceKey(owner)) ?? 'null');
    if (value?.version === INSTANT_TEMPLATE_MONITOR && typeof value.templateId === 'string'
      && typeof value.name === 'string' && Array.isArray(value.plan?.frozenVersions)) return value;
  } catch {
    return undefined;
  }
}
