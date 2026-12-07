// 【用户要求】2026-12-07 开仓前按维持保证金率算强平距离；不大于止损距离 + 0.5% 时自动降杠杆。
import { expect, it } from 'vitest';
import { liquidationDistance, liquidationSafeLeverage } from '@/lib/fish/usdtLiquidationGuard';
import { usdtCampaignAmounts, type UsdtLiveCampaign } from '@/lib/fish/usdtLiveCampaign';

it('FIGHT：20 倍、维持保证金率 2.5%、止损 3% → 降到 16 倍', () => {
  expect(liquidationDistance(20, 0.025)).toBeCloseTo(0.025);
  expect(liquidationSafeLeverage(20, 0.025, 0.03)).toBe(16);
  expect(liquidationDistance(16, 0.025)).toBeGreaterThan(0.035);
});

it('已足够安全时不改；没有止损距离时不改；1 倍也不够时返回 0', () => {
  expect(liquidationSafeLeverage(5, 0.01, 0.03)).toBe(5);
  expect(liquidationSafeLeverage(20, 0.025, undefined)).toBe(20);
  expect(liquidationSafeLeverage(20, 0.6, 0.5)).toBe(0);
  expect(() => liquidationSafeLeverage(20, NaN, 0.03)).toThrow();
});

it('战役已实现盈亏计入资金费与强平清算费；旧执行端不带此项时照旧', () => {
  const fill = { id: '1', orderId: '1', at: 1, side: 'SELL', price: '1', quantity: '1', positionQuantity: '1', action: 'reduce', realized: 2.77, commission: 0.47, commissionAsset: 'USDT' } as const;
  const campaign = { symbol: 'FIGHTUSDT', positionSide: 'BOTH', direction: 'long', asset: 'USDT', openedAt: 0, quantity: '0', fills: [fill] } as UsdtLiveCampaign;
  expect(usdtCampaignAmounts(campaign).net).toBeCloseTo(2.30);
  const settled = usdtCampaignAmounts({ ...campaign, venueIncome: { funding: -0.02, liquidationFee: -4.76 } });
  expect(settled.net).toBeCloseTo(-2.48);
  expect(settled).toMatchObject({ funding: -0.02, liquidationFee: -4.76 });
});
