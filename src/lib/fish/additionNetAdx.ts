import type {FishReconstructionLoader} from './reconstruction';
import type {TradeSignal} from '../signalLibrary';
import {strengthChartPlan} from './strengthChartLoader';
import {strengthValues} from './algorithm';
import {DIRECTIONAL_TWO_ADX_DEF} from '../deepDig/features';

export function netAdxReason(value:number|null|undefined){
  if(value==null||!Number.isFinite(value))return '15 分钟双因素 ADX · 12 小时净累积缺读数';
  if(value<0)return '15 分钟双因素 ADX · 12 小时净累积低于 0 · '+value;
}

export async function additionNetAdx(row:TradeSignal,at:number,load:FishReconstructionLoader,signal:AbortSignal){
  const plan=strengthChartPlan({lines:{percentile:false,value:true},time:{strength:{
    source:DIRECTIONAL_TWO_ADX_DEF,metric:'DIRECTIONAL_TWO_ADX',sourceTime:{interval:'15m'},
    hours:'12',mode:'net',compareHours:'6',
  }}});
  const {step,strength}=plan;
  if(step!==900000||!strength||strength.ranked||plan.unavailable)throw Error('加仓净累积公式无法核验');
  const cut=Math.floor(at/step)*step;
  const bars=(await load(row,cut-plan.warm*step,cut,plan,signal)).filter(b=>b.openTime+step<=cut);
  if(bars.at(-1)?.openTime!==cut-step)return netAdxReason(null);
  return netAdxReason(strengthValues(bars,strength).at(-1));
}
