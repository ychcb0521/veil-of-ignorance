import {it,expect,vi} from 'vitest';
import {fireEvent,render,screen} from '@testing-library/react';
import {RazorGateRows,newGate,parseGate,gateDraft} from '@/components/FishRazorRows';
import {createRazorCheck} from '../razorCheck';
import {flowPlan} from '../turingFlow';
import {makeRazors,validateRazors} from '../captureRazors';
import {captureProfileKey} from '../accountSettings';
import {captureTemplateVersion} from '../captureTemplates';
import {type RazorGate,validateGate} from '../razorLimits';

const cut=Date.parse('2026-04-13T16:55:00+08:00'),step=300000;
const closes=[9.17138,9.34528,8.94773,8.72454,8.72179,8.74741,9.06817,8.98926,9.07949,8.91423,8.81116,8.95566,8.85114];
const bars=(series=closes)=>series.map((close,i)=>({openTime:cut+(i-series.length)*step,open:close,close,
  high:close*1.01,low:close*0.99,volume:1,takerBuyVolume:null}));
const kind='log-return-volatility-ratio-30m-v1';
function decay(){return parseGate({...newGate(kind),enabled:true});}
function check(gates:RazorGate[],data=bars()) {
 const plan=flowPlan(),load=vi.fn(async()=>data);
 const razor=makeRazors([{id:'a',name:'方案 0',rules:[],gates}],{}).plans[0];
 const evaluate=createRazorCheck({...plan,settings:{...plan.settings,razor:{...razor,fingerprint:'test'}}},load,new AbortController().signal);
 return {load,result:evaluate?.('binance',{symbol:'RAVEUSDT',market:'perp',base:'RAVE'} as never,cut+step*5,cut+5000,cut)};
}
it('RAVE 已收盘13根5分钟，晚轮询不使用信号之后价格',async()=>{
 const g=decay(),{result,load}=check([g]);
 expect(g).toMatchObject({limit:{mode:'<',lower:0.7}});
 expect(Number((await result)?.split(' · ')[1].split(' ')[0])).toBeCloseTo(0.4784532111823961,11);
 expect(load).toHaveBeenCalledWith(expect.anything(),cut-step*13,cut,expect.objectContaining({step}),expect.anything());
 expect(check([{...g,enabled:false}]).load).not.toHaveBeenCalled();
});
it('相同比率严格小于放行，含等号剔除，基准为零放行，缺根或坏价不放行',async()=>{
 const seq=bars(Array.from({length:13},(_,i)=>i%2?2:1));
 const g=decay();
 expect(await check([{...g,limit:{mode:'<',lower:1}} as RazorGate],seq).result).toBeUndefined();
 expect(await check([{...g,limit:{mode:'<=',lower:1}} as RazorGate],seq).result).toContain('价格波动衰退');
 expect(await check([g],bars(Array(13).fill(1))).result).toBeUndefined();
 await expect(check([g],bars().slice(1)).result).rejects.toThrow();
 await expect(check([g],bars([0,...closes.slice(1)])).result).rejects.toThrow();
 expect(()=>validateGate({...g,limit:{mode:'<',lower:-1}} as RazorGate)).toThrow();
});
it('独立开关、门槛与比较方式保存还原，旧版本保持隔离',()=>{
 const draft=newGate(kind),change=vi.fn();
 expect(draft.enabled).toBe(false);
 const amp=newGate('amplitude-ratio-15m-v1');
 const ui=render(<RazorGateRows gates={[amp,draft]} locked={false} change={change}/>);
 fireEvent.click(screen.getByRole('checkbox',{name:/启用价格波动衰退/}));
 const next=change.mock.calls[0][0];
 expect(next[0]).toEqual(amp);
 ui.rerender(<RazorGateRows gates={next} locked={false} change={change}/>);
 fireEvent.change(screen.getByLabelText(/价格波动衰退.*比较方式/),{target:{value:'<='}});
 const edited=change.mock.calls[1][0];
 expect(edited[1].mode).toBe('<=');
 ui.rerender(<RazorGateRows gates={edited} locked={false} change={change}/>);
 fireEvent.change(screen.getByLabelText(/价格波动衰退.*阈值/),{target:{value:'0.61234567'}});
 const configured=change.mock.calls[2][0].map(parseGate);
 expect(configured[1].limit.lower).toBe(0.61234567);
 const plans=[{id:'main',name:'主',rules:[],gates:[parseGate(amp)]},{id:'backup',name:'备',rules:[],gates:configured}];
 const old=makeRazors(plans.slice(0,1),{}),current=makeRazors(plans,{});
 const restored=validateRazors(JSON.parse(JSON.stringify(current)));
 expect(restored.plans[1].gates!.map(gateDraft).map(parseGate)).toEqual(configured);
 expect(restored.plans[0]).toEqual(old.plans[0]);
 for(const [razors,version,key] of [[old,30,24],[current,32,26]] as const){
   const profile={cards:[],razors} as never;
   expect(captureTemplateVersion(profile)).toBe(version);
   expect(captureProfileKey('',profile)).toBe('fish-account-settings.v'+key);
 }
});

it('两项同信号共用13根，顺序互换、主备门槛和已关闭条件互不影响',async()=>{
 const amp=parseGate({...newGate('amplitude-ratio-15m-v1'),enabled:true});
 const main=decay(),backup=parseGate({...newGate(kind),enabled:true,lower:'0.40'});
 for(const gates of [[amp,main],[main,amp],[amp,backup],[backup,amp]]){
   const {load,result}=check(gates);
   if(gates.includes(main))expect(await result).toContain('价格波动衰退');
   else expect(await result).toBeUndefined();
   expect(load).toHaveBeenCalledOnce();
   expect(load).toHaveBeenCalledWith(expect.anything(),cut-13*step,cut,expect.anything(),expect.anything());
 }
 const {load,result}=check([{...main,enabled:false},amp],bars().slice(-6));
 expect(await result).toBeUndefined();
 expect(load).toHaveBeenCalledWith(expect.anything(),cut-6*step,cut,expect.anything(),expect.anything());
});

import {useState} from 'react';
import {FishRazorPlans,useRazorEditor,parseRazors,type RazorDraft} from '@/components/FishRazorPlans';
it('分路剃刀主备方案分别添加两项时关闭，改动、切换与重开恢复各自参数',async()=>{
 let book=makeRazors(['main','backup'].map(id=>({id,name:id,rules:[]})),{});
 function Panel(){
   const [draft,update]=useState<RazorDraft>();
   const editor=useRazorEditor(book,draft,false,v=>{update(v);book=parseRazors(v)});
   return <FishRazorPlans roles={[]} cards={[]} editor={editor}/>;
 }
 const open=async()=>{
   const view=render(<Panel/>);
   const details=view.container.querySelector('details')!;
   details.open=true;
   fireEvent(details,new Event('toggle'));
   const select=await screen.findByLabelText('编辑剃刀方案');
   return {select,view};
 };
 const {select,view}=await open();
 for(const [id,threshold] of [['main','0.4321'],['backup','0.5321']]){
   fireEvent.change(select,{target:{value:id}});
   const add=await screen.findByLabelText('添加算法否决');
   for(const k of ['amplitude-ratio-15m-v1',kind])fireEvent.change(add,{target:{value:'gate:'+k}});
   for(const label of ['短期振幅突然萎缩','价格波动衰退']){
     const checkbox=screen.getByLabelText(new RegExp('启用'+label));
     expect(checkbox).not.toBeChecked();
     fireEvent.click(checkbox);
     fireEvent.change(screen.getByLabelText(new RegExp(label+'.*阈值')),{target:{value:threshold}});
   }
 }
 view.unmount();
 book=validateRazors(JSON.parse(JSON.stringify(book)));
 const {select:again}=await open();
 for(const [id,t] of [['main',0.4321],['backup',0.5321]] as const){
   fireEvent.change(again,{target:{value:id}});
   for(const label of ['短期振幅突然萎缩','价格波动衰退'])
     expect(screen.getByLabelText(new RegExp(label+'.*阈值'))).toHaveValue(t);
 }
});
