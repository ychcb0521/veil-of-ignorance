import {it,expect} from 'vitest';
import {points,mean} from './positionRadar';

it('anchors every numeric threshold at 80, including reverse gates',()=>{
  for(const b of [-30,0,3,95]){
    expect(points(b,b)).toBe(80);
    expect(points(b,b,false)).toBe(80);
    expect(points(b+1,b)).toBeGreaterThan(80);
    expect(points(b+1,b,false)).toBeLessThan(80);
  }
  expect(points(100,95,true,true)).toBe(100);
  expect(points(10,3,false)).toBe(0);
});
it('gives the three axes equal weight and never substitutes a missing reading',()=>{
  expect(mean([mean([60,80]),mean([100]),mean([70])])).toBe(80);
  expect(mean([80,undefined])).toBeUndefined();
  expect(mean([])).toBeUndefined();
});
