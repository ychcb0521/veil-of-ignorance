import type { DeepDigFeatureDef } from '../deepDig/features';
import type { ResearchBar } from '../deepRsa/window';
import type { FishProgram } from './algorithm';
import Decimal from 'decimal.js-light';
import { withinCaptureLimit } from './thresholdRange';

export const STAR_VOLUME_ID='star-volume-1h-1m-v1';
export const STAR_RISE_ID='star-rise-6h-1m-v1';

/** 仅供趋势证据使用。固定窗口完全由公式决定，先前 23 小时不含最近 1 小时。 */
export const STAR_EVIDENCE_DEFS: readonly DeepDigFeatureDef[] = [
  {
    id:STAR_VOLUME_ID, name:'最近1小时量比', short:'最近1小时量比',
    definition:'最近 60 根已收盘的 1 分钟成交额之和，除以前 1,380 根的每小时平均成交额。前段为零或缺数据时无读数。',
    formula:'23 * sum(Q, 60) / prev(sum(Q, 1380), 60)',
    scale:1, unit:'倍', interval:'1m', builtin:true, positive:'', control:'',
  },
  {
    id:STAR_RISE_ID, name:'最近6小时涨幅', short:'最近6小时涨幅',
    definition:'最近 360 根已收盘的 1 分钟 K 线，从首根开盘至末根收盘的涨幅，单位为 %。',
    formula:'100 * (C - prev(O, 359)) / prev(O, 359)',
    scale:1, unit:'%', interval:'1m', builtin:true, positive:'', control:'',
  },
];
export const isStarEvidence=(id:string)=>STAR_EVIDENCE_DEFS.some(def=>def.id===id);

/** 1,380 项浮点和可能使相等的两个小时均值产生微小差异。
 * 靠近门槛时按原始十进制重算，不用容差将真实的微小超出算成相等。 */
export function refineStarReadings(bars:readonly ResearchBar[],plan:FishProgram,
    value:Float64Array,average:Float64Array,main:Float64Array){
  const {threshold,range}=plan.settings;
  const bounds=range?[range.min,range.max]:[threshold];
  const volume=plan.def.id===STAR_VOLUME_ID;
  const sum=(from:number,to:number)=>{
    let result=new Decimal(0);
    for(let i=from;i<to;i++)result=result.plus(bars[i].quoteVolume!);
    return result;
  };
  for(let i=plan.warm-1;i<bars.length;i++){
    const x=average[i];
    if(!Number.isFinite(x)||!bounds.some(b=>b!=null&&Math.abs(x-b)<=Number.EPSILON*plan.warm*Math.max(1,Math.abs(b))))continue;
    const first=i+1-plan.warm;
    const exact=volume
      ? sum(i-59,i+1).times(23).div(sum(first,i-59))
      : new Decimal(bars[i].close).minus(bars[first].open).times(100).div(bars[first].open);
    value[i]=average[i]=exact.toNumber();
    main[i]=Number(withinCaptureLimit(average[i],plan.settings,plan.scale));
  }
}
