import { useState } from 'react';
import { USDT_LIST_CACHED, USDT_LIST_RECHECK, USDT_LIST_SUPERSEDED } from '@/lib/fish/usdtIssueText';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { InstantPositionsContext } from '@/contexts/FishQualityContext';
import { useUsdtLiveTrading } from '@/hooks/useUsdtLiveTrading';
import { manualPositionAnchor } from '@/hooks/useBinanceManualMonitor';
import { usdtMirrorKey, usdtMirrorRevision } from '@/lib/fish/usdtPositionMirror';
import { PositionChartOpenerContext } from '@/contexts/PositionChartOpenerContext';
import { FishUsdtPositions, UsdtPositionRows } from '../FishUsdtPositions';
import { PositionPanel } from '../PositionPanel';
import { TradingDeskActionPanel, type DeskMode } from '../TradingDeskActionPanel';
import type { PositionChartPreview } from '../PositionMarketPreview';
import { usdtPositionValue, type UsdtMirrorPosition } from '@/lib/fish/usdtPositionMirror';

vi.mock('@/hooks/useInstantPositionQuote', () => ({ useInstantPositionQuote: () => ({ value: null }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'mirror-owner' } }) }));
vi.mock('@/contexts/TradingContext', () => ({ useTradingContext: () => ({ tradingMode: 'direct' }) }));

const at=Date.parse('2026-11-15T19:28:42.697+08:00');
const position:UsdtMirrorPosition={symbol:'BEATUSDT',positionSide:'LONG',direction:'long',
  quantity:'100.000',entryPrice:'0.0822712',markPrice:'0.08236000',unrealizedPnl:'0.00888000',updatedAt:at};

it('shows floating P&L separately and labels only ledger-confirmed Binance mirror fills', async () => {
  const opening = {id:'10',orderId:'100',side:'BUY',action:'open',price:'1',quantity:'5',positionQuantity:'5',at} as const;
  const sold = { ...opening,id:'11',orderId:'101',side:'SELL',action:'reduce',at:at+1000 } as const;
  const history = {openedAt:at,fills:[opening,sold,{...sold,id:'12'},{...sold,id:'13',orderId:'102'}]};
  const live = {snapshot:{observedAt:at,positions:[position]},histories:new Map([[usdtMirrorRevision(position),history]])};
  const receipt = {id:'10',at,price:1,quantity:5,realized:0,commission:0,commissionAsset:'USDT'};
  const entry = {actionId:'open',orderId:'100',side:'BUY',fills:[receipt]} as const;
  const exit = {actionId:'mirror:2',orderId:'101',side:'SELL',fills:[
    {...receipt,id:'11',realized:2.5},{...receipt,id:'13',realized:10}
  ]} as const;
  const status = {id:'capture-1',market:position.symbol,executions:[entry,exit]};
  const rows = (statuses:unknown[]) => <UsdtPositionRows live={live as never} followStatuses={statuses as never} openingAlgorithms={new Map([['capture-1','ADX-自制 原值 · BSS 原值']])}/>;
  const view = render(rows([status]));
  expect(screen.getByText(position.symbol).closest('summary')!.querySelector('summary > span')!.children[1]).toHaveTextContent('ADX-自制/BSS');
  expect(screen.getByTitle('ADX-自制 原值 · BSS 原值')).toBeVisible();
  view.rerender(rows([{...status,executions:[{...entry,orderId:'999'}]}]));
  expect(screen.getByTitle('暂无可核实的首仓捕捞算法')).toHaveTextContent('—');
  view.rerender(rows([]));
  expect(screen.getByTitle('暂无可核实的首仓捕捞算法')).toHaveTextContent('—');
  view.rerender(rows([status]));
  expect(screen.queryByText(/^余仓浮动盈亏/)).not.toBeInTheDocument();
  expect(screen.getByText('镜像减仓已实现 +2.5 USDT（手续费前）')).toBeInTheDocument();
  expect(screen.getByTitle('镜像减仓已成交')).toHaveTextContent('已镜像');
  fireEvent.click(screen.getByText(position.symbol));
  expect(await screen.findByRole('cell',{name:'减仓（部分镜像已核实）'})).toBeVisible();
  expect(screen.queryByText('算法类型 ADX-自制 原值 · BSS 原值')).not.toBeInTheDocument();
  expect(screen.getAllByRole('cell',{name:'减仓'})).toHaveLength(1);
  for (const executions of [[entry,{...exit,fills:[]}],[entry,{...exit,actionId:'manual-reduction'}],[{...entry,orderId:'999'},exit]]) {
    view.rerender(rows([{...status,executions}]));
    expect(screen.queryByText(/镜像减仓已实现/)).not.toBeInTheDocument();
    expect(screen.queryByRole('cell',{name:'镜像减仓'})).not.toBeInTheDocument();
  }
});

it('shows and clears real exchange positions in both views with one shared read of each opening', async () => {
  let positions: UsdtMirrorPosition[] = [];
  const openChart = vi.fn();
  const readPositionHistory=vi.fn(async ()=>({openedAt:at,fills:[]}));
  const follow = {
    connected: true, positionMirror: 1 as const, readPositionHistory,
    readPositions: vi.fn(async () => ({ observedAt: at, positions })),
    readCampaigns: async () => ({ observedAt: at, campaigns: [] }),
  };
  function Fixture() {
    const live = useUsdtLiveTrading('mirror-owner', follow);
    return <InstantPositionsContext.Provider value={{ positions: [], usdtFollow: follow, usdtLive: live } as never}>
      <div data-testid="fish"><FishUsdtPositions follow={follow as never} live={live}/></div>
      <div data-testid="main-positions"><PositionPanel deskMode="live" positionsMap={{}} ordersMap={{}} tradeHistory={[]} priceMap={{}}
        activeSymbol="EVAAUSDT" activeTab="positions" onOpenPositionChart={openChart} onClosePosition={vi.fn()} onCancelOrder={vi.fn()} onTabChange={vi.fn()}/></div>
    </InstantPositionsContext.Provider>;
  }
  render(<Fixture/>);
  const fish = within(screen.getByTestId('fish'));
  const table = within(screen.getByTestId('main-positions'));
  await waitFor(() => expect(follow.readPositions).toHaveBeenCalledTimes(1));
  const heading = fish.getByRole('button', {name: /币安实盘持仓/});
  expect(heading).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(heading);
  expect(table.getByRole('button',{name:'仓位(0)'})).toBeVisible();
  const short:UsdtMirrorPosition={...position,positionSide:'SHORT',direction:'short',quantity:'21.005',unrealizedPnl:'-0.001'};
  positions = [{...position, marginMode:'isolated', isolatedWallet:'10.39770284', positionInitialMargin:'1'}, short];
  fireEvent(document, new Event('visibilitychange'));
  expect(await table.findByRole('button',{name:'仓位(2)'})).toBeVisible();
  expect(heading).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(heading);
  expect(heading).toHaveAttribute('aria-expanded', 'true');
  expect(fish.getByText('数量 100 BEAT').closest('details')).not.toHaveAttribute('open');
  expect(fish.getByText('数量 100 BEAT')).toBeInTheDocument();
  expect(fish.getAllByText('均价 0.0822712')).toHaveLength(2);
  expect(table.getByText('100.0000 BEAT')).toBeVisible();
  expect(table.getByText('21.0050 BEAT')).toBeVisible();
  expect(table.getByTitle('名义仓位 8.236 USDT')).toBeVisible();
  expect(table.getAllByRole('cell', {name:'开仓价格'}).map(cell=>cell.textContent)).toEqual(['0.082271','0.082271']);
  expect(table.getByText('-0.00 USDT')).toBeVisible();
  expect(table.getByText('10.40 USDT')).toBeVisible();
  expect(table.getByText('+0.01 USDT')).toBeVisible();
  expect(table.getByText('+0.89%')).toBeVisible();
  fireEvent.click(table.getAllByRole('button', {name:'BEATUSDT'})[0]);
  expect(openChart).toHaveBeenCalledWith('BEATUSDT', undefined, 'BEATUSDT:LONG');
  expect(table.queryByRole('region',{name:'币安实盘持仓'})).not.toBeInTheDocument();
  await waitFor(() => expect(table.getAllByText('开仓时间 2026-11-15 19:28:42.697')).toHaveLength(2));
  expect(fish.getAllByTitle('2026-11-15 19:28:42.697')).toHaveLength(2);
  expect(readPositionHistory).toHaveBeenCalledTimes(2);
  expect(table.queryByRole('button',{name:'一键平仓'})).not.toBeInTheDocument();
  fireEvent.click(table.getByRole('checkbox',{name:'隐藏其他合约'}));
  expect(table.queryByText('100.0000 BEAT')).not.toBeInTheDocument();
  expect(fish.getByText('数量 100 BEAT')).toBeInTheDocument();
  fireEvent.click(table.getByRole('checkbox',{name:'隐藏其他合约'}));
  positions = [];
  fireEvent(document,new Event('visibilitychange'));
  await waitFor(()=>expect(table.queryByTestId('usdt-live-position')).not.toBeInTheDocument());
  expect(table.getByRole('button',{name:'仓位(0)'})).toBeVisible();
});

it('offers a monitoring anchor only for a verified manual USDT long', () => {
  const fill = {id:'11',orderId:'10',at,side:'BUY',action:'open'};
  const live = {histories:new Map([[usdtMirrorRevision(position),{openedAt:at,fills:[fill]}]])} as never;
  const anchor = manualPositionAnchor(live, position, []);
  expect(anchor).toEqual({symbol:position.symbol,positionSide:'LONG',openedAt:at,openingTradeId:'11',openingOrderId:'10'});
  expect(manualPositionAnchor(live, {...position,direction:'short',positionSide:'SHORT'}, [])).toBeUndefined();
  expect(manualPositionAnchor(live, position, [{id:'follow-campaign',symbol:position.symbol,
    executions:[{actionId:'open',orderId:'10',fills:[fill]}]}] as never)).toBeUndefined();
  expect(manualPositionAnchor(live, {...position,updatedAt:at+1}, [])).toBeUndefined();
});

it('keeps decimal precision when calculating quote values', () => {
  expect(usdtPositionValue('100.000','0.08236000')).toBe('8.236');
  expect(usdtPositionValue('0.000000000000000123','0.0081')).toBe('0.0000000000000000009963');
});

it('switches the position list and its controls together with the trading desk', () => {
  const manage = vi.fn();
  const open = vi.fn();
  const closePreview = vi.fn();
  const follow = { connected: true, positionMirror: 1, statuses: [] };
  const instantPosition = { id: 'sim', recordId: 'fish', source: {id:'signal', symbol:position.symbol, timeMs:at},
    buyAt:at, detectors:[], entryPrice:0.08, marginUsdt:10, leverage:5 };

  function Desk({ positions, preview = null }: { positions: UsdtMirrorPosition[], preview?: PositionChartPreview | null }) {
    const [mode, setMode] = useState<DeskMode>('live');
    const live = { snapshot: { observedAt: at, positions }, histories: new Map(), retryPositions: vi.fn() };
    return <InstantPositionsContext.Provider value={{ positions: [instantPosition], usdtFollow: follow, usdtLive: live } as never}>
      <TradingDeskActionPanel preview={preview} mode={mode} onModeChange={setMode} onManagePosition={manage}
        onOpenChart={open} onClosePreview={closePreview}><p>模拟面板</p></TradingDeskActionPanel>
      <PositionPanel deskMode={mode} positionsMap={{}} ordersMap={{}} tradeHistory={[]} priceMap={{}}
        activeSymbol={position.symbol} activeTab="positions" onClosePosition={vi.fn()} onCancelOrder={vi.fn()} onTabChange={vi.fn()}/>
    </InstantPositionsContext.Provider>;
  }

  const { rerender } = render(<Desk positions={[]}/>);
  expect(screen.getByRole('button', {name:'币安实盘', pressed:true})).toBeVisible();
  expect(screen.getByRole('button', {name:'仓位(0)'})).toBeVisible();
  expect(screen.queryByTestId('instant-position')).not.toBeInTheDocument();

  rerender(<Desk positions={[position]} preview={{symbol:position.symbol, livePositionKey:'BEATUSDT:LONG', live:true, at}}/>);
  expect(screen.getByRole('region', { name: '币安实盘仓位管理' })).toHaveTextContent('100.0000 BEAT');
  expect(screen.getByTestId('usdt-live-position')).toBeVisible();
  expect(manage).toHaveBeenLastCalledWith('BEATUSDT:LONG');
  expect(screen.getByRole('button', {name:'仓位(1)'})).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: '模拟交易' }));
  expect(closePreview).toHaveBeenCalledOnce();
  expect(screen.getByText('模拟面板')).toBeVisible();
  expect(screen.getByTestId('instant-position')).toBeVisible();
  expect(screen.queryByTestId('usdt-live-position')).not.toBeInTheDocument();
  expect(screen.getByRole('button', {name:'仓位(1)'})).toBeVisible();
  expect(manage).toHaveBeenLastCalledWith(undefined);

  rerender(<Desk positions={[position]}/>);
  fireEvent.click(screen.getByRole('button', { name: '币安实盘' }));
  expect(screen.getByTestId('usdt-live-position')).toBeVisible();
  expect(screen.queryByTestId('instant-position')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查看盘面' }));
  expect(open).toHaveBeenCalledWith('BEATUSDT', 'BEATUSDT:LONG');
});

// 【用户要求】2026-12-07 持仓列表表头在上、各列对齐、表头可排序；名义仓位与浮动盈亏两位小数。
it('lists live positions under one sortable header with two-decimal notional and P&L', () => {
  const rows = [
    { ...position, symbol: 'MMTUSDT', quantity: '5752', markPrice: '0.10464600', unrealizedPnl: '12.38837' },
    { ...position, symbol: 'MORPHOUSDT', quantity: '300', markPrice: '1.81618260', unrealizedPnl: '3.9977146' },
    { ...position, symbol: 'PONSUSDT', quantity: '1000', markPrice: '0.536978', unrealizedPnl: '-4.348' },
  ];
  // 默认按开仓时间新→旧：PONS 最晚、MMT 最早。
  const opened = (symbol: string, openedAt: number) => [usdtMirrorRevision(rows.find(row => row.symbol === symbol)!), { openedAt, fills: [] }] as const;
  const histories = new Map([opened('MMTUSDT', at), opened('MORPHOUSDT', at + 60_000), opened('PONSUSDT', at + 120_000)]);
  render(<UsdtPositionRows live={{ snapshot: { observedAt: at, positions: rows }, histories } as never}/>);
  expect(screen.getAllByText(/^(MMT|MORPHO|PONS)USDT$/).map(node => node.textContent)).toEqual(['PONSUSDT', 'MORPHOUSDT', 'MMTUSDT']);
  fireEvent.click(screen.getByRole('button', { name: '开仓' }));
  const order = () => screen.getAllByText(/^(MMT|MORPHO|PONS)USDT$/).map(node => node.textContent);
  expect(screen.getAllByRole('columnheader').map(cell => cell.textContent))
    .toEqual(['合约', '算法类型', '名义仓位', '杠杆', '浮动盈亏', '镜像', '加仓', '几何仓位 M', '盈亏比 b', '开仓', '盘面', '战役']);
  expect(screen.getByText('+12.39')).toBeVisible();
  expect(screen.getByText('-4.35')).toBeVisible();
  expect(screen.getByTitle('名义仓位 601.92 USDT')).toHaveTextContent('601.92');
  expect(screen.getByRole('columnheader', { name: '开仓' })).toHaveAttribute('aria-sort', 'ascending');
  expect(order()).toEqual(['MMTUSDT', 'MORPHOUSDT', 'PONSUSDT']);
  const header = (name: string) => screen.getByRole('button', { name });
  expect(screen.getAllByRole('columnheader').filter(cell => cell.querySelector('svg'))).toEqual([header('开仓').parentElement]);
  fireEvent.click(header('浮动盈亏'));
  expect(screen.getAllByRole('columnheader').filter(cell => cell.querySelector('svg'))).toEqual([header('浮动盈亏').parentElement]);
  expect(screen.getByRole('columnheader', { name: '浮动盈亏' })).toHaveAttribute('aria-sort', 'descending');
  expect(order()).toEqual(['MMTUSDT', 'MORPHOUSDT', 'PONSUSDT']);
  fireEvent.click(header('浮动盈亏'));
  expect(order()).toEqual(['PONSUSDT', 'MORPHOUSDT', 'MMTUSDT']);
  fireEvent.click(header('名义仓位'));
  expect(order()).toEqual(['MMTUSDT', 'MORPHOUSDT', 'PONSUSDT']);
  fireEvent.click(header('合约'));
  expect(screen.getByRole('columnheader', { name: '合约' })).toHaveAttribute('aria-sort', 'ascending');
  fireEvent.click(header('合约'));
  expect(order()).toEqual(['PONSUSDT', 'MORPHOUSDT', 'MMTUSDT']);
});

it('opens the holding chart in place and its campaign in a new tab from each live row', () => {
  const opening = {id:'10',orderId:'100',side:'BUY',action:'open',price:'1',quantity:'5',positionQuantity:'5',at} as const;
  const live = {snapshot:{observedAt:at,positions:[position]},histories:new Map([[usdtMirrorRevision(position),{openedAt:at,fills:[opening]}]])};
  const open = vi.fn();
  render(<PositionChartOpenerContext.Provider value={open}><UsdtPositionRows live={live as never}/></PositionChartOpenerContext.Provider>);
  for (const label of ['盘面', '战役']) {
    const header = screen.getByRole('columnheader', { name: label });
    expect(header.querySelector('svg, .sr-only')).toBeNull();
    expect(header).toHaveTextContent(label);
  }
  const chart = screen.getByRole('button', { name: '打开 BEATUSDT 盘面' });
  expect(chart.textContent).toBe('');
  expect(chart.querySelector('svg')).toBeTruthy();
  fireEvent.click(chart);
  expect(open).toHaveBeenCalledWith('BEATUSDT', undefined, usdtMirrorKey(position));
  expect(screen.getByText('数量 100 BEAT').closest('details')).not.toHaveAttribute('open');
  const campaign = screen.getByRole('link', { name: '打开 BEATUSDT 交易战役' });
  expect(campaign).toHaveAttribute('href', '/journal/campaigns/fish-instant-live-BEATUSDT-LONG-long-10-100');
  expect(campaign).toHaveAttribute('target', '_blank');
  expect(campaign.textContent).toBe('');
  expect(campaign.querySelector('svg')).toBeTruthy();
});

it('shows the Binance leverage column derived from initial margin', () => {
  const live = {snapshot:{observedAt:at,positions:[{...position, positionInitialMargin:'1.6472'}]},histories:new Map()};
  render(<UsdtPositionRows live={live as never}/>);
  expect(screen.getByRole('columnheader',{name:/杠杆/})).toBeInTheDocument();
  expect(screen.getByTitle('杠杆 5 倍')).toHaveTextContent('5x');
});

it.each(['managed','follow-only','linked-only'])('shows the target deficit and add pause in red, then clears the message (%s)',mode=>{
  const opening={id:'10',orderId:'100',side:'BUY',action:'open',price:'3',quantity:'186',positionQuantity:'186',at};
  const p={...position,symbol:'BTWUSDT',quantity:'186'};
  const text='止损 186/186，目标 3.2504（合约价）覆盖 74/186，目标缺口 112，其余 112 @ 3.2442，暂停加仓';
  const renderRow=(issue?:string)=>{
    const status={id:'capture',symbol:p.symbol,market:p.symbol,followMonitorTemplateId:mode==='linked-only'?undefined:'frozen',issue,
      executions:[{actionId:'open',orderId:'100',side:'BUY',fills:[{...opening,quantity:186,price:3}]}]};
    const live={snapshot:{observedAt:at,positions:[p]},histories:new Map([[usdtMirrorRevision(p),{openedAt:at,fills:[opening]}]]),
      management:mode==='managed'?{positions:[{position:{anchor:{symbol:p.symbol,positionSide:p.positionSide,openedAt:at},monitor:{templateId:'frozen',plan:{}}},status}]}:undefined};
    return <UsdtPositionRows live={live as never} followStatuses={[status] as never}/>;
  };
  const view=render(renderRow(text));
  fireEvent.click(screen.getByText('BTWUSDT'));
  expect(screen.getByText(text)).toHaveClass('text-destructive');
  view.rerender(renderRow());
  expect(screen.queryByText(text)).not.toBeInTheDocument();
});

it('does not present the previous empty list as current while verifying or after a second superseded read', () => {
  const rows = (issue?: string) => <UsdtPositionRows live={{ snapshot: {observedAt:123,positions:[]},
    histories:new Map(), retryPositions:vi.fn(), issue } as never}/>;
  const view = render(rows(USDT_LIST_RECHECK));
  expect(screen.getByRole('status')).toHaveTextContent('持仓与止损核验中 · 上次快照');
  const details = screen.getByRole('button',{name:'查看持仓同步完整状态'});
  fireEvent.click(details);
  expect(screen.getByText(USDT_LIST_RECHECK)).toBeVisible();
  fireEvent.click(details);
  expect(screen.queryByText('空仓')).toBeNull();
  view.rerender(rows(USDT_LIST_SUPERSEDED));
  expect(screen.getByRole('alert')).toHaveTextContent(USDT_LIST_SUPERSEDED);
  expect(screen.queryByText('空仓')).toBeNull();
  view.rerender(rows());
  expect(screen.getByText('空仓')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([[], [position]].map(positions=>({positions})))('labels cached positions while rechecking without a repeated alert', ({positions})=>{
  render(<UsdtPositionRows live={{ snapshot: {observedAt:at, positions}, histories:new Map(),
    retryPositions:vi.fn(), issue:USDT_LIST_CACHED } as never}/>);
  expect(screen.getByText(positions.length?'上次 1 笔 · 核验中':'上次空仓 · 核验中')).toBeVisible();
  expect(screen.getByLabelText(/同步于 .*19:28:42/)).toHaveTextContent(/\d{4}-\d{2}-\d{2} 19:28:42/);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('空仓')).toBeNull();
  if(positions.length) expect(screen.getByText('BEATUSDT')).toBeVisible();
});

it('opens only the selected live radar without toggling the exchange details',async()=>{
  const live={snapshot:{observedAt:at,positions:[position]},histories:new Map()};
  render(<UsdtPositionRows live={live as never}/>);
  const button=screen.getByRole('button',{name:'BEATUSDT 趋势雷达'});
  fireEvent.click(button);
  expect(await screen.findByLabelText('BEATUSDT 趋势评分',{}, {timeout:5000})).toBeVisible();
  expect(button.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(button);
  expect(screen.queryByLabelText('BEATUSDT 趋势评分')).toBeNull();
});
