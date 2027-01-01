import {it,expect,vi} from 'vitest';
import html from '../../../calendar-full.html?raw';

it('shows separate clickable campaigns instead of the execution log',()=>{
  const groups=[{label:'测试',start:'2025-01-02',end:'2025-01-02 23:59',entries:2,initial:1000,days:{
    '2025-01-02':{open:1000,end:1003,pnl:3,high:1003,bottom:998,low:950,dd:0,monthDD:0,risk:0,positions:0,
      events:[['08:41','开仓','HBARUSDT',30,'保证金']],campaigns:[
        {symbol:'HBARUSDT',pnl:-2,entry:'01-02 08:41',id:'a'},
        {symbol:'HBARUSDT',pnl:5,entry:'01-02 11:41',id:'b'}]}}}];
  const doc=document.implementation.createHTMLDocument();
  doc.body.innerHTML=html;
  const send=vi.fn();
  const script=doc.querySelector('script')!.textContent!.replace('null/*__GROUPS__*/',JSON.stringify(groups));
  new Function('document','parent',script+";show('2025-01-02',true)")(doc,{postMessage:send});
  const rows=doc.querySelectorAll<HTMLButtonElement>('.campaign-row');
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain('−2.00');
  expect(rows[1].textContent).toContain('+5.00');
  expect(doc.querySelector('#panel')!.textContent).not.toContain('保证金');
  rows[1].click();
  expect(send).toHaveBeenCalledWith({type:'replay-campaign',group:0,day:'2025-01-02',index:1},'*');
});

it('opens full shared date and switches years without private trade links',async()=>{
  const {fullCalendarShare}=await import('@/lib/fish/calendarShare');
  const d={open:1000,end:1003,pnl:3,high:1007,bottom:998,low:950,dd:2,monthDD:1,risk:0,positions:1,events:[['10:00','平仓','PRIVATE']]};
  const record={id:'PRIVATE',symbol:'CFXUSDT',entry:'12-13 10:00',pnl:3};
  const all=fullCalendarShare({start:'2025-01-01 00:00',end:'2026-12-26 00:30',initial:1000,entries:2,
    days:{'2025-01-01':d,'2026-12-13':d},campaigns:{'2025-01-01':[record],'2026-12-13':[record]}},'2026-12-13');
  expect(atob(all)).not.toContain('PRIVATE');
  const doc=document.implementation.createHTMLDocument();
  doc.body.innerHTML=html;
  const script=doc.querySelector('script')!.textContent!.replace('__CALENDAR_DATA__','v3.2026-12.'+all);
  new Function('document',script)(doc);
  expect(doc.getElementById('context')?.textContent).toContain('2 笔已平');
  expect(doc.getElementById('cards')?.textContent).toContain('1,003.00');
  expect(doc.getElementById('panel')?.textContent).toContain('CFXUSDT');
  expect(doc.getElementById('panel')?.textContent).toContain('1,007.00');
  expect(doc.querySelector('.campaign-row')?.hasAttribute('disabled')).toBe(true);
  doc.getElementById('prev')!.click();
  expect(doc.getElementById('panel')?.textContent).toContain('2025 年 1 月汇总');
  expect(doc.getElementById('panel')?.textContent).toContain('0 笔 / 1 笔');
});
