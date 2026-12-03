import { readFishAccountSettings } from './accountSettings';
/**
 * 「渔」的定时自动捕捞：手动 / 自动两种模式，自动时每隔 N 小时捕一次。
 * 【用户要求】2026-10-21「渔这里增设一个定时自动（& 手动）捕捉的功能，自动模式下可以设置多长时间（0.5h / 1h / 2h / 4h / 8h / 16h / 32h / 64h）
 * 自动捕捉一次；只要电脑联着网，就进行自动捕捉。手动模式下，与现在的保持一致。」
 * 模式与间隔优先使用已保存的账号配置；上次运行时间和租约留在本机。
 */
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';

const SHORT_INTERVAL_MINUTES = [5, 15] as const;
const HOURLY_INTERVALS = [0.5, 1, 2, 4, 8, 16, 32, 64] as const;
export const FISH_AUTO_INTERVALS = [...SHORT_INTERVAL_MINUTES.map(minutes => minutes / 60), ...HOURLY_INTERVALS];
export const validFishInterval = (hours: unknown): hours is number =>
  typeof hours === 'number' && Number.isFinite(hours) && hours >= 0.5 / 60 && hours <= 64;
export const fishIntervalMinutes = (hours: number) => Number((hours * 60).toFixed(8));
export function parseFishIntervalMinutes(value: string) {
  const hours = Number(value) / 60;
  if (!validFishInterval(hours)) throw Error('扫描间隔须在 0.5 至 3840 分钟之间');
  return hours;
}
export type FishAutoMode = 'manual' | 'auto';
export interface FishAutoState {
  mode: FishAutoMode;
  hours: number;
  lastRunAt: number | null;
  nextCandle?: {at:number; intervalHours:number};
  retry?: { anchorMs: number; until: number };
}
export type FishAutoSchedule = Pick<FishAutoState, 'mode' | 'hours'>;
export type FishAccountAutoSchedule = FishAutoSchedule & { intervalMinutes?: number };

export function fishAutoAccountSchedule(schedule: FishAutoSchedule, previous?: FishAccountAutoSchedule): FishAccountAutoSchedule {
  if (!validFishInterval(schedule.hours)) throw Error('扫描间隔无效');
  const legacy = (HOURLY_INTERVALS as readonly number[]).includes(schedule.hours);
  // Keep the hours field readable by open pages that predate minute intervals.
  return legacy ? schedule : { mode: schedule.mode, hours: previous?.hours ?? 0.5, intervalMinutes: schedule.hours * 60 };
}
const HOUR = 3_600_000;
export const fishAutoKey = () => `${getUserPrefix()}fish-auto.v1`;
export const fishAutoScheduleKey = () => `${getUserPrefix()}fish-auto-schedule.v1`;
const leaseKey = () => `${getUserPrefix()}fish-auto-lease.v1`;
export const DEFAULT_FISH_AUTO: FishAutoState = { mode: 'auto', hours: 1, lastRunAt: null };

export function readFishAuto(): FishAutoState {
  try {
    const x = JSON.parse(readPersistedStateRaw(fishAutoKey()) ?? 'null');
    if (!x) return DEFAULT_FISH_AUTO;
    const state: FishAutoState = { mode: x.mode === 'manual' ? 'manual' : 'auto', hours: validFishInterval(x.hours) ? x.hours : 1, lastRunAt: Number.isFinite(x.lastRunAt) ? x.lastRunAt : null };
    if (Number.isSafeInteger(x.nextCandle?.at) && x.nextCandle.at > 0 && x.nextCandle.intervalHours === state.hours &&
        state.lastRunAt !== null && x.nextCandle.at <= state.lastRunAt + 32 * 86_400_000) state.nextCandle = x.nextCandle;
    if (Number.isFinite(x.retry?.anchorMs) && x.retry.anchorMs > 0 && Number.isFinite(x.retry.until) && x.retry.until > 0) {
      state.retry = { anchorMs: x.retry.anchorMs, until: x.retry.until };
    }
    return state;
  } catch { return DEFAULT_FISH_AUTO; }
}
export function saveFishAuto(state: FishAutoState): void {
  try { writePersistedStateRaw(fishAutoKey(), JSON.stringify({ ...state, defaultsVersion: 1 })); } catch { /* 记不住只是下次要重新设 */ }
}
export function saveFishAutoSchedule(schedule: FishAutoSchedule): boolean {
  const revision = readFishAccountSettings()?.captureScheduleRevision;
  return writePersistedStateRaw(fishAutoScheduleKey(), JSON.stringify({ ...schedule, revision }));
}

function readFishAutoSchedule(account?: FishAccountAutoSchedule, revision?: string): FishAutoSchedule | undefined {
  try {
    const value = JSON.parse(readPersistedStateRaw(fishAutoScheduleKey()) ?? 'null');
    // A late account hydration must not replace an explicit choice in this browser.
    if ((value?.mode === 'manual' || value?.mode === 'auto')
      && validFishInterval(value.hours) && (!revision || value.revision === revision)) {
      return { mode: value.mode, hours: value.hours };
    }
  } catch { /* Fall back to the saved account schedule. */ }
  if (!account) return undefined;
  const hours = Number(account.intervalMinutes) / 60;
  return { mode: account.mode, hours: validFishInterval(hours) ? hours : account.hours };
}

/** Restore an explicit local schedule or the latest account schedule when reopening. */
export function resetFishAuto(): FishAutoState {
  const { lastRunAt, retry, nextCandle } = readFishAuto();
  const account = readFishAccountSettings();
  const state = { ...DEFAULT_FISH_AUTO, ...readFishAutoSchedule(account?.auto, account?.captureScheduleRevision), lastRunAt, retry, nextCandle };
  saveFishAuto(state);
  return state;
}
/** Keep a pending rate-limit retry on its original anchor. Short live schedules wake at the next applicable close. */
export function fishAutoNextAt(s:FishAutoState):number | null {
  if (s.mode !== 'auto') return null;
  if (s.retry) return s.retry.until;
  if (s.lastRunAt === null) return 0;
  return s.nextCandle?.intervalHours === s.hours ? s.nextCandle.at : s.lastRunAt + s.hours * HOUR;
}

/**
 * 同一台电脑开着好几个标签页时，只让一个去捕：谁先拿到「租约」谁捕，租约到期没续就让别人接手。
 * 返回是否拿到（或续上）租约。
 */
export function takeFishAutoLease(owner: string, now: number, ttlMs = 120_000): boolean {
  try {
    const current = JSON.parse(readPersistedStateRaw(leaseKey()) ?? 'null') as { owner?: string; until?: number } | null;
    if (current && current.owner !== owner && (current.until ?? 0) > now) return false;
    writePersistedStateRaw(leaseKey(), JSON.stringify({ owner, until: now + ttlMs }));
    const after = JSON.parse(readPersistedStateRaw(leaseKey()) ?? 'null') as { owner?: string } | null;
    return after?.owner === owner;
  } catch { return true; }
}
export function releaseFishAutoLease(owner: string): void {
  try { const current = JSON.parse(readPersistedStateRaw(leaseKey()) ?? 'null') as { owner?: string } | null; if (current?.owner === owner) writePersistedStateRaw(leaseKey(), JSON.stringify({ owner, until: 0 })); } catch { /* 到期自然失效 */ }
}
