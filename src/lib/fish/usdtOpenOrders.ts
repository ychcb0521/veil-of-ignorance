/** Quantities, prices and IDs remain in the exchange's decimal representation. */
export interface UsdtOpenOrder {
  source: 'regular' | 'algo';
  symbol: string;
  id: string;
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
  updatedAt: number;
}
export interface UsdtOpenOrderSnapshot { observedAt: number; orders: UsdtOpenOrder[] }
