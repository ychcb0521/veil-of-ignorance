import { describe, expect, it } from 'vitest';
import { cumulativeStrength, rankStrength, rankChange } from '../cumulativeStrength';

const H = 3_600_000;
it('逐根求和，过期移除，无负值不算比值，缺口重新预热',()=>{
  const a=[2,-3,4,-1,0,1,2,null,-2,-4,0];
  expect(cumulativeStrength(a,H/4,.75,'positiveSum')).toEqual([null,null,6,4,4,1,3,null,null,null,0]);
  expect(cumulativeStrength(a,H/4,.75,'negativeSum')).toEqual([null,null,-3,-4,-1,-1,0,null,null,null,-6]);
  expect(cumulativeStrength(a,H/4,.75,'positiveRatio')).toEqual([null,null,2,1,4,1,null,null,null,null,0]);
  expect(cumulativeStrength([1,-2,4],H,2,'positiveRatio',[0,2*H,3*H])).toEqual([null,null,2]);
});
describe('累积强度 · 按已收盘时间积分', () => {
  it('滚动窗口只读当时及更早的完整数据', () => {
    const a = [20,30,40,50,60,70,999];
    const series = cumulativeStrength(a,H,6,'net');
    expect(series).toEqual([null,null,null,null,null,270,1249]);
    expect(cumulativeStrength(a.slice(0,6),H,6,'net')).toEqual(series.slice(0,6));
    expect(cumulativeStrength(Array(288).fill(3),H/12,24,'net').at(-1)).toBe(72);
  });
  it('积分按小时计，净值、正向与绝对值各自独立，窗口左边界可落在一根内', () => {
    const a = [-6,0,2,-4];
    expect(cumulativeStrength(a,H/2,1,'net')).toEqual([null,-3,1,-1]);
    expect(cumulativeStrength(a,H/2,1,'positive')).toEqual([null,0,1,1]);
    expect(cumulativeStrength(a,H/2,1,'absolute')).toEqual([null,3,1,3]);
    expect(cumulativeStrength(a,H/2,.75,'net')).toEqual([null,-1.5,1,-1.5]);
    expect(cumulativeStrength(a,H/2,.25,'net')).toEqual([-1.5,0,.5,-1]);
  });
  it('缺读数或断档不能凑数，重新积满后恢复', () => {
    expect(cumulativeStrength([1,2,null,3,4,NaN,6,7],H,2,'net')).toEqual([null,3,null,null,7,null,null,13]);
    expect(cumulativeStrength([1,2,3,4,5],H,2,'net',[1,2,4,5,6].map(t=>t*H))).toEqual([null,3,null,7,9]);
    expect(cumulativeStrength([1,2],0,1,'net')).toEqual([null,null]);
    expect(cumulativeStrength([1,2],H,-1,'net')).toEqual([null,null]);
  });
  it('移出超大旧值后，不丢失仍在窗口内的小值', () => {
    expect(cumulativeStrength([1e18,1,2,3],H,2,'net').slice(2)).toEqual([3,5]);
  });
});
describe('市场同期强度排名', () => {
  it('降序竞赛排名，百分位含并列、负值和零，排除缺值', () => {
    const market = rankStrength(new Map([['B',3],['C',0],['A',3],['D',-2],['E',NaN]]));
    expect(market.get('A')).toEqual({rank:1,total:4,percentile:100});
    expect(market.get('B')).toEqual(market.get('A'));
    expect(market.get('C')).toEqual({rank:3,total:4,percentile:50});
    expect(market.get('D')?.percentile).toBe(25);
    expect(market.has('E')).toBe(false);
    expect(rankStrength(new Map()).size).toBe(0);
    expect(rankStrength(new Map([['only',0]])).get('only')?.percentile).toBe(100);
  });
  it('95 分位边界和排名变化不四舍五入，正数表示上升', () => {
    const market=rankStrength(new Map(Array.from({length:20},(_,i)=>[String(i),i] as const)));
    expect(market.get('18')?.percentile).toBe(95);
    expect(rankChange(180,8)).toBe(172);
    expect(rankChange(8,32)).toBe(-24);
    expect(rankChange(8,8)).toBe(0);
  });
});
