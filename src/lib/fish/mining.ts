import { DURATION_VERSION, POINT_CROSSING_VERSION } from './crossing';
/**
 * 「比较探测」的持续挖掘：按默认探测算法与阈值（开始时冻结），从 2026-04-01 00:00（UTC+8）起每半天扫一档，
 * 挖到的鱼直接入「鱼舱」并进「鱼质量」。先挖到目标条数（默认 1000）为止；追上现在之后，每过半天自动再扫一档。
 * 【用户要求】2026-10-26「先用当前默认算法和对应阈值挖掘信号（先挖掘1000个）……设置成能够动态持续挖掘的流程。
 * 时间就从2026年4月1号0点开始，半天挖掘一次。挖掘出的信号同时归入鱼舱和鱼质量中。」
 * 状态按账号存本机，并推一份到云端（同一轮内合并取挖得更远的那份，见 mergeMiningStates）。
 * 【用户要求】2026-10-26「自动挖掘可以记住上次挖掘到那个时间点了。下次点开时，能够按照时间顺序接上」——
 * 以前只存本机，登录时云端补推的旧快照会在下次打开时把本机进度盖回去；现在每次保存都推云，
 * 并且鱼舱里已挖到的鱼（带 mined.anchorMs）也能反推进度，状态丢了也从最后挖到的那一档往后接。
 */
import type { FishCard } from '@/components/FishAlgorithmCard';
import { fishStatistics } from './algorithm';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { CUSTOM_RESEARCH_INDICATORS, researchSeriesNames } from '@/lib/researchIndicators';
import type { TradeSignal } from '@/lib/signalLibrary';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { queueSimStatePush } from '@/lib/simStateSync';
import { readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { FISH_DEFAULT_RULES } from './defaultRules';
import { CAPTURE_CONTINUITY_192H_VERSION, CAPTURE_CONTINUITY_VERSION, LEGACY_CONTINUITY_GAP_HOURS, captureTarget, continuousTargetsFor, newOccurrence, nextCaptureSeen, nextCaptureTargets, nextSeenFor } from './captureContinuity';
import { signalTimeKey } from '@/lib/signalLibrary';
import type { FishProgress } from '@/lib/fishScanner';
import { fishCatchKey } from './records';
import {hasMemory5,hasAtrHigh,hasAtrPct,hasHourlyBelow,hasHourlyAdx,hasAdxAtrRazor,hasAdxRazor} from './razorLimits';
import { MINING_MEMORY_ROUND_KEY, MINING_ATR_HIGH_ROUND_KEY, MINING_ATR_PCT_ROUND_KEY, MINING_HOURLY_BELOW_ROUND_KEY, MINING_HOURLY_ADX_ROUND_KEY, MINING_DURATION_ROUND_KEY, MINING_POINT_ROUND_KEY, MINING_ADX_ATR_ROUND_KEY, MINING_ADX_ROUND_KEY, MINING_AGE_ROUND_KEY, MINING_ORIGIN_ROUND_KEY, MINING_CROSSING_ROUND_KEY, MINING_COUNT_ROUND_KEY, usesMiningCounts, MINING_STATE_KEYS, MINING_GAP_ROUND_KEY, MINING_CONFIGURED_ROUND_KEY, MINING_TIMED_ROUND_KEY, MINING_LINKED_ROUND_KEY, MINING_BAND_ROUND_KEY, MINING_RAZOR_ROUND_KEY, MINING_EXCLUSION_ROUND_KEY, MINING_LEASE_LOGICAL_KEY, MINING_LOGICAL_KEY, MINING_ROUND_LOGICAL_KEY, MINING_RANGE_LOGICAL_KEY, normalizeMiningState, newMiningState, nextMiningAnchor, type FishMiningRule, type FishMiningState } from './miningState';
export * from './miningState';

export const miningKey = (logicalKey = MINING_LOGICAL_KEY) => `${getUserPrefix()}${logicalKey}`;
const leaseKey = () => `${getUserPrefix()}${MINING_LEASE_LOGICAL_KEY}`;
export const currentDefaultRules = (): FishMiningRule[] => FISH_DEFAULT_RULES.map(r => ({ ...r }));

export function readMiningState({ userId = getUserId(), persistPresetUpgrade = true } = {}): FishMiningState {
  for (const logicalKey of MINING_STATE_KEYS) {
    try {
      const raw = JSON.parse(readPersistedStateRaw(getUserPrefix(userId) + logicalKey) ?? 'null');
      const state = normalizeMiningState(raw);
      if (!state || (logicalKey !== MINING_LOGICAL_KEY && !state.round) || ([MINING_BAND_ROUND_KEY, MINING_RAZOR_ROUND_KEY, MINING_EXCLUSION_ROUND_KEY, MINING_LINKED_ROUND_KEY,MINING_TIMED_ROUND_KEY,MINING_CONFIGURED_ROUND_KEY].includes(logicalKey) && !state.scan)) continue;
      // Persist and sync the one-time replacement; otherwise old saved configuration errors return on refresh.
      if (persistPresetUpgrade && raw.presetRevision !== state.presetRevision) saveMiningState(state);
      return state;
    } catch { /* Try the next slot. */ }
  }
  return newMiningState();
}
export function saveMiningState(state: FishMiningState, now = Date.now()): void {
  const value = { ...state, savedAt: now };
  const logicalKey = state.round && (hasMemory5(state.scan?.razors)||readPersistedStateRaw(miningKey(MINING_MEMORY_ROUND_KEY))!=null) ? MINING_MEMORY_ROUND_KEY : state.round && (hasAtrHigh(state.scan?.razors)||readPersistedStateRaw(miningKey(MINING_ATR_HIGH_ROUND_KEY))!=null) ? MINING_ATR_HIGH_ROUND_KEY
    : state.round && (hasAtrPct(state.scan?.razors)||readPersistedStateRaw(miningKey(MINING_ATR_PCT_ROUND_KEY))!=null) ? MINING_ATR_PCT_ROUND_KEY
    : state.round && (hasHourlyBelow(state.scan?.razors)||readPersistedStateRaw(miningKey(MINING_HOURLY_BELOW_ROUND_KEY))!=null) ? MINING_HOURLY_BELOW_ROUND_KEY
    : state.round && (hasHourlyAdx(state.scan?.razors)||readPersistedStateRaw(miningKey(MINING_HOURLY_ADX_ROUND_KEY))!=null) ? MINING_HOURLY_ADX_ROUND_KEY
    : state.round && (state.rules.some(r=>r.crossing?.version===DURATION_VERSION)||readPersistedStateRaw(miningKey(MINING_DURATION_ROUND_KEY))!=null) ? MINING_DURATION_ROUND_KEY
    : state.round && (state.rules.some(r=>r.crossing?.version===POINT_CROSSING_VERSION)||readPersistedStateRaw(miningKey(MINING_POINT_ROUND_KEY))!=null) ? MINING_POINT_ROUND_KEY
    : state.round && (hasAdxAtrRazor(state.scan?.razors)||readPersistedStateRaw(miningKey(MINING_ADX_ATR_ROUND_KEY))!=null) ? MINING_ADX_ATR_ROUND_KEY
    : state.round && (hasAdxRazor(state.scan?.razors)||state.rules.some(r=>r.originCrossing?.version==='fish-origin-crossing-v3')||readPersistedStateRaw(miningKey(MINING_ADX_ROUND_KEY))!=null) ? MINING_ADX_ROUND_KEY
    : state.round && (state.rules.some(r=>r.originCrossing?.version==='fish-origin-crossing-v2')||readPersistedStateRaw(miningKey(MINING_AGE_ROUND_KEY))!=null) ? MINING_AGE_ROUND_KEY
    : state.round && (state.rules.some(r=>r.originCrossing)||readPersistedStateRaw(miningKey(MINING_ORIGIN_ROUND_KEY))!=null) ? MINING_ORIGIN_ROUND_KEY
    : state.round && (state.rules.some(r=>r.crossing)||readPersistedStateRaw(miningKey(MINING_CROSSING_ROUND_KEY))!=null) ? MINING_CROSSING_ROUND_KEY
    : state.round && (usesMiningCounts(state)||readPersistedStateRaw(miningKey(MINING_COUNT_ROUND_KEY))!=null) ? MINING_COUNT_ROUND_KEY
    : state.round && state.continuityGapHours !== undefined ? MINING_GAP_ROUND_KEY
    : state.scan && state.round ? (
    state.scan.razors?.version==='capture-razors-v2' || readPersistedStateRaw(miningKey(MINING_BAND_ROUND_KEY))!=null ? MINING_BAND_ROUND_KEY :
    state.scan.razors || readPersistedStateRaw(miningKey(MINING_RAZOR_ROUND_KEY))!=null ? MINING_RAZOR_ROUND_KEY
    : state.scan.flow || state.scan.exclusions?.length || readPersistedStateRaw(miningKey(MINING_EXCLUSION_ROUND_KEY))!=null ? MINING_EXCLUSION_ROUND_KEY
    : state.scan.linkedLookback || readPersistedStateRaw(miningKey(MINING_LINKED_ROUND_KEY))!=null ? MINING_LINKED_ROUND_KEY
    : state.rules.some(r=>Object.keys(r.time??{}).length) || readPersistedStateRaw(miningKey(MINING_TIMED_ROUND_KEY))!=null ? MINING_TIMED_ROUND_KEY : MINING_CONFIGURED_ROUND_KEY)
    : state.endMs!=null&&state.round ? MINING_RANGE_LOGICAL_KEY : state.round ? MINING_ROUND_LOGICAL_KEY : MINING_LOGICAL_KEY;
  try { writePersistedStateRaw(miningKey(logicalKey), JSON.stringify(value)); } catch { /* 本机写不进时云端那份仍会更新 */ }
  try { const uid = getUserId(); if (uid) queueSimStatePush(uid, logicalKey, value); } catch { /* 同步失败只是换设备时接不上，本机照常 */ }
}
/**
 * 用鱼舱里已挖到的鱼校正进度：状态丢了、或被旧快照盖回去时，从最后挖到鱼的那一档往后接（按时间顺序，不重挖前面的档）。
 * 没有更远的鱼就原样返回同一个对象。
 */
export function reconcileMiningWithFish(state: FishMiningState, signals: readonly TradeSignal[]): FishMiningState {
  const mined = signals.filter(s => s.mined && s.mined.roundId === state.round?.id && Number.isFinite(s.mined.anchorMs));
  if (!mined.length) return state;
  const lastAnchor = Math.max(...mined.map(s => s.mined!.anchorMs));
  const seen = new Set(state.minedKeys), fresh = mined.map(fishCatchKey).filter(k => !seen.has(k) && (seen.add(k), true));
  const next = nextMiningAnchor(state, lastAnchor);
  if (next <= state.cursorMs && !fresh.length && (state.lastTargets || lastAnchor !== state.lastAnchorMs)) return state;
  const cursorMs = Math.max(state.cursorMs, next);
  const recoveredAnchors = state.scan?.continuous
    ? Math.ceil((lastAnchor - state.startMs) / state.stepMs) + 1
    : Math.round((cursorMs - state.startMs) / state.stepMs);
  const minedKeys = [...state.minedKeys, ...fresh];
  return { ...state, cursorMs, minedKeys, mined: Math.max(state.mined, minedKeys.length),
    anchorsDone: Math.max(state.anchorsDone, recoveredAnchors),
    lastTargets: lastAnchor > (state.lastAnchorMs ?? -Infinity) || (lastAnchor === state.lastAnchorMs && !state.lastTargets)
      ? [...new Set(mined.filter(s=>s.mined!.anchorMs===lastAnchor).map(captureTarget))] : state.lastTargets,
    lastAnchorMs: Math.max(state.lastAnchorMs ?? -Infinity, lastAnchor) };
}
/** 现在该扫的锚点：开着、没到目标、锚点已经过去；否则 null。 */
export function miningDueAnchor(s: FishMiningState, now: number): number | null {
  return s.enabled && s.mined < s.target && s.cursorMs <= now && (s.endMs==null||Number.isFinite(s.endMs)&&s.cursorMs<=s.endMs) ? s.cursorMs : null;
}
/** 冻结的规则拼成捕捞卡（旧规则默认启用，方向为 >）。 */
export function miningCards(rules: readonly FishMiningRule[]): FishCard[] {
  return rules.map(r => ({ ...(r.role?{role:r.role}:{}), id: r.id, featureId: r.featureId, enabled: r.enabled !== false, pref: { ...(r.originCrossing?{originCrossing:r.originCrossing}:{}),...(r.crossing?{crossing:r.crossing}:{}),...(r.count?{count:r.count}:{}),statistic: r.statistic, direction: r.direction ?? '>', threshold: r.threshold, constraints: [], ...(r.time?{time:r.time}:{}) } }));
}
/**
 * 一档扫完：对已合并的标的只记录连续命中的首档，其余作为鱼舱记录（不是新鱼、不发邮件），标上锚点；游标前进一档。
 * 超过目标的部分也收下（同一档的结果不拆开）。
 */
export function acceptMinedAnchor(state: FishMiningState, found: readonly TradeSignal[], anchorMs: number, now: number, progress?: FishProgress): { state: FishMiningState; added: TradeSignal[] } {
  if ((state.lastAnchorMs != null && anchorMs <= state.lastAnchorMs) || (progress && progress.status !== 'complete'))
    return { state, added: [] };
  // 同一标的距上次命中锚点不超过本轮冻结上限时只记首档。
  const continuity = state.continuity ?? CAPTURE_CONTINUITY_VERSION, chain = continuity === CAPTURE_CONTINUITY_192H_VERSION;
  const seenNow = chain ? state.chainSeen : state.lastSeen;
  const gapHours = chain && state.continuityGapHours !== LEGACY_CONTINUITY_GAP_HOURS ? state.continuityGapHours : undefined;
  const previous = new Set(continuousTargetsFor(continuity, seenNow, state.lastTargets, anchorMs, gapHours)), hits = new Set<string>(), added: TradeSignal[] = [];
  const history = new Set(state.minedKeys.map(k=>k.split('|',1)[0]));
  for (const raw of found) {
    const key = captureTarget(raw);
    if (hits.has(key)) continue;
    hits.add(key);
    if (previous.has(key)) continue;
    // A legacy cursor has no previous set. Do not manufacture a repeated catch
    // at the upgrade boundary. After the first observation only adjacency counts.
    const repeated = history.has(signalTimeKey(raw));
    // 小间隔下，回看窗口重叠可能重复命中完全相同的信号时间，仍只入一次。
    if (repeated && (gapHours !== undefined || (!state.lastTargets && !seenNow))) continue;
    const { freshCatch: _fresh, ...signal } = repeated ? newOccurrence(raw,'mine-'+anchorMs) : raw;
    const occurrence = state.round ? `${state.round.id}-${anchorMs}` : String(anchorMs);
    const mined = state.round ? { anchorMs, roundId: state.round.id } : { anchorMs };
    added.push({ ...signal, id: `${raw.id}|mine:${occurrence}`, fishArchive: { id: `mine-${occurrence}`, at: now }, caughtAt: now, mined });
  }
  const cursorMs = nextMiningAnchor(state, anchorMs);
  // lastSeen 照 12 小时写，供仍在用 1194 的页面读；192h 轮次另写 chainSeen。
  const lastSeen = nextCaptureSeen(state.lastSeen, state.lastTargets, hits, anchorMs);
  const chainSeen = chain ? nextSeenFor(continuity, state.chainSeen, state.lastTargets, hits, anchorMs, [], gapHours) : state.chainSeen;
  return { added, state: { ...state, ...(state.endMs != null && cursorMs > state.endMs ? { enabled: false } : {}), cursorMs, mined: state.mined + added.length, anchorsDone: state.anchorsDone + 1,
    // 旧页面只认上一档名单：照旧写本档命中（缺数据的市场沿用上一档）。
    lastSeen, chainSeen, lastTargets: nextCaptureTargets(state.lastTargets ?? [], hits, progress),
    minedKeys: [...state.minedKeys, ...added.map(fishCatchKey)], lastAnchorMs: anchorMs, lastRunAt: now, lastError: '', retryAt:null,retryCount:0,lastErrorAt:null,errorKind:undefined } };
}
/** 同一台电脑开着多个标签页时只让一个去挖。 */
export function takeMiningLease(owner: string, now: number, ttlMs = 180_000): boolean {
  try {
    const current = JSON.parse(readPersistedStateRaw(leaseKey()) ?? 'null') as { owner?: string; until?: number } | null;
    if (current && current.owner !== owner && (current.until ?? 0) > now) return false;
    writePersistedStateRaw(leaseKey(), JSON.stringify({ owner, until: now + ttlMs }));
    return (JSON.parse(readPersistedStateRaw(leaseKey()) ?? 'null') as { owner?: string } | null)?.owner === owner;
  } catch { return true; }
}
export function releaseMiningLease(owner: string): void {
  try { const current = JSON.parse(readPersistedStateRaw(leaseKey()) ?? 'null') as { owner?: string } | null; if (current?.owner === owner) writePersistedStateRaw(leaseKey(), JSON.stringify({ owner, until: 0 })); } catch { /* 到期自然失效 */ }
}

/** Charts already treat old DSP·a names as the same account series. Resolve only that documented rename. */
export function resolveMiningRuleAliases(rules: readonly FishMiningRule[], defs: readonly DeepDigFeatureDef[]): {rules: FishMiningRule[]; repairs:string[]} {
  const repairs:string[]=[];
  const next=rules.map((rule,i)=>{
    if(rule.featureId!=='drift-speed-z')return rule;
    const def=defs.find(d=>d.id===rule.featureId),indicator=CUSTOM_RESEARCH_INDICATORS.find(d=>d.featureId===rule.featureId);
    if(!def||!indicator)return rule;
    try{
      const names=new Set(fishStatistics(def).map(s=>s.name));
      if(names.has(rule.statistic)||researchSeriesNames(indicator,def.formula).core!=='a')return rule;
      const alias=({az:'a',avg_az:'avg_a',avg_az_2:'avg_a_2'} as Record<string,string>)[rule.statistic];
      if(!alias||!names.has(alias))return rule;
      repairs.push(`算法 ${i+1} 已兼容旧定义：${rule.statistic} → ${alias}，门槛 ${rule.threshold} 保持不变`);
      return {...rule,statistic:alias};
    }catch{return rule;}
  });
  return {rules:next,repairs};
}
