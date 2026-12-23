import { orderedAdmissionEvents } from './preEntryThreeStage';
import {createEntryEvidenceWriter,recordEntryStop,recordEntryRestart,type EntryProcessReading} from './preEntryExclusionProcess';
import {createEntryLongDrawdownReader} from './preEntryLongDrawdown';
import {createVersionedEntryStallTurnReader} from './preEntryStallTurnRule';
import {preEntryWindowLoader} from './preEntryWindowLoader';
import { automaticPreEntryWindow, isAutomaticPreEntryRound, type PreEntryRun, type PreEntryRecord } from './preEntryMonitor';
import type { FishReconstructionLoader } from './reconstruction';
import { qualityMetricPlan, type QualityProgress, qualityGroupId, qualityMembers } from './quality';
import { stricterAdditionThreshold } from './qualityAddition';
import { planVersionChanges } from './qualityPlanVersions';
import { withTuringInitialization, TURING_SCREENING_INITIALIZATION_VERSION } from './qualityInitialization';
import { validateTuringPreEntryPlan, validateTuringScreeningMetrics } from './qualityTuringPlan';
import { createPreEntryMarketReader, expressionResult, type EntryConditionReading } from './preEntryMarketReader';
import { expressionConditions, validatePreEntryThreeStage, PRE_ENTRY_THREE_STAGE_VERSION, PRE_ENTRY_SIGNAL_ANCHOR_VERSION, usesTrackedGate, usesSignalTimeGate, type EntryMarketCondition, type EntrySellRule } from './preEntryThreeStage';
import { createPreEntryGuardReader, type EntryGuardEvent } from './preEntryGuardEvent';
import { createPreEntryGate, preEntryGuardWarmBars } from './preEntryGate';
import { emptyPreEntryConditions, hasPreEntryVetoes } from './preEntryConditions';
import { compileFishProgram, type FishProgram } from './algorithm';
import { minuteTransport } from './qualityIntrabar';
import { loadQualityScanChunk } from './qualityScanChunk';
import { FishError } from './shared';
import { screeningTimeSlice } from './screeningYield';
import { formatUTC8 } from '../timeFormat';
import { completeZeroTradeBar } from './qualityZeroTrade';
import { isTuringCupSymbol } from '../turingCupSymbol';
import { qualityMonitorTimeLabels, qualitySignalTime } from './qualityAdmissionTime';
import type { TradeSignal } from '../signalLibrary';
import type { ResearchBar } from '../deepRsa/window';

const M=60000;
export interface EntryStageResult { status:'pass'|'blocked'|'pending'; reason?:string }
export interface EntrySignalGateEvidence extends EntryStageResult {
  signalAt: number;
  at: number;
  readings: EntryProcessReading[];
}
type DetectorGroup = {
  config: { match: 'all' | 'any' };
  conditions: EntryMarketCondition[];
};

function decideNecessary(required: EntryMarketCondition[], detectorGroups: DetectorGroup[], readings: ReadonlyMap<string, EntryConditionReading>): EntryStageResult {
  const notMet = required.find(f => readings.get(f.id)?.met === false);
  const unknown = required.find(f => readings.get(f.id)?.met == null);
  let detectorBlocked: string | undefined, detectorPending: string | undefined;
  for (const group of detectorGroups) {
    if (!group.conditions.length) {
      detectorBlocked ??= '原信号没有所选探测算法，必要资格不满足';
      continue;
    }
    const values = group.conditions.map(f => readings.get(f.id)?.met);
    const passed = group.config.match === 'all' ? values.every(v => v === true) : values.some(v => v === true);
    if (!passed) {
      if (values.includes(undefined)) detectorPending ??= '等待原探测算法及其约束读数';
      else detectorBlocked ??= '原探测门槛提高条件未满足';
    }
  }
  if (notMet || detectorBlocked) return { status: 'blocked', reason: detectorBlocked ?? notMet!.label + ' 未满足' };
  if (unknown || detectorPending) return { status: 'pending', reason: detectorPending ?? readings.get(unknown!.id)?.pending };
  return { status: 'pass' };
}

function updateSellerConfirmation(seller: EntrySellRule, at: number, readings: ReadonlyMap<string, EntryConditionReading>,
  confirmations: Map<string, { count: number; lastAt?: number }>) {
  const met = expressionResult(seller.expression, readings), state = confirmations.get(seller.id) ?? { count: 0 };
  if (at % (seller.confirmation.minutes * M) === 0 && state.lastAt !== at) {
    state.count = met === true ? state.count + 1 : 0;
    state.lastAt = at;
  }
  confirmations.set(seller.id, state);
  return { met, confirmed: met === true && state.count >= seller.confirmation.samples };
}

function entryMinuteTransport(plans: FishProgram[]) {
  const price = compileFishProgram({id:'three-stage-minutes',name:'筛选分钟',short:'分钟',definition:'',formula:'C',scale:1,unit:'',positive:'1',control:'0',interval:'1m'},{statistic:'结果',direction:'>',threshold:0,constraints:[]});
  const transport = minuteTransport(price);
  transport.usesTaker = plans.some(plan => plan.usesTaker);
  transport.compiled = {...transport.compiled, usesBtc: plans.some(plan => plan.compiled.usesBtc), usesAmounts: plans.some(plan => plan.compiled.usesAmounts)};
  return transport;
}

async function readSignalGate(row: TradeSignal, signalAt: number, required: EntryMarketCondition[], detectorGroups: DetectorGroup[],
  load: FishReconstructionLoader, signal: AbortSignal, availableStart: number | undefined, availableEnd: number): Promise<EntrySignalGateEvidence> {
  const at = Math.floor(signalAt / M) * M;
  const pending = (reason: string): EntrySignalGateEvidence => ({ signalAt, at, status: 'pending', reason, readings: [] });
  if (!(at > 0) || at > availableEnd) return pending('缺少信号时点的已收盘分钟');
  const conditions = [...required, ...detectorGroups.flatMap(group => group.conditions)];
  if (!conditions.length) return { signalAt, at, ...decideNecessary(required, detectorGroups, new Map()), readings: [] };
  const plans = new Map<EntryMarketCondition, ReturnType<typeof qualityMetricPlan>>();
  if (availableStart != null && !load.turingInitialization && conditions.some(condition => {
    const metric = qualityMetricPlan(condition.snapshot, condition.metric);
    plans.set(condition, metric);
    const {plan} = metric;
    return Math.floor(at / plan.step) * plan.step - plan.warm * plan.step < availableStart;
  })) return pending('信号时点行情不足以完成必要条件预热');

  // A signal-time gate has no subsequent observation stream. Count over the
  // last 24 observations including the signal, never the formula warm-up.
  const countStart=(condition:EntryMarketCondition)=>at-23*(condition.timing==='closed'?(plans.get(condition)??qualityMetricPlan(condition.snapshot,condition.metric)).plan.step:M);
  const readers = await Promise.all(conditions.map(condition => createPreEntryMarketReader({
    condition, metricPlan: plans.get(condition), row, since: condition.triggerCount?countStart(condition):at, origin: availableStart ?? 0, load, signal,
  })));
  const transport = entryMinuteTransport(readers.map(reader => reader.plan));
  const earliest = Math.min(at - M, ...readers.filter(reader => reader.condition.triggerCount||reader.condition.timing === 'intrabar').map(reader => reader.start));
  const from = load.turingInitialization?.version === TURING_SCREENING_INITIALIZATION_VERSION
    ? Math.max(earliest,load.turingInitialization.startMs) : earliest;
  let minute: ResearchBar | undefined;
  for (let cursor = from; cursor < at;) {
    const chunk = await loadQualityScanChunk(load, row, cursor, cursor, Math.min(at, cursor + 500 * M), transport, signal);
    await Promise.all(readers.filter(r=>r.plan.phase||r.plan.strength).map(r=>r.preload(chunk.cut)));
    for (const bar of chunk.bars) {
      for (const reader of readers) {
        reader.push(bar);
        const t=bar.openTime+M;
        if(reader.condition.triggerCount&&t>=countStart(reader.condition)&&t<at)reader.read(t,bar);
      }
      minute = bar;
    }
    cursor = chunk.cut;
  }
  if (!minute) return pending('缺少信号时点的已收盘分钟');
  const readings = readers.map(({ condition, read }) => ({
    ...read(at, minute!), label: condition.label, threshold: condition.threshold, direction: condition.direction,
  }));
  return { signalAt, at, ...decideNecessary(required, detectorGroups, new Map(readings.map(reading => [reading.id, reading]))), readings };
}
/**
 * v5 记录：first＝必要条件+加仓否决，second＝卖出/硬终止，third＝防守线新事件。
 * v6 重排后：zero＝必要条件，first＝防守线新事件，second＝排除段（加仓否决+卖出+硬终止），third 不再写入。
 * 两种记录都读同一结构，展示层按版本的 `zero` 是否存在区分。
 */
export interface EntryStageEvidence {
  attempt?:{index:number;startedAt:number};
  admission?:{join:'any'|'all';met:string[];skipped?:true};
  at:number; zero?:EntryStageResult; first:EntryStageResult; second:EntryStageResult; third?:EntryStageResult;
  state:'waiting-data'|'zero-blocked'|'first-blocked'|'second-blocked'|'waiting-guard'|'matched';
  event?:EntryGuardEvent; line?:number; regime?:string;
  readings:EntryConditionReading[];
}
/** v6：⓪ 必要条件 → ① 防守线新事件 → ② 排除段。三者仍在同一分钟同时求值，只改记录与展示的优先级。 */
export function decideThreeStageV6(at:number,zero:EntryStageResult,second:EntryStageResult,guard:{event?:EntryGuardEvent;line?:number;regime?:string},waiting=false):EntryStageEvidence {
  const first:EntryStageResult=guard.event?{status:'pass'}:{status:'pending',reason:'等待新的原生防守线事件'};
  const state:EntryStageEvidence['state']=waiting?'waiting-data':zero.status==='blocked'?'zero-blocked':zero.status==='pending'?'waiting-data':second.status==='blocked'?'second-blocked':second.status==='pending'?'waiting-data':guard.event?'matched':'waiting-guard';
  return {at,zero,first,second,state,...guard,readings:[]};
}
export function decideThreeStage(at:number,first:EntryStageResult,second:EntryStageResult,guard:{event?:EntryGuardEvent;line?:number;regime?:string},waiting=false):EntryStageEvidence {
  const third:EntryStageResult=guard.event?{status:'pass'}:{status:'pending',reason:'等待新的原生防守线事件'};
  const state=waiting?'waiting-data':first.status==='blocked'?'first-blocked':first.status==='pending'?'waiting-data':second.status==='blocked'?'second-blocked':second.status==='pending'?'waiting-data':guard.event?'matched':'waiting-guard';
  return {at,first,second,third,state,...guard,readings:[]};
}
export function decideThreeStageV7(at:number,zero:EntryStageResult,second:EntryStageResult,guard:{event?:EntryGuardEvent;line?:number;regime?:string},met:string[],waiting=false,skipAdmission=false,join:'any'|'all'='any',pending?:string):EntryStageEvidence {
 const first:EntryStageResult=skipAdmission?{status:'pass',reason:'已跳过事件准入'}:met.length?{status:'pass',reason:'准入满足：'+met.join('、')}:{status:'pending',reason:pending??'等待任一准入算法满足'};
 const state:EntryStageEvidence['state']=waiting?'waiting-data':zero.status==='blocked'?'zero-blocked':zero.status==='pending'?'waiting-data':second.status==='blocked'?'second-blocked':second.status==='pending'?'waiting-data':first.status==='pass'?'matched':'waiting-guard';
 return {at,zero,first,second,state,...guard,readings:[],admission:{join,met,...(skipAdmission?{skipped:true as const}:{})}};
}
export const entryStageText=(e:EntryStageEvidence)=>e.state==='matched'?'三阶同刻通过，已进入入选库'+(e.admission?'；准入：'+e.admission.met.join('、'):''):e.state==='zero-blocked'?'⓪ 必要条件排除：'+e.zero?.reason:e.state==='first-blocked'?(e.zero?'① 防守线排除：'+e.first.reason:'一阶排除：'+e.first.reason):e.state==='second-blocked'?(e.zero?'② 排除门槛：':'二阶排除：')+e.second.reason:e.state==='waiting-data'?'等待数据：'+(e.zero?.status==='pending'?e.zero.reason:e.first.status==='pending'?e.first.reason:e.second.status==='pending'?e.second.reason:'零成交读数恢复中'):e.admission?(e.first.reason??'等待任一准入算法满足'):'等待新防守线';

export async function collectPreEntryThreeStage(task:PreEntryRun,baseLoad:FishReconstructionLoader,now:number,signal:AbortSignal,onProgress:(p:QualityProgress)=>void,
  bounds?:{start?:(symbol:string)=>Promise<number|undefined>;end?:(symbol:string)=>Promise<number>}) {
  let done=0;
  const timeSlice=screeningTimeSlice(signal);
  for(const original of task.records){
    const pause=timeSlice();if(pause)await pause;
    if(signal.aborted)throw new DOMException('已暂停','AbortError');
    if(['matched','unmatched','warming'].includes(original.status)){onProgress({done:++done,total:task.records.length,current:original.sample.source.symbol});continue;}
    let record={...original,exclusionProcess:original.exclusionProcess??{version:1 as const,startedAt:original.cursor,...(original.cursor>original.startTime?{partialBefore:original.cursor}:{}),entries:[]}};
    const writer = createEntryEvidenceWriter();
    const publish=(patch:Partial<PreEntryRecord>)=>{
      writer.release();
      record={...record,...patch,updatedAt:Date.now()};
      if(patch.status&&patch.status!=='scanning'&&patch.status!=='queued')record={...record,exclusionProcess:recordEntryStop(record.exclusionProcess!,patch.status,patch.entryTimeBasis === 'signal' ? record.cursor : patch.matchedAt??record.cursor,patch.detail??'筛选状态变化')};
      task.onRecord(record);
    };
    try{
      if(!Number.isFinite(task.round.hours)||task.round.hours<0||task.round.hours>8784)throw Error('筛选时长无效');
      if(!(record.startTime>0)||!Number.isFinite(record.cursor))throw Error('缺少有效筛选起点');
      const selected=task.round.plans?.find(p=>p.id===record.planId);
      if(!selected)throw Error('缺少本轮冻结的三阶筛选方案');
      if(planVersionChanges(selected).length)throw Error('三阶方案的冻结版本或参数已变化，请保留本轮');
      const config=selected.preEntryThreeStage;validatePreEntryThreeStage(config);
      validateTuringPreEntryPlan(selected);
      // 已存 v5 方案继续按 v5 顺序产出证据；新方案走 v6（⓪ 必要条件 → ① 防守线 → ② 排除段）。
      const retry=config.observationBasis==='retry-origin-v2';
      const signalGate=usesSignalTimeGate(config.version);
      const requiredEnabled = config.steps?.required !== false;
      const admissionEnabled = config.steps?.admission !== false;
      const useGateTime = config.version === PRE_ENTRY_SIGNAL_ANCHOR_VERSION && !admissionEnabled;
      const exclusionEnabled = config.steps?.exclusion !== false;
      const trackedPath=usesTrackedGate(config.version) && config.requiredPaths?.tracking;
      if((retry || usesSignalTimeGate(task.round.engine) || task.round.engine==='pre-entry-three-stage-v7') && config.version!==task.round.engine)throw Error('重筛轮次与冻结方案版本不符，不能混用');
      if(retry&&task.round.hours<=0)throw Error('否决重筛须设置有限总时限');
      const v6=config.version===PRE_ENTRY_THREE_STAGE_VERSION||retry;
      const row={...record.sample.source,timeMs:now},start=await bounds?.start?.(row.symbol),availableEnd=await bounds?.end?.(row.symbol)??now;
      const initializedLoad=selected.initialization?withTuringInitialization(baseLoad,row.symbol,start??NaN,selected.initialization):baseLoad;
      const liveWindow = isAutomaticPreEntryRound(task.round) ? automaticPreEntryWindow(task.round, record, now, availableEnd) : undefined;
      const end=liveWindow?.end??record.endTime??Math.floor(Math.min(now,availableEnd,task.round.hours?record.startTime+task.round.hours*3600000:Infinity)/M)*M;
      const hardVetoes=exclusionEnabled ? config.hardVetoes : [];
      const hardIndicators:EntryMarketCondition[]=hardVetoes.filter(v=>v.enabled&&v.kind==='indicator').map(v=>({id:'hard:'+v.id,...(v.triggerCount?{triggerCount:v.triggerCount}:{}),label:v.label,metric:v.metric!,snapshot:v.snapshot!,enabled:true,direction:v.direction,threshold:v.threshold,timing:'intrabar'}));
      const required=requiredEnabled ? config.required.filter(f=>f.enabled) : [];
      const sellers=exclusionEnabled ? config.sellRules.filter(r=>r.enabled) : [];
      const originals=Object.values(record.sample.readings??Object.fromEntries(qualityMembers(record.sample.source).map(f=>[qualityGroupId(f),f])));
      const detectorGroups=(requiredEnabled ? config.detectors??[] : []).map(d=>({config:d,conditions:originals.filter(f=>!d.featureId||f.featureId===d.featureId).map((f,i):EntryMarketCondition=>{
        const direction=f.direction??'>';
        return {id:d.id+':'+i,label:(f.featureShort??f.featureName??'原探测算法')+' 探测值',metric:'capture',snapshot:f,enabled:true,direction,threshold:d.stricterPct===0?f.threshold:stricterAdditionThreshold(f.threshold,direction,d.stricterPct),timing:'closed',originalDetector:{constraints:f.constraints??[],...(f.range&&d.stricterPct===0?{useOriginalRange:true}:{})}};
      })}));
      const necessaryConditions = [...required,...detectorGroups.flatMap(group => group.conditions)];
      if (selected.initialization === TURING_SCREENING_INITIALIZATION_VERSION) {
        validateTuringScreeningMetrics(detectorGroups.flatMap(group => group.conditions));
      }
      const anchorLabel=task.round.timeBasis?qualityMonitorTimeLabels[task.round.timeBasis]:'原信号时间';
      const signalAt = task.round.timeBasis ? record.startTime : qualitySignalTime(record.sample.source);
      if (useGateTime && !(Number.isFinite(signalAt) && signalAt > 0)) throw Error('缺少有效原信号时间');
      const hasNecessary = required.length > 0 || detectorGroups.length > 0;
      const dynamicOnly = useGateTime && hasNecessary && !!trackedPath && config.requiredPaths?.static === false;
      let tracking = dynamicOnly;
      if (signalGate && hasNecessary && !dynamicOnly) {
        const gate = record.signalGate ?? await readSignalGate(row,signalAt,required,detectorGroups,initializedLoad,signal,start,Math.min(now,availableEnd))
          .catch(error => {
            if (!trackedPath || signal.aborted || !(error instanceof FishError) || error.kind !== 'gap') throw error;
            return {signalAt,at:Math.floor(signalAt/M)*M,status:'pending' as const,reason:'信号时点行情有缺口',readings:[]};
          });
        record = { ...record, signalGate: gate };
        tracking = !!trackedPath && gate.status !== 'pass';
        if (gate.status !== 'pass' && !tracking) {
          publish({ status: gate.status === 'blocked' ? 'unmatched' : 'warming', endTime: end,
            detail: '⓪ 信号时点必要条件：' + (gate.reason ?? '读数不可用') });
          continue;
        }
      }
      const admissionAlgorithms=retry&&admissionEnabled?config.admission!.algorithms.filter(c=>c.enabled):[],admissionIds=new Set(admissionAlgorithms.map(c=>c.id));
      const conditions=[...(signalGate&&!tracking?[]:necessaryConditions),...sellers.flatMap(r=>expressionConditions(r.expression).filter(c=>c.enabled)),...hardIndicators,...admissionAlgorithms];
      // Equivalent to find(): even a legacy duplicate ID resolves to its first condition.
      const conditionById = new Map(conditions.slice().reverse().map(c => [c.id, c]));
      const warmPlans=conditions.map(c=>({c,...qualityMetricPlan(c.snapshot,c.metric)}));
      const firstConfig={...emptyPreEntryConditions(),entryVetoes:exclusionEnabled ? config.additionVetoes : []};
      const secondConfig={...emptyPreEntryConditions(),hardVetoes:hardVetoes.filter(v=>v.kind!=='indicator')};
      const fixedMinute = useGateTime && !tracking ? Math.floor(signalAt / M) * M : undefined;
      const readyAt=fixedMinute??(tracking||start==null||selected.initialization?record.startTime:Math.max(record.startTime,
        ...warmPlans.filter(({c})=>!retry||!admissionIds.has(c.id)).map(({plan})=>Math.ceil(start/plan.step)*plan.step+plan.warm*plan.step),
        ...(preEntryGuardWarmBars(firstConfig)?[Math.ceil(start/300000)*300000+preEntryGuardWarmBars(firstConfig)*300000]:[])));
      const scanEnd = fixedMinute ?? end;
      const load=v6&&task.round.hours>0?preEntryWindowLoader(initializedLoad,scanEnd):initializedLoad;
      const sellerStarts = new Map(fixedMinute == null ? [] : sellers.map(seller => {
        const period = seller.confirmation.minutes * M;
        return [seller.id, Math.floor(fixedMinute / period) * period - (seller.confirmation.samples - 1) * period];
      }));
      const conditionStarts = new Map(fixedMinute == null ? [] : sellers.flatMap(seller => expressionConditions(seller.expression)
        .map(condition => [condition.id, sellerStarts.get(seller.id)!] as const)));
      publish({status:'scanning',endTime:end});
      if (fixedMinute == null && liveWindow?.waiting && end <= Math.max(readyAt, record.cursor)) {
        publish({status:'queued',detail:'等待下一根已收盘分钟线'});
        continue;
      }
      if (fixedMinute != null && (signalAt > now || fixedMinute > end)) {
        publish({status:liveWindow?.waiting?'queued':'warming',detail:'原信号时点的已收盘行情尚不可用'});
        continue;
      }
      if(readyAt>end){publish({status:'warming',detail:'行情不足以完成三阶条件预热，未判定入选'});continue;}
      if (fixedMinute != null && !conditions.length && !hasPreEntryVetoes(firstConfig) && !hasPreEntryVetoes(secondConfig)
        && !(exclusionEnabled && (config.longDrawdown?.enabled || config.stallTurn?.enabled))) {
        const evidence = decideThreeStageV7(signalAt,
          {status:'pass', ...(!requiredEnabled ? {reason:'已跳过必要条件'} : {})},
          {status:'pass', ...(!exclusionEnabled ? {reason:'已跳过排除检查'} : {})}, {}, [], false, true,config.admission?.combination?.join);
        publish({status:'matched',cursor:signalAt,matchedAt:signalAt,entryTimeBasis:'signal',threeStage:evidence,detail:'已入选 · 跳过事件准入，采用'+anchorLabel});
        continue;
      }
      const readers=await Promise.all(warmPlans.map(async metricPlan=>{
        const {c:condition,plan}=metricPlan;
        const available=retry&&(tracking||admissionIds.has(condition.id))&&start!=null&&!selected.initialization?Math.max(readyAt,Math.ceil(start/plan.step)*plan.step+plan.warm*plan.step):readyAt;
        const since = fixedMinute == null ? readyAt : (conditionStarts.get(condition.id) ?? fixedMinute)
          - (condition.triggerCount?23*(condition.timing==='closed'?plan.step:M):0);
        if(available<=readyAt)return {...await createPreEntryMarketReader({condition,metricPlan,row,since,origin:record.startTime,load,signal}),prepare:undefined};
        // One slow OR branch must not postpone a ready guard/other algorithm.
        // Construct its reader only when the required history is in the past.
        let active:Awaited<ReturnType<typeof createPreEntryMarketReader>>|undefined,origin=record.startTime;
        return {condition,plan,start:available,preload:(cut:number)=>active?.preload(cut),async prepare(at:number,cut:number){
          if(!active&&at>=available) {
            active=await createPreEntryMarketReader({condition,metricPlan,row,since:available,origin,load,signal});
            await active.preload(cut);
          }
        },push(minute:Parameters<NonNullable<typeof active>['push']>[0]){active?.push(minute);},read(at:number,minute:Parameters<NonNullable<typeof active>['read']>[1]):EntryConditionReading{return active?.read(at,minute)??{id:condition.id,at,pending:'等待准入算法预热'};},trim(){active?.trim();},resetObservationOrigin(at:number){origin=at;active?.resetObservationOrigin(at);}};
      }));
      const firstGate=exclusionEnabled ? createPreEntryGate({conditions:firstConfig,start:record.startTime,row,load,signal,availableStart:start,allowEmptyObservation:fixedMinute!=null}) : undefined;
      const secondGate=exclusionEnabled ? createPreEntryGate({conditions:secondConfig,start:record.startTime,row,load,signal,latchHardStops:signalGate,allowEmptyObservation:fixedMinute!=null}) : undefined;
      const guardReader:(at:number)=>Promise<{event?:EntryGuardEvent;line?:number;regime?:string}>=admissionEnabled&&(!retry||config.admission!.guardEnabled)?createPreEntryGuardReader({config,row,start:record.startTime,load,signal}):async()=>({});
      const confirmations=new Map<string,{count:number;lastAt?:number}>();
      const activeAdmissions = new Set<string>();
      const admissionJoin = config.admission?.combination?.join ?? 'any';
      const intersection = admissionJoin === 'all' && config.admission
        ? orderedAdmissionEvents(config.admission).filter(c => c ? c.enabled : config.admission!.guardEnabled) : [];
      const lead = intersection[0];
      const followers = intersection.slice(1);
      const followerIds = new Set(followers.flatMap(c => c ? [c.id] : []));
      const deferred = readers.filter(reader => reader.prepare);
      const sellerReaders = new Map(fixedMinute == null ? [] : sellers.map(seller => {
        const ids = new Set(expressionConditions(seller.expression).map(c => c.id));
        return [seller, readers.filter(reader => ids.has(reader.condition.id))] as const;
      }));
      const regularReaders = readers.filter(r => !followerIds.has(r.condition.id));
      const readerById = new Map(readers.map(r => [r.condition.id, r]));
      let pastMarketExclusion: { at: number; reason: string } | undefined;
      const longDrawdown=exclusionEnabled&&retry&&config.longDrawdown?.enabled?createEntryLongDrawdownReader({condition:config.longDrawdown,row,load,signal,availableStart:start}):undefined;
      // Independent history and recovery lock survive observation retries.
      const stallTurn=exclusionEnabled&&config.stallTurn?.enabled?createVersionedEntryStallTurnReader({condition:config.stallTurn,row,load,signal,availableStart:start}):undefined;
      let attempt=1,observationStart=record.startTime;
      const necessaryById = new Map(necessaryConditions.map(condition => [condition.id,condition]));
      const resumeAt=original.cursor;
      let lastPaint=0,matched=false,gateFinished=false;
      const transport=entryMinuteTransport(readers.map(r=>r.plan));
      const firstDecision = fixedMinute == null ? Math.floor(readyAt / M) * M : Math.min(fixedMinute, ...sellerStarts.values());
      const replayStart=Math.max(load.turingInitialization?.startMs??0,tracking ? start??0 : 0,Math.min(firstDecision-M,...readers.map(r=>r.start)));
      for(let cursor=replayStart;cursor<scanEnd&&!matched&&!gateFinished;){
        let requestedCut=Math.min(scanEnd,cursor+500*M);
        let chunk:Awaited<ReturnType<typeof loadQualityScanChunk>>;
        for(;;){
          try{chunk=await loadQualityScanChunk(load,row,cursor,cursor,requestedCut,transport,signal);break;}
          catch(error){
            if(signal.aborted||!(error instanceof FishError)||error.kind!=='gap'||requestedCut-cursor<=M)throw error;
            // A future gap must not hide a valid earlier event on any market.
            requestedCut=cursor+Math.max(1,Math.floor((requestedCut-cursor)/M/2))*M;
          }
        }
        await Promise.all(readers.filter(r=>r.plan.phase||r.plan.strength).map(r=>r.preload(chunk.cut)));
        for(const minute of chunk.bars){
          // Resume replays used to bypass the paint/yield branch below. Yield
          // independently of publishing, including warmup and already-saved time.
          const pause=timeSlice();if(pause)await pause;
          if(signal.aborted)throw new DOMException('已暂停','AbortError');
          const at=minute.openTime+M;
          if (deferred.length) await Promise.all(deferred.map(r => r.prepare!(at,chunk.cut)));
          readers.forEach(r=>r.push(minute));
          if (fixedMinute != null && at < fixedMinute) {
            for(const reader of readers)if(reader.condition.triggerCount&&at>=(conditionStarts.get(reader.condition.id)??fixedMinute)-23*(reader.condition.timing==='closed'?reader.plan.step:M))reader.read(at,minute);
            for (const seller of sellers) {
              if (at < sellerStarts.get(seller.id)! || at % (seller.confirmation.minutes * M) !== 0) continue;
              const readings = new Map(sellerReaders.get(seller)!.map(r => [r.condition.id, r.read(at, minute)] as const));
              updateSellerConfirmation(seller, at, readings, confirmations);
            }
            continue;
          }
          if(at<readyAt||fixedMinute==null&&at<=record.startTime)continue;
          let guard: Awaited<ReturnType<typeof guardReader>> = admissionJoin === 'all' && lead ? {} : await guardReader(at);
          const readings = regularReaders.map(r=>({...r.read(at,minute),label:r.condition.label}));
          const map = new Map(readings.map(r=>[r.id,r]));
          const zeroTrade = isTuringCupSymbol(row.symbol)&&completeZeroTradeBar(minute);
          let qualification: EntryStageResult = {status:'pass',...(!requiredEnabled?{reason:'已跳过必要条件'}:{})};
          if (tracking && (!record.trackedGate || at<record.trackedGate.at)) {
            const gate = decideNecessary(required,detectorGroups,map);
            if (!record.trackedGate && gate.status==='pass' && !zeroTrade) {
              const readings = [...necessaryById].flatMap(([id,condition]) => {
                const reading = map.get(id);
                return reading ? [{...reading,threshold:condition.threshold,direction:condition.direction,...(condition.range?{range:condition.range}:{})}] : [];
              });
              record = {...record,trackedGate:{signalAt,at,status:'pass',readings}};
            } else {
              qualification = {status:'pending',reason:gate.reason ? '必要条件继续追踪 · '+gate.reason : '等待必要条件读数'};
            }
          }
          // v10 starts counting indicator events only after the necessary gate passes.
          // Keep earlier versions' event consumption and resume behavior intact.
          const observeAdmission = retry && admissionEnabled && ((!signalGate && admissionJoin !== 'all') || !zeroTrade)
            && (!config.steps || qualification.status === 'pass');
          const indicatorEvents = observeAdmission ? admissionAlgorithms.filter(condition => {
            const met = map.get(condition.id)?.met;
            if (!signalGate && admissionJoin !== 'all') return met === true;
            if (met === false) activeAdmissions.delete(condition.id);
            if (met !== true || activeAdmissions.has(condition.id)) return false;
            activeAdmissions.add(condition.id);
            return true;
          }) : [];
          let metAdmission = observeAdmission && qualification.status === 'pass'
            ? [...(guard.event ? ['原生防守线新事件'] : []), ...indicatorEvents.map(condition => condition.label)] : [];
          let admissionPending: string | undefined;
          let admissionIndicatorIds = indicatorEvents.map(c => c.id);
          if (admissionJoin === 'all' && admissionEnabled) {
            const label = (event: typeof lead) => event?.label ?? '原生防守线新事件';
            const triggered = observeAdmission && qualification.status === 'pass' && (lead ? indicatorEvents.includes(lead) : !!guard.event);
            if (triggered) {
              for (const follower of followers) {
                if (follower) {
                  const reading = {...readerById.get(follower.id)!.read(at,minute), label:follower.label};
                  readings.push(reading);
                  map.set(follower.id,reading);
                  if (reading.met === true) continue;
                } else {
                  guard = await guardReader(at);
                  if (guard.event) continue;
                }
                admissionPending = label(lead)+' 已触发，同刻未满足：'+label(follower);
                break;
              }
            }
            const passed = triggered && !admissionPending;
            metAdmission = passed ? intersection.map(label) : [];
            admissionIndicatorIds = passed ? intersection.flatMap(c => c ? [c.id] : []) : [];
            admissionPending ??= '等待首位事件触发：'+label(lead);
          }
          const candidate = (!signalGate && admissionJoin !== 'all') || qualification.status === 'pass' && !zeroTrade
            && (!admissionEnabled || metAdmission.length > 0)
            && (!useGateTime || !tracking || record.trackedGate?.at === at);
          // v8 checks historical rules only at a candidate time. The readers
          // rebuild the intervening history through that minute's close.
          const firstGateResult = candidate && firstGate ? await firstGate(at,minute) : {};
          const secondGateResult = candidate && secondGate ? await secondGate(at,minute) : {};
          const longResult = candidate ? await longDrawdown?.(at,minute) : undefined;
          const stallResult = candidate ? await stallTurn?.(at,minute) : undefined;
          const observations: EntryConditionReading[] = readings;
          if (longResult?.reading) observations.push(longResult.reading);
          if (stallResult?.readings) observations.push(...stallResult.readings);
          const necessary:EntryStageResult=signalGate?qualification:decideNecessary(required,detectorGroups,map);
          const first:EntryStageResult=firstGateResult.blocked?{status:'blocked',reason:firstGateResult.blocked}:necessary.status==='blocked'?necessary:firstGateResult.pending?{status:'pending',reason:firstGateResult.pending}:necessary;
          // v6 的 ⓪ 只留指标与探测门槛：加仓共用否决已挪进 ② 排除段，不能在这里提前判 block。
          const zero:EntryStageResult=v6?necessary:first;
          let sellerHit:string|undefined,sellerPending:string|undefined;
          for(const seller of sellers){
            const {met,confirmed}=updateSellerConfirmation(seller,at,map,confirmations);
            if(met==null)sellerPending??='等待完整卖出读数：'+seller.label;
            if(confirmed)sellerHit??=seller.label+' 完整成立';
          }
          const hardHit=hardIndicators.find(f=>map.get(f.id)?.met===true),hardUnknown=hardIndicators.find(f=>map.get(f.id)?.met==null);
          // Conditions with no independent lookback use this observation's
          // elapsed minutes. Confirmations still advance even without a candidate.
          if (signalGate && !zeroTrade && (hardHit || sellerHit)) pastMarketExclusion ??= { at, reason: hardHit?.label ?? sellerHit! };
          const historicalHit = pastMarketExclusion && (pastMarketExclusion.at === at
            ? pastMarketExclusion.reason : `${pastMarketExclusion.reason} · 历史触发于 ${formatUTC8(pastMarketExclusion.at)}`);
          const second:EntryStageResult=!candidate?{status:'pass'}:secondGateResult.blocked||historicalHit||hardHit||sellerHit?{status:'blocked',reason:secondGateResult.blocked??historicalHit??hardHit?.label??sellerHit}:secondGateResult.pending||sellerPending||hardUnknown?{status:'pending',reason:secondGateResult.pending??sellerPending??map.get(hardUnknown!.id)?.pending}:{status:'pass'};
          // v6：加仓共用否决属于排除段，与卖出／硬终止并列。
          const gateBlocked=firstGateResult.blocked;
          const baseExclusion:EntryStageResult=v6&&gateBlocked?{status:'blocked',reason:gateBlocked}:second.status==='blocked'?second:second.status==='pending'||firstGateResult.pending?{status:'pending',reason:second.status==='pending'?second.reason:firstGateResult.pending}:{status:'pass'};
          const exclusion:EntryStageResult=!exclusionEnabled?{status:'pass',reason:'已跳过排除检查'}:stallResult?.blocked?{status:'blocked',reason:stallResult.blocked}:longResult?.blocked?{status:'blocked',reason:longResult.blocked}:baseExclusion.status==='blocked'?baseExclusion:stallResult?.pending?{status:'pending',reason:stallResult.pending}:longResult?.pending?{status:'pending',reason:longResult.pending}:baseExclusion;
          const waiting=zeroTrade||observations.some(r=>r.zeroTrade&&(admissionIds.has(r.id)?!metAdmission.length:candidate));
          const decisionAt = fixedMinute != null ? signalAt : at;
          const evidence={...(retry?decideThreeStageV7(decisionAt,zero,exclusion,guard,metAdmission,waiting,!admissionEnabled,admissionJoin,admissionPending):v6?decideThreeStageV6(at,zero,exclusion,guard,waiting):decideThreeStage(at,first,second,guard,waiting)),readings:observations,...(retry?{attempt:{index:attempt,startedAt:observationStart}}:{})};
          const restart=retry&&!useGateTime&&candidate&&!waiting&&at<end&&(zero.status==='blocked'||exclusion.status==='blocked');
          // Rebuild past attempt transitions even during resume replay. Native
          // guard history stays continuous: a rejected event can never reappear.
          if(restart){
            firstGate?.restart(at);secondGate?.restart(at);confirmations.clear();readers.forEach(r=>r.resetObservationOrigin(at));
            pastMarketExclusion = undefined;
            observationStart=at;attempt++;
          }
          // Replaying up to the persisted cursor restores locks and confirmation
          // counts; it cannot admit or duplicate a previously observed event.
          if(fixedMinute==null&&at<=resumeAt)continue;
          record={...record,cursor:decisionAt,threeStage:evidence,exclusionProcess:writer.append(record.exclusionProcess!,{...evidence,readings:observations.map(r=>{const condition=conditionById.get(r.id);return {...r,...(admissionIds.has(r.id)?{role:'admission' as const}:{}),...(condition?{threshold:condition.threshold,direction:condition.direction,...(condition.range?{range:condition.range}:{})}:{})};})}, admissionIndicatorIds),readings:observations.filter(r=>r.value!=null).map(r=>({key:r.id,at:r.at,value:r.value!}))};
          if(waiting&&at>(record.zeroTradeWait?.lastAt??-Infinity))record.zeroTradeWait={count:(record.zeroTradeWait?.count??0)+1,firstAt:record.zeroTradeWait?.firstAt??at,lastAt:at};
          if(v6){if(evidence.state==='zero-blocked'||evidence.state==='first-blocked'||evidence.state==='second-blocked')record.lastVeto={at:decisionAt,reason:evidence.state==='zero-blocked'?evidence.zero!.reason!:evidence.state==='first-blocked'?evidence.first.reason!:evidence.second.reason!,count:(record.lastVeto?.count??0)+1};}
          else if(first.status==='blocked'||second.status==='blocked')record.lastVeto={at,reason:first.status==='blocked'?first.reason!:second.reason!,count:(record.lastVeto?.count??0)+1};
          if(guard.event&&evidence.state!=='matched')record.missedGuard={count:(record.missedGuard?.count??0)+1,event:guard.event,reason:entryStageText(evidence)};
          if(retry){
            record.retry={version:'retry-origin-v2',attempt,startedAt:observationStart};
            if(restart)record.exclusionProcess=recordEntryRestart(record.exclusionProcess!,at,attempt,end);
          }
          if(evidence.state==='matched'){
            const match = useGateTime ? { matchedAt: decisionAt, entryTimeBasis: fixedMinute != null ? 'signal' as const : 'tracked' as const } : { matchedAt: at };
            const detail = useGateTime ? (fixedMinute != null ? '已入选 · 跳过事件准入，采用'+anchorLabel : '已入选 · 跳过事件准入，采用动态门槛首次达标时间')
              : config.steps ? (admissionEnabled ? '已入选 · 事件准入：'+metAdmission.join('、') : '已入选 · 已跳过事件准入')
              : signalGate ? `新事件通过排除检查，已入选；准入：${metAdmission.join('、')}` : entryStageText(evidence);
            publish({status:'matched',...match,detail});matched=true;break;
          }
          if (useGateTime && (fixedMinute != null || candidate)) {
            publish({status:evidence.state==='waiting-data'?'warming':'unmatched',detail:entryStageText(evidence)});
            gateFinished=true;
            break;
          }
          if(performance.now()-lastPaint>=150){lastPaint=performance.now();publish({detail:entryStageText(evidence)+' · '+formatUTC8(at)});onProgress({done,total:task.records.length,current:row.symbol});}
        }
        if(matched||gateFinished)break;
        cursor=chunk.cut;readers.forEach(r=>r.trim());const pause=timeSlice();if(pause)await pause;
      }
      if (!matched && !gateFinished && liveWindow?.waiting) publish({status:'queued',cursor:end,detail:'等待后续已收盘行情'});
      else if(!matched&&!gateFinished)publish({status:'unmatched',cursor:end,detail:tracking&&!record.trackedGate?'截止前必要条件未全部满足':record.threeStage?entryStageText(record.threeStage)+(config.steps?'；本轮无通过所选步骤的候选':signalGate?'；本轮无通过排除检查的新事件':'；本轮未出现三阶同刻通过'):'本轮无可判断时点'});
    }catch(error){
      if(signal.aborted){publish({status:'paused',detail:'已暂停，继续时恢复本轮三阶条件和历史状态'});throw error;}
      publish({status:'error',detail:error instanceof Error?error.message:'三阶筛选失败'});
    }finally{onProgress({done:++done,total:task.records.length,current:record.sample.source.symbol});}
  }
}
