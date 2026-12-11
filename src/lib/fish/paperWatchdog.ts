/**
 * paper-watchdog-v1：模拟盘云端看门狗。
 * 开着网页时每分钟向 Supabase 上报一次心跳与模拟持仓自查结果；
 * 云端每分钟检查：有模拟持仓时超 5 分钟无心跳、判定落后超 3 分钟、或退出/卖出邮件超 2 分钟未落账/未发出时发邮件。
 * 见 supabase/migrations/20261208120000_paper_watchdog.sql。
 */
import { supabase } from '@/integrations/supabase/client';
import { BUILD_STAMP } from '@/lib/buildStamp';
import { watchdogEmail } from './executorWatchdog';

export const PAPER_WATCHDOG_VERSION = 'paper-watchdog-v1';
export const PAPER_HEARTBEAT_MS = 60_000;
export const PAPER_LAG_LIMIT_MS = 3 * 60_000;
export const PAPER_EXIT_LIMIT_MS = 2 * 60_000;
export const PAPER_MAIL_STALE_MS = 30 * 60_000;
const PAPER_MAX_INCIDENTS = 20;

export interface PaperWatchdogCloud {
  enabled: boolean;
  recipient: string;
  last_beat_at: string | null;
  notified_state: 'ok' | 'down' | 'fault';
  notified_detail: string | null;
  notified_at: string | null;
  last_mail_error: string | null;
}

export interface PaperWatchdogRow {
  id: string;
  symbol: string;
  open: boolean;
  evaluatedAt?: number;
  pendingExitAt?: number;
  alertAt?: number;
  mailPending?: boolean;
}

export interface PaperWatchdogIncident {
  kind: 'lag' | 'exit' | 'mail';
  id: string;
  text: string;
}

export interface PaperWatchdogBeat {
  version: string;
  build: string;
  openCount: number;
  incidents: PaperWatchdogIncident[];
}

export { watchdogEmail };

export function paperWatchdogIncidents(
  rows: readonly PaperWatchdogRow[],
  now: number,
  mailEnabled: boolean,
): PaperWatchdogIncident[] {
  const latestClosedMinute = Math.floor((now - 1000) / 60_000) * 60_000;
  const incidents: PaperWatchdogIncident[] = [];
  for (const row of rows) {
    if (row.open && row.evaluatedAt !== undefined && latestClosedMinute - row.evaluatedAt > PAPER_LAG_LIMIT_MS) {
      const lagMinutes = Math.floor((latestClosedMinute - row.evaluatedAt) / 60_000);
      incidents.push({
        kind: 'lag',
        id: row.id,
        text: `${row.symbol} 模拟盘判定落后 ${lagMinutes} 分钟`,
      });
    }
    if (row.open && row.pendingExitAt !== undefined && now - row.pendingExitAt > PAPER_EXIT_LIMIT_MS) {
      incidents.push({
        kind: 'exit',
        id: row.id,
        text: `${row.symbol} 模拟盘退出到点超过 2 分钟未落账`,
      });
    }
    if (
      mailEnabled
      && row.mailPending
      && row.alertAt !== undefined
      && now - row.alertAt > PAPER_EXIT_LIMIT_MS
      && now - row.alertAt <= PAPER_MAIL_STALE_MS
    ) {
      incidents.push({
        kind: 'mail',
        id: row.id,
        text: `${row.symbol} 模拟盘卖出邮件超过 2 分钟未发出`,
      });
    }
  }
  return incidents.slice(0, PAPER_MAX_INCIDENTS);
}

export function buildPaperWatchdogBeat(
  rows: readonly PaperWatchdogRow[],
  now: number,
  mailEnabled: boolean,
): PaperWatchdogBeat {
  return {
    version: PAPER_WATCHDOG_VERSION,
    build: BUILD_STAMP,
    openCount: rows.filter(row => row.open).length,
    incidents: paperWatchdogIncidents(rows, now, mailEnabled),
  };
}

export async function readPaperWatchdogCloud(owner: string): Promise<PaperWatchdogCloud | null> {
  const { data, error } = await supabase
    .from('paper_watchdog' as never)
    .select('enabled,recipient,last_beat_at,notified_state,notified_detail,notified_at,last_mail_error')
    .eq('owner', owner)
    .maybeSingle();
  if (error) {
    throw Error(
      /paper_watchdog/.test(error.message) && /exist|schema cache/i.test(error.message)
        ? '模拟盘看门狗的数据库部分还没安装'
        : error.message,
    );
  }
  return data as PaperWatchdogCloud | null;
}

export async function registerPaperWatchdog(recipient: string, enabled: boolean, signal?: AbortSignal): Promise<void> {
  const request = supabase.rpc('paper_watchdog_register' as never, {
    p_recipient: recipient.trim(),
    p_enabled: enabled,
  } as never);
  const { error } = await (signal ? request.abortSignal(signal) : request);
  if (error) {
    throw Error(
      /function .*paper_watchdog_register|schema cache/i.test(error.message)
        ? '模拟盘看门狗的数据库部分还没安装'
        : error.message,
    );
  }
}

export async function sendPaperWatchdogBeat(beat: PaperWatchdogBeat): Promise<boolean> {
  const { data, error } = await supabase.rpc('paper_watchdog_beat' as never, {
    p_beat: beat,
  } as never);
  if (error) {
    throw Error(
      /function .*paper_watchdog_beat|schema cache/i.test(error.message)
        ? '模拟盘看门狗的数据库部分还没安装'
        : error.message,
    );
  }
  return data === true;
}
