import {PRICE_3M,PRICE_INTRABAR} from './adxEvidence';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { FishProgram } from './algorithm';
import type { FishReconstructionLoader } from './reconstruction';
import { validateFishBars } from './shared';

export const ADX_INTRABAR='adx-signal-v1' as const;
export function validateSignalIntrabar(plan:FishProgram,mode:unknown) {
  if(mode===PRICE_INTRABAR && plan.def.id===PRICE_3M && plan.step===180000 && plan.settings.statistic==='结果' &&
    !plan.settings.triggerCount && !plan.compiled.usesBtc && !plan.usesTaker && !plan.compiled.usesAmounts)return;
  if(mode!==ADX_INTRABAR || plan.def.id!=='two-adx-return-v1'||plan.step!==900000||
     !['TWO_ADX_RETURN','avg_TWO_ADX_RETURN','avg_TWO_ADX_RETURN_2','结果'].includes(plan.statisticName)||
     plan.settings.triggerCount||plan.compiled.usesBtc||plan.usesTaker||plan.compiled.usesAmounts)
    throw Error('信号时刻盘中值仅支持 15 分钟自制两因素 ADX 原值、avg、avg₂，不能叠加次数');
}

/** 不请求尚未结束的多分钟 K 线。只从已结束的分钟线拼到信号边界。 */
export async function appendSignalIntrabar(history:readonly ResearchBar[],hit:Parameters<FishReconstructionLoader>[0],
  p:FishProgram,load:FishReconstructionLoader,signal:AbortSignal) {
  const end=hit.timeMs, start=Math.floor(end/p.step)*p.step;
  if(start===end)return history;
  const step=60_000;
  if(end%step!==0 || history.at(-1)?.openTime!==start-p.step)throw Error('信号与盘中行情时间不连续');
  const parts=await load(hit,start,end,{...p,step,def:{...p.def,interval:'1m'}},signal);
  validateFishBars(parts,end,(end-start)/step,step);
  if(parts.some(x=>![x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)||
    x.low<=0||x.volume<0||x.low>Math.min(x.open,x.close)||x.high<Math.max(x.open,x.close)))
    throw Error('盘中分钟行情不完整');
  const bar:ResearchBar={openTime:start,open:parts[0].open,close:parts.at(-1)!.close,
    high:Math.max(...parts.map(b=>b.high)),low:Math.min(...parts.map(b=>b.low)),
    volume:parts.reduce((v,b)=>v+b.volume,0),takerBuyVolume:null};
  return [...history,bar];
}
