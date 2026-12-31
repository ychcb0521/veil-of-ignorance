import {qualityMonitorCampaignPath} from '@/lib/fish/qualityMonitorCampaign';
import {PinnedReplay} from '../FishLocalMonitorFiles';
import {act,cleanup,render,screen,fireEvent} from '@testing-library/react';
import {expect,it,vi,afterEach} from 'vitest';
const api=vi.hoisted(()=>({pinnedIndex:vi.fn(),pinnedFile:vi.fn(),hasPinnedCalendar:()=>true,calendarGroups:vi.fn()}));
vi.mock('@/lib/fish/pinnedReplay',()=>api);
afterEach(()=>{cleanup();vi.restoreAllMocks()});
it('loads the calendar on demand, isolates replay content',async()=>{
 api.pinnedIndex.mockResolvedValue({bodyId:'b',title:'连续',count:832,pages:[]});
 api.calendarGroups.mockResolvedValue([{label:'</script><img>',end:'2026-12-26 00:30'}]);
 render(<PinnedReplay owner="a" renderTemplate={()=>null} close={()=>{}}/>);
 const btn=await screen.findByText('盈亏日历');
 expect(api.calendarGroups).not.toHaveBeenCalled();
 fireEvent.click(btn);
 const frame=await screen.findByTitle('每日盈亏日历');
 expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-downloads');
 expect(frame.getAttribute('srcdoc')).toContain('2026-12-26 00:30');
 expect(frame.getAttribute('srcdoc')).not.toContain('</script><img>');
 expect(screen.getByRole('dialog',{name:'每日盈亏日历'}).classList.contains('inset-0')).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'返回监测库'}));
 expect(screen.queryByTitle('每日盈亏日历')).toBeNull();
 expect(api.pinnedFile).not.toHaveBeenCalled();
});

it('only opens archived campaigns from the active frame and selected replay group',async()=>{
 const day='2025-01-02';
 const open=vi.spyOn(window,'open').mockReturnValue(null);
 api.pinnedIndex.mockResolvedValue({bodyId:'b',title:'连续',count:832,pages:[]});
 api.calendarGroups.mockResolvedValue(['continuous','annual'].map(body=>({
   body,days:{[day]:{pnl:3}},campaigns:{[day]:[{symbol:'ABC',entry:'01-02 08:41',pnl:3,id:body+':ABC-123'}]},
 })));
 render(<PinnedReplay owner="a" renderTemplate={()=>null} close={()=>{}}/>);
 fireEvent.click(await screen.findByText('盈亏日历'));
 const frame=await screen.findByTitle('每日盈亏日历') as HTMLIFrameElement;
 const send=(source:Window|null,index:number)=>window.dispatchEvent(new MessageEvent('message',{
   source,data:{type:'replay-campaign',day,index,group:1,url:'https://example.org'},
 }));
 send(window,0);
 send(frame.contentWindow,5);
 expect(open).not.toHaveBeenCalled();
 act(()=>{send(frame.contentWindow,0)});
 expect(open).not.toHaveBeenCalled();
 const detail=await screen.findByTitle('日历交易战役');
 expect(detail.getAttribute('src')).toBe(qualityMonitorCampaignPath('annual:ABC-123')+'&archive=annual&fromCalendar=1');
 const closed=()=>act(async()=>{
   await new Promise<void>(resolve=>{
     window.addEventListener('popstate',()=>resolve(),{once:true});
     window.history.back();
   });
 });
 await closed();
 expect(screen.getByTitle('每日盈亏日历')).toBe(frame);
});
