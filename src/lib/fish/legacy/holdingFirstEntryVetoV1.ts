import { QUALITY_MINUTE, type QualityGroup, type QualityResult, type QualitySample } from '../quality';
import type { FishReconstructionLoader } from '../reconstruction';

/** Reproduce v1 admission only for an explicitly requested historical run. */
export async function historicalFirstEntryDecision(sample: QualitySample, group: QualityGroup, key: string, now: number,
  load: FishReconstructionLoader, signal: AbortSignal, previous?: QualityResult): Promise<QualityResult | undefined> {
 if (!sample.binanceEntry && sample.enteredAt && group.firstEntryVetoes?.some(rule=>rule.enabled)) {
  const at=Math.ceil(sample.enteredAt/QUALITY_MINUTE)*QUALITY_MINUTE;
  const base={key,sampleId:sample.id,groupId:group.id,evaluatedAt:now};
  // Exit-only replay resumes a recorded paper fill. Its admission was decided before this checkpoint.
  const resumePaper = (!!sample.paperRecovery || sample.exitAudit || previous?.simulatedSkippedThrough != null) &&
    previous?.status === 'open' && previous.key === base.key && previous.sampleId === sample.id &&
    previous.entryTime === at && Number.isFinite(previous.entryPrice) && previous.entryPrice! > 0 &&
    previous.endTime! >= at && previous.endTime! <= now;
  if (!resumePaper) {
   if(at>now)return {...base,status:'waiting',reason:'等待首仓判断时点'};
   try {
    const {createIndicatorEntryVetoReader}=await import('../qualityIndicatorEntryVeto');
    const read=createIndicatorEntryVetoReader(group.firstEntryVetoes,{row:sample.source,load,signal});
    const {hit,pending}=await read(at);
    if(hit)return {...base,status:'waiting',complete:true,entryRejected:true,reason:'拒绝开仓：'+hit.label+'（'+hit.reading+'）'};
    if(pending)return {...base,status:'waiting',reason:pending};
   } catch(error){
    if (signal.aborted) throw new DOMException('已取消','AbortError');
    return {...base,status:'error',reason:'首仓否决读数不可用：'+(error instanceof Error?error.message:String(error))};
   }
  }
 }
}
