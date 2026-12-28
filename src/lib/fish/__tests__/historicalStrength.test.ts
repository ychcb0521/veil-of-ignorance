import {it,expect} from 'vitest';
import {FishError} from '../shared';
import type {FishDataAdapter} from '../adapters';
import {historicalChartAdapter,historicalStrength} from '../historicalStrength';

it('历史样本只跳过明确下架的标的，不能吞掉限频',async()=>{
  const read=(status:number)=>{
    const adapter=historicalChartAdapter({candles:async()=>{throw new FishError('Invalid symbol','failed',{status});}} as unknown as FishDataAdapter);
    return adapter.candles({symbol:'ABCUSDT',instrument:'ABCUSDT',base:'ABC',multiplier:1},1,new AbortController().signal);
  };
  await expect(read(400)).rejects.toMatchObject({kind:'history'});
  await expect(read(429)).rejects.toMatchObject({kind:'failed'});
});

it('历史样本仅用于归档覆盖期，保留当时仍在的已退市合约',async()=>{
  const list=async(at:number)=>(await historicalStrength(at,at,new AbortController().signal))[0].markets.map(m=>m.symbol);
  const june=await list(1751217720000);
  expect(new Set(june).size).toBe(435);
  expect(june).toContain('HFTUSDT');
  expect(await list(1786093200000)).toContain('HFTUSDT');
  expect(await list(1786093200001)).not.toContain('HFTUSDT');
  expect(await list(1797932700001)).toEqual([]);
  expect(await list(1735660800000)).toEqual([]);
});
