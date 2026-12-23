import {isPhase,phaseChoices} from './entryPhases';
import {isMarketAdx,marketChoices} from './marketAdx';
import {STRENGTH_ID} from './strengthDefinition';
export const strengthChoices = [
  {name:'STRENGTH',label:'累积值'}, {name:'STRENGTH_RANK',label:'全市场名次'},
  {name:'STRENGTH_TOTAL',label:'有效总数'}, {name:'STRENGTH_PERCENTILE',label:'百分位（%）'},
  {name:'STRENGTH_CHANGE',label:'排名变化（正数上升）'},
];
/** UI choices only. Execution and saved formulas retain their complete statistic registry. */
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { compileFeatureFormula } from '@/lib/deepDig/features';
import { researchIndicatorForFeature, researchSeriesNames } from '@/lib/researchIndicators';

export function algorithmMetricMenu(def: DeepDigFeatureDef, available: readonly {name:string;label:string}[]) {
  if(isMarketAdx(def.id))return marketChoices(def.id).filter(c=>available.some(a=>a.name===c.name));
  if(isPhase(def.id))return phaseChoices.filter(c=>available.some(a=>a.name===c.name));
  if(def.id===STRENGTH_ID)return strengthChoices.filter(c=>available.some(a=>a.name===c.name));
  if(def.sixSourceId)return [{name:'结果',label:'六段等权'}];
  try {
    const item=researchIndicatorForFeature(def),names=researchSeriesNames(item,def.formula);
    const candidates=[{name:names.core,label:'原值'},...(!item.rawOnly?[{name:names.avg,label:'avg'},{name:names.avg2,label:'avg_2'}]:[])];
    const result=candidates.filter(c=>available.some(s=>s.name===c.name));
    // An unnamed final expression has no separate named core. Its result is the original value.
    if(!result.some(c=>c.label==='原值')&&!compileFeatureFormula(def.formula).program.statements.at(-1)?.name&&available.some(s=>s.name==='结果'))result.unshift({name:'结果',label:'原值'});
    return result;
  } catch { return []; }
}
