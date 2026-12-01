import { supabase } from '@/integrations/supabase/client';
import { INSTANT_CAMPAIGN_HEADER } from '@/lib/authGateway';

export const RECENT_CAMPAIGNS = 10;
export const CAMPAIGN_BATCH = 40;

type ArchiveRow = { key: string; value: unknown; operationAt: number | null };
type ArchiveTime = 'value->sell->at' | 'value->campaign->openedAt';

/** Stable account-scoped pagination, including records that share the same operation time. */
export async function* instantCampaignPages(owner: string, start: string, end: string, time: ArchiveTime, signal?: AbortSignal) {
  let cursor: ArchiveRow | undefined;
  for (;;) {
    signal?.throwIfAborted();
    const limit = cursor ? CAMPAIGN_BATCH : RECENT_CAMPAIGNS;
    const query = supabase.from('user_sim_state' as never).select('key,value,operationAt:' + time)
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
    const deadline = AbortSignal.timeout(30_000);
    const { data, error } = await query.abortSignal(signal ? AbortSignal.any([signal, deadline]) : deadline);
    if (error) throw Error(error.message);
    const rows = (data ?? []) as unknown as ArchiveRow[];
    if (!rows.length) return;
    const last = rows[rows.length - 1];
    if (!last.key || last.key === cursor?.key) throw Error('即时交易战役分页游标无效');
    yield rows;
    if (rows.length < limit) return;
    cursor = last;
  }
}
