import {it,expect} from 'vitest';
import {cumulativeDoubleVetoes} from '../qualityAdditionCalculator';
it('同刻去重，跨成交轮次累计，仅本笔双否决计入',()=>{
 const kind='a5c-double-total3-v2';
 const log=[{at:1,kind,round:1},{at:1,kind,round:1},{at:2,kind:'indicator-pending',round:1},
   {at:3,kind,round:2},{at:4,kind:'a5c-double-v1',round:2},{at:5,kind,round:3}];
 expect([...cumulativeDoubleVetoes(log.slice(0,5))]).toEqual([1,3]);
 expect([...cumulativeDoubleVetoes(JSON.parse(JSON.stringify(log)))]).toEqual([1,3,5]);
 expect(cumulativeDoubleVetoes().size).toBe(0);
});
