import { describe, expect, it } from 'vitest';
import { A45_FULL_VERSION, A45_FULL_MARGIN_VERSION, a45FullCaptureFlow, A45_X3_VERSION, A45_X3_MARGIN_VERSION, a45X3CaptureFlow, A45_MARGIN_VERSION, A45_VERSION, a45CaptureFlow, initialCaptureFlow, validateCaptureFlow } from '../captureFlowSettings';
import { CandidateHistory } from '../captureFlowCheck';
import { captureAdmission } from '../captureAdmission';
import { FLOW_STEP, captureFlowReadings } from '../turingFlow';
import { campaignPeak } from '../instantA45';
import { instantCostModel } from '../instantCosts';
import { freezeInstantMargin, INSTANT_SETTLED_MIRROR_V5, sizeInstantEntry, type InstantPositionSettings } from '../instantPositionSettings';
import { nextSeatCapture } from '../instantSeat';
import type { TradeSignal } from '../../signalLibrary';

const at=Date.UTC(2026,11,15), signal=new AbortController().signal;
const coin=(base:string)=>({symbol:base+'USDT',base,exchange:'binance' as const});
const admission={version:A45_VERSION,signalAt:at,otherCoins:3,supplemental:true} as const;
const position:InstantPositionSettings={version:1,marginPct:5,availableUsdt:800,leverage:20,
  adaptiveMargin:{version:INSTANT_SETTLED_MIRROR_V5,winPct:5.5,lossPct:1}};
function sample(offset=0) {
  return Array.from({length:288},(_,j)=>{
    const i=j+offset,close=100+(i%17)*.21+Math.sin(i*.63),volume=120+i%11;
    const quoteVolume=volume*(close+Math.cos(i)*.13);
    return {openTime:at-(288-j)*FLOW_STEP,open:close,close,high:close+1,low:close-1,volume,
      quoteVolume,takerBuyVolume:null,takerBuyQuoteVolume:quoteVolume*(.4+.2*Math.sin(i*.29))};
  });
}
describe('A45 capture and paper entry',()=>{
  it('uses previous distinct coins, inclusive left edge and no same-time events',async()=>{
    const h=new CandidateHistory(),source=coin('X');
    for(const [key,min] of [['X',3],['B',45],['C',8],['C',7],['D',46],['E',0]] as const)
      h.observe(coin(key),at-min*60000,45,at,24);
    const check=(offset:number)=>captureAdmission({flow:a45CaptureFlow,candidateHistory:h},async()=>sample(offset),signal).check(source,at,signal);
    expect(await check(0)).toContain('短周期');
    expect(await check(6)).toContain('多周期');
    h.observe(coin('F'),at-60000,45,at,24);
    expect(await check(0)).toEqual(admission);
    expect(await check(6)).toEqual(admission);
    expect(await captureAdmission({flow:{...initialCaptureFlow,crowd:true,minutes:45},candidateHistory:h},async()=>[],signal).check(source,at,signal)).toContain('拥挤度');
    expect(await captureAdmission({flow:a45CaptureFlow,candidateHistory:h,allowHit:async()=>false},async()=>[],signal).check(source,at,signal)).toBe('币种黑名单');
    expect(await captureAdmission({flow:a45CaptureFlow,candidateHistory:h},async()=>[],signal).check(source,at,signal)).toEqual({...admission,supplemental:false});
  });
  it('keeps ordinary and trend-only signals distinct',async()=>{
    const offsets=Array.from({length:95},(_,i)=>i);
    for (const weak of [true,false]) {
      const offset=offsets.find(i=>{const r=captureFlowReadings(sample(i),at,'protect',true);return r && !r.short?.weak && !r.reject && r.trend?.weak===weak});
      expect(offset).toBeDefined();
      const result=await captureAdmission({flow:a45CaptureFlow},async()=>sample(offset),signal).check(coin('X'),at,signal);
      if(weak)expect(result).toContain('CTBA');
      else expect(result).toEqual({...admission,otherCoins:0,supplemental:false});
    }
    expect(()=>validateCaptureFlow({...a45CaptureFlow,coins:2})).toThrow();
  });
  it('keeps CTBA-only vetoes eligible for half entry at three distinct prior coins', async () => {
    const offset = Array.from({length:95}, (_,i)=>i).find(i=>{
      const r = captureFlowReadings(sample(i), at, 'protect', true);
      return r?.trend?.weak && !r.short?.weak && !r.reject;
    });
    expect(offset).toBeDefined();
    const history = new CandidateHistory();
    const policy = captureAdmission({flow:a45CaptureFlow, candidateHistory:history}, async()=>sample(offset), signal);
    for (const id of ['B','C','C']) history.observe(coin(id),at-60000,45,at,24);
    expect(await policy.check(coin('X'),at,signal)).toContain('CTBA');
    history.observe(coin('D'),at-45000,45,at,24);
    expect(await policy.check(coin('X'),at,signal)).toEqual(admission);
  });
  it('freezes the tier before halving, including the exact 20% boundary and retries',()=>{
    for(const [peak,high,low] of [[999,5.5,1],[1000,.55,.10],[1100,.55,.10]])for(const supplemental of [false,true]){
      const stamp={...admission,supplemental,peak,equity:800,sizing:A45_MARGIN_VERSION} as const;
      for(const [net,mirror,pct] of [[undefined,undefined,5],[1,{at:at-1,campaignId:'p'},high],[1,undefined,low],[-1,undefined,low]] as const){
        const p=freezeInstantMargin(position,net,mirror,'paper',undefined,stamp);
        expect(p.marginPct).toBe(supplemental?pct/2:pct);
        expect(freezeInstantMargin(p,99)).toBe(p);
        expect(()=>sizeInstantEntry({...p,marginPct:42})).toThrow();
        expect(()=>freezeInstantMargin(position,net,mirror,'live',undefined,stamp)).toThrow();
      }
    }
    expect(freezeInstantMargin(position,1).marginPct).toBe(1);
  });
  it('uses campaign equity at minute closes and rejects incomplete data',()=>{
    const start={...admission,sizing:A45_MARGIN_VERSION,equity:800,peak:850} as const;
    const fills=[{side:'buy' as const,quantity:10,price:100,maker:false,at},{side:'sell' as const,quantity:10,price:102,maker:false,at:at+120000}];
    const bars=[{openTime:at,close:120},{openTime:at+60000,close:102}];
    expect(campaignPeak(start,fills,bars,instantCostModel(),undefined,at+120000)).toBeCloseTo(999.5,8);
    expect(()=>campaignPeak(start,fills,bars.slice(1),undefined,undefined,at+120000)).toThrow();
  });
  it('does not turn a simulated retry into a live signal',()=>{
    const source={id:'x',symbol:'XUSDT',timeMs:at,a45:admission,seatBooks:['paper']} as TradeSignal;
    expect(nextSeatCapture([{...source,seatBooks:undefined,seatFull:['paper','live']}],source)?.seatBooks).toEqual(['paper']);
  });
});

it('freezes x3 separately at 15 / 16.5 / 3 before applying reduction and half entry',async()=>{
  const x3={...position,marginPct:15,adaptiveMargin:{...position.adaptiveMargin!,winPct:16.5,lossPct:3}};
  for (const [peak,win,loss] of [[999,16.5,3],[1000,1.65,.30],[1100,1.65,.30]]) {
    for (const supplemental of [false,true]) {
      const stamp={...admission,version:A45_X3_VERSION,sizing:A45_X3_MARGIN_VERSION,peak,equity:800,supplemental} as const;
      for(const [net,mirror,pct] of [[undefined,undefined,15],[1,{at:at-1,campaignId:'p'},win],[1,undefined,loss],
          [0,undefined,loss],[-1,{at:at-1,campaignId:'p'},loss]] as const){
        const p=freezeInstantMargin(x3,net,mirror,'paper',undefined,stamp);
        expect(p.marginPct).toBe(supplemental?pct/2:pct);
        expect(sizeInstantEntry(p).notional).toBeCloseTo(p.marginPct*800*20/100,8);
        expect(()=>freezeInstantMargin(x3,net,mirror,'live',undefined,stamp)).toThrow();
        expect(()=>freezeInstantMargin(position,net,mirror,'paper',undefined,stamp)).toThrow();
        expect(()=>freezeInstantMargin(x3,net,mirror,'paper',undefined,{...stamp,sizing:A45_MARGIN_VERSION})).toThrow();
      }
    }
  }
  expect(()=>validateCaptureFlow({...a45X3CaptureFlow,sizing:A45_MARGIN_VERSION})).toThrow();
  const h=new CandidateHistory();
  const check=(offset:number)=>captureAdmission({flow:a45X3CaptureFlow,candidateHistory:h},async()=>sample(offset),signal).check(coin('X'),at,signal);
  expect(await check(0)).toContain('短周期');
  expect(await check(6)).toContain('多周期');
  for(const id of ['B','C','D'])h.observe(coin(id),at-60000,45,at,24);
  const stamp={...admission,version:A45_X3_VERSION} as const;
  expect(await check(0)).toEqual(stamp);
  expect(await check(6)).toEqual(stamp);
  const source={id:'x',symbol:'XUSDT',timeMs:at,a45:stamp,seatBooks:['paper']} as TradeSignal;
  expect(nextSeatCapture([{...source,seatBooks:undefined,seatFull:['paper','live']}],source)?.seatBooks).toEqual(['paper']);
});

it('keeps the original V5 percentages at any drawdown and only halves supplemental entries in v3',async()=>{
  const x3={...position,marginPct:15,adaptiveMargin:{...position.adaptiveMargin!,winPct:16.5,lossPct:3}};
  for(const peak of [800,999,1000,1100,8000]) for(const supplemental of [true,false]){
    const stamp={...admission,version:A45_FULL_VERSION,sizing:A45_FULL_MARGIN_VERSION,peak,equity:800,supplemental} as const;
    for(const [net,mirror,pct] of [[undefined,undefined,15],[1,{at:at-1,campaignId:'p'},16.5],[1,undefined,3],
        [0,undefined,3],[-1,{at:at-1,campaignId:'p'},3]] as const){
      const p=freezeInstantMargin(x3,net,mirror,'paper',undefined,stamp);
      expect(p.marginPct).toBe(supplemental ? pct/2 : pct);
      expect(sizeInstantEntry(p).notional).toBeCloseTo(p.marginPct*800*20/100,8);
      expect(()=>freezeInstantMargin(x3,net,mirror,'live',undefined,stamp)).toThrow();
      expect(()=>freezeInstantMargin(x3,net,mirror,'paper',undefined,{...stamp,sizing:A45_X3_MARGIN_VERSION})).toThrow();
      expect(()=>sizeInstantEntry({...p,marginPct:p.marginPct/10})).toThrow();
    }
  }
  expect(()=>validateCaptureFlow({...a45FullCaptureFlow,sizing:A45_X3_MARGIN_VERSION})).toThrow();
  expect(()=>validateCaptureFlow({...a45X3CaptureFlow,sizing:A45_FULL_MARGIN_VERSION})).toThrow();
  const h=new CandidateHistory();
  const check=(offset:number)=>captureAdmission({flow:a45FullCaptureFlow,candidateHistory:h},async()=>sample(offset),signal).check(coin('X'),at,signal);
  const trend=Array.from({length:95},(_,i)=>i).find(i=>{
    const r=captureFlowReadings(sample(i),at,'protect',true);
    return r?.trend?.weak && !r.short?.weak && !r.reject;
  })!;
  expect(await check(0)).toContain('短周期');
  expect(await check(6)).toContain('多周期');
  expect(await check(trend)).toContain('CTBA');
  for(const id of ['B','C','D']) h.observe(coin(id),at-60000,45,at,24);
  const stamp={...admission,version:A45_FULL_VERSION} as const;
  for(const offset of [0,6,trend])expect(await check(offset)).toEqual(stamp);
  const source={id:'x',symbol:'XUSDT',timeMs:at,a45:stamp,seatBooks:['paper']} as TradeSignal;
  expect(nextSeatCapture([{...source,seatBooks:undefined,seatFull:['paper','live']}],source)?.seatBooks).toEqual(['paper']);
});
