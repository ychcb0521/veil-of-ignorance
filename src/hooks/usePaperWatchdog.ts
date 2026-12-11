import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PAPER_HEARTBEAT_MS,
  buildPaperWatchdogBeat,
  readPaperWatchdogCloud,
  registerPaperWatchdog,
  sendPaperWatchdogBeat,
  watchdogEmail,
  type PaperWatchdogCloud,
  type PaperWatchdogRow,
} from '@/lib/fish/paperWatchdog';

export interface PaperWatchdogState {
  cloud: PaperWatchdogCloud | null | undefined;
  busy: boolean;
  issue: string;
  lastBeatAt?: number;
  lastError?: string;
  toggle: (enabled: boolean, recipient: string, signal?: AbortSignal) => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * paper-watchdog-v1：在网页打开期间读取云端状态，并在开启后每分钟上报一次模拟盘心跳。
 */
export function usePaperWatchdog(
  owner: string | undefined,
  rows: readonly PaperWatchdogRow[] | undefined,
  mailEnabled: boolean,
): PaperWatchdogState {
  const [cloud, setCloud] = useState<PaperWatchdogCloud | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [lastBeatAt, setLastBeatAt] = useState<number>();
  const [lastError, setLastError] = useState<string>();
  const latest = useRef({ rows: rows ?? [], mailEnabled });
  latest.current = { rows: rows ?? [], mailEnabled };

  const refresh = useCallback(async () => {
    if (!owner) {
      setCloud(undefined);
      return;
    }
    try {
      const row = await readPaperWatchdogCloud(owner);
      setCloud(row);
      setIssue('');
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '模拟盘看门狗状态读取失败');
    }
  }, [owner]);

  const beat = useCallback(async () => {
    if (!owner || !cloud?.enabled) return;
    try {
      const accepted = await sendPaperWatchdogBeat(
        buildPaperWatchdogBeat(latest.current.rows, Date.now(), latest.current.mailEnabled),
      );
      if (accepted) {
        setLastBeatAt(Date.now());
        setLastError(undefined);
      } else {
        setLastError('云端未接受本次模拟盘心跳，请检查账号或重新开启');
      }
    } catch (error) {
      setLastError(error instanceof Error ? error.message : '模拟盘心跳上报失败');
    }
  }, [owner, cloud?.enabled]);

  useEffect(() => {
    void refresh();
    if (!owner) return;
    const timer = window.setInterval(() => void refresh(), PAPER_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  }, [owner, refresh]);

  useEffect(() => {
    if (!owner || !cloud?.enabled) return;
    void beat();
    const timer = window.setInterval(() => void beat(), PAPER_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  }, [owner, cloud?.enabled, beat]);

  const toggle = useCallback(async (enabled: boolean, recipient: string, signal?: AbortSignal) => {
    if (!owner || busy) {
      if (signal) throw Error('请确认已登录且没有其他模拟盘看门狗操作');
      return;
    }
    if (enabled && !watchdogEmail(recipient)) {
      if (signal) throw Error('请填写有效的收件邮箱');
      setIssue('请填写有效的收件邮箱');
      return;
    }
    setBusy(true);
    setIssue('');
    try {
      const targetRecipient = enabled ? recipient.trim() : (cloud?.recipient || recipient.trim() || 'off@invalid.example');
      await registerPaperWatchdog(targetRecipient, enabled, signal);
      if (!enabled) {
        setLastBeatAt(undefined);
        setLastError(undefined);
      }
      if (signal) void refresh(); else await refresh();
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '模拟盘看门狗设置失败');
      if (signal) throw error;
    } finally {
      setBusy(false);
    }
  }, [owner, busy, cloud?.recipient, refresh]);

  return { cloud, busy, issue, lastBeatAt, lastError, toggle, refresh };
}
