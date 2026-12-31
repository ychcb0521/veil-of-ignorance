import { TriggerCounts } from './triggerCount';
import {mergeLibraryDirectoryEdits,type LibraryDirectoryEdits} from './libraryDirectoryEdits';
import { withPreEntryTableClears, mergePreEntryTableClears, type PreEntryTableClears } from './preEntryTableClears';
/** Independent first-match scan. Values use the existing closed-candle buy-filter calculation. */
import type { TradeSignal } from '@/lib/signalLibrary';
import { formatUTC8 } from '@/lib/timeFormat';
import { evaluateFishProgram, shortFishHash } from './algorithm';
import { qualityMetricPlan, type QualityBuyFilter, type QualityFilterReading, type QualitySample, type QualityProgress, type QualityGroup } from './quality';
import type { FishReconstructionLoader } from './reconstruction';
import { fishDelay, validateFishBars } from './shared';
import { PRE_ENTRY_CONDITIONS_VERSION } from './preEntryConditions';
import { isPreEntryThreeStageVersion } from './preEntryThreeStage';
import { qualitySignalTime } from './qualityAdmissionTime';

export type PreEntryStatus = 'queued' | 'scanning' | 'paused' | 'matched' | 'unmatched' | 'warming' | 'error';
export interface PreEntryRecord {
  paperParentId?:string;
  paperAdmission?:import('./paperRecoveryPolicy').PaperAdmissionEvidence;
  /** Shadow admission for real execution only. Old clients see an unmatched paper record. */
  liveOnlyMatchedAt?: number;
  /** Private lightweight page view; restore before execution, persistence or export. */
  processRef?:import('./preEntryArchive').PreEntryProcessRef;
  exclusionProcess?:import('./preEntryExclusionProcess').EntryExclusionProcess;
  /** Clear only the working table display, retaining the complete scan history. */
  tableClearedAt?:number;
  threeStage?: import('./preEntryThreeStageScan').EntryStageEvidence;
  signalGate?: import('./preEntryThreeStageScan').EntrySignalGateEvidence;
  trackedGate?: import('./preEntryThreeStageScan').EntrySignalGateEvidence;
  missedGuard?: { count:number; event:import('./preEntryGuardEvent').EntryGuardEvent; reason:string };
  lastVeto?: { at: number; reason: string; count: number };
  retry?:{version:'retry-origin-v2';attempt:number;startedAt:number};
  zeroTradeWait?: { count: number; firstAt: number; lastAt: number };
  planId?: string;
  id: string; roundId: string; sample: QualitySample; status: PreEntryStatus;
  timeBasis?:import('./qualityAdmissionTime').QualityMonitorTimeBasis;
  startTime: number; cursor: number; endTime?: number; matchedAt?: number;
  entryTimeBasis?: 'signal' | 'tracked';
  readings: QualityFilterReading[]; detail?: string; updatedAt: number;
}
/** A failed record has been attempted; only unprocessed work keeps a round paused. */
export const preEntryRecordPending = (record: Pick<PreEntryRecord, 'status'>) =>
  record.status === 'queued' || record.status === 'scanning' || record.status === 'paused';
export const PRE_ENTRY_INTRABAR_VERSION = 'pre-entry-intrabar-v2' as const;
export const PRE_ENTRY_ZERO_TRADE_VERSION = 'pre-entry-zero-trade-v3' as const;
export interface PreEntrySettings { screeningEnabled?: false; updatedAt: number; plans: QualityGroup[]; hours: number }
export interface PreEntryRound {
  timeBasis?:import('./qualityAdmissionTime').QualityMonitorTimeBasis; skippedTimeRows?:number;
  engine?: typeof PRE_ENTRY_INTRABAR_VERSION | typeof PRE_ENTRY_ZERO_TRADE_VERSION | typeof PRE_ENTRY_CONDITIONS_VERSION | import('./preEntryThreeStage').PreEntryThreeStageVersion; plans?: QualityGroup[];
  id: string; startedAt: number; updatedAt: number; filters: QualityBuyFilter[];
  hours: number; state: 'running' | 'paused' | 'complete';
  automatic?: boolean;
  directAdmission?: true;
  instantTrading?: true;
  instantSeatVersion?: 1;
  liveCapturedAt?: number;
  liveClaimedAt?: number;
  liveConfirmedAt?: number;
  instantPosition?: import('./instantPositionSettings').InstantPositionSettings;
  liveDigest?: import('./liveDigest').LiveDigest;
  instantMonitor?: import('./instantMonitorSettings').InstantMonitorSettings;
  workspaceDraft?: true;
  workspaceSaved?: true;
}
export const DIRECT_ADMISSION_RECORD = 'instant-direct';
export const isAutomaticPreEntryRound = (round: PreEntryRound) => !!(round.automatic || round.instantTrading || round.instantMonitor);

/** A live catch can still have unopened minutes inside its frozen screening window. */
export function automaticPreEntryWindow(round: PreEntryRound, record: PreEntryRecord, now: number, availableEnd: number) {
  const deadline = Math.floor((record.startTime + round.hours * 3600000) / 60000) * 60000;
  const end = Math.floor(Math.min(now, availableEnd, deadline) / 60000) * 60000;
  return { end, waiting: end < deadline };
}
export interface PreEntryLibrary { tableClears?:PreEntryTableClears; directoryEdits?:LibraryDirectoryEdits; settings?: PreEntrySettings; settingsHistory?: (PreEntrySettings & {id:string})[]; version: 1; rounds: PreEntryRound[]; records: PreEntryRecord[] }
/** Explicit version switching retains both frozen setting sets for later reuse. */
export function archivePreEntrySettings(library:PreEntryLibrary,next:PreEntrySettings):PreEntryLibrary {
  const previous=library.settings;
  if(!previous)return {...library,settings:next};
  const id='entry-settings-'+shortFishHash(JSON.stringify([previous.plans,previous.hours]));
  return {...library,settings:next,settingsHistory:[...(library.settingsHistory??[]).filter(s=>s.id!==id),{...structuredClone(previous),id}]};
}
export const emptyPreEntryLibrary = (): PreEntryLibrary => ({ version: 1, rounds: [], records: [] });
export function mergePreEntryLibraries(a: PreEntryLibrary, b: PreEntryLibrary): PreEntryLibrary {
  const merge = <T extends { id: string; updatedAt: number }>(left: T[], right: T[]) => {
    const all = new Map(left.map(item => [item.id, item]));
    for (const item of right) if (!all.has(item.id) || item.updatedAt >= all.get(item.id)!.updatedAt) all.set(item.id, item);
    return [...all.values()];
  };
  const settings = !a.settings || (b.settings?.updatedAt ?? 0) >= a.settings.updatedAt ? b.settings : a.settings;
  const history=merge(a.settingsHistory??[],b.settingsHistory??[]);
  const directoryEdits=mergeLibraryDirectoryEdits(a.directoryEdits,b.directoryEdits);
  // A newer status-only save must not discard the separately accumulated audit trail.
  const processes=new Map<string,PreEntryRecord>();
  const coverage=(p:NonNullable<PreEntryRecord['exclusionProcess']>)=>p.entries.reduce((at,e)=>Math.max(at,e.through,e.endedAt??0),p.startedAt);
  for(const r of [...a.records,...b.records])if(r.exclusionProcess){const old=processes.get(r.id),next=r.exclusionProcess,previous=old?.exclusionProcess;if(!previous||coverage(next)>coverage(previous)||coverage(next)===coverage(previous)&&(r.processRef?.entries??next.entries.length)>=(old?.processRef?.entries??previous.entries.length))processes.set(r.id,r);}
  const admission=new Map<string,PreEntryRecord>();
  const rank=(r:PreEntryRecord)=>r.paperAdmission?.state==='eligible'?4:
    r.paperAdmission?.state!=='unverified'?3:r.paperAdmission.verification?.retryUntil?2:1;
  for(const row of [...a.records,...b.records])if(row.paperAdmission){
    const prev=admission.get(row.id);
    if(!prev || rank(row)>rank(prev) || rank(row)===rank(prev)&&row.updatedAt<prev.updatedAt)admission.set(row.id,row);
  }
  const clearMarks=new Map<string,number>();for(const r of [...a.records,...b.records])if(r.tableClearedAt)clearMarks.set(r.id,Math.max(clearMarks.get(r.id)??0,r.tableClearedAt));
  return withPreEntryTableClears({ ...(Object.keys(directoryEdits).length?{directoryEdits}:{}),version: 1, rounds: merge(a.rounds, b.rounds), records: merge(a.records, b.records).map(r=>{const receipt=admission.get(r.id);
    if(receipt && receipt!==r)r={...r,paperAdmission:receipt.paperAdmission,detail:receipt.detail,status:receipt.status,matchedAt:receipt.matchedAt,liveOnlyMatchedAt:receipt.liveOnlyMatchedAt};
    const source=processes.get(r.id),mark=clearMarks.get(r.id);if((!source||source.exclusionProcess===r.exclusionProcess&&source.processRef===r.processRef)&&(!mark||mark===r.tableClearedAt))return r;const {processRef:_ref,...plain}=r;return {...plain,...(source?{exclusionProcess:source.exclusionProcess,...(source.processRef?{processRef:source.processRef}:{})}:{}),...(mark?{tableClearedAt:mark}:{})};}), ...(settings ? {settings} : {}), ...(history.length?{settingsHistory:history}:{}) }, mergePreEntryTableClears(a.tableClears,b.tableClears));
}
export function preEntrySignal(record: PreEntryRecord): TradeSignal | null {
  const matchedAt=record.matchedAt;
  if (record.status !== 'matched' || typeof matchedAt!=='number' || !Number.isFinite(matchedAt) || matchedAt<=0) return null;
  const source = record.sample.source;
  return { id: `pre-entry:${record.id}`, symbol: source.symbol, exchange: source.exchange, market: source.market,
    underlying: source.underlying, binanceSymbol: source.binanceSymbol,
    timeMs: matchedAt, timeLabel: formatUTC8(matchedAt), fallbackZone: source.fallbackZone,
    preEntryMonitor: { recordId: record.id, roundId: record.roundId, sourceId: source.id, sourceTime: record.timeBasis || record.entryTimeBasis ? qualitySignalTime(source) : source.timeMs, matchedAt } };
}
export interface PreEntryRun {
  round: PreEntryRound; records: readonly PreEntryRecord[];
  onRecord: (record: PreEntryRecord) => void;
}
const MINUTE = 60_000;
const check = (signal: AbortSignal) => { if (signal.aborted) throw new DOMException('已取消', 'AbortError'); };

export async function collectPreEntryMonitor(
  task: PreEntryRun, load: FishReconstructionLoader, now: number, signal: AbortSignal,
  onProgress: (progress: QualityProgress) => void,
  bounds?: { start?: (symbol: string) => Promise<number | undefined>; end?: (symbol: string) => Promise<number> },
): Promise<void> {
  if (isPreEntryThreeStageVersion(task.round.engine)) {
    const { collectPreEntryThreeStage } = await import('./preEntryThreeStageScan');
    return collectPreEntryThreeStage(task, load, now, signal, onProgress, bounds);
  }
  if (task.round.engine === PRE_ENTRY_INTRABAR_VERSION || task.round.engine === PRE_ENTRY_ZERO_TRADE_VERSION || task.round.engine === PRE_ENTRY_CONDITIONS_VERSION) {
    const { collectPreEntryIntrabar } = await import('./preEntryIntrabar');
    return collectPreEntryIntrabar(task, load, now, signal, onProgress, bounds);
  }
  const filters = task.round.filters.filter(f => f.enabled);
  if (!filters.length) throw new Error('请先设置并启用买前过滤条件');
  if (!Number.isFinite(task.round.hours) || task.round.hours < 0 || task.round.hours > 8784) throw new Error('监测时长须为 0～8784 小时，0 表示扫描至当前可用行情末尾');
  const plans = filters.map(filter => ({ filter, ...qualityMetricPlan(filter.snapshot, filter.metric) }));
  let done = 0;
  for (const original of task.records) {
    check(signal);
    if (['matched', 'unmatched', 'warming'].includes(original.status)) {
      onProgress({ done: ++done, total: task.records.length, current: original.sample.source.symbol });
      continue;
    }
    let record = { ...original, status: 'scanning' as PreEntryStatus, detail: undefined as string | undefined };
    const publish = (patch: Partial<PreEntryRecord>) => {
      record = { ...record, ...patch, updatedAt: Date.now() };
      task.onRecord(record);
    };
    try {
      const source = record.sample.source;
      const availableStart = await bounds?.start?.(source.symbol);
      const availableEnd = await bounds?.end?.(source.symbol) ?? now;
      check(signal);
      const end = record.endTime ?? Math.floor(Math.min(now, availableEnd,
        task.round.hours ? record.startTime + task.round.hours * 3_600_000 : Infinity) / MINUTE) * MINUTE;
      if (!(record.startTime > 0) || !Number.isFinite(record.startTime)) throw new Error('缺少有效监测起点');
      // Initial offline warmup is expected. Internal gaps and missing dependencies remain errors.
      const readyAt = availableStart == null ? record.startTime : Math.max(record.startTime,
        ...plans.map(({ plan }) => Math.ceil(availableStart / plan.step) * plan.step + (plan.warm + 1) * plan.step));
      const counts=new TriggerCounts();
      const resumeFrom=record.cursor;
      let cursor = Math.max(Math.ceil((filters.some(f=>f.triggerCount)?readyAt:record.cursor) / MINUTE) * MINUTE, Math.ceil(readyAt / MINUTE) * MINUTE);
      publish({ endTime: end, cursor, detail: readyAt > record.startTime ? `等待指标预热，最早可判断时间：${formatUTC8(readyAt)}` : undefined });
      if (cursor > end) {
        publish({ status: readyAt > end ? 'warming' : 'unmatched', detail: readyAt > end
          ? `现有行情不足以完成预热；最早可判断时间：${formatUTC8(readyAt)}。可缩短指标历史窗口或使用更长的原始行情。`
          : '本次范围内没有可判断的已收盘 K 线' });
      } else {
        const caches = plans.map(() => ({ cut: NaN, reading: undefined as QualityFilterReading | undefined,
          from: 0, to: 0, bars: [] as Awaited<ReturnType<FishReconstructionLoader>> }));
        let yields = 0;
        for (; cursor <= end; cursor += MINUTE) {
          check(signal);
          const readings: QualityFilterReading[] = [];
          for (let i = 0; i < plans.length; i++) {
            const { filter, plan, scale } = plans[i], cache = caches[i];
            const cut = Math.floor(cursor / plan.step) * plan.step;
            if (cache.cut !== cut) {
              const from = cut - (plan.warm + 1) * plan.step;
              if (from < 0) throw new Error('公式预热所需历史不足');
              if (!cache.bars.length || from < cache.from || cut > cache.to) {
                const to = Math.min(Math.floor(end / plan.step) * plan.step, cut + 63 * plan.step);
                let fetchedTo = to;
                let bars: Awaited<ReturnType<FishReconstructionLoader>>;
                const read = async (until: number) => {
                  const result = await load({ ...source, timeMs: now }, from, until, plan, signal);
                  validateFishBars(result, until, (until - from) / plan.step, plan.step);
                  return result;
                };
                try { bars = await read(to); }
                catch (error) {
                  check(signal);
                  if (to === cut) throw error;
                  // A later gap must not hide a valid match before it. Retry only the current window.
                  fetchedTo = cut;
                  bars = await read(cut);
                }
                check(signal);
                Object.assign(cache, { from, to: fetchedTo, bars });
              }
              const window = cache.bars.slice((from - cache.from) / plan.step, (cut - cache.from) / plan.step);
              // Exact parity with static buy filtering: identical warm+1 window and unmodified formula.
              const value = evaluateFishProgram(window, plan,undefined,source).average.at(-1)! * scale;
              if (!Number.isFinite(value)) throw new Error(`${filter.label} 在 ${formatUTC8(cut)} 的读数缺失，已停止，未跳过缺口`);
              cache.cut = cut; cache.reading = { key: filter.id, value, at: cut };
            }
            readings.push(cache.reading!);
          }
          if (readings.map((reading,i)=>counts.met(filters[i],String(i),cursor,filters[i].direction==='>'?reading.value!>filters[i].threshold:reading.value!<filters[i].threshold)).every(Boolean) && cursor>=resumeFrom) {
            publish({ status: 'matched', matchedAt: cursor, cursor, readings, detail: '全部启用条件首次同时满足；此时间之前的 K 线已收盘，可作为持仓监测入场节点' });
            break;
          }
          // Persist the next unevaluated minute; resume never skips a candidate.
          record = { ...record, cursor: cursor + MINUTE, readings };
          if (++yields % 8 === 0) {
            publish({ detail: `正在判断 ${formatUTC8(cursor)}` });
            onProgress({ done, total: task.records.length, current: `${source.symbol} · ${formatUTC8(cursor)}` });
            await fishDelay(0, signal);
          }
        }
        if (record.status !== 'matched') publish({ status: 'unmatched', cursor, detail: '本次行情范围内，启用条件未同时满足' });
      }
    } catch (error) {
      if (signal.aborted) { publish({ status: 'paused', detail: '已暂停，继续时使用本轮冻结条件' }); throw error; }
      publish({ status: 'error', detail: error instanceof Error ? error.message : '行情读取失败' });
    }
    done++;
    onProgress({ done, total: task.records.length, current: record.sample.source.symbol });
    await fishDelay(0, signal);
  }
}
