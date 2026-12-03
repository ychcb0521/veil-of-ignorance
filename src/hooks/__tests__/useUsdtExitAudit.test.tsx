import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useUsdtExitAudit } from '../useUsdtExitAudit';
import { EXIT_AUDIT_PERIOD } from '@/lib/fish/usdtExitAudit';
import { USDT_EXECUTION_SAFETY } from '@/lib/fish/usdtLiveEntry';

vi.mock('../useFish', () => ({
  readPageInstantMonitor:vi.fn(),
  whenPageTradingIdle:(signal:AbortSignal, run:(s:AbortSignal)=>unknown)=>run(signal),
}));
it('从新版执行器显示巡检状态，网页不会另起定时检查',async()=>{
  vi.useFakeTimers();
  const follow={owner:'native-owner',paired:true,connected:true,handoff:{authorized:true,stage:'active'},
    executionSafety:USDT_EXECUTION_SAFETY,statuses:[],readAuditPositions:vi.fn(),readManualMonitor:vi.fn(),advanceManualMonitor:vi.fn(),
    nativeExitAudit:{due:Date.now()+EXIT_AUDIT_PERIOD,last:Date.now(),result:'当前无策略托管仓位',running:false}};
  const hook=renderHook(()=>useUsdtExitAudit(follow,false,true));
  await act(async()=>{await vi.advanceTimersByTimeAsync(EXIT_AUDIT_PERIOD*2);});
  expect(hook.result.current).toContain('执行器巡检');
  expect(follow.readAuditPositions).not.toHaveBeenCalled();
  hook.unmount();
});

afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

it('retains a due check across a disconnect, waits for idle, and schedules one new interval after completion', async () => {
  vi.useFakeTimers();
  const owner='audit-test';
  localStorage.setItem('veil.usdt.exit-audit.v1:'+owner, JSON.stringify({due:Date.now()+30*60_000,last:Date.now(),result:'上一轮'}));
  const follow={owner, paired:true, connected:true, handoff:{stage:'active',authorized:true}, executionSafety:USDT_EXECUTION_SAFETY, statuses:[],
    readAuditPositions:vi.fn(async()=>({observedAt:Date.now(),positions:[]})),
    readManualMonitor:vi.fn(async()=>({observedAt:Date.now(),positions:[]})),advanceManualMonitor:vi.fn()};
  const props={connected:true,busy:false,enabled:true};
  const hook=renderHook(({connected,busy,enabled})=>useUsdtExitAudit({...follow,connected},busy,enabled),{initialProps:props});
  const advance=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
  await advance(EXIT_AUDIT_PERIOD-5000);
  expect(follow.readAuditPositions).not.toHaveBeenCalled();
  hook.rerender({...props,connected:false});
  await advance(10000);
  expect(follow.readAuditPositions).not.toHaveBeenCalled();
  hook.rerender({...props,busy:true});
  await advance(5000);
  expect(follow.readAuditPositions).not.toHaveBeenCalled();
  hook.rerender({...props,enabled:false});
  await advance(5000);
  expect(follow.readAuditPositions).not.toHaveBeenCalled();
  hook.rerender(props);
  await advance(5000);
  expect(follow.readAuditPositions).toHaveBeenCalledTimes(1);
  expect(hook.result.current).toContain('无策略托管仓位');
  hook.unmount();
  const next=renderHook(()=>useUsdtExitAudit(follow,false,true));
  await advance(EXIT_AUDIT_PERIOD);
  expect(follow.readAuditPositions).toHaveBeenCalledTimes(2);
  expect(follow.advanceManualMonitor).not.toHaveBeenCalled();
  next.unmount();
});
