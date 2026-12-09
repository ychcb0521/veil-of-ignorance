/**
 * 【用户要求】2026-12-09 manual-exchange-stop-priority-v1：
 * 币安实盘手动止损 / 手动止盈委托纳入「就近止损」与策略保护体系（手动优先）。
 *
 * 铁律：
 * - 通过 clientOrderId / clientAlgoId 前缀（`veil-`）严格区分「系统托管单」与「币安手动单」；
 * - 任何情况下，系统与执行器严禁自动撤销、修改或覆盖币安手动单；
 * - 多仓就近止损：
 *   - P_manual >= P_sys：币安手动止损优先为当前生效保护；若手动单覆盖全仓（closePosition 或 quantity >= 持仓量），系统不重复挂更宽的冗余单；若仅覆盖部分仓位，系统保留 P_sys 保护剩余仓位且不干扰手动单；
 *   - P_sys > P_manual：行情上涨导致模板止损抬升至严格高于手动止损时，系统正常挂出/抬升 P_sys 托管止损单继续锁利，仍不撤销用户手动单；
 *   - 用户撤销手动止损后，下一轮同步检测到手动止损消失，立即无缝恢复/补挂系统模板原生止损单 P_sys。
 */
import type { UsdtOpenOrder } from './usdtOpenOrders';

export const MANUAL_EXCHANGE_STOP_PRIORITY_VERSION = 'manual-exchange-stop-priority-v1' as const;
export const SYSTEM_USDT_CLIENT_ORDER_PREFIX = 'veil-' as const;

export type UsdtExitOrderOrigin = 'system' | 'manual';
export type UsdtExitOrderKind = 'stop' | 'take-profit' | 'trailing-stop' | 'limit-exit';

export interface ClassifiedUsdtExitOrder {
  id: string;
  symbol: string;
  origin: UsdtExitOrderOrigin;
  kind: UsdtExitOrderKind;
  label: string;
  type: string;
  side: 'BUY' | 'SELL';
  positionSide: string;
  triggerPrice?: number;
  limitPrice?: number;
  quantity?: number;
  closePosition: boolean;
  reduceOnly: boolean;
  workingType?: string;
  clientOrderId?: string;
  coversFullPosition: boolean;
  distanceFromEntryPct?: number;
}

export interface TightestStopPriorityResult {
  version: typeof MANUAL_EXCHANGE_STOP_PRIORITY_VERSION;
  winner: 'manual' | 'system' | 'none';
  effectivePrice?: number;
  systemPrice?: number;
  activeManualStop?: ClassifiedUsdtExitOrder;
  /** True when a full-coverage manual stop already sits at or above P_sys (no looser redundant system stop needed). */
  skipSystemOrder: boolean;
  /** Ranked active stop lines (tightest first; manual wins ties). */
  rankedStops: {
    origin: UsdtExitOrderOrigin;
    label: string;
    price: number;
    effective: boolean;
    closePosition?: boolean;
    quantity?: number;
    distanceFromEntryPct?: number;
    orderId?: string;
  }[];
}

/** 严格识别系统托管单（执行器下发的全部订单均带 `veil-` 前缀）。 */
export function isSystemUsdtOrder(clientOrderId?: string | null): boolean {
  return typeof clientOrderId === 'string' && clientOrderId.startsWith(SYSTEM_USDT_CLIENT_ORDER_PREFIX);
}

/** 仅允许对系统托管单执行自动撤单/轮换；对手动单直接抛错拦截。 */
export function assertSystemOrderMutable(clientOrderId?: string | null, context = '自动撤改单'): void {
  if (!isSystemUsdtOrder(clientOrderId)) {
    throw new Error(`安全拦截：${context}禁止操作币安手动委托（clientOrderId=${clientOrderId ?? '无'}）`);
  }
}

const STOP_TYPES = new Set(['STOP_MARKET', 'STOP']);
const TP_TYPES = new Set(['TAKE_PROFIT_MARKET', 'TAKE_PROFIT']);
const TRAILING_TYPES = new Set(['TRAILING_STOP_MARKET']);

export function isExitOrderForPosition(
  order: Pick<UsdtOpenOrder, 'symbol' | 'side' | 'positionSide' | 'type' | 'status' | 'reduceOnly' | 'closePosition'>,
  position: { symbol: string; direction: 'long' | 'short'; positionSide?: string },
): boolean {
  if (order.symbol !== position.symbol) return false;
  if (!['NEW', 'PARTIALLY_FILLED'].includes(order.status)) return false;
  const expectedSide = position.direction === 'long' ? 'SELL' : 'BUY';
  if (order.side !== expectedSide) return false;
  if (position.positionSide && position.positionSide !== 'BOTH' && order.positionSide !== 'BOTH' && order.positionSide !== position.positionSide) {
    return false;
  }
  const isConditionalExit = STOP_TYPES.has(order.type) || TP_TYPES.has(order.type) || TRAILING_TYPES.has(order.type);
  return isConditionalExit || order.reduceOnly || order.closePosition || (position.positionSide !== undefined && position.positionSide !== 'BOTH');
}

function finitePositive(value?: string | number | null): number | undefined {
  if (value == null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function classifyUsdtExitOrder(
  order: Pick<UsdtOpenOrder, 'id' | 'symbol' | 'side' | 'positionSide' | 'type' | 'status' | 'price' | 'trigger' | 'quantity' | 'closePosition' | 'reduceOnly' | 'workingType' | 'clientOrderId'>,
  position: { symbol: string; direction: 'long' | 'short'; positionSide?: string; quantity?: number; entryPrice?: number },
): ClassifiedUsdtExitOrder | undefined {
  if (!isExitOrderForPosition(order, position)) return undefined;
  const origin: UsdtExitOrderOrigin = isSystemUsdtOrder(order.clientOrderId) ? 'system' : 'manual';
  const triggerPrice = finitePositive(order.trigger);
  const limitPrice = finitePositive(order.price);
  const quantity = finitePositive(order.quantity);
  const posQty = position.quantity;
  const coversFullPosition = order.closePosition === true
    || (posQty != null && posQty > 0 && quantity != null && quantity >= posQty * (1 - 1e-9));

  let kind: UsdtExitOrderKind;
  if (STOP_TYPES.has(order.type)) kind = 'stop';
  else if (TP_TYPES.has(order.type)) kind = 'take-profit';
  else if (TRAILING_TYPES.has(order.type)) kind = 'trailing-stop';
  else kind = 'limit-exit';

  const label = origin === 'manual'
    ? kind === 'stop' ? '币安手动止损'
      : kind === 'take-profit' ? '币安手动止盈'
      : kind === 'trailing-stop' ? '币安手动跟踪止损'
      : '币安手动平仓限价'
    : kind === 'stop' ? '系统托管止损'
      : kind === 'take-profit' ? '系统托管止盈'
      : kind === 'trailing-stop' ? '系统托管跟踪止损'
      : '系统镜像止盈';

  const referencePrice = triggerPrice ?? limitPrice;
  const entry = position.entryPrice;
  const distanceFromEntryPct = referencePrice != null && entry != null && entry > 0
    ? ((referencePrice - entry) / entry) * 100
    : undefined;

  return {
    id: order.id,
    symbol: order.symbol,
    origin,
    kind,
    label,
    type: order.type,
    side: order.side,
    positionSide: order.positionSide,
    triggerPrice,
    limitPrice,
    quantity,
    closePosition: order.closePosition,
    reduceOnly: order.reduceOnly,
    workingType: order.workingType,
    clientOrderId: order.clientOrderId,
    coversFullPosition,
    distanceFromEntryPct,
  };
}

/**
 * 计算「就近止损」与手动优先级（多仓口径：触发价越高越紧；同价手动优先）。
 * 同样支持空仓口径（触发价越低越紧；同价手动优先）。
 */
export function evaluateTightestStopWithManual(input: {
  systemPrice?: number;
  systemLabel?: string;
  manualStops: readonly ClassifiedUsdtExitOrder[];
  direction?: 'long' | 'short';
  entryPrice?: number;
}): TightestStopPriorityResult {
  const direction = input.direction ?? 'long';
  const isTighterOrEqual = (a: number, b: number) => direction === 'long' ? a >= b - 1e-12 : a <= b + 1e-12;
  const isStrictlyTighter = (a: number, b: number) => direction === 'long' ? a > b + 1e-12 : a < b - 1e-12;
  const sortPrice = (a: number, b: number) => direction === 'long' ? b - a : a - b;

  const validManual = input.manualStops
    .filter(order => order.origin === 'manual' && (order.kind === 'stop' || order.kind === 'trailing-stop') && order.triggerPrice != null && order.triggerPrice > 0)
    .sort((a, b) => sortPrice(a.triggerPrice!, b.triggerPrice!) || Number(b.coversFullPosition) - Number(a.coversFullPosition));

  const sysPrice = finitePositive(input.systemPrice);
  const topManual = validManual[0];
  const entry = finitePositive(input.entryPrice);
  const dist = (p: number) => entry != null ? ((p - entry) / entry) * 100 : undefined;

  const ranked: TightestStopPriorityResult['rankedStops'] = [
    ...validManual.map(m => ({
      origin: 'manual' as const,
      label: m.label,
      price: m.triggerPrice!,
      effective: false,
      closePosition: m.closePosition,
      quantity: m.quantity,
      distanceFromEntryPct: m.distanceFromEntryPct ?? dist(m.triggerPrice!),
      orderId: m.id,
    })),
    ...(sysPrice != null ? [{
      origin: 'system' as const,
      label: input.systemLabel ?? '系统模板止损（v3）',
      price: sysPrice,
      effective: false,
      distanceFromEntryPct: dist(sysPrice),
    }] : []),
  ];

  // Tightest price first; manual beats system on ties.
  ranked.sort((a, b) => {
    const cmp = sortPrice(a.price, b.price);
    if (Math.abs(cmp) > 1e-12) return cmp;
    if (a.origin !== b.origin) return a.origin === 'manual' ? -1 : 1;
    return 0;
  });

  if (!topManual && sysPrice == null) {
    return { version: MANUAL_EXCHANGE_STOP_PRIORITY_VERSION, winner: 'none', skipSystemOrder: false, rankedStops: [] };
  }

  if (topManual && (sysPrice == null || isTighterOrEqual(topManual.triggerPrice!, sysPrice))) {
    if (ranked[0]) ranked[0].effective = true;
    // If ANY manual stop that is >= P_sys covers the full position, skip placing a looser redundant system stop.
    const fullCoveringManual = validManual.find(m => m.coversFullPosition && (sysPrice == null || isTighterOrEqual(m.triggerPrice!, sysPrice)));
    return {
      version: MANUAL_EXCHANGE_STOP_PRIORITY_VERSION,
      winner: 'manual',
      effectivePrice: topManual.triggerPrice!,
      systemPrice: sysPrice,
      activeManualStop: topManual,
      skipSystemOrder: !!fullCoveringManual,
      rankedStops: ranked,
    };
  }

  // System stop is strictly tighter than manual stop (or no manual stop exists).
  if (ranked[0]) ranked[0].effective = true;
  return {
    version: MANUAL_EXCHANGE_STOP_PRIORITY_VERSION,
    winner: 'system',
    effectivePrice: sysPrice!,
    systemPrice: sysPrice,
    activeManualStop: topManual && isStrictlyTighter(sysPrice!, topManual.triggerPrice!) ? topManual : undefined,
    skipSystemOrder: false,
    rankedStops: ranked,
  };
}
