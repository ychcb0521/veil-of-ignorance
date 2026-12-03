import { ADDITION_K_TOUCH_VERSION, ADDITION_PROFIT_FLOOR_VERSION, additionFloorFollowsPosition, qualityAdditionAtrSettings,
  type QualityAdditionRoundRule, type QualityAdditionExitRule, type QualityAdditionFill } from '../src/lib/fish/qualityAddition.ts';
import { structureAdditionK, withMinKDistance } from '../src/lib/fish/qualityAdditionStructure.ts';
import { IMPULSE_1115_CONFIGURABLE_K_VERSION, isImpulse1115PositionVersion } from '../src/lib/dbl5GuardPlus.ts';

type Structure = Parameters<typeof structureAdditionK>[0];
export interface FrozenAdditionFloor {
  atr:number;
  supportOffsetAtr:number;
  floorAtr:number;
  onlyK?:true;
  version?:string;
  touchK:boolean;
  structure?:Structure & {kAtr:number; minDistancePct?:number};
}

export function freezeAdditionFloor(round:QualityAdditionRoundRule, exit:QualityAdditionExitRule, fill?:QualityAdditionFill): FrozenAdditionFloor | undefined {
  const floor = exit.breakevenFloor, e = fill?.structureEvidence;
  const enabled=floor?.enabled && (additionFloorFollowsPosition(floor.version) || !!e?.guardCloses);
  const touchK=!e?.guardCloses || exit.kStopVersion === ADDITION_K_TOUCH_VERSION;
  const atr = e?.nativeAtr ?? fill?.sizing?.atr;
  if (!enabled && (!fill?.sizing || !touchK || atr==null)) return;
  const floorAtr=enabled ? floor.atr : 0;
  if (!(Number.isFinite(atr) && atr! > 0 && Number.isFinite(floorAtr) && floorAtr >= 0))
    throw Error('缺少冻结方案所需的加仓 ATR 或底线参数');
  const input:FrozenAdditionFloor = {atr:atr!, supportOffsetAtr:qualityAdditionAtrSettings(round).supportOffsetAtr,
    floorAtr, version:enabled ? floor.version : undefined, ...(enabled?{}:{onlyK:true}), touchK};
  if (!e) {
    if (round.source === 'structure') throw Error('缺少加仓支撑结构的原始读数');
    return input;
  }
  const classified = e.impulseClassification && round.classifiedImpulsePositions?.find(p => p.mainClass === e.impulseClassification!.mainClass);
  const impulse = isImpulse1115PositionVersion(e.algorithmVersion) ? round.impulse1115Position : undefined;
  const impulse5m = e.algorithm === 'impulse5m' ? round.impulsePosition : undefined;
  const early = e.guardPlus?.early_impulse_event;
  const configurable = impulse?.version === IMPULSE_1115_CONFIGURABLE_K_VERSION;
  if (configurable && !early || e.impulseClassification && !classified || isImpulse1115PositionVersion(e.algorithmVersion) && !impulse ||
    e.algorithm === 'impulse5m' && !impulse5m) throw Error('加仓结构与冻结轮次不一致');
  const configuredAtr = classified?.bufferAtr ?? (configurable ? impulse.bufferAtr : impulse5m?.bufferAtr);
  const buffer = configuredAtr ?? (impulse || e.guardPlus?.guard_source === 'IMPULSE' ? 0 : round.structure?.buffer);
  const bufferUnit = configuredAtr != null ? 'atr' : round.structure?.bufferUnit ?? (impulse ? e.bufferUnit : undefined);
  if (buffer == null || !bufferUnit || !(Number(e.tickSize) > 0)) throw Error('缺少冻结加仓结构的冗余参数或价格步长');
  input.structure = {basePrice:configurable ? early!.impulse_origin_low : e.basePrice, buffer, bufferUnit, tickSize:e.tickSize,
    kAtr:configurable ? early!.frozen_atr : atr!, minDistancePct:classified ? classified.minDistancePct : impulse ? impulse.minDistancePct :
      impulse5m ? impulse5m.minDistancePct : round.structure?.minDistancePct};
  return input;
}

export function calculateAdditionFloor(input:FrozenAdditionFloor, price:number) {
  const s=input.structure;
  const selected=s && structureAdditionK(s,s.kAtr);
  const k=s ? selected && withMinKDistance(s,selected,price,input.atr,s.minDistancePct).k : price-input.supportOffsetAtr*input.atr;
  if (k == null || !(k>0 && Number.isFinite(k))) throw Error('无法按实际成交价计算加仓 K');
  const raised=input.version === ADDITION_PROFIT_FLOOR_VERSION;
  const f=s ? structureAdditionK({...s,basePrice:k,buffer:input.floorAtr,bufferUnit:'atr'},input.atr,raised?'above':'below')?.k :
    k+(raised ? 1 : -1)*input.floorAtr*input.atr;
  if (f == null || !(f>0 && Number.isFinite(f))) throw Error('无法按实际成交价计算加仓 F');
  const sizing=input.onlyK ? {support:k} : raised ? {support:k,profitFloor:f} : additionFloorFollowsPosition(input.version) ? {support:f,positionK:k} : {support:f,guardK:k};
  return {price,k,f,trigger:input.touchK?Math.max(k,f):f,sizing};
}
