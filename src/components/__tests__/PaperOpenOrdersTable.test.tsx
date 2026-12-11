import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PaperOpenOrdersTable, type PaperOrder } from '../PaperOpenOrdersTable';
import type { PendingOrder } from '@/types/trading';

const rule = {
  key: 'risk-01', at: 100, symbol: 'RIVERUSDT', kind: 'stop' as const, price: 1.25,
  label: 'DBL-5 已确认触价止损', quantity: 32,
};

function ticket(id: string, type: PendingOrder['type']): PaperOrder {
  const order: PendingOrder = {
    id, type, side: 'LONG', price: 1, stopPrice: 2, quantity: 5, leverage: 20,
    marginMode: 'isolated', status: 'PENDING', createdAt: 50,
  };
  return { symbol: 'RIVERUSDT', order, badges: null, quantityDetail: null, cancel: vi.fn(), amend: vi.fn() };
}

describe('模拟当前委托', () => {
  it.each(['pre-armed','monitor'] as const)('shows the exact AKE mirror trigger in the table and dialog (%s)', source=>{
    const condition={key:'ake-protection',at:1796994945144,symbol:'AKEUSDT',kind:'mirror' as const,
      price:.0006192025,quantity:483330.84038612805,
      label:source==='pre-armed'?'模拟预挂 · 按合约成交价触发':'监测条件 · 未生成模拟预挂',
      mirrorSource:source};
    render(<PaperOpenOrdersTable tickets={[]} conditions={[condition]}/>);
    const row=screen.getByRole('button',{name:'查看保护'}).closest('tr')!;
    expect(within(row).getByText('≥ 0.0006192025')).toBeInTheDocument();
    expect(within(row).queryByText('≥ 0.0006192')).toBeNull();
    expect(within(row).getByText(source==='pre-armed'?'已模拟预挂':'监测条件')).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button',{name:'查看保护'}));
    const dialog=within(screen.getByRole('dialog'));
    expect(dialog.getByText('0.0006192025')).toBeInTheDocument();
    expect(dialog.queryByText('0.0006192')).toBeNull();
  });

  it('在条件委托中查看当前保护，全撤只处理该分类中的模拟挂单', async () => {
    const basic = ticket('limit', 'LIMIT');
    const conditional = ticket('trigger', 'CONDITIONAL');
    render(<PaperOpenOrdersTable tickets={[basic, conditional]} conditions={[rule]}/>);
    fireEvent.click(screen.getByRole('button', {name: '条件委托(2)'}));
    const row = screen.getByRole('button', {name: '查看保护'}).closest('tr')!;
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(row).getByRole('button', {name: '查看保护'}));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(rule.label)).toBeTruthy();
    fireEvent.keyDown(dialog, {key: 'Escape'});
    fireEvent.click(screen.getByRole('button', {name: '全撤'}));
    fireEvent.click(screen.getByRole('button', {name: '确认撤单'}));
    await waitFor(() => expect(conditional.cancel).toHaveBeenCalledTimes(1));
    expect(basic.cancel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: '查看保护'})).toBeTruthy();
  });

  it('基础单的改单提交价格和数量，已变化的委托禁止提交', async () => {
    const basic = ticket('limit', 'LIMIT');
    const view = render(<PaperOpenOrdersTable tickets={[basic]} conditions={[]}/>);
    fireEvent.click(screen.getByRole('button', {name: '修改价格 RIVERUSDT'}));
    fireEvent.change(screen.getByLabelText('委托价格'), {target: {value: '1.25'}});
    fireEvent.change(screen.getByLabelText('委托总数量'), {target: {value: '4'}});
    fireEvent.click(screen.getByRole('button', {name: '确认修改'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(basic.amend).toHaveBeenCalledWith(1.25, 4);
    fireEvent.click(screen.getByRole('button', {name: '修改数量 RIVERUSDT'}));
    view.rerender(<PaperOpenOrdersTable tickets={[]} conditions={[]}/>);
    expect((screen.getByRole('button', {name: '确认修改'}) as HTMLButtonElement).disabled).toBe(true);
  });
});
