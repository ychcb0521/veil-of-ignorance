import {PRICE_3M,PRICE_INTRABAR} from '@/lib/fish/adxEvidence';
import {isPhase} from '@/lib/fish/entryPhases';
import { ROLLING_RETURN_ID, returnLabel } from '@/lib/fish/rollingReturn';
import { isDbl5CaptureLine } from '@/lib/fish/dbl5Capture';
import { isStarEvidence } from '@/lib/fish/starEvidence';
import { TriggerCountField } from './TriggerCountField';
import { FishDetailsToggle } from './FishDetailsToggle';
import { DURATION_VERSION, POINT_CROSSING_VERSION, crossingText, originCrossingText } from '@/lib/fish/crossing';
import { TREND_D_EACH_BAR_ID } from '@/lib/fish/trendD';
import { B8_ID } from '@/lib/fish/b8Capture';
import { FishTrendDConditions } from './FishTrendDConditions';
import { FishThresholdFields } from './FishThresholdFields';
import { captureLimitText, fishRangeFields } from '@/lib/fish/thresholdRange';
import {isMarketAdx,marketUnit} from '@/lib/fish/marketAdx';
import { RANK_OPTION,initialRanking,rankingFields,readStrength,STRENGTH_ID } from '@/lib/fish/strengthDefinition';
import { algorithmMetricMenu } from '@/lib/fish/algorithmMetricMenu';
import { FishPopoverContent as PopoverContent } from '@/components/FishPopoverContent';
import {compileFishProgram,fishStatistics,fishStateHold,FISH_STATE_HOLD_TEXT} from '@/lib/fish/algorithm';
import {fishSourceLabel} from '@/lib/fish/records';
import { VOLUME_ADX } from '@/lib/volumeAdx';
import {intervalOf, TWO_ADX_RETURN_DEF, DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, ADX_DEF, SIGNED_ADX_ATR_DEF, SIGNED_ADX_DEF, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_ADX_DEF, type DeepDigFeatureDef} from '@/lib/deepDig/features';
import {readFishPreference,withFishDefaultThreshold,type FishPreference} from '@/lib/fish/preferences';
import {Children,Fragment,isValidElement,useMemo,useEffect,useState,type InputHTMLAttributes,type ReactNode} from 'react';
import {fishSuggestionTitle,mayFillFishThreshold,suggestedFishThreshold,type FishSuggestion} from '@/lib/fish/suggestions';
import { Check, ChevronDown, CircleHelp, Ellipsis, RotateCw, X } from 'lucide-react';
import { Popover, PopoverTrigger } from '@/components/ui/popover';
import { FishMetricTimeFields } from './FishMetricTimeFields';
import { compileEvidencePreference, compileFishPreference } from '@/lib/fish/scanPlan';
import { captureCardDefinition, freezeCaptureDefinition, type FishCaptureDefinition } from '@/lib/fish/captureDefinition';
// 用户于 2026-10-19 指定保留的截图区间；固定参考备注，不随新计算覆盖。
export const RECORDED_RANGES:Record<string,{statistic:string;low:string;high:string;samples:number}>={
 bss:{statistic:'avg_BSS',low:'-0.0227936',high:'0.0827297',samples:745},
 cba:{statistic:'avg_CBA',low:'2.05893',high:'7.73665',samples:733},
 cbi2:{statistic:'avg_CBI2',low:'-0.0108802',high:'0.0396005',samples:715},
 'drift-speed-z':{statistic:'avg_a',low:'2.0469',high:'10.0813',samples:707},
};
/** 「渔」统一的小勾选框：主色实心 + 白勾，深色主题下未选中也不发白。 */
export function FishCheck({className='',...props}:InputHTMLAttributes<HTMLInputElement>){
 return <span className={`relative inline-flex h-3.5 w-3.5 shrink-0 ${className}`}><input {...props} type="checkbox" className="peer h-3.5 w-3.5 cursor-pointer appearance-none rounded-[4px] border border-muted-foreground/40 bg-background transition-colors checked:border-primary checked:bg-primary hover:border-muted-foreground/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"/><Check aria-hidden strokeWidth={3} className="pointer-events-none absolute inset-0.5 hidden h-2.5 w-2.5 text-primary-foreground peer-checked:block"/></span>;
}
export interface FishCard {intrabar?:'adx-signal-v1'|typeof PRICE_INTRABAR;id:string;featureId:string;enabled:boolean;pref:FishPreference;frozen?:FishCaptureDefinition;/** 所属嗅探角色 id（sniff-roles-v1）；没有＝第一个角色。 */role?:string}
interface FishAlgorithmOption {
  value: string;
  def: DeepDigFeatureDef;
  label: string;
  statistic?: string;
  reason?: string;
}

const isBtcFreeOption = (def: DeepDigFeatureDef) =>
  Boolean(def.btcFreeSourceId) || /-no-btc(?:-|$)/i.test(def.id) || /无\s*BTC/i.test(def.short + ' ' + def.name);
const isAdx = (def: DeepDigFeatureDef) => def.id.startsWith('momentum-adx-') || def.id === TWO_ADX_RETURN_DEF.id || def.id === DIRECTIONAL_TWO_ADX_DEF.id || def.id === PRICE_VADX_DEF.id || def.id === ADX_DEF.id || def.id === SIGNED_ADX_ATR_DEF.id || def.id === SIGNED_ADX_DEF.id || def.id === DIRECTIONAL_ADX_DEF.id || def.id === DIRECTIONAL_ADX_ATR_DEF.id || VOLUME_ADX.some(s=>s.id===def.id);
const optionCache = new WeakMap<DeepDigFeatureDef[], FishAlgorithmOption[]>();
function fishAlgorithmOptions(defs: DeepDigFeatureDef[]): FishAlgorithmOption[] {
  const cached = optionCache.get(defs);
  if (cached) return cached;
  const options = defs.filter(def => !isBtcFreeOption(def)).flatMap(def => {
    const reason = (statistic?: string) => {
      try {
        return compileFishProgram(def, { statistic, direction: '>', threshold: 0, constraints: [] }).unavailable;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    const base: FishAlgorithmOption = { value: def.id, def, label: def.short || def.name, reason: reason() };
    let statistics: ReturnType<typeof fishStatistics>;
    try { statistics = fishStatistics(def); } catch { return [base]; }
    const menu = algorithmMetricMenu(def, statistics);
    if(isPhase(def.id))return [{...base,statistic:"EP_SELF_SWITCH",reason:reason("EP_SELF_SWITCH")}];
    if(isMarketAdx(def.id))return [{...base,statistic:'MKT_ADX',reason:reason('MKT_ADX')}];
    if (def.id === STRENGTH_ID) return [{...base,value:RANK_OPTION,label:'累积强度排名',reason:reason('STRENGTH_PERCENTILE')},{...base,statistic:'STRENGTH',reason:reason('STRENGTH')}];
    // Direct selection of the raw ADX must not restore a remembered average or its bounds.
    const core = isAdx(def) && menu.find(metric => metric.label === '原值');
    if (core) {
      base.statistic = core.name;
      base.reason = reason(core.name);
    }
    const averages = menu.filter(metric => metric.label === 'avg' || metric.label === 'avg_2');
    return [base, ...averages.map(({ name }) => ({
      value: JSON.stringify([def.id, name]), def, statistic: name,
      label: fishSourceLabel({ featureId: def.id, featureShort: def.short, statistic: name }),
      reason: reason(name),
    }))];
  });
  optionCache.set(defs, options);
  return options;
}

function allowsIntrabar(card:FishCard) {
 if(card.featureId===PRICE_3M)return card.pref.time?.interval==='3m' && (card.pref.statistic??'结果')==='结果';
 const def=card.frozen?.definition??TWO_ADX_RETURN_DEF;
 return card.featureId===TWO_ADX_RETURN_DEF.id && (card.pref.time?.interval??intervalOf(def))==='15m'
   && ['TWO_ADX_RETURN','avg_TWO_ADX_RETURN','avg_TWO_ADX_RETURN_2','结果'].includes(card.pref.statistic??'结果');
}

export function FishAlgorithmCard({card,binding,order,evidenceLabel,defs,locked,index,onChange:emit,onDelete,canDelete=true,suggestion=null,computing='',queued=false,librarySize=0,footer,onRecalculate,recalculateDisabled=false,recalculating=false,initialPreference=readFishPreference}:{card:FishCard;binding?:ReactNode;order?:ReactNode;evidenceLabel?:string;defs:DeepDigFeatureDef[];locked:boolean;index:number;onChange:(card:FishCard)=>void;onDelete:()=>void;canDelete?:boolean;suggestion?:FishSuggestion|null;computing?:string;queued?:boolean;librarySize?:number;footer?:ReactNode;onRecalculate?:()=>void;recalculateDisabled?:boolean;recalculating?:boolean;initialPreference?:(featureId:string)=>FishPreference}) {
 const onChange=(next:FishCard)=>{
   if(!next.intrabar || allowsIntrabar(next)) return emit(next);
   const {intrabar,...closed}=next;
   emit(closed);
 };
 const [expanded,setExpanded]=useState(false);
 const fixedEvidence=!!evidenceLabel && isStarEvidence(card.featureId);
 const details=!!binding || (!!evidenceLabel && !fixedEvidence);
 const collapsed=details && !expanded;
 const cardLabel=evidenceLabel ?? `算法 ${index}`;
 const phase=isPhase(card.featureId);
 const lineEvent=isDbl5CaptureLine(card.featureId);
 const p=card.pref,recorded=RECORDED_RANGES[card.featureId];
 const multipleTriggers=p.count!==undefined && Number(p.count)!==1;
 const currentDef=defs.find(d=>d.id===card.featureId);
 let def=card.frozen?.definition??currentDef;
 const update=(patch:Partial<FishPreference>)=>onChange({...card,pref:{...p,...patch,constraints:[]}});
 // A card added before a shared suggestion finishes must also consume that cached result.
 useEffect(()=>{if(p.originCrossing||p.crossing||phase||lineEvent||locked||!card.enabled||!suggestion||!mayFillFishThreshold(p.threshold,p.lastSuggestion))return;const value=suggestedFishThreshold(suggestion,p.direction);if(value!==null&&String(value)!==p.threshold)update({threshold:String(value),lastSuggestion:String(value)});},[p.originCrossing,p.crossing,lineEvent,suggestion,p.threshold,p.lastSuggestion,p.direction,locked,card.enabled,onChange]);
 let verifiedDef: DeepDigFeatureDef | undefined;
 let stats:ReturnType<typeof fishStatistics>=[],error='';try{def=captureCardDefinition(card,currentDef);if(!def)throw Error('特征值已不存在');stats=fishStatistics(def);verifiedDef=def;if(card.enabled){const plan=evidenceLabel ? compileEvidencePreference(def,p) : compileFishPreference(def,p);error=plan.unavailable??'';}}catch(e){error=e instanceof Error?e.message:String(e);}
 const menuStats=def?algorithmMetricMenu(def,stats).filter(s=>!phase||s.name.endsWith("_SWITCH")):[];
 // 【用户要求】2026-10-20「渔的界面要完全按照最高级别的审美标准来设计，既简洁又美观又具备功能性」：
 // 每行只保留操作字段；条件、单位、区间和计算状态统一收进淡色说明入口。
 const field='h-7 min-w-0 w-full rounded-md border border-transparent bg-muted/50 text-[11px] text-foreground outline-none transition-colors hover:bg-muted focus-visible:border-ring/60 focus-visible:bg-background';
 const cls=`${field} appearance-none pl-2 pr-6`;
 const options = useMemo(() => fishAlgorithmOptions(defs), [defs]);
 const selectedOption = options.find(option => option.def.id === card.featureId && option.statistic != null && option.statistic === p.statistic);
 const ranking=card.featureId===STRENGTH_ID && !!p.time?.strength?.ranking;
 const rankingPref=(time:NonNullable<FishPreference['time']>):FishPreference=>{
   const rules=time.strength!.ranking!;
   const first=rankingFields.find(f=>rules[f.key].enabled)??rankingFields[0];
   const max=first.key==='rank', value=rules[first.key].value;
   return {time,statistic:first.metric,direction:max?'<':'>',threshold:max?'[,'+value+']':'['+value+',]',constraints:[],count:p.count};
 };
 const selectAlgorithm = (value: string) => {
   const option = options.find(choice => choice.value === value);
   if (!option || option.reason) return;
   if(isPhase(option.def.id)){
     onChange({...card,featureId:option.def.id,frozen:undefined,pref:{statistic:'EP_SELF_SWITCH',direction:'>',threshold:'0',constraints:[]}});
     return;
   }
   if(value===RANK_OPTION){
     const saved=readStrength(option.def)!;
     const strength=card.featureId===STRENGTH_ID&&p.time?.strength?p.time.strength:
       {...saved,hours:String(saved.hours),compareHours:String(saved.compareHours)};
     onChange({...card,featureId:STRENGTH_ID,frozen:undefined,pref:rankingPref({strength:{...strength,ranking:initialRanking()}})});
     return;
   }
   if(evidenceLabel && isStarEvidence(option.def.id)){
     // 专属证据不在主算法目录，随证据卡保存原版公式，供手动、定时及模板恢复。
     onChange({...card,featureId:option.def.id,pref:initialPreference(option.def.id),frozen:freezeCaptureDefinition(option.def)});
     return;
   }
   if(isDbl5CaptureLine(option.def.id)){
     onChange({...card,featureId:option.def.id,frozen:undefined,pref:{statistic:'结果',direction:'>',threshold:'0',constraints:[],...(p.count?{count:p.count}:{})}});
     return;
   }
   const prior = !card.frozen && option.statistic != null && option.def.id === card.featureId ? p : initialPreference(option.def.id);
   const pref = option.statistic != null && option.statistic !== prior.statistic
     ? { ...prior, statistic: option.statistic, threshold: '', lastSuggestion: undefined, time:undefined }
     : prior;
   onChange({ ...card, featureId: option.def.id, pref: { ...pref, constraints: [] }, frozen: undefined });
 };
 const label=(field:string)=>evidenceLabel?`${evidenceLabel} ${field}`:index===1?`捕捞${field==='特征值'?'算法':field}`:`算法 ${index} ${field}`;
 const refresh=onRecalculate?<button type="button" aria-label={index===1?'计算建议':`重新计算算法 ${index} 的区间`} title="重新计算区间（点击后才取数）" disabled={recalculateDisabled} className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded align-middle text-muted-foreground/35 hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-30" onClick={onRecalculate}><RotateCw className={`h-2.5 w-2.5 ${recalculating?'animate-spin':''}`}/></button>:null;
 const suggestionText=footer??<>{suggestion?<span className="text-[10px] text-muted-foreground" data-testid={`fish-suggestion-${index}`} title={fishSuggestionTitle(suggestion)}>{suggestion.samples.p25===null?'信号库暂无有效建议':`信号库建议 ${Number(suggestion.samples.p25.toPrecision(6))} ~ ${Number(suggestion.samples.p75!.toPrecision(6))}`}（{suggestion.samples.n} / {librarySize} 条）</span>:computing?<span className="text-[10px] text-muted-foreground/70" data-testid={`fish-suggestion-auto-${index}`}>信号库建议计算中 {computing}</span>:queued&&card.enabled&&librarySize>0?<span className="text-[10px] text-muted-foreground/50">信号库建议排队中</span>:null}</>;
 const chevron=<ChevronDown aria-hidden className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground/60"/>;
 const marketAdx=isMarketAdx(card.featureId);
 const strength=card.featureId===STRENGTH_ID;
 const unit=marketAdx?marketUnit(p.statistic??''):strength ? (p.statistic==='STRENGTH_PERCENTILE'?'%':p.statistic==='STRENGTH_TOTAL'?'个':p.statistic==='STRENGTH_RANK'||p.statistic==='STRENGTH_CHANGE'?'名':'') : p.statistic&&p.statistic!=='结果'?'原值':def?.unit;
 const canCross=!evidenceLabel && card.featureId!==B8_ID && !(card.featureId===TREND_D_EACH_BAR_ID&&p.statistic==='SIGNAL');
 const stateHold=!evidenceLabel && fishStateHold(card.featureId,p.statistic,p.direction);
 const footerHasContent=isValidElement<{children?:ReactNode}>(footer)&&footer.type===Fragment?Children.toArray(footer.props.children).length>0:!!footer;
 const hasReference=!phase&&!ranking&&!lineEvent&&(recorded||footerHasContent||suggestion||computing||(queued&&card.enabled&&librarySize>0)||(onRecalculate&&!recalculateDisabled));
 const rolling=card.featureId===ROLLING_RETURN_ID;
 const periodName=rolling?returnLabel(Number(p.time?.avgh||def?.avgHours||24)):undefined;
 const selectedName=marketAdx?def?.short:ranking?'累积强度排名':strength?'累积强度':periodName??(fixedEvidence?def?.name:def?fishSourceLabel({featureId:def.id,featureShort:def.short,statistic:p.statistic??'结果',definitionKey:JSON.stringify([def.formula])}):undefined);
 const dim=`transition-opacity ${card.enabled?'':'opacity-40'}`;
 const lineOptions=options.filter(option=>isDbl5CaptureLine(option.def.id));
 const adxOptions = options.filter(option => isAdx(option.def));
 const renderOption = (option: FishAlgorithmOption) => {
   const {def: item, value, label: optionLabel, reason} = option;
   const baseSelected = !ranking && !selectedOption && value === item.id && item.id === card.featureId;
   const savedAlias = baseSelected && options.some(choice => choice.def.id === item.id && choice.value !== item.id && choice.label === selectedName);
   const display = baseSelected ? (selectedName ?? optionLabel) + (savedAlias ? ' · 已保存' : '') : optionLabel;
   const fullLabel = `${optionLabel} · ${item.name}${reason ? `（${reason}）` : ''}`;
   return <option key={value} value={value} label={display + (reason ? ' · 不可用' : '')} aria-label={fullLabel} data-feature-id={item.id} disabled={!!reason}>{fullLabel}</option>;
 };
 return <div className="relative min-w-0">
 <fieldset disabled={locked} className={`relative min-w-0 py-1 pl-2 ${details?'pr-16':'pr-8'} text-[11px] transition-colors hover:bg-muted/20`} aria-label={cardLabel}>
 <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
 <label className="flex w-8 shrink-0 items-center gap-1.5 pl-0.5" title={cardLabel}><FishCheck aria-label={`启用${cardLabel}`} checked={card.enabled} onChange={e=>onChange({...card,enabled:e.target.checked})}/><span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">{index}</span></label>
 {order}
 <span className={`relative ${marketAdx?'w-48':lineEvent?'w-40':ranking?'w-32':fixedEvidence?'w-32':'w-24'} shrink-0 ${dim}`}>
   <select aria-label={label('特征值')} title={ranking?'累积强度排名':periodName??def?.name} className={`${cls} font-medium`} value={card.frozen && !fixedEvidence ? 'frozen' : ranking ? RANK_OPTION : selectedOption?.value ?? card.featureId} onChange={e => selectAlgorithm(e.target.value)}>
     {!card.frozen && !currentDef && <option disabled value={card.featureId} data-feature-id={card.featureId}>{card.featureId} · 等待算法定义</option>}
     {card.frozen && !fixedEvidence && <option value="frozen" data-feature-id={card.featureId} label={`${selectedName ?? card.featureId} · 模板`}>{selectedName ?? card.featureId} · 模板公式</option>}
     {def && isBtcFreeOption(def) && <option hidden disabled value={def.id} label={selectedName} data-feature-id={def.id}>{selectedName}</option>}
     {adxOptions.length > 0 && <optgroup label="核心算法 · ADX">{adxOptions.map(renderOption)}</optgroup>}
     {lineOptions.length>0&&<optgroup label="DBL-5 · 出现信号">{lineOptions.map(renderOption)}</optgroup>}
     {options.filter(option => !isAdx(option.def)&&!isDbl5CaptureLine(option.def.id)).map(renderOption)}
   </select>{chevron}
 </span>
 {ranking?<span className="text-muted-foreground">勾选的排名条件须同时满足</span>:lineEvent?<span className="inline-flex h-7 items-center rounded-md bg-muted/50 px-2 text-xs text-foreground">5m 收盘 · 新线出现</span>:<>
 {fixedEvidence?<span className="text-muted-foreground">1m 收盘 · {unit}</span>:
 <span className={`relative w-32 shrink-0 ${dim}`}><select aria-label={label('统计量')} title={stats.find(s=>s.name===(p.statistic??'结果'))?.label} className={cls} value={p.statistic??'结果'} onChange={e=>{const next=withFishDefaultThreshold(card.featureId,{...p,statistic:e.target.value,threshold:'',lastSuggestion:undefined});update({statistic:next.statistic,threshold:phase?"0":strength&&next.statistic==='STRENGTH_PERCENTILE'?'[95,]':next.threshold,lastSuggestion:undefined,time:strength||marketAdx?p.time:undefined});}}>{!menuStats.some(s=>s.name===(p.statistic??'结果'))&&<option hidden disabled value={p.statistic??'结果'}>已保存指标：{stats.find(s=>s.name===(p.statistic??'结果'))?.label??p.statistic??'结果'}</option>}{menuStats.map(s=><option key={s.name} value={s.name}>{s.label}</option>)}</select>{chevron}</span>
 }
 {phase?<span className="text-muted-foreground">信号库 · 仅切换时触发一次</span>:<FishThresholdFields direction={p.direction} value={p.threshold} label={label} unit={unit} crossing={p.crossing}
   showOriginShortcut={menuStats.some(s=>s.name===p.statistic && (s.label==='avg'||s.label==='avg_2'))}
   originCrossing={p.originCrossing}
   onOrigin={!canCross ? undefined : (direction,threshold,originCrossing)=>update({originCrossing,crossing:undefined,direction,threshold,lastSuggestion:undefined})}
   onCrossing={!canCross ? undefined :
     (direction,threshold,crossing)=>update({originCrossing:undefined,crossing,direction,threshold,lastSuggestion:undefined})}
   onChange={(direction,threshold)=>{
   if(p.originCrossing||p.crossing){update({originCrossing:undefined,crossing:undefined,direction,threshold,lastSuggestion:undefined});return;}
   const fill=direction!==p.direction&&!fishRangeFields(p.threshold)&&!fishRangeFields(threshold)&&suggestion?suggestedFishThreshold(suggestion,direction):null;
   if(fill!==null&&p.lastSuggestion!==undefined&&mayFillFishThreshold(p.threshold,p.lastSuggestion))update({direction,threshold:String(fill),lastSuggestion:String(fill)});
   else update({direction,threshold,lastSuggestion:undefined});
 }}/>}
 </>}
 {!phase&&!card.intrabar&&<TriggerCountField label={cardLabel} value={p.count} disabled={locked} onChange={count=>update({count:count==='1'?undefined:count})}/>}
 <Popover><PopoverTrigger asChild><button type="button" aria-label={`${cardLabel} 说明`} title="算法说明" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground/30 transition-colors hover:bg-muted/50 hover:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"><CircleHelp aria-hidden strokeWidth={1.4} className="h-3 w-3"/></button></PopoverTrigger><PopoverContent align="start" sideOffset={6} aria-label={`${cardLabel} 说明`} className="max-h-[min(60dvh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] space-y-2.5 overflow-y-auto p-3 text-[11px] leading-relaxed">
 <p className="font-medium text-foreground">{selectedName||`算法 ${index}`} · 说明</p>
 <div className="space-y-1 text-muted-foreground"><p>所选序列：{stats.find(s=>s.name===(p.statistic??'结果'))?.label??p.statistic??'结果'}</p><p>当前门槛：<span className="font-mono text-foreground/80">{p.originCrossing?originCrossingText(p.direction,p.threshold||'—',p.originCrossing):p.crossing?crossingText(p.direction,p.threshold||'—',p.crossing):captureLimitText(p.direction,p.threshold||'—')}</span>{unit?`（${unit}）`:''}，以已收盘读数判定。</p></div>
 {p.originCrossing&&<p className="text-muted-foreground">积累时长从穿过起点的收盘算起，直接跳到终点记 0 小时。此前连续时长按起点另一侧的连续收盘根数乘以周期计算。关闭中途波动后，达标前任何反向变化都会取消本轮。</p>}
 {p.crossing?.version===DURATION_VERSION?<p className="text-muted-foreground">首次满足的收盘开始计时，连续超过指定时长才触发一次。等于阈值、反向或断档重新计时。</p>:p.crossing?.version===POINT_CROSSING_VERSION?<p className="text-muted-foreground">只在相邻两根收盘读数越过阈值的当根触发，停留在同一侧不重复计次。</p>:p.crossing&&<p className="text-muted-foreground">从最近一次满足起点条件的收盘开始计时，中途允许波动。首次到达终点只触发一次，重新满足起点条件后才能再次触发。</p>}
 {stateHold&&<div className="space-y-1.5 border-t border-border/50 pt-2 text-muted-foreground"><p className="font-medium text-foreground/80">持续条件，满足任一条即可</p><p>{FISH_STATE_HOLD_TEXT}</p><p>两条路径分别从首次高于各自门槛的收盘时刻计时；回到对应门槛或以下，该路径重新计时。当前读数还须满足所设数值条件，不要求整个持续期间都高于 0.7。</p></div>}
 {def?.definition&&<p className="border-t border-border/50 pt-2 text-muted-foreground">{def.definition}</p>}
 {hasReference&&<div className="space-y-1 border-t border-border/50 pt-2 text-muted-foreground">
 <div className="flex items-center justify-between gap-2"><span className="font-medium text-foreground/80">{recorded?'区间参考':'信号库建议'}</span>{refresh}</div>
 {recorded&&<p title={`2026-10-19 截图记录 · ${recorded.samples} / 793 条；固定参考区间`} data-testid={`fish-recorded-range-${index}`}>{recorded.statistic}：<span className="font-mono tabular-nums">{recorded.low} ~ {recorded.high}</span></p>}
 <div className="empty:hidden">{suggestionText}</div>
 </div>}
 </PopoverContent></Popover>
 {canDelete&&<Popover><PopoverTrigger asChild><button type="button" aria-label={`${cardLabel} 的更多操作`} title="更多操作" className="absolute right-1 top-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/30 transition-colors hover:bg-muted hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"><Ellipsis className="h-3.5 w-3.5"/></button></PopoverTrigger><PopoverContent align="end" className="w-auto max-w-[calc(100vw-2rem)] p-2 text-[10px] leading-5">
 <button type="button" aria-label={`删除${cardLabel}`} className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-muted-foreground hover:bg-accent hover:text-destructive" onClick={onDelete}><X className="h-3 w-3"/>{evidenceLabel?'删除这条证据':'删除这个算法'}</button>
 </PopoverContent></Popover>}
 {binding && <span hidden={collapsed} className={expanded?'contents':undefined}>{binding}</span>}
 </div>
 <div hidden={collapsed&&!rolling&&!strength&&!marketAdx} className={collapsed&&!rolling&&!strength&&!marketAdx?undefined:'contents'}>
 {!phase&&!lineEvent&&!fixedEvidence&&<FishMetricTimeFields label={evidenceLabel ?? (index===1?'捕捞算法':cardLabel)} metric={p.statistic??'结果'} definition={def}
   time={p.time} onChange={time=>time?.strength?.ranking?onChange({...card,pref:rankingPref(time)}):update({time,lastSuggestion:undefined})} disabled={locked} className="fish-algorithm-time mt-1 pl-8"/>}
 </div>
 {evidenceLabel&&allowsIntrabar(card)&&<label className="ml-8 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
   <FishCheck aria-label={cardLabel+' 盘中读数'} checked={!!card.intrabar} disabled={locked||multipleTriggers}
     onChange={e=>{
       const {intrabar,...closed}=card;
       onChange(e.target.checked?{...closed,intrabar:card.featureId===PRICE_3M?PRICE_INTRABAR:'adx-signal-v1'}:closed);
     }}/>
   <span>{card.featureId===PRICE_3M?3:15} 分钟盘中读数</span>
   <span className="text-muted-foreground">{multipleTriggers?'请先将触发次数设为 1':card.intrabar?'只计算到主信号时刻，含当根已走部分':card.featureId===PRICE_3M?'使用最近已收盘的 3 分钟线':'使用最近已收盘的 15 分钟线'}</span>
 </label>}
 {verifiedDef?.id === B8_ID && <details className="ml-8 mt-1 max-w-prose text-[11px] leading-relaxed">
   <summary className="cursor-pointer font-medium">B8 三路互补 · 查看各路筛选条件</summary>
   <div className="mt-1 space-y-1.5 break-words text-muted-foreground">
     <p><strong>趋势主线</strong>　SCORE &gt; 81，Y ≥ 63，VR ≥ 0.78。只取连续满足的首根。结合 BSS、成交额和插针差值筛选。</p>
     <p><strong>BSS 补充</strong>　SCORE &gt; 80，Y ≥ 55，VR ≥ 0.70。放量分支要求 BSS &gt; 0.65，增强分支要求 BSS &gt; 0.60 且比上一根提高超过 0.10。</p>
     <p><strong>独立 BSS</strong>　不设 SCORE、Y、VR 下限。本根 BSS &gt; 0.70，前一根 &gt; 0.60，收盘上涨。5 分钟成交额占 1 小时 &gt; 15%，1 小时占全天 &gt; 20%。再查波动、趋势和同收盘候选唯一性。</p>
     <p>主线原始门槛达标时只走主线。其余标的可由补充线或独立线放行，重合只收一次。各路通过后仍须通过下方共用排除条件。</p>
   </div>
 </details>}
 {verifiedDef && p.statistic === 'SIGNAL' && <FishTrendDConditions definition={verifiedDef} pref={p} locked={locked}
   onEdit={next => onChange({...card, featureId:next.id, frozen:freezeCaptureDefinition(next)})}/>}
 {card.enabled&&error&&<p className="mt-1 break-words pl-[2.375rem] text-destructive" role="alert">{error}</p>}</fieldset>
 {details && <FishDetailsToggle label={cardLabel} expanded={expanded} onToggle={()=>setExpanded(v=>!v)}
   className="absolute right-8 top-1.5"/>}
 </div>;
}
