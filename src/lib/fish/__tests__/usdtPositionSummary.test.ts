// 【用户要求】2026-12-07 实盘持仓精简显示：加仓次数、即时几何仓位、盈亏比 b，与交易战役同口径。
import { expect, it } from 'vitest';
import { usdtPositionRiskPct, usdtPositionSummary } from '@/lib/fish/usdtPositionSummary';
import type { UsdtMirrorFill } from '@/lib/fish/usdtPositionMirror';

const fill = (orderId: string, action: UsdtMirrorFill['action'], qty: number, price: number, at = 0): UsdtMirrorFill =>
  ({ id: orderId + at, orderId, at, side: action === 'reduce' ? 'SELL' : 'BUY', price: String(price), quantity: String(qty), positionQuantity: String(qty), action });

it('只有首仓：M = 1，b = 浮动盈亏 ÷（首仓名义 × 3%）', () => {
  const s = usdtPositionSummary([fill('o', 'add', 100, 10)], 'long', -6, 3);
  expect(s).toMatchObject({ addCount: 0, geometric: 1, openingNotional: 1000 });
  expect(s.payoffRatio).toBeCloseTo(-0.2);
});

it('镜像减半后加仓一次：M =（1 − 0.5）×（1 + 50/50）= 1，b 计入镜像已实现', () => {
  const s = usdtPositionSummary([fill('o', 'add', 100, 10), fill('m', 'reduce', 50, 12, 1), fill('a', 'add', 50, 13, 2)], 'long', 10, 5);
  expect(s.addCount).toBe(1);
  expect(s.geometric).toBeCloseTo(1);
  expect(s.realized).toBeCloseTo(100);
  expect(s.payoffRatio).toBeCloseTo(110 / 50);
});

it('缺风险读数时 b 显示为空；没有方案按 3%', () => {
  expect(usdtPositionSummary([fill('o', 'add', 1, 10)], 'long', 1, null).payoffRatio).toBeNull();
  expect(usdtPositionRiskPct(undefined)).toBe(3);
});
it('uses the final fill inventory after an intervening sale',()=>{
 const s=usdtPositionSummary([fill('o','add',100,10),fill('a','add',100,11,1),fill('c','reduce',150,12,2),fill('b','add',50,13,3)],'long',0,5);
 expect(s.geometric).toBe(1);
});
