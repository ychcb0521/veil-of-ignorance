export const COOLDOWN_SKIP = '冷静期跳过';
export const COOLDOWN_MS = 30 * 60_000;

export interface CooldownCapture {
  id: string;
  campaign: string;
  capturedAt: number;
}
export interface CooldownPeriod {
  id: string;
  symbol: string;
  reason: string;
  closedAt: number;
  expiresAt: number;
  releasedAt?: number;
  orderId: string;
  tradeId: string;
  fills: { id: string; at: number; price: string; quantity: string }[];
  captures: CooldownCapture[];
}
export interface CooldownStatus {
  revision: number;
  periods: CooldownPeriod[];
}
export const cooldownActive = (p: CooldownPeriod, at: number) =>
  p.closedAt <= at && at < p.expiresAt && (p.releasedAt === undefined || at < p.releasedAt);
