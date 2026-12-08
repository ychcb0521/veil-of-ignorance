import { readFishPreferences, writeFishPreference } from './fishPreferencesDb';
import type { LiveAdditionVersion } from './usdtLiveAddition';
import type { LiveEntryVersion } from './usdtLiveEntryV2';
import type { NativeStopVersion } from './usdtNativeStop';

export const LIVE_EXTRAS_VERSION = 'live-extras-v1' as const;
const STORAGE_KEY_PREFIX = 'veil:live-extras-templates:v1:';

export interface LiveExtrasConfig {
  version: typeof LIVE_EXTRAS_VERSION;
  liveEntryVersion?: LiveEntryVersion;
  nativeStopVersion?: NativeStopVersion;
  liveAdditionVersion?: LiveAdditionVersion;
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
  activeTemplateId?: string;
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
  const templates = Array.isArray(obj.templates)
    ? obj.templates.filter(
        (t): t is LiveExtrasTemplate =>
          !!t && typeof t.id === 'string' && typeof t.name === 'string' && !!t.config && typeof t.config === 'object',
      )
    : [];
  const activeTemplateId =
    typeof obj.activeTemplateId === 'string' && templates.some(t => t.id === obj.activeTemplateId)
      ? obj.activeTemplateId
      : undefined;
  return { version: 1, activeTemplateId, templates };
}

export async function readLiveExtrasStore(owner: string): Promise<LiveExtrasStore> {
  const key = keyFor(owner);
  try {
    const [saved] = await readFishPreferences<LiveExtrasStore>([key]);
    if (saved) return normalizeStore(saved);
  } catch {
    /* Fall back to localStorage below. */
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) return normalizeStore(JSON.parse(raw));
  } catch {
    /* Ignore unreadable local cache. */
  }
  return emptyLiveExtrasStore();
}

export async function saveLiveExtrasStore(owner: string, store: LiveExtrasStore): Promise<void> {
  const key = keyFor(owner);
  const normalized = normalizeStore(store);
  try {
    await writeFishPreference(key, normalized);
  } catch {
    /* Keep localStorage copy even if IndexedDB is temporarily unavailable. */
  }
  try {
    localStorage.setItem(key, JSON.stringify(normalized));
  } catch {
    /* Ignore quota errors when IndexedDB already persisted it. */
  }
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
  return {
    store: { version: 1, activeTemplateId: template.id, templates },
    template,
  };
}

export function deleteLiveExtrasTemplate(store: LiveExtrasStore, id: string): LiveExtrasStore {
  const templates = store.templates.filter(t => t.id !== id);
  return {
    version: 1,
    activeTemplateId: store.activeTemplateId === id ? undefined : store.activeTemplateId,
    templates,
  };
}
