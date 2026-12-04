import { supabase } from '@/integrations/supabase/client';
import { hasUnsyncedState, hydrateSimState } from '@/lib/simStateSync';

const keys = ['fish_deleted_v1', 'fish_signals_v1'];
const pollMs = 2_500;
const watchers = new Map<string, { users: number; stop: () => void }>();

/** Share one lightweight revision check across panels. Fetch the library only on changes. */
export function watchAccountFish(owner: string) {
  let watcher = watchers.get(owner);
  if (!watcher) {
    const lifetime = new AbortController();
    let revision: string | undefined;
    let checkedAt = 0;
    let timer: ReturnType<typeof setTimeout>;
    let delay = pollMs;
    let busy = false;
    const tick = async () => {
      if (busy || lifetime.signal.aborted) return;
      clearTimeout(timer);
      busy = true;
      let confirmed = false;
      try {
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(12_000)]);
        const { data, error } = await supabase.from('user_sim_state').select('key,updated_at')
          .eq('user_id', owner).in('key', keys).order('key').abortSignal(signal);
        if (error || !data || signal.aborted) return;
        const next = JSON.stringify(data);
        if (next !== revision || (Date.now() - checkedAt > 30_000 && hasUnsyncedState(owner, keys))) {
          const result = await hydrateSimState(owner, keys, signal);
          if (result.status !== 'hydrated' && result.status !== 'empty') return;
          revision = next;
          checkedAt = Date.now();
        }
        confirmed = true;
      } catch { /* Retry the unconfirmed read after backoff. */ }
      finally {
        busy = false;
        delay = confirmed ? pollMs : Math.min(delay * 2, 60_000);
        if (!lifetime.signal.aborted) timer = setTimeout(tick, delay);
      }
    };
    const reconnect = () => { revision = undefined; void tick(); };
    window.addEventListener('online', reconnect);
    window.addEventListener('focus', tick);
    void tick();
    watcher = { users: 0, stop: () => {
      lifetime.abort();
      clearTimeout(timer);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('focus', tick);
    } };
    watchers.set(owner, watcher);
  }
  watcher.users++;
  return () => {
    if (--watcher.users === 0) { watcher.stop(); watchers.delete(owner); }
  };
}
