import { BOX_ADDITION_INVALID_DATA } from './qualityBoxMarketRepair';
import { qualityHistoryFrom } from './qualityInitialization';
/** Closed 5m structure events and frozen K selection for paper holding additions. */
import {compileFeatureFormula,definitionKey,evaluateOnBars,featureWindowMs,DBL5_DEF,dbl5VariantDefinition,DBL5_GUARD_PLUS_DEF,SBS5M_DEF,type DeepDigFeatureDef} from '@/lib/deepDig/features';
import {assertStructureVersionsAvailable,CURRENT_GUARD_VERSION,freezeStructureVersions,structureDbl5Timeframe,structureVersionLabel,structureVersions,type StructureVersions} from './boxAlgorithmVersions';
import {DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION,DBL5_GUARD_PLUS_LABEL,DBL5_GUARD_PLUS_VERSION,IMPULSE_1115_POSITION_LABEL,IMPULSE_1115_POSITION_VERSION,dbl5GuardPlusParams,type Dbl5GuardPlusCheckpoint,type Dbl5GuardPlusRow,type Dbl5GuardPlusVersion} from '@/lib/dbl5GuardPlus';
import {DBL5_PROFILES,dbl5Defaults,dbl5Parameters,type Dbl5Timeframe,dbl5TickRule,dbl5TickPrice,type Dbl5Row,type Dbl5Checkpoint} from '@/lib/dbl5m';
import {DBL5_MARKET_RULE_VERSION,dbl5TickAt} from '@/lib/dbl5mMarketRules';
import {sbsParameters,type SbsRow,type SbsCheckpoint} from '@/lib/sbs5m';
import {compileFishProgram} from './algorithm';
import {FishError,fishDelay,validateFishBars} from './shared';
import type {QualityAdditionFill} from './qualityAddition';
import type {FishReconstructionLoader} from './reconstruction';
import type {TradeSignal} from '@/lib/signalLibrary';
const MINUTE=60000;
export interface StructureAdditionRule {
 algorithm:'dbl5'|'sbs5m';trigger:'raise'|'confirm'|'retest';kBasis:'support'|'invalidation';
 bufferUnit:'atr'|'percent';buffer:number;
 /** K 的基准取哪个箱体的支撑：旧 C（上一箱体，默认，多留一个箱体作冗余）或新 C（本次事件刚产生的箱体）。2026-11-01 用户要求可选。 */
 kSource?:'previous'|'current'|'guard';
 /** 【用户要求】2026-11-03 K 取防守线时分两种：不填＝实线和虚线都用（默认，旧方案不变）；true＝只用实线（上涨期），新 C 那一刻是虚线（震荡期）就不加仓。 */
 guardTrendOnly?:boolean;
 /** Exact native parameters are frozen when the plan is saved. */
 definition:DeepDigFeatureDef;
 /** 【用户要求】2026-11-02 保存时冻结的箱体算法版本（如 dbl-5-v2、dbl5-guard-v1）；缺省按定义公式第一行认出。 */
 versions?:StructureVersions;
 guardPlusVersion?:Dbl5GuardPlusVersion;
 guardPlusImpulseBufferAtr?:number;
 /** 【用户要求】2026-11-03 K 最小距离：K 离加仓价 T 不足这个百分比时，按 T×(1−x%) 当 K（加仓量与止损都用它）；不填＝不限。 */
 minDistancePct?:number;
}
export interface StructureAdditionEvidence {
 algorithm:StructureAdditionRule['algorithm']|'impulse5m';trigger:StructureAdditionRule['trigger'];event:string;eventId:string;
 boxId:string;episodeId:string|null;at:number;confirmedAt:number;supportPrice:number;upperPrice:number;nativeInvalidation:number|null;
 tickSize:string;algorithmVersion:string;definitionKey:string;parameters:unknown;initializationStart:number;dataChecksum:string;marketRuleVersion:string;
 kBasis:StructureAdditionRule['kBasis'];basePrice:number;bufferUnit:StructureAdditionRule['bufferUnit'];buffer:number;
 /** 旧 C：新 C 产生前一根 5 分钟线上仍然有效的那个箱体（上一轮）的支撑；K 以它为基准（basePrice）。 */
 previousBoxId?:string;previousSupportPrice?:number;
 /** K 取 DBL-5 防守线时：加仓那一刻的防守线、行情状态，以及止损要连续几根 5 分钟收盘低于 K（冻结，之后不变）。 */
 guardPrice?:number;guardRegime?:'trend'|'range';guardCloses?:number;
 impulseClassification?:{version:string;lineId:string;linePrice:number;mainClass:1|2;case:1|2|3|4|5|6;status:import('@/lib/impulse1115Classification').Impulse1115Status;confirmedAt:number};
 guardPlus?:Dbl5GuardPlusRow;
 nativeAtr?:number;
 /** Set only when sizing accepts a fill; no subsequent candle can move this K. */
 bufferPrice?:number;k?:number;
 /** K 因「最小距离」被放宽时：原本按箱体算出的 K 与所用的最小距离 %。 */
 widenedFrom?:number;minDistancePct?:number;
}
/**
 * 【用户要求】2026-11-01 加仓的位置与均衡线：箱体算法产生新 C 的那一刻加仓，但计算加仓量的 K 取上一轮的旧 C——
 * 始终多留一个箱体空间作冗余，给行情呼吸的时间。中间支撑失效（没有连续的上一箱体）或首个箱体时没有旧 C，不加仓。
 */
export interface StructureActiveBox {boxId:string;support:number;invalidation:number|null}
export function structureActiveBox(rule:Pick<StructureAdditionRule,'algorithm'>,row:Dbl5Row|SbsRow):StructureActiveBox|undefined {
 if(!row.data_valid)return;
 if(rule.algorithm==='dbl5'){const r=row as Dbl5Row,a=r.active;return r.darvas_5m_available&&a?{boxId:a.box_id,support:a.D,invalidation:null}:undefined;}
 const r=row as SbsRow,a=r.active;return r.support_status==='ACTIVE'&&a?{boxId:a.box_id,support:a.s,invalidation:a.K}:undefined;
}
/** 给新 C 的加仓依据配上旧 C：K 基准改为上一箱体的支撑（或其失效线）；没有不同的上一箱体时返回 undefined。 */
export function withPreviousBox(rule:Pick<StructureAdditionRule,'kBasis'>,e:StructureAdditionEvidence,previous:StructureActiveBox|undefined):StructureAdditionEvidence|undefined {
 if(!previous||previous.boxId===e.boxId)return;
 const base=rule.kBasis==='invalidation'?previous.invalidation:previous.support;
 if(base==null||!(base>0)||!Number.isFinite(base))return;
 return {...e,previousBoxId:previous.boxId,previousSupportPrice:previous.support,basePrice:base};
}
/** K 基准取 DBL-5 防守线（已含分行情冗余）；防守线不存在（刚跌破、尚未重建）时不加仓。 */
export function withGuard(e:StructureAdditionEvidence,row:Dbl5Row):StructureAdditionEvidence|undefined {
 const guard=row.darvas_5m_guard,regime=row.darvas_5m_guard_regime,closes=row.darvas_5m_guard_closes;
 if(row.darvas_5m_guard_waiting||guard==null||!(guard>0)||!Number.isFinite(guard)||!regime||!closes)return;
 return {...e,basePrice:guard,guardPrice:guard,guardRegime:regime,guardCloses:closes};
}
export function defaultStructureAddition(algorithm:StructureAdditionRule['algorithm']='dbl5',definitions:readonly DeepDigFeatureDef[]=[]):StructureAdditionRule {
 const builtin=algorithm==='dbl5'?DBL5_DEF:SBS5M_DEF;
 const definition=structuredClone(definitions.find(d=>d.id===builtin.id)??builtin);
 return {algorithm,trigger:'raise',kBasis:'support',bufferUnit:'atr',buffer:0,definition:{...definition,interval:'5m'}};
}
export function selectStructureTimeframe(rule:StructureAdditionRule,timeframe:Dbl5Timeframe,defs:readonly DeepDigFeatureDef[]=[]):StructureAdditionRule {
 const before=structureDbl5Timeframe(rule);
 if(rule.algorithm!=='dbl5'||before===timeframe)return rule;
 const previous=rule.definition.DBL5_config;
 const definition=timeframe==='5m'?defaultStructureAddition('dbl5',defs).definition:dbl5VariantDefinition(timeframe);
 const windowBars=(previous?.window_minutes??dbl5Defaults(before).window_minutes)/DBL5_PROFILES[before].minutes;
 return freezeStructureVersions({...rule,versions:undefined,definition:{...definition,
  DBL5_config:{...previous,timeframe,window_minutes:windowBars*DBL5_PROFILES[timeframe].minutes},
 }});
}
export function validateStructureAddition(rule?:StructureAdditionRule):asserts rule is StructureAdditionRule {
 if(!rule||!['dbl5','sbs5m'].includes(rule.algorithm)||!['raise','confirm','retest'].includes(rule.trigger)||!['support','invalidation'].includes(rule.kBasis)||!['atr','percent'].includes(rule.bufferUnit))throw Error('箱体加仓算法或触发方式无效');
 if(rule.algorithm==='dbl5'&&(rule.trigger==='retest'||rule.kBasis==='invalidation'))throw Error('DBL-5 不提供独立回踩确认或算法失效线，请选择已确认下轨');
 if(rule.kSource!=null&&!['previous','current','guard'].includes(rule.kSource))throw Error('K 基准须为旧 C、新 C 或防守线');
 if(rule.kSource==='guard'&&(rule.algorithm!=='dbl5'||rule.kBasis!=='support'))throw Error('防守线目前只用于 DBL-5 的已确认下轨');
 if(rule.guardTrendOnly!=null&&typeof rule.guardTrendOnly!=='boolean')throw Error('防守线类型须为「实线和虚线」或「只用实线」');
 if(!Number.isFinite(rule.buffer)||rule.buffer<0||rule.bufferUnit==='percent'&&rule.buffer>=100)throw Error('支撑冗余须为不小于 0 的有限数字；百分比须小于 100');
 if(rule.minDistancePct!=null&&(!Number.isFinite(rule.minDistancePct)||rule.minDistancePct<=0||rule.minDistancePct>=50))throw Error('K 最小距离须为大于 0、小于 50 的百分比');
 const def=rule.definition,timeframe=structureDbl5Timeframe(rule);
 const builtin=timeframe!=='5m'?dbl5VariantDefinition(timeframe):rule.algorithm==='dbl5'?DBL5_DEF:SBS5M_DEF;
 if(!def||def.id!==builtin.id||def.chartTemplate!==builtin.chartTemplate||def.interval!==builtin.interval||def.formula!==builtin.formula)throw Error('箱体加仓须使用原生5分钟结构定义，请重新选择算法');
 if(rule.algorithm==='dbl5'){
  const config=dbl5Parameters(def.DBL5_config);
  if(config.timeframe!==builtin.interval)throw Error('DBL-5 的参数周期须与箱体版本一致');
 }else sbsParameters(def.SBS5M_config);
 assertStructureVersionsAvailable(rule);
 const configurableImpulse=rule.guardPlusVersion===DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION;
 if(rule.guardPlusVersion!==undefined&&((rule.guardPlusVersion!==DBL5_GUARD_PLUS_VERSION&&!configurableImpulse)||
    timeframe!=='5m'||rule.kSource!=='guard'||rule.algorithm!=='dbl5'||structureVersions(rule).guard!==CURRENT_GUARD_VERSION)){
  throw Error('急拉-1115 仅用于 DBL-5 防守线 v1 的加仓位置');
 }
 if(configurableImpulse&&(!Number.isFinite(rule.guardPlusImpulseBufferAtr)||rule.guardPlusImpulseBufferAtr!<0)){
  throw Error('组合版的急拉冗余须为不小于 0 的有限 ATR 倍数');
 }
 if(!configurableImpulse&&rule.guardPlusImpulseBufferAtr!==undefined)throw Error('组合版急拉冗余的执行版本不匹配');
}
/** 只用实线：仅在 K 取防守线时生效。 */
export const guardTrendOnly=(r:Pick<StructureAdditionRule,'kSource'|'guardTrendOnly'>)=>r.kSource==='guard'&&r.guardTrendOnly===true;
/** K 基准的简称（标签、版本清单、导出共用）。 */
export const structureKSourceLabel=(r:Pick<StructureAdditionRule,'kSource'|'guardTrendOnly'>)=>r.kSource==='current'?'新C':r.kSource==='guard'?(guardTrendOnly(r)?'防守线（只用实线）':'防守线'):'旧C';
export const structureAdditionIdentity=(r:StructureAdditionRule)=>['box-addition-v1',r.kSource==='current'?'k-from-current-box-v2':r.kSource==='guard'?`k-from-${structureVersions(r).guard}`:'k-from-previous-box-v2',r.algorithm,r.trigger,r.kBasis,r.bufferUnit,r.buffer,definitionKey(r.definition),DBL5_MARKET_RULE_VERSION,...(guardTrendOnly(r)?['guard-trend-only-v1']:[]),...(r.minDistancePct!=null?[['k-min-distance-v1',r.minDistancePct]]:[]),...(r.guardPlusVersion?[[r.guardPlusVersion,dbl5GuardPlusParams(r.guardPlusImpulseBufferAtr)]]:[])];
export const structureAlgorithmLabel=(r:Pick<StructureAdditionRule,'algorithm'> & Partial<Pick<StructureAdditionRule,'definition'>>)=>r.algorithm==='dbl5'?DBL5_PROFILES[r.definition?structureDbl5Timeframe({...r,definition:r.definition}):'5m'].label:'SBS-5M';
export function additionStructureEvidenceLabel(evidence:Pick<StructureAdditionEvidence,'algorithm'|'algorithmVersion'>) {
 if(evidence.algorithm==='impulse5m')return '急拉线 5m';
 if(evidence.algorithm==='dbl5'&&evidence.algorithmVersion===DBL5_PROFILES['1h'].version)return DBL5_PROFILES['1h'].label;
 return structureAlgorithmLabel({algorithm:evidence.algorithm});
}
export const structureTriggerLabel=(r:Pick<StructureAdditionRule,'trigger'>)=>r.trigger==='raise'?'支撑抬高确认':r.trigger==='confirm'?'新箱体确认':'独立回踩成功';
export const structureAdditionLabel=(r:StructureAdditionRule)=>`${r.guardPlusVersion?DBL5_GUARD_PLUS_LABEL:structureVersionLabel(r)} · ${structureTriggerLabel(r)}${r.guardPlusVersion?'或首次急拉':''} · K＝${structureKSourceLabel(r)}${r.kBasis==='support'?'':'（失效线）'}−${r.buffer}${r.bufferUnit==='atr'?'ATR':'%'}${r.minDistancePct!=null?`（离现价 ≥ ${r.minDistancePct}%）`:''}`;
/** Only selected, still-active confirmed structures may emit a decision. Pending boxes never qualify. */
export function structureAdditionSignal(rule:StructureAdditionRule,row:Dbl5Row|SbsRow,initializationStart:number):StructureAdditionEvidence|undefined {
 if(!row.data_valid)throw Error(BOX_ADDITION_INVALID_DATA);
 if(rule.algorithm==='dbl5'){
  const r=row as Dbl5Row,a=r.active;if(!r.darvas_5m_available||!a)return;
  const allowed=rule.trigger==='raise'?['UP_STEP','NESTED_HIGHER_FLOOR']:['BASELINE','UP_STEP','NESTED_HIGHER_FLOOR','SAME_FLOOR'];
  const retest=rule.kSource==='guard'?r.darvas_5m_guard_retest:undefined;
  const events=retest?[retest]:r.events;
  const event=events.find(e=>allowed.includes(e.type)&&e.box_id===a.box_id&&e.at===r.at);if(!event)return;
  return {algorithm:rule.algorithm,trigger:rule.trigger,event:retest?'GUARD_RETEST':event.type,eventId:event.id,boxId:a.box_id,episodeId:a.episode_id,at:r.at,confirmedAt:retest?retest.at:a.confirmed_at,supportPrice:a.D,upperPrice:a.U,nativeInvalidation:null,tickSize:a.tick_size,algorithmVersion:r.algorithm_version,definitionKey:definitionKey(rule.definition),parameters:r.effective_parameters,...(r.effective_parameters?.timeframe==='1h'&&r.darvas_5m_guard_atr!=null?{nativeAtr:r.darvas_5m_guard_atr}:{}),initializationStart,dataChecksum:r.data_checksum,marketRuleVersion:DBL5_MARKET_RULE_VERSION,kBasis:rule.kBasis,basePrice:a.D,bufferUnit:rule.bufferUnit,buffer:rule.buffer};
 }
 const r=row as SbsRow,a=r.active;if(r.support_status!=='ACTIVE'||!a||r.at==null||a.confirmed_at==null)return;
 const allowed=rule.trigger==='raise'?['STEP_CONFIRMED']:rule.trigger==='confirm'?['BASELINE_CONFIRMED','STEP_CONFIRMED']:['RETEST_SUCCEEDED'];
 const event=r.events.find(e=>allowed.includes(e.type)&&e.box_id===a.box_id&&e.at===r.at);if(!event)return;
 return {algorithm:rule.algorithm,trigger:rule.trigger,event:event.type,eventId:event.id,boxId:a.box_id,episodeId:a.episode_id,at:r.at,confirmedAt:a.confirmed_at,supportPrice:a.s,upperPrice:a.u,nativeInvalidation:a.K,tickSize:dbl5TickRule(a.tick),algorithmVersion:r.feature_version,definitionKey:definitionKey(rule.definition),parameters:sbsParameters(rule.definition.SBS5M_config),initializationStart,dataChecksum:r.data_checksum,marketRuleVersion:DBL5_MARKET_RULE_VERSION,kBasis:rule.kBasis,basePrice:rule.kBasis==='invalidation'?a.K:a.s,bufferUnit:rule.bufferUnit,buffer:rule.buffer};
}
/** Floor a derived stop to the venue tick using decimal integers, never infer tick from price digits. */
/**
 * 【用户要求】2026-11-03 K 最小距离：K 离加仓价 T 不足 x% 时，改用 T×(1−x%)（按报价步长向下取整）当 K。
 * 回放中失败的加仓 K 多只离现价 1–2%，正常抖动就碰到，平衡公式又把加仓放大 5–9 倍；放宽后加得更少、也不易被扫。
 */
export function withMinKDistance(e:Parameters<typeof structureAdditionK>[0],selected:{k:number;bufferPrice:number},T:number,atr:number,minPct?:number):{k:number;bufferPrice:number;widenedFrom?:number;minDistancePct?:number}{
 if(minPct==null||!(minPct>0)||!(T>0)||(T-selected.k)/T*100>=minPct-1e-9)return selected;
 const w=structureAdditionK({...e,basePrice:T*(1-minPct/100),buffer:0},atr);
 return w&&w.k<selected.k?{k:w.k,bufferPrice:e.basePrice-w.k,widenedFrom:selected.k,minDistancePct:minPct}:selected;
}
export function structureAdditionK(e:Pick<StructureAdditionEvidence,'basePrice'|'buffer'|'bufferUnit'|'tickSize'>,atr:number,offset:'below'|'above'='below'):{k:number;bufferPrice:number}|undefined {
 if(!(atr>0)||!Number.isFinite(atr)||!(e.basePrice>0)||!Number.isFinite(e.basePrice)||!Number.isFinite(e.buffer)||e.buffer<0)return;
 const decimal=(v:number|string)=>{const m=/^(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(String(v));if(!m)throw Error('箱体K价格无效');let n=BigInt(m[1]+(m[2]??'')),s=(m[2]?.length??0)-Number(m[3]??0);if(s<0){n*=10n**BigInt(-s);s=0;}return {n,d:10n**BigInt(s)};};
 const base=decimal(e.basePrice),buffer=decimal(e.buffer),scale=decimal(e.bufferUnit==='atr'?atr:e.basePrice),t=decimal(dbl5TickRule(e.tickSize));
 const marginN=buffer.n*scale.n,marginD=buffer.d*scale.d*(e.bufferUnit==='percent'?100n:1n);
 const priceN=base.n*marginD+(offset==='above'?marginN:-marginN)*base.d,priceD=base.d*marginD;
 if(priceN<=0n||t.n<=0n)return;
 const divisor=priceD*t.n;
 const ticks=(priceN*t.d+(offset==='above'?divisor-1n:0n))/divisor;
 if(ticks<=0n)return;
 const k=dbl5TickPrice(ticks,e.tickSize);return {k,bufferPrice:e.basePrice-k};
}
function guardPlusEvidence(rule:StructureAdditionRule, base:Dbl5Row, plus:Dbl5GuardPlusRow, raw:StructureAdditionEvidence|undefined, from:number, def:DeepDigFeatureDef, impulseOnly:boolean):StructureAdditionEvidence|undefined {
 const early=plus.early_impulse_event, price=impulseOnly?plus.impulse_guard_value:plus.guard_plus_value;
 if(price===null||!base.tick_size||!early&&!raw)return;
 const usesImpulse=impulseOnly||plus.guard_source==='IMPULSE';
 if(!usesImpulse&&guardTrendOnly(rule)&&base.darvas_5m_guard_regime!=='trend')return;
 const regime=usesImpulse?'trend':base.darvas_5m_guard_regime;
 const closes=usesImpulse?1:base.darvas_5m_guard_closes;
 if(!regime||!closes)return;
 const eventId=early?.impulse_id??raw!.eventId;
 return {
  algorithm:'dbl5',trigger:rule.trigger,event:early?'IMPULSE_EARLY':raw!.event,eventId,
  boxId:early?eventId:raw!.boxId,episodeId:base.episode_id,at:base.at,
  confirmedAt:early?early.detected_at:raw!.confirmedAt,supportPrice:early?price:raw!.supportPrice,
  upperPrice:base.darvas_5m_upper??price,nativeInvalidation:null,tickSize:base.tick_size,
  algorithmVersion:impulseOnly?IMPULSE_1115_POSITION_VERSION:plus.algorithm_version,definitionKey:definitionKey(def),
  parameters:{base:base.effective_parameters,impulse:plus.effective_parameters},initializationStart:from,
  dataChecksum:base.data_checksum,marketRuleVersion:DBL5_MARKET_RULE_VERSION,kBasis:rule.kBasis,
  basePrice:price,bufferUnit:rule.bufferUnit,buffer:usesImpulse?0:rule.buffer,
  guardPrice:price,guardRegime:regime,guardCloses:closes,guardPlus:plus,
 };
}
interface ReaderOptions {row:TradeSignal;entry:number;end:number;load:FishReconstructionLoader;signal:AbortSignal;liveAt?:number}
/** Fixed entry-relative replay origin, sequential checkpoints across pages; resume replays the same origin. */
/** 每根已收盘 5 分钟线上的支撑（箱体下轨 / 防守线），供「支撑线下移减仓」判断。 */
export interface StructureSupportPoint {at:number;boxId:string|null;support:number|null;guard:number|null;close:number;guardPlus?:Dbl5GuardPlusRow;nativeAtr?:number}
/** 箱体事件没能成为加仓时机的原因：涨幅门槛未达、没有旧 C、防守线断开、只用实线时防守线是虚线。 */
type ImpulseTimingSkip = {reason:'impulse-window';at:number;support:number;availableAt:number;freshUntil:number;observedAt:number;source:string};
export type StructureSkip=ImpulseTimingSkip | {at:number;support:number;reason:'gain'|'no-old-c'|'no-guard'|'guard-range'|'guard-retest';close?:number;referencePrice?:number;thresholdPct?:number};
export interface ImpulseWindow { at:number; price:number; freshUntil:number }
export type StructureSkipReporter=(skip:StructureSkip)=>void;
/** The execution window is half-open. Only report during chronological consumption, never during lookahead. */
export function impulseWindowEligible(at:number,support:number,availableAt:number,freshUntil:number,observedAt:number|undefined,source:string,onSkip?:StructureSkipReporter):boolean {
 if(observedAt===undefined||observedAt>=availableAt&&observedAt<freshUntil)return true;
 onSkip?.({reason:'impulse-window',at,support,availableAt,freshUntil,observedAt,source});
 return false;
}
export function createStructureAdditionReader(o:ReaderOptions){
 const load=o.load.boxAdditionMarketLoad??o.load;
 const readers=new Map<string,{guardPlus?:boolean;impulses:(until:number)=>Promise<ImpulseWindow[]>;supports:(until:number)=>Promise<readonly StructureSupportPoint[]>;read:(after:number,end:number,used:ReadonlySet<string>,gain?:{referencePrice:number;thresholdPct:number;basis?:'real-average'|'cost-line'},onSkip?:StructureSkipReporter)=>Promise<Omit<QualityAdditionFill,'quantity'|'notional'>|undefined>}>();
 const getReader=(rule:StructureAdditionRule,impulseOnly=false)=>{
  validateStructureAddition(rule);
  const key=JSON.stringify([...structureAdditionIdentity(rule),...(impulseOnly?[IMPULSE_1115_POSITION_VERSION]:[])]);let reader=readers.get(key);
  if(!reader){
   const def=rule.guardPlusVersion?{...DBL5_GUARD_PLUS_DEF,DBL5_config:rule.definition.DBL5_config}:rule.definition;
   const compiled=compileFeatureFormula(def.formula),plan=compileFishProgram(def,{statistic:'结果',direction:'>',threshold:0,constraints:[]});
   const STEP=plan.step;
   const from=qualityHistoryFrom(o.load,Math.floor(o.entry/STEP)*STEP-Math.ceil(featureWindowMs(def)/STEP)*STEP,STEP);
   if(from<0)throw Error('箱体加仓历史不足');
   let cursor=from,dbl:Dbl5Checkpoint|undefined,plusCheckpoint:Dbl5GuardPlusCheckpoint|undefined,sbs:SbsCheckpoint|undefined,lastBox:StructureActiveBox|undefined;
   const decisions:{e:StructureAdditionEvidence;close:number}[]=[],invalid:number[]=[],supportPoints:StructureSupportPoint[]=[];
   /** 【用户要求】2026-11-03 未加仓理由：支撑上移了、但没有旧 C / 防守线，因此不能作为加仓位置的事件。 */
   const dropped:(Omit<StructureSkip,'reason'>&{key:string;reason:Exclude<StructureSkip['reason'],'gain'|'impulse-window'>})[]=[];
   const advance=async(cut:number,stop?:()=>boolean)=>{
    while(cursor<cut){
     if(o.signal.aborted)throw new DOMException('已暂停','AbortError');
     const to=Math.min(cut,cursor+500*STEP),bars=await load(o.row,cursor,to,plan,o.signal);validateFishBars(bars,to,(to-cursor)/STEP,STEP);
     const result=evaluateOnBars(bars,compiled,{...def,DBL5_symbol:o.row.symbol,DBL5_initialization_start:from,DBL5_initialization_id:`holding-addition:${from}`,DBL5_checkpoint:dbl,DBL5P_checkpoint:plusCheckpoint,DBL5P_impulseBufferAtr:rule.guardPlusImpulseBufferAtr,SBS5M_symbol:o.row.symbol,SBS5M_initialization_id:`holding-addition:${from}`,SBS5M_checkpoint:sbs});
     plusCheckpoint=result.DBL5P_checkpoint;dbl=plusCheckpoint?undefined:result.DBL5_checkpoint;sbs=result.SBS5M_checkpoint;
     const rows=rule.algorithm==='dbl5'?result.DBL5_details!:result.SBS5M_details!;
     const closes=new Map(bars.map(b=>[b.openTime+STEP,b.close])),sourceBars=new Map(bars.map(b=>[b.openTime+STEP,b]));
     const plusRows=result.DBL5P_details&&new Map(result.DBL5P_details.map(point=>[point.at,point]));
     for(const row of rows){
      if(!row.data_valid){if(row.at!=null)invalid.push(row.at);lastBox=undefined;continue;}
      const raw=impulseOnly?undefined:structureAdditionSignal(rule,row,from);
      const guarded=raw&&rule.kSource==='guard'?withGuard(raw,row as Dbl5Row):undefined;
      const rangeGuard=!!guarded&&guardTrendOnly(rule)&&guarded.guardRegime!=='trend';
      const plus=row.at!=null?plusRows?.get(row.at):undefined;
      const e=plus?guardPlusEvidence(rule,row as Dbl5Row,plus,raw,from,def,impulseOnly):
       raw&&(rule.kSource==='current'?raw:rule.kSource==='guard'?(rangeGuard?undefined:guarded):withPreviousBox(rule,raw,lastBox));
      const box=structureActiveBox(rule,row);
      lastBox=box;
      if(row.at!=null&&row.at>o.entry){
       const guard=plus?plus.guard_plus_value:rule.algorithm==='dbl5'?(row as Dbl5Row).darvas_5m_guard??null:null;
       supportPoints.push({at:row.at,boxId:box?.boxId??null,support:box?(rule.kBasis==='invalidation'?box.invalidation:box.support):null,guard,close:closes.get(row.at)!,...(STEP===3_600_000&&(row as Dbl5Row).darvas_5m_guard_atr!=null?{nativeAtr:(row as Dbl5Row).darvas_5m_guard_atr!}:{}),...(plus?{guardPlus:plus}:{})});
      }
      if(raw&&!e&&raw.at>o.entry){
       const reason=rule.kSource!=='guard'?'no-old-c':rangeGuard?'guard-range':(row as Dbl5Row).darvas_5m_guard_waiting?'guard-retest':'no-guard';
       dropped.push({at:raw.at,support:raw.supportPrice,key:`${raw.algorithm}:${raw.boxId}`,reason});
      }
      if(e&&e.at>o.entry){
       const sourceBar=sourceBars.get(e.at);
       e.tickSize=sourceBar?.DBL5_order_tick_size??dbl5TickRule(dbl5TickAt(o.row.symbol,e.at-STEP,e.tickSize,sourceBar?.PRS6H_data_source)!);
       decisions.push({e,close:closes.get(e.at)!});
      }
     }
     cursor=to;await fishDelay(0,o.signal);
     if(stop?.())break;
    }
   };
   reader={guardPlus:!!rule.guardPlusVersion&&!impulseOnly,impulses:async until=>{
    await advance(Math.floor(until/STEP)*STEP);
    if(invalid.some(at=>at<until))throw Error(BOX_ADDITION_INVALID_DATA);
    return decisions.flatMap(({e})=>e.at<until&&e.guardPlus?.early_impulse_event?
      [{at:e.at,price:e.supportPrice,freshUntil:e.guardPlus.early_impulse_event.fresh_until}]:[]);
   },supports:async until=>{await advance(Math.floor(until/STEP)*STEP);return supportPoints.filter(p=>p.at<=until);},read:async(after,until,used,gain,onSkip)=>{
    const cut=Math.floor(until/STEP)*STEP;
    const reportDropped=(to:number)=>{if(onSkip)for(const d of dropped)if(d.at>after&&d.at<to&&!used.has(d.key))onSkip({at:d.at,support:d.support,reason:d.reason});};
    const eligible=(e:StructureAdditionEvidence,report?:StructureSkipReporter)=>{
     if(e.at<=after||e.at>=until||used.has(`${e.algorithm}:${e.boxId}`)||impulseOnly&&invalid.some(t=>t<=e.at))return false;
     const early=e.guardPlus?.early_impulse_event;
     return !early||impulseWindowEligible(e.at,e.supportPrice,early.available_at,early.fresh_until,o.liveAt,impulseOnly?IMPULSE_1115_POSITION_LABEL:DBL5_GUARD_PLUS_LABEL,report);
    };
    await advance(cut,()=>decisions.some(({e,close})=>eligible(e)&&(!gain||close>=gain.referencePrice*(1+gain.thresholdPct/100))));
    for(const {e,close} of decisions){
     if(!eligible(e,onSkip))continue;
     let priceGate:QualityAdditionFill['priceGate'];
     if(gain){if(!(gain.referencePrice>0)||!Number.isFinite(gain.referencePrice))throw Error('加仓涨幅基准价无效');if(close<gain.referencePrice*(1+gain.thresholdPct/100)){onSkip?.({at:e.at,support:e.supportPrice,reason:'gain',close,referencePrice:gain.referencePrice,thresholdPct:gain.thresholdPct});continue;}priceGate={...gain,basis:gain.basis??'real-average',observedPrice:close,gainPct:(close/gain.referencePrice-1)*100,confirmedAt:e.at};}
     if(invalid.some(t=>t<=e.at))throw Error(BOX_ADDITION_INVALID_DATA);
     reportDropped(e.at);
     return {at:e.at,price:NaN,scanFrom:o.entry,reading:e.supportPrice,threshold:0,direction:'>',metric:'confirmed_support',label:e.event==='IMPULSE_EARLY'?`${impulseOnly?IMPULSE_1115_POSITION_LABEL:DBL5_GUARD_PLUS_LABEL} · 首次急拉`:`${structureAlgorithmLabel(rule)} · ${structureTriggerLabel(rule)}`,featureId:impulseOnly?IMPULSE_1115_POSITION_VERSION:def.id,definitionKey:e.definitionKey,barOpenTime:e.at-STEP,structureEvidence:structuredClone(e),...(priceGate?{priceGate}:{})};
    }
    if(!impulseOnly&&invalid.some(t=>t<until))throw Error(BOX_ADDITION_INVALID_DATA);
    reportDropped(until);
   }};readers.set(key,reader);
  }
  return reader;
 };
 type Gain={referencePrice:number;thresholdPct:number;basis?:'real-average'|'cost-line'};
 const usedEvents=(previous:readonly QualityAdditionFill[])=>new Set(previous.flatMap(f=>f.structureEvidence?[`${f.structureEvidence.algorithm}:${f.structureEvidence.boxId}`]:[]));
 const read=(rule:StructureAdditionRule,after:number,end:number,previous:readonly QualityAdditionFill[],gain?:Gain,onSkip?:StructureSkipReporter)=>
  getReader(rule).read(after,end,usedEvents(previous),gain,onSkip);
 const readerFor=(rule:StructureAdditionRule)=>{validateStructureAddition(rule);return readers.get(JSON.stringify(structureAdditionIdentity(rule)));};
 const impulseRule=():StructureAdditionRule=>({...defaultStructureAddition(),trigger:'confirm',kSource:'guard',guardPlusVersion:DBL5_GUARD_PLUS_VERSION});
 return Object.assign(read,{
  confirmedImpulseWindows:(until:number)=>getReader(impulseRule(),true).impulses(until),
  impulse1115:async(after:number,end:number,previous:readonly QualityAdditionFill[],gain?:Gain,onSkip?:StructureSkipReporter)=>{
   try{return await getReader(impulseRule(),true).read(after,end,usedEvents(previous),gain,onSkip);}
   catch(error){
    if(error instanceof FishError&&['history','gap','readings','skipped'].includes(error.kind))return;
    throw error;
   }
  },
  /** 截至 until（含）每根已收盘 5 分钟线的支撑；该规则的读取器须已通过 read 建立。 */
  supports:async(rule:StructureAdditionRule,until:number):Promise<readonly StructureSupportPoint[]>=>{
   const reader=rule.guardPlusVersion?getReader(rule):readerFor(rule);return reader?reader.supports(until):[];
  },
  latestGuardPlus:async(until:number,fallback?:StructureAdditionRule)=>{
   for(const reader of readers.values()){
    if(reader.guardPlus){
     const current=(await reader.supports(until)).at(-1)?.guardPlus;
     if(current)return current;
    }
   }
   if(fallback?.guardPlusVersion)return (await getReader(fallback).supports(until)).at(-1)?.guardPlus;
  },
 });
}
