import { expect, it, vi } from 'vitest';
import { CBI2_DEF } from '@/lib/deepDig/features';
import { captureFlowReadings, FLOW_STEP, flowPlan, flowTurnedWeak } from '../turingFlow';
import { a45CaptureFlow, activeCaptureFlow, initialCaptureFlow, captureFlowFields, type CaptureFlowSettings } from '../captureFlowSettings';
import { CandidateHistory } from '../captureFlowCheck';
import { captureAdmission } from '../captureAdmission';
import { captureTemplateVersion, validateFishCaptureTemplate, freezeFishCaptureTemplate } from '../captureTemplates';
import { readFishDownwardWick } from '../downwardWick';
import { readCaptureTurnoverSettings } from '../turnoverSettings';
import { FishError } from '../shared';
import { FishScanner, combineFishRound, type FishCombinationRound } from '../../fishScanner';
import type { FishDataAdapter } from '../adapters';

const cut=Date.UTC(2026,9,19,3), step=FLOW_STEP;
const signal=new AbortController().signal;
const source={base:'AAA',symbol:'AAAUSDT',exchange:'binance' as const};
const protect={...initialCaptureFlow,cba:true};
function sample(offset=0, end=cut) {
  return Array.from({length:288},(_,j)=>{
    const i=j+offset;
    const close=100+(i%17)*.21+Math.sin(i*.63),volume=120+i%11;
    const quoteVolume=volume*(close+Math.cos(i)*.13);
    return {openTime:end-(288-j)*step,open:close,close,high:close+1,low:close-1,volume,
      quoteVolume,takerBuyVolume:null,takerBuyQuoteVolume:quoteVolume*(.4+.2*Math.sin(i*.29))};
  });
}

it('independent entry_check.py and market_ctba.py reference values, 5m closes only',()=>{
  const rows=sample();
  const r=captureFlowReadings([...rows,...sample(2,cut+288*step)],cut,'protect',true)!;
  expect(flowPlan().step).toBe(step);
  expect(flowPlan().usesTaker).toBe(true);
  expect(r.short).toEqual({raw:0.003190479939803481,avg2:0.02241470105946064,weak:true});
  expect(r.mid).toEqual({raw:0.008000495843589306,avg2:0.0009687563870102167,weak:false});
  expect(r.long).toEqual({raw:0.008234884589910507,avg2:-0.002533022314310074,weak:false});
  expect(r.trend!.raw).toBeCloseTo(.05491890171971628,10);
  expect(r.trend!.avg2).toBeCloseTo(.008911946318681007,10);
  expect(r.reject).toBe(false);
  expect(captureFlowReadings(rows,cut,'h6')!.reject).toBe(true);
  expect(captureFlowReadings(sample(6),cut,'protect')!.reject).toBe(true);
  expect(captureFlowReadings(sample(6),cut,'h6')!.reject).toBe(false);
  expect(flowTurnedWeak([...sample(1,cut-step),sample(2).at(-1)!],cut,'cba')).toBe(true);
});

it('independent vetoes, missing evidence, cancellations and blacklists',async()=>{
  const load=vi.fn(async()=>sample(5));
  const run=(flow:CaptureFlowSettings)=>captureAdmission({flow},load,signal).check(source,cut+10*step,signal,undefined,cut);
  expect(await run(initialCaptureFlow)).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  expect(await run(protect)).toBeUndefined();
  expect(await run({...initialCaptureFlow,ctba:true})).toContain('CTBA');
  expect(load).toHaveBeenCalledWith(expect.objectContaining({timeMs:cut}),cut-288*step,cut,flowPlan(),signal);
  const invalid=sample(2);
  invalid[105].openTime+=step;
  for(const rows of [invalid,sample(2).slice(1),sample(2).map(b=>({...b,takerBuyQuoteVolume:NaN}))]){
    load.mockResolvedValueOnce(rows);
    expect(await run({...protect,ctba:true})).toBeUndefined();
  }
  load.mockRejectedValueOnce(new FishError('gap','gap'));
  expect(await run(protect)).toBeUndefined();
  load.mockRejectedValueOnce(new FishError('ban','banned'));
  await expect(run(protect)).rejects.toThrow('ban');
  load.mockClear();
  expect(await captureAdmission({flow:protect,allowHit:async()=>false},load,signal).check(source,cut,signal)).toBe('币种黑名单');
  expect(load).not.toHaveBeenCalled();
});

it('crowd uses received raw coins, excludes self, concurrent/future and duplicates across exchanges',async()=>{
  const load=vi.fn();
  const history=new CandidateHistory('crowd-fixture');
  const flow={...initialCaptureFlow,crowd:true,minutes:20,coins:2};
  const admission=captureAdmission({flow,candidateHistory:history},load,signal);
  const observe=(base:string,minutes:number,exchange='binance')=>admission.check(
    {symbol:base+'USDT',base,exchange},cut+step,signal,undefined,cut-minutes*60000);
  await observe('AAA',15);
  await observe('OLD',21);
  await observe('FUTURE',-5);
  await observe('SAME',0);
  await observe('BTC',20);
  await observe('XBT',10,'okx');
  expect(await observe('AAA',0)).toBeUndefined();
  await observe('ETH',5);
  expect(await observe('AAA',0)).toContain('2 币');
  expect(new CandidateHistory('crowd-fixture').observe(source,cut,20,cut,1)).toBe(2);
  expect(new CandidateHistory('other-owner').observe(source,cut,20,cut,1)).toBe(0);
  expect(load).not.toHaveBeenCalled();
});

it('preserves template v1, freezes v3 and rejects invalid versions, intervals and counts',()=>{
  const def={...CBI2_DEF,id:'flow-fixture',formula:'C'};
  const legacy=freezeFishCaptureTemplate({
    selection:{exchanges:['binance'],includeDuplicates:false},combination:'and',
    cards:[{id:'capture',enabled:true,featureId:def.id,pref:{statistic:'结果',direction:'>',threshold:'1',constraints:[]}}],
    lookback:{hours:1,followsInterval:false},wick:readFishDownwardWick(),turnover:readCaptureTurnoverSettings(),
  },[def]);
  expect(captureFlowFields(initialCaptureFlow)).toEqual({});
  expect(captureTemplateVersion(legacy)).toBe(1);
  const updated=freezeFishCaptureTemplate({...legacy,flow:{...protect,crowd:true}},[def]);
  expect(captureTemplateVersion(updated)).toBe(3);
  expect(updated.flow?.mode).toBe('protect');
  expect(()=>validateFishCaptureTemplate({...updated,flow:{...updated.flow!,minutes:30}})).toThrow('参数或算法已变更');
  expect(legacy).not.toHaveProperty('flow');
  for(const bad of [{version:'other'},{mode:'invalid'},{coins:0},{minutes:1.1},{ctba:1}])
    expect(()=>validateFishCaptureTemplate({...updated,flow:{...protect,...bad} as CaptureFlowSettings})).toThrow();
  expect(activeCaptureFlow(initialCaptureFlow)).toBeUndefined();
});

it.each([1,2])('real scanner checks signal start before publishing (%i algorithms)',async n=>{
  const market={...source,instrument:source.symbol,multiplier:1};
  const adapter:FishDataAdapter={exchange:'binance',list:async()=>[market],btc:()=>({...market,symbol:'BTCUSDT'}),
    taker:async(_m,b)=>b,candles:async(_m,end,_s,q)=>{
      if(q.count===288 && end===cut-4*step)return sample(2,end);
      return Array.from({length:q.count},(_,i)=>{
        const openTime=end-(q.count-i)*step,close=openTime<cut-5*step?99:101;
        return {openTime,open:close,close,high:close+1,low:close-1,volume:10,quoteVolume:1000,takerBuyQuoteVolume:600,takerBuyVolume:null};
      });
    }};
  const scanner=new FishScanner(vi.fn(async()=>new Response(JSON.stringify({serverTime:cut+step}))) as typeof fetch,undefined,undefined,{binance:adapter});
  const feature={...CBI2_DEF,interval:'5m' as const,id:'price',formula:'C',scale:1};
  const algorithms=Array.from({length:n},(_,i)=>({feature,algorithm:{direction:'>' as const,threshold:100+i*.1,constraints:[]}}));
  const onSignal=vi.fn();
  let round:FishCombinationRound;
  const options={algorithms,anchorMs:cut,signal,onProgress:()=>{},onSignal,onRound:(data:FishCombinationRound)=>{round=data;}};
  await scanner.scan(options);
  expect(onSignal).toHaveBeenCalledOnce();
  onSignal.mockClear();
  const progress=await scanner.scan({...options,flow:protect});
  expect(progress.exclusionDetails?.[0].reason).toContain('CBA');
  expect(onSignal).not.toHaveBeenCalled();
  expect(combineFishRound(round!,'and').signals).toHaveLength(0);
  const candidateHistory=new CandidateHistory();
  for(const base of ['B','C','D']) candidateHistory.observe({...source,base},cut-5*step,45,cut,24);
  await scanner.scan({...options,flow:a45CaptureFlow,candidateHistory});
  expect(onSignal).toHaveBeenCalledOnce();
  for(const hit of [onSignal.mock.calls[0][0],combineFishRound(round!,'and').signals[0]]) {
    expect(hit.a45).toMatchObject({otherCoins:3,supplemental:true,signalAt:cut-4*step});
    expect(hit.seatBooks).toEqual(['paper']);
  }
});

it('historical crowd is evaluated in signal order even if later signals load first',async()=>{
  const markets=['LATE','SAME','FIRST'].map(base=>({base,symbol:base+'USDT',instrument:base+'USDT',multiplier:1}));
  const adapter:FishDataAdapter={exchange:'binance',list:async()=>markets,btc:()=>markets[0],
    taker:async(_m,b)=>b,candles:async(m,end,_s,q)=>{
      const start=end-(m.base==='FIRST'?6:3)*step;
      return Array.from({length:q.count},(_,i)=>{
        const openTime=end-(q.count-i)*step,close=openTime<start?99:101;
        return {openTime,open:close,close,high:close+1,low:close-1,volume:10,quoteVolume:1000,takerBuyQuoteVolume:600,takerBuyVolume:null};
      });
    }};
  const scanner=new FishScanner(vi.fn(async()=>new Response(JSON.stringify({serverTime:cut+step}))) as typeof fetch,undefined,undefined,{binance:adapter});
  const hits:string[]=[];
  const progress=await scanner.scan({feature:{...CBI2_DEF,interval:'5m',id:'price',formula:'C',scale:1},
    algorithm:{direction:'>',threshold:100,constraints:[]},flow:{...initialCaptureFlow,crowd:true,coins:1},
    anchorMs:cut,signal,onSignal:s=>hits.push(s.symbol),onProgress:()=>{}});
  expect(hits).toEqual(['FIRSTUSDT']);
  expect(progress.exclusionDetails).toHaveLength(2);
});
