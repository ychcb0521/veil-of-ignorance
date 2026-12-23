import {isPhase,phaseDefinitions,phaseChoices} from './entryPhases';
import {DIRECTIONAL_TWO_ADX_DEF} from '@/lib/deepDig/features';
import {isMarketAdx,marketChoices} from './marketAdx';
import {readStrength,isStrength,marketDefinitions,strengthDefinition,strengthLabel} from './strengthDefinition';
import {strengthChoices} from './algorithmMetricMenu';
import {compassDraft,compassIdentity,parseCompass,type HoldingCompass,type HoldingCompassDraft} from './holdingCompass';
import { triggerFields } from './triggerCount';
import { backgroundChoices, backgroundSnapshot, defaultBackgroundConfig } from './backgroundRegistry';
import {MIRROR_HARD_STOP_STAGES_VERSION,type MirrorHardStopStage} from './qualityMirrorHardStopStages';
import {MIRROR_DEADLINE_KIND,MIRROR_DEADLINE_VERSION,MIRROR_DEADLINE_LABEL} from './qualityMirrorDeadline';
import {MIRROR_LOSS_REVIEW_KIND,MIRROR_LOSS_REVIEW_VERSION,MIRROR_LOSS_REVIEW_LABEL,MIRROR_PNL_THRESHOLD_VERSION,MIRROR_LOSS_THRESHOLD_VERSION,MIRROR_REVIEW_SCHEDULE_VERSION,MIRROR_REVIEW_ONCE_VERSION,type MirrorLossThreshold,type MirrorReviewSchedule} from './qualityMirrorLossReview';
import { usesHourlyCda } from '@/lib/cdaPeriods';
import {POST_MIRROR_PROTECTION_VERSION} from './qualityPostMirrorProtection';
import { algorithmMetricMenu } from './algorithmMetricMenu';
import { guardDistanceConfig } from './qualityAdditionVeto';
import { guardDistanceDefinition, guardDistanceSignalChoices } from './qualityGuardDistance';
import {BOX_STOP_KIND,BOX_BREAK_CHOICE,BOX_SECOND_BREAK_CHOICE,BOX_SECOND_EXIT_CHOICE,boxStopChoice,freezeBoxStop,validateBoxStop,boxStopIdentity,boxStopLabel,type BoxStopRule} from './qualityBoxStop';
/** Filter choices use the same account definitions as charts and Deep dig. */
import { ATR_PRICE_PCT_DEF, compileFeatureFormula, definitionKey, intervalOf, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import { accountFeatureDefs } from '@/lib/featureSource';
import { researchIndicatorForFeature, researchChartFormula } from '@/lib/researchIndicators';
import { shortFishHash } from './algorithm';
import type { QualityBuyFilter } from './quality';
import type { QualitySignalMetric } from './qualitySignalReadings';
import type { QualityHoldingVeto, QualityOperator } from './qualityVeto';
import { LIMITED_STATIC_DRAWDOWN_CHOICE, LIMITED_STATIC_DRAWDOWN_LABEL, LIMITED_STATIC_DRAWDOWN_VETO_VERSION, isLimitedStaticDrawdownVeto, holdingBoxStopIdentity, validateHoldingVeto, isHoldingPriceChoice, holdingPriceLabels, ADDITION_PROFIT_KIND, ADDITION_PROFIT_LABEL, PAYOFF_STOP_KIND, PAYOFF_STOP_LABEL } from './qualityVeto';
import { additionMetricTime, withAdditionMetricTime, type AdditionMetricTime } from './qualityAdditionMetric';
export interface QualityFilterChoice { key: string; featureId: string; metric: string; label: string; group: string }
// Keep explicit restricted menus restricted. The regular account catalog
// includes the default source, and frozen strength selections remain readable.
const withStrength=(defs:readonly DeepDigFeatureDef[],explicit=false)=>
  !explicit&&!defs.some(d=>d.id===DIRECTIONAL_TWO_ADX_DEF.id)?defs:
    [...defs,...[strengthDefinition,...marketDefinitions,...phaseDefinitions].filter(d=>!defs.some(v=>v.id===d.id))];
function build(definitions: readonly DeepDigFeatureDef[], originalPeriod = false) {
  const choices: QualityFilterChoice[] = [], defs = new Map<string,DeepDigFeatureDef>();
  for (const def of withStrength(definitions)) {
    if(isPhase(def.id)||isStrength(def.id)){
      defs.set(def.id,def);
      for(const {name:metric,label} of isPhase(def.id)?phaseChoices:isMarketAdx(def.id)?marketChoices(def.id):strengthChoices)
        choices.push({key:def.id+':'+metric,featureId:def.id,metric,label:def.short+' '+label,group:def.short});
      continue;
    }
    const item = researchIndicatorForFeature(def);
    try {
      const formula = item ? researchChartFormula(item,def.formula) : def.formula;
      const names = [...new Set(compileFeatureFormula(formula).program.statements.flatMap(s => s.name ? [s.name] : []))];
      defs.set(def.id,{...def,formula,interval:originalPeriod || usesHourlyCda(def) ? intervalOf(def) : '5m'});
      const preferred = item ? [item.core,`avg_${item.core}`,`avg_${item.core}_2`] : [];
      for (const metric of [...new Set([...preferred.filter(n => names.includes(n)),...names,'结果'])]) {
        const suffix = item && metric === item.core ? '原始值' : item && metric === `avg_${item.core}` ? 'avg' : item && metric === `avg_${item.core}_2` ? 'avg₂' : metric;
        choices.push({key:`${def.id}:${metric}`,featureId:def.id,metric,label:`${item?.short ?? def.short} ${suffix}`,group:item?.short ?? def.short});
      }
    } catch { /* Invalid account formulas cannot become executable filter choices. */ }
  }
  return {choices,defs};
}
export const qualityFilterChoices = (definitions: readonly DeepDigFeatureDef[] = accountFeatureDefs()): QualityFilterChoice[] => build(definitions).choices;
// UI only. Keep one catalog per period mode. Parsing and saving a rule still use build() directly.
const catalogs = new Map<boolean, ReturnType<typeof compileCatalog>>();
function compileCatalog(definitions: readonly DeepDigFeatureDef[], originalPeriod: boolean, key: string) {
  const {choices,defs}=build(definitions,originalPeriod);
  const menu = withStrength(definitions).flatMap(def=>{
    const compiled=defs.get(def.id);if(!compiled)return [];
    const own=choices.filter(c=>c.featureId===def.id);
    return algorithmMetricMenu(originalPeriod ? def : compiled,own.map(c=>({name:c.metric,label:c.label}))).flatMap(metric=>{
      const choice=own.find(c=>c.metric===metric.name);
      return choice?[{...choice,label:`${choice.group} ${metric.label}`}]:[];
    });
  });
  const rules = new Map([...defs].map(([id,{formula, interval}]) => [id, {formula, interval}]));
  return {key, rules, menu:originalPeriod ? [...menu, ...guardDistanceSignalChoices] : menu};
}
function catalog(definitions: readonly DeepDigFeatureDef[], originalPeriod: boolean) {
  const key = JSON.stringify(definitions);
  const prior = catalogs.get(originalPeriod);
  if (prior?.key === key) return prior;
  const result = compileCatalog(definitions, originalPeriod, key);
  catalogs.set(originalPeriod, result);
  return result;
}
export function qualityFilterDefinitions(definitions: readonly DeepDigFeatureDef[], originalPeriod = false) {
  const {rules} = catalog(definitions, originalPeriod);
  const result = new Map<string,DeepDigFeatureDef>();
  for (const def of withStrength(definitions)) {
    // Legacy duplicate IDs may end in an invalid definition. Preserve build's last valid row.
    if (result.has(def.id)) return build(definitions, originalPeriod).defs;
    const rule = rules.get(def.id);
    if (rule) result.set(def.id, {...def,...rule});
  }
  return result;
}
/** Only these three series can be newly selected; legacy builders above remain complete. */
export function qualityFilterMenuChoices(definitions: readonly DeepDigFeatureDef[] = accountFeatureDefs(), originalPeriod = false): QualityFilterChoice[] {
  return catalog(definitions, originalPeriod).menu.map(c => ({...c}));
}
/** 仅已接入原生 5m 执行器的安检入口可选择纵向调查。 */
export const inspectionMetricChoices = (definitions:readonly DeepDigFeatureDef[]) =>
  [...qualityFilterMenuChoices(definitions),...backgroundChoices.map(c=>{
    // Menu labels only. Legacy frozen rules keep their original label and semantics.
    if(c.metric==='bg_event_count') return {...c,label:'风险方向插针次数（兼容 · 允许短窗）'};
    if(c.metric==='bg_up_event_count') return {...c,label:'上插针次数（兼容 · 允许短窗）'};
    return c;
  })];

function metricLabel(choice:QualityFilterChoice, def:DeepDigFeatureDef){
  const config=readStrength(def);
  return config?choice.label+' · '+strengthLabel(config,choice.metric):choice.label;
}
export function makeQualityBuyFilter(choiceKey: string, direction: '<' | '>', threshold: number, enabled = true, definitions: readonly DeepDigFeatureDef[] = accountFeatureDefs()): QualityBuyFilter {
  const background = backgroundChoices.find(item=>item.key===choiceKey);
  if (background) {
    if (!Number.isFinite(threshold)) throw Error('过滤阈值须为有限数字');
    const snapshot = backgroundSnapshot(background,defaultBackgroundConfig(),threshold,direction);
    return {id:'buy-'+shortFishHash(JSON.stringify([choiceKey,direction,threshold,snapshot.definitionKey])),
      label:background.label,metric:background.metric,direction,threshold,enabled,snapshot};
  }
  const {choices,defs}=build(withStrength(definitions,isPhase(choiceKey.split(':')[0])||isStrength(choiceKey.split(':')[0]))),choice=choices.find(c=>c.key===choiceKey),def=choice&&defs.get(choice.featureId);
  if (!choice || !def) throw new Error('未知的过滤指标，请检查账号公式');
  if (!Number.isFinite(threshold)) throw new Error('过滤阈值须为有限数字');
  return { id:`buy-${shortFishHash(JSON.stringify([choiceKey,direction,threshold]))}`,label:metricLabel(choice,def),metric:choice.metric,direction,threshold,enabled,
    snapshot:metricSnapshot(choice,def,threshold,direction) };
}
function metricSnapshot(choice: QualityFilterChoice, def: DeepDigFeatureDef, threshold: number, direction: '<' | '>'): QualityBuyFilter['snapshot'] {
  return {featureId:def.id,featureShort:def.short,featureName:def.name,definitionKey:definitionKey(def),statistic:choice.metric,interval:intervalOf(def),scale:1,unit:def.id === ATR_PRICE_PCT_DEF.id ? '%' : '',threshold,direction,cutoffMs:0,average:0,cbi2:0,startAverage:0,previousAverage:0};
}
export function makeQualitySignalMetrics(choiceKeys: readonly string[], definitions: readonly DeepDigFeatureDef[]): QualitySignalMetric[] {
  if (!choiceKeys.length) return [];
  const {choices, defs} = build(withStrength(definitions,choiceKeys.some(k=>isPhase(k.split(':')[0])||isStrength(k.split(':')[0]))), true);
  return choiceKeys.map(key => {
    const distance = guardDistanceSignalChoices.find(choice => choice.key === key);
    const choice = distance ?? choices.find(choice => choice.key === key);
    const def = distance ? guardDistanceDefinition(guardDistanceConfig(distance.version,undefined,distance.timeframe).parameters)
      : choice && defs.get(choice.featureId);
    if (!choice || !def) throw Error('未知的读数算法，请检查账号公式');
    const snapshot = metricSnapshot(choice, def, 0, '>');
    if (distance) snapshot.unit = 'ATR';
    return {id:shortFishHash(JSON.stringify([key,snapshot.definitionKey,snapshot.interval])),label:metricLabel(choice,def),metric:choice.metric,snapshot};
  });
}
export const qualityFilterChoiceKey = <T extends Pick<QualityBuyFilter, 'snapshot' | 'metric'>>(f: T) => `${f.snapshot.featureId}:${f.metric}`;
export function makeQualityHoldingVeto(choiceKey:string,direction:QualityOperator,threshold:number,enabled=true,definitions:readonly DeepDigFeatureDef[]=accountFeatureDefs(),geometricMultiple=100,mirrorLossThreshold?:MirrorLossThreshold,mirrorReviewSchedule?:MirrorReviewSchedule):QualityHoldingVeto {
  if(choiceKey===MIRROR_LOSS_REVIEW_KIND){
    const loss=mirrorLossThreshold?{version:mirrorLossThreshold.version,unit:mirrorLossThreshold.unit,value:mirrorLossThreshold.value}:undefined;
    const schedule=mirrorReviewSchedule?{...mirrorReviewSchedule}:undefined;
    const version=loss?.version===MIRROR_PNL_THRESHOLD_VERSION?MIRROR_PNL_THRESHOLD_VERSION:schedule?schedule.version:loss?MIRROR_LOSS_THRESHOLD_VERSION:MIRROR_LOSS_REVIEW_VERSION;
    const v:QualityHoldingVeto={id:'veto-'+shortFishHash(JSON.stringify([version,threshold,...(loss?[loss.version,loss.unit,loss.value]:[]),...(schedule?[schedule.version,schedule.intervalHours,schedule.endHours]:[])])),label:version===MIRROR_PNL_THRESHOLD_VERSION?'未镜像盈亏定时终止':MIRROR_LOSS_REVIEW_LABEL,kind:MIRROR_LOSS_REVIEW_KIND,direction:'>=',threshold,enabled,mirrorDeadlineVersion:version,...(loss?{mirrorLossThreshold:loss}:{}),...(schedule?{mirrorReviewSchedule:schedule}:{})};validateHoldingVeto(v);return v;
  }
  if(choiceKey===MIRROR_DEADLINE_KIND){const v:QualityHoldingVeto={id:'veto-'+shortFishHash(JSON.stringify([MIRROR_DEADLINE_VERSION,threshold])),label:MIRROR_DEADLINE_LABEL,kind:MIRROR_DEADLINE_KIND,direction:'>=',threshold,enabled,mirrorDeadlineVersion:MIRROR_DEADLINE_VERSION};validateHoldingVeto(v);return v;}
  if(choiceKey===LIMITED_STATIC_DRAWDOWN_CHOICE){const v:QualityHoldingVeto={id:`veto-${shortFishHash(JSON.stringify([LIMITED_STATIC_DRAWDOWN_VETO_VERSION,direction,threshold]))}`,label:LIMITED_STATIC_DRAWDOWN_LABEL,kind:'static-drawdown',direction,threshold,enabled,limitedStaticVersion:LIMITED_STATIC_DRAWDOWN_VETO_VERSION};validateHoldingVeto(v);return v;}
  if(choiceKey===PAYOFF_STOP_KIND){const v:QualityHoldingVeto={id:`veto-${shortFishHash(JSON.stringify([choiceKey,'>=',threshold]))}`,label:PAYOFF_STOP_LABEL,kind:PAYOFF_STOP_KIND,direction:'>=',threshold,enabled};validateHoldingVeto(v);return v;}
  const risk=isHoldingPriceChoice(choiceKey),addition=choiceKey===ADDITION_PROFIT_KIND;
  const filter=risk||addition?undefined:makeQualityBuyFilter(choiceKey,direction==='<'||direction==='<='?'<':'>',threshold,enabled,definitions);
  const v:QualityHoldingVeto={id:`veto-${shortFishHash(JSON.stringify([choiceKey,direction,threshold,...(addition?[geometricMultiple]:[])]))}`,label:addition?ADDITION_PROFIT_LABEL:risk?holdingPriceLabels[choiceKey]:filter!.label,
    kind:addition?ADDITION_PROFIT_KIND:risk?choiceKey:'indicator',direction,threshold,enabled,metric:filter?.metric,snapshot:filter?.snapshot,...(addition?{geometricMultiple}: {})};
  validateHoldingVeto(v);return v;
}

export type HoldingVetoDraft=HoldingCompassDraft & {count?:string;reviewSchedule?:{version:typeof MIRROR_REVIEW_SCHEDULE_VERSION;intervalHours:string;endHours:12};lossThreshold?:{version:MirrorLossThreshold['version'];unit:MirrorLossThreshold['unit'];value:string};choice:string;direction:QualityOperator;threshold:string;enabled:boolean;activation?:typeof POST_MIRROR_PROTECTION_VERSION;mirrorStage?:MirrorHardStopStage;geometricMultiple?:string;boxStop?:BoxStopRule;time?:AdditionMetricTime;saved?:QualityHoldingVeto};
/** 【用户要求】2026-11-03 每套卖出算法的硬性终止框都默认带一条「盈亏比止盈」（不勾选、预填 5000R），用不用由用户选。 */
export const PAYOFF_STOP_DEFAULT_R='5000';
const withPayoffRow=(rows:HoldingVetoDraft[]):HoldingVetoDraft[]=>rows.some(r=>r.choice===PAYOFF_STOP_KIND)?rows:[...rows,{choice:PAYOFF_STOP_KIND,direction:'>=',threshold:PAYOFF_STOP_DEFAULT_R,enabled:false}];
export const holdingVetoDraft=(saved:QualityHoldingVeto[]=[]):HoldingVetoDraft[]=>(saved.length?saved.map(v=>({...(v.triggerCount?{count:String(v.triggerCount.n)}:{}),choice:isLimitedStaticDrawdownVeto(v)?LIMITED_STATIC_DRAWDOWN_CHOICE:v.kind===BOX_STOP_KIND&&v.boxStop?boxStopChoice(v.boxStop):v.kind==='indicator'?`${v.snapshot?.featureId}:${v.metric}`:v.kind,direction:v.direction,...compassDraft(v),enabled:v.enabled,...(v.mirrorStage?{mirrorStage:structuredClone(v.mirrorStage)}:{}),...(v.activation?{activation:v.activation}:{}),...(v.snapshot&&v.kind==='indicator'?{saved:v,time:additionMetricTime(v.snapshot)}:{}),...((v.kind===MIRROR_DEADLINE_KIND||v.kind===MIRROR_LOSS_REVIEW_KIND)?{saved:structuredClone(v)}:{}),...(v.mirrorLossThreshold?{lossThreshold:{...v.mirrorLossThreshold,value:String(v.mirrorLossThreshold.value)}}:{}),...(v.mirrorReviewSchedule?{reviewSchedule:{...v.mirrorReviewSchedule,version:MIRROR_REVIEW_SCHEDULE_VERSION,intervalHours:String(v.mirrorReviewSchedule.intervalHours??'')}}:{}),...(v.boxStop?{boxStop:structuredClone(v.boxStop)}:{}),...(v.kind===ADDITION_PROFIT_KIND?{geometricMultiple:String(v.geometricMultiple??100)}:{})})):
  [{choice:'static-drawdown',direction:'>=',threshold:'',enabled:false},{choice:'dynamic-drawdown',direction:'>=',threshold:'',enabled:false}]);
/** 方案的硬性终止框（不含各次加仓后的否决）：默认多一条不勾选的盈亏比止盈。 */
export const planHoldingVetoDraft=(saved:QualityHoldingVeto[]=[]):HoldingVetoDraft[]=>withPayoffRow(holdingVetoDraft(saved));
// 保存时按 id 去重，改阈值、周期与改次数必须保留相同的计数维度。
function editedIndicatorVetoId(d:HoldingVetoDraft, threshold:number, snapshot:QualityHoldingVeto['snapshot'], count:QualityHoldingVeto['triggerCount'], compass?:HoldingCompass) {
  return 'veto-'+shortFishHash(JSON.stringify([
    d.choice,d.direction,threshold,snapshot?.definitionKey,snapshot?.interval,...(count?[count]:[]),...compassIdentity(compass),
  ]));
}

export function parseHoldingVetoDraft(draft:HoldingVetoDraft[], definitions?:readonly DeepDigFeatureDef[]):QualityHoldingVeto[] {
  const boxChoice=(choice:string)=>[BOX_STOP_KIND,BOX_BREAK_CHOICE,BOX_SECOND_BREAK_CHOICE,BOX_SECOND_EXIT_CHOICE].includes(choice);
  const gated=(v:QualityHoldingVeto,d:HoldingVetoDraft):QualityHoldingVeto=>{const {activation:_,mirrorStage:__,...base}=v;if((d.activation||d.mirrorStage)&&base.boxStop)base.id='veto-box-'+shortFishHash(JSON.stringify(holdingBoxStopIdentity({...base,...(d.activation?{activation:d.activation}:{}),...(d.mirrorStage?{mirrorStage:d.mirrorStage}:{})})));const stageSuffix=new RegExp('-'+MIRROR_HARD_STOP_STAGES_VERSION+'-(before|after)$');base.id=base.id.replace(stageSuffix,'');const suffix='-'+POST_MIRROR_PROTECTION_VERSION;if(base.id.endsWith(suffix))base.id=base.id.slice(0,-suffix.length);const rule=d.activation?{...base,activation:d.activation,id:base.id+'-'+d.activation}:base;const staged=d.mirrorStage?{...rule,mirrorStage:structuredClone(d.mirrorStage),id:rule.id+'-'+d.mirrorStage.version+'-'+d.mirrorStage.stage}:rule;validateHoldingVeto(staged);return staged;};
  const boxes=draft.filter(d=>boxChoice(d.choice)).map(d=>{validateBoxStop(d.boxStop);if(d.choice!==boxStopChoice(d.boxStop))throw Error('支撑断裂与触价条件的执行版本不符');return gated({id:'veto-box-'+shortFishHash(JSON.stringify(boxStopIdentity(d.boxStop))),label:boxStopLabel(d.boxStop),kind:BOX_STOP_KIND,direction:'<=' as const,threshold:0,enabled:d.enabled,boxStop:freezeBoxStop(structuredClone(d.boxStop))},d);});
  draft=draft.filter(d=>!boxChoice(d.choice));
  const prepared=draft.map(d=>{
    const compass=parseCompass(d);
    if(compass&&!d.choice.includes(':'))throw Error('仅指标条件支持持仓指南针');
    if(compass?.mode==='range'){
      const value=d.direction==='>'?compass.range.min:compass.range.max;
      return {d:{...d,threshold:String(value)},compass};
    }
    return {d,compass};
  });
  if(prepared.some(({d})=>(d.enabled||d.threshold.trim())&&(!d.threshold.trim()||!Number.isFinite(Number(d.threshold)))))throw new Error('请为启用的否决条件填写有限数字阈值');
  // 没勾选、还是默认 5000R 的那条盈亏比止盈只是预留位，不存进方案（下次打开会自动补上）
  const rules = prepared.filter(({d}) => (d.enabled || d.threshold.trim()) && !(d.choice === PAYOFF_STOP_KIND && !d.enabled && d.threshold.trim() === PAYOFF_STOP_DEFAULT_R)).map(({d,compass}) => {
    const build=():QualityHoldingVeto=>{const threshold = Number(d.threshold);
    if(d.lossThreshold&&(!d.lossThreshold.value.trim()||!Number.isFinite(Number(d.lossThreshold.value))||(d.lossThreshold.version===MIRROR_LOSS_THRESHOLD_VERSION&&Number(d.lossThreshold.value)<0)))throw Error('盈亏门槛须为有限数字，旧版亏损门槛须大于或等于 0');
    if(d.lossThreshold&&d.choice!==MIRROR_LOSS_REVIEW_KIND)throw Error('亏损门槛只适用于未镜像定时检查，不能套用到其他条件');
    const loss=d.lossThreshold?{...d.lossThreshold,value:Number(d.lossThreshold.value)}:undefined;
    if(d.reviewSchedule&&!Number.isFinite(Number(d.reviewSchedule.intervalHours)))throw Error('请填写有效的判断间隔');
    if(d.reviewSchedule&&d.choice!==MIRROR_LOSS_REVIEW_KIND)throw Error('判断间隔只适用于未镜像定时检查');
    const schedule:MirrorReviewSchedule|undefined=d.reviewSchedule
      ? d.reviewSchedule.intervalHours.trim()
        ? {...d.reviewSchedule,intervalHours:Number(d.reviewSchedule.intervalHours)}
        : {version:MIRROR_REVIEW_ONCE_VERSION,intervalHours:null,endHours:12}
      : undefined;
    if(d.choice===MIRROR_DEADLINE_KIND&&d.saved){const veto={...makeQualityHoldingVeto(d.choice,d.direction,threshold,d.enabled,definitions,100,loss,schedule),mirrorDeadlineVersion:d.saved.mirrorDeadlineVersion};validateHoldingVeto(veto);return veto;}
    const saved = d.saved?.snapshot && qualityFilterChoiceKey({ snapshot:d.saved.snapshot, metric:d.saved.metric! }) === d.choice ? d.saved : undefined;
    const direction: '<' | '>' = d.direction.startsWith('<') ? '<' : '>';
    const veto = saved ? { ...saved, enabled:d.enabled, direction:d.direction, threshold,
      snapshot:{ ...saved.snapshot!, direction, threshold } }
      : makeQualityHoldingVeto(d.choice,d.direction,threshold,d.enabled,definitions,d.geometricMultiple==null?100:d.geometricMultiple.trim()?Number(d.geometricMultiple):NaN,loss,schedule);
    if (veto.kind !== 'indicator') return veto;
    if (!saved && !Object.keys(d.time ?? {}).length) return veto;
    if (saved && saved.direction === d.direction && saved.threshold === threshold &&
        JSON.stringify(d.time ?? {}) === JSON.stringify(additionMetricTime(saved.snapshot!))) return { ...saved, enabled:d.enabled };
    const timed = withAdditionMetricTime({ ...veto, metric:veto.metric!, snapshot:veto.snapshot!, direction }, d.time);
    return { ...veto, label:timed.label, snapshot:timed.snapshot,
      id:editedIndicatorVetoId(d,threshold,timed.snapshot,veto.triggerCount) };
    };
    const veto=build();
    if(veto.kind!=='indicator') return gated(veto,d);
    const {triggerCount:old,compass:previous,...plain}=veto;
    const counted=triggerFields(d.count);
    if(old?.n===counted.triggerCount?.n && !previous && !compass)return gated(veto,d);
    if(veto.id===d.saved?.id && old?.n===counted.triggerCount?.n && JSON.stringify(compassIdentity(previous))===JSON.stringify(compassIdentity(compass)))return gated(veto,d);
    return gated({...plain,...counted,...(compass?{compass}:{}),id:editedIndicatorVetoId(d,veto.threshold,veto.snapshot,counted.triggerCount,compass)},d);
  });
  return [...boxes, ...new Map(rules.map(v => [v.id, v])).values()];
}
