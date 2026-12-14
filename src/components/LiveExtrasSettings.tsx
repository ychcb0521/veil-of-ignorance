import { readWatchdogMailReceipts, watchdogMailLines, type WatchdogMailReceipts } from '@/lib/fish/watchdogMailStatus';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useScreenedInstantPositions } from '@/contexts/FishQualityContext';
import type { FishQualityState } from '@/hooks/useFishQuality';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import { accountBreakerSettings, isAccountBreakerTriggered } from '@/lib/fish/executorBreaker';
import { mirrorPhaseLimitedStopExecutorWarning } from '@/lib/fish/usdtLiveCompatibility';
import {
  executorBuildNumber,
  newWatchdogToken,
  readWatchdogCloud,
  registerWatchdog,
  watchdogEmail,
  watchdogExecutorConfig,
  type ExecutorWatchdogCloud,
} from '@/lib/fish/executorWatchdog';
import {
  activeLiveExtrasTemplates,
  defaultLiveExtrasConfig,
  deleteLiveExtrasTemplate,
  emptyLiveExtrasStore,
  readLiveExtrasStore,
  saveLiveExtrasStore,
  upsertLiveExtrasTemplate,
  type LiveExtrasConfig,
  type LiveExtrasStore,
} from '@/lib/fish/liveExtrasSettings';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { freezeQualityPlan, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { LIVE_ADDITION_V2 } from '@/lib/fish/usdtLiveAddition';
import { isLiveEntryVersion, LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { formatUTC8 } from '@/lib/timeFormat';
import { LiveSeatSettings } from './LiveSeatSettings';
import { LiveCooldownSettings } from './LiveCooldownSettings';
import { LiveLossPauseSettings } from './LiveLossPauseSettings';
import { FishConditionSettings } from './FishConditionSettings';
import { FishSettingsHelp } from './FishSettingsHelp';
import { SettingsImageButton } from './SettingsImageExport';

type Follow = ReturnType<typeof useUsdtFollow>;

const sectionClass = 'space-y-2 rounded-lg border border-border/60 p-3 text-xs';
const fieldClass = 'h-7 min-w-0 rounded-md border border-border bg-background px-2 text-xs outline-none focus-visible:border-ring';
const stateText = { ok: '正常', down: '已报失联', fault: '已报异常' } as const;

const timeoutSignal = (ms: number) =>
  typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(ms)
    : new AbortController().signal;

const fmtTime = (at?: number | string | null) =>
  at ? formatUTC8(typeof at === 'string' ? Date.parse(at) : at).slice(5, 19) : '无';

function BuiltInRule({ label, help }: { label: string; help: string }) {
  return <div className="mb-3 last:mb-0"><strong>{label}</strong><p>{help}</p></div>;
}

function MailDetails({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <details className="text-[11px] text-muted-foreground">
      <summary className="cursor-pointer">邮件回执</summary>
      {lines.map(line => <p key={line} className="break-all">{line}</p>)}
    </details>
  );
}

/**
 * 即时交易 · 实盘附加（live-extras-v1）
 * 与「持仓监测」并列，按时间顺序集中管理所有超出持仓监测范围的实盘执行、风控与看门狗规则，
 * 并保持与持仓监测一致的弹窗样式、分模块结构、模板保存与设置图导出。
 */
export function LiveExtrasSettings({
  state,
  follow,
  done,
}: {
  state: FishQualityState;
  follow?: Follow;
  done: () => void;
}) {
  const instant = useScreenedInstantPositions();
  const paperDog = instant?.paperWatchdog;
  const owner = follow?.owner ?? state.account;
  const monitor = state.instantMonitor;
  const currentPlan = monitor?.settings?.plan;

  const [store, setStore] = useState<LiveExtrasStore>(() => emptyLiveExtrasStore());
  const [selectedId, setSelectedId] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [cloudError,setCloudError]=useState('');
  const [cloudReading, setCloudReading] = useState(false);
  const [mailStatus, setMailStatus] = useState<WatchdogMailReceipts | null>();
  const cloudRead = useRef<AbortController | null>(null);
  const cloudOwner = useRef(owner);
  cloudOwner.current = owner;
  const paperCloud = useRef(paperDog?.cloud);
  paperCloud.current = paperDog?.cloud;
  const [execCloud, setExecCloud] = useState<ExecutorWatchdogCloud | null | undefined>();
  const [draft, setDraft] = useState<LiveExtrasConfig>(() => ({
    ...defaultLiveExtrasConfig(),
    liveEntryVersion: currentPlan?.liveEntryVersion,
    nativeStopVersion: currentPlan?.nativeStopVersion,
    liveAdditionVersion: currentPlan?.liveAdditionVersion,
    exitTakeoverEnabled: follow?.exitTakeover?.enabled ?? true,
    accountBreaker: {
      enabled: !!follow?.accountBreaker?.enabled,
      maxLossUsdt: follow?.accountBreaker?.maxLossUsdt != null ? String(follow.accountBreaker.maxLossUsdt) : '',
      maxDrawdownPct: follow?.accountBreaker?.maxDrawdownPct != null ? String(follow.accountBreaker.maxDrawdownPct) : '',
    },
    paperWatchdog: {
      enabled: !!paperDog?.cloud?.enabled,
      recipient: paperDog?.cloud?.recipient ?? '',
    },
  }));
  const [busy, setBusy] = useState(false);
  const applying = useRef(false);
  const watchdogEdited = useRef({ live: false, paper: false });
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const refreshExecCloud = useCallback(async (force = false) => {
    if (!owner || cloudOwner.current !== owner) return;
    if (cloudRead.current && !force) return;
    cloudRead.current?.abort();
    const controller = new AbortController();
    cloudRead.current = controller;
    setCloudReading(true);
    const timeout = setTimeout(() => {
      controller.abort(new Error('等待云端响应超时，请重试。'));
    }, 8_000);
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true});
    });
    try {
      const row = await Promise.race([cancelled, readWatchdogCloud(owner, controller.signal)]);
      if (cloudRead.current !== controller) return;
      setCloudError('');
      setExecCloud(row);
      setDraft(prev => ({
        ...prev,
        executorWatchdog: watchdogEdited.current.live ? prev.executorWatchdog : {
          enabled: !!row?.enabled,
          recipient: row?.recipient || '',
        },
        paperWatchdog: watchdogEdited.current.paper ? prev.paperWatchdog : {
          enabled: prev.paperWatchdog.enabled || !!paperCloud.current?.enabled,
          recipient: prev.paperWatchdog.recipient || paperCloud.current?.recipient || row?.recipient || '',
        },
      }));
    } catch (cause) {
      if (cloudRead.current !== controller) return;
      setCloudError(cause instanceof Error ? cause.message : '云端看门狗状态读取失败');
    } finally {
      clearTimeout(timeout);
      if (cloudRead.current === controller) {
        cloudRead.current = null;
        setCloudReading(false);
      }
    }
  }, [owner]);

  useEffect(() => {
    setExecCloud(undefined);
    setCloudError('');
    setCloudReading(false);
    if (!owner) return;
    void refreshExecCloud();
    const timer = setInterval(() => void refreshExecCloud(), 30_000);
    return () => {
      clearInterval(timer);
      const request = cloudRead.current;
      cloudRead.current = null;
      request?.abort();
    };
  }, [owner, refreshExecCloud]);

  useEffect(() => {
    setMailStatus(undefined);
    if (!owner) return;
    let alive = true;
    let current: AbortController | undefined;
    const refresh = async () => {
      if (current) return;
      const controller = new AbortController();
      current = controller;
      const {signal} = controller;
      const timeout = setTimeout(() => controller.abort(), 8_000);
      const deadline = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once:true});
      });
      try {
        const status = await Promise.race([deadline, readWatchdogMailReceipts(signal)]);
        if (alive) setMailStatus(status);
      } catch {
        if (alive) setMailStatus(null);
      } finally {
        clearTimeout(timeout);
        current = undefined;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => { alive = false; clearInterval(timer); current?.abort(); };
  }, [owner]);

  const renderMailStatus = (book: 'live' | 'paper') => {
    const receipt = mailStatus?.[book];
    if (!receipt) return <MailDetails lines={mailStatus === null ? ['报警邮件状态暂未核对'] : []} />;
    const lines = watchdogMailLines(receipt);
    if (receipt.configProblem || receipt.state === 'failed' || receipt.state === 'pending') {
      return lines.map(line => <p key={line} className="break-all text-[11px] text-amber-600 dark:text-amber-400">{line}</p>);
    }
    return <MailDetails lines={lines} />;
  };

  useEffect(() => {
    if (!owner) return;
    let alive = true;
    void readLiveExtrasStore(owner).then(loaded => {
      if (!alive) return;
      setStore(loaded);
      if (loaded.activeTemplateId) {
        const active = activeLiveExtrasTemplates(loaded).find(t => t.id === loaded.activeTemplateId);
        if (active) {
          setSelectedId(active.id);
          setTemplateName(active.name);
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [owner]);

  const visibleTemplates = activeLiveExtrasTemplates(store);

  const chooseTemplate = (id: string) => {
    setSelectedId(id);
    setError('');
    setNotice('');
    const tpl = visibleTemplates.find(t => t.id === id);
    if (!tpl) {
      setTemplateName('');
      return;
    }
    setTemplateName(tpl.name);
    watchdogEdited.current = { live: true, paper: true };
    setDraft(structuredClone(tpl.config));
    setNotice(`已载入模板「${tpl.name}」，点击底部「应用到当前实盘」后生效。`);
  };

  const saveTemplate = async (overwrite: boolean) => {
    if (!owner) {
      setError('请先登录账号');
      return;
    }
    if (busy || applying.current) return;
    applying.current = true;
    setBusy(true);
    setProgress(overwrite ? '正在保存当前模板…' : '正在另存模板…');
    setError('');
    setNotice('');
    try {
      const { store: next, template } = upsertLiveExtrasTemplate(
        store,
        templateName || (overwrite ? visibleTemplates.find(t => t.id === selectedId)?.name ?? '' : ''),
        draft,
        overwrite ? selectedId : undefined,
      );
      const { synced } = await saveLiveExtrasStore(owner, next);
      setStore(next);
      setSelectedId(template.id);
      setTemplateName(template.name);
      const syncHint = synced ? '（已同步云端）' : '（已存本机，云端尚未确认）';
      setNotice((overwrite ? `已更新模板「${template.name}」` : `已保存为新模板「${template.name}」`) + syncHint);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '模板保存失败');
    } finally { applying.current = false; setBusy(false); setProgress(''); }
  };

  const removeTemplate = async () => {
    if (!owner || !selectedId) return;
    if (busy || applying.current) return;
    applying.current = true;
    setBusy(true);
    setProgress('正在确认模板删除…');
    setNotice(''); setError('');
    try {
      const removed = visibleTemplates.find(t => t.id === selectedId);
      const next = deleteLiveExtrasTemplate(store, selectedId);
      const { synced } = await saveLiveExtrasStore(owner, next);
      setStore(next);
      setSelectedId('');
      setTemplateName('');
      setNotice((removed ? `已删除模板「${removed.name}」` : '已删除模板') + (synced ? '（已同步云端）。' : '（已存本机，云端尚未确认）。'));
    } catch (cause) { setError(cause instanceof Error ? cause.message : '删除未确认'); }
    finally { applying.current = false; setBusy(false); setProgress(''); }
  };

  const resetBreaker = async () => {
    if (!follow?.connected || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await follow.configureBreaker({ reset: true }, timeoutSignal(30_000));
      setNotice('已解除账户熔断。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '解除熔断失败');
    } finally {
      setBusy(false);
    }
  };

  const applyAll = async () => {
    if (busy || applying.current) return;
    applying.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const applied: string[] = [];
    const unchecked: string[] = [];
    if (!follow?.connected) unchecked.push('未连接的实盘执行器');
    let current = '';
    const step = async <T,>(label: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
      current = label;
      setProgress('正在确认' + label + '…');
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(Error('等待回执超时，结果待核对。请先查看当前状态，避免重复提交。'));
            controller.abort();
          }, 30_000);
        });
        return await Promise.race([run(controller.signal), deadline]);
      } finally { clearTimeout(timer); }
    };
    try {
      current = '账户熔断';
      // 1. 账户熔断
      if (follow?.connected && follow.accountBreaker) {
        const curLoss = follow.accountBreaker.maxLossUsdt != null ? String(follow.accountBreaker.maxLossUsdt) : '';
        const curDd = follow.accountBreaker.maxDrawdownPct != null ? String(follow.accountBreaker.maxDrawdownPct) : '';
        if (
          draft.accountBreaker.enabled !== follow.accountBreaker.enabled
          || draft.accountBreaker.maxLossUsdt !== curLoss
          || draft.accountBreaker.maxDrawdownPct !== curDd
        ) {
          const cfg = accountBreakerSettings(
            draft.accountBreaker.enabled,
            draft.accountBreaker.maxLossUsdt,
            draft.accountBreaker.maxDrawdownPct,
          );
          await step('账户熔断', signal => follow.configureBreaker({ config: cfg }, signal));
          applied.push('账户熔断');
        }
      }

      current = '首仓/止损/加仓工作副本';
      // 2. 持仓监测方案里的实盘口径（首仓有效期、原生止损、实盘加仓）
      if (monitor?.settings && currentPlan && !isLegacyQualityPlan(currentPlan)) {
        const planChanged =
          draft.liveEntryVersion !== currentPlan.liveEntryVersion
          || draft.nativeStopVersion !== currentPlan.nativeStopVersion
          || draft.liveAdditionVersion !== currentPlan.liveAdditionVersion;
        if (planChanged) {
          if (currentPlan.frozenVersions?.length && planVersionChanges(currentPlan).length) {
            throw Error('当前持仓监测工作副本的算法版本已与代码不一致，请先在「买后设置」重新选择模板');
          }
          const {
            frozenVersions: _previousVersions,
            liveEntryVersion: _prevEntry,
            nativeStopVersion: _prevStop,
            liveAdditionVersion: _prevAdd,
            ...planBase
          } = structuredClone(currentPlan);
          const nextPlan = freezeQualityPlan({
            ...planBase,
            ...(draft.liveEntryVersion ? { liveEntryVersion: draft.liveEntryVersion } : {}),
            ...(draft.nativeStopVersion ? { nativeStopVersion: draft.nativeStopVersion } : {}),
            ...(draft.liveAdditionVersion ? { liveAdditionVersion: draft.liveAdditionVersion } : {}),
          });
          await step('首仓/止损/加仓工作副本', () => monitor.save({
            id: monitor.settings.templateId,
            name: monitor.settings.name,
            plan: nextPlan,
          }, monitor.settings?.paperExecution));
          applied.push('首仓/止损/加仓实盘口径');
        }
      }

      // 3. 执行端接管退出判定
      if (follow?.connected && follow.exitTakeover && draft.exitTakeoverEnabled !== follow.exitTakeover.enabled) {
        await step('执行端接管退出判定', signal => follow.configureTakeover(draft.exitTakeoverEnabled, signal));
        applied.push('执行端接管退出判定');
      }

      current = '实盘云端看门狗';
      // 4. 实盘云端看门狗
      if(watchdogEdited.current.live){
        if(!owner || !follow?.connected)throw Error('实盘执行器未连接，看门狗设置未发送');
        if(!follow.watchdog)throw Error('当前执行器未报告看门狗能力，请更新执行器');
        const before=await step('读取实盘看门狗云端配置',signal=>readWatchdogCloud(owner,signal));
        const email=draft.executorWatchdog.recipient.trim();
        if(draft.executorWatchdog.enabled){
          if(!watchdogEmail(email))throw Error('请填写有效的实盘看门狗收件邮箱');
          const existing=follow.watchdog.verifyBeat && follow.watchdog.configured?
            (await step('读取执行器配对摘要',signal=>follow.readWatchdogBinding(signal))).hash:undefined;
          const pairing=existing?{hash:existing,token:undefined}:await step('生成看门狗配对信息',()=>newWatchdogToken());
          const config=pairing.token?watchdogExecutorConfig(owner,pairing.token):undefined;
          await step('实盘看门狗云端登记',signal=>registerWatchdog(pairing.hash,email,true,signal));
          applied.push('实盘看门狗云端登记');
          const receipt=config?await step('实盘看门狗执行器配对',signal=>follow.configureWatchdog(config,signal)):
            await step('实盘看门狗执行器心跳',signal=>follow.verifyWatchdog(signal));
          if(!receipt?.watchdog?.configured)throw Error('执行器未确认配对配置');
          applied.push('实盘看门狗执行器配置');
          if(receipt.watchdog.verifyBeat && receipt.watchdog.lastError)throw Error(receipt.watchdog.lastError);
          const confirmed=await step('核对云端收件人和心跳',async signal=>{
            let row=await readWatchdogCloud(owner,signal);
            for(let attempt=0;attempt<4 && row?.enabled && !row.last_beat_at && !signal.aborted;attempt++){
              await new Promise(resolve=>setTimeout(resolve,600));
              if(signal.aborted) break;
              row=await readWatchdogCloud(owner,signal);
            }
            return row;
          });
          if(!confirmed?.enabled || confirmed.recipient!==email)throw Error('云端收件人或开关回读不符');
          if(!confirmed.last_beat_at)throw Error('配置已保存，云端尚未收到首次心跳，请核对执行器回报');
          setExecCloud(confirmed);applied.push('实盘心跳已被云端接收');
        }else if(before?.enabled || follow.watchdog.configured || email && email!==before?.recipient){
          const recipient=email||before?.recipient;
          if(recipient && !watchdogEmail(recipient))throw Error('请填写有效的实盘看门狗收件邮箱');
          if(recipient && (before?.enabled || before?.recipient!==recipient)){
            const {hash}=await newWatchdogToken();
            await step('实盘看门狗云端停用',signal=>registerWatchdog(hash,recipient,false,signal));
            applied.push('实盘看门狗云端停用');
          }
          const stopped=await step('实盘看门狗执行器停用',signal=>follow.configureWatchdog(null,signal));
          if(stopped.watchdog.configured)throw Error('执行器未确认停用');
          const cloud=await step('核对实盘云端停用',signal=>readWatchdogCloud(owner,signal));
          if(cloud?.enabled || recipient && cloud?.recipient!==recipient)throw Error('云端停用或收件人回读不符');
          setExecCloud(cloud);
          applied.push('实盘看门狗停用');
        }
        watchdogEdited.current.live=false;
        await refreshExecCloud(true);
      }else if(!follow?.watchdog || execCloud===undefined)unchecked.push('实盘看门狗');

      current = '模拟盘看门狗';
      // 5. 模拟盘云端看门狗
      if (paperDog && paperDog.cloud === undefined) {
        if (watchdogEdited.current.paper) throw Error('模拟盘看门狗状态尚未读到，未发送配置');
        unchecked.push('模拟盘看门狗');
      } else if (paperDog) {
        const curOn = !!paperDog.cloud?.enabled;
        const curEmail = paperDog.cloud?.recipient ?? '';
        if (draft.paperWatchdog.enabled !== curOn || (draft.paperWatchdog.enabled && draft.paperWatchdog.recipient.trim() !== curEmail)) {
          if (draft.paperWatchdog.enabled && !watchdogEmail(draft.paperWatchdog.recipient)) {
            throw Error('请填写有效的模拟盘看门狗收件邮箱');
          }
          await step('模拟盘看门狗', signal => paperDog.toggle(draft.paperWatchdog.enabled, draft.paperWatchdog.recipient, signal));
          applied.push('模拟盘看门狗');
        }
      }

      setNotice((applied.length ? `已确认：${applied.join('、')}。` : '已核对的设置无需变更。') +
        (unchecked.length ? ' 未核对：' + unchecked.join('、') + '。' : ''));
    } catch (cause) {
      if(watchdogEdited.current.live)void refreshExecCloud(true);
      const reason = cause instanceof Error ? cause.message : '应用实盘附加设置失败';
      setError((applied.length ? '已确认' + applied.join('、') + '。' : '') +
        (current ? current + '未确认。' : '') + reason + ' 后续步骤未执行。');
    } finally {
      applying.current = false;
      setProgress('');
      setBusy(false);
    }
  };

  const breaker = follow?.accountBreaker;
  const takeover = follow?.exitTakeover;
  const execOn = !!follow?.connected && !!execCloud?.enabled && !!follow.watchdog?.configured &&
    !follow.watchdog.lastError && !!execCloud.last_beat_at && Date.now()-Date.parse(execCloud.last_beat_at)<180_000;
  const execState = !owner?'等待账号连接':cloudError?'云端读取失败':execCloud===undefined?'云端状态待核对':
    !follow?.connected?'执行器未连接':!follow.watchdog?'执行器版本未支持':
    !execCloud?.enabled && !follow.watchdog.configured?'未开启':
    !execCloud?.enabled?'云端已停用，执行器仍已配置':!follow.watchdog.configured?'云端已登记，执行器未配对':
    follow.watchdog.lastError?'心跳失败':execOn?'已开启':'等待云端心跳';
  const paperOn = !!paperDog?.cloud?.enabled;

  return (
    <FishConditionSettings
      dialog
      imageExport
      title="即时交易 · 实盘附加"
      description="实盘执行、风控与报警"
    >
      <div className="space-y-2" data-testid="live-extras-settings">
        {/* 模板栏：与持仓监测保持一致的模板选择与保存体验 */}
        <section className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3 text-xs" aria-label="实盘附加模板">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 font-medium">
              实盘附加模板
              <select
                aria-label="选择实盘附加模板"
                className={fieldClass + ' min-w-[10rem]'}
                value={selectedId}
                onChange={event => chooseTemplate(event.target.value)}
                disabled={busy}
              >
                <option value="">当前实盘配置（未套用模板）</option>
                {visibleTemplates.map(tpl => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </label>
            <input
              type="text"
              aria-label="实盘附加模板名称"
              placeholder="输入模板名称…"
              value={templateName}
              onChange={event => setTemplateName(event.target.value)}
              className={fieldClass + ' w-44'}
              disabled={busy}
            />
            <button
              type="button"
              className="h-7 rounded-md border px-2.5 text-[11px] font-medium hover:bg-muted disabled:opacity-40"
              disabled={busy || !templateName.trim()}
              onClick={() => void saveTemplate(false)}
            >
              另存为模板
            </button>
            {selectedId && (
              <>
                <button
                  type="button"
                  className="h-7 rounded-md border px-2.5 text-[11px] hover:bg-muted disabled:opacity-40"
                  disabled={busy}
                  onClick={() => void saveTemplate(true)}
                >
                  覆盖当前模板
                </button>
                <button
                  type="button"
                  className="h-7 rounded-md border px-2.5 text-[11px] text-destructive hover:bg-destructive/10 disabled:opacity-40"
                  disabled={busy}
                  onClick={() => void removeTemplate()}
                >
                  删除
                </button>
              </>
            )}
          </div>
          {!follow?.connected && (
            <p className="text-[10.5px] text-muted-foreground">
              本机执行端未连接：仍可编辑并保存模板，模拟盘看门狗可独立生效；实盘执行器项在连接后点「应用到当前实盘」即可下发。
            </p>
          )}
        </section>

        {/* ① 账户与全局风控（开仓前 / 全天候） */}
        <section className={sectionClass} data-testid="live-extras-stage-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h4 className="font-medium">① 账户与全局风控</h4>
              <FishSettingsHelp label="账户风控内置规则">
                <BuiltInRule
                  label="强平保护 (liquidation-guard-v1)"
                  help="开仓前自动测算强平价；若强平价落在止损线之内，自动降低杠杆直至强平价安全位于止损线之外，否则拒开。"
                />
                <BuiltInRule
                  label="实盘资金自动校准"
                  help="首次连接初始化币安可用余额，此后每次实盘战役全部平仓后自动重新校准，新开仓直接按校准金额计算。"
                />
              </FishSettingsHelp>
            </div>
            {breaker && (() => {
              const triggered = isAccountBreakerTriggered(breaker);
              return (
                <span
                  data-testid="live-extras-breaker-badge"
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    triggered
                      ? 'bg-destructive text-destructive-foreground'
                      : breaker.enabled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {triggered ? '已触发熔断 · 暂停开仓' : breaker.enabled ? '熔断监控中' : '熔断未开启'}
                </span>
              );
            })()}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5 font-medium">
              <input
                type="checkbox"
                checked={draft.accountBreaker.enabled}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    accountBreaker: { ...prev.accountBreaker, enabled: event.target.checked },
                  }))
                }
                disabled={busy}
              />
              账户熔断
            </label>
            <FishSettingsHelp label="账户熔断说明">
              <p>
                执行端每分钟查一次币安账户。当日亏损（北京时间 0 点起全部合约已实现盈亏、手续费、资金费）达到上限，或账户总权益（含浮亏）较当天基准回撤达标，
                自动暂停新开仓和加仓并发报警邮件；已有仓位的止盈止损和退出照常。只能手动解除。
              </p>
            </FishSettingsHelp>
            <label className="flex items-center gap-1 text-muted-foreground">
              当日亏损 ≥
              <input
                aria-label="当日亏损上限（USDT）"
                inputMode="decimal"
                placeholder="不用"
                className={fieldClass + ' w-20'}
                value={draft.accountBreaker.maxLossUsdt}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    accountBreaker: { ...prev.accountBreaker, maxLossUsdt: event.target.value },
                  }))
                }
                disabled={busy}
              />
              USDT
            </label>
            <label className="flex items-center gap-1 text-muted-foreground">
              权益回撤 ≥
              <input
                aria-label="权益回撤上限（%）"
                inputMode="decimal"
                placeholder="不用"
                className={fieldClass + ' w-16'}
                value={draft.accountBreaker.maxDrawdownPct}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    accountBreaker: { ...prev.accountBreaker, maxDrawdownPct: event.target.value },
                  }))
                }
                disabled={busy}
              />
              %
            </label>
          </div>

          {breaker?.enabled && breaker.checkedAt !== undefined && (
            <p className="text-[10.5px] text-muted-foreground">
              当前实盘：{fmtTime(breaker.checkedAt)} 当日亏损 {breaker.lossUsdt} USDT · 权益 {breaker.equity}
              {breaker.drawdownPct !== undefined && ` · 回撤 ${breaker.drawdownPct}%`}
            </p>
          )}
          {breaker?.tripped && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive" role="status">
              <span>
                {fmtTime(breaker.tripped.at)} {breaker.tripped.reason}，已暂停新开仓和加仓
              </span>
              <button
                type="button"
                className="h-6 rounded border bg-background px-2 text-[10.5px] text-foreground hover:bg-muted disabled:opacity-50"
                disabled={busy}
                onClick={() => void resetBreaker()}
              >
                解除熔断
              </button>
            </div>
          )}

        </section>

        <LiveSeatSettings follow={follow} disabled={busy}/>
        <LiveCooldownSettings follow={follow} disabled={busy}/>
        <LiveLossPauseSettings follow={follow} disabled={busy}/>

        {/* ② 首仓开仓（信号入选 → 买入成交） */}
        <section className={sectionClass} data-testid="live-extras-stage-2">
          <div className="flex items-center gap-1.5">
            <h4 className="font-medium">② 首仓开仓</h4>
            <FishSettingsHelp label="首仓内置规则">
              <BuiltInRule
                label="市价开仓 (market-v1)"
                help="首仓与加仓采用市价单提交，避免限价挂单踏空。"
              />
              <BuiltInRule
                label="首仓预热 (entry-prewarm-v1)"
                help="等待首仓止损检查点期间提前预热逐仓模式、杠杆与旧挂单清理，缩短成交延迟。"
              />
              <BuiltInRule
                label="静态百分比止损兜底 (entry-pct-fallback-v1)"
                help="首仓箱体止损线尚未确认时，先按模板静态百分比止损线开仓并挂保护单，待箱体线确认后再上移。"
              />
              <BuiltInRule
                label="未成交首仓 20 分钟作废"
                help="超过 20 分钟仍未成交的空仓首单自动退役，不再阻塞同合约后续信号。"
              />
            </FishSettingsHelp>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 font-medium">
              币安实盘首仓有效期
              <select
                aria-label="币安实盘首仓有效期"
                className={fieldClass}
                value={draft.liveEntryVersion ?? ''}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    liveEntryVersion: isLiveEntryVersion(event.target.value) ? event.target.value : undefined,
                  }))
                }
                disabled={busy}
              >
                {!draft.liveEntryVersion && (
                  <option value="" disabled>捕到起 120 秒（原口径 · 已保存旧配置）</option>
                )}
                <option value={LIVE_ENTRY_V2}>入选起 120 秒（v2，超时限价 +1%）</option>
                {draft.liveEntryVersion === LIVE_ENTRY_V3 && (
                  <option value={LIVE_ENTRY_V3} disabled>捕到起 300 秒（v3 · 已保存旧配置）</option>
                )}
                {draft.liveEntryVersion === LIVE_ENTRY_V4 && (
                  <option value={LIVE_ENTRY_V4} disabled>入选起 300 秒（v4，满 300s 限价 +3% · 已保存旧配置）</option>
                )}
                <option value={LIVE_ENTRY_V5}>捕到起 300 秒（v5，限价上限 +2.5%）</option>
              </select>
            </label>
            <FishSettingsHelp label="实盘首仓说明">
              <p>
                控制信号从捕到/入选到实盘下首仓的等待窗口及晚价保护。应用时会同步写入当前「买后设置」的持仓监测工作副本（不改历史已存模板）。
              </p>
            </FishSettingsHelp>
          </div>

        </section>

        {/* ③ 持仓中 · 止损与镜像减仓 */}
        <section className={sectionClass} data-testid="live-extras-stage-3">
          <div className="flex items-center gap-1.5">
            <h4 className="font-medium">③ 持仓中 · 止损与镜像减仓</h4>
            <FishSettingsHelp label="止损与镜像内置规则">
              <BuiltInRule
                label="买前预挂止损 (long-stop-before-buy-v1)"
                help="实盘买入前先核对/准备止损保护，降低裸奔风险。"
              />
              <BuiltInRule
                label="成交即时挂镜像止盈单 (exchange-mirror-fill-v1)"
                help="首仓成交后直接按实盘成交价与手续费口径挂币安原生镜像止盈单。"
              />
              <BuiltInRule
                label="低价科学计数法解析"
                help="极低价合约止损/止盈触发价自动兼容科学计数法，防止精度拒单。"
              />
            </FishSettingsHelp>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 font-medium">
              币安实盘止损口径
              <select
                aria-label="币安实盘止损口径"
                className={fieldClass}
                value={draft.nativeStopVersion ?? ''}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    nativeStopVersion: (event.target.value || undefined) as LiveExtrasConfig['nativeStopVersion'],
                  }))
                }
                disabled={busy}
              >
                {!draft.nativeStopVersion && (
                  <option value="" disabled>原口径（按阶段单一参照 · 已保存旧配置）</option>
                )}
                {draft.nativeStopVersion === NATIVE_STOP_TIGHTEST_VERSION && (
                  <option value={NATIVE_STOP_TIGHTEST_VERSION} disabled>取最小损失参照（v2，含加仓保本底线 · 已保存旧配置）</option>
                )}
                <option value={NATIVE_STOP_TEMPLATE_LINES_VERSION}>取模板卖出线（v3，保本线不作止损）</option>
              </select>
            </label>
            <FishSettingsHelp label="交易所止损说明">
              <p>
                v3 仅取当下阶段生效的模板触碰型卖出线（含 DBL-5 扣冗余、静态回撤线、镜像后自由静态回撤线）中最高一条挂交易所止损，保本线只用于加仓定量、不挂止损；同一阶段只上移不下调。
              </p>
            </FishSettingsHelp>
          </div>

        </section>

        {/* ④ 持仓中 · 加仓执行 */}
        <section className={sectionClass} data-testid="live-extras-stage-4">
          <div className="flex items-center gap-1.5">
            <h4 className="font-medium">④ 持仓中 · 加仓执行</h4>
            <FishSettingsHelp label="加仓内置规则">
              <BuiltInRule
                label="加仓快车道 (live-addition-fastlane-v1)"
                help="加仓优先于新开仓执行；成交只核对一次，预挂止损后仅核对余仓数量。"
              />
              <BuiltInRule
                label="错过加仓不补"
                help="因超时、离线或强平保护错过的加仓不事后追补，避免在错误价位放大风险。"
              />
            </FishSettingsHelp>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={draft.liveAdditionVersion === LIVE_ADDITION_V2}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    liveAdditionVersion: event.target.checked ? LIVE_ADDITION_V2 : undefined,
                  }))
                }
                disabled={busy}
              />
              币安实盘加仓：完整执行（v2）
            </label>
            <FishSettingsHelp label="实盘加仓说明">
              <p>
                加仓补单有效期延长到信号后 5 分钟：超过 120 秒后卖一价须不高于信号价 1% 且高于支撑线；未见镜像成交时等待镜像成交；实盘风险预算小于方案金额时按缩小后的额度加仓。
              </p>
            </FishSettingsHelp>
          </div>

        </section>

        {/* ⑤ 退出与接管 */}
        <section className={sectionClass} data-testid="live-extras-stage-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h4 className="font-medium">⑤ 退出与接管</h4>
              <FishSettingsHelp label="退出与接管内置规则">
                <BuiltInRule
                  label="平仓快车道 + 退避重试 (live-close-fastlane-v1)"
                  help="平仓拥有最高优先级，成交核对一次；失败时自动退避重试并确认全部平清。"
                />
                <BuiltInRule
                  label="模拟盘退出即令实盘退出 (paper-exit-follow-v1)"
                  help="模拟盘出现全部退出而实盘仍持有时，执行端约 1 秒内以市价全平实盘（已手动切接续方案的除外）。"
                />
                <BuiltInRule
                  label="模拟/实盘一致性核对 (paper-live-consistency-v1)"
                  help="逐笔比对开仓、加仓、镜像、退出；退出立即补救，加仓/镜像超 5 分钟差异标红提示不自动补单。"
                />
              </FishSettingsHelp>
            </div>
            {takeover && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  takeover.active
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : takeover.enabled
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {takeover.active ? '正在接管' : takeover.enabled ? '接管已开启' : '接管已关闭'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={draft.exitTakeoverEnabled}
                onChange={event => setDraft(prev => ({ ...prev, exitTakeoverEnabled: event.target.checked }))}
                disabled={busy}
              />
              网页断开 2 分钟后由执行端接管退出
            </label>
            <FishSettingsHelp label="执行端接管说明">
              <p>
                网页断开 2 分钟后，执行端按冻结模板每分钟续算持仓监测。已在币安同时挂好止盈止损的交给交易所；其余仓位策略触发任意卖出即全平。不加仓、不开新仓，网页回来自动交还。
              </p>
            </FishSettingsHelp>
          </div>

          {takeover?.active && (
            <p className="text-[10.5px] text-amber-600 dark:text-amber-400">
              接管中（自 {fmtTime(takeover.since)}，判定 {takeover.watching ?? 0} 笔，交易所托管 {takeover.exchangeProtected ?? 0} 笔）
            </p>
          )}
          {takeover?.decisions.slice(-3).reverse().map(decision => (
            <p key={decision.id + decision.at} className="text-[10.5px] text-muted-foreground">
              {fmtTime(decision.at)} {decision.symbol} {decision.note}（信号 {fmtTime(decision.signalAt)}）
            </p>
          ))}

          <p className="text-[11px]">模拟盘全平将联动实盘退出（手动接续除外）。</p>
        </section>

        {/* ⑥ 离线看门狗与报警（全天候监控） */}
        <section className={sectionClass} data-testid="live-extras-stage-6">
          <div className="flex items-center gap-1.5">
            <h4 className="font-medium">⑥ 离线看门狗与报警</h4>
          </div>

          {/* 实盘云端看门狗 */}
          <div onChangeCapture={() => { watchdogEdited.current.live = true; }} className="space-y-1.5 rounded-md border border-border/50 bg-muted/15 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={draft.executorWatchdog.enabled}
                    onChange={event =>
                      setDraft(prev => ({
                        ...prev,
                        executorWatchdog: { ...prev.executorWatchdog, enabled: event.target.checked },
                      }))
                    }
                    disabled={busy}
                  />
                  实盘云端看门狗<span className="sr-only">（executor-watchdog-v1）</span>
                </label>
                <FishSettingsHelp label="实盘云端看门狗说明">
                  <p>执行端上报 {fmtTime(follow?.watchdog?.lastBeatAt)}</p>
                  <p>Supabase 每分钟巡检 · Resend 邮件 · executor-watchdog-v1</p>
                  <p>执行端每分钟报一次心跳。超过 3 分钟失联、止损未确认超 2 分钟、等人工超 5 分钟、有持仓且网页断开超 3 分钟或币安拒签时发邮件；恢复后再发一封。</p>
                </FishSettingsHelp>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${execOn && !cloudError ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
                {execState}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="email"
                aria-label="实盘看门狗收件邮箱"
                placeholder="实盘报警收件邮箱"
                value={draft.executorWatchdog.recipient}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    executorWatchdog: { ...prev.executorWatchdog, recipient: event.target.value },
                  }))
                }
                className={fieldClass + ' flex-1'}
                disabled={busy}
              />
            </div>
            {cloudError && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="status">云端读取失败 · {cloudError}{execCloud !== undefined ? ' 页面保留上次读取结果。' : ''}</p>
                <button type="button" className="rounded border px-2" disabled={busy || cloudReading}
                  onClick={() => void refreshExecCloud(true)}>重新读取云端状态</button>
              </div>
            )}
            {follow?.watchdog?.lastError && <p role="status">{follow.watchdog.lastError}</p>}
            {execCloud?.enabled && !cloudError && !execOn && follow?.connected && follow.watchdog &&
              <button type="button" className="rounded border px-2" disabled={busy} onClick={()=>{
                watchdogEdited.current.live=true;
                setDraft(prev=>({...prev,executorWatchdog:{enabled:true,recipient:prev.executorWatchdog.recipient||execCloud.recipient}}));
                setNotice('已选择修复配对，请点击「应用到当前实盘」。');
              }}>修复实盘心跳配对</button>}
            {execCloud && (
              <p className="text-[10.5px] text-muted-foreground">
                {cloudError ? '上次读取 · ' : ''}云端收到 {fmtTime(execCloud.last_beat_at)} · {execOn ? stateText[execCloud.notified_state] : '等待有效心跳'}
              </p>
            )}
            {(() => { const warning = mirrorPhaseLimitedStopExecutorWarning(executorBuildNumber(execCloud?.beat?.build));
              return warning && <p role="alert" data-testid="executor-build-warning" className="text-[10.5px] text-amber-500">{warning}</p>; })()}
            {execCloud?.enabled && renderMailStatus('live')}
            {!mailStatus?.live && execCloud?.last_mail_error && (
              <p className="text-[10.5px] text-amber-600 dark:text-amber-400">最近报警邮件未获确认 · {execCloud.last_mail_error}</p>
            )}
          </div>

          {/* 模拟盘云端看门狗 */}
          <div onChangeCapture={() => { watchdogEdited.current.paper = true; }} className="space-y-1.5 rounded-md border border-border/50 bg-muted/15 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={draft.paperWatchdog.enabled}
                    onChange={event =>
                      setDraft(prev => ({
                        ...prev,
                        paperWatchdog: { ...prev.paperWatchdog, enabled: event.target.checked },
                      }))
                    }
                    disabled={busy}
                  />
                  模拟盘云端看门狗<span className="sr-only">（paper-watchdog-v1）</span>
                </label>
                <FishSettingsHelp label="模拟盘云端看门狗说明">
                  <p>网页上报 {fmtTime(paperDog?.lastBeatAt)}</p>
                  <p>Supabase 每分钟巡检 · Resend 邮件 · paper-watchdog-v1</p>
                  <p>网页每分钟报一次模拟盘心跳。有模拟持仓且超 5 分钟失联（执行端已报失联时自动合并去重）、判定落后超 3 分钟、或退出/卖出邮件超 2 分钟未完成时发邮件。</p>
                </FishSettingsHelp>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${paperOn ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>
                {paperOn ? '已开启' : '未开启'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="email"
                aria-label="模拟盘看门狗收件邮箱"
                placeholder="模拟盘报警收件邮箱"
                value={draft.paperWatchdog.recipient}
                onChange={event =>
                  setDraft(prev => ({
                    ...prev,
                    paperWatchdog: { ...prev.paperWatchdog, recipient: event.target.value },
                  }))
                }
                className={fieldClass + ' flex-1'}
                disabled={busy}
              />
            </div>
            {paperOn && (
              <p className="text-[10.5px] text-muted-foreground">
                云端收到 {fmtTime(paperDog?.cloud?.last_beat_at)} · {stateText[paperDog!.cloud!.notified_state]}
              </p>
            )}
            {paperDog?.lastError && (
              <p className="text-[10.5px] text-amber-600 dark:text-amber-400">{paperDog.lastError}</p>
            )}
            {paperDog?.cloud?.enabled && renderMailStatus('paper')}
            {!mailStatus?.paper && paperDog?.cloud?.last_mail_error && (
              <p className="text-[10.5px] text-amber-600 dark:text-amber-400">最近报警邮件未获确认 · {paperDog.cloud.last_mail_error}</p>
            )}
          </div>
        </section>

        {/* 底部操作栏：与持仓监测一致（设置图导出 + 保存应用） */}
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5">
          <div className="mr-auto min-w-0 flex-1 basis-56 text-xs" aria-live="polite">
            {progress && <p role="status">{progress}</p>}
            {notice && <p role="status" className="text-[11px] text-emerald-600 dark:text-emerald-400">{notice}</p>}
            {error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}

          </div>
          <SettingsImageButton />
          <button
            type="button"
            className="h-7 rounded-md border px-2.5 text-[11px] hover:bg-muted disabled:opacity-40"
            disabled={busy}
            onClick={done}
          >
            关闭
          </button>
          <button
            type="button"
            className="h-7 rounded-md bg-primary px-3 text-[11px] font-medium text-primary-foreground disabled:opacity-40"
            disabled={busy}
            onClick={() => void applyAll()}
          >
            {busy ? '正在应用…' : '应用到当前实盘'}
          </button>
        </div>
      </div>
    </FishConditionSettings>
  );
}
