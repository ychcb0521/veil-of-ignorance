import { useEffect, useState } from 'react';
import { useScreenedInstantPositions } from '@/contexts/FishQualityContext';
import { formatUTC8 } from '@/lib/timeFormat';
import { FishSettingsHelp } from './FishSettingsHelp';

const stateText = { ok: '正常', down: '已报失联', fault: '已报异常' } as const;

/**
 * paper-watchdog-v1：模拟盘看门狗设置与心跳状态卡片。
 */
export function PaperWatchdogPanel({ defaultRecipient = '' }: { defaultRecipient?: string }) {
  const ctx = useScreenedInstantPositions();
  const dog = ctx?.paperWatchdog;
  const [recipient, setRecipient] = useState('');
  useEffect(() => {
    const fallback = dog?.cloud?.recipient || defaultRecipient;
    if (fallback) setRecipient(previous => previous || fallback);
  }, [dog?.cloud?.recipient, defaultRecipient]);
  if (!dog) return null;
  const on = !!dog.cloud?.enabled;
  const time = (at?: number | string | null) =>
    at ? formatUTC8(typeof at === 'string' ? Date.parse(at) : at).slice(5, 19) : '无';
  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-[11px]" aria-label="模拟盘看门狗">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground">模拟盘看门狗</span>
          <FishSettingsHelp label="模拟盘看门狗说明">
            <p>
              开着的网页每分钟上报一次模拟盘心跳。手上有模拟持仓时，超过 5 分钟收不到心跳（若执行端已报失联则合并，不再重复发）、
              判定落后最新收盘超过 3 分钟，或退出/卖出邮件到点超过 2 分钟未落账或未发出时，云端发邮件提醒；恢复后再发一封。
            </p>
          </FishSettingsHelp>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${on ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
          {on ? '已开启' : '未开启'}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="email"
          value={recipient}
          onChange={event => setRecipient(event.target.value)}
          placeholder="报警收件邮箱"
          aria-label="模拟盘看门狗收件邮箱"
          className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
          disabled={dog.busy}
        />
        <button
          type="button"
          className="h-7 shrink-0 rounded-md border px-2.5 text-[11px] font-medium hover:bg-muted disabled:opacity-50"
          disabled={dog.busy}
          onClick={() => void dog.toggle(true, recipient)}
        >
          {on ? '更新' : '开启'}
        </button>
        {on && (
          <button
            type="button"
            className="h-7 shrink-0 rounded-md border px-2.5 text-[11px] hover:bg-muted disabled:opacity-50"
            disabled={dog.busy}
            onClick={() => void dog.toggle(false, recipient)}
          >
            关闭
          </button>
        )}
      </div>
      {on && (
        <p className="text-[10px] text-muted-foreground">
          网页上报 {time(dog.lastBeatAt)} · 云端收到 {time(dog.cloud?.last_beat_at)} · {stateText[dog.cloud!.notified_state]}
        </p>
      )}
      {dog.lastError && <p role="status" className="text-[10px] text-amber-600 dark:text-amber-400">{dog.lastError}</p>}
      {dog.cloud?.last_mail_error && (
        <p role="status" className="text-[10px] text-amber-600 dark:text-amber-400">上次报警邮件未发出：{dog.cloud.last_mail_error}</p>
      )}
      {dog.issue && <p role="alert" className="text-[10px] text-destructive">{dog.issue}</p>}
    </div>
  );
}
