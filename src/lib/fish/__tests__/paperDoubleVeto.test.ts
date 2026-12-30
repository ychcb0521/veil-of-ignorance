import {it,expect,vi} from 'vitest';
import {doubleVetoReader,type DoubleVeto} from '../paperDoubleVeto';
const check=vi.hoisted(()=>vi.fn());
vi.mock('../razorCheck',()=>({createRazorCheck:()=>check}));
vi.mock('../features',()=>({fishFeatureDefinitions:()=>[]}));
vi.mock('../../deepDig/features',()=>({mergeFeatureDefs:()=>[]}));
vi.mock('../scanPlan',()=>({fishCardPlans:()=>({plans:[{step:300000,settings:{razor:{},trendEvidence:{
  required:5,algorithms:[15,5,25,5,2].map((threshold,i)=>({feature:{step:i===2?900000:300000,warm:1,scale:1,settings:{threshold}}}))
}}}]})}));
vi.mock('../algorithm',()=>({compileFishProgram:(p:unknown)=>p,evaluateFishProgram:(a:{close:number}[])=>({average:a.map(x=>x.close)})}));
vi.mock('../thresholdRange',()=>({withinCaptureLimit:(n:number,s:{threshold:number})=>n>s.threshold}));
it('方案0先否决；五项全部严格通过，盘中只用当时已闭合的5分钟，缺读数拒绝',async()=>{
 const t=1200000;
 let value=26;
 const load=vi.fn(async(_:unknown,start:number,end:number)=>{
   expect(end).toBeLessThanOrEqual(t);
   return [{openTime:start,high:40,low:1,volume:1,close:start===900000&&end===t?value:40}];
 });
 const run=doubleVetoReader({capture:{}} as DoubleVeto,{symbol:'AAAUSDT'} as never,load as never,new AbortController().signal);
 check.mockResolvedValueOnce('否决');
 expect(await run(t)).toContain('方案 0');
 expect(load).not.toHaveBeenCalled();
 expect(await run(t)).toBeUndefined();
 value=25;
 expect(await run(t)).toContain('趋势佐证');
 value=NaN;
 expect(await run(t)).toContain('趋势佐证');
 load.mockRejectedValueOnce(Error('行情缺失'));
 expect(await run(t)).toContain('缺读数');
});

it('新模板只取完整15分钟组，旧模板不追加检查',async()=>{
 const cut=900000000,at=cut+300000;
 const load=vi.fn(async(_:unknown,start:number,end:number)=>{
   if(end-start===900000000){expect(end).toBe(cut);return [];}
   return [{openTime:start,high:41,low:39,volume:1,close:40}];
 });
 const run=(version:DoubleVeto['version'])=>doubleVetoReader({version,capture:{}} as DoubleVeto,{symbol:'AAAUSDT'} as never,load as never,new AbortController().signal)(at);
 expect(await run('a5c-double-total3-v2')).toBeUndefined();
 expect(await run('a5c-double-raw4-v3')).toContain('双 ADX 行情缺失');
});

vi.mock('../additionNetAdx',()=>({additionNetAdx:async()=> '12 小时净累积低于 0'}));
it('原双 ADX 放行后仅新版本继续核对净累积',async()=>{
 const at=900000000;
 const load=async(_:unknown,start:number,end:number)=>Array.from({length:(end-start)/300000},(_,i)=>({
  openTime:start+i*300000,high:42+i,low:39+i,volume:1+i,close:40+i
 }));
 const run=(version:DoubleVeto['version'])=>doubleVetoReader({version,capture:{}} as DoubleVeto,{symbol:'AAAUSDT'} as never,load as never,new AbortController().signal)(at);
 expect(await run('a5c-double-raw4-v3')).toBeUndefined();
 expect(await run('a5c-net12-v4')).toContain('净累积低于 0');
});
