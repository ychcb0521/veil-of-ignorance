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
import {HOURLY_ADX_GATE as kind,type RazorGate,validateGate,isSignalGate} from '../razorLimits';
import {hourlyAdxRaw,HOUR_MS,HOURLY_ADX_BARS} from '../hourlyAdxRazor';

const cut=Date.UTC(2026,11,24),hit=cut+2340000;
const bars=Array.from({length:90},(_,i)=>{
 const close=100+Math.sin(i/4)+Math.sin(i/9);
 return {openTime:cut+(i-90)*HOUR_MS,open:close,high:close+1,low:close-1,close,volume:100+30*Math.sin(i/5),takerBuyVolume:null};
});
const original={kind,lower:-10,upperExclusive:-5,enabled:true} as const;
function check(gates:RazorGate[],data=bars) {
 const candles=vi.fn(async()=>data);
 const load=createFishReconstructionLoader(new Map([['binance',{candles} as never]]),async()=>cut+HOUR_MS);
 const p=flowPlan(),razor=makeRazors([{id:'main',name:'主',rules:[],gates}],{}).plans[0];
 const f=createRazorCheck({...p,settings:{...p.settings,razor:{...razor,fingerprint:'test'}}},load,new AbortController().signal);
 return {candles,result:f?.('binance',{symbol:'TESTUSDT',base:'TEST',instrument:'TESTUSDT',multiplier:1},cut+HOUR_MS,hit,cut)};
}
it('1h 用入选时最新已收盘的一根，短历史可用，缺口拒绝，区间左闭右开',async()=>{
 const score=hourlyAdxRaw(bars,cut)!;
 expect(Number.isFinite(score)).toBe(true);
 expect(isSignalGate(original)).toBe(true);
 const upper={...original,lower:score-1,upperExclusive:score};
 const lower={...original,lower:score,upperExclusive:score+1};
 const next={...bars[0],openTime:cut,close:999};
 expect(hourlyAdxRaw([...bars,next],hit)).toEqual(score);
 expect(await check([upper]).result).toBeUndefined();
 const {candles,result}=check([upper,lower],[...bars,next]);
 expect(await result).toContain('1 小时原版 ADX');
 expect(candles).toHaveBeenCalledOnce();
 expect(candles).toHaveBeenCalledWith(expect.anything(),cut,expect.anything(),expect.objectContaining({interval:'1h',count:HOURLY_ADX_BARS,allowPartial:true}));
 await expect(check([lower],bars.slice(0,-1)).result).rejects.toThrow();
 await expect(check([lower],bars.filter((_,i)=>i!==50)).result).rejects.toThrow();
 await expect(check([lower],bars.slice(-4)).result).rejects.toThrow();
 expect(check([parseGate(newGate(kind))]).candles).not.toHaveBeenCalled();
 for(const v of [-11,-10,NaN,Infinity])expect(()=>validateGate({...original,upperExclusive:v})).toThrow();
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
 const score=hourlyAdxRaw(bars,hit)!;
 const cases=[['main',score-1,score+1],['backup',score+2,score+3]] as const;
 const field=(s:string)=>screen.getByLabelText(new RegExp('1 小时原版 ADX.*'+s));
 for(const [id,lo,hi] of cases){
   fireEvent.change(select,{target:{value:id}});
   fireEvent.change(await screen.findByLabelText('添加算法否决'),{target:{value:'gate:'+kind}});
   const checkbox=screen.getByLabelText(/启用1 小时原版 ADX/);
   expect(checkbox).not.toBeChecked();
   expect(field('下限')).toHaveValue(-10);
   expect(field('上限')).toHaveValue(-5);
   fireEvent.click(checkbox);
   fireEvent.change(field('上限'),{target:{value:Math.max(hi,0)}});
   fireEvent.change(field('下限'),{target:{value:lo}});
   fireEvent.change(field('上限'),{target:{value:hi}});
 }
 view.unmount();
 book=validateRazors(JSON.parse(JSON.stringify(book)));
 const {select:again}=await open();
 for(const [id,lo,hi] of cases){
   fireEvent.change(again,{target:{value:id}});
   expect(field('下限')).toHaveValue(lo);
   expect(field('上限')).toHaveValue(hi);
   expect(!!await check(book.plans.find(p=>p.id===id)!.gates!).result).toBe(id==='main');
 }
 for(const [razors,v,k] of [[old,34,28],[book,35,29]] as const){
   const profile={cards:[],razors} as never;
   expect(captureTemplateVersion(profile)).toBe(v);
   expect(captureProfileKey('',profile)).toBe('fish-account-settings.v'+k);
 }
 expect(JSON.stringify(validateRazors(old))).toEqual(before);
});
