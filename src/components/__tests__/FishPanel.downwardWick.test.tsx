import { closeCaptureDialog } from './captureDialog';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FishPanel } from '@/components/FishPanel';
import { CBI2_DEF } from '@/lib/deepDig/features';
import { saveFishPreference } from '@/lib/fish/preferences';
import { initialFishProgress } from '@/lib/fishScanner';
import { a45FullCaptureFlow, a45X3CaptureFlow, a45CaptureFlow } from '@/lib/fish/captureFlowSettings';
vi.mock('@/hooks/useFishFeatures',()=>({useFishFeatures:()=>[CBI2_DEF]}));
const start=vi.fn();
const props={signals:[],progress:null,inputs:{time:'',threshold:'.3'},onInputsChange:()=>{},selection:{exchanges:['binance' as const],includeDuplicates:false},onSelectionChange:()=>{},onStart:start,onCancel:()=>{},onJump:()=>{},onDelete:()=>{},onRate:()=>{},jumpingSignalId:null,tradedDayIndex:new Set<string>(),campaignDayIndex:new Set<string>()};

beforeEach(()=>{
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  saveFishPreference('cbi2',{statistic:'结果',direction:'>',threshold:'.3',constraints:[]});
});

async function openSettings(razor = true) {
  closeCaptureDialog();
  const capture = screen.getByRole('button', { name: '捕捞' });
  if (capture.getAttribute('aria-expanded') === 'false') fireEvent.click(capture);
  const toggle = screen.getByRole('button', { name: '递进捕捞条件设置' });
  fireEvent.click(toggle);
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'趋势指南针'}));
  const settings = within(await screen.findByRole('region', { name: '递进捕捞设置' }));
  if (razor) fireEvent.click(settings.getByRole('button', { name: '奥卡姆剃刀' }));
  return settings;
}

it('三个入口共用消化吸收的设置卡片，底部可独立另存模板和保存设置',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'capture-card'}}));
 render(<FishPanel {...props}/>);
 for(const name of ['趋势指南针','趋势证据+','奥卡姆剃刀','其他']){
   fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
   fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name}));
   const dialog=screen.getByRole('dialog',{name:'递进捕捞 · '+name});
   expect(dialog).toHaveClass('fish-condition-dialog');
   const card=within(dialog);
   expect(card.getByRole('button',{name})).toHaveAttribute('aria-pressed','true');
   fireEvent.click(card.getByRole('button',{name:'另存为模板'}));
   expect(card.getByRole('textbox',{name:'模板名称'})).toBeVisible();
   fireEvent.click(card.getByRole('button',{name:'取消'}));
   expect(card.getByRole('button',{name:'保存设置'})).toBeEnabled();
   fireEvent.click(card.getByRole('button',{name:'关闭'}));
 }
});

it('递进捕捞设置菜单单独控制本机捕捞，重开和切换通道保留状态', async () => {
  localStorage.setItem('sb-test-auth-token', JSON.stringify({user:{id:'capture-device'}}));
  const view = render(<FishPanel {...props}/>);
  const menu=()=>{
    fireEvent.click(screen.getByRole('button',{name:'递进捕捞条件设置'}));
    return within(screen.getByRole('dialog',{name:'递进捕捞设置'}));
  };
  const device=()=>menu().getByRole('switch',{name:'启用本机捕捞'});
  const toggle=device();
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  fireEvent.click(within(screen.getByRole('dialog',{name:'递进捕捞设置'})).getByRole('button',{name:'奥卡姆剃刀'}));
  const settings=within(screen.getByRole('region',{name:'递进捕捞设置'}));
  expect(settings.queryByText('启用本机捕捞')).toBeNull();
  expect(settings.getByRole('button',{name:'奥卡姆剃刀'})).toHaveAttribute('aria-pressed','true');
  closeCaptureDialog(); expect(screen.getByRole('button',{name:'开始捕捞'})).toBeDisabled();
  expect(screen.queryByRole('region',{name:'递进捕捞设置'})).toBeNull();
  view.unmount();
  render(<FishPanel {...props}/>);
  expect(device()).not.toBeChecked();
  expect(localStorage.getItem('veil.device-role.v1:capture-device:trade')).toBeNull();
});

it('奥卡姆剃刀仅显示分路剃刀，切换页面和重开均不挂载全局过滤',async()=>{
  render(<FishPanel {...props}/>);
  for(let i=0;i<2;i++){
    const settings=await openSettings();
    expect(settings.getByText('分路剃刀',{selector:'summary'})).toBeVisible();
    expect(settings.queryByLabelText('全局过滤设置')).toBeNull();
    for(const title of ['全局过滤','算法条件','币种黑名单','成交额门槛','向下插针','首仓过滤']){
      expect(settings.queryByText(title,{selector:'summary'})).toBeNull();
    }
    fireEvent.click(settings.getByRole('button',{name:'其他'}));
    expect(settings.getByText('来源市场')).toBeVisible();
    closeCaptureDialog();
  }
  expect(start).not.toHaveBeenCalled();
});

it('删除全局过滤入口后仍可查看历史插针过滤统计',async()=>{
  render(<FishPanel {...props} progress={{...initialFishProgress(),wickSkipped:3}}/>);
  await openSettings();
  expect(screen.getByTestId('fish-toolbar')).not.toHaveTextContent('插针过滤');
  closeCaptureDialog();
  fireEvent.click(screen.getByRole('button', { name: '过滤详情' }));
  expect(screen.getByRole('dialog', { name: /插针过滤/ })).toHaveTextContent('本轮已过滤 3 个标的');
});

it.each([a45CaptureFlow,a45X3CaptureFlow,a45FullCaptureFlow])('keeps the selected A policy after unchecking and rechecking $version', async flow=>{
  const { CaptureFlowFields } = await import('../CaptureFlowFields');
  const change=vi.fn();
  const view=render(<CaptureFlowFields value={flow} onChange={change}/>);
  if (flow===a45FullCaptureFlow) {
    expect(screen.getByText(/账户回撤不降档/)).toBeVisible();
    expect(screen.queryByText(/回撤达到 20%/)).toBeNull();
  } else expect(screen.getByText(/回撤达到 20%/)).toBeVisible();
  const toggle=()=>fireEvent.click(screen.getByLabelText('方案 A · 45 分钟补充首仓'));
  toggle();
  view.rerender(<CaptureFlowFields value={change.mock.calls[0][0]} onChange={change}/>);
  toggle();
  expect(change.mock.calls[1][0]).toEqual(flow);
});
