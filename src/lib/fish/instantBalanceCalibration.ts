import { reportFlatCause, type ReportFlatCause } from './instantReportFlat';
import type { UsdtFollowStatus } from './usdtFollow';
import { readFishPreferences, updateFishPreference, writeFishPreference } from './fishPreferencesDb';
import { sizeInstantEntry, type InstantPositionSettings, type MarginMirror } from './instantPositionSettings';
import { isUsdtMirrorAction, usdtCampaignAmounts, usdtLiveCampaignId, type UsdtLiveCampaign } from './usdtLiveCampaign';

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

// actionByOrder comes from withUsdtOrderActions after matching an execution order AND trade id.
// Keep the first allocated SELL, never the plan, placed quantity, signal time or later partial fills.
export function firstLiveMarginMirror(row: UsdtLiveCampaign): MarginMirror | undefined {
  if (row.asset !== 'USDT' || row.direction !== 'long' || row.fills[0]?.action !== 'open' ||
      row.fills[0].at !== row.openedAt || !row.actionByOrder) return;
  let held = 0n, prior = row.openedAt;
  const seen = new Set<string>();
  for (const f of row.fills) {
    const q = campaignUnits(f.positionQuantity);
    const sell = f.action === 'reduce';
    if (!f.id || !f.orderId || seen.has(f.id) || !Number.isSafeInteger(f.at) || f.at < prior ||
        !['open','add','reduce'].includes(f.action) || f.side !== (sell ? 'SELL' : 'BUY') ||
        !(Number(f.price)>0) || !Number.isFinite(Number(f.price)) || q<=0n || q>campaignUnits(f.quantity) ||
        (row.closedAt != null && f.at>row.closedAt)) return;
    prior = f.at;
    seen.add(f.id);
    held += sell ? -q : q;
    if (held<0n) return;
    if (sell && isUsdtMirrorAction(row.actionByOrder[f.orderId]))
      return {at:f.at, campaignId:usdtLiveCampaignId(row), orderId:f.orderId, fillId:f.id};
    if (!held) return;
  }
}

type ReportExit = { flat:ReportFlatCause } | { followId:string; signalAt:number };
type MarginOutcome = {net?:number; mirror?:MarginMirror; reportExit?:ReportExit};

function liveReportExit(row:UsdtLiveCampaign, mirror?: MarginMirror): ReportExit | undefined {
  const final = row.fills.at(-1);
  // One opening order can have multiple exchange fills. Only a different buy order adds.
  if (!mirror || !final || final.action !== 'reduce' || final.orderId === mirror.orderId ||
      row.venueExitByOrder?.[final.orderId] || !row.fills.some(f=>f.orderId===mirror.orderId && f.id===mirror.fillId && f.at===mirror.at) ||
      row.fills.some(f=>f.action !== 'reduce' && f.orderId !== row.fills[0].orderId)) return;
  const action = row.actionByOrder?.[final.orderId];
  if (action?.startsWith('managed-')) {
    const cp=row.management?.checkpoint;
    if (cp?.status !== 'closed' || cp.endTime == null || cp.endTime < row.openedAt || cp.endTime > final.at) return;
    const flat = reportFlatCause({mirror:true,adds:0,cause:cp.exitSnapshot?.cause?.id,reason:cp.reason});
    if (flat) return {flat};
  }
  const signalAt = row.signalAtByOrder?.[final.orderId];
  if (action==='close' && row.followId && signalAt != null && Number.isSafeInteger(signalAt) &&
      signalAt >= row.openedAt && signalAt <= final.at) return {followId:row.followId,signalAt};
}

type MarginStatus = Pick<UsdtFollowStatus,'id'> & {state:string} &
  Partial<Pick<UsdtFollowStatus,'symbol'|'market'|'executions'>>;

// Execution reports can precede the campaign archive poll. Only filled SELL executions qualify.
function statusMirror(row:MarginStatus) {
  const symbol = row.market ?? row.symbol?.replace(/\//g,'');
  if (!symbol?.endsWith('USDT') || !row.id || (row.state !== 'tracking' && row.state !== 'closed')) return;
  const fills = (row.executions ?? []).flatMap(order =>
    order.side === 'SELL' && isUsdtMirrorAction(order.actionId) && order.orderId
      ? order.fills.filter(f => f.id && Number.isSafeInteger(f.at) && f.at>0 &&
          Number.isFinite(f.quantity) && f.quantity>0 && Number.isFinite(f.price) && f.price>0)
        .map(f => ({at:f.at,campaignId:row.id,orderId:order.orderId,fillId:f.id})) : []);
  const mirror = fills.sort((a,b)=>a.at-b.at)[0];
  if (mirror) return {id:row.id,symbol,at:mirror.at,mirror};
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
  type Outcome = { id: string; at: number; symbol: string; net: number | null; reportExit?: ReportExit };
  const outcomes = new Map<string, Outcome>();
  const outcomeKey = 'idb:instant-margin-outcome-v1/' + encodeURIComponent(owner) + '/' + encodeURIComponent(binding);
  type MirrorFact = {id:string; symbol:string; at:number; mirror:MarginMirror};
  const mirrors = new Map<string, MirrorFact>();
  const reported = new Map<string,MirrorFact>();
  const mirrorKey = 'idb:instant-margin-mirror-v2/' + encodeURIComponent(owner) + '/' + encodeURIComponent(binding);
  let mirrorFailed = false;
  const compare = (a: Omit<Outcome,'net'>, b: Omit<Outcome,'net'>) => b.at - a.at || b.symbol.localeCompare(a.symbol) || b.id.localeCompare(a.id);
  // Preserve stable sort order, including equal report and ledger timestamps.
  function latest<T extends Outcome | MirrorFact>(before: number, ...sources: Map<string, T>[]) {
    let best: T | undefined;
    for (const source of sources) for (const row of source.values())
      if (row.at < before && (!best || compare(row, best) < 0)) best = row;
    return best;
  }
  let receivedCampaigns = false, restoring = false, restoreFailed = false;
  // A resumed trade stream may contain only the last two minutes. Never seed from a different binding.
  if (typeof globalThis.indexedDB?.open === 'function') {
    restoring = true;
    void readFishPreferences<Outcome[] | MirrorFact[]>([outcomeKey,mirrorKey]).then(([saved,priorMirrors]) => {
      for (const row of (priorMirrors as MirrorFact[] | undefined) ?? []) {
        if (!row.mirror || row.at !== row.mirror.at || !Number.isSafeInteger(row.at) || row.id !== row.mirror.campaignId ||
            !row.mirror.fillId || !row.mirror.orderId || typeof row.symbol !== 'string') { mirrorFailed=true; continue; }
        if (row.at < (mirrors.get(row.id)?.at ?? Infinity)) mirrors.set(row.id,row);
      }
      for (const row of (saved as Outcome[] | undefined) ?? []) {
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
            ...(availableUsdt === 0 ? { issue: '实盘可用金额为 0，仅暂停实盘新开仓' } : {}) });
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
    previousNet(before: number) { return session.previousOutcome(before,false).net; },
    previousOutcome(before: number, includeMirrors: boolean | 'settled', includeReport = false): MarginOutcome {
      if (includeMirrors && mirrorFailed) throw Error('镜像成交记录读取失败，请重新连接核实');
      if (restoreFailed) throw Error('上一笔实盘结算读取失败，请重新连接后核实');
      if (restoring || !receivedCampaigns || awaitingSettlement.size)
        throw Error('正在核对币安已平仓战役，暂不能确定保证金比例');
      const last = latest(before, outcomes);
      const recent = includeMirrors === true ? latest(before, mirrors, reported) : undefined;
      if (recent && (!last || compare(recent,last)<0)) return {mirror:recent.mirror};
      if (!last) return {};
      const mirror = includeMirrors ? mirrors.get(last.id)?.mirror : undefined;
      if (mirror && mirror.at <= last.at) {
        if (includeMirrors === true) return {mirror,net:last.net ?? undefined};
        if (last.net != null && Number.isFinite(last.net)) return {mirror,net:last.net};
      }
      if (last.net === null || !Number.isFinite(last.net)) throw Error('上一笔币安净盈亏无法核验，暂不能确定保证金比例');
      return {net:last.net, ...(includeReport && last.reportExit ? {reportExit:last.reportExit} : {})};
    },
    statuses(rows: readonly MarginStatus[]) {
      let changed = false;
      for (const row of rows) {
        const fact = statusMirror(row);
        if (fact && fact.at < (reported.get(row.id)?.at ?? Infinity)) reported.set(row.id,fact);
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
      const newMirrors: MirrorFact[] = [];
      let changed = false;
      for (const row of rows) {
        // Link the faster report to the durable campaign id only on the same allocated trade.
        const report = reported.get(row.followId ?? (row.fills.length ? usdtLiveCampaignId(row) : ''));
        const confirmed = report && report.symbol === row.symbol && row.fills.some(f =>
          f.id === report.mirror.fillId && f.orderId === report.mirror.orderId && f.at === report.at);
        const mirror = firstLiveMarginMirror(confirmed
          ? {...row,actionByOrder:{...row.actionByOrder,[report.mirror.orderId!]:'mirror'}} : row);
        if (mirror && mirror.at < (mirrors.get(mirror.campaignId)?.at ?? Infinity)) {
          const fact = {id:mirror.campaignId,symbol:row.symbol,at:mirror.at,mirror};
          mirrors.set(fact.id,fact);
          newMirrors.push(fact);
        }
        if (!Number.isSafeInteger(row.closedAt) || row.closedAt! < row.openedAt || row.quantity !== '0' || row.fills[0]?.action !== 'open') continue;
        const identity = usdtLiveCampaignId(row) + ':' + row.closedAt;
        const follow = 'follow:' + (row.followId ?? usdtLiveCampaignId(row));
        awaitingSettlement.delete(follow);
        if (row.asset === 'USDT') {
          const id = usdtLiveCampaignId(row);
          const reportExit = liveReportExit(row,mirror ?? mirrors.get(id)?.mirror);
          const result = { id, at: row.closedAt!, symbol: row.symbol, net: closedNet(row), ...(reportExit ? {reportExit} : {}) };
          const prev = outcomes.get(id);
          if (!prev || prev.at !== result.at || prev.net !== result.net || JSON.stringify(prev.reportExit)!==JSON.stringify(result.reportExit)) {
            outcomes.set(id, result);
            updates.push(result);
          }
        }
        const known = closed.has(identity) || closed.has(follow);
        closed.add(identity); closed.add(follow);
        if (!known) changed = true;
      }
      if (changed) void refresh();
      if (newMirrors.length && typeof globalThis.indexedDB?.open === 'function') {
        void updateFishPreference<MirrorFact[]>(mirrorKey, previous => {
          const combined = new Map((previous ?? []).map(row => [row.id,row]));
          for (const row of newMirrors) if (row.at < (combined.get(row.id)?.at ?? Infinity)) combined.set(row.id,row);
          return [...combined.values()].sort(compare).slice(0,64);
        }).catch(() => { mirrorFailed = true; });
      }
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

// Pin a live-only refusal before an asynchronous queue or a paper recovery can outlive the balance state.
export function liveCaptureBalanceIssue(owner: string) {
  const state = sessions.get(owner)?.state;
  if (!state || state.ready) return undefined;
  return state.issue || '实盘金额尚未校准，本次不跟随';
}

export function freezeAdmissionBudget(owner: string, settings: InstantPositionSettings, capturedIssue?: string) {
  if (settings.balanceObservedAt || settings.liveBalanceIssue) return settings;
  const issue = capturedIssue || liveCaptureBalanceIssue(owner);
  if (!issue) return freezeCalibratedLivePositionBudget(owner,settings);
  sizeInstantEntry(settings);
  return {...settings, liveBalanceIssue:issue};
}

/** Resolve from the same connection that supplied the calibrated budget, before any seat or order. */
export function previousLiveMarginNet(owner: string, before: number) {
  const session = sessions.get(owner);
  if (!session) throw Error('实盘连接已变更，请重新核对余额和已平仓战役');
  return session.previousNet(before);
}

export function previousLiveMarginOutcome(owner:string, before:number, includeMirrors:boolean | 'settled', includeReport=false) {
  const session = sessions.get(owner);
  if (!session) throw Error('实盘连接已变更，请重新核对余额和已平仓战役');
  return session.previousOutcome(before,includeMirrors,includeReport);
}
