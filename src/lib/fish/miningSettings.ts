import { DURATION_VERSION, POINT_CROSSING_VERSION } from './crossing';
import {normalizeSniffRoles,type FishSniffRole} from './sniffRoles';
import {hasMemory5,hasAtrHigh,hasAtrPct,hasHourlyBelow,hasHourlyAdx,hasRangeGate,hasStudy,hasAdxAtrRazor,hasAdxRazor} from './razorLimits';
import { validateRazors,type RazorBook } from './captureRazors';
import { z } from 'zod';
import type { FishCard } from '@/components/FishAlgorithmCard';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { RESEARCH_INTERVALS } from '@/lib/deepRsa/marketData';
import { readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { hydrateSimState, queueSimStatePush } from '@/lib/simStateSync';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { readFishCards, readFishCombination } from './cards';
import { readFishDownwardWick, validateFishDownwardWick } from './downwardWick';
import { AUDITED_EXCHANGES } from './exchanges';
import { validateFishHitRateWindow } from './hitRate';
import { readSavedFishHitRateSettings } from './hitRateSettings';
import { FISH_DEFAULT_LOOKBACK_HOURS, readFishLookback, validateFishLookback } from './lookback';
import { currentDefaultRules, miningCards, readMiningState } from './mining';
import { MINING_COMBINATION } from './defaultRules';
import { usesMiningCounts, MINING_STATE_KEYS, type FishMiningScanConfig, type FishMiningState } from './miningState';
import { buildFishScanSettings, type FishScanSelection } from './scanPlan';
import { FISH_MAX_ALGORITHMS, FISH_TURNOVER_FLOORS } from './shared';
import { captureFlowFields, validateCaptureFlow, type CaptureFlowSettings } from './captureFlowSettings';
import { readFishAccountSettings } from './accountSettings';
import { readCaptureExclusions, validateCaptureExclusions, type CaptureExclusions } from './captureExclusions';
import { readCaptureTurnoverSettings, validateFishTurnoverSettings } from './turnoverSettings';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const MINING_SETTINGS_KEY = 'fish-mining-settings.v1';
const MINING_MEMORY_SETTINGS_KEY = 'fish-mining-settings.v17';
const MINING_ATR_HIGH_SETTINGS_KEY = 'fish-mining-settings.v16';
const MINING_ATR_PCT_SETTINGS_KEY = 'fish-mining-settings.v15';
const MINING_HOURLY_BELOW_SETTINGS_KEY = 'fish-mining-settings.v14';
const MINING_HOURLY_ADX_SETTINGS_KEY = 'fish-mining-settings.v13';
const MINING_DURATION_SETTINGS_KEY = 'fish-mining-settings.v12';
const MINING_POINT_SETTINGS_KEY = 'fish-mining-settings.v11';
const MINING_ADX_ATR_SETTINGS_KEY = 'fish-mining-settings.v10';
const MINING_ADX_SETTINGS_KEY = 'fish-mining-settings.v9';
const MINING_AGE_SETTINGS_KEY = 'fish-mining-settings.v8';
const MINING_ORIGIN_SETTINGS_KEY = 'fish-mining-settings.v7';
const MINING_CROSSING_SETTINGS_KEY = 'fish-mining-settings.v6';
const MINING_COUNT_SETTINGS_KEY = 'fish-mining-settings.v5';
const MINING_BAND_SETTINGS_KEY = 'fish-mining-settings.v4';
const MINING_RAZOR_SETTINGS_KEY = 'fish-mining-settings.v3';
const MINING_EXCLUSION_SETTINGS_KEY = 'fish-mining-settings.v2';
export type FishMiningSettings = Pick<FishMiningState, 'rules' | 'target' | 'stepMs'> & {
  selection: FishScanSelection;
  scan: FishMiningScanConfig;
};

const originFields={start:z.string(),minHours:z.string(),maxHours:z.string(),priorHours:z.string(),priorExtreme:z.string(),retain:z.boolean(),allowPullback:z.boolean()};
const schema = z.object({
  target: z.number().int().positive(),
  stepMs: z.number().int().min(MINUTE_MS).max(8784 * HOUR_MS),
  rules: z.array(z.object({
    role:z.string().optional(), id: z.string(), featureId: z.string(), statistic: z.string(), threshold: z.string(),
    originCrossing:z.discriminatedUnion('version',[
      z.object({version:z.literal('fish-origin-crossing-v1'),...originFields}),
      z.object({version:z.literal('fish-origin-crossing-v3'),...originFields,ageEnabled:z.boolean(),ageHours:z.string(),requireTarget:z.boolean(),strictTarget:z.literal(true)}),
      z.object({version:z.literal('fish-origin-crossing-v2'),...originFields,ageEnabled:z.boolean(),ageHours:z.string(),requireTarget:z.boolean()}),
    ]).optional(),
    crossing:z.discriminatedUnion('version',[
      z.object({version:z.literal('fish-crossing-v1'),start:z.string(),hours:z.string()}),
      z.object({version:z.literal(POINT_CROSSING_VERSION)}).strict(),
      z.object({version:z.literal(DURATION_VERSION),hours:z.string()}).strict(),
    ]).optional(),count:z.string().optional(),
    direction: z.enum(['>', '<']).optional(), enabled: z.boolean().optional(),
    time: z.object({interval:z.enum(RESEARCH_INTERVALS).optional(),window:z.string().optional(),avgh:z.string().optional(),hl:z.string().optional()}).optional(),
  })).min(1).max(FISH_MAX_ALGORITHMS),
  selection: z.object({
    exchanges: z.enum(AUDITED_EXCHANGES).array().min(1),
    includeDuplicates: z.boolean(), includeUsStocks: z.boolean().optional(),
  }),
  scan: z.object({
    roles:z.custom<FishSniffRole[]>(v=>!!normalizeSniffRoles(v)).optional(),
    roleJoin:z.literal('and').optional(),
    combination: z.enum(['and', 'or']),
    downwardWick: z.object({ enabled: z.boolean(), hours: z.number(), atrMultiple: z.number() }),
    turnover: z.object({ enabled: z.boolean(), floors: z.array(z.object({ hours: z.number(), min: z.number() })) }),
    lookbackHours: z.number().positive().max(8784).nullable().optional(),
    razors: z.custom<RazorBook>(value=>{
      try { validateRazors(value as RazorBook); return true; } catch { return false; }
    }).optional(),
    flow: z.custom<CaptureFlowSettings>(value => {
      try { validateCaptureFlow(value as CaptureFlowSettings); return true; } catch { return false; }
    }).optional(),
    exclusions: z.custom<CaptureExclusions>(value => {
      try { validateCaptureExclusions(value); return true; } catch { return false; }
    }).optional(),
    continuous: z.literal(true).optional(),
    linkedLookback: z.literal(true).optional(),
  }),
});

export function readMiningSettings(userId = getUserId(), strict = false): FishMiningSettings | null {
  const prefix = getUserPrefix(userId);
  const raw = readPersistedStateRaw(prefix + MINING_MEMORY_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_ATR_HIGH_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_ATR_PCT_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_HOURLY_BELOW_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_HOURLY_ADX_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_DURATION_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_POINT_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_ADX_ATR_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_ADX_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_AGE_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_ORIGIN_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_CROSSING_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_COUNT_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_BAND_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_RAZOR_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_EXCLUSION_SETTINGS_KEY) ?? readPersistedStateRaw(prefix + MINING_SETTINGS_KEY);
  if (raw == null) return null;
  try {
    const result = schema.parse(JSON.parse(raw));
    validateFishDownwardWick(result.scan.downwardWick);
    validateFishTurnoverSettings(result.scan.turnover);
    return { ...result, scan: { ...result.scan, lookbackHours: result.scan.lookbackHours ?? null } };
  } catch {
    if (strict) throw new Error('已保存的批量捕捞设置无法读取');
    return null;
  }
}

export async function loadMiningSettings(userId: string, capture: FishScanSelection, signal: AbortSignal) {
  const hydrate = async (keys: readonly string[]) => {
    const result = await hydrateSimState(userId, keys, signal);
    if (signal.aborted) throw signal.reason ?? new Error('读取批量捕捞设置已取消');
    if (result.status !== 'hydrated' && result.status !== 'empty') throw new Error('无法读取账号的批量捕捞设置');
  };

  await hydrate([MINING_SETTINGS_KEY, MINING_EXCLUSION_SETTINGS_KEY, MINING_RAZOR_SETTINGS_KEY, MINING_BAND_SETTINGS_KEY, MINING_COUNT_SETTINGS_KEY, MINING_CROSSING_SETTINGS_KEY, MINING_ORIGIN_SETTINGS_KEY, MINING_AGE_SETTINGS_KEY, MINING_ADX_SETTINGS_KEY, MINING_ADX_ATR_SETTINGS_KEY, MINING_POINT_SETTINGS_KEY, MINING_DURATION_SETTINGS_KEY, MINING_HOURLY_ADX_SETTINGS_KEY, MINING_HOURLY_BELOW_SETTINGS_KEY, MINING_ATR_PCT_SETTINGS_KEY, MINING_ATR_HIGH_SETTINGS_KEY,MINING_MEMORY_SETTINGS_KEY]);
  const saved = readMiningSettings(userId, true);
  if (saved) return saved;
  await hydrate(MINING_STATE_KEYS);
  return readMiningSettings(userId, true) ?? initialMiningSettings(readMiningState({ userId, persistPresetUpgrade: false }), capture);
}

export function saveMiningSettings(settings: FishMiningSettings, userId = getUserId()) {
  const prefix = getUserPrefix(userId);
  const key = hasMemory5(settings.scan.razors) || readPersistedStateRaw(prefix+MINING_MEMORY_SETTINGS_KEY)!==null ? MINING_MEMORY_SETTINGS_KEY : hasAtrHigh(settings.scan.razors) || readPersistedStateRaw(prefix+MINING_ATR_HIGH_SETTINGS_KEY)!==null ? MINING_ATR_HIGH_SETTINGS_KEY
    : hasAtrPct(settings.scan.razors) || readPersistedStateRaw(prefix+MINING_ATR_PCT_SETTINGS_KEY)!==null ? MINING_ATR_PCT_SETTINGS_KEY
    : hasHourlyBelow(settings.scan.razors) || readPersistedStateRaw(prefix+MINING_HOURLY_BELOW_SETTINGS_KEY)!==null ? MINING_HOURLY_BELOW_SETTINGS_KEY
    : hasHourlyAdx(settings.scan.razors) || readPersistedStateRaw(prefix+MINING_HOURLY_ADX_SETTINGS_KEY)!==null ? MINING_HOURLY_ADX_SETTINGS_KEY
    : settings.rules.some(r=>r.crossing?.version===DURATION_VERSION) || readPersistedStateRaw(prefix+MINING_DURATION_SETTINGS_KEY)!==null ? MINING_DURATION_SETTINGS_KEY
    : settings.rules.some(r=>r.crossing?.version===POINT_CROSSING_VERSION) || readPersistedStateRaw(prefix+MINING_POINT_SETTINGS_KEY)!==null ? MINING_POINT_SETTINGS_KEY
    : hasAdxAtrRazor(settings.scan.razors) || readPersistedStateRaw(prefix+MINING_ADX_ATR_SETTINGS_KEY)!==null ? MINING_ADX_ATR_SETTINGS_KEY
    : hasAdxRazor(settings.scan.razors) || settings.rules.some(r=>r.originCrossing?.version==='fish-origin-crossing-v3') || readPersistedStateRaw(prefix+MINING_ADX_SETTINGS_KEY)!==null ? MINING_ADX_SETTINGS_KEY
    : settings.rules.some(r=>r.originCrossing?.version==='fish-origin-crossing-v2') || readPersistedStateRaw(prefix+MINING_AGE_SETTINGS_KEY)!==null ? MINING_AGE_SETTINGS_KEY
    : settings.rules.some(r=>r.originCrossing) || readPersistedStateRaw(prefix+MINING_ORIGIN_SETTINGS_KEY)!==null ? MINING_ORIGIN_SETTINGS_KEY
    : settings.rules.some(r=>r.crossing) || readPersistedStateRaw(prefix+MINING_CROSSING_SETTINGS_KEY)!==null ? MINING_CROSSING_SETTINGS_KEY
    : usesMiningCounts(settings) || readPersistedStateRaw(prefix+MINING_COUNT_SETTINGS_KEY)!==null ? MINING_COUNT_SETTINGS_KEY : settings.scan.razors?.version==='capture-razors-v2' || readPersistedStateRaw(prefix + MINING_BAND_SETTINGS_KEY) !== null
    ? MINING_BAND_SETTINGS_KEY : settings.scan.razors || readPersistedStateRaw(prefix + MINING_RAZOR_SETTINGS_KEY) !== null
    ? MINING_RAZOR_SETTINGS_KEY : settings.scan.flow || settings.scan.exclusions?.length || readPersistedStateRaw(prefix + MINING_EXCLUSION_SETTINGS_KEY) !== null
    ? MINING_EXCLUSION_SETTINGS_KEY : MINING_SETTINGS_KEY;
  writePersistedStateRaw(prefix + key, JSON.stringify(settings));
  if (userId) queueSimStatePush(userId, key, settings);
}

export function initialMiningSettings(state: FishMiningState, capture: FishScanSelection): FishMiningSettings {
  return structuredClone({
    target: state.target,
    rules: state.rules.length ? state.rules : currentDefaultRules(),
    selection: (state.selection as FishScanSelection | undefined) ?? capture,
    stepMs: state.stepMs,
    scan: state.scan ?? {
      combination: MINING_COMBINATION, downwardWick: readFishDownwardWick(), lookbackHours: null,
      turnover: { enabled: true, floors: FISH_TURNOVER_FLOORS.map(floor => ({ ...floor })) },
    },
  });
}

function miningRulesFromCards(cards: readonly FishCard[]): FishMiningSettings['rules'] {
  return cards.map(({ id, featureId, pref, enabled }) => ({
    id, featureId, statistic: pref.statistic ?? '结果', threshold: pref.threshold,...(pref.originCrossing?{originCrossing:pref.originCrossing}:{}),...(pref.crossing?{crossing:pref.crossing}:{}),...(pref.count?{count:pref.count}:{}), direction: pref.direction, enabled, ...(pref.time?{time:pref.time}:{}),
  }));
}

export function copyCaptureToMining(settings: FishMiningSettings, selection: FishScanSelection): FishMiningSettings {
  const cards=readFishCards(), profile=readFishAccountSettings(), razors=profile?.razors;
  const rules = miningRulesFromCards(cards);
  // 批量旧版只带逐卡绑定。使用新增剃刀的角色必须一并复制，否则会漏掉信号时刻的拦截。
  const roles=profile?.roles?.some(role=>role.razorId && razors?.plans.some(plan=>
    plan.id===role.razorId && (hasAtrHigh({plans:[plan]})||hasAtrPct({plans:[plan]})||hasHourlyBelow({plans:[plan]})||hasHourlyAdx({plans:[plan]})||hasAdxRazor({plans:[plan]})||hasStudy({plans:[plan]})||hasRangeGate({plans:[plan]})))) ? structuredClone(profile.roles) : undefined;
  if(roles)rules.forEach((rule,i)=>{rule.role=cards[i].role??roles[0].id;});
  return {
    ...settings, selection: structuredClone(selection), rules: rules.length ? rules : settings.rules,
    scan: {
      ...(roles?{roles,...(profile?.roleJoin?{roleJoin:profile.roleJoin}:{})}:{}),
      combination: readFishCombination(), downwardWick: readFishDownwardWick(),
      ...(razors?{razors:structuredClone(razors)}:{}),
      ...captureFlowFields(readFishAccountSettings()?.flow), exclusions: readCaptureExclusions(), turnover: readCaptureTurnoverSettings(), lookbackHours: readFishLookback(),
    },
  };
}

export function copyHitRateToMining(settings: FishMiningSettings): FishMiningSettings {
  const { cards, combination, selection, downwardWick, turnover, window } = readSavedFishHitRateSettings();
  return {
    ...settings, rules: miningRulesFromCards(cards), selection,
    scan: { combination, downwardWick, turnover, lookbackHours: validateFishHitRateWindow(window) },
  };
}

export function continuousMiningSettings(settings: FishMiningSettings): FishMiningSettings {
  const {lookbackHours}=settings.scan;
  const stepMs=Math.round(validateFishLookback(lookbackHours??FISH_DEFAULT_LOOKBACK_HOURS)*HOUR_MS);
  if(stepMs<MINUTE_MS)throw new Error('每档回看至少为 1 分钟');
  return { ...settings, stepMs, scan: {
    ...settings.scan, continuous:true, linkedLookback:lookbackHours===null?undefined:true,
    lookbackHours:lookbackHours===null?null:stepMs/HOUR_MS,
  }};
}

export function miningAnchorLookbackHours(state: FishMiningState, anchorMs: number): number | null {
  const scan=state.scan;
  if(!scan||scan.lookbackHours===null) return null;
  if(scan.linkedLookback&&state.lastAnchorMs!=null&&state.lastAnchorMs<anchorMs) {
    return Math.min(scan.lookbackHours,(anchorMs-state.lastAnchorMs)/HOUR_MS);
  }
  return scan.lookbackHours;
}

export function buildConfiguredMiningScan(settings: FishMiningSettings, defs: readonly DeepDigFeatureDef[], lookbackHours=settings.scan.lookbackHours) {
  if (!Number.isSafeInteger(settings.target) || settings.target <= 0) throw new Error('目标条数必须是正整数');
  if (!Number.isSafeInteger(settings.stepMs) || settings.stepMs < MINUTE_MS || settings.stepMs > 8784 * HOUR_MS) {
    throw new Error('挖掘推进设置无效，请重新开始一轮');
  }
  if (settings.scan.lookbackHours !== null) validateFishLookback(settings.scan.lookbackHours);
  const downwardWick = validateFishDownwardWick(settings.scan.downwardWick);
  const turnover = validateFishTurnoverSettings(settings.scan.turnover);
  if (!settings.selection.exchanges.length) throw new Error('请至少选择一家交易所');
  if (!settings.rules.some(rule => rule.enabled !== false)) throw new Error('请启用至少一个挖掘算法');
  if (!schema.safeParse(settings).success) throw new Error('批量捕捞设置无效，请检查输入');
  const enabled = settings.rules.filter(rule => rule.enabled !== false);
  const missing = enabled.find(rule => !defs.some(def => def.id === rule.featureId));
  if (missing) throw new Error(`挖掘算法 ${missing.featureId} 已不可用`);
  const result = buildFishScanSettings({
    roles:settings.scan.roles, roleJoin:settings.scan.roleJoin, razors:settings.scan.razors, flow:settings.scan.flow, cards: miningCards(enabled), defs, combination: settings.scan.combination, selection: settings.selection, time: '',
    lookbackHours, downwardWick, turnoverFloors: turnover.enabled ? turnover.floors : [],
  });
  if (!result.settings) throw new Error(result.error);
  return settings.scan.exclusions ? { ...result.settings, exclusions: settings.scan.exclusions } : result.settings;
}
