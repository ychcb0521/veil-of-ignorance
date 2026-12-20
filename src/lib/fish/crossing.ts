import type {FishPreference} from './preferences';
import type {FishAlgorithmSettings} from './algorithm';

export const CROSSING_VERSION='fish-crossing-v1';
export type Crossing<T=number>={version:typeof CROSSING_VERSION;start:T;hours:T};

export function crossingFields(pref:FishPreference) {
  const c=pref.crossing;
  if (c===undefined) return {};
  if (!pref.threshold?.trim()) throw Error('请填写区间穿越终点');
  if (!c || c.version!==CROSSING_VERSION || typeof c.start!=='string' || !c.start.trim() ||
      typeof c.hours!=='string' || !c.hours.trim()) throw Error('请填写区间穿越的起点和累计时长');
  const crossing={version:CROSSING_VERSION,start:Number(c.start),hours:Number(c.hours)} as const;
  validateCrossing({crossing,direction:pref.direction,threshold:Number(pref.threshold)});
  return {crossing};
}

export function validateCrossing({crossing:c,direction,threshold,range}:Pick<FishAlgorithmSettings,'crossing'|'direction'|'threshold'|'range'>) {
  if (!c || c.version!==CROSSING_VERSION || range || !Number.isFinite(c.start) || !Number.isFinite(threshold))
    throw Error('区间穿越须设置数值起点和终点');
  if (!Number.isFinite(c.hours) || c.hours<=0 || c.hours>8784) throw Error('累计时长须大于 0 且不超过 8784 小时');
  if (direction==='>' ? c.start>=threshold : c.start<=threshold)
    throw Error(direction==='>'?'上穿起点须低于终点':'下穿起点须高于终点');
}

export function crossingText(direction:string,end:string|number,c:Crossing<string|number>) {
  return direction==='>' ? c.hours+' 小时内从 < '+c.start+' 上穿至 ≥ '+end
    : c.hours+' 小时内从 > '+c.start+' 下穿至 ≤ '+end;
}

// 只取最近一次位于起点外侧的已收盘读数。到达终点即消耗起点，缺数或断档不能跨越。
export function crossingEvents(values:Float64Array,bars:readonly {openTime:number}[],step:number,
  scale:number,direction:string,end:number,c:Crossing) {
  const events=new Float64Array(values.length);
  const up=direction==='>',start=c.start/scale,target=end/scale,span=c.hours*3600000;
  let armed:number|undefined;
  for(let i=0;i<values.length;i++){
    const x=values[i],t=bars[i].openTime;
    if (i && t-bars[i-1].openTime!==step) armed=undefined;
    if (!Number.isFinite(x)) {armed=undefined;events[i]=NaN;continue;}
    if (up?x<start:x>start) armed=t;
    else if (up?x>=target:x<=target) {
      if (armed!==undefined && t-armed<=span) events[i]=1;
      armed=undefined;
    }
  }
  return events;
}
