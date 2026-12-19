import { describe, expect, it } from 'vitest';
import {
  CAPTURE_CONTINUITY_VERSION as legacy, CURRENT_CAPTURE_CONTINUITY as version,
  DEFAULT_CONTINUITY_GAP_HOURS, LEGACY_CONTINUITY_GAP_HOURS, activeCaptureSeen, continuousTargetsFor, mergeCaptureChainStores,
  nextCaptureChainStore, nextSeenFor, normalizeCaptureChainStore, validateContinuityGapHours,
} from '../captureContinuity';

const ordi = 'binance|crypto|ORDIUSDT';
const first = Date.parse('2026-04-08T13:40:18+08:00');
const second = Date.parse('2026-04-15T18:11:30+08:00');

describe('按设置合并连续命中', () => {
  it('ORDI 4 月 15 日按旧 192 小时续接 4 月 8 日，新默认 12 小时和自选 168 小时均过期', () => {
    const seen = { [ordi]: first };
    expect(continuousTargetsFor(version, seen, [ordi], second)).toEqual([ordi]);
    expect(continuousTargetsFor(version, seen, [ordi], second, LEGACY_CONTINUITY_GAP_HOURS)).toEqual([ordi]);
    expect(continuousTargetsFor(version, seen, [ordi], second, DEFAULT_CONTINUITY_GAP_HOURS)).toEqual([]);
    expect(continuousTargetsFor(version, seen, [ordi], second, 168)).toEqual([]);
    expect(nextSeenFor(version, seen, [ordi], [], second, [], 168)).toEqual({});
  });

  it('校验允许 0、小数和上界，拒绝空值、非数字与越界', () => {
    expect(DEFAULT_CONTINUITY_GAP_HOURS).toBe(12);
    expect(LEGACY_CONTINUITY_GAP_HOURS).toBe(192);
    for (const hours of [0, 0.5, 192, 8784]) expect(validateContinuityGapHours(hours)).toBe(hours);
    for (const invalid of [undefined, null, '', '0', -1, 8784.001, NaN, Infinity])
      expect(() => validateContinuityGapHours(invalid)).toThrow();
  });

  it('0 小时只合并同一轮次时刻，有时间后不再从旧名单错误续期', () => {
    const seen = { [ordi]: first };
    expect(continuousTargetsFor(version, seen, [ordi], first, 0)).toEqual([ordi]);
    expect(continuousTargetsFor(version, seen, [ordi], first + 1, 0)).toEqual([]);
    expect(continuousTargetsFor(version, undefined, [ordi], first, 0)).toEqual([ordi]);
    expect(nextSeenFor(version, undefined, [ordi], [], first, [], 0)).toEqual(seen);
    expect(nextSeenFor(version, {}, [ordi], [], first + 1, [], 0)).toEqual({});
  });

  it('含小数端点、链式续期、空轮不续期、允许放宽超过 192 小时，冻结 12h 版本不变', () => {
    const h = 3_600_000;
    let seen: Record<string, number> = { [ordi]: first };
    for (let i = 1; i <= 3; i++) {
      const at = first + i * h / 2;
      expect(continuousTargetsFor(version, seen, [], at, 0.5)).toEqual([ordi]);
      seen = nextSeenFor(version, seen, [], [ordi], at, [], 0.5);
    }
    expect(nextSeenFor(version, seen, [], [], first + 2 * h, [], 0.5)).toEqual(seen);
    expect(continuousTargetsFor(version, seen, [], first + 2 * h + 1, 0.5)).toEqual([]);
    expect(continuousTargetsFor(version, seen, [], first + 240 * h, 240)).toEqual([ordi]);
    expect(continuousTargetsFor(legacy, seen, [], first + 14 * h, 240)).toEqual([]);
    expect(continuousTargetsFor(legacy, seen, [], first + 13.5 * h, 0)).toEqual([ordi]);
  });

  it('共用 v3 存档的短间隔空轮不擦除旧 192 小时轮次可用的原始时间', () => {
    const end = first + 12 * 3_600_000;
    expect(continuousTargetsFor(version, { [ordi]: first }, [ordi], end, 12)).toEqual([ordi]);
    expect(continuousTargetsFor(version, { [ordi]: first }, [ordi], end + 1, 12)).toEqual([]);
    const after = first + 13 * 3_600_000;
    const hit = nextCaptureChainStore(undefined, [], [ordi], first, [], 12);
    const empty = nextCaptureChainStore(hit, [ordi], [], after, [], 12);
    expect(continuousTargetsFor(version, activeCaptureSeen(empty), [], after, 12)).toEqual([]);
    expect(continuousTargetsFor(version, activeCaptureSeen(empty), [], after, 192)).toEqual([ordi]);
    expect(empty.seen).toEqual({ [ordi]: first });
    expect(nextCaptureChainStore(empty, [], [], first + 193 * 3_600_000, [], 12).seen).toEqual({});
  });

  it('跨端保留上次信号时刻，持仓打断后不受远端旧命中与旧名单影响', () => {
    const remote = nextCaptureChainStore(undefined, [], [ordi], first, [], 0, { [ordi]: first - 10 });
    const local = nextCaptureChainStore(remote, [], [ordi], first + 1, [], 0, { [ordi]: first - 5 });
    const merged = normalizeCaptureChainStore(mergeCaptureChainStores(local, remote))!;
    expect(merged.lastSignals?.[ordi].timeMs).toBe(first - 5);
    const held = nextCaptureChainStore(merged, [ordi], [], first + 2, [ordi], 0);
    const empty = nextCaptureChainStore(held, [], [], first + 3, [], 0);
    const restored = normalizeCaptureChainStore(mergeCaptureChainStores(empty, remote))!;
    expect(restored.lastSignals?.[ordi]).toBeUndefined();
    expect(continuousTargetsFor(version, activeCaptureSeen(restored), [ordi], first + 4, 168)).toEqual([]);
  });
});

it('连续续时超过存档保留期，仍保留本段的首次起点，停更后清理',()=>{
  const hour=3_600_000;
  let s=nextCaptureChainStore(undefined,[],[ordi],first,[],3,{[ordi]:first-60_000});
  for(let i=1;i<=195;i+=2) s=nextCaptureChainStore(s,[],[ordi],first+i*hour,[],3);
  expect(s.lastSignals?.[ordi]).toMatchObject({roundAt:first,timeMs:first-60_000});
  expect(nextCaptureChainStore(s,[],[],first+400*hour,[],3).lastSignals).toBeUndefined();
});
