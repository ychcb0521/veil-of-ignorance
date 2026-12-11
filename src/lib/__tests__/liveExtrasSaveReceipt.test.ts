import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyLiveExtrasStore, saveLiveExtrasStore } from '../fish/liveExtrasSettings';
import { writePersistedStateRaw } from '../persistedStateStorage';
import { writeFishPreference } from '../fish/fishPreferencesDb';
import { pushSimStateImmediately } from '../simStateSync';
vi.mock('../persistedStateStorage', () => ({ writePersistedStateRaw: vi.fn() }));
vi.mock('../fish/fishPreferencesDb', () => ({ writeFishPreference: vi.fn() }));
vi.mock('../simStateSync', () => ({ pushSimStateImmediately: vi.fn() }));
const pending = () => new Promise<never>(() => {});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
describe('模板存储回执', () => {
  it('reports a durable local save even with both cloud and IndexedDB stalled', async () => {
    vi.useFakeTimers();
    vi.mocked(writePersistedStateRaw).mockReturnValue(true);
    vi.mocked(writeFishPreference).mockImplementation(pending);
    vi.mocked(pushSimStateImmediately).mockImplementation(pending);
    const save = saveLiveExtrasStore('owner', emptyLiveExtrasStore());
    await vi.advanceTimersByTimeAsync(1500);
    expect(await save).toEqual({ synced: false });
  });
  it('does not acknowledge a volatile copy as saved when all durable destinations are unavailable', async () => {
    vi.useFakeTimers();
    vi.mocked(writePersistedStateRaw).mockReturnValue(false);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('quota'); });
    vi.mocked(writeFishPreference).mockImplementation(pending);
    vi.mocked(pushSimStateImmediately).mockImplementation(pending);
    const result = expect(saveLiveExtrasStore('owner', emptyLiveExtrasStore())).rejects.toThrow('尚未得到本机或云端确认');
    await vi.advanceTimersByTimeAsync(15000);
    await result;
  });
  it('accepts an actual cloud receipt with stalled IndexedDB', async () => {
    vi.mocked(writeFishPreference).mockImplementation(pending);
    vi.mocked(pushSimStateImmediately).mockResolvedValue(true);
    expect(await saveLiveExtrasStore('owner', emptyLiveExtrasStore())).toEqual({ synced: true });
  });
});
