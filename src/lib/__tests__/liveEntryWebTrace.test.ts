// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { noteLiveEntryWebStart, noteLiveEntryWebTry, readLiveEntryWebTrace } from '@/lib/fish/liveEntryWebTrace';
import { UsdtEntryTimeline } from '@/components/UsdtEntryTimeline';

beforeEach(() => localStorage.clear());

it('records first try, last failure reason and when the first checkpoint was computed', () => {
  noteLiveEntryWebTry('r1', { reason: '等待入场后的首根 1 分钟 K 线' }, 1000);
  noteLiveEntryWebTry('r1', { reason: '持仓监测行情待重试' }, 6000);
  expect(readLiveEntryWebTrace('r1')).toMatchObject({ firstTryAt: 1000, lastTryAt: 6000, tries: 2, lastReason: '持仓监测行情待重试' });
  noteLiveEntryWebTry('r1', { computed: true }, 9000);
  noteLiveEntryWebTry('r1', { reason: 'later' }, 12000);
  expect(readLiveEntryWebTrace('r1')).toMatchObject({ computedAt: 9000, tries: 3, lastReason: '持仓监测行情待重试' });
  expect(readLiveEntryWebTrace('missing')).toBeUndefined();
});

it('shows the web-side stages and reason in the entry timeline', () => {
  render(createElement(UsdtEntryTimeline, { trace: { admittedAt: 1000, webFirstTryAt: 2000, webTries: 4, webReason: '持仓监测行情待重试' } }));
  expect(screen.getByText('网页开始算检查点')).toBeInTheDocument();
  expect(screen.getByText('网页算出检查点')).toBeInTheDocument();
  expect(screen.getByText('持仓监测行情待重试（共尝试 4 次）')).toBeInTheDocument();
});

it('records computation start before the first market read finishes', () => {
  noteLiveEntryWebStart('slow', 1000);
  expect(readLiveEntryWebTrace('slow')).toEqual({ firstTryAt: 1000, lastTryAt: 1000, tries: 0 });
  noteLiveEntryWebTry('slow', { computed: true }, 420000);
  expect(readLiveEntryWebTrace('slow')).toMatchObject({ firstTryAt: 1000, computedAt: 420000, tries: 1 });
});
