import { instantCampaignPages } from './instantCampaignPages';
import { supabase } from '@/integrations/supabase/client';
import { INSTANT_CAMPAIGN_HEADER } from '@/lib/authGateway';
import { runAccountSyncRequest } from '@/lib/accountSyncTransport';
import { readFishPreferenceEntries, readFishPreferences, updateFishPreference } from './fishPreferencesDb';
import { publishInstantCampaigns } from './instantCampaignStore';
import { binanceManualId, type BinanceManualPosition } from './binanceManualMonitor';
import type { QualityResult } from './quality';
import type { UsdtFollowStatus } from './usdtFollow';
import { isUsdtLiveCampaignId, isUsdtMirrorAction, usdtLiveCampaignId, withUsdtOrderActions, type UsdtLiveCampaign } from './usdtLiveCampaign';
import { finalUsdtExit, withUsdtExitReceipt, type UsdtExitReceipt } from './usdtSellReason';
import { binanceReplayEntry, laterInstantReplayEntry, type InstantReplayEntry } from './latestScreenedReplaySymbol';

const CLOUD = 'idb:usdt-live-campaign-v1/';
const prefix = (owner: string) => CLOUD + encodeURIComponent(owner) + '/';
const localKey = (owner: string, id: string) => prefix(owner) + id;
const CLOUD_START = CLOUD + 'fish-instant-live-';
const CLOUD_END = CLOUD + 'fish-instant-livf';
const table = () => supabase.from('user_sim_state' as never);
type Saved = { campaign: UsdtLiveCampaign; observedAt: number; synced?: true };

function decodeSaved(value: unknown): Saved | undefined {
  const saved = value as Saved | undefined;
  if (!saved || !Number.isSafeInteger(saved.observedAt) || !saved.campaign ||
    !Array.isArray(saved.campaign.fills) || saved.campaign.fills[0]?.action !== 'open') return;
  const { campaign } = saved;
  if (!isUsdtLiveCampaignId(usdtLiveCampaignId(campaign)) || !Number.isSafeInteger(campaign.openedAt) ||
    campaign.openedAt <= 0 || (campaign.closedAt !== undefined && (!Number.isSafeInteger(campaign.closedAt) ||
      campaign.closedAt < campaign.openedAt || campaign.quantity !== '0'))) return;
  return saved;
}

export const readUsdtCampaigns = async (owner: string, include?: (saved: Saved) => boolean) =>
  (await readFishPreferenceEntries<Saved>(prefix(owner), include)).map(([, saved]) => saved);

export async function readLatestLocalUsdtReplay(owner: string) {
  let latest: InstantReplayEntry | undefined;
  await readUsdtCampaigns(owner, saved => {
    const campaign = saved?.campaign;
    latest = laterInstantReplayEntry(latest, binanceReplayEntry(campaign?.symbol, campaign?.closedAt));
    return false;
  });
  return latest;
}

export async function readLatestCloudUsdtReplay(owner: string, signal: AbortSignal) {
  const { data, error } = await table().select('symbol:value->campaign->symbol,closedAt:value->campaign->closedAt')
    .eq('user_id', owner).gte('key', CLOUD_START).lt('key', CLOUD_END)
    .order('value->campaign->closedAt', { ascending: false, nullsFirst: false }).limit(4).setHeader(INSTANT_CAMPAIGN_HEADER, '1')
    .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(8000)]));
  if (error) throw Error(error.message);
  let latest: InstantReplayEntry | undefined;
  for (const row of (data ?? []) as { symbol: string; closedAt: number }[]) {
    latest = laterInstantReplayEntry(latest, binanceReplayEntry(row.symbol, row.closedAt));
  }
  return latest;
}

async function saveUsdtCampaign(owner: string, incoming: Saved, notify = true) {
  const key = localKey(owner, usdtLiveCampaignId(incoming.campaign));
  let changed = false;
  const saved = await updateFishPreference<Saved>(key, previous => {
    let next = incoming;
    if (previous) {
      const { campaign: candidate } = incoming;
      const { campaign: existing } = previous;
      if (existing.closedAt && !candidate.closedAt || existing.fills.length > candidate.fills.length ||
        (!!existing.closedAt === !!candidate.closedAt && existing.fills.length === candidate.fills.length &&
          previous.observedAt > incoming.observedAt && (!candidate.followId || candidate.followId === existing.followId))) return previous;
      const followId = candidate.followId ?? existing.followId;
      if (existing.followId === followId && JSON.stringify(existing) === JSON.stringify(candidate)) {
        return incoming.synced && !previous.synced ? { ...previous, synced: true } : previous;
      }
      const actionByOrder = existing.actionByOrder || candidate.actionByOrder
        ? { ...existing.actionByOrder, ...candidate.actionByOrder } : undefined;
      for (const [id, action] of Object.entries(existing.actionByOrder ?? {})) {
        if (!action.startsWith('binance:') && actionByOrder?.[id]?.startsWith('binance:')) actionByOrder[id] = action;
      }
      const venueExitByOrder = existing.venueExitByOrder || candidate.venueExitByOrder
        ? { ...existing.venueExitByOrder, ...candidate.venueExitByOrder } : undefined;
      const signalAtByOrder = existing.signalAtByOrder || candidate.signalAtByOrder
        ? { ...existing.signalAtByOrder, ...candidate.signalAtByOrder } : undefined;
      let management = candidate.management ?? existing.management;
      if (candidate.management && !candidate.management.checkpoint && existing.management?.checkpoint
        && candidate.management.armedAt === existing.management.armedAt
        && candidate.management.monitor.templateId === existing.management.monitor.templateId
        && JSON.stringify(candidate.management.monitor.plan) === JSON.stringify(existing.management.monitor.plan)) {
        management = { ...candidate.management, checkpoint: existing.management.checkpoint };
      }
      const executionLeverage = candidate.executionLeverage ?? existing.executionLeverage;
      next = { ...incoming, campaign: { ...candidate, ...(executionLeverage ? {executionLeverage} : {}), ...(actionByOrder ? { actionByOrder } : {}), ...(venueExitByOrder && {venueExitByOrder}), ...(signalAtByOrder && {signalAtByOrder}), ...(followId ? { followId } : {}), ...(management ? { management } : {}) } };
      if (incoming.synced && JSON.stringify(next.campaign) !== JSON.stringify(candidate)) next.synced = undefined;
    }
    changed = true;
    return next;
  });
  if (changed && notify) publishInstantCampaigns(owner);
  return saved;
}

type MonitorReceipt = { epoch: number; revision: number; detail: NonNullable<UsdtLiveCampaign['management']> };
const monitorKey = (owner: string, id: string) => 'idb:usdt-live-monitor-v1/' + encodeURIComponent(owner) + '/' + id;

/** Older executors return the frozen template without the checkpoint in their history response. */
export function saveUsdtMonitorReceipt(owner: string, position: BinanceManualPosition, checkpoint: QualityResult, exitReason?: string) {
  const epoch = position.planEpoch ?? 0;
  return updateFishPreference<MonitorReceipt>(monitorKey(owner, binanceManualId(position.anchor)), prior => {
    if (prior && (prior.epoch > epoch || prior.epoch === epoch && prior.revision >= position.revision)) return prior;
    return { epoch, revision: position.revision, detail: { version: position.version, armedAt: position.armedAt,
      monitor: position.monitor, checkpoint, exitReason } };
  });
}

async function withManagedReceipt(owner: string, campaign: UsdtLiveCampaign) {
  const managed = campaign.management;
  if (!managed || managed.checkpoint) return campaign;
  const [receipt] = await readFishPreferences<MonitorReceipt>([monitorKey(owner, usdtLiveCampaignId(campaign))]).catch(() => []);
  const detail = receipt?.detail;
  if (!detail || detail.armedAt !== managed.armedAt || detail.monitor.templateId !== managed.monitor.templateId
    || JSON.stringify(detail.monitor.plan) !== JSON.stringify(managed.monitor.plan)) return campaign;
  return { ...campaign, management: { ...detail, ...managed, checkpoint: detail.checkpoint } };
}

export async function saveUsdtCampaignBatch(owner: string, campaigns: readonly UsdtLiveCampaign[], observedAt: number) {
  for (const campaign of campaigns) {
    const row = decodeSaved({ campaign, observedAt });
    if (!row) throw Error('币安实盘战役回报无效');
    await saveUsdtCampaign(owner, { ...row, campaign: await withManagedReceipt(owner, campaign) });
  }
}

export async function syncClosedUsdtCampaigns(owner: string, signal: AbortSignal, statuses: readonly UsdtFollowStatus[] = []) {
  if (!navigator.onLine || signal.aborted) return;
  // A confirmed receipt can arrive after the corresponding campaign was archived.
  const mirrorOrders = new Set(statuses.flatMap(status => (status.executions ?? [])
    .filter(order => isUsdtMirrorAction(order.actionId) && order.fills.length > 0)
    .map(order => order.orderId)));
  if (mirrorOrders.size) {
    const missingMirror = (campaign: UsdtLiveCampaign) => campaign.fills.some(fill =>
      fill.action === 'reduce' && mirrorOrders.has(fill.orderId) && !isUsdtMirrorAction(campaign.actionByOrder?.[fill.orderId]));
    const candidates = await readUsdtCampaigns(owner, ({campaign}) => !!campaign.closedAt && missingMirror(campaign));
    for (const row of candidates) {
      if (signal.aborted) return;
      const campaign = withUsdtOrderActions(row.campaign, statuses);
      if (campaign !== row.campaign && campaign.fills.some(fill => isUsdtMirrorAction(campaign.actionByOrder?.[fill.orderId]) &&
        !isUsdtMirrorAction(row.campaign.actionByOrder?.[fill.orderId]))) {
        await saveUsdtCampaign(owner, { observedAt: row.observedAt, campaign });
      }
    }
  }
  for (const row of await readUsdtCampaigns(owner, saved => !!saved.campaign.closedAt && !saved.synced)) {
    if (signal.aborted) return;
    const key = CLOUD + usdtLiveCampaignId(row.campaign);
    const result = await runAccountSyncRequest(() => table().upsert({
      user_id: owner, key, value: row, updated_at: new Date(row.observedAt).toISOString(),
    } as never, { onConflict: 'user_id,key' }).setHeader(INSTANT_CAMPAIGN_HEADER, '1'), { current: () => !signal.aborted });
    if (!result || signal.aborted) return;
    if (result.error) throw Error(result.error.message);
    await updateFishPreference<Saved>(localKey(owner, usdtLiveCampaignId(row.campaign)), previous =>
      previous?.observedAt === row.observedAt && JSON.stringify(previous.campaign) === JSON.stringify(row.campaign) ? { ...previous, synced: true } : previous ?? { ...row, synced: true });
  }
}

function readCloud(owner: string, signal?: AbortSignal) {
  return table().select('key,value').eq('user_id', owner).setHeader(INSTANT_CAMPAIGN_HEADER, '1')
    .abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000));
}

export async function loadUsdtCampaign(owner: string, id: string, signal?: AbortSignal) {
  const detail = async (row: UsdtLiveCampaign) => {
    const campaign = await withManagedReceipt(owner, row);
    const fill = finalUsdtExit(campaign);
    if (!fill || campaign.venueExitByOrder?.[fill.orderId] || campaign.signalAtByOrder?.[fill.orderId]) return campaign;
    const key = 'idb:usdt-live-exit-v1/' + id;
    const local = key + '/' + encodeURIComponent(owner);
    const [cached] = await readFishPreferences<UsdtExitReceipt>([local]).catch(() => []);
    const fromCache = withUsdtExitReceipt(campaign, cached);
    if (fromCache !== campaign || signal?.aborted) return fromCache;
    try {
      const { data } = await readCloud(owner, AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(4000)]))
        .eq('key', key).maybeSingle();
      const receipt = (data as {value?: UsdtExitReceipt} | null)?.value;
      const matched = withUsdtExitReceipt(campaign, receipt);
      if (matched !== campaign && receipt) await updateFishPreference<UsdtExitReceipt>(local, () => receipt).catch(() => undefined);
      return matched;
    } catch { return campaign; }
  };
  const [local] = await readFishPreferences<Saved>([localKey(owner, id)]).catch(() => [] as Saved[]);
  if (local) return detail(local.campaign);
  const { data, error } = await readCloud(owner, signal).eq('key', CLOUD + id).maybeSingle();
  if (error) throw Error('币安实盘战役暂时无法读取');
  const decoded = decodeSaved((data as { value?: unknown } | undefined)?.value);
  if (!decoded || usdtLiveCampaignId(decoded.campaign) !== id) throw Error('找不到这场币安实盘战役');
  await saveUsdtCampaign(owner, { ...decoded, synced: true }, false).catch(() => undefined);
  return detail(decoded.campaign);
}

export async function listCloudUsdtCampaigns(owner: string, signal?: AbortSignal, onPage?: (rows: UsdtLiveCampaign[]) => void) {
  const campaigns: UsdtLiveCampaign[] = [];
  for await (const rows of instantCampaignPages(owner, CLOUD_START, CLOUD_END, 'value->campaign->openedAt', signal)) {
    const batch = rows.flatMap(row => {
      const saved = decodeSaved(row.value);
      return saved?.campaign.closedAt && row.key === CLOUD + usdtLiveCampaignId(saved.campaign) ? [saved] : [];
    });
    const page = batch.map(saved => saved.campaign);
    campaigns.push(...page);
    onPage?.(page);
    for (const saved of batch) {
      signal?.throwIfAborted();
      await saveUsdtCampaign(owner, { ...saved, synced: true }, false).catch(() => undefined);
    }
  }
  return campaigns;
}
