import { Worker, parentPort, workerData } from 'node:worker_threads';
import { noteBinanceRateLimit, readBinanceCooldown, assertBinancePublicAllowed, type BinanceCooldown, BinanceRateLimitError } from '../src/lib/binanceRateLimit';
import { FishAdapter } from '../src/lib/fish/adapters';
import { createFishReconstructionLoader } from '../src/lib/fish/reconstructionLoader';
import { FishWeightBudget, fishDelay } from '../src/lib/fish/shared';
import { evaluateInstantMonitor, instantMonitorSample } from '../src/lib/fish/instantMonitorExecution';
import type { readPageInstantMonitor } from '../src/hooks/useFish';

// Carry only closed, public minute candles between isolated decisions. Keep
// account state, plan revisions, order ownership and cancellation per task.
const minutes = new Map<string,NonNullable<ReturnType<FishAdapter['recentMinutes']>>>();
const task = 'veil-native-exit-audit-v1';
type Evaluate = typeof readPageInstantMonitor;
type Args = Parameters<Evaluate>;
type Input = {sample:Args[0];monitor:Args[1];buyAt:number;end:number;previous:Args[5];liveAt:number;position?:Args[7]};

async function replay(input: Input) {
  const {sample, monitor, buyAt, end, previous, liveAt} = input;
  if (!sample.exitAudit || (sample.source.exchange ?? 'binance') !== 'binance' ||
      !/^[\p{L}\d_]+USDT$/u.test(sample.source.symbol)) throw Error('需要币安实盘持仓检查点');
  const signal = new AbortController().signal;
  const budget = new FishWeightBudget(Date.now, fishDelay, 60);
  const read = async (path:string, weight:number) => {
    assertBinancePublicAllowed();
    if (path !== 'exchangeInfo' && path !== 'time' && !path.startsWith('klines?')) throw Error('巡检只读取公开行情');
    await budget.take(weight, signal);
    await fishDelay(250, signal);
    const response = await fetch('https://fapi.binance.com/fapi/v1/' + path, {signal:AbortSignal.timeout(15000)});
    if (response.status === 418 || response.status === 429)
      throw new BinanceRateLimitError(noteBinanceRateLimit(response, await response.json().catch(() => undefined)));
    if (!response.ok) throw Error('币安行情读取失败 HTTP ' + response.status);
    return response.json();
  };
  const now = Number((await read('time',1)).serverTime);
  if (!Number.isSafeInteger(now) || end > now || !Number.isSafeInteger(liveAt) || liveAt > now + 30000) throw Error('等待币安时钟确认');
  const adapter = new FishAdapter('binance', read, () => true);
  if (workerData.minutes) adapter.seedMinutes(sample.source.symbol,workerData.minutes);
  const load = createFishReconstructionLoader(new Map([['binance', adapter]]), async () => now);
  const result=await evaluateInstantMonitor(instantMonitorSample(sample, buyAt), monitor, end, load, signal, previous, undefined, liveAt, input.position);
  return {result,minutes:adapter.recentMinutes(sample.source.symbol,end)};
}

export const isAuditWorker = workerData?.task === task && !!parentPort;
export async function runAuditWorker() {
  try { parentPort!.postMessage({...await replay(workerData.input),cooldown:readBinanceCooldown()}); }
  catch (error) { parentPort!.postMessage({error:error instanceof Error ? error.message : '行情核验失败',cooldown:readBinanceCooldown()}); }
}

let cooldown: BinanceCooldown | null = null;
export const evaluateNativeExit: Evaluate = async (sample, monitor, buyAt, end, signal, previous, liveAt, position) => {
  signal.throwIfAborted();
  if (cooldown && cooldown.until > Date.now()) throw new BinanceRateLimitError(cooldown);
  const symbol=sample.source.symbol;
  const worker = new Worker(new URL(import.meta.url), {workerData:{task, minutes:minutes.get(symbol), input:{sample,monitor,buyAt,end,previous,liveAt,position}}});
  try {
    return await new Promise<Awaited<ReturnType<Evaluate>>>((resolve,reject) => {
      const abort = () => reject(new DOMException('消化吸收优先','AbortError'));
      signal.addEventListener('abort',abort,{once:true});
      worker.once('exit', () => { signal.removeEventListener('abort',abort); reject(Error('巡检计算线程已退出')); });
      worker.once('error',reject);
      worker.once('message', msg => {
        if (msg.cooldown) cooldown = msg.cooldown;
        if (msg.error) return reject(Error(msg.error));
        if (!signal.aborted && msg.minutes?.length && msg.minutes.at(-1).openTime >= (minutes.get(symbol)?.at(-1)?.openTime ?? 0)) {
          minutes.set(symbol,msg.minutes);
          if (minutes.size>32) minutes.delete(minutes.keys().next().value!);
        }
        resolve(msg.result);
      });
    });
  } finally { await worker.terminate(); }
};
