import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { UsdtLivePositionCard } from '../UsdtLivePositionCard';
import { USDT_EXECUTION_SAFETY } from '@/lib/fish/usdtLiveEntry';

const position = { symbol: 'ZETAUSDT', positionSide: 'LONG', direction: 'long', quantity: '100', entryPrice: '1', markPrice: '1.1',
  unrealizedPnl: '10', marginMode: 'cross', leverage: 5, updatedAt: 900 } as any;
const opening = { id: 't1', orderId: 'o1', action: 'open', side: 'BUY', at: 900, price: 1, quantity: 100 };
const live = { histories: new Map(), openCampaigns: [{ symbol: 'ZETAUSDT', positionSide: 'LONG', direction: 'long', quantity: '100',
  openedAt: 900, fills: [opening], asset: 'USDT' }], management: { manualActions:1, positions: [], template: { templateId: 'x', name: '模板A', plan: {} }, adopt: vi.fn() },
  retryPositions: vi.fn() } as any;
const follow = { connected: true, paused: false, executionSafety: USDT_EXECUTION_SAFETY, controlRevision: 3, owner: 'u' } as any;

describe('启用策略托管', () => {
  it('opens the consent dialog', () => {
    render(<table><tbody><UsdtLivePositionCard position={position} live={live} follow={follow}/></tbody></table>);
    fireEvent.click(screen.getByText('启用策略托管'));
    expect(screen.getByText('确认托管这笔仓位')).toBeTruthy();
  });
});

describe('顶层托管确认框', () => {
  it('stays open when the position row unmounts during a sync blip, and adopts on confirm', async () => {
    const { UsdtAdoptionHost } = await import('../UsdtAdoptionDialog');
    const adopt = vi.fn().mockResolvedValue(undefined);
    const management = { ...live.management, adopt };
    const view = (shown: boolean) => <UsdtAdoptionHost follow={follow} management={management}>
      <table><tbody>{shown && <UsdtLivePositionCard position={position} live={{ ...live, management }} follow={follow}/>}</tbody></table>
    </UsdtAdoptionHost>;
    const { rerender } = render(view(true));
    fireEvent.click(screen.getByText('启用策略托管'));
    for(const name of ['亏损时全平','减仓','加仓','盈利时全平']) fireEvent.click(screen.getByLabelText(name));
    expect(screen.getByText('确认托管这笔仓位')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('加仓'));
    rerender(view(false));
    fireEvent.click(screen.getByText('确认托管这笔仓位'));
    await vi.waitFor(() => expect(adopt).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'ZETAUSDT', openedAt: 900 }), {...live.management.template,manualActions:['add']}, 3));
  });
});

it('changes multiple actions on the current manual template without changing the original',async()=>{
  const {InstantMonitorSwitchDialog}=await import('../InstantMonitorSwitchDialog');
  const submit=vi.fn(async()=>{});
  const current={...live.management.template,manualActions:['add','profit'] as ('add'|'profit')[]};
  render(<InstantMonitorSwitchDialog target={{manual:true,live:true,symbol:'ZETAUSDT',current,submit}} templates={[]} close={()=>{}}/>);
  expect(screen.getByLabelText('加仓')).toBeChecked();
  expect(screen.getByLabelText('减仓')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('减仓'));
  fireEvent.click(screen.getByLabelText('盈利时全平'));
  fireEvent.click(screen.getByText('确认切换'));
  await vi.waitFor(()=>expect(submit).toHaveBeenCalledWith(expect.objectContaining({templateId:'x',manualActions:['reduce','add']})));
  expect(current.manualActions).toEqual(['add','profit']);
});
