import {describe,expect,it} from 'vitest';
import {FISH_MAIL_FRESH_MS,fishMailStale} from '../notify';

// 2026-12-07 用户要求：发信恢复后不补发中断期间积压的旧提醒。
describe('fishMailStale',()=>{
  const now=Date.UTC(2026,11,7,5,0);
  it('30 分钟内的事件照常发送，超过即视为过期不补发',()=>{
    expect(fishMailStale(now-60_000,now)).toBe(false);
    expect(fishMailStale(now-FISH_MAIL_FRESH_MS,now)).toBe(false);
    expect(fishMailStale(now-FISH_MAIL_FRESH_MS-1,now)).toBe(true);
    expect(fishMailStale(now-6*3600_000,now)).toBe(true);
  });
  it('没有可靠的事件时间时不拦截（保持原有行为）',()=>{
    expect(fishMailStale(undefined,now)).toBe(false);
    expect(fishMailStale(Number.NaN,now)).toBe(false);
    expect(fishMailStale(0,now)).toBe(false);
  });
});
