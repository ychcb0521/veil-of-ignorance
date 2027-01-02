import { expect, it, vi } from 'vitest';
import { FishScanner } from '../fishScanner';
import { FishRequestPool } from '../fish/shared';

it.each(['trackScreenedCda', 'trackInstantMonitor', 'openInstantPosition', 'markInstantPosition', 'buildInstantCampaign', 'readInstantCampaignCandles'] as const)(
  '%s overtakes queued capture work and releases priority on failure', async method => {
    const scanner = new FishScanner();
    const pool = (scanner as unknown as { pool: FishRequestPool }).pool;
    const background = new AbortController().signal, live = new AbortController().signal;
    const events: string[] = [], finishes: (() => void)[] = [];
    const slow = () => pool.run(() => new Promise<void>(resolve => finishes.push(resolve)), background);
    const first = slow(), second = slow();
    const queued = pool.run(async () => { events.push('capture'); }, background);
    await Promise.resolve();
    let taskSignal: AbortSignal;
    vi.spyOn(scanner as any, 'qualityMarket').mockImplementation(async (_symbols: string[], signal: AbortSignal) => pool.run(async () => {
      taskSignal = signal;
      expect(pool.isPrioritized(signal)).toBe(true);
      events.push('instant');
      throw Error('test market failure');
    }, signal));
    const input: any = { source: { symbol: 'AAAUSDT' }, buyAt: 60000, sell: { at: 180000, value: -11 } };
    const sample: any = { source: input.source };
    const work = method === 'trackScreenedCda' ? scanner.trackScreenedCda([], {} as any, 180000, live, vi.fn())
      : method === 'trackInstantMonitor' ? scanner.trackInstantMonitor(sample, {} as any, 60000, 180000, live)
      : method === 'readInstantCampaignCandles' ? scanner.readInstantCampaignCandles(input.source, '1m', 60000, 180000, live)
      : scanner[method](input, live);
    await expect(work).rejects.toThrow('test market failure');
    expect(events).toEqual(['instant']);
    expect(pool.isPrioritized(taskSignal!)).toBe(false);
    finishes.shift()!(); await first; await queued;
    expect(events).toEqual(['instant', 'capture']);
    finishes.shift()!(); await second;
  });

it('keeps concurrent holdings prioritized independently and relays caller cancellation', async () => {
  const scanner = new FishScanner(), parent = new AbortController();
  const pool = (scanner as unknown as { pool: FishRequestPool }).pool;
  const tasks: { signal: AbortSignal; fail: (error: Error) => void }[] = [];
  vi.spyOn(scanner as any, 'qualityMarket').mockImplementation(async (_symbols: string[], signal: AbortSignal) =>
    new Promise((_resolve, reject) => {
      tasks.push({ signal, fail: reject });
      signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
    }));
  const input = { source: { id:'priority-test',symbol: 'AAAUSDT',timeMs:60000 }, buyAt: 60000 };
  const first = scanner.markInstantPosition(input, parent.signal);
  const second = scanner.markInstantPosition(input, parent.signal);
  expect(tasks[0].signal).not.toBe(tasks[1].signal);
  tasks[0].fail(Error('first finished'));
  await expect(first).rejects.toThrow('first finished');
  expect(pool.isPrioritized(tasks[0].signal)).toBe(false);
  expect(pool.isPrioritized(tasks[1].signal)).toBe(true);
  const cancelled = expect(second).rejects.toMatchObject({ name: 'AbortError' });
  parent.abort(); await cancelled;
  expect(pool.isPrioritized(tasks[1].signal)).toBe(false);
});

it('defers the audit during live work and cancels an idle audit as soon as a live task arrives', async () => {
  const pool = new FishRequestPool(true), signal = new AbortController().signal;
  const release = pool.prioritize(signal), work = vi.fn();
  await expect(pool.whenLiveIdle(signal, work)).rejects.toMatchObject({name:'AbortError'});
  expect(work).not.toHaveBeenCalled();
  release();
  const read = pool.whenLiveIdle(signal, idle => new Promise<void>((_,reject) => {
    expect(pool.isPrioritized(idle)).toBe(false);
    idle.addEventListener('abort',()=>reject(new DOMException('取消','AbortError')));
  }));
  const done = pool.prioritize(signal);
  await expect(read).rejects.toMatchObject({name:'AbortError'});
  done();
  await expect(pool.whenLiveIdle(signal, async () => 'ok')).resolves.toBe('ok');
});

it('retains outer cancellation identity even when the transport strips it', async () => {
  const pool = new FishRequestPool(true), outer = new AbortController();
  const reason = new DOMException('模拟入场证据核验超时（30 秒）', 'TimeoutError');
  const task = pool.whenLiveIdle(outer.signal, signal => new Promise<void>((_resolve,reject) => {
    signal.addEventListener('abort',() => reject(new DOMException('signal is aborted without reason','AbortError')),{once:true});
  }));
  outer.abort(reason);
  await expect(task).rejects.toBe(reason);
});
it('STAR 首仓确认期间已有持仓读取仍可核对首笔成交，后续持仓请求不取消核验', async () => {
  const scanner = new FishScanner();
  const pool = (scanner as unknown as {pool:FishRequestPool}).pool;
  const after = Date.now()-500;
  const done = pool.prioritize(new AbortController().signal);
  const releases = [done];
  vi.stubGlobal('fetch', async (_:unknown, options:RequestInit) => {
    releases.push(pool.prioritize(new AbortController().signal));
    expect(options.signal?.aborted).toBe(false);
    return new Response(JSON.stringify([{T:after,p:'1',q:'5',a:222}]));
  });
  try {
    await expect(scanner.paperAdmissionTrade({symbol:'STARUSDT'} as any,after,new AbortController().signal))
      .resolves.toMatchObject({tradeId:'222',at:after});
  } finally { releases.forEach(f=>f()); vi.unstubAllGlobals(); }
});
it('复核不占实盘保留位，另一笔复核排队可取消，普通捕捞仍需等待', async () => {
  const pool = new FishRequestPool(true);
  const live = new AbortController().signal;
  const release = pool.prioritize(live);
  const order:string[] = [];
  let finish!:()=>void;
  const first = pool.paperEvidence(new AbortController().signal, sg=>pool.run(async()=>{
    expect(pool.reservedWeight(sg)).toBe(5);
    order.push('paper');
    await new Promise<void>(resolve=>{finish=resolve;});
  },sg));
  const next = new AbortController();
  const pending = pool.paperEvidence(next.signal, sg=>pool.run(async()=>order.push('second'),sg));
  const capture = pool.run(async()=>order.push('capture'),new AbortController().signal);
  await pool.run(async()=>order.push('live'),live);
  expect(order).toEqual(['paper','live']);
  const timeout = new DOMException('超时','TimeoutError');
  next.abort(timeout);
  await expect(pending).rejects.toBe(timeout);
  finish(); await first; release(); await capture;
  expect(order).toEqual(['paper','live','capture']);
});

it('runs two independent evidence reads but leaves the third slot to live work',async()=>{
  const pool=new FishRequestPool(true), parent=new AbortController();
  const order:number[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(done=>{release=done});
  const pending=pool.paperEvidence(parent.signal,sg=>Promise.all([1,2,3].map(n=>
    pool.run(async()=>{order.push(n);await gate},sg))));
  await Promise.resolve();
  const live=new AbortController().signal,done=pool.prioritize(live);
  try {
    await pool.run(async()=>order.push(0),live);
    expect(order).toEqual([1,2,0]);
  } finally {release();done();await pending}
  expect(order).toEqual([1,2,0,3]);
});

it.each([false,true])('gives the live book precedence over a paper exit (live=%s)',async live=>{
  const scanner=new FishScanner(), signal=new AbortController().signal;
  const pool=(scanner as unknown as {pool:FishRequestPool}).pool;
  const priority:boolean[]=[];
  vi.spyOn(scanner as any,'qualityMarket').mockImplementation(async (_,task:AbortSignal)=>{
    priority.push(pool.isPrioritized(task));
    throw Error('test market failure');
  });
  const sample={source:{symbol:'AAAUSDT'},paperRecovery:{version:'paper-recovery-v3'},...(live?{binanceEntry:{}}:{})};
  await expect(scanner.trackInstantMonitor(sample as never,{} as never,60000,180000,signal)).rejects.toThrow('test market failure');
  expect(priority).toEqual([live]);
});
