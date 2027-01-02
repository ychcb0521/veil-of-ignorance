import { A45_FULL_VERSION, A45_X3_VERSION, type A45Version } from './captureFlowSettings';
import { reportFlatCause } from './instantReportFlat';
import { readInstantPositionProgress } from './instantPositionProgress';
import type { QualityMirrorFill } from './qualityMirror';
import type { MarginMirror } from './instantPositionSettings';
import {liveOnlyRecords} from './instantLiveOnly';
import { seatRequest } from './instantSeatCloud';
import { instantCampaignPages } from './instantCampaignPages';
import { supabase } from '@/integrations/supabase/client';
import { INSTANT_CAMPAIGN_HEADER, INSTANT_SNAPSHOT_SYNC } from '@/lib/authGateway';
import { runAccountSyncRequest } from '@/lib/accountSyncTransport';
import { isInstantCampaignId } from '@/lib/campaignSections';
import { INSTANT_TEMPLATE_MONITOR } from './instantMonitorSettings';
import { validScreenedSale } from './screenedCda';
import { readFishPreferences, readFishPreferenceEntries, updateFishPreference } from './fishPreferencesDb';
import { laterInstantReplayEntry, screenedReplayEntry, type InstantReplayEntry } from './latestScreenedReplaySymbol';
import { computeCampaignRealizedPnl } from '../campaignRealizedPnl';
import { recentPaperClose, settledLoss } from './paperLossCooldown';
import { buildInstantCampaignData, validInstantMonitorClose, type InstantCampaignInput, type InstantCampaignSnapshot, type InstantPositionFill, type InstantPositionInput } from './instantCampaign';

export const INSTANT_CAMPAIGN_EVENT = 'veil-instant-campaign-saved';
const KEY = 'idb:instant-campaign-v1/';
// Bound the prefix on a letter so common collations that ignore punctuation still order it correctly.
const KEY_START = KEY + 'fish-instant-';
const KEY_END = KEY + 'fish-instanu';
const CLOUD_READ_MS = 30_000;
// A successful account request can take over two minutes during a cloud slowdown.
const ARCHIVE_CONFIRM_MS = 135_000;
const localPrefix = (owner: string) => KEY + encodeURIComponent(owner) + '/';
// Earlier tabs can read their own live jobs while the template position uses a separate local queue.
const templatePrefix = (owner: string) => 'idb:instant-template-jobs-v1/' + encodeURIComponent(owner) + '/';
const localJobKey = (owner: string, input: InstantPositionInput) => (input.monitor ? templatePrefix(owner) : localPrefix(owner)) + input.id;
const table = () => supabase.from('user_sim_state' as never);
type Saved = { input: InstantPositionInput | InstantCampaignInput; opened?: InstantPositionFill; snapshot?: InstantCampaignSnapshot; synced?: true };

export function publishInstantCampaigns(owner: string) {
  openReads.delete(owner);
  window.dispatchEvent(new CustomEvent(INSTANT_CAMPAIGN_EVENT, { detail: { owner } }));
  try {
    const channel = new BroadcastChannel(INSTANT_CAMPAIGN_EVENT);
    channel.postMessage(owner);
    channel.close();
  } catch { /* Reopening the list reads IndexedDB again. */ }
}

export function subscribeInstantCampaigns(owner: string, refresh: () => void) {
  const listener = (event: Event) => { if ((event as CustomEvent).detail?.owner === owner) refresh(); };
  window.addEventListener(INSTANT_CAMPAIGN_EVENT, listener);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(INSTANT_CAMPAIGN_EVENT);
    channel.onmessage = event => { if (event.data === owner) { openReads.delete(owner); refresh(); } };
  } catch { /* Same-tab saves still notify the list. */ }
  return () => {
    window.removeEventListener(INSTANT_CAMPAIGN_EVENT, listener);
    channel?.close();
  };
}

async function projectInstantJobs<T>(owner: string, project: (job: Saved, prefix: string) => T | undefined, signal?: AbortSignal): Promise<T[]> {
  // Filter after resolving the two queue generations. A stale open copy must
  // never win over a confirmed sale, even when the caller only requests opens.
  const winners = new Map<string, { rank: number; value?: T }>();
  const collect = (prefix: string) => (job: Saved) => {
    const rank = jobRank(job);
    if (rank >= (winners.get(job.input.id)?.rank ?? -1)) {
      winners.set(job.input.id, { rank, value: project(job, prefix) });
    }
    return false;
  };
  for (const prefix of [localPrefix(owner), templatePrefix(owner)]) {
    signal?.throwIfAborted();
    await readFishPreferenceEntries(prefix, collect(prefix), signal);
  }
  signal?.throwIfAborted();
  return [...winners.values()].flatMap(({ value }) => value === undefined ? [] : [value]);
}

function readInstantJobs(owner: string, include: (job: Saved) => boolean) {
  return projectInstantJobs(owner, job => include(job) ? job : undefined);
}

function jobRank(job: Saved) {
  if (job.snapshot) return job.synced ? 4 : 3;
  if ('sell' in job.input) return 2;
  return job.opened ? 1 : 0;
}

export interface InstantPositionClose {
  id: string;
  symbol: string;
  buyAt: number;
  sellAt: number;
  entryPrice?: number;
  exitPrice?: number;
}

export async function readInstantPositionLedger(owner: string) {
  const positions: InstantPositionFill[] = [];
  const history: InstantPositionClose[] = [];
  const rows = await projectInstantJobs<InstantPositionFill | InstantPositionClose>(owner, job => {
    const sale = job.snapshot ?? ('sell' in job.input ? job.input : undefined);
    if (!sale) return job.opened;
    return { id: sale.id, symbol: sale.source.symbol, buyAt: sale.buyAt, sellAt: sale.sell.at,
      entryPrice: job.snapshot?.entryPrice ?? job.opened?.entryPrice ?? sale.monitorResult?.entryPrice,
      exitPrice: job.snapshot?.exitPrice ?? sale.sell.closePrice };
  });
  for (const row of rows) {
    if ('sellAt' in row) history.push(row);
    else positions.push(row);
  }
  return { positions, history };
}

const isOpenJob = (job: Saved) => !!job.opened && !job.snapshot && !('sell' in job.input);
/** Recover active admissions with one pass through each account queue, including reserved entries awaiting a fill. */
export async function readActiveInstantRecordIds(owner: string): Promise<string[]> {
  const jobs = await readInstantJobs(owner, job => isOpenJob(job) || !job.synced && !job.opened && !('sell' in job.input));
  return [...new Set([...jobs.map(job => job.input.recordId),...await liveOnlyRecords(owner)])];
}
// Read the paper queue afresh at an add decision. A pending entry has no trustworthy cost yet.
export function readEquityJobs(owner:string,templateId:string){
  return readInstantJobs(owner,job=>job.input.monitor?.templateId===templateId || isOpenJob(job) ||
    (!job.synced&&!job.snapshot));
}
export async function readPaperBudgetPositions(owner:string) {
  const jobs=await readInstantJobs(owner, job=>isOpenJob(job) || !job.synced && !job.opened && !('sell' in job.input));
  return jobs.some(job=>!job.opened) ? null : jobs.map(job=>job.opened!);
}
const openReads = new Map<string, Promise<InstantPositionFill[]>>();
export function readOpenInstantPositions(owner: string): Promise<InstantPositionFill[]> {
  const existing = openReads.get(owner);
  if (existing) return existing;
  const task = readInstantJobs(owner, isOpenJob).then(jobs => jobs.map(job => job.opened!));
  openReads.set(owner, task);
  const release = () => { if (openReads.get(owner) === task) openReads.delete(owner); };
  void task.then(release, release);
  return task;
}

export function readPendingInstantCampaignJobs(owner: string, autoPositions: boolean): Promise<Saved[]> {
  return readInstantJobs(owner, job => !job.synced && ('sell' in job.input || autoPositions && !job.opened));
}

export async function saveInstantCampaignInput(owner: string, input: InstantCampaignInput): Promise<Saved|undefined> {
  const saved = await updateFishPreference<Saved>(localJobKey(owner, input), previous => {
    if (input.instantSeatVersion && !previous) return undefined; // historical projection on a different device
    if (previous?.snapshot) return previous;
    if (previous && 'sell' in previous.input) {
      return previous.input.metadata || !input.metadata || previous.input.sell.at !== input.sell.at
        ? previous : { ...previous, input: { ...previous.input, metadata: input.metadata } };
    }
    return { ...previous, input };
  });
  if(!saved) return;
  publishInstantCampaigns(owner);
  // Release on the durable full-sale checkpoint. Cloud archive processing retries after an outage.
  void seatRequest(owner,input.id,input.source.symbol,input.buyAt,'release').catch(()=>undefined);
  return saved;
}

export async function saveInstantPosition(owner: string, input: InstantPositionInput, opened?: InstantPositionFill, beforeCreate?: () => void) {
  let blocked: {cause:unknown} | undefined;
  const saved = await updateFishPreference<Saved | undefined>(localJobKey(owner, input), previous => {
    if (previous?.snapshot || previous?.opened || (previous && !opened)) return previous;
    if (!previous && beforeCreate) {
      try { beforeCreate(); }
      catch (cause) { blocked = {cause}; return previous; }
    }
    // The fixed simulated order becomes active with its durable opening receipt.
    if(opened?.paperMirrorOrder)opened={...opened,paperMirrorOrder:{...opened.paperMirrorOrder,effectiveAt:Math.max(Date.now(),opened.paperMirrorOrder.effectiveAt)}};
    return { ...previous, input: previous?.input ?? input, ...(opened ? { opened } : {}) };
  });
  if (blocked) throw blocked.cause;
  if (!saved) throw Error('消化吸收首仓任务未写入');
  publishInstantCampaigns(owner);
  return saved;
}

export async function saveInstantCampaignSnapshot(owner: string, snapshot: InstantCampaignSnapshot): Promise<InstantCampaignSnapshot> {
  const saved = await updateFishPreference<Saved>(localJobKey(owner, snapshot), previous =>
    previous?.snapshot ? previous : { input: snapshot, snapshot });
  publishInstantCampaigns(owner);
  return saved.snapshot!;
}

export async function syncInstantCampaign(owner: string, snapshot: InstantCampaignSnapshot, signal: AbortSignal) {
  // The next allocator reconciles a confirmed archive if the earlier release request was lost.
  const key = KEY + snapshot.id;
  if (signal.aborted) return;
  const validateWinner = (row: unknown) => {
    const saved = decodeSnapshot(row);
    if (!saved || saved.id !== snapshot.id || saved.recordId !== snapshot.recordId) throw Error('消化吸收云端记录无法核验');
    return saved;
  };
  const readWinner = async () => {
    const { data, error } = await table().select('key,value').eq('user_id', owner).eq('key', key)
      .setHeader(INSTANT_CAMPAIGN_HEADER, INSTANT_SNAPSHOT_SYNC)
      .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(ARCHIVE_CONFIRM_MS)])).maybeSingle();
    if (error) throw Error(error.message);
    if (data === null) return undefined;
    return validateWinner(data);
  };
  // An earlier write can commit after the browser stops waiting. Adopt the immutable winner.
  let saved = await readWinner();
  if (!saved) {
    const result = await runAccountSyncRequest(() => table().upsert({
      user_id: owner, key, value: snapshot, updated_at: new Date(snapshot.recordedAt).toISOString(),
    } as never, { onConflict: 'user_id,key', ignoreDuplicates: true }).select('key,value')
      .setHeader(INSTANT_CAMPAIGN_HEADER, INSTANT_SNAPSHOT_SYNC), { current: () => !signal.aborted, timeoutMs: ARCHIVE_CONFIRM_MS, signal });
    if (!result || signal.aborted) return;
    if (result.error) throw Error(result.error.message);
    // A concurrent insert wins on the unique account/key constraint and returns no rows.
    saved = result.data?.length ? validateWinner(result.data[0]) : await readWinner();
    if (!saved) throw Error('消化吸收云端记录无法核验');
  }
  if (!signal.aborted) await cacheRemote(owner, saved);
}

function decodeSnapshot(row: unknown): InstantCampaignSnapshot | undefined {
  const { key, value } = (row ?? {}) as { key?: string; value?: InstantCampaignSnapshot };
  if (!value || (value.version !== 1 && value.version !== 2) || key !== KEY + value.id || !isInstantCampaignId(value.id) || !value.source?.symbol
    || !value.recordId || !Number.isSafeInteger(value.buyAt) || value.buyAt <= 0 || !Number.isSafeInteger(value.sell?.at) || (value.monitor ? !validInstantMonitorClose(value) : value.sell.evidence?.version === INSTANT_TEMPLATE_MONITOR || value.sell.at <= value.buyAt)
    || !validScreenedSale(value.sell) || !Array.isArray(value.detectors)
    || ![value.entryPrice, value.exitPrice, value.recordedAt].every(n => Number.isFinite(n) && n > 0)) return;
  if (value.version === 2 && ![value.marginUsdt, value.leverage, value.marginUsdt * value.leverage]
    .every(n => Number.isFinite(n) && n > 0)) return;
  return value;
}

async function cacheRemote(owner: string, snapshot: InstantCampaignSnapshot, notify = true) {
  let changed = false;
  await updateFishPreference<Saved>(localJobKey(owner, snapshot), previous => {
    changed = !previous?.synced || JSON.stringify(previous.snapshot) !== JSON.stringify(snapshot);
    return previous?.synced && !changed ? previous : { input: snapshot, snapshot, synced: true };
  });
  if (changed && notify) publishInstantCampaigns(owner);
  return changed;
}

/** Other devices can finish the simulation while this browser still has its opening fill. */
export async function reconcileOpenInstantPositions(owner: string, signal: AbortSignal) {
  const open = await readOpenInstantPositions(owner);
  for (let start = 0; start < open.length && !signal.aborted; start += 40) {
    const batch = new Map(open.slice(start, start + 40).map(position => [position.id, position]));
    const { data, error } = await table().select('key,value').eq('user_id', owner)
      .in('key', [...batch.keys()].map(id => KEY + id)).setHeader(INSTANT_CAMPAIGN_HEADER, '1')
      .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(CLOUD_READ_MS)]));
    if (error) throw Error(error.message);
    let changed = false;
    try {
      for (const row of data ?? []) {
        if (signal.aborted) return;
        const closed = decodeSnapshot(row);
        const position = closed && batch.get(closed.id);
        if (position && closed && closed.recordId === position.recordId && closed.buyAt === position.buyAt
          && closed.source.symbol === position.source.symbol) {
          if (await cacheRemote(owner, closed, false)) changed = true;
        }
      }
    } finally {
      if (changed) publishInstantCampaigns(owner);
    }
  }
}

export function readLocalInstantCampaignJobs(owner: string) {
  return readInstantJobs(owner, job => !!job.snapshot || !!job.opened || 'sell' in job.input);
}

// Rank both legacy and template copies before reading the winning bodies in small batches.
export function readLocalInstantCampaignIndex(owner: string, signal?: AbortSignal, exclude?: ReadonlySet<string>) {
  return projectInstantJobs(owner, (job, prefix) => {
    if (exclude?.has(job.input.id) || !(job.snapshot || job.opened || 'sell' in job.input)) return;
    const at = job.snapshot?.sell.at ?? ('sell' in job.input ? job.input.sell.at : job.input.buyAt);
    return { key: prefix + job.input.id, at };
  }, signal);
}

export function readIndexedInstantCampaignJobs(keys: string[]) {
  return readFishPreferences<Saved>(keys).then(jobs => jobs.filter((job): job is Saved => !!job));
}

// An order, a touched trigger or a manual reduction is not a simulated mirror fill.
function paperMirror(id: string, buyAt: number, before: number, fill?: QualityMirrorFill, closedAt?: number): MarginMirror | undefined {
  if (!fill || !Number.isFinite(fill.price) || !(fill.price > 0 && fill.fraction > 0 && fill.fraction <= 1)) return;
  const at = fill.executedAt ?? (fill.estimate && 'observedAt' in fill.estimate ? fill.estimate.observedAt : fill.at);
  if (!Number.isSafeInteger(at) || at < buyAt || at >= before || (closedAt != null && at > closedAt)) return;
  return { at, campaignId: id };
}

export function settledPaperMirror(snapshot: InstantCampaignSnapshot) {
  const {id,buyAt,sell,monitorResult} = snapshot;
  return paperMirror(id, buyAt, sell.at + 1, monitorResult?.mirrorFill ?? sell.mirror, sell.at);
}

export function paperReportFlat(snapshot: InstantCampaignSnapshot) {
  const {monitorResult: result, sell, id, buyAt} = snapshot;
  if (sell.manual?.fills.some(fill => fill.fraction === 1) ||
      (sell.evidence && sell.evidence.reason !== 'template') ||
      (result && (result.status !== 'closed' || result.endTime !== sell.at))) return;
  const fill = result?.mirrorFill ?? sell.mirror;
  const mirror = paperMirror(id, buyAt, sell.at + 1, fill, sell.at);
  return reportFlatCause({
    mirror: !!mirror && !!fill && fill.fraction < 1,
    adds: result?.additionFills?.length || (result?.additionFill ? 1 : 0),
    cause: result?.exitSnapshot?.cause?.id,
    reason: result?.reason || sell.evidence?.detail,
  });
}

// A linked order can supply the exit classification only. Size, P&L, mirror and additions
// must all come from the settled exchange campaign, never from the simulation.
export async function linkedReportFlat(owner:string, followId:string, signalAt:number) {
  const [job] = await readFishPreferences<Saved>([templatePrefix(owner)+followId]);
  const sale = job?.snapshot ?? (job && 'sell' in job.input ? job.input : undefined);
  if (!sale || sale.id !== followId || sale.sell.at !== signalAt || sale.sell.evidence?.reason !== 'template') return;
  const result = sale.monitorResult;
  if (result && (result.status !== 'closed' || result.endTime !== signalAt || result.simulatedExitAudit)) return;
  return reportFlatCause({mirror:true,adds:0,cause:result?.exitSnapshot?.cause?.id,reason:result?.reason || sale.sell.evidence.detail});
}

// Resolve both queue generations before reading checkpoints. Never let a future settlement supply a prior net.
export async function paperLossBlocked(owner:string, source:InstantPositionInput['source'], scan:number, signal:AbortSignal, hours:24|36) {
  const matches = (sale:InstantCampaignInput) => recentPaperClose(source,sale.source,sale.sell.at,scan,hours);
  const loss = (snapshot:InstantCampaignSnapshot) => {
    const {campaign,legs,tradeRecords} = buildInstantCampaignData(owner,snapshot);
    const {settled,total} = computeCampaignRealizedPnl(campaign,legs,tradeRecords);
    return settledLoss(settled,total);
  };
  const local = await projectInstantJobs(owner, job => {
    const sale = job.snapshot ?? ('sell' in job.input ? job.input : undefined);
    if (sale && matches(sale)) return {id:sale.id,snapshot:job.snapshot};
  },signal);
  const pending = new Set<string>();
  for (const row of local) {
    if (!row.snapshot) pending.add(row.id);
    else if (loss(row.snapshot)) return true;
  }
  // The journal may still be restoring on a new device.
  const after = scan - hours*3600000;
  pages: for await (const page of instantCampaignPages(owner,KEY_START,KEY_END,'value->sell->at',signal,after)) {
    for (const row of page) {
      if (row.operationAt != null && row.operationAt <= after) break pages;
      const sale = decodeSnapshot(row);
      if (!sale) throw Error('平仓记录无法核验，跳过开仓');
      if (!matches(sale)) continue;
      pending.delete(sale.id);
      if (loss(sale)) return true;
    }
  }
  if (pending.size) throw Error('同币平仓净盈亏待核实，跳过开仓');
  return false;
}

export async function readPaperMarginOutcome(owner: string, before: number, includeMirrors: boolean, a45Only?:A45Version) {
  const rows = await projectInstantJobs(owner, (job, prefix) => {
    const version = (job.snapshot ?? job.input).instantPosition?.marginDecision?.a45?.version;
    if (a45Only ? version !== a45Only : version === A45_X3_VERSION || version === A45_FULL_VERSION) return;
    const sale = job.snapshot ?? ('sell' in job.input ? job.input : undefined);
    const {id, recordId, buyAt, source} = job.input;
    // Full V5 budgets also settle an entry-bar exit. A template's entry
    // can be aligned to the minute just before its actual admission tick.
    const entryExit = a45Only === A45_FULL_VERSION && sale && buyAt < before
      && (sale.sell.at === buyAt || (sale.sell.at < buyAt && validInstantMonitorClose(sale)));
    const close = sale && sale.sell.at < before && (sale.sell.at > buyAt || entryExit) ? sale.sell.at : undefined;
    if (!close && (!includeMirrors || buyAt >= before || (!sale && !job.opened))) return;
    const mirror = includeMirrors && sale
      ? paperMirror(id, buyAt, before, sale.monitorResult?.mirrorFill ?? sale.sell.mirror, sale.sell.at) : undefined;
    return {id, symbol:source.symbol, key:prefix+id, buyAt, recordId, close, mirror, open:!sale};
  });
  const open = rows.filter(row => row.open);
  if (open.length) {
    const progress = await readInstantPositionProgress(owner,open.map(row => row.recordId));
    open.forEach((row,i) => {
      const saved = progress[i], result = saved?.monitorResult;
      if (result?.entryTime != null && result.entryTime !== Math.floor(row.buyAt/60000)*60000 && result.entryTime !== row.buyAt) return;
      row.mirror = paperMirror(row.id,row.buyAt,before,result?.mirrorFill ?? saved?.alert?.mirror ?? saved?.risk?.mirror,saved?.alert?.at);
    });
  }
  const at = (row:typeof rows[number]) => row.close ?? row.mirror?.at ?? 0;
  let last: typeof rows[number] | undefined;
  for (const row of rows) {
    if (at(row) > 0 && (!last || (at(row) - at(last)
      || row.symbol.localeCompare(last.symbol) || row.key.localeCompare(last.key)) > 0)) last = row;
  }
  if (!last?.close) return {mirror:last?.mirror};
  const [job] = await readFishPreferences<Saved>([last.key]);
  if (!job?.snapshot || job.snapshot.sell.at !== last.close) {
    if (last.mirror) return {mirror:last.mirror};
    throw Error('上一笔模拟仓尚未完成结算，等待净盈亏确认');
  }
  return {snapshot:job.snapshot, mirror:last.mirror};
}

export async function readPreviousPaperClose(owner: string, before: number) {
  return (await readPaperMarginOutcome(owner,before,false)).snapshot;
}

export async function readLatestLocalInstantReplay(owner: string) {
  let latest: InstantReplayEntry | undefined;
  await readInstantJobs(owner, job => {
    const closed = job?.snapshot ?? (job?.input && 'sell' in job.input && (job.opened || job.input.opened) ? job.input : undefined);
    if (closed) latest = laterInstantReplayEntry(latest, screenedReplayEntry(closed.source, closed.sell.at));
    return false;
  });
  return latest;
}

export async function readLatestCloudInstantReplay(owner: string, signal: AbortSignal) {
  const { data, error } = await table().select('closedAt:value->sell->at,source:value->source')
    .eq('user_id', owner).gte('key', KEY_START).lt('key', KEY_END)
    .order('value->sell->at', { ascending: false, nullsFirst: false }).limit(16).setHeader(INSTANT_CAMPAIGN_HEADER, '1')
    .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(8000)]));
  if (error) throw Error(error.message);
  let latest: InstantReplayEntry | undefined;
  for (const row of (data ?? []) as { closedAt: number; source: InstantPositionInput['source'] }[]) {
    latest = laterInstantReplayEntry(latest, screenedReplayEntry(row.source, row.closedAt));
  }
  return latest;
}

export async function readCloudInstantCampaignPages(owner: string, signal: AbortSignal | undefined, onPage: (rows: InstantCampaignSnapshot[]) => void) {
  let warning: string | undefined;
  let cacheChanged = false;
  try {
    for await (const page of instantCampaignPages(owner, KEY_START, KEY_END, 'value->sell->at', signal)) {
      const batch: InstantCampaignSnapshot[] = [];
      for (const row of page) {
        const snapshot = decodeSnapshot(row);
        if (!snapshot) {
          warning = '有消化吸收云端记录无法读取，已显示其余存档。';
          continue;
        }
        batch.push(snapshot);
      }
      onPage(batch);
      for (const snapshot of batch) {
        signal?.throwIfAborted();
        try { if (await cacheRemote(owner, snapshot, false)) cacheChanged = true; }
        catch { warning = '云端战役已读取，本机暂时无法缓存。'; }
      }
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    warning = '消化吸收云端暂未读完，可重试；已读取的战役仍可查看。';
  } finally {
    if (cacheChanged) publishInstantCampaigns(owner);
  }
  return warning;
}

export async function readInstantCampaignJob(owner: string, id: string) {
  const [template, legacy] = await readFishPreferences<Saved>([templatePrefix(owner) + id, localPrefix(owner) + id]);
  if (!template || !legacy) return template ?? legacy;
  return jobRank(template) >= jobRank(legacy) ? template : legacy;
}

export async function loadInstantCampaignSnapshot(owner: string, id: string, signal?: AbortSignal, local?: Saved) {
  const saved = local ?? await readInstantCampaignJob(owner, id);
  if (saved?.snapshot && saved.synced) return saved.snapshot;
  const { data, error } = await table().select('key,value').eq('user_id', owner).eq('key', KEY + id)
    .setHeader(INSTANT_CAMPAIGN_HEADER, '1').abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(CLOUD_READ_MS)]) : AbortSignal.timeout(CLOUD_READ_MS)).maybeSingle();
  const remote = decodeSnapshot(data);
  if (remote) { await cacheRemote(owner, remote); return remote; }
  if (saved?.snapshot?.id === id) return saved.snapshot;
  throw Error(error ? '消化吸收云端记录暂时无法读取' : '这场消化吸收记录不存在');
}
