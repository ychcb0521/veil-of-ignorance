import { useEffect, useState } from 'react';
import { freshFishExpiresAt } from '@/lib/fish/roundWindow';
import { isScreenedSource } from '@/lib/fish/screenedSources';
import { USDT_ENTRY_MAX_AGE_MS } from '@/lib/fish/usdtLiveEntry';
import type { TradeSignal } from '@/lib/signalLibrary';

export function useVisibleFreshFish(fresh: readonly TradeSignal[], screened: ReadonlySet<string>) {
  const [, setTick] = useState(0);
  const now = Date.now();
  let expires = Infinity;
  const visible = fresh.filter(s => {
    if (s.fishAdmitted || isScreenedSource(s, screened)) return false;
    const liveEnd = s.fishLiveCaughtAt === undefined ? Infinity : s.fishLiveCaughtAt + USDT_ENTRY_MAX_AGE_MS + 1;
    const end = Math.min(freshFishExpiresAt(s), liveEnd);
    if (now >= end) return false;
    expires = Math.min(expires, end);
    return true;
  });
  useEffect(() => {
    const wake = () => setTick(n => n + 1);
    const timer = Number.isFinite(expires) ? setTimeout(wake, Math.max(0, expires - Date.now())) : undefined;
    window.addEventListener('focus', wake);
    return () => { clearTimeout(timer); window.removeEventListener('focus', wake); };
  }, [expires]);
  return visible;
}
