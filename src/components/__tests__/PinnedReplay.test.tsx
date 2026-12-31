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
it('shows totals before opening a campaign and keeps the detail expandable',async()=>{
 api.pinnedIndex.mockResolvedValue({title:'模拟',count:4,pages:[],totals:{
 initial:1000,equity:1234.56,drawdown:.2,winRate:.5,totalR:9,trimmedR:-2,closed:4,avgWin:3,avgLoss:-1,ratio:3,fee:10,funding:7,adds:1,reductions:2,minFree:900,negativeMinutes:0,peak:2,winMonths:2,lossMonths:1}});
 render(<PinnedReplay owner="a" renderTemplate={()=>null} close={()=>{}}/>);
 await screen.findByText('1,234.56');
 screen.getByText('+234.56');screen.getByText('23.46%');screen.getByText('20.00%');screen.getByText('-2.00');
 fireEvent.click(screen.getByText('交易、费用与资金明细'));
 screen.getByText('4 / 0');
 expect(api.pinnedFile).not.toHaveBeenCalled();
});
