import { describe, expect, it, vi } from 'vitest';
import {
  PAPER_WATCHDOG_VERSION,
  buildPaperWatchdogBeat,
  paperWatchdogIncidents,
  type PaperWatchdogRow,
} from '../fish/paperWatchdog';
import { BUILD_STAMP } from '../buildStamp';

const row = (patch: Partial<PaperWatchdogRow> = {}): PaperWatchdogRow => ({
  id: 'r1',
  symbol: 'BTCUSDT',
  open: true,
  evaluatedAt: 600_000,
  ...patch,
});

describe('paper-watchdog-v1 incidents', () => {
  it('ignores closed rows and evaluates lag strictly over 3 minutes', () => {
    // now = 781_000 -> latestClosedMinute = 780_000
    expect(paperWatchdogIncidents([row({ open: false, evaluatedAt: 0 })], 781_000, true)).toEqual([]);
    // 780_000 - 600_000 = 180_000 (exactly 3m) -> no incident
    expect(paperWatchdogIncidents([row({ evaluatedAt: 600_000 })], 781_000, true)).toEqual([]);
    // now = 841_000 -> latestClosedMinute = 840_000, lag = 4m -> incident
    const incidents = paperWatchdogIncidents([row({ evaluatedAt: 600_000 })], 841_000, true);
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ kind: 'lag', id: 'r1' });
    expect(incidents[0].text).toContain('BTCUSDT');
    expect(incidents[0].text).toContain('4 分钟');
  });

  it('reports exit settlement delay over 2 minutes and sale mail delay only when mail is enabled', () => {
    const base = row({ evaluatedAt: 780_000, pendingExitAt: 600_000, alertAt: 600_000, mailPending: true });
    // 120_000ms (exactly 2m) -> no incident
    expect(paperWatchdogIncidents([base], 720_000, true)).toEqual([]);
    // 121_000ms (> 2m) with mailEnabled=false -> only exit incident
    expect(paperWatchdogIncidents([base], 721_000, false).map(i => i.kind)).toEqual(['exit']);
    // 121_000ms (> 2m) with mailEnabled=true -> both exit and mail incidents
    expect(paperWatchdogIncidents([base], 721_000, true).map(i => i.kind)).toEqual(['exit', 'mail']);
    // > 30m stale mail is dropped -> only exit incident
    const staleNow = 600_000 + 31 * 60_000;
    expect(paperWatchdogIncidents([{ ...base, evaluatedAt: staleNow }], staleNow, true).map(i => i.kind)).toEqual(['exit']);
  });

  it('caps incidents to 20 items so beat payload stays well under 16KB', () => {
    const rows = Array.from({ length: 30 }, (_, idx) => row({ id: `r-${idx}`, symbol: `SYM${idx}USDT`, evaluatedAt: 0 }));
    expect(paperWatchdogIncidents(rows, 900_000, true)).toHaveLength(20);
  });

  it('builds heartbeat payload with openCount and version stamp', () => {
    const beat = buildPaperWatchdogBeat(
      [
        row({ id: 'open-1', evaluatedAt: 780_000 }),
        row({ id: 'closed-1', open: false, evaluatedAt: 0 }),
      ],
      781_000,
      true,
    );
    expect(beat).toEqual({
      version: PAPER_WATCHDOG_VERSION,
      build: BUILD_STAMP,
      openCount: 1,
      incidents: [],
    });
  });
});
