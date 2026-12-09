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

/**
 * 【用户要求】2026-12-07「目前的有效期太苛刻了，可以放宽」：新增两个口径，v1、v2 原样保留。
 * live-entry-v3（捕到起 300 秒）：首次捕到至入选确认须在 300 秒内，首仓有效期从首次捕到起算 300 秒。
 * live-entry-v4（入选起 300 秒）：有效期从入选确认起算 300 秒；首次捕到满 300 秒后，卖一价须不高于模拟盘入场价 3%
 * （更便宜照买），否则在有效期内继续等待；首次捕到至入选确认最多 30 分钟，且从首次捕到起最多等 30 分钟。
 * 新口径写在 entryWindow，entryVersion 同时带上旧口径（v3→v1，v4→v2）：旧执行端只认得旧口径，按更严的 120 秒处理。
 */
export const LIVE_ENTRY_V3 = 'live-entry-v3' as const;
export const LIVE_ENTRY_V4 = 'live-entry-v4' as const;
/**
 * 【用户要求】2026-12-09 新增 live-entry-v5（捕到起 300 秒 · 限价上限 +2.5%），v1/v2/v3/v4 原样保留。
 * 首次捕到至入选确认须在 300 秒内，首仓有效期从首次捕到起算 300 秒；全程卖一价须不高于模拟盘入场价 +2.5%
 * （更便宜照买），超过 +2.5% 不追高，在有效期内继续等待。旧执行端不认 entryWindow 时按更严的 v1（120 秒）处理。
 */
export const LIVE_ENTRY_V5 = 'live-entry-v5' as const;
export const LIVE_ENTRY_V5_PRICE_PCT = 2.5;
export type LiveEntryVersion = typeof LIVE_ENTRY_V2 | typeof LIVE_ENTRY_V3 | typeof LIVE_ENTRY_V4 | typeof LIVE_ENTRY_V5;
export type LiveEntryWindow = typeof LIVE_ENTRY_V3 | typeof LIVE_ENTRY_V4 | typeof LIVE_ENTRY_V5;
export const LIVE_ENTRY_VERSIONS: readonly LiveEntryVersion[] = [LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5];

export interface LiveEntryRule {
  /** Window starts at confirmation instead of capture. */
  fromConfirm: boolean;
  windowMs: number;
  maxConfirmMs: number;
  /** Past this age from capture the ask must stay within latePct of the simulated entry. */
  lateAfterMs?: number;
  latePct?: number;
  /** Hard limit from capture, regardless of the window. */
  maxFromCaptureMs?: number;
}
const LIVE_ENTRY_RULES: Record<'v1' | LiveEntryVersion, LiveEntryRule> = {
  v1: { fromConfirm: false, windowMs: USDT_ENTRY_MAX_AGE_MS, maxConfirmMs: USDT_ENTRY_MAX_AGE_MS },
  [LIVE_ENTRY_V2]: { fromConfirm: true, windowMs: USDT_ENTRY_MAX_AGE_MS, maxConfirmMs: LIVE_ENTRY_V2_MAX_CONFIRM_MS,
    lateAfterMs: USDT_ENTRY_MAX_AGE_MS, latePct: LIVE_ENTRY_V2_PRICE_PCT },
  [LIVE_ENTRY_V3]: { fromConfirm: false, windowMs: 300_000, maxConfirmMs: 300_000 },
  [LIVE_ENTRY_V4]: { fromConfirm: true, windowMs: 300_000, maxConfirmMs: 30 * 60_000, lateAfterMs: 300_000, latePct: 3,
    maxFromCaptureMs: 30 * 60_000 },
  [LIVE_ENTRY_V5]: { fromConfirm: false, windowMs: 300_000, maxConfirmMs: 300_000, lateAfterMs: 0, latePct: LIVE_ENTRY_V5_PRICE_PCT },
};
/** Rule for a plan-level version (undefined = v1). */
export const liveEntryRule = (version?: LiveEntryVersion): LiveEntryRule => LIVE_ENTRY_RULES[version ?? 'v1'];
/** The legacy version older executors see for a plan version. */
export const legacyLiveEntryVersion = (version?: LiveEntryVersion): typeof LIVE_ENTRY_V2 | undefined =>
  version === LIVE_ENTRY_V2 || version === LIVE_ENTRY_V4 ? LIVE_ENTRY_V2 : undefined;
/** Effective version of a submitted entry: the new window first, else the legacy version. */
export const effectiveLiveEntryVersion = (entry: Pick<UsdtLiveEntry, 'entryVersion' | 'entryWindow'>): LiveEntryVersion | undefined =>
  entry.entryWindow ?? entry.entryVersion;
export const liveEntryRuleOf = (entry: Pick<UsdtLiveEntry, 'entryVersion' | 'entryWindow'>) => liveEntryRule(effectiveLiveEntryVersion(entry));

export function liveEntryConfirmationValidFor(capturedAt: number, confirmedAt: number, version?: LiveEntryVersion) {
  return Number.isSafeInteger(capturedAt) && capturedAt > 0 && Number.isSafeInteger(confirmedAt)
    && confirmedAt >= capturedAt && confirmedAt - capturedAt <= liveEntryRule(version).maxConfirmMs;
}

/** Last moment a first entry may still be sent. */
export function liveEntryDeadline(entry: Pick<UsdtLiveEntry, 'capturedAt' | 'confirmedAt' | 'entryVersion' | 'entryWindow'>): number {
  const rule = liveEntryRuleOf(entry);
  const end = liveEntryWindowStart(entry) + rule.windowMs;
  return rule.maxFromCaptureMs === undefined ? end : Math.min(end, entry.capturedAt + rule.maxFromCaptureMs);
}
export const liveEntryOpen = (entry: Parameters<typeof liveEntryDeadline>[0], now: number) => now <= liveEntryDeadline(entry);

/** Whether the ask still allows a late first entry; true when the entry is not late under its rule. */
export function liveEntryPriceAllows(entry: Pick<UsdtLiveEntry, 'capturedAt' | 'entryVersion' | 'entryWindow'>, now: number, ask: number, entryPrice: number | undefined) {
  const rule = liveEntryRuleOf(entry);
  if (rule.lateAfterMs === undefined || (rule.lateAfterMs > 0 && now - entry.capturedAt <= rule.lateAfterMs)) return true;
  return lateEntryPriceValid(ask, entryPrice, rule.latePct);
}

/** Start of the live opening window: capture for v1/v3, confirmation for v2/v4. */
export function liveEntryWindowStart(entry: Pick<UsdtLiveEntry, 'capturedAt' | 'confirmedAt' | 'entryVersion'>): number {
  return entry.entryVersion === LIVE_ENTRY_V2 && entry.confirmedAt !== undefined ? entry.confirmedAt : entry.capturedAt;
}

/** A late v2 opening only goes out while the ask is still close to the simulated entry price. */
export function lateEntryPriceValid(ask: number, entryPrice: number | undefined, pct = LIVE_ENTRY_V2_PRICE_PCT): boolean {
  if (!(Number.isFinite(ask) && ask > 0)) return false;
  if (entryPrice === undefined || !(Number.isFinite(entryPrice) && entryPrice > 0)) return false;
  return ask <= entryPrice * (1 + pct / 100) * (1 + 1e-9);
}

export interface UsdtLiveEntry {
  version: 1 | 2;
  capturedAt: number;
  confirmedAt?: number;
  /** live-entry-v2: the window runs from confirmation. Absent = v1. Older executors ignore it and keep v1. */
  entryVersion?: typeof LIVE_ENTRY_V2;
  /** live-entry-v3/v4 (2026-12-07). Older executors ignore it and apply entryVersion (v1/v2), which is stricter. */
  entryWindow?: LiveEntryWindow;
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
    && (entry.entryWindow === undefined
      || (entry.entryWindow === LIVE_ENTRY_V3 || entry.entryWindow === LIVE_ENTRY_V5) && entry.entryVersion === undefined
      || entry.entryWindow === LIVE_ENTRY_V4 && entry.entryVersion === LIVE_ENTRY_V2)
    && (entry.confirmedAt === undefined || entry.confirmedAt === campaign.admittedAt
      && liveEntryConfirmationValidFor(entry.capturedAt, entry.confirmedAt, effectiveLiveEntryVersion(entry)))
    && entry.capturedAt <= campaign.admittedAt && typeof entry.templateId === 'string'
    && !!entry.templateId.trim() && entry.templateId.length <= 200
    && Number.isFinite(entry.notional) && entry.notional > 0 && entry.notional === campaign.notional
    && Number.isInteger(entry.leverage) && entry.leverage >= 1 && entry.leverage <= 125 && entry.leverage === campaign.leverage;
}
