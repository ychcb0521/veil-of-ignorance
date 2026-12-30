import { FISH_ACCOUNT_SETTINGS_KEY, readFishAccountSettings } from './accountSettings';
import { A45_FULL_VERSION, A45_X3_VERSION, type A45Version } from './captureFlowSettings';
import { a45Percent, assertA45Settings, type A45Budget } from './instantA45';
import type { ReportFlatCause } from './instantReportFlat';
import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';

export const FISH_INSTANT_POSITION_KEY = 'fish-instant-position.v1';
// Older clients write only the fixed percentage. Keep their preference separate.
export const FISH_INSTANT_POSITION_V2_KEY = 'fish-instant-position.v2';
// Separate key: an older tab must neither parse nor overwrite a mirror-aware preference.
export const FISH_INSTANT_POSITION_V3_KEY = 'fish-instant-position.v3';
// Keep net-only, nonpositive-loss preferences out of mirror-aware clients.
export const FISH_INSTANT_POSITION_V4_KEY = 'fish-instant-position.v4';
export const FISH_INSTANT_POSITION_V5_KEY = 'fish-instant-position.v5';
export const FISH_INSTANT_POSITION_V6_KEY = 'fish-instant-position.v6';
export const FISH_INSTANT_POSITION_V7_KEY = 'fish-instant-position.v7';
// Only the 15% paper admission may read this key. Other signals keep their own budget.
export const FISH_INSTANT_POSITION_V8_KEY = 'fish-instant-position.v8';
export const FISH_INSTANT_POSITION_V9_KEY = 'fish-instant-position.v9';
export const positionPreferenceKeys = [FISH_INSTANT_POSITION_V9_KEY, FISH_INSTANT_POSITION_V8_KEY, FISH_INSTANT_POSITION_V7_KEY, FISH_INSTANT_POSITION_V6_KEY, FISH_INSTANT_POSITION_V5_KEY, FISH_INSTANT_POSITION_V4_KEY, FISH_INSTANT_POSITION_V3_KEY, FISH_INSTANT_POSITION_V2_KEY, FISH_INSTANT_POSITION_KEY] as const;
export const INSTANT_PRIOR_NET_V1 = 'instant-prior-net-v1';
export const INSTANT_MIRROR_WIN_V2 = 'instant-mirror-win-v2';
export const INSTANT_POSITIVE_NET_V3 = 'instant-positive-net-v3';
export const INSTANT_REPORT_FLAT_V4 = 'instant-report-flat-v4';
export const INSTANT_SETTLED_MIRROR_V5 = 'instant-settled-mirror-v5';
export interface MarginMirror { at: number; campaignId: string; orderId?: string; fillId?: string }
export const DEFAULT_ADAPTIVE_MARGIN = { version: INSTANT_PRIOR_NET_V1, winPct: 5.5, lossPct: 1 } as const;
export interface InstantPositionSettings {
  paperEquity?:{initial:number;equity:number;room:number};
  version: 1;
  availableUsdt: number;
  marginPct: number;
  leverage: number;
  adaptiveMargin?: { version: typeof INSTANT_PRIOR_NET_V1 | typeof INSTANT_MIRROR_WIN_V2 | typeof INSTANT_POSITIVE_NET_V3 | typeof INSTANT_REPORT_FLAT_V4 | typeof INSTANT_SETTLED_MIRROR_V5; winPct: number; lossPct: number };
  /** Admissions alone carry this decision. marginPct then holds the applied percentage. */
  marginDecision?: { basePct: number; a45?: A45Budget; reportFlat?: ReportFlatCause; previousNetUsdt?: number; mirror?: MarginMirror; book?: 'paper' | 'live' };
  /** The linked account balance snapshot frozen for this admission. */
  balanceObservedAt?: number;
  /** New budgets use the completed post-campaign calibration; old snapshots retain their policy. */
  balancePolicy?: 'instant-settled-balance-v1';
  liveBalanceIssue?: string;
}

// 800 × 5% preserves the original default simulated margin of 40 USDT.
export const DEFAULT_INSTANT_POSITION: Readonly<InstantPositionSettings> = { version: 1, availableUsdt: 800, marginPct: 5, leverage: 5 };

type BalanceReader = (signal: AbortSignal) => Promise<string>;
const readers = new Map<string, BalanceReader>();

export function registerInstantBalanceReader(owner: string, reader: BalanceReader) {
  readers.set(owner, reader);
  return () => { if (readers.get(owner) === reader) readers.delete(owner); };
}

export async function freezeLivePositionBudget(owner: string, settings: InstantPositionSettings, signal: AbortSignal): Promise<InstantPositionSettings> {
  if (settings.balanceObservedAt || settings.liveBalanceIssue) return settings;
  const reader = readers.get(owner);
  try {
    if (!reader) throw Error('币安余额未连接');
    const availableUsdt = Number(await reader(signal));
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    const position = { ...settings, availableUsdt, balanceObservedAt: Date.now() };
    sizeInstantEntry(position);
    return position;
  } catch (cause) {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    return { ...settings, liveBalanceIssue: cause instanceof Error ? cause.message : '币安余额读取失败' };
  }
}

function validatePct(pct: number, label: string) {
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw Error(label + '须大于 0 且不超过 100%');
}

function adaptivePct(rule: NonNullable<InstantPositionSettings['adaptiveMargin']>, basePct: number, previousNetUsdt?: number, mirror?: MarginMirror, reportFlat?: ReportFlatCause) {
  if (reportFlat !== undefined) {
    if (rule.version !== INSTANT_REPORT_FLAT_V4 || mirror !== undefined || !Number.isFinite(previousNetUsdt) ||
        (reportFlat !== 'ordinary-box-sell-before' && reportFlat !== 'holding-static-drawdown')) throw Error('报表持平取档凭证无效');
    return rule.lossPct;
  }
  if (mirror !== undefined) {
    if ((rule.version !== INSTANT_MIRROR_WIN_V2 && rule.version !== INSTANT_SETTLED_MIRROR_V5) || !mirror || !Number.isSafeInteger(mirror.at) || mirror.at <= 0 ||
        typeof mirror.campaignId !== 'string' || !mirror.campaignId ||
        (previousNetUsdt !== undefined && !Number.isFinite(previousNetUsdt))) throw Error('镜像取档凭证无效');
    if (rule.version === INSTANT_MIRROR_WIN_V2) return rule.winPct;
    if (previousNetUsdt === undefined) throw Error('镜像成交缺少全平净盈亏');
    return previousNetUsdt > 0 ? rule.winPct : rule.lossPct;
  }
  if (rule.version === INSTANT_SETTLED_MIRROR_V5) {
    if (previousNetUsdt === undefined) return basePct;
    if (!Number.isFinite(previousNetUsdt)) throw Error('上一笔净盈亏无效');
    return rule.lossPct;
  }
  if (previousNetUsdt === undefined || (previousNetUsdt === 0 && rule.version !== INSTANT_POSITIVE_NET_V3 && rule.version !== INSTANT_REPORT_FLAT_V4)) return basePct;
  if (!Number.isFinite(previousNetUsdt)) throw Error('上一笔净盈亏无效');
  return previousNetUsdt > 0 ? rule.winPct : rule.lossPct;
}

/** Resolve once at admission. Retries, later balance calibration and replay reuse the frozen percentage. */
export function freezeInstantMargin(settings: InstantPositionSettings, previousNetUsdt?: number, mirror?: MarginMirror, book?: 'live' | 'paper', reportFlat?: ReportFlatCause, a45?:A45Budget): InstantPositionSettings {
  sizeInstantEntry(settings);
  if (!settings.adaptiveMargin || settings.marginDecision) return settings;
  const basePct = settings.marginPct;
  const ordinary = adaptivePct(settings.adaptiveMargin, basePct, previousNetUsdt, mirror, reportFlat);
  const marginPct = a45 ? a45Percent(ordinary,a45,settings.availableUsdt) : ordinary;
  const frozen = { ...settings, adaptiveMargin: { ...settings.adaptiveMargin }, marginPct,
    marginDecision: { basePct, ...(a45 ? {a45:{...a45}} : {}), ...(reportFlat ? {reportFlat} : {}), ...(book ? {book} : {}), ...(previousNetUsdt === undefined ? {} : {previousNetUsdt}), ...(mirror ? {mirror:{...mirror}} : {}) } };
  sizeInstantEntry(frozen);
  return frozen;
}

export function sizeInstantEntry(settings: InstantPositionSettings) {
  const { availableUsdt, marginPct, leverage } = settings;
  if (settings.version !== 1) throw Error('无法识别仓位设置版本');
  if (!Number.isFinite(availableUsdt) || availableUsdt <= 0) throw Error('可用资金须大于 0 USDT');
  validatePct(marginPct, '保证金比例');
  const { adaptiveMargin, marginDecision } = settings;
  if (adaptiveMargin !== undefined) {
    if (adaptiveMargin?.version !== INSTANT_PRIOR_NET_V1 && adaptiveMargin?.version !== INSTANT_MIRROR_WIN_V2 && adaptiveMargin?.version !== INSTANT_POSITIVE_NET_V3 && adaptiveMargin?.version !== INSTANT_REPORT_FLAT_V4 && adaptiveMargin?.version !== INSTANT_SETTLED_MIRROR_V5) throw Error('无法识别按上一笔盈亏调整保证金的规则版本');
    validatePct(adaptiveMargin.winPct, adaptiveMargin.version === INSTANT_SETTLED_MIRROR_V5 ? '镜像且净赚后保证金比例' : '盈利后保证金比例');
    validatePct(adaptiveMargin.lossPct, adaptiveMargin.version === INSTANT_SETTLED_MIRROR_V5 ? '其他全平后保证金比例' : adaptiveMargin.version === INSTANT_POSITIVE_NET_V3 || adaptiveMargin.version === INSTANT_REPORT_FLAT_V4 ? '亏损或平手后保证金比例' : '亏损后保证金比例');
  }
  if (marginDecision !== undefined) {
    if (!adaptiveMargin || !marginDecision) throw Error('保证金取档记录无效');
    validatePct(marginDecision.basePct, '基础保证金比例');
    if (marginDecision.mirror && (marginDecision.book === 'live'
      ? !marginDecision.mirror.orderId || !marginDecision.mirror.fillId
      : marginDecision.book !== 'paper' || marginDecision.mirror.orderId || marginDecision.mirror.fillId))
      throw Error('镜像取档账本不匹配');
    const ordinary=adaptivePct(adaptiveMargin,marginDecision.basePct,marginDecision.previousNetUsdt,marginDecision.mirror,marginDecision.reportFlat);
    if (marginDecision.a45) {
      assertA45Settings(settings);
      if (marginDecision.book!=='paper') throw Error('方案 A 模拟账本与当前取档不符');
    }
    if (marginPct !== (marginDecision.a45 ? a45Percent(ordinary,marginDecision.a45,availableUsdt) : ordinary))
      throw Error('保证金比例与已冻结的盈亏档位不符');
  }
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > 125) throw Error('杠杆须为 1 至 125 的整数');
  const frozen=settings.paperEquity;
  if(frozen && (settings.balanceObservedAt || settings.adaptiveMargin || settings.marginDecision ||
      marginPct!==3 || leverage!==20 || !Number.isFinite(frozen.equity) || !Number.isFinite(frozen.room)))
    throw Error('模拟总权益凭证无效');
  const marginUsdt = (frozen?.equity??availableUsdt) * (marginPct / 100);
  const notional = marginUsdt * leverage;
  // Reserve margin, opening commission, 4.5% risk and commission at the stop price.
  if(frozen && (marginUsdt+notional*.0005>availableUsdt ||
    marginUsdt+notional*(.045+.0005*(1+.955))>frozen.room))
    throw Error('模拟可用资金或风险预算不足');
  if (!Number.isFinite(notional) || marginUsdt <= 0) throw Error('首仓金额超出有效范围');
  return { marginUsdt, notional, leverage };
}

// Explicit false is the legacy/live budget. The active profile is used only
// for settings display; pending entries always pass their own frozen version.
function storedPosition(owner: string, keyOnly = false, policy?: boolean | A45Version) {
  const prefix = getUserPrefix(owner);
  const version = policy ?? readFishAccountSettings(prefix + FISH_ACCOUNT_SETTINGS_KEY)?.flow?.version;
  if (version === A45_FULL_VERSION || version === A45_X3_VERSION || version === true) {
    const key = version === A45_FULL_VERSION ? FISH_INSTANT_POSITION_V9_KEY : FISH_INSTANT_POSITION_V8_KEY;
    return { key, raw: readPersistedStateRaw(prefix + key) };
  }
  for (const key of positionPreferenceKeys) {
    if (key === FISH_INSTANT_POSITION_V8_KEY || key === FISH_INSTANT_POSITION_V9_KEY) continue;
    if (keyOnly && key === FISH_INSTANT_POSITION_KEY) break;
    const raw = readPersistedStateRaw(prefix + key);
    if (raw !== null) return { key, raw };
  }
  return { key: FISH_INSTANT_POSITION_KEY, raw: null };
}

export function positionPreferenceKey(owner: string) {
  return storedPosition(owner, true).key;
}

/** An account preference cannot carry a prior admission's percentage, balance or decision. */
export function instantPositionPreference(settings: InstantPositionSettings): InstantPositionSettings {
  if (settings.paperEquity || settings.marginDecision !== undefined) throw Error('不能将已入选仓位的盈亏取档记录保存为仓位设置');
  sizeInstantEntry(settings);
  const { availableUsdt, marginPct, leverage, adaptiveMargin } = settings;
  return { version: 1, availableUsdt, marginPct, leverage,
    ...(adaptiveMargin ? { adaptiveMargin: { ...adaptiveMargin } } : {}) };
}

export function parseInstantPositionPreference(raw: string | null): InstantPositionSettings {
  const settings = raw == null ? null : JSON.parse(raw);
  return settings === null ? { ...DEFAULT_INSTANT_POSITION } : instantPositionPreference(settings);
}

export function instantPositionRaw(owner: string) {
  return storedPosition(owner).raw;
}

export function readInstantPositionSettings(owner: string, policy?: boolean | A45Version): InstantPositionSettings | undefined {
  const {key,raw} = storedPosition(owner, false, policy);
  if ((key === FISH_INSTANT_POSITION_V8_KEY || key === FISH_INSTANT_POSITION_V9_KEY) && raw===null) return;
  return parseInstantPositionPreference(raw);
}
