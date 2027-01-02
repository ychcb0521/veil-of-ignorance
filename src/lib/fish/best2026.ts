import {instantPositionRaw,parseInstantPositionPreference,type InstantPositionSettings} from './instantPositionSettings';
import {freezeQualityPlan} from './qualityPlanVersions';
import {stableEntryJson} from './preEntryThreeStage';
import {freezeFishCaptureTemplate,captureTemplateVersion,validateFishCaptureTemplate,type FishCaptureTemplate,type FishCaptureTemplateSettings} from './captureTemplates';
import {DIGEST_TEMPLATE,liveDigest} from './liveDigest';
import {instantMonitorTemplateIssue,type InstantMonitorPlanChoice} from './instantMonitorSettings';
import type {FishAccountSettings} from './accountSettings';
import {fishCardPlans} from './scanPlan';
import {fishFeatureDefinitions} from './features';
import {NET_ROLLING_DEFS, mergeFeatureDefs} from '../deepDig/features';

// Pin the account's original pair without shipping private settings or rewriting either template.
export const BEST_CAPTURE='1ec11655-1313-45ff-ba55-56522e9c11c9';
export const BEST_NAME='2026最优';
const captureSha='0e668463b055a0b59b98d7e361ac5202c73ecbee168a64f980353d2b8d4ef98c';
const originalSha='c2f77fb1190cae43f2186390b4f51365f8b7ceb6b2b6b0baa8f711acb8297196';
const monitorSha='852309ef824bf2ddf8f6041b9080e8952c27b411a70d499e042bcb88ad752ce5';
async function sha(value:unknown){
  const bytes=new TextEncoder().encode(stableEntryJson(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function bestCapture(row:FishCaptureTemplate){
  const copy=structuredClone(row);
  if(copy.id!==BEST_CAPTURE||!('settings' in copy)||copy.deleted||copy.version!==captureTemplateVersion(copy.settings)||
    await sha(copy.settings)!==captureSha)throw Error('2026最优捕捞原件不匹配，未载入');
  validateFishCaptureTemplate(copy.settings);
  return copy.settings;
}
export const BEST_55_NAME='2026最优＋55%';
import {NET55} from './net55';
const helperId='best-2026-net-drawdown-55-v1';
export async function bestCapture55(row:FishCaptureTemplate) {
  // bestCapture authenticates the complete source and returns a deep copy.
  const draft=await bestCapture(row);
  const evidence=draft.roles?.[0]?.evidence;
  if(draft.roles?.length!==1 || !evidence || evidence.mode!=='and' ||
     evidence.cards.filter(card=>card.enabled).length!==5) throw Error('原版五项趋势证据不完整');
  evidence.cards.push({
    id:helperId, featureId:NET55.id, enabled:true,
    pref:{direction:NET55.direction,threshold:String(NET55.threshold),statistic:NET55.statistic,constraints:[]},
  });
  delete draft.roleFingerprint;
  return freezeFishCaptureTemplate(draft,NET_ROLLING_DEFS);
}

export async function bestMonitor(row:InstantMonitorPlanChoice){
  const copy=structuredClone(row);
  if(copy.id!==DIGEST_TEMPLATE||instantMonitorTemplateIssue(copy))throw Error('2026最优持仓版本不匹配，未载入');
  // Only the authenticated original may seed the separate, saved 15% version.
  if(copy.plan.paperGap && copy.plan.paperGap.minuteExitPct===undefined && await sha(copy.plan)===originalSha){
    const {frozenVersions,paperGap,...base}=copy.plan;
    copy.plan=freezeQualityPlan({...base,paperGap:{...paperGap,minuteExitPct:15}});
  }
  if(await sha(copy.plan)!==monitorSha||instantMonitorTemplateIssue(copy)||
    !liveDigest(copy.id,copy.plan.paperGap))throw Error('2026最优持仓原件不匹配，未载入');
  return {id:copy.id,name:BEST_NAME,plan:copy.plan};
}

// Derive only from the verified holding snapshot. The separate capture choice
// remains untouched, as do the account's independent size and cooldown settings.
export function withNet90(verified:Awaited<ReturnType<typeof bestMonitor>>){
  const {frozenVersions,paperGap,...base}=structuredClone(verified.plan);
  if(!paperGap)throw Error('缺少持仓基准');
  return {...verified,name:'2026最优＋90%全平',plan:freezeQualityPlan({
    ...base,paperGap:{...paperGap,holdingNetExit:'holding-net-dd90-v1'},
  })};
}

// The catalog may retain unrelated plans. Verify the role actually bound to each compiled card.
export function checkBestCapture(actual:FishAccountSettings|null,ref:FishCaptureTemplateSettings){
  const fail=()=>{throw Error('2026最优捕捞配置核验未通过，请重新载入');};
  if(!actual||!actual.auto||stableEntryJson(actual.downwardWick)!==stableEntryJson(ref.wick)||Math.round((actual.auto.intervalMinutes??0)*60000)!==114000||
    actual.lookbackFollowsInterval!==false||actual.lookbackHours!==ref.lookback.hours||
    actual.continuityGapHours!==ref.continuityGapHours||actual.flow||actual.roleJoin!==ref.roleJoin||
    actual.combination!==ref.combination||actual.intersection!==ref.intersection||
    stableEntryJson([actual.selection,actual.cards,actual.roles,actual.razors?.bindings])!==
    stableEntryJson([ref.selection,ref.cards,ref.roles,ref.razors?.bindings]))return fail();
  const {plans,error}=fishCardPlans(actual.cards,fishFeatureDefinitions(mergeFeatureDefs([])),actual.razors,actual.roles);
  const plus=ref.roles?.[0]?.evidence?.cards.at(-1)?.id===helperId;
  const count=plus?6:5;
  if(plus && plans.some(p=>{
    const extra=p.settings.trendEvidence?.algorithms.at(-1);
    return extra?.feature.id!=='net-drawdown-v1'||extra.algorithm.direction!=='<'||extra.algorithm.threshold!==55;
  }))fail();
  if(error||plans.length!==2||plans.some(p=>p.settings.razor?.fingerprint!=='1kluzqdx8ivih'||
     p.settings.trendEvidence?.required!==count||p.settings.trendEvidence.algorithms.length!==count))fail();
}

// A matching monitor does not prove the account's independent position budget.
export function bestPositionIssue(owner?:string,control?:InstantPositionSettings){
  const pending='独立仓位未核实';
  if(!owner||!control)return pending;
  try{
    const raw=instantPositionRaw(owner);
    if(!raw)return pending;
    const saved=parseInstantPositionPreference(raw);
    if(saved.marginPct!==control.marginPct||saved.leverage!==control.leverage||
       stableEntryJson(saved.adaptiveMargin)!==stableEntryJson(control.adaptiveMargin))return pending;
    if(saved.marginPct!==3||saved.leverage!==20||saved.adaptiveMargin)
      return '独立仓位 '+(saved.adaptiveMargin?'动态 · 首笔 ':'')+saved.marginPct+'% × '+saved.leverage+' 倍，与基准不同';
    return '';
  }catch{return pending}
}
