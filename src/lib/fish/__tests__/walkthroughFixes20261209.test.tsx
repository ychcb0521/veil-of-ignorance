import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QualityMirrorBoard } from '@/components/journal/QualityMirrorBoard';
import { AdditionSkipEvidence, QualitySellEvidence } from '@/components/journal/QualitySellEvidence';
import { resolveLegExecutionMethods } from '@/lib/legExecutionMethod';
import type { TradeCampaign, TradeJournal } from '@/types/journal';
import type { TradeRecord } from '@/types/trading';
import { instantPendingConditions } from '../instantPendingConditions';
import { qualityMirrorBoard } from '../qualityMirrorBoard';
import { campaignHalfMirror } from '../qualityPresentation';
import { BOX_STOP_CHANNELS_VERSION, BOX_STOP_VERSION, defaultBoxStop, selectBoxStopChannels } from '../qualityBoxStop';
import { POST_MIRROR_PROTECTION_VERSION } from '../qualityPostMirrorProtection';
import { FISH_SCAN_SYMBOL_TIMEOUT_MS, FishTimeoutError, withFishRequestDeadline } from '../shared';
import type { QualityGroup, QualityResult } from '../quality';

describe('2026-12-09 模拟盘走查 P0/P1 工程修复回归', () => {
  it('P0-1: 单币超时隔离机制按时熔断，不拖垮整轮队列', async () => {
    expect(FISH_SCAN_SYMBOL_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
    const parent = new AbortController();
    const start = Date.now();
    await expect(
      withFishRequestDeadline(
        () => new Promise<void>(() => { /* 模拟单币请求永久挂起 */ }),
        parent.signal,
        40,
      ),
    ).rejects.toBeInstanceOf(FishTimeoutError);
    expect(Date.now() - start).toBeLessThan(500);
    expect(parent.signal.aborted).toBe(false);
  });

  it('P0-2: 查看保护准确展示最紧止损线名称、渠道与候选列表，镜像前忽略仅镜像后规则', () => {
    const baseBox = defaultBoxStop();
    const preMirrorBox = selectBoxStopChannels({
      regular: { enabled: true, rule: { ...baseBox, structure: { ...baseBox.structure, kSource: 'guard', buffer: 0 } } },
      impulse: { enabled: false, rule: baseBox },
    });
    const postMirrorBox: typeof baseBox = { ...baseBox, version: BOX_STOP_VERSION, structure: { ...baseBox.structure, kSource: 'guard' as const, buffer: 0.2 } };
    const plan: QualityGroup = {
      id: 'p1',
      label: '监测_20261209_A',
      metric: 'line',
      snapshot: { featureId: 'cbi2', interval: '5m', threshold: 0, direction: '>', average: 0, cbi2: 0, startAverage: 0, previousAverage: 0, cutoffMs: 0 },
      rule: { metric: 'line', direction: '<', threshold: 0.7 },
      mirrorTakeProfit: { enabled: true, gainPct: 2.5, sellPct: 58.3 },
      holdingVetoes: [
        {
          id: 'veto-box-before',
          label: '镜像前箱体',
          kind: 'box-stop',
          direction: '<=',
          threshold: 0,
          enabled: true,
          mirrorStage: { stage: 'before', version: 'holding-mirror-hard-stop-stages-v1' },
          boxStop: preMirrorBox,
        },
        {
          id: 'veto-box-post-only',
          label: '仅镜像后箱体',
          kind: 'box-stop',
          direction: '<=',
          threshold: 0,
          enabled: true,
          activation: POST_MIRROR_PROTECTION_VERSION,
          boxStop: postMirrorBox,
        },
        {
          id: 'veto-free-static',
          label: '自由静态最大回撤',
          kind: 'static-drawdown',
          direction: '>=',
          threshold: 3.5,
          enabled: true,
        },
        {
          id: 'veto-limited-static',
          label: '限制静态最大回撤',
          kind: 'static-drawdown',
          direction: '>=',
          threshold: 3,
          enabled: true,
          limitedStaticVersion: 'holding-limited-static-drawdown-v1',
          mirrorStage: { stage: 'before', version: 'holding-mirror-hard-stop-stages-v1' },
        },
      ],
    };
    const result: QualityResult = {
      key: 'k1',sampleId:'sample',groupId:'p1',
      status: 'open',
      evaluatedAt: 10_000,
      endTime: 10_000,
      entryTime: 1_000,
      entryPrice: 0.1116,
      peakPct: 0.5,
      boxStopStates: {
        'veto-box-before:regular': { line: 0.1091, confirmedAt: 9_000, count: 0 },
        'veto-box-post-only': { line: 0.111, confirmedAt: 9_000, count: 0 },
      },
    };
    const conditions = instantPendingConditions(
      {
        id: 'fish-instant-pons',
        recordId: 'rec-pons',
        buyAt: 1_000,
        entryPrice: 0.1116,
        marginUsdt: 30.2,
        leverage: 20,
        detectors: [],
        source: { id: 's1', symbol: 'PONSUSDT', timeMs: 1_000 },
        monitor: { version: 'instant-template-monitor-v1', templateId: 'tpl-1', name: '监测_20261209_A', plan },
      },
      result,
    );
    const stop = conditions.find(c => c.kind === 'stop')!;
    expect(stop.price).toBeCloseTo(0.1091, 6);
    expect(stop.label).toContain('硬性终止 · 非急拉线：');
    expect(stop.label).toContain('仅在镜像平衡减仓前生效');
    expect(stop.label).not.toContain('自由静态最大回撤');
    // 仅镜像后规则（0.111）在未镜像前不得进入候选列表
    expect(stop.candidates?.some(c => Math.abs(c.price - 0.111) < 1e-6)).toBe(false);
    expect(stop.candidates?.length).toBe(3);
    expect(stop.candidates?.[0].price).toBeCloseTo(0.1091, 6);
  });

  it('P1-3: 镜像明细准确区分初始保证金与名义仓位，不把 604.06 名义标成初始保证金', () => {
    const campaign = {
      id: 'fish-instant-margin',
      opened_at: '2026-12-09T02:00:00.000Z',
      closed_at: '2026-12-09T03:00:00.000Z',
      initial_main_size_usdt: 604.06,
      final_realized_pnl: 15.1,
      actual_evolution: [{ event_type: 'main_opened', entry_price: 1, price: 1 }],
      comparison: {
        section: 'instant',
        holdingMetrics: { status: 'closed', entryPrice: 1, initialNotional: 604.06, totalInvested: 604.06, returnPct: 50, mirrorRealizedPnl: 8.8, remainingPnl: 6.3 },
        instant: { marginUsdt: 30.2, mirrorTakeProfit: { enabled: true, gainPct: 2.5, sellPct: 58.3 }, mirrorFill: { at: Date.parse('2026-12-09T02:30:00.000Z'), price: 1.025, fraction: 0.583, gainPct: 2.5 } },
      },
    } as unknown as TradeCampaign;
    const board = qualityMirrorBoard(campaign)!;
    expect(board.marginBased).toBe(true);
    expect(board.totalInvested).toBeCloseTo(30.2, 2);
    expect(board.initialNotional).toBeCloseTo(604.06, 2);
    render(<QualityMirrorBoard campaign={campaign} />);
    expect(screen.getByTestId('quality-mirror-details')).toHaveTextContent('初始保证金 30.20 USDT（名义仓位 604.06 USDT）');
  });

  it('P1-4: 未镜像持仓显示待触发/未镜像；箱体止损价不拼 %；未镜像前平仓不误弹旧版本提示', () => {
    const openCampaign = {
      comparison: {
        section: 'instant',
        holdingMetrics: { status: 'open', entryPrice: 1, initialNotional: 600 },
        instant: { marginUsdt: 30 },
        sellEvidence: { mirrorTakeProfit: { enabled: true, gainPct: 2.5, sellPct: 58.3 } },
      },
    } as unknown as TradeCampaign;
    const mirror = campaignHalfMirror(openCampaign)!;
    expect(mirror.state).toBe('untriggered');
    expect(mirror.text).toBe('待触发 / 未镜像');

    const evidence = {
      formula: 'DBL5',
      definitionKey: 'k',
      featureId: 'darvas_5m_lower',
      metric: '冗余 ATR',
      version: BOX_STOP_CHANNELS_VERSION,
      interval: '5m',
      halfLifeHours: 6,
      avgHours: 6,
      source: 'historical' as const,
      direction: '<' as const,
      threshold: 0.7,
      reading: 0.024,
      confirmedAt: Date.parse('2026-12-09T02:37:00.000Z'),
      executedAt: Date.parse('2026-12-09T02:37:00.000Z'),
      triggerCause: { id: 'v1', label: 'DBL-5 防守线', kind: 'box-stop' as const, direction: '<=' as const, threshold: 0.02401 },
      addition: { enabled: true,stricterPct:10, source: 'structure' as const, quantityMode: 'calculator' as const },
    };
    const { container } = render(
      <>
        <QualitySellEvidence evidence={evidence} />
        <AdditionSkipEvidence evidence={evidence} />
      </>,
    );
    expect(container.textContent).toContain('<= 0.02401');
    expect(container.textContent).not.toContain('0.02401%');
    expect(container.textContent).not.toContain('旧版本算出来的');
  });

  it('P1-5: 自动模拟单 Legs 准确显示自动（开）/自动（平），不误标手动', () => {
    const leg = { id: 'l1', leg_role: 'main_open', order_kind: 'main', direction: 'long' } as TradeJournal;
    const autoRecord = {
      id: 'r1',
      action: 'CLOSE',
      closeTime: Date.now(),
      entry_method: 'order',
      exit_method: 'sl',
    } as TradeRecord;
    const autoMethods = resolveLegExecutionMethods(leg, autoRecord);
    expect(autoMethods.open.label).toBe('自动');
    expect(autoMethods.close.label).toBe('自动');

    const legacyManualRecord = { id: 'r2', action: 'CLOSE', closeTime: Date.now() } as TradeRecord;
    const legacyMethods = resolveLegExecutionMethods(leg, legacyManualRecord);
    expect(legacyMethods.open.label).toBe('手动');
    expect(legacyMethods.close.label).toBe('手动');
  });
});
