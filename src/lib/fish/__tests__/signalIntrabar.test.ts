import { expect,it } from 'vitest';
import { TWO_ADX_RETURN_DEF as def } from '@/lib/deepDig/features';
import { fishCardPlans } from '../scanPlan';
import { captureProfileKey } from '../accountSettings';
import { captureTemplateVersion } from '../captureTemplates';
const main={id:'a',role:'r',featureId:def.id,enabled:true,pref:{direction:'>' as const,threshold:'10',constraints:[]}};
const evidence={...main,id:'b',pref:{...main.pref,time:{interval:'15m' as const,window:'12'},statistic:'avg_TWO_ADX_RETURN_2'}};
function profile(intrabar?:'adx-signal-v1'){
  return {version:1 as const,lookbackHours:1,downwardWick:{enabled:false,hours:48,atrMultiple:3},
    selection:{exchanges:['binance' as const],includeDuplicates:false},combination:'and' as const,cards:[main],roles:[{id:'r',name:'r',combination:'and' as const,evidence:{mode:'and' as const,cards:[{...evidence,intrabar}]}}]};
}
it('隔离已收盘证据与信号时刻证据，不改旧版算法',()=>{
 const old=profile(),next=profile('adx-signal-v1');
 const read=(s:typeof old)=>fishCardPlans(s.cards,[def],undefined,s.roles);
 const a=read(old),b=read(next);
 expect([a.error,b.error]).toEqual(['','']);
 expect(a.plans[0].settings.trendEvidence?.version).toBe('trend-evidence-v1');
 expect(b.plans[0].settings.trendEvidence?.version).toBe('trend-evidence-v2');
 expect(b.plans[0].algorithmKey).not.toBe(a.plans[0].algorithmKey);
 expect(captureProfileKey('',next)).toBe('fish-account-settings.v21');
 expect(captureTemplateVersion(next as never)).toBe(27);
 next.roles[0].evidence.cards[0].pref.time.interval='5m' as never;
 expect(read(next).error).toBeTruthy();
});

import {appendSignalIntrabar} from '../signalIntrabar';
import type {FishProgram} from '../algorithm';
import type {TradeSignal} from '@/lib/signalLibrary';
const bar=(openTime:number,i=0)=>({openTime,open:101+i,close:102+i,low:99-i,high:103+i,volume:i+1,takerBuyVolume:null});
const p={step:900000,def:{interval:'15m'}} as FishProgram;
const signal=new AbortController().signal;
it.each([5,10])('只拼接信号前已结束的 %i 分钟，原历史不变',async minutes=>{
 const a=[bar(0)],end=900000+minutes*60000;
 const out=await appendSignalIntrabar(a,{timeMs:end} as TradeSignal,p,async(_,from,cut,plan)=>{
   expect([from,cut,plan.step,plan.def.interval]).toEqual([900000,end,60000,'1m']);
   return Array.from({length:minutes},(_,i)=>bar(from+i*60000,i));
 },signal);
 expect(out.at(-1)).toEqual({openTime:900000,open:101,high:102+minutes,low:100-minutes,close:101+minutes,volume:minutes*(minutes+1)/2,takerBuyVolume:null});
 expect(a).toEqual([bar(0)]);
});
it('整刻不重复拼接，缺分钟、未来分钟、坏成交量必须失败',async()=>{
 const a=[bar(0)];
 expect(await appendSignalIntrabar(a,{timeMs:900000} as TradeSignal,p,async()=>{throw Error('多余请求')},signal)).toBe(a);
 for(const rows of [[],[bar(960000)],[{...bar(900000),volume:NaN}]])
  await expect(appendSignalIntrabar(a,{timeMs:960000} as TradeSignal,p,async()=>rows,signal)).rejects.toThrow();
});
