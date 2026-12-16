import { expect, it, vi } from 'vitest';
import { ADX_DEF, CBI2_DEF } from '@/lib/deepDig/features';
import { FishScanner } from '@/lib/fishScanner';
import type { TradeSignal } from '@/lib/signalLibrary';
import { compileFishProgram, evaluateFishProgram } from '../algorithm';
import type { FishDataAdapter } from '../adapters';
import { trendDDefinition, trendDThresholds } from '../trendD';
import { unionFishResults } from '../intersection';
import { nextSeatCapture } from '../instantSeat';
import { withMetricSnapshotTime } from '../qualityAdditionMetric';
import { makeQualityBuyFilter } from '../qualityFilters';
import { INDICATOR_ENTRY_VETO_VERSION } from '../qualityAdditionVeto';
import type { CaptureExclusions } from '../captureExclusions';
import { registerInstantHoldingCheck, trendDSymbolHeld } from '../instantAdmission';
import * as store from '../instantCampaignStore';

const cut = Date.UTC(2026,9,19,3), step = 300000;
const algorithm = {statistic:'SIGNAL', direction:'>' as const, threshold:0.5, constraints:[]};
const feature = trendDDefinition({...ADX_DEF, chartCore:'SCORE'}, ['81','63','0.78'], true);
const series = (n:number,end:number) => Array.from({length:n},(_,i) => {
  const openTime = end - (n-i)*step, j = (openTime-cut)/step;
  const close = 100*Math.exp(j*.003 + .004*Math.sin(j*.18));
  return {openTime,open:close*.999,high:close*1.001,low:close*.998,close,volume:10,quoteVolume:10*close,
    takerBuyQuoteVolume:5*close,takerBuyVolume:null};
});
it('checks the current closed bar against a strict threshold and both unchanged floors', () => {
  const program = compileFishProgram(feature,algorithm);
  const prices = series(program.N,cut);
  const read = (limits:string[],each=true) => {
    const plan = compileFishProgram(trendDDefinition(feature,limits,each),algorithm);
    return evaluateFishProgram(prices,plan).value.at(-1);
  };
  expect(trendDThresholds(feature)).toEqual(['81','63','0.78']);
  expect(read(['81','63','0.78'])).toBe(1);
  expect(read(['81','63','0.78'],false)).toBe(0);
  const score = evaluateFishProgram(prices,compileFishProgram(feature,{...algorithm,statistic:'SCORE'})).value.at(-1)!;
  expect(read([String(score),'63','0.78'])).toBe(0);
  const y = evaluateFishProgram(prices,compileFishProgram(feature,{...algorithm,statistic:'Y'})).value.at(-1)!;
  expect(read(['81',String(y),'0.78'])).toBe(1);
  expect(read(['81',String(y+1),'0.78'])).toBe(0);
  expect(read(['81','63','99'])).toBe(0);
  expect(() => compileFishProgram({...feature,formula:feature.formula.replace(' > 81',' >= 81')},algorithm)).toThrow();
});
it('rechecks a real veto on each close, suppresses held symbols and retries only on a later bar', async () => {
  const m = {symbol:'AAAUSDT',base:'AAA',instrument:'AAAUSDT',multiplier:1};
  const adapter:FishDataAdapter = {exchange:'binance', list:async()=>[m], btc:()=>({...m,symbol:'BTCUSDT'}),
    taker:async(_m,b)=>b, candles:async(_m,end,_s,q)=>series(q.count,end)};
  const scanner = new FishScanner(vi.fn(async()=>new Response(JSON.stringify({serverTime:cut+8*step}))) as typeof fetch,
    undefined, undefined, {binance:adapter});
  const price = {...CBI2_DEF,id:'price',short:'C',formula:'P = C\nM = avg(C,0.25)\nC',scale:1,unit:'USDT'};
  const {snapshot,label,metric} = withMetricSnapshotTime(makeQualityBuyFilter('price:P','<',100,true,[price]),{interval:'5m'});
  const exclusions:CaptureExclusions = [{kind:'indicator',enabled:true,indicator:{
    version:INDICATOR_ENTRY_VETO_VERSION,snapshot,label,metric,direction:'<',threshold:100,
  }}];
  const hits:TradeSignal[] = [];
  const heldSymbol = vi.fn(async (_symbol:string,ms:number) => ms === cut+2*step);
  const scan = (k:number) => scanner.scan({feature,algorithm,anchorMs:cut+k*step+72000,signal:new AbortController().signal,
    heldSymbol,exclusions,onProgress:()=>{},onSignal:s=>hits.push(s)});
  expect((await scan(0)).blocked).toBe(1);
  expect((await scan(1)).counts.hit).toBe(1);
  expect((await scan(2)).blocked).toBe(1);
  expect((await scan(3)).counts.hit).toBe(1);
  expect(heldSymbol.mock.calls).toEqual([0,1,2,3].map(k=>[m.symbol,cut+k*step]));
  expect(hits.map(s=>s.timeMs)).toEqual([cut+step,cut+3*step]);
  const legacy = {...hits[0],fish:{...hits[0].fish!,featureId:'legacy'}};
  const plan = compileFishProgram(feature,algorithm);
  const combined = unionFishResults([{outcome:'hit',signal:legacy},{outcome:'hit',signal:hits[1]}],[plan,plan]);
  expect(combined.signal?.timeMs).toBe(cut+3*step);
  const prior:TradeSignal[] = [{...hits[0],seatFull:['paper']}];
  expect(nextSeatCapture(prior,hits[0])).toBeUndefined();
  expect(nextSeatCapture(prior,hits[1])).toEqual(hits[1]);
});
it('skips an open paper position, a pending buy or a confirmed live holding, without mutating seats',async()=>{
  const open = vi.spyOn(store,'readOpenInstantPositions').mockResolvedValue([{source:{symbol:'aaA/usdt'}}] as never);
  const pending = vi.spyOn(store,'readPendingInstantCampaignJobs').mockResolvedValue([{input:{source:{symbol:'BBB/USDT'}}}] as never);
  const stop = registerInstantHoldingCheck('U',s=>s==='CCCUSDT',true);
  try {
    for (const s of ['AAAUSDT','BBBUSDT','ccc/usdt']) expect(await trendDSymbolHeld('U',s)).toBe(true);
    expect(await trendDSymbolHeld('U','DDDUSDT')).toBe(false);
  } finally { stop(); open.mockRestore(); pending.mockRestore(); }
});

it('并行核验只合用尚未完成的持仓读取，下一次读取重新查持仓',async()=>{
  const open=vi.spyOn(store,'readOpenInstantPositions').mockResolvedValueOnce([{source:{symbol:'AAAUSDT'}}] as never).mockResolvedValue([]);
  const pending=vi.spyOn(store,'readPendingInstantCampaignJobs').mockResolvedValue([]);
  try {
    const scan={};
    expect(await Promise.all(['AAAUSDT','BBBUSDT'].map(s=>trendDSymbolHeld('U',s,scan)))).toEqual([true,false]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledTimes(1);
    expect(await trendDSymbolHeld('U','AAAUSDT',scan)).toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
  } finally {open.mockRestore();pending.mockRestore();}
});
