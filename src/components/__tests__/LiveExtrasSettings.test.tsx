import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {readWatchdogCloud,registerWatchdog,newWatchdogToken,watchdogExecutorConfig,type ExecutorWatchdogCloud} from '@/lib/fish/executorWatchdog';
import {readWatchdogMailReceipts} from '@/lib/fish/watchdogMailStatus';
import { LiveExtrasSettings } from '@/components/LiveExtrasSettings';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { instantMonitorTemplateIssue } from '@/lib/fish/instantMonitorSettings';
import { makeDbl5Sell } from '@/lib/fish/qualityDbl5Sell';
import { freezeQualityPlan, planVersionChanges } from '@/lib/fish/qualityPlanVersions';
import { LIVE_ADDITION_V2 } from '@/lib/fish/usdtLiveAddition';
import { LIVE_ENTRY_V2, LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '@/lib/fish/usdtLiveEntryV2';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '@/lib/fish/usdtNativeStop';
import { ACCOUNT_BREAKER_VERSION, isAccountBreakerTriggered } from '@/lib/fish/executorBreaker';
import { activeLiveExtrasTemplates, defaultLiveExtrasConfig, deleteLiveExtrasTemplate, mergeLiveExtrasStores, upsertLiveExtrasTemplate } from '@/lib/fish/liveExtrasSettings';
import { newQualityStudy } from '@/lib/fish/quality';
import type { FishQualityState } from '@/hooks/useFishQuality';

vi.mock('@/lib/fish/watchdogMailStatus', async () => {
  const actual = await vi.importActual<typeof import('@/lib/fish/watchdogMailStatus')>('@/lib/fish/watchdogMailStatus');
  return {...actual, readWatchdogMailReceipts:vi.fn().mockResolvedValue({})};
});

vi.mock('@/lib/fish/executorWatchdog', async () => {
  const actual = await vi.importActual<typeof import('@/lib/fish/executorWatchdog')>('@/lib/fish/executorWatchdog');
  return { ...actual, readWatchdogCloud: vi.fn().mockResolvedValue(null),registerWatchdog:vi.fn(),
    newWatchdogToken:vi.fn(async()=>({token:'fixture-token',hash:'fixture-hash'})),
    watchdogExecutorConfig:vi.fn((owner,token)=>({owner,token,url:'https://fixture.invalid',key:'fixture'})) };
});

vi.mock('@/lib/simStateSync', async () => {
  const actual = await vi.importActual<typeof import('@/lib/simStateSync')>('@/lib/simStateSync');
  return {
    ...actual,
    hydrateSimState: vi.fn().mockResolvedValue({ status: 'empty' }),
    pushSimStateImmediately: vi.fn().mockResolvedValue(true),
  };
});

function makeFrozenMonitorPlan(overrides?: {
  liveEntryVersion?: typeof LIVE_ENTRY_V2 | typeof LIVE_ENTRY_V3 | typeof LIVE_ENTRY_V4 | typeof LIVE_ENTRY_V5;
  nativeStopVersion?: typeof NATIVE_STOP_TIGHTEST_VERSION | typeof NATIVE_STOP_TEMPLATE_LINES_VERSION;
  liveAdditionVersion?: typeof LIVE_ADDITION_V2;
}) {
  const sell = makeDbl5Sell('sell-dbl5-guard', 0.7, []);
  return freezeQualityPlan({
    id: 'plan-monitor-1',
    label: '监测_20261208_B',
    metric: sell.rule.metric,
    snapshot: sell.snapshot,
    rule: sell.rule,
    ...overrides,
  });
}

describe('LiveExtrasSettings 5 fixes', () => {
  it('59ebbaa2: 任意交错编辑只改变对应账本和熔断字段', () => {
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    const view=render(<Dialog open><DialogContent><LiveExtrasSettings state={state} done={()=>{}}/></DialogContent></Dialog>);
    const fields = ['实盘看门狗收件邮箱', '模拟盘看门狗收件邮箱', '当日亏损上限（USDT）', '权益回撤上限（%）']
      .map(name => screen.getByLabelText(name) as HTMLInputElement);
    const expected = fields.map(input => input.value);
    for (const [n, i] of [0, 2, 1, 3, 1, 0, 3, 2].entries()) {
      expected[i] = i < 2 ? 'ops' + n + '@example.test' : String(n + 1);
      fireEvent.change(fields[i], {target:{value:expected[i]}});
      expect(fields.map(input => input.value)).toEqual(expected);
    }
    view.unmount();
  });
  it('实盘心跳正常时仍单独显示报警邮件缺少密钥',async()=>{
    const read=vi.mocked(readWatchdogCloud), readMail=vi.mocked(readWatchdogMailReceipts);
    read.mockResolvedValue({enabled:true,recipient:'ops@example.test',last_beat_at:new Date().toISOString(),
      notified_state:'ok',notified_detail:null,notified_at:null,last_mail_error:null});
    readMail.mockResolvedValue({live:{state:'not_attempted',configProblem:'missing_api_key',attemptedAt:null,
      acceptedAt:null,providerId:null,error:null}});
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    const follow={owner:'test',connected:true,watchdog:{configured:true,version:'executor-watchdog-v1'}};
    const view=render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    await screen.findByText('已开启');
    await screen.findByText(/报警邮件不可用.*缺少 Resend 发信密钥/);
    expect(screen.getByText(/暂无发送尝试或回执/)).toBeTruthy();
    expect(screen.queryByText(/live-close-fastlane-v1/)).toBeNull();
    expect(screen.getByText(/模拟盘全平将联动实盘退出/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('退出与接管内置规则'));
    expect(await screen.findByText(/live-close-fastlane-v1/)).toBeTruthy();
    view.unmount(); read.mockResolvedValue(null); readMail.mockResolvedValue({});
  });

  it('云端读超时会退出等待，可重试且晚回报不覆盖最近确认状态', async () => {
    const state = {account:'test', study:newQualityStudy(), ready:true} as FishQualityState;
    const read = vi.mocked(readWatchdogCloud);
    read.mockClear();
    let completeInitial!: (row: ExecutorWatchdogCloud | null) => void;
    const row: ExecutorWatchdogCloud = {enabled:true, recipient:'ops@example.test', last_beat_at:new Date().toISOString(),
      notified_state:'ok', notified_detail:null, notified_at:null, last_mail_error:null};
    read.mockImplementationOnce(() => new Promise(resolve => { completeInitial = resolve; }))
      .mockResolvedValueOnce(row).mockRejectedValueOnce(Error('fixture polling error')).mockResolvedValue(row);
    const follow = {owner:'test', connected:true, watchdog:{configured:true, version:'executor-watchdog-v1'}};
    vi.useFakeTimers();
    try {
      const view = render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
      const email = screen.getByLabelText('实盘看门狗收件邮箱') as HTMLInputElement;
      expect(screen.getByText('云端状态待核对')).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
      expect(read.mock.calls[0]?.[1]?.aborted).toBe(true);
      expect(screen.getByText(/等待云端响应超时/)).toBeTruthy();
      await act(async () => { fireEvent.click(screen.getByRole('button',{name:'重新读取云端状态'})); });
      expect(email.value).toBe(row.recipient);
      expect(screen.getByText('已开启')).toBeTruthy();
      await act(async () => { completeInitial(null); });
      expect(email.value).toBe(row.recipient);
      await act(async () => { await vi.advanceTimersByTimeAsync(22_000); });
      expect(screen.getByText(/fixture polling error.*保留上次读取结果/)).toBeTruthy();
      expect(email.value).toBe(row.recipient);
      view.unmount();
    } finally {
      vi.useRealTimers();
      read.mockResolvedValue(null);
    }
  });

  it('看门狗从正常入口开启、填写测试邮箱、回读云端心跳、重开后关闭',async()=>{
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    let cloud:ExecutorWatchdogCloud|null=null;
    const read=vi.mocked(readWatchdogCloud), register=vi.mocked(registerWatchdog);
    read.mockImplementation(async()=>cloud);
    register.mockImplementation(async(_hash,recipient,enabled)=>{cloud={enabled,recipient,last_beat_at:null,notified_state:'ok',
      notified_detail:null,notified_at:null,last_mail_error:null};});
    const follow={connected:true,owner:'test',watchdog:{version:'executor-watchdog-v1',configured:false,verifyBeat:true},
      configureWatchdog:vi.fn(async(config)=>{follow.watchdog.configured=!!config;if(config)cloud!.last_beat_at=new Date().toISOString();
        return {watchdog:{...follow.watchdog}};})};
    const renderPanel=()=>render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    let view=renderPanel();await waitFor(()=>expect(read).toHaveBeenCalled());
    const checkbox=()=>screen.getByLabelText('实盘云端看门狗（executor-watchdog-v1）');
    const email=()=>screen.getByLabelText('实盘看门狗收件邮箱') as HTMLInputElement;
    fireEvent.click(checkbox());fireEvent.change(email(),{target:{value:'ops@example.test'}});
    fireEvent.click(screen.getByRole('button',{name:'应用到当前实盘'}));
    await screen.findByText(/实盘心跳已被云端接收/);
    expect(follow.configureWatchdog.mock.calls.length).toBe(1);
    view.unmount();view=renderPanel();
    await waitFor(()=>expect(email().value).toBe('ops@example.test'));expect((checkbox() as HTMLInputElement).checked).toBe(true);
    fireEvent.click(checkbox());fireEvent.click(screen.getByRole('button',{name:'应用到当前实盘'}));
    await waitFor(()=>expect(cloud?.enabled).toBe(false));expect(cloud?.recipient).toBe('ops@example.test');
    await waitFor(()=>expect(follow.watchdog.configured).toBe(false));view.unmount();
    read.mockResolvedValue(null);
  });

  it('首次云端读取仍在等待时，应用会重新读取并保留手填邮箱', async () => {
    const state = {account:'test', study:newQualityStudy(), ready:true} as FishQualityState;
    const read = vi.mocked(readWatchdogCloud);
    const register = vi.mocked(registerWatchdog);
    read.mockClear();
    register.mockClear();
    let resolveInitial!: (value: ExecutorWatchdogCloud | null) => void;
    const initial = new Promise<ExecutorWatchdogCloud | null>(resolve => { resolveInitial = resolve; });
    let cloud: ExecutorWatchdogCloud | null = null;
    read.mockImplementationOnce(() => initial).mockImplementation(async () => cloud);
    register.mockImplementation(async (_hash, recipient, enabled) => {
      cloud = {enabled, recipient, last_beat_at:null, notified_state:'ok',
        notified_detail:null, notified_at:null, last_mail_error:null};
    });
    const follow = {
      connected:true, owner:'test', watchdog:{version:'executor-watchdog-v1', configured:false},
      configureWatchdog:vi.fn(async () => {
        cloud!.last_beat_at = new Date().toISOString();
        return {watchdog:{...follow.watchdog, configured:true}};
      }),
    };
    const view = render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    await screen.findByText('云端状态待核对');
    expect(read).toHaveBeenCalledTimes(1);
    const email = screen.getByLabelText('实盘看门狗收件邮箱') as HTMLInputElement;
    fireEvent.click(screen.getByLabelText('实盘云端看门狗（executor-watchdog-v1）'));
    fireEvent.change(email, {target:{value:'ops@example.test'}});
    fireEvent.click(screen.getByRole('button',{name:'应用到当前实盘'}));
    await screen.findByText(/实盘心跳已被云端接收/);
    expect(read).toHaveBeenNthCalledWith(2, 'test', expect.any(AbortSignal));
    expect(register).toHaveBeenCalledWith('fixture-hash', 'ops@example.test', true, expect.any(AbortSignal));
    await act(async () => resolveInitial(null));
    expect(email.value).toBe('ops@example.test');
    expect(follow.configureWatchdog).toHaveBeenCalledTimes(1);
    view.unmount();
    read.mockResolvedValue(null);
  });

  it('部分配对及云端拒绝逐段反馈，明确修复才重配，复用执行器摘要',async()=>{
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    const read=vi.mocked(readWatchdogCloud),register=vi.mocked(registerWatchdog);
    read.mockResolvedValue({enabled:true,recipient:'ops@example.test',last_beat_at:null,notified_state:'ok',
      last_mail_error:null,notified_detail:null,notified_at:null});
    register.mockResolvedValue(undefined);register.mockClear();
    const local={version:'executor-watchdog-v1',configured:true,verifyBeat:true,lastError:'云端未接受心跳'};
    const follow={connected:true,owner:'test',watchdog:local,
      readWatchdogBinding:vi.fn(async()=>({hash:'existing'})),verifyWatchdog:vi.fn(async()=>({watchdog:local})),
      configureWatchdog:vi.fn()};
    const view=render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    await screen.findByText('心跳失败');
    fireEvent.click(screen.getByRole('button',{name:'修复实盘心跳配对'}));
    fireEvent.click(screen.getByRole('button',{name:'应用到当前实盘'}));
    await screen.findByText(/未确认。云端未接受心跳/);
    expect(register).toHaveBeenCalledWith('existing','ops@example.test',true,expect.anything());
    expect(follow.configureWatchdog).not.toHaveBeenCalled();
    view.unmount();read.mockResolvedValue(null);
  });

  it('云端读失败和旧执行器缺少看门狗能力有明确反馈',async()=>{
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    const read=vi.mocked(readWatchdogCloud);read.mockRejectedValue(Error('fixture cloud unavailable'));
    const register=vi.mocked(registerWatchdog);register.mockClear();
    const view=render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={{owner:'test',connected:true,instantSeatLimit:6} as never} done={()=>{}}/></DialogContent></Dialog>);
    await screen.findByText(/云端读取失败 · fixture/);
    expect(screen.getByText('当前执行器固定上限 6，已用名额待核对')).toBeTruthy();
    expect(screen.getByText(/当前执行器仍将镜像后的余仓计入名额/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('实盘云端看门狗（executor-watchdog-v1）'));
    fireEvent.click(screen.getByRole('button',{name:'应用到当前实盘'}));
    await screen.findByText(/当前执行器未报告看门狗能力/);expect(register).not.toHaveBeenCalled();
    view.unmount();read.mockResolvedValue(null);
  });

  it('备用执行器不将兼容字段显示为账户实际六席',async()=>{
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    const follow={owner:'test',connected:true,instantSeatLimit:6,handoff:{stage:'standby',authorized:false}};
    render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    await screen.findByText('等待执行器报告名额设置');
    expect(screen.queryByRole('button',{name:'保存上限'})).toBeNull();
  });

  it('名额草稿、执行器确认、解除与重新启用独立显示',async()=>{
    const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
    const saved={revision:0,limit:6 as number|null,used:4};
    const readSeatLimit=vi.fn(async()=>({liveSeatLimit:{...saved}}));
    const configureSeatLimit=vi.fn(async(revision:number,limit:number|null)=>{
      expect(revision).toBe(saved.revision);saved.revision++;saved.limit=limit;return {liveSeatLimit:{...saved}};
    });
    const follow={connected:true,owner:'test',instantSeatLimit:6,mirrorSeatRelease:1,liveSeatLimit:{...saved},readSeatLimit,configureSeatLimit};
    render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    expect(screen.getByText(/镜像减仓首笔成交后不占名额/)).toBeTruthy();
    const field=screen.getByLabelText('名额上限');
    fireEvent.change(field,{target:{value:'3'}});expect(screen.getByText('已用 4 / 上限 6')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'保存上限'}));await screen.findByText('已用 4 / 上限 3');
    fireEvent.click(screen.getByRole('button',{name:'解除名额限制'}));await screen.findByText('名额限制已解除 · 已用 4');
    fireEvent.change(field,{target:{value:'2'}});fireEvent.click(screen.getByRole('button',{name:'设置并启用上限'}));
    await screen.findByText('已用 4 / 上限 2');
  });

  it('冷静期从实盘附加展开，显示已核对订单与捕获，解除以执行器回执为准',async()=>{
    const now=Date.now(),period={id:'order:trade',symbol:'EDENUSDT',reason:'策略信号平仓',closedAt:now-1000,
      expiresAt:now+1799000,orderId:'1234',tradeId:'44',fills:[{id:'44',at:now-1000,quantity:'5',price:'0.11507'}],
      captures:[{id:'EDENUSDT@1',capturedAt:now,campaign:'fish-instant-signal'}]};
    let finish!:()=>void;const ready=new Promise<void>(resolve=>finish=resolve);
    const follow={connected:true,owner:'test',cooldown:{revision:1,periods:[period]},
      releaseCooldown:vi.fn(async()=>{await ready;return {cooldown:{revision:2,periods:[{...period,releasedAt:Date.now()}]}};})};
    const state={account:'test',study:newQualityStudy(),ready:true,running:false,filterRunning:false} as FishQualityState;
    render(<Dialog open><DialogContent><LiveExtrasSettings state={state} follow={follow as never} done={()=>{}}/></DialogContent></Dialog>);
    fireEvent.click(screen.getByRole('button',{name:'冷静期 · 1 个合约生效'}));
    expect(screen.getByText('平仓订单 1234')).toBeTruthy();
    expect(screen.getByText('被拦捕获 1 条')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'解除 EDENUSDT 冷静期'}));
    expect(screen.getByRole('button',{name:'冷静期 · 1 个合约生效'})).toBeTruthy();
    await act(async()=>{finish();await ready;});
    expect(screen.getByRole('button',{name:'冷静期 · 0 个合约生效'})).toBeTruthy();
    expect(follow.releaseCooldown).toHaveBeenCalledWith('EDENUSDT','order:trade',expect.anything());
  });
  it('P0 #1: re-freezes working copy when applying liveEntryVersion/nativeStopVersion/liveAdditionVersion without version mismatch or mutating original plan', async () => {
    const originalPlan = makeFrozenMonitorPlan({
      liveEntryVersion: LIVE_ENTRY_V2,
      nativeStopVersion: NATIVE_STOP_TEMPLATE_LINES_VERSION,
    });
    const beforeOriginal = JSON.stringify(originalPlan);
    const savedChoices: unknown[] = [];

    const saveMonitor = vi.fn(async choice => {
      const issue = instantMonitorTemplateIssue(choice);
      if (issue) throw new Error(issue);
      savedChoices.push(choice);
    });

    const state = {
      account: 'user-a',
      study: newQualityStudy(),
      ready: true,
      running: false,
      filterRunning: false,
      instantMonitor: {
        settings: {
          version: 'instant-template-monitor-v1',
          paperExecution: 'paper-recovery-v3',
          templateId: 'tpl-b',
          name: '监测_20261208_B',
          plan: originalPlan,
        },
        save: saveMonitor,
      },
    } as unknown as FishQualityState;

    render(
      <Dialog open>
        <DialogContent>
          <LiveExtrasSettings state={state} done={() => {}} />
        </DialogContent>
      </Dialog>,
    );

    // 切换首仓有效期 v2 -> v5，并勾选实盘加仓 v2
    fireEvent.change(screen.getByLabelText('币安实盘首仓有效期'), { target: { value: LIVE_ENTRY_V5 } });
    fireEvent.click(screen.getByLabelText('币安实盘加仓：完整执行（v2）'));
    fireEvent.click(screen.getByRole('button', { name: '应用到当前实盘' }));

    await waitFor(() => expect(saveMonitor).toHaveBeenCalledTimes(1));
    const saved = savedChoices[0] as { plan: ReturnType<typeof makeFrozenMonitorPlan> };
    expect(saveMonitor.mock.calls[0][1 as number]).toBe('paper-recovery-v3');
    expect(saved.plan.liveEntryVersion).toBe(LIVE_ENTRY_V5);
    expect(saved.plan.liveAdditionVersion).toBe(LIVE_ADDITION_V2);
    expect(planVersionChanges(saved.plan)).toEqual([]);
    expect(instantMonitorTemplateIssue(saved as never)).toBeUndefined();
    // 原模板对象 100% 未修改
    expect(JSON.stringify(originalPlan)).toBe(beforeOriginal);
  });

  it('P0 #2: mergeLiveExtrasStores merges multi-browser templates and honors newer tombstones', () => {
    const base = { version: 1 as const, templates: [] };
    const { store: browserA, template: tplA } = upsertLiveExtrasTemplate(base, '实盘附加_20261209_A', defaultLiveExtrasConfig(), undefined, 1000);
    const { store: browserB } = upsertLiveExtrasTemplate(base, '实盘附加_20261209_B', defaultLiveExtrasConfig(), undefined, 2000);

    const merged = mergeLiveExtrasStores(browserA, browserB);
    expect(activeLiveExtrasTemplates(merged).map(t => t.name)).toEqual(['实盘附加_20261209_B', '实盘附加_20261209_A']);

    const deletedA = deleteLiveExtrasTemplate(merged, tplA.id, 3000);
    const mergedAfterDelete = mergeLiveExtrasStores(browserA, deletedA);
    expect(activeLiveExtrasTemplates(mergedAfterDelete).map(t => t.name)).toEqual(['实盘附加_20261209_B']);
  });

  it('P1 #3 & #4: limits selectable options to v2/v3 for liveEntryVersion and v3 for nativeStopVersion while keeping legacy saved values readable', () => {
    const legacyPlan = makeFrozenMonitorPlan({
      liveEntryVersion: LIVE_ENTRY_V4,
      nativeStopVersion: NATIVE_STOP_TIGHTEST_VERSION,
    });
    const state = {
      account: 'user-a',
      study: newQualityStudy(),
      ready: true,
      running: false,
      filterRunning: false,
      instantMonitor: {
        settings: {
          version: 'instant-template-monitor-v1',
          templateId: 'tpl-legacy',
          name: '旧配置模板',
          plan: legacyPlan,
        },
        save: vi.fn(),
      },
    } as unknown as FishQualityState;

    render(
      <Dialog open>
        <DialogContent>
          <LiveExtrasSettings state={state} done={() => {}} />
        </DialogContent>
      </Dialog>,
    );

    const entrySelect = screen.getByLabelText('币安实盘首仓有效期') as HTMLSelectElement;
    expect(entrySelect.value).toBe(LIVE_ENTRY_V4);
    const enabledEntryOptions = Array.from(entrySelect.options).filter(o => !o.disabled).map(o => o.value);
    expect(enabledEntryOptions).toEqual([LIVE_ENTRY_V2, LIVE_ENTRY_V5]);

    const stopSelect = screen.getByLabelText('币安实盘止损口径') as HTMLSelectElement;
    expect(stopSelect.value).toBe(NATIVE_STOP_TIGHTEST_VERSION);
    const enabledStopOptions = Array.from(stopSelect.options).filter(o => !o.disabled).map(o => o.value);
    expect(enabledStopOptions).toEqual([NATIVE_STOP_TEMPLATE_LINES_VERSION]);
  });

  it('only reports an executor trip and requires confirmation to reset it', async () => {
    expect(
      isAccountBreakerTriggered({
        version: ACCOUNT_BREAKER_VERSION,
        enabled: true,
        maxDrawdownPct: 10,
        drawdownPct: -3477.1,
      }),
    ).toBe(false);
    expect(
      isAccountBreakerTriggered({
        version: ACCOUNT_BREAKER_VERSION,
        enabled: true,
        maxDrawdownPct: 10,
        drawdownPct: 10, lossUsdt: 80, maxLossUsdt: 50,
      }),
    ).toBe(false);

    const baseState = {
      account: 'user-a',
      study: newQualityStudy(),
      ready: true,
      running: false,
      filterRunning: false,
    } as unknown as FishQualityState;

    const { rerender } = render(
      <Dialog open>
        <DialogContent>
          <LiveExtrasSettings
            state={baseState}
            follow={{
              connected: true,
              owner: 'user-a',
              accountBreaker: {
                version: ACCOUNT_BREAKER_VERSION,
                enabled: true,
                maxDrawdownPct: 10,
                drawdownPct: -3477.1, checkedAt: Date.now(), equity:379.26,lossUsdt:0,
              },
            } as never}
            done={() => {}}
          />
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByTestId('live-extras-breaker-badge').textContent).toBe('熔断监控中');
    expect(screen.getByText(/回撤 0%/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'解除熔断'})).toBeNull();
    const configureBreaker=vi.fn().mockResolvedValue({accountBreaker:{version:ACCOUNT_BREAKER_VERSION,enabled:true}});


    rerender(
      <Dialog open>
        <DialogContent>
          <LiveExtrasSettings
            state={baseState}
            follow={{
              connected: true,
              owner: 'user-a',
              accountBreaker: {
                version: ACCOUNT_BREAKER_VERSION,
                enabled: true,
                maxDrawdownPct: 10,
                drawdownPct: 0,
                tripped:{at:Date.now(),reason:'达到回撤上限',pausedByBreaker:true},
              },configureBreaker,
            } as never}
            done={() => {}}
          />
        </DialogContent>
      </Dialog>,
    );
    const badge = screen.getByTestId('live-extras-breaker-badge');
    expect(badge.textContent).toBe('已触发熔断 · 暂停开仓');
    expect(badge.className).toContain('bg-destructive');
    const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try{
      const reset=screen.getByRole('button',{name:'解除熔断'});
      fireEvent.click(reset);
      expect(configureBreaker).not.toHaveBeenCalled();
      fireEvent.click(reset);
      await waitFor(()=>expect(configureBreaker).toHaveBeenCalledOnce());
      expect(configureBreaker.mock.calls[0][0]).toEqual({reset:true});
    }finally{confirm.mockRestore();}
  });
});

describe('实盘附加应用回执', () => {
  const renderApply = (save: ReturnType<typeof vi.fn>, follow?: unknown) => {
    const plan = makeFrozenMonitorPlan({ liveEntryVersion: LIVE_ENTRY_V2 });
    const state = { account: 'user-a', instantMonitor: { settings: { templateId: 't', name: 'T', plan }, save } };
    render(<Dialog open><DialogContent><LiveExtrasSettings state={state as never} follow={follow as never} done={() => {}} /></DialogContent></Dialog>);
    fireEvent.change(screen.getByLabelText('币安实盘首仓有效期'), { target: { value: LIVE_ENTRY_V5 } });
  };
  it('stops at a missing acknowledgement, unlocks the form and never advances on late completion', async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const save = vi.fn(() => new Promise<void>(r => { finish = r; }));
      renderApply(save);
      const button = screen.getByRole('button', { name: '应用到当前实盘' });
      fireEvent.click(button); fireEvent.click(button);
      expect(save).toHaveBeenCalledTimes(1);
      expect(screen.getByText('正在确认首仓/止损/加仓工作副本…')).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
      expect(screen.getByRole('alert').textContent).toContain('结果待核对');
      expect((button as HTMLButtonElement).disabled).toBe(false);
      await act(async () => finish());
      expect(screen.getByRole('alert').textContent).toContain('后续步骤未执行');
      expect(save).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it('keeps the confirmed working copy visible when a subsequent executor operation rejects', async () => {
    const follow = { connected: true, exitTakeover: { enabled: true, decisions: [] },
      configureTakeover: vi.fn().mockRejectedValue(Error('执行器未返回确认')) };
    renderApply(vi.fn().mockResolvedValue(undefined), follow);
    const box = screen.getByTestId('live-extras-stage-5').querySelector('input[type=checkbox]')!;
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: '应用到当前实盘' }));
    const err = await screen.findByRole('alert');
    expect(err.textContent).toContain('已确认首仓/止损/加仓实盘口径');
    expect(err.textContent).toContain('执行端接管退出判定未确认');
    expect(follow.configureTakeover).toHaveBeenCalledTimes(1);
  });
});

it('C1319 由实盘辅助单独确认，旧端、断开和待核账均不允许修改',async()=>{
 const state={account:'test',study:newQualityStudy(),ready:true} as FishQualityState;
 const configureFunding=vi.fn(async(_s:unknown,_enabled:boolean)=>({}));
 const status={version:1,enabled:false,revision:0,session:'unit',suffix:'2345',pending:false};
 const panel=(c1319?:object,connected=true)=><Dialog open><DialogContent><LiveExtrasSettings state={state} done={()=>{}}
   follow={{owner:'acct',connected,handoff:{authorized:true,stage:'active'},c1319,live373:c1319?1:undefined,configureFunding} as never}/></DialogContent></Dialog>;
 const view=render(panel());
 expect(screen.getByRole('region',{name:'C 方案自动补款'})).toHaveTextContent('1323');
 expect(screen.getByRole('region',{name:'C 方案自动补款'})).not.toHaveTextContent('实盘规则已接入');
 view.rerender(panel(status));
 expect(screen.getByRole('region',{name:'C 方案自动补款'})).toHaveTextContent('Return373B 实盘规则已接入');
 fireEvent.click(screen.getByRole('button',{name:'开启自动补款'}));
 expect(configureFunding).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'取消开启'}));
 expect(configureFunding).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'开启自动补款'}));
 fireEvent.click(screen.getByRole('button',{name:'确认开启真实补款'}));
 await waitFor(()=>expect(configureFunding).toHaveBeenCalledOnce());
 expect(configureFunding.mock.calls[0].slice(0,2)).toEqual([status,true]);
 const on={...status,enabled:true,revision:1};
 view.rerender(panel(on));
 fireEvent.click(screen.getByRole('button',{name:'关闭自动补款'}));
 await waitFor(()=>expect(configureFunding).toHaveBeenCalledTimes(2));
 expect(configureFunding.mock.calls[1].slice(0,2)).toEqual([on,false]);
 view.rerender(panel({...on,pending:true}));
 expect(screen.getByRole('button',{name:'关闭自动补款'})).toBeDisabled();
 view.rerender(panel(on,false));
 expect(screen.queryByRole('button',{name:'关闭自动补款'})).toBeNull();
 view.unmount();
});
