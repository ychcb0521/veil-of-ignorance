import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FishPanel, type FishPanelProps } from '../FishPanel';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { newQualityStudy } from '@/lib/fish/quality';
import type { PreEntryLibrary, PreEntryRecord } from '@/lib/fish/preEntryMonitor';
import type { TradeSignal } from '@/lib/signalLibrary';
vi.mock('@/components/FishQuality', () => ({ FishQuality: ({hidden}: {hidden: boolean}) => <section hidden={hidden} data-testid="fish-quality"/> }));
vi.mock('@/components/FishLibraryDataManager', () => ({ FishLibraryDataManager: ({ children }: any) => children }));
vi.mock('@/hooks/useFishFeatures', () => ({ useFishFeatures: () => [] }));
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });

it('moves an admitted fish out of new fish rows and count without hiding later signals of that symbol', () => {
  sessionStorage.setItem('veil.fish.open', JSON.stringify({ catching: true }));
  const source: TradeSignal = { id: 'capture', symbol: 'AAAUSDT', timeMs: 60000, caughtAt: Date.now(), timeLabel: '', fallbackZone: '', freshCatch: true };
  const next = { ...source, id: 'later', timeMs: 180000 };
  const record: PreEntryRecord = { id: 'entry', roundId: 'auto', status: 'scanning', startTime: 60000, cursor: 60000, updatedAt: 60000, readings: [],
    sample: { id: 'sample', source, enteredAt: 60000, importedAt: 60000, basis: 'signal', groups: [] } };
  const library: PreEntryLibrary = { version: 1, records: [record], rounds: [{ id: 'auto', automatic: true, state: 'complete', hours: 1, filters: [], startedAt: 60000, updatedAt: 120000 }] };
  const props: FishPanelProps = { signals: [source, next], progress: null, inputs: { time: '', threshold: '' }, onInputsChange: vi.fn(),
    selection: { exchanges: ['binance'], includeDuplicates: false }, onSelectionChange: vi.fn(), onStart: vi.fn(), onCancel: vi.fn(), onJump: vi.fn(), onDelete: vi.fn(), onRate: vi.fn(),
    jumpingSignalId: null, tradedDayIndex: new Set(), campaignDayIndex: new Set() };
  const quality = (lib: PreEntryLibrary) => ({ study: newQualityStudy(), ready: true, preEntry: { library: lib } } as FishQualityState);
  const view = render(<FishPanel {...props} quality={quality(library)} />);
  expect(screen.getByRole('region', { name: '消化吸收区域' }).parentElement).toBe(screen.getByRole('region', { name: '捕捞进程' }).parentElement);
  expect(screen.getByTestId('fish-cabin')).not.toBeVisible();
  expect(screen.getByTestId('fish-quality')).not.toBeVisible();
  expect(screen.queryByTestId('fish-new')).toBeNull();
  expect(screen.queryByTestId('fish-screened')).toBeNull();
  expect(screen.queryByRole('button',{name:'新鱼、筛选鱼、鱼舱和鱼质量'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'捕捞设置'}));
  fireEvent.click(screen.getByText('其他',{selector:'summary'}));
  expect(screen.getByRole('checkbox',{name:'显示新鱼、筛选鱼、鱼舱和鱼质量'})).toBeVisible();
  fireEvent.click(screen.getByLabelText('显示新鱼、筛选鱼、鱼舱和鱼质量'));
  expect(screen.getByTestId('fish-cabin')).toBeVisible();
  expect(screen.getByTestId('fish-quality')).toBeVisible();
  expect(within(screen.getByTestId('fish-screened')).getByRole('button', { name: /^筛选鱼\s*0$/ })).toHaveAttribute('aria-expanded', 'false'); // 2026-12-07 用户要求筛选鱼默认折叠
  expect(within(screen.getByTestId('fish-new')).getByRole('button', { name: /^新鱼\s*2$/ })).toBeInTheDocument();
  view.rerender(<FishPanel {...props} quality={quality({ ...library, records: [{ ...record, status: 'matched', matchedAt: 120000 }] })} />);
  expect(within(screen.getByTestId('fish-new')).getByRole('button', { name: /^新鱼\s*1$/ })).toBeInTheDocument();
  expect(props.signals).toEqual([source, next]);
  fireEvent.click(screen.getByLabelText('显示新鱼、筛选鱼、鱼舱和鱼质量'));
  expect(screen.getByTestId('fish-cabin')).not.toBeVisible();
  expect(screen.getByTestId('fish-quality')).not.toBeVisible();
  expect(screen.queryByTestId('fish-new')).toBeNull();
  expect(screen.queryByTestId('fish-screened')).toBeNull();
});
