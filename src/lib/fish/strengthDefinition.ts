import {MARKET_ADX_ID,RELATIVE_ADX_ID,isMarketAdx,marketChoices,type MarketAdxSettings} from './marketAdx';
import { DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF, intervalOf, type DeepDigFeatureDef } from '../deepDig/features';
import { signedSums, type StrengthMode } from './cumulativeStrength';

export const STRENGTH_ID = 'fish-cumulative-strength-v1';
export const RANK_OPTION='strength-ranking-v1';
export const rankingFields=[
  {key:'percentile',name:'排名百分位',metric:'STRENGTH_PERCENTILE',op:'>='},
  {key:'rank',name:'绝对排名',metric:'STRENGTH_RANK',op:'<='},
  {key:'change',name:'排名变化',metric:'STRENGTH_CHANGE',op:'>='},
] as const;
export type RankRules=Record<typeof rankingFields[number]['key'],{enabled:boolean;value:string}>;
export function initialRanking():RankRules {
  return {percentile:{enabled:true,value:'95'},rank:{enabled:false,value:'30'},change:{enabled:false,value:'20'}};
}
export function rankingLimits(rules:RankRules){
  const selected=rankingFields.filter(({key})=>rules[key]?.enabled===true);
  if(!selected.length)throw Error('请至少启用一个排名条件');
  return selected.map(field=>{
    const {key,name}=field;
    const raw=rules[key].value;
    const value=Number(raw);
    if(typeof raw!=='string'||!raw.trim()||!Number.isFinite(value))throw Error('请填写'+name);
    if(key==='percentile'?(value<0||value>100):(!Number.isSafeInteger(value)||key==='rank'&&value<1))
      throw Error(name+(key==='percentile'?'应在 0 到 100 之间':key==='rank'?'应为正整数':'应为整数'));
    return {...field,value};
  });
}
export interface StrengthSettings {
  market?:MarketAdxSettings;
  ranking?:RankRules;
  source: DeepDigFeatureDef;
  metric: string;
  hours: number;
  compareHours: number;
  mode: StrengthMode;
}
const outputs = ['STRENGTH_RANK','STRENGTH_TOTAL','STRENGTH_PERCENTILE','STRENGTH_CHANGE','STRENGTH'];
// definitionKey strips comments. Encode the complete frozen source as a scalar
// identifier (not a statistic). A generic evaluator must not return the close as a score.
function encode(settings: StrengthSettings) {
  const text = JSON.stringify(settings, (_name,x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])) : x);
  const bytes = new TextEncoder().encode(text);
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g,'_a').replace(/\//g,'_b').replace(/=/g,'_c');
}
function check(s: StrengthSettings) {
  if(s?.market){
    if(s.ranking||s.mode!=='net'||typeof s.market.relative!=='boolean'||!['equal','quote'].includes(s.market.weight)||
      ![DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF].some(d=>d.id===s.source?.id&&s.metric===d.chartCore))
      throw Error('大盘指标须使用带方向的两因素 ADX 或自制版原值');
  }
  if(s?.ranking) rankingLimits(s.ranking);
  if (!s?.source?.id || !s.source.formula || isStrength(s.source.id) || !s.metric?.trim() ||
      !['net','positive','absolute',...signedSums.map(x=>x.mode)].includes(s.mode)) throw Error('累积强度的源指标、读数或累积方式无效');
  for (const hours of [s.hours,s.compareHours]) {
    const span = Math.round(hours*3_600_000);
    if (!Number.isFinite(hours) || !Number.isSafeInteger(span) || span < 1) throw Error('累积窗口和排名对比时长须为正数（小时）');
  }
}
const metadata = {
  id:STRENGTH_ID,builtin:true,name:'累积强度',short:'累积强度',scale:1,unit:'',positive:'1',control:'0',
  definition:'按已收盘 K 线覆盖的小时数累积。同值同名次，百分位包含并列。排名变化为过去名次减当前名次，正数表示上升。',
};
export function strengthLabel(s:StrengthSettings,metric:string) {
  if(s.market)return [s.source.short,intervalOf(s.source),s.market.weight==='quote'?'当根成交额加权':'等权',
    ...(metric==='MKT_NET'?[s.hours+' 小时净累积']:metric.startsWith('avg_')?[s.compareHours+' 小时均值']:[])].join(' · ');
  const mode={net:'净累积',positive:'正向累积',absolute:'绝对值累积',positiveSum:'累积纯正值',negativeSum:'累积纯负值',positiveRatio:'正负比'}[s.mode];
  const type=s.metric.startsWith('avg_') ? (s.metric.endsWith('_2')?'AVG2':'AVG') :
    s.metric==='结果'||s.metric===s.source.chartCore?'原值':s.metric;
  return [s.source.short+' '+type,intervalOf(s.source),s.hours+' 小时'+mode,
    ...(s.ranking?rankingLimits(s.ranking).map(f=>f.name+f.op+f.value):[]),
    ...(metric==='STRENGTH_CHANGE'||s.ranking?.change.enabled?['对比 '+s.compareHours+' 小时前']:[])].join(' · ');
}
const series = outputs.map(name=>name+' = C / 0').join('\n');
export const isStrength=(id?:string)=>id===STRENGTH_ID||isMarketAdx(id);
const marketMeta=(relative:boolean)=>{
  const name=relative?'相对大盘强度':'大盘带方向的两因素 ADX';
  return {...metadata,id:relative?RELATIVE_ADX_ID:MARKET_ADX_ID,name,short:name,
    definition:relative?'个币带方向的两因素 ADX 减去同期大盘值':'同交易所同类标的按已收盘读数等权或当根成交额加权，保留正负号'};
};
function marketPreset(relative:boolean):DeepDigFeatureDef{
  let formula:string|undefined;
  return {...marketMeta(relative),interval:'5m',get formula(){
    return formula??=makeStrengthDefinition({source:DIRECTIONAL_TWO_ADX_DEF,metric:'DIRECTIONAL_TWO_ADX',
      mode:'net',hours:24,compareHours:24,market:{relative,weight:'equal'}}).formula;
  }};
}
export const marketDefinitions=[marketPreset(false),marketPreset(true)];
const marketSeriesText=(id:string)=>marketChoices(id).map(c=>c.name+' = C / 0').join('\n');
export function makeStrengthDefinition(s: StrengthSettings): DeepDigFeatureDef {
  check(s);
  if(s.market){
    const meta=marketMeta(s.market.relative);
    return {...meta,interval:intervalOf(s.source),formula:'MarketADXv1_'+encode(s)+' = 0\n'+marketSeriesText(meta.id)};
  }
  return {
    ...metadata,interval:intervalOf(s.source),
    formula:(s.ranking?'CSrank1_':'CSv1_')+encode(s)+' = 0\n'+series,
  };
}
export function readStrength(def: DeepDigFeatureDef): StrengthSettings | undefined {
  if (!isStrength(def.id)) return;
  try {
    const [head,...rest]=def.formula.split('\n');
    const code=/^(?:CSv1|CSrank1|MarketADXv1)_(\w+) = 0$/.exec(head)?.[1];
    if (!code || rest.join('\n') !== (isMarketAdx(def.id)?marketSeriesText(def.id):series)) throw Error();
    const raw=atob(code.replace(/_a/g,'+').replace(/_b/g,'/').replace(/_c/g,'='));
    const s=JSON.parse(new TextDecoder().decode(Uint8Array.from(raw,c=>c.charCodeAt(0)))) as StrengthSettings;
    check(s);
    if(!!s.market!==isMarketAdx(def.id)||head.startsWith('MarketADXv1_')!==!!s.market||
      (s.market && marketMeta(s.market.relative).id!==def.id))throw Error();
    if(head.startsWith("CSrank1_")!==!!s.ranking)throw Error();
    if (intervalOf(def)!==intervalOf(s.source)) throw Error();
    return s;
  } catch { throw Error('累积强度的原指标或参数无法核验'); }
}
// The core formula module also imports fish evaluators. Resolve the builtin only
// after both registries have initialized, then keep the exact original snapshot.
let defaultFormula:string | undefined;
export const strengthDefinition:DeepDigFeatureDef = {
  ...metadata,interval:'5m',
  get formula(){
    return defaultFormula ??= makeStrengthDefinition({
      source:DIRECTIONAL_TWO_ADX_DEF,metric:'DIRECTIONAL_TWO_ADX',hours:24,compareHours:6,mode:'net',
    }).formula;
  },
};
