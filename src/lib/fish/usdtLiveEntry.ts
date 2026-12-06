export const USDT_ENTRY_MAX_AGE_MS = 120_000;
export const USDT_EXECUTION_SAFETY = 2 as const;
export const USDT_EXECUTION_PATH = '/api/usdt-follow/safe';

// Preserve the originating document in the capture record across same-account tab handoffs.
let pageId: string | undefined;
export const instantCapturePage = () => pageId ??= crypto.randomUUID();

export function timelyCaptureConfirmation(capturedAt: number, confirmedAt: number) {
  return Number.isSafeInteger(capturedAt) && capturedAt > 0 && Number.isSafeInteger(confirmedAt)
    && confirmedAt >= capturedAt && confirmedAt - capturedAt <= USDT_ENTRY_MAX_AGE_MS;
}

/**
 * 【用户要求】2026-12-06「筛选鱼很宝贵，机会不能浪费」：实盘首仓口径 v2（live-entry-v2，方案自选）。
 * v1（原样保留）：首次捕到至入选确认须在 120 秒内，首仓有效期也从首次捕到起算。
 * v2：捕捞整轮扫描与逐条直接入选／筛选排队造成的延迟不再作废实盘；有效期从入选确认起算 120 秒。
 * 首次捕到后超过 120 秒才下单时，卖一价须不高于模拟盘入场价 1%，否则在有效期内继续等待。
 * 首次捕到至入选确认最多 30 分钟，更久的信号仍只进模拟盘。
 */
export const LIVE_ENTRY_V2 = 'live-entry-v2' as const;
export const LIVE_ENTRY_V2_MAX_CONFIRM_MS = 30 * 60_000;
export const LIVE_ENTRY_V2_PRICE_PCT = 1;

/** Whether a confirmation still authorizes a live opening under the chosen rule. */
export function liveEntryConfirmationValid(capturedAt: number, confirmedAt: number, v2: boolean) {
  if (!v2) return timelyCaptureConfirmation(capturedAt, confirmedAt);
  return Number.isSafeInteger(capturedAt) && capturedAt > 0 && Number.isSafeInteger(confirmedAt)
    && confirmedAt >= capturedAt && confirmedAt - capturedAt <= LIVE_ENTRY_V2_MAX_CONFIRM_MS;
}

/** Start of the live opening window: capture for v1, confirmation for v2. */
export function liveEntryWindowStart(entry: Pick<UsdtLiveEntry, 'capturedAt' | 'confirmedAt' | 'entryVersion'>): number {
  return entry.entryVersion === LIVE_ENTRY_V2 && entry.confirmedAt !== undefined ? entry.confirmedAt : entry.capturedAt;
}

/** A late v2 opening only goes out while the ask is still close to the simulated entry price. */
export function lateEntryPriceValid(ask: number, entryPrice: number | undefined): boolean {
  if (!(Number.isFinite(ask) && ask > 0)) return false;
  if (entryPrice === undefined || !(Number.isFinite(entryPrice) && entryPrice > 0)) return false;
  return ask <= entryPrice * (1 + LIVE_ENTRY_V2_PRICE_PCT / 100) * (1 + 1e-9);
}

export interface UsdtLiveEntry {
  version: 1 | 2;
  capturedAt: number;
  confirmedAt?: number;
  /** live-entry-v2: the window runs from confirmation. Absent = v1. Older executors ignore it and keep v1. */
  entryVersion?: typeof LIVE_ENTRY_V2;
  templateId: string;
  notional: number;
  leverage: number;
}

type LiveEntryCandidate = {
  admittedAt: number; notional: number; leverage: number; liveEntry?: UsdtLiveEntry;
};

export function validUsdtLiveEntry(campaign: LiveEntryCandidate): campaign is LiveEntryCandidate & { liveEntry: UsdtLiveEntry } {
  const entry = campaign.liveEntry;
  return !!entry && (entry.version === 1 || entry.version === 2) && Number.isSafeInteger(entry.capturedAt) && entry.capturedAt > 0
    && (entry.entryVersion === undefined || entry.entryVersion === LIVE_ENTRY_V2 && entry.confirmedAt !== undefined)
    && (entry.confirmedAt === undefined || entry.confirmedAt === campaign.admittedAt
      && liveEntryConfirmationValid(entry.capturedAt, entry.confirmedAt, entry.entryVersion === LIVE_ENTRY_V2))
    && entry.capturedAt <= campaign.admittedAt && typeof entry.templateId === 'string'
    && !!entry.templateId.trim() && entry.templateId.length <= 200
    && Number.isFinite(entry.notional) && entry.notional > 0 && entry.notional === campaign.notional
    && Number.isInteger(entry.leverage) && entry.leverage >= 1 && entry.leverage <= 125 && entry.leverage === campaign.leverage;
}
