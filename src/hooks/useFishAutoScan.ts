import { readFishAccountSettings } from '@/lib/fish/accountSettings';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { CAPTURE_CHAIN_LIVE_LOGICAL_KEY, DEFAULT_CONTINUITY_GAP_HOURS, activeCaptureSeen, captureGapContinues, readCaptureChainStore } from '@/lib/fish/captureContinuity';
import { useFishAccountSettings } from './useFishAccountSettings';
import { deviceRole, useFishDeviceRole } from '@/lib/fish/deviceRoles';
import { readFishLookbackPreference, resolveFishCaptureLookback } from '@/lib/fish/lookback';
/**
 * 定时自动捕捞的调度：网站开着（哪怕在后台标签页）就按设定的间隔自动捕一次。
 * 【用户要求】2026-10-21「自动模式下可以设置多长时间自动捕捉一次，只要电脑联着网，就进行自动捕捉。手动模式下，与现在的保持一致。」
 *
 * - 每 30 秒看一眼，另外在联网恢复、切回标签页时立刻看：到点、联着网、取数器空闲，就用和「开始捕捞」同一套设置捕一次（时间 = 现在）；
 * - 电脑睡眠 / 断网 / 浏览器关着时错过的那次，恢复后马上补上（只补一次，不会连补好几轮）；
 * - 同一台电脑开了多个标签页，只有拿到租约的那个去捕；
 * - 在自动模式下手动点「开始捕捞」也算一次，下次自动捕捞从这次往后数。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFishFeatures } from './useFishFeatures';
import { loadFishCardsForScan, readFishCaptureCombination } from '@/lib/fish/cards';
import { normalizeSniffRoles } from '@/lib/fish/sniffRoles';
import { buildFishScanSettings, type FishScanSelection } from '@/lib/fish/scanPlan';
import { readCaptureTurnoverSettings } from '@/lib/fish/turnoverSettings';
import { validFishInterval, fishAutoNextAt, fishAutoKey, fishAutoScheduleKey, readFishAuto, resetFishAuto, releaseFishAutoLease, saveFishAuto, saveFishAutoSchedule, takeFishAutoLease, type FishAutoMode, type FishAutoSchedule, type FishAutoState } from '@/lib/fish/autoScan';
import type { FishProgress, FishScanSettings } from '@/lib/fishScanner';
import { intervalOf } from '@/lib/deepDig/features';
import { intervalMs } from '@/lib/deepRsa/marketData';
import { readBinanceCooldown } from '@/lib/binanceRateLimit';

const HOUR_MS = 3_600_000;
const TICK_MS = 30_000, RETRY_MS = 5 * 60_000;
// 只有未配置连续间隔且回看跟随频率的旧设置可等下一根收盘。
// 滚动计时要逐轮核对同币是否仍命中，固定回看也不能跳过整个窗口。
function canWaitForCandle() {
  if (readFishAccountSettings()?.continuityGapHours !== undefined || !readFishLookbackPreference().followsInterval) return false;
  // 未保存过间隔的账号也可能已有按默认间隔捕到的币。
  const seen=activeCaptureSeen(readCaptureChainStore(getUserPrefix()+CAPTURE_CHAIN_LIVE_LOGICAL_KEY));
  const now=Date.now();
  return !Object.values(seen ?? {}).some(at=>captureGapContinues(at,now,DEFAULT_CONTINUITY_GAP_HOURS*HOUR_MS));
}
function deadline(state: FishAutoState) {
  return fishAutoNextAt(state.nextCandle && !canWaitForCandle()
    ? {...state, nextCandle:undefined} : state);
}
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
export interface FishAutoScan {
  mode: FishAutoMode; hours: number; nextAt: number | null; cooldownUntil?: number; lastRunAt: number | null; error: string; online: boolean; waiting: boolean; waitReason?: string;
  setMode: (mode: FishAutoMode) => void; setHours: (hours: number) => void; noteManualRun: () => void; resetDefaults: () => void;
  setSchedule: (schedule: FishAutoSchedule) => boolean;
}
export function useFishAutoScan(o: { account?: string; selection: FishScanSelection; start: (settings: FishScanSettings, reportProgress?: (value: FishProgress) => void) => Promise<FishProgress | void> | void; busy: () => boolean }): FishAutoScan {
  const defs = useFishFeatures();
  const capture = useFishDeviceRole(o.account,'capture');
  const { settings: accountSettings } = useFishAccountSettings();
  const [state, setStateRaw] = useState<FishAutoState>(readFishAuto);
  const [error, setError] = useState('');
  const [isOnline, setOnline] = useState(online);
  const [waitReason, wait] = useState('');
  const waiting = !!waitReason;
  const stateRef = useRef(state); stateRef.current = state;
  const latest = useRef(o); latest.current = o;
  const defsRef = useRef(defs); defsRef.current = defs;
  const generation = useRef(0);
  const owner = useRef(`tab-${Math.random().toString(36).slice(2)}-${Date.now()}`);
  const runningRef = useRef(false), retryAt = useRef(0);
  const setState = useCallback((next: FishAutoState) => { stateRef.current = next; setStateRaw(next); saveFishAuto(next); }, []);
  const resetDefaults = useCallback(() => { const s = resetFishAuto(); stateRef.current = s; setStateRaw(s); setError(''); wait(''); retryAt.current = 0; }, []);
  const savedAutoKey = JSON.stringify([accountSettings?.auto, accountSettings?.captureScheduleRevision]);
  useEffect(resetDefaults, [o.account, resetDefaults, savedAutoKey]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === fishAutoScheduleKey()) resetDefaults(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [resetDefaults]);

  const tick = useCallback(async () => {
    const s = stateRef.current, now = Date.now();
    setOnline(online());
    if (s.mode !== 'auto' || runningRef.current || deviceRole(latest.current.account,'capture') < 0) return;
    const nextAt = deadline(s)!;
    if (now < nextAt || now < retryAt.current) { wait(''); return; }
    if (!online()) { wait('等待联网'); return; }
    if (latest.current.busy()) { wait('等待取数器空闲'); return; }
    if (!takeFishAutoLease(owner.current, now)) { wait('等待其他页面释放捕捞权'); return; }
    // 另一个标签页刚捕过（租约交接期间）：以本机保存的最新时刻为准
    const saved = readFishAuto();
    const fresh = { ...s, lastRunAt: Math.max(s.lastRunAt ?? 0, saved.lastRunAt ?? 0) || null, nextCandle:saved.lastRunAt !== null && saved.lastRunAt >= (s.lastRunAt ?? 0) ? saved.nextCandle : s.nextCandle, retry: saved.retry };
    if ((deadline(fresh) ?? Infinity) > now) { wait(''); stateRef.current = fresh; setStateRaw(fresh); releaseFishAutoLease(owner.current); return; }
    const cooldown = readBinanceCooldown(now);
    if (cooldown) {
      setState({ ...fresh, retry: { anchorMs: fresh.retry?.anchorMs ?? now, until: cooldown.until } });
      releaseFishAutoLease(owner.current);
      return;
    }
    const cards = loadFishCardsForScan(defsRef.current.map(d => d.id));
    const turnover = readCaptureTurnoverSettings();
    const capture = readFishAccountSettings();
    const built = buildFishScanSettings({ continuityGapHours:capture?.continuityGapHours, razors:capture?.razors, flow:capture?.flow, roleJoin:capture?.roleJoin, cards, defs: defsRef.current, combination: readFishCaptureCombination(), roles: normalizeSniffRoles(capture?.roles), selection: latest.current.selection, time: '', lookbackHours: resolveFishCaptureLookback(readFishLookbackPreference(), fresh), turnoverFloors: turnover.enabled ? turnover.floors : [] });
    if (built.error !== undefined) { setError(`自动捕捞没开始：${built.error}`); retryAt.current = now + RETRY_MS; releaseFishAutoLease(owner.current); return; }
    setError(''); wait(''); runningRef.current = true;
    const account = latest.current.account, epoch = generation.current;
    const ownsRun = () => epoch === generation.current && latest.current.account === account &&
      stateRef.current.mode === 'auto' && stateRef.current.lastRunAt === now;
    const anchorMs = fresh.retry?.anchorMs;
    const logKey = fishAutoKey()+'.audit';
    const planned = deadline(fresh) || now;
    const log = (result?: FishProgress, ended = false) => {
      try {
        const history = JSON.parse(localStorage.getItem(logKey) || '[]');
        const entry = {planned,started:now,finished:ended ? Date.now() : undefined,waitReason,hidden:document.hidden,
          interval:Math.round(fresh.hours*HOUR_MS),lookback:built.settings.lookbackHours,continuityGapHours:built.settings.continuityGapHours,retry:anchorMs,
          status:result?.status ?? (ended?'未完成':'扫描中'),anchor:result?.anchorMs,cutoff:result?.cutoffMs,
          total:result?.total,done:result?.done,counts:result?.counts,perRoute:result?.algorithmHits,
          blocked:result?.blocked,wick:result?.wickSkipped,thin:result?.thin,delivery:result?.delivery,
          excluded:result?.exclusionDetails?.slice(0,3),cooldownUntil:result?.cooldownUntil,error:result?.error};
        localStorage.setItem(logKey,JSON.stringify([entry,...history.filter((row:{started:number})=>row.started!==now)].slice(0,64)));
      } catch { /* Local diagnostics cannot block capture. */ }
    };
    log();
    setState({ ...fresh, lastRunAt: now, nextCandle: undefined });
    let observedAt: number | undefined;
    const renew = setInterval(() => { if (generation.current === epoch) takeFishAutoLease(owner.current, Date.now()); }, TICK_MS);
    try {
      const result = (await latest.current.start(anchorMs ? { ...built.settings, anchorMs, automaticRetry: true } : built.settings, progress => {
        if (progress.anchorMs) observedAt ??= Date.now();
        const current = stateRef.current;
        if (!progress.cooldownUntil || current.retry?.until === progress.cooldownUntil || !ownsRun()) return;
        setState({ ...current, retry: { anchorMs: anchorMs ?? progress.anchorMs ?? now, until: progress.cooldownUntil } });
      })) || undefined;
      const cooldown = readBinanceCooldown();
      log(result,true);
      const errors = [result?.error, ...Object.values(result?.venues ?? {}).flatMap(venue => [venue.error, venue.skippedReason])];
      const limited = result?.status !== 'cancelled' && errors.some(message => /币安.*HTTP (?:429|418)\b/.test(message ?? ''));
      const current = stateRef.current;
      if (ownsRun()) {
        if (limited && cooldown) {
          setState({ ...current, retry: { anchorMs: anchorMs ?? result?.anchorMs ?? now, until: cooldown.until } });
        } else if (!anchorMs && result?.status === 'complete' && result.anchorMs && result.total && current.hours === fresh.hours && fresh.hours <= 5/60 && canWaitForCandle() &&
          !result.failedRequests && !result.counts.failed && !result.counts.gap && !result.counts.readings && !Object.values(result.venues ?? {}).some(v=>v.status !== 'complete')) {
          const periods = (built.settings.algorithms ?? []).map(a=>intervalMs(intervalOf(a.feature)));
          if (built.settings.downwardWick?.enabled) periods.push(300000);
          periods.push(...(result.exclusionPeriods ?? []));
          const interval = fresh.hours * HOUR_MS;
          if (periods.length && Math.min(...periods) <= 300000 && periods.every(period=>period >= interval)) {
            const anchor = result.anchorMs;
            const toNext = Math.min(...periods.map(period=>period-anchor%period));
            // A fresh closed candle is the first point at which any selected input can change.
            const at = (observedAt ?? now) + toNext + 1000;
            setState({...current,retry:undefined,nextCandle:{at,intervalHours:fresh.hours}});
          }
        } else if (current.retry) {
          setState({ ...current, retry: undefined });
        }
      }
    }
    catch (e) { log(undefined,true); setError(`自动捕捞出错：${e instanceof Error ? e.message : String(e)}`); }
    finally { clearInterval(renew); runningRef.current = false; releaseFishAutoLease(owner.current); }
  }, [setState, waitReason]);
  const tickRef = useRef(tick); tickRef.current = tick;

  useEffect(() => {
    const run = () => { void tickRef.current(); };
    const timer = setInterval(run, TICK_MS);
    const onVisible = () => { if (typeof document === 'undefined' || !document.hidden) run(); };
    window.addEventListener('online', run); window.addEventListener('offline', run); window.addEventListener('focus', run); document.addEventListener('visibilitychange', onVisible);
    run();
    return () => { generation.current++; clearInterval(timer); window.removeEventListener('online', run); window.removeEventListener('offline', run); window.removeEventListener('focus', run); document.removeEventListener('visibilitychange', onVisible); releaseFishAutoLease(owner.current); };
  }, [o.account]);
  const nextAt = deadline(state);
  // Wake at the actual deadline and promptly claim an overdue scan once the scanner is free.
  useEffect(() => {
    if (state.mode !== 'auto' || !capture.enabled || !isOnline) return;
    if (waiting || (nextAt !== null && nextAt > 0 && nextAt <= Date.now())) {
      const timer = setInterval(() => void tickRef.current(), 1000);
      return () => clearInterval(timer);
    }
    if (!nextAt || nextAt <= Date.now()) return;
    const timer = setTimeout(() => {
      if (runningRef.current) wait('等待本轮结束');
      else void tickRef.current();
    }, Math.max(0, nextAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state.mode, nextAt, capture.enabled, isOnline, waiting]);
  // 打开自动模式 / 改间隔后马上看一眼（刚打开自动就会立刻捕第一次）
  useEffect(() => { void tickRef.current(); }, [state.mode, state.hours, capture.enabled]);

  const setMode = useCallback((mode: FishAutoMode) => { retryAt.current = 0; setError(''); setState({ ...stateRef.current, mode, nextCandle: undefined, retry: undefined, ...(mode === 'auto' && stateRef.current.mode !== 'auto' ? { lastRunAt: null } : {}) }); }, [setState]);
  const setHours = useCallback((hours: number) => setState({ ...stateRef.current, hours, nextCandle:undefined }), [setState]);
  const setSchedule = useCallback((schedule: FishAutoSchedule) => {
    if (!validFishInterval(schedule.hours)) return false;
    const saved = saveFishAutoSchedule(schedule);
    retryAt.current = 0;
    setError('');
    const current = stateRef.current;
    setState({ ...current, ...schedule, nextCandle:undefined, retry: schedule.mode === 'auto' ? current.retry : undefined, lastRunAt: schedule.mode === 'auto' && current.mode !== 'auto' ? null : current.lastRunAt });
    return saved;
  }, [setState]);
  const noteManualRun = useCallback(() => { if (stateRef.current.mode === 'auto') setState({ ...stateRef.current, lastRunAt: Date.now(), nextCandle:undefined, retry: undefined }); }, [setState]);
  return { mode: state.mode, hours: state.hours, nextAt, cooldownUntil: state.mode === 'auto' ? state.retry?.until : undefined, lastRunAt: state.lastRunAt, error, online: isOnline, waiting, waitReason, setMode, setHours, setSchedule, noteManualRun, resetDefaults };
}
