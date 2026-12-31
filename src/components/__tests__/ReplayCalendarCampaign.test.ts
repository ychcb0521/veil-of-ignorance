import {it,expect,vi} from 'vitest';
import html from '../replayCalendar.html?raw';

it('shows separate clickable campaigns instead of the execution log',()=>{
  const groups=[{label:'测试',start:'2025-01-02',end:'2025-01-02 23:59',entries:2,initial:1000,days:{
    '2025-01-02':{open:1000,end:1003,pnl:3,high:1003,bottom:998,low:950,dd:0,monthDD:0,risk:0,positions:0,
      events:[['08:41','开仓','HBARUSDT',30,'保证金']],campaigns:[
        {symbol:'HBARUSDT',pnl:-2,entry:'01-02 08:41',id:'a'},
        {symbol:'HBARUSDT',pnl:5,entry:'01-02 11:41',id:'b'}]}}}];
  const doc=document.implementation.createHTMLDocument();
  doc.body.innerHTML=html;
  const send=vi.fn();
  const script=doc.querySelector('script')!.textContent!.replace('__GROUPS__',JSON.stringify(groups));
  new Function('document','parent',script+";show('2025-01-02',true)")(doc,{postMessage:send});
  const rows=doc.querySelectorAll<HTMLButtonElement>('.campaign-row');
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain('−2.00');
  expect(rows[1].textContent).toContain('+5.00');
  expect(doc.querySelector('#panel')!.textContent).not.toContain('保证金');
  rows[1].click();
  expect(send).toHaveBeenCalledWith({type:'replay-campaign',group:0,day:'2025-01-02',index:1},'*');
});
