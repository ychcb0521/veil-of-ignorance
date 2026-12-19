import { triggerFields } from './triggerCount';
import { CBA_WEAK_VETO_VERSION } from './qualityAdditionVeto';
import { INDICATOR_ENTRY_VETO_VERSION, type EntryVetoMetric, ADDITION_VETO_DEFAULTS, ADDITION_VETO_KINDS, guardDistanceConfig, defaultBoxBreakVeto, freezeBoxBreakVeto, type BoxBreakVetoConfig, pullbackParams, type GuardDistanceConfig, type AdditionEntryVetoKind, type QualityAdditionEntryVeto } from './qualityAdditionVeto';
import { additionMetricTime, withMetricSnapshotTime, type AdditionMetricTime } from './qualityAdditionMetric';
export type IndicatorVetoDraft = {count?:string;band?:{mode:'inside'|'outside';upper:string};base: EntryVetoMetric; enabled: boolean; threshold: string; time?: AdditionMetricTime};
export type VetoFieldDraft={boxBreak?:BoxBreakVetoConfig;guardDistance?:GuardDistanceConfig;historyHours?:string;riseMinutes?:string;risePct?:string;stallMinutes?:string;maxProgressPct?:string;turnMinutes?:string;enabled:boolean;lookbackBars:string;atr:string;ratio:string;pct:string;er:string;join?:'and'|'or';sticky?:boolean;windows:{minutes:string;pct:string}[]};
export const SHARED_VETO_DRAFT_KEYS=[...ADDITION_VETO_KINDS.filter(k=>k!=='indicator'),'guard-distance-1h'] as const;
export type AdditionVetoDraft=Record<Exclude<AdditionEntryVetoKind,'indicator'>,VetoFieldDraft> & {indicators?:IndicatorVetoDraft[];'guard-distance-1h'?:VetoFieldDraft};
export const indicatorVetoDrafts=(saved?:readonly QualityAdditionEntryVeto[]):IndicatorVetoDraft[]|undefined=>saved?.filter(v=>v.kind==='indicator' && v.indicator).map(v=>({
   count:v.indicator!.triggerCount?.n.toString(),base:structuredClone(v.indicator!), enabled:v.enabled, threshold:String(v.indicator!.threshold), time:additionMetricTime(v.indicator!.snapshot),
 }));
export const vetoDraftOf=(saved?:readonly QualityAdditionEntryVeto[]):AdditionVetoDraft=>({
 ...Object.fromEntries(SHARED_VETO_DRAFT_KEYS.map(key=>{const kind=key==='guard-distance-1h'?'guard-distance':key;
 const timeframe=key==='guard-distance-1h'?'1h':'5m';
const found=saved?.find(x=>x.kind===kind&&(kind!=='guard-distance'||(x.guardDistance?.parameters.timeframe??'5m')===timeframe)),v=kind==='double-drop'?(found??ADDITION_VETO_DEFAULTS['double-drop']):kind==='pullback'?(found?pullbackParams(found):ADDITION_VETO_DEFAULTS.pullback):{...ADDITION_VETO_DEFAULTS[kind],...found},str=(x?:number)=>x==null?'':String(x);const defaults=ADDITION_VETO_DEFAULTS[kind].windows??[],windows=v.windows??defaults;return [key,{...(kind==='cba-weak'?{}:kind==='box-break'?{boxBreak:found?structuredClone(found.boxBreak):defaultBoxBreakVeto()}:kind==='guard-distance'?{guardDistance:found?found.guardDistance:guardDistanceConfig(undefined,undefined,timeframe)}:{historyHours:found?str(found.historyHours)||undefined:'6'}),enabled:!!found?.enabled,...(kind==='stall-turn'?{riseMinutes:str(v.riseMinutes),risePct:str(v.risePct),stallMinutes:str(v.stallMinutes),maxProgressPct:str(v.maxProgressPct),turnMinutes:str(v.turnMinutes)}:{}),lookbackBars:str(v.lookbackBars),atr:str(v.atr),ratio:str(v.ratio),pct:str(v.pct),er:str(v.er),join:v.join??'and',sticky:found?!!found.sticky:(kind==='pullback'||kind==='pullback-atr'),windows:Array.from({length:Math.max(3,windows.length)},(_,i)=>({minutes:str(windows[i]?.minutes??defaults[i]?.minutes),pct:windows[i]?str(windows[i].pct):''}))}];})),
 indicators:indicatorVetoDrafts(saved),
}) as AdditionVetoDraft;

export function parseAdditionVetoDraft(draft:AdditionVetoDraft):QualityAdditionEntryVeto[]{
 const num=(x:string)=>x.trim()?Number(x):NaN;const builtIns:QualityAdditionEntryVeto[]=SHARED_VETO_DRAFT_KEYS.filter(k=>draft?.[k]?.enabled).map(key=>{const kind=key==='guard-distance-1h'?'guard-distance':key,f=draft[key]!,base=ADDITION_VETO_DEFAULTS[kind],history=f.historyHours===undefined?{}:{historyHours:num(f.historyHours)};
  if(kind==='cba-weak')return {kind,enabled:true,flowVersion:CBA_WEAK_VETO_VERSION};
  if(kind==='box-break')return {kind,enabled:true,boxBreak:freezeBoxBreakVeto(f.boxBreak!)};
  if(kind==='guard-distance')return {kind,enabled:true,atr:num(f.atr),guardDistance:f.guardDistance};
  if(kind==='stall-turn')return {kind,enabled:true,...history,riseMinutes:num(f.riseMinutes??''),risePct:num(f.risePct??''),stallMinutes:num(f.stallMinutes??''),maxProgressPct:num(f.maxProgressPct??''),turnMinutes:num(f.turnMinutes??'')};
  if(kind==='pullback-new-high')return {kind,enabled:true,...history,pct:num(f.pct)};
  // 冲高回落：ATR 与百分比各自可留空（留空＝不用这一项），两项都填时带上「且 / 或」
  if(kind==='pullback'||kind==='double-drop')return {kind,enabled:true,...history,...(f.atr.trim()?{atr:num(f.atr)}:{}),...(f.pct.trim()?{pct:num(f.pct)}:{}),...(f.atr.trim()&&f.pct.trim()?{join:f.join??'and'}:{}),...(kind==='pullback'&&f.sticky?{sticky:true}:{})} as QualityAdditionEntryVeto;
  if(kind==='pullback-atr')return {kind,enabled:true,...history,atr:num(f.atr),...(f.sticky?{sticky:true}:{})} as QualityAdditionEntryVeto;
  return {kind,enabled:true,...history,...(base.lookbackBars!=null?{lookbackBars:num(f.lookbackBars)}:{}),...(base.atr!=null?{atr:num(f.atr)}:{}),...(base.ratio!=null?{ratio:num(f.ratio)}:{}),...(base.pct!=null?{pct:num(f.pct)}:{}),...(base.er!=null?{er:num(f.er)}:{}),...(base.windows!=null?{windows:(f.windows??[]).filter(w=>w.pct.trim()).map(w=>({minutes:num(w.minutes),pct:num(w.pct)}))}:{})};});
 return [...builtIns,...parseIndicatorVetoRows(draft?.indicators ?? [])];
}

export function parseIndicatorVetoRows(rows: IndicatorVetoDraft[]):QualityAdditionEntryVeto[]{
 const builtIns:QualityAdditionEntryVeto[]=[];
 const num=(x:string)=>x.trim()?Number(x):NaN;
 for (const row of rows) {
   if (!row.enabled && !row.threshold.trim()) continue;
   const threshold = num(row.threshold);
   if (!Number.isFinite(threshold)) throw Error('算法否决阈值须为有限数字');
   const {triggerCount,...indicator} = withMetricSnapshotTime(row.base, row.time);
   builtIns.push({kind:'indicator', enabled:row.enabled, indicator:{...indicator,...triggerFields(row.count), version:INDICATOR_ENTRY_VETO_VERSION, threshold}});
 }
 return builtIns;
}
