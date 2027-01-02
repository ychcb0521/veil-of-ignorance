import {it,expect} from 'vitest';
import {maturitySeries, maturityPlot} from '../trendMaturity';
import {cusumSeries} from '../trendCusum';
const step=300000;
function run(scores:number[],min=2){
  return maturitySeries(cusumSeries(scores,0),scores.map((_,i)=>step*i),min);
}
it('uses only completed confirmed rounds, counts ties halfway and includes early bars in age',()=>{
  // History peaks 5 and 10, ages 1 and 3. Current peak 5, age 2.
  const x=[0,60,-60,60,60,0,-120,12,48];
  const rows=run(x);
  expect(rows[5].value).toBeUndefined();
  expect(rows[7].value).toBeUndefined();
  expect(rows[8]).toMatchObject({count:2,age:2,height:5,peakRank:25,ageRank:50,value:37.5});
  expect(run([...x,-60,90]).slice(0,x.length)).toEqual(rows);
});
it('discards truncated history, noise and broken rounds',()=>{
  const rows=run([80,-90,12,-12,72,NaN,72,-90,72,-90,80],1);
  expect(rows.at(-1)).toMatchObject({count:1,value:75});
  expect(rows[5]).toEqual({});
});
it('requires 30 completed rounds and expires old observations',()=>{
  const input=[0,...Array.from({length:30},()=>[60,-60]).flat(),90];
  const ts=input.map((_,i)=>step*i);
  const r=maturitySeries(cusumSeries(input,0),ts);
  expect(r.at(-1)).toMatchObject({value:75,count:30});
  expect(r.at(-3)?.value).toBeUndefined();
  const later=ts.at(-1)!+181*86400000;
  expect(maturitySeries(cusumSeries([...input,0,60],0),[...ts,later,later+step]).at(-1)?.count).toBe(0);
});
it('returns no chart score for mismatched history',()=>{
  const b={timestamp:0,researchSymbol:'X',open:1,high:1,low:1,close:1,volume:1};
  expect(maturityPlot([b],{symbol:'Y',step,bars:[b]},5)).toEqual([{}]);
});
