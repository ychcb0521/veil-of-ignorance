/**
 * 首仓检查点的网页侧记录（只用于排查，不参与任何交易判断）。
 *
 * 【用户要求】2026-12-07 XPL、AKE 实盘未触发：执行器在首仓有效期内没收到或很晚才收到持仓监测检查点。
 * 执行器只记得「何时收到」，看不到网页这边卡在哪一步。这里在本机记下网页第一次尝试计算、最后一次失败的原因、
 * 算出检查点的时刻，显示在「首仓时间记录」里，下次遇到时可以直接定位。
 * 存在本机 localStorage，保留 1 天、最多 60 条；读写失败一律忽略。
 */
export interface LiveEntryWebTrace {
  firstTryAt: number;
  lastTryAt: number;
  tries: number;
  computedAt?: number;
  lastReason?: string;
  lastReasonAt?: number;
}

const KEY = 'veil:live-entry-web-trace:v1';
const KEEP_MS = 24 * 3_600_000, MAX = 60;

function readAll(): Record<string, LiveEntryWebTrace> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

function writeAll(rows: Record<string, LiveEntryWebTrace>, now: number) {
  const kept = Object.entries(rows).filter(([, row]) => now - row.lastTryAt <= KEEP_MS)
    .sort((a, b) => b[1].lastTryAt - a[1].lastTryAt).slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept))); } catch { /* Diagnostics only. */ }
}

/** 记一次首仓检查点的计算尝试；reason 为空表示这次算出了可送出的检查点。 */
export function noteLiveEntryWebStart(recordId: string, now = Date.now()) {
  const rows = readAll();
  if (rows[recordId]) return;
  rows[recordId] = {firstTryAt: now, lastTryAt: now, tries: 0};
  writeAll(rows, now);
}

export function noteLiveEntryWebTry(recordId: string, outcome: { computed: true } | { reason: string }, now = Date.now()) {
  const rows = readAll();
  const prior = rows[recordId];
  if (prior?.computedAt) return;
  const next: LiveEntryWebTrace = { ...prior, firstTryAt: prior?.firstTryAt ?? now, lastTryAt: now, tries: (prior?.tries ?? 0) + 1 };
  if ('computed' in outcome) next.computedAt = now;
  else { next.lastReason = outcome.reason.slice(0, 160); next.lastReasonAt = now; }
  rows[recordId] = next;
  writeAll(rows, now);
}

export function readLiveEntryWebTrace(recordId: string | undefined): LiveEntryWebTrace | undefined {
  return recordId ? readAll()[recordId] : undefined;
}
