/**
 * Background writes share one paced connection. The live monitor preference has
 * one separate serialized connection so archive requests and outages cannot queue ahead of it.
 */
interface SyncResponse { error: { message: string } | null }
type SyncRequest<T> = PromiseLike<T> & { abortSignal?(signal: AbortSignal): PromiseLike<T> };
const newLane = () => ({ tail: Promise.resolve<unknown>(undefined), nextStart: 0, nextBulkStart: 0, failures: 0, bulkFailures: 0 });
let background = newLane();
let instantMonitor = newLane();
const REQUEST_TIMEOUT_MS = 20_000;
const BYTES_PER_SECOND = 128 * 1024;
// Wall-clock corrections must not indefinitely extend a throttle/cooldown.
const now = () => performance.now();

export function runAccountSyncRequest<T extends SyncResponse>(
  request: () => SyncRequest<T>,
  options: { bytes?: number; preference?: boolean; instantMonitor?: boolean; timeoutMs?: number; signal?: AbortSignal; current?: () => boolean } = {},
): Promise<T | undefined> {
  const lane = options.instantMonitor ? instantMonitor : background;
  const bulk = (options.bytes ?? 0) > 16 * 1024;
  // An explicit settings save can use the shared lane during archive pacing.
  // It still advances the bulk budget and honors the shared outage cooldown.
  const waitsForBulkBudget = bulk && !options.preference;
  // 2026-12-06：一份 10 MB 以上的模板目录反复上传超时，退避把整条通道锁住，
  // 捕捞设置这样的小保存跟着等了十分钟。大体积后台上传失败只推迟后面的大体积上传；
  // 小请求和用户明确保存的设置失败时，仍按整条通道的停机冷却处理。
  const backoff = () => {
    const base = options.instantMonitor ? 1000 : 3000;
    const limit = options.instantMonitor ? 15_000 : 120_000;
    if (waitsForBulkBudget) {
      lane.nextBulkStart = Math.max(lane.nextBulkStart, now() + Math.min(limit, base * 2 ** Math.min(lane.bulkFailures++, 6)));
      return;
    }
    lane.nextStart = now() + Math.min(limit, base * 2 ** Math.min(lane.failures++, 6));
  };
  const attempt = (): Promise<T | undefined> => {
    const task = lane.tail.then(async (): Promise<{wait: number} | {response: T | undefined}> => {
      if (options.current && !options.current()) return {response: undefined};
      const delay = Math.max(lane.nextStart, waitsForBulkBudget ? lane.nextBulkStart : 0) - now();
      // A throttled archive releases the lane while waiting, so a small explicit
      // settings/trade save can proceed without waiting behind megabytes of data.
      if (delay > 0) return {wait: delay};
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
        if (signal.aborted) throw new DOMException('同步已取消', 'AbortError');
        const pending = request();
        const response = await Promise.race([
          Promise.resolve(pending.abortSignal ? pending.abortSignal(signal) : pending),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('账号云端同步超时，本机存档仍保留'));
            }, options.timeoutMs ?? REQUEST_TIMEOUT_MS);
          }),
        ]);
        if (response.error) {
          backoff();
        } else {
          if (waitsForBulkBudget) lane.bulkFailures = 0; else lane.failures = 0;
          // Pace large JSONB payloads as well as limiting connection concurrency.
          // Small preferences/trades do not pay the cost of a large archive upload.
          const pause = Math.ceil((options.bytes ?? 0) / BYTES_PER_SECOND * 1_000);
          if (bulk) lane.nextBulkStart = Math.max(lane.nextBulkStart, now()) + pause;
          lane.nextStart = now() + (bulk ? 0 : pause);
        }
        return {response};
      } catch (error) {
        backoff();
        throw error;
      } finally {
        if (timer) clearTimeout(timer);
      }
    });
    lane.tail = task.catch(() => undefined);
    return task.then(async result => {
      if ('response' in result) return result.response;
      await new Promise(resolve => setTimeout(resolve, result.wait));
      return attempt();
    });
  };
  return attempt();
}

export function __resetAccountSyncTransportForTests(): void {
  background = newLane();
  instantMonitor = newLane();
}
