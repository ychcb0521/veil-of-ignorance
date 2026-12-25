import {PinnedReplay} from '../FishLocalMonitorFiles';
import {cleanup,render,screen,fireEvent} from '@testing-library/react';
import {expect,it,vi,afterEach} from 'vitest';
const api=vi.hoisted(()=>({pinnedIndex:vi.fn(),pinnedFile:vi.fn()}));
vi.mock('@/lib/fish/pinnedReplay',()=>api);
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('opens the account replay on one click without a directory picker',async()=>{
  api.pinnedIndex.mockResolvedValue({title:'原值双2',count:904,pages:[]});
  api.pinnedFile.mockResolvedValue(new File([],'test'));
  render(<PinnedReplay owner="a" renderTemplate={()=>null} close={()=>{}}/>);
  const button=await screen.findByRole('button',{name:'打开组合表'});
  expect(api.pinnedFile).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByRole('button',{name:'收起组合表'});
  expect(api.pinnedFile).toHaveBeenCalledTimes(1);
});
it('does not offer the replay to an account without an index',async()=>{
  api.pinnedIndex.mockResolvedValue(undefined);
  const view=render(<PinnedReplay owner="b" renderTemplate={()=>null} close={()=>{}}/>);
  await api.pinnedIndex.mock.results[0].value;
  expect(view.container.childElementCount).toBe(0);
});
