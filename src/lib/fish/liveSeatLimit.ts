export const DEFAULT_LIVE_SEAT_LIMIT = 6;
export const FULL_LIVE_SEATS = '持仓已满，跳过自动开仓';

export interface LiveSeatConfig {
  revision: number;
  limit: number | null;
}

export interface LiveSeatStatus extends LiveSeatConfig {
  used: number | null;
}

export function validSeatLimit(value:unknown):value is number|null {
  return value===null || typeof value==='number' && Number.isSafeInteger(value) && value>0;
}
