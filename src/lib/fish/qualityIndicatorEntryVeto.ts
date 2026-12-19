import { TriggerCounts } from './triggerCount';
import { rejects } from './razorLimits';
import { cbaVetoReader } from './qualityFlow';
import type { TradeSignal } from '../signalLibrary';
import { intervalMs, type ResearchInterval } from '../deepRsa/marketData';
import { isFullWindowPinMetric, readBackgroundConfig } from './backgroundRegistry';
import { readQualityMetricAt } from './qualityEntry';
import { additionVetoLabel, validateAdditionVetoes, type QualityAdditionEntryVeto } from './qualityAdditionVeto';
import type { FishReconstructionLoader } from './reconstruction';
import { qualityConditionMet } from './qualityVeto';
import type { HistoryVetoResult } from './qualityVetoHistory';

export function createIndicatorEntryVetoReader(rules:readonly QualityAdditionEntryVeto[], o:{
  entry?:number; row:TradeSignal; load:FishReconstructionLoader; signal:AbortSignal;
  captureBands?:ReadonlyMap<QualityAdditionEntryVeto,import('./razorLimits').RazorBand>;
}) {
  const active = rules.filter(rule => rule.enabled && rule.kind === 'indicator');
  const flow=rules.find(v=>v.enabled&&v.kind==='cba-weak');
  validateAdditionVetoes(flow?[...active,flow]:active);
  const weak=flow&&cbaVetoReader(o);
  // Existing cross-sectional red lines take priority. A new native rule can only
  // add a rejection, never suppress a hard veto or bypass its original threshold.
  const byType = active.map(rule=>({rule,native:!!readBackgroundConfig(rule.indicator!.snapshot)}));
  const readers = byType.sort((a,b)=>Number(a.native)-Number(b.native)).map(({rule,native}) => {
    const metric = rule.indicator!;
    const band=o.captureBands?.get(rule);
    const step = intervalMs(metric.snapshot.interval as ResearchInterval);
    const live = band ? undefined : o.load.liveAdditionVeto;
    const key = live ? JSON.stringify(native ? ['indicator',o.row.exchange,o.row.market,o.row.symbol,rule] : ['indicator',rule]) : '';
    let cached: {cut:number; result:HistoryVetoResult} | undefined;
    const read=async (at:number):Promise<HistoryVetoResult> => {
      const cut = Math.floor(at / step) * step;
      if (cached?.cut === cut) return cached.result;
      const calculate = async () => {
        const reading = await readQualityMetricAt(o.row, metric.snapshot, metric.metric, at, 'closed', o.load, at, o.signal, '算法否决');
        const evidence = 'background' in reading ? {background:reading.background} : {};
        let result:HistoryVetoResult = {};
        // Full-window pin rules skip missing readings. Only the ratio also
        // skips a zero denominator. Other rules and loader errors still apply.
        if (native && reading.initializing && isFullWindowPinMetric(metric.metric)) return result;
        if (reading.initializing) result = {pending:metric.label + '：等待指标预热', pendingKind:'indicator'};
        else if (band ? rejects(band,reading.value) : qualityConditionMet(reading.value, metric.direction, metric.threshold)) {
          result = {hit:{...evidence, kind:'indicator', label:band ? metric.label+' ['+band.lower+', '+band.upper+'] 区间'+(band.mode==='inside'?'内':'外') : additionVetoLabel(rule), reading:`已收盘读数 ${reading.value}${metric.snapshot.unit ?? ''}`}};
        }
        return result;
      };
      const result = live && at <= live.boundary && at >= live.boundary - 60000
        ? await live.read(key, cut, calculate) : await calculate();
      cached = {cut, result};
      return result;
    };
    if(!metric.triggerCount)return read;
    const start=Math.ceil((o.entry??o.row.timeMs)/step)*step;
    let cursor=start-step,counts=new TriggerCounts(),last:HistoryVetoResult={};
    return async(at:number):Promise<HistoryVetoResult>=>{
      if(at<cursor){cursor=start-step;counts=new TriggerCounts();last={};}
      while(cursor+step<=at){
        const next=await read(cursor+step);
        cursor+=step;
        last=next.pending||counts.met(metric,'veto',cursor,!!next.hit)?next:{};
      }
      return last;
    };
  });
  return async (at:number,firstFill=true):Promise<HistoryVetoResult> => {
    let pending:HistoryVetoResult = {};
    for (const read of readers) {
      const result = await read(at);
      if (result.hit) return result;
      if (result.pending) pending = result;
    }
    if(weak&&flow&&firstFill){
      const state=await weak(at);
      if(state===true)return {hit:{kind:flow.kind,label:additionVetoLabel(flow),reading:'5 分钟已收盘 CBA 弱势'}};
      if(state==null)return {pending:'等待 CBA 的完整 5 分钟成交额及主动买入额',pendingKind:'indicator'};
    }
    return pending;
  };
}

/** Warm each independent closed candle; the decision reader still applies the frozen veto order. */
export function warmIndicatorEntryVetoes(rules:readonly QualityAdditionEntryVeto[], options:Parameters<typeof createIndicatorEntryVetoReader>[1], at:number) {
  for (const rule of rules) {
    if (rule.enabled && rule.kind === 'indicator') {
      void createIndicatorEntryVetoReader([rule], options)(at).catch(() => {});
    }
  }
}
