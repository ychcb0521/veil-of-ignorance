import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LiveOpenOrdersTable } from '@/components/LiveOpenOrdersTable';
import {
  assertSystemOrderMutable,
  classifyUsdtExitOrder,
  evaluateTightestStopWithManual,
  isSystemUsdtOrder,
  MANUAL_EXCHANGE_STOP_PRIORITY_VERSION,
} from '../usdtManualExchangeOrders';
import { usdtSellReason, venueExitSource } from '../usdtSellReason';
import type { UsdtOpenOrder } from '../usdtOpenOrders';
import type { UsdtMirrorPosition } from '../usdtPositionMirror';
import type { UsdtLiveCampaign } from '../usdtLiveCampaign';

const basePosition: UsdtMirrorPosition = {
  symbol: 'PONSUSDT',
  positionSide: 'BOTH',
  direction: 'long',
  quantity: '5000',
  entryPrice: '0.1116',
  markPrice: '0.1120',
  unrealizedPnl: '2.00',
  updatedAt: 1000,
};

const mkOrder = (overrides: Partial<UsdtOpenOrder>): UsdtOpenOrder => ({
  source: 'algo',
  symbol: 'PONSUSDT',
  id: '9001',
  clientOrderId: 'ios_manual_sl_1',
  type: 'STOP_MARKET',
  side: 'SELL',
  positionSide: 'BOTH',
  status: 'NEW',
  trigger: '0.1105',
  workingType: 'MARK_PRICE',
  closePosition: true,
  reduceOnly: true,
  updatedAt: 1000,
  ...overrides,
});

describe('manual-exchange-stop-priority-v1：币安手动止损/止盈纳入就近止损体系', () => {
  it('1. 严格通过 clientOrderId 前缀区分系统托管单（veil-）与币安手动单，并拦截任何自动撤改手动单行为', () => {
    expect(isSystemUsdtOrder('veil-abc123')).toBe(true);
    expect(isSystemUsdtOrder('ios_123456')).toBe(false);
    expect(isSystemUsdtOrder('web_manual_sl')).toBe(false);
    expect(isSystemUsdtOrder(undefined)).toBe(false);

    expect(() => assertSystemOrderMutable('veil-abc123')).not.toThrow();
    expect(() => assertSystemOrderMutable('ios_123456', '自动撤单')).toThrow(/禁止操作币安手动委托/);

    const manualSl = classifyUsdtExitOrder(mkOrder({ id: '1', clientOrderId: 'ios_1', type: 'STOP_MARKET', trigger: '0.1105' }), {
      symbol: 'PONSUSDT', direction: 'long', positionSide: 'BOTH', quantity: 5000, entryPrice: 0.1116,
    })!;
    expect(manualSl).toMatchObject({ origin: 'manual', kind: 'stop', label: '币安手动止损', coversFullPosition: true });

    const manualTp = classifyUsdtExitOrder(mkOrder({ id: '2', clientOrderId: 'web_2', type: 'TAKE_PROFIT_MARKET', trigger: '0.1250' }), {
      symbol: 'PONSUSDT', direction: 'long', positionSide: 'BOTH', quantity: 5000, entryPrice: 0.1116,
    })!;
    expect(manualTp).toMatchObject({ origin: 'manual', kind: 'take-profit', label: '币安手动止盈' });

    const sysSl = classifyUsdtExitOrder(mkOrder({ id: '3', clientOrderId: 'veil-sys-1', type: 'STOP_MARKET', trigger: '0.1091' }), {
      symbol: 'PONSUSDT', direction: 'long', positionSide: 'BOTH', quantity: 5000, entryPrice: 0.1116,
    })!;
    expect(sysSl).toMatchObject({ origin: 'system', kind: 'stop', label: '系统托管止损' });
  });

  it('2. P_manual >= P_sys：手动止损优先为当前生效保护；全仓覆盖时不挂更宽冗余单，部分覆盖时保留系统兜底', () => {
    const fullManual = classifyUsdtExitOrder(mkOrder({ trigger: '0.1105', closePosition: true }), {
      symbol: 'PONSUSDT', direction: 'long', positionSide: 'BOTH', quantity: 5000, entryPrice: 0.1116,
    })!;
    const resFull = evaluateTightestStopWithManual({
      systemPrice: 0.1091,
      manualStops: [fullManual],
      direction: 'long',
      entryPrice: 0.1116,
    });
    expect(resFull.version).toBe(MANUAL_EXCHANGE_STOP_PRIORITY_VERSION);
    expect(resFull.winner).toBe('manual');
    expect(resFull.effectivePrice).toBe(0.1105);
    expect(resFull.skipSystemOrder).toBe(true);
    expect(resFull.rankedStops[0]).toMatchObject({ origin: 'manual', effective: true, price: 0.1105 });

    // 部分仓位手动止损：虽优先触发，但系统仍须保留对剩余仓位的兜底止损
    const partialManual = classifyUsdtExitOrder(mkOrder({ trigger: '0.1105', closePosition: false, quantity: '2000' }), {
      symbol: 'PONSUSDT', direction: 'long', positionSide: 'BOTH', quantity: 5000, entryPrice: 0.1116,
    })!;
    const resPartial = evaluateTightestStopWithManual({
      systemPrice: 0.1091,
      manualStops: [partialManual],
      direction: 'long',
      entryPrice: 0.1116,
    });
    expect(resPartial.winner).toBe('manual');
    expect(resPartial.skipSystemOrder).toBe(false);
  });

  it('3. P_sys > P_manual：行情上涨后模板止损严格高于手动止损时，系统正常抬升保护且不撤手动单', () => {
    const manual = classifyUsdtExitOrder(mkOrder({ trigger: '0.1105', closePosition: true }), {
      symbol: 'PONSUSDT', direction: 'long', positionSide: 'BOTH', quantity: 5000, entryPrice: 0.1116,
    })!;
    const res = evaluateTightestStopWithManual({
      systemPrice: 0.1135,
      manualStops: [manual],
      direction: 'long',
      entryPrice: 0.1116,
    });
    expect(res.winner).toBe('system');
    expect(res.effectivePrice).toBe(0.1135);
    expect(res.skipSystemOrder).toBe(false);
    expect(res.rankedStops[0]).toMatchObject({ origin: 'system', effective: true, price: 0.1135 });
    expect(res.rankedStops[1]).toMatchObject({ origin: 'manual', effective: false, price: 0.1105 });
  });

  it('4. 用户撤销手动止损后，立即回落由系统模板止损 P_sys 接管保护（不裸奔）', () => {
    const res = evaluateTightestStopWithManual({
      systemPrice: 0.1091,
      manualStops: [],
      direction: 'long',
      entryPrice: 0.1116,
    });
    expect(res.winner).toBe('system');
    expect(res.effectivePrice).toBe(0.1091);
    expect(res.skipSystemOrder).toBe(false);
  });

  it('5. 币安手动止损 / 手动止盈成交退出原因精确归类', () => {
    expect(venueExitSource('ios_sl_1', 'STOP_MARKET')).toBe('stop');
    expect(venueExitSource('web_tp_1', 'TAKE_PROFIT_MARKET')).toBe('takeProfit');
    expect(venueExitSource('android_tr_1', 'TRAILING_STOP_MARKET')).toBe('trailing');

    const fill = { realized:0,commission:0,commissionAsset:'USDT',id: 'f1', orderId: 'o1', at: 2000, side: 'SELL' as const, price: '0.1105', quantity: '5000', positionQuantity: '0', action: 'reduce' as const };
    const baseLive = { symbol: 'PONSUSDT', positionSide: 'BOTH' as const, direction: 'long' as const, openedAt: 1000, closedAt: 2000, quantity: '0', fills: [fill] } as unknown as UsdtLiveCampaign;
    expect(usdtSellReason({ ...baseLive, venueExitByOrder: { o1: 'stop' } }, fill)).toBe('币安手动止损成交');
    expect(usdtSellReason({ ...baseLive, venueExitByOrder: { o1: 'takeProfit' } }, fill)).toBe('币安手动止盈成交');
    expect(usdtSellReason({ ...baseLive, venueExitByOrder: { o1: 'trailing' } }, fill)).toBe('币安手动跟踪止损成交');
  });

  it('6. 前端「当前委托 → 查看保护」置顶标注「手动优先 · 当前生效」并展示距开仓价幅度', () => {
    const manualOrder = mkOrder({ id: '9001', clientOrderId: 'ios_manual_sl', trigger: '0.1105', closePosition: true });
    const systemOrder = mkOrder({ id: '9002', clientOrderId: 'veil-sys-sl', trigger: '0.1091', closePosition: true });
    render(
      <LiveOpenOrdersTable
        orders={[manualOrder, systemOrder]}
        positions={[basePosition]}
        status=""
        stale={false}
        targetFor={() => undefined}
        refresh={vi.fn()}
      />,
    );
    expect(screen.getByText('手动优先 · 当前生效')).toBeInTheDocument();
    expect(screen.getByText('系统托管')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: '查看保护' });
    fireEvent.click(buttons[0]);
    expect(screen.getByText(/币安手动委托 · 纳入就近止损保护体系/)).toBeInTheDocument();
    expect(screen.getByText(/★ 手动优先 · 当前生效/)).toBeInTheDocument();
    expect(screen.getAllByText(/-0\.99%/).length).toBeGreaterThanOrEqual(2);
  });
});
