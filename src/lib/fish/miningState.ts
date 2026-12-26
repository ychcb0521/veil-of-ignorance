/**
 * 持续挖掘的状态类型、默认值与合并规则。单独成文件、不引任何重模块：
 * 云端同步层（simStateSync）水化时要用 mergeMiningStates，不能因此把捕捞 / 特征计算整串拉进启动路径。
 */
import type { FishDownwardWick } from './downwardWick';
import type { FishTurnoverSettings } from './turnoverSettings';
import type { AdditionMetricTime } from './qualityAdditionMetric';
import { FISH_DEFAULT_RULES, MINING_PRESET_REVISION } from './defaultRules';
import { CAPTURE_CONTINUITY_192H_VERSION, CAPTURE_CONTINUITY_VERSION, CURRENT_CAPTURE_CONTINUITY, validateContinuityGapHours, mergeCaptureSeen, normalizeCaptureSeen, type CaptureContinuityVersion, type CaptureSeen } from './captureContinuity';
export const MINING_START_MS = Date.parse('2026-04-01T00:00:00+08:00');
export const MINING_STEP_MS = 12 * 3_600_000;
export const MINING_DEFAULT_TARGET = 1000;
export interface FishMiningRule { role?:string; originCrossing?:import('./crossing').OriginCrossing<string>; crossing?:import('./crossing').Crossing<string>; count?:string; id: string; featureId: string; statistic: string; threshold: string; direction?: '>' | '<'; enabled?: boolean; time?:AdditionMetricTime }
export interface FishMiningScanConfig {
  roles?:import('./sniffRoles').FishSniffRole[];
  roleJoin?:'and';
  razors?: import('./captureRazors').RazorBook;
  flow?: import('./captureFlowSettings').CaptureFlowSettings;
  exclusions?: import('./captureExclusions').CaptureExclusions;
  combination: 'and' | 'or';
  downwardWick: FishDownwardWick;
  turnover: FishTurnoverSettings;
  lookbackHours: number | null;
  continuous?: true;
  /** Explicit lookback sets the full stride; the last bounded window covers only the remainder. */
  linkedLookback?: true;
}
export interface FishMiningState {
  version: 1; enabled: boolean; startMs: number; stepMs: number;
  /** Explicitly ended by the user. Only a new round can clear this flag. */
  stopped?: true;
  /** Inclusive last scan anchor, only set by explicit bounded restarts. */
  endMs?: number;
  /** Absent on rounds created before explicit restarts were supported. */
  round?: { id: string; startedAt: number };
  /** 下一档要扫的锚点（扫完才前进；被打断或出错就原地重试）。 */
  cursorMs: number;
  target: number; mined: number; anchorsDone: number;
  /** 历史入舱键用于恢复与计数。连续性只比较上一有效档，不以全部历史排重。 */
  minedKeys: string[];
  /** Absence means a legacy checkpoint. An empty array is a completed empty round. */
  lastTargets?: string[];
  /** capture-continuity-12h-v1：标的 → 最近命中的锚点时间；旧页面不认识此项，原样带回。 */
  lastSeen?: CaptureSeen;
  /** 本轮冻结的连续性口径；没有＝1194 起的 capture-continuity-12h-v1。新开的轮次为 capture-continuity-192h-v1。 */
  continuity?: CaptureContinuityVersion;
  /** 在新一轮首次开始或重开时从捕捞设置冻结。旧轮次未设置时仍按原版本判定。 */
  continuityGapHours?: number;
  /** capture-continuity-192h-v1：标的 → 最近命中的锚点时间。单独存放，旧页面按 12 小时修剪 lastSeen 时碰不到它。 */
  chainSeen?: CaptureSeen;
  /** 开始挖掘时冻结的默认算法与阈值；之后改默认不影响这一轮实验。 */
  rules: FishMiningRule[];
  /** 开始时冻结的捕捞范围（交易所等）；没冻结过就用当前的。 */
  selection?: { exchanges: string[]; includeDuplicates: boolean; includeUsStocks?: boolean };
  scan?: FishMiningScanConfig;
  lastAnchorMs: number | null; lastRunAt: number | null; lastError: string;
  /** 最后一次保存的时刻：合并两份时，开关、目标等设置取较新的那份。 */
  savedAt?: number;
  /** Persist recovery state so refresh cannot bypass a retry delay or hide its cause. */
  retryAt?: number | null; retryCount?: number; lastErrorAt?: number | null;
  errorKind?: 'configuration' | 'transient';
  ruleRepairs?: string[];
  /** 用户明确废除旧五项条件：升级一次，此后保留本版中的手动编辑。 */
  presetRevision?: number;
}
/** 云端同步用的逻辑键（实际存储键是 sim_<uid>_fish-mining.v1）。 */
export const MINING_LOGICAL_KEY = 'fish-mining.v1';
// Explicit restarts use a separate slot so open older builds cannot advance a new round.
export const MINING_ROUND_LOGICAL_KEY = 'fish-mining.v2';
// Older tabs cannot enforce an end time, so bounded rounds use their own slot.
export const MINING_RANGE_LOGICAL_KEY = 'fish-mining.v3';
// Independently configured rounds are readable only by clients that apply their settings.
export const MINING_CONFIGURED_ROUND_KEY = 'fish-mining.v4';
// A previous client cannot run a round with indicator time overrides.
export const MINING_TIMED_ROUND_KEY = 'fish-mining.v5';
// Older clients cannot honor the shortened final window of a linked round.
export const MINING_LINKED_ROUND_KEY = 'fish-mining.v6';
// Older clients cannot resume these rounds using only the positive cards.
export const MINING_BAND_ROUND_KEY = 'fish-mining.v9';
export const MINING_RAZOR_ROUND_KEY = 'fish-mining.v8';
export const MINING_EXCLUSION_ROUND_KEY = 'fish-mining.v7';
// New rounds freeze the interval, including 12h by default. Older tabs must not advance them as 192h rounds.
export const MINING_MEMORY_ROUND_KEY = 'fish-mining.v23';
export const MINING_ATR_HIGH_ROUND_KEY = 'fish-mining.v22';
export const MINING_ATR_PCT_ROUND_KEY = 'fish-mining.v21';
export const MINING_HOURLY_BELOW_ROUND_KEY = 'fish-mining.v20';
export const MINING_HOURLY_ADX_ROUND_KEY = 'fish-mining.v19';
export const MINING_DURATION_ROUND_KEY = 'fish-mining.v18';
export const MINING_POINT_ROUND_KEY = 'fish-mining.v17';
export const MINING_ADX_ATR_ROUND_KEY = 'fish-mining.v16';
export const MINING_ADX_ROUND_KEY = 'fish-mining.v15';
export const MINING_AGE_ROUND_KEY = 'fish-mining.v14';
export const MINING_ORIGIN_ROUND_KEY = 'fish-mining.v13';
export const MINING_CROSSING_ROUND_KEY = 'fish-mining.v12';
export const MINING_COUNT_ROUND_KEY = 'fish-mining.v11';
export function usesMiningCounts(state:Pick<FishMiningState,'rules'|'scan'>) {
  return state.rules.some(r=>r.count!=null) || state.scan?.exclusions?.some(r=>r.indicator?.triggerCount)
    || state.scan?.razors?.plans.some(p=>p.rules.some(r=>r.indicator?.triggerCount));
}
export const MINING_GAP_ROUND_KEY = 'fish-mining.v10';
export const MINING_STATE_KEYS = [
  MINING_MEMORY_ROUND_KEY, MINING_ATR_HIGH_ROUND_KEY, MINING_ATR_PCT_ROUND_KEY, MINING_HOURLY_BELOW_ROUND_KEY, MINING_HOURLY_ADX_ROUND_KEY, MINING_DURATION_ROUND_KEY, MINING_POINT_ROUND_KEY, MINING_ADX_ATR_ROUND_KEY, MINING_ADX_ROUND_KEY, MINING_AGE_ROUND_KEY, MINING_ORIGIN_ROUND_KEY, MINING_CROSSING_ROUND_KEY, MINING_COUNT_ROUND_KEY, MINING_GAP_ROUND_KEY, MINING_BAND_ROUND_KEY, MINING_RAZOR_ROUND_KEY, MINING_EXCLUSION_ROUND_KEY,
  MINING_LINKED_ROUND_KEY, MINING_TIMED_ROUND_KEY, MINING_CONFIGURED_ROUND_KEY,
  MINING_RANGE_LOGICAL_KEY, MINING_ROUND_LOGICAL_KEY, MINING_LOGICAL_KEY,
] as const;
export const MINING_LEASE_LOGICAL_KEY = 'fish-mining-lease.v1';
export const newMiningState = (): FishMiningState => ({ version: 1, enabled: false, startMs: MINING_START_MS, stepMs: MINING_STEP_MS, cursorMs: MINING_START_MS,
  target: MINING_DEFAULT_TARGET, mined: 0, anchorsDone: 0, minedKeys: [], rules: [], presetRevision: MINING_PRESET_REVISION, lastAnchorMs: null, lastRunAt: null, lastError: '', retryAt: null, retryCount: 0, lastErrorAt: null, continuity: CURRENT_CAPTURE_CONTINUITY });
/** 读进来的值不可信（旧版本、云端、坏数据）：不像挖掘状态就返回 null。 */
export function normalizeMiningState(x: unknown): FishMiningState | null {
  const v = x as Partial<FishMiningState> | null;
  if (!v || typeof v !== 'object' || v.version !== 1 || !Number.isFinite(v.cursorMs) || !Array.isArray(v.minedKeys)) return null;
  const base = newMiningState();
  const upgrade = (v.presetRevision ?? 0) < MINING_PRESET_REVISION;
  const normalized = { ...base, ...v, version: 1, enabled: !!v.enabled && v.stopped !== true, stopped: v.stopped === true ? true : undefined, target: Number.isInteger(v.target) && v.target! > 0 ? v.target! : base.target,
    round: typeof v.round?.id === 'string' && v.round.id && Number.isFinite(v.round.startedAt) ? v.round : undefined,
    lastTargets: Array.isArray(v.lastTargets) && v.lastTargets.every(k=>typeof k==='string') ? v.lastTargets : undefined,
    lastSeen: normalizeCaptureSeen(v.lastSeen),
    continuity: v.continuity === CAPTURE_CONTINUITY_192H_VERSION || v.continuity === CAPTURE_CONTINUITY_VERSION ? v.continuity : undefined,
    chainSeen: normalizeCaptureSeen(v.chainSeen),
    minedKeys: v.minedKeys.filter((k): k is string => typeof k === 'string'),
    rules: Array.isArray(v.rules) ? v.rules : [], lastError: typeof v.lastError === 'string' ? v.lastError : '',
    retryAt: v.stopped !== true && Number.isFinite(v.retryAt) && v.retryAt! > 0 ? v.retryAt : null,
    retryCount: Number.isInteger(v.retryCount) && v.retryCount! > 0 ? Math.min(v.retryCount!,100) : 0,
    lastErrorAt: Number.isFinite(v.lastErrorAt) && v.lastErrorAt! > 0 ? v.lastErrorAt : null,
    errorKind: v.errorKind === 'configuration' || v.errorKind === 'transient' ? v.errorKind : undefined } as FishMiningState;
  if (v.continuityGapHours !== undefined) {
    try {
      if (normalized.continuity !== CAPTURE_CONTINUITY_192H_VERSION) throw new Error();
      validateContinuityGapHours(v.continuityGapHours);
    } catch {
      return { ...normalized, enabled: false, lastError: '本轮连续间隔无效，请重新开始批量捕捞', errorKind: 'configuration' };
    }
  }
  if(v.endMs!==undefined&&(!Number.isFinite(v.startMs)||!Number.isFinite(v.endMs)||v.endMs<=v.startMs!))return {...normalized,enabled:false,lastError:'批量捕捞的扫描区间无效，请重新设置起止时间',errorKind:'configuration'};
  if (!upgrade) return normalized;
  return { ...normalized, presetRevision: MINING_PRESET_REVISION, rules: FISH_DEFAULT_RULES.map(rule=>({...rule})),
    ruleRepairs: ['已替换为四项默认条件，旧挖掘要求已废除；已有进度和历史结果保留'],
    ...(normalized.errorKind === 'configuration' ? { lastError:'', errorKind:undefined, retryAt:null, retryCount:0, lastErrorAt:null } : {}) };
}
/**
 * 两份挖掘状态合并（本机与云端、两台设备）：先选最新一轮，同一轮内进度只进不退。
 * 游标、已扫档数、最后一档取挖得更远的那份；挖过的信号取并集；开关、目标、冻结的算法取较新保存的那份。
 */
export function mergeMiningStates(localRaw: unknown, remoteRaw: unknown): FishMiningState | unknown {
  const a = normalizeMiningState(localRaw), b = normalizeMiningState(remoteRaw);
  if (!a || !b) return a ?? b ?? localRaw ?? remoteRaw;
  if (a.round?.id !== b.round?.id) {
    if (!a.round) return b;
    if (!b.round) return a;
    if (a.round.startedAt !== b.round.startedAt) return a.round.startedAt > b.round.startedAt ? a : b;
    return a.round.id > b.round.id ? a : b;
  }
  const settings = (b.savedAt ?? 0) > (a.savedAt ?? 0) ? b : a;
  const far = a.cursorMs === b.cursorMs
    ? (a.lastTargets && !b.lastTargets ? a : b.lastTargets && !a.lastTargets ? b : settings)
    : b.cursorMs > a.cursorMs ? b : a;
  const failure = a.cursorMs === b.cursorMs ? settings : far;
  const minedKeys = [...new Set([...a.minedKeys, ...b.minedKeys])];
  const stopped = a.stopped || b.stopped;
  return { ...settings, ...(stopped ? {stopped, enabled: false} : {}), cursorMs: far.cursorMs, anchorsDone: Math.max(a.anchorsDone, b.anchorsDone), lastAnchorMs: far.lastAnchorMs, lastTargets: far.lastTargets, lastSeen: far.lastSeen ?? (far === a ? b : a).lastSeen,
    // 同一轮的间隔不随账号设置修改，缺字段的副本也不能覆盖已冻结的值。
    ...(a.continuityGapHours !== undefined || b.continuityGapHours !== undefined
      ? { continuity: CAPTURE_CONTINUITY_192H_VERSION, continuityGapHours: settings.continuityGapHours ?? a.continuityGapHours ?? b.continuityGapHours }
      : {}),
    // 两台设备各自扫过的档都算，同一标的取较晚命中。
    chainSeen: mergeCaptureSeen(a.chainSeen, b.chainSeen),
    lastRunAt: Math.max(a.lastRunAt ?? 0, b.lastRunAt ?? 0) || null, lastError: failure.lastError, retryAt: stopped ? null : failure.retryAt, retryCount: failure.retryCount, lastErrorAt: failure.lastErrorAt, errorKind: failure.errorKind,
    rules: settings.rules.length ? settings.rules : far.rules, selection: settings.selection ?? far.selection,
    minedKeys, mined: Math.max(a.mined, b.mined, minedKeys.length), savedAt: Math.max(a.savedAt ?? 0, b.savedAt ?? 0) || undefined };
}

export function nextMiningAnchor(state: FishMiningState, anchorMs: number): number {
  const next = anchorMs + state.stepMs;
  return state.scan?.continuous && state.endMs != null && anchorMs < state.endMs
    ? Math.min(next, state.endMs)
    : next;
}

export const MINING_RETRY_MS = 2 * 60_000;
export const MINING_STALL_MS = 5 * 60_000;
export function miningFailureState(state: FishMiningState, message: string, at: number, kind: 'configuration' | 'transient'): FishMiningState {
  const retryCount = (state.retryCount ?? 0) + 1;
  return {...state,lastError:message,lastErrorAt:at,errorKind:kind,retryCount,
    retryAt:kind==='configuration'?null:at+Math.min(15*60_000,MINING_RETRY_MS*2**Math.min(retryCount-1,4))};
}
