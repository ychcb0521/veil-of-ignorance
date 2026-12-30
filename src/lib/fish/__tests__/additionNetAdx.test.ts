import {expect,it} from 'vitest';
import {additionNetAdx,netAdxReason} from '../additionNetAdx';
import {strengthChartPlan,loadStrengthChart} from '../strengthChartLoader';
import {readStrength,strengthDefinition} from '../strengthDefinition';
const step=900000,cut=step*10000,signal=new AbortController().signal;
const row={symbol:'AAAUSDT',id:'x',timeLabel:'',fallbackZone:'',timeMs:cut};
it('严格小于零才否决，缺读数另行拒绝',()=>{
 expect(netAdxReason(-1e-10)).toContain('低于 0');
 expect(netAdxReason(0)).toBeUndefined();
 expect(netAdxReason(1)).toBeUndefined();
 expect(netAdxReason(null)).toContain('缺');
});
it.each([-1,1])('同图表12小时净累积一致，丢弃未收盘K，断档拒绝 %s',async dir=>{
 const bars=Array.from({length:3001},(_,i)=>{
   const close=5000+i*dir;
   return {openTime:cut+(i-3000)*step,open:close,close,low:close-1,high:close+1,volume:100+i,quoteVolume:100*close,takerBuyVolume:null};
 });
 const plan=strengthChartPlan({time:{strength:{...readStrength(strengthDefinition)!,sourceTime:{interval:'15m'},hours:'12',compareHours:'6'}},lines:{percentile:false,value:true}});
 expect(plan.step).toBe(step);
 const chart=await loadStrengthChart(async()=>bars.slice(0,-1),row,cut-100*step,step,plan,true,signal);
 const value=chart.data.points[cut].value!;
 expect(value*dir).toBeGreaterThan(0);
 const reason=await additionNetAdx(row,cut+step-1,async(_,from,end)=>{
   expect(end).toBe(cut);return bars.filter(b=>b.openTime>=from);
 },signal);
 expect(reason).toBe(netAdxReason(value));
 expect(await additionNetAdx(row,cut,async()=>bars.slice(0,-2),signal)).toContain('缺');
});
