import { renderFishQuality as render } from '@/test/renderFishQuality';
import { openSignalLibrary } from '@/test/openSignalLibrary';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { TimeControl } from '@/components/TimeControl';
import { FISH_STORAGE_KEY, loadFishSignals } from '@/lib/fishSignals';
import { SIGNAL_LIBRARY_STORAGE_KEY } from '@/lib/signalLibrary';
import { initialFishProgress } from '@/lib/fishScanner';
import type { TradeSignal } from '@/lib/signalLibrary';
import { notifyPersistedStateHydrated } from '@/lib/persistedStateStorage';
import { saveFishAuto } from '@/lib/fish/autoScan';
import { archiveFishForNextRound } from '@/lib/fish/records';
import { saveFishPreference } from '@/lib/fish/preferences';
import { InstantPositionsContext } from '@/contexts/FishQualityContext';
import type { InstantPositionFill } from '@/lib/fish/instantCampaign';

const mocks = vi.hoisted(() => ({ scan: vi.fn(), push: vi.fn(), recentArchive: vi.fn() }));
vi.mock('@/lib/fishScanner', async original => ({ ...await original<typeof import('@/lib/fishScanner')>(), FishScanner: class {
  scan(options: Parameters<import('@/lib/fishScanner').FishScanner['scan']>[0]) {
    const anchorMs = options.anchorMs ?? 1_000;
    const progress = (p: ReturnType<typeof initialFishProgress>) => options.onProgress?.({...p, anchorMs, lookbackHours:options.lookbackHours});
    progress(initialFishProgress());
    return mocks.scan({...options, onProgress:progress});
  }
  isBusy = () => false;
  blocksPageReload = () => false;
} }));
vi.mock('@/lib/simStateSync', () => ({ hydrateSimState: vi.fn().mockResolvedValue({status:'empty'}), queueSimStatePush: mocks.push,pushSimStateImmediately:vi.fn(async()=>true) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'fish-owner' } }) }));
vi.mock('@/contexts/TradingContext', () => ({ useTradingContext: () => ({ tradeHistory: [], positionsMap: {}, priceMap: {}, getEffectiveTime: () => 0, getTimelineId: () => null }) }));
vi.mock('@/hooks/useLatestInstantReplay', () => ({ useLatestInstantReplay: mocks.recentArchive }));
vi.mock('@/lib/journalApi', () => ({ listAllCampaigns: vi.fn(async () => []) }));
vi.mock('@/components/journal/PreTradeSnapshotDialog', () => ({ PreTradeSnapshotDialog: () => null }));
vi.mock('@/lib/signalJumpDiagnostics', async original => ({ ...await original<typeof import('@/lib/signalJumpDiagnostics')>(), preflightSignalJumpIssues: vi.fn(async () => new Map()) }));
const SIGNAL: TradeSignal = { id: 'fish-AAAUSDT-123', symbol: 'AAAUSDT', timeMs: 123, timeLabel: '2026-10-19 08:00:00', fallbackZone: '', fish: { average: 0.35, cbi2: 0.4, startAverage: 0.31, previousAverage: 0.29, threshold: 0.3, cutoffMs: 123 } };
function control(jump: React.ComponentProps<typeof TimeControl>['onJumpToSignal'] = vi.fn(async () => ({ ok: true as const }))) {
  return <TimeControl status="paused" currentSimulatedTime={123} speed={1} onStart={() => {}} onPause={() => {}} onResume={() => {}} onStop={() => {}} onSetSpeed={() => {}} onJumpToSignal={jump} />;
}
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();sessionStorage.setItem('veil.fish.open',JSON.stringify({showDetails:true}));
  localStorage.setItem('sb-fixture-auth-token',JSON.stringify({user:{id:'fish-owner'}}));
  localStorage.setItem('sim_fish-owner_fish-capture-blacklist.v1','[]');
  mocks.recentArchive.mockReturnValue(undefined);
  // 这些用例验证手动捕捞流程；自动默认值和调度另由 useFishAutoScan 测试覆盖。
  saveFishAuto({mode:'manual',hours:1,lastRunAt:Date.now()});
  localStorage.setItem(SIGNAL_LIBRARY_STORAGE_KEY,'[]');
  localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify([SIGNAL]));
  // 阈值默认留空（等信号库的建议填，或手动输入）；这里按用户已填过 0.3 测捕捞流程
  saveFishPreference('cbi2',{statistic:'结果',direction:'>',threshold:'0.3',constraints:[]});
  mocks.scan.mockImplementation(async o => { const p = { ...initialFishProgress(), cutoffMs: 123, total: 1, done: 1, status: 'complete' as const }; o.onSignal(SIGNAL); o.onProgress(p); return p; });
});

const SCREENED_AT = Date.parse('2026-10-19T08:12:37+08:00');
const screenedPosition = (symbol: string, buyAt: number, source: Partial<InstantPositionFill['source']> = {}): InstantPositionFill => ({
  id: symbol, recordId: symbol, buyAt, source: { id: symbol, symbol, timeMs: buyAt - 60_000, ...source },
  detectors: [], entryPrice: 1, marginUsdt: 100, leverage: 1,
});

it('prefills the latest screened symbol and follows the wall clock until replay starts', () => {
  const wallTime = Date.parse('2026-11-15T13:20:14+08:00');
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  try {
    vi.setSystemTime(wallTime);
    localStorage.setItem(FISH_STORAGE_KEY, JSON.stringify([{ ...SIGNAL, timeMs: wallTime - 1_000, freshCatch: true }]));
    const positions = [
      screenedPosition('EARLIERUSDT', SCREENED_AT - 60_000),
      screenedPosition('BYBITUSDT', SCREENED_AT, { exchange: 'bybit', binanceSymbol: 'LATESTUSDT' }),
      screenedPosition('UNSUPPORTEDUSDT', SCREENED_AT + 30_000, { exchange: 'bybit', binanceSymbol: null }),
    ];
    const selectDefault = vi.fn(), start = vi.fn();
    const view = render(<InstantPositionsContext.Provider value={{ positions }}>
      <TimeControl {...control().props} status="stopped" currentSimulatedTime={0} onStart={start} onSelectDefaultReplaySymbol={selectDefault}/>
    </InstantPositionsContext.Provider>);
    expect(selectDefault).toHaveBeenLastCalledWith('LATESTUSDT');
    const input = screen.getByPlaceholderText('YYYY-MM-DD HH:mm:ss');
    expect(input).toHaveValue('2026-11-15 13:20:14');
    act(() => vi.advanceTimersByTime(1_000));
    expect(input).toHaveValue('2026-11-15 13:20:15');
    expect(start).not.toHaveBeenCalled();
    vi.setSystemTime(wallTime + 6_500);
    fireEvent.click(screen.getByRole('button', { name: '启动' }));
    expect(start).toHaveBeenCalledWith(wallTime + 6_000);
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps a manually entered replay time when a screened fish arrives later', () => {
  const selectDefault = vi.fn(), start = vi.fn();
  const replay = (positions: InstantPositionFill[]) => <InstantPositionsContext.Provider value={{ positions }}>
    <TimeControl {...control().props} status="stopped" currentSimulatedTime={0} onStart={start} onSelectDefaultReplaySymbol={selectDefault}/>
  </InstantPositionsContext.Provider>;
  const view = render(replay([]));
  const input = screen.getByPlaceholderText('YYYY-MM-DD HH:mm:ss');
  fireEvent.change(input, { target: { value: '2026-10-19 09:10:11' } });
  view.rerender(replay([screenedPosition('LATESTUSDT', SCREENED_AT)]));
  expect(input).toHaveValue('2026-10-19 09:10:11');
  expect(selectDefault).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '启动' }));
  expect(start).toHaveBeenCalledWith(Date.parse('2026-10-19T09:10:11+08:00'));
});

it('selects a holding restored after the previous symbol’s paused timeline', () => {
  const selectDefault = vi.fn();
  const page = (positions: InstantPositionFill[]) => <InstantPositionsContext.Provider value={{ positions }}>
    <TimeControl {...control().props} status="paused" activeSymbol="EVAAUSDT" onSelectDefaultReplaySymbol={selectDefault}/>
  </InstantPositionsContext.Provider>;
  const view = render(page([]));
  view.rerender(page([screenedPosition('BULLAUSDT', SCREENED_AT)]));
  expect(selectDefault).toHaveBeenLastCalledWith('BULLAUSDT');
});

it('keeps the open position ahead of a later archive and falls back to the archive when flat', () => {
  mocks.recentArchive.mockReturnValue({ symbol: 'CLOSEDUSDT', at: SCREENED_AT + 60_000 });
  const selectDefault = vi.fn();
  const view = render(<InstantPositionsContext.Provider value={{ positions: [screenedPosition('FARTCOINUSDT', SCREENED_AT)] }}>
    <TimeControl {...control().props} status="stopped" currentSimulatedTime={0} onSelectDefaultReplaySymbol={selectDefault}/>
  </InstantPositionsContext.Provider>);
  expect(selectDefault).toHaveBeenLastCalledWith('FARTCOINUSDT');
  view.rerender(<InstantPositionsContext.Provider value={{ positions: [] }}>
    <TimeControl {...control().props} status="stopped" currentSimulatedTime={0} onSelectDefaultReplaySymbol={selectDefault}/>
  </InstantPositionsContext.Provider>);
  expect(selectDefault).toHaveBeenLastCalledWith('CLOSEDUSDT');
  expect(mocks.recentArchive).toHaveBeenCalledWith('fish-owner', true);
});

describe('TimeControl 渔入口与独立信号列表', { timeout: 30000 }, () => {
  it.each(['playing', 'paused', 'stopped'] as const)('渔收起信号库与回放操作，退出后恢复（%s）', status => {
    const action = vi.fn();
    const clockRef = { current: null as HTMLSpanElement | null };
    render(<TimeControl {...control().props} status={status} clockRef={clockRef} onStart={action}
      onStop={action} onResume={action} onPause={action} onSetSpeed={action} />);
    const button = screen.getByRole('button', { name: '渔' });
    const bar = within(button.parentElement!);
    const clock = clockRef.current;
    const controls = () => [
      bar.queryByText('信号库'),
      bar.queryByText(status === 'stopped' ? '启动' : status === 'paused' ? '继续' : '暂停'),
      ...(status === 'stopped' ? [bar.queryByPlaceholderText('YYYY-MM-DD HH:mm:ss')]
        : [bar.queryByText('停止'), bar.queryByTitle(/^未下单但全程观察/), bar.queryByText('倍速')]),
    ];
    expect(controls().every(Boolean)).toBe(true);
    fireEvent.click(button);
    expect(controls().every(item => item === null)).toBe(true);
    expect(bar.getByTestId('fish-beijing-clock')).toBeVisible();
    if (status !== 'stopped') expect(clock).not.toBeVisible();
    fireEvent.click(button);
    expect(controls().every(Boolean)).toBe(true);
    expect(bar.queryByTestId('fish-beijing-clock')).toBeNull();
    if (status !== 'stopped') expect(clock).toBeVisible();
    expect(clockRef.current).toBe(clock);
    expect(action).not.toHaveBeenCalled();
  });

  it('首页每次进入默认打开渔，手动收起后普通刷新数据不重新打开', () => {
    const home = () => <TimeControl {...control().props} defaultFishOpen />;
    const toggle = () => screen.getByRole('button', { name: '渔' });
    const view = render(home());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle());
    view.rerender(home());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    view.unmount();
    render(home());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(mocks.scan).not.toHaveBeenCalled();
  });

  it('捕捞频率和模式改动在重新打开后仍生效',()=>{
    saveFishAuto({mode:'manual',hours:64,lastRunAt:Date.now()});render(control());
    const toggle=screen.getByRole('button',{name:/^渔/});fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
    fireEvent.click(screen.getByText('其他', {selector:'summary'}));
    expect(screen.getByRole('radio',{name:'自动'})).toHaveAttribute('aria-checked','true');
    expect(screen.getByLabelText('自动捕捞间隔')).toHaveValue(60);
    fireEvent.change(screen.getByLabelText('捕捞阈值'),{target:{value:'0.123'}});
    fireEvent.change(screen.getByLabelText('自动捕捞间隔'),{target:{value:'0.5'}});
    fireEvent.blur(screen.getByLabelText('自动捕捞间隔'));
    expect(screen.getByLabelText('扫描覆盖时间（分钟）')).toHaveValue(0.5);
    fireEvent.click(toggle);fireEvent.click(toggle);
    expect(screen.getByLabelText('自动捕捞间隔')).toHaveValue(0.5);
    fireEvent.click(screen.getByRole('radio',{name:'手动'}));
    fireEvent.click(toggle);fireEvent.click(toggle);
    expect(screen.getByRole('radio',{name:'手动'})).toHaveAttribute('aria-checked','true');
    fireEvent.click(screen.getByRole('radio',{name:'自动'}));
    expect(screen.getByLabelText('自动捕捞间隔')).toHaveValue(0.5);
    expect(screen.getByLabelText('捕捞阈值')).toHaveValue(.123);
  },90000);
  it('插针过滤详情打开历史盘面，不把被过滤标的加入鱼或信号库', async () => {
    const openTime=Date.UTC(2026,9,29,2),wick={symbol:'WICKUSDT',exchange:'binance' as const,cutoffMs:openTime+600000,openTime,open:100,high:101,low:91,close:92,drop:9,atr:2,rule:{enabled:true,hours:48,atrMultiple:3},candles:[{openTime,open:100,high:101,low:91,close:92}]};
    mocks.scan.mockImplementation(async o=>{const p={...initialFishProgress(),status:'complete' as const,wickSkipped:1,wickDetails:[wick]};o.onProgress(p);return p;});
    const jump=vi.fn(async()=>({ok:true as const}));render(control(jump));
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    fireEvent.click(await screen.findByRole('button',{name:'过滤详情'}));
    fireEvent.click(screen.getByRole('button',{name:'查看 WICKUSDT 币安 的触发 K 线'}));
    fireEvent.click(screen.getByRole('button',{name:'打开历史盘面'}));
    await waitFor(()=>expect(jump).toHaveBeenCalledWith('WICKUSDT',openTime+300000));
    expect(loadFishSignals().some(s=>s.symbol==='WICKUSDT')).toBe(false);
    expect(JSON.parse(localStorage.getItem(SIGNAL_LIBRARY_STORAGE_KEY)!)).toEqual([]);
  });
  it('入口与信号库互斥，评分/删除独立，无加入信号库入口，不显示快照悬停框', async () => {
    render(control());
    const fishButton = screen.getByRole('button',{name:/^渔/});
    expect(fishButton.previousElementSibling).toHaveAccessibleName('信号库');
    expect(fishButton).toHaveTextContent(/^渔$/);
    fireEvent.click(fishButton);
    const panel = screen.getByTestId('fish-old');
    expect(within(panel).getByText('AAAUSDT').closest('.group')).not.toHaveAttribute('title');
    expect(within(panel).getByText('AAAUSDT').closest('button')).not.toHaveAttribute('title',expect.stringContaining('0.35000000'));
    fireEvent.click(within(panel).getByRole('radio',{name:'4 星'}));
    expect(loadFishSignals()[0].quality).toBe(4);
    expect(mocks.push).toHaveBeenLastCalledWith('fish-owner','fish_signals_v1',expect.any(Array));
    expect(within(panel).queryByRole('button',{name:/加入信号库/})).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(SIGNAL_LIBRARY_STORAGE_KEY)!)).toHaveLength(0);
    expect(screen.queryByRole('button', {name: '信号库'})).not.toBeInTheDocument();
    fireEvent.click(fishButton);
    openSignalLibrary();
    expect(screen.queryByTestId('fish-panel')).not.toBeInTheDocument();
    fireEvent.click(fishButton);
    expect(screen.queryByText('上传 / 粘贴信号')).not.toBeInTheDocument();
    // 【用户要求】2026-10-21「不能轻易删除」：点 × 先变成「确认删除」，再点一次才删
    fireEvent.click(within(screen.getByTestId('fish-panel')).getByTitle('删除该信号'));
    expect(loadFishSignals()).toHaveLength(1);
    const confirmation = within(screen.getByRole('dialog', {name:'批量删除鱼舱数据'})).getByRole('button',{name:'确认删除及关联结果'});
    await waitFor(() => expect(confirmation).toBeEnabled());
    fireEvent.click(confirmation);
    await waitFor(() => expect(loadFishSignals()).toHaveLength(0));
    expect(JSON.parse(localStorage.getItem(SIGNAL_LIBRARY_STORAGE_KEY)!)).toHaveLength(0);
  });
  it('沿用信号跳转，成功后收起渔；云端延迟恢复后可查看新信号', async () => {
    const jump = vi.fn(async () => ({ ok: true as const })); render(control(jump));
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    fireEvent.click(within(screen.getByTestId('fish-panel')).getByText('AAAUSDT'));
    await waitFor(() => expect(jump).toHaveBeenCalledWith('AAAUSDT',123));
    expect(screen.queryByTestId('fish-panel')).not.toBeInTheDocument();
    localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify([SIGNAL,{...SIGNAL,id:'fish-BBB',symbol:'BBBUSDT',timeMs:456}]));
    act(() => notifyPersistedStateHydrated(FISH_STORAGE_KEY));
    const fishButton = screen.getByRole('button',{name:'渔'});
    fireEvent.click(fishButton);
    expect(within(screen.getByTestId('fish-old')).getByText('BBBUSDT')).toBeVisible();
  });
  it('扫描只在点击后开始，重复命中去重，可取消', async () => {
    render(control()); expect(mocks.scan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(() => expect(within(screen.getByTestId('fish-catching')).getByText(/捕捞完成/)).toBeInTheDocument());
    expect(loadFishSignals()).toHaveLength(2);
    let aborted = false;
    mocks.scan.mockImplementation(async o => { o.onProgress(initialFishProgress()); await new Promise<void>(resolve => o.signal.addEventListener('abort',() => { aborted = true; resolve(); },{once:true})); const result = { ...initialFishProgress(), status:'cancelled' as const }; o.onProgress(result); return result; });
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(() => expect(screen.getByRole('button',{name:'取消'})).toBeEnabled());
    expect(screen.getByLabelText('捕捞时间（UTC+8）')).toBeDisabled();
    expect(screen.getByLabelText('捕捞阈值')).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'取消'}));
    await waitFor(() => expect(aborted).toBe(true));
    expect(within(screen.getByTestId('fish-catching')).getByText(/已取消/)).toBeInTheDocument();
  });
  it('算法阈值保留，收起重开恢复当前时间；校验输入；同一信号换阈值再捕到合并成一条并保留原评分', async () => {
    const source = {...SIGNAL, timeMs:Date.UTC(2026,9,18,4,34,0)};
    localStorage.setItem(FISH_STORAGE_KEY, JSON.stringify([source]));
    render(control());
    const toggle = screen.getByRole('button',{name:/^渔/});
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText('捕捞时间（UTC+8）'), { target: { value: '2026-10-18 12:34:56' } });
    fireEvent.change(screen.getByLabelText('捕捞阈值'), { target: { value: '0.2' } });
    fireEvent.click(toggle); fireEvent.click(toggle);
    expect(screen.getByLabelText('捕捞时间（UTC+8）')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('捕捞时间（UTC+8）'), { target: { value: '2026-10-18 12:34:56' } });
    expect(screen.getByLabelText('捕捞阈值')).toHaveValue(0.2);
    fireEvent.click(screen.getByRole('radio',{name:'4 星'}));
    mocks.scan.mockImplementation(async o => { o.onSignal({ ...source, fish: { ...SIGNAL.fish, threshold: o.threshold, cutoffMs: o.anchorMs, average: 0.25 } }); const p = { ...initialFishProgress(), anchorMs: o.anchorMs, cutoffMs: o.anchorMs, threshold: o.threshold, status: 'complete' }; o.onProgress(p); return p; });
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(() => expect(mocks.scan).toHaveBeenCalledWith(expect.objectContaining({ anchorMs: Date.UTC(2026,9,18,4,34,56), threshold: 0.2 })));
    // 【用户要求】2026-10-21「整行完全重复时，只留一个」：同一信号只换了阈值，列表里显示一样——合并成一条，读数用这一轮的，评分沿用
    expect(loadFishSignals()).toHaveLength(2);
    expect(loadFishSignals().find(s=>s.freshCatch)).toMatchObject({quality:4,freshCatch:true,fish:{threshold:.2,average:.25}});
    expect(loadFishSignals().filter(s=>s.fishArchive)).toHaveLength(1);
    expect(screen.queryByText(/本轮阈值 > 0.2/)).not.toBeInTheDocument();
    const help = screen.getByRole('button',{name:'捕捞说明'});
    fireEvent.mouseOver(help);
    expect(screen.queryByRole('dialog',{name:'捕捞说明'})).not.toBeInTheDocument();
    fireEvent.click(help);
    expect(screen.getByRole('dialog',{name:'捕捞说明'})).toHaveTextContent('本轮阈值 > 0.2');
    fireEvent.keyDown(screen.getByRole('dialog',{name:'捕捞说明'}),{key:'Escape'});
    await waitFor(() => expect(screen.queryByRole('dialog',{name:'捕捞说明'})).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('捕捞时间（UTC+8）'), { target: { value: '2026-02-30 12:00' } });
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    expect(screen.getByText(/捕捞时间无效/)).toHaveAttribute('role','alert');
    expect(mocks.scan).toHaveBeenCalledTimes(1);
  });

  it('鱼舱位于渔内部，默认展开；复用信号库列头，按时间/标的/评分排序并按月筛选', async () => {
    const b = { ...SIGNAL, id: 'fish-BBB', symbol: 'BBBUSDT', quality: 5, timeMs: Date.UTC(2026,8,15), timeLabel: '2026-09-15 08:00:00' };
    const a = { ...SIGNAL, quality: 2, timeMs: Date.UTC(2026,9,19), timeLabel: '2026-10-19 08:00:00' };
    localStorage.setItem(FISH_STORAGE_KEY, JSON.stringify([b, a]));
    render(control());
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    expect(screen.getByTestId('fish-old-panel')).toBeInTheDocument();
    const button = within(screen.getByTestId('fish-old')).getByRole('button',{name:'鱼舱'});
    expect(button).toHaveAttribute('aria-expanded','true');
    const library = screen.getByTestId('fish-old-panel');
    expect(screen.getByTestId('fish-panel')).toContainElement(library);
    expect(within(library).getByText('场外周期')).toBeVisible();
    // 鱼的第三列是「算法类型」（2026-10-20 替换兜底区）
    expect(within(library).getByText('算法类型')).toBeInTheDocument();expect(within(library).queryByText('兜底区')).toBeNull();
    const first = () => within(library).getByTestId('signal-library-scroller').querySelector('.group')!;
    // 【用户要求】2026-10-21 默认按信号时间、最近的在上面
    expect(first()).toHaveTextContent('AAAUSDT');
    fireEvent.click(within(library).getByTestId('signal-sort-信号时间'));
    expect(first()).toHaveTextContent('BBBUSDT');
    fireEvent.click(within(library).getByTestId('signal-sort-标的'));
    expect(first()).toHaveTextContent('AAAUSDT');
    fireEvent.click(within(library).getByTestId('signal-sort-评分'));
    expect(first()).toHaveTextContent('BBBUSDT');
    fireEvent.click(within(first() as HTMLElement).getByRole('radio',{name:'1 星'}));
    expect(first()).toHaveTextContent('BBBUSDT'); // same stable row behavior as 信号库
    fireEvent.change(screen.getByLabelText('鱼舱的月份'),{target:{value:'2026-09'}});
    expect(within(library).queryByText('AAAUSDT')).not.toBeInTheDocument();
    expect(first()).toHaveTextContent('BBBUSDT');
    fireEvent.change(screen.getByLabelText('筛选鱼舱信号'),{target:{value:'AAA'}});
    expect(within(library).getByText('没有匹配的标的。')).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.queryByTestId('fish-old-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    expect(screen.queryByTestId('fish-old-panel')).toBeNull();
    fireEvent.click(within(screen.getByTestId('fish-old')).getByRole('button',{name:'鱼舱'}));
    expect(screen.getByLabelText('鱼舱的月份')).toHaveValue('2026-09');
    expect(screen.getByLabelText('筛选鱼舱信号')).toHaveValue('AAA');
    expect(loadFishSignals()).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem(SIGNAL_LIBRARY_STORAGE_KEY)!)).toHaveLength(0);
  });


  it('【用户要求】2026-10-19 新鱼：开始捕捞时上一轮的新鱼归入「鱼」，这一轮捕到的放进「新鱼」；不提供加入信号库入口', async () => {
    const b = { ...SIGNAL, id: 'fish-BBB', symbol: 'BBBUSDT', timeMs: 456 };
    mocks.scan.mockImplementation(async o => { o.onSignal(b); const p = { ...initialFishProgress(), status: 'complete' as const }; o.onProgress(p); return p; });
    render(control());
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    expect(within(screen.getByTestId('fish-new')).getByRole('button',{name:/^新鱼/})).toHaveTextContent('0');
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    const newFish = within(screen.getByTestId('fish-new')).getByRole('button',{name:/^新鱼/});
    await waitFor(() => expect(newFish).toHaveTextContent('1'));
    if (newFish.getAttribute('aria-expanded') !== 'true') fireEvent.click(newFish);
    expect(screen.getByTestId('fish-new-panel')).toHaveTextContent('BBBUSDT');
    expect(screen.getByRole('button',{name:'鱼舱'})).toHaveTextContent(/^鱼舱$/);
    expect(loadFishSignals().filter(s => s.freshCatch).map(s => s.symbol)).toEqual(['BBBUSDT']);
    // 第二轮：命中 AAA（以前就有），BBB 归入鱼
    mocks.scan.mockImplementation(async o => { o.onSignal(SIGNAL); const p = { ...initialFishProgress(), status: 'complete' as const }; o.onProgress(p); return p; });
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(() => expect(loadFishSignals().filter(s => s.freshCatch).map(s => s.symbol)).toEqual(['AAAUSDT']));
    expect(loadFishSignals()).toHaveLength(3);
    expect(loadFishSignals().filter(s=>s.fishArchive)).toHaveLength(2);
    expect(screen.getByTestId('fish-new-panel')).toHaveTextContent('AAAUSDT');
    expect(screen.getByTestId('fish-new-panel')).not.toHaveTextContent('BBBUSDT');
    expect(within(screen.getByTestId('fish-new-panel')).queryByRole('button',{name:/加入信号库/})).not.toBeInTheDocument();
    expect(within(screen.getByTestId('fish-old-panel')).queryByRole('button',{name:/加入信号库/})).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(SIGNAL_LIBRARY_STORAGE_KEY)!)).toHaveLength(0);
  });
  it('只列通过核实的交易所，重复币默认关闭；无币安盘面的外所信号仍可评分但不能跳转',async()=>{
    const foreign={...SIGNAL,id:'fish-gate-NEWUSDT-123',symbol:'NEWUSDT',exchange:'gate',binanceSymbol:null};
    localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify([foreign]));
    const jump=vi.fn(async()=>({ok:true as const}));render(control(jump));
    fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    // 【用户要求】2026-10-19 交易所勾选收在淡色图标后
    expect(screen.queryByRole('checkbox',{name:'币安'})).not.toBeInTheDocument();
    // 【用户要求】2026-10-21 市场、邮件提醒和复原收进捕捞设置，顶栏不直接显示
    for(const name of ['捕捞范围','查单个币','邮件提醒','复原'])expect(screen.queryByRole('button',{name})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
    fireEvent.click(screen.getByText('其他', {selector:'summary'}));
    expect(screen.getByRole('checkbox',{name:'币安'})).toBeChecked();
    for(const name of ['OKX','Bitget','Gate']){expect(screen.getByRole('checkbox',{name})).not.toBeChecked();fireEvent.click(screen.getByRole('checkbox',{name}));}
    for(const name of ['Bybit','KuCoin 合约','MEXC 合约'])expect(screen.queryByRole('checkbox',{name})).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox',{name:'含重复币'})).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox',{name:'含重复币'}));
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(()=>expect(mocks.scan).toHaveBeenCalledWith(expect.objectContaining({exchanges:['binance','okx','bitget','gate'],includeDuplicates:true})));
    const library=screen.getByTestId('fish-old-panel');
    expect(within(library).getByText('Gate')).toBeInTheDocument();
    const buttons=within(library).getAllByTitle('盘面只支持币安行情');
    expect(buttons).toHaveLength(2);for(const b of buttons)expect(b).toBeDisabled();
    fireEvent.click(buttons[0]);expect(jump).not.toHaveBeenCalled();
    const row=within(library).getByText('NEWUSDT').closest('.group')!;
    fireEvent.click(within(row as HTMLElement).getByRole('radio',{name:'4 星'}));
    expect(within(row as HTMLElement).queryByRole('button',{name:/加入信号库/})).not.toBeInTheDocument();
    expect(loadFishSignals()[0]).toMatchObject({exchange:'gate',symbol:'NEWUSDT',quality:4});
    expect(JSON.parse(localStorage.getItem(SIGNAL_LIBRARY_STORAGE_KEY)!)).toHaveLength(0);
  });

  it('新鱼重复命中按交易所定位，只更新本家读数并保留本家评分',async()=>{
    const records:TradeSignal[]=[{...SIGNAL,quality:1},{...SIGNAL,id:'fish-okx-AAAUSDT-123',exchange:'okx',binanceSymbol:'AAAUSDT',quality:3},{...SIGNAL,id:'fish-gate-AAAUSDT-123',exchange:'gate',binanceSymbol:'AAAUSDT',quality:5}];
    localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify(records));
    mocks.scan.mockImplementation(async o=>{o.onSignal({...records[2],quality:undefined,fish:{...SIGNAL.fish!,average:.42}});const p={...initialFishProgress(),status:'complete' as const};o.onProgress(p);return p;});
    render(control());fireEvent.click(screen.getByRole('button',{name:/^渔/}));fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(()=>expect(loadFishSignals().filter(s=>s.freshCatch).map(s=>s.exchange)).toEqual(['gate']));
    const saved=loadFishSignals();expect(saved).toHaveLength(4);expect(saved[0]).toMatchObject({quality:1,fish:{average:.35}});expect(saved[1]).toMatchObject({quality:3,fish:{average:.35}});expect(saved[2]).toMatchObject({quality:5,fish:{average:.35}});expect(saved.find(s=>s.freshCatch)).toMatchObject({quality:5,fish:{average:.42}});
  });

  it('【用户要求】2026-10-19 渔界面只显示命中与进度：进度旁不再有明细入口；整次扫描失败时仍写出报错',async()=>{
    const venue=(status:ReturnType<typeof initialFishProgress>['status'],extra={})=>({...initialFishProgress(),status,total:10,done:10,...extra});
    mocks.scan.mockImplementation(async o=>{const p={...initialFishProgress(),status:'complete' as const,cutoffMs:123,total:10,done:10,counts:{...initialFishProgress().counts,hit:3},venues:{binance:venue('complete',{counts:{...initialFishProgress().counts,hit:3}}),okx:venue('skipped',{total:0,done:0,skippedReason:'历史成交只保留约 90 天'})}};o.onProgress(p);return p;});
    render(control());fireEvent.click(screen.getByRole('button',{name:/^渔/}));
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(()=>expect(screen.getByTestId('fish-status')).toHaveTextContent('捕捞完成·命中 3·10 / 10'));
    expect(screen.queryByRole('button',{name:'捕捞明细'})).not.toBeInTheDocument();
    expect(screen.queryByText('历史成交只保留约 90 天')).not.toBeInTheDocument();
    expect(screen.queryByText(/未达标/)).not.toBeInTheDocument();
    mocks.scan.mockImplementation(async o=>{const p={...initialFishProgress(),status:'aborted' as const,error:'BTC参考K线不完整，整次扫描中止'};o.onProgress(p);return p;});
    fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));
    await waitFor(()=>expect(screen.getByText('BTC参考K线不完整，整次扫描中止')).toBeInTheDocument());
  });
});

it('默认只币安、不选美股；其他交易所与美股仅明确勾选后传入扫描',async()=>{
 render(control());fireEvent.click(screen.getByRole('button',{name:/^渔/}));fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
 fireEvent.click(screen.getByText('其他', {selector:'summary'}));
 expect(screen.getByRole('checkbox',{name:'币安'})).toBeChecked();
 for(const name of ['OKX','Bitget','Gate','美股'])expect(screen.getByRole('checkbox',{name})).not.toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));await waitFor(()=>expect(mocks.scan).toHaveBeenCalledTimes(1));
 expect(mocks.scan.mock.calls[0][0]).toMatchObject({exchanges:['binance'],includeUsStocks:false});
 await waitFor(()=>expect(within(screen.getByTestId('fish-catching')).getByText(/捕捞完成/)).toBeInTheDocument());
 fireEvent.click(screen.getByRole('checkbox',{name:'Bitget'}));fireEvent.click(screen.getByRole('checkbox',{name:'美股'}));expect(mocks.scan).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));await waitFor(()=>expect(mocks.scan).toHaveBeenCalledTimes(2));
 expect(mocks.scan.mock.calls[1][0]).toMatchObject({exchanges:['binance','bitget'],includeUsStocks:true});
 await waitFor(()=>expect(within(screen.getByTestId('fish-catching')).getByText(/捕捞完成/)).toBeInTheDocument());
 fireEvent.click(screen.getByRole('checkbox',{name:'币安'}));fireEvent.click(screen.getByRole('checkbox',{name:'美股'}));
 fireEvent.click(screen.getByRole('button',{name:'开始捕捞'}));await waitFor(()=>expect(mocks.scan).toHaveBeenCalledTimes(3));
 expect(mocks.scan.mock.calls[2][0]).toMatchObject({exchanges:['bitget'],includeUsStocks:false});
},30000);
// 【用户要求】2026-10-21「自动捕捉模式时，时间默认为现在（除非是手动输入了）」
it('自动模式下打开时间框是「现在」（不恢复以前输过的）；切到自动清空；自动模式里自己输的照用',async()=>{
 sessionStorage.setItem('veil.fish.time','2025-04-23 01:26:00');
 saveFishAuto({mode:'auto',hours:1,lastRunAt:Date.now()});
 render(control());fireEvent.click(screen.getByRole('button',{name:/^渔/}));
 fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
 fireEvent.click(screen.getByText('其他', {selector:'summary'}));
 const time=()=>screen.getByLabelText('捕捞时间（UTC+8）') as HTMLInputElement;
 expect(time().value).toBe('');expect(time()).toHaveAttribute('autocomplete','off');
 fireEvent.change(time(),{target:{value:'2026-10-18 12:34:56'}});expect(time().value).toBe('2026-10-18 12:34:56');
 fireEvent.click(screen.getByRole('radio',{name:'手动'}));expect(time().value).toBe('2026-10-18 12:34:56');
 fireEvent.click(screen.getByRole('radio',{name:'自动'}));await waitFor(()=>expect(time().value).toBe(''));
});
it('即使上次手动模式也恢复自动和现在',()=>{
 sessionStorage.setItem('veil.fish.time','2025-04-23 01:26:00');
 render(control());fireEvent.click(screen.getByRole('button',{name:/^渔/}));
 expect((screen.getByLabelText('捕捞时间（UTC+8）') as HTMLInputElement).value).toBe('');
 fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
 fireEvent.click(screen.getByText('其他', {selector:'summary'}));
 expect(screen.getByRole('radio',{name:'自动'})).toHaveAttribute('aria-checked','true');
});

it.each(['新鱼','鱼舱'])('从 %s 跳转到币种后返回，恢复外层位置、列表滚动与原排序',async(title)=>{
 const rows=Array.from({length:80},(_,i)=>({...SIGNAL,id:`nav-${i}`,symbol:`C${String(i).padStart(3,'0')}USDT`,timeMs:i+1,caughtAt:Date.now(),freshCatch:title==='新鱼'}));
 localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify(rows));
 const jump=vi.fn(async()=>({ok:true as const}));render(control(jump));
 const toggle=screen.getByRole('button',{name:/^渔/});fireEvent.click(toggle);
 const section=screen.getByTestId(title==='新鱼'?'fish-new-panel':'fish-old-panel');
 fireEvent.click(within(section).getByTestId('signal-sort-标的'));
 fireEvent.click(within(section).getByTestId('signal-sort-标的'));
 const list=within(section).getByTestId('signal-library-scroller');list.scrollTop=505;fireEvent.scroll(list);
 const panel=screen.getByTestId('fish-panel');panel.scrollTop=320;
 // The virtual list publishes its new visible rows in the next animation frame.
 await act(async()=>{await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));});
 await waitFor(()=>expect(within(list).getByText('C059USDT')).toBeInTheDocument());
 const visible=within(list).getByText('C059USDT');fireEvent.click(visible);
 await waitFor(()=>expect(screen.queryByTestId('fish-panel')).toBeNull());
 expect(jump).toHaveBeenCalledWith('C059USDT',60);
 fireEvent.click(toggle);
 const restored=screen.getByTestId(title==='新鱼'?'fish-new-panel':'fish-old-panel');
 expect(within(restored).getByTestId('signal-sort-标的')).toHaveAttribute('aria-sort','descending');
 expect(within(restored).getByTestId('signal-library-scroller').scrollTop).toBe(505);
 expect(screen.getByTestId('fish-panel').scrollTop).toBe(320);
});

it('鱼舱合并三轮相同行，标题不显示数量，月份计数正确，评分刷新和删除都只操作这一条',async()=>{
 const rows=[100,200,300].map((caughtAt,i)=>archiveFishForNextRound([{...SIGNAL,caughtAt,quality:i===0?4:undefined}],caughtAt+10)[0]);
 localStorage.setItem(FISH_STORAGE_KEY,JSON.stringify(rows));
 const view=render(control());
 fireEvent.click(screen.getByRole('button',{name:/^渔/}));
 const cabin=screen.getByTestId('fish-old');
 expect(within(cabin).getAllByText('AAAUSDT')).toHaveLength(1);
 expect(within(cabin).getByRole('button',{name:'鱼舱'})).toHaveTextContent(/^鱼舱$/);
 expect(within(cabin).getByLabelText('鱼舱的月份')).toHaveDisplayValue('全部月份（1）');
 expect(screen.getByRole('button',{name:'渔'})).toBeInTheDocument();
 fireEvent.click(within(cabin).getByRole('radio',{name:'5 星'}));
 expect(loadFishSignals()).toHaveLength(1);expect(loadFishSignals()[0].quality).toBe(5);
 view.unmount();render(control());
 fireEvent.click(screen.getByRole('button',{name:/^渔/}));
 const restored=screen.getByTestId('fish-old');
 expect(within(restored).getAllByText('AAAUSDT')).toHaveLength(1);
 expect(within(restored).getByRole('radio',{name:'5 星'})).toBeChecked();
 fireEvent.click(within(restored).getByTitle('删除该信号'));
 const confirmation = within(screen.getByRole('dialog', {name:'批量删除鱼舱数据'})).getByRole('button',{name:'确认删除及关联结果'});
 await waitFor(() => expect(confirmation).toBeEnabled());
 fireEvent.click(confirmation);
 await waitFor(() => expect(loadFishSignals()).toHaveLength(0));
},30000);

// The standalone workspace displays explicitly imported rows. The signal library alone does not populate it.
async function seedWorkspace(signals:TradeSignal[]) {
  const {newQualityStudy,importQualityLibrary}=await import('@/lib/fish/quality');
  const study=importQualityLibrary(newQualityStudy(),signals);
  localStorage.setItem('fish-quality:time-control-test',JSON.stringify({...study,workspaceUpdatedAt:Date.now()}));
}

it.each([true, false])('鱼质量的信号库标的可点击定位盘面；跳转成功=%s 时按结果收起渔并阻止重复跳转', async success => {
  const library = { id: 'quality-lib', symbol: 'LIBUSDT', timeMs: 123, timeLabel: '', fallbackZone: '' };
  localStorage.setItem(SIGNAL_LIBRARY_STORAGE_KEY, JSON.stringify([library]));
  await seedWorkspace([library]);
  let finish!: (result: { ok: true } | { ok: false; reason: string }) => void;
  const jump = vi.fn(() => new Promise<{ ok: true } | { ok: false; reason: string }>(resolve => { finish = resolve; }));
  render(control(jump));
  fireEvent.click(screen.getByRole('button', { name: /^渔/ }));
  const quality = () => within(screen.getByTestId('fish-quality'));
  expect(quality().queryByRole('button', {name:'查看 LIBUSDT 盘面'})).toBeNull();
  fireEvent.click(quality().getByRole('button',{name:'载入研究工作区'}));
  const target = await quality().findByRole('button', { name: '查看 LIBUSDT 盘面' });
  await waitFor(() => expect(target).toBeEnabled());
  fireEvent.click(target);
  expect(jump).toHaveBeenCalledWith('LIBUSDT', 123);
  expect(target).toBeDisabled();
  fireEvent.click(target); expect(jump).toHaveBeenCalledTimes(1);
  await act(async () => { finish(success ? { ok: true } : { ok: false, reason: '暂时不可用' }); });
  if (success) expect(screen.queryByTestId('fish-panel')).toBeNull();
  else expect(quality().getByRole('button', { name: '查看 LIBUSDT 盘面' })).toBeEnabled();
}, 30000);

it('从组合表进入盘面再打开时恢复筛选、排序和内外层滚动',async()=>{
 window.history.replaceState({key:'chart-table-entry',idx:0},'');
 const {newQualityStudy,importQualityLibrary,qualityDisplayRows,qualityComparisonRows,qualityResultKey}=await import('@/lib/fish/quality');const {enableQualityComparison}=await import('@/lib/fish/qualityComparison');
 const T=Date.UTC(2026,9,20),signals=Array.from({length:45},(_,i)=>({id:'quality-chart-'+i,symbol:'RET'+String(i).padStart(3,'0')+'USDT',timeMs:T+i*60000,timeLabel:'',fallbackZone:''}));
 const study=enableQualityComparison(importQualityLibrary(newQualityStudy(T),signals));study.selectedRowIds=qualityDisplayRows(study).map(r=>r.id);study.results=qualityComparisonRows(study).flatMap(row=>study.sellPlans!.map(p=>({key:qualityResultKey(row,p,0),sampleId:row.id,groupId:p.id,evaluatedAt:T,status:'closed' as const,entryTime:T,entryPrice:100,endTime:T+600000,endPrice:110,returnPct:10,pnl:10})));
 localStorage.setItem('fish-quality:time-control-test',JSON.stringify(study));const jump=vi.fn(async()=>({ok:true as const}));render(control(jump));const toggle=screen.getByRole('button',{name:/^渔/});fireEvent.click(toggle);fireEvent.click(screen.getByRole('button',{name:'载入研究工作区'}));await waitFor(()=>expect(screen.getByLabelText('筛选鱼质量信号')).not.toBeDisabled());
 fireEvent.change(screen.getByLabelText('筛选鱼质量信号'),{target:{value:'RET'}});fireEvent.click(screen.getByRole('button',{name:'按标的排序'}));const table=screen.getByTestId('quality-fish-table');table.scrollTop=660;table.scrollLeft=1100;fireEvent.scroll(table);screen.getByTestId('fish-panel').scrollTop=320;
 const names=screen.getAllByTestId('quality-fish-row').map(row=>row.textContent);fireEvent.click(within(screen.getAllByTestId('quality-fish-row')[0]).getByRole('button',{name:/^查看 RET.*盘面$/}));await waitFor(()=>expect(screen.queryByTestId('fish-panel')).toBeNull());expect(jump).toHaveBeenCalledOnce();fireEvent.click(toggle);
 await waitFor(()=>{expect(screen.getByLabelText('筛选鱼质量信号')).toHaveValue('RET');expect(screen.getByTestId('quality-fish-table').scrollTop).toBe(660);expect(screen.getByTestId('quality-fish-table').scrollLeft).toBe(1100);});expect(screen.getByTestId('fish-panel').scrollTop).toBe(320);expect(screen.getAllByTestId('quality-fish-row').map(row=>row.textContent)).toEqual(names);
},30000);

it('allows another imported row to take over a pending chart jump and keeps the workspace selection on return',async()=>{
  const library = ['AAAUSDT','BBBUSDT','CCCUSDT'].map((symbol,i)=>({id:'locked-'+i,symbol,timeMs:123+i,timeLabel:'',fallbackZone:''}));
  localStorage.setItem(SIGNAL_LIBRARY_STORAGE_KEY,JSON.stringify(library));
  await seedWorkspace(library.slice(0,2));
  const pending: Array<(value:{ok:true})=>void> = [];
  const jump=vi.fn(() => new Promise<{ok:true}>(resolve=>pending.push(resolve)));
  render(control(jump));
  const toggle=screen.getByRole('button',{name:/^渔/});
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button',{name:'载入研究工作区'}));
  const first=await screen.findByRole('button',{name:'查看 AAAUSDT 盘面'});
  await waitFor(()=>expect(first).toBeEnabled());
  const second=screen.getByRole('button',{name:'查看 BBBUSDT 盘面'});
  fireEvent.click(first);
  expect(first).toBeDisabled();
  expect(second).toBeEnabled();
  fireEvent.click(second);
  expect(jump.mock.calls).toEqual([['AAAUSDT',123],['BBBUSDT',124]]);
  await act(async()=>pending[0]({ok:true}));
  expect(second).toBeDisabled();
  expect(screen.getAllByTestId('quality-fish-row')).toHaveLength(2);
  await act(async()=>pending[1]({ok:true}));
  expect(screen.queryByTestId('fish-panel')).toBeNull();
  fireEvent.click(toggle);
  expect(await screen.findAllByTestId('quality-fish-row')).toHaveLength(2);
  expect(screen.queryByRole('button',{name:'查看 CCCUSDT 盘面'})).toBeNull();
},30000);
