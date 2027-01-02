import {isPhase,phaseDefinitions,phaseChoices,phaseReader,type PhaseTarget} from './entryPhases';
import {marketSeries,marketUnit,isMarketAdx,type MarketAdxSettings} from './marketAdx';
import {rankingLimits,readStrength,STRENGTH_ID,strengthLabel} from './strengthDefinition';
import {cumulativeStrength,rankChange,type StrengthMode,type StrengthRank} from './cumulativeStrength';
import { ROLLING_RETURN_ID, returnLabel } from './rollingReturn';
import { directionalTwoAdxHistory } from '../directionalTwoAdx';
import { priceVadxHistory } from '../priceVadx';
import { smoothAdxHistory } from '../smoothAdxHistory';
import { dbl5CaptureLines, isDbl5CaptureLine } from './dbl5Capture';
import { STAR_EVIDENCE_DEFS, refineStarReadings, isStarEvidence } from './starEvidence';
import { DURATION_VERSION, durationMs, POINT_CROSSING_VERSION, hasOriginAge, originPassesAt, originSeries, validateOrigin, type OriginCrossing, type OriginTrace, crossingEvents, validateCrossing, type Crossing } from './crossing';
import { requiredCount } from './triggerCount';
import { B8_ID, B8_FORMULA } from './b8Capture';
import { TREND_D_EACH_BAR_ID, trendDThresholds } from './trendD';
import { dbl5ProfileForFeature } from '@/lib/dbl5m';
import {dbl5FieldUnit} from '@/lib/dbl5m';
import {guardPlusFieldUnit,type Dbl5GuardPlusRow} from '@/lib/dbl5GuardPlus';
/** Fishing composes a program; all numerical evaluation stays in Deep dig's engine. */
import { roundBarInputs, ATR_PRICE_PCT_DEF, compileFeatureFormula, evaluateOnBars, featureWindowMs, intervalOf, halfLifeOf, avgHoursOf, featureParams, definitionKey, SERIES_VARIABLES, PARAM_VARIABLES, type DeepDigFeatureDef, type CompiledFeature } from '@/lib/deepDig/features';
import { evaluateProgramVars, parseFormula, programHistoryBars, evaluateProgram, type Program, type Value } from '@/lib/deepDig/formula';
import { intervalMs } from '@/lib/deepRsa/marketData';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { TradeSignal } from '@/lib/signalLibrary';
import { coreProgram, featureCoreName } from '@/lib/featureSource';
import { formatUTC8 } from '@/lib/timeFormat';
import { FISH_MAX_HISTORY_BARS } from './shared';
export interface FishConstraint { id: string; text: string; enabled: boolean }
import {withinCaptureLimit,captureLimitExpression,encodeFishRange,type FishRange} from './thresholdRange';
export const FISH_STATE_HOLD = { threshold: 0.55, hours: 6 } as const;
export const FISH_STATE_HOLD_ROUTES = [FISH_STATE_HOLD, { threshold: 0.66, hours: 3 }] as const;
export const FISH_STATE_HOLD_TEXT = 'S > 0.55 连续至少 6 小时，或 S > 0.66 连续至少 3 小时';
/** Apply S's admission rule to its raw series in both BTC modes. */
export const fishStateHold = (featureId: string, statistic: string | undefined, direction: string) =>
  (featureId === 'state' || featureId === 'state-no-btc-v1') && statistic === 'state' && direction === '>' ? FISH_STATE_HOLD : undefined;
/**
 * 一套捕捞算法：所选序列 statistic 直接与阈值比较（不再在外面套 avg）。
 * 【用户要求】2026-10-19：「去除最外层的 avg」——要均值就在 Deep dig 公式里写一行（如 avg_CBI2 = avg(CBI2, 24)）再选它，
 * 与原来「选 CBI2、外层 avg 24h」逐位相同，且不会再出现「均值的均值」。H 只为读旧设置保留，不参与计算。
 */
export interface TrendEvidenceSettings {
  version: 'trend-evidence-v1'|'trend-evidence-v2';
  mode: 'and'|'or'|'at-least';
  required: number;
  algorithms: (import('./intersection').FishAlgorithmInput & {intrabar?:'adx-signal-v1'|'price-addend-signal-v1'})[];
  fingerprint:string;
}
export interface TrendEvidenceResult {
  routes:string;
  at:number;
  fingerprint:string;
  required:number;
  passed:number;
  exclusion?:string;
  error?:string;
  items:{featureId:string;statistic:string;cut:number;value?:number;ok:boolean;error?:string;rule:string}[];
}
export interface FishAlgorithmSettings { originCrossing?:OriginCrossing; crossing?:Crossing; triggerCount?: import('./triggerCount').Counted['triggerCount'];  trendEvidence?:TrendEvidenceSettings; razor?:import('./captureRazors').RazorPlan & {fingerprint:string}; range?:FishRange; statistic?: string; /** @deprecated 旧版外层 avg 的小时数，已不参与计算 */ H?: number; direction: '>' | '<'; threshold: number; constraints: FishConstraint[] }
export const FISH_PRESETS = [
  { name: '多周期为正', lines: [24,12,6,3,1].map(h=>`avg(X,${h}) > 0`) },
  { name: '短期强于长期', lines: ['avg(X,1)>=avg(X,3) and avg(X,3)>=avg(X,6) and avg(X,6)>=avg(X,12) and avg(X,12)>=avg(X,24)'] },
  { name: '正值占比', lines: ['avg(X > 0, 6) >= 0.7'] },
  { name: '均值上行', lines: ['avg(X,3) > ago(avg(X,3),3)'] },
  { name: '当前值为正', lines: ['X > 0'] },
  { name: '成交额门槛', lines: ['rsum(Q, 24) >= 20000000'] },
];
export const normalizeConstraint = (s: string) => s.trim().replace(/\s+/g,' ');
export function shortFishHash(text: string): string {
  let a=2166136261,b=5381;
  for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b,33)^text.charCodeAt(i);}
  return `${(a>>>0).toString(36)}${(b>>>0).toString(36)}`;
}
export const constraintFingerprint = (texts: readonly string[]) => shortFishHash(texts.map(normalizeConstraint).join(';'));
/** 旧记录（外层 avg H 小时）键里第三段是 H；现在没有外层 avg，第三段写「=」，两种口径的记录不会互相去重。 */
export const fishAlgorithmKey = (id: string,H: number|undefined,direction: string,threshold: number,key: string,statistic = '结果',range?:FishRange) => `${id}|${statistic}|${H===undefined?'=':H}|${direction}|${range?encodeFishRange(range.min,range.max):threshold}|${key}`;
export interface FishStatistic { name: string; label: string }
/** The evaluator preserves scalar/series types, including aliases and scalar function calls. */
export function fishStatistics(def: DeepDigFeatureDef): FishStatistic[] {
  const base=compileFeatureFormula(def.formula), vars=evaluateOnBars([],base,def).vars,lines=def.formula.split(/\r?\n/);
  const named=new Map<string,string>();
  for(const st of base.program.statements)if(st.name&&st.name!=='结果'&&vars.get(st.name) instanceof Float64Array){
    const comment=lines[st.line-1]?.split('#').slice(1).join('#').trim();
    named.set(st.name,comment?`${st.name} · ${comment}`:st.name);
  }
  const lastName=base.program.statements.at(-1)?.name;
  return [{name:'结果',label:lastName&&lastName!=='结果'?`结果 · ${lastName}`:'结果'},...Array.from(named,([name,label])=>({name,label}))];
}
type Node = Program['statements'][number]['expr'];
const renameX = (n: Node,name: string): Node => n.k==='var'&&n.name==='X'?{...n,name}:n.k==='un'?{...n,a:renameX(n.a,name)}:n.k==='bin'?{...n,a:renameX(n.a,name),b:renameX(n.b,name)}:n.k==='call'?{...n,args:n.args.map(a=>renameX(a,name))}:n;
export function parseFishConstraint(def: DeepDigFeatureDef,text: string): Program {
  const base=compileFeatureFormula(def.formula);
  const known=new Set([...SERIES_VARIABLES.map(v=>v.name),...PARAM_VARIABLES.flatMap(p=>[p.name,p.alias]),...base.program.statements.flatMap(s=>s.name?[s.name]:[]),'X']);
  if(/[\r\n]/.test(text))throw new Error('每条约束只能写一行布尔式');
  const p=parseFormula(text,known);
  if(p.statements.length!==1||p.statements[0].name!==null)throw new Error('请写一条条件式，不要赋值或引用其他特征值');
  return p;
}
/** EMA / Wilder have infinite memory. Add a conservative convergence tail ONLY for fishing history planning.
 * The evaluated program and Deep dig formulas are never changed. 32 half-lives leaves < 2.4e-10 seed weight.
 */
function convergenceHistory(program: Program,params: Record<string,number>,minutes: number): number {
  const constants:Record<string,Value>={...params},history=new Map<string,number>();
  const isConstant=(n:Node):boolean=>n.k==='num'||(n.k==='var'?Number.isFinite(constants[n.name] as number):n.k==='un'?isConstant(n.a):n.k==='bin'?isConstant(n.a)&&isConstant(n.b):n.args.every(isConstant));
  const scalar=(expr:Node)=>{if(!isConstant(expr))return NaN;try{const v=evaluateProgram({statements:[{name:null,expr,line:1}],inputs:new Set()},constants,{barMinutes:minutes});return typeof v==='number'?v:NaN;}catch{return NaN;}};
  const depth=(n:Node):number=>{
    if(n.k==='num')return 0;if(n.k==='var')return history.get(n.name)??0;
    if(n.k==='un')return depth(n.a);if(n.k==='bin')return Math.max(depth(n.a),depth(n.b));
    const inherited=Math.max(0,...n.args.map(depth)),arg=(i:number,fallback=NaN)=>n.args[i]?scalar(n.args[i]):fallback;
    const hours=(i:number,fallback=NaN)=>Math.max(1,Math.ceil(arg(i,fallback)*60/minutes));
    let extra=0;
    if(n.name==='net_drawdown_v1'||n.name==='net_percentile_v1')extra=hours(1)+hours(2)-2;
    else if(['avg','sd','median','mad','rscale','zscore','rsum'].includes(n.name))extra=hours(1)-1;
    else if(['full','peak','sma','sum','highest','lowest','msum'].includes(n.name))extra=arg(1)-1;
    else if(n.name==='wsum')extra=arg(2)-1;
    else if(n.name==='prev')extra=arg(1,1);
    else if(n.name==='ago')extra=hours(1);
    else if(n.name==='beta')extra=hours(2)-1;
    else if(n.name==='retain')extra=(n.args.length===6?Math.max(1,Math.ceil(48*60/minutes)):hours(4,48))-1;
    else if(n.name==='ema')extra=32*hours(1);
    else if(n.name==='volume_memory'||n.name==='volume_abundance'||n.name==='volume_efficiency'||n.name==='momentum_adx'||n.name==='directional_two_adx'||n.name==='two_adx_return')extra=directionalTwoAdxHistory(arg(4),arg(5))+(n.name==='volume_memory'?arg(9)-1:0);
    else if(n.name==='price_vadx')extra=priceVadxHistory(arg(2),arg(3));
    else if(n.name==='smooth_volume_adx'||n.name==='smooth_volume_adx3'){
      const index=n.name==='smooth_volume_adx'?4:5;
      extra=smoothAdxHistory(arg(index),arg(index+1,arg(index)),minutes);
    }
    else if(n.name==='atr'||n.name==='adx'||n.name==='signed_adx'||n.name==='signed_adx_atr'||n.name==='signed_adx_atr_return'){
      const size=arg(3), warm=size+(size===1?0:Math.ceil(32*-Math.LN2/Math.log1p(-1/size)));
      extra=n.name==='atr'?warm:2*warm-1;
    }
    else if(n.name==='ctba')extra=Math.max(arg(7),5*arg(9),arg(10))+1;
    else if(n.name==='mbiz')extra=5*arg(1);
    if(!Number.isFinite(extra))throw new Error(`${n.name} 的窗口或平滑参数必须是固定的有限数字`);
    return inherited+Math.max(0,Math.ceil(extra));
  };
  let maximum=0;
  for(const st of program.statements){const d=depth(st.expr);maximum=Math.max(maximum,d);if(st.name){history.set(st.name,d);constants[st.name]=scalar(st.expr);}}
  return maximum;
}
export interface StrengthEvidence extends StrengthRank {key:string;value:number}
export interface FishProgram {
  phase?:true;
  strength?:{market?:MarketAdxSettings;avgHours?:number;source:FishProgram;hours:number;mode:StrengthMode;lag:number;ranked:boolean;tail:Program;key:string};
  atrPctWarmup?: true;
  hourlyAdxWarmup?: true;
  /** Native 5m state reader. The compiled price transport cannot be used as an indicator. */
  background?: {config: import('./backgroundRegistry').BackgroundConfig; metric: string};
  /** Request verified quote precision and native market amounts for a direct price reader. */
  requiresMarketEvidence?: boolean;
  usesTaker: boolean; def: DeepDigFeatureDef; settings: FishAlgorithmSettings; compiled: CompiledFeature;
  resultName: string; statisticName: string; scale: number; unit: string; averageName: string; mainName: string; constraintNames: string[];
  texts: string[]; constraintKey: string; algorithmKey: string; warm: number; N: number; step: number; unavailable?: string;
  stateHold?: { threshold: number; hours: number; samples: number };
  stateHoldAlternatives?: { threshold: number; hours: number; samples: number }[];
}
export function compileFishProgram(def: DeepDigFeatureDef,settings: FishAlgorithmSettings, usage:'primary'|'evidence'='primary'): FishProgram {
  if(settings.originCrossing!==undefined || settings.crossing!==undefined){
    if(settings.originCrossing!==undefined)validateOrigin(settings);
    else validateCrossing(settings);
    if(usage!=='primary'||isDbl5CaptureLine(def.id)||def.id===B8_ID||def.id===TREND_D_EACH_BAR_ID&&settings.statistic==='SIGNAL')
      throw Error('区间穿越需要数值型核心算法');
  }
  const star=STAR_EVIDENCE_DEFS.find(candidate=>candidate.id===def.id);
  if(star && (def.formula!==star.formula || intervalOf(def)!=='1m' || def.scale!==1 ||
      def.unit!==star.unit || (settings.statistic??'结果')!=='结果' || settings.constraints.some(c=>c.enabled)))
    throw Error('星标趋势证据须使用原版 1 分钟公式和结果');
  const event=dbl5CaptureLines().find(line=>line.id===def.id);
  if(event && (def.formula!==event.formula || intervalOf(def)!=='5m' || def.scale!==1 ||
      settings.range || settings.direction!=='>' || settings.threshold!==0 ||
      !['结果','SIGNAL'].includes(settings.statistic??'结果')))
    throw Error('DBL-5 出现信号须使用原版 5 分钟确认事件');
  if (def.id === B8_ID && (intervalOf(def) !== '5m' || def.formula !== B8_FORMULA))
    throw new Error('B8 三路互补须使用原版 5 分钟公式');
  if (def.id === TREND_D_EACH_BAR_ID && (intervalOf(def) !== '5m' || !trendDThresholds(def)))
    throw new Error('收益D 逐根复查需要原版 5 分钟公式');
  if(!Number.isFinite(settings.threshold))throw new Error('请填写有限数字阈值');
  if(!['>','<'].includes(settings.direction))throw new Error('方向只能选择 > 或 <');
  if(!(Number.isFinite(def.scale)&&def.scale>0))throw new Error('特征值显示倍率必须是有限正数');
  const statistic=isMarketAdx(def.id)&&(!settings.statistic||settings.statistic==='结果')?'MKT_ADX':settings.statistic??'结果',scale=statistic==='结果'?def.scale:1;
  const unit = isMarketAdx(def.id)?marketUnit(statistic):def.id===STRENGTH_ID ? (statistic==='STRENGTH_PERCENTILE'?'%':statistic==='STRENGTH_TOTAL'?'个':
    statistic==='STRENGTH_RANK'||statistic==='STRENGTH_CHANGE'?'名':'指标值·小时') : statistic === '结果' || def.id === ATR_PRICE_PCT_DEF.id ? def.unit
    : guardPlusFieldUnit(statistic) ?? (dbl5ProfileForFeature(def.chartTemplate) ? dbl5FieldUnit(statistic) ?? '原值' : '原值');
  if(!fishStatistics(def).some(v=>v.name===statistic))throw new Error('所选统计量已不存在或不是序列，请重新选择');
  if(!Number.isFinite(settings.threshold/scale))throw new Error('换算后的阈值超出有效范围');
  const {H:_legacyH,...rest}=structuredClone(settings);
  requiredCount(settings);
  const frozen=structuredClone(def), config:FishAlgorithmSettings={...rest,statistic}, full=compileFeatureFormula(frozen.formula);
  // Preserve the shared core by default, while explicitly selected/named constraint series remain available.
  const configStrength=readStrength(frozen);
  const enabled=config.constraints.filter(c=>c.enabled);
  if(configStrength?.ranking){
    const [primary,...secondary]=rankingLimits(configStrength.ranking);
    if(primary.metric!==statistic)throw Error('累积强度排名与所选条件不一致');
    for(const field of secondary)enabled.push({id:field.key,enabled:true,text:field.metric+' '+field.op+' '+field.value});
  }
  const needed=new Set([statistic,...enabled.flatMap(c=>[...parseFishConstraint(frozen,c.text).inputs].filter(n=>n!=='X'))]);
  let end=coreProgram(full.program).statements.length;
  full.program.statements.forEach((s,i)=>{if(s.name&&needed.has(s.name))end=Math.max(end,i+1);});
  // 「结果」= 公式最后一句（与 Deep dig 的结果同一个量，末尾写了均值行就是那条均值）
  if(statistic==='结果')end=full.program.statements.length;
  const base={...full,program:{...full.program,statements:full.program.statements.slice(0,end)}};
  const used=new Set([...base.program.inputs,...base.program.statements.flatMap(s=>s.name?[s.name]:[])]);
  const name=(hint:string)=>{let n=hint;while(used.has(n))n+='_' ;used.add(n);return n;};
  const resultName=name('__result'),displayName=name('__X'),averageName=name('__A'),mainName=name('__main');
  const statements=base.program.statements.map(s=>({...s}));
  const last=statements.at(-1);if(!last)throw new Error('特征值公式不能为空');
  // 约束里的 X = 核心值的显示值（公式末尾的纯均值行如 avg_CBI2 = avg(CBI2, 24) 之前那个量），与 K 线图同一条规则
  let result=featureCoreName(full.program);
  if(!result){last.name=resultName;result=resultName;}
  if(statistic==='结果'&&!last.name)last.name=resultName;
  const known=new Set([...SERIES_VARIABLES.map(v=>v.name),...PARAM_VARIABLES.flatMap(p=>[p.name,p.alias]),...used]);
  const statisticName=statistic==='结果'?last.name!:statistic;
  // 主条件：所选序列本身与阈值比较；__A 只是它的别名（快照里的 average 字段沿用旧名）
  const tail=parseFormula(`${displayName} = ${result} * ${def.scale}\n${averageName} = ${statisticName}\n${mainName} = ${captureLimitExpression(averageName,settings,scale)}`,known);
  const inputs=new Set([...base.program.inputs,...tail.inputs].filter(n=>!used.has(n)));
  const texts=enabled.map(c=>normalizeConstraint(c.text));
  const constraintNames=enabled.map(c=>{
    const p=parseFishConstraint(frozen,c.text),n=name('__c'+used.size);
    for(const input of p.inputs)if(input!=='X'&&!used.has(input))inputs.add(input);
    tail.statements.push({name:n,expr:renameX(p.statements[0].expr,displayName),line:1});return n;
  });
  const step=intervalMs(intervalOf(frozen)), hold=usage==='primary'?fishStateHold(frozen.id,statistic,settings.direction):undefined;
  // Measure elapsed time between closed readings, not just the count of candles.
  // On 5m bars, 73 consecutive readings span a full 6h; 72 span only 5h55m.
  const stateHold=hold?{...hold,samples:Math.ceil(hold.hours*3600000/step)+1}:undefined;
  const stateHoldAlternatives=hold?FISH_STATE_HOLD_ROUTES.map(route=>({...route,samples:Math.ceil(route.hours*3600000/step)+1})):undefined;
  if(stateHold){
    const routeNames=stateHoldAlternatives!.map(route=>{
      const n=name('__stateHoldRoute');
      const p=parseFormula(`sum(${averageName} > ${route.threshold}, ${route.samples}) >= ${route.samples}`,known);
      tail.statements.push({name:n,expr:p.statements[0].expr,line:1});known.add(n);return n;
    });
    const n=name('__stateHold');
    // One proven route suffices even if the other route has unavailable readings.
    const any=routeNames.map(r=>`nz(${r},0)`).join(' or '),allKnown=routeNames.map(r=>`has(${r})`).join(' and ');
    const p=parseFormula(`if(${any},1,if(${allKnown},0,1/0))`,known);
    tail.statements.push({name:n,expr:p.statements[0].expr,line:1});
    constraintNames.push(n);texts.push(FISH_STATE_HOLD_TEXT);
  }
  // Include original external inputs even when their name is also assigned inside a formula.
  for(const input of base.program.inputs)inputs.add(input);
  const program:Program={statements:[...statements,...tail.statements],inputs};
  const compiled={...full,program,usesAmounts:[...inputs].some(n=>['Q','B','S','E'].includes(n)),usesBtc:inputs.has('CB')};
  evaluateOnBars([],compiled,frozen);
  const params=featureParams(frozen);
  const windowDef=end<full.program.statements.length?{...frozen,formula:frozen.formula.split(/\r?\n/).slice(0,full.program.statements[end-1].line).join('\n')}:frozen;
  if(frozen.id===ROLLING_RETURN_ID){
    const hours=avgHoursOf(frozen);
    const bars=hours*3600000/step;
    if(!Number.isInteger(bars)||bars<1)throw Error('涨幅周期须对应完整的 K 线根数，请调整小时数或 K 线周期');
    frozen.short=frozen.name=returnLabel(hours);
  }
  const crossing=settings.crossing;
  // 多取首次满足前一根，避免把滚动历史窗口的左边界误当作计时起点。
  const span=crossing?.version===DURATION_VERSION ? Math.floor(durationMs(crossing.hours)/step)+2 :
    crossing?.version===POINT_CROSSING_VERSION?1:crossing?Math.floor(crossing.hours*3600000/step):0;
  if(crossing && span<1)throw Error('累计时长不能短于一根 K 线的周期');
  // 两项分钟证据只需公式指明的整段历史，不附加研究默认的 48 小时预热。
  let warm=span+Math.max(programHistoryBars(program,params,step/60000)+1,star?0:Math.ceil(featureWindowMs(windowDef)/step),convergenceHistory(program,params,step/60000)+1);

  let strength:FishProgram['strength'];
  if(configStrength){
    const {source:definition,metric,hours,mode,compareHours}=configStrength;
    frozen.short=frozen.name=(configStrength.market?(configStrength.market.relative?'相对大盘强度 · ':'大盘带方向的两因素 ADX · '):configStrength.ranking?'累积强度排名 · ':'累积强度 · ')+strengthLabel(configStrength,statistic);
    const source=compileFishProgram(definition,{statistic:metric,direction:'>',threshold:0,constraints:[]},'evidence');
    const ranked=!!configStrength.market||[...needed].some(n=>n.startsWith('STRENGTH_'));
    const lag=needed.has('STRENGTH_CHANGE')?Math.ceil(Math.round(compareHours*3600000)/step):0;
    const key=shortFishHash(definitionKey(frozen));
    strength={source,mode,hours,lag,ranked,tail,key,...(configStrength.market?{market:configStrength.market,avgHours:compareHours}:{})};
    compiled.usesBtc ||= source.compiled.usesBtc;
    compiled.usesAmounts ||= source.compiled.usesAmounts;
    const windowHours=configStrength.market?Math.max(needed.has('MKT_NET')?hours:0,
      needed.has('avg_MKT_ADX')||needed.has('avg_MKT_ADX_2')?compareHours:0):hours;
    warm=span+source.warm+Math.max(1,Math.ceil(Math.round(windowHours*3600000)/step))-1+lag+
      Math.max(programHistoryBars(program,params,step/60000),convergenceHistory(program,params,step/60000));
  }
  const phase=isPhase(def.id);
  if(phase){
    if(step!==60000||frozen.formula!==phaseDefinitions[0].formula||!phaseChoices.some(c=>c.name===statistic)||enabled.length||settings.originCrossing||settings.crossing)throw Error("进退场期设置不兼容");
    warm=1;
  }
  const origin=settings.originCrossing;
  const extra=origin ? Math.ceil((Math.max(origin.maxHours??origin.minHours??0,origin.ageEnabled?origin.ageHours!:0)+(origin.priorHours??0))*3600000/step)+1 : 0;
  const N=warm+546+extra, constraintKey=constraintFingerprint(texts);
  const source=strength?.source.compiled;
  return {...(phase?{phase:true as const}:{}),...(strength?{strength,requiresMarketEvidence:!!(source?.usesDbl5||source?.usesSbs5m||source?.usesPrs6h||source?.usesAti6h)}:{}),
    usesTaker:!!strength?.source.usesTaker||inputs.has('B')||inputs.has('S')||(full.usesPrs6h&&frozen.PRS6H_config?.volumeMode==='flow')||(full.usesAti6h&&frozen.ATI6H_volume_mode!=='bar_direction_proxy'),def:frozen,settings:config,compiled,resultName:result,statisticName,scale,unit,averageName,mainName,constraintNames,texts,constraintKey,algorithmKey:fishAlgorithmKey(frozen.id,undefined,settings.direction,settings.threshold,constraintKey,statistic,settings.range) + (strength?':'+strength.key:'') + (origin ? ':'+JSON.stringify([origin.version,origin.start,origin.minHours,origin.maxHours,origin.priorHours,origin.priorExtreme,origin.allowPullback,origin.retain,...(hasOriginAge(origin.version)?[origin.ageEnabled,origin.ageEnabled?origin.ageHours:null,origin.requireTarget]:[])]) : '') + (crossing?.version===DURATION_VERSION ? ':'+crossing.version+':'+crossing.hours : crossing?.version===POINT_CROSSING_VERSION ? ':'+crossing.version : crossing ? ':'+crossing.version+':'+crossing.start+':'+crossing.hours : '') + (settings.triggerCount ? ':'+settings.triggerCount.version+':'+settings.triggerCount.n : '') + (settings.razor ? ':razor-v1:'+settings.razor.fingerprint : '') + (settings.trendEvidence ? ':'+settings.trendEvidence.version+':'+settings.trendEvidence.fingerprint : ''),warm,N,step,stateHold,stateHoldAlternatives,unavailable:!Number.isFinite(N)||N>FISH_MAX_HISTORY_BARS?`需要 ${N} 根历史（含平滑收敛预热），超过 ${FISH_MAX_HISTORY_BARS} 根上限，暂不可扫`:undefined};
}
export interface FishValues { originTraces?:Array<OriginTrace|undefined>; DBL5C_details?:import('../impulse1115Classification').Impulse1115ClassificationRow[]; DBL5_details?:import('../dbl5m').Dbl5Row[]; DBL5P_details?:Dbl5GuardPlusRow[]; SBS5M_details?:import('../sbs5m').SbsRow[]; PRS6H_details?:import('../prs6h').PrsRow[]; value: Float64Array; average: Float64Array; main: Float64Array; constraints: Float64Array[]; condition: Float64Array }
// The same frozen source is used for the local integral and every peer.
// Restart the warm-up after a gap, including for recursive smoothers.
export function strengthValues(bars:readonly ResearchBar[],strength:NonNullable<FishProgram['strength']>) {
  const {source,hours,mode}=strength;
  const input=new Array<number>(bars.length).fill(NaN);
  for(let start=0;start<bars.length;){
    let end=start+1;
    while(end<bars.length&&bars[end].openTime-bars[end-1].openTime===source.step)end++;
    if(end-start>=source.warm){
      const raw=evaluateFishProgram(bars.slice(start,end),source).average;
      for(let j=source.warm-1;j<raw.length;j++)input[start+j]=raw[j]*source.scale;
    }
    start=end;
  }
  if(strength.market)return input;
  return cumulativeStrength(input,source.step,hours,mode,bars.map(b=>b.openTime+source.step));
}
function strengthResult(bars:readonly ResearchBar[],plan:FishProgram,inputs?:Parameters<typeof evaluateOnBars>[4]){
  const spec=plan.strength!;
  if(spec.market){
    const named=marketSeries(bars,spec.key,spec.market.relative,plan.step,spec.avgHours!,spec.hours);
    const evaluated=evaluateProgramVars(spec.tail,{...(inputs??roundBarInputs())(bars),...featureParams(plan.def),
      ...named},{barMinutes:plan.step/60000});
    for(const [name,series] of Object.entries(named))evaluated.vars.set(name,series);
    return evaluated;
  }
  const values=strengthValues(bars,spec);
  const series=()=>new Float64Array(bars.length).fill(NaN);
  const STRENGTH=series(),STRENGTH_RANK=series(),STRENGTH_TOTAL=series(),STRENGTH_PERCENTILE=series(),STRENGTH_CHANGE=series();
  bars.forEach((bar:ResearchBar & {strengthRank?:StrengthEvidence},i)=>{
    STRENGTH[i]=values[i]??NaN;
    const r=bar.strengthRank;
    if(!r||r.key!==spec.key||values[i]==null)return;
    STRENGTH[i]=r.value;
    STRENGTH_RANK[i]=r.rank;
    STRENGTH_TOTAL[i]=r.total;
    STRENGTH_PERCENTILE[i]=r.percentile;
    const j=i-spec.lag;
    if(spec.lag&&j>=0&&bar.openTime-bars[j].openTime===spec.lag*plan.step)
      STRENGTH_CHANGE[i]=rankChange(STRENGTH_RANK[j],r.rank);
  });
  const named={STRENGTH,STRENGTH_RANK,STRENGTH_TOTAL,STRENGTH_PERCENTILE,STRENGTH_CHANGE};
  const evaluated=evaluateProgramVars(spec.tail,{...(inputs??roundBarInputs())(bars),...featureParams(plan.def),
    ...named},{barMinutes:plan.step/60000});
  for(const [name,series] of Object.entries(named))evaluated.vars.set(name,series);
  return evaluated;
}
export function evaluateFishProgram(bars: readonly ResearchBar[],plan: FishProgram, inputs?: Parameters<typeof evaluateOnBars>[4],row?:PhaseTarget): FishValues {
  if(plan.phase){
    const read=row&&phaseReader(row,plan.def.id,plan.statisticName);
    const average=Float64Array.from(bars,(bar:ResearchBar & {phaseValue?:number})=>bar.phaseValue??read?.(bar.openTime+plan.step)??NaN);
    const main=average.map(v=>Number.isFinite(v)?Number(withinCaptureLimit(v,plan.settings,1)):NaN);
    return {main,average,value:average,constraints:[],condition:main};
  }
  if (plan.background) throw new Error('背景调查只可用已收盘的专用 5 分钟读数');
  const out:ReturnType<typeof evaluateOnBars>=plan.strength?strengthResult(bars,plan,inputs)
    :evaluateOnBars(bars,plan.compiled,plan.def,undefined,inputs),n=bars.length;
  const series=(name:string)=>{const x=out.vars.get(name)??NaN;return typeof x==='number'?new Float64Array(n).fill(x):x;};
  const value=series(plan.statisticName),average=series(plan.averageName);
  const origin=plan.settings.originCrossing;
  const result=origin?originSeries(average,bars,plan.step,plan.scale,plan.settings.direction,plan.settings.threshold,origin,plan.warm-1):undefined;
  const main=result?result.main:plan.settings.crossing ? crossingEvents(average,bars,plan.step,plan.scale,plan.settings.direction,plan.settings.threshold,plan.settings.crossing) : series(plan.mainName),constraints=plan.constraintNames.map(series);
  if(isStarEvidence(plan.def.id))refineStarReadings(bars,plan,value,average,main);
  const condition=new Float64Array(main.length);
  for(let i=0;i<main.length;i++){
    const m=main[i];
    if(!Number.isFinite(m)||!Number.isFinite(average[i])) { condition[i]=NaN; continue; }
    if(plan.stateHold && m===0) continue;
    condition[i]=m===0?0:1;
    // Missing data dominates a false constraint, even when it comes later.
    for(const c of constraints){
      if(!Number.isFinite(c[i])) { condition[i]=NaN; break; }
      if(c[i]===0) condition[i]=0;
    }
  }
  return {value,average,main,constraints,condition,...(result?{originTraces:result.traces}:{}),...(out.DBL5C_details?{DBL5C_details:out.DBL5C_details}:{}),...(out.DBL5_details?{DBL5_details:out.DBL5_details}:{}),...(out.DBL5P_details?{DBL5P_details:out.DBL5P_details}:{}),...(out.SBS5M_details?{SBS5M_details:out.SBS5M_details}:{}),...(out.PRS6H_details?{PRS6H_details:out.PRS6H_details}:{})};
}
export interface FishSnapshot {
  strengthEvidence?: (StrengthRank & {at:number;value:number;previousRank?:number;previousAt?:number;change?:number})[];
  originCrossing?:OriginCrossing; originTrace?:OriginTrace;
  crossing?:Crossing;
  trendEvidence?:TrendEvidenceResult;
  range?:FishRange;
  DBL5C_evidence?:import('../impulse1115Classification').Impulse1115ClassificationRow;
  DBL5_evidence?:import('../dbl5m').Dbl5Row;
  DBL5P_evidence?:Dbl5GuardPlusRow;
  SBS5M_evidence?:import('../sbs5m').SbsRow;
  PRS6H_evidence?:import('../prs6h').PrsRow;
  lookbackHours?:number; lookbackAnchorMs?:number;
  stateHold?: { threshold: number; requiredHours: number; fromMs: number; verifiedHours: number; minimum: number };
  algorithms?: FishSnapshot[]; intersectionStart?: number; /** 多重算法的合并方式：and 交集（缺省）/ or 并集 */ combination?: 'and'|'or'|'all'; /** 嗅探角色（sniff-roles-v1）：各角色的名称、合并方式、成员（从 1 起）与命中时刻；firstRole = 最早满足的角色。按并集的形状记录。 */ sniffRoles?: 'sniff-roles-v1'; firstRole?: string; roleJoin?: 'and'; lastRole?: string; roles?: {name:string;combination:'and'|'or'|'all'|'ordered';members:number[];windowHours?:number;startMs?:number;outcome?:string;trendEvidence?:TrendEvidenceResult}[]; /** 同时满足：组合成立那一根补齐条件的算法序号（从 1 起） */ lastAlgorithms?: number[]; unionStart?: number; /** 并集里命中的算法序号（1 起） */ hitAlgorithms?: number[];
  /** 捕捞过程：起点前后到截止的读数轨迹（原值；t = t0 + i × dt，最后一点是截止那根）。 */
  trace?: { t0: number; dt: number; values: number[] };
  /** 起点到截止这一轮里的最低（> 方向）/ 最高（< 方向）读数，原值。 */
  runExtreme?: number;
  /** 可用区间里条件由假变真的次数（含这一次）。 */
  crossings?: number;
  /** 起点到截止连续满足的根数。 */
  aboveBars?: number; outcome?: string; boundaryMs?: number;
  average: number; cbi2: number; startAverage: number; previousAverage: number; cutoffMs: number; threshold: number;
  statistic?: string; featureId?: string; featureName?: string; featureShort?: string; definitionKey?: string; interval?: string; H?: number; direction?: '>'|'<'; thresholdRaw?: number; scale?: number; unit?: string;
  constraints?: string[]; constraintKey?: string; algorithmKey?: string; value?: number; startIndex?: number; cutoffIndex?: number; startConstraints?: number[]; cutoffConstraints?: number[];
}
export function classifyFishProgram(symbol:string,bars:readonly ResearchBar[],r:FishValues,cutoffMs:number,plan:FishProgram,countFrom?:number): {outcome:'hit'|'below'|'blocked'|'unknown'|'readings';signal?:TradeSignal;snapshot?:FishSnapshot;boundaryMs?:number;blockedBy?:number[]} {
  const end=bars.length-1,first=plan.warm-1;
  const dblEvent=isDbl5CaptureLine(plan.def.id);
  const lineEvent=dblEvent||!!plan.phase||!!plan.settings.crossing;
  if(dblEvent && !r.DBL5_details?.at(-1)?.data_valid)return {outcome:'readings'};
  if(end<first||r.condition.length!==bars.length||!Number.isFinite(r.condition[end]))return {outcome:'readings'};
  if(!r.main[end])return {outcome:'below'};
  if(!r.condition[end])return {outcome:'blocked',blockedBy:r.constraints.map(c=>c[end]===0?1:0)};
  if(plan.settings.triggerCount){
    if(countFrom===undefined || !Number.isFinite(countFrom))return {outcome:'readings'};
    let hits=0;
    for(let i=end;i>=first && bars[i].openTime+plan.step>=countFrom;i--){
      if(!lineEvent&&(i===first||!Number.isFinite(r.condition[i-1])))return {outcome:'readings'};
      if(r.condition[i]&&(lineEvent||!r.condition[i-1])&&++hits>=requiredCount(plan.settings))break;
    }
    if(hits<requiredCount(plan.settings))return {outcome:'below'};
  }
  let k=end;
  let unknown=false;
  // The frozen D v2 and B8 SIGNAL is a per-close event. A run's first crossing is immaterial here.
  if (!lineEvent && ((plan.def.id !== TREND_D_EACH_BAR_ID && plan.def.id !== B8_ID) || plan.settings.statistic !== 'SIGNAL')) {
    while(k>first){const previous=r.condition[k-1];if(!Number.isFinite(previous)){unknown=true;break;}if(!previous)break;k--;}
    unknown ||= k===first;
  }
  const {def,settings}=plan,timeMs=bars[k].openTime+plan.step;
  const rule=settings.originCrossing;
  let originTrace=r.originTraces?.[end];
  if(rule && hasOriginAge(rule.version)){
    if(!originTrace)return {outcome:'readings'};
    // 首次达标只决定补齐顺序。保留之后的目标状态变化，迟扫时按实际信号时刻查询。
    if(rule.requireTarget){
      const targetChanges:number[]=[];
      const target=settings.threshold/plan.scale;
      const passes=(i:number)=>settings.direction==='>'
        ? (rule.strictTarget ? r.average[i]>target : r.average[i]>=target)
        : (rule.strictTarget ? r.average[i]<target : r.average[i]<=target);
      for(let i=end;i>first && bars[i].openTime+plan.step>originTrace.reachedMs;i--){
        if(passes(i)!==passes(i-1))targetChanges.push(bars[i].openTime+plan.step);
      }
      originTrace={...originTrace,targetChanges:targetChanges.reverse()};
    }
    if(!originPassesAt(rule,originTrace,timeMs))return {outcome:'below'};
  }
  // 捕捞过程：起点前 36 根到截止的轨迹（最多约 60 个点，必含截止那根），这一轮的极值、越线次数
  const traceFrom=Math.max(first,k-36),every=Math.max(1,Math.ceil((end-traceFrom+1)/60)),idx:number[]=[];
  for(let i=end;i>=traceFrom;i-=every)idx.unshift(i);
  const round5=(v:number)=>Number.isFinite(v)?Number(v.toPrecision(5)):NaN;
  const trace={t0:bars[idx[0]].openTime+plan.step,dt:every*plan.step,values:idx.map(i=>round5(r.average[i]))};
  let runExtreme=r.average[end],crossings=0;
  for(let i=k;i<=end;i++)runExtreme=settings.direction==='<'?Math.max(runExtreme,r.average[i]):Math.min(runExtreme,r.average[i]);
  for(let i=first+1;i<=end;i++)if((lineEvent||r.condition[i-1]===0)&&r.condition[i]===1)crossings++;
  const process={trace,runExtreme:round5(runExtreme),crossings,aboveBars:end-k+1};
  const prsEvidence=r.PRS6H_details?.find(row=>row.PRS6H_at===bars[end].openTime+plan.step);
  const dblEvidence=r.DBL5_details?.find(row=>row.at===bars[end].openTime+plan.step);
  const sbsEvidence=r.SBS5M_details?.find(row=>row.at===bars[end].openTime+plan.step);
  const fish:FishSnapshot={...(settings.originCrossing?{originCrossing:{...settings.originCrossing},originTrace}:{}),...(settings.crossing?{crossing:{...settings.crossing}}:{}),...(dblEvidence?{DBL5_evidence:dblEvidence}:{}),...(sbsEvidence?{SBS5M_evidence:sbsEvidence}:{}),...(prsEvidence?{PRS6H_evidence:prsEvidence}:{}),statistic:settings.statistic??'结果',featureId:def.id,featureName:def.name,featureShort:def.short,definitionKey:definitionKey(def),interval:intervalOf(def),direction:settings.direction,threshold:settings.threshold,thresholdRaw:settings.threshold/plan.scale,...(settings.range?{range:{...settings.range}}:{}),scale:plan.scale,unit:plan.unit,constraints:plan.texts,constraintKey:plan.constraintKey,algorithmKey:plan.algorithmKey,average:r.average[end],value:r.value[end],cbi2:r.value[end],startAverage:r.average[k],previousAverage:r.average[k-1],cutoffMs,startIndex:k,cutoffIndex:end,startConstraints:r.constraints.map(c=>c[k]?1:0),cutoffConstraints:r.constraints.map(c=>c[end]?1:0)};
  if (plan.strength?.ranked && !plan.strength.market) {
    const {key,lag}=plan.strength;
    const evidenceAt=(i:number)=>(bars[i] as (ResearchBar & {strengthRank?:StrengthEvidence})|undefined)?.strengthRank;
    fish.strengthEvidence=(k===end?[end]:[k,end]).flatMap(i=>{
      const item=evidenceAt(i);
      if (item?.key!==key) return [];
      const previous=lag>0?evidenceAt(i-lag):undefined;
      const {rank,total,percentile,value}=item;
      return [{at:bars[i].openTime+plan.step,rank,total,percentile,value,
        ...(previous?.key===key && bars[i].openTime-bars[i-lag].openTime===lag*plan.step
          ? {previousRank:previous.rank,previousAt:bars[i-lag].openTime+plan.step,change:rankChange(previous.rank,rank)} : {})}];
    });
  }
  const guardPlus=r.DBL5P_details?.find(row=>row.at===bars[end].openTime+plan.step);
  if(guardPlus)fish.DBL5P_evidence=guardPlus;
  const classification=r.DBL5C_details?.find(row=>row.at===bars[end].openTime+plan.step);
  if(classification)fish.DBL5C_evidence=classification;
  if(plan.stateHold){
    const route=(plan.stateHoldAlternatives??[plan.stateHold]).find(route=>end>=route.samples-1&&r.average.subarray(end-route.samples+1,end+1).every(v=>Number.isFinite(v)&&v>route.threshold));
    if(route){const {threshold,hours,samples}=route,from=end-samples+1;
      fish.stateHold={threshold,requiredHours:hours,fromMs:bars[from].openTime+plan.step,verifiedHours:(samples-1)*plan.step/3600000,minimum:Math.min(...r.average.subarray(from,end+1))};
    }
  }
  if(unknown)return {outcome:'unknown',boundaryMs:timeMs,snapshot:{...fish,outcome:'unknown',boundaryMs:timeMs,startIndex:undefined,startAverage:NaN,previousAverage:NaN,trace:process.trace,crossings}};
  return {outcome:'hit',signal:{id:`fish-${symbol}-${timeMs}-${encodeURIComponent(plan.algorithmKey)}`,symbol,timeMs,timeLabel:formatUTC8(timeMs),fallbackZone:'',fish:{...fish,...process}}};
}
