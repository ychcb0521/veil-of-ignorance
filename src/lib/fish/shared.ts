import type { ResearchBar } from '@/lib/deepRsa/window';
export const FISH_STEP = 300_000;
export const FISH_MAX_ALGORITHMS = 50;
/** Covers the restored 24h DSP·a EMA's full 32-half-life warm-up; adapters paginate requests. */
export const FISH_MAX_HISTORY_BARS = 12_000;
export const FISH_BARS = 2000;
export const FISH_FIRST_USABLE = 1454;
export const FISH_THRESHOLD = 0.3;
export class FishError extends Error { constructor(message: string, readonly kind: 'gap' | 'readings' | 'failed' | 'banned' | 'history' | 'skipped', readonly detail?: { path?: string; status?: number }) { super(message); } }
const check = (signal: AbortSignal) => { if (signal.aborted) throw new DOMException('已取消', 'AbortError'); };
export const FISH_REQUEST_TIMEOUT_MS = 30_000;
/** 批量捕捞单币总超时上限：避免偶发单币网络挂起拖垮整轮 500+ 币种扫描。 */
export const FISH_SCAN_SYMBOL_TIMEOUT_MS = 12_000;
/** 单次行情请求超时（与其它失败区分开：只有超时才自动重试）。 */
export class FishTimeoutError extends FishError {}
/**
 * 【用户要求】2026-11-04「按照模版选的算法，运行不出来」：经代理访问币安时，偶尔有一次请求卡住几十秒（实测 6 次里 1 次 54 秒、1 次 60 秒未回），
 * 一笔要取十几段 K 线，只要一段卡住整笔就报超时。卡住的请求换一个新请求通常立刻返回，所以超时后自动再试，最多再试这么多次。
 */
export const FISH_TIMEOUT_RETRIES = 2;
/** Bound both fetch and response-body reads, and release the shared slot even if a request ignores abort. */
export function withFishRequestDeadline<T>(task: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, timeoutMs = FISH_REQUEST_TIMEOUT_MS, pausedMs?: () => number): Promise<T> {
  check(signal);
  return new Promise((resolve, reject) => {
    const controller = new AbortController(); let settled = false;
    const finish = (success: boolean, value: unknown) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', cancel);
      if (success) resolve(value as T); else reject(value);
    };
    const cancel = () => { finish(false, new DOMException('已取消', 'AbortError')); controller.abort(); };
    const started = Date.now(), initialPause = pausedMs?.() ?? 0;
    const expire = () => {
      if (settled) return;
      // A venue cooldown consumes no active request time, including shared reads.
      if (pausedMs) {
        const remaining = timeoutMs - (Date.now() - started) + pausedMs() - initialPause;
        if (remaining > 0) { timer = setTimeout(expire, remaining); return; }
      }
      finish(false, new FishTimeoutError(`行情请求超过 ${timeoutMs / 1000} 秒未返回，请重试`, 'failed'));
      controller.abort();
    };
    let timer = setTimeout(expire, timeoutMs);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) { cancel(); return; }
    Promise.resolve().then(() => { check(controller.signal); return task(controller.signal); }).then(value => finish(true, value), error => finish(false, error));
  });
}
export function fishDelay(ms: number, signal: AbortSignal): Promise<void> {
  check(signal);
  // 后台标签页里浏览器会把 setTimeout 拖到最多一分钟一次，逐币让出一次（ms = 0）就会让定时自动捕捞慢上几十倍；
  // 这时改用 MessageChannel 让出（不受计时器节流），真正需要等的（ms > 0，如请求配额）照旧用计时器。
  if (ms <= 0 && typeof document !== 'undefined' && document.hidden && typeof MessageChannel !== 'undefined') {
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); if (signal.aborted) reject(new DOMException('已取消', 'AbortError')); else resolve(); };
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('已取消', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}
/** Rolling 60s budget, serialized reservations; retained between scans. Includes failed HTTP requests. */
export class FishWeightBudget {
  private events: { at: number; weight: number }[] = [];
  private tail: Promise<void> = Promise.resolve();
  private cooldown = 0;
  constructor(private now = Date.now, private sleep = fishDelay, private limit = 1200, private windowMs = 60_000) {}
  pauseUntil(time: number) { this.cooldown = Math.max(this.cooldown, time); }
  /** Atomically reserve at actual dispatch time; positive return means wait without occupying a network slot. */
  tryTake(weight:number, reserve=0):number {
    if(!(weight>0)||weight>this.limit)throw new Error('Invalid request weight');
    const now=this.now();this.events=this.events.filter(e=>now-e.at<this.windowMs);
    const used=this.events.reduce((sum,e)=>sum+e.weight,0);
    const wait=Math.max(this.cooldown-now,used+weight>Math.max(weight,this.limit-reserve)?this.events[0].at+this.windowMs-now:0);
    if(wait<=0){this.events.push({at:now,weight});return 0;}return wait;
  }
  wait(ms:number,signal:AbortSignal){return this.sleep(ms,signal);}
  take(weight: number, signal: AbortSignal): Promise<void> {
    const run=this.tail.catch(()=>{}).then(async()=>{
      for(;;){check(signal);const wait=this.tryTake(weight);if(!wait)return;await this.wait(wait,signal);}
    });
    this.tail=run;return run;
  }
}
export function validateFishBars(bars: readonly ResearchBar[], cutoffMs: number, count = FISH_BARS, step = FISH_STEP): void {
  const from=cutoffMs-count*step;
  if(!bars.length)throw new FishError(`当时没有K线，或可取历史不足${count}根`,'history');
  // Missing only the beginning is different from holes inside an existing price history.
  const first=bars[0].openTime;
  if(first>from&&bars.every((b,i)=>b.openTime===first+i*step)&&bars.at(-1)!.openTime===cutoffMs-step)throw new FishError(`最早K线晚于所需起点：当时未上市 / 历史不足${count}根`,'history');
  if (bars.length === count) {
    let i = 0;
    while (i < count && bars[i].openTime === from+i*step) i++;
    if (i === count) return;
  }
  throw new FishError('K线中间缺根、末尾缺根或时间点重复','gap');

}

export class FishIdlePreempted extends DOMException {
  constructor(readonly phase: 'waiting' | 'reading') {
    super('消化吸收优先', 'AbortError');
  }
}

/** Shared network cap. Live screening has a reserved slot and takes the next available slot. */
export class FishRequestPool {
  private active = 0;
  private urgent: (() => void)[] = [];
  private paper = new WeakSet<AbortSignal>();
  private paperQueue: (() => void)[] = [];
  private paperActive = false;
  private ordinary: (() => void)[] = [];
  private liveSignals = new Map<AbortSignal, boolean>();

  private idleRead?: AbortController;
  constructor(private reserveForLive = false) {}

  /** A strategy audit never takes a live slot. A new live task cancels its public-data reads. */
  async whenLiveIdle<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (signal.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
    if (this.liveSignals.size || this.idleRead) throw new FishIdlePreempted('waiting');
    const task = new AbortController();
    this.idleRead = task;
    const cancel = () => task.abort(signal.reason);
    if (signal.aborted) cancel(); else signal.addEventListener('abort', cancel, {once:true});
    try {
      if (task.signal.aborted) throw task.signal.reason;
      const result = await read(task.signal);
      if (task.signal.aborted) throw task.signal.reason;
      return result;
    } catch (cause) {
      if (task.signal.aborted) throw task.signal.reason;
      throw cause;
    }
    finally { signal.removeEventListener('abort', cancel); this.idleRead = undefined; }
  }

  prioritize(signal: AbortSignal) {
    this.idleRead?.abort(new FishIdlePreempted('reading'));
    this.liveSignals.set(signal, true);
    return () => { this.liveSignals.delete(signal); this.dispatch(); };
  }

  hasLiveWork() { return this.liveSignals.size > 0 || !!this.idleRead; }
  isPrioritized(signal: AbortSignal) { return this.liveSignals.has(signal); }

  setPriorityWaiting(signal: AbortSignal, waiting: boolean) {
    if (!this.liveSignals.has(signal)) return;
    this.liveSignals.set(signal, !waiting);
    this.dispatch();
  }

  reservedWeight(signal: AbortSignal) {
    // The largest individual request in this transport costs five.
    return this.reserveForLive && !this.isPrioritized(signal) ? 5 : 0;
  }

  // Deadlined entry evidence can use one non-reserved slot, below live reads and above capture.
  async paperEvidence<T>(signal: AbortSignal, read: (sg: AbortSignal) => Promise<T>): Promise<T> {
    const task = new AbortController();
    const stop = () => task.abort(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, {once:true});
    this.paper.add(task.signal);
    try {
      if (task.signal.aborted) throw task.signal.reason;
      const result = await read(task.signal);
      if (task.signal.aborted) throw task.signal.reason;
      return result;
    } catch (error) {
      throw task.signal.aborted ? task.signal.reason : error;
    } finally {
      signal.removeEventListener('abort', stop);
      this.paper.delete(task.signal);
    }
  }

  private dispatch() {
    while (this.active < 3) {
      const start = this.urgent.shift() ?? (!this.paperActive && this.active < 2 ? this.paperQueue.shift() : undefined) ?? (![...this.liveSignals.values()].some(Boolean) && this.active < (this.reserveForLive ? 2 : 3) ? this.ordinary.shift() : undefined);
      if (!start) return;
      this.active++;
      start();
    }
  }

  async run<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    check(signal);
    const paper = this.paper.has(signal);
    const queue = this.isPrioritized(signal) ? this.urgent : paper ? this.paperQueue : this.ordinary;
    await new Promise<void>((resolve, reject) => {
      const start = () => { if (paper) this.paperActive = true; signal.removeEventListener('abort', stop); resolve(); };
      const stop = () => {
        queue.splice(queue.indexOf(start), 1);
        reject(new DOMException('已取消', 'AbortError'));
      };
      queue.push(start);
      signal.addEventListener('abort', stop, { once: true });
      this.dispatch();
    });
    try { check(signal); return await task(); }
    finally { if (paper) this.paperActive = false; this.active--; this.dispatch(); }
  }
}

/**
 * 「鱼」的最低成交额：截止前 1 小时的 USDT 成交额不得低于 100 万、12 小时不得低于 800 万、24 小时不得低于 1000 万；三条都满足才判定，否则直接跳过、成不了鱼。
 * 【用户要求】2026-10-20「鱼的最低交易量标准是 24h 内不得低于 1000w USDT」→「1h 内不得低于 100w，且 12h 内不得低于 800w」→「要同时 24 小时内不低于 1000 万」。
 */
export interface FishTurnoverFloor { hours: number; min: number }
export const FISH_TURNOVER_FLOORS: readonly FishTurnoverFloor[] = [{ hours: 1, min: 1_000_000 }, { hours: 12, min: 8_000_000 }, { hours: 24, min: 10_000_000 }];
/**
 * 截止前 hours 小时的 USDT 成交额：K 线落在 [截止 − hours, 截止) 里的成交额之和。
 * K 线周期不超过 1 小时时窗口正好落在 K 线边界上，是精确值；周期更长（如 4h 的算法看 1 小时）时，跨窗口那根按时间比例折算。
 * 有一根缺成交额、或所给 K 线不够覆盖这段时长（如 1 分钟周期的算法只取了不到 24 小时），返回 null——不拿少算的成交额去误判。
 */
export function fishTurnoverWithin(bars: readonly ResearchBar[], cutoffMs: number, hours: number, step: number): number | null {
  const from = cutoffMs - hours * 3_600_000;
  if (!bars.length || bars[0].openTime > from || !Number.isFinite(from) ||
      !Number.isFinite(step) || step <= 0 || !(hours > 0)) return null;
  let through = from;
  let sum = 0;
  for (const b of bars) {
    const overlap = Math.min(b.openTime + step, cutoffMs) - Math.max(b.openTime, from);
    if (overlap <= 0) continue;
    if (Math.max(b.openTime, from) !== through) return null;
    through = Math.min(b.openTime + step, cutoffMs);
    if (b.quoteVolume == null || !Number.isFinite(b.quoteVolume)) return null;
    sum += overlap >= step ? b.quoteVolume : b.quoteVolume * overlap / step;
  }
  return through === cutoffMs ? sum : null;
}
export interface FishTurnoverCheck extends FishTurnoverFloor { value: number; ok: boolean }
/** 逐条检查成交额门槛；读数不全或 K 线不够覆盖返回 null，否则返回各条的读数与是否达标。 */
export function fishTurnoverCheck(bars: readonly ResearchBar[], cutoffMs: number, step: number, floors: readonly FishTurnoverFloor[], verifiedGrid = false): FishTurnoverCheck[] | null {
  const start = bars[0]?.openTime, end = (cutoffMs-start)/step;
  const aligned = verifiedGrid && step > 0 && Number.isSafeInteger(step) && Number.isSafeInteger(start)
    && Number.isSafeInteger(cutoffMs) && Number.isInteger(end) && end <= bars.length;
  const out = [];
  for (const f of floors) {
    const from = cutoffMs-f.hours*3_600_000, i = (from-start)/step;
    let value: number | null = 0;
    if (aligned && Number.isSafeInteger(from) && Number.isInteger(i) && i >= 0 && i < end) {
      for (let k = i; k < end; k++) {
        const v = bars[k].quoteVolume;
        if (v == null || !Number.isFinite(v)) return null;
        value += v;
      }
    } else value = fishTurnoverWithin(bars,cutoffMs,f.hours,step);
    if (value === null) return null;
    out.push({ ...f, value, ok: value >= f.min });
  }
  return out;
}
export const formatTurnoverWan = (v: number) => `${Number((v / 1e4).toPrecision(4))} 万`;
/** 没达标的那几条，写成「1h 成交额 58 万 < 100 万」。 */
export const describeTurnoverMiss = (checks: readonly { hours: number; min: number; value: number; ok: boolean }[]) => checks.filter(c => !c.ok).map(c => `${c.hours}h 成交额 ${formatTurnoverWan(c.value)} < ${formatTurnoverWan(c.min)}`).join('，');
