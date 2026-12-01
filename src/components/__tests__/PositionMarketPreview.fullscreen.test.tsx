import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PositionMarketPreview } from '../PositionMarketPreview';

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
