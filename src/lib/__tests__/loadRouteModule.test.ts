import { afterEach, expect, it, vi } from 'vitest';
import { loadRouteModule } from '../loadRouteModule';

const asset = location.origin + '/assets/JournalCampaignsPage-BaA20Ug8.js';
const missing = (url: string) => new TypeError('Failed to fetch dynamically imported module: ' + url);
afterEach(() => vi.useRealTimers());

it('recovers a temporary route download failure with a fresh address', async () => {
  vi.useFakeTimers();
  const retry = vi.fn().mockRejectedValueOnce(missing(asset)).mockResolvedValue('page');
  const result = loadRouteModule(() => Promise.reject(missing(asset)), 'JournalCampaignsPage', retry);
  await vi.runAllTimersAsync();
  expect(await result).toBe('page');
  const urls = retry.mock.calls.map(([url]) => new URL(url));
  expect(urls.map(url => url.origin + url.pathname)).toEqual([asset, asset]);
  expect(urls[0].href).not.toBe(urls[1].href);
});

it.each([asset.replace(location.origin, 'https://unrelated.example'), asset.replace('JournalCampaignsPage', 'Dependency')])(
  'does not execute a different module %s', async url => {
    const retry = vi.fn();
    await expect(loadRouteModule(() => Promise.reject(missing(url)), 'JournalCampaignsPage', retry)).rejects.toThrow();
    expect(retry).not.toHaveBeenCalled();
  },
);
