import { feeMirrorDrawdown } from './usdtLiveCompatibility';
import type { QualityResult, QualityGroup } from './quality';
import { I_SIZING_RATE, MIRROR_I15 } from './mirrorISizing';

export const manualLabels = { loss: '亏损时全平', reduce: '减仓', add: '加仓', profit: '盈利时全平' } as const;
export type ManualAction = keyof typeof manualLabels;
export const allManualActions = Object.keys(manualLabels) as ManualAction[];

export function checkedActions(value: unknown): ManualAction[] {
  if (!Array.isArray(value) || !value.length || new Set(value).size !== value.length ||
      !value.every(k => allManualActions.includes(k))) throw Error('请至少选择一项有效的托管动作');
  return allManualActions.filter(k => value.includes(k));
}

// Use only confirmed fills, never a proposal from a replay.
export function manualGuard(actions: ManualAction[], prior: QualityResult, plan?: QualityGroup) {
  const lines: number[] = [];
  const mirror = prior.mirrorFill;
  if (actions.includes('reduce') && mirror?.executedAt && mirror.fraction > 0 && mirror.fraction < 1) {
    const event = mirror.event;
    const drawdown = feeMirrorDrawdown(plan);
    const line = event?.sizing === MIRROR_I15 ? prior.entryPrice! * (1 - I_SIZING_RATE)
      : event?.stopLine ?? (drawdown && prior.entryPrice! * (1 - drawdown / 100));
    if (line && Number.isFinite(line) && line > 0) lines.push(line);
  }
  const addition = prior.additionFills?.at(-1) ?? prior.additionFill;
  if (actions.includes('add') && addition?.executedAt) {
    const sizing = addition.sizing;
    const line = sizing?.profitFloor ?? sizing?.support;
    if (line && Number.isFinite(line) && line > 0) lines.push(line);
  }
  return lines.length ? Math.max(...lines) : undefined;
}

export function manualAllows(actions: ManualAction[], kind: string, prior: QualityResult, price?: number, plan?: QualityGroup) {
  if (kind === 'add') return actions.includes('add');
  if (kind === 'mirror' || kind === 'support-reduction') return actions.includes('reduce');
  if (kind !== 'close' || !price || price <= 0 || !Number.isFinite(price)) return false;
  const guard = manualGuard(actions, prior, plan);
  if (guard && price <= guard) return true;
  const pnl = (prior.realizedPnl ?? 0) + price * prior.remainingQuantity! - prior.remainingCost!;
  return Number.isFinite(pnl) && actions.includes(pnl > 0 ? 'profit' : 'loss');
}
