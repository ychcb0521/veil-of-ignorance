/**
 * executor-watchdog-v1：网页这边开启／关闭云端看门狗。
 * 令牌在浏览器里随机生成，只交给本机执行端；云端只登记它的 SHA-256。见 scripts/usdt-watchdog.ts 与
 * supabase/migrations/20261207120000_executor_watchdog.sql。
 */
import { supabase } from '@/integrations/supabase/client';

export const EXECUTOR_WATCHDOG_VERSION = 'executor-watchdog-v1';

export interface ExecutorWatchdogCloud {
  enabled: boolean; recipient: string; last_beat_at: string | null; notified_state: 'ok' | 'down' | 'fault';
  notified_detail: string | null; notified_at: string | null; last_mail_error: string | null;
  /** 执行端最近一次心跳（含 build，如 veil-build:2026-12-11-1068）；旧查询没有此列。 */
  beat?: { build?: unknown } | null;
}

/** 从执行端心跳的 build 读出版本号（veil-build:…-1068 → 1068）；读不出返回 undefined。 */
export function executorBuildNumber(build: unknown): number | undefined {
  const match = typeof build === 'string' ? /^veil-build:\d{4}-\d{2}-\d{2}-(\d+)$/.exec(build) : null;
  return match ? Number(match[1]) : undefined;
}
export interface ExecutorWatchdogLocal { version: string; configured: boolean; verifyBeat?:boolean; lastBeatAt?: number; lastError?: string }
export interface ExecutorWatchdogConfig { url: string; key: string; owner: string; token: string }

const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');

export async function newWatchdogToken() {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  return { token, hash };
}

export const watchdogEmail = (value: string) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(value.trim()) && value.trim().length <= 254;

export async function readWatchdogCloud(owner: string, signal?: AbortSignal): Promise<ExecutorWatchdogCloud | null> {
  const request = supabase.from('executor_watchdog' as never)
    .select('enabled,recipient,last_beat_at,beat,notified_state,notified_detail,notified_at,last_mail_error').eq('owner', owner);
  const { data, error } = await (signal ? request.abortSignal(signal) : request).maybeSingle();
  if (error) throw Error(/executor_watchdog/.test(error.message) && /exist|schema cache/i.test(error.message)
    ? '云端看门狗的数据库部分还没安装' : error.message);
  return data as ExecutorWatchdogCloud | null;
}

export async function registerWatchdog(hash: string, recipient: string, enabled: boolean, signal?: AbortSignal) {
  const request = supabase.rpc('executor_watchdog_register' as never, { p_token_hash: hash, p_recipient: recipient.trim(), p_enabled: enabled } as never);
  const { error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw Error(/function .*executor_watchdog_register|schema cache/i.test(error.message) ? '云端看门狗的数据库部分还没安装' : error.message);
}

export function watchdogExecutorConfig(owner: string, token: string): ExecutorWatchdogConfig {
  const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '');
  const key = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '');
  if (!url || !key) throw Error('网页缺少云端地址');
  return { url, key, owner, token };
}
