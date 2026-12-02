import { describe, expect, it } from 'vitest';
import { buildBtcPhaseLookup, createEntryPeriodSignal } from '../entryPeriodSignals';

const period = (start: number, end?: number, symbol = 'BTC', market = 'crypto') => {
  const signal = createEntryPeriodSignal(symbol, '2026-12-01', '进1', market)!;
  return { ...signal, timeMs: start, entryPeriod: { ...signal.entryPeriod, endTimeMs: end } };
};

describe('场外周期', () => {
  it('按原信号时间定位，起点进场，终点退场，直到下一次进场', () => {
    const lookup = buildBtcPhaseLookup([period(80), period(40, 59, 'BTC/USDT'), period(10, 20, 'BTCUSDT')]);
    expect([9, 10, 19, 20, 39, 40, 59, 80, 1e13].map(lookup))
      .toEqual(['—', '进场期', '进场期', '退场期', '退场期', '进场期', '退场期', '进场期', '进场期']);
  });

  it('缺少依据或遇到无效时间，返回空值，忽略同名股票和其他代币', () => {
    const lookup = buildBtcPhaseLookup([period(1, 2, 'WBTC'), period(3, 4, 'BTC', '美股')]);
    expect([1, 5, Infinity, NaN].map(lookup)).toEqual(['—', '—', '—', '—']);
    expect(buildBtcPhaseLookup([period(8, 7)])(9)).toBe('—');
    expect(buildBtcPhaseLookup([period(10, 20, 'BTC/USDT', '')])(12)).toBe('进场期');
  });

  it('新周期接替旧的开放周期，同一起点采用已记录的结束时间', () => {
    const lookup = buildBtcPhaseLookup([period(10), period(50, 60), period(50)]);
    expect([49, 50, 60].map(lookup)).toEqual(['进场期', '进场期', '退场期']);
  });
});
