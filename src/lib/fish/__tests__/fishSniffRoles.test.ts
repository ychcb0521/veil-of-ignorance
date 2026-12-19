// 【用户要求】2026-12-18 嗅探角色（sniff-roles-v1）：角色内各自合并，角色之间同一个币只算 1 条，信号时间取最早满足的角色；
// 先后补齐的角色内，相邻两张卡补齐相隔超过设定小时数（缺省 6 小时）记录清零。
import {expect,it} from 'vitest';
import {combineFishResults,fishCombinationKey,fishNeedsAllMembers,type FishMemberResult,type FishRoleSet} from '../intersection';
import {limitFishLookback} from '../lookback';
import {classifyFishProgram,compileFishProgram,type FishProgram} from '../algorithm';
import {DIRECTIONAL_ADX_DEF} from '@/lib/deepDig/features';
const H=3_600_000,anchor=Date.UTC(2026,3,9,15,40),lookback=2/60,now=anchor-60_000;
const plans=['raw','avg','avg2','bss','bss2'].map(k=>({algorithmKey:'k|'+k,def:{id:k,name:k,short:k},settings:{direction:'>',threshold:1},step:300000} as unknown as FishProgram));
const hit=(start:number,k:number):FishMemberResult=>({outcome:'hit',signal:{exchange:'binance',id:'m'+k,symbol:'RAVEUSDT',timeMs:start,timeLabel:'',fallbackZone:'',
  fish:{featureId:plans[k].def.id,algorithmKey:plans[k].algorithmKey,average:k,threshold:1,cutoffMs:now,startIndex:5,cutoffIndex:5} as never}});
const below:FishMemberResult={outcome:'below',snapshot:{featureId:'x'} as never};
const set=(windowHours?:number):FishRoleSet=>({roles:[{name:'嗅探 1 号',mode:'all',members:[0,1,2],...(windowHours!=null?{windowHours}:{})},{name:'嗅探 2 号',mode:'or',members:[3,4]}]});
const run=(rows:FishMemberResult[],mode=set(6))=>{const lim=(r:FishMemberResult)=>limitFishLookback(r,anchor,lookback);
  return lim(combineFishResults(rows.map(lim),plans,mode,lim));};

it('角色交集要求每个角色成立，按最晚角色定时，保留内部并集，组合键独立',()=>{
 const mode:FishRoleSet={...set(6),roleJoin:'and'};
 const one=[hit(now-3*H,0),hit(now-H,1),hit(now,2)];
 expect(run([...one,below,below],mode).signal).toBeUndefined();
 expect(run([...one,hit(now-60_000,3),below],mode).signal).toMatchObject({timeMs:now,fish:{roleJoin:'and',intersectionStart:now,lastRole:'嗅探 1 号',hitAlgorithms:[1,2,3,4]}});
 expect(run([...one,hit(now-H,3),below],mode).signal).toBeUndefined();
 expect(combineFishResults([...one,undefined,undefined],plans,mode).signal).toBeUndefined();
 expect(fishCombinationKey(plans,mode)).not.toBe(fishCombinationKey(plans,set(6)));
});
it('两个角色抓到同一个币只出 1 条，时间取最早满足的角色；记录按并集形状并标明角色',()=>{
  // 角色 1：三卡先后补齐，最后一张在 now 补齐；角色 2：bss 在 now-1 分钟新上穿
  const r=run([hit(now-3*H,0),hit(now-H,1),hit(now,2),hit(now-60_000,3),below]);
  expect(r.outcome).toBe('hit');
  expect(r.signal!.timeMs).toBe(now-60_000);
  const f=r.signal!.fish!;
  expect(f.firstRole).toBe('嗅探 2 号');
  expect(f.combination).toBe('or');
  expect(f.roles!.map(x=>x.startMs)).toEqual([now,now-60_000]);
  expect(f.hitAlgorithms).toEqual([1,2,3,4]);
  expect(f.algorithms).toHaveLength(5);
  expect(f.algorithmKey).toBe(fishCombinationKey(plans,set(6)));
});
it('只有一个角色成立时就用它的时刻；都不成立不出鱼',()=>{
  expect(run([hit(now-3*H,0),hit(now-H,1),hit(now,2),below,below]).signal!.fish!.firstRole).toBe('嗅探 1 号');
  expect(run([below,hit(now,1),hit(now,2),below,below]).outcome).toBe('below');
  expect(run([hit(now-3*H,0),hit(now-H,1),hit(now,2),below,hit(now,4)]).signal!.fish!.hitAlgorithms).toEqual([1,2,3,5]);
});
it('先后补齐的补齐间隔：相邻两张相隔 6 小时整仍算，超过 6 小时清零；不设上限时照 simultaneous-v1',()=>{
  expect(run([hit(now-12*H,0),hit(now-6*H,1),hit(now,2),below,below]).outcome).toBe('hit');
  expect(run([hit(now-12*H-60_000,0),hit(now-6*H,1),hit(now,2),below,below]).outcome).toBe('below');
  expect(run([hit(now-12*H-60_000,0),hit(now-6*H,1),hit(now,2),below,below],set()).outcome).toBe('hit');
  // 可设置：改成 13 小时后同一组成立
  expect(run([hit(now-13*H,0),hit(now,1),hit(now,2),below,below],set(13)).outcome).toBe('hit');
  expect(run([hit(now-13*H,0),hit(now,1),hit(now,2),below,below],set(6)).outcome).toBe('below');
  // 起点不明（整段历史都满足）的卡：有上限时视为早已清零
  expect(run([{outcome:'unknown'},hit(now-H,1),hit(now,2),below,below]).outcome).toBe('below');
  expect(fishCombinationKey(plans,set(6))).not.toBe(fishCombinationKey(plans,set(12)));
});
it('角色之间按并集：缺结论的卡按没命中，不要求每张卡都有结论',()=>{
  expect(fishNeedsAllMembers(set(6))).toBe(false);
  const rows=[hit(now-3*H,0),hit(now-H,1),hit(now,2)] as (FishMemberResult|undefined)[];
  expect(combineFishResults([...rows,{...below},{...below}],plans,set(6)).outcome).toBe('hit');
});
it('剃掉的角色不出鱼，另一角色仍可出；全部剃掉记为拦截',()=>{
  const blocked:FishMemberResult={outcome:'blocked',exclusion:'方案 0',snapshot:{featureId:'x'} as never};
  expect(run([hit(now-3*H,0),blocked,hit(now,2),hit(now,3),below]).signal!.fish!.firstRole).toBe('嗅探 2 号');
  expect(run([hit(now-3*H,0),blocked,hit(now,2),blocked,blocked])).toMatchObject({outcome:'blocked',exclusion:'方案 0'});
});

import {withSniffRoles,normalizeSniffRoles,sniffRoleCombination} from '../sniffRoles';
import {boundRazor,makeRazors} from '../captureRazors';
it('1196 旧设置不添加六小时限制',()=>{
 const {cards,roles}=withSniffRoles([{enabled:true},{enabled:true}] as any,undefined,'all');
 expect(sniffRoleCombination(cards,roles)).toBe('all');
});
it('同指标不同角色剃刀互不覆盖，角色移动和恢复按目标角色绑定',()=>{
 const book=makeRazors(['a','b'].map(id=>({id,name:id,rules:[]})),{});
 const roles=normalizeSniffRoles(['a','b',''].map((razorId,i)=>({id:String(i),name:String(i),combination:'or',razorId})))!;
 expect(roles.map(r=>boundRazor(book,'adx-v1','ADX',r.razorId)?.id)).toEqual(['a','b',undefined]);
 expect(()=>boundRazor(book,'adx-v1','ADX','missing')).toThrow();
});

const ordered:FishRoleSet={roles:[{name:'带方向的 ADX',mode:'ordered',members:[2,1,0],windowHours:6}]};
it('指定顺序 avg2 → avg → 原值，用连续满足起点，允许部分或全部同根，最后一步须在回看内',()=>{
 for(const [a,b,c] of [[-12,-6,0],[-1,0,0],[-1,-1,0],[0,0,0]]){
  const result=run([hit(now+c*H,0),hit(now+b*H,1),hit(now+a*H,2)],ordered);
  expect(result.signal?.timeMs).toBe(now);
  expect(result.signal?.fish?.roles?.[0]).toMatchObject({combination:'ordered',members:[3,2,1],windowHours:6,startMs:now});
 }
 expect(run([hit(now-H,0),hit(now-2*H,1),hit(now-3*H,2)],ordered).signal).toBeUndefined();
});
it('先到不得补记，跌回后旧资格失效，超过间隔或起点未知均不放行',()=>{
 const raw=hit(now,0),avg=hit(now-H,1),avg2=hit(now-2*H,2);
 for(const rows of [[raw,avg,below],[raw,avg,hit(now,2)],[hit(now-H,0),hit(now,1),avg2],
   [raw,avg,hit(now-7*H-1,2)],[raw,avg,{outcome:'unknown'}],[raw,below,avg2]]){
  expect(run(rows,ordered).signal).toBeUndefined();
 }
 expect(run([raw,hit(now,1),hit(now,2)],ordered).signal).toBeDefined();
 expect(run([raw,avg,hit(now,2)],set(6)).signal).toBeDefined();
});
it('顺序和间隔参与组合键，倒序落选不妨碍另一个角色单独命中',()=>{
 const key=fishCombinationKey(plans,ordered), role=ordered.roles[0];
 for(const patch of [{members:[0,1,2]},{windowHours:8},{mode:'all' as const}])
  expect(fishCombinationKey(plans,{roles:[{...role,...patch}]})).not.toBe(key);
 const result=run([hit(now,0),hit(now-H,1),hit(now,2),hit(now,3)],{roles:[role,{name:'B',mode:'or',members:[3]}]});
 expect(result.signal?.fish?.firstRole).toBe('B');
 expect(result.signal?.fish?.hitAlgorithms).toEqual([4]);
});

it('逐根判定时，①失效后②先上穿，①再次触发不得复用②，须等②重新触发',()=>{
 const programs=['avg_DIRECTIONAL_ADX_2','avg_DIRECTIONAL_ADX','DIRECTIONAL_ADX'].map(statistic=>({
  ...compileFishProgram(DIRECTIONAL_ADX_DEF,{statistic,direction:'>',threshold:25,constraints:[]}),warm:1}));
 const mode:FishRoleSet={roles:[{name:'方向',mode:'ordered',members:[0,1,2],windowHours:6}]};
 const paths=['0101111','0011101','0000101'];
 const bars=Array.from(paths[0],(_,i)=>({openTime:now+(i-7)*300000,open:1,high:2,low:1,close:2,volume:1,quoteVolume:2,takerBuyQuoteVolume:1,takerBuyVolume:1}));
 const results=bars.map((bar,i)=>{
   const cutoff=bar.openTime+300000;
   const members=programs.map((p,j)=>{
    const condition=Float64Array.from([...paths[j].slice(0,i+1)].map(Number)),average=condition.map(n=>n?26:24);
    return classifyFishProgram('ORDIUSDT',bars.slice(0,i+1),{value:average,average,main:condition,condition,constraints:[]},cutoff,p);
   });
   return combineFishResults(members,programs,mode).signal?.timeMs;
 });
 expect(results.filter(Boolean)).toEqual([now]);
});
