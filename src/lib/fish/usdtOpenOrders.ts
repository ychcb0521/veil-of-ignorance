/** Quantities, prices and IDs remain in the exchange's decimal representation. */
export interface UsdtOpenOrder {
  source: 'regular' | 'algo';
  symbol: string;
  id: string;
  clientOrderId?: string;
  type: string;
  side: 'BUY' | 'SELL';
  positionSide: string;
  status: string;
  price?: string;
  trigger?: string;
  workingType?: string;
  callbackRate?: string;
  quantity?: string;
  executed?: string;
  closePosition: boolean;
  reduceOnly: boolean;
  takeProfit?: string;
  stopLoss?: string;
  timeInForce?: string;
  createdAt?: number;
  updatedAt: number;
}
export interface UsdtOpenOrderChange {
  order: Pick<UsdtOpenOrder, 'source' | 'symbol' | 'id' | 'updatedAt' | 'type' | 'side'>;
  action: { kind: 'cancel' } | { kind: 'limit'; price: string; quantity: string };
}
export interface UsdtOpenOrderSnapshot { observedAt: number; orders: UsdtOpenOrder[] }
