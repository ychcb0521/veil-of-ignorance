import {claimPaperGap} from '@/lib/fish/paperGapClock';
import {instantMonitorSize} from './instantMonitorExecution';
import { instantPositionInput } from './instantCampaign';
import { readInstantCampaignJob, readOpenInstantPositions, readPendingInstantCampaignJobs, saveInstantPosition } from './instantCampaignStore';
import type { PreEntryRecord, PreEntryRound } from './preEntryMonitor';
import { seatSymbol } from './instantSeat';
import { notifyFull,seatRequest } from './instantSeatCloud';
import { FishIdlePreempted } from './shared';

export class PaperSeatReleaseUnconfirmed extends Error {}

const executorChecks=new Set<string>();
const liveChecks = new Map<string, (symbol: string) => boolean>();
export function registerInstantHoldingCheck(owner: string, check: (symbol: string) => boolean, executorVerifies=false) {
  liveChecks.set(owner, check);if(executorVerifies)executorChecks.add(owner);else executorChecks.delete(owner);
  return () => { if (liveChecks.get(owner) === check){liveChecks.delete(owner);executorChecks.delete(owner);} };
}
export const liveSymbolOccupied=(owner:string,symbol:string)=>!executorChecks.has(owner) && !!liveChecks.get(owner)?.(symbol);
export async function paperSeatSeed(owner:string) {
  const [open,pending]=await Promise.all([readOpenInstantPositions(owner),readPendingInstantCampaignJobs(owner,true)]);
  const inputs=[...open,...pending.filter(row=>!('sell' in row.input)).map(row=>row.input)];
  // Manual trades use the regular journal. Only jobs from automatic screening enter this store.
  return inputs.map(r=>({id:r.id,symbol:seatSymbol(r.source.binanceSymbol || r.source.symbol),at:r.buyAt}));
}
// A scan may observe a position or a pending buy before the cloud seat is reserved.
// Keep the order-time seat and live checks as a second guard against races.
// Parallel candidates can share the same in-flight IndexedDB traversal. Never
// retain a resolved position snapshot or share one across account scans.
export interface CaptureHoldingRead {
  pending?: { owner: string; rows: ReturnType<typeof paperSeatSeed> };
}
export async function trendDSymbolHeld(owner: string, symbol: string, scan: CaptureHoldingRead = {}) {
  const code = seatSymbol(symbol);
  const pending = scan.pending?.owner === owner ? scan.pending : (scan.pending = {owner,rows:paperSeatSeed(owner)});
  try {
    return (await pending.rows).some(row => row.symbol === code) || !!liveChecks.get(owner)?.(code);
  } finally {
    if (scan.pending === pending) scan.pending = undefined;
  }
}

export async function reserveInstantAdmission(owner: string, record: PreEntryRecord, round: PreEntryRound, beforePaperReserve?: () => void, waitForPaperIdle?: () => Promise<void>):Promise<boolean|'paper-full'|'live-only'> {
  const input = instantPositionInput(record, round);
  if (!input) throw Error('消化吸收入场记录无法核验');
  const equityMode=!!input.monitor?.plan.paperGap?.equityThree;
  if(equityMode&&(!beforePaperReserve||!input.paperAdmission||!navigator.locks))
    throw Error('总权益模拟需要离线恢复 v3 和账户锁');
  const reserve = async ():Promise<boolean|'paper-full'|'live-only'> => {
    const source=record.sample.source, symbol=input.source.binanceSymbol || input.source.symbol;
    const held=()=>liveChecks.get(owner)?.(input.source.symbol);
    const liveHeld=!executorChecks.has(owner) && held();
    if (source.seatBooks && !source.seatBooks.includes('paper')) return liveHeld ? false : 'live-only';
    const paperBlockedByHolding=executorChecks.has(owner)?held():liveHeld;
    const seed=await paperSeatSeed(owner);
    if (source.a45 && seed.some(row=>row.id!==input.id)) {
      notifyFull(owner,source,'paper');
      return 'paper-full';
    }
    beforePaperReserve?.();
    const decision=await seatRequest(owner,input.id,symbol,source.instantCapture?.at ?? source.caughtAt ?? Date.now(),'reserve',seed,source);
    if(decision==='full') { notifyFull(owner,source,'paper');return liveHeld ? false : 'paper-full'; }
    if(decision==='occupied' || decision==='other-device') return !liveHeld && source.instantCapture && round.instantPosition?.balanceObservedAt ? 'live-only' : false;
    if(decision==='released') return false;
    if(decision!=='held') throw Error('未收到模拟盘占位确认');
    const priorJob = () => readInstantCampaignJob(owner,input.id);
    const priorEligible = (job: Awaited<ReturnType<typeof priorJob>>) =>
      job?.input.recordId === input.recordId && job.input.paperAdmission?.state === 'eligible';
    const release = async () => {
      const result = await seatRequest(owner,input.id,symbol,input.buyAt,'release');
      if (result !== 'released') throw Error('未确认模拟名额已释放');
    };
    if (beforePaperReserve) {
      // A held response may acknowledge a prior task on this device. Keep its claim.
      const prior = await priorJob();
      if (prior) {
        if(equityMode&&input.paperAdmission&&prior.input.paperAdmission?.equityOrder)
          input.paperAdmission.equityOrder=prior.input.paperAdmission.equityOrder;
        return priorEligible(prior);
      }
      let failedInsideWrite: {cause:unknown} | undefined;
      const checkAtWrite = () => {
        try { beforePaperReserve(); }
        catch (cause) { failedInsideWrite = {cause}; throw cause; }
      };
      for (;;) {
        failedInsideWrite = undefined;
        let guardRejected = false;
        let creating = false;
        let rollback:(()=>Promise<void>)|undefined;
        try {
          if (waitForPaperIdle) await waitForPaperIdle();
          beforePaperReserve();
          if (paperBlockedByHolding && !source.seatBooks?.includes('paper') && !seed.some(r=>r.id===input.id)) {
            guardRejected = true;
          } else {
            if(equityMode){
              const stops=input.monitor!.plan.holdingVetoes?.filter(v=>v.kind==='static-drawdown'&&v.enabled);
              if(stops?.length!==2||stops.some(v=>v.threshold!==4.5))throw Error('总权益 3% 版本须启用双 4.5% 保护');
              const {equityAtAdmission}=await import('./paperEquityLedger');
              const order=await equityAtAdmission(owner,input.monitor!.templateId,input.buyAt,!!input.monitor!.plan.paperGap?.return373B);
              beforePaperReserve();
              input.paperAdmission!.equityOrder=order;
              input.instantPosition=order;
              if(input.metadata)input.metadata={...input.metadata,position:order};
            }
            instantMonitorSize(input.monitor,input.instantPosition);
            const g=input.monitor?.plan?.paperGap;
            if(g?.windows.some(w=>w.enabled)){
              if(input.paperAdmission?.trade?.at!==input.buyAt)throw Error('模拟开仓间隔需要实际成交时间');
              beforePaperReserve();
              const decision=await claimPaperGap(owner,g,input.id,input.buyAt);
              if(typeof decision==='string'&&decision)throw Error(decision);
              if(typeof decision==='function')rollback=decision;
            }
            creating = true;
            const saved = await saveInstantPosition(owner,input,undefined,checkAtWrite);
            return saved.input.recordId === input.recordId;
          }
        } catch (cause) {
          // A storage failure is ambiguous unless the transaction explicitly declined creation.
          if (creating && !failedInsideWrite) {
            if(rollback && !(await priorJob()))await rollback();
            throw cause;
          }
          if(rollback)await rollback();
          if (cause instanceof FishIdlePreempted && waitForPaperIdle) continue;
          const existing = await priorJob();
          if (existing) return priorEligible(existing);
          if (!seed.some(row=>row.id===input.id)) {
            try { await release(); }
            catch (releaseError) {
              throw new PaperSeatReleaseUnconfirmed('模拟首仓未创建，名额释放未确认：'+
                (releaseError instanceof Error ? releaseError.message : String(releaseError)));
            }
          }
          throw cause;
        }
        if (guardRejected) {
          const existing = await priorJob();
          if (existing) return priorEligible(existing);
          await release();
          return executorChecks.has(owner) && source.instantCapture && round.instantPosition?.balanceObservedAt ? 'live-only' : false;
        }
      }
    }
    if(paperBlockedByHolding && !source.seatBooks?.includes('paper') && !seed.some(r=>r.id===input.id)) {
      await seatRequest(owner,input.id,symbol,input.buyAt,'release');return executorChecks.has(owner) && source.instantCapture && round.instantPosition?.balanceObservedAt ? 'live-only' : false;
    }
    // Local storage timeouts are ambiguous. Keep the cloud claim so the same device can resume.
    try { instantMonitorSize(input.monitor,input.instantPosition); }
    catch {
      // This immutable budget cannot submit an opening order. No local order has been queued.
      await seatRequest(owner,input.id,symbol,input.buyAt,'release');
      throw Error('冻结仓位设置无法生成首仓；已确认零成交并释放名额');
    }
    await saveInstantPosition(owner, input);
    return true;
  };
  return navigator.locks ? navigator.locks.request('veil-instant-admission:' + owner, reserve) : reserve();
}
