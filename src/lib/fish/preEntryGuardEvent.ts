import { compileFishProgram, shortFishHash } from './algorithm';
import { evaluateOnBars, featureWindowMs, type DeepDigFeatureDef } from '../deepDig/features';
import { dbl5GuardVersion, type Dbl5Engine, type Dbl5Checkpoint, type Dbl5Row } from '../dbl5m';
import type { TradeSignal } from '../signalLibrary';
import type { FishReconstructionLoader } from './reconstruction';
import { qualityHistoryFrom } from './qualityInitialization';
import { validateFishBars } from './shared';
import { stableEntryJson, type PreEntryThreeStage } from './preEntryThreeStage';

export interface EntryGuardEvent {
  id:string; at:number; kind:'first'|'rebuild'|'raise'|'lower'|'type-change';
  price:number; regime:'trend'|'range'; previousPrice:number|null; previousRegime:'trend'|'range'|null;
  boxId:string|null; segment:number; broken:boolean;
  tickSize:string|null; algorithmVersion:string; guardVersion:string; parameters:unknown;
  initializationStart:number; initializationId:string; dataChecksum:string;
}
/** Price is already quantized by the native engine. No screen rounding or epsilon. */
export function nativeGuardEvent(previous:Dbl5Row|undefined, row:Dbl5Row, scanStart:number):EntryGuardEvent|undefined {
  const price=row.darvas_5m_guard,regime=row.darvas_5m_guard_regime;
  if (!row.data_valid || row.at<=scanStart || price==null || !(price>0) || !regime) return;
  const before=previous?.darvas_5m_guard??null, oldRegime=previous?.darvas_5m_guard_regime??null;
  const rebuilt=row.darvas_5m_guard_broken || previous!=null && row.darvas_5m_guard_segment!==previous.darvas_5m_guard_segment;
  if (!rebuilt && before===price && oldRegime===regime) return;
  const kind:EntryGuardEvent['kind']=rebuilt?'rebuild':before==null?(row.darvas_5m_guard_segment!>0?'rebuild':'first'):oldRegime!==regime?'type-change':price>before?'raise':'lower';
  const evidence={at:row.at,kind,price,regime,previousPrice:before,previousRegime:oldRegime,boxId:row.box_id,segment:row.darvas_5m_guard_segment??0,broken:!!row.darvas_5m_guard_broken,
    tickSize:row.tick_size,algorithmVersion:row.algorithm_version,guardVersion:dbl5GuardVersion(row.effective_parameters),parameters:row.effective_parameters,
    initializationStart:row.initialization_start!,initializationId:row.initialization_id,dataChecksum:row.data_checksum};
  return {id:'entry-guard-'+shortFishHash(stableEntryJson(evidence)),...evidence};
}
/** Read-only adapter; checkpoints, parameters and initialization follow the original native engine. */
type NativeGuardOptions = {row:TradeSignal;start:number;load:FishReconstructionLoader;signal:AbortSignal};
export function createNativeGuardReader(o:NativeGuardOptions,def:DeepDigFeatureDef,availableStart?:number) {
  const plan=compileFishProgram(def,{statistic:'结果',direction:'>',threshold:0,constraints:[]});
  const step=plan.step;
  const warmStart=Math.floor(o.start/step)*step-Math.ceil(featureWindowMs(def)/step)*step;
  const from=qualityHistoryFrom(o.load,Math.max(warmStart,Number.isFinite(availableStart)?Math.ceil(availableStart!/step)*step:-Infinity),step);
  if(from<0)throw Error('三阶防守线初始化历史不足');
  // This stream belongs to one reader only. Never publish a mutable engine as a checkpoint.
  const stream: {engine?: Dbl5Engine} = {};
  let cursor=from,checkpoint:Dbl5Checkpoint|undefined,previous:Dbl5Row|undefined;
  return async(at:number):Promise<{event?:EntryGuardEvent;row?:Dbl5Row;broken:boolean}>=>{
    let event:EntryGuardEvent|undefined,broken=false;
    const cut=Math.floor(at/step)*step;
    while(cursor<cut){
      if(o.signal.aborted)throw new DOMException('已暂停','AbortError');
      const to=Math.min(cut,cursor+500*step),bars=await o.load(o.row,cursor,to,plan,o.signal);
      validateFishBars(bars,to,(to-cursor)/step,step);
      let out: ReturnType<typeof evaluateOnBars>;
      try {
        out=evaluateOnBars(bars,plan.compiled,{...def,DBL5_symbol:o.row.symbol,DBL5_initialization_start:from,DBL5_initialization_id:'entry-guard:'+from,DBL5_checkpoint:checkpoint}, undefined, undefined, stream);
      } catch (error) {
        // A failing batch may already have pushed bars. Rebuild from the frozen start on retry.
        if (stream.engine) { stream.engine=undefined; cursor=from; previous=undefined; checkpoint=undefined; }
        throw error;
      }
      const rows=out.DBL5_details;
      if(!rows||rows.length!==bars.length)throw Error('三阶防守线缺少原生结构读数');
      checkpoint=out.DBL5_checkpoint;
      for(const row of rows){
        if(!row.data_valid)throw Error('三阶防守线行情或报价精度无效，不能跳过缺口');
        // Historical warmup initializes state only. An event must belong to t.
        if(row.at===at){event=nativeGuardEvent(previous,row,o.start);broken=!!row.darvas_5m_guard_broken;}
        previous=row;
      }
      cursor=to;
    }
    return {event,row:previous,broken};
  };
}

export function createPreEntryGuardReader(o:NativeGuardOptions & {config:PreEntryThreeStage}) {
  const read = createNativeGuardReader(o, o.config.guard.rule.structure.definition);
  return async (at: number) => {
    const {event,row,broken} = await read(at);
    return {event,line:row?.darvas_5m_guard??undefined,regime:row?.darvas_5m_guard_regime??undefined,broken};
  };
}
