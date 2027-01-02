import { saveUsdtMonitorReceipt } from '@/lib/fish/usdtLiveCampaignStore';
import { groupSymbolIssues } from '@/lib/fish/groupSymbolIssues';
import { exitReads, watchExitChecks, watchInstantMinuteStreams } from '@/lib/fish/instantMinuteStream';
import { deviceRole } from '@/lib/fish/deviceRoles';
import { findUsdtCampaignFollow } from '@/lib/fish/usdtLiveCampaign';
import { usdtMirrorRevision, type UsdtMirrorPosition } from '@/lib/fish/usdtPositionMirror';
import type { UsdtFollowStatus } from '@/lib/fish/usdtFollow';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MANAGED_CLOSE_GRACE, MANAGED_MINUTE, binanceManualId, type BinanceManualAnchor, type BinanceManualState } from '@/lib/fish/binanceManualMonitor';
import { allManualActions } from '@/lib/fish/manualActions';
import { liveDigest } from '@/lib/fish/liveDigest';
import { binanceManualAdvance, binanceManualSample, binanceManualSeed } from '@/lib/fish/binanceManualStrategy';
import { instantMonitorTemplateIssue, type InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import { isLegacyQualityPlan } from '@/lib/fish/qualityLegacyEngine';
import { readPageInstantMonitor } from './useFish';
import type { useUsdtFollow } from './useUsdtFollow';
import type { useUsdtLiveTrading } from './useUsdtLiveTrading';
import { USDT_EXECUTION_SAFETY } from '@/lib/fish/usdtLiveEntry';
import { USDT_FOLLOW_MONITOR_BASIS } from '@/lib/fish/usdtFollowMonitorBasis';

export function manualPositionAnchor(live: ReturnType<typeof useUsdtLiveTrading>, position: UsdtMirrorPosition,
  statuses: readonly UsdtFollowStatus[]): BinanceManualAnchor | undefined {
  if (live.issue || position.direction !== 'long' || position.positionSide === 'SHORT' || !position.symbol.endsWith('USDT')) return;
  const history = live.histories.get(usdtMirrorRevision(position));
  const campaign = live.openCampaigns?.find(row => row.symbol === position.symbol && row.positionSide === position.positionSide &&
    row.direction === 'long' && Number(row.quantity) === Number(position.quantity) && (!history?.openedAt || row.openedAt === history.openedAt));
  const opening = history?.fills[0] ?? campaign?.fills[0];
  const openedAt = history?.openedAt ?? campaign?.openedAt;
  if (history?.issue || campaign?.followId || !opening || opening.action !== 'open' || opening.side !== 'BUY' || openedAt !== opening.at) return;
  const anchor = {symbol:position.symbol, positionSide:position.positionSide, openedAt, openingTradeId:opening.id, openingOrderId:opening.orderId};
  const linked = findUsdtCampaignFollow({symbol:position.symbol,fills:[opening]}, statuses);
  if (linked && linked.id !== binanceManualId(anchor)) return;
  return anchor;
}

export function useBinanceManualMonitor(follow: ReturnType<typeof useUsdtFollow>, live: ReturnType<typeof useUsdtLiveTrading>, settings?: InstantMonitorSettings) {
  const { owner, connected, manualMonitor, monitorSwitch, followMonitorSwitch, paused, executionSafety,
    readManualMonitor, adoptManualMonitor, switchManualMonitor, switchFollowMonitor, advanceManualMonitor } = follow;
  const current = { live, manualActions:follow.manualActions, executionSafety, settings, paused, authorized:follow.handoff?.authorized, statuses:follow.statuses,
    since:follow.manualMonitorFrom, revision:follow.controlRevision };
  const input = useRef(current);
  input.current = current;
  const {selectManualMonitor} = follow;
  const wake = useRef<() => void>();
  const [view, setView] = useState<{ owner: string; positions: BinanceManualState['positions']; mappingOnly?: BinanceManualState['mappingOnly']; issue?: string }>();
  const symbols=connected && manualMonitor===1 && owner && view?.owner===owner
    ? [...new Set(view.positions.filter(p=>p.status.state==='tracking').map(p=>p.position.anchor.symbol))].sort().join(',') : '';
  useEffect(()=>{
    if(symbols && typeof WebSocket!=='undefined')return watchInstantMinuteStreams(symbols.split(','),()=>wake.current?.());
  },[symbols]);
  const adopt = useCallback(async (anchor: BinanceManualAnchor, monitor: InstantMonitorSettings, revision: number) => {
    if (!connected || paused || executionSafety !== USDT_EXECUTION_SAFETY)
      throw Error('实盘跟随未开启或执行端待更新');
    monitor = compatibleManualMonitor(monitor, input.current.manualActions);
    if (monitor.manualActions && (input.current.revision !== revision || input.current.settings?.templateId !== monitor.templateId)) throw Error('持仓方案已变化，请重新选择');
    const issue = instantMonitorTemplateIssue({ id: monitor.templateId, name: monitor.name, plan: monitor.plan });
    if (issue || isLegacyQualityPlan(monitor.plan)) throw Error(issue || '该历史模板暂不支持实盘托管');
    if (input.current.since !== undefined) {
      const detached = view?.owner === owner ? view.mappingOnly?.find(row => row.id === binanceManualId(anchor)) : undefined;
      await selectManualMonitor(anchor, true, detached?.revision, monitor, revision, false, AbortSignal.timeout(65_000));
    } else await adoptManualMonitor(anchor, monitor, revision, AbortSignal.timeout(65_000));
    wake.current?.();
  }, [connected, paused, executionSafety, adoptManualMonitor, selectManualMonitor, view, owner]);
  const select = useCallback(async (anchor: BinanceManualAnchor, enabled: boolean, revision?: number, automatic = false, lifetime?: AbortSignal) => {
    const {settings, since, authorized, paused, revision: controlRevision} = input.current;
    if (since === undefined || !authorized) throw Error('请连接支持逐仓监测开关的实盘执行器');
    if (enabled && (!settings || paused)) throw Error('请先选择持仓监测模板并开启实盘跟随');
    if (enabled && settings) {
      const issue = instantMonitorTemplateIssue({id:settings.templateId,name:settings.name,plan:settings.plan});
      if (issue || isLegacyQualityPlan(settings.plan)) throw Error(issue || '该历史模板暂不支持实盘托管');
    }
    const timeout = AbortSignal.timeout(65_000);
    const useScopedDefault = enabled && automatic && input.current.manualActions===1 && settings &&
      liveDigest(settings.templateId,settings.plan.paperGap);
    const binding = useScopedDefault ? {...settings!,manualActions:allManualActions} : settings;
    await selectManualMonitor(anchor, enabled, revision, enabled ? binding : undefined, controlRevision, automatic,
      lifetime ? AbortSignal.any([lifetime, timeout]) : timeout);
    if (!automatic) wake.current?.();
  },[selectManualMonitor]);
  const switchMonitor = useCallback(async (id: string, epoch: number, monitor: InstantMonitorSettings) => {
    if (!connected || monitorSwitch !== 1 || executionSafety !== USDT_EXECUTION_SAFETY) throw Error('请连接支持方案切换的本机执行端');
    monitor = compatibleManualMonitor(monitor, input.current.manualActions);
    await switchManualMonitor(id, epoch, monitor, AbortSignal.timeout(65_000));
    wake.current?.();
  }, [connected, monitorSwitch, executionSafety, switchManualMonitor]);
  const switchFollow = useCallback(async (id: string, anchor: BinanceManualAnchor, epoch: number, monitor: InstantMonitorSettings) => {
    if (!connected || followMonitorSwitch !== USDT_FOLLOW_MONITOR_BASIS || executionSafety !== USDT_EXECUTION_SAFETY)
      throw Error('请连接支持系统跟单方案切换的本机执行端');
    await switchFollowMonitor(id, anchor, epoch, monitor, AbortSignal.timeout(65_000));
    wake.current?.();
  }, [connected, followMonitorSwitch, executionSafety, switchFollowMonitor]);
  useEffect(() => {
    if (!owner || !connected || manualMonitor !== 1) { setView(undefined); return; }
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const evaluated = new Map<string, {revision:number; end:number}>();
    let hasManaged = false;
    const retryAt = new Map<string, number>();
    const sync = async () => {
      if (!hasManaged && !input.current.live.snapshot?.positions.length) return;
      try {
        let state = await readManualMonitor(signal);
        if (signal.aborted) return;
        hasManaged = !!state.positions.length;
        const issues: { symbol: string; text: string }[] = [];
        const observedAt=state.observedAt;
        const end=Math.floor((observedAt-MANAGED_CLOSE_GRACE)/MANAGED_MINUTE)*MANAGED_MINUTE;
        const due=state.positions.filter(({position,status})=>!position.pending && status.state==='tracking');
        const reads=exitReads(due,signal,async({position,status})=>{
          const id=position.followBasis ? status.id : binanceManualId(position.anchor);
          const sample=binanceManualSample(position), base=binanceManualSeed(position,sample);
          const evaluationKey=id+':'+(position.planEpoch ?? 0), cached=evaluated.get(evaluationKey);
          if(end<=base.endTime! || cached?.revision===position.revision && cached.end>=end) return;
          const result=await readPageInstantMonitor({...sample,mirrorLiveAt:observedAt},position.monitor,sample.enteredAt!,end,signal,base,observedAt);
          return {id,evaluationKey,base,result};
        });
        for await (const {row:{position},result:read} of reads) {
          if (signal.aborted) return;
          try {
            const ready=read();
            if (!ready) continue;
            const {id,evaluationKey,base,result}=ready;
            const next = binanceManualAdvance(position, base, result);
            if (next?.decision?.kind === 'add' && input.current.executionSafety !== USDT_EXECUTION_SAFETY) continue;
            // Retry from the original closed checkpoint while the first trade is unavailable.
            if (position.followBasis && !next?.decision && result.openingEventPending) continue;
            if (position.followBasis && !next?.decision && result.openingAdditionPreview?.at===end && result.openingAdditionPreview.price==null) continue;
            if (next) {
              await advanceManualMonitor(id, position.revision, next.checkpoint, next.decision, signal, position.planEpoch);
              // Archive after executor acknowledgement, independently of the next trading decision.
              void saveUsdtMonitorReceipt(owner, position, next.decision?.kind === 'close' ? result : next.checkpoint,
                next.decision?.kind === 'close' ? next.decision.reason : undefined).catch(() => undefined);
            }
            if (result.status !== 'waiting' && (result.endTime ?? 0) >= end - MANAGED_MINUTE) evaluated.set(evaluationKey, {revision:position.revision,end});
          } catch (error) {
            issues.push({ symbol: position.anchor.symbol, text: error instanceof Error ? error.message : '持仓策略等待数据' });
          }
        }
        const {live, since, paused, authorized, settings, statuses} = input.current;
        const roleSince = deviceRole(owner,'trade');
        if (since !== undefined && authorized && !paused && roleSince >= 0 && settings && !live.issue) {
          const existing = new Set([...state.positions.map(row => binanceManualId(row.position.anchor)), ...(state.mappingOnly ?? []).map(row => row.id)]);
          let adopted = false;
          for (const position of live.snapshot?.positions ?? []) {
            if (signal.aborted) return;
            const anchor = manualPositionAnchor(live, position, statuses);
            if (!anchor || anchor.openedAt < Math.max(since,roleSince)) continue;
            const id = binanceManualId(anchor);
            if (existing.has(id) || (retryAt.get(id) ?? 0) > Date.now()) continue;
            try { await select(anchor, true, undefined, true, signal); adopted = true; retryAt.delete(id); }
            catch (error) {
              retryAt.set(id, Date.now() + 30_000);
              issues.push({ symbol: position.symbol, text: error instanceof Error ? error.message : '自动添加监测待重试' });
            }
          }
          if (adopted && !signal.aborted) state = await readManualMonitor(signal);
        }
        if (!signal.aborted) setView({ owner, positions: state.positions, mappingOnly:state.mappingOnly, issue: groupSymbolIssues(issues) });
      } catch (error) {
        if (!signal.aborted) setView(previous => ({ owner, positions: previous?.owner === owner ? previous.positions : [], mappingOnly:previous?.owner === owner ? previous.mappingOnly : undefined,
          issue: error instanceof Error ? error.message : '手动仓位等待同步' }));
      }
    };
    const refresh = watchExitChecks(sync,MANAGED_CLOSE_GRACE,signal);
    wake.current = refresh;
    document.addEventListener('visibilitychange', refresh);
    return () => {
      lifetime.abort();
      wake.current = undefined;
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner, connected, manualMonitor, readManualMonitor, advanceManualMonitor, select]);
  return connected && manualMonitor === 1 ? {
    owner, controlRevision: follow.controlRevision, manualActions: follow.manualActions,
    positions: view?.owner === owner ? view?.positions ?? [] : [],
    issue: view?.owner === owner ? view?.issue : undefined,
    mappingOnly: view?.owner === owner ? view.mappingOnly : undefined,
    select: follow.manualMonitorFrom !== undefined ? select : undefined,
    template: settings, adopt, switchMonitor: monitorSwitch === 1 ? switchMonitor : undefined,
    switchFollow: followMonitorSwitch === USDT_FOLLOW_MONITOR_BASIS ? switchFollow : undefined,
  } : undefined;
}

function compatibleManualMonitor(monitor: InstantMonitorSettings, capability?: number) {
  if(!monitor.manualActions || capability===1)return monitor;
  throw Error('逐仓动作需要 1353 或更新的配套执行器，原托管未改变');
}
