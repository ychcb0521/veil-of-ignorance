import {expect,it,vi,beforeEach,afterEach} from 'vitest';
import {act,renderHook} from '@testing-library/react';
import {FishScanner} from '@/lib/fishScanner';
import {useFishAutoScan} from '@/hooks/useFishAutoScan';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {writePersistedStateRaw} from '@/lib/persistedStateStorage';
import {FISH_ACCOUNT_LEVEL_KEY} from '@/lib/fish/accountSettings';
import {trendDDefinition} from '@/lib/fish/trendD';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {ADX_DEF} from '@/lib/deepDig/features';
import {freezeCaptureDefinition} from '@/lib/fish/captureDefinition';

vi.mock('@/hooks/useFishFeatures',()=>({useFishFeatures:()=>[CBI2_DEF]}));
const def=trendDDefinition({...ADX_DEF,chartCore:'SCORE'},['81','63','0.78'],true);
const cfg={version:1,auto:{mode:'auto',hours:1,intervalMinutes:1.9},
  cards:[{id:'first',enabled:true,featureId:def.id,frozen:freezeCaptureDefinition(def),pref:{direction:'>',threshold:'0.5',statistic:'SIGNAL',constraints:[]}}],
  combination:'and',selection:{exchanges:['binance' as const],includeDuplicates:false},lookbackHours:2/60,lookbackFollowsInterval:false,
  downwardWick:{enabled:false,hours:48,atrMultiple:3}};
const feature=cfg.cards[0].frozen.definition, algorithm={statistic:'SIGNAL',direction:'>' as const,threshold:0.5,constraints:[]};
const cut = Date.UTC(2026,9,19,3), step=300000, m={symbol:'AAAUSDT',base:'AAA',instrument:'AAAUSDT',multiplier:1};
const series = (n:number,end:number) => Array.from({length:n},(_,i) => {
  const openTime = end - (n-i)*step, j = (openTime-cut)/step;
  const close = 100*Math.exp(j*.003 + .004*Math.sin(j*.18));
  return {openTime,open:close*.999,high:close*1.001,low:close*.998,close,volume:10,quoteVolume:10*close,
    takerBuyQuoteVolume:5*close,takerBuyVolume:null};
});
const scanner=(gap=false,clock=cut+8*step) =>new FishScanner(vi.fn(async()=>new Response(JSON.stringify({serverTime:clock}))) as typeof fetch,undefined,undefined,
 {binance:{exchange:'binance', list:async()=>[m],btc:()=>({...m,symbol:'BTCUSDT'}),taker:async(_m,b)=>b,
 candles:async(_m,end,_s,q)=>gap?series(q.count,end).slice(0,-1):series(q.count,end)}});
const base=()=>({feature,algorithm,lookbackHours:cfg.lookbackHours,signal:new AbortController().signal,onProgress:()=>{},onSignal:vi.fn(),saveSummary:false});
beforeEach(()=>{localStorage.clear();sessionStorage.clear()});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()});
it('retry an incomplete candle inside the same 2 minute window',async()=>{
 vi.spyOn(navigator,'onLine','get').mockReturnValue(true);vi.useFakeTimers();vi.setSystemTime(cut+1000);
 writePersistedStateRaw(getUserPrefix()+FISH_ACCOUNT_LEVEL_KEY,JSON.stringify(cfg));
 // Real auto plan and selected D card. Disable downstream filters to isolate the missing-candle and scheduler path.
 const calls:any[]=[];
 const start=vi.fn(async (s:any)=>{
 const result=await scanner(!calls.length,Date.now()).scan({...s,...base(),downwardWick:undefined,flow:undefined,turnoverFloors:[],anchorMs:Date.now()});
 calls.push({s,result}); return result;
 });
 const h=renderHook(()=>useFishAutoScan({account:'test',selection:cfg.selection,start,busy:()=>false}));
 await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
 const first=calls[0],r=first?.result;
 expect(first?.s.feature.id).toBe(feature.id);expect(first?.s.lookbackHours).toBeCloseTo(2/60);
 expect(h.result.current.hours).toBeCloseTo(1.9/60);
 expect(r.counts.gap).toBe(1);expect(r.status).toBe('complete');
 await act(async()=>{await vi.advanceTimersByTimeAsync(113000)});
 expect(start).toHaveBeenCalledTimes(2);expect(calls[1].result.counts.hit).toBe(1);
 const control=await scanner(false,Date.now()).scan({...base(),anchorMs:Date.now()});
 expect(control.counts.hit).toBe(1);expect(h.result.current.nextAt).toBe(cut+301000);
 h.unmount();
});
