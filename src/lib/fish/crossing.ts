import type {FishPreference} from './preferences';
import type {FishAlgorithmSettings} from './algorithm';

export const CROSSING_VERSION='fish-crossing-v1';
export const DURATION_VERSION='fish-duration-v1';
export const durationMs=(hours:number)=>Math.round(hours*3600000);
export function validateDuration(hours:number){
  if(!Number.isFinite(hours)||durationMs(hours)<=0||hours>8784)throw Error('持续时间须大于 0 且不超过 8784 小时');
}
export function durationText(direction:string,threshold:string|number,hours:string|number){
  return (direction==='<'?'持续低于 ':'持续高于 ')+threshold+' 超过 '+hours+' 小时';
}
// 从首次符合条件的观测时刻算起。只有首次严格超过时长的那个采样点计次。
export function firstDurationHit(start:number,at:number,step:number,limitMs:number){
  const elapsed=at-start;
  return elapsed>limitMs && elapsed-step<=limitMs;
}
export const POINT_CROSSING_VERSION='fish-point-crossing-v1';
export type IntervalCrossing<T=number>={version:typeof CROSSING_VERSION;start:T;hours:T};
export type Crossing<T=number>=
  | IntervalCrossing<T>
  | {version:typeof DURATION_VERSION;hours:T;start?:never}
  | {version:typeof POINT_CROSSING_VERSION;start?:never;hours?:never};

export function crossingFields(pref:FishPreference) {
  if(pref.originCrossing!==undefined) {
    if(pref.crossing!==undefined)throw Error('趋势起源与限时穿越不可同时启用');
    const c=pref.originCrossing;
    if(!pref.threshold?.trim() || !c || typeof c.start!=='string' || !c.start.trim()) throw Error('请填写趋势起源起点和终点');
    const optional=(s:string)=>{
      if(typeof s!=='string')throw Error('趋势起源参数缺失');
      return s.trim()?Number(s):undefined;
    };
    if(c.version!==ORIGIN_STRICT_VERSION && c.strictTarget!==undefined)throw Error('趋势起源版本不匹配');
    if(hasOriginAge(c.version) && typeof c.ageHours!=='string')throw Error('趋势年龄参数缺失');
    if(c.version===ORIGIN_CROSSING_VERSION && (c.ageEnabled!==undefined || c.requireTarget!==undefined || c.ageHours!==undefined))throw Error('趋势起源版本不匹配');
    const originCrossing={...(c.version===ORIGIN_STRICT_VERSION?{strictTarget:c.strictTarget}:{}),...(hasOriginAge(c.version)?{ageEnabled:c.ageEnabled,ageHours:Number(c.ageHours),requireTarget:c.requireTarget}:{}),version:c.version,start:Number(c.start),minHours:optional(c.minHours),maxHours:optional(c.maxHours),
      priorHours:optional(c.priorHours),priorExtreme:optional(c.priorExtreme),allowPullback:c.allowPullback,retain:c.retain};
    validateOrigin({originCrossing,direction:pref.direction,threshold:Number(pref.threshold)});
    return {originCrossing};
  }
  const c=pref.crossing;
  if (c===undefined) return {};
  if(c?.version===DURATION_VERSION){
    if(!pref.threshold?.trim()||typeof c.hours!=='string'||!c.hours.trim()||'start' in c)throw Error('请填写单一阈值和持续时间');
    const crossing={version:DURATION_VERSION,hours:Number(c.hours)} as const;
    validateCrossing({crossing,direction:pref.direction,threshold:Number(pref.threshold)});
    return {crossing};
  }
  if(c?.version===POINT_CROSSING_VERSION){
    if(!pref.threshold?.trim())throw Error('请填写单点穿越阈值');
    const crossing={version:POINT_CROSSING_VERSION} as const;
    if('start' in c || 'hours' in c)throw Error('单点穿越只需一个阈值');
    validateCrossing({crossing,direction:pref.direction,threshold:Number(pref.threshold)});
    return {crossing};
  }
  if (!pref.threshold?.trim()) throw Error('请填写区间穿越终点');
  if (!c || c.version!==CROSSING_VERSION || typeof c.start!=='string' || !c.start.trim() ||
      typeof c.hours!=='string' || !c.hours.trim()) throw Error('请填写区间穿越的起点和累计时长');
  const crossing={version:CROSSING_VERSION,start:Number(c.start),hours:Number(c.hours)} as const;
  validateCrossing({crossing,direction:pref.direction,threshold:Number(pref.threshold)});
  return {crossing};
}

export function validateCrossing({crossing:c,direction,threshold,range}:Pick<FishAlgorithmSettings,'crossing'|'direction'|'threshold'|'range'>) {
  if(c?.version===DURATION_VERSION){
    if(range || !Number.isFinite(threshold) || (direction!=='>'&&direction!=='<') || 'start' in c)
      throw Error('持续条件须设置方向和一个数值阈值');
    return validateDuration(c.hours);
  }
  if(c?.version===POINT_CROSSING_VERSION){
    if(range || !Number.isFinite(threshold) || (direction!=='>'&&direction!=='<') || 'start' in c || 'hours' in c)
      throw Error('单点穿越须设置方向和一个数值阈值');
    return;
  }
  if (!c || c.version!==CROSSING_VERSION || range || !Number.isFinite(c.start) || !Number.isFinite(threshold))
    throw Error('区间穿越须设置数值起点和终点');
  if (!Number.isFinite(c.hours) || c.hours<=0 || c.hours>8784) throw Error('累计时长须大于 0 且不超过 8784 小时');
  if (direction==='>' ? c.start>=threshold : c.start<=threshold)
    throw Error(direction==='>'?'上穿起点须低于终点':'下穿起点须高于终点');
}

export function crossingText(direction:string,end:string|number,c:Crossing<string|number>) {
  if(c.version===DURATION_VERSION)return durationText(direction,end,c.hours);
  if(c.version===POINT_CROSSING_VERSION)return (direction==='>'?'单点上穿 ':'单点下穿 ')+end;
  return direction==='>' ? c.hours+' 小时内从 < '+c.start+' 上穿至 ≥ '+end
    : c.hours+' 小时内从 > '+c.start+' 下穿至 ≤ '+end;
}

// 只取最近一次位于起点外侧的已收盘读数。到达终点即消耗起点，缺数或断档不能跨越。
export function crossingEvents(values:Float64Array,bars:readonly {openTime:number}[],step:number,
  scale:number,direction:string,end:number,c:Crossing) {
  const events=new Float64Array(values.length);
  const up=direction==='>',target=end/scale;
  if(c.version===DURATION_VERSION){
    const limit=durationMs(c.hours);
    let since:number|undefined;
    for(let i=0;i<values.length;i++){
      const x=values[i],at=bars[i].openTime+step;
      if(i && bars[i].openTime-bars[i-1].openTime!==step)since=undefined;
      if(!Number.isFinite(x)){since=undefined;events[i]=NaN;continue;}
      if(up ? x<=target : x>=target){since=undefined;continue;}
      since??=at;
      if(firstDurationHit(since,at,step,limit))events[i]=1;
    }
    return events;
  }
  if(c.version===POINT_CROSSING_VERSION){
    // 单点只比较相邻收盘，前值可等于阈值，当前值必须严格越过。
    for(let i=0;i<values.length;i++){
      const prev=values[i-1],now=values[i];
      if(!i || !Number.isFinite(prev) || !Number.isFinite(now) || bars[i].openTime-bars[i-1].openTime!==step){
        events[i]=NaN;
        continue;
      }
      events[i]=Number(up ? prev<=target && now>target : prev>=target && now<target);
    }
    return events;
  }
  const start=c.start/scale,span=c.hours*3600000;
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

export const ORIGIN_CROSSING_VERSION='fish-origin-crossing-v1';
export const ORIGIN_AGE_VERSION='fish-origin-crossing-v2';
export const ORIGIN_STRICT_VERSION='fish-origin-crossing-v3';
export function hasOriginAge(version?:string){return version===ORIGIN_AGE_VERSION||version===ORIGIN_STRICT_VERSION;}
type Limit<T> = T extends number ? number | undefined : T;
export type OriginCrossing<T=number>={
  version:typeof ORIGIN_CROSSING_VERSION | typeof ORIGIN_AGE_VERSION | typeof ORIGIN_STRICT_VERSION;
  strictTarget?:boolean;
  ageEnabled?:boolean; ageHours?:T; requireTarget?:boolean;
  start:T; minHours:Limit<T>; maxHours:Limit<T>; priorHours:Limit<T>; priorExtreme:Limit<T>;
  allowPullback:boolean; retain:boolean;
};
export interface OriginTrace {
  /** 从首次达标（满足）起，记录目标状态每次反转的收盘时刻，供不同周期按补齐时刻复核。 */
  targetChanges?:number[];
  originMs:number; reachedMs:number; elapsedHours:number;
  priorHours:number; priorExtreme:number; priorTruncated:boolean;
}
export function originPassesAt(rule:OriginCrossing, trace:OriginTrace|undefined, at:number) {
  if(!hasOriginAge(rule.version))return true;
  if(!trace || !(trace.originMs<=trace.reachedMs && trace.reachedMs<=at))return false;
  if(rule.ageEnabled && (at-trace.originMs)/3600000>rule.ageHours!)return false;
  if(!rule.requireTarget)return true;
  if(!trace.targetChanges)return false;
  let passed=true;
  for(const time of trace.targetChanges){
    if(time>at)break;
    passed=!passed;
  }
  return passed;
}
export function validateOrigin({originCrossing:c,direction,threshold,range,crossing}:Pick<FishAlgorithmSettings,'originCrossing'|'direction'|'threshold'|'range'|'crossing'>) {
  if(c && (c.version===ORIGIN_STRICT_VERSION ? c.strictTarget!==true : c.strictTarget!==undefined))throw Error('严格目标版本不匹配');
  if(c && hasOriginAge(c.version)){
    if(typeof c.ageEnabled!=='boolean'||typeof c.requireTarget!=='boolean'||!Number.isFinite(c.ageHours)||
      (c.ageEnabled && (c.ageHours??0)<=0))throw Error('趋势年龄须为正数小时');
  }else if(c && (c.ageEnabled!==undefined||c.requireTarget!==undefined||c.ageHours!==undefined))throw Error('趋势起源版本不匹配');
  if(!c || (c.version!==ORIGIN_CROSSING_VERSION && !hasOriginAge(c.version)) || range || crossing || typeof c.retain!=='boolean' ||
     typeof c.allowPullback!=='boolean'||!Number.isFinite(c.start)||!Number.isFinite(threshold))throw Error('趋势起源参数或版本无效');
  const up=direction==='>';
  if(up?threshold<=c.start:threshold>=c.start)throw Error('起点与目标方向不符');
  if([c.minHours,c.maxHours,c.priorHours].some(x=>x!==undefined&&(!Number.isFinite(x)||x<0||x>8784))||
    c.maxHours!==undefined && (c.maxHours<=0||c.maxHours<(c.minHours??0)))throw Error('趋势起源时长范围无效');
  if(c.priorExtreme!==undefined && (!Number.isFinite(c.priorExtreme)||(up?c.priorExtreme>=c.start:c.priorExtreme<=c.start)))
    throw Error('前段极值必须位于起点外侧');
}
export function originCrossingText(direction:string,end:string|number,c:OriginCrossing<string|number>){
  const up=direction==='>',filled=(v:unknown)=>v!==undefined&&String(v).trim()!=='';
  return ['趋势起源', (up?'< ':'> ')+c.start+' 转至 '+(up?'≥ ':'≤ ')+c.start+' 后首次达到 '+(c.strictTarget?(up?'> ':'< '):(up?'≥ ':'≤ '))+end,
    c.ageEnabled&&'趋势年龄 ≤ '+c.ageHours+' 小时',c.requireTarget&&'补齐时仍须满足目标',
    filled(c.minHours)&&'积累 ≥ '+c.minHours+' 小时',filled(c.maxHours)&&'积累 ≤ '+c.maxHours+' 小时',
    filled(c.priorHours)&&'前段 ≥ '+c.priorHours+' 小时',filled(c.priorExtreme)&&'前段极值 '+(up?'≤ ':'≥ ')+c.priorExtreme,
    (c.allowPullback?'允许':'不允许')+(up?'回落':'反弹'),c.retain?'保持至回到起点外侧':'仅达标当根'].filter(Boolean).join(' · ');
}

// 仅使用预热完成后的收盘值。方向归一后，负侧记录一段证据，跨轴开始计时，首次达到即消耗本段。
export function originSeries(values:Float64Array,bars:readonly {openTime:number}[],step:number,scale:number,
  direction:string,end:number,c:OriginCrossing,first:number){
  const main=new Float64Array(values.length),traces:Array<OriginTrace|undefined>=[];
  const sign=direction==='>'?1:-1,axis=sign*c.start/scale,target=sign*end/scale;
  let previous=NaN,negative=0,extreme=Infinity,truncated=false,origin=-1,held:OriginTrace|undefined;
  for(let i=first;i<values.length;i++){
    const x=sign*values[i];
    if(!Number.isFinite(x)||i>first&&bars[i].openTime-bars[i-1].openTime!==step){
      negative=0;held=undefined;origin=-1;previous=NaN;
      if(!Number.isFinite(x)){main[i]=NaN;continue;}
    }
    if(x<axis){
      if(!(previous<axis)){negative=0;extreme=Infinity;truncated=!Number.isFinite(previous);}
      negative++;extreme=Math.min(extreme,x);
      origin=-1;held=undefined;
    } else {
      if(previous<axis)origin=i;
      if(origin>=0&&!c.allowPullback&&x<previous)origin=-1;
      if(origin>=0&&(c.strictTarget?x>target:x>=target)){
        const originMs=bars[origin].openTime+step,reachedMs=bars[i].openTime+step;
        const elapsedHours=(reachedMs-originMs)/3600000,priorHours=negative*step/3600000;
        if((!c.ageEnabled || elapsedHours<=c.ageHours!) && elapsedHours>=(c.minHours??0)&&elapsedHours<=(c.maxHours??Infinity)&&priorHours>=(c.priorHours??0)
           &&(c.priorExtreme===undefined||extreme<=sign*c.priorExtreme/scale)){
          held={originMs,reachedMs,elapsedHours,priorHours,priorExtreme:sign*extreme*scale,priorTruncated:truncated};
        }
        origin=-1;
      }
      if(held){traces[i]=held;main[i]=1;if(!c.retain)held=undefined;}
    }
    previous=x;
  }
  return {main,traces};
}
