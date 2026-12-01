import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsdtOpenOrderSnapshot } from '@/lib/fish/usdtOpenOrders';

type Reader = (signal: AbortSignal) => Promise<UsdtOpenOrderSnapshot>;
export function useOpenOrderMirror(read: Reader | undefined) {
  const [state, setState] = useState<{ read: Reader; snapshot?: UsdtOpenOrderSnapshot; issue?: string }>();
  const wake = useRef<() => void>();
  const retry = useCallback(() => wake.current?.(), []);
  useEffect(() => {
    setState(undefined);
    if (!read) return;
    const lifetime = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (busy || document.hidden || lifetime.signal.aborted) return;
      busy = true;
      try {
        const snapshot = await read(lifetime.signal);
        if (!lifetime.signal.aborted) setState({ read, snapshot });
      } catch (error) {
        if (!lifetime.signal.aborted) setState(prev => ({ read, snapshot: prev?.read === read ? prev.snapshot : undefined,
          issue: error instanceof Error && !(error instanceof TypeError) ? error.message : '币安委托同步失败，请检查本机委托读取服务' }));
      } finally { busy = false; }
    };
    wake.current = refresh;
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      lifetime.abort();
      wake.current = undefined;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [read]);
  return { ...(read && state?.read === read ? state : {}), retry };
}
