import { expect, it } from 'vitest';
import { usdtIssueText } from '../usdtIssueText';
it('把执行端和浏览器的底层网络报错翻成中文，其余原样保留', () => {
  expect(usdtIssueText('fetch failed')).toMatch(/本机执行端连不上币安.*10808/);
  expect(usdtIssueText('connect ECONNREFUSED 127.0.0.1:10808')).toMatch(/连不上币安/);
  expect(usdtIssueText('Failed to fetch')).toMatch(/网页连不上本机执行端/);
  expect(usdtIssueText('首仓信号过期')).toBe('首仓信号过期');
  expect(usdtIssueText(undefined)).toBeUndefined();
});
