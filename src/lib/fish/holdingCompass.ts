import {DURATION_VERSION,durationText,validateDuration,CROSSING_VERSION,POINT_CROSSING_VERSION,type IntervalCrossing,crossingFields,crossingText,originCrossingText,validateCrossing,validateOrigin,type Crossing,type OriginCrossing} from './crossing';
import {captureLimit,encodeFishRange,fishRangeFields,rangeLabel,validateFishRange,type FishRange} from './thresholdRange';
import type {QualityHoldingVeto,QualityOperator} from './qualityVeto';

export const HOLDING_COMPASS_VERSION='holding-compass-v1';
export const HOLDING_DURATION_VERSION='holding-compass-v2';
export type HoldingCompass={version:typeof HOLDING_DURATION_VERSION;mode:'duration';hours:number} | {version:typeof HOLDING_COMPASS_VERSION} & (
  {mode:'point'} | {mode:'range';range:FishRange} | {mode:'cross';crossing:IntervalCrossing} | {mode:'origin';originCrossing:OriginCrossing}
);
export type HoldingCompassDraft={point?:true;crossing?:Crossing<string>;originCrossing?:OriginCrossing<string>};
type Rule=Pick<QualityHoldingVeto,'direction'|'threshold'|'compass'>;

export function validateHoldingCompass({direction,threshold,compass:c,kind}:Rule & {kind:string}){
  if(c===undefined)return;
  if(!c||kind!=='indicator'||(direction!=='>'&&direction!=='<')||!Number.isFinite(threshold))throw Error('持仓指南针仅支持数值指标和有效版本');
  if(c.mode==='duration'){
    if(c.version!==HOLDING_DURATION_VERSION)throw Error('持仓持续时间版本不匹配');
    return validateDuration(c.hours);
  }
  if(c.version!==HOLDING_COMPASS_VERSION)throw Error('持仓指南针版本不匹配');
  if(c.mode==='cross' && c.crossing?.version!==CROSSING_VERSION)throw Error('持仓单点须使用单点模式');
  if(c.mode==='cross')return validateCrossing({direction,threshold,crossing:c.crossing});
  if(c.mode==='origin')return validateOrigin({direction,threshold,originCrossing:c.originCrossing});
  if(c.mode==='range'){
    validateFishRange(c.range);
    if((direction==='>'?c.range.min:c.range.max)!==threshold)throw Error('持仓指标区间边界不匹配');
  }else if(c.mode!=='point')throw Error('未知的持仓指标方向');
}

export function compassDraft({compass:c,threshold}:Rule):HoldingCompassDraft & {threshold:string}{
  const scalar={threshold:String(threshold)};
  if(!c)return scalar;
  switch(c.mode){
    case 'duration':return {...scalar,crossing:{version:DURATION_VERSION,hours:String(c.hours)}};
    case 'point':return {...scalar,point:true};
    case 'range':return {threshold:encodeFishRange(c.range.min,c.range.max)};
    case 'cross':return {...scalar,crossing:{...c.crossing,start:String(c.crossing.start),hours:String(c.crossing.hours)}};
    case 'origin':{
      const o=c.originCrossing;
      return {...scalar,originCrossing:{...o,start:String(o.start),ageHours:o.ageHours?.toString(),
        minHours:o.minHours?.toString()??'',maxHours:o.maxHours?.toString()??'',
        priorHours:o.priorHours?.toString()??'',priorExtreme:o.priorExtreme?.toString()??''}};
    }
  }
}

export function parseCompass(d:HoldingCompassDraft & {direction:QualityOperator;threshold:string}):HoldingCompass|undefined{
  const range=fishRangeFields(d.threshold);
  if(!d.point&&!range&&!d.crossing&&!d.originCrossing)return;
  const {direction,threshold}=d;
  if((direction!=='>'&&direction!=='<')||[d.point,range,d.crossing,d.originCrossing].filter(Boolean).length!==1)
    throw Error('请为持仓指标选择一种方向');
  const version=HOLDING_COMPASS_VERSION;
  if(range)return {version,mode:'range',range:captureLimit(threshold,direction).range!};
  if(d.point)return {version,mode:'point'};
  const fields=crossingFields({...d,direction,constraints:[]});
  if(fields.crossing?.version===DURATION_VERSION)return {version:HOLDING_DURATION_VERSION,mode:'duration',hours:fields.crossing.hours};
  if(fields.crossing?.version===POINT_CROSSING_VERSION)throw Error('持仓单点须使用单点模式');
  if(fields.crossing)return {version,mode:'cross',crossing:fields.crossing};
  return {version,mode:'origin',originCrossing:fields.originCrossing!};
}

// Explicit order survives JSONB key reordering and omits all fields for pre-compass plans.
export function compassIdentity(c?:HoldingCompass):unknown[]{
  if(!c)return [];
  const head=[c.version,c.mode];
  switch(c.mode){
    case 'duration':return [...head,c.hours];
    case 'point':return head;
    case 'range':return [...head,c.range.min,c.range.max];
    case 'cross':return [...head,c.crossing.version,c.crossing.start,c.crossing.hours];
    case 'origin':{
      const o=c.originCrossing;
      return [...head,o.version,o.start,o.strictTarget,o.ageEnabled,o.ageHours,o.requireTarget,o.minHours,o.maxHours,
        o.priorHours,o.priorExtreme,o.allowPullback,o.retain];
    }
  }
}

export function holdingThresholdText({direction,threshold,compass:c}:Rule){
  switch(c?.mode){
    case 'duration':return durationText(direction,threshold,c.hours);
    case 'point':return (direction==='>'?'单点上穿 ':'单点下穿 ')+threshold;
    case 'range':return rangeLabel(c.range);
    case 'cross':return crossingText(direction,threshold,c.crossing);
    case 'origin':return originCrossingText(direction,threshold,c.originCrossing);
    default:return direction+' '+threshold;
  }
}
