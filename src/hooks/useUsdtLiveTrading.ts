import { readInstantPositionSettings } from '@/lib/fish/instantPositionSettings';
import { usdtIssueText, USDT_LIST_SUPERSEDED, USDT_LIST_RECHECK } from '@/lib/fish/usdtIssueText';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { useUsdtFollow } from './useUsdtFollow';
import { usdtMirrorRevision, type UsdtMirrorHistory, type UsdtMirrorSnapshot } from '@/lib/fish/usdtPositionMirror';
import { readFishPreferences, updateFishPreference } from '@/lib/fish/fishPreferencesDb';
import { readUsdtCampaigns, saveUsdtCampaignBatch, syncClosedUsdtCampaigns } from '@/lib/fish/usdtLiveCampaignStore';
import { withUsdtOrderActions, type UsdtLiveCampaign } from '@/lib/fish/usdtLiveCampaign';

type Follow = ReturnType<typeof useUsdtFollow>;
const recentHistory = 86_400_000;
const retryOverlap = 120_000;
const EMPTY_HISTORIES: ReadonlyMap<string, UsdtMirrorHistory> = new Map();

function usePositionHistories(snapshot: UsdtMirrorSnapshot | undefined, read: Follow['readPositionHistory'], attempt: number) {
  const [histories, setHistories] = useState(EMPTY_HISTORIES);
  const positions = useRef(snapshot?.positions);
  positions.current = snapshot?.positions;
  const hasPositions = !!snapshot?.positions.length;
  useEffect(() => {
    setHistories(EMPTY_HISTORIES);
    if (!hasPositions) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const history = new Map<string, UsdtMirrorHistory>();
    const retryAt = new Map<string, number>();
    let busy = false;
    const tick = async () => {
      if (busy || signal.aborted) return;
      busy = true;
      try {
        const rows = positions.current ?? [];
        const revisions = new Set(rows.map(usdtMirrorRevision));
        for (const revision of history.keys()) {
          if (!revisions.has(revision)) {
            history.delete(revision);
            retryAt.delete(revision);
          }
        }
        for (const position of rows) {
          if (signal.aborted) return;
          const revision = usdtMirrorRevision(position);
          if (history.has(revision) && Date.now() < (retryAt.get(revision) ?? Infinity)) continue;
          let result: UsdtMirrorHistory;
          try { result = await read(position, signal); }
          catch (error) { result = { fills: [], issue: error instanceof Error ? error.message : '币安成交读取失败' }; }
          if (signal.aborted || !positions.current?.some(row => usdtMirrorRevision(row) === revision)) continue;
          history.set(revision, result);
          if (!result.openedAt && result.issue) retryAt.set(revision, Date.now() + 24_000);
          else retryAt.delete(revision);
          setHistories(new Map(history));
        }
      } finally { busy = false; }
    };
    const refresh = () => void tick();
    const timer = window.setInterval(refresh, 8000);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      lifetime.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [hasPositions, read, attempt]);
  return hasPositions ? histories : EMPTY_HISTORIES;
}

export function useUsdtLiveTrading(owner: string | undefined, follow: Pick<Follow, 'connected' | 'positionMirror' | 'campaignMirror' | 'readPositions' | 'readCampaigns' | 'readPositionHistory'> & Partial<Pick<Follow, 'statuses' | 'startedAt'>>,
  onCampaigns?: (rows: readonly UsdtLiveCampaign[]) => void) {
  const statuses = useRef(follow.statuses);
  statuses.current = follow.statuses;
  const { connected, positionMirror, campaignMirror, readPositions, readCampaigns, readPositionHistory } = follow;
  const [positionView, setPositionView] = useState<{
    owner: string; snapshot?: UsdtMirrorSnapshot; receivedAt?: number; issue?: string;
  }>();
  const [archiveView, setArchiveView] = useState<{ owner: string; issue?: string }>();
  const [openCampaigns, setOpenCampaigns] = useState<{ owner: string; rows: UsdtLiveCampaign[] }>();
  const wakePositions = useRef<() => void>();
  const wakeCampaigns = useRef<() => void>();
  const campaignObserver = useRef(onCampaigns);
  campaignObserver.current = onCampaigns;
  const current = connected && positionView?.owner === owner ? positionView : undefined;
  const snapshotClock = useRef(current);
  snapshotClock.current = current;
  const campaignRevision = current?.snapshot?.positions.map(usdtMirrorRevision).join('\n');
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const retryPositions = useCallback(() => {
    wakePositions.current?.();
    wakeCampaigns.current?.();
    setHistoryAttempt(value => value + 1);
  }, []);

  useEffect(() => {
    if (!owner || !connected || !positionMirror) {
      setPositionView(undefined);
      return;
    }
    const lifetime = new AbortController();
    let busy = false;
    let timer: number;
    let rechecking = false;
    const refresh = () => {
      if (busy || lifetime.signal.aborted) return;
      window.clearTimeout(timer);
      busy = true;
      const started = performance.now();
      const retry = rechecking;
      rechecking = false;
      void readPositions(lifetime.signal).then(snapshot => {
        if (!lifetime.signal.aborted) setPositionView({ owner, snapshot, receivedAt: performance.now() });
      }, error => {
        if (lifetime.signal.aborted) return;
        const issue = error instanceof Error ? error.message : '币安持仓读取失败';
        rechecking = !retry && issue === USDT_LIST_SUPERSEDED;
        // Keep the issue truthy throughout revalidation. The old snapshot is for display only.
        const message = rechecking ? USDT_LIST_RECHECK : issue;
        setPositionView(prior => ({ owner,
          snapshot: prior?.owner === owner ? prior.snapshot : undefined,
          receivedAt: prior?.owner === owner ? prior.receivedAt : undefined,
          issue: message }));
      }).finally(() => {
        busy = false;
        if (lifetime.signal.aborted) return;
        // Shift the 8s poll away from competing reads. One short retry per normal cycle.
        const elapsed = performance.now() - started;
        const delay = rechecking ? 550 + Math.random() * 350 : Math.max(1000, 8000 - elapsed);
        timer = window.setTimeout(refresh, delay);
      });
    };
    wakePositions.current = refresh;
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => { lifetime.abort(); wakePositions.current = undefined; window.clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [owner, connected, positionMirror, readPositions]);

  useEffect(() => {
    if (!owner || !connected || !campaignMirror || typeof indexedDB === 'undefined') {
      setOpenCampaigns(undefined);
      setArchiveView(undefined);
      return;
    }
    const lifetime = new AbortController();
    const { signal } = lifetime;
    // Recheck the recent fills once for accounts synced by the older browser. Campaign IDs make the scan idempotent.
    const cursorKey = 'usdt-campaign-sync-v2/' + encodeURIComponent(owner);
    let busy = false;
    let checkedMarginHistory = false;
    const sync = async () => {
      if (signal.aborted) return;
      const [previous] = await readFishPreferences<number>([cursorKey]);
      const open = (await readUsdtCampaigns(owner, saved => !saved.campaign.closedAt))
        .map(({ campaign }) => ({ symbol: campaign.symbol, openedAt: campaign.openedAt }));
      if (signal.aborted) return;
      const sample = snapshotClock.current;
      const exchangeTime = sample?.snapshot && sample.receivedAt !== undefined
        ? Math.round(sample.snapshot.observedAt + performance.now() - sample.receivedAt) : undefined;
      // A cursor from an executor that previously reported a future time must not block subsequent syncs.
      const resetCursor = previous !== undefined && exchangeTime !== undefined && previous > exchangeTime + 60_000;
      const since = Math.max(1, ((resetCursor ? undefined : previous) ?? (exchangeTime ?? Date.now()) - recentHistory) - retryOverlap);
      // The old archive cursor can skip a previous close. Recheck the normal 24-hour window on first opt-in.
      let refreshMargin = false;
      if (!checkedMarginHistory && follow.startedAt) {
        try { refreshMargin = !!readInstantPositionSettings(owner)?.adaptiveMargin; }
        catch { /* A bad sizing preference must never interrupt the ordinary fill stream. */ }
      }
      const marginStart = Math.max(1, (exchangeTime ?? Date.now()) - recentHistory - retryOverlap);
      const batch = await readCampaigns(refreshMargin ? Math.min(since, marginStart) : since, open, signal);
      if (signal.aborted) return;
      // Start settlement calibration before archive storage and cloud sync.
      const campaigns = batch.campaigns.map(row => withUsdtOrderActions(row, statuses.current ?? []));
      campaignObserver.current?.(campaigns);
      if (refreshMargin && !batch.incomplete) checkedMarginHistory = true;
      await saveUsdtCampaignBatch(owner, campaigns, batch.observedAt);
      if (signal.aborted) return;
      setOpenCampaigns({ owner, rows: campaigns.filter(row => !row.closedAt) });
      await updateFishPreference<number>(cursorKey, cursor =>
        resetCursor && cursor === previous ? batch.observedAt : Math.max(cursor ?? 0, batch.observedAt));
      await syncClosedUsdtCampaigns(owner, signal, statuses.current);
      if (!signal.aborted) setArchiveView({ owner, issue: batch.incomplete ? '部分较早成交超出币安可查询范围' : undefined });
    };
    let queued = false;
    const refresh = (queue = false) => {
      if (signal.aborted) return;
      if (busy) { queued ||= queue; return; }
      busy = true;
      // Non-blocking lock requests cannot take an abort signal. The work itself checks the effect's lifetime.
      const work = navigator.locks ? navigator.locks.request('veil-usdt-campaign:' + owner, { ifAvailable: true },
        lock => lock ? sync() : undefined) : sync();
      void work.catch(error => {
        if (!signal.aborted) setArchiveView({ owner, issue: error instanceof Error ? error.message : '实盘战役等待同步' });
      }).finally(() => {
        busy = false;
        if (queued) { queued = false; refresh(); }
      });
    };
    const poll = () => refresh();
    wakeCampaigns.current = () => refresh(true);
    const interval = window.setInterval(poll, 16_000);
    window.addEventListener('online', poll);
    if (!positionMirror || snapshotClock.current?.snapshot) poll();
    return () => { lifetime.abort(); wakeCampaigns.current = undefined; window.clearInterval(interval); window.removeEventListener('online', poll); };
  }, [owner, connected, positionMirror, campaignMirror, readCampaigns, follow.startedAt]);

  useEffect(() => {
    if (campaignRevision !== undefined) wakeCampaigns.current?.();
  }, [campaignRevision]);
  const histories = usePositionHistories(current?.snapshot, readPositionHistory, historyAttempt);
  return { snapshot: current?.snapshot, issue: usdtIssueText(current?.issue), retryPositions, histories,
    openCampaigns: connected && openCampaigns?.owner === owner ? openCampaigns?.rows : undefined,
    archiveIssue: archiveView?.owner === owner ? usdtIssueText(archiveView?.issue) : undefined };
}
