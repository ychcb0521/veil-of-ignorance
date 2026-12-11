import { readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { hydrateSimState, pushSimStateImmediately } from '@/lib/simStateSync';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { readFishPreferences, writeFishPreference } from './fishPreferencesDb';
import type { LIVE_ADDITION_V2 } from './usdtLiveAddition';
import type { LiveEntryVersion } from './usdtLiveEntry';
import type { NativeStopVersion } from './usdtNativeStop';

export const LIVE_EXTRAS_VERSION = 'live-extras-v1' as const;
export const FISH_LIVE_EXTRAS_KEY = 'fish-live-extras-templates.v1';
const STORAGE_KEY_PREFIX = 'veil:live-extras-templates:v1:';

export interface LiveExtrasConfig {
  version: typeof LIVE_EXTRAS_VERSION;
  liveEntryVersion?: LiveEntryVersion;
  nativeStopVersion?: NativeStopVersion;
  liveAdditionVersion?: typeof LIVE_ADDITION_V2;
  exitTakeoverEnabled: boolean;
  accountBreaker: {
    enabled: boolean;
    maxLossUsdt: string;
    maxDrawdownPct: string;
  };
  executorWatchdog: {
    enabled: boolean;
    recipient: string;
  };
  paperWatchdog: {
    enabled: boolean;
    recipient: string;
  };
}

export interface LiveExtrasTemplate {
  id: string;
  name: string;
  savedAt: number;
  config: LiveExtrasConfig;
}

export interface LiveExtrasStore {
  version: 1;
  updatedAt?: number;
  activeTemplateId?: string;
  /** 多端合并用删除墓碑（id -> deletedAt），向后兼容旧版页面对 templates 数组的读取。 */
  deletedIds?: Record<string, number>;
  templates: LiveExtrasTemplate[];
}

export function defaultLiveExtrasConfig(): LiveExtrasConfig {
  return {
    version: LIVE_EXTRAS_VERSION,
    exitTakeoverEnabled: true,
    accountBreaker: { enabled: false, maxLossUsdt: '', maxDrawdownPct: '' },
    executorWatchdog: { enabled: false, recipient: '' },
    paperWatchdog: { enabled: false, recipient: '' },
  };
}

export function emptyLiveExtrasStore(): LiveExtrasStore {
  return { version: 1, templates: [] };
}

function keyFor(owner: string) {
  return STORAGE_KEY_PREFIX + encodeURIComponent(owner);
}

function normalizeStore(raw: unknown): LiveExtrasStore {
  if (!raw || typeof raw !== 'object') return emptyLiveExtrasStore();
  const obj = raw as Partial<LiveExtrasStore>;
  const deletedIds: Record<string, number> = {};
  if (obj.deletedIds && typeof obj.deletedIds === 'object') {
    for (const [id, at] of Object.entries(obj.deletedIds)) {
      if (typeof at === 'number' && Number.isFinite(at)) deletedIds[id] = at;
    }
  }
  const templates = Array.isArray(obj.templates)
    ? obj.templates.filter(
        (t): t is LiveExtrasTemplate =>
          !!t && typeof t.id === 'string' && typeof t.name === 'string' && !!t.config && typeof t.config === 'object'
          && !(deletedIds[t.id] != null && deletedIds[t.id] >= (t.savedAt ?? 0)),
      )
    : [];
  const activeTemplateId =
    typeof obj.activeTemplateId === 'string' && templates.some(t => t.id === obj.activeTemplateId)
      ? obj.activeTemplateId
      : undefined;
  const updatedAt = typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : undefined;
  return {
    version: 1,
    ...(updatedAt != null ? { updatedAt } : {}),
    ...(Object.keys(deletedIds).length ? { deletedIds } : {}),
    activeTemplateId,
    templates,
  };
}

/** 多端云端合并：按模板 id 取 savedAt 较新的一份，并尊重较新的删除墓碑。 */
export function mergeLiveExtrasStores(localRaw: unknown, remoteRaw: unknown): LiveExtrasStore {
  const local = normalizeStore(localRaw);
  const remote = normalizeStore(remoteRaw);
  const deletedIds: Record<string, number> = { ...(local.deletedIds ?? {}) };
  for (const [id, at] of Object.entries(remote.deletedIds ?? {})) {
    if (deletedIds[id] == null || at > deletedIds[id]) deletedIds[id] = at;
  }
  const byId = new Map<string, LiveExtrasTemplate>();
  for (const tpl of [...local.templates, ...remote.templates]) {
    if (deletedIds[tpl.id] != null && deletedIds[tpl.id] >= (tpl.savedAt ?? 0)) continue;
    const prev = byId.get(tpl.id);
    if (!prev || (tpl.savedAt ?? 0) >= (prev.savedAt ?? 0)) byId.set(tpl.id, tpl);
  }
  const templates = [...byId.values()].sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  const localAt = local.updatedAt ?? Math.max(0, ...local.templates.map(t => t.savedAt ?? 0));
  const remoteAt = remote.updatedAt ?? Math.max(0, ...remote.templates.map(t => t.savedAt ?? 0));
  const preferredActive = remoteAt >= localAt ? remote.activeTemplateId ?? local.activeTemplateId : local.activeTemplateId ?? remote.activeTemplateId;
  const activeTemplateId = preferredActive && templates.some(t => t.id === preferredActive) ? preferredActive : undefined;
  return {
    version: 1,
    updatedAt: Math.max(localAt, remoteAt),
    ...(Object.keys(deletedIds).length ? { deletedIds } : {}),
    activeTemplateId,
    templates,
  };
}

export const activeLiveExtrasTemplates = (store: LiveExtrasStore): LiveExtrasTemplate[] => store.templates;

function readPersistedStore(owner: string): LiveExtrasStore | undefined {
  try {
    const raw = readPersistedStateRaw(getUserPrefix(owner) + FISH_LIVE_EXTRAS_KEY);
    if (raw) return normalizeStore(JSON.parse(raw));
  } catch {
    /* Ignore unreadable persisted copy. */
  }
  return undefined;
}

export async function readLiveExtrasStore(owner: string): Promise<LiveExtrasStore> {
  // 主动拉一次云端最新模板，保证同账号多浏览器刷新或重新打开弹窗即时同步
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(10_000)
      : undefined;
    await hydrateSimState(owner, [FISH_LIVE_EXTRAS_KEY], signal);
  } catch {
    /* Cloud sync is best-effort on read; fall back to local copies below. */
  }
  const key = keyFor(owner);
  let merged = readPersistedStore(owner) ?? emptyLiveExtrasStore();
  try {
    const [saved] = await readFishPreferences<LiveExtrasStore>([key]);
    if (saved) merged = mergeLiveExtrasStores(saved, merged);
  } catch {
    /* Fall back to localStorage below. */
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) merged = mergeLiveExtrasStores(JSON.parse(raw), merged);
  } catch {
    /* Ignore unreadable local cache. */
  }
  return merged;
}

export async function saveLiveExtrasStore(owner: string, store: LiveExtrasStore): Promise<{ synced: boolean }> {
  const key = keyFor(owner);
  const normalized = normalizeStore({ ...store, updatedAt: Date.now() });
  const storageKey = getUserPrefix(owner) + FISH_LIVE_EXTRAS_KEY;
  const raw = JSON.stringify(normalized);
  let durable = writePersistedStateRaw(storageKey, raw);
  try { localStorage.setItem(key, raw); durable = true; } catch { /* Try IndexedDB and cloud. */ }
  const backup = writeFishPreference(key, normalized).then(() => true, () => false);
  const cloud = pushSimStateImmediately(owner, FISH_LIVE_EXTRAS_KEY, normalized, {
    preference: true, waitForRetry: true,
  }).catch(() => false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let grace: ReturnType<typeof setTimeout> | undefined;
  try {
    const local = durable ? Promise.resolve(true) : backup;
    // A delayed cloud receipt must not hold a durable local edit hostage.
    const result = await Promise.race([
      cloud.then(async synced => synced ? 'cloud' : (await local) ? 'local' : 'unknown'),
      local.then(async ok => {
        if (!ok) return (await cloud) ? 'cloud' : 'unknown';
        return Promise.race([cloud.then(ok => ok ? 'cloud' : 'local'),
          new Promise<string>(resolve => { grace = setTimeout(() => resolve('local'), 1500); })]);
      }),
      new Promise<string>(resolve => { timer = setTimeout(() => resolve('unknown'), 15_000); }),
    ]);
    if (result === 'unknown') throw Error('模板保存尚未得到本机或云端确认，请核对模板列表后再操作。');
    return { synced: result === 'cloud' };
  } finally { clearTimeout(timer); clearTimeout(grace); }
}

export function upsertLiveExtrasTemplate(
  store: LiveExtrasStore,
  name: string,
  config: LiveExtrasConfig,
  overwriteId?: string,
  now = Date.now(),
): { store: LiveExtrasStore; template: LiveExtrasTemplate } {
  const trimmed = name.trim();
  if (!trimmed) throw Error('请输入实盘附加模板名称');
  const existing = overwriteId ? store.templates.find(t => t.id === overwriteId) : undefined;
  const template: LiveExtrasTemplate = {
    id: existing?.id ?? `live-extras-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    savedAt: now,
    config: structuredClone(config),
  };
  const templates = existing
    ? store.templates.map(t => (t.id === existing.id ? template : t))
    : [template, ...store.templates];
  const deletedIds = store.deletedIds ? { ...store.deletedIds } : undefined;
  if (deletedIds) delete deletedIds[template.id];
  return {
    store: {
      version: 1,
      updatedAt: now,
      ...(deletedIds && Object.keys(deletedIds).length ? { deletedIds } : {}),
      activeTemplateId: template.id,
      templates,
    },
    template,
  };
}

export function deleteLiveExtrasTemplate(store: LiveExtrasStore, id: string, now = Date.now()): LiveExtrasStore {
  const removed = store.templates.find(t => t.id === id);
  const templates = store.templates.filter(t => t.id !== id);
  const deletedAt = Math.max(now, (removed?.savedAt ?? 0) + 1);
  return {
    version: 1,
    updatedAt: now,
    deletedIds: { ...(store.deletedIds ?? {}), [id]: deletedAt },
    activeTemplateId: store.activeTemplateId === id ? undefined : store.activeTemplateId,
    templates,
  };
}
