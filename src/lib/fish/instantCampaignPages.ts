import { supabase } from '@/integrations/supabase/client';
import { INSTANT_CAMPAIGN_HEADER } from '@/lib/authGateway';

export const RECENT_CAMPAIGNS = 10;
export const CAMPAIGN_BATCH = 20;
const PAGE_MAX_ATTEMPTS = 3;
const PAGE_RETRY_DELAYS_MS = [600, 1500];

const waitMs = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) { reject(signal.reason ?? new DOMException('已取消', 'AbortError')); return; }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException('已取消', 'AbortError')); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

type ArchiveRow = { key: string; value: unknown; operationAt: number | null };
type ArchiveTime = 'value->sell->at' | 'value->campaign->openedAt';

/** Stable account-scoped pagination, including records that share the same operation time. */
export async function* instantCampaignPages(owner: string, start: string, end: string, time: ArchiveTime, signal?: AbortSignal, after?: number) {
  let probe = after !== undefined;
  let cursor: ArchiveRow | undefined;
  for (;;) {
    signal?.throwIfAborted();
    const limit = probe ? 1 : cursor ? CAMPAIGN_BATCH : RECENT_CAMPAIGNS;
    let rows: ArchiveRow[] | undefined;
    let lastError: unknown;
    for (let attempt = 0; attempt < PAGE_MAX_ATTEMPTS; attempt++) {
      signal?.throwIfAborted();
      const query = supabase.from('user_sim_state' as never).select((probe ? 'key,operationAt:' : 'key,value,operationAt:') + time)
        .eq('user_id', owner).gte('key', start).lt('key', end)
        .order(time, {ascending: false, nullsFirst: false}).order('key').limit(limit)
        .setHeader(INSTANT_CAMPAIGN_HEADER, '1');
      if (cursor) {
        if (cursor.operationAt == null) query.is(time, null).gt('key', cursor.key);
        else {
          // JSON quoting also escapes delimiters in legacy archive keys.
          const at = JSON.stringify(cursor.operationAt), key = JSON.stringify(cursor.key);
          query.or(`${time}.lt.${at},and(${time}.eq.${at},key.gt.${key}),${time}.is.null`);
        }
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort, { once: true });
      try {
        const { data, error } = await query.abortSignal(controller.signal);
        if (error) throw Error(error.message);
        rows = (data ?? []) as unknown as ArchiveRow[];
        lastError = undefined;
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
        if (attempt < PAGE_MAX_ATTEMPTS - 1) {
          await waitMs(PAGE_RETRY_DELAYS_MS[attempt] ?? 1500, signal);
        }
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);
      }
    }
    if (lastError !== undefined || !rows) throw (lastError instanceof Error ? lastError : Error('消化吸收分页读取失败'));
    if (!rows.length) return;
    const last = rows[rows.length - 1];
    if (!last.key || last.key === cursor?.key) throw Error('消化吸收战役分页游标无效');
    if (probe) {
      // Same ordering as the full page. Unknown times still require the original validation.
      if (last.operationAt != null && last.operationAt <= after!) return;
      probe = false;
      continue;
    }
    yield rows;
    if (rows.length < limit) return;
    cursor = last;
  }
}
