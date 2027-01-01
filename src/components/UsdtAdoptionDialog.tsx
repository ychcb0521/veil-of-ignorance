import { ManualActionPicker } from './ManualActionPicker';
import { allManualActions, type ManualAction } from '@/lib/fish/manualActions';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { BinanceManualAnchor } from '@/lib/fish/binanceManualMonitor';
import type { InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import type { useUsdtFollow } from '@/hooks/useUsdtFollow';
import type { useBinanceManualMonitor } from '@/hooks/useBinanceManualMonitor';

/**
 * 币安手动仓位「启用策略托管」的确认框，挂在始终存在的顶层。
 *
 * 【用户要求】2026-12-07 币安手动建仓后点「启用策略托管」没有弹窗。
 * 原确认框挂在仓位行里；执行端状态或持仓同步一闪断，仓位行就会卸载重建，刚打开的确认框随之消失。
 * 现在确认框由顶层保存，仓位行重建不影响；也不再因焦点被页面其他部分抢走而自动关闭（点遮罩、Esc、取消仍可关闭）。
 */
export interface UsdtAdoptionConsent { legacyExecutor?: boolean; owner: string; campaignId: string; anchor: BinanceManualAnchor; template: InstantMonitorSettings; revision: number }
type Request = (consent: UsdtAdoptionConsent) => void;
const UsdtAdoptionContext = createContext<Request | null>(null);
export const useUsdtAdoptionRequest = () => useContext(UsdtAdoptionContext);

export function UsdtAdoptionDialog({ consent, issue, current, busy, onCancel, onConfirm }: {
  consent?: UsdtAdoptionConsent; issue?: string; current: boolean; busy: boolean; onCancel: () => void; onConfirm: (actions: ManualAction[]) => void;
}) {
  const [actions, setActions] = useState<ManualAction[]>(allManualActions);
  return <Dialog open={!!consent} onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    {consent && <DialogContent onFocusOutside={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>启用 {consent.anchor.symbol} 实盘策略托管</DialogTitle>
        <DialogDescription>此笔仓位将冻结使用「{consent.template.name}」。仅授权勾选动作及配套保护。</DialogDescription>
      </DialogHeader>
      <ManualActionPicker value={actions} onChange={setActions} disabled={busy} plan={consent.template.plan}/>
      {consent.legacyExecutor && <p className="text-xs text-muted-foreground">当前执行器仅支持原完整模板。逐项选择和配套保护需更新至 1353。</p>}
      {(issue || !current) && <p role="alert" className="text-sm text-destructive">{issue || '当前仓位或实盘跟随状态已变化，请关闭后重新核对。'}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>取消</Button>
        <Button type="button" disabled={!current || busy || !actions.length || (consent.legacyExecutor && actions.length!==4)} onClick={() => onConfirm(actions)}>{busy ? '核对中…' : '确认托管这笔仓位'}</Button>
      </DialogFooter>
    </DialogContent>}
  </Dialog>;
}

/** 顶层宿主：保存待确认的托管请求，提交前按当前状态重新核对。 */
export function UsdtAdoptionHost({ follow, management, children }: {
  follow: ReturnType<typeof useUsdtFollow>; management?: ReturnType<typeof useBinanceManualMonitor>; children: ReactNode;
}) {
  const [consent, setConsent] = useState<UsdtAdoptionConsent>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const request = useCallback<Request>(next => { setIssue(''); setConsent(next); }, []);
  const managed = consent && management?.positions.some(({ position }) => position.anchor.symbol === consent.anchor.symbol &&
    position.anchor.positionSide === consent.anchor.positionSide && position.anchor.openedAt === consent.anchor.openedAt);
  const current = !!consent && !!management && follow.connected && !follow.paused && follow.owner === consent.owner &&
    follow.controlRevision === consent.revision && management.template?.templateId === consent.template.templateId && !managed;
  const confirm = async (actions: ManualAction[]) => {
    if (!consent || !current || !management || busy) return;
    setBusy(true); setIssue('');
    try { await management.adopt(consent.anchor, consent.legacyExecutor ? consent.template : {...consent.template, manualActions:actions}, consent.revision); setConsent(undefined); }
    catch (error) { setIssue(error instanceof Error ? error.message : '策略托管待核对'); }
    finally { setBusy(false); }
  };
  const value = useMemo(() => request, [request]);
  return <UsdtAdoptionContext.Provider value={value}>
    {children}
    <UsdtAdoptionDialog key={consent?.campaignId} consent={consent} issue={issue} current={current} busy={busy}
      onCancel={() => setConsent(undefined)} onConfirm={actions => void confirm(actions)}/>
  </UsdtAdoptionContext.Provider>;
}
