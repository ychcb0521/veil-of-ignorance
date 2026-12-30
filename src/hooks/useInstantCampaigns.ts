import {paperSeatSeed} from '@/lib/fish/instantAdmission';
import {seatRequest} from '@/lib/fish/instantSeatCloud';
import { useEffect, useMemo, useRef, useState } from 'react';
import { recordA45Peak, instantCampaignInput, instantCostModelOf, instantPositionInput, type InstantPositionFill, type InstantPositionInput, type InstantCampaignInput, type InstantCampaignSnapshot } from '@/lib/fish/instantCampaign';
import { readInstantPositionLedger, reconcileOpenInstantPositions, type InstantPositionClose, readPendingInstantCampaignJobs, saveInstantCampaignInput, saveInstantPosition, saveInstantCampaignSnapshot, subscribeInstantCampaigns, syncInstantCampaign } from '@/lib/fish/instantCampaignStore';
import { readPageInstantCampaignCandles, buildPageInstantCampaign, openPageInstantPosition } from './useFish';
import type { FishCdaTracking } from './useFishCdaTracking';
import { instantCostModel, readInstantFeeRates } from '@/lib/fish/instantCosts';
import { loadInstantFunding, refreshInstantFunding } from '@/lib/fish/instantFunding';

function campaignIssueDetail(error: unknown): string {
  if (!(error instanceof Error)) return '';
  const message = error.message.trim();
  if (/<!doctype\s+html|<html\b|<script\b/i.test(message)) return '云端接口返回了网页，稍后会自动重试。';
  return message.length > 180 ? message.slice(0, 180) + '…' : message;
}

export function useInstantCampaigns(owner: string | undefined, cda: FishCdaTracking, autoPositions = false) {
  const inputs = useMemo<(InstantPositionInput | InstantCampaignInput)[]>(() => [...(cda.localSales ?? []), ...(cda.admitted ?? [])].flatMap(({ record, round }) => {
    const alert = cda.alerts.get(record.id);
    const input = alert ? instantCampaignInput(record, round, alert, cda.monitorResults?.get(record.id)) : autoPositions ? instantPositionInput(record, round) : undefined;
    return input ? [input] : [];
  }), [cda.admitted, cda.localSales, cda.alerts, cda.monitorResults, autoPositions]);
  const latest = useRef(inputs);
  latest.current = inputs;
  const wake = useRef<() => void>();
  const [issue, setIssue] = useState('');
  const [ledger, setLedger] = useState<{ owner?: string; positions: InstantPositionFill[]; history: InstantPositionClose[] }>({ positions: [], history: [] });
  useEffect(() => {
    if (!owner || !autoPositions) return;
    let alive = true, revision = 0;
    const read = async () => {
      const epoch = ++revision;
      const next = await readInstantPositionLedger(owner);
      if (alive && epoch === revision) setLedger({ owner, ...next });
    };
    const refresh = () => void read().catch(() => undefined);
    const unsubscribe = subscribeInstantCampaigns(owner, refresh);
    refresh();
    const lifetime = new AbortController();
    let reconciling = false, seeded = false;
    const reconcile = async () => {
      if (reconciling || !navigator.onLine) return;
      reconciling = true;
      try {
        await reconcileOpenInstantPositions(owner,lifetime.signal);
        if(!seeded && !lifetime.signal.aborted){
          const seed=await paperSeatSeed(owner);
          if(seed.length && !lifetime.signal.aborted) await seatRequest(owner,'initial','initial',Date.now(),'seed',seed);
          seeded=true;
        }
      }
      catch { /* Keep local executions and retry when connectivity returns. */ }
      finally { reconciling = false; }
    };
    void reconcile();
    // 未平仓计费模拟仓：每 10 分钟补读资金费结算（缓存足够新时不请求币安）。
    const fund = () => {
      if (!navigator.onLine) return;
      void readInstantPositionLedger(owner).then(({ positions }) => {
        const costed = positions.filter(position => instantCostModelOf(position));
        if (costed.length) return refreshInstantFunding(costed, lifetime.signal);
      }).then(() => { if (alive) refresh(); }).catch(() => undefined);
    };
    fund();
    const fundingTimer = window.setInterval(fund, 10 * 60_000);
    const timer = window.setInterval(reconcile, 60_000);
    window.addEventListener('online', reconcile);
    window.addEventListener('focus', reconcile);
    return () => {
      alive = false;
      lifetime.abort();
      window.clearInterval(timer);
      window.clearInterval(fundingTimer);
      window.removeEventListener('online', reconcile);
      window.removeEventListener('focus', reconcile);
      unsubscribe();
    };
  }, [owner, autoPositions]);

  useEffect(() => {
    setIssue('');
    if (!owner || typeof indexedDB === 'undefined') return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let running = false, requested = false, needsRetry = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const seen = new Set<string>();
    const retries = new Map<string, { at: number; issue: string }>();

    let uploading: string | undefined;
    let backlog = false;
    const startUpload = (snapshot: InstantCampaignSnapshot) => {
      if (uploading) {
        if (uploading !== snapshot.id) backlog = true;
        return;
      }
      uploading = snapshot.id;
      const upload = () => syncInstantCampaign(owner, snapshot, signal);
      // Never keep the position-processing lock while waiting for the archive service.
      const work = navigator.locks
        ? navigator.locks.request('veil-instant-archive:' + owner, { signal }, upload)
        : upload();
      void Promise.resolve(work).then(() => { retries.delete(snapshot.id); }).catch(error => {
        if (signal.aborted) return;
        const detail = campaignIssueDetail(error);
        const reason = /failed to fetch|networkerror|load failed|router_external_target_error|timeout|超时/i.test(detail)
          ? '云端归档暂未确认，本机已保存，将自动核对重试' : detail;
        retries.set(snapshot.id, { at: Date.now() + 30_000,
          issue: snapshot.source.symbol + ' · 战役待同步' + (reason ? '（' + reason + '）' : '') });
      }).finally(() => {
        uploading = undefined;
        if (signal.aborted) return;
        setIssue(retries.values().next().value?.issue ?? '');
        if (backlog) { backlog = false; tick(); }
        else if (retries.size && !running) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(tick, 30_000);
        }
      });
    };

    const process = async () => {
      for (const input of latest.current) {
        if (signal.aborted) return;
        const key = input.id + ('sell' in input ? ':sold' : ':admitted');
        if (seen.has(key)) continue;
        if ('sell' in input) await saveInstantCampaignInput(owner, input);
        else if(!input.instantSeatVersion) await saveInstantPosition(owner, input); // v1 jobs exist only on the reserving device
        seen.add(key);
        retries.delete(input.id);
      }
      if (navigator.onLine === false) return;
      const jobs = await readPendingInstantCampaignJobs(owner, autoPositions);
      const pending = new Set(jobs.map(job => job.input.id));
      for (const id of retries.keys()) if (!pending.has(id)) retries.delete(id);
      // Record new positions before attempting potentially slow cloud writes for earlier sales.
      jobs.sort((a, b) => Number('sell' in a.input) - Number('sell' in b.input));
      for (const job of jobs) {
        if (signal.aborted) return;
        if ((retries.get(job.input.id)?.at ?? 0) > Date.now()) continue;
        let snapshot = job.snapshot;
        try {
          if (!('sell' in job.input)) {
            if (!autoPositions || job.opened) continue;
            // instant-cost-v1：开仓那一刻冻结费率，之后改费率只影响新开的仓。
            const opened = { ...await openPageInstantPosition(job.input, signal), costs: instantCostModel(job.input.paperAdmission && job.input.monitor?.plan.paperGap?.return373B
              ? {takerRate:.0005,makerRate:.0005} : readInstantFeeRates()) };
            if (!signal.aborted) await saveInstantPosition(owner, job.input, opened);
            retries.delete(job.input.id);
            continue;
          }
          if (!snapshot) {
            const frozen = await buildPageInstantCampaign({ ...job.input, opened: job.opened }, signal);
            if (signal.aborted) return;
            // 计费仓位平仓时冻结币安资金费结算记录；读取失败按原有节奏 30 秒后重试，不生成缺资金费的快照。
            if (instantCostModelOf(frozen) && !frozen.funding)
              frozen.funding = await loadInstantFunding(frozen.source, frozen.buyAt, frozen.sell.at, signal);
            if (signal.aborted) return;
            if (frozen.instantPosition?.marginDecision?.a45) {
              await recordA45Peak(owner,frozen,(from,to)=>readPageInstantCampaignCandles(frozen.source,'1m',from,to,signal));
              if (signal.aborted) return;
            }
            snapshot = await saveInstantCampaignSnapshot(owner, frozen);
          }
          if (!signal.aborted) startUpload(snapshot);
        } catch (error) {
          if (signal.aborted) return;
          const detail = campaignIssueDetail(error);
          const issue = job.input.source.symbol + (snapshot ? ' · 战役待同步' : 'sell' in job.input ? ' · 战役待生成' : ' · 等待开仓价')
            + (detail ? '（' + detail + '）' : '');
          retries.set(job.input.id, { at: Date.now() + 30_000, issue });
        }
      }
      if (!signal.aborted) setIssue(retries.values().next().value?.issue ?? '');
    };

    const tick = () => {
      if (signal.aborted) return;
      if (running) { requested = true; return; }
      running = true;
      needsRetry = false;
      clearTimeout(retryTimer);
      const work = navigator.locks
        ? navigator.locks.request('veil-instant-campaign:' + owner, { signal }, process)
        : process();
      void work.catch(error => {
        if (!signal.aborted) {
          needsRetry = true;
          const detail = campaignIssueDetail(error);
          setIssue(detail ? '消化吸收 · ' + detail : '消化吸收等待重试');
        }
      }).finally(() => {
        running = false;
        if (signal.aborted) return;
        if (requested) { requested = false; tick(); }
        else if (needsRetry || retries.size || latest.current.some(input => !seen.has(input.id + ('sell' in input ? ':sold' : ':admitted')))) {
          retryTimer = setTimeout(tick, 30_000);
        }
      });
    };
    const online = () => { for (const retry of retries.values()) retry.at = 0; tick(); };
    wake.current = tick;
    window.addEventListener('online', online);
    window.addEventListener('focus', tick);
    const unsubscribe = subscribeInstantCampaigns(owner, tick);
    tick();
    return () => {
      lifetime.abort();
      unsubscribe();
      wake.current = undefined;
      clearTimeout(retryTimer);
      window.removeEventListener('online', online);
      window.removeEventListener('focus', tick);
    };
  }, [owner, autoPositions]);

  useEffect(() => { wake.current?.(); }, [inputs]);
  const sold = useMemo(() => new Set(inputs.filter(input => 'sell' in input).map(input => input.id)), [inputs]);
  const positions = ledger.owner === owner ? ledger.positions.filter(row => {
    if (sold.has(row.id)) return false;
    const result = cda.monitorResults?.get(row.recordId);
    if (result?.status === 'closed' && result.entryTime === Math.floor(row.buyAt / 60_000) * 60_000) return false;
    const manual = cda.manualPositions?.get(row.recordId);
    return !(manual && manual.startedAt >= row.buyAt && manual.fills.at(-1)?.fraction === 1);
  }) : [];
  return { issue, positions, history: ledger.owner === owner ? ledger.history : [] };
}
