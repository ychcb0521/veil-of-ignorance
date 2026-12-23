import {strengthAccess} from '@/lib/fish/adapters';
import { hasOriginAge, originPassesAt } from './crossing';
import { definitionKey, intervalOf, type DeepDigFeatureDef } from '@/lib/deepDig/features';
import { shortFishHash, type FishAlgorithmSettings, type FishProgram, type FishSnapshot } from './algorithm';
import { isTrendDBarReading } from './trendD';
import type { TradeSignal } from '@/lib/signalLibrary';
import { formatUTC8 } from '@/lib/timeFormat';
import type { FishDataAdapter } from './adapters';
import type { FishExchange } from './exchanges';
import type { ResearchBar } from '@/lib/deepRsa/window';
export interface FishAlgorithmInput { feature: DeepDigFeatureDef; algorithm: FishAlgorithmSettings }
import type { FishTail } from './refilter';
import type { FishWickRejection } from './downwardWick';
import type { FishTurnoverRejection } from './turnoverRejections';
/** reading = 截止那根的读数；tail = 命中 / 起点不明的币可用区间的读数（阈值往严里调时据此重判，见 refilter.ts）。 */
export interface FishMemberResult { trendEvidence?: import('./algorithm').TrendEvidenceResult; b8PoolClose?: number; exclusion?: string; outcome: string; signal?: TradeSignal; snapshot?: FishSnapshot; boundaryMs?: number; reading?: number; blockedBy?: number[]; tail?: FishTail; wick?: FishWickRejection; turnover?: FishTurnoverRejection;
  outsideStartMs?: number;
  windowPeak?: { cutoffMs: number; maximum?: { value: number; timeMs: number } };
}
/** 多重算法怎么合：and = 交集（各卡在回看内各自新上穿），or = 并集（满足任一即留下），all = 同时满足（各卡此刻都满足，组合条件在回看内新成立）。 */
export type FishRoleMode = 'and' | 'or' | 'all';
/**
 * 嗅探角色（sniff-roles-v1）：勾选的卡分成若干角色，每个角色按自己的合并方式单独判定，角色之间默认并集，可选交集。
 * 【用户要求】2026-12-18「给捕捞那里的趋势嗅探分角色：嗅探1号、嗅探2号……每一个嗅探角色内部可以用并集、交集、先后全部满足」；
 * 「同一个币被两个角色同时抓到，算1条」；「哪个角色内部先满足，信号时间取最早满足的那个角色的时刻」。
 * members = 该角色的卡在本次勾选卡里的序号（从 0 起）。只有一个角色有勾选卡时不用这个结构，直接用该角色的合并方式（与 1196 完全一致）。
 */
export type FishSniffMode = FishRoleMode | 'ordered';
export interface FishRoleSpec { requiresEvidence?:true; name: string; mode: FishSniffMode; members: number[]; /** 先后补齐的补齐间隔上限（小时）：相邻两张卡补齐的时刻相隔超过它，这个角色的记录清零。缺省 = 不限（simultaneous-v1）。 */ windowHours?: number }
export interface FishRoleSet { roleJoin?: 'and'; roles: FishRoleSpec[] }
export type FishCombination = FishRoleMode | FishRoleSet;
export const FISH_SNIFF_ROLES_VERSION = 'sniff-roles-v1';
export const isFishRoleSet = (m: unknown): m is FishRoleSet => !!m && typeof m === 'object' && Array.isArray((m as FishRoleSet).roles);
/** 交集、先后补齐要每个算法都有结论才下判断；并集与嗅探角色（角色内可能是并集）缺的算法按没命中算。 */
export const fishNeedsAllMembers = (m: FishCombination) => m === 'and' || m === 'all';
export const sameFishCombination = (a: FishCombination, b: FishCombination) => a === b || JSON.stringify(a) === JSON.stringify(b);
export const fishRoleModeName = (m: FishSniffMode) => m === 'ordered' ? '按指定顺序先后补齐' : m === 'or' ? '并集' : m === 'all' ? '先后补齐' : '交集';
export const fishCombinationName = (m: FishCombination) => isFishRoleSet(m) ? (m.roleJoin==='and'?'角色交集':'嗅探角色') : fishRoleModeName(m);
/** 同时满足的口径版本；账号设置里记作 combination:'and' + intersection（旧页面读到仍按交集，不会读坏）。 */
export const FISH_SIMULTANEOUS_VERSION = 'simultaneous-v1';
/** 组合键：交集沿用原来的「键 & 键」；并集写成「any(键 & 键)」，两种口径的记录各自去重、互不覆盖。与卡片顺序无关。 */
type FishKeyPlan = Pick<FishProgram,'algorithmKey'> & Partial<Pick<FishProgram,'def'>>;
export const fishCombinationKey=(plans: readonly FishKeyPlan[],mode:FishCombination='and'):string=>{if(isFishRoleSet(mode))return `${mode.roleJoin==='and'?'roles-and-v1':'roles'}(${mode.roles.map(r=>roleKey(r,plans)).sort().join('|')})`;const keys=plans.map(p=>p.algorithmKey).sort().join('&');return mode==='or'?`any(${keys})`:mode==='all'?`all(${keys})`:keys;};
const identityOf=(s:TradeSignal)=>s.market==='us_stock'?`us-${s.exchange??'binance'}-${s.underlying??s.symbol}`:`${s.exchange&&s.exchange!=='binance'?s.exchange+'-':''}${s.symbol}`;
/**
 * 并集：各算法独立判定，只要有一个算法命中（与单独扫描它时一样：截止满足、起点已知）就留下。
 * 【用户要求】2026-10-19「多重选择除了交集，再增加一种并集（即，只要符合其中一个算法的，都留下）」。
 * 信号时间 = 命中的算法里最早的那个起点（它从那一刻起连续满足到截止）；起点不明的算法不算命中（与单算法规则一致），只记进快照。
 * rows 里缺的位置（该算法这个币没有结果）按没命中算。
 */
const memberFish=(rows: readonly (FishMemberResult|undefined)[], plans: readonly FishProgram[])=>rows.map((r,i)=>r?.signal?.fish??r?.snapshot??({featureId:plans[i].def.id,featureName:plans[i].def.name,featureShort:plans[i].def.short,algorithmKey:plans[i].algorithmKey,statistic:plans[i].settings.statistic??'结果',definitionKey:definitionKey(plans[i].def),direction:plans[i].settings.direction,threshold:plans[i].settings.threshold,...(plans[i].settings.range?{range:plans[i].settings.range}:{}),interval:intervalOf(plans[i].def),scale:plans[i].scale,unit:plans[i].unit,constraintKey:plans[i].constraintKey,constraints:plans[i].texts,outcome:r?.outcome??'missing'} as FishSnapshot));
export function unionFishResults(rows: readonly (FishMemberResult|undefined)[], plans: readonly FishProgram[]): FishMemberResult {
  const present=rows.filter((r):r is FishMemberResult=>!!r);
  if(plans.length===1)return present[0]??{outcome:'unknown'};
  const hitIndex=rows.flatMap((r,i)=>r?.outcome==='hit'&&r.signal?[i]:[]);
  if(!hitIndex.length){
    const exclusion=present.find(r=>r.exclusion)?.exclusion;
    if(exclusion && present.every(r=>!['unknown','readings','failed','gap','missing'].includes(r.outcome)))
      return {outcome:'blocked',exclusion};
    // 都没命中：报一个最说明问题的结论（有起点不明的算报起点不明，否则取第一个算法的结论）
    return {outcome:present.some(r=>r.outcome==='unknown')?'unknown':present[0]?.outcome??'unknown'};
  }
  const hits=hitIndex.map(i=>rows[i]!.signal!);
  // A continuous legacy hit must not backdate an independent per-close observation.
  const barHit=hits.find(s=>isTrendDBarReading(s.fish));
  const start=barHit?.timeMs ?? Math.min(...hits.map(s=>s.timeMs));
  const source=hits.find(s=>s.timeMs===start)!,key=fishCombinationKey(plans,'or');
  return {outcome:'hit',signal:{...source,id:`fish-${identityOf(source)}-${start}-${encodeURIComponent(key)}`,timeMs:start,timeLabel:formatUTC8(start),
    fish:{...source.fish!,algorithmKey:key,combination:'or',unionStart:start,hitAlgorithms:hitIndex.map(i=>i+1),algorithms:memberFish(rows,plans)}}};
}
type MemberRows = readonly (FishMemberResult|undefined)[];
const bareResult=(rows:MemberRows, plans:readonly FishProgram[],mode:FishRoleMode):FishMemberResult=>{
  if(mode==='or')return unionFishResults(rows,plans);
  const all=rows.map(r=>r??{outcome:'missing'});
  return mode==='all'?simultaneousFishResults(all,plans):intersectFishResults(all,plans);
};

/** 先求出主信号时间，证据只在这个时间检查，绝不从后续合格的卡中另选起点。 */
export function roleCandidate(rows:MemberRows,plans:readonly FishProgram[],role:FishRoleSpec):FishMemberResult {
  const sub=role.members.map(i=>rows[i]),subPlans=role.members.map(i=>plans[i]);
  if(role.mode==='ordered'||(role.mode==='all'&&role.windowHours!=null)){
    const span=role.windowHours==null?undefined:role.windowHours*3_600_000;
    return simultaneousFishResults(sub.map(r=>r??{outcome:'missing'}),subPlans,span,role.mode==='ordered');
  }
  return bareResult(sub,subPlans,role.mode);
}

export function evidenceMember(rows:MemberRows,role:FishRoleSpec,at:number){
  return role.members.map(i=>rows[i]).find(r=>r?.signal?.timeMs===at);
}
// Only the razor routes that participate in this candidate can be reused after regrouping.
export function evidenceRoutes(rows:MemberRows,plans:readonly FishProgram[],role:FishRoleSpec) {
  const indices=role.members.filter(i=>plans[i]?.settings.razor && (role.mode!=='or'||rows[i]?.signal));
  return {indices,key:JSON.stringify(indices.map(i=>plans[i].algorithmKey))};
}
function checkedCandidate(r:FishMemberResult,rows:MemberRows,plans:readonly FishProgram[],role:FishRoleSpec):FishMemberResult {
  if(!r.signal)return r;
  const spec=plans[role.members[0]]?.settings?.trendEvidence;
  if(!role.requiresEvidence && !spec)return r;
  const evidence=evidenceMember(rows,role,r.signal.timeMs)?.trendEvidence;
  if(!spec || !evidence || evidence.at!==r.signal.timeMs || evidence.fingerprint!==spec.fingerprint ||
      evidence.routes!==evidenceRoutes(rows,plans,role).key || evidence.required!==spec.required || evidence.error)return {outcome:'readings'};
  if(evidence.exclusion)return {outcome:'blocked',exclusion:evidence.exclusion,trendEvidence:evidence};
  if(evidence.passed<spec.required){
    if(evidence.passed+evidence.items.filter(i=>i.error).length>=spec.required)return {outcome:'readings',trendEvidence:evidence};
    return {outcome:'blocked',exclusion:role.name+' · 趋势证据+ 达标 '+evidence.passed+' 项，需 '+spec.required+' 项',trendEvidence:evidence};
  }
  if(!spec.algorithms.length)return r;
  return {...r,trendEvidence:evidence,signal:{...r.signal,fish:{...r.signal.fish!,trendEvidence:evidence}}};
}
export function effectiveRoleSet(plans:readonly FishProgram[],mode:FishCombination):FishRoleSet|undefined{
  if(isFishRoleSet(mode))return mode;
  if(plans.some(p=>p.settings?.trendEvidence))return {roles:[{name:'嗅探 1 号',members:plans.map((_,i)=>i),mode,requiresEvidence:true}]};
}
export function combineFishResults(rows:MemberRows,plans:readonly FishProgram[],mode:FishCombination,limit?:(r:FishMemberResult)=>FishMemberResult):FishMemberResult {
  const set=effectiveRoleSet(plans,mode);
  return set?roleFishResults(rows,plans,set,limit):bareResult(rows,plans,mode as FishRoleMode);
}
/**
 * 嗅探角色：各角色按自己的合并方式判定（limit = 外层回看限界，逐角色套用），再跨角色合并。
 * 同一个币只出 1 条；并集取最早，交集取最晚。记录按并集的形状写（hitAlgorithms = 命中角色里实际命中的卡），
 * 下游按并集读取的地方（质检、导出、通知）不用改；另记 roles（各角色名称、合并方式、成员、命中时刻）与 firstRole 或 lastRole。
 */
const roleKey=(r:FishRoleSpec,plans: readonly FishKeyPlan[])=>{
  if(r.mode==='ordered')return 'ordered-v1:'+JSON.stringify([r.windowHours??null,r.members.map(i=>{
    const {algorithmKey,def}=plans[i];
    return def?.formula ? [algorithmKey,shortFishHash(definitionKey(def))] : algorithmKey;
  })]);
  const k=fishCombinationKey(r.members.map(i=>plans[i]),r.mode);return r.mode==='all'&&r.windowHours!=null?`within${r.windowHours}h:${k}`:k;};
export function roleFishResults(rows: readonly (FishMemberResult|undefined)[], plans: readonly FishProgram[], set: FishRoleSet, limit:(r:FishMemberResult)=>FishMemberResult=r=>r): FishMemberResult {
  const results=set.roles.map(role=>checkedCandidate(limit(roleCandidate(rows,plans,role)),rows,plans,role));
  const hitRoles=results.flatMap((r,k)=>r.outcome==='hit'&&r.signal?[k]:[]);
  const requireAll=set.roleJoin==='and';
  if(requireAll && hitRoles.length && hitRoles.length!==results.length){
    const miss=results.filter(r=>r.outcome!=='hit'||!r.signal);
    const failed=miss.find(r=>r.exclusion) ?? miss[0];
    return {outcome:failed.outcome==='hit'?'unknown':failed.outcome, ...(failed.exclusion?{exclusion:failed.exclusion}:{})};
  }
  if(!hitRoles.length){
    const exclusion=results.find(r=>r.exclusion)?.exclusion;
    if(exclusion && results.every(r=>!['unknown','readings','failed','gap','missing'].includes(r.outcome))) return {outcome:'blocked',exclusion};
    const order=['readings','failed','gap','missing','unknown','outside'];
    return {outcome:order.find(o=>results.some(r=>r.outcome===o))??results[0]?.outcome??'unknown'};
  }
  const start=(requireAll?Math.max:Math.min)(...hitRoles.map(k=>results[k].signal!.timeMs));
  const decisive=hitRoles.find(k=>results[k].signal!.timeMs===start)!,source=results[decisive].signal!,key=fishCombinationKey(plans,set);
  const hitCards=new Set<number>();
  for(const k of hitRoles){
    const role=set.roles[k],fish=results[k].signal!.fish;
    const hits=role.mode==='or'&&role.members.length>1
      ? (fish?.hitAlgorithms??[]).map(j=>role.members[j-1]) : role.members;
    // 跨角色取交集时，按最后一个角色补齐的收盘时间重验。并集只需一条已成立且未失效的路线。
    if(requireAll && role.members.some(i=>hasOriginAge(plans[i].settings?.originCrossing?.version))){
      const valid=hits.filter(i=>(role.mode!=='or'||(rows[i]?.signal?.timeMs??Infinity)<=start)
        && originPassesForRow(rows[i],plans[i],start));
      if(!valid.length || (role.mode!=='or' && valid.length!==hits.length))return {outcome:'below'};
      for(const i of valid)hitCards.add(i);
    }else for(const i of hits)hitCards.add(i);
  }
  return {outcome:'hit',signal:{...source,id:`fish-${identityOf(source)}-${start}-${encodeURIComponent(key)}`,timeMs:start,timeLabel:formatUTC8(start),
    fish:{...source.fish!,algorithmKey:key,combination:'or',sniffRoles:FISH_SNIFF_ROLES_VERSION,hitAlgorithms:[...hitCards].sort((a,b)=>a-b).map(i=>i+1),
      ...(requireAll
        ? {roleJoin:'and' as const,lastRole:set.roles[decisive].name,intersectionStart:start,unionStart:undefined}
        : {firstRole:set.roles[decisive].name,unionStart:start}),roles:set.roles.map((r,k)=>({name:r.name,combination:r.mode,members:r.members.map(i=>i+1),...((r.mode==='all'||r.mode==='ordered')&&r.windowHours!=null?{windowHours:r.windowHours}:{}),
        ...(results[k].trendEvidence?{trendEvidence:results[k].trendEvidence}:{}),
        ...(hitRoles.includes(k)?{startMs:results[k].signal!.timeMs}:{outcome:results[k].outcome})})),
      algorithms:memberFish(rows,plans)}}};
}
function originPassesForRow(row:FishMemberResult|undefined,plan:FishProgram,at:number){
  const rule=plan.settings?.originCrossing;
  if(!rule || !hasOriginAge(rule.version))return true;
  const snap=row?.signal?.fish??row?.snapshot;
  return snap?.originCrossing?.version===rule.version && at<snap.cutoffMs+plan.step
    && originPassesAt(rule,snap.originTrace,at);
}
function originsPassAt(rows:MemberRows,plans:readonly FishProgram[],at:number){
  return plans.every((plan,i)=>originPassesForRow(rows[i],plan,at));
}
/**
 * 同时满足（simultaneous-v1）：每张卡此刻都满足，组合条件成立的时刻 = 各卡连续满足起点里最晚的那个；该时刻落在回看内才算命中。
 * 【用户要求】2026-12-18「我需要的是三卡同时满足」：不要求各卡在同一根新上穿，哪张卡最后补齐都算。
 * 每张卡单独的结论：hit（起点在回看内）/ outside（起点早于回看，仍连续满足）/ unknown（整段可用历史都满足）都算「此刻满足」；
 * 其余（未满足、缺数据、失败）都不算。全部 unknown 时成立时刻不明，不入库（与单卡规则一致）。外层仍按回看限界组合后的起点。
 */
export function simultaneousFishResults(rows: readonly FishMemberResult[], plans: readonly FishProgram[], windowMs?: number, ordered=false): FishMemberResult {
  if(rows.length===1)return rows[0];
  const rejected=rows.find(r=>r.exclusion);
  if(rejected) return {outcome:'blocked',exclusion:rejected.exclusion};
  const holds=(r:FishMemberResult)=>r.outcome==='hit'&&!!r.signal||r.outcome==='outside'&&Number.isFinite(r.outsideStartMs)||r.outcome==='unknown';
  const miss=rows.find(r=>!holds(r));
  if(!rows.length||miss)return {outcome:miss?.outcome==='unknown'?'unknown':miss?.outcome??'unknown'};
  const startOf=(r:FishMemberResult)=>r.outcome==='hit'?r.signal!.timeMs:r.outcome==='outside'?r.outsideStartMs!:-Infinity;
  const start=Math.max(...rows.map(startOf));
  if(!Number.isFinite(start))return {outcome:'unknown'};
  // 补齐间隔（simultaneous-window-v1）：按补齐时刻排序，相邻两张相隔超过上限＝记录清零，之前补齐的卡要重新上穿才再算。
  // 起点不明的卡（整段可用历史都满足）补齐时刻早于任何上限，有上限时也算清零。
  if(ordered){
    // 每张卡只看截止时仍连续成立的这一段。跌回后旧起点自然失效，同根可补多步。
    const times=rows.map(startOf);
    if(!times.every(Number.isFinite))return {outcome:'unknown'};
    if(times.some((t,i)=>i>0&&(t<times[i-1]||(windowMs!=null&&t-times[i-1]>windowMs))))return {outcome:'below'};
  }else if(windowMs!=null){const t=rows.map(startOf).sort((a,b)=>a-b);if(t.some((v,i)=>i>0&&!(v-t[i-1]<=windowMs)))return {outcome:'below'};}
  if(!originsPassAt(rows,plans,start))return {outcome:'below'};
  const source=rows.find(r=>startOf(r)===start)!;
  if(!source.signal)return {outcome:'outside',outsideStartMs:start,...(source.snapshot?{snapshot:source.snapshot}:{})};
  const key=fishCombinationKey(plans,'all'),s=source.signal;
  return {outcome:'hit',signal:{...s,id:`fish-${identityOf(s)}-${start}-${encodeURIComponent(key)}`,timeMs:start,timeLabel:formatUTC8(start),
    fish:{...s.fish!,algorithmKey:key,combination:'all',intersectionStart:start,lastAlgorithms:rows.flatMap((r,i)=>startOf(r)===start?[i+1]:[]),
      algorithms:rows.map(r=>r.signal?.fish??{...r.snapshot!,outcome:r.outcome})}}};
}
/**
 * 交集 = 每个算法单独扫都捕到的币（全部是 hit），起点取各算法起点里最晚的那个。
 * 【用户要求】2026-10-22「交集算法之下能被捕捉到的标的，应该意味着在每个算法之下都能被捕捉到」：
 * 以前某个算法「起点不明」（从可用历史开头就一直满足）时，只要另一算法的起点更晚也算进交集——单扫那个算法却不出这条鱼。
 * 现在起点不明的算法不算命中（与单算法规则一致），交集严格是各算法命中的交集。
 */
export function intersectFishResults(rows: readonly FishMemberResult[], plans: readonly FishProgram[]): FishMemberResult {
  if(rows.length===1)return rows[0];
  const miss=rows.find(r=>r.outcome!=='hit'||!r.signal);
  const rejected=rows.find(r=>r.exclusion);
  if(rejected) return {outcome:'blocked',exclusion:rejected.exclusion};
  if(!rows.length||miss)return {outcome:rows.find(r=>r.outcome!=='hit'&&r.outcome!=='unknown')?.outcome??'unknown'};
  const hits=rows.map(r=>r.signal!),start=Math.max(...hits.map(s=>s.timeMs));
  if(!originsPassAt(rows,plans,start))return {outcome:'below'};
  const source=hits.find(s=>s.timeMs===start)!,key=fishCombinationKey(plans);
  return {outcome:'hit',signal:{...source,id:`fish-${identityOf(source)}-${start}-${encodeURIComponent(key)}`,timeMs:start,timeLabel:formatUTC8(start),fish:{...source.fish!,algorithmKey:key,intersectionStart:start,algorithms:rows.map(r=>r.signal!.fish!)}}};
}
/** Request once per venue/instrument/period, then give each program exactly its own trailing N. */
export function sharedFishAdapters(adapters: Map<FishExchange,FishDataAdapter>, plans: readonly FishProgram[], anchorMs:number, eligible?: (exchange:FishExchange,p:FishProgram)=>boolean, fiveMinuteMinimum = 0, reuseWindows = false): Partial<Record<FishExchange,FishDataAdapter>> {
  const evidence = plans.some(p => p.requiresMarketEvidence || p.compiled.usesDbl5 || p.compiled.usesSbs5m || p.compiled.usesPrs6h || p.compiled.usesAti6h);
  return Object.fromEntries([...adapters].map(([exchange,adapter])=>{
    const windows = new Map<string, ResearchBar[]>();
    const candles=new Map<string,Promise<ResearchBar[]>>(),takers=new Map<string,Promise<ResearchBar[]>>();let universe:ReturnType<FishDataAdapter['list']>|undefined;
    const sizes = new Map<string,number>();
    if (fiveMinuteMinimum) sizes.set('5m',fiveMinuteMinimum);
    for (const plan of plans) {
      const interval=intervalOf(plan.def);
      if (!eligible || eligible(exchange,plan)) sizes.set(interval,Math.max(sizes.get(interval)??0,plan.N));
    }
    const countFor=(interval:string,minimum:number)=>Math.max(minimum,sizes.get(interval)??0);
    return [exchange,{...strengthAccess(adapter),exchange,btc:()=>adapter.btc(),list:(signal:AbortSignal)=>universe??=adapter.list(signal),
      candles:(market,cut,signal,query)=>{
        const count=countFor(query.interval,query.count),key=`${market.instrument}|${query.interval}|${cut}`;
        if(!candles.has(key))candles.set(key,adapter.candles(market,cut,signal,{...query,count,allowPartial:true,...(evidence?{marketEvidence:true}:{})}));
        return candles.get(key)!.then(bars => {
          if (!reuseWindows) return bars.slice(-query.count);
          // Bounded, read-only, per venue and round. Injected evaluators get private copies.
          const id = key + '|' + query.count;
          const prior = windows.get(id);
          if (prior) return prior;
          const tail = bars.slice(-query.count);
          if (windows.size >= 32) windows.delete(windows.keys().next().value!);
          windows.set(id, tail);
          return tail;
        });
      },
      taker:async(market,bars,signal,query)=>{
        const count=countFor(query.interval,query.count),step=plans.find(p=>intervalOf(p.def)===query.interval)!.step,cut=Math.floor(anchorMs/step)*step,key=`${market.instrument}|${query.interval}|${cut}`;
        if(!takers.has(key))takers.set(key,(async()=>{const raw=await candles.get(key)!;return adapter.taker(market,raw,signal,{...query,count});})());
        return (await takers.get(key)!).slice(-query.count);
      }} satisfies FishDataAdapter];
  }));
}
