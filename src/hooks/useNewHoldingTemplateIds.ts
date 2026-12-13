import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { readPersistedStateRaw, subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { NEW_HOLDING_TEMPLATE_IDS_KEY } from '@/lib/qualityPlanCatalogMerge';
import { getUserPrefix } from '@/lib/userStoragePrefix';

/** 只读历史归属。按账号取值，不按名称、日期或参数相似性猜测旧快照的来源。 */
export function useNewHoldingTemplateIds(owner?: string) {
  const key = owner ? getUserPrefix(owner) + NEW_HOLDING_TEMPLATE_IDS_KEY : undefined;
  const subscribe = useCallback((notify: () => void) =>
    key ? subscribePersistedStateHydration(key, notify) : () => {}, [key]);
  const raw = useSyncExternalStore(subscribe, () => key ? readPersistedStateRaw(key) : null, () => null);
  return useMemo(() => {
    if (!raw) return undefined;
    try {
      const ids: unknown = JSON.parse(raw);
      return Array.isArray(ids) ? new Set(ids.filter((id): id is string => typeof id === 'string')) : undefined;
    } catch { return undefined; }
  }, [raw]);
}
