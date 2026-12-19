import { getUserPrefix } from '@/lib/userStoragePrefix';
import {beforeEach,it,expect,vi} from 'vitest';
import {act,fireEvent,render,screen,cleanup,waitFor} from '@testing-library/react';
import {FishPanel,FISH_DEFAULT_ALGORITHMS} from '@/components/FishPanel';
import {BSS_DEF,CBA_DEF,CDA_DEF,CBI2_DEF,CBI_DEF,DRIFT_SPEED_Z_DEF,STATE_DEF,type DeepDigFeatureDef} from '@/lib/deepDig/features';
import {fishFeatureDefinitions} from '@/lib/fish/features';
import * as preferences from '@/hooks/useFishAccountSettings';
import { FISH_CAPTURE_EXCLUSIONS_KEY } from '@/lib/fish/accountSettings';
import { notifyPersistedStateHydrated, readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';

const defs = vi.hoisted(() => ({ list: [] as DeepDigFeatureDef[] }));
vi.mock('@/hooks/useFishFeatures', () => ({ useFishFeatures: () => defs.list }));
const noop = () => {};
const panel = () => <FishPanel defaultAlgorithms={FISH_DEFAULT_ALGORITHMS} signals={[]} progress={null}
  inputs={{time:'', threshold:''}} onInputsChange={noop} selection={{exchanges:['binance'],includeDuplicates:false}}
  onSelectionChange={noop} onStart={noop} onCancel={noop} onJump={noop} onDelete={noop} onRate={noop}
  jumpingSignalId={null} tradedDayIndex={new Set()} campaignDayIndex={new Set()} />;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  sessionStorage.setItem('veil.fish.open', JSON.stringify({settings:true}));
  defs.list = fishFeatureDefinitions([CBI2_DEF,CBI_DEF,CBA_DEF,DRIFT_SPEED_Z_DEF,CDA_DEF,BSS_DEF,STATE_DEF]);
});

it.each([true,false])('waits for account hydration before seeding pin filters (saved empty list: %s)', async (savedEmpty) => {
  localStorage.setItem('sb-test-auth-token', JSON.stringify({ user: { id: 'pins-late-read' } }));
  const key = getUserPrefix() + FISH_CAPTURE_EXCLUSIONS_KEY;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const check = vi.spyOn(preferences, 'ensureCaptureExclusionsReady').mockReturnValue(pending);
  try {
    render(panel());
    fireEvent.click(screen.getByRole('button', { name: '奥卡姆剃刀' }));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
    fireEvent.click(screen.getByText('算法条件', { selector: 'summary' }));
    await waitFor(() => expect(check).toHaveBeenCalled());
    expect(screen.queryAllByLabelText(/^启用算法否决 /)).toHaveLength(0);
    await act(async () => {
      if (savedEmpty) {
        writePersistedStateRaw(key, '[]');
        notifyPersistedStateHydrated(key);
      }
      finish();
      await pending;
    });
    await screen.findByLabelText('添加算法否决');
    await waitFor(() => expect(screen.queryAllByLabelText(/^启用算法否决 /)).toHaveLength(savedEmpty ? 0 : 5));
    expect(readPersistedStateRaw(key)).toBe(savedEmpty ? '[]' : null);
  } finally {
    cleanup();
    check.mockRestore();
    localStorage.clear();
  }
}, 30000);
