import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {LiveLossPauseSettings} from '../LiveLossPauseSettings';
import {initialLossPause,settleLossBatch,editLossPause} from '@/lib/fish/liveLossPause';
it('shows capability without activating an old executor, edits only the account threshold and shows trigger receipts',async()=>{
  const props={disabled:false,follow:undefined};
  const {rerender}=render(<LiveLossPauseSettings {...props}/>);
  expect(screen.getByText('当前执行器未报告此规则生效。')).toBeTruthy();
  let s=settleLossBatch(initialLossPause(100),[1,2].map(i=>({id:'order-ledger-'+i,symbol:'TESTUSDT',closed:200+i,opened:150,outcome:'loss',net:-1})));
  const configureLossPause=vi.fn(async({revision,...a})=>({lossPause:(s=editLossPause(s,revision,a as never,500))}));
  // jsdom does not implement AbortSignal.timeout used by Chromium.
  const saved=Object.getOwnPropertyDescriptor(AbortSignal,'timeout');
  Object.defineProperty(AbortSignal,'timeout',{configurable:true,value:()=>new AbortController().signal});
  try{
    rerender(<LiveLossPauseSettings disabled={false} follow={{connected:true,owner:'a',lossPause:s,configureLossPause} as never}/>);
    fireEvent.change(screen.getByLabelText('连续亏损次数'),{target:{value:'2'}});
    fireEvent.click(screen.getByText('保存暂停阈值'));
    await waitFor(()=>expect(screen.getByLabelText('触发暂停的战役').children).toHaveLength(2));
    fireEvent.click(screen.getByText('解除暂停并重新计数'));
    await waitFor(()=>expect(screen.getByText('本项暂停已解除，计数已清零。')).toBeTruthy());
    expect(configureLossPause.mock.calls.map(row=>row[0])).toEqual([{revision:1,threshold:2},{revision:2,reset:true}]);
  }finally{if(saved)Object.defineProperty(AbortSignal,'timeout',saved);else Reflect.deleteProperty(AbortSignal,'timeout');}
});
