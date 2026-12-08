// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createSimulatedExitAudit } from '../../../../scripts/simulated-exit-audit';
import { auditSimulatedPosition, migrateSimulatedAuditDue, SIMULATED_AUDIT_PERIOD, type SimulatedWatch } from '../simulatedExitAudit';
import { EXIT_AUDIT_PERIOD } from '../usdtExitAudit';
import type { QualityResult } from '../quality';

const start=600000, minute=60000, through=start+5*minute;
const base:QualityResult={key:'fixture',sampleId:'sample',groupId:'plan',status:'open',evaluatedAt:start,entryTime:start,endTime:start,
  entryPrice:10,endPrice:10,initialNotional:100,remainingQuantity:10,remainingCost:100};
const watch={id:'paper-1',buyAt:start,sample:{id:'sample',source:{symbol:'TESTUSDT',exchange:'binance'}},
  monitor:{plan:{id:'plan'}},base} as SimulatedWatch;
const quote=()=>Promise.resolve({kind:'mark' as const,price:8,at:through});
const fresh=()=>new AbortController().signal;

it('将模拟巡检从三十分钟缩短至十分钟，同时保留已到期的轮次',()=>{
  expect(EXIT_AUDIT_PERIOD).toBe(10*minute);
  expect(SIMULATED_AUDIT_PERIOD).toBe(10*minute);
  expect(migrateSimulatedAuditDue(start+30*minute,start+minute)).toBe(start+10*minute);
  expect(migrateSimulatedAuditDue(start+30*minute,start+15*minute)).toBe(start+15*minute);
  expect(migrateSimulatedAuditDue(start,start+minute)).toBe(start);
});

it('按发现时价格平掉模拟余仓并保留触发时刻',async()=>{
  const evaluate=vi.fn(async()=>({...base,status:'closed' as const,endTime:start+minute,endPrice:12}));
  const result=await auditSimulatedPosition(watch,through,fresh(),evaluate,quote,()=>through);
  expect(evaluate).toHaveBeenCalledWith({...watch.sample,exitAudit:true,mirrorLiveAt:through},watch.monitor,start,through,expect.anything(),base,through,undefined);
  expect(result).toMatchObject({status:'closed',endTime:through,endPrice:8,pnl:-20,remainingQuantity:0,simulatedExitAudit:{triggerAt:start+minute}});
  const mirror={fraction:.5,at:start,price:12,gainPct:20,atOpen:false};
  const partial={...base,mirrorFill:mirror,remainingQuantity:5,remainingCost:50};
  const closed=await auditSimulatedPosition({...watch,base:partial},through,fresh(),
    async()=>({...partial,status:'closed',endTime:start+minute}),quote,()=>through);
  expect(closed.pnl).toBe(0);
});

it('未成交的加仓、缺行情和过期报价不能构成模拟成交',async()=>{
  const withAddition={...base,status:'closed',additionFills:[{at:start+minute}],endTime:through} as QualityResult;
  await expect(auditSimulatedPosition(watch,through,fresh(),async()=>withAddition,quote)).rejects.toThrow('成交记录');
  await expect(auditSimulatedPosition(watch,through,fresh(),async()=>({...base,status:'waiting'}),quote)).rejects.toThrow('行情');
  await expect(auditSimulatedPosition(watch,through,fresh(),async()=>({...base,status:'closed',endTime:through}),quote,()=>through+60000)).rejects.toThrow('报价');
  const passed=await auditSimulatedPosition(watch,through,fresh(),async()=>({...base,endTime:through}),quote);
  expect(passed).toMatchObject({status:'open',simulatedSkippedThrough:through});
});

it('执行器关页后按到期时间运行，冻结和交易忙时让路，重启后复用同一笔回执',async()=>{
  let now=through,authorized=true,idle=false;
  const disk=new Map<string,unknown>();
  const store={local:<T>(k:string)=>structuredClone(disk.get(k)) as T,setLocal:(k:string,v:unknown)=>{disk.set(k,structuredClone(v));}};
  const result={...base,status:'closed' as const,endTime:through,simulatedExitAudit:{triggerAt:start+minute,observedAt:through,quoteAt:through}};
  const run=vi.fn(async()=>result);
  const create=()=>createSimulatedExitAudit(store,()=>authorized,()=>idle,run,()=>now);
  const audit=create();
  audit.sync(watch.id,watch); now+=SIMULATED_AUDIT_PERIOD-1; idle=true; await audit.poll();
  expect(run).not.toHaveBeenCalled();
  now++; idle=false; await audit.poll(); idle=true; authorized=false; await audit.poll(); expect(run).not.toHaveBeenCalled();
  authorized=true; await audit.poll(); expect(run).toHaveBeenCalledOnce();
  const restored=create(); expect(restored.sync(watch.id,watch)).toEqual({result});
  now+=SIMULATED_AUDIT_PERIOD; await restored.poll(); expect(run).toHaveBeenCalledOnce();
  restored.sync(watch.id,null); expect(restored.sync(watch.id,watch)).toEqual({});
  expect(restored.describe().watching).toBe(0);
});

it('巡检期间切换仓位进度会丢弃旧计算',async()=>{
  let now=through, finish!:(r:QualityResult)=>void;
  const disk=new Map<string,unknown>();
  const store={local:<T>(k:string)=>disk.get(k) as T,setLocal:(k:string,v:unknown)=>{disk.set(k,v);}};
  const audit=createSimulatedExitAudit(store,()=>true,()=>true,()=>new Promise(r=>{finish=r}),()=>now);
  audit.sync(watch.id,watch); now+=SIMULATED_AUDIT_PERIOD;
  const polling=audit.poll(), updated={...watch,base:{...base,endTime:start+minute}};
  audit.sync(watch.id,updated); finish({...base,status:'closed'}); await polling;
  expect(audit.sync(watch.id,updated)).toEqual({result:undefined});
});

it('巡检确认模拟仓平仓后通知执行端让跟单实盘退出（paper-exit-follow-v1）',async()=>{
  let now=through;
  const disk=new Map<string,unknown>();
  const store={local:<T>(k:string)=>disk.get(k) as T,setLocal:(k:string,v:unknown)=>{disk.set(k,v);}};
  const exits:[string,number,string][]=[];
  const audit=createSimulatedExitAudit(store,()=>true,()=>true,async()=>({...base,status:'closed' as const,endTime:through,reason:'巡检确认漏退 · 1分钟内跌幅'}),()=>now,
    (id,at,reason)=>{exits.push([id,at,reason]);});
  audit.sync(watch.id,watch); now+=SIMULATED_AUDIT_PERIOD; await audit.poll();
  expect(exits).toEqual([[watch.id,through,'巡检确认漏退 · 1分钟内跌幅']]);
});
