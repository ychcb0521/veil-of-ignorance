import { expect, it } from 'vitest';
import { freshDeviceCatch } from '../deviceCaptureRelay';

const now = 1_800_000_000_000;
const source = {id:'fresh',symbol:'XMRUSDT',timeMs:now-300_000,timeLabel:'',fallbackZone:'',
  instantCapture:{at:now-120_000,page:'capture-computer'}};
const event = {source,at:source.instantCapture.at};
const key = 'idb:device-catch-v1:XMRUSDT%40'+source.timeMs;

it('admits the original capture through 120 seconds and discards expired, future and disabled-period signals',() => {
  expect(freshDeviceCatch(key,event,0,now)).toBe(true);
  expect(freshDeviceCatch(key,event,0,now+1)).toBe(false);
  expect(freshDeviceCatch(key,event,0,event.at-1)).toBe(false);
  expect(freshDeviceCatch(key,event,event.at+1,now)).toBe(false);
  expect(freshDeviceCatch(key,event,-1,now)).toBe(false);
});

it('requires the original real-time catch and exact signal identity',() => {
  expect(freshDeviceCatch(key,{...event,at:now},0,now)).toBe(false);
  expect(freshDeviceCatch(key+'2',event,0,now)).toBe(false);
  expect(freshDeviceCatch(key,{source:{...source,instantCapture:undefined},at:now},0,now)).toBe(false);
});
