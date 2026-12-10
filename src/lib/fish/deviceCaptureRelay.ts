import {attemptKey} from '@/lib/fish/instantSeat';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { TradeSignal } from '@/lib/signalLibrary';
import { USDT_ENTRY_MAX_AGE_MS } from './usdtLiveEntry';
import { deleteFishPreference, readFishPreferenceEntries, updateFishPreference } from './fishPreferencesDb';

// The idb: namespace is excluded from general account-preference hydration.
const prefix = 'idb:device-catch-v1:';
const keyFor = (source: TradeSignal) => prefix + encodeURIComponent(attemptKey(source));
const outbox = (owner: string) => 'device-catch-outbox:' + owner + ':';
export type DeviceCatch = { source: TradeSignal; at: number; receiver?: string };

export function freshDeviceCatch(key: string, event: DeviceCatch, since: number, now = Date.now()) {
  const source = event?.source;
  return !!source && typeof source.id === 'string' && typeof source.symbol === 'string' && !!source.symbol && Number.isSafeInteger(source.timeMs)
    && Number.isSafeInteger(event.at) && source.instantCapture?.at === event.at && typeof source.instantCapture.page === 'string' && !!source.instantCapture.page
    && since >= 0 && event.at >= since && event.at <= now && now - event.at <= USDT_ENTRY_MAX_AGE_MS
    && key === keyFor(source);
}

export async function queueDeviceCatch(owner: string, source: TradeSignal, at: number) {
  if (!freshDeviceCatch(keyFor(source),{source,at},0)) return;
  await updateFishPreference<DeviceCatch>(outbox(owner)+keyFor(source),prior => prior ?? {source,at});
}

export async function publishDeviceCatches(owner: string, signal: AbortSignal) {
  const rows = await readFishPreferenceEntries<DeviceCatch>(outbox(owner));
  for (const [key,event] of rows) {
    signal.throwIfAborted();
    if (freshDeviceCatch(key,event,0)) {
      const {error} = await supabase.from('user_sim_state').upsert({
        user_id:owner,key,value:event as unknown as Json,
      },{onConflict:'user_id,key',ignoreDuplicates:true}).abortSignal(signal);
      if (error) throw Error(error.message);
    }
    await deleteFishPreference(outbox(owner)+key);
  }
}

export function receiverIdentity(owner: string) {
  return updateFishPreference<string>('device-catch-receiver:'+owner,previous => previous ?? crypto.randomUUID());
}

export async function receiveDeviceCatches(owner: string, receiver: string, since: number, signal: AbortSignal,
  accept: (source: TradeSignal, at: number) => Promise<unknown>, seen: Map<string,number>) {
  const cutoff = Date.now()-USDT_ENTRY_MAX_AGE_MS;
  for (const [key,at] of seen) if (at < cutoff) seen.delete(key);
  // Stable keyset pagination. A short overlap tolerates independent device clocks;
  // original capture time always decides eligibility.
  let cursor = '';
  for (;;) {
    let query = supabase.from('user_sim_state').select('key,value').eq('user_id',owner)
      .like('key',prefix+'%').gte('updated_at',new Date(cutoff-60_000).toISOString()).order('key').limit(100);
    if (cursor) query = query.gt('key',cursor);
    const {data,error} = await query.abortSignal(signal);
    if (error) throw Error(error.message);
    for (const row of data ?? []) {
      signal.throwIfAborted();
      const event = row.value as unknown as DeviceCatch;
      if (seen.has(row.key) || !freshDeviceCatch(row.key,event,since) || event.receiver && event.receiver !== receiver) continue;
      if (!event.receiver) {
        // The conditional UPDATE chooses one physical receiver, including when two
        // computers enable trading at once. Retries on that receiver keep the same job ID.
        const claim = await supabase.from('user_sim_state').update({value:{...event,receiver} as unknown as Json})
          .eq('user_id',owner).eq('key',row.key).is('value->>receiver',null).select('key').abortSignal(signal);
        if (claim.error) throw Error(claim.error.message);
        if (!claim.data?.length) continue;
      }
      signal.throwIfAborted();
      if (!freshDeviceCatch(row.key,event,since)) continue;
      await accept(event.source,event.at);
      seen.set(row.key,event.at);
    }
    if (!data || data.length < 100) return;
    cursor = data[data.length-1].key;
  }
}
