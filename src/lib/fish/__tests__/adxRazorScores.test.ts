import {expect,it,vi} from 'vitest';
import {adxRazorScores} from '../adxRazorScores';
import {studyDefaults,validateGate,type AdxStudyKind,type RazorGate} from '../razorLimits';
import {createRazorCheck} from '../razorCheck';
import {flowPlan} from '../turingFlow';
import {makeRazors} from '../captureRazors';
import {newGate,parseGate,gateDraft} from '@/components/FishRazorRows';

const hit=Date.UTC(2026,10,1,1,5),step=60000;
const rows=Array.from({length:2880},(_,i)=>{
 const close=100+Math.sin(i/21)+Math.sin(i/43);
 return {openTime:hit+(i-2880)*step,open:close,high:close+1,low:close-1,close,volume:100+30*Math.sin(i/5),takerBuyVolume:null};
});
const market={symbol:'ABCUSDT',instrument:'ABCUSDT',base:'ABC',multiplier:1,market:'perp' as const};
const keys=Object.keys(studyDefaults) as AdxStudyKind[];
const scores=adxRazorScores(rows);
function run(gates:RazorGate[]){
 const p=flowPlan();
 const plan=makeRazors([{id:'0',name:'方案 0',rules:[],gates}],{}).plans[0];
 const load=vi.fn(async()=>rows);
 const check=createRazorCheck({...p,settings:{...p.settings,razor:{...plan,fingerprint:'x'}}},load,new AbortController().signal)!;
 return {load,result:check?.('binance',market as never,hit+step,hit,hit)};
}
it.each(keys)('%s 含等号放行，越界剔除，禁用不影响旧规则',async kind=>{
 const g=parseGate(newGate(kind));
 validateGate(g);
 expect(parseGate(gateDraft(g))).toEqual(g);
 const x=scores[kind]!;
 expect(Number.isFinite(x)).toBe(true);
 const mode=studyDefaults[kind].mode;
 const gate={enabled:true,kind,limit:{mode,lower:x}};
 expect(await run([gate]).result).toBeUndefined();
 gate.limit.lower+=mode==='<'?1:-1;
 expect(await run([gate]).result).toBeTruthy();
 expect(run([{...gate,enabled:false}]).load).not.toHaveBeenCalled();
});
it('六项共用信号前的分钟行情，三分钟包含信号当根已走部分',async()=>{
 const {load,result}=run(keys.map(kind=>({kind,enabled:true,limit:{mode:studyDefaults[kind].mode,lower:scores[kind]!}})));
 expect(await result).toBeUndefined();
 expect(load).toHaveBeenCalledOnce();
 expect(load).toHaveBeenCalledWith(expect.anything(),hit-2880*step,hit,expect.objectContaining({step}),expect.anything());
 const close=rows.filter((b,i)=>(b.openTime+step)%180000===0||i===rows.length-1);
 const total=close.slice(-60).reduce((sum,b,i)=>sum+Math.max(0,1000*(b.close/close[close.length-88+i].close-1)),0);
 expect(scores[keys[0]]).toBeCloseTo(total,8);
});
