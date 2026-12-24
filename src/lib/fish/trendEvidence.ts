import { appendSignalIntrabar, validateSignalIntrabar } from './signalIntrabar';
import { isSignalGate } from './razorLimits';
import { STAR_VOLUME_ID } from './starEvidence';
import type { CaptureWindow } from './captureExclusionCheck';
import { isDbl5CaptureLine } from './dbl5Capture';
import { requiredCount } from './triggerCount';
import type { TradeSignal } from '@/lib/signalLibrary';
import { compileFishProgram, evaluateFishProgram, shortFishHash, type FishProgram, type TrendEvidenceResult, type TrendEvidenceSettings } from './algorithm';
import { effectiveRoleSet, evidenceMember, evidenceRoutes, roleCandidate, type FishCombination, type FishMemberResult } from './intersection';
import { evidenceRequired } from './sniffRoles';
import { stableEntryJson } from './preEntryThreeStage';
import { captureLimitText, withinCaptureLimit } from './thresholdRange';
import { createRazorCheck } from './razorCheck';
import { FishError, FISH_MAX_ALGORITHMS } from './shared';
import { limitFishLookback } from './lookback';
import type { FishReconstructionLoader } from './reconstruction';
import type { CandidateHistory } from './captureFlowCheck';
import { isTrendDBarSignal } from './trendD';

type Rows = readonly (FishMemberResult|undefined)[];
type Item = TrendEvidenceResult['items'][number];
const message=(error:unknown)=>error instanceof Error?error.message:String(error);
function validate(spec:TrendEvidenceSettings){
  const {fingerprint,...rest}=spec;
  if(spec.version!==(spec.algorithms.some(a=>a.intrabar!==undefined)?'trend-evidence-v2':'trend-evidence-v1')||spec.algorithms.length>FISH_MAX_ALGORITHMS||
    spec.required!==evidenceRequired(spec.mode,spec.algorithms.length,spec.required)||
    fingerprint!==shortFishHash(stableEntryJson(rest)))throw Error('趋势证据+ 版本或参数不一致，请重新捕捞');
  return spec.algorithms.map(({feature,algorithm,intrabar})=>{
    const plan=compileFishProgram(feature,algorithm,'evidence');
    if(plan.unavailable)throw Error(plan.unavailable);
    if(intrabar!==undefined)validateSignalIntrabar(plan,intrabar);
    return { ...plan, intrabar };
  });
}

// 默认取已收盘的末根；仅显式开启的盘中证据拼入信号前的分钟线。这里不寻找上穿，不套用主算法的持续时间或剃刀。
async function observe(hit:TradeSignal, plans:ReturnType<typeof validate>,load:FishReconstructionLoader,signal:AbortSignal,from:number) {
  const items:Item[]=[];
  let minuteWindow:CaptureWindow|undefined;
  const windows=new Map<string,ReturnType<FishReconstructionLoader>>();
  for(const p of plans){
    if(signal.aborted)throw new DOMException('捕捞已取消','AbortError');
    const cut=Math.floor(hit.timeMs/p.step)*p.step;
    const {statistic,direction,threshold,range}=p.settings;
    const item:Item={featureId:p.def.id,statistic:statistic??'结果',cut:p.intrabar?hit.timeMs:cut,ok:false,rule:captureLimitText(direction,threshold,range)};
    items.push(item);
    try{
      const size=p.warm+(p.settings.triggerCount?Math.max(1,Math.floor((cut-from)/p.step)+1):0);
      const key=[p.phase?p.algorithmKey:p.strength?.ranked?p.strength.key:undefined,p.requiresMarketEvidence,p.step,size,p.usesTaker,p.compiled.usesAmounts,p.compiled.usesBtc,
        !!(p.compiled.usesDbl5||p.compiled.usesSbs5m||p.compiled.usesPrs6h||p.compiled.usesAti6h)].join('|');
      if(!windows.has(key))windows.set(key,load(hit,cut-size*p.step,cut,p,signal));
      const history=await windows.get(key)!;
      const bars=p.intrabar?await appendSignalIntrabar(history,hit,p,load,signal):history;
      // 复用本角色本次取得的完整分钟线，不能跨币或跨触发时间。
      if(p.def.id===STAR_VOLUME_ID)minuteWindow={step:p.step,count:bars.length,cut,bars:[...bars]};
      const readings=evaluateFishProgram(bars,p);
      const event=isDbl5CaptureLine(p.def.id);
      if(event&&!readings.DBL5_details?.at(-1)?.data_valid)throw Error('DBL-5 行情或价格精度不可验证');
      const series=readings.average;
      const raw=series.at(-1);
      if(raw===undefined||!Number.isFinite(raw))throw Error('读数不足');
      item.value=raw*p.scale;
      item.ok=withinCaptureLimit(raw,p.settings,p.scale);
      if(item.ok&&p.settings.triggerCount){
        let hits=0;
        for(let i=bars.length-1;i>0&&bars[i].openTime+p.step>=from;i--){
          if(!Number.isFinite(series[i-1]))throw Error('次数统计读数不足');
          if(withinCaptureLimit(series[i],p.settings,p.scale)&&(event||!withinCaptureLimit(series[i-1],p.settings,p.scale)))hits++;
        }
        item.ok=hits>=requiredCount(p.settings);
      }
    }catch(error){
      if(signal.aborted||error instanceof FishError&&(error.kind==='banned'||error.detail?.status===429))throw error;
      item.error=message(error);
    }
  }
  return {items,minuteWindow};
}

// 同一轮已核实的读数只可用于原角色、原起点。重新组合若换了主信号时间，必须重新取证。
export function pendingEvidence(rows:Rows,plans:readonly FishProgram[],mode:FishCombination,anchor:number,hours?:number,renewFrom?:number) {
  const roles=effectiveRoleSet(plans,mode)?.roles??[];
  return roles.flatMap(role=>{
    const spec=plans[role.members[0]]?.settings.trendEvidence;
    if(!spec)return [];
    const hit=limitFishLookback(roleCandidate(rows,plans,role),anchor,hours,undefined,renewFrom).signal;
    if(!hit)return [];
    const member=evidenceMember(rows,role,hit.timeMs);
    const routes=evidenceRoutes(rows,plans,role);
    if(!member || (member.trendEvidence?.at===hit.timeMs && member.trendEvidence.fingerprint===spec.fingerprint &&
        member.trendEvidence.routes===routes.key))return [];
    return [{routes,spec,hit,member}];
  });
}

export function createTrendEvidenceCheck(plans:readonly FishProgram[],load:FishReconstructionLoader,signal:AbortSignal,
  anchor:number,hours?:number,history?:CandidateHistory,diagnosis=false){
  if(!plans.some(p=>p.settings.trendEvidence))return;
  const compiled=new Map<string,ReturnType<typeof validate>>();
  const checks=plans.map(p=>{
    const spec=p.settings.trendEvidence;
    if(!spec)return;
    if(!spec.algorithms.length && !p.settings.razor?.gates?.some(g=>g.enabled&&isSignalGate(g)))
      throw Error('缺少角色的趋势证据或星标剃刀');
    if(!compiled.has(spec.fingerprint))compiled.set(spec.fingerprint,validate(spec));
    return createRazorCheck(p,load,signal,history,hours);
  });
  return (rows:Rows,mode:FishCombination,onlyAt?:number,renewFrom?:number)=>{
    const pending=pendingEvidence(rows,plans,mode,anchor,hours,renewFrom).filter(e=>onlyAt===undefined || e.hit.timeMs===onlyAt);
    if(!pending.length)return;
    return Promise.all(pending.map(async({routes,spec,hit,member})=>{
      const record:TrendEvidenceResult={at:hit.timeMs,routes:routes.key,fingerprint:spec.fingerprint,required:spec.required,passed:0,items:[]};
      try {
        const {items,minuteWindow}=await observe(hit,compiled.get(spec.fingerprint)!,load,signal,anchor-(hours??1)*3600000);
        record.items=items;
        record.passed=record.items.filter(item=>item.ok).length;
        if(record.passed<spec.required)return;
        // 同角色共用的剃刀只执行一次。旧版逐卡绑定仍逐个核对实际命中的卡。
        const seen=new Set<string>();
        for(const i of routes.indices){
          const razor=plans[i].settings.razor, check=checks[i];
          if(!razor||!check||seen.has(razor.fingerprint))continue;
          seen.add(razor.fingerprint);
          if(diagnosis && razor.gates?.some(g=>g.enabled&&g.kind==='crowd'))throw Error('市场拥挤度需要完整捕捞轮次');
          const {symbol,market,underlying}=hit;
          const reason=await check(hit.exchange??'binance',{symbol,market,underlying,instrument:symbol,
            base:underlying??symbol.replace(/[-_/]?USDT(?:-SWAP)?$/i,''),multiplier:1},anchor,hit.timeMs,isTrendDBarSignal(hit)?hit.timeMs:anchor,minuteWindow);
          if(reason){record.exclusion=razor.name+' · '+reason;break;}
        }
      }catch(error){
        if(signal.aborted)throw error;
        record.error=message(error);
        if(error instanceof FishError&&(error.kind==='banned'||error.detail?.status===429))throw error;
      }finally{
        if(!signal.aborted)member.trendEvidence=record;
      }
    }));
  };
}
