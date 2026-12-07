import { expect, it } from 'vitest';
import { candleFitBounds } from '../candleAxisFit';

const candles = [{ low: 0.000463, high: 0.000521 }, { low: 0.00051, high: 0.000561 }];

it('keeps the price axis on the candles when a defense line or upper band is far away', () => {
  // AKEUSDT 2026-12-07：防守线约 0.000087、上轨约 0.00087，曾把坐标撑到 0.0001–0.0009。
  expect(candleFitBounds(candles, [{ values: [0.000087, 0.00087, 0.00049] }])).toEqual({ min: 0.000463, max: 0.000561 });
});

it('still includes nearby indicator lines and explicit order bounds', () => {
  expect(candleFitBounds(candles, [{ values: [0.00044, 0.0006] }])).toEqual({ min: 0.00044, max: 0.0006 });
  expect(candleFitBounds(candles, [{ values: [], specifyMin: 0.0003, specifyMax: 0.0007 }])).toEqual({ min: 0.0003, max: 0.0007 });
});

it('falls back to the native range without visible candles', () => {
  expect(candleFitBounds([], [{ values: [1, 2] }])).toBeUndefined();
});
