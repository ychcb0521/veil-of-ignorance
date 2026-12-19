import { closeCaptureDialog } from './captureDialog';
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
  const parent=screen.getByTestId('fish-catching');
  const first=screen.getByRole('region',{name:'递进捕捞'});
  const second=screen.getByRole('region',{name:'消化吸收区域'});
  expect(first.parentElement).toBe(second.parentElement);
  expect(parent).toContainElement(first);
  expect(parent).toContainElement(second);
  const actions=(stage:HTMLElement)=>Array.from(stage.querySelectorAll('.fish-actions > button'),button=>button.getAttribute('aria-label')??button.textContent);
  expect(actions(first)).toEqual(['递进捕捞条件设置','开始捕捞']);
  expect(actions(second)).toEqual(['消化吸收条件设置','暂停处理']);
  for (const stage of [first,second]) {
    expect(stage.querySelector('.fish-actions > button')?.textContent).toBe('条件设置');
  }
  const toggle=within(first).getByRole('button',{name:'递进捕捞'});
  fireEvent.click(within(first).getByRole('button',{name:'递进捕捞条件设置'}));
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
  for(const name of ['趋势指南针','趋势证据+','奥卡姆剃刀','其他'])expect(within(screen.getByRole('dialog',{name:'递进捕捞 · 趋势指南针'})).getByRole('button',{name})).toBeVisible();
  closeCaptureDialog();
  expect(within(second).getByRole('button',{name:'消化吸收条件设置'})).toBeVisible();
  fireEvent.click(toggle);
  expect(screen.getByTestId('fish-new')).not.toBeVisible();
  expect(screen.getByTestId('fish-screened')).toBeVisible();
  fireEvent.click(toggle);
  expect(within(first).getByRole('button',{name:'递进捕捞条件设置'})).toBeVisible();
  expect(screen.getByTestId('fish-cabin')).toBeVisible();
  expect(screen.getByTestId('fish-quality')).toBeVisible();
  expect(within(screen.getByTestId('fish-screened')).getByRole('button', { name: /^筛选鱼\s*0$/ })).toHaveAttribute('aria-expanded', 'false'); // 2026-12-07 用户要求筛选鱼默认折叠
  expect(within(screen.getByTestId('fish-new')).getByRole('button', { name: /^新鱼\s*2$/ })).toBeInTheDocument();
  view.rerender(<FishPanel {...props} quality={quality({ ...library, records: [{ ...record, status: 'matched', matchedAt: 120000 }] })} />);
  expect(within(screen.getByTestId('fish-new')).getByRole('button', { name: /^新鱼\s*1$/ })).toBeInTheDocument();
  expect(props.signals).toEqual([source, next]);
  fireEvent.click(screen.getByRole('button',{name:'捕捞'}));
  expect(first).not.toBeVisible();
  expect(second).not.toBeVisible();
  expect(screen.getByTestId('fish-cabin')).toBeVisible();
  expect(screen.getByTestId('fish-quality')).toBeVisible();
  expect(props.onCancel).not.toHaveBeenCalled();
  expect(props.onStart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'捕捞'}));
  expect(screen.getByRole('region',{name:'消化吸收区域'})).toBe(second);
});
