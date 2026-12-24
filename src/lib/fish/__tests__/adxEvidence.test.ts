import {expect,it} from 'vitest';
import {adxEvidence,PRICE_INTRABAR} from '../adxEvidence';
import {evaluateFishProgram} from '../algorithm';
import {compileEvidencePreference} from '../scanPlan';
import {appendSignalIntrabar,validateSignalIntrabar} from '../signalIntrabar';
import {signedAdxAtr} from '../../signedAdxAtr';
import type {TradeSignal} from '../../signalLibrary';

const plans=adxEvidence.map(d=>compileEvidencePreference(d,{statistic:'结果',direction:'>',threshold:'[300,]',constraints:[]}));
const bars=(step:number)=>Array.from({length:3200},(_,i)=>{
 const close=100+Math.sin(i/11)+Math.sin(i/25);
 return {openTime:i*step,open:close,high:close+1,low:close-1,close,volume:10,takerBuyVolume:null};
});
it.each([[0,28,60],[1,14,1440]])('价格加项 %i 只累加上涨部分', (index,n,count)=>{
 const plan=plans[index], rows=bars(plan.step);
 const total=rows.slice(-count).reduce((s,b,i)=>s+Math.max(1000*(b.close/rows[rows.length-count+i-n].close-1),0),0);
 expect(evaluateFishProgram(rows,plan).average.at(-1)).toBeCloseTo(total,7);
});
it('方向差值按最近段权重最高，保留负号',()=>{
 const plan=plans[2],rows=bars(plan.step);
 const x=signedAdxAtr(rows.map(b=>b.high),rows.map(b=>b.low),rows.map(b=>b.close),14);
 const series=evaluateFishProgram(rows,plan).average;
 for(let n=3000;n<=3200;n+=10){
   const gap=x.slice(n-288,n).reduce((s,v,i)=>s+v*((1+Math.floor(i/72))/2.5-1)/288,0);
   expect(series[n-1]).toBeCloseTo(gap,8);
 }
});
it('三分钟价格加项只读到信号分钟',async()=>{
 const plan=plans[0],history=bars(180000),start=history.length*180000;
 validateSignalIntrabar(plan,PRICE_INTRABAR);
 expect(()=>validateSignalIntrabar(plans[1],PRICE_INTRABAR)).toThrow();
 const next=await appendSignalIntrabar(history,{timeMs:start+60000} as TradeSignal,plan,async(_,a,b)=>{
   expect([a,b]).toEqual([start,start+60000]);
   return [{...history[0],openTime:a}];
 },new AbortController().signal);
 expect(next.at(-1)?.close).toBe(history[0].close);
});
