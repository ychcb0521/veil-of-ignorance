import { fishBase, type FishExchange } from './exchanges';
import type { Candidate } from './captureAdmission';
import type { FishReconstructionLoader } from './reconstruction';
import { isA45Version, type CaptureFlowSettings } from './captureFlowSettings';
import { FLOW_BARS, FLOW_STEP, captureFlowReadings, flowPlan } from './turingFlow';
import { FishError } from './shared';

// Only observations actually received before this decision count. The clock
// for the horizon is signal close, not the later end of the scan. A rejection
// is still a raw candidate. Never count the same asset twice across venues.
export class CandidateHistory {
  private readonly branches=new Map<string,CandidateHistory>();
  branch(key:string):CandidateHistory {
    let history=this.branches.get(key);
    if(!history){
      history=new CandidateHistory(this.storageKey && this.storageKey+':route:'+key);
      this.branches.set(key,history);
    }
    return history;
  }
  private readonly events = new Map<string, Set<number>>();
  private high = 0;
  constructor(private readonly storageKey?:string) {
    if (!storageKey) return;
    try {
      const saved:unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
      if (Array.isArray(saved)) for (const item of saved) {
        if (!Array.isArray(item) || typeof item[0]!=='string' || !Array.isArray(item[1])) continue;
        const times = new Set<number>(item[1].filter(Number.isSafeInteger));
        this.events.set(item[0],times);
      }
    } catch { /* use only observed events when session storage is unavailable */ }
  }

  observe(source:Candidate, at:number, minutes:number, anchor:number, lookbackHours:number) {
    if (source.market==='us_stock') return 0;
    const coin = fishBase(source.base);
    const from = at-minutes*60_000;
    const floor = anchor-lookbackHours*3_600_000-minutes*60_000;
    const prune = floor>this.high;
    if (prune) this.high=floor;
    let count=0;
    for (const [base,times] of this.events) {
      let seen=false;
      for (const time of times) {
        if (prune && time<floor && time<from) times.delete(time);
        if (time>=from && time<at) seen=true;
      }
      if (!times.size) this.events.delete(base);
      if (seen && base!==coin) ++count;
    }
    const times=this.events.get(coin) ?? new Set<number>();
    if (!times.has(at)) {
      times.add(at);
      this.events.set(coin,times);
      if (this.storageKey) {
        try {
          sessionStorage.setItem(this.storageKey, JSON.stringify([...this.events].map(([id,t])=>[id,[...t]])));
        } catch { /* in-memory observations remain available */ }
      }
    }
    return count;
  }
}

export async function checkCaptureFlow(flow:CaptureFlowSettings, source:Candidate, at:number, otherCoins:number,
  load:FishReconstructionLoader, signal:AbortSignal) {
  if (!isA45Version(flow.version) && flow.crowd && otherCoins>=flow.coins)
    return `市场拥挤度 · 前 ${flow.minutes} 分钟其他候选 ${otherCoins} 币 ≥ ${flow.coins}`;
  if (!flow.cba && !flow.ctba) return;
  const cut=Math.floor(at/FLOW_STEP)*FLOW_STEP;
  if (cut<FLOW_BARS*FLOW_STEP) return;
  const row={...source,exchange:source.exchange as FishExchange,market:source.market==='us_stock'?'us_stock' as const:undefined,id:'flow:'+source.symbol+'@'+at,timeMs:at,timeLabel:'',fallbackZone:''};
  try {
    const bars=await load(row,cut-FLOW_BARS*FLOW_STEP,cut,flowPlan(),signal);
    if (signal.aborted) throw new DOMException('捕捞已取消','AbortError');
    const r=captureFlowReadings(bars,cut,flow.cba ? flow.mode : undefined,flow.ctba);
    if (isA45Version(flow.version) && r?.short?.weak) return 'CBA 短周期衰减 · 6 根偏弱';
    if (r?.reject) return flow.mode==='protect' ? 'CBA 多周期衰减 · 12 根及短窗或长窗偏弱' : 'CBA 短周期衰减 · 6 根偏弱';
    if (r?.trend?.weak) return 'CTBA 偏弱 · 5 分钟原值 ≤ avg₂';
  } catch (error) {
    // Missing historical inputs retain the original decision. A cancelled,
    // banned or rate-limited request must never be turned into approval.
    if (signal.aborted || !(error instanceof FishError) || error.detail?.status===429 ||
        !['history','gap','readings','skipped'].includes(error.kind)) throw error;
  }
}
