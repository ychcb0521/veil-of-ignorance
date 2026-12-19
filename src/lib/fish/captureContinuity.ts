import type { TradeSignal } from '@/lib/signalLibrary';
import type { FishProgress } from '@/lib/fishScanner';
import { readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';

// Same identity as the scanner's final per-instrument result. Neither route,
// algorithm, signal timestamp nor cutoff is part of the continuity test.
export const captureTarget = (s: TradeSignal) =>
  [s.exchange ?? 'binance', s.market ?? 'crypto', s.symbol].join('|');

export interface CaptureView {
  previous: string[];
  recaptured: string[];
  token: string;
  historical: boolean;
  current?: string[];
}

export function newOccurrence(s: TradeSignal, token: string): TradeSignal {
  return { ...s, fishOccurrence: token, id: s.id + '|run:' + token };
}

// Replaying a saved round or switching AND/OR only changes its presentation.
// Use its own prior set and occurrence tokens, never advance another round.
export function projectCaptures(rows: readonly TradeSignal[], view?: CaptureView) {
  if (!view) return [...rows];
  const seen = new Set(view.previous), repeated = new Set(view.recaptured);
  return rows.flatMap(s => {
    const key = captureTarget(s);
    if (seen.has(key)) return [];
    seen.add(key);
    return [repeated.has(key) ? newOccurrence(s, view.token) : s];
  });
}

export function nextCaptureTargets(previous: readonly string[], hits: Iterable<string>, result?: FishProgress) {
  const next = new Set(hits);
  const uncertain = new Set(result?.unresolvedMarkets);
  const unknownFailure = result && !result.unresolvedMarkets &&
    (result.counts?.failed || result.counts?.gap || result.counts?.readings || result.failedRequests);
  for (const key of previous) {
    const venue = key.split('|')[0] as keyof NonNullable<FishProgress['venues']>;
    const status = result?.venues?.[venue]?.status;
    if (unknownFailure || (result && result.status !== 'complete') || (status && status !== 'complete') || uncertain.has(key))
      next.add(key);
  }
  return [...next];
}

/**
 * capture-continuity-12h-v1：同一标的两次命中之间间断不超过 12 小时，都算同一段连续捕捞，只记首次。
 * 【用户要求】2026-12-17「去改捕捞那里连续性问题，中间间断不超过12小时的，都属于同一个。」
 * 间断按轮次时间算（实时＝本轮开始时间，历史与批量＝锚点时间）：距上次命中超过 12 小时，才可重新入新鱼。
 */
export const CAPTURE_CONTINUITY_VERSION = 'capture-continuity-12h-v1';
export const CAPTURE_CONTINUITY_GAP_MS = 12 * 60 * 60_000;
/** 标的 → 最近一次命中的轮次时间。 */
export type CaptureSeen = Record<string, number>;

export function normalizeCaptureSeen(value: unknown): CaptureSeen | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const rows = Object.entries(value as Record<string, unknown>).filter((row): row is [string, number] => typeof row[1] === 'number' && Number.isFinite(row[1]));
  return Object.fromEntries(rows);
}
/** 本轮仍算连续的标的：12 小时内命中过的；上一档名单（旧页面只写这一份）也一律算。 */
export function continuousCaptureTargets(seen: CaptureSeen | undefined, legacy: readonly string[] | undefined, at: number): string[] {
  return continuousTargetsFor(CAPTURE_CONTINUITY_VERSION, seen, legacy, at);
}
/** 本轮之后的记录：命中的记为本轮时间；未命中（含缺数据、取消）的保留原时间，超过 12 小时的移除；确认持仓的打断。 */
export function nextCaptureSeen(seen: CaptureSeen | undefined, legacy: readonly string[] | undefined, hits: Iterable<string>, at: number,
  held: Iterable<string> = []): CaptureSeen {
  // 上一档名单没有时间（升级边界或旧页面刚跑过）：按本轮时间记入，之后按 12 小时计。
  return nextSeenFor(CAPTURE_CONTINUITY_VERSION, seen, legacy, hits, at, held);
}

/**
 * capture-continuity-192h-v1：同一标的两次命中之间间断不超过设定时长（旧轮次 192 小时，含端点），都算同一段连续捕捞，只记首次。
 * 【用户要求】2026-12-17「断档不超过 96 小时都算连续（链式，每次命中重新计时，信号时间记首次命中）」；2026-12-18「96小时改成192小时」。
 * 96h 版未上线，直接定为 192h-v1，不保留 96h-v1。
 * 实时与批量共用 captureGapContinues 判定，计时都按扫描轮次时间（实时＝本轮开始时间，历史与批量＝锚点时间）。
 * 12h-v1 的实现与存档键原样保留：1194 及更早的页面、和 1194 开始的批量轮次仍按 12 小时。
 */
export const CAPTURE_CONTINUITY_192H_VERSION = 'capture-continuity-192h-v1';
/** 新入口显式传入 12 小时，未带间隔的 192h-v1 旧轮次和旧调用仍按 192 小时。 */
export const DEFAULT_CONTINUITY_GAP_HOURS = 12;
export const LEGACY_CONTINUITY_GAP_HOURS = 192;
export const MAX_CONTINUITY_GAP_HOURS = 8784;
export const CAPTURE_CONTINUITY_192H_GAP_MS = LEGACY_CONTINUITY_GAP_HOURS * 3_600_000;
export function validateContinuityGapHours(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_CONTINUITY_GAP_HOURS)
    throw new Error(`连续间隔请输入 0 至 ${MAX_CONTINUITY_GAP_HOURS} 之间的小时数`);
  return value;
}
export type CaptureContinuityVersion = typeof CAPTURE_CONTINUITY_VERSION | typeof CAPTURE_CONTINUITY_192H_VERSION;
export const CURRENT_CAPTURE_CONTINUITY: CaptureContinuityVersion = CAPTURE_CONTINUITY_192H_VERSION;
export const captureContinuityGapMs = (version: CaptureContinuityVersion, gapHours?: number) =>
  version === CAPTURE_CONTINUITY_192H_VERSION
    ? validateContinuityGapHours(gapHours ?? LEGACY_CONTINUITY_GAP_HOURS) * 3_600_000
    : CAPTURE_CONTINUITY_GAP_MS;
/** 唯一的间断判定：距上次命中的轮次时间不超过间断上限（含端点）即仍连续。 */
export const captureGapContinues = (last: number, at: number, gapMs: number) => Math.abs(at - last) <= gapMs;
// 自定义间隔下，只有尚无时间记录时才从旧名单迁移。否则旧名单会让过期或已被持仓打断的命中复活。
function legacyTargets(version: CaptureContinuityVersion, seen: CaptureSeen | undefined, legacy: readonly string[] | undefined, gapHours?: number) {
  const custom = version === CAPTURE_CONTINUITY_192H_VERSION && (gapHours ?? LEGACY_CONTINUITY_GAP_HOURS) !== LEGACY_CONTINUITY_GAP_HOURS;
  return custom && seen !== undefined ? [] : legacy ?? [];
}
export function continuousTargetsFor(version: CaptureContinuityVersion, seen: CaptureSeen | undefined, legacy: readonly string[] | undefined, at: number,
  gapHours?: number): string[] {
  const gap = captureContinuityGapMs(version, gapHours), keys = new Set<string>();
  for (const [key, last] of Object.entries(seen ?? {})) if (captureGapContinues(last, at, gap)) keys.add(key);
  for (const key of legacyTargets(version, seen, legacy, gapHours)) keys.add(key);
  return [...keys];
}
/** 按版本推进记录：命中的记为本轮时间；未命中（含缺数据、取消）保留原时间，超过上限的移除；确认持仓的打断。 */
export function nextSeenFor(version: CaptureContinuityVersion, seen: CaptureSeen | undefined, legacy: readonly string[] | undefined, hits: Iterable<string>, at: number,
  held: Iterable<string> = [], gapHours?: number): CaptureSeen {
  const gap = captureContinuityGapMs(version, gapHours), next: CaptureSeen = {};
  for (const [key, last] of Object.entries(seen ?? {})) if (captureGapContinues(last, at, gap)) next[key] = last;
  for (const key of legacyTargets(version, seen, legacy, gapHours)) next[key] ??= at;
  for (const key of hits) next[key] = at;
  for (const key of held) delete next[key];
  return next;
}
/** 两份记录（本机与云端、两台设备）合并：同一标的取较晚命中。 */
export function mergeCaptureSeen(a: CaptureSeen | undefined, b: CaptureSeen | undefined): CaptureSeen | undefined {
  if (!a || !b) return a ?? b;
  const next: CaptureSeen = { ...a };
  for (const [key, at] of Object.entries(b)) next[key] = Math.max(next[key] ?? -Infinity, at);
  return next;
}

/**
 * 192h 实时记录：seen＝最近命中，breaks＝确认持仓打断的时刻。合并取两边较晚值，
 * 只有晚于打断时刻的命中才算数，这样另一台设备的旧记录不会把已打断的链复活。
 */
// 首次准入的回看下界让交集内较早成立的卡也能被重验。旧记录仍可只含两个时间。
type LastSignals = Record<string, { roundAt: number; timeMs: number; windowStartMs?:number }>;
export type CaptureChainStore = {
  version: typeof CAPTURE_CONTINUITY_192H_VERSION;
  seen: CaptureSeen;
  breaks: CaptureSeen;
  /** 分开保留本轮时间和原信号时间，防止短间隔反复派发同根；旧页面可忽略。 */
  lastSignals?: LastSignals;
};
function latestSignals(breaks: CaptureSeen, ...sources: (LastSignals | undefined)[]): Pick<CaptureChainStore, 'lastSignals'> {
  const lastSignals: LastSignals = {};
  for (const source of sources) {
    for (const [key, row] of Object.entries(source ?? {})) {
      if (!Number.isFinite(row?.roundAt) || !Number.isFinite(row?.timeMs) || breaks[key] >= row.roundAt) continue;
      if (!lastSignals[key] || row.roundAt > lastSignals[key].roundAt) lastSignals[key] = row;
    }
  }
  return Object.keys(lastSignals).length ? { lastSignals } : {};
}
export function normalizeCaptureChainStore(value: unknown): CaptureChainStore | undefined {
  const v = value as Partial<CaptureChainStore> | null;
  if (!v || typeof v !== 'object' || v.version !== CAPTURE_CONTINUITY_192H_VERSION) return undefined;
  const breaks = normalizeCaptureSeen(v.breaks) ?? {};
  return { version: CAPTURE_CONTINUITY_192H_VERSION, seen: normalizeCaptureSeen(v.seen) ?? {}, breaks, ...latestSignals(breaks, v.lastSignals) };
}
/** 生效的最近命中：被同一标的更晚的打断覆盖的不算。 */
export const activeCaptureSeen = (store: CaptureChainStore | undefined): CaptureSeen | undefined => store &&
  Object.fromEntries(Object.entries(store.seen).filter(([key, at]) => !(store.breaks[key] >= at)));
export function nextCaptureChainStore(store: CaptureChainStore | undefined, legacy: readonly string[] | undefined, hits: Iterable<string>, at: number,
  held: Iterable<string> = [], gapHours?: number, signalTimes: CaptureSeen = {}, windowStarts: CaptureSeen = {}): CaptureChainStore {
  const heldKeys = [...held], hitKeys = [...hits];
  // v3 与旧版共用。按本轮间隔判断是否连续，原时间及持仓打断至少保留 192 小时，切回旧版仍可接续。
  const active = activeCaptureSeen(store);
  const prior = legacyTargets(CAPTURE_CONTINUITY_192H_VERSION, active, legacy, gapHours);
  const retentionHours = Math.max(LEGACY_CONTINUITY_GAP_HOURS, validateContinuityGapHours(gapHours ?? LEGACY_CONTINUITY_GAP_HOURS));
  const retention = retentionHours * 3_600_000;
  const seen = nextSeenFor(CAPTURE_CONTINUITY_192H_VERSION, active, prior, hitKeys, at, heldKeys, retentionHours);
  const breaks: CaptureSeen = {};
  for (const [key, b] of Object.entries(store?.breaks ?? {})) if (captureGapContinues(b, at, retention)) breaks[key] = b;
  for (const key of heldKeys) breaks[key] = Math.max(breaks[key] ?? -Infinity, at);
  const lastSignals: LastSignals = {};
  for (const [key, row] of Object.entries(store?.lastSignals ?? {})) {
    if (seen[key] >= row.roundAt || captureGapContinues(row.roundAt, at, retention)) lastSignals[key] = row;
  }
  for (const key of hitKeys) if (Number.isFinite(signalTimes[key])) {
    const from=windowStarts[key];
    lastSignals[key]={ roundAt:at, timeMs:signalTimes[key],
      ...(Number.isFinite(from) && from>0 && from<=signalTimes[key] ? {windowStartMs:from} : {}) };
  }
  return { version: CAPTURE_CONTINUITY_192H_VERSION, seen, breaks, ...latestSignals(breaks, lastSignals) };
}
export function mergeCaptureChainStores(local: unknown, remote: unknown): unknown {
  const a = normalizeCaptureChainStore(local), b = normalizeCaptureChainStore(remote);
  if (!a || !b) return a ?? b ?? local ?? remote;
  const breaks = mergeCaptureSeen(a.breaks, b.breaks)!;
  return { version: CAPTURE_CONTINUITY_192H_VERSION, seen: mergeCaptureSeen(a.seen, b.seen)!, breaks, ...latestSignals(breaks, a.lastSignals, b.lastSignals) };
}
/** 192h 实时记录的逻辑键（不含账号前缀）；实时记录跟账号同步，历史回放只留本机。 */
export const CAPTURE_CHAIN_LIVE_LOGICAL_KEY = 'fish-consecutive.v3.live';
export const captureChainStorageKey = (owner: string | undefined, historical: boolean) =>
  getUserPrefix(owner ?? null) + 'fish-consecutive.v3.' + (historical ? 'historical' : 'live');
export function readCaptureChainStore(key: string): CaptureChainStore | undefined {
  try { return normalizeCaptureChainStore(JSON.parse(readPersistedStateRaw(key) ?? 'null')); } catch { return undefined; }
}
export function saveCaptureChainStore(key: string, store: CaptureChainStore) {
  return writePersistedStateRaw(key, JSON.stringify(store));
}

export function captureStorageKey(owner: string | undefined, historical: boolean) {
  return getUserPrefix(owner ?? null) + 'fish-consecutive.v1.' + (historical ? 'historical' : 'live');
}
export const captureSeenStorageKey = (owner: string | undefined, historical: boolean) =>
  getUserPrefix(owner ?? null) + 'fish-consecutive.v2.' + (historical ? 'historical' : 'live');
export function readCaptureSeen(key: string): CaptureSeen | undefined {
  try { return normalizeCaptureSeen(JSON.parse(readPersistedStateRaw(key) ?? 'null')); } catch { return undefined; }
}
export function saveCaptureSeen(key: string, seen: CaptureSeen) {
  return writePersistedStateRaw(key, JSON.stringify(seen));
}
export function readTargets(key: string): string[] | undefined {
  try {
    const rows = JSON.parse(readPersistedStateRaw(key) ?? 'null');
    return Array.isArray(rows) && rows.every(row=>typeof row==='string') ? rows : undefined;
  } catch { return undefined; }
}
export function saveTargets(key: string, rows: readonly string[]) {
  return writePersistedStateRaw(key, JSON.stringify(rows));
}
