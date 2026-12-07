import type { UsdtEntryTrace } from '@/lib/fish/usdtFollow';

const stages = [
  ['capturedAt', '首次捕到'], ['claimedAt', '交易机接手'], ['admittedAt', '入选'],
  ['receivedAt', '执行器收到信号'], ['prewarmedAt', '执行端预热完成'], ['webFirstTryAt', '网页开始算检查点'],
  ['webComputedAt', '网页算出检查点'], ['stopPreparedAt', '网页算出止损'],
  ['checkpointReceivedAt', '执行器收到首个检查点'], ['stopReceivedAt', '执行器收到可用止损'], ['decidedAt', '首仓决定'],
] as const;
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

export function UsdtEntryTimeline({trace}: {trace?: UsdtEntryTrace}) {
  if (!trace) return null;
  return <details className="mt-1 text-xs text-muted-foreground">
    <summary className="cursor-pointer">首仓时间记录（北京时间）</summary>
    <dl className="mt-1 grid grid-cols-[auto_auto] justify-start gap-x-3">
      {stages.filter(([key]) => (key !== 'prewarmedAt' && key !== 'webFirstTryAt' && key !== 'webComputedAt') || trace[key] || (key === 'webComputedAt' && trace.webFirstTryAt)).map(([key, label]) => <div key={key} className="contents"><dt>{label}</dt>
        <dd className="tabular-nums">{trace[key] ? clock.format(trace[key]) : '无记录'}</dd></div>)}
      {trace.webFirstTryAt && (trace.webReason || !trace.webComputedAt) && <div className="contents"><dt>{trace.webComputedAt ? '网页此前未算出的原因' : '网页未算出原因'}</dt>
        <dd className="break-words">{(trace.webReason ?? '无记录') + (trace.webTries ? '（共尝试 ' + trace.webTries + ' 次）' : '')}</dd></div>}
    </dl>
  </details>;
}
