import {useState} from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import {expect,it} from 'vitest';
import {gateDraft,newGate,parseGate,RazorGateRows} from '../FishRazorRows';
import {makeRazors,validateRazors} from '@/lib/fish/captureRazors';

const kinds=['day-mdd-1m-v1','day-gap-1m-v1','day-rise-1m-v1','day-vol-1m-v1'] as const;
const initial=kinds.map(newGate);
it('星标剃刀的四个固定分钟指标独立保存、恢复，窗口不可改',()=>{
  const gates=initial.map(parseGate);
  expect(gates).toEqual(kinds.map((kind,i)=>({kind,enabled:i<2,limit:{mode:'>',lower:[12,5,40,20][i]}})));
  const saved=makeRazors([{id:'a',name:'A',rules:[],gates}],{});
  expect(validateRazors(JSON.parse(JSON.stringify(saved))).plans[0].gates?.map(gateDraft)).toEqual(initial);
});
it('阈值与开关独立，禁用与锁定时禁止编辑，单位为百分比',()=>{
  function Panel({locked}:{locked:boolean}){
    const [gates,change]=useState(initial);
    return <RazorGateRows gates={gates} change={change} locked={locked}/>;
  }
  const view=render(<Panel locked={false}/>);
  expect(screen.getAllByText('%')).toHaveLength(4);
  expect(screen.queryByLabelText(/窗口/)).toBeNull();
  const vol=screen.getByLabelText('24 小时实现波动率 4 阈值') as HTMLInputElement;
  expect(vol.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('启用24 小时实现波动率 4'));
  expect(vol.disabled).toBe(false);
  fireEvent.change(vol,{target:{value:18.65}});
  expect(vol.value).toEqual('18.65');
  const gap=screen.getByLabelText('距 24 小时最高价 2 阈值') as HTMLInputElement;
  expect(gap.value).toEqual('5');
  fireEvent.click(screen.getByLabelText('启用距 24 小时最高价 2'));
  expect(gap.disabled).toBe(true);
  expect(vol.disabled).toBe(false);
  view.rerender(<Panel locked/>);
  expect(vol.disabled).toBe(true);
  expect((screen.getByLabelText('启用24 小时最大回撤 1') as HTMLInputElement).disabled).toBe(true);
});
