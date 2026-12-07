import { describe, expect, it } from 'vitest';
import { usdtPositionLeverage } from '@/lib/fish/usdtPositionMirror';

const base = { quantity: '100', markPrice: '1.7' };
describe('usdtPositionLeverage', () => {
  it('uses the executor-reported leverage when present', () => {
    expect(usdtPositionLeverage({ ...base, leverage: 7, positionInitialMargin: '1' })).toBe(7);
  });
  it('derives leverage from notional ÷ initial margin when /fapi/v3 omits it', () => {
    expect(usdtPositionLeverage({ ...base, notional: '-170.42', positionInitialMargin: '34.084' })).toBe(5);
    expect(usdtPositionLeverage({ ...base, positionInitialMargin: '17' })).toBe(10);
  });
  it('returns undefined when margin is missing or the ratio is not near an integer', () => {
    expect(usdtPositionLeverage(base)).toBeUndefined();
    expect(usdtPositionLeverage({ ...base, positionInitialMargin: '0' })).toBeUndefined();
    expect(usdtPositionLeverage({ ...base, positionInitialMargin: '68' })).toBeUndefined();
  });
});
