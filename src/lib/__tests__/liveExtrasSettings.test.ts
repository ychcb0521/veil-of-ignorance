import { describe, expect, it } from 'vitest';
import {
  LIVE_EXTRAS_VERSION,
  defaultLiveExtrasConfig,
  deleteLiveExtrasTemplate,
  emptyLiveExtrasStore,
  upsertLiveExtrasTemplate,
} from '../fish/liveExtrasSettings';
import { LIVE_ADDITION_V2 } from '../fish/usdtLiveAddition';
import { LIVE_ENTRY_V4 } from '../fish/usdtLiveEntryV2';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION } from '../fish/usdtNativeStop';

describe('live-extras-v1 template store', () => {
  it('saves, overwrites, and deletes live extras templates without mutating prior snapshots', () => {
    const base = {
      ...defaultLiveExtrasConfig(),
      liveEntryVersion: LIVE_ENTRY_V4,
      nativeStopVersion: NATIVE_STOP_TEMPLATE_LINES_VERSION,
      liveAdditionVersion: LIVE_ADDITION_V2,
      accountBreaker: { enabled: true, maxLossUsdt: '50', maxDrawdownPct: '10' },
      executorWatchdog: { enabled: true, recipient: 'a@example.com' },
      paperWatchdog: { enabled: true, recipient: 'a@example.com' },
    };
    const { store: s1, template: t1 } = upsertLiveExtrasTemplate(emptyLiveExtrasStore(), '实盘默认', base, undefined, 1000);
    expect(s1.activeTemplateId).toBe(t1.id);
    expect(t1.config.version).toBe(LIVE_EXTRAS_VERSION);
    expect(t1.config.accountBreaker.maxLossUsdt).toBe('50');

    const updated = { ...base, accountBreaker: { enabled: true, maxLossUsdt: '100', maxDrawdownPct: '15' } };
    const { store: s2, template: t2 } = upsertLiveExtrasTemplate(s1, '实盘保守', updated, t1.id, 2000);
    expect(s2.templates).toHaveLength(1);
    expect(t2.id).toBe(t1.id);
    expect(t2.name).toBe('实盘保守');
    expect(t2.config.accountBreaker.maxLossUsdt).toBe('100');

    const s3 = deleteLiveExtrasTemplate(s2, t1.id);
    expect(s3.templates).toHaveLength(0);
    expect(s3.activeTemplateId).toBeUndefined();
  });

  it('rejects blank template names', () => {
    expect(() => upsertLiveExtrasTemplate(emptyLiveExtrasStore(), '   ', defaultLiveExtrasConfig())).toThrow('模板名称');
  });
});
