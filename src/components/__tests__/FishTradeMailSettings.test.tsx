import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {FishTradeMailSettings} from '../FishTradeMailSettings';
import {FishNotifySettings} from '../FishNotifySettings';
import {useFishNotify} from '@/hooks/useFishNotify';
import {readFishNotify,saveFishNotify} from '@/lib/fish/notify';
import {readTradeRoutes,routeNames} from '@/lib/fish/tradeMailRoutes';
const auth=vi.hoisted(()=>({owner:'one'}));
vi.mock('@/lib/userStoragePrefix',()=>({getUserId:()=>auth.owner,getUserPrefix:(id:string=auth.owner)=>'sim_'+id+'_'}));
vi.mock('@/lib/simStateSync',()=>({queueSimStatePush:vi.fn()}));
beforeEach(()=>{auth.owner='one';});
afterEach(()=>{cleanup();localStorage.clear();});
it('saves each category independently and clears the previous account view on switch',async()=>{
  const ui=render(<FishTradeMailSettings/>);
  const mirror=()=>screen.getByRole('checkbox',{name:'推送镜像平衡减仓'});
  expect(screen.getAllByRole('checkbox')).toEqual(['模拟买入','模拟卖出','实盘买入','实盘卖出','意外提醒','推送镜像平衡减仓']
    .map(name=>screen.getByRole('checkbox',{name})));
  expect(mirror()).not.toBeChecked();
  fireEvent.click(mirror());
  await waitFor(()=>expect(mirror()).toBeChecked());
  expect(readTradeRoutes('one').mirrorReduction?.enabledAt).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('推送镜像平衡减仓收件邮箱'),{target:{value:'mirror@example.com'}});
  fireEvent.click(screen.getByLabelText('添加推送镜像平衡减仓邮箱'));
  await screen.findByLabelText('删除推送镜像平衡减仓邮箱 mirror@example.com');
  fireEvent.click(screen.getByRole('checkbox',{name:'实盘买入'}));
  fireEvent.change(screen.getByLabelText('实盘买入收件邮箱'),{target:{value:'alice@example.com bob@example.com'}});
  fireEvent.click(screen.getByLabelText('添加实盘买入邮箱'));
  await screen.findByLabelText('删除实盘买入邮箱 alice@example.com');
  expect(readTradeRoutes('one').liveBuy?.recipients).toHaveLength(2);
  expect(readTradeRoutes('one').paperBuy).toBeUndefined();
  fireEvent.click(screen.getByRole('checkbox',{name:'意外提醒'}));
  fireEvent.change(screen.getByLabelText('意外提醒收件邮箱'),{target:{value:'alert@example.com'}});
  fireEvent.click(screen.getByLabelText('添加意外提醒邮箱'));
  expect(readTradeRoutes('one').unexpected?.recipients.map(r=>r.email)).toEqual(['alert@example.com']);
  expect(readTradeRoutes('one').liveBuy?.recipients).toHaveLength(2);
  await waitFor(()=>expect(mirror()).toBeChecked());
  fireEvent.click(mirror());
  await waitFor(()=>expect(mirror()).not.toBeChecked());
  expect(readTradeRoutes('one').mirrorReduction).toMatchObject({enabledAt:0,recipients:[{email:'mirror@example.com'}]});
  expect(readTradeRoutes('one').liveBuy?.recipients).toHaveLength(2);
  fireEvent.click(mirror());
  auth.owner='two';
  ui.rerender(<FishTradeMailSettings/>);
  expect(screen.queryByText(/alice@example.com/)).toBeNull();
  expect(screen.getByRole('checkbox',{name:'实盘买入'})).not.toBeChecked();
  expect(mirror()).not.toBeChecked();
  expect(readTradeRoutes('two')).toEqual({});
});

it('keeps legacy settings until this row is edited and survives old-page settings writes',async()=>{
  const key='sim_one_fish_trade_email_routes_v1';
  const existing={liveSell:{enabledAt:1,recipients:[{email:'sell@example.com',since:1}]}};
  localStorage.setItem(key,JSON.stringify({...existing,mirrorReductionsSince:2}));
  const ui=render(<FishTradeMailSettings/>);
  expect(screen.getByRole('checkbox',{name:'推送镜像平衡减仓'})).toBeChecked();
  expect(screen.getByText(/沿用原卖出收件人/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('推送镜像平衡减仓收件邮箱'),{target:{value:'mirror@example.com'}});
  fireEvent.click(screen.getByLabelText('添加推送镜像平衡减仓邮箱'));
  await screen.findByLabelText('删除推送镜像平衡减仓邮箱 mirror@example.com');
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(existing);
  ui.unmount();
  localStorage.setItem(key,JSON.stringify({liveSell:{...existing.liveSell,enabledAt:0}}));
  render(<FishTradeMailSettings/>);
  expect(screen.getByRole('checkbox',{name:'实盘卖出'})).not.toBeChecked();
  expect(screen.getByRole('checkbox',{name:'推送镜像平衡减仓'})).toBeChecked();
  expect(screen.getByLabelText('删除推送镜像平衡减仓邮箱 mirror@example.com')).toBeInTheDocument();
});

it('renders seven independent settings in the actual screening panel and preserves each on remount',async()=>{
  const selection={enabled:true,emails:['selected@example.com'],serviceId:'service_saved',templateId:'template_saved',publicKey:'public_saved'};
  saveFishNotify(selection);
  const request=vi.fn<typeof fetch>();
  function Panel(){
    const notify=useFishNotify('one',request,undefined,true);
    return <FishNotifySettings notify={notify}/>;
  }
  const labels=['模拟买入','模拟卖出','实盘买入','实盘卖出','意外提醒','推送镜像平衡减仓','已入选发到邮箱'];
  const selectedLabel=labels[6];
  const subject=(label:string)=>label===selectedLabel?"已入选通知":label;
  const ui=render(<Panel/>);
  await act(async()=>{});
  const controls=()=>within(screen.getByRole('group',{name:'即时交易邮件通知'}));
  const check=(label:string)=>controls().getByRole('checkbox',{name:label});
  expect(controls().getAllByRole('checkbox')).toEqual(labels.map(check));
  expect(screen.getAllByRole('checkbox',{name:selectedLabel})).toHaveLength(1);
  for(const label of labels)expect(controls().getByRole('textbox',{name:subject(label)+'收件邮箱'})).toBeInTheDocument();
  expect(check(selectedLabel)).toBeChecked();
  expect(controls().getByLabelText('删除已入选通知邮箱 selected@example.com')).toBeInTheDocument();
  for(const [i,label] of labels.entries()){
    await act(async()=>{fireEvent.click(check(label));});
    const input=controls().getByLabelText(subject(label)+'收件邮箱');
    fireEvent.change(input,{target:{value:'route'+i+'@example.com'}});
    await act(async()=>{fireEvent.keyDown(input,{key:'Enter'});});
    expect(await controls().findByLabelText('删除'+subject(label)+'邮箱 route'+i+'@example.com')).toBeInTheDocument();
  }
  expect(readFishNotify()).toMatchObject({...selection,enabled:false,emails:['selected@example.com','route6@example.com']});
  for(const [i,name] of routeNames.entries()){
    expect(readTradeRoutes('one')[name]?.recipients.map(entry=>entry.email)).toEqual(['route'+i+'@example.com']);
    expect(readTradeRoutes('one')[name]?.enabledAt).toBeGreaterThan(0);
  }
  const six=readTradeRoutes('one');
  await act(async()=>{fireEvent.click(controls().getByLabelText('删除已入选通知邮箱 selected@example.com'));});
  expect(readFishNotify().emails).toEqual(['route6@example.com']);
  expect(readTradeRoutes('one')).toEqual(six);
  ui.unmount();
  render(<Panel/>);
  await act(async()=>{});
  for(const label of labels.slice(0,6))expect(check(label)).toBeChecked();
  expect(check(selectedLabel)).not.toBeChecked();
  expect(controls().getByLabelText('删除已入选通知邮箱 route6@example.com')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});
