import {beforeEach, expect, it, vi} from 'vitest';
import {reserveInstantAdmission} from '../instantAdmission';
import {FishIdlePreempted} from '../shared';
import {paperAdmissionDeadline} from '../paperRecoveryPolicy';

const ledger = vi.hoisted(() => ({
  prior: undefined as unknown, writes: [] as unknown[], calls: [] as string[],
  reserve: async (): Promise<string> => 'held', beforeWrite: () => {},
}));
vi.mock('../instantCampaignStore', () => ({
  readOpenInstantPositions: async () => [], readPendingInstantCampaignJobs: async () => [],
  readInstantCampaignJob: async () => ledger.prior,
  saveInstantPosition: async (_owner:string, input:unknown, _opened:unknown, guard?:()=>void) => {
    ledger.beforeWrite();
    guard?.();
    ledger.writes.push(input);
    return ledger.prior = {input};
  },
}));
vi.mock('../instantCampaign', () => ({instantPositionInput:(r:{input:unknown})=>r.input}));
vi.mock('../instantMonitorExecution', () => ({instantMonitorSize:()=>1}));
vi.mock('../instantSeatCloud', () => ({notifyFull:vi.fn(), seatRequest:vi.fn(async (
  _owner:string,_id:string,_symbol:string,_at:number,action:string,
) => {
  ledger.calls.push(action);
  return action === 'release' ? 'released' : ledger.reserve();
})}));

const capture = 1796977528390, confirmed = 1796977538304, quote = 1796977540179;
const input = {id:'paper-mmt',recordId:'capture-mmt',buyAt:quote,
  source:{symbol:'MMTUSDT',instantCapture:{at:capture,page:'offline'},seatBooks:['paper']},
  paperAdmission:{state:'eligible',trade:{at:quote,symbol:'MMTUSDT',price:.1174,tradeId:'56373461'}}};
const run = (check:()=>void, wait?:()=>Promise<void>) => reserveInstantAdmission('offline',
  {sample:{source:input.source},input} as never,{} as never,check,wait);
const expiry = () => new DOMException('模拟首仓续核已逾期','TimeoutError');

beforeEach(() => {
  ledger.prior = undefined; ledger.writes = []; ledger.calls = [];
  ledger.reserve = async () => 'held'; ledger.beforeWrite = () => {};
});

it.each([
  ['核验 30 秒内',confirmed+30_000,-1,true],
  ['核验 30 秒后',confirmed+30_000,1,false],
  ['首捕满 180 秒',paperAdmissionDeadline(capture,capture+170_000),-1,true],
  ['首捕超过 180 秒',paperAdmissionDeadline(capture,capture+170_000),0,false],
] as const)('%s收到模拟占位回执',async (_label,deadline,offset,allowed) => {
  let now=deadline-1100;
  ledger.reserve = async () => { now=deadline+offset; return 'held'; };
  const result=run(()=>{ if(now>=deadline) throw expiry(); });
  if (allowed) { await expect(result).resolves.toBe(true); expect(ledger.writes).toEqual([input]); }
  else { await expect(result).rejects.toMatchObject({name:'TimeoutError'}); expect(ledger.writes).toEqual([]); }
  expect(ledger.calls).toEqual(allowed ? ['reserve'] : ['reserve','release']);
});

it('等回执时暂停，只释放尚未创建任务的占位',async () => {
  let paused = false;
  ledger.reserve=async()=>{ paused=true; return 'held'; };
  await expect(run(()=>{ if(paused) throw new DOMException('已暂停','AbortError'); })).rejects.toMatchObject({name:'AbortError'});
  expect(ledger.writes).toEqual([]);
  expect(ledger.calls).toEqual(['reserve','release']);
});

it('回执晚到也沿用同一已持久任务，不释放或再创建',async () => {
  let expired = false;
  ledger.reserve=async()=>{ expired=true; ledger.prior={input}; return 'held'; };
  await expect(run(()=>{ if (expired) throw expiry(); })).resolves.toBe(true);
  expect(ledger.writes).toEqual([]);
  expect(ledger.calls).toEqual(['reserve']);
});

it('占位后即时交易抢占，等系统空闲后才幂等写入',async () => {
  let busy = false;
  ledger.reserve=async()=>{ busy=true; return 'held'; };
  const check=()=>{ if(busy) throw new FishIdlePreempted('waiting'); };
  const wait=async()=>{ expect(ledger.writes).toEqual([]); busy=false; };
  await expect(run(check,wait)).resolves.toBe(true);
  await expect(run(check,wait)).resolves.toBe(true);
  expect(ledger.writes).toEqual([input]);
  expect(ledger.calls).toEqual(['reserve','reserve']);
});

it('在持久事务取到旧值后才逾期，不写入并释放',async () => {
  let expired = false;
  ledger.beforeWrite=()=>{ expired=true; };
  await expect(run(()=>{ if(expired) throw expiry(); })).rejects.toMatchObject({name:'TimeoutError'});
  expect(ledger.writes).toEqual([]);
  expect(ledger.calls).toEqual(['reserve','release']);
});

it('RIVER 的确认晚于 120 秒，空闲后仍可在 3 分钟和 30 秒的双重时限内续核',async () => {
  const capturedAt=1796993727636, startedAt=1796993856766, preemptedAt=1796993857953;
  const deadline=paperAdmissionDeadline(capturedAt,startedAt);
  expect(preemptedAt-capturedAt).toBeGreaterThan(120_000);
  expect(deadline).toBe(startedAt+30_000);
  let now=preemptedAt, busy=true;
  const guard=()=>{if(now>=deadline)throw expiry();if(busy)throw new FishIdlePreempted('reading');};
  const wait=async()=>{busy=false;now=preemptedAt+1500;};
  await expect(run(guard,wait)).rejects.toBeInstanceOf(FishIdlePreempted);
  busy=false;
  await expect(run(guard,wait)).resolves.toBe(true);
  expect(ledger.writes).toHaveLength(1);
});