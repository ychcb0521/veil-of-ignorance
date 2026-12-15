import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createPositionChartPreview, PositionMarketPreview, usePositionMarketPreview } from '../PositionMarketPreview';

import { useReplayKlines } from '@/hooks/useReplayKlines';

vi.mock('@/hooks/useReplayKlines', () => ({
  useReplayKlines: vi.fn(() => ({ klines: [], loading: false, error: null, reload: vi.fn() })),
}));

vi.mock('@/components/journal/ReplayKlineChart', () => ({
  ReplayKlineChart: () => <canvas aria-label="K线" />,
}));

it.each([true, false])('放大、还原和 Esc 保留当前仓位图表与周期（实时 %s）', live => {
  const setInterval = vi.fn();
  const onClose = vi.fn();
  const market = { interval: '5m' as const, data: [{ time: 123, open: 1, close: 2, high: 3, low: 1, volume: 1 }],
    loading: false, error: null, step: 300000, through: 300000, currentPrice: 2, ticker: {}, pricePrecision: 2, reload: vi.fn(), setInterval };
  render(<PositionMarketPreview preview={{ symbol: 'ADAUSDT', at: 300000, live }} market={market} onClose={onClose} />);
  const chart = screen.getByLabelText('K线');
  for (const escape of [true, false]) {
    fireEvent.click(screen.getByRole('button', { name: '放大盘面' }));
    const restore = screen.getByRole('button', { name: '退出全屏' });
    expect(restore).toHaveAttribute('aria-pressed', 'true');
    expect(chart.closest('.fixed')).toHaveClass('inset-0');
    fireEvent.change(screen.getByLabelText('行情周期'), { target: { value: '15m' } });
    expect(setInterval).toHaveBeenCalledWith('15m');
    if (escape) fireEvent.keyDown(window, { key: 'Escape' });
    else fireEvent.click(restore);
    expect(screen.getByLabelText('K线')).toBe(chart);
    expect(chart.closest('.fixed')).toBeNull();
  }
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '关闭行情预览' }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('消化吸收模拟仓和币安实盘仓用点击时的行情，历史预览沿用回放时钟', () => {
  const symbol = 'STRKUSDT';
  const replayTime = Date.parse('2026-04-30T06:20:00+08:00');
  const source = { id: 'strk-signal', symbol, timeMs: Date.parse('2026-12-03T14:35:00+08:00') };
  const now = Date.parse('2026-12-03T19:59:19+08:00');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const quote = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ symbol }) } as Response);
  try {
    const instant = createPositionChartPreview({ symbol, source, instantPositionId: 'strk-paper' }, replayTime);
    const historical = createPositionChartPreview({ symbol }, replayTime);
    expect(instant).toMatchObject({ symbol, source, at: now, live: true });
    expect(createPositionChartPreview({ symbol, livePositionKey: 'STRKUSDT:LONG' }, replayTime))
      .toMatchObject({ at: now, live: true, livePositionKey: 'STRKUSDT:LONG' });
    expect(historical).toMatchObject({ at: replayTime, live: false });
    expect(createPositionChartPreview({ symbol }, 0)).toMatchObject({ at: now, live: true });

    const chart = renderHook(({ preview }) => usePositionMarketPreview(preview, '5m'), { initialProps: { preview: instant } });
    const lastClose = Date.parse('2026-12-03T19:55:00+08:00');
    expect(chart.result.current.through).toBe(lastClose);
    expect(useReplayKlines).toHaveBeenLastCalledWith(symbol, expect.any(Number), lastClose - 1, '5m', source);
    chart.rerender({ preview: historical });
    expect(chart.result.current.through).toBe(replayTime);
    expect(useReplayKlines).toHaveBeenLastCalledWith(symbol, expect.any(Number), replayTime - 1, '5m', undefined);
    chart.unmount();
  } finally {
    quote.mockRestore();
    clock.mockRestore();
  }
});
