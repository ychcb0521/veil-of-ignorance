import {hasMemory5,hasAtrHigh,hasAtrPct,hasHourlyBelow,hasHourlyAdx,hasLongUpperGate,hasUpperFallingGate,hasDecayGate,hasFallingGate,hasRangeGate,hasStudy} from './razorLimits';
import { DURATION_VERSION, POINT_CROSSING_VERSION } from './crossing';
import { requiredCount, triggerFields } from './triggerCount';
import { hasAdxAtrRazor, hasAdxRazor, isStarGateKind, isWindowMddGate } from './razorLimits';
import { isStarEvidence } from './starEvidence';
import { validateContinuityGapHours } from './captureContinuity';
import { evidenceRequired, normalizeSniffRoles, type FishSniffRole } from './sniffRoles';
import type { FishCard } from '@/components/FishAlgorithmCard';
import type { FishScanSelection } from './scanPlan';
import type { FishDownwardWick } from './downwardWick';
import type { FishAccountAutoSchedule } from './autoScan';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { readPersistedStateRaw } from '@/lib/persistedStateStorage';

export const FISH_CAPTURE_OPEN_KEY = 'fish-catching-default.v1';
export const FISH_CAPTURE_TEMPLATES_KEY = 'fish-capture-templates.v1';
export const FISH_CAPTURE_EXCLUSIONS_KEY = 'fish-capture-exclusions.v1';
// One atomic account value: an old page writing legacy local keys cannot erase it.
export const FISH_ACCOUNT_SETTINGS_KEY = 'fish-account-settings.v1';
// Newer account profiles live in separate keys. Older tabs can continue reading
// and editing their existing profile without changing the active A45 settings.
export const FISH_ACCOUNT_X3_KEY = 'fish-account-settings.v3';
export const FISH_ACCOUNT_FULL_KEY = 'fish-account-settings.v4';
export const FISH_ACCOUNT_FALLING_KEY='fish-account-settings.v25';
export const FISH_ACCOUNT_MEMORY_KEY='fish-account-settings.v33';
export const FISH_ACCOUNT_ATR_HIGH_KEY='fish-account-settings.v32';
export const FISH_ACCOUNT_ATR_PCT_KEY='fish-account-settings.v31';
export const FISH_ACCOUNT_HOURLY_BELOW_KEY='fish-account-settings.v30';
export const FISH_ACCOUNT_HOURLY_ADX_KEY='fish-account-settings.v29';
export const FISH_ACCOUNT_LONG_UPPER_KEY='fish-account-settings.v28';
export const FISH_ACCOUNT_UPPER_FALLING_KEY='fish-account-settings.v27';
export const FISH_ACCOUNT_DECAY_KEY='fish-account-settings.v26';
export const FISH_ACCOUNT_RANGE_KEY='fish-account-settings.v24';
export const FISH_ACCOUNT_STUDY_KEY='fish-account-settings.v23';
export const FISH_ACCOUNT_PRICE_KEY='fish-account-settings.v22';
export const FISH_ACCOUNT_INTRABAR_KEY = 'fish-account-settings.v21';
export const FISH_ACCOUNT_DURATION_KEY = 'fish-account-settings.v20';
export const FISH_ACCOUNT_POINT_KEY = 'fish-account-settings.v19';
export const FISH_ACCOUNT_ADX_ATR_KEY = 'fish-account-settings.v18';
export const FISH_ACCOUNT_ADX_KEY = 'fish-account-settings.v17';
export const FISH_ACCOUNT_AGE_KEY = 'fish-account-settings.v16';
export const FISH_ACCOUNT_ORIGIN_KEY = 'fish-account-settings.v15';
export const FISH_ACCOUNT_CROSSING_KEY = 'fish-account-settings.v14';
export const FISH_ACCOUNT_WINDOW_MDD_KEY = 'fish-account-settings.v13';
export const FISH_ACCOUNT_STAR_KEY = 'fish-account-settings.v12';
export const FISH_ACCOUNT_COUNT_KEY = 'fish-account-settings.v11';
export const FISH_ACCOUNT_EVIDENCE_KEY = 'fish-account-settings.v10';
export const FISH_ACCOUNT_CONTINUITY_KEY = 'fish-account-settings.v9';
export const FISH_ACCOUNT_BAND_KEY = 'fish-account-settings.v8';
export const FISH_ACCOUNT_RAZOR_KEY = 'fish-account-settings.v7';
export const FISH_ACCOUNT_B8_KEY = 'fish-account-settings.v6';
export const FISH_ACCOUNT_LEVEL_KEY = 'fish-account-settings.v5';
// Highest priority first. Use the same generations for reads, subscriptions and cloud sync.
export const protectedCaptureProfileKeys: readonly string[] = [
  FISH_ACCOUNT_MEMORY_KEY, FISH_ACCOUNT_ATR_HIGH_KEY, FISH_ACCOUNT_ATR_PCT_KEY, FISH_ACCOUNT_HOURLY_BELOW_KEY, FISH_ACCOUNT_HOURLY_ADX_KEY, FISH_ACCOUNT_LONG_UPPER_KEY, FISH_ACCOUNT_UPPER_FALLING_KEY, FISH_ACCOUNT_DECAY_KEY, FISH_ACCOUNT_FALLING_KEY, FISH_ACCOUNT_RANGE_KEY, FISH_ACCOUNT_STUDY_KEY, FISH_ACCOUNT_PRICE_KEY, FISH_ACCOUNT_INTRABAR_KEY, FISH_ACCOUNT_DURATION_KEY, FISH_ACCOUNT_POINT_KEY, FISH_ACCOUNT_ADX_ATR_KEY, FISH_ACCOUNT_ADX_KEY, FISH_ACCOUNT_AGE_KEY, FISH_ACCOUNT_ORIGIN_KEY, FISH_ACCOUNT_CROSSING_KEY, FISH_ACCOUNT_WINDOW_MDD_KEY, FISH_ACCOUNT_STAR_KEY, FISH_ACCOUNT_COUNT_KEY, FISH_ACCOUNT_EVIDENCE_KEY,
];
export const versionedCaptureProfileKeys: readonly string[] = [
  ...protectedCaptureProfileKeys, FISH_ACCOUNT_CONTINUITY_KEY, FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY,
  FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_FULL_KEY, FISH_ACCOUNT_X3_KEY,
];
export const captureNextKeys: Record<string,string> = {
  [FISH_ACCOUNT_SETTINGS_KEY]: 'fish-account-settings.v2',
  [FISH_CAPTURE_EXCLUSIONS_KEY]: 'fish-capture-exclusions.v2',
  'fish-capture-turnover.v1': 'fish-capture-turnover.v2',
};
export function currentCaptureKey(prefix:string, key:string) {
  if (key === FISH_ACCOUNT_SETTINGS_KEY) {
    const profile = versionedCaptureProfileKeys.find(k => readPersistedStateRaw(prefix+k) !== null);
    if (profile) return profile;
  }
  const next=captureNextKeys[key];
  return next && readPersistedStateRaw(prefix+next)!==null ? next : key;
}
export interface FishAccountSettings {
  version: 1;
  razors?: import('./captureRazors').RazorBook;
  flow?: import('./captureFlowSettings').CaptureFlowSettings;
  cards: FishCard[];
  combination: 'and' | 'or';
  /** 'simultaneous-v1' = 同时满足（只在 combination 为 and 时有效）。旧页面不认识这个字段，照旧按交集。 */
  intersection?: 'simultaneous-v1';
  /** 嗅探角色（sniff-roles-v1）；没有＝全部卡属于嗅探 1 号，合并方式按 combination / intersection。旧页面不读。 */
  roleJoin?: 'and';
  roles?: FishSniffRole[];
  /** 同币相邻命中的连续间隔。旧设置无此字段时沿用 192 小时。 */
  continuityGapHours?: number;
  lookbackHours: number;
  lookbackFollowsInterval?: boolean;
  downwardWick: FishDownwardWick;
  selection: FishScanSelection;
  auto?: FishAccountAutoSchedule;
  /** Per-application revision lets tabs ignore older per-device schedule overrides. */
  captureScheduleRevision?: string;
}
export const hasCaptureEvidence = (roles?: readonly FishSniffRole[]) =>
  Array.isArray(roles) && roles.some(role => role?.evidence !== undefined);

// 未启用的卡和未绑定的方案也会被保存，旧版不可改写其快照。
const isStarCard = (card: FishCard) => isStarEvidence(card?.featureId);
export function hasStarCapture(settings: Pick<FishAccountSettings, 'cards'|'roles'|'razors'>): boolean {
  return !!(settings.cards?.some(isStarCard) ||
    settings.roles?.some(role => role?.evidence?.cards?.some(isStarCard)) ||
    settings.razors?.plans?.some(plan => plan?.gates?.some(gate => isStarGateKind(gate?.kind))));
}

export function hasWindowMdd(settings: Pick<FishAccountSettings, 'razors'>): boolean {
  return !!settings.razors?.plans?.some(plan => plan?.gates?.some(gate => gate && isWindowMddGate(gate)));
}

const strictRoleKey = (key: string) => key.endsWith(FISH_ACCOUNT_EVIDENCE_KEY) ||
  key.endsWith(FISH_ACCOUNT_STAR_KEY) || key.endsWith(FISH_ACCOUNT_WINDOW_MDD_KEY) || key.endsWith(FISH_ACCOUNT_CROSSING_KEY) || key.endsWith(FISH_ACCOUNT_ORIGIN_KEY) || key.endsWith(FISH_ACCOUNT_AGE_KEY) || key.endsWith(FISH_ACCOUNT_ADX_KEY) || key.endsWith(FISH_ACCOUNT_ADX_ATR_KEY) || key.endsWith(FISH_ACCOUNT_POINT_KEY) || key.endsWith(FISH_ACCOUNT_DURATION_KEY) || key.endsWith(FISH_ACCOUNT_INTRABAR_KEY) || key.endsWith(FISH_ACCOUNT_PRICE_KEY) || key.endsWith(FISH_ACCOUNT_STUDY_KEY) || key.endsWith(FISH_ACCOUNT_RANGE_KEY) || key.endsWith(FISH_ACCOUNT_FALLING_KEY) || key.endsWith(FISH_ACCOUNT_DECAY_KEY) || key.endsWith(FISH_ACCOUNT_UPPER_FALLING_KEY) || key.endsWith(FISH_ACCOUNT_LONG_UPPER_KEY) || key.endsWith(FISH_ACCOUNT_HOURLY_ADX_KEY) || key.endsWith(FISH_ACCOUNT_MEMORY_KEY) || key.endsWith(FISH_ACCOUNT_ATR_HIGH_KEY) || key.endsWith(FISH_ACCOUNT_ATR_PCT_KEY) || key.endsWith(FISH_ACCOUNT_HOURLY_BELOW_KEY);

/** 证据按角色绑定。损坏的关联不能降级成无证据的旧版捕捞。 */
export function validateCaptureEvidence(profile: Pick<FishAccountSettings, 'cards'|'roles'|'roleJoin'>, evidenceProfile = false) {
  if (!hasCaptureEvidence(profile.roles)) {
    // v10 也可主动载入无角色旧模板，仅有绑定却缺少角色表则不能运行。
    if (!evidenceProfile || (profile.roles === undefined && profile.roleJoin === undefined &&
        profile.cards.every(card => card.role === undefined))) return;
  }
  const roles = normalizeSniffRoles(profile.roles);
  if (!roles || (profile.roleJoin !== undefined && profile.roleJoin !== 'and') ||
      profile.cards.some(c => !roles.some(r => r.id === c.role))) {
    throw Error('趋势证据+ 的角色或算法配置无效');
  }
  for (const {evidence} of roles) {
    if (evidence) evidenceRequired(evidence.mode, evidence.cards.filter(c => c.enabled).length, evidence.minimum);
  }
}

export function captureCounts(profile:Pick<FishAccountSettings,'cards'|'roles'|'razors'> & {exclusions?:import('./captureExclusions').CaptureExclusions}) {
  const result:[string,number][]=[];
  const cards=[...(profile.cards??[]),...(profile.roles??[]).flatMap(r=>r?.evidence?.cards??[])];
  for(const card of cards){
    const count=triggerFields(card?.pref?.count).triggerCount;
    if(count)result.push([card.id,count.n]);
  }
  const collect=(rules:import('./captureExclusions').CaptureExclusions|undefined,key:string)=>{
    rules?.forEach((rule,i)=>{
      if(rule.indicator?.triggerCount)result.push([key+':'+i,requiredCount(rule.indicator)]);
    });
  };
  collect(profile.exclusions,'exclusions');
  profile.razors?.plans?.forEach(plan=>collect(plan.rules,plan.id));
  return result;
}
export function captureProfileKey(prefix: string, profile: FishAccountSettings, key = FISH_ACCOUNT_SETTINGS_KEY) {
  const current = currentCaptureKey(prefix, key);
  const origin=current===FISH_ACCOUNT_ORIGIN_KEY || profile.cards.some(card=>card.pref.originCrossing!==undefined);
  const crossing=current===FISH_ACCOUNT_CROSSING_KEY || profile.cards.some(card=>card.pref.crossing!==undefined);
  const windowMdd = current === FISH_ACCOUNT_WINDOW_MDD_KEY || hasWindowMdd(profile);
  const star = current === FISH_ACCOUNT_STAR_KEY || hasStarCapture(profile);
  validateCaptureEvidence(profile, origin || crossing || windowMdd || star || strictRoleKey(current));
  const hasCounts = captureCounts(profile).length > 0;
  if(current===FISH_ACCOUNT_MEMORY_KEY || hasMemory5(profile.razors))return FISH_ACCOUNT_MEMORY_KEY;
  if(current===FISH_ACCOUNT_ATR_HIGH_KEY || hasAtrHigh(profile.razors))return FISH_ACCOUNT_ATR_HIGH_KEY;
  if(current===FISH_ACCOUNT_ATR_PCT_KEY || hasAtrPct(profile.razors))return FISH_ACCOUNT_ATR_PCT_KEY;
  if(current===FISH_ACCOUNT_HOURLY_BELOW_KEY || hasHourlyBelow(profile.razors))return FISH_ACCOUNT_HOURLY_BELOW_KEY;
  if(current===FISH_ACCOUNT_HOURLY_ADX_KEY || hasHourlyAdx(profile.razors))return FISH_ACCOUNT_HOURLY_ADX_KEY;
  if(current===FISH_ACCOUNT_LONG_UPPER_KEY || hasLongUpperGate(profile.razors))return FISH_ACCOUNT_LONG_UPPER_KEY;
  if(current===FISH_ACCOUNT_UPPER_FALLING_KEY || hasUpperFallingGate(profile.razors))return FISH_ACCOUNT_UPPER_FALLING_KEY;
  if(current===FISH_ACCOUNT_DECAY_KEY || hasDecayGate(profile.razors))return FISH_ACCOUNT_DECAY_KEY;
  if(current===FISH_ACCOUNT_FALLING_KEY || hasFallingGate(profile.razors))return FISH_ACCOUNT_FALLING_KEY;
  if(current===FISH_ACCOUNT_RANGE_KEY || hasRangeGate(profile.razors))return FISH_ACCOUNT_RANGE_KEY;
  if(current===FISH_ACCOUNT_STUDY_KEY || hasStudy(profile.razors))return FISH_ACCOUNT_STUDY_KEY;
  if(current===FISH_ACCOUNT_PRICE_KEY || profile.roles?.some(r=>r.evidence?.cards.some(c=>c.intrabar==='price-addend-signal-v1')))return FISH_ACCOUNT_PRICE_KEY;
  if(current===FISH_ACCOUNT_INTRABAR_KEY || profile.roles?.some(r=>r.evidence?.cards.some(c=>c.intrabar!==undefined)))return FISH_ACCOUNT_INTRABAR_KEY;
  if(current===FISH_ACCOUNT_DURATION_KEY || profile.cards.some(c=>c.pref.crossing?.version===DURATION_VERSION))return FISH_ACCOUNT_DURATION_KEY;
  if(current===FISH_ACCOUNT_POINT_KEY || profile.cards.some(c=>c.pref.crossing?.version===POINT_CROSSING_VERSION))return FISH_ACCOUNT_POINT_KEY;
  if(current===FISH_ACCOUNT_ADX_ATR_KEY || hasAdxAtrRazor(profile.razors))return FISH_ACCOUNT_ADX_ATR_KEY;
  if(current===FISH_ACCOUNT_ADX_KEY || hasAdxRazor(profile.razors) || profile.cards.some(card=>card.pref.originCrossing?.version==='fish-origin-crossing-v3'))return FISH_ACCOUNT_ADX_KEY;
  if (current===FISH_ACCOUNT_AGE_KEY || profile.cards.some(card=>card.pref.originCrossing?.version==='fish-origin-crossing-v2')) return FISH_ACCOUNT_AGE_KEY;
  if (origin) return FISH_ACCOUNT_ORIGIN_KEY;
  if (crossing) return FISH_ACCOUNT_CROSSING_KEY;
  if (windowMdd) return FISH_ACCOUNT_WINDOW_MDD_KEY;
  if (star) return FISH_ACCOUNT_STAR_KEY;
  if (hasCounts || current===FISH_ACCOUNT_COUNT_KEY) return FISH_ACCOUNT_COUNT_KEY;
  if (hasCaptureEvidence(profile.roles) || current === FISH_ACCOUNT_EVIDENCE_KEY) return FISH_ACCOUNT_EVIDENCE_KEY;
  return profile.continuityGapHours !== undefined ? FISH_ACCOUNT_CONTINUITY_KEY : current;
}

/** 账号 / 模板里存的合并方式 → 捕捞用的合并方式。 */
export function storedCombination(s:{combination:'and'|'or';intersection?:string}|null|undefined):'and'|'or'|'all'|undefined {
  if(!s)return undefined;
  return s.combination==='and'&&s.intersection==='simultaneous-v1'?'all':s.combination;
}
/** 捕捞用的合并方式 → 存储字段：同时满足写成 and + intersection，旧页面读到仍是合法的交集。 */
export function combinationFields(c:'and'|'or'|'all'):{combination:'and'|'or';intersection?:'simultaneous-v1'} {
  return c==='all'?{combination:'and',intersection:'simultaneous-v1'}:{combination:c};
}
export function readFishAccountSettings(fullKey = getUserPrefix() + FISH_ACCOUNT_SETTINGS_KEY): FishAccountSettings | null {
  if (fullKey.endsWith(FISH_ACCOUNT_SETTINGS_KEY)) {
    const prefix=fullKey.slice(0,-FISH_ACCOUNT_SETTINGS_KEY.length);
    fullKey=prefix+currentCaptureKey(prefix,FISH_ACCOUNT_SETTINGS_KEY);
  }
  return parseFishAccountSettings(readPersistedStateRaw(fullKey), strictRoleKey(fullKey));
}

function parseFishAccountSettings(raw: string | null, evidenceProfile = false): FishAccountSettings | null {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (value?.continuityGapHours !== undefined) validateContinuityGapHours(value.continuityGapHours);
    if (value?.version !== 1 || !Array.isArray(value.cards) || !value.cards.length
      || !value.cards.every((card: FishCard) => typeof card?.id === 'string' && typeof card.featureId === 'string'
        && typeof card.enabled === 'boolean' && typeof card.pref?.threshold === 'string'
        && ['>', '<'].includes(card.pref.direction) && Array.isArray(card.pref.constraints))
      || !['and', 'or'].includes(value.combination)
      || !Number.isFinite(value.lookbackHours) || value.lookbackHours <= 0 || value.lookbackHours > 8784
      || typeof value.downwardWick?.enabled !== 'boolean' || ![6,12,24,48,72].includes(value.downwardWick.hours)
      || ![1,1.5,2,3].includes(value.downwardWick.atrMultiple)
      || !Array.isArray(value.selection?.exchanges) || typeof value.selection.includeDuplicates !== 'boolean'
      || (value.auto && (!['manual','auto'].includes(value.auto.mode) || ![0.5,1,2,4,8,16,32,64].includes(value.auto.hours)))) return null;
    validateCaptureEvidence(value, evidenceProfile);
    captureCounts(value);
    return value;
  } catch { return null; }
}

// Only a submitted form is kept in the tab. Automatic scans still read the account configuration.
export function readSubmittedFishAlgorithms(prefix: string): Pick<FishAccountSettings,'cards'|'combination'|'intersection'|'roles'|'roleJoin'|'continuityGapHours'> | null {
  return readSubmittedFishAccountProfile(prefix);
}

/** 本标签页里尚未得到账号确认的完整捕捞设置（用于后台自动重试保存）。 */
export function readSubmittedFishAccountProfile(prefix: string): FishAccountSettings | null {
  try {
    // 已有高版本设置时，旧页面未确认的草稿不能覆盖它。
    const current = currentCaptureKey(prefix, FISH_ACCOUNT_SETTINGS_KEY);
    for (const key of protectedCaptureProfileKeys) {
      const pending = sessionStorage.getItem(prefix + key);
      if (pending !== null) return parseFishAccountSettings(pending, strictRoleKey(key));
      if (current === key) return null;
    }
    return parseFishAccountSettings(sessionStorage.getItem(prefix + FISH_ACCOUNT_SETTINGS_KEY));
  } catch { return null; }
}

export function rememberFishAlgorithmSubmission(prefix: string, settings: FishAccountSettings) {
  const active=captureProfileKey(prefix,settings);
  const key = prefix + (protectedCaptureProfileKeys.includes(active) ? active : FISH_ACCOUNT_SETTINGS_KEY);
  const raw = JSON.stringify(settings);
  try { sessionStorage.setItem(key, raw); } catch { /* The account write still proceeds. */ }
  return () => {
    try { if (sessionStorage.getItem(key) === raw) sessionStorage.removeItem(key); } catch { /* Tab storage unavailable. */ }
  };
}
