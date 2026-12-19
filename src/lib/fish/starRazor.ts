import type { ResearchBar } from '@/lib/deepRsa/window';
import { isWindowMddGate, rejects, type MinuteGate, type RazorLimit, type StarGateKind } from './razorLimits';
import { FishError, validateFishBars } from './shared';

export const STAR_MINUTE=60_000;
export const STAR_BARS=24*60;

// 当次收盘界限与窗口长度必须分别由信号、规则决定，不能从返回的行情反推。
function minuteStats(bars:readonly ResearchBar[],cut:number,count:number) {
  if(!Number.isSafeInteger(cut)||cut%STAR_MINUTE!==0) throw new FishError('星标剃刀时间未对齐到分钟','readings');
  validateFishBars(bars,cut,count,STAR_MINUTE);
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
    // 从窗口首开起每五分钟一段，24 小时共 288 段，不向交易所五分钟边界移动。
    if((i+1)%5===0){
      const change=Math.log(b.close/previous);
      sumSquares+=change*change;
      previous=b.close;
    }
  }
  return {first,last:bars[bars.length-1].close,mdd,high,sumSquares};
}

/** 星标研究 v1。cut 是主信号之前最后一根已收盘分钟线的右端点。 */
export function starReadings(bars:readonly ResearchBar[],cut:number):Record<StarGateKind,number> {
  const {first,last,mdd,high,sumSquares}=minuteStats(bars,cut,STAR_BARS);
  return {
    'day-mdd-1m-v1':mdd*100,
    'day-gap-1m-v1':(high-last)/high*100,
    'day-rise-1m-v1':(last-first)/first*100,
    'day-vol-1m-v1':Math.sqrt(sumSquares)*100,
  };
}

// 先验证整段行情，再按较短窗口重新取首开和峰值。同一时刻相同窗口只计算一次。
export function minuteGateReader(bars:readonly ResearchBar[],cut:number,count:number) {
  const day=count===STAR_BARS?starReadings(bars,cut):undefined;
  const longest=day?day['day-mdd-1m-v1']:minuteStats(bars,cut,count).mdd*100;
  const drawdowns=new Map([[count,longest]]);
  return (gate:MinuteGate)=>{
    if(!isWindowMddGate(gate)){
      if(!day)throw new FishError('星标剃刀缺少 24 小时行情','readings');
      return day[gate.kind];
    }
    const n=gate.window*60;
    const saved=drawdowns.get(n);
    if(saved!==undefined)return saved;
    const value=minuteStats(bars.slice(-n),cut,n).mdd*100;
    drawdowns.set(n,value);
    return value;
  };
}

/** 只消除百分比换算在端点附近的浮点尾差，不用界面展示精度判定。 */
export function rejectsStar(limit:RazorLimit,value:number) {
  const equal=(edge:number)=>Math.abs(value-edge)<=4*Number.EPSILON*Math.max(100,Math.abs(edge));
  const aligned=equal(limit.lower)?limit.lower:'upper' in limit&&equal(limit.upper)?limit.upper:value;
  return rejects(limit,aligned);
}
