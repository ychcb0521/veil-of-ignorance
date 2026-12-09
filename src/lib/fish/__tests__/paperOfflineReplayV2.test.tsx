import { describe, expect, it, vi } from 'vitest';
import { buildCampaignSummarySheets } from '@/lib/campaignSummaryExport';
import type { CampaignSortRow } from '@/lib/campaignListSort';
import type { TradeCampaign } from '@/types/journal';
import { auditSimulatedPosition, type SimulatedWatch } from '../simulatedExitAudit';
import { applyPaperLiquidationCap, classifyOfflineExitCause, PAPER_OFFLINE_REPLAY_VERSION } from '../paperOfflineReplay';
import { classifyInstantCampaignExit } from '../instantCampaignClassification';
import { CAMPAIGN_BATCH } from '../instantCampaignPages';
import type { QualityResult } from '../quality';

const start = Date.UTC(2026, 11, 9, 0, 0, 0);
const minute = 60_000;
const reconnectAt = start + 360 * minute;

const baseResult: QualityResult = {
  key: 'k-replay',
  sampleId: 'sample-1',
  groupId: 'plan-1',
  status: 'open',
  evaluatedAt: start,
  entryTime: start,
  endTime: start,
  entryPrice: 100,
  endPrice: 100,
  initialNotional: 600,
  remainingQuantity: 6,
  remainingCost: 600,
};

const watch20x: SimulatedWatch = {
  id: 'paper-20x',
  buyAt: start,
  sample: { id: 'sample-1', source: { id: 's1', symbol: 'TESTUSDT', timeMs: start, timeLabel: '', fallbackZone: '', exchange: 'binance' }, groups: [], enteredAt: start, basis: 'signal', importedAt: start },
  monitor: { version: 'instant-template-monitor-v1', templateId: 'tpl-1', name: '监测_20261209_A', plan: { id: 'plan-1', label: '监测_20261209_A', metric: 'line', snapshot: {} as never, rule: { metric: 'line', direction: '<', threshold: 0.7 } } },
  base: baseResult,
  position: { version: 1, availableUsdt: 600, marginPct: 5, leverage: 20 }, // margin = 30 USDT, notional = 600 USDT
};

describe('paper-offline-replay-v2（2A 口径）+ 复盘清洗与导出 4 列回归', () => {
  it('1. A 类离线触 -3% 静态止损：按历史 K 线真实触价时点与价格回填，不读早盘重连价', async () => {
    const quote = vi.fn(async () => ({ kind: 'mark' as const, price: 85.28, at: reconnectAt }));
    const evaluate = vi.fn(async () => ({
      ...baseResult,
      status: 'closed' as const,
      endTime: start + 30 * minute,
      endPrice: 97,
      pnl: -18,
      returnPct: -3,
      remainingQuantity: 0,
      exitSnapshot: {
        barOpenTime: start + 30 * minute,
        observedAt: start + 30 * minute,
        cause: { id: 'v-static-3', label: '限制静态最大回撤', kind: 'static-drawdown' as const, direction: '>=' as const, threshold: 3 },
      },
    }));
    const res = await auditSimulatedPosition(watch20x, reconnectAt, new AbortController().signal, evaluate, quote, () => reconnectAt);
    expect(quote).not.toHaveBeenCalled();
    expect(res.endTime).toBe(start + 30 * minute);
    expect(res.endPrice).toBe(97);
    expect(res.pnl).toBe(-18); // 20x 保证金 30U 对应 -60%，不再是 -294%
    expect(res.offlineReplay).toMatchObject({
      version: PAPER_OFFLINE_REPLAY_VERSION,
      exitClass: 'A',
      lateExit: false,
      actualFillPrice: 97,
      liquidationCapped: false,
    });
  });

  it('2. A 类离线触 +2.5% 镜像全卖：按历史镜像触发价回填', async () => {
    const quote = vi.fn(async () => ({ kind: 'mark' as const, price: 72.14, at: reconnectAt }));
    const mirrorFill = { at: start + 15 * minute, price: 102.5, fraction: 1, gainPct: 2.5, atOpen: false };
    const evaluate = vi.fn(async () => ({
      ...baseResult,
      status: 'closed' as const,
      endTime: start + 15 * minute,
      endPrice: 102.5,
      pnl: 15,
      returnPct: 2.5,
      mirrorFill,
      remainingQuantity: 0,
      exitSnapshot: {
        barOpenTime: start + 15 * minute,
        observedAt: start + 15 * minute,
        cause: { id: 'mirror', label: '镜像止盈', kind: 'mirror-take-profit' as const, direction: '>=' as const, threshold: 2.5 },
      },
    }));
    const res = await auditSimulatedPosition(watch20x, reconnectAt, new AbortController().signal, evaluate, quote, () => reconnectAt);
    expect(quote).not.toHaveBeenCalled();
    expect(res.endPrice).toBe(102.5);
    expect(res.pnl).toBe(15);
    expect(res.offlineReplay).toMatchObject({ exitClass: 'A', lateExit: false, actualFillPrice: 102.5 });
  });

  it('3. 20x 强平封顶：单笔最大亏损封顶 -100% 保证金（-30 USDT），杜绝 -294% / -557% 假穿仓', () => {
    const blowout: QualityResult = {
      ...baseResult,
      status: 'closed',
      endTime: reconnectAt,
      endPrice: 72.14,
      pnl: -167.16, // -27.86% × 600U = -167.16U（原口径会记成 -557% 保证金）
      returnPct: -27.86,
      remainingQuantity: 0,
    };
    const { result, liquidationCapped } = applyPaperLiquidationCap(blowout, { marginUsdt: 30, leverage: 20 });
    expect(liquidationCapped).toBe(true);
    expect(result.pnl).toBe(-30); // 精确封顶在 -100% 初始保证金
    expect((result.pnl! / 30) * 100).toBe(-100);
  });

  it('4. B 类离线触发（5m 收盘指标 / 定时检查 / 二次断裂）：按重连价结算、标离线迟退、记录理论触发点并受强平封顶保护', async () => {
    expect(classifyOfflineExitCause({ kind: 'indicator' })).toBe('B');
    expect(classifyOfflineExitCause({ kind: 'mirror-loss-review' })).toBe('B');
    expect(classifyOfflineExitCause({ kind: 'box-stop', boxBreakEvidence: { version: 'v1', event: 'darvas_5m_guard_broken', confirmedAt: 1, sourceBarOpenTime: 1 } })).toBe('B');
    expect(classifyOfflineExitCause({ kind: 'box-stop', boxStopEvidence: { version: 'v1', line: 98, confirmedAt: 1, confirmation: 'touch' } })).toBe('A');

    const quote = vi.fn(async () => ({ kind: 'mark' as const, price: 80, at: reconnectAt }));
    const evaluate = vi.fn(async () => ({
      ...baseResult,
      status: 'closed' as const,
      endTime: start + 60 * minute,
      endPrice: 98.5,
      pnl: -9,
      remainingQuantity: 0,
      exitSnapshot: {
        barOpenTime: start + 60 * minute,
        observedAt: start + 60 * minute,
        cause: { id: 'v-adx', label: 'ADX(12) <= 25', kind: 'indicator' as const, direction: '<=' as const, threshold: 25 },
      },
    }));
    const res = await auditSimulatedPosition(watch20x, reconnectAt, new AbortController().signal, evaluate, quote, () => reconnectAt);
    expect(quote).toHaveBeenCalledOnce();
    expect(res.endTime).toBe(reconnectAt);
    expect(res.endPrice).toBe(80);
    expect(res.reason).toContain('离线迟退');
    expect(res.pnl).toBe(-30); // 跌 20% × 600U = -120U → 20x 强平封顶在 -30U（-100% 保证金）
    expect(res.offlineReplay).toMatchObject({
      version: PAPER_OFFLINE_REPLAY_VERSION,
      exitClass: 'B',
      lateExit: true,
      theoreticalTriggerAt: start + 60 * minute,
      theoreticalTriggerPrice: 98.5,
      actualFillAt: reconnectAt,
      actualFillPrice: 80,
      liquidationCapped: true,
    });
  });

  it('5. 复盘中心剔除识别与导出 Excel 增量补齐 4 列（追加在原 47 列之后）', () => {
    expect(CAMPAIGN_BATCH).toBe(20);
    const lateCampaign = {
      id: 'fish-instant-late',
      campaign_code: 'IT-LATE',
      title: 'TESTUSDT · 监测_20261209_A',
      symbol: 'TESTUSDT',
      direction: 'main_long',
      status: 'closed_loss',
      opened_at: new Date(start).toISOString(),
      closed_at: new Date(reconnectAt).toISOString(),
      final_realized_pnl: -30,
      actual_evolution: [{ event_type: 'main_fully_closed', price: 80, notes: '巡检确认漏退（离线迟退） · ADX <= 25' }],
      comparison: {
        section: 'instant',
        category: 'ADX-自制 原值',
        detectors: [{ id: 'adx', label: 'ADX-自制 原值' }],
        sellEvidence: { exitReason: '巡检确认漏退（离线迟退） · ADX <= 25', triggerCause: { id: 'v1', label: 'ADX <= 25', kind: 'indicator', direction: '<=', threshold: 25 } },
        instant: {
          marginUsdt: 30,
          offlineReplay: {
            version: PAPER_OFFLINE_REPLAY_VERSION,
            exitClass: 'B',
            lateExit: true,
            theoreticalTriggerAt: start + 60 * minute,
            theoreticalTriggerPrice: 98.5,
            actualFillAt: reconnectAt,
            actualFillPrice: 80,
            liquidationCapped: true,
          },
        },
      },
    } as unknown as TradeCampaign;

    const info = classifyInstantCampaignExit(lateCampaign);
    expect(info.isOfflineLateOrManual).toBe(true);
    expect(info.exitCategory).toBe('offline-late');
    expect(info.detectorSource).toBe('ADX-自制 原值');
    expect(info.exitSummaryText).toContain('巡检确认漏退（离线迟退）');
    expect(info.exitSummaryText).toContain('20x 强平封顶 -100%');
    expect(info.theoreticalTriggerText).toContain('98.5');
    expect(info.theoreticalTriggerText).toContain('80');

    const row = {
      campaign: lateCampaign,
      legs: [],
      tradeRecords: [],
      initialExpectedMaxDrawdownPct: 3,
      initialExpectedMaxLoss: 18,
    } as unknown as CampaignSortRow;
    const sheets = buildCampaignSummarySheets([row], {
      mirrorTpLabel: () => '未触发',
      asymmetricSummary: { dsi: null, usi: null, lossSquaredSum: 0, winSquaredSum: 0, lossCount: 0, winCount: 0 } as never,
    });
    const headers = sheets[0].columns.map(c => c.header);
    expect(headers.slice(-4)).toEqual(['选鱼源', '手续费与毛净盈亏拆分', '退出原因与退出分类', '理论触发时间与价格']);
    const dataRow = sheets[0].rows[0];
    expect(dataRow.slice(-4)[0]).toBe('ADX-自制 原值');
    expect(String(dataRow.slice(-4)[1])).toContain('净盈亏 -30.00 USDT');
    expect(String(dataRow.slice(-4)[2])).toContain('巡检确认漏退（离线迟退）');
    expect(String(dataRow.slice(-4)[3])).toContain('理论触发');
  });
});
