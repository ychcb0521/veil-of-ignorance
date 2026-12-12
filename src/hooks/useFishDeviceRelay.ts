import { useCallback, useEffect, useRef, useState } from 'react';
import type { TradeSignal } from '@/lib/signalLibrary';
import { deviceRole, useFishDeviceRole } from '@/lib/fish/deviceRoles';
import { publishDeviceCatches, queueDeviceCatch, receiveDeviceCatches, receiverIdentity } from '@/lib/fish/deviceCaptureRelay';

type Enqueue = (source: TradeSignal, capturedAt?: number) => void | Promise<void>;
/** new-fish-mail-v1：进入新鱼即发邮件（每个信号只发一次，云端防重）。 */
type MailNewFish = (source: TradeSignal, capturedAt: number | undefined, signal: AbortSignal) => Promise<unknown>;

export function useFishDeviceRelay(owner: string | undefined, enqueue: Enqueue, executionReady: boolean, mailNewFish?: MailNewFish) {
  const capture = useFishDeviceRole(owner,'capture'), trade = useFishDeviceRole(owner,'trade');
  const [status,setStatus] = useState('');
  const wake = useRef<() => void>();
  const mailLifetime = useRef(new AbortController());
  useEffect(() => { const lifetime = new AbortController(); mailLifetime.current = lifetime; return () => lifetime.abort(); },[owner]);
  const onCatch = useCallback(async (source: TradeSignal, at?: number) => {
    if (!owner || deviceRole(owner,'capture') < 0) return;
    // 【用户要求】2026-12-12「进入新鱼之后，立马发邮件。一个信号只发一次。」由进入新鱼的捕捞页发，不等筛选。
    if (mailNewFish) void mailNewFish(source,at,mailLifetime.current.signal).catch(() => undefined);
    if (deviceRole(owner,'trade') >= 0) {
      try { await enqueue(source,at); } catch { setStatus('本机待处理队列尚未保存'); }
      return;
    }
    if (at === undefined) return;
    try {
      await queueDeviceCatch(owner,source,at);
      wake.current?.();
    } catch { setStatus('新鱼发送队列保存失败，请检查本机存储'); }
  },[owner,enqueue,mailNewFish]);

  useEffect(() => {
    setStatus('');
    if (!owner || capture.enabled === trade.enabled) return;
    const sender = capture.enabled, lifetime = new AbortController(), seen = new Map<string,number>();
    if (!sender && !executionReady) { setStatus('跨机接收等待就绪'); return; }
    let timer: ReturnType<typeof setTimeout>,busy = false,again = false,device: string | undefined;
    const tick = async () => {
      clearTimeout(timer);
      if (lifetime.signal.aborted) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        const request = AbortSignal.any([lifetime.signal,AbortSignal.timeout(8000)]);
        if (sender) await publishDeviceCatches(owner,request);
        else {
          device ??= await receiverIdentity(owner);
          await receiveDeviceCatches(owner,device,trade.since,request,async (source,at) => {
            if (deviceRole(owner,'capture') >= 0 || deviceRole(owner,'trade') < 0) throw Error('本机分工已改变');
            const fish = {...source,instantCapture:{...source.instantCapture!,relayed:true as const}};
            await enqueue(fish,at);
          },seen);
        }
        if (!lifetime.signal.aborted) setStatus(sender ? '跨机发送已就绪' : '跨机接收已就绪');
      } catch {
        if (!lifetime.signal.aborted) setStatus(sender ? '新鱼发布失败，正在重试' : '新鱼接收失败，正在重试');
      } finally {
        busy = false;
        if (!lifetime.signal.aborted) timer = setTimeout(tick,again ? 0 : sender ? 5000 : 1000);
        again = false;
      }
    };
    wake.current = tick;
    void tick();
    window.addEventListener('online',tick);
    return () => { lifetime.abort(); clearTimeout(timer); wake.current = undefined; window.removeEventListener('online',tick); };
  },[owner,capture.enabled,trade.enabled,trade.since,executionReady,enqueue]);
  return {onCatch,status};
}
