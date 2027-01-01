import {it,expect} from 'vitest';
import {recentPaperClose, settledLoss} from './paperLossCooldown';

it('uses the original scan and full close, without extending the window',()=>{
  const source={symbol:'ABCUSDT'}, day=86400000, close=2*day;
  expect(recentPaperClose(source,source,undefined,close)).toBe(false);
  expect(recentPaperClose(source,source,close,close-1)).toBe(false);
  expect(recentPaperClose(source,source,close,close)).toBe(true);
  expect(recentPaperClose(source,{symbol:'XABCUSDT'},close,close+1)).toBe(false);
  expect(recentPaperClose(source,source,close,close+day-1)).toBe(true);
  expect(recentPaperClose(source,source,close,close+day)).toBe(true);
  expect(recentPaperClose(source,source,close,close+36*3600000-1)).toBe(true);
  expect(recentPaperClose(source,source,close,close+36*3600000)).toBe(false);
  expect(recentPaperClose(source,source,close,close+day,24)).toBe(false);
});
it('requires settled negative net',()=>{
  expect(settledLoss(true,-0.01)).toBe(true);
  expect(settledLoss(true,0)).toBe(false);
  expect(settledLoss(true,1)).toBe(false);
  expect(()=>settledLoss(false,null)).toThrow();
});
