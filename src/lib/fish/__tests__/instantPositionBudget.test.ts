import { expect, it, vi } from 'vitest';
import { DEFAULT_ADAPTIVE_MARGIN, DEFAULT_INSTANT_POSITION, freezeInstantMargin, freezeLivePositionBudget,
  instantPositionPreference, registerInstantBalanceReader, sizeInstantEntry } from '../instantPositionSettings';

const configured = { ...DEFAULT_INSTANT_POSITION, leverage: 20, marginPct: 4, adaptiveMargin: DEFAULT_ADAPTIVE_MARGIN };

it.each([
  [undefined, 4, 32], [0, 4, 32], [-0.00001, 1, 8], [0.00001, 5.5, 44],
] as const)('freezes the margin once after net %s, retaining configured leverage and the neutral rate', (prior, pct, amount) => {
  const frozen = freezeInstantMargin(configured, prior);
  expect(frozen.marginPct).toBe(pct);
  expect(frozen.marginDecision?.basePct).toBe(4);
  expect(frozen.marginDecision?.previousNetUsdt).toBe(prior);
  expect(sizeInstantEntry(frozen)).toEqual({ marginUsdt: amount, leverage: 20, notional: amount * 20 });
  expect(freezeInstantMargin(frozen, -100)).toBe(frozen);
  const restored = JSON.parse(JSON.stringify(frozen));
  expect(freezeInstantMargin(restored, 100)).toBe(restored);
  expect(configured.marginPct).toBe(4);
  expect(configured).not.toHaveProperty('marginDecision');
  expect(() => instantPositionPreference(frozen)).toThrow('盈亏取档');
  expect(() => sizeInstantEntry({ ...frozen, marginPct: 88 })).toThrow('已冻结');
});

it('retains fixed budgets and rejects unknown or invalid adaptive rules before applying either rate', () => {
  expect(freezeInstantMargin(DEFAULT_INSTANT_POSITION, 100)).toBe(DEFAULT_INSTANT_POSITION);
  expect(sizeInstantEntry(DEFAULT_INSTANT_POSITION)).toEqual({marginUsdt:40, leverage:5, notional:200});
  expect(() => freezeInstantMargin(configured, NaN)).toThrow('净盈亏');
  expect(() => sizeInstantEntry({ ...configured, adaptiveMargin:{ ...DEFAULT_ADAPTIVE_MARGIN, version:'unknown' as never } })).toThrow('规则版本');
  for (const key of ['winPct', 'lossPct']) {
    for (const value of [-1, 0, 101, Infinity, NaN, '5.5', null]) {
      expect(() => freezeInstantMargin({ ...configured, adaptiveMargin: { ...DEFAULT_ADAPTIVE_MARGIN, [key]: value } }, 0)).toThrow('保证金比例');
    }
  }
});

it('reads the available USDT on each new entry, freezes retries, and isolates owners', async () => {
  const read = vi.fn().mockResolvedValueOnce('1250').mockResolvedValueOnce('600');
  const remove = registerInstantBalanceReader('first', read);
  const signal = new AbortController().signal;
  try {
    const first = await freezeLivePositionBudget('first', DEFAULT_INSTANT_POSITION, signal);
    expect(sizeInstantEntry(first)).toEqual({marginUsdt:62.5, leverage:5, notional:312.5});
    expect(await freezeLivePositionBudget('first', first, signal)).toBe(first);
    const next = await freezeLivePositionBudget('first', DEFAULT_INSTANT_POSITION, signal);
    expect(sizeInstantEntry(next).marginUsdt).toBe(30);
    expect(read).toHaveBeenCalledTimes(2);
    const missing = await freezeLivePositionBudget('other', DEFAULT_INSTANT_POSITION, signal);
    expect(missing.balanceObservedAt).toBeUndefined();
    expect(missing.liveBalanceIssue).toBeTruthy();
    for (const value of ['0','-1','Infinity','unavailable']) {
      read.mockResolvedValueOnce(value);
      const invalid = await freezeLivePositionBudget('first', DEFAULT_INSTANT_POSITION, signal);
      expect(invalid.balanceObservedAt).toBeUndefined();
      expect(invalid.liveBalanceIssue).toBeTruthy();
    }
  } finally { remove(); }
});
