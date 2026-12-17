import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderFishQuality as render } from '@/test/renderFishQuality';
import { TimeControl } from '@/components/TimeControl';
import { formatUTC8 } from '@/lib/timeFormat';

vi.mock('@/lib/simStateSync', () => ({ hydrateSimState: vi.fn().mockResolvedValue({status:'empty'}), queueSimStatePush: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'preview-clock-owner' } }) }));
vi.mock('@/contexts/TradingContext', () => ({ useTradingContext: () => ({ tradeHistory: [], positionsMap: {}, priceMap: {}, getEffectiveTime: () => 0, getTimelineId: () => null }) }));
vi.mock('@/lib/journalApi', () => ({ listAllCampaigns: vi.fn(async () => []) }));
vi.mock('@/components/journal/PreTradeSnapshotDialog', () => ({ PreTradeSnapshotDialog: () => null }));
vi.mock('@/components/FishPanel', () => ({ FISH_DEFAULT_ALGORITHMS: ['cbi2'], FishPanel: () => null }));
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });

// 【用户要求】2026-12-07 点开持仓标的时右上角时间要与持仓行情一致，关掉预览回到时光机时间。
const replay = Date.UTC(2026, 11, 6, 15, 27, 30), now = Date.UTC(2026, 11, 7, 4, 59, 26);
const props = { status: 'playing' as const, currentSimulatedTime: replay, speed: 1, originTime: replay - 3600_000,
  onStart: () => {}, onPause: () => {}, onResume: () => {}, onStop: () => {}, onSetSpeed: () => {} };

it('shows the live market time while a live holding preview is open and the replay clock otherwise', () => {
  vi.useFakeTimers({ now, toFake: ['Date'] });
  const view = render(<TimeControl {...props} previewClock={{ live: true, at: now - 5000 }} />);
  const clock = screen.getByTestId('position-preview-clock');
  expect(clock).toHaveTextContent('实时');
  expect(clock).toHaveTextContent(formatUTC8(now));
  expect(screen.queryByText('启始')).toBeNull();
  expect(screen.getByText(formatUTC8(replay))).not.toBeVisible();

  view.rerender(<TimeControl {...props} previewClock={null} />);
  expect(screen.queryByTestId('position-preview-clock')).toBeNull();
  expect(screen.getByText(formatUTC8(replay))).toBeVisible();
});

it('shows the historical preview time for a replay holding', () => {
  const at = Date.UTC(2026, 11, 6, 12, 0);
  render(<TimeControl {...props} previewClock={{ live: false, at }} />);
  expect(screen.getByTestId('position-preview-clock')).toHaveTextContent('预览');
  expect(screen.getByTestId('position-preview-clock')).toHaveTextContent(formatUTC8(at));
});

it('渔恢复旧回放时按北京时间跨日，切回立即校时，退出恢复回放循环的最新写入', () => {
  vi.useFakeTimers({now: Date.UTC(2026,11,17,15,59,59,800), toFake:['Date','setTimeout','clearTimeout']});
  const clockRef = { current: null as HTMLSpanElement | null };
  render(<TimeControl {...props} defaultFishOpen currentSimulatedTime={Date.UTC(2026,3,20,9,41,49)} clockRef={clockRef}/>);
  const clock = screen.getByTestId('fish-beijing-clock');
  expect(clock).toHaveTextContent('2026-12-17 23:59:59');
  expect(clockRef.current).not.toBeVisible();
  clockRef.current!.textContent = '2026-04-20 17:42:00';
  act(() => vi.advanceTimersByTime(200));
  expect(clock).toHaveTextContent('2026-12-18 00:00:00');
  for (const [i, event] of ['visibilitychange','pageshow','focus'].entries()) {
    vi.setSystemTime(Date.UTC(2026,11,18,i,0,1));
    fireEvent(i === 0 ? document : window, new Event(event));
    expect(clock).toHaveTextContent(formatUTC8(Date.now()));
  }
  fireEvent.click(screen.getByRole('button',{name:'渔'}));
  expect(screen.getByText('回放')).toBeVisible();
  expect(clockRef.current).toBeVisible();
  expect(clockRef.current).toHaveTextContent('2026-04-20 17:42:00');
});
