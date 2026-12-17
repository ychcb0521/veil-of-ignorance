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
  const keys = new Set<string>();
  for (const [key, last] of Object.entries(seen ?? {})) if (Math.abs(at - last) <= CAPTURE_CONTINUITY_GAP_MS) keys.add(key);
  for (const key of legacy ?? []) keys.add(key);
  return [...keys];
}
/** 本轮之后的记录：命中的记为本轮时间；未命中（含缺数据、取消）的保留原时间，超过 12 小时的移除；确认持仓的打断。 */
export function nextCaptureSeen(seen: CaptureSeen | undefined, legacy: readonly string[] | undefined, hits: Iterable<string>, at: number,
  held: Iterable<string> = []): CaptureSeen {
  const next: CaptureSeen = {};
  for (const [key, last] of Object.entries(seen ?? {})) if (Math.abs(at - last) <= CAPTURE_CONTINUITY_GAP_MS) next[key] = last;
  // 上一档名单没有时间（升级边界或旧页面刚跑过）：按本轮时间记入，之后按 12 小时计。
  for (const key of legacy ?? []) next[key] ??= at;
  for (const key of hits) next[key] = at;
  for (const key of held) delete next[key];
  return next;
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
