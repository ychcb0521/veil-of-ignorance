import {isPhase} from '@/lib/fish/entryPhases';
import { SellDurationOptions, SellDownCrossFields,sellDirection } from './SellDownCrossFields';
import { type DownCrossDraft } from '@/lib/fish/qualityDownCross';
import { TriggerCountField } from './TriggerCountField';
// 新版沿用原有草稿和解析函数。这里只拆分表单，旧版文件保持原样。
import { GuardLineNotes, BreakevenFloorNotes, type AdditionDraft } from './FishQualityAdditionEditor';
import { FishAdditionContinuation } from './FishAdditionContinuation';
import { PeriodRules } from './NewWithdrawalRules';
import { scopeOf, setRoundConditions } from '@/lib/fish/newWithdrawalDraft';
import { FishSettingsHelp } from './FishSettingsHelp';
import { FishClassifiedImpulsePositions } from './FishClassifiedImpulsePositions';
import { defaultClassifiedImpulsePosition, classifiedImpulsePositionLabel } from '@/lib/fish/qualityClassifiedImpulsePosition';
import { HOLDING_LEDGER_ADDITION_VERSION } from '@/lib/fish/qualityHoldingLedger';
import { additionExitKeys, ADDITION_PROFIT_FLOOR_VERSION, ADDITION_K_TOUCH_VERSION, ADDITION_POSITION_FLOOR_VERSION, ADDITION_POSITION_FLOOR_INTRABAR_VERSION, additionFloorFollowsPosition } from '@/lib/fish/qualityAddition';
import { DBL5_PROFILES, DBL5_GUARD_DEFAULTS, DBL5_RETEST_GUARD_VERSION, dbl5Defaults, dbl5GuardVersion } from '@/lib/dbl5m';
import { IMPULSE_5M_DISPLAY_NAME } from '@/lib/impulse5m';
import { DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION, DBL5_GUARD_PLUS_DISPLAY_NAME, DBL5_GUARD_PLUS_PARAMS, DBL5_GUARD_PLUS_VERSION, IMPULSE_1115_DISPLAY_NAME } from '@/lib/dbl5GuardPlus';
import { FishQualityImpulse5mSettings, FishQualityImpulsePositions, type Impulse1115Draft, type Impulse5mDraft } from './FishQualityImpulsePositions';
import { GuardPlusEvidence } from './journal/deepDig/GuardPlusEvidence';
import { SBS5M_DEFAULTS } from '@/lib/sbs5m';
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { type AdditionMetricTime } from '@/lib/fish/qualityAdditionMetric';
import type { QualityBuyFilter } from '@/lib/fish/quality';
import { pinInitialThreshold, defaultsToPinBelow, isFullWindowPinChoice, PIN_DIFFERENCE_CHOICE, pinThresholdDraft } from '@/lib/fish/backgroundRegistry';
import { FishMetricTimeFields } from './FishMetricTimeFields';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { defaultBreakevenFloor } from '@/lib/fish/qualityAddition';
import { useSettingsImageCapture } from './SettingsImageExport';
import { qualityFilterDefinitions, qualityFilterMenuChoices, inspectionMetricChoices } from '@/lib/fish/qualityFilters';
import { type QualitySellStage } from '@/lib/fish/qualitySellStages';
import { defaultStructureAddition, type StructureAdditionRule } from '@/lib/fish/qualityAdditionStructure';
import { selectStructureTimeframe } from '@/lib/fish/qualityAdditionStructure';
import { boxAlgorithmVersion, CURRENT_BOX_VERSION, CURRENT_GUARD_VERSION, selectStructureGuardVersion, structureDbl5Timeframe, structureVersionLabel } from '@/lib/fish/boxAlgorithmVersions';
import { Dbl5GuardVersionSelect } from '@/components/Dbl5GuardVersionSelect';
import { BoxAlgorithmVersionNotes } from '@/components/FishQualityPlanVersions';
import { FishQualityInfo } from '@/components/FishQualityModule';
import type { AdditionEntryVetoKind } from '@/lib/fish/qualityAdditionVeto';
import { FishQualityEntryVetoEditor } from './FishQualityEntryVetoEditor';
import { vetoDraftOf, type VetoFieldDraft } from '@/lib/fish/qualityEntryVetoDraft';
import type { VetoStagesDraft } from '@/components/FishQualityVetoStagesEditor';
interface MetricDraft { choice: string; time?: AdditionMetricTime }
interface ConditionDraft extends MetricDraft {downCross?:DownCrossDraft;count?:string;direction:'<'|'>';threshold:string;savedCondition?:QualityBuyFilter;savedStage?:QualitySellStage}
/** 加仓否决的编辑草稿：四条各自的开关与参数（字符串，保存时校验）。 */
interface DetectorPreDraft {enabled:boolean;featureId:string;stricterPct:string}
const DEFAULT_INCREASE_METRIC = 'state:avg_state_2';
type RoundDraft = AdditionDraft['otherRounds'][number];
const copyRound=(d:RoundDraft):RoundDraft=>({kStopVersion:d.kStopVersion,supportReduction:structuredClone(d.supportReduction),geometricLock:structuredClone(d.geometricLock),breakevenFloor:structuredClone(d.breakevenFloor),classified:structuredClone(d.classified),impulse:d.impulse&&{...d.impulse},impulse1115:d.impulse1115&&{...d.impulse1115},entryDistanceAtr:d.entryDistanceAtr,gainBasis:d.gainBasis,source:d.source,structure:structuredClone(d.structure),structureBuffer:d.structureBuffer,stricterPct:d.stricterPct,choice:d.choice,direction:d.direction,threshold:d.threshold,count:d.count,time:structuredClone(d.time),savedCondition:structuredClone(d.savedCondition),extraConditions:structuredClone(d.extraConditions),increaseMetrics:structuredClone(d.increaseMetrics),gainEnabled:d.gainEnabled,minGainPct:d.minGainPct,supportOffsetAtr:d.supportOffsetAtr,sellSwitch:{...d.sellSwitch,enabled:false},entryVetoes:structuredClone(d.entryVetoes),detectorPre:{...d.detectorPre}});
const field='h-8 min-w-0 rounded-md border border-border/60 bg-background px-2 text-[11px] outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40';
/** 回放预设：每组只设这三项，false＝取消勾选。 */
const VETO_PRESETS:{name:string;detail:string;set:Partial<Record<AdditionEntryVetoKind,Partial<VetoFieldDraft>|false>>}[]=[
 {name:'保大单',detail:'冲高回落 ≥2.5 ATR 且 ≥4% · +5600.9，4 笔由平转赚、无一变差，SAPIEN 保住 +3936',set:{pullback:{atr:'2.5',pct:'4',join:'and',sticky:true},'pullback-atr':false,'upper-wick':false}},
 {name:'高胜率',detail:'冲高回落·仅 ATR ≥2.5 · 44 场 +2512.9（基准 +5592.2），赚/亏/平 21/3/20，COOKIE 0 → +304，但 SAPIEN +3936 → +533',set:{pullback:false,'pullback-atr':{atr:'2.5',sticky:true},'upper-wick':false}},
 {name:'高胜率+长上影',detail:'冲高回落·仅 ATR ≥2.5 + 长上影 近 12 根 ≥1.5 ATR 且占整根 ≥60% · 44 场 +2541.2，赚/亏/平 22/3/19（比「高胜率」多救回 ONT +28.4），SAPIEN 同样 +3936 → +533',set:{pullback:false,'pullback-atr':{atr:'2.5',sticky:true},'upper-wick':{lookbackBars:'12',atr:'1.5',ratio:'60'}}},
];
/** 数字输入：同高、居中、等宽数字，所有条件行对齐。 */
const cell=field+' h-7 px-1 text-center tabular-nums';
/** 说明弹窗里的一小节：短标题 + 正文，替代大段连续文字。 */
function InfoBlock({title,children}:{title:string;children:ReactNode}){
 return <section className="space-y-1"><h6 className="text-[11px] font-medium text-foreground">{title}</h6><div className="space-y-1 text-[11px] leading-relaxed text-muted-foreground">{children}</div></section>;
}
function InspectionPanel({compact,hidden,title,round,info,children}:{compact?:boolean;hidden?:boolean;title:'否决'|'位置';round:number;info:ReactNode;children:ReactNode}) {
 const veto=title==='否决';
 return <section hidden={hidden} aria-label={title} className="min-w-0 space-y-2 border-t border-border pt-2"
   data-testid={veto?'addition-vetoes':'addition-timing'}>
   <header className={compact?"float-right ml-1":"flex flex-wrap items-center gap-2"}>
     {!compact && <><span aria-hidden="true" className="rounded bg-primary/10 px-2 py-1 text-[11px] tabular-nums text-primary">{veto?'01':'02'}</span>
     <h3 className="text-sm font-semibold">{title}</h3></>}
     <FishSettingsHelp label={title+'说明'}>{compact && <p>{veto?'任一条件命中，本轮不加仓。':'方向全部满足且未被否决时检查位置。'}</p>}{info}</FishSettingsHelp>
     {!compact && <span className="ml-auto text-xs font-medium text-primary">第 {round} 次加仓</span>}
   </header>
   {!compact && <p className="text-[11px] text-muted-foreground">{veto?'任一启用条件命中，本轮不加仓。':'方向条件全部满足且未被否决时，按本轮位置判断是否加仓。'}</p>}
   {children}
 </section>;
}

function PositionSetting({hidden,label,children,wide=false}:{hidden?:boolean;label:ReactNode;children:ReactNode;wide?:boolean}){
 return <div hidden={hidden} className={`min-w-0 space-y-1${wide?' col-span-full':''}`}>
  <div className="flex min-h-6 flex-wrap items-center gap-1 text-muted-foreground">{label}</div>
  {children}
 </div>;
}
/** vetoStages：每次加仓「卖出」里的否决条件，存为方案的 vetoStages（afterAdditions = 第几次），与硬性终止同一套条件和引擎。 */
export function NewAdditionSections({part,compact,reductionOnly=false,inspection,inspectionRound,draft:all,setDraft,vetoStages,setVetoStages,imageRound,stickyRounds=false,positionExtra,onRemoveRound}:{part?:'加仓触发'|'安检通道'|'平衡线位置及冗余';compact?:boolean;reductionOnly?:boolean;inspection:boolean;inspectionRound?:[number,(index:number)=>void];onRemoveRound?:(addition:AdditionDraft,vetoStages?:VetoStagesDraft)=>void;draft:AdditionDraft;setDraft:(draft:AdditionDraft)=>void;vetoStages?:VetoStagesDraft;setVetoStages?:(draft:VetoStagesDraft)=>void;imageRound?:number;stickyRounds?:boolean;positionExtra?:ReactNode}) {
 const imageCapture=useSettingsImageCapture();
 const [position,setPositionTab]=useState(false);
 const positionTab=part?part!=='安检通道':position;
 const balance=part==='平衡线位置及冗余';
 const trigger=part==='加仓触发';
 const defs=useFeatureDefinitions(),choices=useMemo(()=>inspection ? inspectionMetricChoices(defs) : qualityFilterMenuChoices(defs),[defs,inspection]);
 const features=[...new Map(choices.map(c=>[c.featureId,c.group])).entries()];
 const ownRound=useState(0);
 const [selectedRound,setSelectedRound]=inspectionRound??ownRound;
 const count=Math.min(100,Math.max(1,Math.floor(Number(all.maxRounds)||1))),index=imageRound??Math.min(selectedRound,count-1);
 const roundIndices = Array.from({length:count}, (_, round) => round);
 const showRoundTabs = !stickyRounds || count <= 8;
 function navigateRoundTabs(event: KeyboardEvent<HTMLButtonElement>, round: number) {
  let next: number;
  switch (event.key) {
   case 'ArrowLeft': next = (round + count - 1) % count; break;
   case 'ArrowRight': next = (round + 1) % count; break;
   case 'Home': next = 0; break;
   case 'End': next = count - 1; break;
   default: return;
  }
  event.preventDefault();
  setSelectedRound(next);
  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus({preventScroll:true});
 }
 const metricDefinitions=useMemo(()=>qualityFilterDefinitions(defs),[defs]);
 const current=index?all.otherRounds[index-1]??all:all;
 // Optional fields missing in a later inspection round must not inherit the first round's inputs.
 const d=inspection?{...current,enabled:all.enabled}:{...all,...current};
 const growth=d.increaseMetrics??[];
 const availableGrowth=choices.filter(choice=>!growth.some(row=>row.choice===choice.key));
 const defaultGrowth=availableGrowth.find(choice=>choice.key===DEFAULT_INCREASE_METRIC)??availableGrowth[0]??choices[0];
 const priority=vetoStages?.mode==='addition-first-v2';
 const makeRounds=(length:number)=>{
   const rounds=all.otherRounds.slice();
   while(rounds.length<length){
     const next=copyRound(all);
     if(priority){
       const previous=rounds.at(-1)??all;
       for(const k of additionExitKeys)Object.assign(next,{[k]:structuredClone(previous[k])});
     }
     rounds.push(next);
   }
   return rounds;
 };
 const patch=(p:Partial<AdditionDraft>)=>{
   if('enabled' in p){setDraft({...all,...p});return;}
   const keys=additionExitKeys.filter(k=>k in p);
   if(!index && (!priority||!keys.length)){setDraft({...all,...p});return;}
   const others=makeRounds(count-1);
   if(priority&&!inspection){
     // 只沿用本次改动的保护参数，遇到该参数的下一份独立设置即停止。
     for(const k of keys){
       for(let j=index;j<others.length;j++){
         if(JSON.stringify(others[j][k])!==JSON.stringify(current[k]))break;
         others[j]={...others[j],[k]:structuredClone(p[k])};
       }
     }
   }
   if(index)others[index-1]={...current,...p};
   setDraft({...all,...(index?{}:p),otherRounds:others});
 };
 const setLimit=(value:string)=>{
   const limit=Math.min(100,Math.max(1,Math.floor(Number(value)||1)));
   setSelectedRound(Math.min(index,limit-1));
   setDraft({...all,maxRounds:value,repeat:limit>1,otherRounds:makeRounds(limit-1)});
 };
 const removeRound = () => {
  if (!onRemoveRound || count <= 1) return;
  const {enabled, quantityMode, quantity, atrRejectExit, marginRejectExit, positionVersion, continuation, alternativeRounds, attackFromRound, laterSellStages,
    otherRounds, repeat, maxRounds, ...first} = all;
  const rounds = [first, ...Array.from({length:Math.max(count-1, otherRounds.length)}, (_,i) => otherRounds[i] ?? copyRound(first))];
  rounds.splice(index,1);
  const removed = index+1;
  const shift = (n:number) => n > removed ? n-1 : n;
  const next:AdditionDraft = {...rounds[0], enabled, quantityMode, quantity, atrRejectExit, marginRejectExit, positionVersion,
    ...(continuation ? {continuation} : {}),
    repeat:count>2, maxRounds:String(count-1), otherRounds:rounds.slice(1),
    alternativeRounds:alternativeRounds?.filter((_,i)=>i!==index), attackFromRound:attackFromRound && shift(attackFromRound),
    laterSellStages:laterSellStages?.filter(s=>s.afterAdditions!==removed).map(s=>({...s,afterAdditions:shift(s.afterAdditions)}))};
  const stages=vetoStages?.stages.filter(s=>Number(s.afterAdditions)!==removed).map(s=>Number(s.afterAdditions)>removed
    ? {...s,afterAdditions:String(Number(s.afterAdditions)-1)} : s);
  onRemoveRound(next,vetoStages && stages ? {...vetoStages,enabled:vetoStages.enabled && stages.length>0,stages} : undefined);
  setSelectedRound(Math.min(index,count-2));
 };
 const timeControls = (row: MetricDraft, label: string, disabled: boolean, setTime: (time: AdditionMetricTime) => void,
  snapshot?: QualityBuyFilter['snapshot'], metric?: string) => {
  const choice = choices.find(item => item.key === row.choice);
  return <FishMetricTimeFields label={label} disabled={disabled} time={row.time} onChange={setTime}
    metric={metric ?? choice?.metric} featureId={choice?.featureId} snapshot={snapshot} definition={choice && metricDefinitions.get(choice.featureId)}/>;
 };
 /** 特征值、变量、方向、门槛与公式时间参数。 */
 const indicator=(row:ConditionDraft,label:string,update:(change:Partial<ConditionDraft>)=>void,disabled=!d.enabled,compact=false)=>{
  const feature=choices.find(c=>c.key===row.choice)?.featureId??row.choice.split(':')[0];
  const saved = row.savedStage ?? row.savedCondition;
  const comparison=inspection && isFullWindowPinChoice(row.choice);
  const select = (choice: string) => update({choice,time:choice.split(':')[0]===feature && row.time?.background ? row.time : undefined,savedCondition:undefined,savedStage:undefined,
    ...(isPhase(choice.split(":")[0])?{threshold:"0",direction:">",downCross:undefined}:inspection && isFullWindowPinChoice(choice)
      ? {threshold:pinInitialThreshold(choice),direction:defaultsToPinBelow(choice)?'>':'<'}
      : inspection && comparison ? {threshold:''} : {})});
  const seller=row===d.sellSwitch;
  const columns=comparison ? 'grid-cols-2' : compact?'grid-cols-2 [@container(min-width:420px)]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.5rem_5rem]':'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.5rem_5rem]';
  return <div className="space-y-1.5"><div className={`grid gap-1.5 ${seller?'grid-cols-2':columns}`}>
   <select aria-label={label.replace('{x}','特征值')} disabled={disabled} value={feature} className={field} onChange={e=>select(choices.find(c=>c.featureId===e.target.value)!.key)}><option value="" disabled>选择特征值</option>{features.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
   <select aria-label={label.replace('{x}','指标变量')} disabled={disabled} value={row.choice} className={field} onChange={e=>select(e.target.value)}><option value="" disabled>选择变量</option>{row.choice&&!choices.some(c=>c.key===row.choice)&&<option hidden disabled value={row.choice}>已保存指标：{row.choice}</option>}{choices.filter(c=>c.featureId===feature).map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select>
   <select aria-label={label.replace('{x}','方向')} className={field} disabled={disabled} value={row.downCross?.mode??row.direction} onChange={e=>update(seller?sellDirection(e.target.value):{direction:e.target.value as '<'|'>'})}>{seller&&<><SellDurationOptions/><option value="point">单点下穿</option><option value="range">区间下穿</option></>}<option value=">">&gt;</option><option value="<">&lt;</option></select>
   <input aria-label={label.replace('{x}',row.downCross&&!row.downCross.mode.startsWith('duration-')?'终点':'指标门槛')} className={comparison?field+' font-mono tabular-nums':field}
     style={comparison?{minWidth:`calc(${Math.max(6,row.threshold.length)}ch + 3rem)`}:undefined} disabled={disabled}
     {...(inspection && row.choice===PIN_DIFFERENCE_CHOICE ? {type:'text'} : {type:'number',step:'any'})}
     placeholder={row.downCross&&!row.downCross.mode.startsWith('duration-')?'终点':'门槛'} value={row.threshold} onChange={e=>update({threshold:pinThresholdDraft(row.choice,e.target.value)})}/>
  </div>{seller&&row.downCross&&<SellDownCrossFields label={label.replace('{x}','').trim()} value={row.downCross} disabled={disabled} onChange={downCross=>update({downCross})}/>}<TriggerCountField label={label.replace('{x}','').trim()} value={row.count} disabled={disabled} onChange={count=>update({count})}/>
  {timeControls(row,label.replace('{x}','').trim(),disabled,time=>update({time}),saved?.snapshot,saved?.metric)}</div>;
 };
 const prerequisiteRow=(row:ConditionDraft,i:number)=><div key={i} className="flex items-center gap-1.5" data-testid="addition-prerequisite">
  <div className="min-w-0 flex-1">{indicator(row,`加仓方向条件 ${i+1} {x}`,change=>patch({extraConditions:d.extraConditions.map((item,j)=>j===i?{...item,...change}:item)}))}</div>
  <button type="button" disabled={!d.enabled} aria-label={`删除加仓方向条件 ${i+1}`} className="shrink-0 px-1 text-[11px] text-muted-foreground hover:text-destructive disabled:opacity-40" onClick={()=>patch({extraConditions:d.extraConditions.filter((_,j)=>j!==i)})}>删除</button>
 </div>;
 const box=d.source==='structure';
 const nativeActive=!d.impulse?.skipNative&&!d.impulse1115?.skipNative&&!d.classified?.some(p=>p.skipNative);
 const combined=box&&d.structure.kSource==='guard'&&!!d.structure.guardPlusVersion;
 const period=structureDbl5Timeframe(d.structure),profile=DBL5_PROFILES[period];
 const standardPositionName=box&&d.structure.algorithm==='dbl5'&&d.structure.kSource==='guard'?profile.label:'箱体／指标位置';
 const nativePositionName=combined?DBL5_GUARD_PLUS_DISPLAY_NAME:standardPositionName;
 const positions=(impulse:Impulse5mDraft|undefined,impulse1115:Impulse1115Draft|undefined,native=nativeActive,classified=d.classified):Pick<AdditionDraft,'impulse'|'impulse1115'|'classified'>=>({
  classified:classified?.length?classified.map(p=>({...p,skipNative:native?undefined:true})):undefined,
  impulse:impulse&&{...impulse,skipNative:!native&&!impulse1115&&!classified?.length?true:undefined},
  impulse1115:impulse1115&&{...impulse1115,skipNative:native?undefined:true},
 });
 const selectNativePosition=(useCombined:boolean,checked:boolean)=>{
  const selection=positions(d.impulse,d.impulse1115,checked);
  if(useCombined&&checked){
   const original=d.structure.algorithm==='dbl5'?selectStructureTimeframe(d.structure,'5m',defs):defaultStructureAddition('dbl5',defs);
   const structure=selectStructureGuardVersion({...original,kSource:'guard'},CURRENT_GUARD_VERSION);
   patch({...selection,source:'structure',structure:{...structure,guardPlusVersion:structure.guardPlusVersion??DBL5_GUARD_PLUS_VERSION}});
  }else if(combined){
   const structure={...d.structure};
   delete structure.guardPlusVersion;
   delete structure.guardPlusImpulseBufferAtr;
   patch({...selection,structure});
  }else{
   patch(selection);
  }
 };
 const usesGuard=nativeActive&&d.structure.kSource==='guard'&&d.source==='structure';
 const legacyStopNote=[
  usesGuard?(d.impulse?'防守线触发时按 5 分钟收盘确认（上涨期 1 根、震荡期 2 根）；急拉线触发时盘中碰到本次 K 即卖出。':'原版：5 分钟收盘跌破 K 即卖出（上涨期 1 根、震荡期连续 2 根；影线不算）。'):
   nativeActive||d.impulse?'价格盘中碰到本次加仓的 K 即卖出全部持仓。':'',
  d.impulse1115?`${IMPULSE_1115_DISPLAY_NAME} 成交后，一根 5 分钟 K 线收盘严格低于本次 K 即确认卖出。`:'',
 ].join('');
 const kExplanation=<> <p>{d.kStopVersion===ADDITION_K_TOUCH_VERSION?'低于或等于 K 即按 K 卖出全部余仓与加仓；开盘越线按开盘价。影线算，不等 1 分钟或 5 分钟收盘确认。':legacyStopNote}</p>{d.kStopVersion===ADDITION_K_TOUCH_VERSION&&<p className="text-[10px] text-primary">本次加仓成交后，K / K′ 采用即时触价。</p>}</>;
 const supportFields=()=>{const cut:NonNullable<AdditionDraft['supportReduction']>=d.supportReduction??{enabled:false,minDropAtr:'0.5',maxPct:'80',exitEnabled:false,exitAfterDrops:'3',version:2},set=(next:Partial<typeof cut>)=>patch({supportReduction:{...cut,...next}});
    return <><label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" aria-label="支撑线下移时减仓" disabled={!d.enabled} checked={cut.enabled} onChange={e=>set({enabled:e.target.checked})}/><span className={cut.enabled?'font-medium':'text-muted-foreground'}>支撑下移减仓</span></label>
     <div className={`flex flex-wrap items-center gap-1.5 text-muted-foreground ${cut.enabled?'':'opacity-55'}`} data-testid="addition-support-reduction">下移 ≥<input aria-label="支撑下移ATR倍数" type="number" min="0" step="any" disabled={!d.enabled||!cut.enabled} value={cut.minDropAtr} onChange={e=>set({minDropAtr:e.target.value})} className={cell+' shrink-0 font-mono tabular-nums'} style={{width:`calc(${Math.max(4,cut.minDropAtr.length)}ch + 3.2rem)`,minWidth:'5.5rem'}}/>ATR<span className="px-0.5 text-muted-foreground/50">·</span>单次最多减<input aria-label="单次减仓上限" type="number" min="0" max="100" step="any" disabled={!d.enabled||!cut.enabled} value={cut.maxPct} onChange={e=>set({maxPct:e.target.value})} className={cell+' shrink-0 font-mono tabular-nums'} style={{width:`calc(${Math.max(4,cut.maxPct.length)}ch + 3.2rem)`,minWidth:'5.5rem'}}/>%
      <label className="ml-1 inline-flex items-center gap-1 whitespace-nowrap" title="11-03 修正：减仓后加仓的成本线取整笔真实保本价，减仓所得不再重复计入落袋（不勾＝11-02 原版，已存的方案和模板照旧按原版算，结果不变）"><input type="checkbox" className="h-3 w-3 accent-[hsl(var(--primary))]" aria-label="减仓后不重复计落袋" disabled={!d.enabled||!cut.enabled} checked={cut.version===2} onChange={e=>set({version:e.target.checked?2:undefined})}/>减仓后不重复计落袋</label></div>
     <label className={`flex items-center gap-2 whitespace-nowrap ${cut.enabled?'':'opacity-55'}`}><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" aria-label="K连续下移全仓卖出" disabled={!d.enabled||!cut.enabled} checked={!!cut.exitEnabled} onChange={e=>set({exitEnabled:e.target.checked})}/><span className={cut.exitEnabled&&cut.enabled?'font-medium':'text-muted-foreground'}>连续下移全卖</span></label>
     <div className={`flex flex-wrap items-center gap-1.5 text-muted-foreground ${cut.enabled&&cut.exitEnabled?'':'opacity-55'}`} data-testid="addition-support-drop-exit">K 连续下移<input aria-label="K连续下移次数" type="number" min="1" max="20" step="1" disabled={!d.enabled||!cut.enabled||!cut.exitEnabled} value={cut.exitAfterDrops??'3'} onChange={e=>set({exitAfterDrops:e.target.value})} className={cell+' shrink-0 font-mono tabular-nums'} style={{width:`calc(${Math.max(4,(cut.exitAfterDrops??'3').length)}ch + 3.2rem)`,minWidth:'5.5rem'}}/>次即全仓卖出<span className="text-[10px] text-muted-foreground/70">加仓后重新计数</span></div></>;};
 if(reductionOnly)return <section aria-label="按轮减仓" className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs">
   {supportFields()}
 </section>;
 return <section className={inspection?"holding-inspection space-y-2 text-xs":"space-y-2 border-t border-border/50 pt-2 text-xs"} data-testid="quality-addition-editor">
  {inspection ? <>
   <div hidden={!!part&&!trigger} className="flex flex-wrap items-center justify-between gap-2"><label className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground"><input aria-label="启用条件加仓" type="checkbox" checked={d.enabled} onChange={e=>patch({enabled:e.target.checked})} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"/>启用条件加仓</label>
  <div className="flex flex-wrap items-center gap-1">
    <label className="flex flex-wrap items-center gap-2 text-[11px]">加仓执行口径<select aria-label="加仓执行口径" className={field} value={all.positionVersion??'legacy-mirror'} onChange={e=>setDraft({...all,positionVersion:e.target.value==='legacy-mirror'?undefined:HOLDING_LEDGER_ADDITION_VERSION})}><option value={HOLDING_LEDGER_ADDITION_VERSION}>通用持仓账 · 镜像可选</option><option value="legacy-mirror">历史口径 · 镜像成交后</option></select></label>
    <FishSettingsHelp label="加仓执行口径说明"><p>{all.positionVersion===HOLDING_LEDGER_ADDITION_VERSION?'镜像不是加仓前提。未发生卖出时，按全部实际持仓、落袋盈亏 0 计算；发生镜像或减仓后，按当时余仓、剩余成本及已实现净盈亏计算。预算不足或已清仓时不加仓。':'此方案保留历史镜像前置规则。需要无镜像加仓时，选择通用持仓账并保存新方案或副本；旧模板和历史轮次不变。'}</p></FishSettingsHelp>
  </div></div>
  </> : <>

  {!compact&&<RejectedExitOptions all={all} setDraft={setDraft} vetoStages={vetoStages}/>}
  </>}
  {inspection && (!part||trigger) && imageRound == null && <FishAdditionContinuation enabled={all.enabled} value={all.continuation}
    onChange={continuation=>setDraft({...all,continuation})}/>}
  {inspection && <div className={`flex flex-wrap items-center gap-2 ${stickyRounds ? 'addition-round-picker' : ''}`}>
   {inspection && (!part||trigger) && <>
   <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
    最多加仓<input aria-label="最多加仓次数" type="number" min="1" max="100" step="1" disabled={!d.enabled} value={all.maxRounds} onChange={e=>setLimit(e.target.value)} className={field+' w-16'}/>次
   </label>
   {onRemoveRound && !imageCapture && <button type="button" disabled={!d.enabled || count<=1} onClick={removeRound} className="rounded px-2 py-1 text-[11px] text-destructive disabled:opacity-40">删除第 {index+1} 次加仓</button>}
   </>}
   {showRoundTabs && <div role="tablist" aria-label="选择加仓轮次" className="addition-round-tabs flex flex-wrap gap-1">
    {roundIndices.map(round => <button key={round} type="button" role="tab" aria-selected={index===round}
     className={`rounded px-2 py-1 text-[11px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${index===round?'bg-primary/15 text-primary':'bg-muted/40 text-muted-foreground hover:bg-muted'}`}
     tabIndex={index===round ? 0 : -1} onKeyDown={event=>navigateRoundTabs(event,round)}
     onClick={()=>setSelectedRound(round)}>第 {round+1} 次</button>)}
   </div>}
   {/* The selected tab already supplies the round label to the image export when both controls exist. */}
   {stickyRounds && <select aria-label="选择加仓轮次" value={index} onChange={e=>setSelectedRound(Number(e.target.value))}
    className={field+' addition-round-select'} data-compact-only={showRoundTabs ? '' : undefined}
    data-settings-image-skip={showRoundTabs ? '' : undefined}>
    {roundIndices.map(round => <option key={round} value={round}>第 {round+1} 次</option>)}
   </select>}
  </div>}

  {inspection ? <>

  {compact && !part && <div className="cook-phases" role="group" aria-label="加仓条件" data-settings-image-skip="">
    <button type="button" aria-pressed={!positionTab} onClick={()=>setPositionTab(false)}>否决</button>
    <button type="button" aria-pressed={positionTab} onClick={()=>setPositionTab(true)}>位置</button>
  </div>}
  <InspectionPanel hidden={compact && positionTab} compact={compact} title="否决" round={index+1} info={<div className="space-y-2">
   <p>方向满足、新 C 出现之后再看这里：任一勾选的条件在加仓那一刻成立，这一次就不加仓，继续等下一个新 C。只用已收盘的 5 分钟 K 线，ATR 为 5 分钟 ATR(14)。</p>
   <ul className="list-disc space-y-0.5 pl-4"><li>持仓期间急跌：买入后任意 N 分钟内（窗口首根开盘 → 末根收盘）跌幅达到设定值，与硬性终止「N 分钟内跌幅」同口径；跌幅留空即不用这一组。</li><li>长上影线：冲高被砸，上方抛压重。</li><li>向下大插针：有人砸盘、扫止损，K 容易被打到。</li><li>高震荡：波动放大或来回多、净涨少，加仓后被扫几乎必然。</li><li>未收复最高点前不再加（冲高回落两行各自可勾）：某次加仓被冲高回落否决后锁住，之后只要还没有一根 5 分钟收盘价回到当时的持仓最高点，后面每一个新 C、每一次加仓都不加（不论那一次有没有勾否决）；收复后解锁。防止挡掉一次后在下一个新 C 又加进去（PENGU 04-23 的情况）。</li><li>冲高回落·仅ATR：只按 ATR 判断回落、不看百分比。回放里胜率明显更高，但会把 SAPIEN 这类大单也挡掉（+3936 → +533）；与「冲高回落（且 4%）」各自勾选，同时勾上时以先成立的为准，相当于只用这一条。</li><li>冲高回落：从持仓最高点已明显回落、还没收复。可按 ATR、按百分比，或两者「且 / 或」组合；两项都填默认「且」；哪一项留空就不用那一项（回放里 ATR 更能分出成败，百分比适合再要求回落的绝对幅度够大）。</li></ul>
   <ul className="list-disc space-y-0.5 pl-4">
    <li>每一次加仓的否决各自独立：第 1、2、3……次各用自己标签页里勾选的条件，某一次没有勾就没有否决，不会沿用前一次的设置。</li>
    <li>冲高回落的「持仓最高点」从首次买入算起，不是从上一次加仓算起。</li>
    <li>持仓期间急跌从首次买入一直查到加仓那一刻：只要持仓中出现过一次，之后每一次加仓都会被否决，涨回去也不恢复。</li>
    <li>二次急跌未收复：一次连续下跌只计一次；反弹脱离门槛后再跌才计第二次。触发后需 5 分钟收盘收复首次急跌前高才恢复。每次加仓须单独启用；原始支撑线不变。</li>
    <li>原有否决的数据缺失说明（新二次急跌遇历史缺口会报错）：加仓那一刻拿不到 5 分钟 ATR，或「持仓期间急跌」缺 1 分钟线时，这些条件视为不成立，照常加仓。</li>
   </ul>
   <p>被否决的加仓会记在结果里（悬停卖出列可看时间与原因）。</p></div>}>
   {/* 【用户要求】2026-11-03 回放里的三组否决做成预设，点一下设好当前这一次加仓（之后仍可手改） */}
   <FishQualityEntryVetoEditor inspection key={index} definitions={defs} draft={d.entryVetoes??vetoDraftOf()} setDraft={entryVetoes=>patch({entryVetoes})} enabled={d.enabled}/>
   <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">回放预设</summary>   <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground" data-testid="addition-veto-presets">
    {VETO_PRESETS.map(p=><button key={p.name} type="button" disabled={!d.enabled} title={p.detail} aria-label={`否决预设 ${p.name}`} className="rounded border border-border/60 px-2 py-0.5 hover:bg-muted disabled:opacity-40" onClick={()=>{const base=d.entryVetoes??vetoDraftOf(),next={...base};for(const [kind,v] of Object.entries(p.set) as [Exclude<AdditionEntryVetoKind,'indicator'>,Partial<VetoFieldDraft>|false][])next[kind]={...base[kind],...(v===false?{enabled:false}:{enabled:true,...v})};patch({entryVetoes:next});}}>{p.name}</button>)}
    <FishQualityInfo label="否决预设说明"><div className="space-y-1.5 text-[11px]"><p>「组合算法1」44 场回放（基准约 +5590；去掉最赚 2 笔后基准约 +230）：</p><ul className="list-disc space-y-0.5 pl-4">{VETO_PRESETS.map(p=><li key={p.name}><span className="font-medium">{p.name}</span>：{p.detail}</li>)}</ul><p className="text-muted-foreground">预设只改冲高回落、冲高回落·仅ATR、长上影线三项，其他否决保持原样；只作用于当前选中的这一次加仓。</p></div></FishQualityInfo></div></details>
  </InspectionPanel>
  <InspectionPanel hidden={compact && !positionTab} compact={compact} title="位置" round={index+1} info={<div className="space-y-3">
   <p className="text-muted-foreground">同一轮只成交一次。{d.classified?.length?'原位置和分类位置可并选，先达标者成交；同分钟原位置优先。':d.impulse
     ?`同分钟依次评估${[nativeActive?nativePositionName:null,IMPULSE_5M_DISPLAY_NAME,d.impulse1115?IMPULSE_1115_DISPLAY_NAME:null].filter(Boolean).join('、')}。`
     :nativeActive&&d.impulse1115
     ?`同分钟先评估「${nativePositionName}」，再评估「${IMPULSE_1115_DISPLAY_NAME}」。`
     :'基础位置与组合版可切换，独立急拉可单用或并选。'}</p>
   <InfoBlock title="指标 · S / T / K">
    <p>加仓条件（自选指标）在所选周期收盘达标、且加仓价 T 比最新成本线 S 至少高出 n 个 5 分钟 ATR(14) 时加仓（入场距离留空＝不检查）；K＝T − m × ATR，碰到 K 卖出全部持仓。S：首次加仓为首次买入价，之后为上一次实际加仓的定量线。「方向」里的其它指标条件须在同一时刻同时满足。</p>
    <p>这是 10-31 时的加仓方式（11-01 改成箱体位置后一度取消，11-04 应用户要求恢复）；涨幅门槛选「相对持仓均价」即与 10-31 版同一口径。</p>
   </InfoBlock>
   <InfoBlock title="箱体位置（5 分钟线）">
    <p>新 C（{d.structure.algorithm==='dbl5'?'DBL-5 支撑抬高含完整台阶与内部箱底抬高':'SBS-5M 确认已含冻结后的独立测试；回踩只用正式支撑的再次测试成功'}）收盘确认后，下一分钟开盘加仓；每个箱体最多加仓一次，候选箱体不参与。</p>
   </InfoBlock>
   <InfoBlock title="K = 旧C / 新C − n × ATR">
    <p>每次加仓自己选 K 的基准。旧 C（默认）：新 C 产生前仍然有效的上一箱体支撑，始终多留一个箱体空间作冗余，给行情呼吸的时间。新 C：本次事件刚产生的箱体支撑，K 更高、同一位置可加的币数更多，但止损也更近。K 再减去 n 个 5 分钟 ATR(14)（n 可为 0）；成交价位按交易所报价步长向下取整。</p>
    <p>选旧 C 时：首个箱体、或中途支撑失效时没有旧 C，不加仓。无论哪种，新 K 低于上一次的 K 时都不加仓。</p>
    <p>K 最小距离：K 离加仓价 T 不足 x% 时，改用 T×(1−x%) 当 K（按报价步长向下取整），加仓量和碰 K 卖出都按它算。回放里失败的加仓多是 K 只离现价 1–2%，正常抖动就碰到，平衡公式又把加仓放大 5–9 倍；放宽后加得更少、也不容易被扫。放宽后若低于上一次的 K，这次照样不加。留空＝不限。</p>
   </InfoBlock>
  </div>}>
   <div className="space-y-2 text-[11px]">
    <div hidden={balance} role="group" aria-label="本轮位置策略" className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3" data-testid="addition-position-choices">
     <label className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-muted-foreground has-[:checked]:order-first has-[:checked]:bg-primary/10 has-[:checked]:font-medium has-[:checked]:text-primary">
      <input className="shrink-0" type="checkbox" checked={nativeActive&&combined} disabled={!d.enabled||!!d.impulse||nativeActive&&combined&&!d.impulse1115&&!d.classified?.length}
        onChange={e=>selectNativePosition(true,e.target.checked)}/>
      <span className="min-w-0 [overflow-wrap:anywhere]">{DBL5_GUARD_PLUS_DISPLAY_NAME}</span>
     </label>
     <label className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-muted-foreground has-[:checked]:order-first has-[:checked]:bg-primary/10 has-[:checked]:font-medium has-[:checked]:text-primary">
      <input className="shrink-0" type="checkbox" checked={!!d.impulse1115} disabled={!d.enabled}
        onChange={e=>patch(positions(d.impulse,e.target.checked?{bufferAtr:String(DBL5_GUARD_PLUS_PARAMS.bufferAtr),minDistancePct:''}:undefined,
          e.target.checked?nativeActive:nativeActive||!d.impulse&&!d.classified?.length))}/>
      <span className="min-w-0 [overflow-wrap:anywhere]">{IMPULSE_1115_DISPLAY_NAME}</span>
     </label>
     {([1,2] as const).map(mainClass=><label key={mainClass} className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-muted-foreground has-[:checked]:order-first has-[:checked]:bg-primary/10 has-[:checked]:font-medium has-[:checked]:text-primary">
      <input className="shrink-0" type="checkbox" checked={!!d.classified?.some(p=>p.mainClass===mainClass)} disabled={!d.enabled} onChange={e=>{
       const next=e.target.checked?[...(d.classified??[]),{...defaultClassifiedImpulsePosition(mainClass,defs),bufferAtr:String(DBL5_GUARD_PLUS_PARAMS.bufferAtr),minDistancePct:''}].sort((a,b)=>a.mainClass-b.mainClass):d.classified?.filter(p=>p.mainClass!==mainClass);
       patch(positions(d.impulse,d.impulse1115,e.target.checked?nativeActive:nativeActive||!d.impulse&&!d.impulse1115&&!next?.length,next));
      }}/><span className="min-w-0 [overflow-wrap:anywhere]">{classifiedImpulsePositionLabel(mainClass)}</span>
     </label>)}
     <label className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-muted-foreground has-[:checked]:order-first has-[:checked]:bg-primary/10 has-[:checked]:font-medium has-[:checked]:text-primary">
      <input className="shrink-0" type="checkbox" checked={nativeActive&&!combined} disabled={!d.enabled||nativeActive&&!combined&&!d.impulse&&!d.impulse1115&&!d.classified?.length}
        onChange={e=>selectNativePosition(false,e.target.checked)}/>
      <span className="min-w-0 [overflow-wrap:anywhere]">{standardPositionName}</span>
     </label>
     <label className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1.5 text-muted-foreground has-[:checked]:order-first has-[:checked]:bg-primary/10 has-[:checked]:font-medium has-[:checked]:text-primary"
       title={combined?`切换到防守线或先启用独立急拉，再取消组合版，即可选用「${IMPULSE_5M_DISPLAY_NAME}」。`:undefined}>
      <input className="shrink-0" type="checkbox" checked={!!d.impulse} disabled={!d.enabled||combined}
        onChange={e=>patch(positions(e.target.checked?{bufferAtr:'0',minDistancePct:''}:undefined,d.impulse1115,
          e.target.checked?nativeActive:nativeActive||!d.impulse1115&&!d.classified?.length))}/>
      <span className="min-w-0 [overflow-wrap:anywhere]">{IMPULSE_5M_DISPLAY_NAME}</span>
     </label>
    </div>
    <div className={`grid items-start gap-2${!compact&&nativeActive&&d.impulse1115&&!combined?' grid-cols-[minmax(0,3fr)_minmax(0,2fr)]':''}`}>
    {nativeActive&&
    <div className="min-w-0 space-y-2 rounded border border-border/60 p-2">
   <h6 className="font-medium">{nativePositionName}参数</h6>
   <div className={`grid items-start gap-3${!compact&&combined?' grid-cols-[minmax(0,3fr)_minmax(0,2fr)]':''}`}>
   <div className="min-w-0 space-y-1 [container-type:inline-size]" data-testid="addition-defense-settings">
   {combined&&<h6 className="font-medium">防守线</h6>}
   <div className={compact?"cook-position-fields":"grid gap-x-3 gap-y-2 [@container(min-width:420px)]:grid-cols-2"}>
    <PositionSetting hidden={balance} label="位置算法">
    <select aria-label="加仓条件来源" disabled={!d.enabled||combined} value={d.source} className={field+' h-7 w-full'} onChange={e=>patch({source:e.target.value as AdditionDraft['source'],choice:d.choice||choices[0]?.key||'',...(e.target.value==='structure'?{structure:defaultStructureAddition(d.structure.algorithm,defs),structureBuffer:'0'}:{entryDistanceAtr:d.entryDistanceAtr||'2',supportOffsetAtr:d.supportOffsetAtr||'1.5'})})}><option value="structure">箱体 · DBL / SBS</option><option value="custom">指标 · S / T / K</option></select>
    </PositionSetting>
    {/* 【用户要求】2026-11-04 恢复「指标＋入场距离（S/T/K）」：指标达标、且 T 高出成本线 S 足够时加仓，K＝T−m×ATR */}
    {nativeActive&&d.source==='custom'&&<>
    <PositionSetting hidden={balance} label="加仓条件" wide>
     <div data-testid="addition-sttk-trigger">{indicator(d,'加仓条件 {x}',change=>patch(change),!d.enabled,true)}</div>
    </PositionSetting>
    <PositionSetting hidden={balance} label="入场距离">
    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground" data-testid="addition-entry-distance">T ≥ S ＋<input aria-label="入场距离ATR倍数" type="number" min="0" step="any" placeholder="不限" disabled={!d.enabled} value={d.entryDistanceAtr??''} onChange={e=>patch({entryDistanceAtr:e.target.value})} className={cell+' w-24 max-w-full'}/>ATR<span className="text-[10px] text-muted-foreground/70">T 加仓价 · S 成本线</span></div>
    </PositionSetting>
    <PositionSetting hidden={trigger} label="K =">
    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground" data-testid="addition-sttk-k">T −<input aria-label="K回撤ATR倍数" type="number" min="0" step="any" disabled={!d.enabled} value={d.supportOffsetAtr} onChange={e=>patch({supportOffsetAtr:e.target.value})} className={cell+' w-14'}/>× ATR</div>
    </PositionSetting></>}
    {nativeActive&&box&&<>
    <PositionSetting hidden={balance} label={<>箱体算法 <FishQualityInfo label="箱体算法版本说明"><BoxAlgorithmVersionNotes/></FishQualityInfo><span className="font-mono text-[10px] text-primary" data-testid="addition-box-version" title="保存时冻结的版本">{structureVersionLabel(d.structure)}</span></>}>
    <select aria-label="箱体加仓算法" className={field+' h-7 w-full'} disabled={!d.enabled||combined} value={period==='1h'?'1h':d.structure.algorithm} onChange={e=>{
      const next=e.target.value;
      if(d.structure.algorithm==='dbl5'&&next!=='sbs5m'){
        patch({structure:selectStructureTimeframe(d.structure,next==='1h'?'1h':'5m',defs)});
        return;
      }
      const structure={...defaultStructureAddition(next==='sbs5m'?'sbs5m':'dbl5',defs),
        kSource:next==='sbs5m'&&d.structure.kSource==='guard'?'previous' as const:d.structure.kSource};
      patch({structure:next==='1h'?selectStructureTimeframe(structure,'1h',defs):structure});
    }}><option value="dbl5">{DBL5_PROFILES['5m'].label} · 达瓦斯下轨</option><option value="1h">{DBL5_PROFILES['1h'].label} · 达瓦斯下轨</option><option value="sbs5m">{boxAlgorithmVersion(CURRENT_BOX_VERSION.sbs5m)!.label} · 台阶支撑</option></select>
    </PositionSetting>
    <PositionSetting hidden={balance} label="箱体时间">
    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>K 线周期 5m</span>
      {d.structure.algorithm==='dbl5' ? <label>几何窗口 <input aria-label="箱体加仓几何窗口（分钟）" type="number" min={4*profile.minutes} max={2016*profile.minutes} step={profile.minutes}
        disabled={!d.enabled} className={cell+' w-24'} value={Number.isNaN(d.structure.definition.DBL5_config?.window_minutes) ? '' : d.structure.definition.DBL5_config?.window_minutes ?? dbl5Defaults(period).window_minutes}
        onChange={e=>{const window_minutes=e.target.valueAsNumber;patch({structure:{...d.structure,definition:{...d.structure.definition,DBL5_config:{...d.structure.definition.DBL5_config,window_minutes}}}});}}/> 分钟</label>
        : <label>箱体形成 <input aria-label="箱体加仓形成窗口（根）" type="number" min="2" max="288" step="1" disabled={!d.enabled}
          className={cell+' w-24'} value={Number.isNaN(d.structure.definition.SBS5M_config?.box_formation_bars) ? '' : d.structure.definition.SBS5M_config?.box_formation_bars ?? SBS5M_DEFAULTS.box_formation_bars}
          onChange={e=>{const box_formation_bars=e.target.valueAsNumber;patch({structure:{...d.structure,definition:{...d.structure.definition,SBS5M_config:{...d.structure.definition.SBS5M_config,box_formation_bars}}}});}}/> 根</label>}
    </div>
    </PositionSetting>
    <PositionSetting hidden={balance} label="触发事件">
    <select aria-label="箱体加仓时机" className={field+' h-7 w-full'} disabled={!d.enabled} value={d.structure.trigger} onChange={e=>patch({structure:{...d.structure,trigger:e.target.value as StructureAdditionRule['trigger']}})}><option value="raise">支撑抬高确认</option><option value="confirm">新箱体确认（含基准）</option>{d.structure.algorithm==='sbs5m'&&<option value="retest">独立回踩成功</option>}</select>
    </PositionSetting>
    <PositionSetting hidden={trigger} label={combined?'防守线 K':'K ='}>
    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground" data-testid="addition-k-row">
      <select aria-label="K基准箱体" title="旧C：上一箱体的支撑（多留一个箱体作冗余）；新C：本次事件刚产生的箱体支撑；防守线：DBL-5 分上涨 / 震荡留冗余、收盘确认跌破的线" className={field+' h-7 w-32 max-w-full'} disabled={!d.enabled||combined} value={d.structure.kSource??'previous'} onChange={e=>patch({structure:{...d.structure,kSource:e.target.value as NonNullable<StructureAdditionRule['kSource']>}})}><option value="previous">旧C</option><option value="current">新C</option>{d.structure.algorithm==='dbl5'&&<option value="guard">{dbl5GuardVersion(d.structure.definition.DBL5_config)===DBL5_RETEST_GUARD_VERSION?boxAlgorithmVersion(DBL5_RETEST_GUARD_VERSION)!.label:`${boxAlgorithmVersion(CURRENT_GUARD_VERSION)!.label}（更结实）`}</option>}</select>
      <span className="inline-flex items-center gap-1">−<input aria-label="箱体支撑冗余" type="number" min="0" step="any" disabled={!d.enabled} value={d.structureBuffer} onChange={e=>patch({structureBuffer:e.target.value,structure:{...d.structure,bufferUnit:'atr'}})} className={cell+' w-14'}/>{d.structure.bufferUnit==='percent'?'% × C':'× ATR'}</span>
    </div>
    </PositionSetting>
    {d.structure.kSource==='guard'&&<>
    <PositionSetting hidden={trigger} label="版本">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Dbl5GuardVersionSelect value={dbl5GuardVersion(d.structure.definition.DBL5_config)} disabled={!d.enabled||combined}
          onChange={version=>patch({structure:selectStructureGuardVersion(d.structure,version)})}/>
        {dbl5GuardVersion(d.structure.definition.DBL5_config)===DBL5_RETEST_GUARD_VERSION&&<span className="text-[10px] text-muted-foreground">首根低点等独立回踩确认后再判断加仓</span>}
      </div>
    </PositionSetting>
    <PositionSetting hidden={trigger} label={<>防守线 <FishQualityInfo label="防守线说明"><GuardLineNotes/></FishQualityInfo></>} wide>
     <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-muted-foreground" data-testid="addition-guard-row">
      <select aria-label="防守线类型" className={field+' h-7 w-28 max-w-full'} disabled={!d.enabled} value={d.structure.guardTrendOnly?'trend':'both'} onChange={e=>patch({structure:{...d.structure,guardTrendOnly:e.target.value==='trend'?true:undefined}})}><option value="both">实线和虚线</option><option value="trend">只用实线</option></select>
      <label className="inline-flex max-w-full flex-wrap items-center gap-1">上涨期 箱底 −<span className="inline-flex items-center gap-1"><input aria-label="上涨期防守冗余" type="number" min="0" step="0.1" disabled={!d.enabled} value={d.structure.definition.DBL5_config?.guard_trend_atr??DBL5_GUARD_DEFAULTS.guard_trend_atr} onChange={e=>{const v=Number(e.target.value);if(e.target.value!==''&&Number.isFinite(v)&&v>=0)patch({structure:{...d.structure,definition:{...d.structure.definition,DBL5_config:{...d.structure.definition.DBL5_config,guard_trend_atr:v}}}});}} className={cell+' w-14'}/>ATR</span></label>
      <label className="inline-flex max-w-full flex-wrap items-center gap-1">震荡期 区间底 −<span className="inline-flex items-center gap-1"><input aria-label="震荡期防守冗余" type="number" min="0" step="0.1" disabled={!d.enabled} value={d.structure.definition.DBL5_config?.guard_range_atr??DBL5_GUARD_DEFAULTS.guard_range_atr} onChange={e=>{const v=Number(e.target.value);if(e.target.value!==''&&Number.isFinite(v)&&v>=0)patch({structure:{...d.structure,definition:{...d.structure.definition,DBL5_config:{...d.structure.definition.DBL5_config,guard_range_atr:v}}}});}} className={cell+' w-14'}/>ATR</span></label>
     </div>
    </PositionSetting></>}
    <PositionSetting hidden={trigger} label={combined?'两线共用 K 最小距离':'最小距离'}>
    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground" data-testid="addition-k-min-distance">K 离加仓价 ≥<span className="inline-flex items-center gap-1"><input aria-label="K最小距离" type="number" min="0" step="0.1" placeholder="不限" disabled={!d.enabled} value={d.structure.minDistancePct??''} onChange={e=>{const v=e.target.value.trim();patch({structure:{...d.structure,minDistancePct:v===''?undefined:Number(v)}});}} className={cell+' w-14'}/>%</span><span className="text-[10px] text-muted-foreground/70">不足按此算加仓量与止损</span></div>
    </PositionSetting></>}
   </div>
   </div>
   {combined&&<section className="min-w-0 space-y-2 rounded border border-border/60 p-2" data-testid="addition-combined-impulse-settings">
     <div className="flex items-center gap-1"><h6 className="font-medium">急拉线</h6>
       <FishSettingsHelp label="组合版急拉线说明">
     <p className="text-muted-foreground">{DBL5_GUARD_PLUS_PARAMS.pauseBars} 根 K 线紧凑整理后，观察接下来最多 {DBL5_GUARD_PLUS_PARAMS.windowBars} 根内的首次急拉和收盘突破。</p>
     <p className="text-muted-foreground">急拉参考＝起涨低点 − 所设倍数 × 急拉前的 5 分钟 ATR(14)。</p>
         {compact&&<p>箱体事件与首次急拉都可触发。两条参考同时有效时，按较高参考的规则计算 K。</p>}
       </FishSettingsHelp>
     </div>
     <label className="grid grid-cols-1 gap-1">
       <span className="text-muted-foreground">急拉参考冗余</span>
       <span className="flex flex-wrap items-center gap-1">
         <input type="number" aria-label="组合版急拉冗余 ATR" min="0" step="any" disabled={!d.enabled} className={cell+' w-24 max-w-full'}
           value={Number.isNaN(d.structure.guardPlusImpulseBufferAtr)?'':d.structure.guardPlusImpulseBufferAtr??DBL5_GUARD_PLUS_PARAMS.bufferAtr}
           onChange={event=>patch({structure:{...d.structure,guardPlusVersion:DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION,
            guardPlusImpulseBufferAtr:event.currentTarget.valueAsNumber}})}/>
         × ATR
       </span>
     </label>
     <GuardPlusEvidence impulseBufferAtr={d.structure.guardPlusImpulseBufferAtr}/>
   </section>}
   </div>
   {!compact&&combined&&<p className="text-muted-foreground" data-testid="addition-combined-position-rule">箱体事件与首次急拉都可触发。同一时点两条参考均有效时取较高的参考，再按该参考的规则计算 K。</p>}
   </div>}
   {d.impulse1115&&<FishQualityImpulsePositions compact={compact} impulse1115={d.impulse1115}
     inputClass={cell+' w-20 max-w-full'} disabled={!d.enabled} change={position=>patch(positions(d.impulse,position))}/>}
   </div>
   {d.impulse&&<FishQualityImpulse5mSettings compact={compact} position={d.impulse} inputClass={cell+' w-20 max-w-full'}
     disabled={!d.enabled} change={position=>patch(positions(position,d.impulse1115))}/>}
   {!!d.classified?.length&&<FishClassifiedImpulsePositions compact={compact} positions={d.classified} disabled={!d.enabled} change={next=>patch(positions(d.impulse,d.impulse1115,nativeActive,next))}/>}
   {positionExtra&&<details className="text-[11px]"><summary className="cursor-pointer text-muted-foreground">分类结果显示设置（本方案）</summary>{positionExtra}</details>}

   </div>
   <details hidden={balance} className="space-y-2 border-t border-border/60 pt-2 text-[11px]" data-testid="addition-prerequisites">
    <summary className="cursor-pointer font-medium">方向条件 · 第 {index+1} 次加仓</summary>
    <div className="text-muted-foreground"><p>方向条件本身不会触发加仓。只有在「位置」达到的那一刻，下列指标和涨幅门槛全部满足，这次加仓才成立；不满足就等下一个位置。指标只读当时最后一根已收盘 K 线。涨幅门槛＝那一刻收盘价相对最新成本线 S 的涨幅（首轮 S 为首次买入价，之后为上一次实际加仓的定量线）。探测算法：这条信号的原探测算法（或只选其中一个）在那一刻的读数，须沿原探测方向达到原门槛再提高 x%（调整量＝原门槛绝对值 × x%，原门槛为 0 时按 1 个单位）；信号没有所选的探测算法就不加仓。</p></div>
   <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-[11px]">
   {d.source!=='custom'&&(()=>{const dp=d.detectorPre??{enabled:false,featureId:'',stricterPct:'10'},setDp=(next:Partial<DetectorPreDraft>)=>patch({detectorPre:{...dp,...next}});
    return <><label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" aria-label="启用探测算法方向条件" disabled={!d.enabled} checked={dp.enabled} onChange={e=>setDp({enabled:e.target.checked})}/><span className={dp.enabled?'font-medium':'text-muted-foreground'}>探测算法</span></label>
     <div className={`flex flex-wrap items-center gap-1.5 text-muted-foreground ${dp.enabled?'':'opacity-55'}`} data-testid="addition-detector-prerequisite"><select aria-label="方向探测算法" disabled={!d.enabled||!dp.enabled} value={dp.featureId} onChange={e=>setDp({featureId:e.target.value})} className={field+' h-7 w-52'}><option value="">全部原探测算法（同时满足）</option>{features.map(([id,group])=><option key={id} value={id}>{group}</option>)}</select>探测值比原门槛提高 ≥<input aria-label="探测值提高百分比" type="number" min="0" step="any" disabled={!d.enabled||!dp.enabled} value={dp.stricterPct} onChange={e=>setDp({stricterPct:e.target.value})} className={cell+' w-14'}/>%</div></>;})()}
    <label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" aria-label="启用加仓涨幅门槛" disabled={!d.enabled} checked={d.gainEnabled} onChange={e=>patch({gainEnabled:e.target.checked})}/><span className={d.gainEnabled?'font-medium':'text-muted-foreground'}>涨幅门槛</span></label>
    <div className={`flex items-center gap-1.5 text-muted-foreground ${d.gainEnabled?'':'opacity-55'}`}>{/* 2026-11-04 涨幅门槛基准可选：相对成本线 S（11-01 起）或相对持仓均价（10-31 版） */}<select aria-label="涨幅门槛基准" disabled={!d.enabled||!d.gainEnabled} value={d.gainBasis??'cost-line'} onChange={e=>patch({gainBasis:e.target.value as 'average'|'cost-line'})} className={field+' h-7 px-1.5'}><option value="cost-line">相对最新成本线 S</option><option value="average">相对持仓均价</option></select>上涨 ≥<input aria-label="加仓涨幅门槛" type="number" min="0" step="any" disabled={!d.enabled||!d.gainEnabled} className={cell+' w-14'} value={d.minGainPct} onChange={e=>patch({minGainPct:e.target.value})}/>%</div>
    <span className="self-start pt-1.5 text-muted-foreground">指标条件</span>
    <div className="space-y-1.5">{d.extraConditions.map(prerequisiteRow)}<button type="button" disabled={!d.enabled} className="text-[11px] text-primary disabled:opacity-40" onClick={()=>patch({extraConditions:[...d.extraConditions,{choice:choices[0]?.key??'',direction:'>',threshold:'0'}]})}>＋ 添加方向条件</button></div>
    <span className="self-start pt-1.5 text-muted-foreground">指标读数递增</span>
    <div className="min-w-0 space-y-1.5">
     <p className="text-muted-foreground">首次与首仓买入时比，之后与上一次实际加仓时比。所选算法的已收盘读数都须严格增大。</p>
     {growth.map((row,i)=><div key={i} className="flex flex-wrap items-center gap-1.5">
      <select aria-label={`递增加仓算法 ${i+1}`} className={field+' min-w-0 flex-1'} disabled={!d.enabled} value={row.choice}
       onChange={e=>{const choice=e.target.value;patch({increaseMetrics:growth.map((item,j)=>j===i?{choice}:item)});}}>
       {!choices.some(choice=>choice.key===row.choice)&&<option value={row.choice}>{row.saved?.label??row.choice}</option>}
       {choices.map(choice=><option key={choice.key} value={choice.key}>{choice.key===DEFAULT_INCREASE_METRIC?'状态 S · avg₂':choice.label}</option>)}
      </select>
      {timeControls(row,`递增加仓算法 ${i+1}`,!d.enabled,time=>patch({increaseMetrics:growth.map((item,j)=>j===i?{...item,time}:item)}),row.saved?.snapshot,row.saved?.metric)}
      <button type="button" disabled={!d.enabled} aria-label={`删除递增加仓算法 ${i+1}`} className="shrink-0 px-1 text-muted-foreground hover:text-destructive disabled:opacity-40"
       onClick={()=>patch({increaseMetrics:growth.filter((_,j)=>j!==i)})}>删除</button>
     </div>)}
     <button type="button" disabled={!d.enabled||!defaultGrowth} className="text-primary disabled:opacity-40"
      onClick={()=>{if(defaultGrowth)patch({increaseMetrics:[...growth,{choice:defaultGrowth.key}]});}}>＋ 添加递增条件</button>
    </div>
   </div>
   </details>
  </InspectionPanel>

  </> : <>
  <div className="space-y-2" data-testid="addition-sell">
   <div className="flex items-center gap-1 text-xs">第 {index+1} 次加仓成交后<FishSettingsHelp label="加仓后卖出说明"><div className="space-y-2">
   {priority?<p>本轮成交后只叠加全程通用条件与已设置的加仓差异。保护参数的改动会沿用到下一次独立设置之前。</p>:
    <p>这里的卖出条件与通用终止条件并列，任一先达标就卖出全部仓位。</p>}
   <p>碰到 K：本次加仓后价格跌到「位置」里算出的 K 即卖出全部持仓，跳空按开盘价；同一分钟先后不明时优先止损。这一条始终生效。</p>
   <p>否决条件：本次加仓实际成交后开始检查，可添加多条，任一条达标即卖出全部持仓；条件类型与 通用终止条件相同（静态 / 动态回撤、1 / 5 分钟内跌幅、指标、加仓止盈约束）。后面某次加仓没有另设时，继续沿用这里的条件。</p>
   {!priority&&<p>与硬性终止：「同类替换」时，这里的某类条件替换硬性终止里的同类条件（如动态回撤 20% 改为 15%），其他硬性终止条件照常生效；「整组替换」时只用这里的条件。回撤峰值可沿用持仓最高价，或从本次加仓成交价重新记录。这两项对各次加仓通用。</p>}
   <p>支撑线下移时减仓（减仓计算器同一公式）：最近一次加仓所依据的支撑线（选防守线时为防守线）在 5 分钟收盘时下移 ≥ n×ATR，而价格仍在原 K 之上，就把止损 K 挪到新支撑算出的 K′，并在下一分钟开盘价 T 减仓 X＝(S−K′)÷(T−K′)，S 为整笔保本价（扣除镜像平衡减仓与此前减仓已落袋的利润）。这样之后碰到 K′ 时整笔仍约保本。X≤0 时只挪 K′ 不减仓；X≥1 或超过单次上限时不减仓、K 不动。减仓落袋的利润计入之后加仓的可用利润 G。</p>
   <p>保住有效涨幅：整笔几何仓位 M（现持币数 ÷ 首仓币数）大于门槛（默认 10）时，止损线从最近一次加仓的 Kₘ 上移到 Kₘ＋x%×首次开仓价 E（默认 x＝1%），价格盘中碰到即卖出全部持仓（跳空按开盘价）。这样卖出时开仓价的有效涨幅 ΔP÷E＝(卖出价−Kₘ)÷E 至少约为 x%。这条线不等收盘确认：即使 K 取防守线，碰线也当场卖出。M 不超过门槛时照旧按 K 卖出；之后的加仓把 Kₘ 换成新的 K，线随之重算。</p>
   <p>K 连续下移 N 次即全仓卖出：自最近一次加仓起，K 每下移一次计一次（加仓把 K 上移后重新计数）；第 N 次下移确认时不再减仓，按下一分钟开盘价卖出全部持仓。</p>
   <p>改用的卖出算法：本次加仓实际成交后，普通卖出算法换成这里设置的指标，直到下一次加仓另有设置；未设置则沿用之前的卖出算法。镜像平衡减仓与硬性终止继续生效。</p>
   </div></FishSettingsHelp></div>
   <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-[11px]">
    <label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" checked disabled aria-label="碰到K卖出"/><span className="font-medium">碰到 K</span></label>
    <div className={compact?"flex min-w-0 items-center gap-1":"space-y-1 text-muted-foreground"} data-testid="addition-sell-k"><select aria-label="碰到K执行版本" className={field+' h-7 max-w-full'} disabled={!d.enabled} value={d.kStopVersion??'legacy'} onChange={e=>patch({kStopVersion:e.target.value===ADDITION_K_TOUCH_VERSION?ADDITION_K_TOUCH_VERSION:undefined})}><option value={ADDITION_K_TOUCH_VERSION}>即时触价新版 · 碰到 K 全仓卖出（最灵敏）</option><option value="legacy">保留原版执行方式</option></select>{compact ? <FishSettingsHelp label="碰到 K 执行说明">{kExplanation}</FishSettingsHelp> : kExplanation}</div>
   {!compact && supportFields()}
   {(()=>{const g:NonNullable<AdditionDraft['geometricLock']>=d.geometricLock??{enabled:false,multiple:'10',pct:'1'},set=(next:Partial<typeof g>)=>patch({geometricLock:{...g,...next}});
    return <><label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" aria-label="几何仓位大时保住有效涨幅" disabled={!d.enabled} checked={g.enabled} onChange={e=>set({enabled:e.target.checked})}/><span className={g.enabled?'font-medium':'text-muted-foreground'}>保住有效涨幅</span></label>
     <div className={`flex flex-wrap items-center gap-1.5 text-muted-foreground ${g.enabled?'':'opacity-55'}`} data-testid="addition-geometric-lock">几何仓位 &gt;<input aria-label="几何仓位门槛" type="number" min="0" step="any" disabled={!d.enabled||!g.enabled} value={g.multiple} onChange={e=>set({multiple:e.target.value})} className={cell+' shrink-0 font-mono tabular-nums'} style={{width:`calc(${Math.max(4,g.multiple.length)}ch + 3.2rem)`,minWidth:'5.5rem'}}/>时至少保留<input aria-label="保留开仓价有效涨幅百分比" type="number" min="0" max="100" step="any" disabled={!d.enabled||!g.enabled} value={g.pct} onChange={e=>set({pct:e.target.value})} className={cell+' shrink-0 font-mono tabular-nums'} style={{width:`calc(${Math.max(4,g.pct.length)}ch + 3.2rem)`,minWidth:'5.5rem'}}/>% 开仓价有效涨幅<span className="text-[10px] text-muted-foreground/70">止损上移到 Kₘ＋x%×E</span></div></>;})()}
   {(()=>{const f:NonNullable<AdditionDraft['breakevenFloor']>=d.breakevenFloor??{enabled:false,atr:String(defaultBreakevenFloor().atr),version:ADDITION_PROFIT_FLOOR_VERSION},set=(next:Partial<typeof f>)=>patch({breakevenFloor:{...f,...next}});
    const profitFloor=f.version===ADDITION_PROFIT_FLOOR_VERSION,followPosition=additionFloorFollowsPosition(f.version),intrabarFloor=f.version===ADDITION_POSITION_FLOOR_INTRABAR_VERSION;
    return <><label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" aria-label="防守线保本底线" disabled={!d.enabled} checked={f.enabled}
      onChange={e=>set({enabled:e.target.checked})}/><span className={f.enabled?'font-medium':'text-muted-foreground'}>保本底线</span><FishQualityInfo label="保本底线说明"><BreakevenFloorNotes immediate={d.kStopVersion===ADDITION_K_TOUCH_VERSION} followPosition={followPosition} intrabarFloor={intrabarFloor} profitFloor={profitFloor}/></FishQualityInfo></label>
     <div className={`flex flex-wrap items-center gap-1.5 text-muted-foreground ${f.enabled?'':'opacity-55'}`} data-testid="addition-breakeven-floor">
      {f.enabled&&<select aria-label="保本底线基准" className={field+' h-7 max-w-full'} disabled={!d.enabled} value={f.version??'legacy'}
        onChange={e=>set({version:e.target.value===ADDITION_PROFIT_FLOOR_VERSION?ADDITION_PROFIT_FLOOR_VERSION:e.target.value===ADDITION_POSITION_FLOOR_INTRABAR_VERSION?ADDITION_POSITION_FLOOR_INTRABAR_VERSION:e.target.value===ADDITION_POSITION_FLOOR_VERSION?ADDITION_POSITION_FLOOR_VERSION:undefined})}>
        <option value={ADDITION_PROFIT_FLOOR_VERSION}>跟随本次加仓 K · 上移锁盈</option><option value={ADDITION_POSITION_FLOOR_INTRABAR_VERSION}>跟随本次加仓 K · 下移盘中触底</option><option value={ADDITION_POSITION_FLOOR_VERSION}>跟随本次加仓 K · 原版</option><option value="legacy">仅防守线 K · 原版</option>
      </select>}
      <span>F＝{followPosition?'本次加仓 K':'防守线 K'} {profitFloor?'＋':'−'}</span>
      <input aria-label="保本底线ATR倍数" type="number" min="0" max="20" step="0.1" disabled={!d.enabled||!f.enabled} value={f.atr} onChange={e=>set({atr:e.target.value})} className={cell} style={{width:`calc(${Math.max(4,f.atr.length)}ch + 3rem)`}}/>
      <span>ATR</span><span className="text-[10px] text-muted-foreground/70">加仓量按 {profitFloor?'K':'F'} 算 · {followPosition&&!profitFloor&&!intrabarFloor&&Number(f.atr)===0?'原版零 ATR 沿用 K 确认；盘中触底请选新版':'盘中触及 F 全仓卖出'}</span>
     </div></>;})()}
   </div>
    {vetoStages&&setVetoStages&&(()=>{
      const n=index+1;
      const rows=vetoStages.stages.find(s=>Number(s.afterAdditions)===n)?.conditions??[];
      const update=(next:typeof rows)=>setVetoStages(setRoundConditions(vetoStages,n,next));
      return <div className="space-y-2">
        {compact && vetoStages.mode==='addition-first-v2' && !rows.length && <p className="text-[11px] text-muted-foreground">{n===1?'沿用全程通用':'沿用上一次加仓的撤出条件'}</p>}
        <PeriodRules compact={compact} key={n} scope="general" label={'第 '+n+' 次加仓后 '} rows={rows} update={update}/>
        {compact && (['before','after'] as const).map(scope=>rows.some(row=>scopeOf(row)===scope) &&
          <div key={scope} className="space-y-1">
            <p className="text-[11px] text-muted-foreground">旧版 · 仅镜像{scope==='before'?'前':'后'}</p>
            <PeriodRules compact scope={scope} label={'第 '+n+' 次加仓后 '+scope+' '} rows={rows} update={update}/>
          </div>)}
        {!compact&&<RoundExitOptions vetoStages={vetoStages} setVetoStages={setVetoStages}/>}
      </div>;
    })()}
   <label className="inline-flex items-center gap-1.5 text-[11px]"><input type="checkbox" aria-label={`第 ${index+1} 次加仓后改用卖出算法`} checked={d.sellSwitch.enabled} onChange={e=>patch({sellSwitch:{...d.sellSwitch,enabled:e.target.checked,choice:d.sellSwitch.choice||choices[0]?.key||''}})}/>本次加仓后改用卖出算法</label>
   {d.sellSwitch.enabled&&indicator(d.sellSwitch,`第 ${index+1} 次加仓后卖出 {x}`,change=>patch({sellSwitch:{...d.sellSwitch,...change}}),false)}
  </div>
  {!!all.laterSellStages?.length&&<p className="text-[10px] text-muted-foreground">另有 {all.laterSellStages.length} 个卖出切换设在第 {all.laterSellStages.map(s=>s.afterAdditions).join('、')} 次加仓后，超过最多加仓次数，暂不生效（已保留）。</p>}
  {!!vetoStages?.stages.some(s=>Number(s.afterAdditions)>count)&&<p className="text-[10px] text-muted-foreground">另有否决条件设在第 {vetoStages.stages.filter(s=>Number(s.afterAdditions)>count).map(s=>s.afterAdditions).join('、')} 次加仓后，超过最多加仓次数，暂不生效（已保留）。</p>}
  </>}
  {imageCapture&&imageRound==null&&<div hidden data-settings-image-include="">{roundIndices.map(i=>i===index?null:<div key={i}><h4>第 {i+1} 次加仓 · 完整条件</h4><NewAdditionSections inspection={inspection} draft={all} setDraft={()=>{}} vetoStages={vetoStages} setVetoStages={()=>{}} imageRound={i}/></div>)}</div>}
 </section>;
}

type SharedExitProps = {
 all:AdditionDraft;
 setDraft:(draft:AdditionDraft)=>void;
 vetoStages?:VetoStagesDraft;
}
function RejectedExitOptions({all,setDraft,vetoStages}:SharedExitProps){
 return <>  {vetoStages?.mode!=='addition-first-v2' && <><label className="flex items-center gap-2 text-[11px]"><input type="checkbox" disabled={!all.enabled} checked={!!all.atrRejectExit} onChange={e=>setDraft({...all,atrRejectExit:e.target.checked?'atr-price-reject-exit-v1':undefined})}/>真实波动率占现价（%）否决加仓时仍启用本轮卖出设置</label>
  <label className="flex items-center gap-2 text-[11px]"><input type="checkbox" disabled={!all.enabled} checked={!!all.marginRejectExit} onChange={e=>setDraft({...all,marginRejectExit:e.target.checked?'margin-reject-exit-v1':undefined})}/>本金不足时仍启用本次加仓的卖出设置</label></>}</>;
}
type RoundExitProps = {vetoStages:VetoStagesDraft;setVetoStages:(v:VetoStagesDraft)=>void};
function RoundExitOptions({vetoStages,setVetoStages,compact}:RoundExitProps & {compact?:boolean}){
 return (        <div className={compact?"cook-stage-fields":"grid gap-2 sm:grid-cols-2"}>
      {vetoStages.mode!=='addition-first-v2' && <label className="space-y-1 text-[10px] text-muted-foreground">与已有条件（各次通用）<select aria-label="一票次数切换条件范围" className={field+' w-full'} value={vetoStages.mode} onChange={e=>setVetoStages({...vetoStages,mode:e.target.value as VetoStagesDraft['mode']})}><option value="overlay">同类替换，其余并存</option><option value="replace">整组替换</option></select></label>}
      <label className="space-y-1 text-[10px] text-muted-foreground">回撤峰值（各次通用）<select aria-label="一票次数切换峰值口径" className={field+' w-full'} value={vetoStages.peakBasis} onChange={e=>setVetoStages({...vetoStages,peakBasis:e.target.value as VetoStagesDraft['peakBasis']})}><option value="stage">从本次加仓价重新记录</option><option value="holding">沿用持仓最高价</option></select></label>
        </div>);
}
export function SharedAdditionExits(props:SharedExitProps & RoundExitProps){
 return <div className="space-y-2 border-t pt-2">
  <RejectedExitOptions {...props}/>
  <RoundExitOptions {...props} compact/>
 </div>;
}
