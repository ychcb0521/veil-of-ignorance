// 【用户要求】2026-12-07「页面上的文字太多了」：同一原因合并成一行。
import { expect, it } from 'vitest';
import { groupSymbolIssues } from '../fish/groupSymbolIssues';

it('merges positions that share a reason and keeps different reasons apart', () => {
  const lock = '本次启动尚未完成交接对账，禁止交易';
  expect(groupSymbolIssues(['BLESSUSDT', 'MONUSDT', 'SKYAIUSDT'].map(symbol => ({ symbol, text: lock }))))
    .toBe(lock + '：BLESSUSDT、MONUSDT、SKYAIUSDT');
  expect(groupSymbolIssues([{ symbol: 'A', text: 'x' }, { symbol: 'B', text: 'y' }, { symbol: 'C', text: 'x' }, { symbol: 'A', text: 'x' }]))
    .toBe('x：A、C；y：B');
  expect(groupSymbolIssues([])).toBeUndefined();
});
