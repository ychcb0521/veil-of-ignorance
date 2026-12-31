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

it.each([true,false])('does not seed removed global filters after hydration (saved empty list: %s)', async (savedEmpty) => {
  localStorage.setItem('sb-test-auth-token', JSON.stringify({ user: { id: 'pins-late-read' } }));
  const key = getUserPrefix() + FISH_CAPTURE_EXCLUSIONS_KEY;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const check = vi.spyOn(preferences, 'ensureCaptureExclusionsReady').mockReturnValue(pending);
  try {
    render(panel());
    fireEvent.click(screen.getByRole('button', { name: '奥卡姆剃刀' }));
    expect(screen.queryByText('全局过滤')).toBeNull();
    expect(screen.getByText('分路剃刀')).toBeVisible();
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
    expect(screen.queryByLabelText('添加算法否决')).toBeNull();
    expect(readPersistedStateRaw(key)).toBe(savedEmpty ? '[]' : null);
  } finally {
    cleanup();
    check.mockRestore();
    localStorage.clear();
  }
}, 30000);

it('保存其他捕捞参数不会写入隐藏的默认过滤条件',async()=>{
  const key=getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY;
  render(panel());
  fireEvent.click(screen.getByRole('radio',{name:'并集'}));
  const save=screen.getByRole('button',{name:'保存设置'});
  fireEvent.click(save);
  await waitFor(()=>expect(save).toBeEnabled());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(readPersistedStateRaw(key)).toBeNull();
});
