import type { InstantMonitorSettings } from './instantMonitorSettings';
import type { QualityResult } from './quality';
import type { QualityAdditionFill, QualityReductionFill } from './qualityAddition';
import type { QualityMirrorFill } from './qualityMirror';
import type { UsdtFollowAction, UsdtFollowStatus } from './usdtFollow';
import type { UsdtFollowMonitorBasis } from './usdtFollowMonitorBasis';
import type { QualitySample } from './quality';

export const BINANCE_MANUAL_MONITOR_VERSION = 'binance-manual-monitor-v1' as const;
export const MANAGED_MINUTE = 60_000;
export const MANAGED_CLOSE_GRACE = 1000;

export interface BinanceManualAnchor {
  symbol: string;
  positionSide: 'LONG' | 'BOTH';
  openedAt: number;
  openingTradeId: string;
  openingOrderId: string;
}

export interface BinanceManualPosition {
  version: typeof BINANCE_MANUAL_MONITOR_VERSION;
  anchor: BinanceManualAnchor;
  monitor: InstantMonitorSettings;
  armedAt: number;
  /** First monitored minute after explicitly starting from the current exchange balance. */
  monitoringFrom?: number;
  realizedBefore?: number;
  mappingOnly?: true;
  selectionRevision?: number;
  entryPrice: number;
  entryQuantity: number;
  revision: number;
  planEpoch?: number;
  /** The executor follows the exchange-native mirror child by its original order ID. */
  exchangeMirror?: 'exchange-mirror-fill-v1';
  followBasis?: UsdtFollowMonitorBasis;
  followSample?: Pick<QualitySample, 'groups' | 'readings'> & { fish?: QualitySample['source']['fish'] };
  checkpoint?: QualityResult;
  exchangeReduction?: { at: number; quantity: number; entryPrice: number; realized: number };
  pending?: BinanceManualDecision;
}

export interface BinanceManualState {
  observedAt: number;
  mappingOnly?: { id: string; revision: number }[];
  positions: { position: BinanceManualPosition; status: UsdtFollowStatus }[];
}

export type BinanceManualDecision = {
  action: UsdtFollowAction;
  through: number;
  routeDecision?: QualityResult['routeDecision'];
  sellStageSwitches?: QualityResult['sellStageSwitches'];
  vetoStageSwitches?: QualityResult['vetoStageSwitches'];
} & (
  | { kind: 'add'; evidence: QualityAdditionFill }
  | { kind: 'mirror'; evidence: QualityMirrorFill }
  | { kind: 'support-reduction'; evidence: QualityReductionFill }
  | { kind: 'close'; reason: string; signalPrice?: number }
);

export const binanceManualId = (anchor: BinanceManualAnchor) =>
  ['fish-instant-live', anchor.symbol, anchor.positionSide, 'long', anchor.openingTradeId, anchor.openingOrderId].join('-');

export function initialBinanceManualCheckpoint(position: BinanceManualPosition, key = ''): QualityResult {
  if (position.checkpoint) return position.checkpoint;
  const { entryPrice, entryQuantity, armedAt, monitor, exchangeReduction } = position;
  const entryTime = position.followBasis?.effectiveAt ?? position.monitoringFrom ?? Math.ceil(position.anchor.openedAt / MANAGED_MINUTE) * MANAGED_MINUTE;
  const remainingQuantity = exchangeReduction?.quantity ?? entryQuantity;
  const averageEntryPrice = exchangeReduction?.entryPrice ?? entryPrice;
  return {
    status: 'open', key, sampleId: binanceManualId(position.anchor), groupId: monitor.plan.id,
    evaluatedAt: armedAt, entryPrice, entryTime, endPrice: entryPrice,
    endTime: Math.max(entryTime, Math.ceil(Math.max(armedAt, exchangeReduction?.at ?? 0) / MANAGED_MINUTE) * MANAGED_MINUTE),
    initialNotional: entryPrice * entryQuantity, remainingQuantity, remainingCost: averageEntryPrice * remainingQuantity,
    averageEntryPrice, realizedPnl: exchangeReduction?.realized ?? 0, followBasis: position.followBasis,
  };
}
