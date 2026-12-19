import { readHistoryAwareStorage } from './tradeHistoryStorage';
import { readFishPreferences, updateFishPreference } from './fish/fishPreferencesDb';
import {mergeQualityPlanCatalogValues, monitorCatalogKeys} from './qualityPlanCatalogMerge';
/**
 * 模拟交易引擎状态的云端同步层。
 *
 * 引擎状态（持仓、成交历史、挂单、余额、各币时间线、杠杆设置……）一直存在
 * localStorage 的 `sim_<userId>_<key>` 键下——换浏览器即全部丢失。这一层把
 * 同一份数据镜像到 Supabase 的 user_sim_state 表：
 *
 *   写路径：usePersistedState 每次落盘后调用 queueSimStatePush，按 key 防抖
 *           推送 upsert；高频键（时间线心跳）用更长的节流窗口，行情缓存类
 *           键不推送。页面隐藏/关闭时强制冲刷，不丢最后一笔。
 *   读路径：登录后、交易组件树挂载前调用 hydrateSimState 一次。远端行
 *           updated_at 晚于本地影子时间戳（或本地根本没有该键）才覆盖本地——
 *           新浏览器因此拿到全量数据，旧浏览器里更新的本地操作不会被回滚。
 *
 * 降级：表未建（PGRST205/42P01）即静默停用推送，行为退回纯 localStorage；
 * 网络错误只记日志不打扰交易。同步永远不能成为下单路径上的故障点。
 */
import { supabase } from '@/integrations/supabase/client';
import { INSTANT_CAMPAIGN_HEADER, productionAuthOrigin } from './authGateway';
import { runAccountSyncRequest, __resetAccountSyncTransportForTests } from './accountSyncTransport';
import { mergeReplayTimelineRegistries, pruneReplayTimelineRegistry, REPLAY_TIMELINES_STORAGE_KEY } from '@/lib/replayTimeline';
import { mergeFishLists, mergeFishTombstones, normalizeFishTombstones } from '@/lib/fish/tombstones';
import { CAPTURE_CHAIN_LIVE_LOGICAL_KEY, mergeCaptureChainStores } from '@/lib/fish/captureContinuity';
import { mergeMiningStates, MINING_BAND_ROUND_KEY, MINING_RAZOR_ROUND_KEY, MINING_EXCLUSION_ROUND_KEY, MINING_LINKED_ROUND_KEY, MINING_TIMED_ROUND_KEY, MINING_CONFIGURED_ROUND_KEY, MINING_LOGICAL_KEY, MINING_ROUND_LOGICAL_KEY, MINING_RANGE_LOGICAL_KEY } from '@/lib/fish/miningState';
import { ACCOUNT_BLOB_PREFIX } from '@/lib/accountBlobSync';
import { FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_FULL_KEY, FISH_ACCOUNT_X3_KEY, captureNextKeys, FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_OPEN_KEY, FISH_CAPTURE_TEMPLATES_KEY } from '@/lib/fish/accountSettings';
import { FISH_INSTANT_POSITION_V9_KEY, FISH_INSTANT_POSITION_V8_KEY, FISH_INSTANT_POSITION_V7_KEY, FISH_INSTANT_POSITION_V2_KEY, FISH_INSTANT_POSITION_V3_KEY, FISH_INSTANT_POSITION_V4_KEY, FISH_INSTANT_POSITION_V5_KEY, FISH_INSTANT_POSITION_V6_KEY, positionPreferenceKeys } from '@/lib/fish/instantPositionSettings';
import { monitorPreferenceKeys } from '@/lib/fish/instantMonitorSettings';
import { FISH_LIVE_EXTRAS_KEY, mergeLiveExtrasStores } from '@/lib/fish/liveExtrasSettings';
import { FISH_AUTOMATIC_SCREENING_KEY } from '@/lib/fish/preEntryActivePlan';
import { FISH_LOOKBACK_KEY, FISH_LOOKBACK_POLICY_KEY } from '@/lib/fish/lookback';
import { FISH_WICK_SETTINGS_KEY } from '@/lib/fish/downwardWick';
import { FISH_CAPTURE_EXCLUSIONS_KEY } from '@/lib/fish/accountSettings';
import { FISH_CAPTURE_BLACKLIST_KEY, FISH_CAPTURE_BLACKLIST_MODE_KEY } from '@/lib/fish/captureBlacklist';
import { FISH_CAPTURE_TURNOVER_KEY } from '@/lib/fish/turnoverSettings';
import {
  clearPersistedStateMemoryForTests,
  getUnpersistedStateMetadata,
  markPersistedStateSynced,
  notifyPersistedStateHydrated,
  readPersistedStateRaw,
  writePersistedStateRaw,
} from '@/lib/persistedStateStorage';

/**
 * 不同步的键：
 *   price_map                行情缓存，可重建，没有同步价值，白耗带宽；
 *   symbol_settlement_mode   下单面板的结算方式只活在当前会话——每次打开都回到币本位，
 *                            旧版本落过盘的本地 / 云端条目一律不推、不水化、不回填。
 *   fish-*-lease.v1          渔的自动捕捞 / 持续挖掘只在本机多个标签页之间抢的租约，同步到别的设备只会误挡几分钟。
 */
const EXCLUDED_KEYS = new Set(['price_map', 'symbol_settlement_mode', 'fish-mining-lease.v1', 'fish-auto-lease.v1', 'fish-auto.v1', 'fish-auto-schedule.v1']);

/**
 * 水化时**按内容合并**、不按「谁更新谁覆盖」的键。
 *
 * 其余键描述的是「此刻的状态」，整键写者胜没有问题；回放时间线登记表描述的是**历史**——
 * 两台设备各自分叉出来的时间线都真实发生过，整键覆盖会把一台设备上的节点整个抹掉，
 * 那台设备上盖过章的委托从此指向一个不存在的节点。合并规则见 mergeReplayTimelineRegistries。
 *
 * 只在水化时合并：推送仍是整键 upsert，两台设备**同时**在跑时后推的那台会盖掉先推的节点，
 * 直到先推的那台下一次水化再把自己的节点并回去。
 */
const UNION_MERGE_KEYS: Record<string, (local: unknown, remote: unknown, adoptLegacyMembership?: boolean) => unknown> = {
  quality_plan_templates_v1: mergeQualityPlanCatalogValues,
  quality_sell_plans_v1: mergeQualityPlanCatalogValues,
  [FISH_CAPTURE_TEMPLATES_KEY]: mergeQualityPlanCatalogValues,
  [FISH_LIVE_EXTRAS_KEY]: mergeLiveExtrasStores,
  // 并集之后再修剪：本机修掉的老节点不能借远端的副本一次次长回来。
  [REPLAY_TIMELINES_STORAGE_KEY]: (local, remote) =>
    pruneReplayTimelineRegistry(mergeReplayTimelineRegistries(local, remote), { now: Date.now() }),
  // 「鱼」只要没删就一直留着：两份取并集，再按（两边合并后的）删除记号去掉用户删过的。
  // 【用户要求】2026-10-20「渔部分的鱼只要没删除，就一直保留。我发现有的鱼突然就没了」——
  // 以前整键后推者胜，另一个浏览器里的 30 条会把这里的 162 条整份盖掉。
  fish_signals_v1: (local, remote, adoptLegacyMembership) => {
    let tombstones = {};
    try { tombstones = normalizeFishTombstones(JSON.parse(readPersistedStateRaw('veil.fishDeleted.v1') ?? '{}')); } catch { /* 记号坏了按没有处理 */ }
    return mergeFishLists(local, remote, tombstones, adoptLegacyMembership);
  },
  fish_deleted_v1: (local, remote) => mergeFishTombstones(local, remote),
  // 持续挖掘采用最新轮次，同一轮内取挖得更远的进度。
  [MINING_LOGICAL_KEY]: mergeMiningStates,
  [MINING_ROUND_LOGICAL_KEY]: mergeMiningStates,
  [MINING_RANGE_LOGICAL_KEY]: mergeMiningStates,
  [MINING_CONFIGURED_ROUND_KEY]: mergeMiningStates,
  [MINING_TIMED_ROUND_KEY]: mergeMiningStates,
  [MINING_LINKED_ROUND_KEY]: mergeMiningStates,
  [MINING_BAND_ROUND_KEY]: mergeMiningStates,
  [MINING_RAZOR_ROUND_KEY]: mergeMiningStates,
  [MINING_EXCLUSION_ROUND_KEY]: mergeMiningStates,
  // capture-continuity-192h-v1 实时链：同一标的取较晚命中与较晚打断，换设备不重复出鱼。
  [CAPTURE_CHAIN_LIVE_LOGICAL_KEY]: mergeCaptureChainStores,
};

/**
 * 不走 `sim_<uid>_` 前缀的存储 → 实际 localStorage 键的映射。
 * 这些同样是跟账号走的资产，不能因为键名格式不同就漏掉：
 *   signal_library_v1  用户粘贴的信号库（全局键）
 *   fish_signals_v1    渔的手动捕捞结果（全局键；水化时按内容并集合并）
 *   fish_deleted_v1    渔里用户手动删掉的鱼的删除记号（全局键；水化时并集合并）
 *   blind_spots_v1     认知盲区清单（veil:blindspots:<uid>）
 *   journal_mirror_v1  远程 schema 缺列时的字段兜底镜像（全局键，内部按 uid 分区）
 *   emotion_diary_v1   情绪日记本地镜像（<version>:<uid>）
 * 值为函数时按当前 userId 拼装实际键。
 */
const ALT_KEY_STORAGE: Record<string, (userId: string) => string> = {
  signal_library_v1: () => 'veil.signalLibrary.v1',
  fish_signals_v1: () => 'veil.fishSignals.v1',
  fish_deleted_v1: () => 'veil.fishDeleted.v1',
  blind_spots_v1: (uid) => `veil:blindspots:${uid}`,
  journal_mirror_v1: () => 'journal_local_mirror_v1',
  emotion_diary_v1: (uid) => `decision_emotion_diaries_v1:${uid}`,
};

function storageKeyFor(logicalKey: string, userId: string): string {
  const alt = ALT_KEY_STORAGE[logicalKey];
  return alt ? alt(userId) : `sim_${userId}_${logicalKey}`;
}

/** 时间线心跳类键每 500ms 就变一次，用长节流窗口，其余键短防抖即可。 */
// 登记表每次盖章都会改（虽已节流），整键 upsert 一次就是整张表：走慢档，最多 20 秒一次。
const SLOW_SYNC_KEYS = new Set(['synced_origin_time', 'coin_timelines_v2', 'reverse_cap_time_v1', REPLAY_TIMELINES_STORAGE_KEY]);
const FAST_DEBOUNCE_MS = 1_500;
const SLOW_DEBOUNCE_MS = 20_000;
/**
 * 渔的捕捞结果整份 4MB+ 一次 upsert。持续捕捞时内容每秒都在变，按 1.5 秒推送会
 * 每秒写几 MB，把 Nano/Micro 的磁盘 IO 配额耗尽、拖垮登录（2026-12-05 线上事故）。
 * 改为最多 15 秒推一次；第一笔变化起算、后续变化不顺延，页面隐藏/关闭时仍立即冲刷。
 * 云端格式不变，旧版页面照常读写。
 */
export const FISH_SIGNALS_SYNC_MS = 15_000;

/** 影子时间戳键：记录该键最后一次本地写入的毫秒时刻，用于水化时比较新旧。 */
function shadowKey(fullKey: string): string {
  return `${fullKey}__syncts`;
}

function readShadowTs(fullKey: string): number {
  try {
    const raw = localStorage.getItem(shadowKey(fullKey));
    const ts = raw == null ? Number.NaN : Number(raw);
    return Number.isFinite(ts) ? ts : 0;
  } catch {
    return 0;
  }
}

/**
 * 影子戳只许前进，不许后退。
 * 它表达的是「本地这份内容至少和某个时刻的远端一样新」，而推送完成的顺序
 * 与入队顺序未必一致（防抖 + 重试 + flush 三条路都能乱序），取 max 才不会
 * 因为一次迟到的回调把已经更新的判断打回去。
 */
function writeShadowTs(fullKey: string, ts: number): void {
  try {
    const current = readShadowTs(fullKey);
    if (ts <= current) return;
    localStorage.setItem(shadowKey(fullKey), String(ts));
  } catch {
    /* quota 满时影子丢失只影响下次比较，不影响数据本身 */
  }
}

/** 影子戳只能代表确实落盘的内容，不能替尚未写入磁盘的内存值盖章。 */
function writePersistedValueShadowTs(fullKey: string, raw: string | undefined, ts: number): void {
  if (raw === undefined) return;
  try {
    if (readHistoryAwareStorage(fullKey) === raw) writeShadowTs(fullKey, ts);
  } catch {
    /* 读不到真实存储时也不能声称这份数据已落盘。 */
  }
}

const byFishId = (a: {id?: string} | null, b: {id?: string} | null) => String(a?.id).localeCompare(String(b?.id));

/** JSONB 可能重排对象属性；数组顺序与实际字段内容仍须完全相同。 */
export function sameJsonContent(localRaw: string, remoteRaw: string): boolean {
  if (localRaw === remoteRaw) return true;
  const sortedObject = (_key: string, value: unknown): unknown => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const object = value as Record<string, unknown>;
      return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));
    }
    return value;
  };
  try {
    return JSON.stringify(JSON.parse(localRaw), sortedObject) === JSON.stringify(JSON.parse(remoteRaw), sortedObject);
  } catch {
    return false;
  }
}

function isMissingSimStateTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message ?? '';
  return error.code === 'PGRST205'
    || error.code === '42P01'
    || (/user_sim_state/i.test(message) && /schema cache|could not find|does not exist/i.test(message));
}

type PendingPush = { value: unknown; gen: number; dueAt: number; timer: ReturnType<typeof setTimeout> };

const pending = new Map<string, PendingPush>();
/**
 * 每个键的版本号。入队即 +1，推送带着自己的版本出发。
 * 出发前若发现已经不是最新版本，就整笔作废——**尤其是失败后的那次重试**：
 * 它手里攥的是 3 秒前的旧值，却会盖上一个新的 updated_at，
 * 于是云端内容倒退回旧版本，下一次 hydrate 再用这个「更新的」旧值把本地
 * 那笔新成交抹掉。用户看到的就是「删过历史成交、又交易了一笔，那笔没了」。
 */
const generation = new Map<string, number>();
/**
 * 最新本地版本尚未推送成功时，水化不能用刚查询到的远端值覆盖它。
 * 包括防抖、进行中与失败重试窗口；按账号隔离，成功也只解除同一代的保护。
 */
const unsyncedGeneration = new Map<string, number>();
const failedWrites = new Set<string>();
export const simStateWriteFailed = (owner: string,key: string) => failedWrites.has(genKey(owner,key));
const acknowledged = new Map<string, { raw: string; at: number }>();
/**
 * 版本号必须按 **(用户, 键)** 记，不能只按键。
 * 只按键的话，切换用户时为了不让 A 的版本号压掉 B 的推送就得整张清空，
 * 而一清空，A 那笔「失败后 3 秒重试」手里的旧 gen 又会重新对上号码
 * ——同一个账号退出再登录，那笔 3 秒前的旧值就带着更新的 updated_at
 * 盖在刚推上去的新值上面，云端内容倒退。带上 userId 之后两难消失：
 * 跨用户天然不冲突，版本号也就永远只增不清。
 */
function genKey(userId: string, key: string): string {
  return `${userId}\u0000${key}`;
}
let tableMissing = false;
let flushHooksInstalled = false;
/**
 * 当前会话属于哪个用户。
 *
 * 事故：installFlushHooks 只装一次（flushHooksInstalled 是模块级布尔），而它注册的
 * visibilitychange / pagehide 监听器**闭包捕获了第一次见到的 userId**。同一个标签页里
 * 退出再换个账号登录（不刷新页面），这两个监听器仍按**前一个人的 id** 冲刷积压推送——
 * B 的持仓、余额、成交历史被写进 A 的云端行。A 换台设备再登录，整份交易历史被 B 的覆盖。
 * 跨账号覆盖是不可逆的：云端只存最后一版。
 *
 * 改法：监听器读这个可变量，而不是捕获参数。另外 pending 是模块级、只按 key 不按用户，
 * 切换用户时先冲刷再清空；generation 则改成按 (用户, 键) 记，跨用户天然不冲突，
 * 不需要（也绝不能）清空——见 genKey。
 */
let activeUserId: string | null = null;

/** 从完整 localStorage 键（sim_<uid>_foo）还原出逻辑键 foo；不匹配则返回 null。 */
export function logicalKeyOf(fullKey: string, userId: string): string | null {
  const prefix = `sim_${userId}_`;
  if (!fullKey.startsWith(prefix)) return null;
  const key = fullKey.slice(prefix.length);
  return key.endsWith('__syncts') ? null : key;
}

/** 单键负载超过这个大小就告警：成交历史累积到一定量后可能触到请求体上限。 */
const LARGE_PAYLOAD_WARN_BYTES = 4 * 1024 * 1024;
// PostgREST turns a bare null into SQL NULL, which user_sim_state.value rejects.
// Older clients already interpret a snapshot without a selected template as default rules.
const defaultMonitorSnapshot = { version: 'instant-default-monitor-v1' };

const accountCatalogKeys = new Set<string>([...monitorCatalogKeys, FISH_CAPTURE_TEMPLATES_KEY]);
const catalogById = (a: {id: string}, b: {id: string}) => a.id.localeCompare(b.id);
function sameCatalog(left: unknown[], right: unknown[]) {
  return sameJsonContent(JSON.stringify([...left].sort(catalogById)), JSON.stringify([...right].sort(catalogById)));
}

function validCatalog(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.every(entry => entry && typeof entry.id === 'string' && Number.isFinite(entry.updatedAt));
}

// Keep complete snapshots and deletion markers in an account-scoped IndexedDB transaction.
// The Web Storage copy may exist only in memory when the tab is out of quota.
export async function cacheCaptureTemplateCatalog(fullKey: string, entries: unknown): Promise<unknown[] | undefined> {
  if (!validCatalog(entries)) return;
  try {
    return await updateFishPreference<unknown[]>(fullKey, previous => {
      const merged = mergeQualityPlanCatalogValues(previous, entries);
      return previous && sameCatalog(previous, merged) ? previous : merged;
    });
  } catch { return undefined; }
}

export function mergeCachedCaptureTemplates(fullKey: string, cached: unknown[]) {
  const raw = readPersistedStateRaw(fullKey);
  let local: unknown;
  try { local = JSON.parse(raw ?? '[]'); } catch { local = []; }
  const merged = mergeQualityPlanCatalogValues(cached, local);
  if (!validCatalog(local) || !sameCatalog(local, merged)) {
    writePersistedStateRaw(fullKey, JSON.stringify(merged));
    notifyPersistedStateHydrated(fullKey);
  }
  return merged;
}

async function restoreCaptureTemplateCatalog(fullKey: string) {
  const [cached] = await readFishPreferences<unknown[]>([fullKey]).catch(() => []);
  if (validCatalog(cached) && cached.length) mergeCachedCaptureTemplates(fullKey, cached);
}

// A stale device can add, edit or delete an individual plan without replacing another device's plans.
async function syncAccountCatalog(owner: string, key: string, submitted: unknown, current: () => boolean, viaGateway: boolean) {
  if (!validCatalog(submitted)) throw Error('本机方案目录格式异常');
  const table = () => supabase.from('user_sim_state');
  const options = { current, preference:true };
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await runAccountSyncRequest(() => {
      const query = table().select('value,updated_at').eq('user_id',owner).eq('key',key);
      if (viaGateway) query.setHeader(INSTANT_CAMPAIGN_HEADER, '1');
      return query.maybeSingle();
    }, options);
    if (!read || read.error) return read;
    const row = read.data;
    if (row && !validCatalog(row.value)) throw Error('云端方案目录格式异常');
    const merged = mergeQualityPlanCatalogValues(submitted, row?.value);
    if (row && sameCatalog(merged, row.value as unknown[])) return {error:null, data:row};
    const stamp = new Date(Math.max(Date.now(), row ? Date.parse(row.updated_at) + 1 : 0)).toISOString();
    const payload = { value:merged as import('@/integrations/supabase/types').Json, updated_at:stamp };
    const saved = await runAccountSyncRequest(() => {
      const write = row ? table().update(payload).eq('user_id',owner).eq('key',key).eq('updated_at', row.updated_at)
        : table().upsert({user_id:owner,key,...payload},{onConflict:'user_id,key',ignoreDuplicates:true});
      if (viaGateway) write.setHeader(INSTANT_CAMPAIGN_HEADER, '1');
      return key === FISH_CAPTURE_TEMPLATES_KEY ? write.select('value,updated_at').maybeSingle() : write.select('updated_at').maybeSingle();
    }, {...options,bytes:JSON.stringify(merged).length * 3});
    if (!saved || saved.error) return saved;
    if (saved.data) {
      if (key === FISH_CAPTURE_TEMPLATES_KEY && (!('value' in saved.data) || !validCatalog(saved.data.value) || !sameCatalog(merged, saved.data.value))) {
        throw Error('云端返回的捕捞模板与提交内容不一致');
      }
      return {error:null, data:{value:merged, updated_at:saved.data.updated_at}};
    }
    // The row changed after the read, including simultaneous first inserts. Merge again.
  }
  throw Error('另一台设备正在更新方案，稍后继续同步');
}

async function pushNow(userId: string, key: string, value: unknown, gen: number, retry = true, options: ImmediatePushOptions = {}): Promise<void> {
  const monitor = monitorPreferenceKeys.some(k => k === key);
  const retryDelay = monitor ? 1_000 : 3_000;
  const retryOnce = () => new Promise<void>(resolve => {
    setTimeout(() => {
      void pushNow(userId, key, value, gen, false, options).then(resolve);
    }, retryDelay);
  });
  if (tableMissing) return;
  // 已经被更新的版本取代 → 这一笔（含它的重试）整个作废，绝不把旧值写上云。
  if ((generation.get(genKey(userId, key)) ?? 0) !== gen) return;
  try {
    let valueJson = JSON.stringify(value);
    const approxBytes = valueJson?.length ?? 0;
    if (approxBytes > LARGE_PAYLOAD_WARN_BYTES) {
      console.warn(
        `[simStateSync] ${key} 体积已达 ${(approxBytes / 1024 / 1024).toFixed(1)}MB，`
        + '接近单次请求上限，若推送开始失败需要改为分片存储',
      );
    }
    // 与影子戳同源：这一行的 updated_at 必须是我们**自己**记下来的那个时刻，
    // 否则本地永远比远端「旧」1.5 秒（入队时刻 vs 推送时刻），
    // 「本地更新的操作不会被回滚」那道护栏就从来不会生效。
    const gk = genKey(userId, key);
    const previous = acknowledged.get(gk);
    const confirmCaptureSettings = monitor || options.preference && [FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_FULL_KEY, FISH_ACCOUNT_X3_KEY, ...Object.values(captureNextKeys), FISH_INSTANT_POSITION_V9_KEY, FISH_INSTANT_POSITION_V8_KEY, FISH_INSTANT_POSITION_V7_KEY, FISH_CAPTURE_EXCLUSIONS_KEY, FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_BLACKLIST_MODE_KEY, FISH_CAPTURE_OPEN_KEY, FISH_INSTANT_POSITION_V2_KEY, FISH_INSTANT_POSITION_V3_KEY, FISH_INSTANT_POSITION_V4_KEY, FISH_INSTANT_POSITION_V5_KEY, FISH_INSTANT_POSITION_V6_KEY].includes(key);
    const wireValue = monitor && value === null ? defaultMonitorSnapshot : value;
    if (!confirmCaptureSettings && !accountCatalogKeys.has(key) && previous && previous.raw === valueJson) {
      if (unsyncedGeneration.get(gk) === gen) {
        markPersistedStateSynced(storageKeyFor(key, userId), valueJson, previous.at);
        unsyncedGeneration.delete(gk);
      }
      return;
    }
    let updatedAt = '';
    const current = () => {
      if (tableMissing || generation.get(gk) !== gen) return false;
      if (monitor || key === FISH_ACCOUNT_BAND_KEY || key === FISH_ACCOUNT_RAZOR_KEY || key === FISH_ACCOUNT_B8_KEY || key === FISH_ACCOUNT_LEVEL_KEY || key === FISH_ACCOUNT_FULL_KEY || key === FISH_ACCOUNT_X3_KEY || key === FISH_INSTANT_POSITION_V9_KEY || key === FISH_INSTANT_POSITION_V8_KEY || key === FISH_INSTANT_POSITION_V7_KEY || key === FISH_INSTANT_POSITION_V2_KEY || key === FISH_INSTANT_POSITION_V3_KEY || key === FISH_INSTANT_POSITION_V4_KEY || key === FISH_INSTANT_POSITION_V5_KEY || key === FISH_INSTANT_POSITION_V6_KEY) {
        const local = readPersistedStateRaw(storageKeyFor(key, userId));
        if (activeUserId !== userId || local !== null && !sameJsonContent(local, valueJson)) {
          // An intervening edit in this tab or another tab superseded this queued retry.
          generation.set(gk, gen + 1);
          unsyncedGeneration.delete(gk);
          return false;
        }
      }
      return true;
    };
    const catalog = accountCatalogKeys.has(key);
    const result = catalog ? await syncAccountCatalog(userId,key,value,current,
      key === FISH_CAPTURE_TEMPLATES_KEY && !retry && !!productionAuthOrigin()) : await runAccountSyncRequest<{error:{code?:string; message:string} | null; data?:unknown}>(() => {
      updatedAt = new Date().toISOString();
      const write = supabase
      .from('user_sim_state' as never)
      .upsert(
        {
          user_id: userId,
          key,
          value: wireValue as never,
          updated_at: updatedAt,
        } as never,
        { onConflict: 'user_id,key' },
      );
      if (!confirmCaptureSettings) return write;
      // The existing retry can reach the same authenticated row via the production site's gateway.
      if (!retry && productionAuthOrigin()) write.setHeader(INSTANT_CAMPAIGN_HEADER, '1');
      // PostgREST returns the committed row with the upsert, without a second request.
      return write.select('key,value').single();
    }, {
      bytes: approxBytes * 3,
      preference: monitor || options.preference,
      instantMonitor: monitor,
      timeoutMs: monitor ? (retry ? 6_000 : 12_000) : options.preference ? (retry ? 8_000 : 12_000) : undefined,
      current,
    });
    if (!result) return;
    if (catalog && !result.error && result.data && current()) {
      const synced = result.data as {value:unknown[]; updated_at:string};
      updatedAt = synced.updated_at;
      const fullKey = storageKeyFor(key,userId);
      if (key === FISH_CAPTURE_TEMPLATES_KEY) void cacheCaptureTemplateCatalog(fullKey, synced.value);
      const local = readPersistedStateRaw(fullKey);
      if (local && sameJsonContent(local,valueJson) && !sameCatalog(value as unknown[],synced.value)) {
        valueJson = JSON.stringify(synced.value);
        writePersistedStateRaw(fullKey,valueJson,{source:'remote',updatedAt:Date.parse(updatedAt)});
        notifyPersistedStateHydrated(fullKey);
      }
    }
    const row = result.data as {key?: string; value?: unknown} | null;
    const error = result.error ?? (confirmCaptureSettings && (row?.key !== key || !sameJsonContent(JSON.stringify(wireValue), JSON.stringify(row.value) ?? ''))
      ? {message:'云端返回的捕捞设置与提交内容不一致'} : null);
    if (!error) {
      // 云端成功不等于本地落盘成功（例如大数据写入遭遇 quota，而小影子戳仍能写）。
      // 也不能用旧推送的回调给期间出现的另一份本地内容盖章。
      writePersistedValueShadowTs(storageKeyFor(key, userId), valueJson, Date.parse(updatedAt));
      if (unsyncedGeneration.get(gk) === gen) {
        if (valueJson !== undefined) acknowledged.set(gk, { raw: valueJson, at: Date.parse(updatedAt) });
        // 最新内存值已获云端确认，不再永久当作未提交的本地修改；磁盘影子戳仍须实际落盘。
        if (valueJson !== undefined) markPersistedStateSynced(storageKeyFor(key, userId), valueJson, Date.parse(updatedAt));
        unsyncedGeneration.delete(gk);
      }
    }
    if (error) {
      if (isMissingSimStateTableError(error)) {
        tableMissing = true;
        console.warn('[simStateSync] user_sim_state 表不存在，云端同步停用（退回纯本地存储）');
      } else if (retry) {
        // 瞬时网络抖动不该让这一笔永远上不了云：隔 3 秒重试一次
        console.warn(`[simStateSync] 推送失败，${retryDelay / 1000} 秒后重试：`, error.message);
        if (options.waitForRetry) await retryOnce(); else void retryOnce();
      } else {
        console.warn('[simStateSync] 推送重试仍失败：', error.message);
      }
    }
  } catch (e) {
    if (retry) {
      if (options.waitForRetry) await retryOnce(); else void retryOnce();
    } else {
      console.warn('[simStateSync] 推送异常：', e);
    }
  } finally {
    if (!retry && unsyncedGeneration.get(genKey(userId,key)) === gen) failedWrites.add(genKey(userId,key));
  }
}

function flushAllPending(userId: string): void {
  for (const [key, entry] of pending) {
    clearTimeout(entry.timer);
    void pushNow(userId, key, entry.value, entry.gen);
  }
  pending.clear();
}

function installFlushHooks(): void {
  if (flushHooksInstalled || typeof window === 'undefined') return;
  flushHooksInstalled = true;
  // 页面隐藏（切标签/最小化/关闭前）时冲刷积压的推送——不丢最后一笔操作。
  // 读 activeUserId 而不是捕获参数：监听器只装一次，捕获等于把第一个账号焊死在这里。
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && activeUserId) flushAllPending(activeUserId);
  });
  window.addEventListener('pagehide', () => { if (activeUserId) flushAllPending(activeUserId); });
}

/**
 * 切换当前用户。**先把上一个人的积压冲刷到他自己名下**，再交出归属。
 * generation 按 (用户, 键) 记，跨用户不会互相压制，所以这里**不清**——
 * 清了等于把版本号退回 0，上一段生命周期里还在路上的重试会重新对上号码，
 * 把旧值盖到新值上（见 genKey 注释）。
 */
export function setActiveSyncUser(userId: string | null): void {
  if (activeUserId === userId) return;
  if (activeUserId) flushAllPending(activeUserId);
  pending.clear();
  activeUserId = userId;
}

/**
 * usePersistedState 每次写 localStorage 后调用。按逻辑键防抖合并，
 * 同一键连续写只推最后一版。
 */
export function queueSimStatePush(userId: string, key: string, value: unknown, serializedValue?: string): void {
  if (!userId || EXCLUDED_KEYS.has(key) || tableMissing) return;
  // 第一次见到某个用户的写入即认定会话归属，晚于它的监听器才有正确的 id 可读。
  if (activeUserId !== userId) setActiveSyncUser(userId);
  installFlushHooks();
  // 入队即占一个新版本号：在此之前出发的推送与重试全部作废。
  const gk = genKey(userId, key);
  const gen = (generation.get(gk) ?? 0) + 1;
  generation.set(gk, gen);
  unsyncedGeneration.set(gk, gen);
  failedWrites.delete(gk);
  // 先按入队时刻记一次，保证「写了但还没推上去」的本地值也受护栏保护；
  // 推送成功后会再对齐到那一行真正的 updated_at（writeShadowTs 只进不退）。
  try {
    writePersistedValueShadowTs(storageKeyFor(key, userId), serializedValue ?? JSON.stringify(value), Date.now());
  } catch {
    /* 非序列化值由推送路径处理，不能阻断当前状态更新。 */
  }

  const existing = pending.get(key);
  if (existing) clearTimeout(existing.timer);
  const delay = key === 'fish_signals_v1' ? FISH_SIGNALS_SYNC_MS : SLOW_SYNC_KEYS.has(key) ? SLOW_DEBOUNCE_MS : FAST_DEBOUNCE_MS;
  // Continuous catches must still publish while the scanner is running.
  const dueAt = key === 'fish_signals_v1' && existing ? existing.dueAt : Date.now() + delay;
  pending.set(key, {
    value, dueAt,
    gen,
    timer: setTimeout(() => {
      pending.delete(key);
      void pushNow(userId, key, value, gen);
    }, Math.max(0, dueAt - Date.now())),
  });
}

export interface HydrateResult {
  status: 'hydrated' | 'empty' | 'table-missing' | 'error';
  applied: number;
}

/**
 * 登录后调用一次：把云端镜像水化回 localStorage。
 * 仅当远端行比本地影子时间戳更新（或本地没有该键）时才覆盖——
 * 新浏览器拿到全量，旧浏览器更新的本地值不被回滚。
 */
export function hasUnsyncedState(userId: string, keys: readonly string[]) {
  return keys.some(key => unsyncedGeneration.has(genKey(userId, key)));
}

export async function hydrateSimState(userId: string, keys?: readonly string[], signal?: AbortSignal): Promise<HydrateResult> {
  if (!userId || signal?.aborted) return { status: 'error', applied: 0 };
  // 水化发生在交易组件树挂载之前，是认定会话归属最早、也最可靠的时机。
  setActiveSyncUser(userId);
  // A different device may have edited the server since our last acknowledgement.
  for (const key of acknowledged.keys()) if (key.startsWith(`${userId}\u0000`) && (!keys || keys.includes(key.slice(userId.length + 1)))) acknowledged.delete(key);
  // Saved account preferences use the server row as authority, independent of device clock skew.
  const preferenceGenerations = new Map(
    [FISH_ACCOUNT_BAND_KEY, FISH_ACCOUNT_RAZOR_KEY, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_FULL_KEY, FISH_ACCOUNT_X3_KEY, ...Object.values(captureNextKeys), FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_OPEN_KEY, FISH_CAPTURE_BLACKLIST_MODE_KEY, 'fish_notify_v1', 'fish_mail_transport_v1', FISH_AUTOMATIC_SCREENING_KEY, ...monitorPreferenceKeys, ...positionPreferenceKeys, FISH_LOOKBACK_KEY, FISH_LOOKBACK_POLICY_KEY, FISH_WICK_SETTINGS_KEY, FISH_CAPTURE_TURNOVER_KEY, FISH_CAPTURE_BLACKLIST_KEY, FISH_CAPTURE_EXCLUSIONS_KEY].map(key => {
      const id = genKey(userId, key);
      return [key, { generation:generation.get(id) ?? 0, pending:unsyncedGeneration.has(id) }] as const;
    }),
  );
  try {
    const includesTemplates = !keys || keys.includes(FISH_CAPTURE_TEMPLATES_KEY);
    const templateKey = storageKeyFor(FISH_CAPTURE_TEMPLATES_KEY, userId);
    // Restore during fishing settings/library reads, independently of the login-wide trade restore.
    const restoredTemplates = keys?.includes(FISH_CAPTURE_TEMPLATES_KEY) ? restoreCaptureTemplateCatalog(templateKey) : undefined;
    const query = supabase
      .from('user_sim_state' as never)
      .select('key, value, updated_at')
      // 大块本机数据（鱼质量、扫描结果……）由 accountBlobSync 单独对账：不下载、不写进 localStorage。
      .not('key', 'like', `${ACCOUNT_BLOB_PREFIX}%`)
      .eq('user_id', userId);
    const scoped = keys ? query.in('key', [...keys]) : query;
    const [{ data, error }] = await Promise.all([signal ? scoped.abortSignal(signal) : scoped, restoredTemplates]);
    if (activeUserId !== userId || signal?.aborted) return { status: 'error', applied: 0 };
    if (error) {
      if (isMissingSimStateTableError(error)) {
        tableMissing = true;
        return { status: 'table-missing', applied: 0 };
      }
      console.warn('[simStateSync] 水化失败：', error.message);
      return { status: 'error', applied: 0 };
    }
    const rows = (data ?? []) as unknown as Array<{ key: string; value: unknown; updated_at: string }>;
    let applied = 0;
    for (const stored of rows) {
      if (EXCLUDED_KEYS.has(stored.key) || stored.key.startsWith(ACCOUNT_BLOB_PREFIX)) continue;
      const row = monitorPreferenceKeys.some(key => stored.key === key) && (stored.value as {version?: unknown} | null)?.version === defaultMonitorSnapshot.version
        ? { ...stored, value: null } : stored;
      const fullKey = storageKeyFor(row.key, userId);
      if (row.key === FISH_CAPTURE_TEMPLATES_KEY && validCatalog(row.value)) void cacheCaptureTemplateCatalog(fullKey, row.value);
      const remoteTs = new Date(row.updated_at).getTime();
      const memoryMetadata = getUnpersistedStateMetadata(fullKey);
      // 远端值因 quota 只能暂存在内存时，也要保留它的时间戳参与下次新旧判断。
      const localTs = Math.max(readShadowTs(fullKey), memoryMetadata?.source === 'remote' ? memoryMetadata.updatedAt ?? 0 : 0);
      const localRaw = readPersistedStateRaw(fullKey);
      const hasLocal = localRaw != null;
      // A default-only, unrated copy is a startup fallback, not a newer account
      // edit. Its timestamp (or a queued default-version upgrade) must not hide
      // ratings restored on the server.
      let recoverSignalLibrary = false;
      if (row.key === 'signal_library_v1' && hasLocal && Array.isArray(row.value)) {
        try {
          const local = JSON.parse(localRaw);
          const rated = (s: { quality?: unknown }) => [1, 2, 3, 4, 5].includes(Number(s?.quality));
          recoverSignalLibrary = Array.isArray(local) && local.length > 0
            && local.every(s => typeof s?.id === 'string' && s.id.startsWith('default-') && !rated(s))
            && row.value.some(rated);
          if (recoverSignalLibrary) {
            const pendingDefault = pending.get(row.key);
            if (pendingDefault) clearTimeout(pendingDefault.timer);
            pending.delete(row.key);
            generation.set(genKey(userId, row.key), (generation.get(genKey(userId, row.key)) ?? 0) + 1);
            unsyncedGeneration.delete(genKey(userId, row.key));
          }
        } catch { /* Malformed local data follows the normal recovery path. */ }
      }
      const merge = UNION_MERGE_KEYS[row.key];
      const sharedFish = row.key === 'fish_signals_v1' && keys?.includes('fish_deleted_v1');
      if (merge && (hasLocal || sharedFish)) {
        // 并集合并与新旧无关：本地更新也不能丢远端独有的节点，远端更新也不能丢本地独有的。
        try {
          let localValue: unknown = null;
          try { localValue = JSON.parse(localRaw); } catch { /* 坏的本地值按空登记表处理 */ }
          const merged = sharedFish ? merge(localValue, row.value, !unsyncedGeneration.has(genKey(userId,row.key))) : merge(localValue, row.value);
          const mergedJson = accountCatalogKeys.has(row.key) && localRaw && Array.isArray(localValue) && Array.isArray(merged) && sameCatalog(localValue,merged)
            ? localRaw : JSON.stringify(merged);
          // Fish table order and JSONB object property order carry no edits.
          // Ignore these differences so two open devices cannot echo the same library forever.
          const sameRemote = row.key === 'fish_signals_v1' && Array.isArray(merged) && Array.isArray(row.value)
            ? sameJsonContent(JSON.stringify([...merged].sort(byFishId)), JSON.stringify([...row.value].sort(byFishId)))
            : row.key === 'fish_deleted_v1' ? sameJsonContent(mergedJson, JSON.stringify(row.value)) : accountCatalogKeys.has(row.key) && Array.isArray(merged) && Array.isArray(row.value)
            ? sameCatalog(merged,row.value) : mergedJson === JSON.stringify(row.value);
          const needsPush = !sameRemote
            || (mergedJson !== localRaw && unsyncedGeneration.has(genKey(userId, row.key)));
          if (mergedJson !== localRaw) {
            writePersistedStateRaw(fullKey, mergedJson, needsPush ? undefined : { source: 'remote', updatedAt: remoteTs });
            applied += 1;
          }
          // 合并结果里有远端没有的东西 → 推回去。
          // 即使合并后恰好等于远端，也要替换尚未完成的旧本地推送，避免它稍后丢掉新节点。
          if (needsPush) {
            // Catalog writes already merge concurrent server changes. A refresh must not
            // invalidate the explicit save that is still waiting for its acknowledgement.
            if (row.key !== FISH_CAPTURE_TEMPLATES_KEY || !captureTemplatePushInProgress(userId)) {
              queueSimStatePush(userId, row.key, merged);
            }
          } else writePersistedValueShadowTs(fullKey, mergedJson, remoteTs);
          if (mergedJson !== localRaw) notifyPersistedStateHydrated(fullKey);
        } catch (e) {
          console.warn(`[simStateSync] 合并 ${row.key} 失败：`, e);
        }
        continue;
      }
      // 查询期间可能已有新操作；内存兜底与尚未推送成功的版本都比该查询更可信。
      // 历史登记表已在上方并集合并，不会以远端整键覆盖这些本地新节点。
      if (!recoverSignalLibrary && (memoryMetadata?.source === 'local' || unsyncedGeneration.has(genKey(userId, row.key)))) continue;
      const remoteRaw = JSON.stringify(row.value);
      const preferenceGeneration = preferenceGenerations.get(row.key);
      if (preferenceGeneration !== undefined) {
        // Reads started before or during a write may still return the pre-save row after acknowledgement.
        if (preferenceGeneration.pending || (generation.get(genKey(userId, row.key)) ?? 0) !== preferenceGeneration.generation) continue;
        if (hasLocal && sameJsonContent(localRaw, remoteRaw)) continue;
      }
      // 修复旧版本留下的「影子戳已追平云端，数据写入却失败」：等戳还须内容一致。
      // 真正更晚的本地写入仍然保留，正在推送的同毫秒本地写入已由上方保护。
      if (!recoverSignalLibrary && preferenceGeneration === undefined && hasLocal && (localTs > remoteTs || (localTs === remoteTs && sameJsonContent(localRaw, remoteRaw)))) continue;
      try {
        writePersistedStateRaw(fullKey, remoteRaw, { source: 'remote', updatedAt: remoteTs });
        writePersistedValueShadowTs(fullKey, remoteRaw, remoteTs);
        applied += 1;
        notifyPersistedStateHydrated(fullKey);
      } catch (e) {
        console.warn(`[simStateSync] 写回 ${row.key} 失败：`, e);
      }
    }
    // 存量回填：推送只在「写入时」触发，老浏览器里早已存在、此后不再变动的
    // 数据（历史成交、旧持仓……）永远等不到一次 setState。这里把「本地有、
    // 云端没有」的键补推一次，让迁移方案上线前的数据也上云。
    if (includesTemplates && !rows.some(row => row.key === FISH_CAPTURE_TEMPLATES_KEY) && !captureTemplatePushInProgress(userId)) {
      const raw = readPersistedStateRaw(templateKey);
      if (raw) {
        try {
          const entries: unknown = JSON.parse(raw);
          if (validCatalog(entries) && entries.length) queueSimStatePush(userId, FISH_CAPTURE_TEMPLATES_KEY, entries);
        } catch { /* An unreadable local catalog must not block the other account keys. */ }
      }
    }
    // The catalog above can exist solely in IndexedDB, outside localStorage enumeration.
    if (!keys) backfillLocalOnlyKeys(userId, new Set([...rows.map(row => row.key), FISH_CAPTURE_TEMPLATES_KEY]));
    else for (const key of keys) {
      if ((key !== 'fish_signals_v1' && key !== 'fish_deleted_v1') || rows.some(row => row.key === key)
        || !unsyncedGeneration.has(genKey(userId,key)) || pending.has(key)) continue;
      const raw = readPersistedStateRaw(storageKeyFor(key,userId));
      if (raw !== null) queueSimStatePush(userId,key,JSON.parse(raw),raw);
    }
    return { status: rows.length === 0 ? 'empty' : 'hydrated', applied };
  } catch (e) {
    console.warn('[simStateSync] 水化异常：', e);
    return { status: 'error', applied: 0 };
  }
}

type ImmediatePushOptions = { waitForRetry?: boolean; preference?: boolean };

function captureTemplatePushInProgress(owner: string) {
  const id = genKey(owner, FISH_CAPTURE_TEMPLATES_KEY);
  return unsyncedGeneration.has(id) && !failedWrites.has(id);
}

/** Explicit Save waits for the server acknowledgement; failed values remain queued for retry. */
export async function pushSimStateImmediately(userId: string, key: string, value: unknown, options: ImmediatePushOptions = {}): Promise<boolean> {
  queueSimStatePush(userId, key, value);
  const entry = pending.get(key);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pending.delete(key);
  await pushNow(userId, key, entry.value, entry.gen, true, options);
  const gk = genKey(userId, key);
  return generation.get(gk) === entry.gen && !unsyncedGeneration.has(gk);
}

function backfillLocalOnlyKeys(userId: string, remoteKeys: Set<string>): void {
  try {
    const prefix = `sim_${userId}_`;
    const candidates: Array<[string, string]> = []; // [逻辑键, 实际存储键]
    for (let i = 0; i < localStorage.length; i += 1) {
      const fullKey = localStorage.key(i);
      if (!fullKey) continue;
      const logical = logicalKeyOf(fullKey, userId);
      if (logical) candidates.push([logical, fullKey]);
    }
    for (const logical of Object.keys(ALT_KEY_STORAGE)) {
      candidates.push([logical, storageKeyFor(logical, userId)]);
    }
    for (const [logical, storageKeyName] of candidates) {
      if (remoteKeys.has(logical) || EXCLUDED_KEYS.has(logical)) continue;
      const raw = readPersistedStateRaw(storageKeyName);
      if (raw == null) continue;
      try {
        queueSimStatePush(userId, logical, JSON.parse(raw));
      } catch {
        /* 非 JSON 的旧值跳过 */
      }
    }
    void prefix;
  } catch (e) {
    console.warn('[simStateSync] 存量回填异常：', e);
  }
}

/** 测试用：重置模块级状态。 */
export function __resetSimStateSyncForTests(): void {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
  generation.clear();
  unsyncedGeneration.clear();
  failedWrites.clear();
  acknowledged.clear();
  __resetAccountSyncTransportForTests();
  clearPersistedStateMemoryForTests();
  tableMissing = false;
  flushHooksInstalled = false;
  activeUserId = null;
}
