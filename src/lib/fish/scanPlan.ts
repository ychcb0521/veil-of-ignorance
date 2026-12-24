import {isPhase} from './entryPhases';
import { validateSignalIntrabar } from './signalIntrabar';
import { isStarEvidence, STAR_EVIDENCE_DEFS } from './starEvidence';
import { isSignalGate } from './razorLimits';
import { crossingFields } from './crossing';
import { triggerFields } from './triggerCount';
import { boundRazor,validateRazors,type RazorBook } from './captureRazors';
import { evidenceRequired, normalizeSniffRoles, sniffRoleCombination, type FishSniffRole } from './sniffRoles';
import { DEFAULT_CONTINUITY_GAP_HOURS, validateContinuityGapHours } from './captureContinuity';
import { captureFlowFields, type CaptureFlowSettings } from './captureFlowSettings';
import { readFishLookback, fishProgramForLookback } from './lookback';
import { readFishDownwardWick, type FishDownwardWick } from './downwardWick';
/**
 * 由卡片、合并方式、交易所范围拼出一次捕捞的设置。「开始捕捞」按钮与定时自动捕捞用同一个函数，两边拿到的设置逐项一致。
 */
import { B8_ID } from './b8Capture';
import type { FishCard } from '@/components/FishAlgorithmCard';
import { isRetiredFeature, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import type { FishExchange } from './exchanges';
import { compileFishProgram, shortFishHash, type TrendEvidenceSettings, type FishProgram } from './algorithm';
import { FISH_TURNOVER_FLOORS, type FishTurnoverFloor } from './shared';
import { fishSelectionKey, parseFishSettings, type FishScanSettings } from '@/lib/fishScanner';
import { withFishDefinitionTime } from './qualityAdditionMetric';
import { captureLimit } from './thresholdRange';
import type { FishPreference } from './preferences';
import { stableEntryJson } from './preEntryThreeStage';
import { captureCardDefinition } from './captureDefinition';

export interface FishScanSelection { exchanges: FishExchange[]; includeDuplicates: boolean; includeUsStocks?: boolean }
export const compileFishPreference = (def: DeepDigFeatureDef, pref: FishPreference, fallback?:number, razors?:RazorBook, rolePlan?:string, trendEvidence?:TrendEvidenceSettings) => {
  if(isStarEvidence(def.id))throw Error('分钟量比和区间涨幅仅用于趋势证据+');
  const razor=boundRazor(razors,def.id,pref.statistic,rolePlan);
  if(isPhase(def.id)&&(!['EP_SELF_SWITCH','EP_BTC_SWITCH'].includes(pref.statistic??'')||pref.direction!=='>'||pref.threshold.trim()!=='0'||Number(pref.count??1)!==1))throw Error('捕捞仅在进退场期切换时触发一次');
  return compileFishProgram(withFishDefinitionTime(def, pref.statistic ?? '结果', pref.time), { statistic:pref.statistic ?? '结果', ...triggerFields(pref.count),...crossingFields(pref),...captureLimit(pref.threshold.trim()||String(fallback??''),pref.direction), constraints:[], ...(trendEvidence?{trendEvidence}:{}), ...(razor ? {razor} : {}) });
};

export function compileEvidencePreference(def:DeepDigFeatureDef,pref:FishPreference):FishProgram {
  if(pref.originCrossing!==undefined||pref.crossing!==undefined)throw Error('区间穿越仅用于趋势指南针的核心算法');
  const {statistic='结果',time,threshold,direction}=pref;
  return compileFishProgram(withFishDefinitionTime(def,statistic,time),
    {statistic,...triggerFields(pref.count),...captureLimit(threshold,direction),constraints:[]},'evidence');
}

function usesStarGates(role:FishSniffRole, razors?:RazorBook) {
  const plan=role.razorId && razors?.plans.find(p=>p.id===role.razorId);
  return !!(plan && plan.gates?.some(g=>g.enabled && isSignalGate(g)));
}

function compileEvidence(role:FishSniffRole, defs:readonly DeepDigFeatureDef[], razors?:RazorBook):TrendEvidenceSettings|undefined {
  // 单独使用星标剃刀时也只检查角色补齐的时刻，不能退回对每张主卡分别取数。
  const e=role.evidence ?? {mode:'and' as const,cards:[]};
  const cards=e.cards.filter(c=>c.enabled);
  if(!cards.length&&!usesStarGates(role,razors))return;
  const required=evidenceRequired(e.mode,cards.length,e.minimum);
  const algorithms=cards.map(card=>{
    try {
      const def=captureCardDefinition(card,STAR_EVIDENCE_DEFS.find(d=>d.id===card.featureId) ?? (isRetiredFeature(card.featureId)?undefined:defs.find(d=>d.id===card.featureId)));
      if(!def)throw Error('尚未找到特征值 '+card.featureId);
      const plan=compileEvidencePreference(def,card.pref);
      if(plan.unavailable)throw Error(plan.unavailable);
      if(card.intrabar!==undefined)validateSignalIntrabar(plan,card.intrabar);
      return {feature:plan.def,algorithm:plan.settings,...(card.intrabar?{intrabar:card.intrabar}:{})};
    }catch(error){throw Error('第 '+(e.cards.indexOf(card)+1)+' 项 · '+(error instanceof Error?error.message:String(error)));}
  });
  const version=algorithms.some(a=>a.intrabar)?'trend-evidence-v2' as const:'trend-evidence-v1' as const;
  const spec={version,mode:e.mode,required,algorithms};
  return {...spec,fingerprint:shortFishHash(stableEntryJson(spec))};
}

/** 勾选的卡（参与显示的组合）与全部能用的卡（都扫，扫完可任意切换组合）。 */
export function fishCardPlans(cards: readonly FishCard[], defs: readonly DeepDigFeatureDef[], razors?:RazorBook, roles?:readonly FishSniffRole[]): { plans: FishProgram[]; pool: FishProgram[]; error: string } {
  const plans: FishProgram[] = [], pool: FishProgram[] = [];
  let error = '';
  const evidence=new Map<string,TrendEvidenceSettings>();
  if(roles?.some(r=>r.evidence!==undefined || usesStarGates(r,razors))){
    if(!normalizeSniffRoles(roles))return {plans,pool,error:'趋势证据+ 配置无效，请检查算法和数量'};
    for(const role of roles){
      try {
        const spec=compileEvidence(role,defs,razors);
        if(spec)evidence.set(role.id,spec);
      } catch(err){return {plans,pool,error:role.name+' · 趋势证据+ '+(err instanceof Error?err.message:String(err))};}
    }
  }
  for (const [i, card] of cards.entries()) {
    try {
      const def = captureCardDefinition(card, isRetiredFeature(card.featureId) ? undefined : defs.find(d=>d.id===card.featureId));
      if (!def) throw Error(`尚未找到特征值 ${card.featureId}`);
      const role=roles?.find(r=>r.id===card.role)??roles?.[0];
      const plan = compileFishPreference(def,card.pref,undefined,razors,role?.razorId,role?evidence.get(role.id):undefined);
      if (plan.unavailable) throw Error(plan.unavailable);
      pool.push(plan);
      if (card.enabled) plans.push(plan);
    } catch (e) {
      if (card.enabled) error = `算法 ${i+1}：${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return { plans, pool, error: error || (!plans.length ? '请启用至少一个算法' : '') };
}

// An unselected card is an optional cache for later recombination. A window
// too large for that cache must only reject the scan when the card is selected.
export function availableCapturePlans(pool:FishProgram[], selected:FishProgram[], hours?:number, floors?:readonly FishTurnoverFloor[]) {
  const keys=new Set(selected.map(fishSelectionKey));
  const available=pool.filter(plan=>{
    const reason=fishProgramForLookback(plan,hours,floors).unavailable;
    if (reason && keys.has(fishSelectionKey(plan))) throw Error(reason);
    return !reason;
  });
  if(!available.length) throw Error('没有可在本次覆盖时间内运行的算法');
  return available;
}

/** 一次捕捞的完整设置；拼不出来时返回原因（与「开始捕捞」按钮的报错相同）。time 留空 = 现在。 */
export function buildFishScanSettings(o: { continuityGapHours?:number; razors?:RazorBook; flow?: CaptureFlowSettings; cards: readonly FishCard[]; defs: readonly DeepDigFeatureDef[]; combination: 'and' | 'or' | 'all'; /** 嗅探角色：给了就按角色组合（combination 只在没有角色时使用）。 */ roles?: readonly FishSniffRole[]; roleJoin?: 'and'; selection: FishScanSelection; time: string; lookbackHours?:number|null; turnoverFloors?: readonly FishTurnoverFloor[]; downwardWick?: FishDownwardWick }): { settings: FishScanSettings; error?: undefined } | { settings?: undefined; error: string } {
  try {
    const lookbackHours=o.lookbackHours===null?undefined:o.lookbackHours??readFishLookback();
    const turnoverFloors = o.turnoverFloors ?? FISH_TURNOVER_FLOORS;
    if(o.razors!==undefined) validateRazors(o.razors);
    const { plans, pool, error } = fishCardPlans(o.cards, o.defs,o.razors,o.roles);
    const parsed = parseFishSettings(o.time, String(plans[0]?.settings.threshold ?? 0));
    if (!o.selection.exchanges.length) throw new Error('请至少选择一家交易所');
    if (error && error !== '请启用至少一个算法') throw new Error(error);
    if (pool.some(p => p.def.id === B8_ID) && (o.cards.length !== 1 || o.selection.exchanges.length !== 1 ||
        o.selection.exchanges[0] !== 'binance' || o.selection.includeUsStocks ||
        pool[0].settings.statistic !== 'SIGNAL' || pool[0].settings.direction !== '>' || pool[0].settings.threshold !== .5 ||
        pool[0].settings.range || pool[0].settings.constraints.some(c => c.enabled)))
      throw Error('B8 自带三路并集，请单独使用币安 5 分钟 SIGNAL > 0.5');
    if (!pool.length) throw new Error('没有有效算法');
    const usable=availableCapturePlans(pool,plans,lookbackHours,turnoverFloors);
    return { settings: { ...parsed,
      continuityGapHours:validateContinuityGapHours(o.continuityGapHours === undefined ? DEFAULT_CONTINUITY_GAP_HOURS : o.continuityGapHours),
      ...captureFlowFields(o.flow), lookbackHours, feature: usable[0].def, algorithm: usable[0].settings, algorithms: usable.map(p => ({ feature: p.def, algorithm: p.settings })), retainMembers: true, displayAlgorithmKeys: plans.map(fishSelectionKey), combination: o.roles?.length ? sniffRoleCombination(o.cards, o.roles, o.roleJoin) : o.combination, exchanges: [...o.selection.exchanges], includeDuplicates: o.selection.includeDuplicates, includeUsStocks: o.selection.includeUsStocks ?? false, downwardWick: o.downwardWick ?? readFishDownwardWick(), turnoverFloors } };
  } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}
