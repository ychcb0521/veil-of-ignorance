import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react';
import {expect,it,vi,afterEach} from 'vitest';
import type {DiskRound} from '@/lib/fish/localMonitorFiles';
import {ReplayStrategy} from '../ReplayStrategy';

vi.mock('@/lib/fish/localMonitorFiles',()=>({readDiskSettings:async()=>[{
  captureSnapshot:{roles:[{name:'嗅探',windowHours:1,evidence:{cards:[]}}],razors:{plans:[]}},
  plan:{},baseSnapshot:{name:'原版'},replayRules:{example:42},
}]}));
vi.mock('../FishQualityMonitorSettingsView',()=>({FishQualityMonitorSettingsView:()=>null}));
afterEach(cleanup);

it('opens a scrollable strategy with its own Radix scroll lock and returns to the library',async()=>{
  render(<ReplayStrategy file={new File([],'test')} round={{title:'策略｜连续'} as DiskRound}/>);
  fireEvent.click(screen.getByRole('button',{name:/策略组合/}));
  await screen.findByText('回放执行规则');
  expect(screen.getByRole('region',{name:'策略详情'}).tabIndex).toBe(0);
  expect(document.body.hasAttribute('data-scroll-locked')).toBe(true);
  fireEvent.click(screen.getAllByText('全部参数与公式')[0]);
  await screen.findByText(/"example": 42/);
  fireEvent.click(screen.getByRole('button',{name:'返回监测库'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
});
