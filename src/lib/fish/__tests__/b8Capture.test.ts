import { describe, expect, it } from 'vitest';
import { ADX_DEF } from '@/lib/deepDig/features';
import { classifyFishProgram, compileFishProgram } from '../algorithm';
import { B8_FORMULA, B8_ID, b8PoolMember, b8Rejection } from '../b8Capture';
import { captureCardDefinition, freezeCaptureDefinition } from '../captureDefinition';
import { captureTemplateVersion } from '../captureTemplates';
import { isTrendDBarSignal } from '../trendD';
import { currentCaptureKey, FISH_ACCOUNT_B8_KEY, FISH_ACCOUNT_LEVEL_KEY, FISH_ACCOUNT_SETTINGS_KEY } from '../accountSettings';
import { writePersistedStateRaw } from '@/lib/persistedStateStorage';

const definition = {...ADX_DEF, id:B8_ID, interval:'5m' as const, builtin:false, formula:B8_FORMULA};
const algorithm = {direction:'>' as const, statistic:'SIGNAL', threshold:.5, constraints:[]};

describe('B8 三路互补 v1', () => {
  it('freezes its own formula, rejects edits and recognizes the new template without migrating D', () => {
    const frozen = freezeCaptureDefinition(definition);
    const card = {featureId:B8_ID, frozen:JSON.parse(JSON.stringify(frozen))};
    expect(captureCardDefinition(card)).toEqual(definition);
    expect(captureTemplateVersion({cards:[card]} as Parameters<typeof captureTemplateVersion>[0])).toBe(8);
    card.frozen.definition.formula += ' ';
    expect(() => captureCardDefinition(card)).toThrow();
    expect(() => compileFishProgram({...definition,interval:'1m'},algorithm)).toThrow();
    expect(() => compileFishProgram({...definition,formula:B8_FORMULA.replace('> 0.70','> 0.60')},algorithm)).toThrow();
  });
  it('counts overlapping candidates before the independent veto and keeps the supplemental route', () => {
    expect([1,2,3,4,5,6,7,8].filter(b8PoolMember)).toEqual([5,6,7]);
    expect(b8Rejection(5,false)).toBeTruthy();
    expect(b8Rejection(5,true)).toBeUndefined();
    expect(b8Rejection(7,false)).toBeUndefined();
    expect(b8Rejection(4,false)).toBeUndefined();
    for (const value of [0,6,8,9,NaN]) expect(b8Rejection(value,true)).toBeTruthy();
  });
  it('keeps pin difference exceptions scoped to the trend algorithm', () => {
    for (const [route, min] of [[2,8],[3,14]]) {
      expect(b8Rejection(route,true)).toBeTruthy();
      expect(b8Rejection(route,true,min-1)).toBeTruthy();
      expect(b8Rejection(route,true,min)).toBeUndefined();
    }
    expect(b8Rejection(1,true)).toBeUndefined();
    expect(b8Rejection(5,true,0)).toBeUndefined();
  });
  it('checks the latest closed candle even on consecutive hits', () => {
    const plan=compileFishProgram(definition,algorithm);
    expect(plan.unavailable).toBeUndefined();
    expect(plan.usesTaker).toBe(true);
    const end=1797173700000;
    const bars=Array.from({length:plan.N},(_,i)=>({
      openTime:end-(plan.N-i)*plan.step,open:1,high:1,low:1,close:1,volume:10,quoteVolume:10,
      takerBuyQuoteVolume:6,takerBuyVolume:null,
    }));
    const values=new Float64Array(plan.N).fill(1);
    const r=classifyFishProgram('TESTUSDT',bars,{main:values,condition:values,average:values,value:values,constraints:[]},end,plan);
    expect(r.signal?.timeMs).toBe(end);
    expect(isTrendDBarSignal(r.signal!)).toBe(true);
  });
  it('keeps old pages on their own active settings', () => {
    const prefix='b8-test:';
    writePersistedStateRaw(prefix+FISH_ACCOUNT_LEVEL_KEY,'{}');
    expect(currentCaptureKey(prefix,FISH_ACCOUNT_SETTINGS_KEY)).toBe(FISH_ACCOUNT_LEVEL_KEY);
    writePersistedStateRaw(prefix+FISH_ACCOUNT_B8_KEY,'{}');
    expect(currentCaptureKey(prefix,FISH_ACCOUNT_SETTINGS_KEY)).toBe(FISH_ACCOUNT_B8_KEY);
    expect(localStorage.getItem(prefix+FISH_ACCOUNT_LEVEL_KEY)).toBe('{}');
  });
});
