import type {FishReconstructionLoader} from './reconstruction';
import type {TradeSignal} from '../signalLibrary';
import type {QualityAdditionRule} from './qualityAddition';
import {fishCardPlans} from './scanPlan';
import {fishFeatureDefinitions} from './features';
import {mergeFeatureDefs} from '../deepDig/features';
import {compileFishProgram,evaluateFishProgram} from './algorithm';
import {withinCaptureLimit} from './thresholdRange';
import {createRazorCheck} from './razorCheck';

import {additionRawAdx,RAW_STEP} from './additionRawAdx';

export interface DoubleVeto {
  version:'a5c-double-v1'|'a5c-double-total3-v2'|'a5c-double-raw4-v3'|'a5c-net12-v4';
  addition:QualityAdditionRule;
  capture:Pick<import('./accountSettings').FishAccountSettings,'cards'|'roles'|'razors'>;
}
export function doubleVetoReader(cfg:DoubleVeto,row:TradeSignal,load:FishReconstructionLoader,signal:AbortSignal){
  const {cards,roles,razors}=cfg.capture;
  const {plans,error}=fishCardPlans(cards,fishFeatureDefinitions(mergeFeatureDefs([])),razors,roles);
  const plan=plans[0],spec=plan?.settings.trendEvidence;
  if(error||!plan?.settings.razor||spec?.required!==5||spec.algorithms.length!==5)throw Error(error||'双否决快照不完整');
  const evidence=spec.algorithms.map(x=>compileFishProgram(x.feature,x.algorithm,'evidence'));
  const symbol=row.symbol;
  return async(at:number)=>{
    try{
      const check=createRazorCheck(plan,load,signal);
      if(!check)throw Error('缺少方案 0');
      const reason=await check('binance',{symbol,base:symbol.slice(0,-4),instrument:symbol,multiplier:1},at,at,at);
      if(reason)return '方案 0 · '+reason;
      for(const [i,p] of evidence.entries()){
        const cut=Math.floor(at/p.step)*p.step;
        const bars=[...await load(row,cut-p.warm*p.step,cut,p,signal)];
        // Third item uses only 5m bars already closed inside the current 15m interval.
        if(i===2&&cut<at){
          const a=await load(row,cut,at,plan,signal);
          if(!a.length||a.length*300000!==at-cut||a.some((b,j)=>b.openTime!==cut+j*300000))throw Error('盘中行情不完整');
          bars.push({...a[0],high:Math.max(...a.map(x=>x.high)),low:Math.min(...a.map(x=>x.low)),
            close:a.at(-1)!.close,volume:a.reduce((n,x)=>n+x.volume,0),quoteVolume:a.reduce((n,x)=>n+(x.quoteVolume??0),0)});
        }
        const value=evaluateFishProgram(bars,p).average.at(-1);
        if(value==null||!Number.isFinite(value)||!withinCaptureLimit(value,p.settings,p.scale))return '趋势佐证 '+(i+1)+' 未通过';
      }
      if(cfg.version==='a5c-double-raw4-v3'||cfg.version==='a5c-net12-v4'){
        const cut=Math.floor(at/RAW_STEP)*RAW_STEP;
        const bars=await load(row,cut-1000*RAW_STEP,cut,{...plan,atrPctWarmup:true},signal);
        const raw=additionRawAdx(bars,cut);
        if(raw||cfg.version!=='a5c-net12-v4')return raw;
        return await (await import('./additionNetAdx')).additionNetAdx(row,at,load,signal);
      }
    }catch(e){
      if(signal.aborted||e instanceof Error&&e.name==='AbortError')throw e;
      return '双否决缺读数 · '+String(e);
    }
  };
}
