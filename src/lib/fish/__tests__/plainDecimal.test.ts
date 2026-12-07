import { expect, it } from 'vitest';
import { plainDecimal } from '../plainDecimal';

it('keeps plain decimals as they are', () => {
  expect(plainDecimal('0.0004870')).toBe('0.0004870');
  expect(plainDecimal('24.606')).toBe('24.606');
  expect(plainDecimal('0')).toBe('0');
});

it('expands scientific notation without floating-point drift', () => {
  expect(plainDecimal('4.87E-4')).toBe('0.000487');
  expect(plainDecimal('5.293e-4')).toBe('0.0005293');
  expect(plainDecimal('1E-8')).toBe('0.00000001');
  expect(plainDecimal('1.2345E+3')).toBe('1234.5');
  expect(plainDecimal('1.5E2')).toBe('150');
  expect(plainDecimal('0.5E-3')).toBe('0.0005');
  expect(plainDecimal('0E-8')).toBe('0');
  expect(plainDecimal('00.0487E-2')).toBe('0.000487');
  expect(plainDecimal(0.000000487)).toBe('0.000000487');
});

it('rejects values that are not non-negative numbers', () => {
  for (const value of ['', '-0.1', 'NaN', 'abc', '1e', undefined, null, {}]) expect(plainDecimal(value)).toBeUndefined();
});
