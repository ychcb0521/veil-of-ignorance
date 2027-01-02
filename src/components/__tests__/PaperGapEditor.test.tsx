import {expect,it} from 'vitest';
import {useState} from 'react';
import {fireEvent,render,screen,within} from '@testing-library/react';
import {GapRules,PaperGapEditor} from '../PaperGapEditor';
import {a5Gap} from '@/lib/fish/paperGap';
import type {PaperGap} from '@/lib/fish/paperGap';
it('enables A5, changes a bound and preserves hidden timers',()=>{
 function Form(){
  const [v,set]=useState<PaperGap>();
  return <><PaperGapEditor value={v} set={set}/><output>{JSON.stringify(v?.windows[1])}</output></>;
 }
 render(<Form/>);
 fireEvent.click(screen.getByLabelText(/启用模拟首仓规则/));
 const budget=screen.getByLabelText('保证金不足时缩量加仓');
 fireEvent.click(budget);
 expect(budget).toBeChecked();
 fireEvent.click(budget);
 expect(budget).not.toBeChecked();
 const size=screen.getByLabelText('模拟首仓');
 expect(size).toHaveValue('5');
 fireEvent.change(size,{target:{value:'default'}});
 expect(size).toHaveValue('default');
 expect(screen.getByLabelText('区间1起点')).toHaveValue(48);
 expect(screen.getByLabelText('区间1终点')).toHaveValue(72);
 expect(screen.queryByLabelText('区间2起点')).toBeNull();
 fireEvent.change(screen.getByLabelText('区间1起点'),{target:{value:'24'}});
 expect(screen.queryByText('跳过后重新计时')).toBeNull();
 expect(screen.getByLabelText('区间1起点')).toHaveValue(24);
 expect(screen.getByLabelText('跳过区间 1')).toBeChecked();
 expect(screen.getByRole('status').textContent).toBe(JSON.stringify(a5Gap().windows[1]));
});

it('首仓摘要跟随编辑更新，折叠保留区间和规则说明',()=>{
 function Form(){
  const [v,set]=useState<PaperGap|undefined>(a5Gap());
  return <PaperGapEditor value={v} set={set}/>;
 }
 const {container}=render(<Form/>);
 const summary=container.querySelector('summary')!;
 expect(summary.parentElement).not.toHaveAttribute('open');
 expect(summary).toHaveTextContent('48–72 h');
 fireEvent.click(summary);
 fireEvent.change(screen.getByLabelText('区间1起点'),{target:{value:'36'}});
 fireEvent.click(summary);
 expect(summary).toHaveTextContent('36–72 h');
 fireEvent.click(summary);
 expect(screen.getByLabelText('区间1起点')).toHaveValue(36);
 expect(screen.getByText('查看资金核算与执行规则').parentElement).not.toHaveAttribute('open');
});

it('精简模拟全平文案，保留急跌阈值和说明',()=>{
 function Form(){
  const [v,set]=useState<PaperGap|undefined>({...a5Gap(),minuteExitPct:15});
  return <PaperGapEditor value={v} set={set} memory>
   <GapRules.Consumer>{rules=>rules.loss}</GapRules.Consumer>
  </PaperGapEditor>;
 }
 render(<Form/>);
 expect(screen.getByText('净亏 · 5m 量能记忆 ＜ −1')).toBeVisible();
 expect(screen.queryByText(/单分钟开盘至最低/)).toBeNull();
 const input=screen.getByLabelText('1分钟急跌保护阈值');
 fireEvent.change(input,{target:{value:'12'}});
 expect(input).toHaveValue(12);
 fireEvent.click(screen.getByLabelText('模拟全平说明'));
 expect(screen.getByText(/单分钟开盘至最低/)).toBeVisible();
});

it('实盘模板显示首仓上限，说明不冒充已连接',()=>{
 render(<PaperGapEditor live memory value={{...a5Gap(),return373B:'return373b-v1',equityThree:true,fixedFive:false}} set={()=>{}}>
  <GapRules.Consumer>{rules=>rules.loss}</GapRules.Consumer>
 </PaperGapEditor>);
 expect(screen.getByText('实盘首仓上限 · 总权益 3% × 20 倍，受实际预算限制')).toBeVisible();
 expect(screen.queryByRole('combobox',{name:'实盘首仓'})).toBeNull();
 expect(screen.queryByLabelText('保证金不足时缩量加仓')).toBeNull();
 expect(screen.getByText('保证金不足时缩量加仓 · 已启用')).toBeVisible();
 expect(screen.queryByLabelText('模拟首仓')).toBeNull();
 expect(screen.getByText('实盘全平')).toBeVisible();
});

it.each([true,false])('滚动急跌只显示实际全平条件，开关保留冻结口径 live=%s',live=>{
 const doubleVeto={version:'a5c-double-raw4-v3',addition:{maxRounds:4},capture:{razors:{plans:[]}}} as unknown as PaperGap['doubleVeto'];
 const original={...a5Gap(),doubleVeto,minuteExitPct:15};
 let current:PaperGap|undefined;
 function Form(){
  const [v,set]=useState<PaperGap|undefined>(original);
  current=v;
  return <PaperGapEditor value={v} set={set} memory live={live}>
    <GapRules.Consumer>{rules=>rules.loss}</GapRules.Consumer>
  </PaperGapEditor>;
 }
 const {container,unmount}=render(<Form/>);
 const view=within(container);
 const text='滚动60秒回撤 ＞ 14% 全平';
 expect(view.getByText(text)).toBeVisible();
 expect(view.queryByLabelText('1分钟急跌保护阈值')).toBeNull();
 const toggle=view.getByLabelText('急跌保护');
 fireEvent.click(toggle);
 expect(current?.minuteExitPct).toBeUndefined();
 expect(view.queryByText(text)).toBeNull();
 fireEvent.click(toggle);
 expect(current).toEqual(original);
 expect(view.getByText(text)).toBeVisible();
 fireEvent.click(view.getByLabelText((live?'实盘':'模拟')+'全平说明'));
 expect(screen.getByText(/等于 14% 不触发/)).toBeVisible();
 unmount();
});

it('独立启停净累积90%全平，不改急跌保护',()=>{
 function Form(){
  const [v,set]=useState<PaperGap|undefined>({...a5Gap(),minuteExitPct:12});
  return <PaperGapEditor value={v} set={set} memory>
   <GapRules.Consumer>{rules=><>{rules.fullExit}{rules.loss}</>}</GapRules.Consumer>
  </PaperGapEditor>;
 }
 render(<Form/>);
 const input=screen.getByLabelText(/持仓净累积回撤/);
 expect(input).not.toBeChecked();
 fireEvent.click(input);expect(input).toBeChecked();
 fireEvent.click(input);expect(input).not.toBeChecked();
 expect(screen.getByLabelText('1分钟急跌保护阈值')).toHaveValue(12);
});

it('安检通道独立保存第六项，不重置全平及原五项',()=>{
 const doubleVeto={version:'a5c-double-raw4-v3',addition:{maxRounds:4},capture:{razors:{plans:[]}}} as unknown as PaperGap['doubleVeto'];
 const original:PaperGap={...a5Gap(),doubleVeto,holdingNetExit:'holding-net-dd90-v1'};
 let current:PaperGap|undefined;
 function Form({init}:{init:PaperGap}){
  const [v,set]=useState<PaperGap|undefined>(init);current=v;
  return <PaperGapEditor value={v} set={set} memory><GapRules.Consumer>{rules=>rules.inspection}</GapRules.Consumer></PaperGapEditor>;
 }
 const first=render(<Form init={original}/>);
 fireEvent.click(screen.getByLabelText(/加仓趋势辅助/));
 expect(current).toEqual({...original,additionNet55:'addition-net-dd55-v1'});
 first.unmount();
 render(<Form init={JSON.parse(JSON.stringify(current))}/>);
 expect(screen.getByLabelText(/加仓趋势辅助/)).toBeChecked();
 expect(screen.getByText(/六项趋势佐证/)).toBeVisible();
 fireEvent.click(screen.getByLabelText(/加仓趋势辅助/));
 expect(JSON.parse(JSON.stringify(current))).toEqual(original);
});

it('五小时卖出与90%全平相互独立，取消后恢复原设置',()=>{
 const orig:PaperGap={...a5Gap(),holdingNetExit:'holding-net-dd90-v1'};
 let current:PaperGap|undefined;
 function Form(){
  const [v,set]=useState<PaperGap|undefined>(orig);current=v;
  return <PaperGapEditor value={v} set={set} memory><GapRules.Consumer>{r=>r.fullExit}</GapRules.Consumer></PaperGapEditor>;
 }
 render(<Form/>);
 expect(screen.queryByText(/高点回撤 ＞ 8%/)).toBeNull();
 const fine=screen.getByLabelText(/卖出 · 5 小时高点回撤 ＞ 5%/);
 expect(fine).not.toBeChecked();
 fireEvent.click(fine);
 expect(current).toEqual({...orig,razorB555Exit:'razor-b-5h-5-5-v1'});
 fireEvent.click(fine);
 expect(screen.getByLabelText(/持仓净累积回撤/)).toBeChecked();
 expect(JSON.parse(JSON.stringify(current))).toEqual(orig);
});

it('实盘卖出单独选择，不继承模拟勾选，关闭后恢复旧模板',()=>{
 const orig:PaperGap={...a5Gap(),holdingNetExit:'holding-net-dd90-v1',razorB555Exit:'razor-b-5h-5-5-v1'};
 let current:PaperGap|undefined;
 function Form(){
  const [v,set]=useState<PaperGap|undefined>(orig);current=v;
  return <PaperGapEditor value={v} set={set} live memory><GapRules.Consumer>{r=>r.fullExit}</GapRules.Consumer></PaperGapEditor>;
 }
 render(<Form/>);
 expect(screen.queryByText(/高点回撤 ＞ 8%/)).toBeNull();
 const net=screen.getByLabelText(/^实盘 · 持仓净累积/);
 const price=screen.getByLabelText(/^实盘 · 卖出 · 5 小时高点回撤 ＞ 5%/);
 expect(net).not.toBeChecked();expect(price).not.toBeChecked();
 fireEvent.click(net);fireEvent.click(price);
 expect(current).toEqual({...orig,liveExits:{version:'live-exits-v1',net90:true,price:5}});
 fireEvent.click(price);fireEvent.click(net);expect(current).toEqual(orig);
});

it('历史八档可移除，保留原件和其他规则，不能重新勾选',()=>{
 const orig:PaperGap={...a5Gap(),razorBExit:'razor-b-5h-8-5-v1',liveExits:{version:'live-exits-v1',net90:true,price:8}};
 let current:PaperGap|undefined;
 function Form(){
  const [v,set]=useState<PaperGap|undefined>(orig);current=v;
  return <PaperGapEditor live value={v} set={set} memory><GapRules.Consumer>{r=>r.fullExit}</GapRules.Consumer></PaperGapEditor>;
 }
 render(<Form/>);
 expect(current).toBe(orig);
 expect(screen.queryByLabelText(/高点回撤 ＞ 8%/)).toBeNull();
 fireEvent.click(screen.getByText('移除旧实盘规则'));
 fireEvent.click(screen.getByText('移除旧模拟规则'));
 expect(current?.liveExits).toEqual({version:'live-exits-v1',net90:true});
 expect(current?.razorBExit).toBeUndefined();
 expect(orig.liveExits?.price).toBe(8);
 expect(orig.razorBExit).toBeDefined();
 expect(screen.queryByText(/5\/8\/5/)).toBeNull();
});
