import {useState} from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {gateDraft,newGate,parseGate,RazorGateRows} from '../FishRazorRows';
import {makeRazors,validateRazors} from '@/lib/fish/captureRazors';
import {editRazors,parseRazors} from '../FishRazorPlans';

const kinds=['day-mdd-1m-v1','day-gap-1m-v1','day-rise-1m-v1','day-vol-1m-v1'] as const;
const initial=kinds.map(kind=>newGate(kind));
it('旧星标模板四个分钟指标独立保存、恢复，24 小时字段不改写',()=>{
  const gates=initial.map(parseGate);
  expect(gates).toEqual(kinds.map((kind,i)=>({kind,enabled:i<2,limit:{mode:'>',lower:[12,5,40,20][i]}})));
  const saved=makeRazors([{id:'a',name:'A',rules:[],gates}],{});
  expect(validateRazors(JSON.parse(JSON.stringify(saved))).plans[0].gates?.map(gateDraft)).toEqual(initial);
});
it('阈值与开关独立，禁用与锁定时禁止编辑，单位为百分比',()=>{
  function Panel({locked}:{locked:boolean}){
    const [gates,change]=useState<typeof initial>(initial.map(g=>({...g,addedInEditor:true as const})));
    return <RazorGateRows gates={gates} change={change} locked={locked}/>;
  }
  const view=render(<Panel locked={false}/>);
  expect(screen.getAllByText('%')).toHaveLength(4);
  expect(screen.getAllByLabelText(/窗口/)).toHaveLength(1);
  expect(screen.getByLabelText(/最大回撤.*窗口/)).toHaveValue('24');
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
  expect(screen.getByLabelText(/最大回撤.*窗口/)).toBeDisabled();
});

it('未选的十项不占行，已启用和其他条件保留，旧模板不变',()=>{
  const kinds=['window-mdd-1m-v1','day-gap-1m-v1','day-rise-1m-v1','day-vol-1m-v1','adx-signed-return-5m-v1','adx-signed-return-atr-5m-v1','short','joint','ctba','crowd'] as const;
  const gates=kinds.map(kind=>({...newGate(kind),enabled:false}));
  gates.push(newGate('turnover'),{...newGate('short'),enabled:true});
  const change=vi.fn();
  const {container,rerender}=render(<RazorGateRows gates={gates} locked={false} change={change}/>);
  expect([...container.querySelectorAll('.razor-label')].map(e=>e.textContent)).toEqual(['成交额','短窗 CBA']);
  expect(change).not.toHaveBeenCalled();
  rerender(<RazorGateRows gates={[]} locked change={change}/>);
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('只写入实际编辑的最大回撤，切换周期不重置阈值，禁用可重开，删除后不再补行',()=>{
  let active=editRazors(makeRazors([{id:'a',name:'A',rules:[]}],{}));
  active.plans[0].gates.push({...newGate('window-mdd-1m-v1'),addedInEditor:true});
  function Panel(){
    const [draft,update]=useState(active);
    active=draft;
    return <RazorGateRows gates={draft.plans[0].gates} locked={false}
      change={gates=>update({...draft,plans:[{...draft.plans[0],gates}]})}/>;
  }
  render(<Panel/>);
  const box=()=>screen.getByLabelText(/启用.*最大回撤/);
  const selector=()=>screen.getByLabelText(/最大回撤.*窗口/) as HTMLSelectElement;
  expect(Array.from(selector().options,o=>o.value)).toEqual(['1','3','6','12','24']);
  expect(selector()).toBeDisabled();
  fireEvent.click(box());
  expect(selector()).toBeEnabled();
  fireEvent.change(screen.getByLabelText(/最大回撤.*阈值/),{target:{value:'2.75'}});
  for(const hours of [1,3,6,12,24,3]){
    fireEvent.change(selector(),{target:{value:String(hours)}});
    const book=parseRazors(active);
    expect(book.plans[0].gates).toEqual([{kind:'window-mdd-1m-v1',enabled:true,window:hours,limit:{mode:'>',lower:2.75}}]);
    expect(JSON.stringify(book)).not.toContain('addedInEditor');
    expect(parseRazors(editRazors(JSON.parse(JSON.stringify(book))))).toEqual(book);
  }
  fireEvent.click(box());
  expect(selector()).toBeDisabled();
  expect(parseRazors(active).plans[0].gates?.[0]).toMatchObject({enabled:false,window:3,limit:{lower:2.75}});
  fireEvent.click(screen.getByLabelText(/移除.*最大回撤/));
  expect(parseRazors(active).plans[0].gates).toBeUndefined();
  expect(screen.queryByLabelText(/启用.*最大回撤/)).toBeNull();
});

it('旧模板中多个最大回撤条件不合并或新增，切换窗口时只更新所选行',()=>{
  const a={...newGate('day-mdd-1m-v1'),lower:'14.25'};
  const b={...a,lower:'11',enabled:false};
  const change=vi.fn();
  render(<RazorGateRows gates={[a,b]} locked={false} change={change}/>);
  expect(screen.getAllByText('最大回撤')).toHaveLength(1);

  fireEvent.change(screen.getAllByLabelText(/最大回撤.*窗口/)[0],{target:{value:'6'}});
  expect(change.mock.calls[0][0].map(parseGate)).toEqual([
    {kind:'window-mdd-1m-v1',window:6,enabled:true,limit:{mode:'>',lower:14.25}},
    {kind:'day-mdd-1m-v1',enabled:false,limit:{mode:'>',lower:11}},
  ]);
});
it.each([['ADX-自制','adx-signed-return-5m-v1'],['ADX-自制（ATR版）','adx-signed-return-atr-5m-v1']])('%s 快捷行默认关闭且小于25，修改不影响旧方案',(name,kind)=>{
  const old=makeRazors([{id:'a',name:'A',rules:[]}],{});
  let active=editRazors(old);
  active.plans[0].gates.push({...newGate(kind as Parameters<typeof newGate>[0]),addedInEditor:true});
  function Panel(){
    const [draft,update]=useState(active);
    active=draft;
    return <RazorGateRows gates={draft.plans[0].gates} locked={false}
      change={gates=>update({...draft,plans:[{...draft.plans[0],gates}]})}/>;
  }
  render(<Panel/>);
  expect(parseRazors(active).plans[0].gates?.[0].enabled).toBe(false);
  expect(screen.getByLabelText(new RegExp(name+' .*阈值'))).toHaveValue(25);
  expect(screen.getByLabelText(new RegExp('启用'+name+' '))).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(new RegExp('启用'+name+' ')));
  fireEvent.change(screen.getByLabelText(new RegExp(name+' .*阈值')),{target:{value:'29.5'}});
  const book=parseRazors(active);
  expect(book.plans[0].gates).toEqual([{kind,enabled:true,limit:{mode:'<',lower:29.5}}]);
  expect(parseRazors(editRazors(JSON.parse(JSON.stringify(book))))).toEqual(book);
});
