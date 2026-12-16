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

export function captureStorageKey(owner: string | undefined, historical: boolean) {
  return getUserPrefix(owner ?? null) + 'fish-consecutive.v1.' + (historical ? 'historical' : 'live');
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
