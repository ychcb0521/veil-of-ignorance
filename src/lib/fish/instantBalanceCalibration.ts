import { readFishPreferences, updateFishPreference, writeFishPreference } from './fishPreferencesDb';
import { sizeInstantEntry, type InstantPositionSettings } from './instantPositionSettings';
import { usdtCampaignAmounts, usdtLiveCampaignId, type UsdtLiveCampaign } from './usdtLiveCampaign';

export const INSTANT_SETTLED_BALANCE = 'instant-settled-balance-v1' as const;
export interface InstantBalanceCalibrationState {
  ready: boolean;
  refreshing: boolean;
  availableUsdt?: number;
  balanceObservedAt?: number;
  issue?: string;
}
function campaignUnits(raw: string) {
  if (!/^\d{1,30}(?:\.\d{1,18})?$/.test(raw)) return 0n;
  const [whole, part = ''] = raw.split('.');
  return BigInt(whole + part.padEnd(18, '0'));
}

/** Use the campaign reader's per-fill allocation (including reversals), not the raw order size. */
function closedNet(row: UsdtLiveCampaign) {
  if (row.fills[0]?.action !== 'open' || row.openedAt !== row.fills[0].at || row.closedAt !== row.fills.at(-1)?.at ||
      row.quantity !== '0' || !['long', 'short'].includes(row.direction)) return null;
  let held = 0n, prior = row.openedAt;
  const seen = new Set<string>();
  for (const [index, fill] of row.fills.entries()) {
    const amount = campaignUnits(fill.positionQuantity);
    const reduction = fill.action === 'reduce';
    if (!Number.isSafeInteger(fill.at) || prior > fill.at || seen.has(fill.id) ||
        amount <= 0n || amount > campaignUnits(fill.quantity) || !(Number(fill.price) > 0) ||
        !['open','add','reduce'].includes(fill.action) ||
        fill.side !== ((row.direction === 'long') !== reduction ? 'BUY' : 'SELL') ||
        !Number.isFinite(fill.commission) || !Number.isFinite(fill.realized)) return null;
    seen.add(fill.id);
    prior = fill.at;
    held += reduction ? -amount : amount;
    if (held < 0n || (held === 0n && index !== row.fills.length - 1)) return null;
  }
  const net = usdtCampaignAmounts(row).net;
  return held === 0n && net != null && Number.isFinite(net) ? net : null;
}

const sessions = new Map<string, ReturnType<typeof createInstantBalanceCalibration>>();

/** A connection owns its balance cache; calibration never runs in the admission path. */
export function createInstantBalanceCalibration(owner: string, binding: string,
  read: (signal: AbortSignal) => Promise<string>, publish: (state: InstantBalanceCalibrationState) => void,
  persist = writeFishPreference) {
  const lifetime = new AbortController(), closed = new Set<string>();
  const key = `idb:instant-settled-balance-v1/${encodeURIComponent(owner)}/${encodeURIComponent(binding)}`;
  let state: InstantBalanceCalibrationState = { ready: false, refreshing: false };
  let revision = 0, covered = 0, busy: Promise<void> | undefined;
  let statusInitialized = false;
  // The campaign stream is incremental. Retain only compact settlement facts for this connection.
  type Outcome = { id: string; at: number; symbol: string; net: number | null };
  const outcomes = new Map<string, Outcome>();
  const outcomeKey = 'idb:instant-margin-outcome-v1/' + encodeURIComponent(owner) + '/' + encodeURIComponent(binding);
  const compare = (a: Outcome, b: Outcome) => b.at - a.at || b.symbol.localeCompare(a.symbol) || b.id.localeCompare(a.id);
  let receivedCampaigns = false, restoring = false, restoreFailed = false;
  // A resumed trade stream may contain only the last two minutes. Never seed from a different binding.
  if (typeof globalThis.indexedDB?.open === 'function') {
    restoring = true;
    void readFishPreferences<Outcome[]>([outcomeKey]).then(([saved]) => {
      for (const row of saved ?? []) {
        if (typeof row.id !== 'string' || !Number.isSafeInteger(row.at) || typeof row.symbol !== 'string') throw Error();
        if (!outcomes.has(row.id)) outcomes.set(row.id, row);
      }
    }).catch(() => { restoreFailed = true; }).finally(() => { restoring = false; });
  }
  const awaitingSettlement = new Set<string>();
  let retry: ReturnType<typeof setTimeout> | undefined;
  const emit = (next: InstantBalanceCalibrationState) => { state = next; if (!lifetime.signal.aborted) publish(state); };
  const pump = (): Promise<void> => {
    if (busy) return busy;
    if (lifetime.signal.aborted) return Promise.resolve();
    busy = (async () => {
      while (!lifetime.signal.aborted && covered < revision) {
        const request = revision;
        emit({ ...state, ready: false, refreshing: true, issue: undefined });
        try {
          const availableUsdt = Number(await read(lifetime.signal));
          if (lifetime.signal.aborted) return;
          if (!Number.isFinite(availableUsdt) || availableUsdt < 0) throw Error('币安可用金额无效');
          // A close during this request needs a subsequent read, not this in-flight response.
          if (request !== revision) continue;
          const balanceObservedAt = Date.now();
          await persist(key, { version: INSTANT_SETTLED_BALANCE, availableUsdt, balanceObservedAt });
          if (lifetime.signal.aborted) return;
          if (request !== revision) continue;
          covered = request;
          emit({ availableUsdt, balanceObservedAt, ready: availableUsdt > 0, refreshing: false,
            ...(availableUsdt === 0 ? { issue: '已校准可用金额为 0，暂不能新开仓' } : {}) });
        } catch (error) {
          if (lifetime.signal.aborted) return;
          emit({ ...state, ready: false, refreshing: false,
            issue: error instanceof Error ? error.message : '实盘金额校准失败，正在重试' });
          retry = setTimeout(() => { retry = undefined; void pump(); }, 5000);
          return;
        }
      }
    })().finally(() => {
      busy = undefined;
      if (!lifetime.signal.aborted && covered < revision && retry === undefined) void pump();
    });
    return busy;
  };
  const refresh = () => {
    clearTimeout(retry); retry = undefined;
    revision++;
    emit({ ...state, ready: false, refreshing: true, issue: undefined });
    return pump();
  };
  const session = {
    get state() { return state; },
    refresh,
    previousNet(before: number) {
      if (restoreFailed) throw Error('上一笔实盘结算读取失败，请重新连接后核实');
      if (restoring || !receivedCampaigns || awaitingSettlement.size)
        throw Error('正在核对币安已平仓战役，暂不能确定保证金比例');
      const last = [...outcomes.values()].filter(row => row.at < before)
        .sort(compare)[0];
      if (!last) return;
      if (last.net === null || !Number.isFinite(last.net)) throw Error('上一笔币安净盈亏无法核验，暂不能确定保证金比例');
      return last.net;
    },
    statuses(rows: readonly { id: string; state: string }[]) {
      let changed = false;
      for (const row of rows) {
        if (row.state !== 'closed') continue;
        const identity = 'follow:' + row.id;
        if (!closed.has(identity)) {
          if (statusInitialized) awaitingSettlement.add(identity);
          closed.add(identity); changed = true;
        }
      }
      if (changed && statusInitialized) void refresh();
      statusInitialized = true;
    },
    campaigns(rows: readonly UsdtLiveCampaign[]) {
      if (lifetime.signal.aborted) return;
      receivedCampaigns = true;
      const updates: Outcome[] = [];
      let changed = false;
      for (const row of rows) {
        if (!Number.isSafeInteger(row.closedAt) || row.closedAt! < row.openedAt || row.quantity !== '0' || row.fills[0]?.action !== 'open') continue;
        const identity = usdtLiveCampaignId(row) + ':' + row.closedAt;
        const follow = 'follow:' + (row.followId ?? usdtLiveCampaignId(row));
        awaitingSettlement.delete(follow);
        if (row.asset === 'USDT') {
          const id = usdtLiveCampaignId(row);
          const result = { id, at: row.closedAt!, symbol: row.symbol, net: closedNet(row) };
          const prev = outcomes.get(id);
          if (!prev || prev.at !== result.at || prev.net !== result.net) {
            outcomes.set(id, result);
            updates.push(result);
          }
        }
        const known = closed.has(identity) || closed.has(follow);
        closed.add(identity); closed.add(follow);
        if (!known) changed = true;
      }
      if (changed) void refresh();
      if (updates.length && typeof globalThis.indexedDB?.open === 'function') {
        // Keep a short ordered history for concurrent captures, without putting storage on the admission path.
        void updateFishPreference<Outcome[]>(outcomeKey, previous => {
          const combined = new Map((previous ?? []).map(row => [row.id, row]));
          for (const row of updates) combined.set(row.id, row);
          return [...combined.values()].sort(compare).slice(0, 64);
        }).catch(() => { restoreFailed = true; });
      }
    },
    dispose() {
      lifetime.abort(); clearTimeout(retry);
      if (sessions.get(owner) === session) sessions.delete(owner);
    },
  };
  sessions.set(owner, session);
  return session;
}

/** New admissions synchronously freeze the latest completed calibration. Existing fills stay immutable. */
export function freezeCalibratedLivePositionBudget(owner: string, settings: InstantPositionSettings): InstantPositionSettings {
  if (settings.balanceObservedAt || settings.liveBalanceIssue) return settings;
  const session = sessions.get(owner);
  if (!session) return { ...settings, liveBalanceIssue: '币安金额尚未初始化' };
  const cached = session.state;
  if (!cached.ready || !cached.balanceObservedAt) throw Error(cached.issue ?? '实盘金额正在后台校准');
  const frozen = { ...settings, availableUsdt: cached.availableUsdt!, balanceObservedAt: cached.balanceObservedAt,
    balancePolicy: INSTANT_SETTLED_BALANCE };
  sizeInstantEntry(frozen);
  return frozen;
}

/** Resolve from the same connection that supplied the calibrated budget, before any seat or order. */
export function previousLiveMarginNet(owner: string, before: number) {
  const session = sessions.get(owner);
  if (!session) throw Error('实盘连接已变更，请重新核对余额和已平仓战役');
  return session.previousNet(before);
}
