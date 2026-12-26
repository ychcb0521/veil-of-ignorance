import {it,expect,vi} from 'vitest';
import {useState} from 'react';
import {fireEvent,render,screen} from '@testing-library/react';
import {newGate,parseGate} from '@/components/FishRazorRows';
import {FishRazorPlans,useRazorEditor,parseRazors,type RazorDraft} from '@/components/FishRazorPlans';
import {createRazorCheck} from '../razorCheck';
import {createFishReconstructionLoader} from '../reconstructionLoader';
import {flowPlan} from '../turingFlow';
import {makeRazors,validateRazors} from '../captureRazors';
import {captureProfileKey} from '../accountSettings';
import {captureTemplateVersion} from '../captureTemplates';
import {ATR5_HIGH,ATR5,ATR15,type RazorGate} from '../razorLimits';
import {signalAtrPct} from '../signalAtrPct';
const cut=Date.UTC(2026,11,24),hit=cut+300000,HOUR_MS=3600000;
const bars=Array.from({length:1502},(_,i)=>({openTime:hit+(i-1501)*300000,open:100,close:100,high:100.25,low:99.75,volume:123,takerBuyVolume:null}));
function check(gates:RazorGate[],data=bars) {
 const candles=vi.fn(async()=>data);
 const load=createFishReconstructionLoader(new Map([['binance',{candles} as never]]),async()=>cut+HOUR_MS);
 const p=flowPlan(),razor=makeRazors([{id:'main',name:'主',rules:[],gates}],{}).plans[0];
 const f=createRazorCheck({...p,settings:{...p.settings,razor:{...razor,fingerprint:'test'}}},load,new AbortController().signal);
 return {candles,result:f?.('binance',{symbol:'TESTUSDT',base:'TEST',instrument:'TESTUSDT',multiplier:1},cut+HOUR_MS,hit,cut)};
}
it('5 分钟双边界放行，区间外剔除',async()=>{
 const low=parseGate({...newGate(ATR5),enabled:true});
 const high=parseGate({...newGate(ATR5_HIGH),enabled:true});
 for(const pct of [.25,.3,4.5,4.75]){
   const data=bars.map(b=>({...b,close:1000,high:1000+pct*5,low:1000-pct*5}));
   const result=await check([low,high],data).result;
   if(pct===.3||pct===4.5)expect(result).toBeUndefined();
   else expect(result).toContain('5 分钟');
 }
});
it('5m 和 15m 严格小于，信号未完成的 15m 不参与 ATR，分母取 5m 收盘',async()=>{
 const five=parseGate({...newGate(ATR5),enabled:true}),quarter=parseGate({...newGate(ATR15),enabled:true});
 expect(await check([five]).result).toBeUndefined();
 const pair=check([five,quarter]);
 expect(await pair.result).toContain('15 分钟');
 expect(pair.candles).toHaveBeenCalledTimes(1);
 const changed=structuredClone(bars);
 Object.assign(changed.at(-2)!,{high:200,close:200});
 expect(signalAtrPct(changed,hit,3)).toBe(.25);
 expect(signalAtrPct(changed.slice(-9),hit,1)).toBeNull();
});
it('主备独立添加、保存、恢复和实际否决，旧模板保持独立',async()=>{
 let book=makeRazors(['main','backup'].map(id=>({id,name:id,rules:[]})),{});
 const old=makeRazors([{id:'0',name:'旧',rules:[],gates:[parseGate(newGate('upper-third-streak-150m-v1'))]}],{});
 const before=JSON.stringify(old);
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
   return {select:await screen.findByLabelText('编辑剃刀方案'),view};
 };
 const {select,view}=await open();
 for(const id of ['main','backup']){
   fireEvent.change(select,{target:{value:id}});
   fireEvent.change(await screen.findByLabelText('添加算法否决'),{target:{value:'gate:'+ATR5_HIGH}});
   fireEvent.click(screen.getByLabelText(/启用5 分钟 ATR/));
   fireEvent.change(screen.getByLabelText(/5 分钟 ATR.*阈值/),{target:{value:id==='main'?'0.4':'0.6'}});
 }
 view.unmount();
 const restored=validateRazors(JSON.parse(JSON.stringify(book)));
 expect(await check(restored.plans[0].gates!).result).toContain('5 分钟');
 expect(await check(restored.plans[1].gates!).result).toBeUndefined();
 expect(JSON.stringify(validateRazors(old))).toEqual(before);
});
