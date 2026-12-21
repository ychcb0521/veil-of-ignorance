import {holdingThresholdText} from './holdingCompass';
import {holdingVetoIdentity,holdingVetoName,validateHoldingVeto,type QualityHoldingVeto,type QualityHoldingPath} from './qualityVeto';
import {isBoxBreak,isBoxSecondBreak,isBoxSecondBreakExitOnly} from './qualityBoxStop';
import type {QualityGroup,QualityResult} from './quality';
import {mirrorHardStopStage} from './qualityMirrorHardStopStages';
import {MIRROR_DEADLINE_KIND} from './qualityMirrorDeadline';
import {MIRROR_LOSS_REVIEW_KIND} from './qualityMirrorLossReview';

export const ADDITION_FIRST = 'addition-first-v2';
export type VetoStageMode='overlay'|'replace'|typeof ADDITION_FIRST;
export interface QualityVetoStage {afterAdditions:number;conditions:QualityHoldingVeto[]}
export type QualityVetoStageActivation=QualityVetoStage&{at:number;mode:VetoStageMode;peakBasis:'holding'|'stage'};
export function orderedVetoStages(g:Pick<QualityGroup,'vetoStages'|'vetoStageMode'>):QualityVetoStage[]{
 const stages=[...(g.vetoStages??[])].sort((a,b)=>a.afterAdditions-b.afterAdditions);
 // 即使第 1 轮没有差异项，也必须在首笔加仓成交时切断两个未加仓阶段。
 if(g.vetoStageMode===ADDITION_FIRST && stages[0]?.afterAdditions!==1)stages.unshift({afterAdditions:1,conditions:[]});
 return stages;
}
const originalSlot=(v:QualityHoldingVeto)=>v.kind==='box-stop'?`${v.kind}:${v.boxStop?.structure.algorithm}${v.boxStop&&isBoxSecondBreakExitOnly(v.boxStop)?':support-second-exit':v.boxStop&&isBoxSecondBreak(v.boxStop)?':support-second-break':v.boxStop&&isBoxBreak(v.boxStop)?':support-break':''}`:v.kind==='indicator'?`${v.kind}:${v.snapshot?.featureId}:${v.metric}`:v.kind;
const slot=(v:QualityHoldingVeto)=>originalSlot(v)+(v.activation?':'+v.activation:'')+(v.mirrorStage?':'+v.mirrorStage.version+':'+v.mirrorStage.stage:'');
export const qualityVetoStagesIdentity=(g:Pick<QualityGroup,'vetoStages'|'vetoStageMode'|'vetoPeakBasis'>)=>g.vetoStages?.length||g.vetoStageMode===ADDITION_FIRST?[g.vetoStageMode===ADDITION_FIRST?ADDITION_FIRST:'addition-count-veto-stages-v1',g.vetoStageMode??'overlay',g.vetoPeakBasis??'stage',orderedVetoStages(g).map(s=>[s.afterAdditions,s.conditions.map(v=>[v.enabled,holdingVetoIdentity([{...v,enabled:true}])[0]])])]:null;
export function validateQualityVetoStages(g:Pick<QualityGroup,'vetoStages'|'vetoStageMode'|'vetoPeakBasis'|'addition'>){
 if(g.vetoStageMode===ADDITION_FIRST && (g.addition?.atrRejectExit||g.addition?.marginRejectExit))throw Error('加仓优先仅按实际成交切换，请关闭拒单启用卖出设置');
 if(g.vetoStageMode===ADDITION_FIRST && g.addition?.enabled && g.addition.quantityMode!=='calculator')throw Error('加仓优先须使用按平衡公式定量的加仓方案');
 if(!g.vetoStages?.length)return;
 if(g.vetoStageMode===ADDITION_FIRST && g.vetoStages.some(s=>s.conditions.some(v=>scope(v)!=='general')))throw Error('加仓后条件不能限定镜像阶段');
 if(!['overlay','replace',ADDITION_FIRST].includes(g.vetoStageMode??'overlay')||!['holding','stage'].includes(g.vetoPeakBasis??'stage'))throw Error('一票条件切换口径无效');
 const seen=new Set<number>();for(const s of g.vetoStages){if(!Number.isInteger(s.afterAdditions)||s.afterAdditions<1||s.afterAdditions>100)throw Error('一票条件切换次数须为 1 至 100 的整数');if(seen.has(s.afterAdditions))throw Error('同一次加仓只能设置一组一票条件切换');seen.add(s.afterAdditions);if(!s.conditions?.length)throw Error('每个阶段请添加至少一条一票条件');s.conditions.forEach(validateHoldingVeto);}
 if(g.addition?.enabled&&g.addition.quantityMode!=='calculator')throw Error('一票条件次数切换须使用按平衡公式定量的加仓方案');
}
const scope=(v:QualityHoldingVeto)=>v.mirrorStage?.stage??(v.activation?'after':
 v.kind===MIRROR_DEADLINE_KIND||v.kind===MIRROR_LOSS_REVIEW_KIND?'before':'general');
const category=(v:QualityHoldingVeto)=>originalSlot(v)+(v.limitedStaticVersion?':limited':'');

// 未加仓时同类专属规则只覆盖对应半段，全程条件在另一半仍可用。派生结果不写回原件。
export function initialWithdrawalRules(rows:QualityHoldingVeto[]):QualityHoldingVeto[]{
 const before=new Set(rows.filter(v=>scope(v)==='before'&&v.enabled).map(category));
 const after=new Set(rows.filter(v=>scope(v)==='after'&&v.enabled).map(category));
 return rows.flatMap(v=>{
  if(scope(v)!=='general')return [v];
  const b=before.has(category(v)),a=after.has(category(v));
  if(b&&a)return [];
  if(!a&&!b)return [v];
  return [{...v,mirrorStage:mirrorHardStopStage(b?'after':'before')}];
 });
}
/** Overlay updates only matching rule kinds (or matching indicator variables); other rules survive. */
export function stagedHoldingVetoes(g:QualityGroup,count:number):QualityHoldingVeto[]|undefined{
 if(g.vetoStageMode===ADDITION_FIRST){
  const rows=g.holdingVetoes??[];
  if(count===0)return initialWithdrawalRules(rows);
  let active=rows.filter(v=>scope(v)==='general');
  for(const stage of orderedVetoStages(g)){
   if(stage.afterAdditions>count)break;
   const changed=new Set(stage.conditions.map(category));
   active=[...active.filter(v=>!changed.has(category(v))),...stage.conditions];
  }
  return active;
 }
 let conditions=g.holdingVetoes;for(const stage of orderedVetoStages(g)){if(stage.afterAdditions>count)break;if(g.vetoStageMode==='replace')conditions=stage.conditions;else{const changed=new Set(stage.conditions.map(slot));conditions=[...(conditions??[]).filter(v=>!changed.has(slot(v))),...stage.conditions];}}
 return conditions;
}
/** Whether an initial holding veto remains active across every configured veto stage. */
export function vetoSurvivesStages(g:Pick<QualityGroup,'vetoStages'|'vetoStageMode'>,veto:QualityHoldingVeto):boolean{
 if(g.vetoStageMode===ADDITION_FIRST)return scope(veto)==='general'&&!g.vetoStages?.some(s=>s.conditions.some(v=>category(v)===category(veto)));
 if(!g.vetoStages?.length)return true;
 if(g.vetoStageMode==='replace')return false;
 const key=slot(veto);
 return !g.vetoStages.some(stage=>stage.conditions.some(next=>slot(next)===key));
}
/** Reset observations, never replay a past drawdown against a newly tightened limit. */
export function beginVetoStagePath(g:QualityGroup,r:QualityResult):QualityHoldingPath{
 const entry=r.entryPrice!,price=r.endPrice!,peak=(g.vetoPeakBasis??'stage')==='stage'?price:Math.max(price,r.vetoPath?.peak??entry*(1+(r.peakPct??0)/100));
 if(![entry,price,peak].every(n=>n>0&&Number.isFinite(n)))throw Error('一票条件切换缺少有效持仓价格');
 return {entry,peak,minimum:price,dynamic:0};
}

export const qualityVetoStagesLabel=(g:Pick<QualityGroup,'vetoStages'>)=>orderedVetoStages(g).map(s=>`第 ${s.afterAdditions} 次加仓后：${s.conditions.map(v=>`${holdingVetoName(v)} ${holdingThresholdText(v)}${['indicator','box-stop'].includes(v.kind)?'':'%'}${v.enabled?'':'（停用）'}`).join(' 或 ')}`).join('；');
