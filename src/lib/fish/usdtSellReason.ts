import type { UsdtCampaignFill, UsdtLiveCampaign } from './usdtLiveCampaign';

const venueLabels = {
  manual: '手动卖出', stop: '币安手动止损成交', takeProfit: '币安手动止盈成交',
  trailing: '币安手动跟踪止损成交', liquidation: '币安强制平仓', adl: '币安自动减仓', settlement: '币安交割结算',
} as const;

export type UsdtVenueExit = keyof typeof venueLabels;
export type UsdtExitReceipt = { orderId: string; tradeId: string; at: number; source?: UsdtVenueExit; action?: string; signalAt?: number };

export function venueExitSource(clientId: string, type: string): UsdtVenueExit | undefined {
  if (clientId.startsWith('autoclose-')) return 'liquidation';
  if (clientId === 'adl_autoclose') return 'adl';
  if (clientId.startsWith('settlement_autoclose-')) return 'settlement';
  if (type === 'STOP' || type === 'STOP_MARKET') return 'stop';
  if (type === 'TAKE_PROFIT' || type === 'TAKE_PROFIT_MARKET') return 'takeProfit';
  if (type === 'TRAILING_STOP_MARKET') return 'trailing';
  if (['MARKET', 'LIMIT'].includes(type) && /^(ios|android|web)_/i.test(clientId)) return 'manual';
}

export function finalUsdtExit(live: UsdtLiveCampaign) {
  const fill = live.fills.at(-1);
  if (live.closedAt && live.quantity === '0' && fill?.action === 'reduce' && fill.at === live.closedAt) return fill;
}

export function withUsdtExitReceipt(live: UsdtLiveCampaign, receipt?: UsdtExitReceipt | null): UsdtLiveCampaign {
  const fill = finalUsdtExit(live);
  if (!receipt || !fill || receipt.tradeId !== fill.id || receipt.orderId !== fill.orderId || receipt.at !== fill.at) return live;
  const source = receipt.source && Object.prototype.hasOwnProperty.call(venueLabels, receipt.source) ? receipt.source : undefined;
  const action = /^(close|exchange-stop-close|managed-\d+|manual-\d+)$/.test(receipt.action ?? '') ? receipt.action : undefined;
  if (!action && !source) return live;
  return { ...live,
    ...(source && { venueExitByOrder: { ...live.venueExitByOrder, [fill.orderId]: source } }),
    ...(action && { actionByOrder: { ...live.actionByOrder, [fill.orderId]: action } }),
    ...(action === 'close' && Number.isSafeInteger(receipt.signalAt) && { signalAtByOrder: { ...live.signalAtByOrder, [fill.orderId]: receipt.signalAt! } }),
  };
}

type ExitSignal = { at: number; reason: string };

export function usdtSellReason(live: UsdtLiveCampaign, fill: UsdtCampaignFill, signal?: ExitSignal) {
  const action = live.actionByOrder?.[fill.orderId];
  const venue = live.venueExitByOrder?.[fill.orderId];
  if (venue === 'liquidation' || venue === 'adl' || venue === 'settlement') return venueLabels[venue];
  if (/^mirror(?::\d+)?$/.test(action ?? '')) return '镜像止盈';
  if (action === 'exchange-stop-close') return '保护单未能生效，执行器市价平仓';
  if (action?.startsWith('pre-buy-stop:')) return '买入前预保护止损触发';
  if (action?.startsWith('support-')) return '支撑线减仓';
  if (action?.startsWith('manual-') || venue === 'manual') return live.direction === 'short' ? '手动平空' : '手动卖出';
  if (venue && Object.prototype.hasOwnProperty.call(venueLabels, venue)) return venueLabels[venue];
  if (action === 'close') {
    return signal && signal.at === live.signalAtByOrder?.[fill.orderId] && signal.at >= live.openedAt && signal.at <= fill.at && signal.reason
      ? signal.reason : '策略信号平仓';
  }
  if (action?.startsWith('managed-')) {
    const checkpoint = live.management?.checkpoint;
    if (fill.orderId === finalUsdtExit(live)?.orderId && checkpoint?.status === 'closed' &&
      checkpoint.endTime != null && checkpoint.endTime >= live.openedAt && checkpoint.endTime <= fill.at) {
      return checkpoint.reason || '持仓监测平仓';
    }
    return fill.orderId === finalUsdtExit(live)?.orderId ? '持仓监测平仓' : '持仓监测减仓';
  }
  return '币安已成交，委托来源待核实';
}
