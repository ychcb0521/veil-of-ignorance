import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ReplayDeskPanels, useReplayDeskVisibility } from '../ReplayDeskPanels';

function Desk({symbol}: {symbol: string | null}) {
  const [expanded, setExpanded] = useReplayDeskVisibility(symbol);
  return <ReplayDeskPanels expanded={expanded} onToggle={() => setExpanded(value => !value)}
    ticker="24h 最低" desk="K线图" positions="仓位"/>;
}

it('keeps a restored chart folded until requested and respects the toggle across symbol changes', () => {
  const view = render(<Desk symbol="RIVERUSDT"/>);
  expect(screen.getByText('K线图')).not.toBeVisible();
  expect(screen.getByText('24h 最低')).toBeVisible();
  expect(screen.getByText('仓位')).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name:'展开盘面'}));
  expect(screen.getByText('K线图')).toBeVisible();
  view.rerender(<Desk symbol="LDOUSDT"/>);
  fireEvent.click(screen.getByRole('button', {name:'折叠盘面'}));
  view.rerender(<Desk symbol={null}/>);
  view.rerender(<Desk symbol="RIVERUSDT"/>);
  expect(screen.getByText('K线图')).not.toBeVisible();
});
