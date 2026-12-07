import { describe, expect, it } from 'vitest';
import { isMirrorStaticBreakevenCampaign } from '@/lib/campaignBreakeven';
import { summarizeCampaignPerformance } from '@/lib/kellySizing';
import { LIMITED_STATIC_DRAWDOWN_VETO_VERSION } from '@/lib/fish/qualityVeto';
import type { TradeCampaign } from '@/types/journal';

const mirror = { at: 1, price: 1, fraction: 0.5, gainPct: 10, atOpen: false };
const campaign = (pnl: number, evidence?: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  status: pnl > 0 ? 'closed_profit' : pnl < 0 ? 'closed_loss' : 'closed_breakeven',
  final_realized_pnl: pnl, closed_at: '2026-12-07T00:00:00Z',
  comparison: evidence ? { sellEvidence: evidence, ...extra } : extra.liveUsdt ? extra : undefined,
}) as unknown as TradeCampaign;
const freeStatic = { kind: 'static-drawdown', label: '静态最大回撤', id: 's' };

describe('持平单：镜像后自由静态最大回撤退出', () => {
  it('镜像后由自由静态最大回撤退出记为持平', () => {
    expect(isMirrorStaticBreakevenCampaign(campaign(1, { triggerCause: freeStatic, mirrorFill: mirror }))).toBe(true);
  });
  it('未镜像、限制静态、其他原因或未平仓都不是持平', () => {
    expect(isMirrorStaticBreakevenCampaign(campaign(1, { triggerCause: freeStatic }))).toBe(false);
    expect(isMirrorStaticBreakevenCampaign(campaign(1, { triggerCause: { ...freeStatic, limitedStaticVersion: LIMITED_STATIC_DRAWDOWN_VETO_VERSION }, mirrorFill: mirror }))).toBe(false);
    expect(isMirrorStaticBreakevenCampaign(campaign(1, { triggerCause: { kind: 'box-stop' }, mirrorFill: mirror }))).toBe(false);
    expect(isMirrorStaticBreakevenCampaign({ ...campaign(1, { triggerCause: freeStatic, mirrorFill: mirror }), closed_at: null } as TradeCampaign)).toBe(false);
  });
  it('实盘战役读持仓监测冻结的结果', () => {
    const live = campaign(-1, undefined, { liveUsdt: { management: { checkpoint: { status: 'closed', mirrorFill: mirror, exitSnapshot: { cause: freeStatic } } } } });
    expect(isMirrorStaticBreakevenCampaign(live)).toBe(true);
  });
  it('胜率不计持平单，平均 b 仍含全部有效战役', () => {
    const summary = summarizeCampaignPerformance([
      { campaign: campaign(2), payoffRatio: 2 },
      { campaign: campaign(-1), payoffRatio: -1 },
      { campaign: campaign(0.3, { triggerCause: freeStatic, mirrorFill: mirror }), payoffRatio: 0.3 },
      { campaign: campaign(-0.1, { triggerCause: freeStatic, mirrorFill: mirror }), payoffRatio: -0.1 },
    ]);
    expect(summary.winCount).toBe(1);
    expect(summary.lossCount).toBe(1);
    expect(summary.winRate).toBe(0.5);
    expect(summary.payoffRatio).toBeCloseTo(0.3);
  });
});
