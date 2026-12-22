import { DBL5_DEF, DBL5_GUARD_PLUS_DEF, type DeepDigFeatureDef } from '../deepDig/features';
import { DBL5_VERSION } from '../dbl5m';
import { DBL5_GUARD_PLUS_VERSION } from '../dbl5GuardPlus';

// Only expose native confirmation events to fishing. Never backdate them
// to the box floor or the origin of an impulse drawn on the price chart.
// The feature catalog also imports fishing code. Read its two bases after module
// initialization so a circular import cannot freeze a partial event definition.
let lines:readonly DeepDigFeatureDef[]|undefined;
export function dbl5CaptureLines():readonly DeepDigFeatureDef[]{
  if(lines)return lines;
  if(!DBL5_DEF || !DBL5_GUARD_PLUS_DEF)throw Error('DBL-5 原公式尚未加载');
  return lines=[
    {
      ...DBL5_DEF, id:'fish-dbl5-support-confirmed-v1', name:'DBL-5支撑线', short:'DBL-5支撑线',
      unit:'信号', definition:'新箱体确认并选中下轨时触发，含首次建箱、完整上移、内部抬高和同底新箱。仅确认当根 5 分钟收盘记为 1，延续期间为 0。',
      formula:'# '+DBL5_VERSION+' support-confirmed-v1\nSIGNAL = DBL5_raw_event_baseline or DBL5_raw_event_up_step or DBL5_raw_event_nested_higher_floor or DBL5_raw_event_same_floor',
    },
    {
      ...DBL5_GUARD_PLUS_DEF, id:'fish-dbl5-impulse-1115-confirmed-v1', name:'DBL-5急拉线', short:'DBL-5急拉线',
      unit:'信号', definition:'沿用盘面 DBL-5 急拉线 1115。仅新急拉线确认的 5 分钟收盘记为 1，延续期间为 0。',
      formula:'# '+DBL5_GUARD_PLUS_VERSION+' impulse-confirmed-v1\nSIGNAL = DBL5P_raw_early',
    },
  ];
}
export const isDbl5CaptureLine=(id:string)=>dbl5CaptureLines().some(line=>line.id===id);
