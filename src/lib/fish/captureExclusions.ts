import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { RESEARCH_INTERVALS } from '@/lib/deepRsa/marketData';
import { stableEntryJson } from './preEntryThreeStage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { validateAdditionVetoes, type QualityAdditionEntryVeto } from './qualityAdditionVeto';
import { FISH_CAPTURE_EXCLUSIONS_KEY, currentCaptureKey } from './accountSettings';

export type CaptureExclusions = QualityAdditionEntryVeto[];

export function validateCaptureExclusions(value: unknown): CaptureExclusions {
  if (!Array.isArray(value) || value.some(rule => rule?.kind !== 'indicator' || typeof rule.enabled !== 'boolean'
      || !RESEARCH_INTERVALS.includes(rule.indicator?.snapshot?.interval))) {
    throw Error('捕捞排除条件格式无效');
  }
  // A disabled row must still carry the original executable snapshot when re-enabled.
  validateAdditionVetoes(value.map(rule => ({ ...rule, enabled: true })));
  return value;
}

export function readCaptureExclusions(prefix = getUserPrefix()): CaptureExclusions {
  const raw = readPersistedStateRaw(prefix + currentCaptureKey(prefix,FISH_CAPTURE_EXCLUSIONS_KEY));
  return raw == null ? [] : validateCaptureExclusions(JSON.parse(raw));
}

export function captureExclusionKey(rules?: CaptureExclusions, flow?: import('./captureFlowSettings').CaptureFlowSettings): string | undefined {
  const active = rules?.filter(rule => rule.enabled);
  if (flow && (flow.cba || flow.ctba || flow.crowd)) return stableEntryJson({rules:active ?? [],flow});
  return active?.length ? stableEntryJson(active) : undefined;
}
