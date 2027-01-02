import {eventReader,type MirrorObservation} from './qualityMirrorEvent';
import {isMirrorI,EVENT_MIRROR_MODE} from './qualityMirror';
import {HoldingCompassTracker} from './holdingCompassTracker';
import {compassIdentity,type HoldingCompass} from './holdingCompass';
import {DownCrossTracker,type CrossEvidence,type DownCross} from './qualityDownCross';
import { TriggerCounts } from './triggerCount';
import {estimatePaperMirror,activationEstimate,paperActivationTrade} from './paperRecoveryPolicy';
import { DBL5_MIRROR_MODE, MIRROR_CATCHUP_LATE_MS, MIRROR_CATCHUP_V1, mirrorCatchUpFraction, type QualityMirrorMissed } from './qualityMirror';
import { dbl5SellAsBox, makeDbl5Sell } from './qualityDbl5Sell';
import {boxAdditionBlockedAt,createBoxStopReader,type BoxStopState} from './qualityBoxStop';
import {MIRROR_DEADLINE_KIND,mirrorDeadlineAt,mirrorCompletedBy} from './qualityMirrorDeadline';
import {postMirrorProtectionAt,type POST_MIRROR_PROTECTION_VERSION} from './qualityPostMirrorProtection';
import {mirrorHardStopActive,type MirrorHardStopStage} from './qualityMirrorHardStopStages';
import { qualityHistoryFrom, qualityInitializationPending } from './qualityInitialization';
import { completeZeroTradeBar, zeroTradeReadingPending } from './qualityZeroTrade';
import { isTuringCupSymbol } from '../turingCupSymbol';
/** Causal, one-minute replay of a forming indicator candle. */
import { evaluateOnBars } from '@/lib/deepDig/features';
import { createFormulaEvaluationCache } from '@/lib/deepDig/formula';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { TradeSignal } from '@/lib/signalLibrary';
import { compileFishProgram, evaluateFishProgram, strengthValues, type FishProgram } from './algorithm';
import type { FishReconstructionLoader } from './reconstruction';
import { FishError, fishDelay, validateFishBars } from './shared';
import { loadQualityScanChunk } from './qualityScanChunk';
import { formatUTC8 } from '@/lib/timeFormat';
import { activeHoldingVetoes, holdingVetoName, advanceQualityHolding, holdingVetoReading, minuteDropReading, minuteDropWindow, qualityConditionMet, qualityIntrabarStop, type QualityExitCause, type QualityHoldingPath, type QualityHoldingVeto, type QualityOperator } from './qualityVeto';

import type { QualityMirrorTakeProfit, QualityMirrorFill } from './qualityMirror';
import { ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL, staticDrawdownThresholdAt, type StaticDrawdownSellRule } from './qualityStaticDrawdownSell';

const MINUTE = 60_000;
// Only observable paths in a closed minute: open to low, then high to close.
// A high and a low alone cannot establish which came first.
function liveDropTrigger(drop:QualityTrigger):QualityTrigger{
  const rolling=drop.cause?.id==='paper-roll60-14-v1';
  return {...drop,cause:drop.cause&&{...drop.cause,id:rolling?'live-roll60-14-v1':'live-minute-exit-v1',
    label:rolling?'滚动60秒回撤超过14%（实盘全平）':'1分钟急跌保护（实盘全平）'}};
}
export function paperMinuteExit(minute:Pick<ResearchBar,'openTime'|'open'|'high'|'low'|'close'>,pct:number):QualityTrigger|undefined {
  const {openTime,open,high,low,close}=minute;
  if(![open,high,low,close,pct].every(v=>Number.isFinite(v)&&v>0)||pct>=100||low>Math.min(open,close)||high<Math.max(open,close))
    throw Error('1分钟急跌保护的行情或阈值无效');
  const factor=(100-pct)/100;
  const fromOpen=low<open*factor*(1-1e-12);
  if(!fromOpen&&!(close<high*factor*(1-1e-12)))return;
  const ref=fromOpen?open:high;
  return {at:openTime,barOpenTime:openTime,reading:100*(1-(fromOpen?low:close)/ref),fillPrice:ref*factor,fillPeak:ref,
    cause:{id:'paper-minute-exit-v1',kind:'drop-1m',label:'1分钟急跌保护（模拟全平）',direction:'>',threshold:pct}};
}
export interface QualityTrigger {
  liveMarketExit?:true;
  razorBExit?:{dropPct?:5|8;high:number;low:number;drop:number;position:number};
  holdingNetExit?:{peak:number;value:number};
  paperMemory?:{side:string;net:number};
  downCross?:CrossEvidence;
  flowExit?: import('./qualityFlow').FlowEvidence;
  readings?: { id: string; at: number; value: number }[];
  advantage?: import('./qualityAdvantage').QualityAdvantageState;
  at: number; reading: number; cause?: QualityExitCause; atOpen?:boolean;
  /** 回撤止损在这一分钟盘中触及：按止损价成交（不是下一分钟开盘价）；fillPeak 是算止损价用的峰值。 */
  fillPrice?: number; fillPeak?: number;
  /** Indicator candle being observed; its eventual close is never read. */
  barOpenTime?: number;
  /** 组合卖出：触发的是前段（分水岭前）还是后段（分水岭后）的卖出条件。 */
  stage?: 'before' | 'after';
  previous?: { at: number; reading: number };
}
const sum = (a: number | null | undefined,b: number | null | undefined) => a != null && b != null && Number.isFinite(a) && Number.isFinite(b) ? a + b : null;
export function aggregateQualityMinute(previous: ResearchBar | undefined, minute: ResearchBar, step: number): ResearchBar {
  const openTime = Math.floor(minute.openTime / step) * step;
  if (!previous || previous.openTime !== openTime) {
    if (minute.openTime !== openTime) throw new Error('形成中指标 K 线缺少起始分钟，不能补造读数');
    return { ...minute,openTime };
  }
  return { ...previous, high:Math.max(previous.high,minute.high),low:Math.min(previous.low,minute.low),close:minute.close,
    volume:previous.volume+minute.volume,quoteVolume:sum(previous.quoteVolume,minute.quoteVolume),
    takerBuyVolume:sum(previous.takerBuyVolume,minute.takerBuyVolume),takerBuyQuoteVolume:sum(previous.takerBuyQuoteVolume,minute.takerBuyQuoteVolume),
    refClose:minute.refClose };
}
let priceBase: FishProgram | undefined;
export function minuteTransport(plan: FishProgram): FishProgram {
  priceBase ??= compileFishProgram({id:'quality-intrabar-price',name:'分钟行情',short:'分钟',definition:'',formula:'C',scale:1,unit:'',positive:'1',control:'0',interval:'1m'},
    {statistic:'结果',direction:'>',threshold:0,constraints:[]});
  // The transport must supply the selected formula's inputs, including per-minute
  // BTC closes and taker amounts. The indicator itself keeps its ORIGINAL period.
  return {...priceBase,usesTaker:plan.usesTaker,compiled:{...priceBase.compiled,usesBtc:plan.compiled.usesBtc,usesAmounts:plan.compiled.usesAmounts}};
}

export interface QualityIntrabarCondition {
  eventIndex?:number;
  mirrorStage?:MirrorHardStopStage;
  activation?:typeof POST_MIRROR_PROTECTION_VERSION;
  /** Opt-in pre-entry v4: a match excludes admission instead of confirming it. */
  entryVeto?: boolean;
  plan: FishProgram; scale: number; rule: {compass?:HoldingCompass;downCross?:DownCross;triggerCount?: import('./triggerCount').Counted['triggerCount']; direction:QualityOperator;threshold:number}; cause?:QualityExitCause;
  /** 组合卖出的分段：before 只在涨幅未过分水岭时生效，after 只在之后生效；缺省 = 全程（持仓否决）。 */
  stage?: 'before' | 'after';
  closeOnly?: boolean;
}
export async function findQualityIntrabarExit(o: {
  revisedBoundaries?: boolean;
  flowExitAt?:(at:number)=>Promise<QualityTrigger|undefined>;
  matchMode?: 'all';
  /** Opt-in entry v3 only. Holding and earlier entry engines keep their original behavior. */
  zeroTradePolicy?: 'wait';
  onObservation?: (at: number, observation?: { waitingForTrade: boolean; entryBlocked?: string; entryPending?: string; readings?: QualityTrigger['readings'] }) => void;
  /** Only new entry rounds supply this gate; existing holding/entry rules are unchanged. */
  entryGate?: (at: number, minute?: ResearchBar) => Promise<{ blocked?: string; pending?: string }>;
  row: TradeSignal; plan: FishProgram; scale: number; countStage?:number; compassTracker?:HoldingCompassTracker; crossings?:DownCrossTracker; counts?:TriggerCounts; rule?: { downCross?:DownCross;triggerCount?: import('./triggerCount').Counted['triggerCount']; direction:QualityOperator;threshold:number };
  boxSell?: QualityHoldingVeto; afterBoxSell?: QualityHoldingVeto;
  staticSell?: StaticDrawdownSellRule; afterStaticSell?: StaticDrawdownSellRule;
  entry: number; since: number; end: number; resumed: boolean; load: FishReconstructionLoader; signal: AbortSignal;
  holdingStartedAt?:number;
  /** Real positions may count only exchange-reconciled checkpoint fills. */
  paperLossGuard?:boolean;
  liveDrop?:{entry:number;pct:number};
  paperRollEntry?:number;
  paperMinuteExitPct?:number;
  priorMirrorEvent?:MirrorObservation;
  actualMirrorFillOnly?:boolean;
  /** A manual position may authorize the loss exit without the associated partial sale. */
  skipEventReduction?:boolean;
  continueAfterMirrorMarker?: boolean;
  mirror?: QualityMirrorTakeProfit; mirrorFill?: QualityMirrorFill;
  /** mirror-catchup-v1：回放时刻（实时时钟）与上次回放记下的错过触价。 */
  paperRecovery?:{order?:import('./paperRecoveryPolicy').PaperMirrorOrder;remaining:number;recoveryAt?:number};
  mirrorLiveAt?: number; mirrorMissed?: QualityMirrorMissed;
  boxStopStates?:Record<string,BoxStopState>;
  conditions?: QualityIntrabarCondition[]; vetoes?: readonly QualityHoldingVeto[]; holding?:QualityHoldingPath;
  /** 组合卖出：主规则属于哪一段；switchPct = 分水岭（最高价比买入价高出的百分比）。 */
  ruleStage?: 'before' | 'after'; switchPct?: number;
  /** Mirror reductions cannot change a legacy rule's original confirmation clock. */
  ruleCloseOnly?: boolean;
  ordinaryUntil?:number;
  conditionsUntil?:number;
  /** Ordinary gain-based seller keeps the full holding peak when veto peaks reset. */
  sellerPeak?:number;
  /** Ordinary sellers only: hard vetoes never wait for this overlay. */
  confirmOrdinary?: (at:number, seller:string, met:boolean) => Promise<{ confirmed:boolean; evidence:import('./qualityAdvantage').QualityAdvantageState }>;
}): Promise<{ mirrorObservation?:MirrorObservation; openingEvent?:(price:number)=>Promise<QualityMirrorFill|{exit:QualityTrigger}|undefined>; openingBlock?: (price:number)=>Promise<string|undefined>; openingBoxBreak?: (price:number)=>Promise<QualityTrigger|undefined>; trigger?: QualityTrigger; prices: ResearchBar[]; mirrorFill?: QualityMirrorFill; mirrorMissed?: QualityMirrorMissed;boxStopStates?:Record<string,BoxStopState>;boxStopStateAt?:(at:number)=>Record<string,BoxStopState> }> {
  const {signal}=o;
  if (o.entryGate && o.matchMode !== 'all') throw Error('买前否决只用于全部条件同时满足的动态筛选');
  const waitForTrade = o.zeroTradePolicy === 'wait' && o.matchMode === 'all' && isTuringCupSymbol(o.row.symbol);
  // Check all conditions on the SAME chronological observations. Never search one
  // condition to the end and accidentally overlook an earlier veto from another.
  const inputs:QualityIntrabarCondition[]=[...[...(o.conditions??[])].sort((a,b)=>(a.cause?.id??'').localeCompare(b.cause?.id??'')),...(o.rule?[{plan:o.plan,scale:o.scale,rule:o.rule,stage:o.ruleStage,closeOnly:o.ruleCloseOnly}]:[])];
  const event=o.mirror?.enabled&&o.mirror.mode===EVENT_MIRROR_MODE&&o.mirror.event&&!o.mirrorFill
    ?eventReader(o.mirror.event,o.priorMirrorEvent,o):undefined;
  const compassTracker=o.compassTracker??new HoldingCompassTracker();
  const crossings=o.crossings??new DownCrossTracker();
  const counts = o.counts ?? new TriggerCounts();
  const streams=[];
  const deferred=(v:{activation?:string;mirrorStage?:MirrorHardStopStage})=>!!v.activation||!!v.mirrorStage;
  const initializeStream=async(s:{plan:FishProgram;start:number;history:ResearchBar[];partial?:ResearchBar;initialized:boolean},at:number)=>{
    const start=Math.floor(at/s.plan.step)*s.plan.step,from=qualityHistoryFrom(o.load,start-s.plan.warm*s.plan.step,s.plan.step);
    if(from<0)throw Error('盘中复原的公式预热历史不足');
    s.start=start;s.history=from<start?[...await o.load(o.row,from,start,s.plan,signal)]:[];
    if(from<start)validateFishBars(s.history,start,(start-from)/s.plan.step,s.plan.step);
    if(start<at){const minutes=await o.load(o.row,start,at,minuteTransport(s.plan),signal);validateFishBars(minutes,at,(at-start)/MINUTE,MINUTE);for(const b of minutes)s.partial=aggregateQualityMinute(s.partial,b,s.plan.step);}
    s.initialized=true;
  };
  // Strength is observed only on the frozen source period's close. Use the
  // reconstruction loader (and its timestamped universe), never a partial minute bar.
  const strengthReader=(plan:FishProgram)=>{
    let batch:{from:number;cut:number;bars:readonly ResearchBar[];values:Float64Array;negative?:ReturnType<typeof strengthValues>}|undefined;
    return async (at:number)=>{
      const {step}=plan;
      if(!batch||at>batch.cut||at<=batch.from){
        const cursor=at-step,from=qualityHistoryFrom(o.load,cursor-plan.warm*step,step);
        const until=Math.min(Math.floor(o.end/step)*step,cursor+500*step);
        const {bars,cut}=await loadQualityScanChunk(o.load,o.row,from,cursor,until,plan,signal);
        batch={from,cut,bars,values:evaluateFishProgram(bars,plan,undefined,o.row).average};
      }
      const length=(at-batch.from)/step;
      // Only a complete window with a zero denominator may skip this observation.
      // Missing source data and unavailable market ranks still follow the error path.
      let noNegative=false;
      if(plan.strength?.mode==='positiveRatio' && !Number.isFinite(batch.values[length-1])){
        batch.negative??=strengthValues(batch.bars,{...plan.strength,mode:'negativeSum'});
        noNegative=batch.negative[length-1]===0;
      }
      return {bars:batch.bars.slice(0,length),out:batch.values.subarray(0,length),noNegative};
    };
  };
  for(const c of inputs) {
    if (!(c.plan.step>=MINUTE) || c.plan.step%MINUTE!==0) throw new Error('盘中复原要求指标周期为整数分钟');
    const start=Math.floor(o.since/c.plan.step)*c.plan.step,from=qualityHistoryFrom(o.load,start-c.plan.warm*c.plan.step,c.plan.step);
    if(!deferred(c)&&from<0) throw new Error('盘中复原的公式预热历史不足');
    const strength=c.plan.phase||c.plan.strength?strengthReader(c.plan):undefined;
    const history=!strength&&!deferred(c)&&from<start?[...await o.load(o.row,from,start,c.plan,signal)]:[];
    if(!strength&&!deferred(c)&&from<start)validateFishBars(history,start,(start-from)/c.plan.step,c.plan.step);
    const strengthKey=c.plan.phase?[c.plan.def.id,c.plan.statisticName]:c.plan.strength?[c.plan.strength.key,c.plan.statisticName]:[];
    const compassKey=c.rule.compass?JSON.stringify([c.cause?.id,c.rule.direction,c.rule.threshold,c.rule.triggerCount?.n,
      ...compassIdentity(c.rule.compass),c.mirrorStage?.stage,c.activation,c.plan.def.id,c.plan.averageName,c.plan.step,...strengthKey]):'';
    streams.push({...c,strength,closeOnly:!!strength||c.closeOnly,compassKey,crossKey:JSON.stringify([o.countStage,c.stage,...strengthKey]),countKey:c.rule.triggerCount ? JSON.stringify([c.cause?.id??'ordinary',c.cause?undefined:o.countStage,c.stage,c.rule.direction,c.rule.threshold,c.rule.triggerCount.n,c.plan.def.id,c.plan.averageName,c.mirrorStage?.stage,c.activation,...strengthKey]) : '',start,history,initialized:!deferred(c),cache:createFormulaEvaluationCache(),partial:undefined as ResearchBar|undefined,previous:undefined as QualityTrigger['previous']});
  }
  let mirrorMissed=o.mirrorMissed;
  let holding=o.holding, mirrorFill=o.mirrorFill,sellerPeak=o.sellerPeak??holding?.peak??0;
  if(o.switchPct!=null&&!holding) throw new Error('组合卖出缺少买入价和持仓路径');
  /**
   * 是否已过分水岭：持仓中（含当前这一分钟）最高价比买入价高出 switchPct%。
   * 在每分钟收盘时判断，所以分水岭那一分钟的收盘起就按后段条件；续算时由已记下的最大涨幅还原。
   */
  const switched=()=>o.switchPct!=null&&!!holding&&Math.max(sellerPeak,holding.peak)>=holding.entry*(1+o.switchPct/100)*(1-1e-12);
  let staticPrevious: QualityTrigger['previous'] = o.resumed && holding && (o.staticSell || o.afterStaticSell)
    ? { at: o.since, reading: holdingVetoReading(holding, 'static-drawdown') } : undefined;
  const staticSellAt = (minute: ResearchBar, atOpen: boolean): QualityTrigger | undefined => {
    if (!holding || o.ordinaryUntil != null && (atOpen ? minute.openTime > o.ordinaryUntil : minute.openTime >= o.ordinaryUntil)) return;
    // A price stop belongs to the stage active at the minute's opening. The
    // current minute's high can switch stages only when that minute closes.
    const after = switched(), rule = after ? o.afterStaticSell : o.staticSell;
    if (!rule) return;
    const mirrorBoundary = rule.mirrorScopeVersion ? postMirrorProtectionAt(mirrorFill) : undefined;
    if (mirrorBoundary != null && minute.openTime >= mirrorBoundary) return;
    const threshold = staticDrawdownThresholdAt(rule, (minute.openTime - (o.holdingStartedAt ?? o.entry)) / MINUTE);
    const level = holding.entry * (1 - threshold / 100);
    const observed = atOpen ? minute.open : minute.low;
    if (![holding.entry, minute.open, observed].every(price => Number.isFinite(price) && price > 0)) {
      throw new Error('静态最大回撤止损缺少有效分钟价格');
    }
    if (!(level > 0) || observed > level * (1 + 1e-12)) return;
    const price = atOpen ? minute.open : level;
    return { at: minute.openTime, barOpenTime: minute.openTime, atOpen, reading: atOpen ? Math.max(threshold, (holding.entry - price) / holding.entry * 100) : threshold,
      fillPrice: price, fillPeak: Math.max(holding.peak, minute.open), previous: staticPrevious,
      ...(o.switchPct != null ? { stage: after ? 'after' : 'before' } : {}),
      cause: { id: rule.version, label: ORIGINAL_STATIC_DRAWDOWN_SELL_LABEL, kind: 'sell-static-drawdown', direction: '>=', threshold } };
  };
  const enabled = activeHoldingVetoes(o.vetoes);
  const deadlines=enabled.filter(v=>v.kind===MIRROR_DEADLINE_KIND).sort((a,b)=>a.threshold-b.threshold||a.id.localeCompare(b.id));
  const deadlineEntry=o.holdingStartedAt??o.entry;
  const checkDeadline=(at:number):QualityTrigger|undefined=>{
    if(o.continueAfterMirrorMarker)return;
    for(const v of deadlines){
      const deadline=mirrorDeadlineAt(deadlineEntry,v.threshold);
      if(at<deadline||mirrorCompletedBy(o.actualMirrorFillOnly?o.mirrorFill:mirrorFill,deadlineEntry,deadline))continue;
      if(o.actualMirrorFillOnly)mirrorFill=o.mirrorFill;
      return {at,reading:(at-deadlineEntry)/3_600_000,barOpenTime:at,atOpen:true,
        cause:{...phaseCause(v),mirrorDeadlineVersion:v.mirrorDeadlineVersion}};
    }
  };
  const markOnly = (rule?: { mirrorStage?: MirrorHardStopStage }) =>
    !!o.continueAfterMirrorMarker && rule?.mirrorStage?.stage === 'before';
  const ordinaryBoxSellers = [o.boxSell, o.afterBoxSell].filter(v => v !== undefined);
  const boxSellerStarts = new Map<string,number>();
  const activeBoxSellerFrom = (id: string, at: number) => {
    if (!ordinaryBoxSellers.some(v => v.id === id)) return undefined;
    if ((o.ordinaryUntil != null && at > o.ordinaryUntil) || (switched() ? o.afterBoxSell?.id : o.boxSell?.id) !== id) return null;
    const start = boxSellerStarts.get(id) ?? at;
    boxSellerStarts.set(id,start);
    return start;
  };
  const boxReader=createBoxStopReader({vetoes:[...enabled,...ordinaryBoxSellers],activeFrom:activeBoxSellerFrom,row:o.row,entry:o.entry,since:o.since,load:o.load,signal:o.signal,previous:o.boxStopStates,activationAt:()=>postMirrorProtectionAt(mirrorFill), ignoreExit: o.continueAfterMirrorMarker ? markOnly : undefined});
  const boxState=()=>ordinaryBoxSellers.length || enabled.some(v=>v.kind==='box-stop')?{boxStopStates:boxReader.states(),boxStopStateAt:boxReader.statesAt}:{};
  const risk=enabled.filter(v=>v.kind==='static-drawdown'||v.kind==='dynamic-drawdown').sort((a,b)=>a.id.localeCompare(b.id));
  const activeRisk=(at:number)=>risk.filter(v=>mirrorHardStopActive(v,mirrorFill,at) && !markOnly(v));
  const phaseCause=(v:QualityHoldingVeto)=>({...{id:v.id,label:v.mirrorStage?holdingVetoName(v):v.label,kind:v.kind,direction:v.direction,threshold:v.threshold},...(v.limitedStaticVersion?{limitedStaticVersion:v.limitedStaticVersion}:{}),...(v.mirrorStage?{mirrorStage:v.mirrorStage,...(postMirrorProtectionAt(mirrorFill)!=null?{mirrorStageBoundary:postMirrorProtectionAt(mirrorFill)}:{})}:{})});
  const drops=enabled.filter(v=>minuteDropWindow(v.kind)>0).sort((a,b)=>a.id.localeCompare(b.id));
  const dropMinutes: ResearchBar[] = [], dropPrevious = new Map<string, { at: number; reading: number }>();
  const maxDropWindow = Math.max(0, ...drops.map(v=>minuteDropWindow(v.kind)));
  if(risk.length&&!holding) throw new Error('持仓一票否决缺少买入价和回撤路径');
  const riskPrevious=new Map(risk.filter(v=>!v.mirrorStage).map(v=>[v.id,{at:o.since,reading:holdingVetoReading(holding!,v.kind as 'static-drawdown'|'dynamic-drawdown')}]));
  const checkFrom=o.resumed?o.since+MINUTE:o.entry;
  const checkRisk=(at:number,path:QualityHoldingPath|undefined):QualityTrigger|undefined=>{
    for(const v of risk) {
      if(v.mirrorStage)continue; // New phased price rules inspect current prices below, never historical worst values.
      const reading=holdingVetoReading(path!,v.kind as 'static-drawdown'|'dynamic-drawdown');
      // Inclusive percentage thresholds tolerate only floating-point roundoff.
      if(reading>=v.threshold||Math.abs(reading-v.threshold)<=Number.EPSILON*32*Math.max(1,Math.abs(reading),Math.abs(v.threshold)))return {at,reading,barOpenTime:at-MINUTE,previous:riskPrevious.get(v.id),cause:phaseCause(v)};
      riskPrevious.set(v.id,{at,reading});
    }
  };
  const checkDrop=(at:number):QualityTrigger|undefined=>{
    for(const v of drops) {
      if(!mirrorHardStopActive(v,mirrorFill,at))continue;
      const phaseEntry=v.mirrorStage?.stage==='after'?Math.max(o.entry,postMirrorProtectionAt(mirrorFill)!):o.entry;
      const value=minuteDropReading(dropMinutes,minuteDropWindow(v.kind),phaseEntry,at);
      if(!value)continue;
      const {reading,start}=value;
      // Subtraction error scales with the original prices, not the small percentage.
      const tolerance = o.revisedBoundaries!==false && reading>0
        ? Number.EPSILON*4*100 : Number.EPSILON*32*Math.max(1,reading,v.threshold);
      if(!markOnly(v)&&at>=checkFrom&&(reading>=v.threshold||Math.abs(reading-v.threshold)<=tolerance))return {at,reading,barOpenTime:start,previous:dropPrevious.get(v.id),cause:phaseCause(v)};
      dropPrevious.set(v.id,{at,reading});
    }
  };
  const check=async(at:number,minute?:ResearchBar):Promise<QualityTrigger|undefined>=>{
    if(at>=o.since){const deadline=checkDeadline(at);if(deadline)return deadline;}
    const drop=checkDrop(at);
    if(at<(o.resumed?o.since:o.entry))return;
    if(at>=checkFrom) {const trigger=checkRisk(at,holding);if(trigger)return trigger;}
    if(drop)return drop;
    const gate = await o.entryGate?.(at, minute);
    let entryBlocked = gate?.blocked;
    let entryPending = gate?.pending;
    let error:string|undefined;
    let waitingForTrade = waitForTrade && completeZeroTradeBar(minute);
    const matches: QualityTrigger[] = [], readings: NonNullable<QualityTrigger['readings']> = [];
    const after=switched();
    for(const s of streams) {
      if(s.eventIndex!=null && (!event||mirrorFill||at<checkFrom))continue;
      const activationAt=s.activation?postMirrorProtectionAt(mirrorFill):undefined;
      if(!mirrorHardStopActive(s,mirrorFill,at))continue;
      if(o.conditionsUntil!=null&&at>o.conditionsUntil)continue;
      if(s.eventIndex==null&&!s.cause&&o.ordinaryUntil!=null&&at>o.ordinaryUntil)continue;
      if(s.stage==='before'&&after||s.stage==='after'&&!after)continue;
      if(s.closeOnly && (at<=o.entry || at%s.plan.step!==0))continue;
      if(!s.strength&&!s.initialized)await initializeStream(s,at);
      // I 方案允许入场所在 5m 收盘掉榜，仅首根补读前一收盘；不能跨断档补下穿。
      const rankI=s.eventIndex===4 && isMirrorI(o.mirror?.event?.nonProfitExit);
      if(rankI&&((o.row.exchange??'binance')!=='binance'||o.row.market==='us_stock'))continue;
      let closed;
      try{closed=s.strength?await s.strength(at):undefined;}
      catch(error){
        if(rankI&&!signal.aborted&&error instanceof FishError&&(error.kind==='history'||error.kind==='gap'))continue;
        throw error;
      }
      if(rankI && closed && at-s.plan.step<=o.entry){
        const prior=closed.out.at(-2);
        if(prior!=null&&Number.isFinite(prior))event!.observe(4,at-s.plan.step,prior*s.scale,s.plan.step);
      }
      const bars=closed?.bars??(s.partial?[...s.history,s.partial]:s.history);
      const out=closed?.out??evaluateOnBars(bars,s.plan.compiled,s.plan.def,s.cache).vars.get(s.plan.averageName);
      const reading=(typeof out==='number'?out:out?.[bars.length-1]??NaN)*s.scale;
      if(!Number.isFinite(reading)) {
        if((rankI||s.plan.phase||closed?.noNegative)&&!s.entryVeto){s.previous=undefined;continue;}
        const values = typeof out === 'number' ? [out] : out ?? [], index = typeof out === 'number' ? 0 : bars.length - 1;
        if(waitForTrade && s.plan.compiled.usesAmounts && zeroTradeReadingPending(bars,values,index)) { waitingForTrade = true; continue; }
        if(!s.previous&&qualityInitializationPending(o.load,values,index)) {
          if(o.entryGate&&s.entryVeto)entryPending??=`等待否决指标初始化：${s.cause?.label ?? '指标否决'}`;
          continue;
        }
        error??=`盘中指标存在缺失读数：${o.row.symbol}，入场 ${formatUTC8(o.entry)}，观测 ${formatUTC8(at)}；不能越过缺口判断成交`;continue;
      }
      if(s.eventIndex!=null){
        event!.observe(s.eventIndex,at,reading,s.plan.step);
        s.previous={at,reading};
        continue;
      }
      // A confirmed veto closes immediately; later conditions need not also qualify or finish evaluating.
      const cross=s.rule.downCross && at>=checkFrom
        ? crossings.read(s.rule,s.crossKey,at,reading,s.closeOnly?s.plan.step:MINUTE,!!o.confirmOrdinary):undefined;
      const compass=s.rule.compass && at>=checkFrom
        ? compassTracker.read({...s.rule,compass:s.rule.compass},s.compassKey,at,reading,s.closeOnly?s.plan.step:MINUTE):undefined;
      const met=s.rule.compass?!!compass?.met:s.rule.downCross?!!cross?.evidence:(!s.rule.triggerCount||at>=checkFrom)&&counts.met(s.rule,s.countKey,at,qualityConditionMet(reading,s.rule.direction,s.rule.threshold));
      const confirmation=!s.cause&&o.confirmOrdinary&&at>=checkFrom
        ? await o.confirmOrdinary(at,JSON.stringify([s.plan.def,s.rule,s.stage,...(s.rule.downCross?[o.countStage]:[])]),met) : undefined;
      readings.push({id:s.cause?.id??'primary',at,value:reading});
      if (o.entryGate && s.entryVeto) {
        if (met) entryBlocked ??= `${s.cause?.label ?? '指标否决'}：${reading} ${s.rule.direction} ${s.rule.threshold}`;
        s.previous={at,reading};
        continue;
      }
      if(at>=checkFrom&&met&&(!confirmation||confirmation.confirmed)) {
        const cause=s.cause?{...s.cause,...(s.activation?{activation:s.activation,activationAt}:{}),...(s.mirrorStage?{mirrorStage:s.mirrorStage,...(postMirrorProtectionAt(mirrorFill)!=null?{mirrorStageBoundary:postMirrorProtectionAt(mirrorFill)}:{})}:{})}:undefined;
        const trigger:QualityTrigger={at,reading,barOpenTime:bars.at(-1)!.openTime,previous:compass?compass.previous:cross?cross.previous:s.previous,...(cross?.evidence?{downCross:cross.evidence}:{}),cause,...(s.stage?{stage:s.stage}:{}),...(confirmation?{advantage:confirmation.evidence}:{})};
        if(!markOnly(cause)) {
          if(o.matchMode!=='all')return trigger;
          matches.push(trigger);
        }
      }
      s.previous={at,reading};
    }
    if(error)throw new Error(error);
    const required = o.entryGate ? streams.filter(s=>!s.entryVeto).length : streams.length;
    if(o.matchMode==='all'&&!waitingForTrade&&!entryBlocked&&!entryPending&&required&&matches.length===required)return {...matches.at(-1)!,readings};
    if(at>=checkFrom) {
      if(o.entryGate)o.onObservation?.(at,{waitingForTrade,entryBlocked,entryPending,readings});
      else if(waitForTrade)o.onObservation?.(at,{waitingForTrade});
      else o.onObservation?.(at);
    }
  };
  const replayStart=streams.length?Math.min(...streams.map(s=>s.start)):o.since;
  // Re-read at most five past minutes on resume, solely to restore the rolling window and previous reading.
  const start=maxDropWindow?Math.min(replayStart,Math.max(o.entry,o.since-maxDropWindow*MINUTE)):replayStart,prices:ResearchBar[]=[];
  if(start===(o.resumed?o.since:o.entry)) {
    const trigger=await check(start);if(trigger)return {trigger,prices,mirrorFill,mirrorMissed,...boxState()};
  }
  const mirrorReference = o.mirror?.mode === DBL5_MIRROR_MODE && o.mirror.enabled
    ? createBoxStopReader({vetoes: (['sell-dbl5-guard','sell-dbl5-impulse'] as const).map(id =>
        dbl5SellAsBox(makeDbl5Sell(id,0,[]).rule,id)), row:o.row, entry:o.entry, since:o.entry, load:o.load, signal})
    : undefined;
  const lastLine = new Map<string, number>();
  let mirrorK: number | undefined;
  /** 固定涨幅镜像补卖时的止损线：当时生效的静态/动态回撤止损中最高的一条；没有则按原比例。 */
  const catchUpStopLine = (at: number): number | undefined => {
    let line: number | undefined;
    for (const v of activeRisk(at)) {
      const anchor = v.kind === 'static-drawdown' ? holding!.entry : v.kind === 'dynamic-drawdown' ? holding!.peak : NaN;
      const level = anchor * (1 - v.threshold / 100);
      if (Number.isFinite(level) && level > 0 && (line == null || level > line)) line = level;
    }
    return line;
  };
  const refreshMirrorReference = async (minute: ResearchBar) => {
    if (!mirrorReference || mirrorFill || !holding) return;
    const updates: {line:number; at:number}[] = [];
    await mirrorReference.read(minute,{onRawReference:(line,_atr,_buffer,at,id)=>{
      if (lastLine.get(id) === line) return;
      lastLine.set(id,line);
      updates.push({line,at:Math.max(o.entry,at)});
    }});
    updates.sort((a,b)=>a.at-b.at || Math.abs(b.line-holding!.entry)-Math.abs(a.line-holding!.entry) || a.line-b.line);
    for (const update of updates) mirrorK=update.line;
  };
  let activationTrade:Awaited<ReturnType<typeof paperActivationTrade>>;
  const mirrorAt=(minute:ResearchBar,openingOnly:boolean):QualityTrigger|undefined=>{
    if(!o.mirror?.enabled || o.mirror.mode===EVENT_MIRROR_MODE || mirrorFill || !holding || minute.openTime<o.since)return;
    const active=o.paperRecovery?.order;
    if(active){
      if(active.symbol!==(o.row.binanceSymbol??o.row.symbol))throw Error('模拟委托币种与仓位不符');
      const partial=!openingOnly && minute.openTime<active.effectiveAt && active.effectiveAt<minute.openTime+MINUTE && minute.high>=active.trigger;
      const trade=partial?activationTrade:undefined;
      const fill=trade?activationEstimate(active,trade,o.paperRecovery!.remaining):estimatePaperMirror(active,minute,openingOnly,o.paperRecovery!.remaining);
      if(!fill)return;
      mirrorFill={at:minute.openTime,...fill,gainPct:(fill.price/holding.entry-1)*100};
      mirrorMissed=undefined;
      if(enabled.some(v=>v.mirrorStage?.stage==='before'))boxReader.deactivateBefore(postMirrorProtectionAt(mirrorFill)!);
      if(fill.estimate.quantity>=o.paperRecovery!.remaining)return {at:minute.openTime,reading:mirrorFill.gainPct,barOpenTime:minute.openTime,fillPrice:fill.price,
        fillPeak:fill.price,atOpen:fill.atOpen,cause:{id:'mirror-take-profit',label:'预挂模拟镜像（无滑点估算）',kind:'mirror-take-profit',direction:'>=',threshold:mirrorFill.gainPct}};
      return;
    }
    const offline=o.paperRecovery?.recoveryAt!=null && minute.openTime < o.paperRecovery.recoveryAt;
    if(offline && (!o.mirror.catchUp || o.mirror.sellPct>=100))return;
    const dynamic = o.mirror.mode === DBL5_MIRROR_MODE;
    if (dynamic && (!(mirrorK! > 0) || mirrorK! > holding.entry)) return;
    const target=dynamic ? mirrorK!+(holding.entry-mirrorK!)/(o.mirror.sellPct/100) : holding.entry*(1+o.mirror.gainPct/100);
    const gainPct=dynamic ? (target/holding.entry-1)*100 : o.mirror.gainPct;
    const observed=openingOnly?minute.open:minute.high;
    if (!Number.isFinite(target)) throw new Error('镜像止盈价格超出可计算范围，请降低涨幅阈值');
    if (o.mirror.catchUp===MIRROR_CATCHUP_V1 && o.mirrorLiveAt!=null && o.mirror.sellPct<100) {
      // 触价分钟收盘后过久才读到：当时没有成交，只记下错过；回放到实时分钟再按现价补卖。
      if (offline || minute.openTime+MINUTE+MIRROR_CATCHUP_LATE_MS<=o.mirrorLiveAt) {
        if(!mirrorMissed&&(observed>=target||Math.abs(observed-target)<=target*1e-12))mirrorMissed={at:minute.openTime,target};
        return;
      }
      if (mirrorMissed) {
        if (!openingOnly) return;
        if (!(minute.open>target)) { mirrorMissed=undefined; return; }
        const stopLine=dynamic?mirrorK:catchUpStopLine(minute.openTime);
        const fraction=mirrorCatchUpFraction(holding.entry,stopLine,minute.open,o.mirror.sellPct);
        mirrorFill={at:minute.openTime,price:minute.open,fraction,gainPct:(minute.open/holding.entry-1)*100,atOpen:true,
          catchUp:{version:MIRROR_CATCHUP_V1,missedAt:mirrorMissed.at,target:mirrorMissed.target,...(stopLine!=null&&fraction!==o.mirror.sellPct/100?{stopLine}:{})}};
        mirrorMissed=undefined;
        if(enabled.some(v=>v.mirrorStage?.stage==='before'))boxReader.deactivateBefore(postMirrorProtectionAt(mirrorFill)!);
        return;
      }
    }
    if(observed<target && Math.abs(observed-target)>target*1e-12)return;
    const atOpen=minute.open>=target || (o.revisedBoundaries!==false && Math.abs(minute.open-target)<=target*1e-12),price=atOpen?minute.open:target;
    mirrorFill={at:minute.openTime,price,fraction:o.mirror.sellPct/100,gainPct,atOpen};
    mirrorMissed=undefined;
    if(enabled.some(v=>v.mirrorStage?.stage==='before'))boxReader.deactivateBefore(postMirrorProtectionAt(mirrorFill)!);
    if(mirrorFill.fraction===1)return {at:minute.openTime,reading:(price/holding.entry-1)*100,barOpenTime:minute.openTime,fillPrice:price,fillPeak:price,atOpen,
      cause:{id:'mirror-take-profit',label:'镜像止盈',kind:'mirror-take-profit',direction:'>=',threshold:gainPct}};
  };
  const transport=minuteTransport(o.plan);
  const partialStreams=streams.filter(s=>!s.strength);
  transport.usesTaker=partialStreams.some(s=>s.plan.usesTaker);
  transport.compiled={...transport.compiled,usesBtc:partialStreams.some(s=>s.plan.compiled.usesBtc),usesAmounts:partialStreams.some(s=>s.plan.compiled.usesAmounts)};
  let lastRollBar:ResearchBar|undefined;
  for(let cursor=start;cursor<o.end;) {
    if(signal.aborted)throw new DOMException('已暂停','AbortError');
    const {cut,bars:minutes}=await loadQualityScanChunk(o.load,o.row,cursor,cursor,Math.min(o.end,cursor+500*MINUTE),transport,signal);
    for(let i=0;i<minutes.length;i++) {
      if(signal.aborted)throw new DOMException('已暂停','AbortError');
      const minute=minutes[i],previousRollBar=lastRollBar;lastRollBar=minute;
      if(minute.openTime>=o.since) await refreshMirrorReference(minute);
      if(minute.openTime>=o.since){const deadline=checkDeadline(minute.openTime);if(deadline){prices.push(minute);return {trigger:deadline,prices,mirrorFill,mirrorMissed,...boxState()};}}
      let boxTrigger=minute.openTime>=o.since?await boxReader.read(minute):undefined;
      const seller = boxTrigger?.cause && ordinaryBoxSellers.find(v => v.id === boxTrigger?.cause?.id);
      if (boxTrigger && seller) {
        boxTrigger = {...boxTrigger, ...(o.switchPct != null ? {stage:switched() ? 'after' as const : 'before' as const} : {}),
          cause:{...boxTrigger.cause!,label:seller.boxStop?.channels ? boxTrigger.cause!.label : seller.label}};
      }
      if(o.mirror?.enabled && minute.openTime>=o.since && ![holding?.entry,minute.open,minute.high,minute.low,minute.close].every(n=>Number.isFinite(n)&&n!>0)) throw new Error('镜像止盈缺少有效的分钟价格，不能越过缺失行情模拟成交');
      if(holding&&minute.openTime>=o.since) {
        // The open is already observable. A gap through a price veto must not
        // wait another minute, and none of this candle's future H/L/C is read.
        const opening=advanceQualityHolding(holding,{...minute,high:minute.open,low:minute.open,close:minute.open});
        const trigger=checkRisk(minute.openTime,opening);
        if(trigger) {prices.push(minute);return {trigger:{...trigger,barOpenTime:minute.openTime,atOpen:true},prices,mirrorFill,mirrorMissed};}
        const openPhaseStop=qualityIntrabarStop(holding,{...minute,high:minute.open,low:minute.open,close:minute.open},activeRisk(minute.openTime).filter(v=>v.mirrorStage));
        if(openPhaseStop){prices.push(minute);return {trigger:{at:minute.openTime,barOpenTime:minute.openTime,reading:openPhaseStop.reading,fillPrice:minute.open,fillPeak:openPhaseStop.peak,atOpen:true,cause:phaseCause(openPhaseStop.veto)},prices,mirrorFill,mirrorMissed,...boxState()};}
        if(boxTrigger?.atOpen){prices.push(minute);return {trigger:boxTrigger,prices,mirrorFill,mirrorMissed,...boxState()};}
        const openSeller = staticSellAt(minute, true);
        if (openSeller) { prices.push(minute); return { trigger: openSeller, prices, mirrorFill,mirrorMissed, ...boxState() }; }
        const hadMirror=!!mirrorFill;
        if(event&&!hadMirror&&minute.openTime>=(o.paperRecovery?.recoveryAt??0)){
          const decision=await event.fill(minute,holding.entry);
          if(decision && 'exit' in decision){
            prices.push(minute);
            return {trigger:decision.exit,prices,mirrorMissed,...boxState()};
          }
          if(!o.skipEventReduction)mirrorFill=decision as QualityMirrorFill|undefined;
          if(mirrorFill&&enabled.some(v=>v.mirrorStage?.stage==='before'))boxReader.deactivateBefore(postMirrorProtectionAt(mirrorFill)!);
        }
        const openProfit=mirrorAt(minute,true);
        if(openProfit) {prices.push(minute);return {trigger:openProfit,prices,mirrorFill,mirrorMissed};}
        if(!hadMirror&&mirrorFill&&enabled.some(v=>v.mirrorStage)){
          if(boxTrigger?.cause?.mirrorStage?.stage==='before')boxTrigger=undefined;
          const openAfterStop=qualityIntrabarStop(holding,{...minute,high:minute.open,low:minute.open,close:minute.open},activeRisk(minute.openTime).filter(v=>v.mirrorStage?.stage==='after'));
          if(openAfterStop){prices.push(minute);return {trigger:{at:minute.openTime,barOpenTime:minute.openTime,reading:openAfterStop.reading,fillPrice:minute.open,fillPeak:openAfterStop.peak,atOpen:true,cause:phaseCause(openAfterStop.veto)},prices,mirrorFill,mirrorMissed,...boxState()};}
        }
        if(!hadMirror&&mirrorFill&&enabled.some(v=>(v.activation||v.mirrorStage?.stage==='after')&&v.kind==='box-stop')){
          const armed=await boxReader.read(minute,{onlyActivated:true});
          if(armed?.atOpen){prices.push(minute);return {trigger:armed,prices,mirrorFill,mirrorMissed,...boxState()};}
          if(armed&&(!boxTrigger||armed.at<boxTrigger.at||armed.at===boxTrigger.at&&(armed.fillPrice??0)>(boxTrigger.fillPrice??0)))boxTrigger=armed;
        }
        // 开盘没越线：盘中碰到回撤止损价就按止损价卖出，不等这一分钟收完
        const stop=qualityIntrabarStop(holding,minute,activeRisk(minute.openTime));
        const priceSeller = staticSellAt(minute, false);
        const live=o.actualMirrorFillOnly?o.liveDrop:undefined;
        const rollEntry=o.actualMirrorFillOnly?(live?.pct===15?live.entry:undefined):o.paperRollEntry;
        const minutePct=o.actualMirrorFillOnly?(live&&live.pct!==15&&minute.openTime>=live.entry?live.pct:undefined):o.paperMinuteExitPct;
        if(rollEntry!==undefined && minute.openTime+MINUTE>rollEntry){
          const at=minute.openTime;
          let peak=minute.high;
          if(at>rollEntry){
            const prev=previousRollBar??(await o.load(o.row,at-MINUTE,at,transport,signal))[0];
            if(prev?.openTime!==at-MINUTE||!(prev.high>0))throw Error('滚动60秒缺少前一分钟行情');
            peak=Math.max(peak,prev.high);
          }
          if(minute.low<peak*.86*(1-1e-12)){
            const {rollingExit}=await import('./rollingExit');
            const drop=await rollingExit(o.row.binanceSymbol??o.row.symbol,at,rollEntry,Math.max(priceSeller?.fillPrice??0,stop?.price??0,boxTrigger?.fillPrice??0),signal);
            if(drop){prices.push(minute);return {trigger:live?liveDropTrigger(drop):drop,prices,mirrorFill,mirrorMissed,...boxState()};}
          }
        }else if(minutePct!==undefined){
          const drop=paperMinuteExit(minute,minutePct);
          const other=Math.max(priceSeller?.fillPrice??0,stop?.price??0,boxTrigger?.fillPrice??0);
          if(drop&&(!other||(drop.fillPeak===minute.open&&drop.fillPrice!>other))){
            prices.push(minute);
            return {trigger:live?liveDropTrigger(drop):drop,prices,mirrorFill,mirrorMissed,...boxState()};
          }
        }
        if (priceSeller && priceSeller.fillPrice! > Math.max(stop?.price ?? 0, boxTrigger?.fillPrice ?? 0)) {
          prices.push(minute);
          return { trigger: priceSeller, prices, mirrorFill,mirrorMissed, ...boxState() };
        }
        if(stop && !(boxTrigger?.fillPrice!=null && boxTrigger.fillPrice>stop.price)) {
          prices.push(minute);
          const v=stop.veto;
          return {trigger:{at:minute.openTime,reading:stop.reading,barOpenTime:minute.openTime,previous:riskPrevious.get(v.id),fillPrice:stop.price,fillPeak:stop.peak,
            cause:phaseCause(v)},prices,mirrorFill,...(v.mirrorStage?boxState():{})};
        }
      }
      // A stop wins when high/low ordering is unknown; an observable opening fill is already settled.
      if(boxTrigger?.fillPrice!=null){prices.push(minute);return {trigger:boxTrigger,prices,mirrorFill,mirrorMissed,...boxState()};}
      const order=o.paperRecovery?.order;
      if(order && !mirrorFill && minute.openTime>=o.since && minute.openTime<order.effectiveAt && order.effectiveAt<minute.openTime+MINUTE && minute.high>=order.trigger){
        if(order.symbol!==(o.row.binanceSymbol??o.row.symbol))throw Error('模拟委托币种与仓位不符');
        activationTrade=await paperActivationTrade(order,signal);
      }
      const mirrorTrigger=mirrorAt(minute,false);
      if(mirrorTrigger) {prices.push(minute);return {trigger:mirrorTrigger,prices,mirrorFill,mirrorMissed};}
      if(boxTrigger?.cause?.mirrorStage?.stage==='before'&&!mirrorHardStopActive(boxTrigger.cause,mirrorFill,boxTrigger.at))boxTrigger=undefined;
      for(const s of streams){
        if(s.strength)continue;
        if(deferred(s)){if(!mirrorHardStopActive(s,mirrorFill,minute.openTime+MINUTE))continue;if(!s.initialized)await initializeStream(s,minute.openTime);}
        if(minute.openTime>=s.start)s.partial=aggregateQualityMinute(s.partial,minute,s.plan.step);
      }
      if(minute.openTime>=o.since) {prices.push(minute);if(holding){holding=advanceQualityHolding(holding,minute);sellerPeak=Math.max(sellerPeak,minute.high);}}
      if(drops.length&&minute.openTime>=o.entry) {dropMinutes.push(minute);while(dropMinutes.length>maxDropWindow)dropMinutes.shift();}
      const at=minute.openTime+MINUTE;
      if (holding && minute.openTime >= o.since && (o.staticSell || o.afterStaticSell)) {
        staticPrevious = { at, reading: holdingVetoReading(holding, 'static-drawdown') };
      }
      const trigger=boxTrigger??await check(at,minute)??(o.flowExitAt ? await o.flowExitAt(at) : undefined);
      if(trigger) {if(minutes[i+1])prices.push(minutes[i+1]);return {trigger,prices,mirrorFill,mirrorMissed,...boxState()};}
      for(const s of streams)if(s.partial&&at%s.plan.step===0) {s.history.push(s.partial);s.partial=undefined;}
      if(i%20===19)await fishDelay(0,signal);
    }
    cursor=cut;
    for(const s of streams)if(!o.load.turingInitialization&&s.history.length>s.plan.warm+500) {s.history=s.history.slice(-s.plan.warm);s.cache=createFormulaEvaluationCache();}
    await fishDelay(0,signal);
  }
  // Consult the same armed price protections on the first trade. Keep their
  // speculative state out of the closed-minute checkpoint.
  const openingBlock = async (price:number) => {
    const tick={openTime:o.end,open:price,high:price,low:price,close:price,volume:0,takerBuyVolume:null};
    await refreshMirrorReference(tick);
    const box=await boxReader.read(tick,{openingOnly:true});
    if(box?.atOpen || boxAdditionBlockedAt(boxReader.states())!=null)return '开盘触发箱体保护';
    if(checkDeadline(o.end) || staticSellAt(tick,true) || holding && (
      checkRisk(o.end,advanceQualityHolding(holding,tick)) ||
      qualityIntrabarStop(holding,tick,activeRisk(o.end).filter(v=>v.mirrorStage))))return '开盘触发持仓止损或限时退出';
    const previousMirror=mirrorFill;
    mirrorAt(tick,true);
    if(previousMirror!==mirrorFill)return '开盘镜像减仓优先';
  };
  // 【用户要求】2026-12-08 DBL-5 防守线断裂立马执行：红叉在 5 分钟收盘即已确认，实盘不再等下一根 1 分钟收完才发出卖出。
  // 只返回原生红叉事件（单次断裂，或二次断裂的第二次）；成交时刻与价格仍是该分钟开盘，与原逐分钟回放一致。
  const openingBoxBreak = async (price:number):Promise<QualityTrigger|undefined> => {
    const tick={openTime:o.end,open:price,high:price,low:price,close:price,volume:0,takerBuyVolume:null};
    const box=await boxReader.read(tick,{openingOnly:true});
    return box?.cause?.boxBreakEvidence && box.at===o.end ? box : undefined;
  };
  const openingEvent=event&&!mirrorFill&&holding ? async(price:number)=>{
    const tick={openTime:o.end,open:price,high:price,low:price,close:price,volume:0,takerBuyVolume:null};
    const candidate=await event.fill(tick,holding!.entry);
    return candidate && !await openingBlock(price)?candidate:undefined;
  }:undefined;
  return {prices,mirrorFill,mirrorMissed,...boxState(),openingBlock,openingBoxBreak,openingEvent,mirrorObservation:event?.snapshot()};
}
