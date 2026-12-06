// 【用户要求】2026-12-07 恢复按钮没反应时，页面要说出执行端拒绝交易的原因。
import { expect, it } from 'vitest';
import { usdtHandoffBlockedText } from '@/lib/fish/usdtHandoffNotice';

it('执行端未取得交易许可时说明原因与处理办法', () => {
  expect(usdtHandoffBlockedText({ stage: 'active', authorized: true })).toBe('');
  const limited = usdtHandoffBlockedText({ stage: 'active', authorized: false, issue: '币安 U 本位请求失败（HTTP 429，代码 -1003）；执行端会自动重试' });
  expect(limited).toContain('429');
  expect(limited).toContain('freeze');
  expect(limited).toContain('resume');
  expect(usdtHandoffBlockedText({ stage: 'active', authorized: false })).toContain('正在启动对账');
  expect(usdtHandoffBlockedText({ stage: 'frozen', authorized: false })).toContain('R→4');
  expect(usdtHandoffBlockedText({ stage: 'outgoing', authorized: false })).toContain('没有执行权');
});
