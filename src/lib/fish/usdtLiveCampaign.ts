import type { UsdtMirrorFill, UsdtMirrorHistory, UsdtMirrorSide } from './usdtPositionMirror';
import type { UsdtFollowStatus } from './usdtFollow';
import type { BinanceManualPosition } from './binanceManualMonitor';

export type UsdtCampaignFill = UsdtMirrorFill & {
  realized: number;
  commission: number;
  commissionAsset: string;
};

export interface UsdtLiveCampaign {
  symbol: string;
  positionSide: UsdtMirrorSide;
  direction: 'long' | 'short';
  asset: string;
  openedAt: number;
  closedAt?: number;
  quantity: string;
  executionLeverage?: number;
  fills: UsdtCampaignFill[];
  followId?: string;
  actionByOrder?: Record<string, string>;
  signalAtByOrder?: Record<string, number>;
  venueExitByOrder?: Record<string, import('./usdtSellReason').UsdtVenueExit>;
  /** 币安资金流水里不属于成交的收支（结算资产计）：资金费、强平清算费（负数为支出）。
   *  【用户要求】2026-12-07 FIGHT 战役 +2.30 与币安 −2.48 不一致：币安已实现盈亏另扣了强平清算费和资金费。旧执行端不带此项。 */
  lossIncome?: {id:string;at:number;amount:string;kind:string;ambiguous?:true}[];
  lossOrigins?:Record<string,{client:string;parentId?:string;origin?:'manual'|'automatic'}>;
  venueIncome?: { funding: number; liquidationFee: number };
  management?: Pick<BinanceManualPosition, 'version' | 'monitor' | 'armedAt'> & {
    checkpoint?: import('./quality').QualityResult;
    exitReason?: string;
    selectedL0Pct?: number | null;
    switches?: import('./instantMonitorSwitchCheckpoint').InstantMonitorSwitch[];
  };
}

export interface UsdtCampaignBatch {
  observedAt: number;
  campaigns: UsdtLiveCampaign[];
  incomplete?: boolean;
}

export const usdtLiveCampaignId = (campaign: Pick<UsdtLiveCampaign, 'symbol' | 'positionSide' | 'direction'> &
  { fills: readonly Pick<UsdtCampaignFill, 'id' | 'orderId'>[] }) =>
  ['fish-instant-live', campaign.symbol, campaign.positionSide, campaign.direction, campaign.fills[0].id, campaign.fills[0].orderId].join('-');

export const isUsdtLiveCampaignId = (id?: string) => /^fish-instant-live-[A-Z0-9_]+-(?:BOTH|LONG|SHORT)-(?:long|short)-\d+-\d+$/.test(id ?? '');

export function findUsdtCampaignFollow(campaign: Pick<UsdtLiveCampaign, 'symbol'> & { fills: readonly Pick<UsdtCampaignFill, 'id' | 'orderId'>[] }, statuses: readonly UsdtFollowStatus[]) {
  const opening = campaign.fills[0];
  return opening && statuses.find(status => (status.market ?? status.symbol.replace(/\//g, '')) === campaign.symbol &&
    status.executions?.some(execution => execution.actionId === 'open' && execution.orderId === opening.orderId &&
      execution.fills.some(fill => fill.id === opening.id)));
}

export const isUsdtMirrorAction = (action?: string) => /^mirror(?::\d+)?$/.test(action ?? '');

export function confirmedUsdtPositionMirrorFills(history?: UsdtMirrorHistory, status?: UsdtFollowStatus) {
  const confirmed = new Map<string, number>();
  if (!history?.openedAt || history.issue || !status?.executions) return confirmed;
  const reductions = new Map(history.fills.filter(fill => fill.action === 'reduce' && fill.side === 'SELL')
    .map(fill => [fill.id, fill.orderId]));
  for (const order of status.executions) {
    if (order.side !== 'SELL' || !isUsdtMirrorAction(order.actionId)) continue;
    for (const fill of order.fills) {
      if (reductions.get(fill.id) === order.orderId) confirmed.set(fill.id, fill.realized);
    }
  }
  return confirmed;
}

/** A Binance order can have multiple fills. Attribute it only after matching an actual fill ID. */
export function withUsdtOrderActions(campaign: UsdtLiveCampaign, statuses: readonly UsdtFollowStatus[]): UsdtLiveCampaign {
  const linked = findUsdtCampaignFollow(campaign, statuses);
  const status = linked ?? statuses.find(row => row.id === usdtLiveCampaignId(campaign));
  if (!status || campaign.followId && campaign.followId !== status.id) return campaign;
  const orders = new Map<string, Set<string>>();
  for (const fill of campaign.fills) {
    const ids = orders.get(fill.orderId) ?? new Set<string>();
    ids.add(fill.id);
    orders.set(fill.orderId, ids);
  }
  const matched = (status.executions ?? []).filter(order => order.fills.some(fill => orders.get(order.orderId)?.has(fill.id)));
  if (!matched.length) return campaign;
  const actions = { ...campaign.actionByOrder };
  const times = { ...campaign.signalAtByOrder };
  for (const order of matched) {
    if (order.actionId.startsWith('binance:') && actions[order.orderId] && !actions[order.orderId].startsWith('binance:')) continue;
    actions[order.orderId] = isUsdtMirrorAction(order.actionId) ? 'mirror' : order.actionId;
    if (order.actionId === 'close' && Number.isSafeInteger(order.signalAt)) times[order.orderId] = order.signalAt!;
  }
  return { ...campaign, ...(linked && Number.isInteger(linked.executionLeverage) && linked.executionLeverage! > 0 ? {executionLeverage:linked.executionLeverage} : {}), ...(linked && linked.id !== usdtLiveCampaignId(campaign) ? { followId: linked.id } : {}),
    actionByOrder: actions, ...(Object.keys(times).length && {signalAtByOrder:times}) };
}

export function usdtCampaignAmounts(campaign: UsdtLiveCampaign) {
  let realized = 0;
  const fees = new Map<string, number>();
  for (const fill of campaign.fills) {
    realized += fill.realized;
    fees.set(fill.commissionAsset, (fees.get(fill.commissionAsset) ?? 0) + fill.commission);
  }
  const funding = campaign.venueIncome?.funding ?? 0, liquidationFee = campaign.venueIncome?.liquidationFee ?? 0;
  return { realized, fees, funding, liquidationFee, net: [...fees].every(([asset, amount]) => asset === campaign.asset || amount === 0)
    ? realized - (fees.get(campaign.asset) ?? 0) + funding + liquidationFee : null };
}
