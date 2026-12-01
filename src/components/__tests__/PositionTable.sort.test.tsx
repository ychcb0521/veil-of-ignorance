import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PositionTable, PositionTableRow } from '../PositionTable';

it('sorts across position sources by signed raw values, keeps ties stable and missing values last', () => {
  const row = (symbol: string, pnl: number | null, ratio: number | null) =>
    <PositionTableRow key={symbol} label={symbol} long pnl={pnl} ratio={ratio} cells={{symbol}}/>;
  const table = (pnl: number) => <PositionTable>
    {[row('A', -2, null), row('B', pnl, 5.003)]}
    {[row('C', -2, 5.004), row('D', null, 0)]}
  </PositionTable>;
  const { rerender } = render(table(0));
  const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map(r => r.getAttribute('aria-label'));
  const amount = screen.getByRole('button', { name: '盈亏（回报率）' });
  const ratio = screen.getByRole('button', { name: '保证金比率' });
  expect(rows()).toEqual(['A', 'B', 'C', 'D']);
  fireEvent.click(amount);
  expect(rows()).toEqual(['B', 'A', 'C', 'D']);
  fireEvent.click(amount);
  expect(rows()).toEqual(['A', 'C', 'B', 'D']);
  rerender(table(-4));
  expect(rows()).toEqual(['B', 'A', 'C', 'D']);
  fireEvent.click(ratio);
  expect(rows()).toEqual(['C', 'B', 'D', 'A']);
  fireEvent.click(ratio);
  expect(rows()).toEqual(['D', 'B', 'C', 'A']);
  expect(ratio.closest('th')).toHaveAttribute('aria-sort', 'ascending');
});
