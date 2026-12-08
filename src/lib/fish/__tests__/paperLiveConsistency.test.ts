import { describe, expect, it } from 'vitest';
import { shortFishHash } from '../algorithm';
import { comparePaperLive, paperExit, paperFollowId, paperLiveSummary, PAPER_LIVE_CONSISTENCY, PAPER_LIVE_GRACE_MS, type LiveFollowFacts, type PaperFollowSnapshot } from '../paperLiveConsistency';

const t0 = Date.UTC(2026, 11, 7, 7, 30);
const paper = (actions: PaperFollowSnapshot['actions'], exitReason?: string): PaperFollowSnapshot =>
  ({ version: PAPER_LIVE_CONSISTENCY, receivedAt: t0, actions, ...(exitReason ? { exitReason } : {}) });
const live = (over: Partial<LiveFollowFacts> = {}): LiveFollowFacts => ({ opened: true, additions: 0, mirrored: false, held: 10, closed: false, closing: false, ...over });
const state = (items: ReturnType<typeof comparePaperLive>, kind: string) => items.find(item => item.kind === kind)?.state;

describe('paper-live-consistency-v1', () => {
  it('maps a paper record to the same follow id as instantPositionInput', () => {
    for (const id of ['rec-1', 'fish:abc|SKYAIUSDT|1765000000000', '中文记录']) expect(paperFollowId(id)).toBe('fish-instant-' + shortFishHash(id));
  });

  it('reads every paper full exit, including a whole mirror and a manual close', () => {
    expect(paperExit(paper([{ id: 'open', action: 'open', at: t0 }]))).toBeUndefined();
    expect(paperExit(paper([{ id: 'open', action: 'open', at: t0 }, { id: 'close', action: 'close', at: t0 + 1 }], '一票否决'))).toMatchObject({ reason: '一票否决' });
    expect(paperExit(paper([{ id: 'mirror', action: 'close', at: t0 + 1 }]))!.reason).toBe('镜像止盈全部卖出');
    expect(paperExit(paper([{ id: 'manual-1', action: 'close', at: t0 + 1 }]))!.reason).toBe('手动全部平仓');
  });

  it('flags a paper exit the live position has not followed, and a remedy in flight', () => {
    const sold = paper([{ id: 'open', action: 'open', at: t0 }, { id: 'close', action: 'close', at: t0 + 60_000 }], '1分钟内跌幅');
    expect(state(comparePaperLive(sold, live(), t0 + 61_000), 'exit')).toBe('diverged');
    expect(state(comparePaperLive(sold, live({ closing: true }), t0 + 61_000), 'exit')).toBe('remedying');
    expect(state(comparePaperLive(sold, live({ held: 0, closed: true }), t0 + 61_000), 'exit')).toBe('ok');
    expect(comparePaperLive(sold, live({ ownPlan: true }), t0 + 61_000).find(item => item.kind === 'exit')!.detail).toContain('已切换持仓方案');
    expect(state(comparePaperLive(paper([{ id: 'open', action: 'open', at: t0 }]), live({ held: 0, closed: true }), t0), 'exit')).toBe('diverged');
  });

  it('allows the entry-clock lag on additions and mirrors before calling them divergent', () => {
    const p = paper([{ id: 'open', action: 'open', at: t0 }, { id: 'add-1', action: 'add', at: t0 + 60_000 }, { id: 'mirror', action: 'mirror', at: t0 + 60_000, fraction: .5 }]);
    const early = comparePaperLive(p, live(), t0 + 120_000);
    expect([state(early, 'add'), state(early, 'mirror')]).toEqual(['lagging', 'lagging']);
    const late = comparePaperLive(p, live(), t0 + 60_000 + PAPER_LIVE_GRACE_MS + 1);
    expect([state(late, 'add'), state(late, 'mirror')]).toEqual(['diverged', 'diverged']);
    expect(state(comparePaperLive(p, live({ additions: 1, mirrored: true }), t0 + 10 * 60_000), 'add')).toBe('ok');
    expect(state(comparePaperLive(paper([{ id: 'open', action: 'open', at: t0 }]), live({ mirrored: true, additions: 1 }), t0), 'mirror')).toBe('diverged');
  });

  it('reports a live opening that never happened', () => {
    const items = comparePaperLive(paper([{ id: 'open', action: 'open', at: t0 }]), live({ opened: false, ignored: true, issue: '强平距离不足' }), t0);
    expect(items).toEqual([{ kind: 'open', state: 'diverged', detail: '模拟盘已开仓，实盘未开：强平距离不足' }]);
    expect(paperLiveSummary({ version: PAPER_LIVE_CONSISTENCY, checkedAt: t0, paperAt: t0, items })).toBe('模拟盘已开仓，实盘未开：强平距离不足');
  });
});
