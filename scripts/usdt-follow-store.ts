import type { FrozenAdditionFloor, calculateAdditionFloor } from './usdt-addition-floor.ts';
import { validSeatLimit } from '../src/lib/fish/liveSeatLimit.ts';
import { DatabaseSync } from 'node:sqlite';
import type { UsdtFollowCampaign, UsdtFollowStatus } from '../src/lib/fish/usdtFollow.ts';
import type { BinanceManualPosition } from '../src/lib/fish/binanceManualMonitor.ts';

export interface UsdtFill {
  id: string;
  quantity: number;
  price: number;
  at: number;
  commission: number;
  commissionAsset: string;
  realized: number;
}
export interface UsdtOrder {
  eventMirror?:ReturnType<typeof import('./usdt-fee-mirror.ts').sizeEventMirror>;
  lossExitBasis?:'free-static'|'unverified';
  historicalActionId?: string;
  id: string;
  side: 'BUY' | 'SELL';
  quantity: string;
  limitPrice?: string;
  entryExecution?:'live-first-ioc-v1';
  /** When this order was first submitted, or first found unsettled in an older ledger. */
  sentAt?: number;
  heldBefore?: string;
  fixedExit?: number;
  preBuyProtection?: {clientAlgoId:string;algoId?:string;quantity:string;price:string;verifiedAt:number};
  floorInputs?: FrozenAdditionFloor;
  fillFloor?: ReturnType<typeof calculateAdditionFloor>;
  floorProtection?: {at:number;algoId:string;clientAlgoId:string;trigger:number;quantity:string};
  role?: 'add' | 'mirror' | 'pre-buy-stop';
  appliedAdditionUnits?: number;
  terminal: boolean;
  exchangeId?: string;
  fills?: UsdtFill[];
}
export interface UsdtEntryGuard {
  id: string;
  exchangeId?: string;
  type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
  price: string;
  quantity?: string;
  workingType?: 'CONTRACT_PRICE' | 'MARK_PRICE';
  increase?: true;
  verifiedAt?: number;
  child?: {id:string;exchangeId:string;quantity:string};
  state: 'planned' | 'sent' | 'active' | 'retired';
}
export interface UsdtCampaignLedger {
  lossStopSources?:Record<string,{algoId:string;flat:boolean}>;
  seatReleasedAt?: number;
  entryGuards?: Record<string, UsdtEntryGuard[]>;
  campaign: UsdtFollowCampaign;
  missingOpeningPlan?: boolean;
  /** Most recent confirmed pre-mirror checkpoint, for a late native fill arriving after a page update. */
  beforeMirror?: NonNullable<BinanceManualPosition['checkpoint']>;
  waitingForEntryStop?: true;
  nativeStop?: { id: string; temporaryMark?:true; protectedQuantity?:string; venueCampaignId?:string; pct?: number; fixedEntry?: number;
    /** entry-pct-fallback-v1：开仓时箱体线未确认，先按百分比止损开出。 */
    entryFallback?: typeof import('../src/lib/fish/usdtEntryStopFallback.ts').ENTRY_PCT_FALLBACK; price?: number; exitAt?: number;
    phase?: 'entry' | 'mirror' | 'addition'; workingType?: 'MARK_PRICE' | 'CONTRACT_PRICE';
    /** native-stop-tightest-v2: the stop only ratchets up; source names the winning reference. */
    tightest?: import('../src/lib/fish/usdtNativeStop.ts').NativeStopVersion; source?: import('../src/lib/fish/usdtNativeStop.ts').NativeStopSource;
    /** native-stop-template-lines-v3: raise-only holds only within this stage (mirror state × addition count). */
    stage?: string;
    projection?: typeof import('./usdt-frozen-phase-stop.ts').FROZEN_PHASE_STOP;
    projectionBasis?: number;
    confirmed?: {id:string; phase:'entry'|'mirror'|'addition'; price:number; at:number; revision?:string};
    replacement?: { previous: string[]; bridge?: string; closedCampaignIds?:string[] } };
  managed?: BinanceManualPosition;
  /** paper-live-consistency-v1：网页最近一次送来的模拟盘动作摘要（托管跟单仓位也记录）。 */
  paperFollow?: import('../src/lib/fish/paperLiveConsistency.ts').PaperFollowSnapshot;
  /** paper-exit-follow-v1：模拟盘已退出时，实盘立即平仓的记录。 */
  paperExitRemedy?: { at: number; paperExitAt: number; reason: string; actionId: string };
  entryExecution?:'live-first-ioc-v1';
  limitBreach?:boolean;
  openingBasis?:number;
  manualOpening?:{anchor:import('../src/lib/fish/binanceManualMonitor.ts').BinanceManualAnchor;quantity:number;entry:number;orders:Record<string,UsdtOrder>};
  seatWait?:{since:number;nextAt:number};
  orders: Record<string, UsdtOrder>;
  skipped: string[];
  status: UsdtFollowStatus;
  /** executor-exit-takeover-v1: actions the executor queued itself while the page was away. */
  takeover?: { ids: string[] };
}

type SwitchedFollowLedger = Omit<UsdtCampaignLedger, 'managed'> & {
  switchedMonitor: NonNullable<UsdtCampaignLedger['managed']>;
  switchedStatus: UsdtFollowStatus;
};

// Only logical rows are portable. In particular, never copy a live SQLite/WAL file.
export const USDT_LEDGER_TABLES = ['settings', 'campaigns', 'managed_campaigns', 'position_controls', 'desk_orders'] as const;
export interface UsdtLedgerSnapshot {
  version: 1;
  instantCooldown?:string;
  liveSeatLimit?:import('../src/lib/fish/liveSeatLimit').LiveSeatConfig;
  account: string;
  owner: string;
  tables: Record<typeof USDT_LEDGER_TABLES[number], Record<string, string | number>[]>;
}

function decodeLedger(payload: unknown): UsdtCampaignLedger {
  const row = JSON.parse(String(payload)) as UsdtCampaignLedger | SwitchedFollowLedger;
  if (!('switchedMonitor' in row)) return row;
  const { switchedMonitor, switchedStatus, ...rest } = row;
  return { ...rest, managed: switchedMonitor, status: switchedStatus };
}

export function openUsdtFollowStore(file: string, account: string, owner: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=4000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    db.exec('CREATE TABLE IF NOT EXISTS connection (id INTEGER PRIMARY KEY CHECK(id=1), account TEXT NOT NULL, owner TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS managed_campaigns (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS position_controls (id TEXT PRIMARY KEY, payload TEXT NOT NULL, pending INTEGER NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS desk_orders (id TEXT PRIMARY KEY, payload TEXT NOT NULL, pending INTEGER NOT NULL)');
    // Machine identity, receive nonces and surrender tombstones are deliberately NOT portable.
    db.exec('CREATE TABLE IF NOT EXISTS handoff_local (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.prepare('INSERT OR IGNORE INTO connection VALUES (1, ?, ?)').run(account, owner);
    const connection = db.prepare('SELECT account, owner FROM connection WHERE id=1').get();
    if (connection?.account !== account || connection.owner !== owner) throw Error('本机实盘账本绑定了另一个账户');
  } catch (error) {
    db.close();
    throw error;
  }
  const read = db.prepare('SELECT payload FROM campaigns ORDER BY rowid');
  const readManaged = db.prepare('SELECT payload FROM managed_campaigns ORDER BY rowid');
  const save = db.prepare('INSERT INTO campaigns VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload');
  const saveManaged = db.prepare('INSERT INTO managed_campaigns VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload');
  const getControl = db.prepare('SELECT payload FROM position_controls WHERE id=?');
  const listControls = db.prepare('SELECT payload FROM position_controls WHERE pending=1 ORDER BY rowid');
  const campaignControls = db.prepare("SELECT payload FROM position_controls WHERE json_extract(payload, '$.target.campaignId') = ?");
  const saveControl = db.prepare('INSERT INTO position_controls VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, pending=excluded.pending');
  const getDesk = db.prepare('SELECT payload FROM desk_orders WHERE id=?');
  const listDesk = db.prepare('SELECT payload FROM desk_orders WHERE pending=1');
  const saveDesk = db.prepare('INSERT INTO desk_orders VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, pending=excluded.pending');
  const readSetting = db.prepare('SELECT value FROM settings WHERE key=?');
  const saveSetting = db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const controlRevision = () => Number(readSetting.get('follow-control-revision')?.value ?? 0);
  const localGet = db.prepare('SELECT value FROM handoff_local WHERE key=?');
  const localSet = db.prepare('INSERT INTO handoff_local VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const transaction = <T>(run: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = run(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  let lossRevision=0,lossLedgerRevision=0;
  let onLossLedgerChange:((row?:UsdtCampaignLedger)=>void)|undefined;
  let onCooldownLedger:((row?:UsdtCampaignLedger)=>void)|undefined;
  const closingEvidence=new Map<string,{proof:string;revision:number}>();
  const snapshot = (): UsdtLedgerSnapshot => {
    const known = new Set<string>([...USDT_LEDGER_TABLES, 'connection', 'handoff_local']);
    if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().some(row => !known.has(String(row.name))))
      throw Error('账本包含当前交接版本未识别的数据表，禁止遗漏导出');
    const tables = Object.fromEntries(USDT_LEDGER_TABLES.map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()])) as UsdtLedgerSnapshot['tables'];
    if (tables.settings.some(row => !/^(paused|follow-control-revision|position-leverage:.+)$/.test(String(row.key))))
      throw Error('账本包含未识别的执行设置，需先确认用途；不会把未知配置或凭证放入交接包');
    // Keep the on-disk settings table readable/exportable by the rollback runtime.
    // Only the compatible handoff snapshot carries this extra, non-secret risk setting.
    const loss=localGet.get('loss-pause-v1');
    const cooldown=localGet.get('instant-cooldown-v1');
    const seats=localGet.get('live-seat-limit-v1');
    if(loss)tables.settings.push({key:'loss-pause-v1',value:String(loss.value)});
    return { version: 1, account, owner, tables,
      ...(cooldown ? {instantCooldown:String(cooldown.value)} : {}),
      ...(seats ? {liveSeatLimit:JSON.parse(String(seats.value))} : {}) };
  };
  return {
    watchCooldownLedger(listener:(row?:UsdtCampaignLedger)=>void){onCooldownLedger=listener;},
    watchLossLedger(listener:(row?:UsdtCampaignLedger)=>void){onLossLedgerChange=listener;},
    lossLedgerRevision:(id?:string)=>id===undefined?lossLedgerRevision:closingEvidence.get(id)?.revision??0,
    lossRevision:()=>lossRevision,
    lossState():import('../src/lib/fish/liveLossPause').LossPauseState|undefined {
      const row=localGet.get('loss-pause-v1');return row && JSON.parse(String(row.value));
    },
    saveLoss(state:import('../src/lib/fish/liveLossPause').LossPauseState){localSet.run('loss-pause-v1', JSON.stringify(state));lossRevision++;},
    local<T>(key: string): T | undefined { const row = localGet.get(key); return row && JSON.parse(String(row.value)); },
    setLocal(key: string, value: unknown) { localSet.run(key, JSON.stringify(value)); },
    snapshot: () => transaction(snapshot),
    importSnapshot(value: UsdtLedgerSnapshot, localState: unknown) {
      if (value.version !== 1 || value.account !== account || value.owner !== owner ||
        Object.keys(value.tables ?? {}).sort().join() !== [...USDT_LEDGER_TABLES].sort().join()) throw Error('交接账本的版本或账户不符');
      transaction(() => {
        for (const table of USDT_LEDGER_TABLES) {
          const columns = table === 'settings' ? ['key', 'value'] : ['id', 'payload', ...(['position_controls', 'desk_orders'].includes(table) ? ['pending'] : [])];
          const rows = value.tables[table];
          if (!Array.isArray(rows)) throw Error('交接账本数据表无效');
          db.exec('DELETE FROM ' + table);
          const insert = db.prepare('INSERT INTO ' + table + ' (' + columns.join() + ') VALUES (' + columns.map(() => '?').join() + ')');
          for (const row of rows) {
            if (!row || Object.keys(row).sort().join() !== [...columns].sort().join() ||
              columns.some(key => key === 'pending' ? row[key] !== 0 && row[key] !== 1 : typeof row[key] !== 'string')) throw Error('交接账本行格式无效');
            if(table==='settings' && row.key==='loss-pause-v1'){
              const s=JSON.parse(String(row.value));
              if(s?.version!=='live-account-loss-streak-v1' || !Number.isSafeInteger(s.threshold) || s.threshold<1 ||
                !Number.isSafeInteger(s.enabledAt) || s.enabledAt<1 || !Number.isSafeInteger(s.resetAt) || s.resetAt<0 ||
                !Number.isSafeInteger(s.revision) || s.revision<0 || typeof s.locked!=='boolean' || !Array.isArray(s.trigger) ||
                !s.events || typeof s.events!=='object')throw Error('交接连亏状态无效');
              localSet.run('loss-pause-v1',String(row.value));continue;
            }
            if ('payload' in row) JSON.parse(String(row.payload));
            insert.run(...columns.map(key => row[key]));
          }
        }
        if(value.instantCooldown!==undefined){
          const s=JSON.parse(value.instantCooldown);
          if(!Number.isSafeInteger(s?.revision) || !Array.isArray(s.periods) || !s.settled ||
            s.periods.some(p=>!p.id || !p.symbol || !Number.isSafeInteger(p.closedAt) || p.expiresAt!==p.closedAt+1800000 ||
              !Array.isArray(p.captures) || !Array.isArray(p.fills)))throw Error('冷静期交接记录无效');
          localSet.run('instant-cooldown-v1',value.instantCooldown);
        }
        if(value.liveSeatLimit!==undefined){
          const s=value.liveSeatLimit;
          if(!Number.isSafeInteger(s.revision) || s.revision<0 || !validSeatLimit(s.limit))throw Error('开仓名额交接记录无效');
          localSet.run('live-seat-limit-v1',JSON.stringify(s));
        }
        localSet.run('authority', JSON.stringify(localState));
        for (const row of [...read.all(), ...readManaged.all()].map(row => decodeLedger(row.payload))) {
          if (!row.managed && !['closed','ignored'].includes(row.status.state))
            localSet.run('imported-monitor:' + row.campaign.id, 'true');
        }
        saveSetting.run('paused', '1');
        saveSetting.run('follow-control-revision', String(controlRevision() + 1));
      });
      lossRevision++;lossLedgerRevision++;closingEvidence.clear();onLossLedgerChange?.();onCooldownLedger?.();
    },
    paused: () => db.prepare("SELECT 1 FROM settings WHERE key='paused'").get() != null,
    controlRevision,
    setPaused(paused: boolean) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (paused) saveSetting.run('paused', '1');
        else db.prepare("DELETE FROM settings WHERE key='paused'").run();
        saveSetting.run('follow-control-revision', String(controlRevision() + 1));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    releaseManualMonitoring(row: UsdtCampaignLedger) {
      transaction(() => {
        // Release local supervision of already accepted position orders. Binance keeps the orders.
        for (const saved of listControls.all()) {
          const control = JSON.parse(String(saved.payload));
          if (control.target?.campaignId !== row.campaign.id) continue;
          if (control.steps.some((step: { state?: string; retired?: boolean }) => !step.retired && (!step.state || step.state === 'sent')))
            throw Error('仓位操作回报待核对，请稍后解除监测');
          saveControl.run(control.id, saved.payload, 0);
        }
        saveManaged.run(row.campaign.id, JSON.stringify(row));
      });
    },
    readAll: () => [...read.all(), ...readManaged.all()].map(row => decodeLedger(row.payload)),
    save(row: UsdtCampaignLedger) {
      if (row.managed?.followBasis) {
        // Retain the campaign ID in the same table. An older executor sees an inactive row and cannot replay it.
        const { managed, status, ...rest } = row;
        const payload: SwitchedFollowLedger = { ...rest, status: { ...status, state: 'ignored' }, switchedMonitor: managed, switchedStatus: status };
        save.run(row.campaign.id, JSON.stringify(payload));
      } else (row.managed ? saveManaged : save).run(row.campaign.id, JSON.stringify(row));
      if(row.campaign.liveEntry && row.orders.open?.fills?.length){
        onCooldownLedger?.(row);
        const sales=Object.values(row.orders).filter(o=>o.side==='SELL' && o.fills?.length);
        if(row.status.state==='closed' || row.seatReleasedAt || sales.length){
          const proof=JSON.stringify([row.status.state==='closed',row.seatReleasedAt,row.orders,row.lossStopSources,row.manualOpening?.orders]);
          if(closingEvidence.get(row.campaign.id)?.proof!==proof){
            closingEvidence.set(row.campaign.id,{proof,revision:++lossLedgerRevision});
            onLossLedgerChange?.(row);
          }
        }
      }
    },
    getPositionControl<T>(id: string): T | undefined {
      const row = getControl.get(id);
      return row && JSON.parse(String(row.payload));
    },
    pendingPositionControls<T>(): T[] { return listControls.all().map(row => JSON.parse(String(row.payload))); },
    campaignControlSteps(campaignId: string): import('./usdt-campaign-reader.ts').ControlOrderStep[] {
      return campaignControls.all(campaignId).flatMap(row => { const control=JSON.parse(String(row.payload)); return (control.steps??[]).map((step:import('./usdt-campaign-reader').ControlOrderStep)=>({...step,origin:control.origin})); });
    },
    savePositionControl(id: string, value: unknown, pending: boolean) { saveControl.run(id, JSON.stringify(value), Number(pending)); },
    getDeskOrder<T>(id: string): T | undefined {
      const row = getDesk.get(id);
      return row && JSON.parse(String(row.payload));
    },
    pendingDeskOrders<T>(): T[] { return listDesk.all().map(row => JSON.parse(String(row.payload))); },
    saveDeskOrder(id: string, value: unknown, pending: boolean) { saveDesk.run(id, JSON.stringify(value), Number(pending)); },
    positionLeverage(id: string): { leverage: number; at: number } | undefined {
      const row = readSetting.get('position-leverage:' + id);
      return row && JSON.parse(String(row.value));
    },
    savePositionLeverage(id: string, value: { leverage: number; at: number }) {
      const key = 'position-leverage:' + id;
      const old = readSetting.get(key);
      if (!old || Number(JSON.parse(String(old.value)).at) < value.at) saveSetting.run(key, JSON.stringify(value));
    },
    close: () => db.close(),
  };
}
