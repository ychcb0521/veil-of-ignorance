import { supabase } from '@/integrations/supabase/client';
import { runAccountSyncRequest } from './accountSyncTransport';
import { mergeQualityPlanCatalogValues } from './qualityPlanCatalogMerge';

/**
 * 【2026-12-06 事故】模板目录整份超过 10 MB：每次保存都先下载整份、再在 20 秒内上传整份，
 * 11-24 起推送全部超时，之后存的模板只留在保存它的那台浏览器里，换网址就「不全」。
 *
 * 目录超过 DELTA_THRESHOLD_CHARS 时改走增量：先取云端索引（编号、更新时间、是否删除），
 * 只上传本机胜出的条目（分批，每批不超过 BATCH_CHARS），只下载云端胜出的条目。
 * 胜负规则与 mergeQualityPlanCatalogValues(本机, 云端) 相同；云端那一行仍是同一个 JSON 数组，
 * 旧版页面照常整份读写，系统存档触发器照常固化每个模板版本。
 * 数据库还没有增量函数时返回 'unavailable'，调用方退回整份同步。
 */
export const DELTA_THRESHOLD_CHARS = 1024 * 1024;
const BATCH_CHARS = 768 * 1024;
const FETCH_IDS_PER_REQUEST = 24;
const MIN_TIMEOUT_MS = 20_000;
// 按最慢 32 KB/s 的上行估算整批上传时间，超过 20 秒的大批次不会被提前判超时。
const UPLOAD_BYTES_PER_SECOND = 32 * 1024;

export const deltaCatalogKeys = new Set(['quality_plan_templates_v1', 'quality_sell_plans_v1']);

type Entry = { id: string; updatedAt: number; deleted?: boolean };
type IndexEntry = { id: string; updatedAt: number; deleted: boolean };
type RpcResult<T> = { error: { code?: string; message: string } | null; data: T | null };
type Synced = { error: null; data: { value: unknown[]; updated_at: string } };
type Failed = { error: { code?: string; message: string }; data: null };

const isEntry = (value: unknown): value is Entry =>
  !!value && typeof (value as Entry).id === 'string' && Number.isFinite((value as Entry).updatedAt);

/** 本机这一份在合并后会留下（覆盖云端）。 */
export function localWins(local: Entry, remote: IndexEntry | undefined): boolean {
  if (!remote) return true;
  return local.updatedAt > remote.updatedAt
    || local.updatedAt === remote.updatedAt && local.deleted === true && !remote.deleted;
}

/** 云端这一份比本机新（同一时刻、同为删除或同为有效时视为同一份，不重复下载）。 */
export function remoteNewer(remote: IndexEntry, local: Entry | undefined): boolean {
  if (!local) return true;
  return remote.updatedAt > local.updatedAt
    || remote.updatedAt === local.updatedAt && remote.deleted && local.deleted !== true;
}

export function batchBySize<T>(items: readonly T[], limit = BATCH_CHARS): T[][] {
  const batches: T[][] = [];
  let batch: T[] = [], size = 2;
  for (const item of items) {
    const length = JSON.stringify(item).length + 1;
    if (batch.length && size + length > limit) { batches.push(batch); batch = []; size = 2; }
    batch.push(item); size += length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

const missingFunction = (error: { code?: string; message: string } | null) =>
  !!error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message));

function rpc<T>(name: string, args: Record<string, unknown>) {
  return () => supabase.rpc(name as never, args as never) as unknown as PromiseLike<RpcResult<T>> & { abortSignal?(signal: AbortSignal): PromiseLike<RpcResult<T>> };
}

export async function syncPlanCatalogDelta(
  key: string, submitted: unknown[], current: () => boolean,
): Promise<Synced | Failed | undefined | 'unavailable'> {
  const options = { current, preference: true };
  const index = await runAccountSyncRequest(rpc<{ updated_at: string; items: IndexEntry[] } | null>('quality_plan_catalog_index_v1', { catalog_key: key }), options);
  if (!index) return undefined;
  if (index.error) return missingFunction(index.error) ? 'unavailable' : { error: index.error, data: null };
  const remote = new Map((index.data?.items ?? []).map(item => [item.id, item]));
  const local = new Map(submitted.filter(isEntry).map(item => [item.id, item]));

  let updatedAt = index.data?.updated_at ?? '';
  const outgoing = [...local.values()].filter(item => localWins(item, remote.get(item.id)));
  for (const batch of batchBySize(outgoing)) {
    const bytes = JSON.stringify(batch).length;
    const merged = await runAccountSyncRequest(rpc<{ updated_at: string }>('merge_quality_plan_catalog_v1', { catalog_key: key, items: batch }), {
      ...options, bytes: bytes * 3, timeoutMs: Math.max(MIN_TIMEOUT_MS, Math.ceil(bytes / UPLOAD_BYTES_PER_SECOND * 1000)),
    });
    if (!merged) return undefined;
    if (merged.error) return missingFunction(merged.error) ? 'unavailable' : { error: merged.error, data: null };
    if (merged.data?.updated_at) updatedAt = merged.data.updated_at;
  }

  const incomingIds = [...remote.values()].filter(item => remoteNewer(item, local.get(item.id))).map(item => item.id);
  const incoming: unknown[] = [];
  for (let offset = 0; offset < incomingIds.length; offset += FETCH_IDS_PER_REQUEST) {
    const ids = incomingIds.slice(offset, offset + FETCH_IDS_PER_REQUEST);
    const read = await runAccountSyncRequest(rpc<unknown[]>('quality_plan_catalog_items_v1', { catalog_key: key, ids }), options);
    if (!read) return undefined;
    if (read.error) return missingFunction(read.error) ? 'unavailable' : { error: read.error, data: null };
    incoming.push(...(read.data ?? []).filter(isEntry));
  }
  return { error: null, data: { value: mergeQualityPlanCatalogValues(submitted, incoming), updated_at: updatedAt || new Date().toISOString() } };
}
