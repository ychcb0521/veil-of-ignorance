import {hasMemory5,hasAtrHigh,hasAtrPct,hasHourlyBelow,hasHourlyAdx,hasLongUpperGate,hasUpperFallingGate,hasDecayGate,hasFallingGate,hasRangeGate,hasStudy} from './razorLimits';
import { DURATION_VERSION, POINT_CROSSING_VERSION } from './crossing';
import { isDbl5CaptureLine } from './dbl5Capture';
import { STAR_EVIDENCE_DEFS } from './starEvidence';
import { normalizeSniffRoles, type FishSniffRole } from './sniffRoles';
import { LEGACY_CONTINUITY_GAP_HOURS, validateContinuityGapHours } from './captureContinuity';
import { B8_ID } from './b8Capture';
import { TREND_D_EACH_BAR_ID } from './trendD';
import type { FishCard } from '@/components/FishAlgorithmCard';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { validFishInterval, type FishAutoSchedule } from './autoScan';
import {hasAdxAtrRazor,hasAdxRazor} from './razorLimits';
import { captureCounts, FISH_CAPTURE_TEMPLATES_KEY, hasCaptureEvidence, hasStarCapture, hasWindowMdd, validateCaptureEvidence } from './accountSettings';
import { captureCardDefinition, freezeCaptureDefinition } from './captureDefinition';
import { validateFishDownwardWick, type FishDownwardWick } from './downwardWick';
import { AUDITED_EXCHANGES } from './exchanges';
import { resolveFishCaptureLookback, validateFishLookback, type FishLookbackPreference } from './lookback';
import { buildFishScanSettings, type FishScanSelection } from './scanPlan';
import { FISH_MAX_ALGORITHMS } from './shared';
import { validateFishTurnoverSettings, type FishTurnoverSettings } from './turnoverSettings';
import { validateCaptureExclusions, type CaptureExclusions } from './captureExclusions';

import { stableEntryJson } from './preEntryThreeStage';
import { shortFishHash } from './algorithm';
import { FLOW_VERSION } from './turingFlow';
import { A45_FULL_VERSION, A45_VERSION, A45_X3_VERSION, validateCaptureFlow, type CaptureFlowSettings } from './captureFlowSettings';

export interface FishCaptureTemplateSettings {
  razors?: import('./captureRazors').RazorBook;
  flow?: CaptureFlowSettings;
  flowFingerprint?: string;
  continuityGapHours?: number;
  continuityFingerprint?: string;
  exclusions?: CaptureExclusions;
  cards: FishCard[];
  combination: 'or' | 'and';
  /** 同时满足（simultaneous-v1），见 accountSettings.combinationFields。 */
  intersection?: 'simultaneous-v1';
  /** 嗅探角色（sniff-roles-v1），见 sniffRoles.ts；没有＝整篮按 combination。 */
  roles?: FishSniffRole[];
  roleJoin?: 'and';
  crossingFingerprint?:string;
  countFingerprint?:string;
  roleFingerprint?: string;
  selection: FishScanSelection;
  lookback: FishLookbackPreference;
  schedule?: FishAutoSchedule;
  wick: FishDownwardWick;
  turnover: FishTurnoverSettings;
}

export type FishCaptureTemplate = {
  id: string;
  updatedAt: number;
} & ({ deleted: true } | { deleted?: false; version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39; name: string; settings: FishCaptureTemplateSettings });

// Older pages already reject unknown template versions at load and import.
export const captureTemplateVersion = (settings: FishCaptureTemplateSettings) => {
  if(hasMemory5(settings.razors))return 39;
  if(hasAtrHigh(settings.razors))return 38;
  if(hasAtrPct(settings.razors))return 37;
  if(hasHourlyBelow(settings.razors))return 36;
  if(hasHourlyAdx(settings.razors))return 35;
  if(hasLongUpperGate(settings.razors))return 34;
  if(hasUpperFallingGate(settings.razors))return 33;
  if(hasDecayGate(settings.razors))return 32;
  if(hasFallingGate(settings.razors))return 31;
  if(hasRangeGate(settings.razors))return 30;
  if(hasStudy(settings.razors))return 29;
  if (settings.roles?.some(r=>r?.evidence?.cards?.some(c=>c?.intrabar==='price-addend-signal-v1'))) return 28;
  if (settings.roles?.some(r=>r?.evidence?.cards?.some(c=>c?.intrabar!==undefined))) return 27;
  if (settings.cards?.some(c=>c?.pref?.crossing?.version===DURATION_VERSION)) return 26;
  if (settings.cards?.some(c=>c?.pref?.crossing?.version===POINT_CROSSING_VERSION)) return 25;
  if (hasAdxAtrRazor(settings.razors)) return 24;
  if (hasAdxRazor(settings.razors) || settings.cards?.some(c=>c?.pref?.originCrossing?.version==='fish-origin-crossing-v3'))return 23;
  if (settings.cards?.some(c=>c?.pref?.originCrossing?.version==='fish-origin-crossing-v2')) return 22;
  if (settings.cards?.some(c=>c?.pref?.originCrossing!==undefined)) return 21;
  if (settings.crossingFingerprint!==undefined || settings.cards?.some(c=>c?.pref?.crossing!==undefined)) return 20;
  if (hasWindowMdd(settings)) return 19;
  if (hasStarCapture(settings)) return 18;
  if(settings.cards?.some(card=>isDbl5CaptureLine(card?.featureId)) ||
    settings.roles?.some(role=>role?.evidence?.cards?.some(card=>isDbl5CaptureLine(card?.featureId))))return 17;
  if(settings.countFingerprint!==undefined||captureCounts(settings).length)return 16;
  if (hasCaptureEvidence(settings.roles)) return 15;
  if (settings.continuityGapHours !== undefined || settings.continuityFingerprint !== undefined) return 14;
  if (settings.roleJoin !== undefined) return 13;
  if (Array.isArray(settings.roles) && settings.roles.some(r=>r?.combination==='ordered')) return 12;
  if (settings.roles !== undefined || settings.roleFingerprint !== undefined) return 11;
  if (settings.razors?.version==='capture-razors-v2') return 10;
  if (settings.razors !== undefined) return 9;
  if (settings.cards?.some(card => card.featureId === B8_ID)) return 8;
  if (settings.cards?.some(card => card.featureId === TREND_D_EACH_BAR_ID)) return 7;
  if (settings.flow?.version === A45_FULL_VERSION) return 6;
  if (settings.flow?.version === A45_X3_VERSION) return 5;
  if (settings.flow?.version === A45_VERSION) return 4;
  return settings.flow !== undefined ? 3 : settings.exclusions?.length ? 2 : 1;
};

export function readFishCaptureTemplates(owner: string): FishCaptureTemplate[] {
  try {
    const value = JSON.parse(readPersistedStateRaw(getUserPrefix(owner) + FISH_CAPTURE_TEMPLATES_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(row => typeof row?.id === 'string' && Number.isFinite(row.updatedAt) &&
      (row.deleted === true || (typeof row.name === 'string' && row.settings != null))) : [];
  } catch {
    return [];
  }
}

const flowFingerprint = (flow:CaptureFlowSettings) => shortFishHash(stableEntryJson([FLOW_VERSION,flow]));

function crossingFingerprint(cards: FishCard[]) {
  const rows=cards.filter(c=>c.pref.crossing!==undefined||c.pref.originCrossing!==undefined).map(c=>
    [c.id,c.featureId,c.pref.statistic,c.pref.direction,c.pref.threshold,c.pref.crossing,...(c.pref.originCrossing!==undefined?[c.pref.originCrossing]:[]),c.pref.time??null,c.pref.count??'1']);
  return rows.length ? shortFishHash(stableEntryJson(rows)) : undefined;
}
const continuityFingerprint = (hours: number) => shortFishHash(stableEntryJson(['capture-continuity-gap-v1', hours]));

const roleFingerprint = (s:FishCaptureTemplateSettings) => shortFishHash(stableEntryJson([
  ...(s.roleJoin==='and' ? ['roles-and-v1'] : []),
  ...(hasCaptureEvidence(s.roles) ? ['trend-evidence-v1', s.roles, s.cards] :
  s.roleJoin!==undefined || s.roles?.some(r=>r.combination==='ordered')
    ? ['ordered-v1', s.roles, s.cards.map(c=>[c.id,c.role,c.enabled,c.featureId,c.pref,c.frozen])]
    : ['sniff-roles-v1', s.roles, s.cards.map(c=>[c.id,c.role,c.enabled])]),
  s.combination, s.intersection ?? null,
]));
export function validateFishCaptureTemplate(settings: FishCaptureTemplateSettings) {
  const { cards, selection, combination, schedule, lookback, wick, turnover } = settings;
  if (!Array.isArray(cards) || !cards.length || cards.length > FISH_MAX_ALGORITHMS ||
      !cards.every(c => c?.frozen && typeof c.id === 'string' && typeof c.enabled === 'boolean') ||
      !['and', 'or'].includes(combination) || !Array.isArray(selection?.exchanges) ||
      !selection.exchanges.every(exchange => AUDITED_EXCHANGES.includes(exchange)) ||
      typeof selection.includeDuplicates !== 'boolean' || typeof lookback?.followsInterval !== 'boolean' ||
      (schedule && (!['auto', 'manual'].includes(schedule.mode) || !validFishInterval(schedule.hours)))) {
    throw Error('捕捞模板设置无效');
  }
  cards.forEach(card => captureCardDefinition(card));
  if (cards.some(card => card.featureId === B8_ID)) {
    const pref = cards[0].pref;
    if (cards.length !== 1 || pref.statistic !== 'SIGNAL' || Number(pref.threshold) !== .5 ||
        pref.direction !== '>' || pref.constraints.some(c => c.enabled) ||
        selection.exchanges.length !== 1 || selection.exchanges[0] !== 'binance' || selection.includeUsStocks)
      throw Error('B8 自带三路并集，请单独使用币安 5 分钟 SIGNAL > 0.5');
  }
  if (crossingFingerprint(cards)!==settings.crossingFingerprint) throw Error('穿越参数与指纹不匹配');
  const counts=captureCounts(settings);
  if ((counts.length?shortFishHash(stableEntryJson(counts)):undefined)!==settings.countFingerprint)throw Error('捕捞触发次数与指纹不匹配');
  if (settings.continuityGapHours !== undefined || settings.continuityFingerprint !== undefined) {
    const gap = validateContinuityGapHours(settings.continuityGapHours);
    if (settings.continuityFingerprint !== continuityFingerprint(gap)) throw Error('同币连续捕捞间隔或指纹不匹配');
  }
  validateFishLookback(lookback.hours);
  validateFishDownwardWick(wick);
  validateFishTurnoverSettings(turnover);
  if (settings.flow !== undefined) {
    validateCaptureFlow(settings.flow);
    if (settings.flowFingerprint !== flowFingerprint(settings.flow)) throw Error('首仓过滤参数或算法已变更');
  } else if (settings.flowFingerprint !== undefined) throw Error('首仓过滤参数缺失');
  if (settings.exclusions !== undefined) validateCaptureExclusions(settings.exclusions);
  const roles = normalizeSniffRoles(settings.roles);
  if (settings.roleJoin !== undefined && (settings.roleJoin !== 'and' || !roles)) throw Error('角色之间的合并方式无效');
  if (settings.roles !== undefined || settings.roleFingerprint !== undefined) {
    if (!roles || roles.some(r=>r.razorId && !settings.razors?.plans.some(p=>p.id===r.razorId)) ||
        cards.some(c=>!roles.some(r=>r.id===c.role)) || roleFingerprint(settings)!==settings.roleFingerprint)
      throw Error('嗅探角色设置或指纹不匹配');
  }
  validateCaptureEvidence(settings);
  for (const role of roles ?? []) {
    for (const card of role.evidence?.cards ?? []) {
      // 禁用的卡也要核验，不能重新启用时改用当前公式。
      if (!captureCardDefinition(card)) throw Error('趋势证据+ 缺少冻结的原公式');
    }
  }
  const built = buildFishScanSettings({
    continuityGapHours:settings.continuityGapHours ?? LEGACY_CONTINUITY_GAP_HOURS, razors:settings.razors, cards, defs: [], combination, roles, roleJoin:settings.roleJoin, selection, time: '',
    lookbackHours: resolveFishCaptureLookback(lookback, schedule),
    downwardWick: wick, turnoverFloors: turnover.enabled ? turnover.floors : [],
  });
  if (!built.settings) throw Error(built.error);
}

export function freezeFishCaptureTemplate(settings: FishCaptureTemplateSettings, defs: readonly DeepDigFeatureDef[]): FishCaptureTemplateSettings {
  const draft = structuredClone(settings);
  if (draft.continuityGapHours !== undefined && draft.continuityFingerprint === undefined) {
    draft.continuityFingerprint = continuityFingerprint(validateContinuityGapHours(draft.continuityGapHours));
  }
  if (draft.flow && draft.flowFingerprint===undefined) draft.flowFingerprint=flowFingerprint(draft.flow);
  // 先核验已有证据快照，不能用当前目录里的公式填补冻结卡的缺失字段。
  if (draft.roleFingerprint !== undefined && hasCaptureEvidence(draft.roles) && roleFingerprint(draft) !== draft.roleFingerprint)
    throw Error('嗅探角色设置或指纹不匹配');
  const freezeCard = (card: FishCard, label: string): FishCard => {
    // 星标证据的定义只存在于证据菜单。已冻结的卡始终优先核验其原始快照。
    const current = STAR_EVIDENCE_DEFS.find(def => def.id === card.featureId) ?? defs.find(def => def.id === card.featureId);
    const definition = captureCardDefinition(card, current);
    if (!definition) throw Error(`${label} 的原公式找不到，无法保存模板`);
    return {
      ...card, frozen: card.frozen ?? freezeCaptureDefinition(definition),
      pref: { ...card.pref, lastSuggestion: undefined },
    };
  };
  draft.cards = draft.cards.map((card, i) => freezeCard(card, `算法 ${i + 1}`));
  validateCaptureEvidence(draft);
  for (const role of draft.roles ?? []) {
    if (role.evidence) {
      role.evidence.cards = role.evidence.cards.map((card, i) => freezeCard(card, `${role.name} 趋势证据+ 第 ${i + 1} 项`));
    }
  }
  if (draft.roles && draft.roleFingerprint===undefined) draft.roleFingerprint=roleFingerprint(draft);
  const crossing=crossingFingerprint(draft.cards);
  if(crossing && draft.crossingFingerprint===undefined)draft.crossingFingerprint=crossing;
  const counts=captureCounts(draft);
  if(counts.length&&draft.countFingerprint===undefined)draft.countFingerprint=shortFishHash(stableEntryJson(counts));
  validateFishCaptureTemplate(draft);
  return draft;
}
