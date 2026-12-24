import {expect,it,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {FishRazorPlans,useRazorEditor} from '../FishRazorPlans';
import {makeRazors} from '@/lib/fish/captureRazors';

it('优先显示启用卡绑定的方案，手动切换只改变编辑目标',async()=>{
  const book=makeRazors(['A','0'].map(id=>({id,name:'方案 '+id,rules:[]})),{});
  const change=vi.fn();
  function Panel(){
    const editor=useRazorEditor(book,undefined,false,change);
    const roles=['A','0'].map(id=>({id,name:id,razorId:id,combination:'and' as const}));
    const cards=roles.map(({id})=>({id,role:id,enabled:id==='0',featureId:id,pref:{threshold:'1',direction:'>' as const,constraints:[]}}));
    return <FishRazorPlans roles={roles} cards={cards} editor={editor}/>;
  }
  const {container}=render(<Panel/>);
  const details=container.querySelector('details')!;
  details.open=true;
  fireEvent(details,new Event('toggle'));
  const select=await screen.findByLabelText('编辑剃刀方案');
  expect(select).toHaveValue('0');
  fireEvent.change(select,{target:{value:'A'}});
  expect(select).toHaveValue('A');
  expect(change).not.toHaveBeenCalled();
});