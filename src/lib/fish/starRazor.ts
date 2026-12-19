import type { ResearchBar } from '@/lib/deepRsa/window';
import { rejects, type RazorLimit, type StarGateKind } from './razorLimits';
import { FishError, validateFishBars } from './shared';

export const STAR_MINUTE=60_000;
export const STAR_BARS=24*60;

/** 星标研究 v1。cut 是主信号之前最后一根已收盘分钟线的右端点。 */
export function starReadings(bars:readonly ResearchBar[],cut:number):Record<StarGateKind,number> {
  if(!Number.isSafeInteger(cut)||cut%STAR_MINUTE!==0) throw new FishError('星标剃刀时间未对齐到分钟','readings');
  validateFishBars(bars,cut,STAR_BARS,STAR_MINUTE);
  const first=bars[0].open;
  let peak=first,high=first,mdd=0,previous=first,sumSquares=0;
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(![b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0) ||
        b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)){
      throw new FishError('星标剃刀分钟价格无效','readings');
    }
    // 最大回撤只看首开及后续收盘，距最高价才包含分钟上影线。
    peak=Math.max(peak,b.close);
    mdd=Math.max(mdd,(peak-b.close)/peak);
    high=Math.max(high,b.high);
    // 从窗口首开起分为 288 段，不移动到交易所上一个五分钟边界。
    if((i+1)%5===0){
      const change=Math.log(b.close/previous);
      sumSquares+=change*change;
      previous=b.close;
    }
  }
  const last=bars[bars.length-1].close;
  return {
    'day-mdd-1m-v1':mdd*100,
    'day-gap-1m-v1':(high-last)/high*100,
    'day-rise-1m-v1':(last-first)/first*100,
    'day-vol-1m-v1':Math.sqrt(sumSquares)*100,
  };
}

/** 只消除百分比换算在端点附近的浮点尾差，不用界面展示精度判定。 */
export function rejectsStar(limit:RazorLimit,value:number) {
  const equal=(edge:number)=>Math.abs(value-edge)<=4*Number.EPSILON*Math.max(100,Math.abs(edge));
  const aligned=equal(limit.lower)?limit.lower:'upper' in limit&&equal(limit.upper)?limit.upper:value;
  return rejects(limit,aligned);
}
